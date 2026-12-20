// A worker's `FontFace` and `self.fonts` (CSS Font Loading 3, 2.6), in
// `src/html/scripts/dom.ts`: a worker has no document whose fonts draw
// anything, so a face there is a status and the bytes it holds, in a set with
// a `ready` and the loading events. A script that draws a document's text in
// a worker, as rida.dev's glass worker does, throws without one.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const worker = (source: string): string =>
  `new Worker(URL.createObjectURL(new Blob([${JSON.stringify(source)}], { type: "application/javascript" })))`;

test('a worker has fonts, and a face it makes from bytes loads and is added to it', async () => {
  const p = await scriptedPage(
    '<script>' +
      `var w = ${worker(
        'var out = []; var events = [];' +
          'out.push(typeof self.fonts, self.fonts instanceof FontFaceSet, self.fonts.status, self.fonts === self.fonts);' +
          'self.fonts.onloading = function () { events.push("loading"); };' +
          'self.fonts.addEventListener("loadingdone", function (e) { events.push("done" + e.fontfaces.length); });' +
          'var f = new FontFace("Test", new Uint8Array([1, 2, 3]).buffer, { weight: "700" });' +
          'out.push(f.status, f.family, f.weight);' +
          'self.fonts.add(f);' +
          'out.push(self.fonts.status, self.fonts.size, self.fonts.has(f), self.fonts.check("700 12px Test"));' +
          'var ready = self.fonts.ready;' +
          'f.loaded.then(function () { return ready; }).then(function () {' +
          '  out.push(f.status, self.fonts.status, self.fonts.check("700 12px Test"), self.fonts.size);' +
          '  out.push(self.fonts.delete(f), self.fonts.size, self.fonts.delete(f));' +
          '  postMessage(out.join(",") + "|" + events.join(",")); });',
      )};` +
      'w.onmessage = function (e) { console.log("fonts|" + e.data); };' +
      '</script>',
    15000,
  );
  assert.equal(
    await p.until('fonts|'),
    'object,true,loaded,true,loading,Test,700,loading,1,true,false,' +
      'loaded,loaded,true,1,true,0,false|loading,done1',
  );
});

test('a worker’s face that is not a FontFace is refused by its set, and a bad url face fails to load', async () => {
  const p = await scriptedPage(
    '<script>' +
      `var w = ${worker(
        'function err(f) { try { f(); return "none"; } catch (e) { return e.name; } }' +
          'var bad = new FontFace("Bad", "url(missing.woff2)");' +
          'var out = [bad.status, err(function () { self.fonts.add({}); }), err(function () { self.fonts.has(1); })];' +
          'bad.load().then(function () { out.push("loaded"); }, function (e) { out.push(e.name); })' +
          '  .then(function () { out.push(bad.status); postMessage(out.join(",")); });',
      )};` +
      'w.onmessage = function (e) { console.log("bad|" + e.data); };' +
      '</script>',
    15000,
  );
  assert.equal(
    await p.until('bad|'),
    'unloaded,TypeError,TypeError,NetworkError,error',
  );
});

test('a worker’s fonts refuse a font that is no font, a CSS-wide keyword or a var(), as the page’s do', async () => {
  // WPT's fontfaceset-load-css-wide-keywords and fontfaceset-load-var
  const p = await scriptedPage(
    '<script>' +
      `var w = ${worker(
        'function err(f) { try { f(); return "none"; } catch (e) { return e.name; } }' +
          'var out = [err(function () { self.fonts.check("initial"); }), err(function () { self.fonts.check("12px serif"); })];' +
          'Promise.all(["inherit", "var(--x) serif", "12px serif"].map(function (f) {' +
          '  return self.fonts.load(f).then(function () { return "ok"; }, function (e) { return e.name; });' +
          '})).then(function (r) { postMessage(out.concat(r).join(",")); });',
      )};` +
      'w.onmessage = function (e) { console.log("syntax|" + e.data); };' +
      '</script>',
    15000,
  );
  assert.equal(
    await p.until('syntax|'),
    'SyntaxError,none,SyntaxError,SyntaxError,ok',
  );
});

test('text drawn on an OffscreenCanvas in a worker is set in the page’s fonts, as it is on the page', async () => {
  const draw =
    'var c = new OffscreenCanvas(120, 30); var x = c.getContext("2d");' +
    'x.font = "20px sans-serif"; x.fillStyle = "#000"; x.fillText("Hello", 2, 22);' +
    'var m = x.measureText("Hello").width; var d = x.getImageData(0, 0, 120, 30).data;' +
    'var n = 0; for (var i = 3; i < d.length; i += 4) if (d[i]) n++;';
  const p = await scriptedPage(
    '<script>' +
      `var w = ${worker(`${draw} postMessage(n + "," + m);`)};` +
      'w.onmessage = function (e) { console.log("w|" + e.data); };' +
      `${draw} console.log("page|" + n + "," + m);` +
      '</script>',
    15000,
  );
  const inWorker = await p.until('w|');
  const onPage = await p.until('page|');
  // with no fonts (the mock backend) the page has no ink and a worker the
  // same: they are asked of one engine
  assert.equal(inWorker, onPage);
  if (FONTS) assert.ok(Number(inWorker.split(',')[0]) > 0, 'it inked');
});

test('a worker’s canvas sets its text in the faces of its own fonts, and in none of the document’s', async () => {
  // WPT's offscreen/text/*.worker: a worker's FontFace loaded, and its
  // text was set in the page's fallback, which no CanvasTest square is
  if (!FONTS) return;
  const { readFileSync } = await import('node:fs');
  const mono = readFileSync(FONTS.monospace);
  const bytes = JSON.stringify([
    ...new Uint8Array(mono.buffer, mono.byteOffset, mono.length),
  ]);
  const p = await scriptedPage(
    '<script>' +
      `var bytes = new Uint8Array(${bytes});` +
      `var w = ${worker(
        'onmessage = function (e) {' +
          '  var x = new OffscreenCanvas(10, 10).getContext("2d");' +
          '  var width = function (font) { x.font = font; return x.measureText("iiii").width; };' +
          '  var before = width("30px Landed, sans-serif");' +
          '  var face = new FontFace("Landed", e.data); face.load(); self.fonts.add(face);' +
          '  self.fonts.ready.then(function () {' +
          '    var after = width("30px Landed, sans-serif");' +
          '    self.fonts.delete(face);' +
          '    postMessage([before, after, width("30px Landed, sans-serif"),' +
          '      width("30px PageOnly, sans-serif"), width("30px sans-serif")].join(","));' +
          '  });' +
          '};',
      )};` +
      'w.onmessage = function (e) { console.log("w|" + e.data); };' +
      'var page = new FontFace("PageOnly", bytes.buffer.slice(0)); document.fonts.add(page);' +
      'page.load().then(function () {' +
      '  var x = new OffscreenCanvas(10, 10).getContext("2d");' +
      '  x.font = "30px PageOnly, sans-serif"; console.log("page|" + x.measureText("iiii").width);' +
      '  w.postMessage(bytes.buffer.slice(0));' +
      '});' +
      '</script>',
    20000,
  );
  const [before, after, deleted, pageOnly, sans] = (await p.until('w|'))
    .split(',')
    .map(Number);
  const onPage = Number(await p.until('page|'));
  // a monospace i is wider than a sans-serif one
  assert.ok(after > before * 1.2, `set in the face: ${after}, ${before}`);
  assert.equal(after, onPage, 'as the page sets it in the same face');
  assert.equal(deleted, before, 'and not once it is taken out');
  assert.equal(pageOnly, sans, 'and a document’s face is not the worker’s');
});
