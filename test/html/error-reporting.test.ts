// What a page's error event says of where an exception was (HTML 8.1.4.6,
// "report an exception"): the script's URL, a classic script's in the
// document its document's address, and a script made of a string, a timer's
// or an event handler attribute's, the document's address as well. WPT's
// html/webappapis/scripting/processing-model-2 is the check.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html } from '../../src/html/index.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type { ResourceRequest } from '../../src/html/index.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** A page whose `onerror` logs what it was handed, and what it logged once
 *  `count` lines are in. */
async function errors(body: string, count: number): Promise<string[]> {
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body><script>' +
        'window.onerror = function (m, f, l, c) {' +
        '  console.log([String(m).split(":")[0], f, l, c].join("|")); return true; };' +
        '</script>' +
        body +
        '</body></html>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      onResource: ({ url, kind }: ResourceRequest) =>
        kind === 'script'
          ? {
              kind,
              text: url.startsWith('data:')
                ? decodeURIComponent(url.slice(url.indexOf(',') + 1))
                : url.endsWith('/broken.js')
                  ? 'for(;) {}'
                  : 'reportError(1);',
            }
          : null,
      scripts: {
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (logs.length < count && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  return logs;
}

test('an error a classic script made of the document or of a string reports the document’s address', async () => {
  const logs = await errors(
    '<script>for(;) {}</script>' +
      '<script>throw new TypeError("x")</script>' +
      '<script>setTimeout("throw new RangeError(1)", 0)</script>' +
      '<script>setTimeout("for(;) {}", 1)</script>' +
      '<div onclick="throw new EvalError(2)"></div>' +
      '<script>document.querySelector("div").click()</script>',
    5,
  );
  assert.deepEqual(
    logs.sort().map((line) => line.split('|').slice(0, 2).join('|')),
    [
      'Uncaught EvalError|https://example.test/page.html',
      'Uncaught RangeError|https://example.test/page.html',
      'Uncaught SyntaxError|https://example.test/page.html',
      'Uncaught SyntaxError|https://example.test/page.html',
      'Uncaught TypeError|https://example.test/page.html',
    ],
  );
});

test('a script from a URL reports its own: a parse error, and what it hands reportError', async () => {
  const logs = await errors(
    '<script src="/broken.js"></script><script src="/report.js"></script>' +
      '<script src="data:text/javascript,for(;){}"></script>' +
      '<script>try { reportError() } catch (e) { console.log(e.name) }</script>',
    4,
  );
  assert.deepEqual(logs.sort(), [
    'TypeError',
    'Uncaught 1|https://example.test/report.js|1|1',
    'Uncaught SyntaxError|data:text/javascript,for(;){}|1|1',
    'Uncaught SyntaxError|https://example.test/broken.js|1|1',
  ]);
});

test('a handler attribute that does not compile is reported once, when it is needed, and is null in its place', async () => {
  const logs = await errors(
    '<script>' +
      'var events = [];' +
      'var div = document.createElement("div");' +
      'div.addEventListener("click", function () { events.push("click 1"); });' +
      'div.setAttribute("onclick", "}");' +
      'div.addEventListener("click", function () { events.push("click 3"); });' +
      'events.push("set");' +
      'div.dispatchEvent(new Event("click"));' +
      'events.push(String(div.onclick), String(div.onclick));' +
      'div.onclick = function () { events.push("click 2"); };' +
      'div.dispatchEvent(new Event("click"));' +
      'console.log(events.join(","));' +
      '</script>',
    2,
  );
  assert.equal(logs.length, 2, logs.join('\n'));
  assert.match(logs[0]!, /^Uncaught SyntaxError\|/);
  assert.equal(
    logs[1],
    'set,click 1,click 3,null,null,click 1,click 2,click 3',
  );
});

test('a handler attribute’s scope is its element, its form owner and its document, less what they leave unscopable', async () => {
  const logs = await errors(
    '<form id="f"><button id="b" onclick="' +
      'console.log([typeof autofocus, typeof elements, typeof domain, ' +
      'typeof append, typeof remove, typeof print].join())"></button></form>' +
      '<div id="d" onclick="console.log(typeof elements)"></div>' +
      '<script>' +
      'window.append = 1; window.remove = 2; window.elements = 3;' +
      'document.getElementById("b").click();' +
      'document.getElementById("d").click();' +
      '</script>',
    2,
  );
  assert.deepEqual(logs, [
    'boolean,object,string,number,number,function',
    'number',
  ]);
});

test("what a frame's window made reports what it throws as a callback in that window, and reportError reports in the window it is called on", async () => {
  // Web IDL 3.11 and HTML 8.1.4.7: a frame with no script of its own runs in
  // the page's realm, and its window's own `Function` is what tells its
  // functions from the page's (WPT's *-cross-realm-callback-report-exception
  // and window-onerror-with-cross-frame-event-listeners-*)
  const logs = await errors(
    '<iframe></iframe><iframe></iframe><script>' +
      'frames[0].onerror = function () { console.log("frame0"); return true; };' +
      'frames[1].onerror = function () { console.log("frame1"); return true; };' +
      'frames[0].document.addEventListener("e", new frames[1].Function("throw new Error(\'listener\')"));' +
      'frames[0].document.dispatchEvent(new Event("e"));' +
      'reportError.call(frames[0], 1);' +
      'queueMicrotask(new frames[0].Function("throw 2"));' +
      'setTimeout(new frames[1].Function("throw 3"), 0);' +
      'console.log(frames[1].Function === Function, (new frames[1].Function("return 4")) instanceof Function);' +
      '</script>',
    5,
  );
  assert.deepEqual(logs, [
    'frame1',
    'frame0',
    'false true',
    'frame0',
    'frame1',
  ]);
});

test("an EventListener object a frame's window made, or a proxy, reports what its handleEvent throws in that window", async () => {
  // WPT's EventListener-handleEvent-cross-realm: the frame's own `Object`
  // and `Proxy` note what they make as the window's, as its `Function` does
  const logs = await errors(
    '<iframe></iframe><script>' +
      'onerror = function () { console.log("top"); return true; };' +
      'frames[0].onerror = function (m, f, l, c, e) { console.log("frame0", e.constructor === TypeError); return true; };' +
      'var t = new EventTarget();' +
      't.addEventListener("a", new frames[0].Object());' +
      'var r = frames[0].Proxy.revocable({}, {}); r.revoke();' +
      't.addEventListener("a", r.proxy);' +
      't.dispatchEvent(new Event("a"));' +
      'console.log(Object.keys(new frames[0].Object({ x: 1 })).join(), frames[0].Object.keys({ y: 1 }).join(), {} instanceof frames[0].Object);' +
      '</script>',
    3,
  );
  assert.deepEqual(logs, ['frame0 true', 'frame0 true', 'x y true']);
});

test("what a canvas's toBlob callback throws is reported at the callback's window", async () => {
  const logs = await errors(
    '<canvas></canvas><iframe></iframe><script>' +
      'onerror = function () { console.log("top"); return true; };' +
      'frames[0].onerror = function () { console.log("frame0"); return true; };' +
      'document.querySelector("canvas").toBlob(new frames[0].Function("throw new Error(\'blob\')"));' +
      '</script>',
    1,
  );
  assert.deepEqual(logs, ['frame0']);
});

test("a custom element's constructor and reactions a frame's window made report what they throw in that window", async () => {
  // HTML 4.13.6, "invoke custom element reactions", and DOM 4.9, "create an
  // element": what a callback throws is reported for its function's realm,
  // and what a constructor or an upgrade throws for the definition's
  // constructor's, which a frame's own `Function` makes that frame's (WPT's
  // custom-elements/cross-realm-callback-report-exception)
  const logs = await errors(
    '<iframe></iframe><iframe></iframe><script>' +
      'onerror = function () { console.log("top"); return true; };' +
      'frames[1].onerror = function () { console.log("frame1"); return true; };' +
      'frames[0].customElements.define("x-made", new frames[1].Function("throw 1"));' +
      'frames[0].document.createElement("x-made");' +
      'var X = class extends frames[0].HTMLElement {};' +
      'X.prototype.connectedCallback = new frames[1].Function("throw 2");' +
      'frames[0].customElements.define("x-connected", X);' +
      'frames[0].document.body.append(frames[0].document.createElement("x-connected"));' +
      '</script>',
    2,
  );
  assert.deepEqual(logs, ['frame1', 'frame1']);
});

test("an observer's callback a frame's window made reports what it throws in that window", async () => {
  // Web IDL 3.11, "invoke a callback function": a `MutationObserver`'s and
  // a `ResizeObserver`'s callback, made by a frame's own `Function`, throws
  // into that frame's `onerror` and not the page's (WPT's
  // resize-observer/callback-cross-realm-report-exception)
  const logs = await errors(
    '<iframe></iframe><iframe></iframe><div id="d" style="height: 10px"></div><script>' +
      'onerror = function () { console.log("top"); return true; };' +
      'frames[1].onerror = function () { console.log("frame1"); return true; };' +
      'new MutationObserver(new frames[1].Function("throw 1")).observe(document.body, { childList: true });' +
      'document.body.append(document.createElement("i"));' +
      'new ResizeObserver(new frames[1].Function("throw 2")).observe(document.getElementById("d"));' +
      '</script>',
    2,
  );
  assert.deepEqual(logs, ['frame1', 'frame1']);
});
