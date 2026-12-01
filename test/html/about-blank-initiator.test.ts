// A frame another document sends to `about:blank` (HTML 7.4.2.2,
// "navigate"): the blank takes the origin and the base URL of the document
// that initiated the navigation, not those of the document around it. WPT's
// html/browsers/origin/inheritance is the check.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html } from '../../src/html/index.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type {
  FetchRequest,
  FetchResponse,
} from '../../src/html/scripts/host.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const FILES: Record<string, string> = {
  // the parent: a realm of its own, with a base of its own, and a frame
  'parent.html':
    '<!doctype html><base href="/parent/"><script>window.ready = 1</script>' +
    '<iframe src="/child.html"></iframe>',
  'child.html': '<!doctype html><p>child',
};

test('a blank the page sends a frame of its frame to has the page’s origin and base URL', async () => {
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><head><base href="/initiator/"></head><body>' +
        '<iframe src="/parent.html"></iframe><script>' +
        'onload = function () {' +
        '  var child = frames[0].document.querySelector("iframe");' +
        '  child.onload = function () {' +
        '    var w = frames[0][0];' +
        '    console.log(w.location.href + " " + w.origin + " " +' +
        '      w.document.baseURI);' +
        '  };' +
        '  frames[0][0].location.href = "about:blank";' +
        '};' +
        '</script></body></html>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
        fetch: async (request: FetchRequest): Promise<FetchResponse> => ({
          url: request.url,
          status: 200,
          statusText: 'OK',
          redirected: false,
          headers: [['content-type', 'text/html']],
          body: FILES[request.url.split('/').pop()!] ?? '',
        }),
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (!logs.length && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(logs, [
    'about:blank https://example.test https://example.test/initiator/',
  ]);
});
