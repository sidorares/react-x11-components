// A document a script makes, `createHTMLDocument()`'s, `createDocument()`'s or
// `new Document()`'s, is at `about:blank` with no about base URL, so its base
// URL is that or what an absolute `<base>` in it says (HTML 2.4.1). WPT's
// html/infrastructure/urls/base-url/document-base-uri-synthetic-document is
// the check.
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

/** What a page's script logged, once `count` lines are in. */
async function logged(body: string, count: number): Promise<string[]> {
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source: `<!doctype html><html><body>${body}</body></html>`,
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
  while (logs.length < count && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  return logs;
}

test('a synthetic document’s base URL is about:blank, or an absolute <base> in it', async () => {
  const logs = await logged(
    '<script>' +
      'var d = document.implementation.createHTMLDocument(), seen = [d.baseURI,' +
      ' document.implementation.createDocument("", "").baseURI, new Document().baseURI];' +
      'var b = d.createElement("base"); b.href = "/foo"; d.head.appendChild(b); seen.push(d.baseURI);' +
      'b.href = "http://example.com/"; seen.push(d.baseURI, document.baseURI);' +
      'console.log(seen.join(" "));' +
      '</script>',
    1,
  );
  assert.deepEqual(logs, [
    'about:blank about:blank about:blank about:blank http://example.com/ https://example.test/page.html',
  ]);
});

test('a URL attribute in a synthetic document is as it is written where its base makes it no URL', async () => {
  // HTML 2.4.2 and 2.6.1: relative to the element's node document; WPT's
  // img-src-in-synthetic-document
  const logs = await logged(
    '<script>' +
      'var d = document.implementation.createHTMLDocument(), at = function (name, attr, value) {' +
      '  var el = d.createElement(name); el.setAttribute(attr, value); d.body.appendChild(el); return el[attr]; };' +
      'console.log([at("img", "src", "/test"), at("a", "href", "b.html"), at("iframe", "src", "https://example.com/x y"),' +
      ' new DOMParser().parseFromString("<img src=c.png>", "text/html").images[0].src].join(" "));' +
      'd.head.innerHTML = "<base href=https://example.com/dir/>";' +
      'console.log([at("img", "src", "/test"), at("link", "href", "b.css")].join(" "));' +
      '</script>',
    2,
  );
  assert.deepEqual(logs, [
    '/test b.html https://example.com/x%20y https://example.test/c.png',
    'https://example.com/test https://example.com/dir/b.css',
  ]);
});

test('Document.parseHTMLUnsafe attaches the shadow roots a template declares, parseHTML where its sanitizer keeps the template, and DOMParser none', async () => {
  // HTML 8.5.1: the two statics parse with declarative shadow roots
  // allowed, and DOMParser with them not. The safe default removes a
  // <template>, and with it the root it declared
  const logs = await logged(
    '<script>' +
      'var m = "<div><template shadowrootmode=open><span>in</span></template></div>";' +
      'console.log([Document.parseHTMLUnsafe(m), Document.parseHTML(m, { sanitizer: {} }), Document.parseHTML(m), new DOMParser().parseFromString(m, "text/html")]' +
      '  .map(function (d) { var host = d.body.firstElementChild;' +
      '    return host.shadowRoot ? host.shadowRoot.textContent : host.children.length; }).join(" "));' +
      '</script>',
    1,
  );
  assert.deepEqual(logs, ['in in 0 1']);
});

test('a details the parser made open in a DOMParser document tells toggle', async () => {
  const logs = await logged(
    '<script>' +
      'var d = new DOMParser().parseFromString("<details open></details><details></details>", "text/html");' +
      'var all = d.querySelectorAll("details");' +
      'all[0].ontoggle = function (e) { console.log("open " + e.oldState + " " + e.newState); };' +
      'all[1].ontoggle = function () { console.log("closed one told"); };' +
      'setTimeout(function () { console.log("end"); }, 50);' +
      '</script>',
    2,
  );
  assert.deepEqual(logs, ['open closed open', 'end']);
});

test('a details the page’s own parse made open tells toggle once, and one in a template nothing', async () => {
  const logs = await logged(
    '<script>var told = [];</script>' +
      '<details id="a" ontoggle="told.push(this.id + \':\' + event.newState)" open><summary>s</summary></details>' +
      '<template><details id="t" ontoggle="told.push(this.id)" open></details></template>' +
      '<script>setTimeout(function () { document.getElementById("a").open = true;' +
      ' setTimeout(function () { console.log(told.join(" ")); }, 50); }, 50);</script>',
    1,
  );
  assert.deepEqual(logs, ['a:open']);
});

test('a <style> in a document no view draws fetches its imports and hears load or error', async () => {
  const asked: string[] = [];
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body><script>' +
        'function put(css) { var d = document.implementation.createHTMLDocument();' +
        ' var s = d.createElement("style"); s.textContent = css;' +
        ' s.onload = function () { console.log("load " + css); };' +
        ' s.onerror = function () { console.log("error " + css); };' +
        ' d.head.append(s); }' +
        'put("@import url(/ok.css);"); put("@import url(/missing.css);");' +
        '</script></body></html>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
        fetch: async (request: FetchRequest): Promise<FetchResponse> => {
          asked.push(request.url);
          const ok = request.url.endsWith('/ok.css');
          return {
            url: request.url,
            status: ok ? 200 : 404,
            statusText: ok ? 'OK' : 'Not Found',
            redirected: false,
            headers: [['content-type', ok ? 'text/css' : 'text/plain']],
            body: '',
          };
        },
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (logs.length < 2 && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(asked.sort(), [
    'https://example.test/missing.css',
    'https://example.test/ok.css',
  ]);
  assert.deepEqual(logs.sort(), [
    'error @import url(/missing.css);',
    'load @import url(/ok.css);',
  ]);
});
