// A frame's own navigable, sent elsewhere from inside it: its window's
// `open(url, "_self")` (HTML 7.2.2.1, "window open steps") and a form in its
// document that targets itself (HTML 4.10.21.3, "the form's node
// navigable") navigate the frame, and not the page around it. The first
// from the frame's initial about:blank replaces it, the next pushes. WPT's
// navigating-across-documents/initial-empty-document is the check.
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

/** A page with a frame of no `src`, sent twice by `go(n)` from inside it:
 *  where the frame is as it loads, and `history.length` then. */
async function sentTwice(go: string): Promise<string[]> {
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body><script>' +
        `var go = ${go};` +
        'var i = document.createElement("iframe");' +
        'document.body.appendChild(i);' +
        'i.addEventListener("load", function () {' +
        '  console.log(i.contentWindow.location.href + " " + history.length);' +
        '  i.addEventListener("load", function () {' +
        '    console.log(i.contentWindow.location.href + " " + history.length);' +
        '  }, { once: true });' +
        '  setTimeout(function () { go(i, 2); }, 0);' +
        '}, { once: true });' +
        'go(i, 1);' +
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
          body: '<p>b',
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

test("a frame's window.open to _self navigates the frame", async () => {
  assert.deepEqual(
    await sentTwice(
      'function (i, n) { var w = i.contentWindow.open("/b.html?" + n, "_self");' +
        ' if (w !== i.contentWindow) throw new Error("not the frame"); }',
    ),
    ['https://example.test/b.html?1 1', 'https://example.test/b.html?2 2'],
  );
});

test("a form in a frame's document navigates the frame", async () => {
  assert.deepEqual(
    await sentTwice(
      'function (i, n) { var d = i.contentDocument;' +
        ' var f = d.createElement("form"); f.action = "/b.html";' +
        ' d.body.appendChild(f); var e = d.createElement("input");' +
        ' e.type = "hidden"; e.name = String(n); f.append(e); f.submit(); }',
    ),
    ['https://example.test/b.html?1= 1', 'https://example.test/b.html?2= 2'],
  );
});

test('a frame a page sends to the address about:srcdoc does not show its srcdoc again', async () => {
  // WPT's navigating-across-documents/about-srcdoc-navigation-blocked: only
  // the attribute, a step back and a reload load a srcdoc; a navigation to
  // the address is a network error, an error page of an origin of its own
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body><iframe srcdoc="<p id=p>made</p>"></iframe><script>' +
        'var i = document.querySelector("iframe");' +
        'onload = function () {' +
        '  i.onload = function () {' +
        '    i.onload = null;' +
        '    i.contentWindow.location = "about:srcdoc";' +
        '    setTimeout(function () {' +
        '      var d = i.contentDocument, p = d && d.getElementById("p");' +
        '      console.log("after " + (p ? p.textContent : d === null ? "null" : "other"));' +
        '    }, 500);' +
        '  };' +
        '  i.contentWindow.location.href = "/b.html";' +
        '};' +
        '</script></body></html>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
        fetch: async (request: FetchRequest): Promise<FetchResponse> => {
          // a network fetches no about: URL
          if (!/^https?:/.test(request.url)) throw new TypeError('failed');
          return {
            url: request.url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: [['content-type', 'text/html']],
            body: '<p>b',
          };
        },
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (logs.length < 1 && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(logs, ['after null']);
});

test('a frame given a srcdoc after it loaded shows it, and a step back to it shows it again, where about:srcdoc was fetched', async () => {
  // WPT's content-security-policy/inheritance/iframe-srcdoc-history-
  // inheritance: the navigation the attribute starts reached the host as
  // the address about:srcdoc, which it went to fetch, and the frame showed
  // an error page of no origin the page could read
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body><iframe></iframe><script>' +
        'var i = document.querySelector("iframe");' +
        'var say = function (n) { var p = i.contentDocument.getElementById("p");' +
        '  console.log(n + " " + i.contentWindow.location.href + " " + (p ? p.textContent : "none")); };' +
        'onload = function () { setTimeout(function () {' +
        '  i.onload = function () { say("set");' +
        '    setTimeout(function () {' +
        '      i.onload = function () {' +
        '        i.onload = function () { say("back"); };' +
        '        i.contentWindow.history.back();' +
        '      };' +
        '      i.contentWindow.location.href = "/b.html";' +
        '    }, 0);' +
        '  };' +
        '  i.srcdoc = "<p id=p>made</p>";' +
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
          body: '<p>b',
        }),
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (logs.length < 2 && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(logs, ['set about:srcdoc made', 'back about:srcdoc made']);
});

test("a frame's initial about:blank its location reloads is loaded again, though the Navigation API reloads nothing there", async () => {
  // WPT's content-security-policy/inheritance/location-reload: the
  // initial about:blank's Navigation API is disabled, so its `reload()`
  // did nothing, and `location.reload()` went through it, so the frame
  // heard no `load` and the test waited for good
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body><script>' +
        'var i = document.createElement("iframe");' +
        'document.body.appendChild(i);' +
        'var first = i.contentDocument;' +
        'i.onload = function () {' +
        '  console.log("reloaded " + i.contentWindow.location.href + " " +' +
        '    (i.contentDocument !== first));' +
        '};' +
        'i.contentWindow.location.reload();' +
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
  while (logs.length < 1 && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(logs, ['reloaded about:blank true']);
});

test("a frame window's eval runs with the frame's names, so location.replace in it sends the frame and not the page", async () => {
  const logs: string[] = [];
  const sent: string[] = [];
  const navigated: string[] = [];
  const result = await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body><script>' +
        'var i = document.createElement("iframe");' +
        'document.body.appendChild(i);' +
        'var w = i.contentWindow;' +
        'console.log([w.eval("window") === w, w.eval("self") === w,' +
        '  w.eval("document") === i.contentDocument, w.eval(3), w.eval("1 + 1"),' +
        '  w.eval("eval") === eval].join(" "));' +
        'i.addEventListener("load", function () {' +
        '  console.log("frame " + w.location.href + " page " + location.href);' +
        '}, { once: true });' +
        'w.eval("location.replace(\\"next.html\\")");' +
        '</script></body></html>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        navigate: (url: string) => void navigated.push(url),
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
        fetch: async (request: FetchRequest): Promise<FetchResponse> => {
          sent.push(request.url);
          return {
            url: request.url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: [['content-type', 'text/html']],
            body: '<p>next',
          };
        },
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (!logs.some((l) => l.startsWith('frame')) && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.equal(logs[0], 'true true true 3 2 true');
  assert.deepEqual(
    logs.filter((l) => l.startsWith('frame')),
    [
      'frame https://example.test/next.html page https://example.test/page.html',
    ],
  );
  assert.deepEqual(navigated, []);
  result.unmount();
});

test("a form a page's script submits in a frame's about:blank before the page lays the frame out still sends its frame there", async () => {
  const logs: string[] = [];
  const sent: string[] = [];
  const result = await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body><script>' +
        // a first frame, loaded and taken out: the second is put in at its
        // `load`, before any layout has a view drawn over it
        'var g = document.createElement("iframe");' +
        'g.src = "first.html";' +
        'g.onload = function () { g.remove(); second(); };' +
        'document.body.appendChild(g);' +
        'function second() {' +
        '  var f = document.createElement("iframe");' +
        '  f.addEventListener("load", function () {' +
        '    var doc = f.contentDocument, form = doc.body.appendChild(doc.createElement("form"));' +
        '    var submit = form.appendChild(doc.createElement("input"));' +
        '    form.action = "https://example.test/posted"; form.method = "POST";' +
        '    submit.type = "submit"; submit.click();' +
        '    f.addEventListener("load", function () {' +
        '      console.log("landed " + f.contentDocument.body.textContent);' +
        '    }, { once: true });' +
        '  }, { once: true });' +
        '  document.body.appendChild(f);' +
        '}' +
        '</script></body></html>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
        fetch: async (request: FetchRequest): Promise<FetchResponse> => {
          sent.push(`${request.method} ${request.url}`);
          return {
            url: request.url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: [['content-type', 'text/html']],
            body: request.url.endsWith('/posted') ? '<p>posted' : '<p>first',
          };
        },
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (!logs.some((l) => l.startsWith('landed')) && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.ok(
    sent.includes('POST https://example.test/posted'),
    `sent: ${sent.join(', ')}`,
  );
  assert.deepEqual(
    logs.filter((l) => l.startsWith('landed')),
    ['landed posted'],
  );
  result.unmount();
});

test("a frame's own navigation is of its document's origin, whatever page it is in, and the page's and a sandbox's of theirs", async () => {
  // WPT's service-workers/service-worker/navigation-headers: a form another
  // origin's frame posted said the page's origin was asking
  const asked: string[] = [];
  const say = (request: FetchRequest): string =>
    [
      request.method,
      request.url.replace('https://', ''),
      request.opaqueOrigin ? 'opaque' : (request.origin ?? 'client'),
      request.referrer ?? 'none',
    ].join(' ');
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body>' +
        '<iframe src="https://other.test/post"></iframe>' +
        '<iframe sandbox="allow-scripts allow-forms" src="/boxed"></iframe>' +
        '</body></html>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: () => {},
        fetch: async (request: FetchRequest): Promise<FetchResponse> => {
          asked.push(say(request));
          const path = new URL(request.url).pathname;
          return {
            url: request.url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: [['content-type', 'text/html']],
            body:
              path === '/post'
                ? '<form method="post" action="https://example.test/posted"><input name="a"></form>' +
                  '<script>onload = function () { document.forms[0].submit(); };</script>'
                : path === '/boxed'
                  ? '<form method="post" action="/unboxed"></form>' +
                    '<script>onload = function () { document.forms[0].submit(); };</script>'
                  : path === '/posted'
                    ? '<script>onload = function () { location = "https://other.test/end"; };</script>'
                    : '<p>there',
          };
        },
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (asked.length < 5 && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(asked.sort(), [
    // a document of this page's origin says so as the page does
    'GET example.test/boxed client https://example.test/page.html',
    'GET other.test/end client https://example.test/',
    'GET other.test/post client https://example.test/',
    'POST example.test/posted https://other.test https://other.test/',
    'POST example.test/unboxed opaque none',
  ]);
});
