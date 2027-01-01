// SVGTextContentElement's characters (src/html/scripts/svg-geometry.ts,
// `placedChars`): each where SVG 2's text layout puts it, by the `x`, `y`,
// `dx`, `dy` and `rotate` lists around it and `text-anchor`, and read back
// through `getStartPositionOfChar()` and its kin. WPT's `svg/text/scripted/`
// holds the rest; what each case expects is what Chromium answers.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import {
  FONTS,
  h,
  pixelsIn,
  renderWithBytes,
  scriptedPage,
} from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

test('a text element places its characters by its lists and its anchor', async () => {
  const page = await scriptedPage(
    `<svg width="400" height="200">
       <text id="t" x="10" y="50"><tspan id="s" x="50 150 100" dy="5">abc</tspan>  d</text>
       <text id="m" x="200" y="100" text-anchor="middle" rotate="10 20">mm</text>
     </svg>
     <script>addEventListener('load', function () {
       var t = document.getElementById('t'), s = document.getElementById('s');
       var m = document.getElementById('m');
       var start = m.getStartPositionOfChar(0), width = m.getComputedTextLength();
       var out = [t.getNumberOfChars(), s.getNumberOfChars(),
         s.getStartPositionOfChar(1).x, s.getStartPositionOfChar(0).y,
         s.getExtentOfChar(2).x,
         Math.round(start.x + width / 2), m.getRotationOfChar(1),
         Math.round(m.getSubStringLength(0, 2)) === Math.round(width),
         s.getCharNumAtPosition({ x: 151, y: 50 })];
       try { s.getExtentOfChar(3); } catch (e) { out.push(e.name); }
       console.log('out ' + JSON.stringify(out));
     });</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    5,
    3,
    150,
    55,
    100,
    200,
    20,
    true,
    1,
    'IndexSizeError',
  ]);
});

/** What a script says of a drawing's text, once it has loaded. */
async function said(markup: string, script: string): Promise<unknown> {
  const page = await scriptedPage(
    `<svg width="400" height="300">${markup}</svg>
     <script>
       function at(id, i) { var p = document.getElementById(id).getStartPositionOfChar(i); return [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100]; }
       function ends(id, i) { var p = document.getElementById(id).getEndPositionOfChar(i); return [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100]; }
       function turn(id, i) { return Math.round(document.getElementById(id).getRotationOfChar(i)); }
       addEventListener('load', function () {
         var out; try { out = (function () { ${script} })(); } catch (e) { out = 'threw ' + e; }
         console.log('out ' + JSON.stringify(out));
       });
     </script>`,
  );
  try {
    return JSON.parse(await page.until('out'));
  } finally {
    page.result.unmount();
  }
}

test('a textPath’s characters are on its path: its href’s, its own path’s, from its startOffset', async () => {
  // WPT's svg/text/scripted textpath-path-attr-* and textpath-pathlength-*:
  // each was laid out as a line from (0, 0)
  assert.deepEqual(
    await said(
      '<path id="down" d="M 50 10 V 290" pathLength="140"/><path id="slant" d="M 0 0 L 200 200"/>' +
        '<path id="moved" d="M 0 0 H 300" transform="translate(5 40)"/><path id="nil" d="M 10 50 H 390" pathLength="0"/>' +
        '<text><textPath id="a" href="#down">ab</textPath></text>' +
        '<text><textPath id="b" href="#down" startOffset="50%">ab</textPath></text>' +
        '<text><textPath id="c" href="#down" startOffset="70">ab</textPath></text>' +
        '<text><textPath id="d" href="#slant">ab</textPath></text>' +
        '<text><textPath id="e" href="#moved" path="M 7 9 H 300 L">ab</textPath></text>' +
        '<text><textPath id="f" href="#moved" path="nonsense">ab</textPath></text>' +
        '<text><textPath id="g" href="#nil" startOffset="0">ab</textPath></text>' +
        '<text id="h"><textPath href="#moved">ab</textPath>c</text>' +
        '<text><textPath id="i" href="#moved" side="right">ab</textPath></text>' +
        // a path that is not drawn has a length by its style all the same
        '<path id="none" d="M 10 60 H 210" style="display:none; path-length:10px"/>' +
        '<text><textPath id="j" href="#none" startOffset="5">ab</textPath></text>',
      `return [at('a', 0), turn('a', 0), ends('a', 0)[1] === at('a', 1)[1], at('b', 0), at('c', 0), turn('d', 1),
         at('e', 0), at('f', 0), at('g', 0), at('h', 2), at('i', 0), Math.abs(turn('i', 0)), at('j', 0)];`,
    ),
    [
      [50, 10],
      90,
      true,
      [50, 150],
      [50, 150],
      45,
      [7, 9],
      [5, 40],
      [10, 50],
      // what comes after it starts where the path ends
      [305, 40],
      [305, 40],
      180,
      [110, 60],
    ],
  );
});

test('a space on a path, or in text turned about, is as wide as it is in a line', async () => {
  // WPT's svg/text/reftests rtl-text-path and textpath-shape-001: measured
  // alone a space came to nothing, as an engine leaves the white space a
  // line ends on out of its width, and the letters after it closed up
  const [path, turned, line] = (await said(
    '<path id="p" d="M 0 40 H 300"/>' +
      '<text><textPath id="a" href="#p">a b</textPath></text>' +
      '<text id="b" y="80">\u202eb a\u202c</text>' +
      '<text y="120"><tspan>a </tspan><tspan id="c">b</tspan></text>',
    "return [at('a', 2)[0], Math.abs(at('b', 1)[0] - at('b', 3)[0]), at('c', 0)[0]];",
  )) as number[];
  const near = (is: number, was: number, what: string): void =>
    assert.ok(Math.abs(is - was) < 0.1, `${what}: ${is}, not ${was}`);
  near(path, line, 'on a path');
  assert.ok(turned > line * 0.6, `turned about: ${turned} of ${line}`);
});

test('a character placed by itself is kerned to the one before it, as the text is drawn', async () => {
  // Arial draws a space and an `A` two thirds of a pixel nearer at 12px, and
  // what the characters came to apart was wider than the text by that (WPT's
  // text-bidi-controls-anchors-1). A control between two of them is nothing
  const out = (await said(
    `<g font-size="60"><text id="a" x="380" y="60" text-anchor="end">Ta AV</text>
     <text id="b" x="380" y="160" text-anchor="end">&#x202b;Ta AV&#x202c;</text></g>`,
    `var a = document.getElementById('a'), b = document.getElementById('b');
       var last = a.getEndPositionOfChar(4).x - a.getStartPositionOfChar(0).x;
       return [Math.abs(last - a.getComputedTextLength()) < 0.2,
         [0, 1, 2, 3, 4].every(function (i) {
           return Math.abs(a.getStartPositionOfChar(i).x - b.getStartPositionOfChar(i + 1).x) < 0.01; })];`,
  )) as unknown[];
  assert.deepEqual(out, [true, true]);

  // and to the one beside it on the line, which bidi may have parted it from
  // in the text: the space is by the `v` here, and no `A` is by a `T`
  const beside = (await said(
    `<g font-size="60"><text id="a" x="10" y="60">T vA</text>
     <text id="b" x="10" y="160">T &#x202e;Av&#x202c;</text></g>`,
    `var a = document.getElementById('a'), b = document.getElementById('b');
     return Math.abs(a.getStartPositionOfChar(2).x - b.getStartPositionOfChar(4).x) < 0.01;`,
  )) as unknown;
  assert.deepEqual(beside, true);
});

test('textLength spreads the characters or stretches their glyphs, and a line may run down or up', async () => {
  // SVG 2, 11.5 and 11.6: WPT's lengthadjust-char-positions,
  // getrotationofchar and getstartpositionofchar. textLength stretched
  // nothing, and a sideways glyph had no turn
  assert.deepEqual(
    await said(
      '<text id="n" y="40">mmmm</text><text id="s" x="10" y="80" textLength="300">mmmm</text>' +
        '<text id="g" x="10" y="120" textLength="300" lengthAdjust="spacingAndGlyphs">mmmm</text>' +
        '<text id="v" x="100" y="20" style="writing-mode: vertical-rl">m月</text>' +
        '<text id="u" x="100" y="200" style="writing-mode: sideways-lr">mm</text>',
      `var n = document.getElementById('n'), s = document.getElementById('s'), g = document.getElementById('g');
       var w = n.getComputedTextLength() / 4, near = function (a, b) { return Math.abs(a - b) < 0.05; };
       return [near(s.getComputedTextLength(), 4 * w), near(ends('s', 3)[0], 310), near(at('s', 1)[0], 10 + w + (300 - 4 * w) / 3),
         near(g.getComputedTextLength(), 300), near(at('g', 2)[0], 160), near(g.getExtentOfChar(0).width, 75),
         near(g.getExtentOfChar(0).height, n.getExtentOfChar(0).height), near(g.getBBox().width, 300),
         turn('v', 0), turn('v', 1), at('v', 0), at('v', 1)[0], at('v', 1)[1] > 20, turn('u', 0), ends('u', 0)[1] < 200, at('u', 1)[0]];`,
    ),
    [
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      90,
      0,
      [100, 20],
      100,
      true,
      -90,
      true,
      100,
    ],
  );
});

test('what reads from right to left is anchored by the side it starts at, and a mark goes with its base', async () => {
  // WPT's text-bidi-controls-anchors-1 and -2 and
  // text-positioning-list-combining-marks
  assert.deepEqual(
    await said(
      '<text id="o" x="200" y="40">\u202eabc</text><text id="r" x="200" y="80" direction="rtl">\u202eabc</text>' +
        '<text id="m" x="10 60 110" y="120">a\u0301b</text>',
      `var o = document.getElementById('o').getBBox(), r = document.getElementById('r').getBBox();
       return [Math.round(o.x), Math.round(r.x + r.width), at('o', 1)[0] > at('o', 3)[0], at('m', 2)[0]];`,
    ),
    [200, 200, true, 110],
  );
});

test("a rounded rectangle's outline goes round its corners, from the end of its first", async () => {
  // SVG 2, 10.2; WPT's svg/text/reftests/textpath-shape-001: it was a path
  // of square corners, to `getTotalLength()` and a `textPath` alike
  assert.deepEqual(
    await said(
      '<rect id="r" x="100" y="50" width="100" height="100" rx="20"/>' +
        '<rect id="both" x="100" y="50" width="100" height="100" rx="80" ry="-1"/>' +
        '<text><textPath id="a" href="#r">ab</textPath></text>',
      `const r = document.getElementById('r'), both = document.getElementById('both');
       const p = r.getPointAtLength(60 + Math.PI * 5);
       return [Math.round(r.getTotalLength()), Math.round(p.x * 10), Math.round(p.y * 10),
         Math.round(both.getTotalLength()), at('a', 0)];`,
    ),
    // four sides of 60 and a circle of 20; the middle of its first corner;
    // a radius past half a side is half of it
    [366, 1941, 559, 314, [120, 50]],
  );
});

test('the box of a text that starts at a percentage or an em is where it is drawn', async () => {
  // `<text x="50%" text-anchor="middle">`, as charts write it, was measured
  // and hit as though it stood at 50, and is `25%` of 400 here
  const out = (await said(
    `<text id="b" x="100" y="90" font-size="40" text-anchor="middle">Hx</text>
     <text id="a" x="25%" y="30%" font-size="40" text-anchor="middle">Hx</text>
     <text id="c" y="250" font-size="40"><tspan id="d" x="1em">Hx</tspan></text>`,
    `var box = function (id) { var b = document.getElementById(id).getBBox(); return [b.x, b.y, b.width, b.height].join(); };
     var b = document.getElementById('b').getBBox(); b = [b.x];
     return [box('a') === box('b'), Math.round(document.getElementById('d').getBBox().x),
       document.elementFromPoint(b[0] + 6, 80).id];`,
  )) as unknown[];
  assert.deepEqual(out, [true, 40, 'a']);
});

test('letters spaced by a glyph of their font are as far apart on a line as on a path', async () => {
  // `1ch` was half the size on a line (WPT's textpath-letter-spacing-01)
  const { ctx } = await renderX11(
    h(Html, {
      source:
        '<body style="margin:0"><svg width="200" height="120">' +
        '<path id="p" d="M 10 40 H 190"/>' +
        '<g style="font: 20px sans-serif; letter-spacing: 1ch">' +
        '<text><textPath href="#p">Wide</textPath></text>' +
        '<text x="10" y="100">Wide</text></g></svg>',
    }),
    { width: 200, height: 120, fonts: FONTS! },
  );
  const at = async (y: number): Promise<Buffer> =>
    Buffer.from(await pixelsIn(ctx, { x: 0, y, width: 200, height: 60 }));
  const path = await at(0);
  assert.ok(
    path.some((v, i) => i % 4 === 0 && v < 64),
    'nothing drawn',
  );
  assert.ok(Buffer.compare(path, await at(60)) === 0, 'drawn otherwise');
});

test('font-size-adjust sets a drawing’s text at the size it comes to, and measures it so', async () => {
  // WPT's font-size-adjust-scale-text: it was set at its font size. A value
  // of twice the face's own aspect sets it twice as large, and an `em` is
  // still of its font size
  const out = (await said(
    `<text id="a" x="10" y="100" font-size="40">Hx</text>
     <text id="b" x="1em" y="250" font-size="40" style="font-size-adjust: cap-height 1">Hx</text>
     <text id="c" x="10" y="250" font-size="40" style="font-size-adjust: cap-height 0.5">Hx</text>`,
    `var box = function (id) { return document.getElementById(id).getBBox(); };
     var a = box('a'), b = box('b'), c = box('c');
     return [Math.round(100 * b.width / c.width), Math.round(100 * b.height / c.height),
       Math.round(b.x), a.width !== b.width];`,
  )) as unknown[];
  assert.deepEqual(out, [200, 200, 40, true]);
});

test('a letter and its mark are the glyph the face has of the two, on a path or a line', async () => {
  // WPT's svg/text/reftests/textpath-combining-marks: the mark was drawn
  // where its own glyph puts it, over the letter's. On a line it still was,
  // so text with a list of places, whose letters were drawn right, was not
  // drawn as the same text with none (text-positioning-list-combining-marks)
  const { ctx } = await renderX11(
    h(Html, {
      source:
        '<body style="margin:0"><svg width="200" height="240">' +
        '<path id="p" d="M 10 40 H 190"/><path id="q" d="M 10 100 H 190"/>' +
        '<g font-size="30"><text><textPath href="#p">cafe\u0301</textPath></text>' +
        '<text><textPath href="#q">caf\u00e9</textPath></text>' +
        '<text x="10" y="160">e\u0301</text>' +
        '<text x="10 190" y="220">e\u0301</text></g></svg>',
    }),
    { width: 200, height: 240, fonts: FONTS! },
  );
  const at = async (y: number): Promise<Buffer> =>
    Buffer.from(await pixelsIn(ctx, { x: 0, y, width: 200, height: 60 }));
  const marked = await at(0);
  const plain = await at(120);
  for (const drawn of [marked, plain]) {
    assert.ok(
      drawn.some((v, i) => i % 4 === 0 && v < 64),
      'nothing drawn',
    );
  }
  assert.ok(Buffer.compare(marked, await at(60)) === 0, 'drawn otherwise');
  assert.ok(Buffer.compare(plain, await at(180)) === 0, 'a list changes it');
});

test('a character’s length has the space after it, and one that reads from right to left starts at its right', async () => {
  // SVG 2, 11.13.1
  const out = await said(
    '<text id="l" x="10" y="20" style="letter-spacing:5px">abc</text>' +
      '<text id="p" x="10" y="40">abc</text>' +
      '<text id="r" x="200" y="60" direction="rtl">\u05d0\u05d1</text>' +
      '<text id="n" x="10" y="80">a\nb</text>',
    `var l = document.getElementById('l'), p = document.getElementById('p');
     var r = document.getElementById('r'), w = r.getSubStringLength(0, 1);
     return [Math.round(l.getComputedTextLength() - p.getComputedTextLength()),
       Math.round(l.getSubStringLength(0, 2) - p.getSubStringLength(0, 2)),
       Math.round(at('r', 0)[0]), Math.round(at('r', 0)[0] - ends('r', 0)[0] - w),
       ends('r', 0)[0] === at('r', 1)[0],
       document.getElementById('n').getNumberOfChars()];`,
  );
  assert.deepEqual(out, [15, 10, 200, 0, true, 3]);
});

test('a point is in the cell of a character as it is turned, and in none past the end of a path', async () => {
  const out = await said(
    '<path id="c" d="M 20 100 V 260" fill="none"/><path id="s" d="M 100 100 H 130" fill="none"/>' +
      '<text font-size="20"><textPath id="t" href="#c">abcd</textPath></text>' +
      '<text font-size="20"><textPath id="u" href="#s">mmmm</textPath></text>',
    `var t = document.getElementById('t'), u = document.getElementById('u'), a = at('t', 2);
     return [t.getCharNumAtPosition({ x: a[0] + 3, y: a[1] + 3 }),
       t.getCharNumAtPosition({ x: a[0] - 15, y: a[1] + 3 }),
       u.getCharNumAtPosition({ x: 105, y: 97 }), u.getCharNumAtPosition({ x: 150, y: 97 })];`,
  );
  assert.deepEqual(out, [2, -1, 0, -1]);
});

test('selectSubString() selects the characters, across the elements they are in', async () => {
  const out = await said(
    '<text id="t" x="10" y="20">Hello <tspan>world</tspan></text>',
    `var t = document.getElementById('t'), out = [];
     t.selectSubString(1, 3); out.push(String(getSelection()));
     t.selectSubString(4, 5); out.push(String(getSelection()));
     t.selectSubString(2, 0); out.push(String(getSelection()));
     return out;`,
  );
  assert.deepEqual(out, ['ell', 'o wor', '']);
});

test('a shape that is not rendered has the box it would have, and a stroke’s box is asked for', async () => {
  const page = await scriptedPage(
    `<svg width="300" height="300">
       <defs><rect id="r" x="10" y="20" width="100" height="50"/></defs>
       <symbol id="s"><rect id="i" x="1" y="2" width="3" height="4"/></symbol>
       <g display="none"><rect id="g" x="70" y="80" width="20" height="25"/></g>
       <rect id="n" x="90" y="100" width="20" height="25" display="none"/>
       <path id="m" d="M 10 20 M 30 40"/>
       <path id="c" d="M 10 20 C 10 20 10 20 10 20"/>
       <g stroke="red" stroke-width="4">
         <line id="l" x1="10" y1="20" x2="50" y2="20"/>
         <path id="q" d="M10 20H50" stroke-linecap="square"/>
         <path id="z" d="M10 20h0" stroke-linecap="round"/>
         <path id="v" d="M0 0L50 50L100 0" stroke-linejoin="round"/>
         <path id="w" d="M50 50H100V100Z" stroke-linejoin="bevel"/>
       </g>
       <path id="o" d="M 50 50 H 250 V 250 H 50 V 50" stroke="black" stroke-width="40"/>
       <text id="t" display="none">abc</text>
     </svg>
     <script>addEventListener('load', function () {
       var out = {}, r = function (b) { return [b.x, b.y, b.width, b.height].map(function (n) { return Math.round(n * 100) / 100; }).join(' '); };
       'r s i g n m c'.split(' ').forEach(function (id) { out[id] = r(document.getElementById(id).getBBox()); });
       'l q z v w m'.split(' ').forEach(function (id) { out[id + '-stroke'] = r(document.getElementById(id).getBBox({ stroke: true })); });
       out.none = r(document.getElementById('l').getBBox({ fill: false }));
       var o = document.getElementById('o');
       out.caps = [o.isPointInStroke({ x: 60, y: 40 }), o.isPointInStroke({ x: 40, y: 40 })];
       out.text = document.getElementById('t').getNumberOfChars() + document.getElementById('t').getComputedTextLength();
       console.log('out ' + JSON.stringify(out));
     });</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, {
    r: '10 20 100 50',
    s: '0 0 0 0',
    i: '1 2 3 4',
    g: '70 80 20 25',
    n: '0 0 0 0',
    m: '30 40 0 0',
    c: '10 20 0 0',
    'l-stroke': '10 18 40 4',
    'q-stroke': '8 18 44 4',
    'z-stroke': '8 18 4 4',
    'v-stroke': '-1.41 -1.41 102.83 53.41',
    'w-stroke': '48.59 48 53.41 53.41',
    'm-stroke': '30 40 0 0',
    none: '0 0 0 0',
    caps: [true, false],
    text: 0,
  });
});

test('a caret is found in a drawing’s text, on the nearer side of the character', async () => {
  const page = await scriptedPage(
    `<style>body { margin: 0 } svg { display: block }</style>
     <svg width="300" height="100"><g transform="translate(20 10)">
       <text id="t" x="0" y="40" font-size="30">ab<tspan id="s" x="100">cd</tspan></text></g></svg>
     <script>addEventListener('load', function () {
       var s = document.getElementById('s'), c = s.getExtentOfChar(1), out = [];
       [0.2, 0.8].forEach(function (k) {
         var p = document.caretPositionFromPoint(20 + c.x + c.width * k, 40);
         out.push(p && p.offsetNode === s.firstChild, p && p.offset);
       });
       console.log('out ' + JSON.stringify(out));
     });</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [true, 1, true, 2]);
});

test('a mark is where the letter it combines with is, a turned character ends along its own way, and joined letters come to what they are as one', async () => {
  // SVG 2, 11.9, and WPT's typographic-character-position-methods,
  // getendpositionofchar and shaped-text-metrics-bidi
  const page = await scriptedPage(
    `<svg width="400" height="200" font-size="20">
       <text id="m" x="10 50 300 90" y="40">AE\u0301B</text>
       <text id="t" x="10" y="80" rotate="90">AB</text>
       <text id="l" x="200" y="120">\u0645\u0631\u062d\u0628\u0627</text>
       <text id="r" x="200" y="160" direction="rtl">\u0645\u0631\u062d\u0628\u0627</text>
     </svg>
     <script>addEventListener('load', function () {
       var by = function (id) { return document.getElementById(id); };
       var m = by('m'), t = by('t');
       var s = t.getStartPositionOfChar(0), e = t.getEndPositionOfChar(0);
       var near = function (a, b) { return Math.abs(a - b) < 0.05; };
       var box = function (i) { var b = m.getExtentOfChar(i); return [b.x, b.y, b.width, b.height].join(); };
       console.log('out ' + JSON.stringify([
         m.getStartPositionOfChar(2).x, m.getStartPositionOfChar(3).x, box(1) === box(2), m.getSubStringLength(2, 1),
         near(e.x, s.x), near(e.y - s.y, t.getSubStringLength(0, 1)),
         near(by('r').getComputedTextLength(), by('l').getComputedTextLength()),
       ]));
     });</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [50, 90, true, 0, true, true, true]);
});

test("an SVG text's stroke is drawn, in paint-order's place, and its shadows are cast under it", async () => {
  // ntk's SvgView fills a text and no more: a chart's label with a halo,
  // `paint-order: stroke` under it, had none, and an outlined word, filled
  // with none, was not there (WPT's svg/painting/reftests/text-shadow-01
  // to -03)
  const source = (style: string, inner = 'HH', svg = '') =>
    `<style>body{margin:0;background:#fff}svg{display:block;${svg}}</style>
     <svg width="160" height="60"><text x="20" y="45" font-size="40" style="${style}">${inner}</text></svg>`;
  const shown = async (style: string, inner?: string, svg?: string) => {
    const { result } = await renderWithBytes(
      source(style, inner, svg),
      {},
      160,
    );
    for (let i = 0; i < 6; i += 1) await act();
    const data = await pixelsIn(result.ctx, {
      x: 0,
      y: 0,
      width: 160,
      height: 60,
    });
    result.unmount();
    const count = (is: (r: number, g: number, b: number) => boolean) => {
      let n = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (is(data[i], data[i + 1], data[i + 2])) n += 1;
      }
      return n;
    };
    return {
      red: count((r, g, b) => r > 200 && g < 60 && b < 60),
      blue: count((r, g, b) => b > 200 && r < 60 && g < 60),
      green: count((r, g, b) => g > 200 && r < 60 && b < 60),
      inked: count((r, g, b) => r + g + b < 740),
    };
  };
  const plain = await shown('fill:#f00');
  assert.ok(plain.red > 200, `${plain.red}`);
  // a halo under it leaves the fill whole, and is all round it
  const halo = await shown(
    'fill:#f00;stroke:#00f;stroke-width:6px;paint-order:stroke',
  );
  assert.equal(halo.red, plain.red);
  assert.ok(halo.blue > 300, `${halo.blue}`);
  // and a stroke over it, as is usual, covers much of it
  const over = await shown('fill:#f00;stroke:#00f;stroke-width:6px');
  assert.ok(over.red < plain.red / 2, `${over.red}`);
  const outline = await shown('fill:none;stroke:#00f;stroke-width:2px');
  assert.ok(outline.blue > 100 && outline.red === 0, `${outline.blue}`);
  // a tspan's own stroke is its own alone
  const one = await shown(
    'fill:#f00',
    'H<tspan stroke="#00f" stroke-width="3">H</tspan>',
  );
  assert.ok(
    one.blue > 20 && one.red >= plain.red / 2,
    `${one.blue} ${one.red}`,
  );
  // shadows are under the text, the first over the second
  const cast = await shown(
    'fill:#f00;text-shadow:3px 3px #0f0, 50px 0 0 rgba(0,0,255,1)',
  );
  assert.equal(cast.red, plain.red);
  assert.ok(cast.green > 50 && cast.blue > 50, `${cast.green} ${cast.blue}`);
  // as opaque as what casts it
  const faint = await shown('fill:rgba(255,0,0,.5);text-shadow:50px 0 #00f');
  assert.ok(faint.blue === 0 && faint.inked > plain.inked, `${faint.blue}`);
  // one a rule gives the drawing is its text's, in the text's own size
  const inherited = await shown(
    'fill:none;stroke:#f00;stroke-width:4px',
    'HH',
    'text-shadow:#00f 10px 10px',
  );
  assert.ok(inherited.blue > 100, `${inherited.blue}`);
  // and a blurred one spreads past it
  const soft = await shown('fill:#f00;text-shadow:0 0 8px #000');
  assert.equal(soft.red, plain.red);
  assert.ok(soft.inked > plain.inked * 2, `${soft.inked} ${plain.inked}`);
});

test("an SVG text's stroke that does not scale is as wide however it is drawn", async () => {
  // WPT's svg/painting/reftests/non-scaling-stroke-text-css-transform
  const blue = async (attributes: string) => {
    const { result } = await renderWithBytes(
      `<style>body{margin:0;background:#fff}svg{display:block}</style>
       <svg width="160" height="60"><g transform="scale(4)">
         <text x="5" y="12" font-size="10" fill="none" stroke="#00f" ${attributes}>HH</text>
       </g></svg>`,
      {},
      160,
    );
    await act();
    const data = await pixelsIn(result.ctx, {
      x: 0,
      y: 0,
      width: 160,
      height: 60,
    });
    result.unmount();
    return data.join();
  };
  const two = await blue('stroke-width="2" vector-effect="non-scaling-stroke"');
  assert.ok(two === (await blue('stroke-width="0.5"')), 'not two pixels wide');
  assert.ok(two !== (await blue('stroke-width="2"')), 'scaled');
});
