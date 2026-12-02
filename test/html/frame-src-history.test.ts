// A frame sent elsewhere by its `src` (HTML 7.4.2.2, "navigate"): a push
// onto the joint session history, whatever runs the document it shows —
// this realm, a realm of its own, or nothing of the page's, as another
// origin's does — but a replace where it is sent to the address it shows
// and that is the page's origin. WPT's navigate-cross-origin-iframe-to-
// same-url and history-traversal/browsing_context_name are the check.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, HtmlSessionHistory } from '../../src/html/index.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type {
  FetchRequest,
  FetchResponse,
} from '../../src/html/scripts/host.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** `history.length` as the page loads, with a frame at `first`, and once the
 *  frame has gone on to `second` by its `src`. */
async function lengths(
  first: string,
  second: string,
  body: string,
): Promise<string[]> {
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body><script>' +
        'var i = document.createElement("iframe");' +
        `i.src = "${first}"; document.body.appendChild(i);` +
        'onload = function () { setTimeout(function () {' +
        '  console.log(String(history.length));' +
        '  i.onload = function () { setTimeout(function () {' +
        '    console.log(String(history.length)); }, 50); };' +
        `  i.src = "${second}";` +
        '}, 0); };' +
        '</script></body></html>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        session: new HtmlSessionHistory(),
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
        fetch: async (request: FetchRequest): Promise<FetchResponse> => ({
          url: request.url,
          status: 200,
          statusText: 'OK',
          redirected: false,
          headers: [['content-type', 'text/html']],
          body,
        }),
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (logs.length < 2 && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  return logs;
}

test('a frame of another origin sent to the address it shows pushes an entry', async () => {
  assert.deepEqual(
    await lengths(
      'https://other.test/c.html',
      'https://other.test/c.html',
      '<p>c',
    ),
    ['1', '2'],
  );
});

test('a frame whose documents run in realms of their own pushes an entry as its src changes', async () => {
  assert.deepEqual(
    await lengths('/c1.html', '/c2.html', '<p>c<script>name = "c"</script>'),
    ['1', '2'],
  );
});

test('a frame of the page’s origin sent to the address it shows replaces its entry', async () => {
  assert.deepEqual(await lengths('/c1.html', '/c1.html', '<p>c'), ['1', '1']);
});

/** `history.length` once a frame whose document sends it on by its `src`,
 *  from `when` in that document, has shown where it was sent. */
async function sentOnFrom(when: string): Promise<string[]> {
  const logs: string[] = [];
  const bodies: Record<string, string> = {
    '/c1.html':
      '<p>c1<script>' +
      `${when}(function () {` +
      ' parent.document.querySelector("iframe").src = "/c2.html"; });' +
      '</script>',
    '/c2.html': '<p>c2<script>name = "c2"</script>',
  };
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body><script>' +
        'var i = document.createElement("iframe");' +
        'i.src = "/c1.html"; document.body.appendChild(i);' +
        'i.addEventListener("load", function () {' +
        '  if (!/c2/.test(i.contentWindow.location.href)) return;' +
        '  setTimeout(function () {' +
        '    console.log(String(history.length)); }, 50); });' +
        '</script></body></html>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        session: new HtmlSessionHistory(),
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
        fetch: async (request: FetchRequest): Promise<FetchResponse> => ({
          url: request.url,
          status: 200,
          statusText: 'OK',
          redirected: false,
          headers: [['content-type', 'text/html']],
          body: bodies[new URL(request.url).pathname] ?? '',
        }),
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (logs.length < 1 && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  return logs;
}

test('a frame sent on by its src before its document has completely loaded replaces its entry, through its load and its pageshow', async () => {
  // as every browser has it (WPT's replace-before-load/iframe-src-during-
  // load and -during-pageshow); once it has, it pushes one
  const on = (type: string) => `addEventListener.bind(null, "${type}")`;
  assert.deepEqual(await sentOnFrom(on('load')), ['1'], 'its load');
  assert.deepEqual(await sentOnFrom(on('pageshow')), ['1'], 'its pageshow');
  assert.deepEqual(
    await sentOnFrom(
      '(function (f) { addEventListener("pageshow", function () {' +
        ' setTimeout(f, 0); }); })',
    ),
    ['2'],
    'after it',
  );
});
