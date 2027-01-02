// What a page's script hears of an `<img>`: `load` and `error`, `complete`,
// the size of its image and what `decode()` waits for, in the document and
// out of it (`HtmlViewNode.askImage`, HTML 4.8.4.3).
//
// This file does not load the engine ahead of the first page: the first test
// is an image that came to something before the engine's chunk was in, which
// `useScripts` keeps for the page.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, cleanup, renderX11, screen, waitFor } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';

import { owedClock } from '../../src/html/node.js';
import { holdClock } from '../held-clock.js';
import { Html, useHtmlHandle } from '../../src/html/index.js';
import type {
  HtmlHandle,
  HtmlProps,
  ResourceRequest,
  ResourceResult,
} from '../../src/html/index.js';
import type { Rect } from 'react-x11';
import type { HtmlViewNode } from '../../src/html/node.js';
import {
  FONTS,
  RED_PNG,
  bytesApart,
  findById,
  h,
  imagesIn,
  metric,
  rebuilt,
  snapshot,
  solidPng,
  view,
  withForeignObjects,
} from './harness.js';

afterEach(cleanup);

const PAGE = 'https://example.test/dir/page.html';

/** The image bytes a page's URLs answer with, by the file's name. */
type Images = Record<string, Uint8Array | Promise<Uint8Array | null>>;

interface Page {
  handle: HtmlHandle;
  /** Every image asked of the host, by the file's name. */
  asked: string[];
  log(): string[];
  /** The pane, scrolled to `y` and to `x`, and the frames after it. */
  scroll(y: number, x?: number): Promise<void>;
}

function textOf(node: { children?: unknown[]; data?: string }): string {
  if (typeof node.data === 'string') return node.data;
  return (node.children ?? []).map((n) => textOf(n as never)).join('');
}

/** What a page's `log()` wrote, a line an entry. */
const LOG =
  '<pre id="log"></pre><script>function log() {' +
  '  document.getElementById("log").textContent +=' +
  '    Array.prototype.join.call(arguments, " ") + "\\n"; }</script>';

async function show(
  source: string,
  images: Images = {},
  props: Partial<HtmlProps> = {},
  scale = 1,
): Promise<Page> {
  const out = { asked: [] as string[] } as Page;
  const name = (url: string): string => url.slice(url.lastIndexOf('/') + 1);
  const onResource = (
    request: ResourceRequest,
  ): ResourceResult | null | Promise<ResourceResult | null> => {
    if (request.kind !== 'image') return null;
    const file = name(request.url);
    out.asked.push(file);
    const found = images[file];
    if (!found) return null;
    if (found instanceof Uint8Array) return { kind: 'image', bytes: found };
    return found.then((bytes) => bytes && { kind: 'image', bytes });
  };
  function Shown() {
    const handle = useHtmlHandle();
    out.handle = handle;
    return h(
      'box',
      {
        'data-testname': 'pane',
        style: { width: 400, height: 300, overflow: 'scroll' },
      },
      h(Html, {
        source: LOG + source,
        partial: false,
        baseUrl: PAGE,
        scripts: true,
        onResource,
        ref: handle.ref,
        ...props,
      }),
    );
  }
  await renderX11(
    h(Shown),
    FONTS
      ? { width: 440, height: 400, fonts: FONTS, scale }
      : { backend: 'mock', scale },
  );
  out.log = () => {
    const el = findById(out.handle.document, 'log');
    return el
      ? textOf(el as never)
          .split('\n')
          .filter(Boolean)
      : [];
  };
  out.scroll = async (y, x = 0) => {
    const pane = screen.getByTestName('pane') as unknown as {
      scrollTo(to: { x: number; y: number }): void;
    };
    await act(() => pane.scrollTo({ x, y }));
    await act();
    await turns();
  };
  return out;
}

/** Let the page's turns run until `lines` lines are logged, and those. */
async function logged(page: Page, lines: number): Promise<string[]> {
  const end = Date.now() + 5000;
  while (page.log().length < lines && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 5)));
  }
  return page.log();
}

/** Let the page's turns run until `files` are asked for, and those. */
async function asked(page: Page, files: number): Promise<string[]> {
  const end = Date.now() + 5000;
  while (page.asked.length < files && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 5)));
  }
  return page.asked;
}

/** A few of the page's turns, for what is not to happen. */
async function turns(): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await act(() => new Promise((r) => setTimeout(r, 2)));
  }
}

/** A promise a test settles, and its answer. */
function held<T>(): { promise: Promise<T>; answer(value: T): void } {
  let answer!: (value: T) => void;
  const promise = new Promise<T>((done) => (answer = done));
  return { promise, answer };
}

test('an image that came to something before the engine was in is heard by the handler in its markup', async () => {
  const page = await show(
    '<img src="a.png" onload="log(\'loaded\', this.complete, this.naturalWidth)">',
    { 'a.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 1), ['loaded true 10']);
});

test('new Image() loads its image out of the document, and is told what it came to', async () => {
  const bytes = held<Uint8Array | null>();
  const page = await show(
    '<script>var i = new Image();' +
      'log("before", i.complete, i.currentSrc === "", i.naturalWidth);' +
      'i.onload = function () { log("load", i.complete, i.naturalWidth, i.naturalHeight, i.width, i.height, i.currentSrc); };' +
      'i.onerror = function () { log("error"); };' +
      'i.src = "b.png";' +
      'log("asked", i.complete, i.currentSrc === "");</script>',
    { 'b.png': bytes.promise },
  );
  assert.deepEqual(await logged(page, 2), [
    'before true true 0',
    'asked false true',
  ]);
  bytes.answer(solidPng(6, 4, [0, 128, 0]));
  assert.equal(
    (await logged(page, 3))[2],
    'load true 6 4 6 4 https://example.test/dir/b.png',
  );
});

test('an image that fails is an error, complete, and has no size', async () => {
  const page = await show(
    '<script>var i = new Image();' +
      'i.onload = function () { log("load"); };' +
      'i.onerror = function () { log("error", i.complete, i.naturalWidth, i.width, i.currentSrc.slice(-8)); };' +
      'i.src = "none.png";</script>',
  );
  assert.deepEqual(await logged(page, 1), ['error true 0 0 none.png']);
});

test("a broken image's width and height are its alt text's as it is drawn", async () => {
  // WPT's the-img-element/current-pixel-density/error: an inline box, which
  // computes to no size, has its content's (HTML 4.8.4.3.15)
  const page = await show(
    '<style>#i,span{padding:0 7px;border:2px solid}</style>' +
      '<img id="i" src="none.png" alt="testing"><span>testing</span>' +
      '<script>onload = function () {' +
      '  var i = document.getElementById("i");' +
      '  var s = document.querySelector("span");' +
      '  log(i.width > 0, i.width === s.offsetWidth - 18,' +
      '    i.height === s.offsetHeight - 4, i.naturalWidth); };</script>',
  );
  assert.deepEqual(await logged(page, 1), ['true true true 0']);
});

test('an image the document has is there as it is asked for, and still heard of a task later', async () => {
  const page = await show(
    '<script>var i = new Image();' +
      'i.onload = function () {' +
      '  var j = new Image(); j.src = "a.png";' +
      '  log("here", j.complete, j.naturalWidth, j.currentSrc.slice(-5));' +
      '  j.onload = function () { log("load"); };' +
      '};' +
      'i.src = "a.png";</script>',
    { 'a.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 2), ['here true 10 a.png', 'load']);
});

test('currentSrc is what an update selected from the microtask it runs in, an <img> put in a <picture> among them', async () => {
  // WPT's current-request-microtask and img-picture-ancestor: a relevant
  // mutation's update runs a microtask on (HTML 4.8.4.3.4), and a page's
  // microtask queued after the change runs after it
  const page = await show(
    '<script>var picture = document.createElement("picture");' +
      'var no = document.createElement("source");' +
      'no.media = "not all"; no.srcset = "a.png";' +
      'var yes = document.createElement("source");' +
      'yes.media = "all"; yes.srcset = "b.png";' +
      'picture.append(no, yes);' +
      'var img = document.createElement("img"); img.src = "c.png";' +
      'var shown = function () {' +
      '  return "[" + img.currentSrc.split("/").pop() + "]"; };' +
      'log("set", shown());' +
      'queueMicrotask(function () {' +
      '  log("run", shown());' +
      '  picture.append(img); log("put", shown());' +
      '  queueMicrotask(function () { log("chosen", shown()); });' +
      '});</script>',
    { 'a.png': RED_PNG, 'b.png': RED_PNG, 'c.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 4), [
    'set []',
    'run [c.png]',
    'put [c.png]',
    'chosen [b.png]',
  ]);
});

test("of two changes to an <img> in one task, only the last one's update reads what it selects", async () => {
  // WPT's current-request-microtask-002: an update started after another
  // takes its place (HTML 4.8.4.3.4)
  const page = await show(
    '<script>var img = new Image();' +
      'var shown = function () {' +
      '  return "[" + img.currentSrc.split("/").pop() + "]"; };' +
      'img.src = "a.png";' +
      'queueMicrotask(function () { log("between", shown()); });' +
      'img.srcset = "b.png";' +
      'queueMicrotask(function () { log("after", shown()); });</script>',
    { 'a.png': RED_PNG, 'b.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 2), ['between []', 'after [b.png]']);
});

test('currentSrc is no URL at once where an <img> has no src left to select', async () => {
  // WPT's remove-attribute-src, as the three engines clear it
  const page = await show(
    '<script>var i = new Image();' +
      'i.onload = function () {' +
      '  log("here", i.currentSrc.slice(-5));' +
      '  i.removeAttribute("src"); log("gone", "[" + i.currentSrc + "]");' +
      '};' +
      'i.src = "a.png";</script>',
    { 'a.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 2), ['here a.png', 'gone []']);
});

test('bytes that decode to nothing are an error: the test a page makes for a format', async () => {
  const page = await show(
    '<script>var i = new Image();' +
      'i.onload = function () { log("load", i.width > 0 && i.height > 0); };' +
      'i.onerror = function () { log("error"); };' +
      'i.src = "broken.png";</script>',
    { 'broken.png': new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]) },
  );
  assert.deepEqual(await logged(page, 1), ['error']);
});

test('an empty src is an error, and no src at all is nothing to hear of', async () => {
  const page = await show(
    '<script>var i = new Image();' +
      'i.onerror = function () { log("error", i.complete); };' +
      'i.src = "";' +
      'var j = new Image();' +
      'j.onerror = j.onload = function () { log("heard"); };' +
      'j.alt = "x";' +
      'log("none", j.complete);</script>',
  );
  assert.deepEqual(await logged(page, 2), ['none true', 'error true']);
  await turns();
  assert.equal(page.log().length, 2);
});

test('an <img src=""> in the markup is an error a script after it hears, and an empty srcset or a bare <picture> is told nothing', async () => {
  const page = await show(
    '<img id="a" src=""><img id="b" srcset=""><picture><img id="c"></picture>' +
      '<script>for (const id of ["a", "b", "c"]) {' +
      '  const img = document.getElementById(id);' +
      '  img.onerror = img.onload = function (e) { log(id, e.type); };' +
      '}</script>',
  );
  assert.deepEqual(await logged(page, 1), ['a error']);
  await turns();
  assert.deepEqual(page.log(), ['a error']);
});

test('of two sources set in one task, only the last is told', async () => {
  const page = await show(
    '<script>var i = new Image();' +
      'i.onload = function () { log("load", i.currentSrc.slice(-5)); };' +
      'i.src = "a.png";' +
      'i.src = "b.png";</script>',
    { 'a.png': RED_PNG, 'b.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 1), ['load b.png']);
  await turns();
  assert.equal(page.log().length, 1);
});

test('a source set again loads again, as a page that retries one expects', async () => {
  const page = await show(
    '<script>var i = new Image(), n = 0;' +
      'i.onload = function () { log("load"); if (++n < 2) i.src = i.src; };' +
      'i.src = "a.png";</script>',
    { 'a.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 2), ['load', 'load']);
  await turns();
  assert.equal(page.log().length, 2);
  assert.deepEqual(page.asked, ['a.png'], 'the image is the one the store has');
});

test('an image in the markup is heard once, by the capture a lazy loader listens with', async () => {
  const page = await show(
    '<script>document.addEventListener("load", function (e) {' +
      '  log("captured", e.target.id, e.bubbles); }, true);</script>' +
      '<img id="a" src="a.png" onload="log(\'load\', this.id)">',
    { 'a.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 2), ['captured a false', 'load a']);
  await act(() => page.handle.refresh());
  await turns();
  assert.equal(page.log().length, 2);
});

test('a script that changes an image in the document is told of the new one', async () => {
  const page = await show(
    '<img id="a" src="a.png" onload="log(\'load\', this.currentSrc.slice(-5))">' +
      '<script>window.addEventListener("load", function () {' +
      '  document.getElementById("a").src = "b.png"; });</script>',
    { 'a.png': RED_PNG, 'b.png': solidPng(3, 3, [0, 0, 255]) },
  );
  assert.deepEqual(await logged(page, 2), ['load a.png', 'load b.png']);
});

test('an image button a script makes fetches its src and hears load or error, as an image does', async () => {
  // HTML 4.10.5.1.20: an <input type=image> is an image of its own. WPT's
  // fetch/metadata input-image tests wait on its onload before they look
  // at what the request said, and every one timed out
  const page = await show(
    '<script>window.addEventListener("load", function () {' +
      '  var a = document.createElement("input"); a.type = "image";' +
      '  document.body.appendChild(a);' +
      '  a.onload = function () { log("load", a.src.slice(-5)); ' +
      '    var b = document.createElement("input"); b.type = "image";' +
      '    document.body.appendChild(b);' +
      '    b.onerror = function () { log("error"); };' +
      '    b.setAttribute("src", "none.png"); };' +
      '  a.setAttribute("src", "a.png");' +
      '});</script>',
    { 'a.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 2), ['load a.png', 'error']);
  assert.ok(page.asked.includes('a.png'));
});

test('an image button the markup made hears what its src came to', async () => {
  // WPT's jpegxl/html-input-image: one a script made was told, and the
  // parser's never was
  const page = await show(
    '<input type="image" src="a.png" onload="log(\'load\')">' +
      '<input type="image" src="none.png" onerror="log(\'error\')">',
    { 'a.png': RED_PNG },
  );
  assert.deepEqual((await logged(page, 2)).sort(), ['error', 'load']);
});

test('an SVG <image> asks for what its href names and hears load or error, in a drawing and out of the document', async () => {
  // SVG 2, 12.3 and 15.9: an <image> fetches its href, or its xlink:href,
  // and fires load or error at itself as an <img> does. None was asked
  // for, so WPT's image-load-error-events timed out, and every reftest
  // that waits on an <image>'s onload drew what it had before
  const page = await show(
    '<svg><image id="i" href="a.png" onload="log(\'markup\')"/></svg>' +
      '<script>window.addEventListener("load", function () {' +
      '  var ns = "http://www.w3.org/2000/svg";' +
      '  var b = document.createElementNS(ns, "image");' +
      '  b.onload = function () {' +
      '    log("detached");' +
      '    var c = document.createElementNS(ns, "image");' +
      '    document.querySelector("svg").appendChild(c);' +
      '    c.onerror = function () {' +
      '      log("error");' +
      '      var i = document.getElementById("i");' +
      '      i.onload = function () { log("again"); };' +
      '      i.setAttribute("href", "c.png");' +
      '    };' +
      '    c.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href",' +
      '      "none.png");' +
      '  };' +
      '  b.setAttribute("href", "b.png");' +
      '});</script>',
    { 'a.png': RED_PNG, 'b.png': RED_PNG, 'c.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 4), [
    'markup',
    'detached',
    'error',
    'again',
  ]);
  assert.deepEqual(
    page.asked.filter((f) => f.endsWith('.png')),
    ['a.png', 'b.png', 'none.png', 'c.png'],
  );
});

test("an SVG <image>'s crossOrigin is its crossorigin attribute, and asks for it by CORS", async () => {
  // WPT's svg/embedded/image-crossorigin: the property was none of the
  // element's, so what it asked for tainted the canvas it was drawn on
  const page = await show(
    '<script>window.addEventListener("load", function () {' +
      '  var i = document.createElementNS("http://www.w3.org/2000/svg", "image");' +
      '  var was = i.crossOrigin; i.setAttribute("href", "a.png");' +
      '  i.crossOrigin = "anonymous";' +
      '  log([was, i.getAttribute("crossorigin"), i.crossOrigin].join());' +
      '  i.crossOrigin = "Use-Credentials"; log(i.crossOrigin);' +
      '  i.setAttribute("crossorigin", "x"); log(i.crossOrigin);' +
      '  i.crossOrigin = null; log(String(i.hasAttribute("crossorigin")));' +
      '});</script>',
    { 'a.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 4), [
    ',anonymous,anonymous',
    'use-credentials',
    'anonymous',
    'false',
  ]);
});

test('a <use> of another document hears load or error once it is settled, and one of its own document nothing', async () => {
  // SVG 2, 15.9; WPT's use-external-resource-with-revalidation waits on the
  // `load` of each `<use>` it puts in, and use-load-error-events on both
  const page = await show(
    '<svg><rect id="here"/><use href="a.svg#g" onload="log(\'markup\')"/></svg>' +
      '<script>window.addEventListener("load", function () {' +
      '  var svg = document.querySelector("svg");' +
      '  function use(name, href) {' +
      '    var u = document.createElementNS("http://www.w3.org/2000/svg", "use");' +
      '    u.onload = function () { log(name + " load"); next(); };' +
      '    u.onerror = function () { log(name + " error"); next(); };' +
      '    svg.appendChild(u).setAttribute("href", href);' +
      '  }' +
      '  var steps = [["same", "a.svg#g"], ["other", "b.svg#g"], ["whole", "d.svg"], ["gone", "none.svg#g"],' +
      '    ["pixels", "c.png#g"], ["data", "data:image/svg+xml,<svg/>#g"]];' +
      '  function next() { var s = steps.shift(); if (s) use(s[0], s[1]); else log("end"); }' +
      '  use("own", "#here"); use("nothing", "#none"); next();' +
      '});</script>',
    {
      'a.svg': COLORS_SVG,
      'b.svg': COLORS_SVG,
      'c.png': RED_PNG,
      'd.svg': COLORS_SVG,
    },
  );
  assert.deepEqual(await logged(page, 8), [
    'markup',
    'same load',
    'other load',
    'whole load',
    'gone error',
    'pixels error',
    'data error',
    'end',
  ]);
  assert.deepEqual(
    page.asked.filter((f) => /\.(?:svg|png)$/.test(f)),
    ['a.svg', 'b.svg', 'd.svg', 'none.svg', 'c.png'],
  );
});

/** An SVG image of two boxes, the one its URL's fragment names shown, as
 *  WPT's `/images/colors.svg` is. */
const COLORS_SVG = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50">' +
    '<style>use:not(:target) { display: none; }</style><defs>' +
    '<rect id="g" fill="#00ff00" width="100" height="50"/>' +
    '<rect id="r" fill="#ff0000" width="100" height="50"/></defs>' +
    '<use id="green" href="#g"/><use id="red" href="#r"/></svg>',
);

/** What a page's canvas reads at 40,40 after drawing an image, as
 *  `r,g,b,a`. */
const DRAWN_AT =
  '<script>function drawn(img, x) {' +
  '  x.clearRect(0, 0, 100, 50); x.drawImage(img, 0, 0);' +
  '  return Array.prototype.join.call(x.getImageData(40, 40, 1, 1).data, ",");' +
  '}</script>';

/** The host for `COLORS_SVG`: `moved.svg` redirects to it at `#green`. */
function colorsHost(request: ResourceRequest): ResourceResult | null {
  if (request.kind !== 'image') return null;
  if (request.url.endsWith('/moved.svg')) {
    return {
      kind: 'image',
      bytes: COLORS_SVG,
      url: new URL('colors.svg#green', PAGE).href,
      redirects: [request.url],
    };
  }
  return { kind: 'image', bytes: COLORS_SVG };
}

test("an <img> of an SVG image is drawn on a page's canvas, at the fragment a redirect landed it at", async (t) => {
  // HTML 4.12.5.1.14 draws an image at its natural size, and a canvas
  // reads an <img>'s pixels at once, which a drawing had none of: every
  // SVG image drew nothing. And its `:target` is the fragment the request
  // carried to where it landed (Fetch 4.4), which WPT's
  // subresource-fragments reads
  if (!FONTS)
    return t.skip(
      'a drawing is read off a surface, which the mock has none of',
    );
  const page = await show(
    DRAWN_AT +
      '<img id="a" src="colors.svg#green"><img id="b" src="moved.svg">' +
      '<canvas width="100" height="50"></canvas>' +
      '<script>window.addEventListener("load", function () {' +
      '  var x = document.querySelector("canvas").getContext("2d");' +
      '  log("fragment", drawn(document.getElementById("a"), x));' +
      '  log("redirected", drawn(document.getElementById("b"), x));' +
      '});</script>',
    {},
    { onResource: colorsHost },
  );
  assert.deepEqual(await logged(page, 2), [
    'fragment 0,255,0,255',
    'redirected 0,255,0,255',
  ]);
});

test("an SVG image's filtered elements are drawn, filtered, on a page's canvas", async (t) => {
  // the raster a canvas draws is made as a paint draws the image, its
  // `<filter>`s run over what is read back of each element, where it drew
  // nothing of them (the reference pages of WPT's 2d.layer.global-states.filter)
  if (!FONTS)
    return t.skip(
      'a drawing is read off a surface, which the mock has none of',
    );
  const svg = new TextEncoder().encode(
    '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50">' +
      '<filter id="f" x="0" y="0" width="1" height="1">' +
      '<feFlood flood-color="#00ff00"/></filter>' +
      '<rect width="100" height="50" fill="red" filter="url(#f)"/></svg>',
  );
  const page = await show(
    DRAWN_AT +
      '<script>var img = new Image(); img.onload = function () {' +
      '  var c = document.createElement("canvas"); c.width = 100; c.height = 50;' +
      '  log("drawn", drawn(img, c.getContext("2d")));' +
      '}; img.src = "flood.svg";</script>',
    {},
    {
      onResource: (request: ResourceRequest) =>
        request.kind === 'image' ? { kind: 'image', bytes: svg } : null,
    },
  );
  assert.deepEqual(await logged(page, 1), ['drawn 0,255,0,255']);
});

test('an SVG image a script loads out of the document is drawn on a canvas it makes after', async (t) => {
  // a document with no canvas, whose script makes one only once the image
  // is in: an image in no document is one a script means to draw or keep
  if (!FONTS)
    return t.skip(
      'a drawing is read off a surface, which the mock has none of',
    );
  const page = await show(
    DRAWN_AT +
      '<script>var img = new Image(); img.onload = function () {' +
      '  var c = document.createElement("canvas"); c.width = 100; c.height = 50;' +
      '  log("drawn", drawn(img, c.getContext("2d")));' +
      '}; img.src = "colors.svg#green";</script>',
    {},
    { onResource: colorsHost },
  );
  assert.deepEqual(await logged(page, 1), ['drawn 0,255,0,255']);
});

test("a canvas draws an SVG image with the parameters its <img> or its URL hands it, and a blob URL's at its fragment", async (t) => {
  // the raster a canvas draws is of the drawing the <img> shows, which its
  // `link-parameters` and the URL's `param()`s make one of its own (CSS
  // Linked Parameters 1), and a blob URL is found without its fragment
  // (File API 8.3.2): WPT's drawimage_svg_image_view_fragment
  if (!FONTS)
    return t.skip(
      'a drawing is read off a surface, which the mock has none of',
    );
  const markup =
    '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50">' +
    '<rect width="100" height="50" fill="env(--c, red)"/>' +
    '<rect x="100" width="100" height="50" fill="blue"/></svg>';
  const page = await show(
    DRAWN_AT +
      '<canvas width="100" height="50"></canvas><script>' +
      `var markup = ${JSON.stringify(markup).replace(/<\//g, '<\\/')};` +
      'var x = document.querySelector("canvas").getContext("2d");' +
      'function load(name, src, style) {' +
      '  return new Promise(function (go) {' +
      '    var img = document.createElement("img");' +
      '    if (style) { img.setAttribute("style", style); document.body.appendChild(img); }' +
      '    img.onload = function () { x.clearRect(0, 0, 100, 50); log(name, drawn(img, x)); go(); };' +
      '    img.onerror = function () { log(name, "error"); go(); };' +
      '    img.src = src;' +
      '  });' +
      '}' +
      'window.addEventListener("load", function () {' +
      '  var blob = URL.createObjectURL(new Blob([markup], { type: "image/svg+xml" }));' +
      '  load("plain", "a.svg")' +
      '    .then(function () { return load("param", "a.svg#:~:param(--c: lime)"); })' +
      '    .then(function () { return load("style", "a.svg", "link-parameters: param(--c: lime)"); })' +
      '    .then(function () { return load("blob", blob + "#svgView(viewBox(100,0,100,50))"); });' +
      '});</script>',
    {},
    {
      onResource: (request: ResourceRequest) =>
        request.kind === 'image'
          ? { kind: 'image', bytes: new TextEncoder().encode(markup) }
          : null,
    },
  );
  assert.deepEqual(await logged(page, 4), [
    'plain 255,0,0,255',
    'param 0,255,0,255',
    'style 0,255,0,255',
    'blob 0,0,255,255',
  ]);
});

test('an SVG image in the page before it made a canvas is had as a bitmap, and is drawn from then on', async (t) => {
  // such an image has no raster as the canvas is made: createImageBitmap
  // waits for one (WPT's createImageBitmap-svg-view-fragment), and a canvas
  // that asked for one finds it at a later draw
  if (!FONTS)
    return t.skip(
      'a drawing is read off a surface, which the mock has none of',
    );
  const page = await show(
    DRAWN_AT +
      '<img id="a" src="colors.svg#green">' +
      '<script>window.addEventListener("load", function () {' +
      '  var c = document.createElement("canvas"); c.width = 100; c.height = 50;' +
      '  var x = c.getContext("2d"), a = document.getElementById("a");' +
      '  x.drawImage(a, 0, 0);' +
      '  createImageBitmap(a).then(function (b) {' +
      '    log("bitmap", b.width, b.height, drawn(b, x));' +
      '    x.clearRect(0, 0, 100, 50);' +
      '    log("image", drawn(a, x));' +
      '  });' +
      '});</script>',
    {},
    { onResource: colorsHost },
  );
  const [bitmap, image] = await logged(page, 2);
  assert.match(bitmap, /^bitmap \d+ \d+ 0,255,0,255$/);
  assert.equal(image, 'image 0,255,0,255');
});

test("an image's crossorigin or referrerpolicy set to another value of the state it is in loads nothing again", async () => {
  // HTML 4.8.4.3.8's relevant mutations are of those two's states: once
  // `referrerPolicy` reflected its attribute, every set of it loaded the
  // image again, as WPT's `relevant-mutations` found
  const page = await show(
    '<img id="a" src="a.png" crossorigin referrerpolicy="no-referrer" onload="log(\'load\')">' +
      '<script>window.addEventListener("load", function () {' +
      '  var a = document.getElementById("a");' +
      '  a.crossOrigin = "anonymous"; a.setAttribute("crossorigin", "x");' +
      '  a.referrerPolicy = "NO-REFERRER";' +
      '  setTimeout(function () { log("then"); a.referrerPolicy = "origin"; }, 20);' +
      '});</script>',
    { 'a.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 3), ['load', 'then', 'load']);
});

test('the window is loaded after the images, in the document and out of it', async () => {
  const late = held<Uint8Array | null>();
  const page = await show(
    '<img src="a.png" onload="log(\'in\')">' +
      '<script>var i = new Image(); i.onload = function () { log("out"); };' +
      'i.src = "late.png";' +
      'window.addEventListener("load", function () { log("window"); });</script>',
    { 'a.png': RED_PNG, 'late.png': late.promise },
  );
  assert.deepEqual(await logged(page, 1), ['in']);
  await turns();
  assert.equal(page.log().length, 1, 'the page waits for the image it made');
  late.answer(RED_PNG);
  assert.deepEqual(await logged(page, 3), ['in', 'out', 'window']);
});

test("an <img>'s width is its content box where it is drawn, and else its attribute, read as a non-negative integer, or its natural size", async () => {
  const page = await show(
    '<img id="a" src="a.png" style="border: 5px solid; padding: 3px">' +
      '<div style="display: none"><img id="b" src="a.png"></div>' +
      '<script>window.addEventListener("load", function () {' +
      '  var a = document.getElementById("a"), b = document.getElementById("b");' +
      '  var c = new Image(); c.src = "a.png";' +
      '  var out = [a.width, b.width];' +
      '  ["0", "10px", "50%", "0.5", "-0", "-10", "x"].forEach(function (v) {' +
      '    c.setAttribute("width", v); out.push(c.width); });' +
      '  log(out.join(" "));' +
      '});</script>',
    { 'a.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 1), ['10 10 0 10 50 0 0 10 10']);
});

test('an SVG image with no size of its own is 300 by 150 to a page, or as its ratio makes it', async () => {
  const svg = (attrs: string) =>
    new TextEncoder().encode(
      `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}><rect width="10" height="10"/></svg>`,
    );
  const page = await show(
    '<script>window.addEventListener("load", function () {' +
      '  var out = [];' +
      '  document.querySelectorAll("img").forEach(function (i) {' +
      '    out.push(i.naturalWidth + "x" + i.naturalHeight); });' +
      '  log(out.join(" "));' +
      '});</script>' +
      '<img src="none.svg"><img src="wide.svg"><img src="tall.svg"><img src="w.svg">',
    {
      'none.svg': svg(''),
      'wide.svg': svg('viewBox="0 0 400 100"'),
      'tall.svg': svg('viewBox="0 0 100 200"'),
      'w.svg': svg('width="90" viewBox="0 0 100 200"'),
    },
  );
  assert.deepEqual(await logged(page, 1), ['300x150 300x75 75x150 90x180']);
});

test("an image an <img> goes on from before it came holds the window's load no more", async () => {
  const late = held<Uint8Array | null>();
  const page = await show(
    '<img id="a" src="a.png">' +
      '<script>var a = document.getElementById("a");' +
      'window.addEventListener("load", function () { log("load", a.complete); });' +
      'a.src = "";</script>',
    { 'a.png': late.promise },
  );
  assert.deepEqual(await logged(page, 1), ['load true']);
  late.answer(RED_PNG);
});

test("an <img> adopted from a parser's document loads its image there and is told so", async () => {
  const page = await show(
    '<script>var d = new DOMParser().parseFromString(' +
      '"<img src=a.png>", "text/html");' +
      'var i = d.querySelector("img");' +
      'i.onload = function () { log("load", i.complete); };' +
      'document.adoptNode(i);</script>',
    { 'a.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 1), ['load true']);
});

test('a srcset out of the document is chosen for the display, and is its density across', async () => {
  const page = await show(
    '<script>var i = new Image();' +
      'i.onload = function () { log("load", i.naturalWidth, i.currentSrc.slice(-7)); };' +
      'i.srcset = "one.png 1x, two.png 2x";</script>',
    {
      'one.png': solidPng(4, 4, [255, 0, 0]),
      'two.png': solidPng(8, 8, [0, 255, 0]),
    },
    {},
    2,
  );
  assert.deepEqual(await logged(page, 1), ['load 4 two.png']);
  assert.deepEqual(page.asked, ['two.png']);
});

test('an <img> in a <picture> is told of the source it chose', async () => {
  const page = await show(
    '<picture><source srcset="wide.png" media="(min-width: 100px)">' +
      '<img id="a" src="narrow.png" onload="log(\'load\', this.currentSrc.slice(-8))"></picture>',
    { 'wide.png': RED_PNG, 'narrow.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 1), ['load wide.png']);
  await turns();
  assert.equal(page.log().length, 1);
});

test("an <img> in a <picture> a script made asks for the source a <source>'s srcset set after it names, connected or not", async () => {
  // WPT's fetch/api/request/destination/fetch-destination: a source's
  // attributes are the <img>'s relevant mutations (HTML 4.8.4.3.8)
  const page = await show(
    '<div id="here"></div><script>' +
      'function make(put) {' +
      '  var picture = document.createElement("picture");' +
      '  var source = document.createElement("source");' +
      '  var img = document.createElement("img");' +
      '  picture.appendChild(source); picture.appendChild(img);' +
      '  if (put) document.getElementById("here").appendChild(picture);' +
      '  img.onload = function () { log("load", put, img.currentSrc.split("/").pop()) };' +
      '  source.srcset = put ? "in.png" : "out.png";' +
      '}' +
      'make(false); make(true);</script>',
    { 'in.png': RED_PNG, 'out.png': RED_PNG },
  );
  assert.deepEqual((await logged(page, 2)).sort(), [
    'load false out.png',
    'load true in.png',
  ]);
});

test('a source a script changes in the document is not complete until it has come', async () => {
  const late = held<Uint8Array | null>();
  const page = await show(
    '<img id="a" srcset="a.png 1x" onload="log(\'load\', this.complete)">' +
      '<script>var a = document.getElementById("a");' +
      'window.addEventListener("load", function () {' +
      '  a.srcset = "b.png 1x"; log("set", a.complete); });</script>',
    { 'a.png': RED_PNG, 'b.png': late.promise },
  );
  assert.deepEqual(await logged(page, 2), ['load true', 'set false']);
  late.answer(RED_PNG);
  assert.deepEqual(await logged(page, 3), [
    'load true',
    'set false',
    'load true',
  ]);
});

test('decode() waits for the image and says what it came to', async () => {
  const page = await show(
    '<script>var e = function (x) { return x.name; };' +
      'var i = new Image(); i.src = "a.png";' +
      'var d = i.decode().then(function () { log("decoded", i.complete, i.naturalWidth); });' +
      'var b = new Image(); b.src = "none.png";' +
      'var f = b.decode().then(function () { log("no"); }, function (x) { log("failed", e(x)); });' +
      'd.then(function () { return new Image().decode(); }).then(' +
      '  function () { log("no"); }, function (x) { log("no image", e(x)); });</script>',
    { 'a.png': RED_PNG },
  );
  assert.deepEqual([...(await logged(page, 3))].sort(), [
    'decoded true 10',
    'failed EncodingError',
    'no image EncodingError',
  ]);
});

test('decode() resolves in a task of its own, and refuses a broken image at once', async () => {
  // WPT's image-decode-settlement-timing
  const page = await show(
    '<img id="a" src="a.png"><img id="b" src="no.png"><script>' +
      'onload = function () { var r = [];' +
      ' a.decode().then(function () { r.push("decoded"); });' +
      ' b.decode().then(null, function () { r.push("refused"); });' +
      ' var n = 50; (function f() { if (n--) queueMicrotask(f); else r.push("microtasks"); })();' +
      ' setTimeout(function () { log(r.join(" ")); }, 20); };</script>',
    { 'a.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 1), ['refused microtasks decoded']);
});

test('decode() rejects where a src takes over its request, or its document is not fully active', async () => {
  const page = await show(
    '<script>var e = function (x) { return x.name; };' +
      'var i = new Image(); i.src = "a.png"; var first = i.decode();' +
      'i.src = "b.png"; var second = i.decode();' +
      'first.then(function () { log("first no"); }, function (x) { log("first", e(x)); });' +
      'second.then(function () { log("second decoded"); }, function (x) { log("second no", e(x)); });' +
      'var doc = document.implementation.createHTMLDocument("");' +
      'var a = new Image(); a.src = "a.png"; var adopted = a.decode(); doc.body.appendChild(a);' +
      'adopted.then(function () { log("adopted no"); }, function (x) { log("adopted", e(x)); });' +
      'var j = doc.createElement("img"); j.src = "a.png"; document.body.appendChild(j);' +
      'j.decode().then(function () { log("taken in decoded"); }, function (x) { log("taken in no", e(x)); });' +
      '</script>',
    { 'a.png': RED_PNG, 'b.png': RED_PNG },
  );
  assert.deepEqual([...(await logged(page, 4))].sort(), [
    'adopted EncodingError',
    'first EncodingError',
    'second decoded',
    'taken in decoded',
  ]);
});

test("an image in no document chooses again as its document's viewport changes", async () => {
  // HTML 4.8.4.3.13; WPT's source-media-outside-doc
  const inner =
    "<script>var p = document.createElement('picture'), i = document.createElement('img');" +
    "[['(min-width: 300px)', 'data:,a'], ['(min-width: 200px)', 'data:,b']].forEach(function (s) {" +
    "  var e = document.createElement('source'); e.media = s[0]; e.srcset = s[1]; p.append(e); });" +
    "i.src = 'data:,c'; p.append(i);" +
    'queueMicrotask(function () { parent.log(i.currentSrc);' +
    "  matchMedia('(min-width: 300px)').addEventListener('change', function () {" +
    '    queueMicrotask(function () { parent.log(i.currentSrc); i.remove();' +
    '      queueMicrotask(function () { parent.log(i.currentSrc); }); }); });' +
    '  parent.go(); });</script>';
  const page = await show(
    '<script>function go() { setTimeout(function () { f.width = 250; }, 30); }</script>' +
      `<iframe id="f" width="350" height="100" srcdoc="${inner}"></iframe>`,
  );
  assert.deepEqual(await logged(page, 3), ['data:,a', 'data:,b', 'data:,c']);
});

test('an image that goes on to another source as the viewport changes hears no error where that one fails', async () => {
  // HTML 4.8.4.3.12, "reacting to environment changes"; WPT's
  // environment-changes/viewport-change
  const inner =
    '<picture><source media="(max-width: 300px)" srcset="broken.png"><img src="ok.png"></picture>' +
    '<img id="last" srcset="ok.png 1x"><script>var i = document.images[0];' +
    'i.onload = function () { parent.log("load"); i.onload = null; parent.go(); };' +
    'i.onerror = function () { parent.log("error"); };' +
    'matchMedia("(max-width: 300px)").onchange = function () { setTimeout(function () {' +
    '  parent.log("narrow"); i.srcset = "gone.png"; i.parentNode.firstChild.remove(); }, 100); };</script>';
  const page = await show(
    '<script>function go() { setTimeout(function () { f.width = 250; }, 30); }</script>' +
      `<iframe id="f" width="350" height="100" srcdoc="${inner.replace(/"/g, '&quot;')}"></iframe>`,
    { 'ok.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 3), ['load', 'narrow', 'error']);
  assert.ok(page.asked.includes('broken.png'));
});

test('decode() rejects where a <picture> takes the image over, and where there is no image to choose', async () => {
  // WPT's decode/image-decode-with-quick-attach and image-decode-picture
  const page = await show(
    '<picture id="empty"></picture><picture id="full"><source srcset="b.png"></picture>' +
      '<script>var tell = function (what, p) {' +
      '  p.then(function () { log(what, "decoded"); }, function (e) { log(what, e.name); }); };' +
      'var into = function (what, src, picture) {' +
      '  var i = new Image(); i.src = src; tell(what, i.decode()); picture.appendChild(i); };' +
      'into("on its way", "a.png", empty); into("on its way, chosen past", "a.png", full);' +
      'var have = new Image(); have.src = "c.png"; have.onload = function () {' +
      '  into("in", "c.png", empty); into("in, chosen past", "c.png", full); };' +
      'var p = document.createElement("picture"), i = new Image();' +
      'p.append(document.createElement("source"), i); tell("none", i.decode());' +
      '</script>',
    {
      'a.png': Promise.resolve(RED_PNG),
      'b.png': RED_PNG,
      'c.png': RED_PNG,
    },
  );
  assert.deepEqual([...(await logged(page, 5))].sort(), [
    'in decoded',
    'in, chosen past EncodingError',
    'none EncodingError',
    'on its way EncodingError',
    'on its way, chosen past EncodingError',
  ]);
});

test('a src of nothing given a srcset in the same task is told no error of it', async () => {
  const page = await show(
    '<script>var i = new Image(); i.src = ""; i.srcset = "a.png";' +
      'i.onload = i.onerror = function (e) { log(e.type); };</script>',
    { 'a.png': Promise.resolve(RED_PNG) },
  );
  assert.deepEqual(await logged(page, 1), ['load']);
  await turns();
  assert.equal(page.log().length, 1);
});

test("an SVG image's decode() waits for what its href names, and rejects where there is none or a new href takes over", async () => {
  const page = await show(
    '<script>var e = function (x) { return x.name; };' +
      'var svg = function () { return document.createElementNS("http://www.w3.org/2000/svg", "image"); };' +
      'var i = svg(); i.setAttribute("href", "a.png");' +
      'i.decode().then(function () { log("href decoded"); }, function (x) { log("href no", e(x)); });' +
      'var x = svg(); x.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", "a.png");' +
      'x.decode().then(function () { log("xlink decoded"); }, function (x) { log("xlink no", e(x)); });' +
      'svg().decode().then(function () { log("none no"); }, function (x) { log("none", e(x)); });' +
      'var b = svg(); b.setAttribute("href", "none.png");' +
      'b.decode().then(function () { log("broken no"); }, function (x) { log("broken", e(x)); });' +
      'var t = svg(); t.setAttribute("href", "a.png"); var first = t.decode(); t.setAttribute("href", "c.png");' +
      'first.then(function () { log("taken no"); }, function (x) { log("taken", e(x)); });' +
      '</script>',
    { 'a.png': RED_PNG, 'c.png': RED_PNG },
  );
  assert.deepEqual([...(await logged(page, 5))].sort(), [
    'broken EncodingError',
    'href decoded',
    'none EncodingError',
    'taken EncodingError',
    'xlink decoded',
  ]);
});

test('decode() called on an image that came resolves, whatever src is set to straight after', async () => {
  const page = await show(
    '<script>var i = new Image();' +
      'i.onload = function () { i.onload = null; var p = i.decode(); i.src = "a.png";' +
      '  p.then(function () { log("decoded"); }, function (x) { log("no", x.name); }); };' +
      'i.src = "a.png";</script>',
    { 'a.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 1), ['decoded']);
});

test('innerHTML and a copy load their images, out of the document as well', async () => {
  const page = await show(
    '<script>var d = document.createElement("div");' +
      'd.innerHTML = \'<img src="a.png" onload="log(\\\'inner\\\')">\';' +
      'var i = new Image(); i.src = "b.png";' +
      'var c = i.cloneNode(); c.onload = function () { log("copy"); };</script>',
    { 'a.png': RED_PNG, 'b.png': RED_PNG },
  );
  assert.deepEqual([...(await logged(page, 2))].sort(), ['copy', 'inner']);
});

test('what is in a <template> asks for nothing until it is used', async () => {
  const page = await show(
    '<template id="t"><img id="in"></template>' +
      '<script>var t = document.getElementById("t");' +
      'var i = t.content.firstChild; i.src = "a.png";' +
      'log("set", i.complete);' +
      'setTimeout(function () { log("later");' +
      '  var c = document.importNode(t.content, true).firstChild;' +
      '  c.onload = function () { log("used"); };' +
      '  document.body.appendChild(c); }, 0);</script>',
    { 'a.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 3), ['set true', 'later', 'used']);
});

test('a page that only reads what its images came to costs no getComputedStyle', async () => {
  const page = await show(
    '<img id="a" src="a.png"><script>var a = document.getElementById("a");' +
      'var s = getComputedStyle(a), n = 0;' +
      'var first = s.display;' +
      'for (var i = 0; i < 1000; i += 1) { n += a.complete ? 1 : 0; n += s.display.length; }' +
      'log("read", first === s.display);</script>',
    { 'a.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 1), ['read true']);
});

// --- loading="lazy" --------------------------------------------------------
//
// HTML 2.5.7, and what Chrome, Firefox and WebKit do with it, each case
// tried in all three. The window's height is 300px and an image is near
// within 4,000px of it until `load` and 1,250px after, so `FAR` is past both.

const FAR = '<div style="height:5000px"></div>';

/** A script that runs `then` once the test says so (`go`), which leaves the
 *  first paint and what it asked for to be looked at first. */
const onGo = (then: string) =>
  '<i id="go"></i><script>var on = setInterval(function () {' +
  `  if (go.hasAttribute("title")) { clearInterval(on); ${then}; }` +
  '}, 2);</script>';

/** The element a page is drawn by. */
function nodeOf(page: Page): HtmlViewNode {
  const { ref } = page.handle as unknown as {
    ref: { current: HtmlViewNode };
  };
  return ref.current;
}

/** How many layouts the element is owed from here on, as it runs them. */
function countLayouts(page: Page): () => number {
  const inner = nodeOf(page) as unknown as {
    _stale: number;
    _update(target: number, boxesOnly?: boolean): void;
  };
  const update = inner._update;
  let laid = 0;
  inner._update = function (target, boxesOnly) {
    if (inner._stale !== 0) laid += 1;
    update.call(inner, target, boxesOnly);
  };
  return () => laid;
}

async function go(page: Page): Promise<void> {
  await act(async () => {
    findById(page.handle.document, 'go')!.attribs.title = 'go';
  });
}

test('a lazy image far from the viewport waits, and a page reads an image that has come to nothing yet', async () => {
  const page = await show(
    FAR +
      '<img id="a" loading="lazy" src="a.png" alt="alt" width="50" height="60">' +
      '<script>log(a.complete, "[" + a.currentSrc + "]", a.naturalWidth, a.width, a.height, a.loading);' +
      'addEventListener("load", function () { log("window", a.complete); });</script>',
    { 'a.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 2), [
    'false [] 0 50 60 lazy',
    'window false',
  ]);
  assert.deepEqual(page.asked, []);
});

test('a lazy image in view is asked for whatever its own clip-path cuts, though it has no size to clip yet', async () => {
  const page = await show(
    '<img id="a" loading="lazy" src="a.png"' +
      ' style="clip-path: polygon(0 0, 110% 0, 110% 110%, 0 110%)"' +
      ' onload="log(\'load\', this.complete)">',
    { 'a.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 1), ['load true']);
});

test('a lazy image of an empty source hears nothing until it is in the document', async () => {
  // WPT's empty-src-no-current-request
  const page = await show(
    '<script>var i = new Image(); i.src = ""; i.loading = "lazy";' +
      'i.onerror = function () { log("error " + i.isConnected); };' +
      'setTimeout(function () { log("waits"); document.body.append(i); }, 0);</script>',
  );
  assert.deepEqual(await logged(page, 2), ['waits', 'error true']);
});

test('loading reads as the keyword it comes to, whatever is written', async () => {
  const page = await show(
    '<script>var i = new Image(); log("[" + i.getAttribute("loading") + "]", i.loading);' +
      'i.loading = "soon"; log(i.getAttribute("loading"), i.loading);' +
      'i.setAttribute("loading", "LAZY"); log(i.loading);</script>',
  );
  assert.deepEqual(await logged(page, 3), [
    '[null] eager',
    'soon eager',
    'lazy',
  ]);
});

test('a lazy image is asked for as the viewport comes near it, and not before, in time for a scroll to find it', async () => {
  const page = await show(
    '<div style="height:900px"></div>' +
      '<img id="near" loading="lazy" src="near.png" width="5" height="5">' +
      FAR +
      '<img id="far" loading="lazy" src="far.png" width="5" height="5">' +
      '<script>[near, far].forEach(function (i) {' +
      '  i.onload = function () { log("load", i.id, i.naturalWidth); };' +
      '});</script>',
    { 'near.png': RED_PNG, 'far.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 1), ['load near 10']);
  assert.deepEqual(page.asked, ['near.png']);
  // 1,250 short of it: the image comes before the reader does
  await page.scroll(4700);
  assert.deepEqual(await logged(page, 2), ['load near 10', 'load far 10']);
  assert.deepEqual(page.asked, ['near.png', 'far.png']);
});

test('what is drawn in the viewport is asked for first, whatever its order in the document', async () => {
  const page = await show(
    '<img loading="lazy" src="plain-far.png" width="5" height="5" ' +
      'style="position:absolute;top:1200px">' +
      '<picture><source srcset="seen.png">' +
      '<img loading="lazy" src="x.png" width="5" height="5"></picture>',
  );
  assert.deepEqual(await asked(page, 2), ['seen.png', 'plain-far.png']);
});

test("a lazy iframe waits to be near the viewport, holds the page's load only while that is not known, and goes where it was sent once near or eager", async () => {
  const page = await show(
    '<iframe id="near" loading="lazy" srcdoc="near"></iframe>' +
      FAR +
      '<iframe id="far" loading="lazy" srcdoc="far"></iframe>' +
      FAR +
      '<iframe id="eager" loading="lazy" srcdoc="eager"></iframe>' +
      '<script>[near, far, eager].forEach(function (f) {' +
      '  f.onload = function () { log("load", f.id, f.contentDocument.body.textContent); };' +
      '});' +
      'addEventListener("load", function () {' +
      '  log("window", "[" + far.contentDocument.body.textContent + "]");' +
      '  setTimeout(function () { eager.loading = "eager"; }, 20);' +
      '});</script>',
  );
  assert.deepEqual(await logged(page, 3), [
    'load near near',
    'window []',
    'load eager eager',
  ]);
  // 1,250 short of it once the page has loaded
  await page.scroll(4500);
  assert.deepEqual((await logged(page, 4)).slice(3), ['load far far']);
});

test("a refresh put in a lazy iframe's blank document takes the place of what it waits to load", async () => {
  // WPT's iframe-loading-lazy-nav-meta-refresh
  const asked: string[] = [];
  const page = await show(
    '<iframe id="f" loading="lazy" src="waits.html" hidden></iframe>' +
      '<script>var m = f.contentDocument.createElement("meta");' +
      'm.httpEquiv = "Refresh"; m.content = "0; url=/sent.html"; f.contentDocument.head.append(m);' +
      'f.onload = function () {' +
      '  log("f", f.contentWindow.location.pathname);' +
      // in view from here on, where it would load what it waited to
      '  f.hidden = false; setTimeout(function () { log("shown"); }, 100);' +
      '};</script>',
    {},
    {
      scripts: {
        fetch: async (request) => {
          asked.push(new URL(request.url).pathname);
          return {
            url: request.url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: [['content-type', 'text/html']],
            body: '<!doctype html><p>in</p>',
          };
        },
      },
    },
  );
  assert.deepEqual(await logged(page, 2), ['f /sent.html', 'shown']);
  await turns();
  assert.deepEqual(asked, ['/sent.html']);
});

test('a navigation of a lazy iframe past the rate limit goes nowhere, and nor does what the frame waited to load', async () => {
  // WPT's navigate_too_many_calls
  const asked: string[] = [];
  const page = await show(
    '<iframe id="f" loading="lazy" src="waits.html" hidden></iframe>' +
      '<iframe id="g" loading="lazy" src="beside.html" hidden></iframe>' +
      '<script>var w = f.contentWindow;' +
      'for (var i = 0; i < 200; i++) w.history.pushState(i, "");' +
      'w.location.hash = "past";' +
      'g.onload = function () { log("g", w.location.href); };' +
      // both in view from here on
      'f.hidden = g.hidden = false;</script>',
    {},
    {
      scripts: {
        fetch: async (request) => {
          asked.push(new URL(request.url).pathname);
          return {
            url: request.url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: [['content-type', 'text/html']],
            body: '<!doctype html><p>in</p>',
          };
        },
      },
    },
  );
  assert.deepEqual(await logged(page, 1), ['g about:blank']);
  await turns();
  assert.deepEqual(asked, ['/dir/beside.html']);
});

test("a lazy iframe's location.reload() before it loads leaves what it waits to load", async () => {
  // a reload of its initial about:blank, which every engine leaves the lazy
  // load beside (WPT's iframe-loading-lazy-reload-location-reload)
  const page = await show(
    FAR +
      '<iframe id="f" loading="lazy" srcdoc="lazy"></iframe>' +
      '<script>f.contentWindow.location.reload();' +
      'f.onload = function () { log("load", f.contentDocument.body.textContent); };' +
      '</script>',
  );
  await turns();
  await page.scroll(4500);
  assert.deepEqual(await logged(page, 1), ['load lazy']);
});

test('a lazy image holds no load: not one in the viewport, whatever it comes to', async () => {
  const bytes = held<Uint8Array | null>();
  const page = await show(
    '<img id="a" loading="lazy" src="a.png" width="5" height="5">' +
      '<script>a.onload = function () { log("image", a.complete); };' +
      'addEventListener("load", function () { log("window", a.complete); });</script>',
    { 'a.png': bytes.promise },
  );
  assert.deepEqual(await logged(page, 1), ['window false']);
  bytes.answer(RED_PNG);
  assert.deepEqual(await logged(page, 2), ['window false', 'image true']);
});

test('a lazy image on its way holds no load: the eager one it waits beside ends it', async () => {
  const lazy = held<Uint8Array | null>();
  const gate = held<Uint8Array | null>();
  const page = await show(
    '<img id="a" loading="lazy" src="a.png" width="5" height="5">' +
      '<img id="g" src="gate.png" width="5" height="5">' +
      '<script>addEventListener("load", function () { log("window", a.complete); });</script>',
    { 'a.png': lazy.promise, 'gate.png': gate.promise },
  );
  assert.deepEqual(await asked(page, 2), ['gate.png', 'a.png']);
  await turns();
  assert.deepEqual(page.log(), []);
  gate.answer(RED_PNG);
  assert.deepEqual(await logged(page, 1), ['window false']);
});

test('an eager image of the same URL holds the load a lazy one did not', async () => {
  const lazy = held<Uint8Array | null>();
  const gate = held<Uint8Array | null>();
  const page = await show(
    '<img id="a" loading="lazy" src="a.png" width="5" height="5">' +
      '<img id="g" src="gate.png" width="5" height="5">' +
      '<script>addEventListener("load", function () { log("window"); });' +
      'setTimeout(function () {' +
      '  log("eager");' +
      '  var i = document.createElement("img"); i.src = "a.png";' +
      '  document.body.appendChild(i);' +
      '}, 30);</script>',
    { 'a.png': lazy.promise, 'gate.png': gate.promise },
  );
  assert.deepEqual(await logged(page, 1), ['eager']);
  assert.deepEqual(page.asked, ['gate.png', 'a.png']);
  gate.answer(RED_PNG);
  await turns();
  assert.deepEqual(page.log(), ['eager'], 'the load waits for it now');
  lazy.answer(RED_PNG);
  assert.deepEqual(await logged(page, 2), ['eager', 'window']);
});

test('where scripts are off a lazy image is asked for as any is, which no server can read a scroll from', async () => {
  const page = await show(
    FAR + '<img loading="lazy" src="a.png" width="5" height="5">',
    { 'a.png': RED_PNG },
    { scripts: false },
  );
  assert.deepEqual(await asked(page, 1), ['a.png']);
});

test("a lazy image's decode() waits with it, and its load is heard once it comes", async () => {
  const page = await show(
    FAR +
      '<img id="a" loading="lazy" src="a.png" width="5" height="5">' +
      '<script>a.decode().then(function () { log("decoded", a.naturalWidth); },' +
      '  function (e) { log("rejected", e.name); });' +
      'setTimeout(function () { log("waiting"); }, 0);</script>',
    { 'a.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 1), ['waiting']);
  await turns();
  assert.equal(page.log().length, 1, 'nothing has settled it');
  await page.scroll(4000);
  assert.deepEqual(await logged(page, 2), ['waiting', 'decoded 10']);
});

test('a lazy image in no document waits for one, and for the viewport once it is in one', async () => {
  const page = await show(
    FAR +
      '<div id="end"></div>' +
      '<script>var i = new Image(); i.loading = "lazy";' +
      'i.onload = function () { log("load"); };' +
      'i.src = "a.png"; log("made", i.complete);' +
      'setTimeout(function () { log("in"); end.appendChild(i); }, 0);' +
      '</script>',
    { 'a.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 2), ['made false', 'in']);
  await turns();
  assert.deepEqual(page.asked, []);
  await page.scroll(4000);
  assert.deepEqual(await logged(page, 3), ['made false', 'in', 'load']);
});

test('a lazy image with no box waits for one: display: none has none and visibility: hidden has', async () => {
  const page = await show(
    '<img id="none" loading="lazy" src="none.png" width="5" height="5" style="display:none">' +
      '<img loading="lazy" src="hidden.png" width="5" height="5" style="visibility:hidden">' +
      '<script>log("waits", none.complete);</script>',
    { 'none.png': RED_PNG, 'hidden.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 1), ['waits false']);
  await turns();
  assert.deepEqual(page.asked, ['hidden.png']);
  await act(async () => {
    findById(page.handle.document, 'none')!.attribs.style = 'display:block';
    page.handle.refresh();
  });
  assert.deepEqual(await asked(page, 2), ['hidden.png', 'none.png']);
});

for (const [name, change] of [
  ['set eager', 'a.loading = "eager"'],
  ['taken away', 'a.removeAttribute("loading")'],
  ['nonsense', 'a.setAttribute("loading", "soon")'],
] as const) {
  test(`a lazy image whose loading is ${name} is asked for at once`, async () => {
    const page = await show(
      FAR +
        '<img id="a" loading="lazy" src="a.png" width="5" height="5">' +
        '<script>a.onload = function () { log("load"); };' +
        `setTimeout(function () { log("now"); ${change}; }, 0);</script>`,
      { 'a.png': RED_PNG },
    );
    assert.deepEqual(await logged(page, 2), ['now', 'load']);
  });
}

test("a picture's lazy image made eager is asked for by the choice made again", async () => {
  const page = await show(
    FAR +
      '<picture><source srcset="s.png"><img id="a" loading="lazy" src="i.png" width="5" height="5"></picture>' +
      '<script>a.onload = function () { log("load", a.currentSrc.slice(-5)); };</script>' +
      onGo('a.loading = "eager"'),
    { 's.png': RED_PNG },
  );
  await turns();
  await turns();
  assert.deepEqual(page.asked, []);
  await go(page);
  assert.deepEqual(await logged(page, 1), ['load s.png']);
  assert.deepEqual(page.asked, ['s.png']);
});

test('a loaded image made lazy, or eager again, loads nothing and tells nothing', async () => {
  const page = await show(
    '<img id="a" src="a.png" width="5" height="5" ' +
      "onload=\"log('load'); a.loading = 'lazy'; a.loading = 'eager';\">",
    { 'a.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 1), ['load']);
  await turns();
  assert.equal(page.log().length, 1);
  assert.deepEqual(page.asked, ['a.png']);
});

test('a lazy image given another source waits for the viewport again', async () => {
  const page = await show(
    FAR +
      '<img id="a" src="a.png" width="5" height="5">' +
      '<script>a.loading = "lazy";' +
      'addEventListener("load", function () {' +
      '  a.src = "b.png"; log("set", a.complete);' +
      '});</script>',
    { 'a.png': RED_PNG, 'b.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 1), ['set false']);
  await turns();
  assert.deepEqual(page.asked, ['a.png']);
  await page.scroll(4000);
  assert.deepEqual(await asked(page, 2), ['a.png', 'b.png']);
});

test('a lazy source set straight after its src, in one task, is lazy', async () => {
  const page = await show(
    FAR +
      '<img id="a" width="5" height="5">' +
      '<script>a.src = "a.png"; a.loading = "lazy";' +
      'a.onload = function () { log("load"); };</script>',
    { 'a.png': RED_PNG },
  );
  await turns();
  assert.deepEqual(page.asked, []);
  await page.scroll(4000);
  assert.deepEqual(await logged(page, 1), ['load']);
});

test('a lazy image is asked for against the base the document had as it began to wait', async () => {
  // HTML 4.8.4.3.4 sets the request up as the source is chosen; WPT's
  // image-loading-lazy-base-url
  const urls: string[] = [];
  const page = await show(
    '<base href="https://example.test/then/">' +
      FAR +
      '<img id="a" loading="lazy" src="a.png" onload="log(\'a\', this.naturalWidth)">' +
      '<img id="b" loading="lazy" srcset="b.png" onload="log(\'b\', this.currentSrc)">' +
      onGo(
        'document.querySelector("base").href = "https://example.test/now/"; log("moved")',
      ),
    {},
    {
      onResource: (request) => {
        if (request.kind !== 'image') return null;
        urls.push(request.url);
        return { kind: 'image', bytes: RED_PNG };
      },
    },
  );
  // laid out, which is when a `srcset`'s source is chosen, before it moves
  await turns();
  await turns();
  await go(page);
  assert.deepEqual(await logged(page, 1), ['moved']);
  assert.deepEqual(urls, []);
  await page.scroll(4000);
  const [, ...told] = await logged(page, 3);
  assert.deepEqual(told.sort(), ['a 10', 'b https://example.test/then/b.png']);
  assert.deepEqual(urls.sort(), [
    'https://example.test/then/a.png',
    'https://example.test/then/b.png',
  ]);
});

test('an image that chooses its source is asked for against the base it was met under, though a script moves it before the first layout', async () => {
  // HTML 4.8.4.3.4 resolves the source as it is selected, at the end of the
  // task that put the image in. Firefox and WebKit pass WPT's
  // image-loading-lazy-base-url; Chrome asks for a lazy one, a plain `src`
  // too, against the base there is as it comes near
  const urls: string[] = [];
  const page = await show(
    '<base href="https://example.test/then/">' +
      '<img id="e" srcset="e.png" onload="log(\'e\', this.currentSrc)">' +
      '<img id="x" srcset="x.png" crossorigin>' +
      '<div id="to"></div>' +
      FAR +
      '<img id="a" loading="lazy" src="a.png">' +
      '<img id="b" loading="lazy" srcset="b.png">' +
      '<img id="c" loading="lazy" srcset="c.png 100w" sizes="50px">' +
      '<picture><source srcset="d.png"><img id="d" loading="lazy"></picture>' +
      '<script>document.querySelector("base").href = "https://example.test/now/";' +
      // put in by the script that moved the base: chosen as its task ends
      'to.innerHTML = "<img srcset=made.png>"; log("moved");</script>',
    {},
    {
      onResource: (request) => {
        if (request.kind !== 'image') return null;
        urls.push(request.url);
        return {
          kind: 'image',
          bytes: RED_PNG,
          headers: [['access-control-allow-origin', '*']],
        };
      },
    },
  );
  assert.deepEqual(await logged(page, 2), [
    'moved',
    'e https://example.test/then/e.png',
  ]);
  await page.scroll(4000);
  await turns();
  assert.deepEqual(urls.sort(), [
    'https://example.test/now/made.png',
    'https://example.test/then/a.png',
    'https://example.test/then/b.png',
    'https://example.test/then/c.png',
    'https://example.test/then/d.png',
    'https://example.test/then/e.png',
    'https://example.test/then/x.png',
  ]);
});

test('what a script puts in after a pushState is asked for against the address it moved to, though the host has not followed', async () => {
  const urls: string[] = [];
  const page = await show(
    '<div id="to"></div><script>history.pushState(null, "", "then/");' +
      'to.innerHTML = "<img src=a.png>"; log(document.baseURI, to.firstChild.src);' +
      'to.firstChild.onload = function () { log("load"); };</script>',
    {},
    {
      onResource: (request) => {
        if (request.kind !== 'image') return null;
        urls.push(request.url);
        return { kind: 'image', bytes: RED_PNG };
      },
    },
  );
  const at = new URL('then/', PAGE).href;
  assert.deepEqual(await logged(page, 2), [`${at} ${at}a.png`, 'load']);
  assert.deepEqual(urls, [`${at}a.png`]);
});

test('what the document already has shows in a lazy image however far it is, and is heard', async () => {
  const page = await show(
    '<img id="e" src="a.png" width="5" height="5">' +
      FAR +
      '<img id="a" loading="lazy" src="a.png" width="5" height="5" ' +
      'onload="log(\'lazy\', this.naturalWidth)">',
    { 'a.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 1), ['lazy 10']);
  assert.deepEqual(page.asked, ['a.png']);
});

test('a background that asks first for what a lazy image shows sizes the image once it is near', async () => {
  const page = await show(
    '<div style="height:5px;background-image:url(a.png)"></div>' +
      FAR +
      '<img id="a" loading="lazy" src="a.png" onload="log(\'load\', this.offsetWidth)">' +
      '<script>setTimeout(function () { log(a.complete, a.naturalWidth, a.offsetWidth); }, 60);</script>',
    { 'a.png': Promise.resolve(RED_PNG) },
  );
  assert.deepEqual(await logged(page, 1), ['false 0 0']);
  await page.scroll(4000);
  assert.deepEqual(await logged(page, 2), ['false 0 0', 'load 10']);
  assert.deepEqual(page.asked, ['a.png']);
});

test('a lazy image that waits hears nothing of another image of its source, nor has its size', async () => {
  // whatwg/html#10671; WPT's update-the-image-data/lazy-out-of-band-load
  const page = await show(
    '<div id="head"></div>' +
      FAR +
      '<img id="a" loading="lazy" src="a.png">' +
      '<img id="b" loading="lazy" srcset="b.png">' +
      '<img id="c" loading="lazy" src="none.png">' +
      '<img id="d" loading="lazy" src="a.png" style="display:none">' +
      '<script>[a, b, c, d].forEach(function (i) {' +
      '  i.onload = i.onerror = function (e) { log(i.id, e.type, i.naturalWidth); }; });' +
      'setTimeout(function () {' +
      '  var left = 3; ["a.png", "b.png", "none.png"].forEach(function (src) {' +
      '    var i = document.createElement("img"); i.src = src;' +
      '    i.onload = i.onerror = function () { if (!--left) setTimeout(function () {' +
      '      log([a, b, c, d].map(function (i) { return [i.complete, i.naturalWidth, i.currentSrc]; }).join(" "));' +
      '    }, 40); };' +
      '    head.appendChild(i); });' +
      '}, 30);</script>',
    {
      'a.png': Promise.resolve(RED_PNG),
      'b.png': Promise.resolve(RED_PNG),
    },
  );
  assert.deepEqual(await logged(page, 1), [
    'false,0, false,0, false,0, false,0,',
  ]);
  assert.deepEqual([...page.asked].sort(), ['a.png', 'b.png', 'none.png']);
  await page.scroll(4000);
  const [, ...told] = await logged(page, 4);
  assert.deepEqual(told.sort(), ['a load 10', 'b load 10', 'c error 0']);
  assert.equal(page.asked.length, 3, 'and what is in is not asked for again');
});

test('a lazy image a script puts in for what a background asked for takes its size from it', async () => {
  const bytes = held<Uint8Array | null>();
  const page = await show(
    '<div id="s" style="height:5px;background-image:url(a.png)"></div>' +
      '<script>setTimeout(function () {' +
      '  var i = document.createElement("img"); i.loading = "lazy"; i.src = "a.png";' +
      '  i.onload = function () { log("load", i.offsetWidth); };' +
      '  s.appendChild(i); log("in");' +
      '}, 30);</script>',
    { 'a.png': bytes.promise },
  );
  assert.deepEqual(await logged(page, 1), ['in']);
  await turns();
  bytes.answer(RED_PNG);
  assert.deepEqual(await logged(page, 2), ['in', 'load 10']);
  assert.deepEqual(page.asked, ['a.png']);
});

test('a lazy srcset chooses as the rest do and asks for what it chose alone, once it is near', async () => {
  const page = await show(
    FAR +
      '<img id="a" loading="lazy" srcset="s.png 1x, l.png 2x" width="5" height="5">' +
      '<script>a.onload = function () { log("load", a.currentSrc.slice(-5)); };</script>',
    { 'l.png': RED_PNG },
    {},
    2,
  );
  await turns();
  assert.deepEqual(page.asked, []);
  await page.scroll(4000);
  assert.deepEqual(await logged(page, 1), ['load l.png']);
  assert.deepEqual(page.asked, ['l.png']);
});

test('an unrendered sizes="auto" chooses by the width it last had in the document, and loading set eager asks for that', async () => {
  // HTML's "last auto-sizes width"; WPT's sizes/sizes-auto-unrendered
  const set =
    '"s.png?" + n + " 50w, l.png?" + n + " 500w, x.png?" + n + " 1200w"';
  const page = await show(
    '<div id="box"></div><script>' +
      `var set = function (n) { return ${set}; };` +
      'var wait = function (ms) { return new Promise(function (go) { setTimeout(go, ms); }); };' +
      'var loaded = function (i) { return new Promise(function (go) { i.addEventListener("load", go, { once: true }); }); };' +
      'var said = function (what, i) { log(what, i.currentSrc.split("/").pop(), i.complete); };' +
      'var make = async function (sizes, n) {' +
      '  var i = document.createElement("img"); i.loading = "lazy"; i.sizes = sizes;' +
      '  i.style.cssText = "width:50px;height:10px"; var in_ = loaded(i); i.srcset = set(n);' +
      '  box.append(i); await in_; return i; };' +
      'var again = async function (i, change) {' +
      '  var in_ = loaded(i); change(); await wait(0); i.loading = "eager"; await in_; };' +
      '(async function () {' +
      '  var a = await make("auto", "a"); a.style.display = "none"; await wait(40); said("hidden", a);' +
      '  await again(a, function () { a.srcset = set("a2"); }); said("kept", a);' +
      '  var b = await make("auto, 500px", "b"); b.remove(); await wait(40); said("out", b);' +
      '  await again(b, function () { b.srcset = set("b2"); }); said("let go", b);' +
      '  var c = await make("auto", "c"); c.style.display = "none"; await wait(40);' +
      '  c.loading = "eager"; var in_ = loaded(c); c.srcset = set("c2"); await in_; said("eager", c);' +
      '})();</script>',
    { 's.png': RED_PNG, 'l.png': RED_PNG, 'x.png': RED_PNG },
    {
      onResource: (request) =>
        request.kind === 'image' ? { kind: 'image', bytes: RED_PNG } : null,
    },
  );
  assert.deepEqual(await logged(page, 5), [
    'hidden s.png?a true',
    'kept s.png?a2 true',
    'out s.png?b true',
    'let go l.png?b2 true',
    'eager l.png?c2 true',
  ]);
});

test('a sizes="auto" image under display: none that was never laid out chooses by the size its sizes goes on to', async () => {
  // WPT's sizes/sizes-auto-unrendered: nothing was laid out for its change,
  // so nothing chose for it, and it was never asked for
  const page = await show(
    '<div id="box" style="display:none"></div><script>' +
      'var i = document.createElement("img"); i.loading = "lazy"; i.sizes = "auto, 500px"; box.append(i);' +
      'i.onload = function () { log("load", i.currentSrc.split("/").pop()); };' +
      'setTimeout(function () { i.srcset = "s.png 50w, l.png 500w, x.png 1200w";' +
      '  setTimeout(function () { i.loading = "eager"; }, 0); }, 50);</script>',
    { 's.png': RED_PNG, 'l.png': RED_PNG, 'x.png': RED_PNG },
  );
  assert.deepEqual(await logged(page, 1), ['load l.png']);
  assert.deepEqual(page.asked, ['l.png']);
});

test('a lazy video asks for its poster once it is near, or as it turns eager', async () => {
  // HTML's "poster lazy load resumption steps"; WPT's
  // video-loading-lazy-poster-when-visible
  const page = await show(
    '<div style="height:6000px"></div>' +
      '<video id="a" loading="lazy" poster="s.png"></video>' +
      '<video id="b" loading="lazy" poster="l.png"></video><script>' +
      'setTimeout(function () { log("eager"); b.loading = "eager"; }, 200);</script>',
    { 's.png': RED_PNG, 'l.png': RED_PNG },
  );
  await logged(page, 1);
  await waitFor(() => assert.deepEqual(page.asked, ['l.png']));
  await page.scroll(6000);
  await waitFor(() => assert.deepEqual(page.asked, ['l.png', 's.png']));
});

test('a lazy sizes="auto" asks for what its laid-out width picks, once it is near', async () => {
  const page = await show(
    FAR +
      '<img id="a" loading="lazy" sizes="auto" srcset="s.png 20w, l.png 40w" ' +
      'style="width:20px;height:5px" onload="log(\'load\', this.currentSrc.slice(-5))">',
    { 's.png': RED_PNG },
  );
  await turns();
  assert.deepEqual(page.asked, []);
  await page.scroll(4000);
  assert.deepEqual(await asked(page, 1), ['s.png']);
  assert.deepEqual(await logged(page, 1), ['load s.png']);
});

test('a host that answers as it is asked is told of as one that answers later is', async () => {
  const page = await show(
    '<img id="a" loading="lazy" src="a.png" width="5" height="5">' +
      '<img id="b" loading="lazy" src="none.png" width="5" height="5">' +
      '<script>a.onload = function () { log("load", a.naturalWidth); };' +
      'b.onerror = function () { log("error", b.complete); };</script>',
    { 'a.png': RED_PNG },
  );
  assert.deepEqual([...(await logged(page, 2))].sort(), [
    'error true',
    'load 10',
  ]);
});

test('an image clipped by what scrolls waits for that to come near it, as well as the viewport', async () => {
  const carousel = (id: string, left: number) =>
    `<div style="position:absolute;left:${left}px"><img id="${id}" loading="lazy" src="${id}.png" width="5" height="5"></div>`;
  const page = await show(
    '<div id="s" style="position:relative;width:300px;height:100px;overflow:hidden">' +
      carousel('near', 1000) +
      carousel('far', 6000) +
      '</div>' +
      '<div style="position:relative;height:100px;overflow:clip">' +
      carousel('cut', 800) +
      '</div>' +
      onGo('s.scrollLeft = 5000'),
    { 'near.png': RED_PNG, 'far.png': RED_PNG, 'cut.png': RED_PNG },
  );
  assert.deepEqual(await asked(page, 1), ['near.png']);
  await turns();
  assert.deepEqual(page.asked, ['near.png'], 'not the one 5,700px on');
  await go(page);
  assert.deepEqual(await asked(page, 2), ['near.png', 'far.png']);
  await turns();
  assert.equal(
    page.asked.length,
    2,
    '`clip` scrolls nothing, and has no margin',
  );
});

test('an image in a scroll container is asked for as that scrolls', async () => {
  const page = await show(
    '<div id="s" style="height:200px;overflow:auto">' +
      FAR +
      '<img id="a" loading="lazy" src="a.png" width="5" height="5">' +
      '</div>' +
      onGo('s.scrollTop = 4000'),
    { 'a.png': RED_PNG },
  );
  await turns();
  assert.deepEqual(page.asked, []);
  await go(page);
  assert.deepEqual(await asked(page, 1), ['a.png']);
});

test('a box fixed to the viewport is near it wherever the pane has scrolled to', async () => {
  const page = await show(
    FAR +
      '<img id="f" loading="lazy" src="f.png" width="5" height="5" style="display:none;position:fixed;top:0">',
    { 'f.png': RED_PNG },
  );
  await page.scroll(4800);
  assert.deepEqual(page.asked, []);
  await act(async () => {
    findById(page.handle.document, 'f')!.attribs.style = 'position:fixed;top:0';
    page.handle.refresh();
  });
  assert.deepEqual(await asked(page, 1), ['f.png']);
});

test('a pane that scrolls across brings images near as one that scrolls down does', async () => {
  const page = await show(
    '<img loading="lazy" src="a.png" width="5" height="5" style="position:absolute;left:8000px;top:0">',
    { 'a.png': RED_PNG },
    { style: { width: 9000 } },
  );
  await turns();
  assert.deepEqual(page.asked, []);
  await page.scroll(0, 7000);
  assert.deepEqual(await asked(page, 1), ['a.png']);
});

test('near is nearer once the document has loaded, where its boxes are no longer a guess', async () => {
  const gate = held<Uint8Array | null>();
  const page = await show(
    '<img src="gate.png" width="5" height="5">' +
      '<div style="height:3000px"></div>' +
      '<img id="soon" loading="lazy" src="soon.png" width="5" height="5">' +
      '<img id="after" loading="lazy" src="after.png" width="5" height="5" ' +
      'style="display:none">' +
      '<script>addEventListener("load", function () { log("loaded"); });</script>',
    { 'gate.png': gate.promise, 'soon.png': RED_PNG, 'after.png': RED_PNG },
  );
  assert.deepEqual(await asked(page, 2), ['gate.png', 'soon.png']);
  gate.answer(RED_PNG);
  await logged(page, 1);
  await act(async () => {
    findById(page.handle.document, 'after')!.attribs.style = 'display:block';
    page.handle.refresh();
  });
  await turns();
  assert.equal(page.asked.length, 2, 'past 1,250, and within 4,000');
  await page.scroll(1800);
  assert.deepEqual(await asked(page, 3), ['gate.png', 'soon.png', 'after.png']);
});

test('a paint walks what waits only once the pane has moved far enough for it to matter, or the boxes have', async () => {
  const images = Array.from(
    { length: 10 },
    (_, i) =>
      `<img loading="lazy" src="${i}.png" width="5" height="5" style="position:absolute;top:${9000 + i}px">`,
  ).join('');
  const page = await show(images + FAR + FAR + '<div id="b"></div>');
  await turns();
  const node = nodeOf(page);
  const proto = Object.getPrototypeOf(node);
  let walked = 0;
  const away = proto._lazyAway;
  proto._lazyAway = function (...a: unknown[]) {
    walked += 1;
    return away.apply(this, a);
  };
  try {
    for (const y of [50, 100, 150, 200, 250]) await page.scroll(y);
    assert.equal(walked, 0, 'a scroll of less than a step walks nothing');
    await page.scroll(400);
    assert.equal(walked, 10, 'one past it walks them once');
    await act(async () => {
      findById(page.handle.document, 'b')!.attribs.style = 'height:9px';
      page.handle.refresh();
    });
    await turns();
    assert.equal(walked, 20, 'and the boxes moving walks them again');
  } finally {
    proto._lazyAway = away;
  }
});

test('what an image shows stays there while the source it is given waits to be near', async () => {
  const page = await show(
    '<img id="a" loading="lazy" srcset="a.png" width="5" height="5">' +
      FAR +
      FAR,
    { 'a.png': RED_PNG, 'b.png': RED_PNG },
  );
  await asked(page, 1);
  await turns();
  const node = nodeOf(page);
  const el = findById(page.handle.document, 'a')!;
  await page.scroll(5000);
  await act(async () => {
    el.attribs.srcset = 'b.png';
    page.handle.refresh();
  });
  await turns();
  assert.deepEqual(
    (
      node as unknown as { _images: { shown(e: unknown): { url: string } } }
    )._images
      .shown(el)
      .url.slice(-5),
    'a.png',
    'scrolled away, it is asked for nothing and shows what it has',
  );
});

test('an image a transform brings near is near, and one it takes away is not', async () => {
  const page = await show(
    '<div style="height:3000px"></div>' +
      '<div style="position:absolute;top:0;left:0;width:100%">' +
      '<div style="transform:translateY(5000px)"><img loading="lazy" src="away.png" width="5" height="5"></div>' +
      '</div>' +
      '<div style="position:absolute;top:6000px;transform:translateY(-6000px)">' +
      '<img loading="lazy" src="back.png" width="5" height="5"></div>' +
      '<div style="position:absolute;top:0;left:0;transform:scale(100);transform-origin:0 0">' +
      '<div style="margin-top:50px"><img loading="lazy" src="scaled.png" width="5" height="5"></div></div>',
  );
  assert.deepEqual(await asked(page, 1), ['back.png']);
  await turns();
  assert.deepEqual(page.asked, ['back.png']);
});

test('what a <foreignObject> holds is asked for with its drawing', (t) => {
  withForeignObjects(t);
  return (async () => {
    const page = await show(
      '<svg width="50" height="50"><foreignObject width="50" height="50">' +
        '<img xmlns="http://www.w3.org/1999/xhtml" loading="lazy" src="a.png" width="5" height="5">' +
        '</foreignObject></svg>',
      { 'a.png': RED_PNG },
    );
    assert.deepEqual(await asked(page, 1), ['a.png']);
  })();
});

test('a lazy image that lands off screen lays nothing out until the reader comes near it, or a read asks', async (t) => {
  holdClock(t, owedClock);
  const bytes = held<Uint8Array | null>();
  const page = await show(
    '<div style="height:1000px"></div>' +
      '<div id="mark"></div>' +
      '<img id="a" loading="lazy" src="a.png" style="display:block">' +
      '<div id="after"></div>' +
      FAR +
      '<script>addEventListener("load", function () {});</script>',
    { 'a.png': bytes.promise },
  );
  await asked(page, 1);
  await turns();
  const node = nodeOf(page);
  const laid = countLayouts(page);
  bytes.answer(RED_PNG);
  await turns();
  await turns();
  assert.equal(laid(), 0, 'off screen, nothing moved for it');
  const after = findById(page.handle.document, 'after')!;
  const mark = findById(page.handle.document, 'mark')!;
  // what a read answers is what a whole build would: the image's 10px
  const rect = node.elementRect(after as never)!;
  const start = node.elementRect(mark as never)!;
  assert.equal(rect.y - start.y, 10);
});

test('a lazy image that lands in view takes its size at once', async (t) => {
  holdClock(t, owedClock);
  const bytes = held<Uint8Array | null>();
  const page = await show(
    '<img id="a" loading="lazy" src="a.png" style="display:block"><div id="b"></div>',
    { 'a.png': bytes.promise },
  );
  await asked(page, 1);
  await turns();
  const node = nodeOf(page) as unknown as {
    _owed: Map<unknown, unknown>;
    _tree: { images: { intrinsic?: { width: number } }[] };
  };
  bytes.answer(RED_PNG);
  const end = Date.now() + 5000;
  while (node._tree.images[0]?.intrinsic?.width === 0 && Date.now() < end) {
    await turns();
  }
  assert.ok(node._tree.images[0].intrinsic!.width > 0, 'it has its size');
  assert.equal(node._owed.size, 0, 'and nothing waits for it');
});

test('a lazy image comes in when the reader comes near where it landed', async (t) => {
  holdClock(t, owedClock);
  const bytes = held<Uint8Array | null>();
  const page = await show(
    '<div style="height:1000px"></div>' +
      '<img loading="lazy" src="a.png" style="display:block">' +
      FAR,
    { 'a.png': bytes.promise },
  );
  await asked(page, 1);
  await turns();
  const inner = nodeOf(page) as unknown as { _owed: Map<unknown, unknown> };
  bytes.answer(RED_PNG);
  const end = Date.now() + 5000;
  while (!inner._owed.size && Date.now() < end) await turns();
  assert.equal(inner._owed.size, 1, 'it waits');
  await page.scroll(500);
  assert.equal(inner._owed.size, 0, 'and a frame of the scroll takes it');
});

test('a size a pixel from the one a lazy image has waits for the scroll to end, in view or not', async (t) => {
  holdClock(t, owedClock);
  const bytes = held<Uint8Array | null>();
  const page = await show(
    '<img id="a" loading="lazy" src="a.png" width="10" height="11" ' +
      'style="display:block;height:auto"><div id="b"></div>' +
      FAR,
    { 'a.png': bytes.promise },
  );
  await asked(page, 1);
  await turns();
  const node = nodeOf(page);
  const inner = node as unknown as {
    _owed: Map<unknown, unknown>;
    _inputAt: number;
    _owedSlice(): void;
  };
  const laid = countLayouts(page);
  bytes.answer(RED_PNG);
  const end = Date.now() + 5000;
  while (!inner._owed.size && Date.now() < end) await turns();
  assert.equal(inner._owed.size, 1, 'in view, and it waits');
  await page.scroll(100);
  await page.scroll(600);
  assert.equal(laid(), 0, 'a scroll past it asks nothing');
  inner._inputAt = -Infinity;
  inner._owedSlice();
  await turns();
  assert.equal(inner._owed.size, 0, 'and the idle thread takes it');
  assert.equal(
    node.elementRect(findById(page.handle.document, 'b') as never)!.y -
      node.elementRect(findById(page.handle.document, 'a') as never)!.y,
    10,
  );
});

test('a lazy image that lands off screen repaints nothing, and one in view repaints itself', async () => {
  const near = held<Uint8Array | null>();
  const seen = held<Uint8Array | null>();
  const page = await show(
    '<div style="height:90px;background:#00ff00"></div>' +
      '<img loading="lazy" src="seen.png" width="20" height="20" style="display:block">' +
      '<div style="height:900px"></div>' +
      '<img loading="lazy" src="near.png" width="20" height="20" style="display:block">',
    { 'near.png': near.promise, 'seen.png': seen.promise },
  );
  await asked(page, 2);
  await turns();
  const node = nodeOf(page);
  const proto = Object.getPrototypeOf(node);
  const damages: (Rect | null)[] = [];
  const paint = proto.paint;
  proto.paint = function (this: HtmlViewNode, ctx: never) {
    damages.push(this.paintDamage());
    return paint.call(this, ctx);
  };
  try {
    near.answer(RED_PNG);
    await turns();
    assert.equal(damages.length, 0, 'off screen, nothing is painted for it');
    seen.answer(RED_PNG);
    const end = Date.now() + 5000;
    while (!damages.length && Date.now() < end) await turns();
    assert.ok(damages.length > 0, 'it is painted');
    for (const d of damages) {
      assert.ok(d, 'and a part of the document');
      assert.ok(d.height <= 24, `${d.height}px tall, for an image of 20`);
    }
  } finally {
    proto.paint = paint;
  }
});

/**
 * A document with no scripts, `source` in a pane `height` tall, its images
 * held until it is painted and then let come, and what the element claims to
 * repaint for them: a rect each, or `'whole'`.
 */
async function arriving(
  source: string,
  { height = 500, image = solidPng(20, 20, [255, 0, 0]) } = {},
) {
  const releases: (() => void)[] = [];
  // a doctype makes a document only at the start of it
  const doctype = /^<!DOCTYPE html>/.exec(source)?.[0] ?? '';
  const result = await renderX11(
    h(
      'box',
      { style: { width: 300, height, overflow: 'scroll' } },
      h(Html, {
        source:
          doctype +
          '<style>body{margin:0}p{margin:0}</style>' +
          source.slice(doctype.length),
        partial: false,
        'data-testname': 'doc',
        onResource: (r: ResourceRequest) =>
          r.kind !== 'image'
            ? null
            : new Promise<ResourceResult>((answer) =>
                releases.push(() => answer({ kind: 'image', bytes: image })),
              ),
      }),
    ),
    { width: 340, height: 540, fonts: FONTS! },
  );
  await act();
  const el = view(screen.getByTestName('doc') as DrawnNode);
  await waitFor(() => assert.ok(releases.length, 'not asked for'));
  await turns();
  const kept = (el as unknown as { _sprites?: { size: number } })._sprites
    ?.size;
  const claims: (Rect | 'whole')[] = [];
  const invalidate = el.invalidate.bind(el);
  el.invalidate = ((
    layout?: boolean,
    rect?: unknown,
    reason?: Parameters<typeof el.invalidate>[2],
  ) => {
    if (rect === el || rect === undefined) claims.push('whole');
    else if ((rect as Rect).width !== undefined) claims.push(rect as Rect);
    return invalidate(layout, rect as never, reason);
  }) as typeof el.invalidate;
  for (const release of releases) release();
  await imagesIn(el);
  await turns();
  delete (el as { invalidate?: unknown }).invalidate;
  const sprites = (el as unknown as { _sprites?: { size: number } })._sprites
    ?.size;
  return { result, el, claims, kept, sprites };
}

const TEXT = '<p>Some text to paint beside the image.</p>'.repeat(6);

metric(
  'an image that arrives at the size it was given repaints what shows it, and not the document',
  async () => {
    const { result, el, claims, kept, sprites } = await arriving(
      '<style>.q::before{content:"";display:block;width:12px;height:12px;' +
        'background:url(a.png)}</style>' +
        '<img src="a.png" width="20" height="20" style="display:block">' +
        '<div style="width:40px;height:10px;background:url(a.png)"></div>' +
        '<div class="q"></div>' +
        // text turned a little is drawn on a surface of its own, kept
        '<div style="transform:rotate(3deg);width:200px;height:40px">a turned card</div>' +
        TEXT,
    );
    // the image's row, the background's and the `::before`'s, and nothing of
    // the text under them
    assert.ok(claims.length > 0, 'nothing repainted');
    for (const claim of claims) {
      assert.ok(
        claim !== 'whole' && claim.height <= 24 && claim.y < 60,
        `claimed ${JSON.stringify(claim)}`,
      );
    }
    assert.ok(kept, 'the turned card is drawn on a surface');
    assert.strictEqual(sprites, kept, 'and it is kept');
    const store = (
      el as unknown as {
        _resources: { _entries: Map<string, { painters?: unknown }> };
      }
    )._resources;
    for (const entry of store._entries.values()) {
      assert.ok(!entry.painters, 'and no element is held once it is in');
    }
    assert.strictEqual(
      bytesApart(await snapshot(result, el), await rebuilt(result, el)),
      0,
      'as a build of the whole document draws it',
    );
  },
);

metric(
  'an image that arrives below what the pane shows repaints nothing',
  async () => {
    const { claims } = await arriving(
      TEXT.repeat(8) +
        '<img src="a.png" width="20" height="20" style="display:block">',
      { height: 200 },
    );
    assert.deepStrictEqual(claims, []);
  },
);

metric(
  'an image under display: none, as one fetched ahead of being shown is, repaints nothing',
  async () => {
    const { claims } = await arriving(
      '<img src="a.png" width="20" height="20" style="display:none">' + TEXT,
    );
    assert.deepStrictEqual(claims, []);
  },
);

metric(
  'an image under a filter repaints all the filtered box it spreads to',
  async () => {
    const { result, el, claims } = await arriving(
      '<div style="filter:blur(3px);width:200px">' +
        '<img src="a.png" width="20" height="20" style="display:block"></div>' +
        TEXT,
    );
    assert.ok(!claims.includes('whole'), 'the whole document repainted');
    assert.ok(
      claims.some((c) => c !== 'whole' && c.width >= 200 && c.height >= 20),
      `not the filtered box: ${JSON.stringify(claims)}`,
    );
    assert.strictEqual(
      bytesApart(await snapshot(result, el), await rebuilt(result, el)),
      0,
      'as a build of the whole document draws it',
    );
  },
);

/** Let `source`'s images come, and hold the element's pixels to a whole
 *  build's. */
async function arrivesAsBuilt(source: string): Promise<void> {
  const { result, el, claims } = await arriving(source, {
    image: solidPng(40, 40, [255, 0, 0]),
  });
  assert.ok(!claims.includes('whole'), 'the whole document repainted');
  assert.strictEqual(
    bytesApart(await snapshot(result, el), await rebuilt(result, el)),
    0,
    'as a build of the whole document draws it',
  );
}

metric(
  "an image that arrives under an inline box's padding is drawn over it",
  async () => {
    // the background of the padded span reaches into the image's first rows
    await arrivesAsBuilt(
      '<p><span style="background:#ff0;padding:3px">ab</span></p>' +
        '<img src="a.png" width="30" height="20" style="display:block;opacity:.5">',
    );
  },
);

metric(
  'an image something else may draw as well repaints the document',
  async () => {
    const img =
      '<img src="a.png" width="20" height="20" style="display:block">';
    const others = {
      "a drawing's <image>":
        '<svg width="30" height="30"><image href="a.png" width="30" height="30"/></svg>',
      "the page's own ground":
        '<!DOCTYPE html><style>body{background:url(a.png)}</style>',
      // nothing asks for it by an element: the root box of a fragment
      "a fragment's ground": '<style>:root{background:url(a.png)}</style>',
      // its blur spreads the image past what changed, and what is kept
      // around it holds what it read
      'a backdrop-filter over it':
        '<div style="height:0;position:relative;z-index:1">' +
        '<div style="width:150px;height:60px;backdrop-filter:blur(6px)"></div></div>',
      'a backdrop-filter in a turned box, reading from outside it':
        '<div style="transform:rotate(7deg);width:200px;margin-bottom:-30px">' +
        '<div style="width:150px;height:50px;backdrop-filter:blur(5px)">card</div></div>',
      // antialiased past where the matrix maps the ink
      'a box it is in, turned':
        '<div style="transform:rotateY(20deg);width:200px">' +
        '<img src="a.png" width="20" height="20"></div>',
      'a border image past its box':
        '<div style="margin:30px;width:40px;height:20px;border:4px solid;' +
        'border-image:url(a.png) 3 / 6px / 12px"></div>',
    };
    for (const [what, other] of Object.entries(others)) {
      const { result, el, claims } = await arriving(other + img + TEXT);
      assert.ok(claims.includes('whole'), what);
      assert.strictEqual(
        bytesApart(await snapshot(result, el), await rebuilt(result, el)),
        0,
        `${what}: as a build of the whole document draws it`,
      );
      cleanup();
    }
  },
);

test('scrolling past lazy images, and an observer watching one, lays nothing out', async () => {
  const images = Array.from(
    { length: 40 },
    (_, i) =>
      `<img loading="lazy" src="${i}.png" width="5" height="500" style="display:block">`,
  ).join('');
  const page = await show(
    images +
      '<div id="t" style="height:1px"></div><script>' +
      'new IntersectionObserver(function () {}).observe(t);</script>',
  );
  await turns();
  const laid = countLayouts(page);
  for (let y = 300; y <= 3000; y += 300) await page.scroll(y);
  // the images are declined, which moves nothing
  assert.equal(laid(), 0);
  assert.ok(page.asked.length < 40);
  assert.ok(page.asked.length > 6);
});

test("an image is over what its response's Content-DPR says, whatever density it was chosen at", async () => {
  const said: Record<string, [string, string][]> = {
    'two.png': [['Content-DPR', '2']],
    'last.png': [
      ['content-dpr', '4'],
      ['content-dpr', '2.5'],
    ],
    'joined.png': [['content-dpr', '4, 2']],
    'bad.png': [['content-dpr', '-2']],
    'zero.png': [['content-dpr', '0']],
    'word.png': [['content-dpr', 'xx']],
  };
  const page = await show(
    '<img src="two.png"><img src="last.png"><img src="joined.png">' +
      '<img src="bad.png"><img src="zero.png"><img srcset="two.png 5x">' +
      '<img srcset="word.png 5x"><img src="two.png" width="7">' +
      '<script>onload = function () { log([...document.images].map(' +
      '  (i) => i.naturalWidth + ":" + i.width).join(" ")); };</script>',
    {},
    {
      onResource: (request: ResourceRequest) =>
        request.kind === 'image'
          ? {
              kind: 'image',
              bytes: RED_PNG,
              headers:
                said[request.url.slice(request.url.lastIndexOf('/') + 1)],
            }
          : null,
    },
  );
  assert.deepEqual(await logged(page, 1), [
    '5:5 4:4 5:5 10:10 10:10 5:5 2:2 5:7',
  ]);
});
