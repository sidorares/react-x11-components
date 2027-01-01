// <Html scripts>' canvas text (HTML 4.12.5.1.8): set by the host's text engine
// (`src/html/canvas-text.ts`), and painted by the page's realm as any shape
// is, so a transform, a clip, an alpha and a compositing operator all reach
// it. What is drawn is read back from the bitmap and held to where a
// `<span>` in the same font says the text is, rather than to another of the
// context's own answers, which would pass however wrong the two were.
import { strokeOf } from '../../src/html/text-stroke.js';
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { CanvasText } from '../../src/html/canvas-text.js';
import { openTypeLanguage } from '../../src/html/layout/opentype-language.js';
import type { ComputedStyle } from '../../src/html/css/style.js';
import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, scriptedPage, withFileMetrics } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

// real faces, and a worker of the page's: neither is on every runner
const test = SCRIPTS_CONTAINED && FONTS ? nodeTest : nodeTest.skip;

const LOG =
  'function log() { console.log([].slice.call(arguments).join("|")); }' +
  'var c = document.createElement("canvas"); c.width = 300; c.height = 200;' +
  'var x = c.getContext("2d");' +
  // what anything was drawn on, as left, top, right and bottom
  'function ink(of) {' +
  '  var t = of || x, w = t.canvas.width, h = t.canvas.height;' +
  '  var d = t.getImageData(0, 0, w, h).data, l = w, r = 0, u = h, b = 0;' +
  '  for (var q = 0; q < h; q += 1) for (var p = 0; p < w; p += 1) {' +
  '    if (d[(q * w + p) * 4 + 3] < 128) continue;' +
  '    if (p < l) l = p; if (p >= r) r = p + 1; if (q < u) u = q; b = q + 1;' +
  '  }' +
  '  return r > l ? [l, u, r, b] : null;' +
  '}' +
  'function wipe() { x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, 300, 200); }';

const near = (a: number, b: number, by: number, what: string): void => {
  assert.ok(Math.abs(a - b) <= by, `${what}: ${a}, within ${by} of ${b}`);
};

test("a font's rem and rlh are the root's as it is styled now, and its lh is the canvas's line height", async () => {
  // WPT's 2d.text-root-font-relative-units and parent-style-relative-units:
  // a root restyled since the last build was read as it had been, and
  // `lh` was a line height of the font's own
  const p = await scriptedPage(
    '<style>html { font-size: 5px; line-height: 7px } #k { font-size: 30px; line-height: 40px }</style>' +
      '<canvas id="k"></canvas><script>' +
      'var y = document.getElementById("k").getContext("2d"); var seen = [];' +
      'var set = function (f) { y.font = f; seen.push(y.font); };' +
      'set("2rem serif"); set("2em serif"); set("2lh/100 serif"); set("2rlh serif");' +
      'document.documentElement.style.fontSize = "8px"; set("3rem serif");' +
      'console.log("out " + JSON.stringify(seen));' +
      '</script>',
  );
  assert.deepEqual(JSON.parse(await p.until('out')), [
    '10px serif',
    '60px serif',
    '80px serif',
    '14px serif',
    '24px serif',
  ]);
});

test('fillText draws at its anchor, as far as a span in the font says', async () => {
  const p = await scriptedPage(
    '<span id="s" style="font:40px sans-serif">HHH</span><script>' +
      LOG +
      'var span = document.getElementById("s").getBoundingClientRect().width;' +
      'x.font = "40px sans-serif"; x.fillText("HHH", 20, 100);' +
      'var a = ink(); wipe();' +
      'x.textAlign = "right"; x.fillText("HHH", 200, 100);' +
      'var b = ink(); wipe();' +
      'x.textAlign = "center"; x.fillText("HHH", 150, 100);' +
      'var d = ink(); wipe(); x.textAlign = "start";' +
      'x.textBaseline = "top"; x.fillText("HHH", 20, 100);' +
      'var e = ink(); wipe(); x.textBaseline = "alphabetic";' +
      'log("drawn", JSON.stringify([span, a, b, d, e]));' +
      '</script>',
  );
  const [span, a, right, centre, top] = JSON.parse(await p.until('drawn|'));
  // three stems of an H inside the advance of each, and none past it
  assert.ok(a[0] >= 20 && a[0] < 28, `starts at its x: ${a}`);
  near(a[2] - 20, span, 6, 'runs as far as the span');
  assert.strictEqual(a[3], 100, 'stands on its baseline');
  assert.ok(a[1] > 60 && a[1] < 80, `an H's height above it: ${a}`);
  near(right[2], 200, 6, 'ends at a right anchor');
  near((centre[0] + centre[2]) / 2, 150, 3, 'centres on a centre anchor');
  assert.ok(top[1] > 100, `hangs under a top anchor: ${top}`);
});

test('text goes through the transform, and a clip, an alpha and an operator reach it', async () => {
  const p = await scriptedPage(
    '<script>' +
      LOG +
      'x.font = "20px sans-serif";' +
      'x.fillText("HHHH", 0, 40); var one = ink(); wipe();' +
      'x.scale(2, 3); x.fillText("HHHH", 0, 40); var scaled = ink(); wipe();' +
      // a quarter turn about the origin puts its height across
      'x.translate(150, 20); x.rotate(Math.PI / 2);' +
      'x.fillText("HHHH", 0, 0); var turned = ink(); wipe();' +
      // read from a fraction of a pixel, which sharp text cannot hide
      'x.fillStyle = "#ff0000"; x.font = "100px sans-serif";' +
      'x.globalAlpha = 0.5; x.fillText("H", 10, 120);' +
      'var d = x.getImageData(0, 0, 300, 200).data, most = 0, red = 0;' +
      'for (var i = 3; i < d.length; i += 4) if (d[i] > most) { most = d[i]; red = d[i - 3]; }' +
      'log("alpha", most, red); wipe(); x.globalAlpha = 1;' +
      'x.save(); x.beginPath(); x.rect(0, 0, 40, 200); x.clip();' +
      'x.fillText("H", 10, 120); var clipped = ink(); x.restore(); wipe();' +
      'x.fillRect(0, 0, 300, 200); x.globalCompositeOperation = "destination-out";' +
      'x.fillStyle = "#000"; x.fillText("H", 10, 120);' +
      'x.globalCompositeOperation = "source-over";' +
      'var stem = x.getImageData(24, 80, 1, 1).data[3], off = x.getImageData(200, 80, 1, 1).data[3];' +
      'wipe(); var g = x.createLinearGradient(0, 0, 0, 200);' +
      'g.addColorStop(0, "#ff0000"); g.addColorStop(1, "#0000ff"); x.fillStyle = g;' +
      'x.fillText("H", 10, 120); var low = x.getImageData(24, 110, 1, 1).data, high = x.getImageData(24, 60, 1, 1).data;' +
      'log("drawn", JSON.stringify([one, scaled, turned, clipped, stem, off, low[2] > high[2]]));' +
      '</script>',
  );
  const alpha = (await p.until('alpha|')).split('|').map(Number);
  near(alpha[0], 128, 2, 'half the alpha');
  const [one, scaled, turned, clipped, stem, off, gradient] = JSON.parse(
    await p.until('drawn|'),
  );
  const [w, h] = [one[2] - one[0], one[3] - one[1]];
  near(scaled[2] - scaled[0], w * 2, 4, 'twice as wide');
  near(scaled[3] - scaled[1], h * 3, 4, 'three times as tall');
  near(turned[2] - turned[0], h, 2, 'its height across');
  near(turned[3] - turned[1], w, 2, 'its width down');
  assert.ok(
    turned[0] >= 150 && turned[2] < 185,
    `up is to the right: ${turned}`,
  );
  assert.ok(clipped[2] <= 40, `the clip cuts it: ${clipped}`);
  assert.strictEqual(stem, 0, 'destination-out takes the stem out');
  assert.strictEqual(off, 255, 'and nothing else');
  assert.strictEqual(gradient, true, 'a gradient is read along the glyphs');
});

test('text lands at a fraction of a pixel, not on the nearest one', async () => {
  // pdf.js places a document a letter at a time: rounded to a pixel, its
  // spacing comes and goes along a line
  const p = await scriptedPage(
    '<script>' +
      LOG +
      'x.font = "12px sans-serif";' +
      'function sum(px) { wipe(); x.fillText("H", px, 40);' +
      '  var d = x.getImageData(0, 0, 40, 60).data, moment = 0, mass = 0;' +
      '  for (var q = 0; q < 60; q += 1) for (var p = 0; p < 40; p += 1) {' +
      '    var a = d[(q * 40 + p) * 4 + 3]; moment += a * (p + 0.5); mass += a;' +
      '  }' +
      '  return moment / mass; }' +
      'var at = sum(10); log("drawn", sum(10.25) - at, sum(10.5) - at, sum(10.75) - at);' +
      '</script>',
  );
  const [a, b, c] = (await p.until('drawn|')).split('|').map(Number);
  near(a, 0.25, 0.08, 'a quarter');
  near(b, 0.5, 0.08, 'a half');
  near(c, 0.75, 0.08, 'three quarters');
});

test('maxWidth takes a string in across, and none or less draws nothing', async () => {
  const p = await scriptedPage(
    '<script>' +
      LOG +
      'x.font = "30px sans-serif";' +
      'x.fillText("HHHHHHHH", 10, 60, 80); var kept = ink(); wipe();' +
      'x.fillText("HH", 10, 60, 280); var wide = ink(); wipe();' +
      'x.fillText("HH", 10, 60, 0); x.fillText("HH", 10, 60, -1); x.fillText("HH", 10, 60, NaN);' +
      'x.fillText("HH", Infinity, 60); x.fillText("HH", 10, NaN); x.fillText("   \\n", 10, 60);' +
      'log("drawn", JSON.stringify([kept, wide, ink()]));' +
      '</script>',
  );
  const [kept, wide, none] = JSON.parse(await p.until('drawn|'));
  assert.ok(kept[2] <= 90 && kept[2] > 80, `in 80 from 10: ${kept}`);
  assert.ok(kept[3] - kept[1] > 15, `no shorter for it: ${kept}`);
  assert.ok(wide[2] < 70, `more room does not stretch it: ${wide}`);
  assert.strictEqual(none, null);
});

test('strokeText draws the edge of a glyph and not its inside', async () => {
  const p = await scriptedPage(
    '<script>' +
      LOG +
      'x.font = "bold 120px sans-serif"; x.lineWidth = 2;' +
      'x.fillText("H", 20, 150);' +
      // the middle of the stem, found from what fills it
      'var d = x.getImageData(0, 80, 300, 1).data, l = 0, r = 0;' +
      'for (var i = 0; i < 300; i += 1) if (d[i * 4 + 3] > 128) { if (!l) l = i; else if (r === 0 && d[(i + 1) * 4 + 3] < 128) r = i + 1; }' +
      'wipe(); x.strokeText("H", 20, 150);' +
      'var e = x.getImageData(0, 80, 300, 1).data;' +
      'log("drawn", r - l, e[((l + r) >> 1) * 4 + 3], e[l * 4 + 3] + e[(l - 1) * 4 + 3], JSON.stringify(ink()));' +
      '</script>',
  );
  const [stem, middle, edge, box] = (await p.until('drawn|')).split('|');
  assert.ok(Number(stem) > 10, `a stem to stand in: ${stem}`);
  assert.strictEqual(Number(middle), 0, 'nothing inside it');
  assert.ok(Number(edge) > 128, `a pen's width on its edge: ${edge}`);
  assert.ok(JSON.parse(box), 'and the rest of the glyph');
});

test('measureText reads the font, and a span in it agrees', async () => {
  const p = await scriptedPage(
    '<span id="s" style="font:italic 700 24px serif;white-space:pre">Hello, world</span><script>' +
      LOG +
      'var want = document.getElementById("s").getBoundingClientRect().width;' +
      'x.font = "italic 700 24px serif";' +
      'var m = x.measureText("Hello, world");' +
      'log("widths", want, m.width);' +
      'log("class", m instanceof TextMetrics, Object.prototype.toString.call(m),' +
      '  Object.keys(TextMetrics.prototype).length, (function () { try { new TextMetrics(); } catch (e) { return e.name; } })());' +
      'x.font = "20px sans-serif"; var a = x.measureText("ab").width;' +
      'x.font = "40px sans-serif"; log("doubles", a, x.measureText("ab").width);' +
      'var dot = x.measureText(".").width, space = x.measureText(". ").width - dot;' +
      'log("spaces", space > 0, x.measureText("  ").width > 0, x.measureText("").width);' +
      'var H = x.measureText("H"); log("ink", H.actualBoundingBoxLeft < 1, H.actualBoundingBoxRight <= H.width, H.actualBoundingBoxAscent > 20, Math.abs(H.actualBoundingBoxDescent) < 2);' +
      'var y = x.measureText("g"); log("below", y.actualBoundingBoxDescent > 4);' +
      'log("font", H.fontBoundingBoxAscent > 30, H.fontBoundingBoxDescent > 4, H.alphabeticBaseline, H.emHeightAscent + H.emHeightDescent);' +
      'x.textBaseline = "top"; var t = x.measureText("H"); log("anchored", Math.round(t.emHeightAscent), Math.round(t.alphabeticBaseline + H.emHeightAscent));' +
      'x.textBaseline = "alphabetic"; x.textAlign = "center"; var q = x.measureText("H"); log("centred", Math.round((q.actualBoundingBoxRight + q.width / 2 - H.actualBoundingBoxRight) * 100));' +
      'x.textAlign = "start"; x.letterSpacing = "5px"; log("spaced", Math.round(x.measureText("ab").width - a * 2));' +
      'x.letterSpacing = "0px"; x.wordSpacing = "1em"; var w = x.measureText("a b").width; x.wordSpacing = "0px"; log("word", Math.round(w - x.measureText("a b").width));' +
      // a space's spacing, exactly, three times, whatever is kerned across them
      'x.font = "20px sans-serif"; x.wordSpacing = "1em"; var hw = x.measureText("AV To, Yo. Wa").width; x.wordSpacing = "0px"; log("exact", hw - x.measureText("AV To, Yo. Wa").width);' +
      '</script>',
  );
  const [want, got] = (await p.until('widths|')).split('|').map(Number);
  near(got, want, 0.5, 'as wide as the span');
  // each attribute is enumerable, as Web IDL has it
  assert.strictEqual(
    await p.until('class|'),
    'true|[object TextMetrics]|16|TypeError',
  );
  const [one, two] = (await p.until('doubles|')).split('|').map(Number);
  near(two, one * 2, 0.5, 'twice the size is twice as wide');
  assert.strictEqual(await p.until('spaces|'), 'true|true|0');
  assert.strictEqual(await p.until('ink|'), 'true|true|true|true');
  assert.strictEqual(await p.until('below|'), 'true');
  assert.strictEqual(await p.until('font|'), 'true|true|0|40');
  assert.strictEqual(await p.until('anchored|'), '0|0');
  assert.strictEqual(await p.until('centred|'), '0');
  assert.strictEqual(await p.until('spaced|'), '10');
  assert.strictEqual(await p.until('word|'), '40');
  assert.strictEqual(await p.until('exact|'), '60');
});

test('a font is read as CSS reads it, and what is none is ignored', async () => {
  const p = await scriptedPage(
    '<canvas id="in" style="font-size:30px"></canvas><script>' +
      LOG +
      'var seen = [];' +
      '["20px serif", "italic 12px serif", "bold 10pt serif", "small-caps 700 8px/3 Unknown Font, sans-serif"].forEach(function (f) { x.font = f; seen.push(x.font); });' +
      'log("read", JSON.stringify(seen));' +
      'x.font = "20px serif";' +
      '["", "bogus", "12px", "inherit", "initial", "12px var(--a)", "20 serif"].forEach(function (f) { x.font = f; });' +
      'log("kept", x.font);' +
      'var y = document.getElementById("in").getContext("2d"); y.font = "2em serif"; log("em", y.font);' +
      // no document holds it, so an em is of the 10px a context starts at
      'x.font = "2em serif"; log("no document", x.font);' +
      'var s = document.createElement("canvas").getContext("2d");' +
      's.font = "50px sans-serif"; log("measured", s.measureText("H").width > 20);' +
      'x.save(); x.font = "20px serif"; x.restore(); log("restored", x.font);' +
      'x.textAlign = "bogus"; x.textBaseline = "x"; x.direction = "up"; x.fontKerning = "x"; x.fontStretch = "x"; x.fontVariantCaps = "x"; x.textRendering = "x"; x.letterSpacing = "wide"; x.wordSpacing = "9";' +
      'log("keywords", x.textAlign, x.textBaseline, x.direction, x.fontKerning, x.fontStretch, x.fontVariantCaps, x.textRendering, x.letterSpacing, x.wordSpacing, x.lang);' +
      '</script>',
  );
  assert.deepStrictEqual(JSON.parse(await p.until('read|')), [
    '20px serif',
    'italic 12px serif',
    '700 13.3333px serif',
    'small-caps 700 8px Unknown Font, sans-serif',
  ]);
  assert.strictEqual(await p.until('kept|'), '20px serif');
  assert.strictEqual(await p.until('em|'), '60px serif');
  assert.strictEqual(await p.until('no document|'), '20px serif');
  assert.strictEqual(await p.until('measured|'), 'true');
  assert.strictEqual(await p.until('restored|'), '20px serif');
  assert.strictEqual(
    await p.until('keywords|'),
    'start|alphabetic|inherit|auto|normal|normal|auto|0px|0px|inherit',
  );
});

test('a string is set again in the face that lands, not kept in the one before it', async () => {
  // pdf.js loads a document's fonts with `new FontFace` and draws in them
  const { readFileSync } = await import('node:fs');
  const mono = readFileSync(FONTS!.monospace);
  const bytes = [...new Uint8Array(mono.buffer, mono.byteOffset, mono.length)];
  const p = await scriptedPage(
    '<script>' +
      LOG +
      'x.font = "30px Landed, sans-serif";' +
      'x.fillText("iiii", 0, 50); var before = ink(); wipe();' +
      'log("before", x.measureText("iiii").width);' +
      `var face = new FontFace("Landed", new Uint8Array(${JSON.stringify(bytes)}).buffer);` +
      'document.fonts.add(face);' +
      'face.load().then(function () { x.fillText("iiii", 0, 50);' +
      '  log("after", JSON.stringify(before), JSON.stringify(ink()), x.measureText("iiii").width);' +
      '}, function (e) { log("after", "failed " + e); });' +
      '</script>',
    20000,
  );
  const was = Number(await p.until('before|'));
  const [before, after, width] = (await p.until('after|')).split('|');
  assert.ok(
    Number(width) > was * 1.2,
    `a monospace i is wider: ${width}, ${was}`,
  );
  assert.ok(
    JSON.parse(after)[2] > JSON.parse(before)[2] + 5,
    `and is drawn so: ${before}, ${after}`,
  );
});

test("the context's fontStretch chooses a face as a font-stretch does", async () => {
  // it was an attribute that read back and reached nothing, so a family with
  // faces of two widths drew the regular one whatever it was set to
  const { readFileSync } = await import('node:fs');
  const mono = readFileSync(FONTS!.monospace);
  const bytes = [...new Uint8Array(mono.buffer, mono.byteOffset, mono.length)];
  const sans = readFileSync(FONTS!['sans-serif']);
  const regular = [
    ...new Uint8Array(sans.buffer, sans.byteOffset, sans.length),
  ];
  const p = await scriptedPage(
    '<script>' +
      LOG +
      'function width() { return x.measureText("iiii").width; }' +
      // and the width is a face's from its setter as much as from the
      // descriptors it was made with
      `var wide = new FontFace("Widths", new Uint8Array(${JSON.stringify(bytes)}).buffer);` +
      'wide.stretch = "ultra-expanded";' +
      `var plain = new FontFace("Widths", new Uint8Array(${JSON.stringify(regular)}).buffer);` +
      `var named = new FontFace("condensed", new Uint8Array(${JSON.stringify(bytes)}).buffer);` +
      'document.fonts.add(wide); document.fonts.add(plain); document.fonts.add(named);' +
      'Promise.all([wide.load(), plain.load(), named.load()]).then(function () {' +
      '  x.font = "30px Widths";' +
      '  var a = width();' +
      '  x.fillText("iiii", 0, 50); var seen = ink(); wipe();' +
      '  x.fontStretch = "ultra-expanded";' +
      '  var b = width();' +
      '  x.fillText("iiii", 0, 50); var then = ink(); wipe();' +
      '  var read = x.font;' +
      // a `font` brings its width with it, over what the attribute was set
      // to, as Chrome has it (WPT's fontStretch.change.font)
      '  x.font = "condensed 30px Widths";' +
      '  var c = width();' +
      // and a family of that name is no width
      '  x.font = "30px condensed";' +
      '  var e = width();' +
      '  log("widths", a, b, JSON.stringify(seen), JSON.stringify(then), read, c, e);' +
      '}, function (e) { log("widths", "failed " + e); });' +
      '</script>',
    20000,
  );
  const [a, b, seen, then, read, c, e] = (await p.until('widths|')).split('|');
  assert.ok(Number(b) > Number(a) * 1.2, `the wide face: ${a}, ${b}`);
  assert.ok(
    JSON.parse(then)[2] > JSON.parse(seen)[2] + 5,
    `and it is drawn in it: ${seen}, ${then}`,
  );
  assert.strictEqual(read, '30px Widths', 'and `font` reads as it was set');
  assert.strictEqual(c, a, 'a width in `font` is the context’s');
  assert.strictEqual(e, b, 'and a family that reads like one is a family');
});

for (const where of ['a page', 'a worker']) {
  test(`${where}'s canvas is set in the face it asks for, however the faces of the family came`, async () => {
    // a second face of a family has its faces registered under other names,
    // which left the one that was in out, and the first string drawn after it
    // was set in the fallback (WPT's canvas.2d.fontStretch.*)
    const { readFileSync } = await import('node:fs');
    const file = (path: string) => readFileSync(path).toString('base64');
    const script =
      'var bytes = function (b) { return Uint8Array.from(atob(b), function (c) { return c.charCodeAt(0); }).buffer; };' +
      `var one = bytes("${file(FONTS!.monospace)}"), two = bytes("${file(FONTS!['sans-serif'])}");` +
      // what each asks, the face that is for it and the one that is not
      'var cases = [' +
      '  ["", "condensed", { stretch: "condensed" }, {}],' +
      '  ["italic", "", { style: "italic" }, {}],' +
      '  ["oblique 30deg", "", { style: "oblique 20deg 40deg" }, { style: "oblique 5deg" }],' +
      '  ["700", "", { weight: "600 800" }, { weight: "400" }],' +
      '  ["700", "", { weight: "700" }, { weight: "400" }]];' +
      'var made = [], add = function (family, data, init) {' +
      '  var f = new FontFace(family, data, init); made.push(f.load());' +
      '  (self.document ? document.fonts : self.fonts).add(f); };' +
      'add("Alone", one, {}); add("Other", two, {});' +
      'cases.forEach(function (c, i) {' +
      '  add("A" + i, one, c[2]); add("A" + i, two, c[3]);' +
      '  add("B" + i, two, c[3]); add("B" + i, one, c[2]); });' +
      'var width = function (font, stretch) {' +
      '  var x = new OffscreenCanvas(300, 100).getContext("2d");' +
      '  x.font = font; if (stretch) x.fontStretch = stretch;' +
      '  return x.measureText("iiii").width.toFixed(2); };' +
      'Promise.all(made).then(function () {' +
      '  return (self.document ? document.fonts : self.fonts).ready;' +
      '}).then(function () {' +
      '  var out = [width("30px Alone"), width("30px Other")];' +
      '  cases.forEach(function (c, i) {' +
      '    out.push(width(c[0] + " 30px A" + i, c[1]), width(c[0] + " 30px B" + i, c[1])); });' +
      '  tell(out.join());' +
      '}).catch(function (e) { tell("failed " + e); });';
    const p = await scriptedPage(
      where === 'a page'
        ? `<script>var tell = function (m) { console.log("out " + m); };${script}</script>`
        : '<script>var w = new Worker(URL.createObjectURL(new Blob([' +
            JSON.stringify(`var tell = postMessage;${script}`) +
            '])));' +
            'w.onmessage = function (e) { console.log("out " + e.data); };</script>',
      20000,
    );
    const [alone, other, ...widths] = (await p.until('out')).split(',');
    assert.notStrictEqual(alone, other, 'the two are told apart');
    assert.deepEqual(
      widths,
      widths.map(() => alone),
      `width, italic, oblique, a range of weights and bold; ${other} is the other face`,
    );
    assert.strictEqual(widths.length, 10);
  });
}

test('a string of two directions is drawn as its runs are, each by itself from the left', async () => {
  // WPT's fillText-bidi-ltr and fillText-bidi-rtl: in one raster the runs
  // after the first were set at a fraction of its pixel, a shade apart
  const p = await scriptedPage(
    '<script>' +
      LOG +
      'x.font = "20px sans-serif";' +
      'function pixels() { var d = [].slice.call(x.getImageData(0, 0, 300, 200).data); wipe(); return d; }' +
      'function apart(whole, dir, runs) {' +
      '  x.direction = dir; x.textAlign = "left"; x.fillText(whole, 10, 100); var a = pixels(), at = 10;' +
      '  runs.forEach(function (r) { x.direction = r[1]; x.fillText(r[0], at, 100); at += x.measureText(r[0]).width; });' +
      '  var b = pixels(), n = 0; for (var i = 0; i < a.length; i += 1) if (a[i] !== b[i]) n += 1;' +
      '  return n + "/" + a.some(function (v) { return v > 200; });' +
      '}' +
      'log("out", apart("abc \u05d0\u05d1\u05d2 def", "ltr", [["abc ", "ltr"], ["\u05d0\u05d1\u05d2", "rtl"], [" def", "ltr"]]),' +
      '  apart("abc \u202e123\u202c def", "ltr", [["abc ", "ltr"], ["321", "ltr"], [" def", "ltr"]]),' +
      '  apart("\u05d0\u05d1\u05d2 123 \u05d3\u05d4\u05d5", "rtl", [[" \u05d3\u05d4\u05d5", "rtl"], ["123", "ltr"], ["\u05d0\u05d1\u05d2 ", "rtl"]]));' +
      '</script>',
  );
  assert.equal(await p.until('out|'), '0/true|0/true|0/true');
});

test('a string set right to left starts past the spaces it ends on, which are on its left', async () => {
  // an engine leaves those out of a line's width, so its first letter went
  // at the anchor, and a run drawn after another lost the space between them
  const p = await scriptedPage(
    '<script>' +
      LOG +
      'x.font = "40px sans-serif"; x.direction = "rtl"; x.textAlign = "left";' +
      'var space = x.measureText(" ").width;' +
      'x.fillText("HH", 20, 100); var bare = ink(); wipe();' +
      'x.fillText("HH  ", 20, 100); var spaced = ink(); wipe();' +
      'x.textAlign = "right"; x.fillText("HH", 200, 100); var end = ink(); wipe();' +
      'x.fillText("HH  ", 200, 100); var right = ink(); wipe();' +
      'log("drawn", space, JSON.stringify(bare), JSON.stringify(spaced), JSON.stringify(end), JSON.stringify(right));' +
      '</script>',
  );
  const [space, ...drawn] = (await p.until('drawn|')).split('|');
  const [a, b, end, right] = drawn.map((v) => JSON.parse(v));
  near(b[0] - a[0], 2 * Number(space), 1, 'the spaces on its left');
  near(right[2], end[2], 1, 'and it ends where it would with none');
});

test("a font's size may be math: the canvas's, and medium for a canvas with no style to go by", async () => {
  // WPT's canvas.2d.disconnected-font-size-math: `math serif` was no font,
  // and the context kept its 10px sans-serif
  const p = await scriptedPage(
    '<canvas id="k" style="font-size: 30px"></canvas><script>' +
      'var widths = function (x) { return [x.font, x.measureText("HHHH").width]; };' +
      'var y = document.getElementById("k").getContext("2d");' +
      'y.font = "math serif"; var inPage = widths(y); y.font = "30px serif"; var thirty = widths(y);' +
      'var z = new Document().createElementNS("http://www.w3.org/1999/xhtml", "canvas").getContext("2d");' +
      'z.font = "math serif"; var apart = widths(z); z.font = "medium serif"; var medium = widths(z);' +
      'var d = document.createElement("div"); d.style.font = "math serif"; d.style.fontSize; document.body.appendChild(d);' +
      'd.style.cssText = "font-size: 20px"; var e = document.createElement("span"); e.style.font = "math serif"; d.appendChild(e);' +
      'console.log("out " + JSON.stringify([inPage, thirty, apart, medium, getComputedStyle(e).fontSize]));' +
      '</script>',
  );
  const [inPage, thirty, apart, medium, span] = JSON.parse(
    await p.until('out'),
  ) as [
    [string, number],
    [string, number],
    [string, number],
    [string, number],
    string,
  ];
  near(inPage[1], thirty[1], 0.5, "math is the canvas's 30px");
  assert.notEqual(apart[0], '10px sans-serif', 'math serif is a font');
  near(apart[1], medium[1], 0.5, 'and medium where the canvas has no style');
  assert.equal(span, '20px', "in a document's style it is the parent's size");
});

test("a context's inherited direction is its canvas's as it is now, a dir set a moment before among it", async () => {
  // WPT's canvas.2d.direction.inherit.dynamic.canvas: the canvas's `dir`
  // changed in the task the strings were drawn in, and the second was set
  // right to left still, from the style the canvas had before
  const p = await scriptedPage(
    '<script>' +
      LOG +
      'document.body.appendChild(c); c.setAttribute("dir", "rtl");' +
      'x.font = "40px sans-serif"; x.fillText("HH", 100, 100); var rtl = ink(); wipe();' +
      'c.setAttribute("dir", "ltr"); x.fillText("HH", 100, 100); var ltr = ink();' +
      'log("drawn", x.direction, JSON.stringify(rtl), JSON.stringify(ltr));' +
      '</script>',
  );
  const [direction, rtl, ltr] = (await p.until('drawn|'))
    .split('|')
    .map((v, i) => (i ? JSON.parse(v) : v));
  assert.equal(direction, 'inherit');
  near(rtl[2], 100, 5, 'right to left, it ends at its anchor');
  near(ltr[0], 100, 5, 'left to right, it starts there');
  assert.ok(ltr[0] > rtl[2], `it moved past its anchor: ${rtl} then ${ltr}`);
});

test("a display's scale is no part of a canvas's units", async () => {
  const run = async (scale: number) => {
    const p = await scriptedPage(
      '<script>' +
        LOG +
        'x.font = "30px sans-serif"; x.fillText("HH", 10, 60);' +
        'log("drawn", x.measureText("HH").width, x.font, JSON.stringify(ink()));' +
        '</script>',
      5000,
      {},
      scale,
    );
    return p.until('drawn|');
  };
  assert.strictEqual(await run(2), await run(1));
});

test('an OffscreenCanvas draws text, and a worker, with no fonts, carries on', async () => {
  const worker =
    'var o = new OffscreenCanvas(40, 40), w = o.getContext("2d");' +
    'w.font = "20px sans-serif"; w.fillText("H", 5, 30);' +
    'postMessage(["measured", w.measureText("H").width > 0, w.font]);';
  const p = await scriptedPage(
    '<script>' +
      LOG +
      'var o = new OffscreenCanvas(100, 60), y = o.getContext("2d");' +
      'y.font = "30px sans-serif"; y.fillText("H", 5, 40);' +
      'log("drawn", JSON.stringify(ink(y)));' +
      `var t = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(worker)}], { type: "application/javascript" })));` +
      't.onmessage = function (e) { log(e.data.join("|")); };' +
      '</script>',
  );
  const box = JSON.parse(await p.until('drawn|'));
  assert.ok(box && box[0] >= 5 && box[3] === 40, `${box}`);
  assert.strictEqual(await p.until('measured|'), 'true|20px sans-serif');
});

nodeTest(
  'a glyph that reaches past half an em of its line is set with room for its ink',
  () => {
    // WPT's CanvasTest draws its `D` a whole em before its origin, which a
    // raster padded by half an em cut, so actualBoundingBoxLeft read 25 for 50
    const pads: number[] = [];
    const engine = {
      layout: () => ({
        width: 50,
        lines: [{ baseline: 40 }],
        coverage: ({ pad }: { pad: number }) => {
          pads.push(pad);
          const width = 50 + 2 * pad;
          const height = 50 + 2 * pad;
          const data = new Uint8Array(width * height);
          for (let y = pad; y < pad + 40; y += 1) {
            for (let x = Math.max(0, pad - 50); x < pad; x += 1) {
              data[y * width + x] = 255;
            }
          }
          return { width, height, data };
        },
      }),
      match: () => ({ metrics: () => ({ ascent: 40, descent: 10 }) }),
    };
    const style = {
      fontSize: 50,
      fontFamily: 'T',
      fontWeight: 400,
      fontStyle: 'normal',
      fontStretch: 100,
    } as unknown as ComputedStyle;
    const text = new CanvasText({
      fonts: () => engine as never,
      cascade: () => ({ canvasFont: () => style }) as never,
      styleOf: () => null,
      webFonts: {
        generation: 0,
        match: () => ({ keys: [], found: false }),
      } as never,
    });
    const setting = {
      direction: 'ltr' as const,
      letterSpacing: 0,
      wordSpacing: 0,
      kerning: 'auto',
      caps: null,
    };
    const raster = text.raster('50px T', 'D', 50, setting, 0)!;
    assert.deepStrictEqual(pads, [27, 102], 'set again with two ems of room');
    let left = raster.width;
    for (let y = 0; y < raster.height; y += 1) {
      for (let x = 0; x < raster.width; x += 1) {
        if (raster.data[y * raster.width + x] && x < left) left = x;
      }
    }
    assert.strictEqual(
      raster.x - left,
      50,
      'the whole em of ink before its origin',
    );
  },
);

test("a font's typographic lengths and its BASE table's baselines are what measureText reads and fillText stands text on", async () => {
  // WPT's CanvasTest asks for its typographic lengths, 0.75 and 0.25 em,
  // where ntk reads the hhea table's, 1.7 and 0.79, and has its hanging and
  // ideographic baselines in a BASE table, which were a guess at them
  const { readFileSync } = await import('node:fs');
  const mono = readFileSync(FONTS!.monospace);
  const font = withFileMetrics(
    new Uint8Array(mono.buffer, mono.byteOffset, mono.length),
    [0.75, 0.25],
    { hang: 0.5, ideo: 0.125 },
  );
  const p = await scriptedPage(
    '<script>' +
      LOG +
      `var face = new FontFace("Typo", new Uint8Array(${JSON.stringify([...font])}).buffer);` +
      'document.fonts.add(face);' +
      'face.load().then(function () {' +
      '  x.font = "40px Typo"; var m = x.measureText("H");' +
      '  log("lengths", m.fontBoundingBoxAscent, m.fontBoundingBoxDescent, m.emHeightAscent, m.emHeightDescent, m.hangingBaseline, m.alphabeticBaseline, m.ideographicBaseline);' +
      '  x.fillText("H", 10, 100); var alphabetic = ink(); wipe();' +
      '  x.textBaseline = "hanging"; x.fillText("H", 10, 100); var hanging = ink(); wipe();' +
      '  x.textBaseline = "ideographic"; x.fillText("H", 10, 100); var ideographic = ink(); wipe();' +
      '  log("drawn", alphabetic[3], hanging[3], ideographic[3]);' +
      '}, function (e) { log("lengths", "failed " + e); });' +
      '</script>',
    20000,
  );
  assert.strictEqual(await p.until('lengths|'), '30|10|30|10|20|0|5');
  // a baseline above the alphabetic one moves the text down by as much
  assert.strictEqual(await p.until('drawn|'), '100|120|105');
});

nodeTest(
  'a line tabulation, a next line and the separators are drawn on the line, as their glyphs',
  () => {
    // WPT's 2d.text.measure.width.space and 2d.text.draw.space.collapse.nonspace:
    // UAX #14 breaks a line after U+000B, and the engine set the rest of the
    // string on a second line, which measured and drew it short
    const runs: string[] = [];
    const engine = {
      layout: (given: { text: string }[]) => {
        const text = given.map((run) => run.text).join('');
        runs.push(text);
        return {
          width: text.length * 50,
          lines: [{ baseline: 40 }],
          coverage: ({ pad }: { pad: number }) => {
            const width = text.length * 50 + 2 * pad;
            const height = 50 + 2 * pad;
            const data = new Uint8Array(width * height);
            // each character a 10px stem at the start of its cell
            for (let i = 0; i < text.length; i += 1) {
              for (let y = pad; y < pad + 40; y += 1) {
                for (let x = pad + i * 50; x < pad + i * 50 + 10; x += 1) {
                  data[y * width + x] = 255;
                }
              }
            }
            return { width, height, data };
          },
        };
      },
      match: () => ({ metrics: () => ({ ascent: 40, descent: 10 }) }),
    };
    const style = {
      fontSize: 50,
      fontFamily: 'T',
      fontWeight: 400,
      fontStyle: 'normal',
      fontStretch: 100,
      fontVariantCaps: '',
    } as unknown as ComputedStyle;
    const text = new CanvasText({
      fonts: () => engine as never,
      cascade: () => ({ canvasFont: () => style }) as never,
      styleOf: () => null,
      webFonts: {
        generation: 0,
        match: () => ({ keys: [], found: false }),
      } as never,
    });
    const setting = {
      direction: 'ltr' as const,
      letterSpacing: 0,
      wordSpacing: 0,
      kerning: 'auto',
      caps: null,
    };
    assert.strictEqual(text.measure('50px T', 'A\v B', setting)!.width, 200);
    // each piece set alone: none runs on past a line tabulation
    assert.ok(
      runs.every((run) => !/\v[^.]/.test(run)),
      JSON.stringify(runs),
    );
    assert.strictEqual(
      text.measure('50px T', 'A\u2028B\u2029C\x85', setting)!.width,
      300,
    );
    const raster = text.raster('50px T', 'E\v EE', 50, setting, 0)!;
    assert.strictEqual(raster.advance, 250);
    // a stem at the start of each of the five cells, on one baseline
    const row = raster.y - 20;
    const stems: number[] = [];
    for (let x = 0; x < raster.width; x += 1) {
      const on = raster.data[row * raster.width + x] > 0;
      const was = x > 0 && raster.data[row * raster.width + x - 1] > 0;
      if (on && !was) stems.push(x - raster.x);
    }
    assert.deepStrictEqual(stems, [0, 50, 100, 150, 200]);
  },
);

/** A `CanvasText` over an engine that records the runs it is handed and
 *  sets each a pixel a character. */
function recording(style: Partial<ComputedStyle> = {}): {
  text: CanvasText;
  runs: Record<string, unknown>[][];
} {
  const runs: Record<string, unknown>[][] = [];
  const engine = {
    layout: (given: Record<string, unknown>[]) => {
      runs.push(given);
      const chars = given.reduce(
        (n, run) => n + String(run.text).length * Number(run.size ?? 16),
        0,
      );
      return { width: chars, lines: [{ baseline: 40 }] };
    },
    match: () => ({ metrics: () => ({ ascent: 40, descent: 10 }) }),
  };
  const computed = {
    fontSize: 50,
    fontFamily: 'T',
    fontWeight: 400,
    fontStyle: 'normal',
    fontStretch: 100,
    fontVariantCaps: '',
    ...style,
  } as unknown as ComputedStyle;
  const text = new CanvasText({
    fonts: () => engine as never,
    cascade: () => ({ canvasFont: () => computed }) as never,
    styleOf: () => null,
    webFonts: {
      generation: 0,
      match: () => ({ keys: [], found: false }),
    } as never,
  });
  return { text, runs };
}

const SETTING = {
  direction: 'ltr' as const,
  letterSpacing: 0,
  wordSpacing: 0,
  kerning: 'auto',
  caps: null,
};

nodeTest(
  'small capitals a face does not have are its capitals set smaller, from the font or the context',
  () => {
    // WPT's 2d.text.fontVariantCaps2: `small-caps` in a `font` asked for
    // nothing, and a face with no `smcp` set the text as it was
    const sizes = (runs: Record<string, unknown>[]) =>
      runs.map((run) => `${run.text}@${run.size}`).join(' ');
    const font = recording({ fontVariantCaps: 'smcp=1' });
    font.text.measure('small-caps 50px T', 'Hi 2', SETTING);
    assert.strictEqual(sizes(font.runs.at(-1)!), 'H@50 I@35  2@50');
    const all = recording();
    all.text.measure('50px T', 'Hi', { ...SETTING, caps: 'c2sc' });
    assert.strictEqual(sizes(all.runs.at(-1)!), 'HI@35');
    const none = recording();
    none.text.measure('50px T', 'Hi', SETTING);
    assert.strictEqual(sizes(none.runs.at(-1)!), 'Hi@50');
  },
);

/** A `CanvasText` over an engine that records the runs it is handed and
 *  sets each a pixel a character. */
function languageRuns(style: Partial<ComputedStyle> = {}): {
  text: CanvasText;
  runs: Record<string, unknown>[][];
} {
  const runs: Record<string, unknown>[][] = [];
  const engine = {
    layout: (given: Record<string, unknown>[]) => {
      runs.push(given);
      const chars = given.reduce(
        (n, run) => n + String(run.text).length * Number(run.size ?? 16),
        0,
      );
      return { width: chars, lines: [{ baseline: 40 }] };
    },
    match: () => ({ metrics: () => ({ ascent: 40, descent: 10 }) }),
  };
  const computed = {
    fontSize: 50,
    fontFamily: 'T',
    fontWeight: 400,
    fontStyle: 'normal',
    fontStretch: 100,
    fontVariantCaps: '',
    ...style,
  } as unknown as ComputedStyle;
  const text = new CanvasText({
    fonts: () => engine as never,
    cascade: () => ({ canvasFont: () => computed }) as never,
    styleOf: () => null,
    webFonts: {
      generation: 0,
      match: () => ({ keys: [], found: false }),
    } as never,
  });
  return { text, runs };
}

const LANGUAGE_SETTING = {
  direction: 'ltr' as const,
  letterSpacing: 0,
  wordSpacing: 0,
  kerning: 'auto',
  caps: null,
};

nodeTest(
  "a context's language is the OpenType language system its text is shaped in",
  () => {
    // WPT's 2d.text.measure.lang: Lato's Turkish `locl` keeps `fi` apart,
    // which no language at all left it ligated
    assert.strictEqual(openTypeLanguage('tr'), 'TRK ');
    assert.strictEqual(openTypeLanguage('tr-TR'), 'TRK ');
    assert.strictEqual(openTypeLanguage('EN'), 'ENG ');
    assert.strictEqual(openTypeLanguage('zh-Hant'), 'ZHT ');
    assert.strictEqual(openTypeLanguage('zh-HK'), 'ZHH ');
    assert.strictEqual(openTypeLanguage('zh'), 'ZHS ');
    // the script says more than the region
    assert.strictEqual(openTypeLanguage('zh-Hans-HK'), 'ZHS ');
    assert.strictEqual(openTypeLanguage('zh-Hant-HK'), 'ZHH ');
    assert.strictEqual(openTypeLanguage('zh-Hant-TW'), 'ZHT ');
    assert.strictEqual(openTypeLanguage('yue'), 'ZHH ');
    assert.strictEqual(openTypeLanguage('cmn-Hans'), 'ZHS ');
    assert.strictEqual(openTypeLanguage('x-klingon'), null);
    assert.strictEqual(openTypeLanguage(''), null);
    const { text, runs } = languageRuns();
    text.measure('50px T', 'fi', { ...LANGUAGE_SETTING, language: 'tr' });
    text.measure('50px T', 'fi', LANGUAGE_SETTING);
    assert.strictEqual(runs[0][0].language, 'TRK ');
    assert.ok(!('language' in runs[1][0]), 'none where there is no language');
  },
);

test("a font puts the context's capitals back, as Chrome's shorthand does", async () => {
  // WPT's 2d.text.fontVariantCaps.after.reset.font: since a canvas draws
  // small capitals (#2176), a `font` set after them drew them on
  const p = await scriptedPage(
    '<script>' +
      LOG +
      'x.font = "32px serif"; x.fontVariantCaps = "small-caps";' +
      'x.font = "31px serif"; log("caps", x.fontVariantCaps);' +
      'x.fontVariantCaps = "all-small-caps"; x.font = "bogus";' +
      'log("kept", x.fontVariantCaps);' +
      '</script>',
  );
  assert.strictEqual(await p.until('caps|'), 'normal');
  // a font that is none is ignored, with what it would have reset
  assert.strictEqual(await p.until('kept|'), 'all-small-caps');
});

test("a context's inherited language follows the document within a task, and an OffscreenCanvas takes its document's or its placeholder's", async (t) => {
  // WPT's canvas.2d.lang.dynamic and canvas.2d.offscreen.lang.inherit and
  // .transferred.lang.inherit: the language was asked once a task (#2177),
  // and an OffscreenCanvas had none
  const seen: string[] = [];
  const measure = CanvasText.prototype.measure;
  t.after(() => {
    CanvasText.prototype.measure = measure;
  });
  CanvasText.prototype.measure = function (font, text, setting) {
    if (text === 'fi') seen.push(setting.language ?? '');
    return measure.call(this, font, text, setting);
  };
  const p = await scriptedPage(
    '<canvas id="c" lang="en"></canvas>' +
      '<canvas id="p" lang="de"></canvas><script>' +
      'document.documentElement.lang = "tr";' +
      'var c = document.getElementById("c"), y = c.getContext("2d");' +
      'y.measureText("fi"); c.setAttribute("lang", "tr"); y.measureText("fi");' +
      'var o = new OffscreenCanvas(10, 10).getContext("2d");' +
      'o.measureText("fi"); document.documentElement.lang = "en";' +
      'o.measureText("fi");' +
      'document.getElementById("p").transferControlToOffscreen()' +
      '  .getContext("2d").measureText("fi");' +
      'console.log("done|");' +
      '</script>',
  );
  await p.until('done|');
  assert.deepStrictEqual(seen, ['en', 'tr', 'tr', 'en', 'de']);
});

/** What a page logged after a word. */
const said = async (
  p: Awaited<ReturnType<typeof scriptedPage>>,
  word: string,
): Promise<string> => (await p.until(word)).replace(/^\|/, '');

const SHAPED =
  LOG +
  'x.font = "20px sans-serif"; var same = function (a, b) { var n = 0; for (var i = 0; i < a.length; i += 1) if (a[i] !== b[i]) n += 1; return n; };' +
  'var all = function () { return x.getImageData(0, 0, 300, 200).data; };';

test("a string's clusters are as few letters as are set apart, each where the string has it, and drawn one by one they are the string", async () => {
  // WPT's 2d.text.shape.glyph-clusters-split and fillGlyphRun-align
  const p = await scriptedPage(
    '<script>' +
      SHAPED +
      'var split = function (t) { return x.shapeText(t).glyphClusters().map(function (c) { return c.start + "-" + c.end; }).join(" "); };' +
      'log("split", split("ABC \\u263a\\ufe0f\\u2764\\ufe0f"), split("X\\u200dY"), split(""));' +
      'var out = [];' +
      '["Test A World", "ab \\u05d0\\u05d1 cd", "  lead and tail  "].forEach(function (t) {' +
      '  ["left", "center", "right"].forEach(function (align) { [false, true].forEach(function (stroke) {' +
      '    x.textAlign = align; wipe(); if (stroke) x.strokeText(t, 150, 100); else x.fillText(t, 150, 100); var want = all();' +
      '    var s = x.shapeText(t), cs = s.glyphClusters();' +
      '    x.textAlign = "left"; x.font = "44px serif"; wipe();' +
      '    if (stroke) x.strokeGlyphRuns(cs, 150, 100); else x.fillGlyphRuns(cs, 150, 100); out.push(same(want, all())); wipe();' +
      '    s.glyphRuns().forEach(function (r) { if (stroke) x.strokeGlyphRun(r, 150, 100); else x.fillGlyphRun(r, 150, 100); });' +
      '    out.push(same(want, all())); x.font = "20px sans-serif";' +
      '  }); }); });' +
      'log("drawn", out.join());' +
      'x.textAlign = "left"; var m = x.shapeText("Wave"), cs = m.glyphClusters();' +
      'log("sum", Math.abs(cs.reduce(function (n, c) { return n + c.width; }, 0) - x.measureText("Wave").width) < 0.01, m.width === x.measureText("Wave").width, cs[0].x, cs[3].textMetrics().width === cs[3].width);' +
      'x.textAlign = "right"; log("anchored", Math.abs(x.shapeText("Wave").glyphClusters()[0].x + m.width) < 0.01);' +
      '</script>',
  );
  assert.equal(await said(p, 'split'), '0-1 1-2 2-3 3-4 4-6 6-8|0-2 2-3|');
  assert.deepEqual(
    (await said(p, 'drawn')).split(',').map(Number),
    new Array(36).fill(0),
  );
  assert.equal(await said(p, 'sum'), 'true|true|0|true');
  assert.equal(await said(p, 'anchored'), 'true');
});

test('a run of a shaped string is drawn alone, whole where it leans over the letter beside it, and an ink box is its own', async () => {
  const p = await scriptedPage(
    '<script>' +
      SHAPED +
      'x.font = "60px sans-serif"; var s = x.shapeText("HIH"), cs = s.glyphClusters();' +
      'x.fillGlyphRun(cs[1], 20, 100); var i = ink(); var b = s.actualBoundingBox(1, 2);' +
      'log("one", Math.abs(i[0] - 20 - b.left) <= 1, Math.abs(i[2] - 20 - b.right) <= 1, b.left > cs[1].x - 1, b.right < cs[2].x + 1);' +
      'var w = s.selectionRects(0, 3), m = x.measureText("HIH");' +
      'log("rects", w.length, w[0].width === s.width, w[0].top === -m.fontBoundingBoxAscent, s.selectionRects(2, 1)[0].width);' +
      'log("hit", [0, cs[0].width / 2 - 1, cs[0].width / 2 + 1, cs[1].x, s.width + 50, -50].map(function (n) { return s.advanceToPosition(n); }).join());' +
      'log("edges", [0, 1, 2, 3].every(function (n) { return s.advanceToPosition(s.positionToAdvance(n)) === n; }));' +
      'var r = x.shapeText("ab \\u05d0\\u05d1").glyphRuns(); log("runs", r.map(function (q) { return q.start + "-" + q.end; }).join(" "));' +
      'var why = function (f) { try { f(); } catch (e) { return e.name; } };' +
      'log("throws", why(function () { s.glyphClusters(-1, 1); }), why(function () { s.glyphClusters(3, 3); }), why(function () { s.selectionRects(0, 4); }), why(function () { s.positionToAdvance(4); }), why(function () { x.fillGlyphRun({}, 0, 0); }), why(function () { new GlyphRun(); }));' +
      '</script>',
  );
  assert.equal(await said(p, 'one'), 'true|true|true|true');
  assert.equal(await said(p, 'rects'), '1|true|true|0');
  assert.equal(await said(p, 'hit'), '0,0,1,1,3,0');
  assert.equal(await said(p, 'edges'), 'true');
  assert.equal(await said(p, 'runs'), '0-3 3-5');
  assert.equal(
    await said(p, 'throws'),
    'TypeError|IndexSizeError|IndexSizeError|IndexSizeError|TypeError|TypeError',
  );
});

test("getTextClusters and its kin are shapeText's answers, each cluster with an anchor of its own", async () => {
  // WPT's 2d.text.measure.text-clusters-position and fillTextCluster-options
  const p = await scriptedPage(
    '<script>' +
      SHAPED +
      'var out = []; ["left", "center", "right"].forEach(function (align) { ["top", "middle", "alphabetic", "bottom"].forEach(function (base) {' +
      '  x.textAlign = align; x.textBaseline = base; wipe(); x.fillText("Test World", 150, 100); var want = all(); wipe();' +
      '  var m = x.measureText("Test World");' +
      '  [undefined, { align: "center", baseline: "bottom" }].forEach(function (o) { wipe();' +
      '    m.getTextClusters(o).forEach(function (c) { x.fillTextCluster(c, 150, 100); }); out.push(same(want, all())); });' +
      '}); }); log("drawn", out.join());' +
      'x.textAlign = "left"; x.textBaseline = "top"; var m = x.measureText("AB"), s = x.shapeText("AB");' +
      'var a = m.getTextClusters(1, 2, { align: "right" })[0]; log("at", a.start, a.align, Math.abs(a.x - s.width) < 0.01, a.y);' +
      'log("kin", m.getIndexFromOffset(s.width), m.getSelectionRects(0, 2)[0].width === s.width, m.getActualBoundingBox().width === s.actualBoundingBox(0, 2).width);' +
      '</script>',
  );
  assert.deepEqual(
    (await said(p, 'drawn')).split(',').map(Number),
    new Array(24).fill(0),
  );
  assert.equal(await said(p, 'at'), '1|right|true|0');
  assert.equal(await said(p, 'kin'), '2|true|true');
});

test('a pen covers all its width along a straight edge, a space an override ends on is measured, and a font brings its width', async () => {
  // WPT's 2d.text.shape.strokeGlyphRun-range, actualBoundingBox-full-text and
  // 2d.text.drawing.style.fontStretch.change.font
  const box = new Uint8Array(40 * 40);
  for (let y = 10; y < 30; y += 1) box.fill(255, y * 40 + 10, y * 40 + 30);
  // its top antialiased, as a letter on a fraction of a pixel has it
  box.fill(100, 9 * 40 + 10, 9 * 40 + 30);
  const row = [...strokeOf(box, 40, 40, 6).subarray(20 * 40, 20 * 40 + 20)];
  assert.ok(
    row.every((v, x) => (x >= 7 && x < 13 ? v > 240 : v < 15)),
    row.join(),
  );
  const p = await scriptedPage(
    '<script>' +
      SHAPED +
      'var of = function (t) { return x.measureText(t).width; };' +
      'log("space", Math.abs(of("\\u202dab \\u202c") - of("ab ")) < 0.01);' +
      'var w = ["condensed", "normal", "ultra-expanded"].map(function (s) { x.font = s + " 10px sans-serif"; return x.fontStretch; });' +
      'x.fontStretch = "expanded"; x.font = "12px serif"; w.push(x.fontStretch); log("width", w.join());' +
      '</script>',
  );
  assert.equal(await said(p, 'space'), 'true');
  assert.equal(
    await said(p, 'width'),
    'condensed,normal,ultra-expanded,normal',
  );
});
