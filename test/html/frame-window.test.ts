// A frame's window as its page and its own document see it: the window of its
// initial `about:blank` is the first document's that takes its place (HTML
// 7.4.6.2, "initialize the document object"), and its parent is one object
// however it is read (HTML 7.2.3). And what a page makes in that first
// document, which goes before any view may have drawn it.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html } from '../../src/html/index.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type { FetchRequest } from '../../src/html/scripts/host.js';
import type { ResourceRequest } from '../../src/html/index.js';
import { FONTS, RED_PNG, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** A page over documents served from `files`, and what it and its frames
 *  logged once there are `lines` of it. */
async function logged(
  body: string,
  lines: number,
  files: Record<string, string> = {},
): Promise<string[]> {
  const logs: string[] = [];
  await renderX11(
    h(Html, {
      source: `<!doctype html><body>${body}`,
      partial: false,
      baseUrl: 'https://example.test/page.html',
      onResource: async ({ kind, url }: ResourceRequest) => {
        if (kind !== 'image') return null;
        // one that comes once the frame's own document has
        if (url.includes('slow')) await new Promise((r) => setTimeout(r, 80));
        return { kind: 'image' as const, bytes: RED_PNG };
      },
      scripts: {
        log: (_level: string, text: string) => void logs.push(text),
        fetch: async ({ url }: FetchRequest) => {
          // one still on its way as the page's timers run
          if (url.includes('slow')) await new Promise((r) => setTimeout(r, 80));
          return {
            url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: [['content-type', 'text/html']] as [string, string][],
            body: files[new URL(url).pathname] ?? '',
          };
        },
      },
    }),
    FONTS ? { width: 400, height: 300, fonts: FONTS } : { backend: 'mock' },
  );
  const end = Date.now() + 15000;
  while (logs.length < lines && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  return logs.map((l) => l.replace(/^(?:\[frame [^\]]*\] )+/, ''));
}

test('a frame’s parent is one object, its own window and parent among its members', async () => {
  // WPT's same_origin_parentage
  assert.deepEqual(
    await logged('<iframe src="/child.html"></iframe>', 2, {
      '/child.html':
        '<iframe src="/grandchild.html"></iframe><script>console.log("child", ' +
        'parent !== window, parent.parent === parent, parent.self === parent, top === parent, ' +
        // the parent's own methods, called on it
        'parent.matchMedia("all").matches)</script>',
      '/grandchild.html':
        '<script>console.log("grandchild", parent !== window, ' +
        'parent.parent !== parent, parent.window === parent, top === parent.parent)</script>',
    }),
    ['child true true true true true', 'grandchild true true true true'],
  );
});

test('what a page puts on a frame’s window before its document comes is there for that document’s scripts, once', async () => {
  // WPT's resource-selection-source-media-env-change sets what the frame's
  // script calls straight after the frame goes in
  assert.deepEqual(
    await logged(
      '<iframe src="/one.html"></iframe><script>var w = window[0];' +
        'w.told = function (x) { console.log("told", x); };' +
        'w.addEventListener("ping", function () { console.log("ping"); });' +
        'w.onpong = 1; w.onmessage = function (e) { console.log(e.data); };' +
        '</script>',
      4,
      {
        '/one.html':
          '<script>told(typeof told); dispatchEvent(new Event("ping"));' +
          'postMessage("message", "*");' +
          'onmessage = (function (was) { return function (e) { was(e); location.href = "/two.html"; }; })(onmessage);</script>',
        '/two.html': '<script>console.log("two", typeof told)</script>',
      },
    ),
    ['told function', 'ping', 'message', 'two undefined'],
  );
});

test('an image a page makes in a frame’s first document loads, though the frame’s own document takes that one’s place', async () => {
  // WPT's image-decode-iframe
  assert.deepEqual(
    await logged(
      '<iframe id="f" srcdoc="x"></iframe><script>' +
        'var img = f.contentDocument.createElement("img"); img.src = "/slow.png";' +
        'img.onload = function () { console.log("load"); f.remove();' +
        '  img.decode().then(null, function (e) { console.log(e.name); }); };' +
        '</script>',
      2,
    ),
    ['load', 'EncodingError'],
  );
});

test('an image a page writes into a frame’s first document has its size as it hears load', async () => {
  // WPT's srcset-natural-size-in-dynamic-iframe
  assert.deepEqual(
    await logged(
      '<script>var f = document.createElement("iframe"); f.onload = function () {' +
        ' f.contentDocument.body.innerHTML = "<img srcset=\'/a.png 256w\'>";' +
        ' var img = f.contentDocument.querySelector("img");' +
        ' img.onload = function () { console.log(img.naturalWidth > 0, img.naturalHeight > 0); }; };' +
        'document.body.appendChild(f);</script>',
      1,
    ),
    ['true true'],
  );
});

test('an image a page writes into a document a frame already shows is laid out as it hears load', async () => {
  // WPT's quirks/percentage-height-calculation: a percentage of nothing is
  // auto in a standards-mode document, and so the image's own height
  assert.deepEqual(
    await logged(
      '<iframe id="f" style="height: 200px"></iframe><script>onload = function () { var d = f.contentDocument;' +
        ' d.open(); d.write("<!doctype html><body>"); d.close();' +
        ' var next = function (n) {' +
        '  d.body.innerHTML = "<img src=\'/a.png\' height=100%>";' +
        '  var img = d.images[0]; img.addEventListener("load", function () { Promise.resolve().then(function () {' +
        '   console.log(img.naturalHeight + "px" === f.contentWindow.getComputedStyle(img).height);' +
        '   if (n) next(n - 1); }); }); }; next(2); };</script>',
      3,
    ),
    ['true', 'true', 'true'],
  );
});

test('an image on its way in a frame’s document is told nothing once open() stops it loading', async () => {
  // WPT's abort-while-navigating (image loading): the page's own view had
  // loaded it, and told its load
  assert.deepEqual(
    await logged(
      '<iframe id="f" src="/slow.html"></iframe><script>' +
        'var make = function (name) { var img = f.contentDocument.createElement("img");' +
        '  img.src = "/slow.png?" + name;' +
        '  img.onload = img.onerror = function (e) { console.log(name, e.type); }; };' +
        'make("before");' +
        'setTimeout(function () { f.contentDocument.open(); make("after"); }, 0);' +
        '</script>',
      1,
    ),
    ['after load'],
  );
});

test('an embed that shows a drawing is its size when it hears load, and an object of a javascript: URL hears error', async () => {
  // WPT's embed-change-src-2 and object-allowed-schemas
  assert.deepEqual(
    await logged(
      '<script>var e = document.body.appendChild(document.createElement("embed"));' +
        'e.onload = function () { console.log(e.getBoundingClientRect().width);' +
        '  var o = document.createElement("object");' +
        '  o.onload = o.onerror = function (ev) { console.log(ev.type); };' +
        '  o.data = "javascript:1"; document.body.append(o); };' +
        `e.src = 'data:image/svg+xml,<svg height="100" width="100" xmlns="http://www.w3.org/2000/svg"/>';` +
        '</script>',
      2,
    ),
    ['100', 'error'],
  );
});

test('an option of a drop-down in a frame no view has drawn takes no focus', async () => {
  // WPT's canvas-descendants-focusability-006
  assert.deepEqual(
    await logged(
      '<script>var f = document.body.appendChild(document.createElement("iframe"));' +
        'var d = f.contentDocument;' +
        'd.body.innerHTML = "<select><option id=x tabindex=-1></option></select><div id=y tabindex=-1></div>";' +
        '["x", "y"].forEach(function (id) { var e = d.getElementById(id); e.focus();' +
        '  console.log(id, d.activeElement === e); });</script>',
      2,
    ),
    ['x false', 'y true'],
  );
});

test('an image another frame’s realm made tells it load where it is moved to a document with no realm of its own', async () => {
  // WPT's image-loading-lazy-move-into-script-disabled-iframe
  assert.deepEqual(
    await logged(
      '<iframe id="a" src="/a.html"></iframe><iframe id="b" sandbox="allow-same-origin"></iframe><script>' +
        'onload = function () { var img = a.contentDocument.querySelector("img");' +
        '  b.contentDocument.body.append(img);' +
        '  img.addEventListener("load", function () { console.log("load", img.complete); }); };' +
        '</script>',
      1,
      {
        '/a.html':
          '<div style="height:9000px"></div><img loading="lazy" src="/slow.png"><script>1</script>',
      },
    ),
    ['load true'],
  );
});

test('an element a page puts in a document another realm runs is scrolled into view there', async () => {
  // WPT's image-loading-lazy-move-document
  assert.deepEqual(
    await logged(
      '<iframe id="a" src="/a.html"></iframe><script>onload = function () {' +
        '  var s = a.contentDocument.getElementById("s");' +
        '  var end = document.createElement("p"); s.append(end); end.scrollIntoView();' +
        '  a.contentWindow.said(); };</script>',
      1,
      {
        '/a.html':
          '<div id="s" style="height:50px;overflow:auto"><div style="height:900px"></div></div>' +
          '<script>function said() { console.log(s.scrollTop > 800); }</script>',
      },
    ),
    ['true'],
  );
});
