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

/** A page over the documents of `pages`, by their file's name, run until it
 *  logs `last`: what it logged. */
async function pageOver(
  source: string,
  pages: Record<string, string>,
  last: string,
): Promise<string[]> {
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source,
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) => void logs.push(text),
        fetch: async (request: FetchRequest): Promise<FetchResponse> => ({
          url: request.url,
          status: 200,
          statusText: 'OK',
          redirected: false,
          headers: [['content-type', 'text/html']],
          body: pages[new URL(request.url).pathname.slice(1)] ?? '',
        }),
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (Date.now() < end && !logs.includes(last)) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  return logs;
}

test("a frame's document with no script of its own is told what is shown in its place", async () => {
  // The page's realm runs such a document's window, and told it nothing but
  // that it was hidden: no `pageswap`, and so no view transition (WPT's
  // navigation/pageswap-after-media-change, pageswap-opt-in-added-before-
  // navigation, outbound-transition-ready-after-pagehide)
  const logs = await pageOver(
    '<!doctype html><html><body><iframe id="f" width="400"></iframe><script>' +
      'var f = document.getElementById("f"), shown = 0;' +
      'f.onload = function () {' +
      '  if (shown++) return setTimeout(function () { console.log("done"); }, 50);' +
      '  var w = f.contentWindow, hidden = false;' +
      '  w.addEventListener("pagehide", function () { hidden = true; console.log("hidden"); });' +
      '  w.addEventListener("pageswap", function (e) {' +
      '    console.log("swap " + (e.activation && e.activation.navigationType) + " " + !!e.viewTransition);' +
      '    if (!e.viewTransition) return;' +
      '    function told(how) { return function () { console.log("ready " + how + " " + hidden); }; }' +
      '    e.viewTransition.ready.then(told("kept"), told("rejected"));' +
      '  });' +
      '  w.requestAnimationFrame(function () { f.src = "b.html"; });' +
      '};' +
      'f.src = "a.html";' +
      '</script></body></html>',
    {
      'a.html':
        '<!doctype html><style>@media (min-width: 300px) {' +
        '@view-transition { navigation: auto } }</style><p>a</p>',
      'b.html': '<!doctype html><p>b</p>',
    },
    'done',
  );
  assert.deepEqual(logs, [
    'swap push true',
    'hidden',
    'ready rejected true',
    'done',
  ]);
});

test('the old state is captured after the animation frame callbacks asked for in pageswap, and the new one ready before any', async () => {
  // CSS View Transitions 2: the capture is the last of the old document's
  // rendering update, and the new document's transition is activated as it
  // is revealed, before the rest of its first (WPT's navigation/raf-before-
  // outbound-capture, pagereveal-microtask-sequence)
  const style =
    '<style>@view-transition { navigation: auto }' +
    ':root { view-transition-name: none }' +
    '#box { width: 100px; height: 100px; view-transition-name: target }' +
    '::view-transition-group(target) { animation-play-state: paused }</style>';
  const logs = await pageOver(
    '<!doctype html><html><body><iframe id="f" src="a.html"></iframe><script>' +
      'addEventListener("message", function (e) {' +
      '  if (e.data === "go") document.getElementById("f").src = "b.html";' +
      '  else console.log(e.data);' +
      '});' +
      '</script></body></html>',
    {
      'a.html':
        `<!doctype html>${style}<div id="box"></div><script>` +
        'onpageswap = function () {' +
        '  requestAnimationFrame(function () {' +
        '    document.getElementById("box").style.width = "300px";' +
        '  });' +
        '};' +
        'onload = function () {' +
        '  requestAnimationFrame(function () {' +
        '    requestAnimationFrame(function () { parent.postMessage("go", "*"); });' +
        '  });' +
        '};</script>',
      'b.html':
        `<!doctype html>${style}<div id="box"></div><script>` +
        'function say(what) { parent.postMessage(what, "*"); }' +
        'requestAnimationFrame(function () {' +
        '  say("frame");' +
        '  requestAnimationFrame(function () {' +
        '    say(getComputedStyle(document.documentElement,' +
        '      "::view-transition-group(target)").width);' +
        '  });' +
        '});' +
        'onpagereveal = function (e) {' +
        '  say("reveal " + !!e.viewTransition);' +
        '  if (e.viewTransition) e.viewTransition.ready.then(function () { say("ready"); });' +
        '};</script>',
    },
    '300px',
  );
  assert.deepEqual(logs, ['reveal true', 'ready', 'frame', '300px']);
});

test('a frame sent to a document of another origin runs none', async () => {
  const logs = await frameSentOn('https://other.test/b.html');
  assert.deepEqual(logs, ['a reveal false', 'a swap false', 'b reveal false']);
});
