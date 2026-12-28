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
  // another origin's pages: one that says it is in, one that steps back
  'b.html':
    '<!doctype html><script>onload = function () { top.postMessage("b", "*") }</script>',
  'back.html':
    '<!doctype html><script>top.postMessage("back", "*"); history.back();</script>',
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

test('a blank the page navigated a frame to keeps the page’s origin when another origin’s page steps back to it', async () => {
  // HTML 7.4.6.2: a step back is no navigation with an initiator, and the
  // entry keeps the origin its blank was made with; taken from the realm
  // whose code ran, the blank was the other origin's, and the page could
  // not reach it (WPT's content-security-policy/inheritance/history-iframe).
  // And the blank is an entry of the frame's history as it is put in: taken
  // only as its view mounted, a page that sent the frame on as soon as the
  // blank was there stepped back past it to b.html, which said "b" again
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body><script>' +
        'var f = document.createElement("iframe");' +
        'document.body.appendChild(f);' +
        // at once, as the blank is in: a frame sent on from it the moment it
        // is there has it in its history, which a step back comes to
        'function wait(then) {' +
        '  var until = Date.now() + 5000;' +
        '  (function poll() {' +
        '    try {' +
        '      if (f.contentWindow.location.href === "about:blank" &&' +
        '          f.contentDocument.readyState === "complete") return then();' +
        '    } catch (x) {}' +
        '    if (Date.now() < until) setTimeout(poll, 0); else console.log("unreached");' +
        '  })();' +
        '}' +
        'onmessage = function (e) {' +
        '  if (e.data === "b") {' +
        '    f.contentWindow.location = "about:blank";' +
        '    wait(function () {' +
        '      console.log("blank " + f.contentWindow.origin);' +
        '      f.contentWindow.location = "https://other.test/back.html";' +
        '    });' +
        '  } else if (e.data === "back") {' +
        '    wait(function () { console.log("back " + f.contentWindow.origin); });' +
        '  }' +
        '};' +
        'f.contentWindow.location = "https://other.test/b.html";' +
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
  const end = Date.now() + 10000;
  while (logs.length < 2 && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(logs, [
    'blank https://example.test',
    'back https://example.test',
  ]);
});

test("a blank a frame of another origin navigated itself to is that origin's, which a frame of it beside it reaches and the page does not", async () => {
  // HTML 7.4.2.2: the frame's own document is the navigation's initiator, so
  // the blank has its origin, its base and its policies, in a realm of its
  // own: run in the page's, no document of its origin could reach it (WPT's
  // about-blank-iframe-navigated-by-itself). And its base is no address to
  // read its origin from: a `<base>` names whatever origin it likes
  const pages: Record<string, string> = {
    'self.html':
      '<!doctype html><base href="https://cdn.test/initiator/">' +
      '<script>onmessage = function (e) { location.href = e.data }</script>',
    'beside.html':
      '<!doctype html><script>onmessage = function () {' +
      '  var said;' +
      '  try {' +
      '    var w = parent[0];' +
      '    said = [w.document.URL, w.origin, w.document.baseURI,' +
      '      w.document.referrer, w === parent[0]].join(" ");' +
      '    w.document.body.append("written");' +
      '    said += " " + parent[0].document.body.textContent;' +
      '  } catch (x) { said = x.name }' +
      '  parent.postMessage(said, "*");' +
      '}</script>',
  };
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body>' +
        '<iframe src="https://other.test/self.html"></iframe>' +
        '<iframe src="https://other.test/beside.html"></iframe><script>' +
        'function reach() {' +
        '  try { return frames[0].document.URL } catch (x) { return x.name }' +
        '}' +
        'onmessage = function (e) { console.log("beside: " + e.data) };' +
        'onload = function () {' +
        '  document.querySelector("iframe").onload = function () {' +
        '    console.log("page: " + reach());' +
        '    frames[1].postMessage("look", "*");' +
        '  };' +
        '  frames[0].postMessage("about:blank", "*");' +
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
          body: pages[request.url.split('/').pop()!] ?? '',
        }),
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 10000;
  while (logs.length < 2 && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(logs, [
    'page: SecurityError',
    'beside: about:blank https://other.test https://cdn.test/initiator/ ' +
      'https://other.test/ true written',
  ]);
});

for (const by of ['itself', 'the page']) {
  test(`a step back to a blank ${by} sent a frame of another origin to brings the blank back, of the origin it had`, async () => {
    // WPT's about-blank-iframe-navigated-by-itself and -by-ancestor, "again
    // after traversal": the frame never heard the blank's `load`
    const pages: Record<string, string> = {
      'self.html':
        '<!doctype html><script>onmessage = function (e) { location.href = e.data }</script>',
      'plain.html': '<!doctype html><p>plain',
    };
    const logs: string[] = [];
    await renderX11(
      React.createElement(Html, {
        source:
          '<!doctype html><html><body>' +
          '<iframe src="https://other.test/self.html"></iframe><script>' +
          'function reach() {' +
          '  try { return frames[0].document.URL } catch (x) { return x.name }' +
          '}' +
          'var f = document.querySelector("iframe");' +
          'function went(go) { return new Promise(function (r) {' +
          '  f.onload = function () { setTimeout(r, 0); }; go(); }); }' +
          'onload = function () { setTimeout(async function () {' +
          (by === 'itself'
            ? '  await went(function () { frames[0].postMessage("about:blank", "*"); });'
            : '  await went(function () { frames[0].location = "about:blank"; });') +
          '  console.log("blank " + reach() + " " + history.length);' +
          '  await went(function () { frames[0].location = "https://other.test/plain.html"; });' +
          '  console.log("plain " + reach() + " " + history.length);' +
          '  await went(function () { history.back(); });' +
          '  console.log("back " + reach() + " " + history.length);' +
          '}, 0); };' +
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
            body: pages[request.url.split('/').pop()!] ?? '',
          }),
        },
      }),
      { backend: 'mock' },
    );
    const end = Date.now() + 5000;
    while (logs.length < 3 && Date.now() < end) {
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
    const reached = by === 'itself' ? 'SecurityError' : 'about:blank';
    assert.deepEqual(logs, [
      `blank ${reached} 2`,
      'plain SecurityError 3',
      `back ${reached} 3`,
    ]);
  });
}

for (const origin of ['https://example.test', 'https://other.test']) {
  test(`a step back takes a frame in a frame of ${origin} back to the blank the page sent it to, with the state and the origin it had`, async () => {
    // WPT's about-blank-iframe-navigated-by-ancestor, "again after
    // traversal", and about-blank-history-state-after-traversal: the page's
    // history counted the step and knew no frame it was of
    const pages: Record<string, string> = {
      'middle.html':
        '<!doctype html><body><script>' +
        'var f = document.createElement("iframe"); f.src = "plain.html?first";' +
        'f.onload = function () { parent.postMessage("load", "*"); };' +
        'onmessage = function (e) { var x; try { x = String(eval(e.data)); } catch (y) { x = y.name; }' +
        '  parent.postMessage("did " + x, "*"); };' +
        'document.body.append(f);</script>',
      'plain.html': '<!doctype html><p>plain',
    };
    const logs: string[] = [];
    await renderX11(
      React.createElement(Html, {
        source:
          '<!doctype html><html><body><script>' +
          'var wait = [], got = [];' +
          'onmessage = function (e) { got.push(e.data); wait.splice(0).forEach(function (r) { r(); }); };' +
          'async function heard(what) { for (;;) { var i = got.findIndex(function (g) { return g.startsWith(what); });' +
          '  if (i >= 0) return got.splice(i, 1)[0]; await new Promise(function (r) { wait.push(r); }); } }' +
          'async function middle(code) { frames[0].postMessage(code, "*"); return (await heard("did ")).slice(4); }' +
          'function reach(read) { try { return read(frames[0][0]); } catch (x) { return x.name; } }' +
          '(async function () {' +
          '  var m = document.createElement("iframe"); m.src = "' +
          origin +
          '/middle.html"; document.body.append(m);' +
          '  await heard("load"); await new Promise(function (r) { setTimeout(r, 50); });' +
          '  frames[0][0].location.href = "about:blank"; await heard("load");' +
          '  console.log("blank " + reach(function (w) { return w.document.URL; }) + " " + history.length);' +
          '  reach(function (w) { w.history.pushState({ s: "kept" }, ""); });' +
          // of a realm this one is not linked to, told a task later
          '  while (history.length < 3) await new Promise(function (r) { setTimeout(r, 0); });' +
          '  console.log("pushed " + history.length);' +
          '  await middle("frames[0].location.href = location.origin + \'/plain.html?next\'"); await heard("load");' +
          '  console.log("next " + await middle("frames[0].location.search") + " " + history.length);' +
          '  history.back(); await heard("load");' +
          '  console.log("back " + reach(function (w) { return w.document.URL + " " + w.history.state.s; }) + " " +' +
          '    await middle("frames[0].history.state") + " " + history.length);' +
          '  history.forward(); await heard("load");' +
          '  console.log("forward " + await middle("frames[0].location.search"));' +
          '})();' +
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
            body:
              pages[request.url.split('/').pop()!.replace(/\?.*/, '')] ?? '',
          }),
        },
      }),
      { backend: 'mock' },
    );
    const end = Date.now() + 5000;
    while (logs.length < 5 && Date.now() < end) {
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
    assert.deepEqual(logs, [
      'blank about:blank 2',
      'pushed 3',
      'next ?next 4',
      `back about:blank kept ${origin.includes('other') ? 'SecurityError' : '[object Object]'} 4`,
      'forward ?next',
    ]);
  });
}

for (const [name, origin] of [
  ['its own origin', 'https://example.test'],
  ['its site', 'https://sub.example.test'],
  ['another site', 'https://other.test'],
]) {
  test(`a page that sets document.domain reaches no blank a frame of ${name} navigated itself to`, async () => {
    // HTML 7.1.1: the blank has its initiator's origin, whose domain nobody
    // set (WPT's about-blank-iframe-navigated-by-itself). The page was handed
    // its window, another site's as much as one of its own
    const logs: string[] = [];
    await renderX11(
      React.createElement(Html, {
        source:
          '<!doctype html><html><body><script>' +
          'function reach() {' +
          '  try { return frames[0].document.URL + " " + frames[0].origin; }' +
          '  catch (x) { return x.name; }' +
          '}' +
          'var f = document.createElement("iframe");' +
          `f.src = "${origin}/self.html";` +
          'f.onload = function () {' +
          '  f.onload = function () {' +
          '    document.domain = document.domain;' +
          '    console.log(reach());' +
          '    setTimeout(function () { console.log(reach()); }, 20);' +
          '  };' +
          '  f.contentWindow.postMessage("about:blank", "*");' +
          '};' +
          'document.body.append(f);' +
          '</script></body></html>',
        partial: false,
        baseUrl: 'https://example.test/page.html',
        scripts: {
          headers: [['origin-agent-cluster', '?0']],
          log: (level: string, text: string) =>
            void (level === 'log' && logs.push(text)),
          fetch: async (request: FetchRequest): Promise<FetchResponse> => ({
            url: request.url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: [
              ['content-type', 'text/html'],
              ['origin-agent-cluster', '?0'],
            ],
            body: '<!doctype html><script>onmessage = function (e) { location.href = e.data }</script>',
          }),
        },
      }),
      { backend: 'mock' },
    );
    const end = Date.now() + 5000;
    while (logs.length < 2 && Date.now() < end) {
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
    assert.deepEqual(logs, ['SecurityError', 'SecurityError']);
  });
}
