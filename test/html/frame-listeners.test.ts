// Event listeners of a document that is no longer fully active (DOM 2.10,
// "inner invoke", whatwg/dom#1084): a listener does not run where the event
// target's global, or its callback's, is a window whose document is not fully
// active — a removed frame's. WPT's dom/events/event-listener-not-fully-active-*
// tests are the check.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html } from '../../src/html/index.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** A page whose script logs one line, and that line. */
async function logged(script: string): Promise<string> {
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body><script>' +
        'function addFrame(src) { return new Promise(function (r) {' +
        "  var f = document.createElement('iframe'); f.srcdoc = src;" +
        '  f.onload = function () { r(f); }; document.body.append(f); }); }' +
        '(async function () {' +
        script +
        '})().catch(function (e) { console.log("error " + e); });' +
        '</script></body></html>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (!logs.length && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  return logs.join('\n');
}

test("a target a removed frame's realm made runs its listeners no more, and is still dispatched at", async () => {
  assert.equal(
    await logged(
      'var f = await addFrame("<script>parent.target = new EventTarget();<\\/script>");' +
        'var n = 0; target.addEventListener("x", function () { n++; });' +
        'target.dispatchEvent(new Event("x"));' +
        'f.remove();' +
        'var e = new Event("x", { cancelable: true });' +
        'target.addEventListener("x", function (ev) { ev.preventDefault(); });' +
        'var ok = target.dispatchEvent(e);' +
        'var mine = new EventTarget(), m = 0;' +
        'mine.addEventListener("x", function () { m++; }); mine.dispatchEvent(new Event("x"));' +
        'console.log([n, ok, e.defaultPrevented, e.target === target, m].join(" "));',
    ),
    '1 true false true 1',
  );
});

test("a callback a removed frame's realm made runs no more, as a listener or a handler, on a target of the page's", async () => {
  assert.equal(
    await logged(
      'var f = await addFrame("<script>parent.cb = function () { parent.count++; };' +
        'parent.obj = { handleEvent: function () { parent.count++; } };<\\/script>");' +
        'window.count = 0;' +
        'var t = new EventTarget(); t.addEventListener("x", cb); t.addEventListener("x", obj);' +
        'var el = document.createElement("p"); el.onclick = cb;' +
        't.dispatchEvent(new Event("x")); el.click();' +
        'var before = count;' +
        'f.remove();' +
        't.dispatchEvent(new Event("x")); el.click();' +
        'console.log(before + " " + count);',
    ),
    '3 3',
  );
});

test('removing the frame from a listener skips the rest of that target and the rest of the path', async () => {
  assert.equal(
    await logged(
      'var f = await addFrame("<div id=d></div>");' +
        'var d = f.contentDocument.getElementById("d"), seen = [];' +
        'f.contentDocument.addEventListener("x", function () { seen.push("capture"); f.remove(); }, true);' +
        'd.addEventListener("x", function () { seen.push("target"); });' +
        'f.contentDocument.addEventListener("x", function () { seen.push("bubble"); });' +
        'd.dispatchEvent(new Event("x", { bubbles: true }));' +
        'console.log(seen.join(" "));',
    ),
    'capture',
  );
});

test("a traversal's filter a removed frame's realm made is not called, and the step throws", async () => {
  // Web IDL 3.11, "call a user object's operation": WPT's
  // TreeWalker-acceptNode-filter-cross-realm-null-browsing-context
  assert.equal(
    await logged(
      'var f = await addFrame("<script>parent.made = function () {' +
        ' var it = parent.document.createNodeIterator(parent.document.body, 1,' +
        ' function () { it.called = true; return 1; }); return it; };<\\/script>");' +
        'var it = made(); f.remove(); var threw = false;' +
        'try { it.nextNode(); } catch (e) { threw = e.name; }' +
        'console.log(threw + " " + !!it.called);',
    ),
    'NotSupportedError false',
  );
});

test("a frame's first document has its about:blank's window: what the page listened for and set there is heard and read, in a realm of its own or not, and gone with the next document", async () => {
  // HTML 7.4.6.2 keeps the initial about:blank's Window for a same-origin
  // document, and WPT's clients-matchall-order waits for its `load` so
  assert.equal(
    await logged(
      'var out = [];' +
        'for (var body of ["<p>plain", "<script>var own = 1;<\\/script>"]) {' +
        '  var f = document.createElement("iframe"); f.srcdoc = body;' +
        '  document.body.append(f);' +
        '  var w = f.contentWindow, heard = [];' +
        '  w.mark = "kept";' +
        '  w.addEventListener("load", function () { heard.push("once"); }, { once: true });' +
        '  w.addEventListener("ping", function (e) { heard.push(e.detail); });' +
        '  w.onpong = null; w.onhashchange = function () { heard.push("hash"); };' +
        '  await new Promise(function (r) { f.onload = r; });' +
        '  w.dispatchEvent(new CustomEvent("ping", { detail: "ping" }));' +
        '  w.dispatchEvent(new Event("hashchange"));' +
        '  heard.push(w === f.contentWindow, w.mark, typeof w.onhashchange);' +
        '  out.push(heard.join(","));' +
        '  heard = [];' +
        '  var next = new Promise(function (r) { f.onload = r; });' +
        '  f.srcdoc = "<p>next";' +
        '  await next;' +
        '  f.contentWindow.dispatchEvent(new CustomEvent("ping", { detail: "ping" }));' +
        '  out.push(heard.length + "," + f.contentWindow.mark);' +
        '}' +
        'console.log(out.join(" | "));',
    ),
    'once,ping,hash,true,kept,function | 0,undefined | once,ping,hash,true,kept,function | 0,undefined',
  );
});
