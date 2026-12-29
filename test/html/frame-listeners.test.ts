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

test("a node's listeners go by its document, whichever realm made it: a removed frame's node the page took hears on, and one of the page's the frame took does not", async () => {
  // the relevant global is the node document's (HTML 8.1.4), as WPT's
  // event-listener-not-fully-active-adopted-node has it
  const frame =
    'await addFrame("<body><script>parent.api = { doc: document,' +
    " make: function () { return document.createElement('div'); } };<\\/script>\")";
  assert.equal(
    await logged(
      `var f = ${frame}, n = 0;` +
        'var taken = api.make(); document.body.append(taken);' +
        'taken.addEventListener("x", function () { n++; }); taken.onclick = function () { n++; };' +
        'function both(el) { el.dispatchEvent(new Event("x")); el.dispatchEvent(new Event("click")); }' +
        'both(taken); f.remove(); both(taken);' +
        `f = ${frame};` +
        'var given = document.createElement("div"), m = 0; api.doc.body.append(given);' +
        'given.addEventListener("x", function () { m++; }); given.onclick = function () { m++; };' +
        'both(given); f.remove(); both(given);' +
        `f = ${frame};` +
        'var moved = document.createElement("div"), seen = []; document.body.append(moved);' +
        'moved.addEventListener("x", function () { seen.push(1); api.doc.body.append(moved); f.remove(); });' +
        'moved.addEventListener("x", function () { seen.push(2); });' +
        'moved.dispatchEvent(new Event("x"));' +
        'console.log([n, m, seen.join()].join(" "));',
    ),
    '4 2 1',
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

test("a removed frame's AbortSignal.timeout never aborts, and the page's does", async () => {
  // HTML 8.6: a timer waits for its global's document to be fully active,
  // which a removed frame's never is again (dom/abort/abort-signal-timeout)
  assert.equal(
    await logged(
      'var f = document.createElement("iframe"); document.body.append(f);' +
        'var W = f.contentWindow.AbortSignal;' +
        'var gone = W.timeout(5), kept = AbortSignal.timeout(5), n = 0;' +
        'gone.onabort = function () { n++; };' +
        'var same = [gone instanceof W, gone instanceof AbortSignal,' +
        '  new AbortController().signal instanceof W, W.abort().aborted];' +
        'f.remove();' +
        'await new Promise(function (r) { kept.onabort = r; });' +
        'await new Promise(function (r) { setTimeout(r, 20); });' +
        'console.log(same.concat(gone.aborted, n, kept.aborted).join(" "));',
    ),
    'true true true true false 0 true',
  );
});

test('a listener in a frame of a frame runs no more once the outer frame is removed', async () => {
  // "fully active" is asked all the way up (HTML 7.3.3): the inner frame is
  // still in its document, which no window shows any more
  assert.equal(
    await logged(
      'var outer = await addFrame("<p>outer</p>");' +
        'var doc = outer.contentDocument, inner = doc.createElement("iframe");' +
        'inner.srcdoc = "<div id=t></div><script>top.api = { document: document,' +
        " element: document.getElementById('t'), target: new EventTarget() };<\\/script>\";" +
        'await new Promise(function (r) { inner.onload = r; doc.body.append(inner); });' +
        'var n = 0, api = window.api, heard = function () { n++; };' +
        'var all = [api.document, api.element, api.target];' +
        'all.forEach(function (t) { t.addEventListener("x", heard); });' +
        'var tell = function () { all.forEach(function (t) { t.dispatchEvent(new Event("x")); }); };' +
        'tell(); var before = n; outer.remove(); tell();' +
        'console.log(before + " " + n);',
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

test("window.event is the event of the window a callback is of, whichever window's target it is told at", async () => {
  // DOM 2.10, "inner invoke", steps 8 and 10: the callback's global's current
  // event is set while it runs, and what it was put back. WPT's
  // dom/events/event-global-extra.window.
  assert.equal(
    await logged(
      'var f = await addFrame("<script>parent.told = [];' +
        'window.listener = function (e) {' +
        ' parent.told.push(window.event === e, parent.event && parent.event.type); };<\\/script>");' +
        'var plain = document.createElement("iframe"); document.body.append(plain);' +
        // out of the frame's `load`, whose microtask this is
        'await new Promise(function (r) { setTimeout(r, 0); });' +
        'var there = [];' +
        'document.addEventListener("outer", function () {' +
        '  document.addEventListener("hi", f.contentWindow.listener);' +
        '  document.addEventListener("hi", function (e) {' +
        '    told.push(window.event === e, String(f.contentWindow.event)); });' +
        '  document.dispatchEvent(new Event("hi"));' +
        '  told.push(window.event.type); });' +
        'document.dispatchEvent(new Event("outer"));' +
        // a frame with no script of its own, whose target the page listens at
        'var el = plain.contentDocument.body;' +
        'el.addEventListener("yo", function (e) {' +
        '  there.push(window.event === e, String(plain.contentWindow.event)); });' +
        'el.dispatchEvent(new Event("yo"));' +
        'console.log(told.join(" ") + " | " + there.join(" ") + " | " + window.event);',
    ),
    'true outer true undefined outer | true undefined | undefined',
  );
});

test("window.event is set on the window whose Function made a handler, and on another's for the error it throws", async () => {
  // WPT's dom/events/event-global-is-still-set-when-reporting-exception-onerror
  const seen = (name: string) =>
    `top.${name} = [top.event, top.frames[0].event, top.frames[1].event];`;
  assert.equal(
    await logged(
      'for (var i = 0; i < 2; i++) document.body.append(document.createElement("iframe"));' +
        `frames[0].onerror = new frames[1].Function(${JSON.stringify(seen('second'))});` +
        `window.onerror = new frames[0].Function(${JSON.stringify(`${seen('first')} foo;`)});` +
        'var mine = new ErrorEvent("error", { error: new Error("mine") });' +
        'var is = function (e) { return e === mine ? "mine" : e === undefined ? "none" : e === outer ? "outer" : e.error ? e.error.name : e.type; };' +
        'var outer, t = new EventTarget();' +
        't.addEventListener("go", function (e) { outer = e; window.dispatchEvent(mine); });' +
        't.dispatchEvent(new Event("go"));' +
        'console.log(first.map(is).join(" ") + " | " + second.map(is).join(" ") + " | " + [window.event, frames[0].event, frames[1].event].map(is).join(" "));',
    ),
    'outer mine none | outer mine ReferenceError | none none none',
  );
});

test('a revoked proxy is added as any listener is, and what calling it throws is reported', async () => {
  // WPT's EventListener-handleEvent-cross-realm
  assert.equal(
    await logged(
      'var { proxy, revoke } = Proxy.revocable(function () {}, {}); revoke();' +
        'var t = new EventTarget(), told = [];' +
        'addEventListener("error", function (e) { told.push(e.error.name); e.preventDefault(); });' +
        't.addEventListener("x", proxy); t.dispatchEvent(new Event("x"));' +
        'console.log(told.join());',
    ),
    'TypeError',
  );
});
