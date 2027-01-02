// <Html> — fonts: the font properties, families, features, and what a face is
// asked for.
import { afterEach, test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { act, cleanup, renderX11, screen, waitFor } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';
import { Html } from '../../src/index.js';
import {
  featuresOf,
  hasSmallCaps,
  runFor,
} from '../../src/html/layout/inline.js';
import { fontAxes } from '../../src/html/layout/axes.js';
import { bestFace, fontClock } from '../../src/html/fonts.js';
import type { FontFaceRule } from '../../src/html/css/parse.js';
import { holdClock } from '../held-clock.js';
import { parseStylesheet } from '../../src/html/css/parse.js';
import type { FontsLike } from '../../src/html/layout/inline.js';
import { fontQuery } from '../../src/html/css/style.js';
import type { ComputedStyle } from '../../src/html/css/style.js';
import {
  FONTS,
  boxOf,
  findById,
  h,
  linesOf,
  metric,
  render,
  pixelsIn,
  render2x,
  renderWithBytes,
  view,
} from './harness.js';
import type { LaidBox } from './harness.js';

afterEach(cleanup);

metric(
  "a letter-spacing percentage is of the font size, and a font's size loses to a later font-size",
  async () => {
    // CSS Text 4: `letter-spacing: 200%` is two ems. And the `font`
    // shorthand's size lost to a more specific `font-size` only until the
    // cascade's second pass applied the `font` again
    const { node } = await render(
      '<style>span{font:15px/1 sans-serif} .b > span{font-size:30px}</style>' +
        '<p id="p" style="font-size:10px;letter-spacing:200%">x</p>' +
        '<div class="b"><span id="s">x</span></div>',
    );
    const el = view(node);
    const styleOf = (id: string) =>
      (
        boxOf(el, id) as unknown as {
          style: { letterSpacing: number; fontSize: number };
        }
      ).style;
    assert.strictEqual(styleOf('p').letterSpacing, 20);
    assert.strictEqual(styleOf('s').fontSize, 30);
  },
);

test('the generic monospace alone is set smaller, as in a browser', async () => {
  // A browser keeps two default sizes, 16px and a fixed-width 13px, and the
  // generic `monospace` alone takes the smaller: a keyword is read from its
  // row of the table, and a size relative to a keyword's is scaled by 13/16
  // where the family becomes it, set on the element or not, and back where
  // it stops being it. A length is its own in any family, and so is a size
  // under one. Every number is Chrome's, Firefox's and WebKit's but `h`'s,
  // an em of a keyword's size, which Firefox reads from the keyword's row,
  // 32. The rule here scaled a size under a length too, so a `<pre>` in a
  // 15px article was 12.2px where every browser sets it at 15
  const { node } = await render(
    '<p id="a" style="font-family:monospace">a</p>' +
      '<p id="b" style="font-family:monospace, monospace">b</p>' +
      `<p id="q" style="font-family:'monospace'">q</p>` +
      '<p id="c" style="font-family:monospace;font-size:large">c</p>' +
      '<p id="d" style="font-family:monospace;font-size:1em">d</p>' +
      '<div style="font-family:monospace">' +
      '<p id="e" style="font-family:serif">e</p>' +
      '<p id="f" style="font:italic xx-large monospace">f</p>' +
      '<p id="g" style="font-size:2em">g</p></div>' +
      '<div style="font-size:large"><div style="font-size:2em">' +
      '<p id="h" style="font-family:monospace">h</p></div></div>' +
      '<div style="font-size:15px">' +
      '<p id="i" style="font-family:monospace">i</p>' +
      '<p id="j" style="font-family:monospace;font-size:2em">j</p></div>' +
      '<p id="k" style="font-family:monospace;font-size:1rem">k</p>' +
      '<p id="l" style="font-family:monospace;font-size:calc(1em)">l</p>',
    400,
    { fontSize: 16 },
  );
  const el = view(node);
  const size = (id: string) =>
    (boxOf(el, id) as LaidBox & { style: { fontSize: number } }).style.fontSize;
  assert.strictEqual(size('a'), 13, 'medium, smaller');
  assert.strictEqual(size('b'), 16, 'a fallback: no');
  assert.strictEqual(size('q'), 16, 'a family called monospace: no');
  assert.strictEqual(size('c'), 16, "large, from the generic's row");
  assert.strictEqual(size('d'), 13, 'an em set on the element, scaled');
  assert.strictEqual(size('e'), 16, 'and back');
  assert.strictEqual(size('f'), 26, 'through `font` too');
  assert.strictEqual(size('g'), 26, "an em of the generic's own size");
  assert.strictEqual(size('h'), 36 * (13 / 16), 'an em of a keyword, scaled');
  assert.strictEqual(size('i'), 15, 'under a length, the length');
  assert.strictEqual(size('j'), 30, 'and an em of it');
  assert.strictEqual(size('k'), 16, 'a rem is a length');
  assert.strictEqual(size('l'), 16, 'and so is a calc()');
});

test("the host's code face is the generic monospace where the UA sheet names it", async () => {
  // `monoFamily` is a browser's fixed-width font, the face it sets the
  // generic in, so the UA sheet's code is at the generic's size whatever
  // the face is called; an author's list naming the same face is that list
  const { node } = await render(
    '<pre id="p">pre</pre><p><code id="c">code</code></p>' +
      `<p id="a" style='font-family:"Code Face", monospace'>a</p>` +
      '<pre><span id="s" style="font-family:serif">s</span></pre>',
    400,
    { fontSize: 16, monoFamily: '"Code Face", monospace' },
  );
  const el = view(node);
  const size = (id: string) =>
    (boxOf(el, id) as LaidBox & { style: { fontSize: number } }).style.fontSize;
  assert.strictEqual(size('p'), 13);
  assert.strictEqual(size('c'), 13);
  assert.strictEqual(size('a'), 16, "an author's list is its own");
  assert.strictEqual(size('s'), 16, 'and back out of it');
});

test('the font shorthand resets what it does not name', async () => {
  // CSS 2.1 15.8: `font` sets the style, weight, size, line height and
  // family, and whatever it leaves out goes back to its initial value rather
  // than keeping the parent's. `p { font: 12pt serif }` in a document set at
  // `20px/1em` has lines of normal height; the suite's margin-collapse tests
  // are built on it, and 20px lines put their text a pixel low.
  const { node } = await render(
    '<div style="font: italic bold 20px/40px sans-serif">' +
      '<p id="plain" style="font: 12px sans-serif">reset</p>' +
      '<p id="named" style="font: oblique 600 14px / 2 sans-serif">named</p>' +
      '<p id="sizeless" style="font: bold 14px">kept</p>' +
      '<p id="inherits" style="font: 0 sans-serif; font: inherit">all</p></div>',
    300,
  );
  type S = {
    fontStyle: string;
    fontWeight: number;
    fontSize: number;
    lineHeight: number | 'normal';
    lineHeightIsLength: boolean;
  };
  const style = (id: string) => {
    const { fontStyle, fontWeight, fontSize, lineHeight, lineHeightIsLength } =
      (boxOf(view(node), id) as unknown as { style: S }).style;
    return { fontStyle, fontWeight, fontSize, lineHeight, lineHeightIsLength };
  };
  assert.deepStrictEqual(style('plain'), {
    fontStyle: 'normal',
    fontWeight: 400,
    fontSize: 12,
    lineHeight: 'normal',
    lineHeightIsLength: false,
  });
  assert.deepStrictEqual(style('named'), {
    fontStyle: 'oblique',
    fontWeight: 600,
    fontSize: 14,
    lineHeight: 2,
    lineHeightIsLength: false,
  });
  // a size and no family is not a font: the declaration goes whole, and
  // what the paragraph inherited stands
  const inherited = {
    fontStyle: 'italic',
    fontWeight: 700,
    fontSize: 20,
    lineHeight: 40,
    lineHeightIsLength: true,
  };
  assert.deepStrictEqual(style('sizeless'), inherited);
  // and `font: inherit` takes all of it, the line height's unit included —
  // 40 read as a multiple would be lines 800px tall
  assert.deepStrictEqual(style('inherits'), inherited);
});

metric(
  'font-size-adjust sets the text at a size, and its ex, ch and cap, and nothing an em reads',
  async () => {
    // CSS Fonts 5, 2.5: the first available font scaled so that its metric
    // is the aspect said, of the computed `font-size`, which stays as it was
    const { node } = await render(
      '<style>span { font: 40px/40px serif; display: inline-block }' +
        ' div { font: 100px/1 serif; width: 2ch; height: 1ex }</style>' +
        '<span id="a">xxxx</span><span id="b" style="font-size-adjust: 0.9">xxxx</span>' +
        '<span id="c" style="font-size-adjust: from-font">xxxx</span>' +
        '<span id="z" style="font-size-adjust: 0">xxxx</span>' +
        '<div id="ex"></div><div id="half" style="font-size-adjust: 0.5"></div>' +
        '<div id="cap" style="font-size-adjust: cap-height 0.5; height: 1cap"></div>' +
        '<div id="em" style="font-size-adjust: 0.5; width: 1em"></div>',
    );
    const el = view(node);
    const box = (id: string) =>
      boxOf(el, id) as unknown as {
        width: number;
        height: number;
        style: ComputedStyle;
      };
    const aspect = box('ex').height / 100;
    assert.ok(aspect > 0.3 && aspect < 0.7, `serif's x-height ${aspect}`);
    const wide = box('a').width;
    assert.ok(
      Math.abs(box('b').width - (wide * 0.9) / aspect) <= 1,
      `${box('b').width} for ${wide} at ${aspect}`,
    );
    // the font's own aspect, which is no change at all
    assert.strictEqual(box('c').width, wide);
    assert.strictEqual(box('z').width, 0);
    // a line's height is the computed size's
    assert.strictEqual(box('z').height, 40);
    assert.strictEqual(box('b').style.fontSize, 40);
    assert.ok(Math.abs(box('b').style.textSize - (40 * 0.9) / aspect) < 0.01);
    // an ex is the aspect of the size, whatever the font's own
    assert.ok(
      Math.abs(box('half').height - 50) < 0.01,
      `${box('half').height}`,
    );
    assert.ok(
      Math.abs(box('half').width - (box('ex').width * 0.5) / aspect) <= 1,
    );
    assert.ok(Math.abs(box('cap').height - 50) < 0.01, `${box('cap').height}`);
    assert.strictEqual(box('em').width, 100);
  },
);

metric(
  'a line is held open by the first font of the inline box its text is in, whatever font the text falls back to',
  async () => {
    // CSS 2.1 10.8.1, as Blink and Gecko have it (WPT's size-adjust-unicode-
    // range-system-fallback): the face is three ems tall and has no letter
    const mono = new Uint8Array(readFileSync(FONTS!.monospace));
    const { node } = await render(
      '<style>@font-face { font-family: Tall; src: url(tall.ttf);' +
        ' unicode-range: U+20; ascent-override: 300%; descent-override: 100%; line-gap-override: 0% }' +
        ' div { font: 20px serif } span { font-family: Tall, serif }</style>' +
        '<div id="plain">x</div><div id="in"><span id="s">x</span></div>' +
        '<div id="nested"><span><b style="font: 10px serif">x</b></span></div>' +
        '<div id="set"><span style="line-height: 20px">x</span></div>',
      200,
      {
        baseUrl: 'https://example.test/',
        onResource: ({ kind }: { kind: string }) =>
          kind === 'font' ? { kind: 'font', bytes: mono } : null,
      },
    );
    const el = view(node);
    const height = (id: string) =>
      (boxOf(el, id) as unknown as { height: number }).height;
    await waitFor(() =>
      assert.ok(Math.abs(height('in') - 80) <= 1, `a span's: ${height('in')}`),
    );
    assert.ok(Math.abs(height('nested') - 80) <= 1, `${height('nested')}`);
    assert.ok(height('plain') < 30, `no span: ${height('plain')}`);
    // a line height of its own says how tall the box is: 60 above the
    // baseline and 20 below less 30 either side, and the block's descent
    assert.ok(Math.abs(height('set') - 35) < 2, `${height('set')}`);
  },
);

metric(
  "a normal line height is the font's at the size font-size-adjust sets it, and a number the computed size's",
  async () => {
    // Blink, Gecko and WebKit read it off the primary font, which is the
    // adjusted one (WPT's font-size-adjust-ic-height): read at the computed
    // size, text adjusted smaller stood in a line of the size it was not
    const { node } = await render(
      '<style>div { font: 100px serif } .s { font-size-adjust: ic-height 0.5 }' +
        ' .t { font-size-adjust: ic-height 2 }</style>' +
        '<div id="a">x</div><div id="s" class="s">x</div><div id="t" class="t">x</div>' +
        '<div id="n" class="s" style="line-height: 1.5">x</div>' +
        '<div id="lh" class="s" style="width: 1lh">x</div>',
    );
    const el = view(node);
    const box = (id: string) =>
      boxOf(el, id) as unknown as { width: number; height: number };
    const own = box('a').height;
    assert.ok(own > 100, `a line of the font's: ${own}`);
    assert.ok(Math.abs(box('s').height - own / 2) <= 1, `${box('s').height}`);
    assert.ok(Math.abs(box('t').height - own * 2) <= 1, `${box('t').height}`);
    assert.strictEqual(box('n').height, 150);
    assert.ok(Math.abs(box('lh').width - own / 2) <= 1, `${box('lh').width}`);
  },
);

test("a from-font aspect is the element's own font's, which its children inherit", async () => {
  const { node } = await render(
    '<div id="p" style="font: 100px serif; font-size-adjust: from-font">' +
      '<p id="c" style="font-size: 50px">x</p></div>',
  );
  const el = view(node);
  const adjust = (id: string) =>
    (boxOf(el, id) as unknown as { style: ComputedStyle }).style.fontSizeAdjust;
  const own = adjust('p');
  assert.ok(own && typeof own.value === 'number', 'a number');
  assert.deepStrictEqual(adjust('c'), own);
});

test("font-palette is the font's light or dark palette, or what @font-palette-values says for the first family that has one", async () => {
  // CSS Fonts 4, 9: the run hands it to the text engine, which paints a
  // colour font's layers in it
  const { node } = await render(
    '<style>@font-palette-values --p { font-family: B; base-palette: 1 }' +
      '@font-palette-values --p { font-family: "A B", b; base-palette: 2; override-colors: 3 #00FF00, 7 rgb(0 0 255 / 50%) }' +
      '@font-palette-values --p { font-family: C; base-palette: dark }' +
      '@media (width < 1px) { @font-palette-values --p { font-family: C; base-palette: 9 } }' +
      '@layer x { @font-palette-values --p { font-family: C; base-palette: 8 } }' +
      '@font-palette-values --q { font-family: C; base-palette: 5 }' +
      '@font-palette-values --r { font-family: C; base-palette: calc(1 + 1);' +
      ' override-colors: calc(2 + sign(100em - 1px)) red, calc(-4) blue }' +
      '@font-palette-values --s { font-family: C; base-palette: calc(1px); override-colors: calc(2%) red }' +
      'div { font-palette: --p }</style>' +
      '<p id="none" style="font-family: B">x</p>' +
      '<p id="light" style="font-family: B; font-palette: light">x</p>' +
      '<div id="b" style="font-family: serif, B">x<span id="in">y</span></div>' +
      '<div id="ab" style="font-family: \'A B\'">x</div>' +
      '<div id="c" style="font-family: C, B">x<i id="ci" style="font-family: B">y</i></div>' +
      '<div id="d" style="font-family: D">x</div>' +
      '<div id="q" style="font-family: C; font-palette: --q">x</div>' +
      '<div id="r" style="font-family: C; font-palette: --r">x</div>' +
      '<div id="s" style="font-family: C; font-palette: --s">x</div>',
  );
  const el = view(node);
  const of = (id: string) =>
    runFor('x', (boxOf(el, id) as unknown as { style: ComputedStyle }).style)
      .palette;
  assert.strictEqual(of('none'), undefined, "the font's own first");
  assert.deepStrictEqual(of('light'), { base: 'light' });
  const second = {
    base: 2,
    colors: { 3: '#00ff00', 7: 'rgba(0, 0, 255, 0.5)' },
  };
  assert.deepStrictEqual(of('b'), second, 'the last rule for the family');
  assert.strictEqual(of('b'), of('in'), 'one object a palette');
  assert.deepStrictEqual(of('ab'), second);
  assert.deepStrictEqual(
    of('c'),
    {
      base: 'dark',
      faces: new Map<string, object>([
        ['c', { base: 'dark' }],
        ['b', second],
      ]),
    },
    "each family's own, its media and layer asked",
  );
  assert.deepStrictEqual(of('ci'), second, "by the element's own families");
  assert.strictEqual(of('d'), undefined, 'a name no rule gives this family');
  assert.deepStrictEqual(of('q'), { base: 5 });
  assert.deepStrictEqual(
    of('r'),
    { base: 2, colors: { 3: 'red', 0: 'blue' } },
    'an index may be a calculation (font-palette-23b)',
  );
  assert.deepStrictEqual(of('s'), {}, 'of a number');
});

test("a character is drawn in the palette of its own face's family", () => {
  // CSS Fonts 4, 9.2 (WPT's font-palette-31): the first family's was every
  // character's
  const seen: unknown[] = [];
  const engine = {
    layout(content: { text: string; family?: unknown; palette?: unknown }[]) {
      seen.push(...content.map((r) => [r.text, r.family, r.palette]));
      return { lines: [], width: 0, height: 0 };
    },
    match: (family: string) => ({
      hasGlyph: (point: number) =>
        (family.startsWith('f1') ? 'A' : 'ABC').includes(
          String.fromCodePoint(point),
        ),
      metrics: (size: number) => ({ ascent: size, descent: 0 }),
    }),
  } as unknown as FontsLike;
  const five = { base: 5 };
  const two = { base: 2 };
  const palette = {
    ...five,
    faces: new Map([
      ['one', five],
      ['two', two],
    ]),
  };
  fontAxes(engine, {
    active: false,
    ranged: false,
    setting: () => null,
    primary: (list: string) => list,
    forText: (list: string) => list,
    familyOf: (name: string) => (name === 'f1' ? 'one' : 'two'),
  }).layout([{ text: 'ABA?', family: 'f1, f2', size: 10, palette }], {}, {});
  assert.deepStrictEqual(seen, [
    ['A', 'f1, f2', five],
    ['B', 'f2', two],
    ['A', 'f1, f2', five],
    ['?', 'f1, f2', undefined],
  ]);
});

test('font-size-adjust holds each face a list sets text in to its own metric', () => {
  // CSS Fonts 5, 2.5 applies the value to each face used: a character only
  // a later family has is set at the size that makes that face's x-height
  // the first's (WPT's font-size-adjust-012), and a face its rule's
  // `size-adjust` scales is measured scaled, so the two do not add up
  // (size-adjust-02)
  const seen: { text: string; family: unknown; size: unknown }[][] = [];
  const xHeights: Record<string, number> = {
    'a, b, c': 0.5,
    'b, c': 0.25,
    c: 0.4,
  };
  const holds: Record<string, string> = {
    'a, b, c': 'x ',
    'b, c': 'xA',
    c: 'xAZ',
  };
  const engine = {
    layout(content: { text: string; family?: unknown; size?: unknown }[]) {
      seen.push(
        content.map((r) => ({ text: r.text, family: r.family, size: r.size })),
      );
      return { lines: [], width: 0, height: 0 };
    },
    match(family: string) {
      return {
        hasGlyph: (point: number) =>
          holds[family].includes(String.fromCodePoint(point)),
        metrics: (size: number) => ({
          ascent: size,
          descent: 0,
          xHeight: xHeights[family] * size,
        }),
      };
    },
  } as unknown as FontsLike;
  const faces = {
    active: false,
    ranged: false,
    setting: () => null,
    primary: (list: string) => list,
    forText: (list: string) => list,
  };
  const adjusted = {
    text: 'x ÁxZ?',
    family: 'a, b, c',
    size: 100,
    adjustBy: 'ex-height' as const,
  };
  const plain = { text: 'A', family: 'a, b, c', size: 100 };
  fontAxes(engine, faces).layout([adjusted, plain], {}, {});
  assert.deepStrictEqual(seen[0], [
    { text: 'x ', family: 'a, b, c', size: 100 },
    // the mark goes with its letter
    { text: 'Á', family: 'b, c', size: 200 },
    { text: 'x', family: 'a, b, c', size: 100 },
    { text: 'Z', family: 'c', size: 125 },
    // in no face of the list: the engine's own fallback, unmeasured
    { text: '?', family: 'a, b, c', size: 100 },
    // and a run with no font-size-adjust is set as it was
    { text: 'A', family: 'a, b, c', size: 100 },
  ]);
  const scaled = {
    family: 'b, c',
    variations: null,
    metrics: { scale: 1.5, ascent: null, descent: null, lineGap: null },
  };
  fontAxes(engine, {
    ...faces,
    active: true,
    setting: ((list: string) => (list === 'b, c' ? scaled : null)) as never,
  }).layout([{ ...adjusted, text: 'xA' }], {}, {});
  const [x, a] = seen[1];
  assert.strictEqual(x.size, 100);
  assert.strictEqual(a.family, 'b, c');
  assert.ok(Math.abs((a.size as number) - 200) < 1e-9, `${a.size}`);
});

test("a size-adjust scales the characters its own face draws, and none of the list's others or the engine's fallback", () => {
  // CSS Fonts 5, 4.11 (WPT's size-adjust-unicode-range-system-fallback): a
  // run was scaled whole, by its first face's rule
  const has: Record<string, string> = { a: 'x ', b: 'A', c: 'Z' };
  const seen: { text: string; family?: string; size?: number }[][] = [];
  const engine = {
    layout(content: (typeof seen)[number]) {
      seen.push(
        content.map(({ text, family, size }) => ({ text, family, size })),
      );
      return { lines: [], width: 0, height: 0 };
    },
    match(list: string) {
      const family = list.split(',')[0].trim();
      return {
        hasGlyph: (point: number) =>
          has[family].includes(String.fromCodePoint(point)),
      };
    },
  } as unknown as FontsLike;
  const scaled = (family: string) => ({
    family,
    variations: null,
    metrics: { scale: 1.5, ascent: null, descent: null, lineGap: null },
  });
  const laid = fontAxes(engine, {
    active: true,
    ranged: false,
    setting: ((list: string) =>
      list.startsWith('b') ? scaled(list) : null) as never,
    primary: (list: string) => list,
    forText: (list: string) => list,
    unscaled: (list: string) =>
      list.includes('b') ? list.replace(/b(?:, )?/, '') || 'other' : null,
  });
  laid.layout([{ text: 'x AxZ\nZ?x', family: 'a, b, c', size: 100 }], {}, {});
  assert.deepStrictEqual(seen[0], [
    { text: 'x ', family: 'a, b, c', size: 100 },
    { text: 'A', family: 'b, c', size: 150 },
    { text: 'x', family: 'a, b, c', size: 100 },
    // a line feed is in no face, and stays in its text's
    { text: 'Z\nZ', family: 'c', size: 100 },
    { text: '?', family: 'a, c', size: 100 },
    { text: 'x', family: 'a, b, c', size: 100 },
  ]);
  // the scaled face first, and nothing else in the list
  laid.layout([{ text: 'A?', family: 'b', size: 100 }], {}, {});
  assert.deepStrictEqual(seen[1], [
    { text: 'A', family: 'b', size: 150 },
    { text: '?', family: 'other', size: 100 },
  ]);
  // and a list with no scaled face is handed on as it was
  laid.layout([{ text: 'xZ', family: 'a, c', size: 100 }], {}, {});
  assert.deepStrictEqual(seen[2], [{ text: 'xZ', family: 'a, c', size: 100 }]);
});

test("a private-use character is kept to its list's families in every layout a document asks for", async () => {
  // CSS Fonts 4, 5.3 (WPT's matching/font-unicode-PUA-primary-font)
  const seen: unknown[] = [];
  const engine = {
    layout(_: unknown, style: Record<string, unknown>) {
      seen.push(style);
      return { lines: [], width: 0, height: 0 };
    },
  } as unknown as FontsLike;
  const laid = fontAxes(engine, {
    active: false,
    ranged: false,
    setting: () => null,
    primary: (list: string) => list,
    forText: (list: string) => list,
  });
  const style = { family: 'serif', size: 16 };
  laid.layout([{ text: '\ue0ad' }], style, {});
  laid.layout('\ue0ad' as never, style, {});
  const kept = { ...style, privateUseFallback: false };
  assert.deepStrictEqual(seen, [kept, kept]);
  assert.deepStrictEqual(style, { family: 'serif', size: 16 }, 'its own');
});

test('font-stretch is a percentage, inherited, and the font shorthand sets its keywords', async () => {
  // CSS Fonts 4, 2.3 and 2.7: a keyword or a percentage not below 0%,
  // computed as the percentage; `font` takes the keywords alone, and sets
  // the width back to normal where it names none
  const { node } = await render(
    '<div style="font-stretch: 62%">' +
      '<p id="inherits">a</p>' +
      '<p id="keyword" style="font-stretch: semi-expanded">b</p>' +
      '<p id="calc" style="font-stretch: calc(50% + 25%)">c</p>' +
      '<p id="negative" style="font-stretch: 75%; font-stretch: -10%">d</p>' +
      '<p id="number" style="font-stretch: 75">e</p>' +
      '<p id="shorthand" style="font: condensed bold 14px sans-serif">f</p>' +
      '<p id="reset" style="font: 14px sans-serif">g</p></div>',
  );
  const stretch = (id: string) =>
    (boxOf(view(node), id) as unknown as { style: { fontStretch: number } })
      .style.fontStretch;
  assert.deepStrictEqual(
    ['inherits', 'keyword', 'calc', 'negative', 'number'].map(stretch),
    [62, 112.5, 75, 75, 62],
    'a value that is none is dropped',
  );
  assert.deepStrictEqual(['shorthand', 'reset'].map(stretch), [75, 100]);
});

test('a line height below nought is none, alone or in the font shorthand', async () => {
  // the declaration goes (CSS 2.1 10.8.1): `font: 4em/-2em serif` set the
  // text at 4em, and `line-height: -2` stood its lines on one another
  const { node } = await render(
    '<div style="font: 20px/30px sans-serif">' +
      '<p id="a" style="font: 40px/-20px sans-serif">a</p>' +
      '<p id="b" style="line-height: -2">b</p>' +
      '<p id="c" style="line-height: -10px">c</p></div>',
  );
  const style = (id: string) =>
    (
      boxOf(view(node), id) as unknown as {
        style: { fontSize: number; lineHeight: number | 'normal' };
      }
    ).style;
  assert.deepStrictEqual(
    [style('a').fontSize, style('b').lineHeight, style('c').lineHeight],
    [20, 30, 30],
  );
});

test('an unquoted family name is its words with one space between', async () => {
  // `Courier    New` over two lines, or with a tab, is `Courier New`
  // (CSS 2.1 15.3); kept as written, it was a name no font has
  const { node } = await render(
    '<p id="a" style="font-family: Courier    New, serif">a</p>' +
      '<p id="b" style="font-family: \'Courier  New\'">b</p>',
  );
  const family = (id: string) =>
    (boxOf(view(node), id) as unknown as { style: { fontFamily: string } })
      .style.fontFamily;
  // and a list with no generic family at its end goes on to the document's
  assert.deepStrictEqual(
    [family('a'), family('b')],
    ['Courier New, serif', 'Courier  New, sans-serif'],
  );
});

metric(
  'a character the engine cannot shape costs itself, not the document',
  async () => {
    // A bitmap-only colour emoji font (CBDT) is what fontconfig answers first
    // for an emoji on most Linux desktops, and fontkit has no glyph to make
    // from it: its shaper threw on meetup.com's pin, and the page was left
    // blank. The character is drawn as U+FFFD instead, at the same length in
    // UTF-16, so every offset past it still lands.
    const pin = '\u{1F4CD}';
    const { result } = await render('<p id="p">x</p>');
    const engine = (result.app as unknown as { fonts: FontsLike }).fonts;
    const inner = engine.layout;
    const shaped: string[] = [];
    engine.layout = function (content, style, options) {
      const text = content.map((r) => r.text).join('');
      if (text.includes(pin)) {
        throw new TypeError("Cannot read properties of null (reading 'id')");
      }
      shaped.push(text);
      return inner.call(this, content, style, options);
    };
    const warn = console.warn;
    const warned: string[] = [];
    console.warn = (message: string) => void warned.push(String(message));
    try {
      await act(() =>
        result.rerender(
          h(
            'box',
            { style: { width: 400, flexDirection: 'column' } },
            h(Html, {
              source: `<p id="p">${pin} Melbourne, AU</p><p id="q">after</p>`,
              partial: false,
              'data-testname': 'doc',
            }),
          ),
        ),
      );
      await act();
    } finally {
      engine.layout = inner;
      console.warn = warn;
    }
    const el = view(screen.getByTestName('doc') as DrawnNode);
    assert.ok(el['_tree' as keyof typeof el], 'laid out, not left blank');
    assert.ok(boxOf(el, 'q').height > 0, 'and what follows is there');
    // the document is the page's; only what is drawn stands in
    assert.ok(el.textContent().startsWith(`${pin} Melbourne`));
    assert.ok(
      shaped.includes('\uFFFD\uFE0F Melbourne, AU'),
      `the stand-in is shaped: ${JSON.stringify(shaped)}`,
    );
    assert.strictEqual(warned.length, 1, 'said once');
    assert.match(warned[0], /U\+1F4CD/);
  },
);

test("a generic family's name a string gives is a family name, which only a face of that name answers", async () => {
  // CSS Fonts 4, 2.1: `"serif"` is no generic family, so a face may take
  // the name and only `font-family: "serif"` finds it, where `serif` stays
  // the generic (WPT's generic-family-keywords-001 and -003)
  const sheet = parseStylesheet(
    '@font-face { font-family: serif; src: local(A) }' +
      '@font-face { font-family: "serif"; src: local(A) }',
  );
  assert.deepStrictEqual(
    sheet.fontFaces.map((f) => f.family),
    ['\u0002serif'],
    'the unquoted rule is none, and the quoted one is keyed apart',
  );
  const { node } = await render(
    '<p id="a" style="font-family: serif">a</p>' +
      '<p id="b" style="font-family: \'serif\'">b</p>',
  );
  const family = (id: string) =>
    (boxOf(view(node), id) as unknown as { style: { fontFamily: string } })
      .style.fontFamily;
  // with no face of that name, a string's "serif" is a name nobody has,
  // and the list goes on to the document's font, never to the generic
  assert.deepStrictEqual([family('a'), family('b')], ['serif', 'sans-serif']);

  // and `document.fonts.load()` finds the face by the string alone, which a
  // canvas set in it waits for
  const face = await render(
    '<style>@font-face { font-family: "serif"; src: url(a.woff2) }</style><p>x</p>',
  );
  const found = (font: string) =>
    (
      view(face.node) as unknown as {
        matchFonts(query: unknown, text: string): { found: boolean };
      }
    ).matchFonts(fontQuery(font), 'x').found;
  assert.deepStrictEqual(
    ['25px "serif"', "25px 'Serif'", '25px serif'].map(found),
    [true, true, false],
  );
});

test('a font-family with a name that is none is dropped (CSS 2.1 15.3)', async () => {
  const { node } = await render(
    '<div id="p" style="font-family: serif">' +
      '<div id="a" style="font-family: test!foo, monospace"></div>' +
      '<div id="b" style="font-family: 1996, monospace"></div>' +
      '<div id="c" style="font-family: Arial Black, \'Segoe UI\', -apple-system, monospace"></div>' +
      '</div>',
  );
  const el = view(node);
  const family = (id: string) =>
    (boxOf(el, id) as unknown as { style: { fontFamily: string } }).style
      .fontFamily;
  assert.strictEqual(family('a'), family('p'), 'inherited, not set');
  assert.strictEqual(family('b'), family('p'));
  assert.strictEqual(
    family('c'),
    'Arial Black, Segoe UI, -apple-system, monospace',
  );
});

test("a family list no face matches, with no generic family at its end, is set in the document's font", async (t) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // CSS Fonts 4, 5.1: where no face in the list matches, the text is set in
  // the user agent's default font, which here is the document's. The text
  // engine answered a name nothing has with its own pick instead — its
  // first face here, fontconfig's Verdana on a desktop: the Zen Garden's
  // 216 sets its summary in Montserrat alone, which Chrome sets in its
  // standard font and ours set a fifth wider. The size is pinned, because
  // `monospace` on its own is set smaller than a list with more in it
  const span = (id: string, family: string) =>
    `<p style="margin:0"><span id="${id}" style="font-size:20px;` +
    `${family ? `font-family:${family}` : ''}">iiiiimmmmm</span></p>`;
  await renderX11(
    h(
      'box',
      { style: { width: 600, flexDirection: 'column' } },
      h(Html, {
        source:
          span('none', '') +
          span('own', 'NoSuchFamilyAnywhere') +
          span('generic', 'NoSuchFamilyAnywhere, serif'),
        partial: false,
        fontFamily: 'monospace',
        'data-testname': 'doc',
      }),
    ),
    { width: 640, height: 200, fonts: FONTS },
  );
  const el = view(screen.getByTestName('doc') as DrawnNode);
  const width = (id: string) =>
    el.elementRect(findById(el.document, id)!)!.width;
  assert.ok(
    Math.abs(width('own') - width('none')) < 0.01,
    `a name nothing has is the document's monospace: ${width('own')} ${width('none')}`,
  );
  assert.ok(
    Math.abs(width('generic') - width('none')) > 1,
    `and a list that ends in a generic falls back through it: ${width('generic')}`,
  );
});

metric(
  "a system font is the palette's, at the size its widgets are set",
  async () => {
    // CSS Fonts 4, 2.8; WPT's system-fonts tests. Left as no font, text
    // set in one kept its parent's
    for (const scale of [1, 2]) {
      const { node } = await (scale === 1 ? render : render2x)(
        '<style>div { font: italic 900 40px/3 monospace }' +
          '</style><div>' +
          '<p id="menu" style="font: menu">x</p><p id="caption" style="font: CAPTION">x</p>' +
          '<p id="small" style="font: small-caption">x</p>' +
          '<button id="control">x</button><p id="none" style="font: caption serif">x</p>' +
          '<p id="zoomed" style="font: menu; zoom: 2">x</p></div>',
      );
      const el = view(node);
      const read = (id: string) => {
        const c = el.computedStyle(findById(el.document, id)!)!;
        return [
          'font-family',
          'font-size',
          'font-style',
          'font-weight',
          'line-height',
        ].map((n) => c[n]);
      };
      const [family, size] = read('control');
      assert.deepStrictEqual(
        read('menu'),
        [family, size, 'normal', '400', 'normal'],
        `${scale}x`,
      );
      assert.deepStrictEqual(read('caption'), read('menu'));
      // at any zoom, which a page reads its size without (WPT's
      // font-size-keyword-system-font)
      assert.deepStrictEqual(read('zoomed'), read('menu'));
      assert.ok(parseFloat(read('small')[1]) < parseFloat(size));
      // a keyword beside anything else is no system font
      assert.strictEqual(read('none')[1], '40px');
      cleanup();
    }
  },
);

metric(
  'small capitals a face does not have are made of its capitals, smaller',
  async (t) => {
    // CSS Fonts 4, 6.2: a face with no `smcp` of its own has its small
    // capitals made of its capitals at a smaller size — 70%, rounded to a
    // pixel as Blink rounds it — where they drew as lower case. A space
    // keeps its size under `small-caps`, and is small under
    // `all-small-caps`, which makes the whole text small capitals.
    const { el } = await renderWithBytes(
      '<style>body{margin:0;font:16px sans-serif}span{white-space:pre}</style>' +
        '<p><span id="native" style="font-feature-settings:\'smcp\'">' +
        'abcdef</span> <span id="plain">abcdef</span></p>' +
        '<p><span id="sc" style="font-variant:small-caps">Abc def</span></p>' +
        '<p><span id="a">A</span><span id="bc" style="font-size:11px">BC' +
        '</span><span id="s"> </span><span id="def" style="font-size:11px">' +
        'DEF</span></p>' +
        '<p><span id="asc" style="font-variant-caps:all-small-caps">Abc def' +
        '</span></p>' +
        '<p><span id="all" style="font-size:11px">ABC DEF</span></p>',
      {},
    );
    const w = (id: string) => el.elementRect(findById(el.document, id)!)!.width;
    if (Math.abs(w('native') - w('plain')) > 0.01) {
      t.skip('the face has small capitals of its own');
      return;
    }
    const made = w('a') + w('bc') + w('s') + w('def');
    assert.ok(
      Math.abs(w('sc') - made) < 0.05,
      `small-caps ${w('sc')}, made of capitals ${made}`,
    );
    assert.ok(
      Math.abs(w('asc') - w('all')) < 0.05,
      `all-small-caps ${w('asc')}, capitals ${w('all')}`,
    );
  },
);

metric(
  'font-synthesis-small-caps: none sets the lower case as the face has it',
  async (t) => {
    // CSS Fonts 4, 7.6: with the synthesis off, a face with no small
    // capitals of its own sets the text as it is, where they were made of
    // its capitals all the same (WPT's font-synthesis-small-caps and
    // font-synthesis-07, `font-synthesis: none`)
    const { el } = await renderWithBytes(
      '<style>body{margin:0;font:16px sans-serif}span{white-space:pre}</style>' +
        '<p><span id="native" style="font-feature-settings:\'smcp\'">' +
        'abcdef</span> <span id="plain">abcdef</span></p>' +
        '<p><span id="sc" style="font-variant:small-caps">Abc def</span></p>' +
        '<p><span id="off" style="font-variant:small-caps;' +
        'font-synthesis-small-caps:none">Abc def</span></p>' +
        '<p><span id="none" style="font-variant:small-caps;' +
        'font-synthesis:none">Abc def</span></p>' +
        '<div style="font-variant:small-caps;font-synthesis:weight">' +
        '<span id="inherited">Abc def</span></div>' +
        '<p><span id="as-is">Abc def</span></p>',
      {},
    );
    const w = (id: string) => el.elementRect(findById(el.document, id)!)!.width;
    if (Math.abs(w('native') - w('plain')) > 0.01) {
      t.skip('the face has small capitals of its own');
      return;
    }
    assert.ok(
      Math.abs(w('sc') - w('as-is')) > 1,
      `synthesized: ${w('sc')} beside ${w('as-is')}`,
    );
    for (const id of ['off', 'none', 'inherited']) {
      assert.ok(
        Math.abs(w(id) - w('as-is')) < 0.01,
        `${id}: ${w(id)}, the text as it is ${w('as-is')}`,
      );
    }
  },
);

test('a face has small capitals where its file lists them, whatever it sets', () => {
  // Blink and Gecko ask the face's GSUB table whether it has `smcp` at
  // all: WPT's FontWithFancyFeatures maps no lower-case letter under its
  // `smcp`, and every letter is as wide as every other, and small capitals
  // made up from its capitals drew over its own (font-variant-01, -02,
  // font-variant-caps-03). An engine that hands over no file is asked the
  // width the feature sets the alphabet at, as before.
  const fake = (listed: string[] | null, wider = false) => ({
    layout(content: { text: string; features?: Record<string, number> }[]) {
      const run = content[0];
      const featured = !!(run.features?.smcp || run.features?.c2sc);
      return {
        width: run.text.length * 10 + (featured && wider ? 5 : 0),
        height: 10,
        lines: [],
      };
    },
    match: () =>
      listed
        ? { fk: { GSUB: { featureList: listed.map((tag) => ({ tag })) } } }
        : {},
  });
  const face = { family: 'f', weight: 400, style: 'normal' } as const;
  const asks = (fonts: unknown, all = false) =>
    hasSmallCaps(fonts as FontsLike, face, all);
  assert.strictEqual(asks(fake(['liga', 'smcp'])), true, 'listed, as wide');
  assert.strictEqual(asks(fake(['smcp', 'c2sc']), true), true, 'and c2sc');
  assert.strictEqual(asks(fake(['smcp']), true), false, 'no c2sc');
  assert.strictEqual(
    asks(fake(['liga'], true)),
    false,
    'not listed: the file says',
  );
  assert.strictEqual(asks(fake(null)), false, 'no file, as wide');
  assert.strictEqual(asks(fake(null, true)), true, 'no file, wider');
});

test('a font feature setting a math function comes to is an integer, rounded and held at nought', async () => {
  // CSS Values 4, 10.12; WPT's calc-in-font-feature-settings: read as a
  // bare integer alone, the declaration was none
  const { node } = await render(
    '<style>#a { font-feature-settings: "vert" calc(2) }' +
      ' #b { font-feature-settings: "liga" calc(1 + 0.4), "kern" off }' +
      ' #c { font-feature-settings: "vert" calc(2 * -3) }' +
      ' #d { font-feature-settings: "liga" 0; font-feature-settings: "vert" calc(1px) }' +
      ' #e { font-size: 10px; font-feature-settings: "salt" calc(1em / 5px) }</style>' +
      '<p id="a">a</p><p id="b">b</p><p id="c">c</p><p id="d">d</p>' +
      '<div style="font-size: 20px"><p id="e">e</p></div>',
  );
  const el = view(node);
  const style = (id: string) =>
    (boxOf(el, id) as unknown as { style: ComputedStyle }).style;
  assert.strictEqual(style('a').fontFeatureSettings, 'vert=2');
  assert.strictEqual(style('b').fontFeatureSettings, 'liga=1,kern=0');
  assert.strictEqual(style('c').fontFeatureSettings, 'vert=0');
  // one that comes to a length is no setting, and the one before stands
  assert.strictEqual(style('d').fontFeatureSettings, 'liga=0');
  // and an `em` in it is the parent's, as in what else picks the face
  // (w3c/csswg-drafts#8169, WPT's font-property-unit-cycles)
  assert.strictEqual(style('e').fontFeatureSettings, 'salt=4');
});

test('the font-variant longhands, font-kerning and font-feature-settings are read', async () => {
  const { node } = await render(
    '<p id="a" style="font-variant-numeric:tabular-nums slashed-zero">a</p>' +
      '<p id="b" style="font-variant:small-caps oldstyle-nums">b</p>' +
      '<p id="c" style="font-variant-ligatures:none;font-kerning:none">c</p>' +
      '<p id="d" style="font-feature-settings:&quot;liga&quot; 0, ' +
      '&quot;ss01&quot;">d</p>' +
      '<p id="e" style="font-variant-numeric:tabular-nums small-caps">e</p>' +
      '<div style="font-variant-numeric:tabular-nums">' +
      '<p id="f" style="font:small-caps 12px serif">f</p><p id="g">g</p></div>',
  );
  const el = view(node);
  const style = (id: string) =>
    (boxOf(el, id) as unknown as { style: ComputedStyle }).style;
  assert.strictEqual(style('a').fontVariantNumeric, 'tnum=1,zero=1');
  assert.strictEqual(style('b').fontVariantCaps, 'smcp=1');
  assert.strictEqual(style('b').fontVariantNumeric, 'onum=1');
  assert.strictEqual(
    style('c').fontVariantLigatures,
    'liga=0,clig=0,dlig=0,hlig=0,calt=0',
  );
  assert.strictEqual(style('c').fontKerning, 'kern=0');
  assert.strictEqual(style('d').fontFeatureSettings, 'liga=0,ss01=1');
  // a keyword of another longhand is no value of this one
  assert.strictEqual(style('e').fontVariantNumeric, '');
  // the `font` shorthand sets the variants back, save its small capitals,
  // and what it does not set is inherited
  assert.strictEqual(style('f').fontVariantNumeric, '');
  assert.strictEqual(style('f').fontVariantCaps, 'smcp=1');
  assert.strictEqual(style('g').fontVariantNumeric, 'tnum=1');
});

test("a style's features: the variants', then the settings', one object for each set", () => {
  // the six fields it reads
  const style = (fields: Partial<ComputedStyle>) =>
    ({
      fontVariantNumeric: '',
      fontVariantCaps: '',
      fontVariantLigatures: '',
      fontVariantPosition: '',
      fontKerning: '',
      fontFeatureSettings: '',
      ...fields,
    }) as ComputedStyle;
  assert.strictEqual(featuresOf(style({})), null, 'none at all');
  const tabular = featuresOf(
    style({
      fontVariantNumeric: 'tnum=1',
      fontFeatureSettings: 'tnum=0,ss01=1',
    }),
  );
  assert.deepStrictEqual(tabular, { tnum: 0, ss01: 1 }, 'the settings last');
  assert.strictEqual(
    featuresOf(
      style({
        fontVariantNumeric: 'tnum=1',
        fontFeatureSettings: 'tnum=0,ss01=1',
      }),
    ),
    tabular,
    'the same object, so that a run is found by it',
  );
});

metric('text is shaped with the features its style asks for', async () => {
  const { node } = await render(
    '<p id="p" style="font-variant-numeric:tabular-nums">1234</p>' +
      '<p id="q">1234</p>',
  );
  const el = view(node);
  type Spans = { lines: { runs: { span?: { features?: unknown } }[] }[] };
  const features = (id: string) => {
    const [line] = linesOf(el, id);
    const layout = line.texts[0].layout as unknown as Spans;
    return layout.lines[line.texts[0].layoutLine].runs[0].span?.features;
  };
  assert.deepStrictEqual(features('p'), { tnum: 1 });
  assert.strictEqual(features('q'), undefined);
});

metric(
  'east-asian variants and alternates are features, the latter named by a family',
  async () => {
    // CSS Fonts 4, 6.8 to 6.10: neither reached the text. An alternate's
    // function names a value its family's `@font-feature-values` gives, and a
    // name no family of the element's gives does nothing.
    const { node } = await render(
      '<style>@font-feature-values Other, "My Face" {' +
        ' @stylistic { fancy: 3 } @styleset { pair: 2 4; } @swash { s: 1 }' +
        ' @character-variant { c: 7 2 } }' +
        ' p { font-family: "my face", sans-serif }</style>' +
        '<p id="a" style="font-variant-east-asian:jis78 full-width">1</p>' +
        '<p id="b" style="font-variant-alternates:stylistic(fancy) styleset(pair) swash(s) character-variant(c) historical-forms">1</p>' +
        '<p id="c" style="font-variant-alternates:stylistic(nope)">1</p>' +
        '<p id="d" style="font-variant: historical-forms jis04">1</p>',
    );
    const el = view(node);
    type Spans = { lines: { runs: { span?: { features?: unknown } }[] }[] };
    const features = (id: string) => {
      const [line] = linesOf(el, id);
      const layout = line.texts[0].layout as unknown as Spans;
      return layout.lines[line.texts[0].layoutLine].runs[0].span?.features;
    };
    assert.deepStrictEqual(features('a'), { jp78: 1, fwid: 1 });
    assert.deepStrictEqual(features('b'), {
      salt: 3,
      ss02: 1,
      ss04: 1,
      swsh: 1,
      cswh: 1,
      cv07: 2,
      hist: 1,
    });
    assert.strictEqual(features('c'), undefined);
    assert.deepStrictEqual(features('d'), { jp04: 1, hist: 1 });
  },
);

metric(
  "a later layer's @font-feature-values goes over an earlier layer's, wherever it is in the sheet",
  async () => {
    // WPT's font-variant-alternates-layers: the names were joined in
    // document order, so the first layer's, written last, won
    const { node } = await render(
      '<style>@layer one, two, three;' +
        ' @layer three { @font-feature-values f { @styleset { foo: 1; bar: 1 } } }' +
        ' @layer one { @font-feature-values f { @styleset { foo: 2; bar: 2; baz: 2 } } }' +
        ' @layer two { @font-feature-values f { @styleset { baz: 3 } } }' +
        ' @font-feature-values f { @styleset { qux: 5 } }' +
        ' @layer three { @font-feature-values f { @styleset { qux: 6 } } }' +
        ' p { font-family: f, sans-serif }</style>' +
        '<p id="p" style="font-variant-alternates:styleset(foo, bar, baz, qux)">1</p>',
    );
    const el = view(node);
    type Spans = { lines: { runs: { span?: { features?: unknown } }[] }[] };
    const [line] = linesOf(el, 'p');
    const layout = line.texts[0].layout as unknown as Spans;
    assert.deepStrictEqual(
      layout.lines[line.texts[0].layoutLine].runs[0].span?.features,
      { ss01: 1, ss03: 1, ss05: 1 },
    );
  },
);

metric(
  "text is shaped in its element's language's OpenType system, or the one font-language-override names",
  async () => {
    // CSS Fonts 4, 6.13 (WPT's lang-attribute-affects-rendering-001 and
    // font-language-override-01): a font's `locl` forms go by the language
    // system, so Turkish keeps its dotted i out of an `fi` ligature
    const { node } = await render(
      '<div lang="tr"><p id="a">fi <span id="b" lang="en">fi</span></p>' +
        '<p id="c" style="font-language-override: \'NLD\'">fi</p></div>' +
        '<p id="d" lang="x-none">fi</p>',
    );
    const el = view(node);
    type Spans = { lines: { runs: { span?: { language?: unknown } }[] }[] };
    const languages = (id: string) => {
      const [line] = linesOf(el, id);
      const layout = line.texts[0].layout as unknown as Spans;
      return layout.lines[line.texts[0].layoutLine].runs.map(
        (run) => run.span?.language,
      );
    };
    assert.deepStrictEqual(languages('a'), ['TRK ', 'ENG ']);
    assert.deepStrictEqual(languages('c'), ['NLD ']);
    assert.deepStrictEqual(languages('d'), [undefined]);
  },
);

metric(
  "an alternate's name is an identifier, read with its escapes on both sides and matched in its case",
  async () => {
    // CSS Fonts 4, 6.9 (WPT's alternates-order): `\41 lTw` is `AlTw`, whose
    // escape ends at a space the value's white space is not, and an
    // identifier past ASCII is one too; `ALTW` is no `AlTw`
    const { node } = await render(
      '<style>@font-feature-values f { @styleset { AlTw: 5; \\62 eta: 6; \u00e9t\u00e9: 7 } }' +
        ' p { font-family: f, sans-serif }</style>' +
        '<p id="a" style="font-variant-alternates: styleset(\\41 lTw)">1</p>' +
        '<p id="b" style="font-variant-alternates: styleset(beta, \u00e9t\u00e9)">1</p>' +
        '<p id="c" style="font-variant-alternates: styleset(ALTW)">1</p>',
    );
    const el = view(node);
    type Spans = { lines: { runs: { span?: { features?: unknown } }[] }[] };
    const features = (id: string) => {
      const [line] = linesOf(el, id);
      const layout = line.texts[0].layout as unknown as Spans;
      return layout.lines[line.texts[0].layoutLine].runs[0].span?.features;
    };
    assert.deepStrictEqual(features('a'), { ss05: 1 });
    assert.deepStrictEqual(features('b'), { ss06: 1, ss07: 1 });
    assert.strictEqual(features('c'), undefined);
    const style = (id: string) =>
      (boxOf(el, id) as unknown as { style: ComputedStyle }).style;
    assert.strictEqual(style('a').fontVariantAlternates, 'styleset(AlTw)');
  },
);

metric(
  "a document's faces are asked for before its layout sets text in them",
  async () => {
    // a `th` at 600 is none of the four faces a family is warmed in, and its
    // match was a synchronous fc-match inside the layout: 38 ms of the
    // benchmark report's first paint. The boxes say which faces the text is
    // set in before anything is laid out, and those are asked for then.
    const probe = await render('<p>x</p>');
    const proto = Object.getPrototypeOf(
      (probe.result.app as unknown as { fonts: object }).fonts,
    ) as {
      prewarm(
        family: string,
        faces?: { weight: number; style: string }[],
      ): void;
      match(
        family: string,
        opts?: { weight?: unknown; style?: string },
      ): unknown;
    };
    const { prewarm, match } = proto;
    const asked: string[] = [];
    proto.prewarm = function (family, faces) {
      for (const f of faces ?? []) asked.push(`warm ${f.weight} ${f.style}`);
      return prewarm.call(this, family, faces);
    };
    proto.match = function (family, opts) {
      asked.push(
        `match ${String(opts?.weight ?? 400)} ${opts?.style ?? 'normal'}`,
      );
      return match.call(this, family, opts);
    };
    try {
      await render(
        '<style>th { font-weight: 600 } em { font-style: italic }</style>' +
          '<table><tr><th>Heading</th></tr><tr><td>a <em>cell</em></td></tr></table>',
      );
    } finally {
      proto.prewarm = prewarm;
      proto.match = match;
    }
    const warmed = asked.indexOf('warm 600 normal');
    assert.ok(warmed >= 0, `the heading's face is warmed: ${asked.join(', ')}`);
    const matched = asked.indexOf('match 600 normal');
    assert.ok(
      matched === -1 || warmed < matched,
      'before the layout asks for it',
    );
    assert.ok(asked.includes('warm 400 italic'), 'and the emphasis');
    // a face is asked once, however many boxes are set in it
    assert.strictEqual(asked.filter((a) => a === 'warm 600 normal').length, 1);
  },
);

test("font-variation-settings is handed to the text engine with the run, over a face's own point", async () => {
  // CSS Fonts 4, 7.7: what the page names is applied last, over what the
  // weight and the width set a face of the document's at
  const { node } = await render(
    "<div style=\"font-variation-settings: 'UPWD' 350, 'wght' 300, 'UPWD' 100\">" +
      '<p id="a">a</p><p id="b" style="font: 12px serif">b</p>' +
      '<p id="c" style="font-variation-settings: normal">c</p></div>' +
      '<p id="d" style="font-variation-settings: \'UPWD\' 100, \'wght\' 300">d</p>',
  );
  const el = view(node);
  const style = (id: string) =>
    (boxOf(el, id) as unknown as { style: ComputedStyle }).style;
  const run = (id: string) => runFor('x', style(id));
  assert.deepStrictEqual(run('a').variations, { UPWD: 100, wght: 300 });
  // `font` sets it back, and `normal` is none
  assert.strictEqual(run('b').variations, undefined);
  assert.strictEqual(run('c').variations, undefined);
  // one object for one value, as the engine compares runs' variations
  assert.strictEqual(run('a').variations, run('d').variations);
  // and below the layout cache, the page's axes over the face's point
  const seen: unknown[] = [];
  const engine = {
    layout(content: { variations?: unknown }[]) {
      seen.push(...content.map((r) => r.variations));
      return { lines: [], width: 0, height: 0 };
    },
    match() {
      throw new Error('unasked');
    },
  } as unknown as FontsLike;
  // one setting a face, as `WebFonts.setting` keeps them
  const point = { family: 'f', variations: { wght: 700, wdth: 80 } };
  const faces = {
    active: true,
    ranged: false,
    setting: () => point,
    primary: (list: string) => list,
    forText: (list: string) => list,
  };
  const laid = fontAxes(engine, faces);
  laid.layout(
    [
      { ...run('a'), family: 'f' },
      { ...run('d'), family: 'f' },
    ],
    {},
    {},
  );
  assert.deepStrictEqual(seen[0], { wght: 300, wdth: 80, UPWD: 100 });
  assert.strictEqual(seen[0], seen[1]);
});

test("a root-relative size is the root's under a monospace parent, which scales only what is relative to it", async () => {
  // WPT's css-fonts/rlh-in-monospace.html: the generic monospace sets a
  // size relative to the parent's smaller (`FIXED_SIZE`), and an `rlh` or
  // an `rem` is no such size
  const { node } = await render(
    '<div style="font-family: monospace; font-size: 1.5em">' +
      '<p id="rlh" style="font-family: sans-serif; font-size: 1rlh">a</p>' +
      '<p id="rem" style="font-family: sans-serif; font-size: 2rem">a</p></div>' +
      '<p id="rlh2" style="font-family: sans-serif; font-size: 1rlh">a</p>' +
      '<p id="rem2" style="font-family: sans-serif; font-size: 2rem">a</p>',
  );
  const size = (id: string) =>
    (boxOf(view(node), id) as unknown as { style: { fontSize: number } }).style
      .fontSize;
  assert.strictEqual(size('rlh'), size('rlh2'));
  assert.strictEqual(size('rem'), size('rem2'));
});

test("a face's font-feature-settings sets its text, under the features the text's style asks for", async () => {
  // CSS Fonts 4, 4.8 and 7.2: the descriptor's features first, and what
  // the element's own style says of a feature over them
  const sheet = parseStylesheet(
    `@font-face { font-family: a; src: url(a.woff); font-feature-settings: "liga" off, "smcp", "salt" 2, "liga" 1 }
     @font-face { font-family: b; src: url(b.woff); font-feature-settings: "liga" off; font-feature-settings: banana }
     @font-face { font-family: c; src: url(c.woff); font-feature-settings: normal }`,
  );
  assert.deepStrictEqual(sheet.fontFaces[0].features, {
    liga: 1,
    smcp: 1,
    salt: 2,
  });
  // a value that is none leaves the one before it
  assert.deepStrictEqual(sheet.fontFaces[1].features, { liga: 0 });
  assert.strictEqual(sheet.fontFaces[2].features, undefined);
  const seen: unknown[] = [];
  const engine = {
    layout(content: { features?: unknown }[]) {
      seen.push(...content.map((r) => r.features));
      return { lines: [], width: 0, height: 0 };
    },
    match() {
      throw new Error('unasked');
    },
  } as unknown as FontsLike;
  const face = sheet.fontFaces[0].features!;
  const laid = fontAxes(engine, {
    active: true,
    ranged: false,
    setting: () => ({ family: 'a', variations: null, features: face }),
    primary: (list: string) => list,
    forText: (list: string) => list,
  });
  const own = Object.freeze({ smcp: 0 });
  laid.layout(
    [
      { text: 'x', family: 'a' },
      { text: 'y', family: 'a', features: own },
      { text: 'z', family: 'a', features: own },
    ],
    {},
    {},
  );
  assert.strictEqual(seen[0], face);
  assert.deepStrictEqual(seen[1], { liga: 1, smcp: 0, salt: 2 });
  // one object for the pair, as the engine compares runs' features
  assert.strictEqual(seen[1], seen[2]);
});

test('letters spaced apart take no optional ligature a face or a variant asks for, and the settings still give one', () => {
  // CSS Fonts 4, 6.12: default < @font-face < font-variant < letter-spacing
  // < font-feature-settings (WPT's font-feature-resolution-001 and -002);
  // the engine turns them off under the features it is handed, so what it
  // is handed has to say so
  const style = (fields: Partial<ComputedStyle>) =>
    ({
      fontVariantNumeric: '',
      fontVariantCaps: '',
      fontVariantLigatures: 'liga=1,clig=1,dlig=1',
      fontVariantPosition: '',
      fontKerning: '',
      fontFeatureSettings: '',
      ...fields,
    }) as ComputedStyle;
  assert.deepStrictEqual(featuresOf(style({})), {
    liga: 1,
    clig: 1,
    dlig: 1,
  });
  assert.deepStrictEqual(featuresOf(style({ letterSpacing: 2 })), {
    liga: 0,
    clig: 0,
    dlig: 0,
  });
  assert.deepStrictEqual(
    featuresOf(style({ letterSpacing: 2, fontFeatureSettings: 'dlig=1' })),
    { liga: 0, clig: 0, dlig: 1 },
  );
  const seen: unknown[] = [];
  const engine = {
    layout(content: { features?: unknown }[]) {
      seen.push(...content.map((r) => r.features));
      return { lines: [], width: 0, height: 0 };
    },
    match() {
      throw new Error('unasked');
    },
  } as unknown as FontsLike;
  const face = Object.freeze({ liga: 1, ss01: 1 });
  const laid = fontAxes(engine, {
    active: true,
    ranged: false,
    setting: () => ({ family: 'a', variations: null, features: face }),
    primary: (list: string) => list,
    forText: (list: string) => list,
  });
  const settings = Object.freeze({ liga: 1 });
  laid.layout(
    [
      { text: 'fi', family: 'a' },
      { text: 'fi', family: 'a', letterSpacing: 2 },
      { text: 'fi', family: 'a', letterSpacing: 2 },
      { text: 'fi', family: 'a', letterSpacing: 2, features: settings },
    ],
    {},
    {},
  );
  assert.strictEqual(seen[0], face);
  assert.deepStrictEqual(seen[1], { liga: 0, ss01: 1 });
  assert.strictEqual(seen[1], seen[2], 'one object a face');
  assert.deepStrictEqual(seen[3], { liga: 1, ss01: 1 });
});

test("a variable face whose rule names no weight is set across its file's weights, and matched as the normal it is", async () => {
  // css-fonts/font-face-weight-default-variable: `font-weight` is `auto`
  // where a rule says none (CSS Fonts 4, 4.3), and text at 100 in such a
  // face was set at 400
  const { variationsOf } = await import('../../src/html/fonts.js');
  const rule = (css: string) =>
    parseStylesheet(`@font-face { font-family: f; src: url(f.ttf); ${css} }`)
      .fontFaces![0];
  const face = (css: string) =>
    ({
      rule: rule(css),
      state: 'ready',
      local: null,
      wght: [100, 1000],
      wdth: null,
      slnt: null,
      ital: false,
    }) as never;
  assert.deepStrictEqual(rule('').weight, [400, 400], 'matched as normal');
  assert.deepStrictEqual(variationsOf(face(''), 100, 100), { wght: 100 });
  assert.deepStrictEqual(variationsOf(face(''), 900, 100), { wght: 900 });
  assert.deepStrictEqual(
    variationsOf(face('font-weight: 400'), 100, 100),
    { wght: 400 },
    'a weight the rule names holds it',
  );
});

test("no bold is made of a face declared at a lighter weight under font-synthesis: none, which holds it at its rule's", async () => {
  // WPT's matching/style-ranges-over-weight-direction: with nothing to make
  // a bold of, the engine was left to move the axis past the rule
  const { variationsOf } = await import('../../src/html/fonts.js');
  const rule = parseStylesheet(
    '@font-face { font-family: f; src: url(f.ttf); font-weight: 500 }',
  ).fontFaces![0];
  const face = {
    rule,
    state: 'ready',
    local: null,
    wght: [100, 1000],
    wdth: null,
    slnt: null,
    ital: false,
  } as never;
  const at = (emboldens: boolean) =>
    variationsOf(face, 700, 100, false, null, emboldens);
  assert.strictEqual(at(true), null, "the engine's to make");
  assert.deepStrictEqual(at(false), { wght: 500 });

  // and the run says so to what sets the face, in a style that asks for none
  const { runFor } = await import('../../src/html/layout/inline.js');
  const { node } = await render(
    '<b id="a">x</b><b id="n" style="font-synthesis: none">x<i id="i">y</i></b>' +
      '<b id="s" style="font-synthesis: style">x</b>' +
      '<b id="w" style="font-synthesis: weight">x</b>',
  );
  const el = view(node);
  const run = (id: string) =>
    runFor('x', (boxOf(el, id) as unknown as { style: ComputedStyle }).style);
  assert.deepStrictEqual(
    ['a', 'n', 'i', 's', 'w'].map((id) => run(id).synthesizesBold),
    [undefined, false, false, false, undefined],
  );
  const asked: unknown[] = [];
  const engine = {
    layout: () => ({ lines: [], width: 0, height: 0 }),
    match: () => ({ metrics: () => ({ ascent: 1, descent: 0 }) }),
  } as unknown as FontsLike;
  const laid = fontAxes(engine, {
    active: true,
    ranged: false,
    setting: (...args) => {
      asked.push(args[5]);
      return null;
    },
    primary: (list: string) => list,
    forText: (list: string) => list,
  });
  laid.layout([run('a'), run('n')], {}, {});
  assert.deepStrictEqual(asked, [true, false]);
});

test("an oblique sets a face's slnt axis at its angle held to the rule, an italic its ital axis, and the rule's font-variation-settings goes over both", async () => {
  // css-fonts/variations/slnt-variable, font-slant-1, ital-variable and
  // font-face-style-*-variable, font-variation-settings-descriptor-*: since
  // the page's own axes reached the engine (#2237), their references
  // slanted and the tests' obliques, which reached no axis, did not
  const { variationsOf } = await import('../../src/html/fonts.js');
  const rule = (css: string) =>
    parseStylesheet(`@font-face { font-family: f; src: url(f.ttf); ${css} }`)
      .fontFaces![0];
  const face = (css: string, axes: { slnt?: boolean; ital?: boolean }) =>
    ({
      rule: rule(css),
      state: 'ready',
      local: null,
      wght: null,
      wdth: null,
      slnt: axes.slnt ? [-20, 20] : null,
      ital: !!axes.ital,
    }) as never;
  const slanted = face('', { slnt: true });
  assert.deepStrictEqual(variationsOf(slanted, 400, 100, 'oblique', 10), {
    slnt: -10,
  });
  assert.deepStrictEqual(
    variationsOf(slanted, 400, 100, 'oblique', null),
    { slnt: -14 },
    'an oblique that says no angle is 14deg',
  );
  assert.deepStrictEqual(
    variationsOf(slanted, 400, 100, 'italic', null),
    { slnt: -14 },
    'and so is an italic, with no ital axis',
  );
  assert.strictEqual(variationsOf(slanted, 400, 100, 'normal', null), null);
  assert.deepStrictEqual(
    variationsOf(face('', { slnt: true, ital: true }), 400, 100, 'oblique', 10),
    { slnt: -10, ital: 0 },
    'an oblique is no italic, in a file with both axes',
  );
  assert.deepStrictEqual(
    variationsOf(
      face('font-style: oblique 5deg 10deg', { slnt: true }),
      400,
      100,
      'normal',
      null,
    ),
    { slnt: -5 },
    "an upright on an oblique face is the angle of its rule's nearest 0deg",
  );
  assert.strictEqual(
    variationsOf(
      face('font-style: oblique -5deg 10deg', { slnt: true }),
      400,
      100,
      'normal',
      null,
    ),
    null,
    'and its own where the rule holds 0deg',
  );
  assert.deepStrictEqual(
    variationsOf(
      face('font-style: oblique 0deg 10deg', { slnt: true }),
      400,
      100,
      'italic',
      null,
    ),
    { slnt: -10 },
    "held to the rule's range",
  );
  assert.deepStrictEqual(
    variationsOf(
      face('font-style: oblique -15deg 15deg', { slnt: true }),
      400,
      100,
      'oblique',
      -14,
    ),
    { slnt: 14 },
    'a backslant',
  );
  assert.deepStrictEqual(
    variationsOf(
      face('font-style: italic', { slnt: true, ital: true }),
      400,
      100,
      'italic',
      null,
    ),
    { ital: 1 },
  );
  assert.deepStrictEqual(
    variationsOf(
      face("font-variation-settings: 'slnt' -20, 'wght' 600", { slnt: true }),
      400,
      100,
      'oblique',
      5,
    ),
    { slnt: -20, wght: 600 },
    "the rule's own point over the style's",
  );
  assert.strictEqual(
    variationsOf(face('', { slnt: true }), 400, 100, 'oblique', 3),
    variationsOf(face('', { slnt: true }), 400, 100, 'oblique', 3),
    'one object a point',
  );
});

test('font-optical-sizing: none is handed to the text engine with the run, which then sets no opsz from the size', async () => {
  // css-fonts/variations/variable-opsz: since #2237 handed a page's axes to
  // the engine, the reference's `'opsz' 12` reached it and the test's
  // `font-optical-sizing: none` did not
  const { node } = await render(
    '<div style="font-optical-sizing: none"><p id="a">a</p>' +
      '<p id="b" style="font-optical-sizing: auto">b</p></div><p id="c">c</p>',
  );
  const el = view(node);
  const style = (id: string) =>
    (boxOf(el, id) as unknown as { style: ComputedStyle }).style;
  assert.strictEqual(runFor('x', style('a')).opticalSizing, 'none');
  assert.strictEqual(runFor('x', style('b')).opticalSizing, undefined);
  assert.strictEqual(runFor('x', style('c')).opticalSizing, undefined);
});

metric(
  'a face only a drawing’s text is set in is asked for, as one an element’s text is set in',
  async () => {
    // a drawing's text holds no computed style, so the families its rules
    // name are wanted as they are mapped (`WebFonts.want`)
    const asked: string[] = [];
    await renderX11(
      h(Html, {
        source:
          '<style>@font-face{font-family:OnlyDrawn;src:url(drawn.woff)}' +
          '@font-face{font-family:Unused;src:url(unused.woff)}' +
          'text{font-family:OnlyDrawn}</style>' +
          '<p>text</p><svg width="40" height="40"><text y="20">x</text></svg>',
        partial: false,
        baseUrl: 'https://example.test/',
        onResource: (request: { kind: string; url: string }) => {
          if (request.kind === 'font') asked.push(request.url);
          return null;
        },
      } as never),
      { width: 200, height: 100, fonts: FONTS! },
    );
    for (let i = 0; i < 10 && !asked.length; i++) {
      await act(() => new Promise((r) => setTimeout(r, 20)));
    }
    assert.deepStrictEqual(asked, ['https://example.test/drawn.woff']);
  },
);

metric(
  'a letter whose capital is more characters is a synthesized small capital written out as those, each spaced as a letter',
  async () => {
    // WPT's css-fonts/small-caps-letter-spacing-001 and -002: the letter was
    // left lower-case at full size, as no offset of the text could move
    const at = async (text: string, last: number) => {
      const { node } = await render(
        '<style>p { font: 20px sans-serif; letter-spacing: 10px;' +
          ' font-variant: small-caps; margin: 0 }' +
          ' b { display: inline-block; width: 5px }</style>' +
          `<p id="float" style="float: left">${text}</p>` +
          `<p style="clear: both">${text}<b id="after"></b></p>` +
          `<p id="narrow" style="width: 150px">${text} ${text}</p>`,
        300,
      );
      const out = {
        width: boxOf(view(node), 'float').width,
        after: boxOf(view(node), 'after').x,
        height: boxOf(view(node), 'narrow').height,
        // where the caret is drawn before the word's last letter
        caret: view(node).textCaretRect(last)!.x,
      };
      cleanup();
      return out;
    };
    assert.deepStrictEqual(await at('Straße', 5), await at('Strasse', 6));
    assert.deepStrictEqual(await at('Oﬃce', 3), await at('Office', 5));
  },
);

// What a page draws while its face is held: how many pixels of the first line
// are not the page's white, before the face comes and after `come`.
async function inkAround(
  t: TestContext,
  css: string,
  family: string,
  come: (held: (bytes: Uint8Array | null) => void) => void | Promise<void>,
) {
  holdClock(t, fontClock);
  let answer!: (bytes: Uint8Array | null) => void;
  const { result } = await render(
    `<style>@font-face { font-family: Icons; src: url(icons.ttf); ${css} }` +
      `body { margin: 0; background: white; color: black }</style>` +
      `<div style="font: 20px ${family}">chevron_right</div>`,
    400,
    {
      onResource: ({ kind }: { kind: string }) =>
        kind === 'font'
          ? new Promise((resolve) => {
              answer = (bytes) =>
                resolve(bytes ? { kind: 'font', bytes } : null);
            })
          : null,
    },
  );
  const ink = async () => {
    await act();
    await act();
    const data = await pixelsIn(result.ctx, {
      x: 0,
      y: 0,
      width: 400,
      height: 40,
    });
    let count = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] < 128) count += 1;
    return count;
  };
  const before = await ink();
  await come((bytes) => answer(bytes));
  return { before, after: await ink() };
}

const iconsFile = () => new Uint8Array(readFileSync(FONTS!.monospace));

metric(
  'text waiting on a face in its block period draws nothing until the face comes',
  async (t) => {
    // a page's icon font: the words are its ligatures, and `block` is how it
    // keeps them off the screen (CSS Fonts 4, 4.9.1). `auto` is the same
    for (const css of [
      'font-display: block',
      'font-display: auto',
      'font-weight: 400',
    ]) {
      const { before, after } = await inkAround(t, css, 'Icons', (answer) =>
        answer(iconsFile()),
      );
      assert.strictEqual(before, 0, `${css}: held`);
      assert.ok(after > 50, `${css}: in, ${after}`);
      await cleanup();
    }
  },
);

metric(
  'text waiting on a swap face, or with a family ahead of it, is drawn at once',
  async (t) => {
    for (const [css, family] of [
      ['font-display: swap', 'Icons'],
      ['font-display: block', 'sans-serif, Icons'],
    ]) {
      const { before } = await inkAround(t, css, family, () => {});
      assert.ok(before > 50, `${css} ${family}: ${before}`);
      await cleanup();
    }
  },
);

metric(
  'a block period that runs out, or a face that fails, has the text drawn in the next family',
  async (t) => {
    const failed = await inkAround(
      t,
      'font-display: block',
      'Icons',
      (answer) => answer(null),
    );
    assert.strictEqual(failed.before, 0);
    assert.ok(failed.after > 50, `failed: ${failed.after}`);
    await cleanup();
    for (const [css, ms] of [
      ['font-display: block', 3000],
      ['font-display: fallback', 100],
    ] as const) {
      const clock = holdClock(t, fontClock);
      const { result } = await render(
        `<style>@font-face { font-family: Icons; src: url(icons.ttf); ${css} }` +
          'body { margin: 0; background: white; color: black }</style>' +
          '<div style="font: 20px Icons">chevron_right</div>',
        400,
        {
          onResource: ({ kind }: { kind: string }) =>
            kind === 'font' ? new Promise(() => {}) : null,
        },
      );
      const ink = async () => {
        await act();
        await act();
        const data = await pixelsIn(result.ctx, {
          x: 0,
          y: 0,
          width: 400,
          height: 40,
        });
        let count = 0;
        for (let i = 0; i < data.length; i += 4) if (data[i] < 128) count += 1;
        return count;
      };
      assert.strictEqual(await ink(), 0, `${css}: held`);
      // a held frame is 16ms: short of the period, then past it
      clock.pass(ms - 40);
      await clock.frame();
      assert.strictEqual(await ink(), 0, `${css}: still held`);
      clock.pass(20);
      await clock.frame();
      assert.ok((await ink()) > 50, `${css}: over`);
      await cleanup();
    }
  },
);

metric(
  'text waits for its own face in the next family, and not in another face of its family',
  async (t) => {
    // which file each face is, told apart by the widths they give a word
    const regular = new Uint8Array(
      readFileSync('node_modules/katex/dist/fonts/KaTeX_Main-Regular.ttf'),
    );
    const bold = new Uint8Array(readFileSync(FONTS!.monospace));
    for (const [display, late, came, own] of [
      ['swap', 0, bold, 'bold'],
      ['block', 0, bold, 'bold'],
      // one that fails is no face of the family, and the next best sets it
      ['swap', 0, null, 'regular'],
      // and one that comes after its swap period leaves the text where it is
      ['fallback', 4000, bold, 'next'],
    ] as const) {
      const clock = holdClock(t, fontClock);
      let answer!: (bytes: Uint8Array | null) => void;
      const word = 'milliwatts';
      const { node } = await render(
        '<style>' +
          `@font-face { font-family: F; src: url(r.ttf); font-weight: 400; font-display: ${display} }` +
          `@font-face { font-family: F; src: url(b.ttf); font-weight: 700; font-display: ${display} }` +
          '@font-face { font-family: B; src: url(all.ttf) }' +
          'span { font: 20px F, sans-serif } .b { font-weight: 700 }</style>' +
          `<p><span id="r">${word}</span></p>` +
          `<p><span id="b" class="b">${word}</span></p>` +
          `<p><span id="own" class="b" style="font-family: B">${word}</span></p>` +
          `<p><span id="next" class="b" style="font-family: sans-serif">${word}</span></p>`,
        400,
        {
          onResource: ({ kind, url }: { kind: string; url: string }) => {
            if (kind !== 'font') return null;
            if (url !== 'b.ttf') {
              return { kind: 'font', bytes: url === 'r.ttf' ? regular : bold };
            }
            return new Promise((resolve) => {
              answer = (bytes) =>
                resolve(bytes ? { kind: 'font', bytes } : null);
            });
          },
        },
      );
      const widths = () => {
        const el = view(node);
        const w = (id: string) =>
          el.elementRect(findById(el.document, id)!)!.width;
        return {
          regular: w('r'),
          text: w('b'),
          bold: w('own'),
          next: w('next'),
        };
      };
      await act();
      await act();
      const held = widths();
      const what = `${display}, ${late}ms, then the ${own}`;
      assert.notStrictEqual(held.regular, held.next, `${what}: told apart`);
      assert.notStrictEqual(held.bold, held.next, `${what}: told apart`);
      assert.strictEqual(held.text, held.next, `${what}: held`);
      clock.pass(late);
      answer(came);
      await waitFor(() => {
        const now = widths();
        assert.strictEqual(now.text, now[own], what);
      });
      assert.strictEqual(widths().regular, held.regular, `${what}: regular`);
      await cleanup();
    }
  },
);

metric(
  "a face's block period hides the text that waits for it, and none of its family's other text",
  async (t) => {
    const file = new Uint8Array(readFileSync(FONTS!.monospace));
    const clock = holdClock(t, fontClock);
    const { result } = await render(
      '<style>@font-face { font-family: F; src: url(r.ttf); font-weight: 400 }' +
        '@font-face { font-family: F; src: url(b.ttf); font-weight: 700 }' +
        'body { margin: 0; background: white; color: black }' +
        'div { font: 20px F; height: 40px }</style>' +
        '<div>regular</div><div style="font-weight: 700">bold</div>',
      400,
      {
        onResource: ({ kind, url }: { kind: string; url: string }) =>
          kind !== 'font'
            ? null
            : url === 'r.ttf'
              ? { kind: 'font', bytes: file }
              : new Promise(() => {}),
      },
    );
    const ink = async (y: number) => {
      const data = await pixelsIn(result.ctx, {
        x: 0,
        y,
        width: 400,
        height: 40,
      });
      let count = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] < 128) count += 1;
      return count;
    };
    await act();
    await act();
    assert.ok((await ink(0)) > 50, 'the regular is drawn');
    assert.strictEqual(await ink(40), 0, 'the bold is hidden');
    clock.pass(3000);
    await clock.frame();
    await act();
    assert.ok((await ink(40)) > 50, 'and is drawn once its period is over');
  },
);

metric(
  'of two oblique faces the nearer angle sets the text, whichever came first',
  async () => {
    const files: Record<string, Uint8Array> = {
      'near.ttf': new Uint8Array(
        readFileSync('node_modules/katex/dist/fonts/KaTeX_Main-Regular.ttf'),
      ),
      'far.ttf': new Uint8Array(readFileSync(FONTS!.monospace)),
    };
    for (const first of ['near', 'far']) {
      const held = new Map<string, () => void>();
      const { node } = await render(
        '<style>' +
          `@font-face { font-family: O; src: url(near.ttf#${first}); font-style: oblique 20deg }` +
          `@font-face { font-family: O; src: url(far.ttf#${first}); font-style: oblique 30deg 60deg }` +
          `@font-face { font-family: N; src: url(near.ttf) }` +
          'span { font: 20px O } #n { font-family: N }</style>' +
          '<p><span id="a" style="font-style: oblique 20deg">milliwatts</span>' +
          '<p><span id="b" style="font-style: oblique 40deg">milliwatts</span>' +
          '<p><span id="n">milliwatts</span>',
        400,
        {
          onResource: ({ kind, url }: { kind: string; url: string }) => {
            if (kind !== 'font') return null;
            const [name, hold] = url.split('#');
            const answer = { kind: 'font', bytes: files[name] };
            if (!hold) return answer;
            return new Promise((resolve) => {
              held.set(name, () => resolve(answer));
            });
          },
        },
      );
      const width = (id: string) => {
        const el = view(node);
        return el.elementRect(findById(el.document, id)!)!.width;
      };
      await waitFor(() => assert.strictEqual(held.size, 2, 'both asked for'));
      const second = first === 'near' ? 'far' : 'near';
      for (const name of [first, second]) {
        await act(() => held.get(`${name}.ttf`)!());
        await act();
      }
      await waitFor(() =>
        assert.strictEqual(width('a'), width('n'), `${first} first: 20deg`),
      );
      assert.notStrictEqual(width('b'), width('n'), `${first} first: 40deg`);
      await cleanup();
    }
  },
);

test('an oblique goes to a steeper face before one of no angle its way', () => {
  const face = (style: string) => ({
    rule: {
      weight: [400, 400],
      stretch: null,
      style: 'italic',
      oblique: true,
      written: { style },
    } as unknown as FontFaceRule,
  });
  for (const [angle, near, far] of [
    [10, 'oblique 40deg 50deg', 'oblique 0deg'],
    [-10, 'oblique -50deg -40deg', 'oblique 0deg 10deg'],
    [10, 'oblique 5deg', 'oblique 15deg 20deg'],
    [20, 'oblique 10deg', 'oblique 0deg'],
    [20, 'oblique 0deg', 'oblique -20deg'],
  ] as const) {
    const [a, b] = [face(near), face(far)];
    for (const faces of [
      [a, b],
      [b, a],
    ]) {
      const best = bestFace(faces, 400, 'oblique', 100, angle);
      assert.strictEqual(best, a, `${angle}deg: ${near} over ${far}`);
    }
  }
});
