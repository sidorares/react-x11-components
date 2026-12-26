// `<Html scripts>`' `OffscreenCanvas` (HTML 4.12.5.3), `ImageBitmap` and
// `createImageBitmap` (HTML 8.11), in `src/html/scripts/dom.ts`: a bitmap
// with no element, drawn on through the 2d context's own code, handed to a
// worker, and shown in the `<canvas>` that gave its control to it; and a
// bitmap as a PNG (`src/html/scripts/png.ts`), which the test reads back
// with pngjs.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { PNG } from 'pngjs';
import { cleanup, waitForPixel } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { encodePng } from '../../src/html/scripts/png.js';
import { FONTS, PAGE, RED_PNG, scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const page = scriptedPage;

const LOG =
  'function log() { console.log([].slice.call(arguments).join("|")); }' +
  'function err(f) { try { f(); return "none"; } catch (e) { return e.name + (e instanceof DOMException ? "" : "!"); } }' +
  'function px(x, a, b) { var d = x.getImageData(a, b, 1, 1).data; return [d[0], d[1], d[2], d[3]].join(","); }';

/** A worker started from source, as a page bundles one. */
const worker = (source: string): string =>
  `new Worker(URL.createObjectURL(new Blob([${JSON.stringify(source)}], { type: "application/javascript" })))`;

test('an OffscreenCanvas draws through a 2d context of its own, which is no canvas element’s', async () => {
  const p = await page(
    '<script>' +
      LOG +
      'var oc = new OffscreenCanvas(20, 10); var x = oc.getContext("2d");' +
      'log("idl", Object.prototype.toString.call(oc), oc instanceof EventTarget, oc.width, oc.height,' +
      '  x === oc.getContext("2d"), x.canvas === oc, Object.prototype.toString.call(x),' +
      '  x instanceof OffscreenCanvasRenderingContext2D, x instanceof CanvasRenderingContext2D,' +
      '  typeof x.fillRect, typeof x.drawFocusIfNeeded, "drawFocusIfNeeded" in CanvasRenderingContext2D.prototype,' +
      '  oc.getContext("webgl"), oc.getContext("bitmaprenderer"), oc.oncontextlost);' +
      'x.fillStyle = "#ff0000"; x.fillRect(0, 0, 10, 10); x.beginPath(); x.arc(15, 5, 4, 0, 7); x.fillStyle = "#0000ff"; x.fill();' +
      'log("drawn", px(x, 5, 5), px(x, 15, 5), px(x, 19, 0));' +
      // a side set is a new bitmap and the context's state as it starts,
      // even set to what it was
      'oc.width = 20; log("resized", px(x, 5, 5), x.fillStyle, oc.width);' +
      'oc.height = 4; log("smaller", oc.height, x.getImageData(0, 0, 20, 4).data.length);' +
      // what is not a kind of context, and what is not a size
      'log("errors", err(function () { oc.getContext("2D"); }), err(function () { oc.getContext("experimental-webgl"); }),' +
      '  err(function () { oc.getContext(); }), new OffscreenCanvas(1, 1).getContext("webgpu"),' +
      '  err(function () { new OffscreenCanvas(1); }), err(function () { new OffscreenCanvas(-1, 1); }),' +
      '  err(function () { new OffscreenCanvas(NaN, 1); }), err(function () { oc.width = Infinity; }),' +
      '  new OffscreenCanvas(2.9, "3").width, err(function () { new OffscreenCanvasRenderingContext2D(); }),' +
      '  err(function () { new ImageBitmap(); }));' +
      // WebGL on one, whose drawing buffer is its size
      'var gl = new OffscreenCanvas(30, 16).getContext("webgl2");' +
      'log("gl", gl.canvas instanceof OffscreenCanvas, gl.drawingBufferWidth, gl.drawingBufferHeight);' +
      // and a canvas element's width set to what it was clears it
      'var c = document.createElement("canvas"); c.width = 4; c.height = 4; var cx = c.getContext("2d");' +
      'cx.fillRect(0, 0, 4, 4); var was = px(cx, 1, 1); c.width = c.width; log("cleared", was, px(cx, 1, 1));' +
      '</script>',
  );
  assert.equal(
    await p.until('idl|'),
    '[object OffscreenCanvas]|true|20|10|true|true|[object OffscreenCanvasRenderingContext2D]|true|false|function|undefined|true|||',
  );
  assert.equal(await p.until('drawn|'), '255,0,0,255|0,0,255,255|0,0,0,0');
  assert.equal(await p.until('resized|'), '0,0,0,0|#000000|20');
  assert.equal(await p.until('smaller|'), '4|320');
  assert.equal(
    await p.until('errors|'),
    'TypeError!|TypeError!|TypeError!||TypeError!|TypeError!|TypeError!|TypeError!|2|TypeError!|TypeError!',
  );
  assert.equal(await p.until('gl|'), 'true|30|16');
  assert.equal(await p.until('cleared|'), '0,0,0,255|0,0,0,0');
});

test("a placeholder canvas is its OffscreenCanvas's size, whatever its attributes come to", async () => {
  // WPT's offscreencanvas.placeholder.size: its box was read from its
  // `width` and `height` attributes, which a page may still set
  const page = await scriptedPage(
    `<script>
      var c = document.createElement('canvas'); c.width = 64; c.height = 32;
      document.body.appendChild(c);
      var o = c.transferControlToOffscreen();
      c.setAttribute('width', '200'); c.setAttribute('height', '100');
      var sized = [c.clientWidth, c.clientHeight, o.width, o.height];
      c.style.width = '128px'; c.setAttribute('height', '64');
      console.log('out ' + JSON.stringify(sized.concat([c.clientHeight])));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  // its proportions are the bitmap's too, 64 by 32
  assert.deepEqual(out, [64, 32, 64, 32, 64]);
});

test('transferToImageBitmap hands over the bitmap and leaves a clear one, and a bitmap is drawn, shown, cloned and closed', async () => {
  const p = await page(
    '<script>' +
      LOG +
      'var oc = new OffscreenCanvas(4, 2);' +
      'log("nocontext", err(function () { oc.transferToImageBitmap(); }));' +
      'var x = oc.getContext("2d"); x.fillStyle = "#00ff00"; x.fillRect(0, 0, 2, 2);' +
      'var bm = oc.transferToImageBitmap();' +
      // the canvas is clear, and its context keeps its state
      'log("taken", Object.prototype.toString.call(bm), bm.width, bm.height, px(x, 0, 0), x.fillStyle);' +
      // drawn on another canvas, scaled
      'var c = document.createElement("canvas"); c.width = 8; c.height = 4; var cx = c.getContext("2d");' +
      // the nearest pixel, as a smoothed scale blends the edges
      'cx.imageSmoothingEnabled = false;' +
      'cx.drawImage(bm, 0, 0, 8, 4); log("drawn", px(cx, 1, 1), px(cx, 3, 3), px(cx, 4, 1), bm.width);' +
      // serializable: a clone is a copy, and a transfer gives it up
      'var copy = structuredClone(bm); log("cloned", copy !== bm, copy.width, bm.width);' +
      'var moved = structuredClone(bm, { transfer: [bm] }); log("moved", moved.width, bm.width, bm.height,' +
      '  err(function () { cx.drawImage(bm, 0, 0); }), err(function () { structuredClone(bm); }),' +
      '  err(function () { structuredClone(1, { transfer: [bm] }); }));' +
      // shown by a bitmaprenderer context, which takes it
      'var shown = document.createElement("canvas"); var r = shown.getContext("bitmaprenderer");' +
      'r.transferFromImageBitmap(moved); log("shown", Object.prototype.toString.call(r), r.canvas === shown, moved.width,' +
      '  err(function () { r.transferFromImageBitmap(moved); }), err(function () { r.transferFromImageBitmap({}); }));' +
      // and what it shows is drawn as the canvas's pixels, at the bitmap's size
      'var back = document.createElement("canvas"); back.width = 4; back.height = 2; var bx = back.getContext("2d");' +
      'bx.drawImage(shown, 0, 0); log("readback", px(bx, 1, 1), px(bx, 3, 1));' +
      'r.transferFromImageBitmap(null); bx.clearRect(0, 0, 4, 2); bx.drawImage(shown, 0, 0, 4, 2); log("blank", px(bx, 1, 1));' +
      'copy.close(); log("closed", copy.width, copy.height, err(function () { cx.drawImage(copy, 0, 0); }));' +
      'log("zero", err(function () { cx.drawImage(new OffscreenCanvas(0, 3), 0, 0); }));' +
      '</script>',
  );
  assert.equal(await p.until('nocontext|'), 'InvalidStateError');
  assert.equal(
    await p.until('taken|'),
    '[object ImageBitmap]|4|2|0,0,0,0|#00ff00',
  );
  assert.equal(await p.until('drawn|'), '0,255,0,255|0,255,0,255|0,0,0,0|4');
  assert.equal(await p.until('cloned|'), 'true|4|4');
  assert.equal(
    await p.until('moved|'),
    '4|0|0|InvalidStateError|DataCloneError|DataCloneError',
  );
  assert.equal(
    await p.until('shown|'),
    '[object ImageBitmapRenderingContext]|true|0|InvalidStateError|TypeError!',
  );
  assert.equal(await p.until('readback|'), '0,255,0,255|0,0,0,0');
  assert.equal(await p.until('blank|'), '0,0,0,0');
  assert.equal(await p.until('closed|'), '0|0|InvalidStateError');
  assert.equal(await p.until('zero|'), 'InvalidStateError');
});

test('a bitmap is a PNG: convertToBlob, toBlob and toDataURL, which a decoder reads back pixel for pixel', async () => {
  const p = await page(
    '<canvas id="c" width="3" height="2"></canvas><script>' +
      LOG +
      'function hex(bytes) { return [].map.call(bytes.slice(0, 8), function (b) { return b.toString(16); }).join(" "); }' +
      'function b64(bytes) { var s = ""; for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return btoa(s); }' +
      'var oc = new OffscreenCanvas(3, 2); var x = oc.getContext("2d");' +
      'x.fillStyle = "#ff0000"; x.fillRect(0, 0, 1, 2); x.fillStyle = "rgba(0, 0, 255, 0.5)"; x.fillRect(1, 0, 1, 2);' +
      'oc.convertToBlob({ type: "image/webp", quality: 0.5 }).then(function (blob) {' +
      '  return blob.arrayBuffer().then(function (buf) { var bytes = new Uint8Array(buf);' +
      '    log("blob", blob instanceof Blob, blob.type, hex(bytes)); log("png", b64(bytes)); }); });' +
      'new OffscreenCanvas(0, 4).convertToBlob().catch(function (e) { log("empty", e.name); });' +
      'var c = document.getElementById("c"); var cx = c.getContext("2d"); cx.fillStyle = "#00ff00"; cx.fillRect(1, 1, 1, 1);' +
      'var url = c.toDataURL(); log("dataurl", url.slice(0, 22)); log("dataurlpng", url.slice(22));' +
      'log("empty url", document.createElement("canvas").getContext("2d") && (function () { var e = document.createElement("canvas"); e.width = 0; return e.toDataURL(); })());' +
      'c.toBlob(function (blob) { log("toblob", blob.type, blob.size > 8); });' +
      'log("toblob args", err(function () { c.toBlob(); }));' +
      // a PNG's pixels decoded again, through the host's decoders
      'oc.convertToBlob().then(createImageBitmap).then(function (bm) {' +
      '  var y = new OffscreenCanvas(3, 2).getContext("2d"); y.drawImage(bm, 0, 0);' +
      '  log("decoded", bm.width, bm.height, px(y, 0, 1), px(y, 1, 0), px(y, 2, 0)); });' +
      '</script>',
  );
  assert.equal(await p.until('blob|'), 'true|image/png|89 50 4e 47 d a 1a a');
  const decode = (b64: string) => PNG.sync.read(Buffer.from(b64, 'base64'));
  const png = decode(await p.until('png|'));
  assert.equal(png.width, 3);
  assert.equal(png.height, 2);
  // straight RGBA, as the canvas holds it
  assert.deepEqual(
    [...png.data.subarray(0, 12)],
    [255, 0, 0, 255, 0, 0, 255, 128, 0, 0, 0, 0],
  );
  assert.equal(await p.until('empty|'), 'IndexSizeError');
  assert.equal(await p.until('dataurl|'), 'data:image/png;base64,');
  const fromUrl = decode(await p.until('dataurlpng|'));
  assert.deepEqual(
    [...fromUrl.data.subarray((1 * 3 + 1) * 4, (1 * 3 + 2) * 4)],
    [0, 255, 0, 255],
  );
  assert.equal(await p.until('empty url|'), 'data:,');
  assert.equal(await p.until('toblob|'), 'image/png|true');
  assert.equal(await p.until('toblob args|'), 'TypeError!');
  assert.equal(
    await p.until('decoded|'),
    '3|2|255,0,0,255|0,0,255,128|0,0,0,0',
  );
});

test('createImageBitmap cuts, resizes and flips what it is given, and refuses what has nothing to give', async () => {
  const p = await page(
    '<script>' +
      LOG +
      // a source: a red left column, a blue right one, a green bottom row
      'var src = new OffscreenCanvas(4, 4); var s = src.getContext("2d");' +
      's.fillStyle = "#ff0000"; s.fillRect(0, 0, 2, 4); s.fillStyle = "#0000ff"; s.fillRect(2, 0, 2, 4);' +
      's.fillStyle = "#00ff00"; s.fillRect(0, 3, 4, 1);' +
      'function read(bm) { var c = new OffscreenCanvas(bm.width, bm.height).getContext("2d"); c.drawImage(bm, 0, 0); return c; }' +
      'Promise.all([' +
      '  createImageBitmap(src),' +
      '  createImageBitmap(src, 2, 0, 2, 2),' +
      '  createImageBitmap(src, 4, 0, -2, 2),' + // a negative width reaches left
      '  createImageBitmap(src, 3, 3, 2, 2),' + // past the source is transparent
      '  createImageBitmap(src, { resizeWidth: 8, resizeQuality: "pixelated" }),' +
      '  createImageBitmap(src, { imageOrientation: "flipY" }),' +
      '  createImageBitmap(s.getImageData(0, 2, 4, 2)),' +
      '  createImageBitmap(src, { resizeWidth: 2, resizeHeight: 2, resizeQuality: "high" }),' +
      ']).then(function (b) {' +
      '  log("whole", Object.prototype.toString.call(b[0]), b[0].width, b[0].height, px(read(b[0]), 0, 0), px(read(b[0]), 3, 3));' +
      '  log("cut", b[1].width, b[1].height, px(read(b[1]), 0, 0));' +
      '  log("negative", b[2].width, px(read(b[2]), 0, 0), px(read(b[2]), 1, 1));' +
      '  log("past", px(read(b[3]), 0, 0), px(read(b[3]), 1, 1));' +
      '  log("resized", b[4].width, b[4].height, px(read(b[4]), 3, 0), px(read(b[4]), 4, 0));' +
      '  log("flipped", px(read(b[5]), 0, 0), px(read(b[5]), 0, 3));' +
      '  log("imagedata", b[6].width, b[6].height, px(read(b[6]), 0, 1));' +
      '  var hi = read(b[7]); log("smooth", b[7].width, hi.getImageData(0, 0, 1, 1).data[3]);' +
      '});' +
      'function why(p) { return p.then(function () { return "none"; }, function (e) { return e.name + (e instanceof DOMException ? "" : "!"); }); }' +
      'var gone = src.transferToImageBitmap(); gone.close();' +
      'Promise.all([' +
      '  why(createImageBitmap(src, 0, 0, 0, 2)),' +
      '  why(createImageBitmap(src, { resizeHeight: 0 })),' +
      '  why(createImageBitmap({})),' +
      '  why(createImageBitmap(src, 0, 0)),' +
      '  why(createImageBitmap()),' +
      '  why(createImageBitmap(gone)),' +
      '  why(createImageBitmap(new OffscreenCanvas(0, 2))),' +
      '  why(createImageBitmap(new Blob(["not an image"]))),' +
      '  why(createImageBitmap(new Blob([]))),' +
      '  why(createImageBitmap(src, { imageOrientation: "sideways" })),' +
      ']).then(function (r) { log("refused", r.join(",")); });' +
      '</script>',
  );
  assert.equal(
    await p.until('whole|'),
    '[object ImageBitmap]|4|4|255,0,0,255|0,255,0,255',
  );
  assert.equal(await p.until('cut|'), '2|2|0,0,255,255');
  assert.equal(await p.until('negative|'), '2|0,0,255,255|0,0,255,255');
  assert.equal(await p.until('past|'), '0,255,0,255|0,0,0,0');
  assert.equal(await p.until('resized|'), '8|8|255,0,0,255|0,0,255,255');
  assert.equal(await p.until('flipped|'), '0,255,0,255|255,0,0,255');
  assert.equal(await p.until('imagedata|'), '4|2|0,255,0,255');
  assert.equal(await p.until('smooth|'), '2|255');
  assert.equal(
    await p.until('refused|'),
    'RangeError!,InvalidStateError,TypeError!,TypeError!,TypeError!,InvalidStateError,InvalidStateError,InvalidStateError,InvalidStateError,TypeError!',
  );
});

test('createImageBitmap smooths what it resizes but at pixelated, out of the rectangle alone, and weighs every pixel of one made much smaller', async () => {
  // WPT's canvas-createImageBitmap-resize: `low`, the default, took the
  // nearest pixel as `pixelated` does
  const p = await page(
    '<script>' +
      LOG +
      'var src = new OffscreenCanvas(20, 20); var s = src.getContext("2d");' +
      's.fillStyle = "#ff0000"; s.fillRect(0, 0, 10, 20); s.fillStyle = "#0000ff"; s.fillRect(10, 0, 10, 20);' +
      'var lines = new OffscreenCanvas(8, 8); var l = lines.getContext("2d");' +
      'l.fillStyle = "#000"; l.fillRect(0, 0, 8, 8); l.fillStyle = "#fff"; for (var i = 0; i < 8; i += 4) l.fillRect(i, 0, 1, 8);' +
      'function read(bm) { var c = new OffscreenCanvas(bm.width, bm.height).getContext("2d"); c.drawImage(bm, 0, 0); return c; }' +
      'Promise.all([' +
      '  createImageBitmap(src, { resizeWidth: 40, resizeHeight: 40 }),' +
      '  createImageBitmap(src, { resizeWidth: 40, resizeHeight: 40, resizeQuality: "pixelated" }),' +
      '  createImageBitmap(src, 0, 0, 10, 10, { resizeWidth: 20, resizeHeight: 20, resizeQuality: "high" }),' +
      '  createImageBitmap(lines, { resizeWidth: 2, resizeHeight: 2, resizeQuality: "high" }),' +
      ']).then(function (b) {' +
      '  log("low", px(read(b[0]), 0, 0), px(read(b[0]), 19, 20), px(read(b[0]), 20, 20), px(read(b[0]), 39, 39));' +
      '  log("pixelated", px(read(b[1]), 19, 20), px(read(b[1]), 20, 20));' +
      '  log("cut", px(read(b[2]), 19, 10));' +
      '  log("lines", px(read(b[3]), 0, 0), px(read(b[3]), 1, 1));' +
      '});' +
      '</script>',
  );
  assert.equal(
    await p.until('low|'),
    '255,0,0,255|191,0,64,255|64,0,191,255|0,0,255,255',
  );
  assert.equal(await p.until('pixelated|'), '255,0,0,255|0,0,255,255');
  // the blue past the rectangle's edge is no part of it
  assert.equal(await p.until('cut|'), '255,0,0,255');
  // one white line in four pixels, wherever it falls
  assert.equal(await p.until('lines|'), '64,64,64,255|64,64,64,255');
});

test('a bitmap of a drawing is drawn at the size it is asked for at, the rectangle of it cut out', async () => {
  // WPT's createImageBitmap-svg-resize: the raster of its natural size was
  // scaled up
  const p = await page(
    '<canvas></canvas><script>' +
      LOG +
      'var image = new Image(); image.src = "halves.svg";' +
      'function read(bm) { var c = new OffscreenCanvas(bm.width, bm.height).getContext("2d"); c.drawImage(bm, 0, 0); return c; }' +
      'image.onload = function () { Promise.all([' +
      '  createImageBitmap(image, { resizeWidth: 100 }),' +
      '  createImageBitmap(image, 4, 0, 1, 1, { resizeWidth: 20, resizeHeight: 20 }),' +
      ']).then(function (b) {' +
      '  log("whole", b[0].width, b[0].height, px(read(b[0]), 44, 50), px(read(b[0]), 45, 50));' +
      '  log("cut", b[1].width, px(read(b[1]), 9, 5), px(read(b[1]), 10, 5));' +
      '}, function (e) { log("whole", String(e)); }); };' +
      '</script>',
    5000,
    {
      [new URL('halves.svg', PAGE).href]: new TextEncoder().encode(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="10" height="10">' +
          '<rect width="4.5" height="10" fill="red"/>' +
          '<rect x="4.5" width="5.5" height="10" fill="blue"/></svg>',
      ),
    },
  );
  if (!FONTS) return;
  assert.equal(await p.until('whole|'), '100|100|255,0,0,255|0,0,255,255');
  assert.equal(await p.until('cut|'), '20|255,0,0,255|0,0,255,255');
});

test('createImageBitmap takes an image once it has come, and refuses one with nothing to give', async () => {
  const p = await page(
    '<img id="none" width="5" height="3"><img id="img" src="a.png"><script>' +
      LOG +
      'function name(e) { return e.name; }' +
      'var img = document.getElementById("img");' +
      'createImageBitmap(document.getElementById("none")).catch(function (e) { log("no image", name(e)); });' +
      'addEventListener("load", function () {' +
      '  createImageBitmap(img).then(function (b) {' +
      '    var c = new OffscreenCanvas(b.width, b.height).getContext("2d");' +
      '    c.drawImage(b, 0, 0);' +
      '    log("image", b.width, b.height, b.width === img.naturalWidth, px(c, 0, 0));' +
      '  });' +
      '});' +
      '</script>',
    5000,
    { [new URL('a.png', PAGE).href]: RED_PNG },
  );
  assert.equal(await p.until('no image|'), 'InvalidStateError');
  // an image's pixels, which the host hands over for one the document may
  // read, at its size
  assert.equal(await p.until('image|'), '10|10|true|255,0,0,255');
});

test('a transfer moves an OffscreenCanvas and leaves the one it moved detached; one with a context does not move', async () => {
  const p = await page(
    '<script>' +
      LOG +
      'var oc = new OffscreenCanvas(6, 3);' +
      'var moved = structuredClone({ c: oc }, { transfer: [oc] }).c;' +
      'log("moved", moved instanceof OffscreenCanvas, moved !== oc, moved.width, moved.height, oc.width, oc.height,' +
      '  err(function () { oc.getContext("2d"); }), err(function () { oc.width = 3; }),' +
      '  err(function () { oc.transferToImageBitmap(); }));' +
      'oc.convertToBlob().catch(function (e) { log("detached blob", e.name); });' +
      'log("again", err(function () { structuredClone(oc, { transfer: [oc] }); }),' +
      '  err(function () { structuredClone(moved); }),' +
      '  err(function () { structuredClone(moved, { transfer: [moved, moved] }); }));' +
      'moved.getContext("2d");' +
      'log("context", err(function () { structuredClone(moved, { transfer: [moved] }); }), moved.width);' +
      // a message channel's transfer moves one too
      'var mc = new MessageChannel(); var other = new OffscreenCanvas(2, 2);' +
      'mc.port2.onmessage = function (e) { log("port", e.data instanceof OffscreenCanvas, e.data.width, other.width, e.ports.length); };' +
      'mc.port1.postMessage(other, [other]);' +
      '</script>',
  );
  assert.equal(
    await p.until('moved|'),
    'true|true|6|3|0|0|InvalidStateError|InvalidStateError|InvalidStateError',
  );
  assert.equal(await p.until('detached blob|'), 'InvalidStateError');
  assert.equal(
    await p.until('again|'),
    'DataCloneError|DataCloneError|DataCloneError',
  );
  assert.equal(await p.until('context|'), 'InvalidStateError|6');
  assert.equal(await p.until('port|'), 'true|2|0|0');
});

test('a canvas that hands its control to an OffscreenCanvas refuses its own context and size, and shows what the OffscreenCanvas draws', async () => {
  const p = await page(
    '<style>canvas{display:block;width:80px;height:40px}</style>' +
      '<canvas id="c" width="4" height="2"></canvas><script>' +
      LOG +
      'var c = document.getElementById("c"); var oc = c.transferControlToOffscreen();' +
      'log("placeholder", oc instanceof OffscreenCanvas, oc.width, oc.height,' +
      '  err(function () { c.getContext("2d"); }), err(function () { c.width = 8; }),' +
      '  err(function () { c.toDataURL(); }), err(function () { c.transferControlToOffscreen(); }), c.width);' +
      'var used = document.createElement("canvas"); used.getContext("2d");' +
      'log("used", err(function () { used.transferControlToOffscreen(); }));' +
      'var x = oc.getContext("2d"); x.fillStyle = "#ff0000"; x.fillRect(0, 0, 2, 2); x.fillStyle = "#0000ff"; x.fillRect(2, 0, 2, 2);' +
      'log("drawn", px(x, 0, 0));' +
      '</script>',
  );
  assert.equal(
    await p.until('placeholder|'),
    'true|4|2|InvalidStateError|InvalidStateError|InvalidStateError|InvalidStateError|4',
  );
  assert.equal(await p.until('used|'), 'InvalidStateError');
  assert.equal(await p.until('drawn|'), '255,0,0,255');
  if (!FONTS) return;
  // the bitmap stretched over the placeholder's box
  await waitForPixel(p.result.ctx, 20, 20, '#ff0000', {
    message: 'the left half, drawn on the OffscreenCanvas',
  });
  await waitForPixel(p.result.ctx, 60, 20, '#0000ff', {
    message: 'the right half',
  });
});

test('a placeholder is the size its OffscreenCanvas came to from the next frame on, and shows what it had until then', async () => {
  // WPT's offscreencanvas.resize: its width stayed what it was for good, and
  // what a page read of it was the new bitmap at once
  const p = await page(
    '<canvas id="c" width="10" height="20"></canvas><canvas id="w" width="4" height="4"></canvas><script>' +
      LOG +
      'var c = document.getElementById("c"); var oc = c.transferControlToOffscreen();' +
      'var x = oc.getContext("2d"); x.fillStyle = "#f00"; x.fillRect(0, 0, 10, 20);' +
      'setTimeout(function () {' +
      '  oc.width = 30; oc.height = 40; x.fillStyle = "#0f0"; x.fillRect(0, 0, 30, 40);' +
      '  var into = document.createElement("canvas").getContext("2d"); into.drawImage(c, 0, 0);' +
      '  log("before", c.width, c.height, px(into, 5, 5), px(into, 15, 5));' +
      '  requestAnimationFrame(function () {' +
      '    into.clearRect(0, 0, 300, 150); into.drawImage(c, 0, 0);' +
      '    var s = getComputedStyle(c);' +
      '    log("after", c.width, c.height, c.getAttribute("width"), s.width, s.height, px(into, 29, 39), px(into, 30, 5));' +
      '  });' +
      '}, 0);' +
      'var w = document.getElementById("w"); var wo = w.transferControlToOffscreen();' +
      'var t = ' +
      worker(
        'onmessage = function (e) { var c = e.data; c.width = 12; c.height = 6; c.getContext("2d").fillRect(0, 0, 12, 6); }',
      ) +
      '; t.postMessage(wo, [wo]);' +
      '(function wait() { if (w.width !== 12) return setTimeout(wait, 5); log("worker", w.width, w.height); })();' +
      '</script>',
  );
  assert.equal(await p.until('before|'), '10|20|255,0,0,255|0,0,0,0');
  assert.equal(
    await p.until('after|'),
    '30|40|10|30px|40px|0,255,0,255|0,0,0,0',
  );
  assert.equal(await p.until('worker|'), '12|6');
});

test('createImageBitmap reads what a placeholder shows, createImageData is of its context’s space, and a canvas goes from one worker to another', async () => {
  // WPT's offscreencanvas.resize, canvas-color-space-settings and
  // offscreencanvas.transfercontrol.to.offscreen.w
  const p = await page(
    '<canvas id="c" width="10" height="20"></canvas><canvas id="d" width="100" height="50"></canvas><script>' +
      LOG +
      'var c = document.getElementById("c"); var oc = c.transferControlToOffscreen();' +
      'oc.getContext("2d"); oc.width = 30; oc.height = 40;' +
      'var first = createImageBitmap(c);' +
      'requestAnimationFrame(function () { createImageBitmap(c).then(function (then) {' +
      '  first.then(function (b) { log("bitmap", b.width, b.height, then.width, then.height); }); }); });' +
      'var x = document.createElement("canvas").getContext("2d", { colorSpace: "display-p3" });' +
      'log("space", x.createImageData(1, 1).colorSpace, x.createImageData(1, 1, {}).colorSpace,' +
      '  x.createImageData(1, 1, { colorSpace: "srgb" }).colorSpace);' +
      `var a = ${worker('onmessage = function (e) { if (e.data.port) self.to = e.data.port; else self.to.postMessage(e.data, [e.data]); }')};` +
      `var b = ${worker('onmessage = function (e) { e.data.port.onmessage = function (m) { postMessage([m.data.width, m.data.height]); }; }')};` +
      'b.onmessage = function (e) { log("sent", e.data.join(",")); };' +
      'var ch = new MessageChannel(); var moved = document.getElementById("d").transferControlToOffscreen();' +
      'b.postMessage({ port: ch.port2 }, [ch.port2]); a.postMessage({ port: ch.port1 }, [ch.port1]);' +
      'a.postMessage(moved, [moved]);' +
      '</script>',
    15000,
  );
  assert.equal(await p.until('space|'), 'display-p3|display-p3|srgb');
  assert.equal(await p.until('bitmap|'), '10|20|30|40');
  assert.equal(await p.until('sent|'), '100,50');
});

test('a worker has OffscreenCanvas, createImageBitmap and animation frames, and no canvas element’s context', async () => {
  const p = await page(
    '<script>' +
      LOG +
      `var w = ${worker(
        'var oc = new OffscreenCanvas(2, 2); var x = oc.getContext("2d"); x.fillStyle = "#ff00ff"; x.fillRect(0, 0, 2, 2);' +
          'var bm = oc.transferToImageBitmap();' +
          'requestAnimationFrame(function (t) {' +
          '  postMessage({ kinds: [typeof OffscreenCanvas, typeof OffscreenCanvasRenderingContext2D, typeof ImageBitmap,' +
          '    typeof createImageBitmap, typeof ImageBitmapRenderingContext, typeof CanvasRenderingContext2D,' +
          '    typeof HTMLCanvasElement, typeof t, typeof cancelAnimationFrame].join(","), bm: bm }, [bm]);' +
          '  postMessage({ after: bm.width });' +
          '});',
      )};` +
      'w.onmessage = function (e) {' +
      '  if ("after" in e.data) { log("after", e.data.after); return; }' +
      '  var c = new OffscreenCanvas(2, 2).getContext("2d"); c.drawImage(e.data.bm, 0, 0);' +
      '  log("worker", e.data.kinds, e.data.bm.width, px(c, 1, 1)); };' +
      '</script>',
    15000,
  );
  assert.equal(
    await p.until('worker|'),
    'function,function,function,function,function,undefined,undefined,number,function|2|255,0,255,255',
  );
  assert.equal(await p.until('after|'), '0');
});

test('a canvas transferred to a worker keeps the direction its placeholder had', async () => {
  // WPT's canvas.2d.offscreen.worker.direction.inherit and lang.inherit: a
  // worker has no document to read them of, and set the text by its own
  const p = await page(
    '<canvas id="r" dir="rtl"></canvas><canvas id="l"></canvas><script>' +
      LOG +
      `var w = ${worker(
        'onmessage = function (e) { postMessage(e.data.map(function (c) {' +
          '  var x = c.getContext("2d"); x.font = "20px serif"; var m = x.measureText("abc");' +
          '  return m.actualBoundingBoxLeft > m.width / 2; })); };',
      )};` +
      'w.onmessage = function (e) { log("rtl", e.data.join(",")); };' +
      'var cs = ["r", "l"].map(function (id) { return document.getElementById(id).transferControlToOffscreen(); });' +
      'w.postMessage(cs, cs);' +
      '</script>',
    15000,
  );
  if (!FONTS) return;
  assert.equal(await p.until('rtl|'), 'true,false');
});

test('an OffscreenCanvas a canvas gave its control to draws in that canvas’s box from a worker', async () => {
  const p = await page(
    '<style>canvas{display:block;width:80px;height:40px}</style>' +
      '<canvas id="c" width="4" height="2"></canvas><script>' +
      LOG +
      'var c = document.getElementById("c"); var oc = c.transferControlToOffscreen();' +
      `var w = ${worker(
        'onmessage = function (e) { var oc = e.data.canvas; var x = oc.getContext("2d");' +
          '  requestAnimationFrame(function () {' +
          '    x.fillStyle = "#00ff00"; x.fillRect(0, 0, 4, 2); x.fillStyle = "#0000ff"; x.fillRect(2, 0, 2, 2);' +
          '    var d = x.getImageData(0, 0, 1, 1).data;' +
          '    postMessage([oc.width, oc.height, d[1]].join(","));' +
          '  }); };',
      )};` +
      'w.onmessage = function (e) { log("worker", e.data, oc.width, err(function () { oc.getContext("2d"); })); };' +
      'w.postMessage({ canvas: oc }, [oc]);' +
      '</script>',
    15000,
  );
  assert.equal(await p.until('worker|'), '4,2,255|0|InvalidStateError');
  if (!FONTS) return;
  await waitForPixel(p.result.ctx, 20, 20, '#00ff00', {
    message: 'the left half, drawn in the worker',
  });
  await waitForPixel(p.result.ctx, 60, 20, '#0000ff', {
    message: 'the right half',
  });
});

test('a page reads a placeholder as what it shows: its OffscreenCanvas here, or the frames one in a worker sent', async () => {
  // WPT's canvas.2d.offscreen.worker.*: a page drew its placeholder until
  // the worker's first frame showed in it, and read nothing for good
  const p = await page(
    '<canvas id="here" width="4" height="2"></canvas><canvas id="there" width="4" height="2"></canvas><script>' +
      LOG +
      'var read = function (from) { var c = document.createElement("canvas"); c.width = 4; c.height = 2;' +
      '  var x = c.getContext("2d"); x.drawImage(from, 0, 0); return px(x, 3, 1); };' +
      'var here = document.getElementById("here"), oc = here.transferControlToOffscreen();' +
      'var y = oc.getContext("2d"); y.fillStyle = "#ff0000"; y.fillRect(0, 0, 4, 2);' +
      'log("here", read(here));' +
      'var there = document.getElementById("there"), sent = there.transferControlToOffscreen();' +
      `var w = ${worker(
        'onmessage = function (e) { var x = e.data.canvas.getContext("2d");' +
          '  x.fillStyle = "#00ff00"; x.fillRect(0, 0, 4, 2); };',
      )};` +
      'w.postMessage({ canvas: sent }, [sent]);' +
      'var tries = 0; (function look() { var got = read(there);' +
      '  if (got.split(",")[3] === "0" && ++tries < 200) return requestAnimationFrame(look);' +
      '  log("there", got); })();' +
      '</script>',
    15000,
  );
  assert.equal(await p.until('here|'), '255,0,0,255');
  assert.equal(await p.until('there|'), '0,255,0,255');
});

nodeTest(
  'encodePng writes what a decoder reads back, through every filter',
  () => {
    // a gradient across and down, and a flat run, so each row takes its own
    // filter
    const width = 17;
    const height = 9;
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const o = (y * width + x) * 4;
        rgba[o] = x * 15;
        rgba[o + 1] = y < 4 ? 200 : y * 28;
        rgba[o + 2] = (x * y) & 255;
        rgba[o + 3] = x === 0 ? 0 : 255 - y;
      }
    }
    const png = PNG.sync.read(Buffer.from(encodePng(width, height, rgba)));
    assert.equal(png.width, width);
    assert.equal(png.height, height);
    assert.deepEqual([...png.data], [...rgba]);
  },
);

test('a bitmap too large to make rejects with InvalidStateError, where the allocation threw', async () => {
  // WPT's createImageBitmap-sizeOverflow and -invalid-args: a RangeError of
  // the typed array's own was what the page was handed
  const p = await page(
    '<script>' +
      LOG +
      'function why(p) { return p.then(function (b) { return "made " + b.width; }, function (e) { return e.name + (e instanceof DOMException ? "" : "!"); }); }' +
      'var src = new OffscreenCanvas(20, 20);' +
      'Promise.all([' +
      '  why(createImageBitmap(src, 0, 0, 100000000, 100000000)),' +
      '  why(createImageBitmap(new ImageData(20, 20), { resizeWidth: 2122252543 })),' +
      '  why(createImageBitmap(new ImageData(20, 20), 4294967400, 10, 10, 10)),' +
      '  why(createImageBitmap(src, { resizeWidth: 16384, resizeHeight: 2 })),' +
      ']).then(function (r) { log("big", r.join(",")); });' +
      '</script>',
  );
  assert.equal(
    await p.until('big|'),
    'InvalidStateError,InvalidStateError,made 10,made 16384',
  );
});
