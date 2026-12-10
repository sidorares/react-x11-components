// A cross-document view transition in a frame (CSS View Transitions 2): the
// page sends its frame to another document, the document that goes is told
// of it in its `pageswap` and captures its old state, and the one shown in
// its place is handed that in its `pagereveal`. A frame's documents have no
// session in common, so what crosses is kept by the frame. WPT's
// css-view-transitions/navigation/root-element-transition-iframe is the
// check of what is drawn.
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

const OPT_IN = '<style>@view-transition { navigation: auto }</style>';

/** A frame's document that says what it is told as it goes and comes. */
const frameDocument = (name: string): string =>
  `<!doctype html><html><head>${OPT_IN}<script>` +
  'addEventListener("pageswap", function (e) {' +
  `  parent.postMessage("${name} swap " + !!e.viewTransition, "*");` +
  '});' +
  'addEventListener("pagereveal", function (e) {' +
  `  parent.postMessage("${name} reveal " + !!e.viewTransition, "*");` +
  '  if (e.viewTransition) e.viewTransition.ready.then(function () {' +
  `    parent.postMessage("${name} ready", "*");` +
  '  });' +
  '});' +
  '</script></head><body><p>' +
  name +
  '</p></body></html>';

/** A page whose frame shows `first`, then `second`: what each document of
 *  the frame said. */
async function frameSentOn(second: string): Promise<string[]> {
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body>' +
        '<iframe id="f" src="https://example.test/a.html"></iframe><script>' +
        'var f = document.getElementById("f");' +
        'addEventListener("message", function (e) {' +
        '  console.log(e.data);' +
        '  if (e.data === "a reveal false") f.src = ' +
        JSON.stringify(second) +
        ';' +
        '});' +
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
          body: frameDocument(request.url.includes('b.html') ? 'b' : 'a'),
        }),
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (
    Date.now() < end &&
    !logs.some((l) => l === 'b ready' || l === 'b reveal false')
  ) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  return logs;
}

test("a frame sent to another of its origin's documents runs a cross-document view transition into it", async () => {
  const logs = await frameSentOn('https://example.test/b.html');
  assert.deepEqual(logs, [
    'a reveal false',
    'a swap true',
    'b reveal true',
    'b ready',
  ]);
});

test('a frame sent to a document of another origin runs none', async () => {
  const logs = await frameSentOn('https://other.test/b.html');
  assert.deepEqual(logs, ['a reveal false', 'a swap false', 'b reveal false']);
});
