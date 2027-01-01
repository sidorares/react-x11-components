// <Html> — lengths, units, colours, calc() and its kin, custom properties.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import type { Box } from '../../src/html/layout/boxes.js';
import { setFlagsFromString } from 'node:v8';
import {
  act,
  cleanup,
  pixelAt,
  renderX11,
  screen,
  waitFor,
} from 'react-x11/test';
import type { DrawnNode } from 'react-x11';
import { Html } from '../../src/index.js';
import { createElement, removeNode } from '../../src/html/dom.js';
import {
  inkColor,
  isTransparent,
  parseColor,
  parseLength,
  parseNumber,
  resolve,
  resolveOrNull,
  splitCommas,
  splitValue,
  trimValue,
} from '../../src/html/css/values.js';
import {
  parseDeclarations,
  parseStylesheet,
  supportsCondition,
} from '../../src/html/css/parse.js';
import { shapeFont, shapeValue } from '../../src/html/css/shapes.js';
import {
  OUTLINE_INSET,
  fontQuery,
  sameValue,
} from '../../src/html/css/style.js';
import { parseContent } from '../../src/html/css/content.js';
import { Cascade } from '../../src/html/css/cascade.js';
import { parseShapeFunction } from '../../src/html/css/shape-function.js';
import { parseAngle } from '../../src/html/css/transform.js';
import {
  LARGEST,
  parseMath,
  parseMathFactor,
  parseMathNumberWith,
} from '../../src/html/css/calc.js';
import {
  composeShorthand,
  expandShorthand,
  specifiedValue,
} from '../../src/html/css/specified.js';
import { interpolateField } from '../../src/html/css/interpolate.js';
import {
  SHORTHAND_NAMES,
  comesFromBox,
  cssomColor,
  cssomStyle,
} from '../../src/html/computed.js';
import { colorFormText } from '../../src/html/css/color.js';
import type { ComputedStyle, RootLook } from '../../src/html/css/style.js';
import { resolveIdentFunctions, substitute } from '../../src/html/css/vars.js';
import {
  CALC_SIZE_BOXES,
  CALC_SIZE_DOCUMENT,
  CALC_SIZE_READS,
} from './calc-sizes.js';
import {
  COMPUTED_PLACED,
  COMPUTED_PLACED_DOCUMENT,
  COMPUTED_READS,
  COMPUTED_READS_DOCUMENT,
} from './computed-reads.js';
import {
  FONTS,
  boxOf,
  drawnText,
  findById,
  h,
  metric,
  render,
  render2x,
  renderScrolled,
  renderWithBytes,
  treeOf,
  view,
} from './harness.js';

afterEach(cleanup);

test('lengths resolve the units a computed style can, and keep the ones it cannot', () => {
  const ctx = { em: 20, rem: 16, vw: 1000, vh: 500, scale: 1 };
  assert.strictEqual(parseLength('10px', ctx), 10);
  assert.strictEqual(parseLength('2em', ctx), 40);
  assert.strictEqual(parseLength('2rem', ctx), 32);
  assert.strictEqual(parseLength('12pt', ctx), 16);
  assert.strictEqual(parseLength('10vw', ctx), 100);
  assert.deepStrictEqual(parseLength('50%', ctx), { pct: 50 });
  assert.strictEqual(parseLength('auto', ctx), 'auto');
  // a bare number is not a length, which is what keeps `line-height: 1.5`
  // from being read as 1.5 pixels
  assert.strictEqual(parseLength('1.5', ctx), null);
});

test('vi and vb are the element’s own inline and block axes: the width and the height across, the other way round in a vertical writing mode', async () => {
  // CSS Values 4, 6.1.2
  const across = { em: 16, rem: 16, vw: 1000, vh: 500, scale: 1 };
  assert.strictEqual(parseLength('10vi', across), 100);
  assert.strictEqual(parseLength('10vb', across), 50);
  const down = { ...across, vertical: () => true };
  assert.strictEqual(parseLength('10vi', down), 50);
  assert.strictEqual(parseLength('10vb', down), 100);
  assert.strictEqual(parseLength('10svb', down), 100);
  assert.strictEqual(parseLength('10vw', down), 100, 'a vw is the width');
  // and in a style, by the element's computed writing mode
  const { node } = await render(
    '<div id="v" style="writing-mode: vertical-rl; margin-block-start: 10vb;' +
      ' margin-inline-start: 10vi">x</div>',
  );
  const style = (boxOf(view(node), 'v') as unknown as { style: ComputedStyle })
    .style;
  const width = view(node).abs.width;
  assert.ok(width > 0);
  assert.ok(
    Math.abs((style.marginRight as number) - width / 10) < 0.5,
    'block: width',
  );
});

test('at a display scale of 2 the absolute units are two device pixels each', () => {
  // `em`, `rem` and the viewport arrive device already (react-x11's
  // docs/scale.md), so only the CSS-pixel units carry the factor.
  const ctx = { em: 40, rem: 32, vw: 2000, vh: 1000, scale: 2 };
  assert.strictEqual(parseLength('10px', ctx), 20);
  assert.strictEqual(parseLength('12pt', ctx), 32);
  assert.strictEqual(parseLength('1in', ctx), 192);
  assert.strictEqual(parseLength('2em', ctx), 80);
  assert.strictEqual(parseLength('2rem', ctx), 64);
  assert.strictEqual(parseLength('10vw', ctx), 200);
  assert.strictEqual(parseLength('600', ctx, true), 1200);
  assert.deepStrictEqual(parseLength('50%', ctx), { pct: 50 });
});

test('splitValue keeps functions and quotes whole', () => {
  assert.deepStrictEqual(splitValue('1px solid rgb(1, 2, 3)'), [
    '1px',
    'solid',
    'rgb(1, 2, 3)',
  ]);
  assert.deepStrictEqual(splitValue('url(a b.png) no-repeat'), [
    'url(a b.png)',
    'no-repeat',
  ]);
  // a function ends its part, as a minified sheet has it: the next one may
  // follow its `)` with no space, a comma or a slash may not be split off
  assert.deepStrictEqual(splitValue('calc(100% - 7px)0'), [
    'calc(100% - 7px)',
    '0',
  ]);
  assert.deepStrictEqual(splitValue('translate(1px,0)rotate(f(2))x'), [
    'translate(1px,0)',
    'rotate(f(2))',
    'x',
  ]);
  assert.deepStrictEqual(splitValue('rgb(1 2 3),red calc(1px)/2'), [
    'rgb(1 2 3),red',
    'calc(1px)/2',
  ]);
  assert.deepStrictEqual(splitValue('"a)b"c'), ['"a)b"c']);
});

test('transparency is answered without parsing a colour', () => {
  assert.ok(isTransparent('transparent'));
  assert.ok(isTransparent(null));
  assert.ok(isTransparent('rgba(0,0,0,0)'));
  assert.ok(!isTransparent('#fff'));
  assert.ok(!isTransparent('rgba(0,0,0,0.5)'));
});

metric('a malformed colour does not reach paint', async () => {
  const { result } = await render(
    '<style>p{color:rgb(foo)} div{margin:0;color:rgb(0, 128, 0</style>' +
      '<p>ignored</p><div>green</div>',
  );
  // drawn at all is most of the assertion: it threw from paint before
  await waitFor(async () => {
    const ctx = result.ctx;
    let green = 0;
    for (let x = 8; x < 60; x += 1) {
      for (let y = 30; y < 90; y += 2) {
        const [r, g, b] = await pixelAt(ctx, x, y);
        if (g > 90 && r < 60 && b < 60) green += 1;
      }
    }
    assert.ok(green > 0, 'the unclosed rgb( drew its text green');
  });
});

metric(
  'a hex colour of five or seven digits is none, and does not throw from paint',
  async () => {
    const { el } = await renderWithBytes(
      '<p id="p" style="color:#ff000">five</p>' +
        '<div id="d" style="color:#00f;color:#ff00000;background:#ff00000">seven</div>' +
        '<div id="e" style="color:#0f08;background:#00ff0080">four, eight</div>',
      {},
    );
    // drawn at all is most of the assertion: both threw from paint before
    const style = (id: string) =>
      (boxOf(el, id) as unknown as { style: Record<string, unknown> }).style;
    assert.notStrictEqual(style('p').color, '#ff000');
    assert.strictEqual(style('d').color, '#00f');
    assert.strictEqual(style('d').backgroundColor, null);
    assert.strictEqual(style('e').color, '#0f08');
    assert.strictEqual(style('e').backgroundColor, '#00ff0080');
  },
);

metric(
  "rex, rcap, rch and ric are the root element's font's, whatever font the element is in",
  async () => {
    // CSS Values 4, 6.1.2: the root font-relative units, each what its
    // counterpart is in the root element's font. None of the four was a
    // unit here, so a declaration in one was dropped
    // (css-fonts/rex-in-monospace.html and its three kin)
    const pairs = ['ex', 'cap', 'ch', 'ic'];
    const { node } = await render(
      '<style>html{font:20px monospace}body{margin:0}' +
        '.other{font:40px sans-serif}div[id]{height:4px}</style>' +
        pairs
          .map(
            (unit) =>
              // in the root's font, by its own unit
              `<div id="${unit}" style="width:10${unit}"></div>` +
              // and in another font, by the root's unit and by its own
              `<div class="other"><div id="r${unit}" style="width:10r${unit}">` +
              `</div><div id="o${unit}" style="width:10${unit}"></div></div>`,
          )
          .join(''),
    );
    const el = view(node);
    const widthOf = (id: string) => boxOf(el, id).width;
    for (const unit of pairs) {
      assert.ok(widthOf(unit) > 0, unit);
      assert.strictEqual(widthOf(`r${unit}`), widthOf(unit), `r${unit}`);
      assert.notStrictEqual(widthOf(`r${unit}`), widthOf(`o${unit}`), unit);
    }
  },
);

metric(
  "rch and rcap move with the root's face, under a body whose own font keeps its style",
  async () => {
    // CSS Values 4, 6.1.2. What a change of the root's font was asked about
    // was its size alone, which a `rem` reads: another family left every
    // length in the root's face's units as the face before had it, under a
    // `<body>` of a font of its own, which nothing else restyles (WPT's
    // css-values/rex-invalidation and its kin)
    const { node } = await render(
      '<!doctype html><html id="r" style="font:20px monospace">' +
        '<body style="margin:0;font:16px sans-serif">' +
        '<div id="ch" style="width:10rch;height:4px"></div>' +
        '<div id="cap" style="width:10rcap;height:4px"></div>' +
        '<div id="mono" style="font:20px monospace;width:10ch;height:4px"></div>' +
        '<div id="sans" style="font:20px sans-serif;width:10ch;height:4px"></div>' +
        '<div id="sanscap" style="font:20px sans-serif;width:10cap;height:4px"></div>',
    );
    const el = view(node);
    const width = (id: string) => boxOf(el, id).width;
    assert.ok(width('mono') !== width('sans'), 'the two faces differ');
    assert.strictEqual(width('ch'), width('mono'));
    const root = findById(el.document, 'r')!;
    root.attribs.style = 'font:20px sans-serif';
    await act(() =>
      el.touchDocument([
        { type: 'attributes', target: root, attributeName: 'style' },
      ]),
    );
    assert.strictEqual(width('ch'), width('sans'), "the root's new face");
    assert.strictEqual(width('cap'), width('sanscap'), 'rcap as well');
    // and its size, as before
    root.attribs.style = 'font:30px sans-serif';
    await act(() =>
      el.touchDocument([
        { type: 'attributes', target: root, attributeName: 'style' },
      ]),
    );
    assert.ok(Math.abs(width('ch') - width('sans') * 1.5) < 0.5);
  },
);

metric("ex is the font's x-height, or half an em", async () => {
  const { node } = await render(
    '<div id="d" style="width:10ex;height:10px;font-size:20px"></div>',
  );
  const el = view(node);
  const fonts = (
    el as unknown as {
      app: {
        fonts: {
          match(
            f: string,
            s: object,
          ): { metrics(size: number): { xHeight?: number | null } };
        };
      };
    }
  ).app.fonts;
  // DejaVu Sans, which the Linux runs find, has an OS/2 table too old to
  // state an x-height, and the engine answers NaN; an ex is half an em then
  const stated = fonts.match('sans-serif', { size: 20 }).metrics(20).xHeight;
  const x = typeof stated === 'number' && stated > 0 ? stated : 10;
  assert.ok(Math.abs(boxOf(el, 'd').width - 10 * x) < 0.01);
});

metric('a ch is the advance of the font\'s "0"', async () => {
  // CSS Values 4, 6.1.1. It was half an em, which is a monospace font's
  // "0" short by a sixth: Tailwind's `max-w-prose` is 65ch, and a `20ch`
  // column of code held seventeen characters
  const { node } = await render(
    '<style>body{margin:0} div{font:20px monospace}</style>' +
      '<div id="a" style="width:10ch;height:10px"></div>' +
      '<div><span id="b" style="display:inline-block">0000000000</span></div>',
  );
  const el = view(node);
  const b = boxOf(el, 'b').width;
  assert.ok(b > 100, `ten zeros are wider than ten half ems: ${b}`);
  // the zeros laid out are rounded up to a 64th, as a browser rounds an
  // element's text on a line, and a length is not: Chrome's 10ch at 20px
  // Menlo is 120.40625, its ten zeros 120.421875
  assert.ok(
    Math.abs(boxOf(el, 'a').width - b) <= 1 / 64 + 1e-9,
    `ten of a ch are ten zeros: ${boxOf(el, 'a').width}, ${b}`,
  );
});

metric(
  'an ic is the advance of the font\'s "水", and an em down a vertical line',
  async () => {
    // CSS Values 4, 6.1.1: it was no unit, and `calc(120px + 4ic)` was no
    // width, so WPT's text-overflow-string-011 was a box the page wide
    const { node } = await render(
      '<style>body{margin:0} div{font:20px monospace}</style>' +
        '<div id="a" style="width:calc(10px + 4ic);height:10px"></div>' +
        '<div><span id="b" style="display:inline-block">水水水水</span></div>' +
        '<div id="c" style="writing-mode:vertical-rl;height:3ic;width:10px">' +
        '</div>',
    );
    const el = view(node);
    const b = boxOf(el, 'b').width;
    assert.ok(
      Math.abs(boxOf(el, 'a').width - 10 - b) <= 1 / 64 + 1e-9,
      `four of an ic are four ideographs: ${boxOf(el, 'a').width}, ${b}`,
    );
    assert.strictEqual(boxOf(el, 'c').height, 60, 'an em down the line');
  },
);

metric("a cap is the height of the font's capitals", async () => {
  // CSS Values 4, 6.1.1; WPT cap-unit-001: it was no unit
  const { node, result } = await render(
    '<style>body{margin:0} div{font:20px sans-serif}</style>' +
      '<div id="a" style="width:10cap;height:1cap"></div>' +
      '<div id="b" style="width:calc(10px + 2cap)"></div>' +
      '<div style="font:40px monospace"><p id="c" style="font-size:2cap;' +
      'margin:0;width:1em"></p></div>' +
      '<div id="d" style="font-family:monospace;width:10cap"></div>',
  );
  const el = view(node);
  const capOf = (family: string, size: number) =>
    (
      result.app.fonts as unknown as {
        match(
          family: string,
          o: object,
        ): { metrics(size: number): { capHeight: number } };
      }
    )
      .match(family, { size, weight: 400, style: 'normal' })
      .metrics(size).capHeight;
  const near = (got: number, want: number) =>
    assert.ok(Math.abs(got - want) <= 1 / 64 + 1e-9, `${got}, ${want}`);
  const cap = capOf('sans-serif', 20);
  assert.ok(cap > 10 && cap < 18, 'a face with capitals');
  near(boxOf(el, 'a').width, 10 * cap);
  near(boxOf(el, 'a').height, cap);
  near(boxOf(el, 'b').width, 10 + 2 * cap);
  // of the font it inherits, in a font size
  near(boxOf(el, 'c').width, 2 * capOf('monospace', 40));
  near(boxOf(el, 'd').width, 10 * capOf('monospace', 20));
});

test('a ch or an ic of a glyph with no advance is nothing, and half an em or an em where there is none', () => {
  // CSS Values 4, 6.1.1; WPT ch-unit-016, ch-unit-018 and ic-unit-013: a
  // font's own zero-wide "0" read as a font with no "0"
  const sheet = parseStylesheet(
    'p { width: calc(100px + 5ch); height: calc(10px + 2ic) }',
    0,
  );
  const of = (advance: number | null) => {
    const look = {
      color: '#000000',
      fontFamily: 'sans-serif',
      fontSize: 20,
      monoFamily: 'monospace',
      linkColor: '#0000ee',
      borderColor: '#808080',
      mutedColor: '#666666',
      background: '#ffffff',
      colorScheme: 'light',
      surface: '#ffffff',
    } as RootLook;
    const cascade = new Cascade(
      [sheet],
      look,
      800,
      600,
      1,
      null,
      () => advance,
    );
    const p = createElement('p', {}, []);
    const { width, height } = cascade.styleFor(p, cascade.initial, false);
    return [width, height];
  };
  assert.deepStrictEqual(of(0), [100, 10]);
  assert.deepStrictEqual(of(7), [135, 24]);
  assert.deepStrictEqual(of(null), [150, 50]);
});

test('a ch of a font with no "0" is half an em, though what the font draws for it has no advance', async () => {
  // an icon font's: the engine sets a fallback face's "0", or the first
  // face's box for a glyph nobody has, which may be nothing wide
  const result = await renderX11(h('box'), {
    width: 400,
    height: 60,
    ...(FONTS ? { fonts: FONTS } : { backend: 'mock' as const }),
  });
  const fonts = result.app.fonts as unknown as {
    layout(runs: { text: string }[], ...rest: unknown[]): { width: number };
    match(...args: unknown[]): object;
  };
  const { layout, match } = fonts;
  let has = false;
  fonts.layout = (runs, ...rest) => {
    const laid = layout.call(fonts, runs, ...rest);
    return runs.length === 1 && /^[0水]$/.test(runs[0].text)
      ? Object.create(laid, { width: { value: 0 } })
      : laid;
  };
  fonts.match = (...args) =>
    Object.create(match.apply(fonts, args), {
      hasGlyph: { value: () => has },
    });
  const widths = async () => {
    await result.rerender(
      h(Html, {
        key: String(has),
        source:
          '<style>body{margin:0}div{font:20px sans-serif}</style>' +
          '<div id="a" style="width:10ch"></div><div id="b" style="width:10ic"></div>',
        partial: false,
        'data-testname': 'doc',
      }),
    );
    await act();
    const el = view(screen.getByTestName('doc') as DrawnNode);
    return [boxOf(el, 'a').width, boxOf(el, 'b').width];
  };
  assert.deepStrictEqual(await widths(), [100, 200]);
  has = true;
  assert.deepStrictEqual(await widths(), [0, 0]);
});

test('a negative size is no size, and the declaration goes', async () => {
  // CSS 2.1 10.2, 10.4, 10.5, 10.7: -1px was taken as a maximum height
  const { node } = await render(
    '<div id="a" style="height:40px;max-height:-1px"></div>' +
      '<div id="b" style="width:30px;width:-10px;min-height:-5px;height:20px"></div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'a').height, 40);
  const b = boxOf(el, 'b');
  assert.deepStrictEqual([b.width, b.height], [30, 20]);
});

test("display's two words are the one keyword that says the same", async () => {
  // CSS Display 3, 2.1: an outer display and an inner one in either order.
  // pdf.js's toolbar is `inline flex` throughout, and each group in it was
  // a block under the one before
  const words = [
    ['inline flex', 'inline-flex'],
    ['flex inline', 'inline-flex'],
    ['block flex', 'flex'],
    ['inline grid', 'inline-grid'],
    ['block grid', 'grid'],
    ['inline flow-root', 'inline-block'],
    ['block flow-root', 'flow-root'],
    ['inline flow', 'inline'],
    ['flow', 'block'],
    ['block flow', 'block'],
    ['inline table', 'inline-table'],
    ['block table', 'table'],
    ['flow list-item', 'list-item'],
    ['block flow list-item', 'list-item'],
    ['INLINE  FLEX', 'inline-flex'],
  ];
  // and two that are not one go, leaving what came before
  const refused = ['flex grid', 'inline block', 'flow flow', 'none flex'];
  const { node } = await render(
    '<div id="row"><i id="a" style="width:10px;height:6px;display:inline flex">' +
      '</i><i id="b" style="width:10px;height:6px;display:inline flex"></i></div>' +
      words
        .map(([w], i) => `<div id="w${i}" style="display:${w}"></div>`)
        .join('') +
      refused
        .map((w, i) => `<div id="r${i}" style="display:${w}"></div>`)
        .join(''),
  );
  const el = view(node);
  const display = (id: string) =>
    el.computedStyle(findById(el.document, id)!)!.display;
  assert.strictEqual(
    boxOf(el, 'b').y,
    boxOf(el, 'a').y,
    'two inline flex boxes stand on one line',
  );
  assert.ok(boxOf(el, 'b').x >= boxOf(el, 'a').x + 10);
  words.forEach(([written, one], i) => {
    assert.strictEqual(display(`w${i}`), one, written);
  });
  refused.forEach((written, i) => {
    assert.strictEqual(display(`r${i}`), 'block', written);
  });
});

test('display: flow-root list-item is a list item that makes a formatting context of its own', async () => {
  // CSS Display 3, 2.3: a list item's inner display may be `flow-root`.
  // The value was dropped whole, so a `<span>` given it stayed an inline
  // box with no marker (display-flow-root-list-item-001.html)
  const { node } = await render(
    '<style>body{margin:0 0 0 100px;font:16px/20px sans-serif}' +
      '.li{display:flow-root list-item}' +
      '.f{float:left;width:20px;height:40px}</style>' +
      // its children's margins stay inside it
      '<div id="a" style="overflow:hidden"><span id="margins" class="li" style="margin:20px 0">' +
      '<div style="margin:20px 0">x</div></span></div>' +
      // it holds its floats
      '<div><span id="holds" class="li"><div class="f"></div></span></div>' +
      // and stands beside a float before it
      '<div><div class="f"></div><span id="beside" class="li">x</span></div>' +
      '<div style="clear:both"><span id="ref" style="display:list-item">x</span></div>' +
      // in either order of its words, and with its outer one written
      '<span id="swapped" style="display:list-item flow-root"></span>' +
      '<span id="outer" style="display:block flow-root list-item"></span>' +
      // and an inline one, an inline block with a marker, which takes its ::first-letter: dropped, it stayed an inline box,
      // which takes none (first-letter-exclude-inline-marker.html)
      '<style>#inline::first-letter{color:#008000}</style>' +
      '<span id="inline" style="display:inline flow-root list-item">ab</span>',
    800,
  );
  const el = view(node);
  const display = (id: string) =>
    el.computedStyle(findById(el.document, id)!)!.display;
  for (const id of ['margins', 'holds', 'beside', 'swapped', 'outer']) {
    assert.strictEqual(display(id), 'flow-root list-item', id);
  }
  assert.strictEqual(display('inline'), 'inline flow-root list-item');
  type Pseudo = { pseudo?: string | null; children: Pseudo[] };
  const pseudos: (string | null | undefined)[] = [];
  const walk = (b: Pseudo): void => {
    pseudos.push(b.pseudo);
    b.children.forEach(walk);
  };
  walk(boxOf(el, 'inline') as unknown as Pseudo);
  assert.ok(pseudos.includes('first-letter'), 'it takes its ::first-letter');
  assert.strictEqual(display('ref'), 'list-item');
  assert.strictEqual(boxOf(el, 'a').height, 100, 'its margins and its own');
  assert.strictEqual(boxOf(el, 'margins').height, 60);
  assert.strictEqual(boxOf(el, 'holds').height, 40);
  const beside = boxOf(el, 'beside');
  assert.deepStrictEqual([beside.x, beside.width], [120, 680]);
});

test('a calc() of a percentage keeps its length where the percentage is of nothing known', async () => {
  // CSS Sizing 3, 5.2.1: in an intrinsic size a percentage of the size
  // being found counts for nothing, and the length a `calc()` adds to it
  // is still there. The whole of it counted for nothing, so a box sized
  // by its content was as wide as its text alone, and the text, set in
  // from its margin and padding at layout, ran out of it by them
  // (css-sizing/inline-intrinsic-size-calc.html)
  const { node } = await render(
    '<style>body{margin:0}div{float:left;clear:left}</style>' +
      '<div id="plain"><span>ABCD</span></div>' +
      '<div id="calc"><span style="margin-left:calc(0% + 30px);' +
      'padding-left:calc(0% + 50px)">ABCD</span></div>' +
      // a block's edges the same, in a box sized by its content
      '<div id="block"><p style="margin:0;padding-left:calc(10% + 20px)">' +
      'ABCD</p></div>' +
      // and a percentage alone is still nothing there
      '<div id="percent"><span style="padding-left:50%">ABCD</span></div>',
  );
  const el = view(node);
  const width = (id: string) => boxOf(el, id).width;
  assert.ok(width('plain') > 20, `${width('plain')}`);
  assert.strictEqual(width('calc'), width('plain') + 80);
  assert.strictEqual(width('block'), width('plain') + 20);
  assert.strictEqual(width('percent'), width('plain'));
});

test('calc() and its kin come down to pixels and a percentage of what layout knows', () => {
  const ctx = { em: 20, rem: 16, vw: 1000, vh: 500, scale: 1 };
  const len = (v: string) => parseLength(v, ctx);
  assert.deepStrictEqual(len('calc(100% - 20px)'), { pct: 100, px: -20 });
  assert.deepStrictEqual(len('calc((100% - 20px) / 2)'), { pct: 50, px: -10 });
  assert.deepStrictEqual(len('-webkit-calc(100% - 1px)'), { pct: 100, px: -1 });
  assert.strictEqual(len('calc(2em + 4px)'), 44);
  // `+` and `-` want white space on both sides
  assert.strictEqual(len('calc(1px+2px)'), null);
  assert.strictEqual(len('calc(100% -1px)'), null);
  // a number is no length, and a division by zero an infinity, the
  // largest length there is (CSS Values 4, 10.9), as `el.style` reads it
  assert.strictEqual(len('calc(1 + 2)'), null);
  assert.strictEqual(len('calc(10px / 0)'), LARGEST);
  assert.strictEqual(parseNumber('calc(1 + 0.5)'), 1.5);
  // a length over a length is a number (CSS Values 4, 10.9.1), where its
  // units are absolute: nothing says what an em is in a number
  assert.strictEqual(parseNumber('calc(22px / 192px)'), 22 / 192);
  assert.strictEqual(parseNumber('calc(1in / 1px + 1pt / 1pt)'), 97);
  assert.strictEqual(parseNumber('calc(1em / 1px)'), null);
  assert.strictEqual(parseNumber('calc(10% / 1px)'), null);
  assert.strictEqual(parseNumber('calc(1px / 0px)'), LARGEST);
  assert.strictEqual(parseNumber('calc(1px)'), null);
  // and a length again where another scales it
  assert.strictEqual(len('calc(100px / 4px * 1em)'), 500);
  assert.strictEqual(len('calc(100px / 4px)'), null);
  // and a percentage over a length and times another is a share again
  assert.deepStrictEqual(len('calc(100% / 4px * 1px)'), { pct: 25, px: 0 });
  // with no percentage in them, the comparisons come to a length
  assert.strictEqual(len('min(10px, 2em)'), 10);
  assert.strictEqual(len('max(10px, 2em)'), 40);
  assert.strictEqual(len('clamp(10px, 50px, 20px)'), 20);
  // with one, to a sum for each width: a column 600px at most
  const column = len('min(100%, 600px)')!;
  assert.strictEqual(resolve(column, 400), 400);
  assert.strictEqual(resolve(column, 1000), 600);
  const inset = len('calc(min(100%, 600px) - 20px)')!;
  assert.strictEqual(resolve(inset, 400), 380);
  assert.strictEqual(resolve(inset, 1000), 580);
  // taking a minimum away, or scaling it by less than nothing, turns it over
  assert.strictEqual(resolve(len('calc(100px - min(10%, 50px))')!, 1000), 50);
  assert.strictEqual(resolve(len('calc(-1 * min(100%, 50px))')!, 1000), -50);
  assert.strictEqual(len('calc(1px -(2px))'), null);
  // a percentage the sum cancels is still one against a height nothing sets
  const cancelled = len('calc(40px + 10% - 20% / 2)')!;
  assert.strictEqual(resolve(cancelled, 100), 40);
  assert.strictEqual(resolveOrNull(cancelled, NaN), null);
});

metric(
  'a calc() width, margin and padding are of the containing block',
  async () => {
    const { el } = await renderWithBytes(
      '<html><head><style>body { margin: 0; width: 400px }' +
        '#f { display: flex; width: 300px } #f > div { width: calc(50% - 10px) }' +
        '</style></head><body>' +
        '<div id="a" style="width: calc(100% - 40px); margin-left: calc(10px + 5%); ' +
        'padding-top: calc(30px - 10%); padding-left: calc(30px - 1%)">a</div>' +
        '<div id="f"><div id="f1">b</div><div>c</div></div></body></html>',
      {},
    );
    const a = boxOf(el, 'a') as unknown as {
      x: number;
      width: number;
      padTop: number;
      padLeft: number;
    };
    // the content box, less the padding the calc() on the left comes to
    assert.strictEqual(a.width, 360 + 26);
    assert.strictEqual(a.x, 30);
    // thirty pixels less forty is none: a padding is never negative
    assert.strictEqual(a.padTop, 0);
    // and one with a percentage has no sign until then
    assert.strictEqual(a.padLeft, 26);
    assert.strictEqual(boxOf(el, 'f1').width, 140);
  },
);

metric(
  "a child's width of its own is what it gives a float, and a minimum's percentage is of zero",
  async () => {
    const { el } = await renderWithBytes(
      '<html><head><style>body { font-size: 10px } body > div { float: left; clear: left }' +
        '.wide { width: 200px; height: 1px } i { display: inline-block; width: 10px }' +
        '</style></head><body>' +
        '<div id="a"><div style="width: 47px"><div class="wide"></div></div></div>' +
        '<div id="b"><div style="width: 50%"><div class="wide"></div></div></div>' +
        '<div id="c"><div style="width: 1px; min-width: calc(5em - 0%)"><div class="wide"></div></div></div>' +
        '<div id="d" style="text-indent: calc(50% - 3px)"><i></i></div></body></html>',
      {},
    );
    // its content runs past a width of its own, and counts for nothing
    assert.strictEqual(boxOf(el, 'a').width, 47);
    // a percentage is cyclic here, and the content decides
    assert.strictEqual(boxOf(el, 'b').width, 200);
    assert.strictEqual(boxOf(el, 'c').width, 50);
    // the inline-block is where its line puts it, three pixels in the margin
    assert.strictEqual(boxOf(el, 'd').width, 7);
  },
);

metric(
  'a percentage offset or minimum is of a height the containing block sets',
  async () => {
    const { el } = await renderWithBytes(
      '<html><head><style>body { margin: 0 } .fixed { height: 100px }' +
        '.inner { height: 10px }</style></head><body>' +
        '<div class="fixed"><div id="r1" style="position: relative; top: 50%" class="inner"></div></div>' +
        '<div><div id="r2" style="position: relative; top: calc(25px + 50%)" class="inner"></div></div>' +
        '<div><div id="m" style="min-height: calc(25px + 50%)"><div class="inner"></div></div></div>' +
        '</body></html>',
      {},
    );
    const y = (id: string) => boxOf(el, id).y;
    assert.strictEqual(y('r1'), 50);
    // against a height its content decides, the offset is `auto`
    assert.strictEqual(y('r2'), 100);
    // and a minimum's percentage is none, which leaves the calc() its pixels
    assert.strictEqual(boxOf(el, 'm').height, 25);
  },
);

metric('z-index is an integer, and a calc() rounds to one', async () => {
  const { el } = await renderWithBytes(
    '<p id="a" style="z-index: 1.5">a</p>' +
      '<p id="b" style="z-index: calc(3 / 2)">b</p>' +
      '<p id="c" style="z-index: calc(-3 / 2)">c</p>',
    {},
  );
  const z = (id: string) =>
    (boxOf(el, id) as unknown as { style: { zIndex: unknown } }).style.zIndex;
  assert.strictEqual(z('a'), 'auto');
  assert.strictEqual(z('b'), 2);
  assert.strictEqual(z('c'), -1);
});

test("a calculation keeps its type: a length's powers, and a length where the value is a number, an angle, a factor or a time", () => {
  // CSS Values 4, 10.8.1. A term was a length or a number, so a length
  // times a length was no value, and a length in a number's calculation
  // was read in absolute units alone: `sign(1em - 1px)` made a scale, a
  // rotate, a zoom and a z-index invalid (WPT's css-values signs, trig and
  // typed arithmetic tests, and css-viewport's zoom)
  const px = (token: string) => {
    const m = /^(-?[\d.]+)px$/.exec(token);
    return m ? Number(m[1]) : null;
  };
  // the element's lengths: an em of 20px and a rem of 16px
  const lengths = (token: string) => {
    const m = /^(-?[\d.]+)(px|em|rem)$/.exec(token);
    if (!m) return null;
    return Number(m[1]) * (m[2] === 'em' ? 20 : m[2] === 'rem' ? 16 : 1);
  };
  assert.strictEqual(parseMath('calc((0px * 0px - 2px * 3px) / 1px)', px), -6);
  assert.strictEqual(parseMath('calc(2px * 3px)', px), null, 'an area');
  // a percentage scaled by a length over a length is a share still
  assert.deepStrictEqual(parseMath('calc(10% * 1px / 1px)', px), {
    pct: 10,
    px: 0,
  });
  assert.strictEqual(parseMathNumberWith('calc(10em / 1rem)', lengths), 12.5);
  assert.strictEqual(
    parseMathFactor('calc(sign(1em - 1px) * 2)', lengths),
    2,
    'a scale or a zoom by a length',
  );
  assert.strictEqual(parseMathFactor('calc(100% - 50%)'), 0.5);
  assert.strictEqual(parseMathFactor('min(50%, 80%)'), 0.5);
  assert.strictEqual(parseMathFactor('calc(sign(5px - 10px) * 0.5)'), -0.5);
  assert.strictEqual(parseMathFactor('calc(1 + 10%)'), null);
  assert.strictEqual(
    parseAngle('calc(180deg * sign(1em - 1px))', true, {
      em: 20,
      rem: 16,
      vw: 1000,
      vh: 500,
      scale: 1,
    }),
    180,
  );
  // a division by nought is an infinity, the largest there is (10.9)
  assert.strictEqual(
    parseMathNumberWith('calc(1 / sign(1em - 20px))', lengths),
    LARGEST,
  );
  // and a time with a length in it, read where the caller says how
  const ms = (token: string) => {
    const m = /^(-?[\d.]+)(ms|s)$/.exec(token);
    return m ? Number(m[1]) * (m[2] === 's' ? 1000 : 1) : null;
  };
  assert.strictEqual(
    parseMath('calc(1s * sign(1em - 1px))', ms, null, lengths),
    1000,
  );
});

metric(
  'a z-index, a scale, a rotate and a zoom read a length in a calculation in the units of the element',
  async () => {
    const { el } = await renderWithBytes(
      '<div style="font-size:20px">' +
        '<p id="z" style="position:relative;z-index:calc(10em / 1px)">z</p>' +
        '<p id="s" style="scale:calc(sign(1em - 1px) * 2)">s</p>' +
        '<p id="r" style="rotate:calc(90deg * sign(1em - 1px))">r</p>' +
        '<p id="o" style="zoom:calc(sign(1em - 1px) * 2)">o</p></div>',
      {},
    );
    const style = (id: string) =>
      (boxOf(el, id) as unknown as { style: Record<string, unknown> }).style;
    assert.strictEqual(style('z').zIndex, 200, '200px over a pixel');
    assert.deepStrictEqual(style('s').scale, [2, 2, 1]);
    assert.deepStrictEqual(style('r').rotate, { kind: 'rotate', angle: 90 });
    assert.strictEqual(style('o').zoom, 2);
  },
);

metric(
  'a custom property is inherited, and a var() reads it before the declaration is',
  async () => {
    const { el } = await renderWithBytes(
      '<html><head><style>' +
        ':root { --brand: #00ff00; --gap: 12px; --tw: 59 130 246 }' +
        '.card { --brand: #0000ff }' +
        'p { color: var(--brand); margin: var(--gap) 0; ' +
        'background-color: rgb(var(--tw) / 1); width: calc(var(--gap) * 10) }' +
        '#b { padding-left: var(--missing, 7px) }' +
        '</style></head><body><p id="a">a</p>' +
        '<div class="card"><p id="b">b</p></div></body></html>',
      {},
    );
    const style = (id: string) =>
      (boxOf(el, id) as unknown as { style: Record<string, unknown> }).style;
    assert.strictEqual(style('a').color, '#00ff00');
    assert.strictEqual(style('a').marginTop, 12);
    // Tailwind 3 writes its colours this way, and `calc()` reads one too
    assert.strictEqual(style('a').backgroundColor, '#3b82f6');
    assert.strictEqual(style('a').width, 120);
    // the nearer one wins, and a fallback stands in for none
    assert.strictEqual(style('b').color, '#0000ff');
    assert.strictEqual(style('b').paddingLeft, 7);
  },
);

metric(
  'a var() with no value leaves its property unset, and a malformed one is no declaration',
  async () => {
    const { el } = await renderWithBytes(
      '<html><head><style>body { color: #00ff00 } p { margin-top: 3px }' +
        '#a { color: red; color: var(--none) }' +
        '#b { margin-top: 9px; margin-top: var(--none) }' +
        // two words where a colour goes: invalid once substituted
        '#c { --x: red; --y: blue; color: red; color: var(--x) var(--y) }' +
        // a cycle has no value, whatever its fallbacks say
        '#d { --p: var(--q, red); --q: var(--p, red); color: var(--p, #0000ff) }' +
        // and a fallback with a `;` in it makes no declaration at all
        '#e { color: #0000ff; color: var(--x,;) }' +
        '</style></head><body><p id="a">a</p><p id="b">b</p><p id="c">c</p>' +
        '<p id="d">d</p><p id="e">e</p></body></html>',
      {},
    );
    const style = (id: string) =>
      (boxOf(el, id) as unknown as { style: Record<string, unknown> }).style;
    // `color` inherits, so unset is the body's
    assert.strictEqual(style('a').color, '#00ff00');
    // `margin` does not, so unset is its initial value
    assert.strictEqual(style('b').marginTop, 0);
    assert.strictEqual(style('c').color, '#00ff00');
    assert.strictEqual(style('d').color, '#0000ff');
    assert.strictEqual(style('e').color, '#0000ff');
  },
);

metric(
  'an if() takes the first branch whose condition holds, as a var() is replaced',
  async () => {
    const { el } = await renderWithBytes(
      '<html><head><style>' +
        ':root { --one: 1; --n: 3; --mode: dark }' +
        'body { color: #00ff00 } p { color: #000000 }' +
        '#a { color: red; color: if(style(--one: 1): #0000ff; else: red) }' +
        // the first that holds, `else` holding always
        '#b { color: if(style(--one: 2): red; style(--one): #0000ff; else: red) }' +
        // none holds: nothing, which leaves the property unset
        '#c { color: if(style(--one: 2): red) }' +
        // white space around a value is no part of it, and inside one is,
        // as written; `initial` is a property nothing set
        '#d { --pair: a  b; color: if(style(--pair:a b): red; ' +
        'style(--pair: a  b ): #0000ff; else: red) }' +
        '#k { color: if(style(--none: initial): #0000ff; else: red) }' +
        // a branch's value has its var()s replaced, and a custom property
        // takes one as well
        '#e { --c: if(style(--mode: dark): var(--blue); else: red); ' +
        '--blue: #0000ff; color: var(--c) }' +
        // not, and, or; media() and supports(); a range — and a `not`
        // beside an `and` in no brackets is no condition, which holds
        // nowhere; a branch with no `:` makes its if() none as it is
        // parsed, and the declaration before it stands
        '#f { color: if((not style(--one: 2)) and media(width >= 1px): #0000ff; else: red) }' +
        '#j { color: red; color: if(not style(--one: 2) and media(width >= 1px): red; else: #0000ff) }' +
        '#l { color: #0000ff; color: if(style(--one: 1): red; else red) }' +
        '#g { color: if(media(width > 100000px) or style(--n > 4): red; ' +
        'supports(display: grid): #0000ff) }' +
        '#h { color: if(style(--n > 2): #0000ff; else: red) }' +
        // and if() inside a function
        '#i { background-color: rgb(if(style(--one: 1): 0 0 255; else: 255 0 0)) }' +
        '</style></head><body>' +
        '<p id="a">a</p><p id="b">b</p><p id="c">c</p><p id="d">d</p>' +
        '<p id="e">e</p><p id="f">f</p><p id="g">g</p><p id="h">h</p>' +
        '<p id="i">i</p><p id="j">j</p><p id="k">k</p><p id="l">l</p>' +
        '</body></html>',
      {},
    );
    const style = (id: string) =>
      (boxOf(el, id) as unknown as { style: Record<string, unknown> }).style;
    assert.strictEqual(style('a').color, '#0000ff');
    assert.strictEqual(style('b').color, '#0000ff');
    // `color` inherits, so unset is the body's
    assert.strictEqual(style('c').color, '#00ff00');
    for (const id of ['d', 'e', 'f', 'g', 'h', 'j', 'k', 'l']) {
      assert.strictEqual(style(id).color, '#0000ff', id);
    }
    assert.strictEqual(style('i').backgroundColor, '#0000ff');
  },
);

metric(
  'a custom function is called where a var() would be replaced, with its arguments, defaults and locals',
  async () => {
    const { el } = await renderWithBytes(
      '<html><head><style>' +
        '@function --double(--x) { result: calc(var(--x) * 2) }' +
        // a typed parameter takes its default where the argument is none
        // or not of its type
        '@function --pad(--x <length>: 4px) { result: var(--x) }' +
        // a local over a parameter of its name, and over what the caller
        // sees; a default may name another parameter
        '@function --scoped(--a, --b: var(--a)) {' +
        '  --a: 7px; result: calc(var(--a) + var(--b) + var(--outer)) }' +
        // the last result whose conditions hold stands, and a @supports
        // block is read as the sheet's are
        '@function --pick() { result: 1px; @media (width > 1px) { result: 2px }' +
        '  @media (width > 100000px) { result: 99px }' +
        '  @supports (display: grid) { --three: 3px } result: var(--three) }' +
        // a result not of the type the function returns is none
        '@function --colour() returns <color> { result: 10px }' +
        '@function --length() returns <length> { result: 12px }' +
        // a call of itself, however far round, is a cycle
        '@function --loop(--x) { result: --loop(var(--x)) }' +
        '@function --ping() { result: --pong() }' +
        '@function --pong() { result: --ping() }' +
        // a comma inside an argument is in braces
        '@function --fade(--c) { result: linear-gradient(var(--c), transparent) }' +
        '@function --first(--list) { result: var(--list) }' +
        // in a stronger layer, a function wins over a later one in a weaker
        '@layer low, high;' +
        '@layer high { @function --layered() { result: 21px } }' +
        '@layer low { @function --layered() { result: 99px } }' +
        // the later of two in one layer
        '@function --twice() { result: 99px } @function --twice() { result: 23px }' +
        'body { --outer: 100px } p { width: 1px }' +
        '#a { width: --double(20px) }' +
        '#b { width: --pad() } #c { width: --pad(red) } #d { width: --pad(6px) }' +
        '#e { width: --scoped(1px) } #f { width: --scoped(1px, 2px) }' +
        '#g { width: --pick() } #h { width: --colour() } #i { width: --length() }' +
        '#j { width: 5px; width: --loop(1px) } #k { width: --ping() }' +
        // too many arguments, or a function nobody declared, is none
        '#l { width: --double(1px, 2px) } #m { width: --nope(1px) }' +
        // calls in arguments, in custom properties, in a fallback
        '#n { width: --double(--double(5px)) }' +
        '#o { --w: --double(15px); width: var(--w) }' +
        '#q { width: var(--unset, --double(13px)) }' +
        '#r { background-image: --fade(red) }' +
        '#s { font-family: --first({monospace, serif}) }' +
        '#t { width: --layered() } #u { width: --twice() }' +
        '</style></head><body>' +
        '<p id="a">a</p><p id="b">b</p><p id="c">c</p><p id="d">d</p>' +
        '<p id="e">e</p><p id="f">f</p><p id="g">g</p><p id="h">h</p>' +
        '<p id="i">i</p><p id="j">j</p><p id="k">k</p><p id="l">l</p>' +
        '<p id="m">m</p><p id="n">n</p><p id="o">o</p><p id="q">q</p>' +
        '<p id="r">r</p><p id="s">s</p><p id="t">t</p><p id="u">u</p>' +
        '</body></html>',
      {},
    );
    const style = (id: string) =>
      (boxOf(el, id) as unknown as { style: Record<string, unknown> }).style;
    const widths: [string, unknown][] = [
      ['a', 40],
      ['b', 4],
      ['c', 4],
      ['d', 6],
      // 7 + 1 + 100: the local `--a` hides the parameter, `--b` is the
      // parameter's default, which reads `--a` as the default's caller does
      ['e', 108],
      ['f', 109],
      ['g', 3],
      // invalid at computed-value time: `width` does not inherit, so auto
      ['h', 'auto'],
      ['i', 12],
      ['j', 'auto'],
      ['k', 'auto'],
      ['l', 'auto'],
      ['m', 'auto'],
      ['n', 20],
      ['o', 30],
      ['q', 26],
      ['t', 21],
      ['u', 23],
    ];
    for (const [id, want] of widths) {
      assert.strictEqual(style(id).width, want, id);
    }
    assert.ok(style('r').backgroundGradient, 'the gradient is the background');
    assert.match(String(style('s').fontFamily), /^monospace,\s*serif$/);
  },
);

metric(
  'an inherit() is the value the parent has, of a custom property, a property, or the one declared',
  async () => {
    const { el } = await renderWithBytes(
      '<html><head><style>' +
        // each level one deeper than its parent, from a fallback at the top
        '.nest { --depth: calc(inherit(--depth, 0) + 1);' +
        '  width: calc(var(--depth) * 10px) }' +
        // the parent's, not each other's: a swap
        '#swap { --a: 1px; --b: 2px }' +
        '#swap > p { --a: inherit(--b); --b: inherit(--a);' +
        '  margin-top: var(--a); margin-bottom: var(--b) }' +
        // a property's computed value, and with no name the one declared —
        // a shorthand included
        '#card { border-radius: 16px; padding: 8px 4px; width: 200px; color: #0000ff }' +
        '#inner { border-radius: calc(inherit() - 4px);' +
        '  padding-left: calc(inherit(padding-left) * 3);' +
        '  width: calc(inherit() / 2); background-color: inherit(color) }' +
        // nothing to find falls back, and with no fallback has no value
        '#none { width: 5px; width: inherit(--missing, 7px); height: inherit(--missing) }' +
        // a name that is no property's is none as it is parsed, and the
        // declaration before it stands
        '#bad { width: 9px; width: inherit(1px) }' +
        '</style></head><body>' +
        '<div class="nest" id="d1"><div class="nest" id="d2">' +
        '<div class="nest" id="d3">x</div></div></div>' +
        '<div id="swap"><p id="s">s</p></div>' +
        '<div id="card"><div id="inner">i</div></div>' +
        '<p id="none">n</p><p id="bad">b</p>' +
        '</body></html>',
      {},
    );
    const style = (id: string) =>
      (boxOf(el, id) as unknown as { style: Record<string, unknown> }).style;
    assert.strictEqual(style('d1').width, 10);
    assert.strictEqual(style('d2').width, 20);
    assert.strictEqual(style('d3').width, 30);
    assert.strictEqual(style('s').marginTop, 2);
    assert.strictEqual(style('s').marginBottom, 1);
    assert.deepStrictEqual(style('inner').borderRadius, [12, 12, 12, 12]);
    assert.strictEqual(style('inner').paddingLeft, 12);
    assert.strictEqual(style('inner').width, 100);
    assert.strictEqual(style('inner').backgroundColor, '#0000ff');
    assert.strictEqual(style('none').width, 7);
    assert.strictEqual(style('none').height, 'auto');
    assert.strictEqual(style('bad').width, 9);
  },
);

test('a @function rule is parsed with its parameters, types, defaults and body', () => {
  const sheet = parseStylesheet(
    '@function --f(--a, --b <length>: 2px, --c type(<number> | auto)) returns <length> {' +
      '  --local: 1px; color: red; result: var(--a);' +
      '  @media (width > 40em) { result: var(--b) } }' +
      // a parameter named twice, a default not of its type, a type that is
      // no syntax, and a prelude with anything after its `returns` type
      '@function --twice(--a, --a) { result: 1 }' +
      '@function --typed(--a <length>: red) { result: 1 }' +
      '@function --bad(--a <nope>) { result: 1 }' +
      '@function --two(--a <length> | auto) { result: 1 }' +
      '@function no-dashes() { result: 1 }',
  );
  const fns = sheet.functions ?? [];
  assert.deepStrictEqual(
    fns.map((f) => f.name),
    ['--f'],
  );
  const [f] = fns;
  assert.deepStrictEqual(f.params, [
    { name: '--a', syntax: null, fallback: null },
    { name: '--b', syntax: '<length>', fallback: '2px' },
    { name: '--c', syntax: '<number> | auto', fallback: null },
  ]);
  assert.strictEqual(f.returns, '<length>');
  assert.strictEqual(f.readsMedia, true);
  // `color` is no descriptor of a function's, and goes
  assert.deepStrictEqual(
    f.body.map((item) =>
      item.kind === 'descriptor' ? item.name : `@${item.kind}`,
    ),
    ['--local', 'result', '@media'],
  );
  // a resize across the body's media query restyles
  assert.ok(sheet.breakpoints.length > 0);
  // a call is a function token of its own, in no string
  const env = {
    media: () => false,
    supports: () => false,
    fn: () => ({ fn: { params: [], returns: null, body: [] }, tree: null }),
  };
  assert.strictEqual(
    substitute('"--f(1px)" a--f(1px)', null, env),
    '"--f(1px)" a--f(1px)',
  );
  // and one with no result has no value
  assert.strictEqual(substitute('--f()', null, env), null);
});

test('color-mix() mixes in the space it names, premultiplied and weighted', () => {
  const cases: [string, string | null][] = [
    ['color-mix(in srgb, red, blue)', '#800080'],
    ['color-mix(in srgb, red 25%, blue)', '#4000bf'],
    ['color-mix(in srgb, red, blue 75%)', '#4000bf'],
    // percentages that come to less than 100% take their share of the alpha
    ['color-mix(in srgb, red 20%, blue 20%)', 'rgba(128, 0, 128, 0.4)'],
    // premultiplied: transparent lends its alpha and not its black, which is
    // how Tailwind 4 writes `bg-blue-500/50`
    ['color-mix(in srgb, #ff0000 50%, transparent)', 'rgba(255, 0, 0, 0.5)'],
    [
      'color-mix(in oklab, oklch(0.623 0.214 259.815) 50%, transparent)',
      'rgba(43, 127, 255, 0.5)',
    ],
    ['color-mix(in oklab, white, black)', '#636363'],
    ['color-mix(in hsl, red, blue)', '#ff00ff'],
    ['color-mix(in hsl longer hue, red, blue)', '#00ff00'],
    ['color-mix(in srgb-linear, red, blue)', '#bc00bc'],
    ['color-mix(in nope, red, blue)', null],
    // two weights of nothing mix evenly, and are seen through (CSS Color 5, 3.2)
    ['color-mix(in srgb, red 0%, blue 0%)', 'rgba(128, 0, 128, 0)'],
    ['color-mix(in srgb, red 150%, blue)', null],
    ['color-mix(in srgb, red, nope)', null],
    // a percentage a math function comes to, clamped as it is computed: a
    // table of contents fades each link by `calc(var(--focus) * 100%)`, and
    // read as no percentage every link was the page's text colour
    ['color-mix(in srgb, red calc(0.25 * 100%), blue)', '#4000bf'],
    ['color-mix(in srgb, red calc(0 * 100%), blue)', '#0000ff'],
    ['color-mix(in srgb, red clamp(0%, 150%, 100%), blue)', '#ff0000'],
    ['color-mix(in srgb, red calc(200% - 50%), blue)', '#ff0000'],
    ['color-mix(in srgb, red calc(2 * 3), blue)', null],
  ];
  for (const [value, want] of cases) {
    assert.strictEqual(parseColor(value), want, value);
  }
});

test('contrast-color() is white or black, whichever reads better on its colour', () => {
  const cases: [string, string | null][] = [
    ['contrast-color(white)', '#000000'],
    ['contrast-color(black)', '#ffffff'],
    ['contrast-color(pink)', '#000000'],
    ['contrast-color(navy)', '#ffffff'],
    // out of gamut is clipped, and the alpha set aside
    ['contrast-color(color(srgb 10 10 10))', '#000000'],
    ['contrast-color(color(srgb -10 -10 -10))', '#ffffff'],
    ['contrast-color(rgba(255, 255, 255, 0.2))', '#000000'],
    // inside another colour function, and around one
    ['contrast-color(contrast-color(pink))', '#ffffff'],
    ['contrast-color(color-mix(blue, green))', '#ffffff'],
    ['rgb(from contrast-color(blue) r g b)', '#ffffff'],
    // one colour and nothing else
    ['contrast-color()', null],
    ['contrast-color(1)', null],
    ['contrast-color(max)', null],
    ['contrast-color(white white)', null],
    ['contrast-color(white max)', null],
  ];
  for (const [value, want] of cases) {
    assert.strictEqual(parseColor(value), want, value);
  }
  // with `currentColor` in it, it is kept as itself and worked out with the
  // colour of whichever element uses it, so it inherits as itself
  const kept = parseColor('contrast-color(currentcolor)');
  assert.strictEqual(kept, 'contrast-color(currentcolor)');
  assert.strictEqual(inkColor(kept!, '#000000'), '#ffffff');
  assert.strictEqual(inkColor(kept!, '#ffffff'), '#000000');
  // and `el.style` sets none of what is no colour, where it keeps any value
  // of one it has no grammar for as written
  for (const value of ['contrast-color()', 'contrast-color(white max bar)']) {
    assert.strictEqual(specifiedValue('background-color', value), null);
  }
  for (const value of [
    'contrast-color(buttonface)',
    'color-mix(contrast-color(blue) 100%, purple 0%)',
  ]) {
    assert.strictEqual(specifiedValue('background-color', value), undefined);
  }
});

test('color-mix() with no space named mixes in oklab', () => {
  assert.strictEqual(
    parseColor('color-mix(white, black)'),
    parseColor('color-mix(in oklab, white, black)'),
  );
});

test("getComputedStyle reads a mix or a contrast of currentColor with the element's colour, and a child works an inherited one out again", async () => {
  const { node } = await render(
    '<style>#outer { color: black; background-color: contrast-color(currentcolor); }' +
      '#inner { color: white; background-color: inherit; }' +
      '#mix { color: red; background-color: color-mix(in srgb, currentcolor, blue); }</style>' +
      '<div id="outer"><div id="inner">x</div></div><div id="mix">y</div>',
  );
  const el = view(node);
  const bg = (id: string) =>
    el.computedStyle(findById(el.document, id)!)?.['background-color'];
  assert.strictEqual(bg('outer'), 'rgb(255, 255, 255)');
  assert.strictEqual(bg('inner'), 'rgb(0, 0, 0)');
  // a mix computes to the space it is mixed in, sRGB as `color()`
  assert.strictEqual(bg('mix'), 'color(srgb 0.5 0 0.5)');
});

test('a hue a rounding error under a whole turn is 0', () => {
  // WPT's color-computed-none: a `b` of `none` came back from sRGB a hair
  // under 0, and its hue read as 360
  assert.equal(
    colorFormText('oklch(from oklab(none 0.1 none) l c h)'),
    'oklch(none 0.1 0)',
  );
  assert.equal(
    colorFormText('color-mix(in oklch, oklab(none 0.1 none))'),
    'oklch(none 0.1 0)',
  );
});

test('alpha() is its colour with another alpha, in the space the colour keeps, as Chrome reads it', async () => {
  // CSS Color 5, 4.1; each answer is Chrome 158's `getComputedStyle`, and
  // '' a value it refuses, which leaves the background transparent
  const withAlpha = (origin: string, a: string) =>
    colorFormText(origin)!.replace(/\)$/, ` / ${a})`);
  const CHROME: [string, string][] = [
    ['alpha(from red / 50%)', 'color(srgb 1 0 0 / 0.5)'],
    ['alpha(from red / 0.5)', 'color(srgb 1 0 0 / 0.5)'],
    ['alpha(from red / none)', 'color(srgb 1 0 0 / none)'],
    // an origin's own `none`, by its keyword (WPT's alpha-color-computed)
    ['alpha(from rgb(0 255 0 / none) / alpha)', 'color(srgb 0 1 0 / none)'],
    ['alpha(from rgb(0 255 0 / none) / calc(alpha))', 'color(srgb 0 1 0 / 0)'],
    ['alpha(from red / 2)', 'color(srgb 1 0 0)'],
    ['alpha(from red / -1)', 'color(srgb 1 0 0 / 0)'],
    [
      'alpha(from rgb(255 0 0 / .4) / calc(alpha * 0.5))',
      'color(srgb 1 0 0 / 0.2)',
    ],
    [
      'alpha(from hotpink / calc(alpha * 0.25))',
      'color(srgb 1 0.411765 0.705882 / 0.25)',
    ],
    ['alpha(from #ff000080 / alpha)', 'color(srgb 1 0 0 / 0.501961)'],
    ['alpha(from oklch(0.6 0.2 250) / 0.3)', 'oklch(0.6 0.2 250 / 0.3)'],
    ['alpha(from lab(50 20 30) / .5)', 'lab(50 20 30 / 0.5)'],
    ['alpha(from hsl(120 50% 50%) / .5)', 'color(srgb 0.25 0.75 0.25 / 0.5)'],
    ['alpha(from hwb(120 10% 10%) / .5)', 'color(srgb 0.1 0.9 0.1 / 0.5)'],
    [
      'alpha(from color(display-p3 1 0 0) / .5)',
      'color(display-p3 1 0 0 / 0.5)',
    ],
    // Chrome's OKLab digits differ from ours past the fourth place, in the
    // origin as much as here: the origin's own form, with the new alpha
    [
      'alpha(from color-mix(in oklab, red, blue) / .5)',
      withAlpha('color-mix(in oklab, red, blue)', '0.5'),
    ],
    [
      'alpha(from color-mix(in srgb, red, blue) / .5)',
      'color(srgb 0.5 0 0.5 / 0.5)',
    ],
    [
      'alpha(from currentcolor / .5)',
      'color(srgb 0.0392157 0.0784314 0.117647 / 0.5)',
    ],
    [
      'alpha(from alpha(from red / .5) / calc(alpha * .5))',
      'color(srgb 1 0 0 / 0.25)',
    ],
    [
      'alpha(from oklch(from red l c h) / .5)',
      withAlpha('oklch(from red l c h)', '0.5'),
    ],
    ['alpha(from transparent / 1)', 'color(srgb 0 0 0)'],
    ['alpha(from rgb(none 0 0) / .5)', 'color(srgb none 0 0 / 0.5)'],
    ['ALPHA(FROM RED / .5)', 'color(srgb 1 0 0 / 0.5)'],
    ['alpha(from red / calc(50%))', 'color(srgb 1 0 0 / 0.5)'],
    ['alpha(from light-dark(red, blue) / .5)', 'color(srgb 1 0 0 / 0.5)'],
    ['alpha(from red / 1)', 'color(srgb 1 0 0)'],
    ['alpha(from red)', ''],
    ['alpha(from red / 50deg)', ''],
    ['alpha(red / .5)', ''],
    ['alpha(from red, .5)', ''],
  ];
  const { node } = await render(
    '<style>div{color:rgb(10 20 30 / .5)}</style>' +
      CHROME.map(
        ([v], i) => `<div id="c${i}" style="background-color:${v}"></div>`,
      ).join(''),
  );
  const el = view(node);
  const wrong = CHROME.flatMap(([value, want], i) => {
    const got = el.computedStyle(findById(el.document, `c${i}`)!)?.[
      'background-color'
    ];
    return got === (want || 'rgba(0, 0, 0, 0)') ? [] : [`${value}: ${got}`];
  });
  assert.deepStrictEqual(wrong, []);
  // what a context is handed: sRGB, its alpha with it
  assert.strictEqual(
    parseColor('alpha(from red / 50%)'),
    'rgba(255, 0, 0, 0.5)',
  );
  assert.strictEqual(parseColor('alpha(from red)'), null);
});

test('text-combine-upright computes to its keyword and inherits', async () => {
  // CSS Writing Modes 4, 9.1: `none` initially, inherited, and `digits`
  // is `digits 2`. A computed style that had no such property read ''.
  const { node } = await render(
    '<style>#all { text-combine-upright: all }' +
      '#digits { text-combine-upright: digits }' +
      '#bad { text-combine-upright: digits 5 }</style>' +
      '<div id="none">a</div><div id="all"><span id="kid">b</span></div>' +
      '<div id="digits">1</div><div id="bad">2</div>',
  );
  const el = view(node);
  const tcu = (id: string) =>
    el.computedStyle(findById(el.document, id)!)?.['text-combine-upright'];
  assert.strictEqual(tcu('none'), 'none');
  assert.strictEqual(tcu('all'), 'all');
  assert.strictEqual(tcu('kid'), 'all', 'inherited');
  assert.strictEqual(tcu('digits'), 'digits 2');
  assert.strictEqual(tcu('bad'), 'none', 'an invalid value is dropped');
});

test('getComputedStyle writes a min() or a max() of percentages as it is kept', async () => {
  // CSS Values 4, 10.13: a percentage that cannot be resolved at computed
  // time keeps its comparison. A `Pct` holding one read back as its sum,
  // `0%`, which no browser writes.
  const { node } = await render(
    '<style>body { font-size: 10px }</style>' +
      '<div id="a" style="text-indent: min(1%, 2%, 3%)">a</div>' +
      '<div id="b" style="text-indent: max(20px, 10%)">b</div>' +
      '<div id="c" style="text-indent: min(5em, max(10%, 2px))">c</div>',
  );
  const el = view(node);
  const indent = (id: string) =>
    el.computedStyle(findById(el.document, id)!)?.['text-indent'];
  assert.strictEqual(indent('a'), 'min(1%, 2%, 3%)');
  assert.strictEqual(indent('b'), 'max(20px, 10%)');
  assert.strictEqual(indent('c'), 'min(50px, max(10%, 2px))');
});

test('letter-spacing and word-spacing keep a percentage in their computed value', async () => {
  // CSS Text 4, 7.2 and 7.3: a percentage of the font's size is what a
  // child inherits, so it is what getComputedStyle reads, with a length
  // beside it as a calc()
  const { node } = await render(
    '<p id="a" style="letter-spacing: 10%; word-spacing: 50%">a</p>' +
      '<p id="b" style="letter-spacing: calc(10% + 2px); word-spacing: calc(5% - 3px)">b</p>' +
      '<p id="c" style="letter-spacing: 3px; word-spacing: normal">c</p>',
  );
  const el = view(node);
  const read = (id: string) => {
    const s = el.computedStyle(findById(el.document, id)!)!;
    return [s['letter-spacing'], s['word-spacing']];
  };
  assert.deepStrictEqual(['a', 'b', 'c'].map(read), [
    ['10%', '50%'],
    ['calc(10% + 2px)', 'calc(5% - 3px)'],
    ['3px', '0px'],
  ]);
});

test('a computed colour keeps the space it was written or mixed in, as CSS Color 4 serializes it', () => {
  // CSS Color 4, 15: lab(), lch(), oklab() and oklch() as themselves, their
  // calculations simplified, the lightness within its range, a chroma no
  // less than nought, a hue in a turn and the alpha within 0 and 1; color()
  // unclamped, its xyz as xyz-d65; and none kept as none
  const cases: [string, string | null][] = [
    ['oklch(62.3% 0.214 259.815)', 'oklch(0.623 0.214 259.815)'],
    ['lab(20 0 10/50%)', 'lab(20 0 10 / 0.5)'],
    ['lab(400 0 10/50%)', 'lab(100 0 10 / 0.5)'],
    ['lab(20% -50% 90%/0.5)', 'lab(20 -62.5 112.5 / 0.5)'],
    ['oklab(20% 70% -80%/0.5)', 'oklab(0.2 0.28 -0.32 / 0.5)'],
    [
      'lab(calc(50 * 3) calc(0.5 - 1) calc(1.5) / calc(-0.5 + 1))',
      'lab(100 -0.5 1.5 / 0.5)',
    ],
    ['lab(calc(NaN) 0 0)', 'lab(0 0 0)'],
    ['lch(10 20 1.28rad)', 'lch(10 20 73.3386)'],
    ['lch(10 20 -700deg)', 'lch(10 20 20)'],
    ['lch(20 -20 0)', 'lch(20 0 0)'],
    [
      'lch(calc(-50 * 3) calc(0.5 + 1) calc(-20deg * 2) / calc(-0.5 * 2))',
      'lch(0 1.5 320 / 0)',
    ],
    ['oklch(20% 60% 10/0.5)', 'oklch(0.2 0.24 10 / 0.5)'],
    ['lab(none none none / none)', 'lab(none none none / none)'],
    ['color(xyz 0.1 0.2 0.3)', 'color(xyz-d65 0.1 0.2 0.3)'],
    ['color(display-p3 200% 0 10 / 50%)', 'color(display-p3 2 0 10 / 0.5)'],
    ['color(srgb -200 -200 -200 / -200)', 'color(srgb -200 -200 -200 / 0)'],
    [
      'color(srgb calc(50% * 3) calc(-150% / 3) calc(50%) / calc(-50% * 3))',
      'color(srgb 1.5 -0.5 0.5 / 0)',
    ],
    ['color(srgb 10% none none / none)', 'color(srgb 0.1 none none / none)'],
    // a legacy function with a none in it says so in its own form, but
    // for an rgb(), whose bytes are color(srgb …)'s, as all three write it
    ['hsl(120 80% none)', 'hsl(120 80% none)'],
    ['hsla(none none none / none)', 'hsl(none none none / none)'],
    ['rgb(none none none / .5)', 'color(srgb none none none / 0.5)'],
    ['rgba(51 none none)', 'color(srgb 0.2 none none)'],
    // and a calculation's infinity, held as the largest value there is,
    // as the infinity it was
    ['lch(50 calc(infinity) 0)', 'lch(50 calc(infinity) 0)'],
    ['lch(50 10 calc(infinity))', 'lch(50 10 0)'],
    // and any other legacy colour is rgb()'s, which says what it is
    ['hsl(120 100% 50%)', null],
    ['rgb(10 20 30 / 50%)', null],
    ['#abc', null],
    ['rebeccapurple', null],
    ['contrast-color(oklch(0.5 0.1 200))', null],
  ];
  for (const [value, want] of cases) {
    assert.strictEqual(colorFormText(value), want, value);
  }
});

test('a mix computes to the space it is mixed in, a missing component taken from the other colour', () => {
  // CSS Color 5, 3: in an RGB or an XYZ space as color(), in hsl() and
  // hwb() as color(srgb …) but where a none is left, and in the others as
  // themselves; a none on one side is the other's, and on both stays none
  const cases: [string, string][] = [
    ['color-mix(in srgb, red, blue)', 'color(srgb 0.5 0 0.5)'],
    [
      'color-mix(in srgb, red 30%, blue 40%)',
      'color(srgb 0.428571 0 0.571429 / 0.7)',
    ],
    [
      'color-mix(in srgb, color(srgb 2 3 4 / 5), color(srgb 4 6 8 / 10))',
      'color(srgb 3 4.5 6)',
    ],
    [
      'color-mix(in xyz, color(xyz .1 .2 .3), color(xyz .5 .6 .7))',
      'color(xyz-d65 0.3 0.4 0.5)',
    ],
    [
      'color-mix(in display-p3, color(display-p3 .1 .2 .3) 25%, color(display-p3 .5 .6 .7))',
      'color(display-p3 0.4 0.5 0.6)',
    ],
    [
      'color-mix(in hsl, hsl(120deg 10% 20%), hsl(30deg 30% 40%))',
      'color(srgb 0.33 0.36 0.24)',
    ],
    [
      'color-mix(in hsl, transparent, hsl(30deg 30% 40%))',
      'color(srgb 0.52 0.4 0.28 / 0.5)',
    ],
    [
      'color-mix(in hsl, hsl(120deg 40% 40% / none), hsl(0deg 40% 40% / none))',
      'hsl(60 40% 40% / none)',
    ],
    [
      'color-mix(in hwb, hwb(120deg 10% 20%), hwb(30deg 30% 40%))',
      'color(srgb 0.575 0.7 0.2)',
    ],
    ['color-mix(in lab, lab(10 20 30), lab(50 60 70))', 'lab(30 40 50)'],
    ['color-mix(in lab, transparent, lab(30 40 50))', 'lab(30 40 50 / 0.5)'],
    ['color-mix(in lch, lch(10 20 none), lch(50 60 70deg))', 'lch(30 40 70)'],
    // a grey's hue is powerless, and missing
    ['color-mix(in lch, lab(50 0 0), black)', 'lch(25 0 none)'],
    [
      'color-mix(in oklch, oklch(0.1 0.2 30deg) 25%, oklch(0.5 0.6 70deg))',
      'oklch(0.4 0.5 60)',
    ],
    // no space named is oklab
    ['color-mix(oklab(0.1 0.2 0.3), oklab(0.5 0.6 0.7))', 'oklab(0.3 0.4 0.5)'],
    [
      'color-mix(oklab(0.1 0.2 0.3 / none), oklab(0.5 0.6 0.7 / none))',
      'oklab(0.3 0.4 0.5 / none)',
    ],
    // Tailwind 4's `bg-blue-500/50`
    [
      'color-mix(in oklab, oklch(62.3% 0.214 259.815) 50%, transparent)',
      'oklab(0.623 -0.037841 -0.210628 / 0.5)',
    ],
    // over contrast-color(), which is white or black
    [
      'color-mix(in srgb, contrast-color(blue) 100%, purple)',
      'color(srgb 1 1 1)',
    ],
  ];
  for (const [value, want] of cases) {
    assert.strictEqual(colorFormText(value), want, value);
  }
  // and what is drawn is the sRGB colour it always was
  assert.strictEqual(parseColor('color-mix(in srgb, red, blue)'), '#800080');
  assert.strictEqual(
    parseColor('color-mix(in display-p3, red, blue)'),
    parseColor('color-mix(in display-p3, red 50%, blue 50%)'),
  );
});

test('a relative colour computes to its function, and rgb(), hsl() and hwb() to color(srgb …) unclamped', () => {
  // CSS Color 5, 4: the channels of a legacy function's relative form need
  // not be in sRGB's gamut, so it is kept as color(srgb …), or in its own
  // form where a channel is none; the others keep their own function, and
  // take an origin of their own space as it is kept, past what sRGB holds
  const cases: [string, string][] = [
    ['rgb(from rebeccapurple r g b)', 'color(srgb 0.4 0.2 0.6)'],
    ['rgb(from rebeccapurple r calc(g * 2) 255)', 'color(srgb 0.4 0.4 1)'],
    ['rgb(from red calc(r * 2) g b)', 'color(srgb 2 0 0)'],
    ['rgb(from rebeccapurple r g none / alpha)', 'color(srgb 0.4 0.2 none)'],
    [
      'rgb(from rgb(from rebeccapurple r g b / calc(alpha + 0.5)) r g b / calc(alpha - 0.5))',
      'color(srgb 0.4 0.2 0.6 / 0.5)',
    ],
    ['hsl(from rebeccapurple h s l)', 'color(srgb 0.4 0.2 0.6)'],
    ['hsl(from rebeccapurple h s none)', 'hsl(270 50% none)'],
    ['hwb(from rebeccapurple h w w / w)', 'color(srgb 0.5 0.2 0.8)'],
    ['lab(from lab(25 20 50) l a b)', 'lab(25 20 50)'],
    ['lab(from lab(200 300 400 / 500%) l a b / alpha)', 'lab(100 300 400)'],
    [
      'lch(from lch(0.7 45 30 / 40%) 50 120 -400deg / -500)',
      'lch(50 120 320 / 0)',
    ],
    ['oklab(from oklab(2 3 4 / 500%) l a b / alpha)', 'oklab(1 3 4)'],
    ['oklch(from blue .5 .3 calc(0.25turn + 100grad))', 'oklch(0.5 0.3 180)'],
    [
      'color(from color(xyz 7 -20.5 100) xyz x y z)',
      'color(xyz-d65 7 -20.5 100)',
    ],
    [
      'color(from color(srgb-linear 0.25 0.5 0.75) srgb r g b)',
      'color(srgb 0.537099 0.735357 0.880825)',
    ],
    ['rgb(from contrast-color(blue) r g b)', 'color(srgb 1 1 1)'],
    [
      'rgb(from color-mix(in srgb, red, red) r g b / alpha)',
      'color(srgb 1 0 0)',
    ],
  ];
  for (const [value, want] of cases) {
    assert.strictEqual(colorFormText(value), want, value);
  }
});

test("a relative colour's origin and a mix read a colour past sRGB unclipped, carry its none, and take one colour alone", () => {
  const cases: [string, string][] = [
    // Lab at the top of its lightness is white to draw, and its channels
    // to a relative colour or a mix (WPT's relative-color-out-of-gamut)
    [
      'rgb(from lab(100 104.3 -50.9) r g b)',
      'color(srgb 1.5935 0.587759 1.40555)',
    ],
    [
      'hsl(from lab(100 104.3 -50.9) h s l)',
      'color(srgb 1.5935 0.587759 1.40555)',
    ],
    [
      'hsl(from color(display-p3 0 1 0) h s l / alpha)',
      'color(srgb -0.511605 1.01827 -0.310675)',
    ],
    [
      'color-mix(in hwb, lab(100 104.3 -50.9) 100%, rgb(0, 0, 0) 0%)',
      'color(srgb 1.5935 0.587759 1.40555)',
    ],
    // a grey a hair off white has no hue to lend a mix
    ['color-mix(in hsl, lch(100% 0 0), blue)', 'color(srgb 0.625 0.625 0.875)'],
    // an origin's `none` is the keyword's, in its own space and an analogous one
    ['hsl(from hsl(none 50% 50%) h s l)', 'hsl(none 50% 50%)'],
    ['hsl(from hwb(none 25% 25%) h s l)', 'hsl(none 50% 50%)'],
    // one colour alone, taken into the space
    ['color-mix(in hwb, hsl(none 50% 50%))', 'hwb(none 25% 25%)'],
    ['color-mix(in lch, lab(none 10 none))', 'lch(none 10 0)'],
  ];
  for (const [value, want] of cases) {
    assert.strictEqual(colorFormText(value), want, value);
  }
});

test('getComputedStyle reads each colour in the space its computed value keeps, through shorthands, inheritance and currentColor', async () => {
  const { node } = await render(
    '<style>' +
      '#a { color: oklch(62.3% 0.214 259.815); ' +
      'background-color: color-mix(in srgb, red, blue); ' +
      'border: 1px solid lab(50 20 -30); outline: 2px solid color(display-p3 1 0 0) }' +
      // a child inherits the colour as it is kept, and currentColor is it
      '#b { background-color: currentColor; border-top: 1px solid }' +
      '#c { color: color-mix(in srgb, currentColor, white) }' +
      // a shorthand, a keyword, a custom property, and the colours that
      // are legacy sRGB, which stay rgb()
      '#d { --brand: oklch(62.3% 0.214 259.815); ' +
      'background: color-mix(in oklab, var(--brand) 50%, transparent); ' +
      'border-color: #ff0000 hsl(120 100% 50%) rgb(from red r g b) lab(50 0 0); ' +
      'color: rebeccapurple; outline-color: color-mix(in lab, currentColor, white) }' +
      '#e { background-color: inherit; border-left-color: contrast-color(oklch(0.2 0.1 20)) }' +
      '#f { background-color: lab(50 20 -30); background-color: initial }' +
      '</style>' +
      '<div id="a"><div id="b"><p id="c">c</p></div></div>' +
      '<div id="d"><div id="e">e</div><div id="f">f</div></div>',
  );
  const el = view(node);
  const cs = (id: string) => el.computedStyle(findById(el.document, id)!)!;
  const a = cs('a');
  assert.strictEqual(a.color, 'oklch(0.623 0.214 259.815)');
  assert.strictEqual(a['background-color'], 'color(srgb 0.5 0 0.5)');
  for (const side of ['top', 'right', 'bottom', 'left']) {
    assert.strictEqual(a[`border-${side}-color`], 'lab(50 20 -30)', side);
  }
  assert.strictEqual(a['outline-color'], 'color(display-p3 1 0 0)');
  const b = cs('b');
  assert.strictEqual(b.color, 'oklch(0.623 0.214 259.815)');
  assert.strictEqual(b['background-color'], 'oklch(0.623 0.214 259.815)');
  assert.strictEqual(b['border-top-color'], 'oklch(0.623 0.214 259.815)');
  // currentColor in a mix in `color` is the inherited colour as it is
  // kept: that oklch() is past sRGB's blue, which its hex would have cut
  assert.strictEqual(cs('c').color, 'color(srgb 0.584666 0.749025 1.01142)');
  const d = cs('d');
  assert.strictEqual(
    d['background-color'],
    'oklab(0.623 -0.037841 -0.210628 / 0.5)',
  );
  assert.strictEqual(d['border-top-color'], 'rgb(255, 0, 0)');
  assert.strictEqual(d['border-right-color'], 'rgb(0, 255, 0)');
  assert.strictEqual(d['border-bottom-color'], 'color(srgb 1 0 0)');
  assert.strictEqual(d['border-left-color'], 'lab(50 0 0)');
  assert.strictEqual(d.color, 'rgb(102, 51, 153)');
  assert.match(
    d['outline-color'],
    /^lab\(\d+(\.\d+)? \d+(\.\d+)? -\d+(\.\d+)?\)$/,
  );
  const e = cs('e');
  assert.strictEqual(
    e['background-color'],
    'oklab(0.623 -0.037841 -0.210628 / 0.5)',
  );
  assert.strictEqual(e['border-left-color'], 'rgb(255, 255, 255)');
  assert.strictEqual(cs('f')['background-color'], 'rgba(0, 0, 0, 0)');
});

test('a colour field written alone, as an animation writes it, reads as the sRGB colour it holds', () => {
  // the source a field keeps is the field's only while it reads to the
  // field's value
  assert.strictEqual(
    cssomColor('#ff0000', 'oklch(0.5 0.1 200)', '#000000', null),
    'rgb(255, 0, 0)',
  );
  const drawn = parseColor('oklch(0.5 0.1 200)')!;
  assert.strictEqual(
    cssomColor(drawn, 'oklch(0.5 0.1 200)', '#000000', null),
    'oklch(0.5 0.1 200)',
  );
  // and currentColor in a mix is the element's colour as its own is kept
  assert.strictEqual(
    cssomColor(
      'color-mix(in lab, currentColor, currentColor)',
      null,
      parseColor('lab(40 10 20)')!,
      'lab(40 10 20)',
    ),
    'lab(40 10 20)',
  );
});

test("el.style keeps a contrast-color()'s colour with its calculations simplified", () => {
  assert.strictEqual(
    specifiedValue(
      'background-color',
      'contrast-color(color(srgb calc(0.5) calc(1 + 1 / 1) 1 / .5))',
    ),
    'contrast-color(color(srgb calc(0.5) calc(2) 1 / 0.5))',
  );
  assert.strictEqual(
    specifiedValue(
      'background-color',
      'contrast-color(HSL(calc(90deg + 50deg) 45% 42%))',
    ),
    'contrast-color(hsl(calc(140deg) 45% 42%))',
  );
  // and one with nothing to simplify is kept as written
  for (const value of [
    'contrast-color(lab(0.2 0.5 0.2))',
    'contrast-color(color(srgb 10 10 10))',
    'contrast-color(rgba(255, 255, 255, 0.2))',
    'contrast-color(rgb(from blue r g b))',
  ]) {
    assert.strictEqual(specifiedValue('background-color', value), undefined);
  }
});

test('a relative colour takes its origin into its function and reads its channels', () => {
  const cases: [string, string | null][] = [
    ['rgb(from red r g b)', '#ff0000'],
    // the keywords are the origin's channels, in any order
    ['rgb(from #800000 g r b)', '#008000'],
    // in the function's own ranges: `r` up to 255, `h` in degrees
    ['rgb(from red calc(r / 2) g b)', '#800000'],
    ['hsl(from red calc(h + 120) s l)', '#00ff00'],
    ['oklch(from green l c h)', '#008000'],
    ['lab(from green l a b)', '#008000'],
    ['color(from green display-p3 r g b)', '#008000'],
    ['color(from green xyz-d50 x y z)', '#008000'],
    // an alpha left out is the origin's, and `alpha` is it too
    ['rgb(from rgb(0 128 0 / 0.5) r g b)', 'rgba(0, 128, 0, 0.5)'],
    ['rgb(from red r g b / calc(alpha / 2))', 'rgba(255, 0, 0, 0.5)'],
    ['oklch(from green l c h / 50%)', 'rgba(0, 128, 0, 0.5)'],
    // a channel the function does not have, or one too few
    ['rgb(from red x g b)', null],
    ['rgb(from red r g)', null],
    ['rgb(from nope r g b)', null],
    // and a calculation stands for a number in an absolute colour too
    ['rgb(calc(255 / 2) 0 0)', '#800000'],
  ];
  for (const [value, want] of cases) {
    assert.strictEqual(parseColor(value), want, value);
  }
});

test('a math function in a channel comes to a percentage or an angle as well as a number', () => {
  const cases: [string, string | null][] = [
    // a percentage of a percentage's own type, resolved with no basis
    ['hsl(140 clamp(30%,45%,60%) 42%)', '#3b9b5b'],
    ['hsl(140 min(45%, 60%) 42%)', '#3b9b5b'],
    ['rgb(calc(50% + 10%) 0 0)', '#990000'],
    ['rgb(calc(100% / 2) 0 0 / calc(50%))', 'rgba(128, 0, 0, 0.5)'],
    // an angle in any of its units, in degrees
    ['hsl(calc(90deg + 50deg) 45% 42%)', '#3b9b5b'],
    ['hsl(calc(0.25turn + 50deg) 45% 42%)', '#3b9b5b'],
    // a comma inside a function is not the legacy form's
    ['rgb(min(255, 300) 0 0)', '#ff0000'],
    ['hsl(140, max(10%, 45%), 42%)', '#3b9b5b'],
    // one type throughout, and none a length
    ['hsl(140 clamp(30%, 45, 60%) 42%)', null],
    ['hsl(calc(90deg + 50%) 45% 42%)', null],
    ['rgb(calc(10px) 0 0)', null],
  ];
  for (const [value, want] of cases) {
    assert.strictEqual(parseColor(value), want, value);
  }
});

metric(
  'a relative colour from currentColor is worked out where it is used',
  async () => {
    const { el } = await renderWithBytes(
      '<html><head><style>body { margin: 0; color: #ff0000 }' +
        '#a { background-color: rgb(from currentColor g r b) }' +
        // an inherited one waits for the child's colour
        '#b { color: #800000; background-color: inherit }' +
        '#c { color: #ffff00; color: hsl(from currentColor 240 s l) }' +
        '</style></head><body><div id="a"><div id="b">b</div></div>' +
        '<p id="c">c</p></body></html>',
      {},
    );
    const style = (id: string) =>
      (boxOf(el, id) as unknown as { style: Record<string, unknown> }).style;
    assert.strictEqual(
      inkColor(style('a').backgroundColor as string, '#ff0000'),
      '#00ff00',
    );
    assert.strictEqual(
      inkColor(style('b').backgroundColor as string, '#800000'),
      '#008000',
    );
    // in `color` itself, currentColor is the inherited colour
    assert.strictEqual(style('c').color, '#0000ff');
  },
);

metric(
  'a color-mix() with currentColor in it mixes the colour where it is used',
  async () => {
    const { el, result } = await renderWithBytes(
      '<html><head><style>body { margin: 0; color: #ff0000 }' +
        '#a { color: #0000ff; height: 20px; ' +
        'background-color: color-mix(in srgb, currentColor 50%, #ff0000) }' +
        '#b { color: color-mix(in srgb, currentColor, #0000ff) }' +
        // `currentColor` in `color` is the inherited colour
        '#c { color: #0000ff; color: currentColor }' +
        'table { border-collapse: collapse; color: #0000ff } ' +
        'td { border: 10px solid color-mix(in srgb, currentColor 50%, #ff0000); ' +
        'padding: 0; width: 10px; height: 10px }' +
        '</style></head><body><div id="a"></div><p id="b">b</p><p id="c">c</p>' +
        '<table id="t"><tr><td></td></tr></table></body></html>',
      {},
    );
    const style = (id: string) =>
      (boxOf(el, id) as unknown as { style: Record<string, unknown> }).style;
    assert.strictEqual(style('b').color, '#800080');
    assert.strictEqual(style('c').color, '#ff0000');
    // drawn at all is part of it: an unread mix reaching the context throws
    const purple = async (x: number, y: number) => {
      const [r, g, b] = await pixelAt(result.ctx, x, y);
      return r > 110 && r < 145 && g < 20 && b > 110 && b < 145;
    };
    await waitFor(async () => assert.ok(await purple(5, 5), 'the background'));
    const table = boxOf(el, 't');
    assert.ok(await purple(3, Math.round(table.y) + 3), 'the collapsed border');
  },
);

metric(
  'custom properties set at every level of a deep tree read the nearest',
  async () => {
    // twenty levels, each setting one: the chain an element reads through is
    // folded once it is long, and has to answer as it did before
    let open = '';
    let close = '';
    for (let i = 0; i < 20; i += 1) {
      const set =
        i === 12
          ? '--gone: initial'
          : i === 3
            ? '--gone: 30px'
            : `--d${i}: ${i}px`;
      open += `<div style="${set}">`;
      close += '</div>';
    }
    const { el } = await renderWithBytes(
      '<html><head><style>:root { --top: #00ff00; --d5: 99px }</style></head><body>' +
        open +
        '<p id="p" style="color: var(--top); margin-left: var(--d5); ' +
        'margin-right: var(--d18); padding-left: var(--gone, 4px)">x</p>' +
        close +
        '</body></html>',
      {},
    );
    const style = (
      boxOf(el, 'p') as unknown as { style: Record<string, unknown> }
    ).style;
    assert.strictEqual(style.color, '#00ff00');
    // the nearer one wins over the root's
    assert.strictEqual(style.marginLeft, 5);
    assert.strictEqual(style.marginRight, 18);
    // and `initial` twelve levels down is none, over the one set at three
    assert.strictEqual(style.paddingLeft, 4);
  },
);

test("calc()'s constants: infinity, NaN, pi and e", () => {
  // CSS Values 4 names them, and Tailwind 4 writes a pill's radius as
  // `calc(infinity * 1px)`, which dropped the declaration: an infinity is
  // the largest length there is, and a NaN nought
  const ctx = { em: 20, rem: 16, vw: 1000, vh: 500, scale: 1 };
  const len = (v: string) => parseLength(v, ctx);
  assert.strictEqual(len('calc(infinity * 1px)'), 33554428);
  assert.strictEqual(len('calc(-infinity * 1px)'), -33554428);
  assert.strictEqual(len('calc(nan * 1px)'), 0);
  assert.ok(Math.abs((len('calc(pi * 1px)') as number) - Math.PI) < 1e-12);
  assert.ok(Math.abs((len('calc(e * 2px)') as number) - 2 * Math.E) < 1e-12);
  // a word that only starts like one is none
  assert.strictEqual(len('calc(ex * 1px)'), null);
  assert.strictEqual(len('calc(infinityx * 1px)'), null);
  assert.strictEqual(parseNumber('calc(infinity)'), 33554428);
});

test('the stepped, trigonometric, exponential and sign functions come to a value where no percentage is in them', async () => {
  // CSS Values 4, 10.4–10.8. Apple's hero is as wide as its height times
  // `tan(atan2(var(--p-width), 1px)) / tan(atan2(var(--p-height), 1px))`,
  // a length turned into a number, and was 0px wide
  const ctx = { em: 20, rem: 16, vw: 1000, vh: 500, scale: 1 };
  const len = (v: string) => parseLength(v, ctx);
  const near = (a: number | null | unknown, b: number, what: string) =>
    assert.ok(typeof a === 'number' && Math.abs(a - b) < 1e-9, `${what}: ${a}`);
  near(len('calc(100px * sin(30deg))'), 50, 'sin');
  near(len('calc(100px * cos(0.5turn))'), -100, 'cos');
  near(len('calc(100px * tan(atan(1)))'), 100, 'tan of an atan');
  near(len('calc(1px * tan(atan2(30px, 1px)))'), 30, 'a length made a number');
  near(len('calc(1px * tan(atan2(3em, 4px)))'), 15, 'of two units');
  near(
    parseNumber('calc(tan(atan2(1440px, 1px)) / tan(atan2(546px, 1px)))'),
    1440 / 546,
    'a ratio',
  );
  assert.strictEqual(len('hypot(30px, 40px)'), 50);
  assert.strictEqual(len('abs(-12px)'), 12);
  assert.strictEqual(len('calc(10px * sign(3em))'), 10);
  assert.strictEqual(len('calc(100px * pow(2, 3) / sqrt(4))'), 400);
  near(len('calc(10px * log(8, 2))'), 30, 'log');
  near(len('calc(10px * exp(0))'), 10, 'exp');
  // a step: nearest by default, the tie going up; and the four strategies
  assert.strictEqual(len('round(7.5px, 5px)'), 10);
  assert.strictEqual(len('round(up, 10.2px, 5px)'), 15);
  assert.strictEqual(len('round(down, 14px, 5px)'), 10);
  assert.strictEqual(len('round(to-zero, -14px, 5px)'), -10);
  assert.strictEqual(len('calc(10px * round(2.5))'), 30, 'a number steps by 1');
  assert.strictEqual(len('round(12px)'), null, 'a length says its step');
  assert.strictEqual(len('mod(-7px, 5px)'), 3, 'mod takes the sign of B');
  assert.strictEqual(len('rem(-7px, 5px)'), -2, 'rem the sign of A');
  // an angle is no length, a length times one is no value, and a
  // percentage is a different value at every width
  assert.strictEqual(len('atan2(1px, 1px)'), null);
  assert.strictEqual(len('calc(1px * atan(1))'), null);
  // and a percentage is of what layout resolves it against
  assert.strictEqual(resolve(parseLength('abs(-10%)', ctx)!, 400), 40);
  assert.strictEqual(len('hypot(3px, 4)'), null, 'of two types');
  assert.strictEqual(len('round(nearest 1px, 2px)'), null);
  // an angle where the caller reads angles: a transform's turn
  near(parseAngle('atan2(1, 1)'), 45, 'atan2 as an angle');
  near(parseAngle('calc(asin(1) / 2)'), 45, 'half of asin');
  near(parseAngle('calc(90deg * sin(30deg))'), 45, 'its own angle taken');
  // and a page's chain of custom properties, as Apple writes it
  const { node } = await render(
    '<body style="margin:0"><style>#m{height:5px;--p-width:1440px;' +
      '--p-height:546px;--hu:tan(atan2(var(--p-height),1px));' +
      '--wu:tan(atan2(var(--p-width),1px));--ar:calc(var(--wu)/var(--hu));' +
      'width:calc(var(--p-height)*var(--ar))}</style><div id="m"></div></body>',
    2000,
  );
  near(boxOf(view(node), 'm').width, 1440, "Apple's hero");
});

test('a registered custom property computes a tree-counting function as the element that holds it, in a keyframe as in its own declaration', async () => {
  // CSS Values 5, 9: sibling-index() is a number of the element, and a
  // registered property computes to its type. Never counted, the value
  // was no time at all and read back as written
  const { node } = await render(
    '<style>@property --t {syntax: "<time>"; inherits: false; initial-value: 0s}' +
      '@property --n {syntax: "<integer>"; inherits: false; initial-value: 0}' +
      '@keyframes k { from { --t: calc(2s * sibling-index()) } to { --t: 13s } }' +
      '#a { --n: sibling-count() } #b { animation: k 1000s step-end }</style>' +
      '<div><p id="a">a</p><p>-</p><p id="b">b</p></div>',
  );
  const el = view(node);
  const custom = (id: string, name: string) =>
    el.customProperty(findById(el.document, id)!, name);
  assert.strictEqual(custom('a', '--n'), '3', 'its own declaration');
  assert.strictEqual(custom('b', '--t'), '6s', 'a keyframe');
});

test('attr() reads an attribute into any property: as a string, a number with a unit, or a value of a type, with its fallback', async () => {
  // CSS Values 5, 7.7: a substitution as var() is, of the element's
  // attribute. Untyped it is a string; a unit makes a number a dimension;
  // type() parses it, var()s in it and all, and holds it to the syntax.
  // What it is not, or an attribute it does not have, is the fallback, and
  // a typed one with none leaves the property as though unset
  const { node } = await render(
    '<body style="margin:0"><style>@property --w {syntax: "<length>"; inherits: false; initial-value: 21px}' +
      ' div{height:5px} #s::before{content:"(" attr(data-x) ")"}</style>' +
      '<div id="u" data-w="12" style="width:attr(data-w px)"></div>' +
      '<div id="t" data-w="calc(10px + 3px)" style="width:attr(data-w type(<length>))"></div>' +
      '<div id="v" data-w="var(--w)" style="width:attr(data-w type(<length>), 1px)"></div>' +
      '<div id="f" data-w="red" style="width:attr(data-w type(<length>), 9px)"></div>' +
      '<div id="m" style="width:attr(gone px, 11px)"></div>' +
      '<div id="n" data-w="red" style="width:50px;width:attr(data-w type(<length>))"></div>' +
      '<p id="s" data-x="hi" style="margin:0"></p></body>',
  );
  const el = view(node);
  const width = (id: string) => boxOf(el, id).width;
  assert.strictEqual(width('u'), 12, 'a unit');
  assert.strictEqual(width('t'), 13, 'a type, its calc() computed');
  assert.strictEqual(width('v'), 21, 'a var() in the attribute');
  assert.strictEqual(width('f'), 9, 'not of the type: the fallback');
  assert.strictEqual(width('m'), 11, 'no attribute: the fallback');
  assert.strictEqual(width('n'), 400, 'none of either: as though unset');
  assert.strictEqual(
    el.computedStyle(findById(el.document, 's')!, 'before')?.['font-size'],
    el.computedStyle(findById(el.document, 's')!)?.['font-size'],
  );
  assert.match(drawnText(el), /\(hi\)/, 'a string in content');
});

test('an attr() of a missing attribute with no fallback is "" with no type, and invalid with raw-string', async () => {
  // CSS Values 5, 7.7: WPT's attr-all-types. The empty string is the
  // fallback only where no type is given
  const { node } = await render(
    '<body style="margin:0;font-family:monospace">' +
      '<p id="bare" style="font-family:attr(gone)"></p>' +
      '<p id="raw" style="font-family:attr(gone raw-string)"></p>' +
      '<p id="kept" data-f="serif" style="font-family:attr(data-f raw-string)"></p></body>',
  );
  const el = view(node);
  const family = (id: string) =>
    el.computedStyle(findById(el.document, id)!)?.['font-family'];
  assert.strictEqual(family('bare'), '""', 'no type: the empty string');
  assert.strictEqual(family('raw'), 'monospace', 'raw-string: as though unset');
  assert.strictEqual(
    family('kept'),
    '"serif"',
    'raw-string: the value, a string',
  );
});

test('an attribute in a cycle of attr()s has no value, whatever fallbacks the cycle holds: only an attr() outside it falls back', async () => {
  // CSS Values 5, 7.3: WPT's attr-cycle. Each attribute's value reads the
  // next, the last the first, each with a fallback: the cycle failed only
  // where it closed, and came to the fallback of the last attr() in it
  const { node } = await render(
    '<body style="margin:0"><style>div{height:5px}' +
      ' #three{width:attr(data-a type(<length>), 7px)}' +
      ' #bare{width:attr(data-a type(<length>), 8px)}</style>' +
      '<div id="three" data-a="attr(data-b type(<length>), 2px)"' +
      ' data-b="attr(data-c type(<length>), 3px)"' +
      ' data-c="attr(data-a type(<length>), 4px)"></div>' +
      '<div id="bare" data-a="attr(data-b type(<length>), 5px)"' +
      ' data-b="attr(data-a) attr(data-b)"></div>' +
      '<div id="none" style="width:attr(data-a type(<length>), 9px)"' +
      ' data-a="attr(data-b type(<length>), 6px)"></div></body>',
  );
  const el = view(node);
  const width = (id: string) => boxOf(el, id).width;
  assert.strictEqual(width('three'), 7, 'a cycle of three');
  assert.strictEqual(width('bare'), 8, 'closed by an untyped attr()');
  assert.strictEqual(width('none'), 6, 'no cycle: the fallback inside');
});

test('an attr() typed as a colour takes a light-dark() of two colours, which the scheme picks a branch of', async () => {
  // CSS Color 5, 7: WPT's attr-all-types. `<color>` was what parseColor
  // read, which takes no light-dark(), and the background was none
  const { node } = await render(
    '<body style="margin:0"><style>div{height:5px}' +
      ' #a{background-color:attr(data-c type(<color>))}' +
      ' #b{background-color:attr(data-c type(<color>), #00ff00)}</style>' +
      '<div id="a" data-c="light-dark(#333b3c, #efefec)"></div>' +
      '<div id="b" data-c="light-dark(#333b3c, 3px)"></div></body>',
  );
  const el = view(node);
  const style = (id: string) => el.computedStyle(findById(el.document, id)!)!;
  assert.strictEqual(style('a')['background-color'], 'rgb(51, 59, 60)');
  assert.strictEqual(
    style('b')['background-color'],
    'rgb(0, 255, 0)',
    'a branch that is no colour: the fallback',
  );
});

test("env() is the user agent's variable, its fallback where there is none, and invalid at computed-value time with neither", async () => {
  // CSS Environment Variables 1: a substitution as var() is, of what the
  // user agent defines — a safe area's inset, nothing on a desktop's
  // screen. Apple's header pads its content by `max(22px, var(--sk, env(
  // safe-area-inset-left)))`, and the whole declaration was dropped
  const { node } = await render(
    '<body style="margin:0"><style>div{height:5px}' +
      ' #pad{padding-left:max(22px, env(safe-area-inset-left))}' +
      ' #apple{--inset:var(--sk-inset, env(safe-area-inset-left));padding-left:max(22px, var(--inset))}' +
      ' #zero{width:30px;width:env(safe-area-inset-left, 50px)}' +
      ' #fallback{width:env(unknown, 30px)}' +
      ' #nested{width:env(unknown, env(other, var(--w)));--w:31px}' +
      ' #indexed{width:env(safe-area-inset-left 0, 12px)}' +
      ' #custom{--w:env(test, 100px);width:var(--w)}' +
      ' #none{width:40px;width:env(unknown)}' +
      ' #bad{width:15px;width:env(10px)}' +
      ' #bad2{width:16px;width:env(test -1, 5px)}' +
      ' #invalid{--v:env(nonexistent)}' +
      '</style><div id="pad"></div><div id="apple"></div><div id="zero"></div>' +
      '<div id="fallback"></div><div id="nested"></div><div id="indexed"></div>' +
      '<div id="custom"></div><div id="none"></div><div id="bad"></div>' +
      '<div id="bad2"></div><div id="invalid"></div></body>',
  );
  const el = view(node);
  const style = (id: string) => el.computedStyle(findById(el.document, id)!)!;
  assert.strictEqual(style('pad')['padding-left'], '22px');
  assert.strictEqual(style('apple')['padding-left'], '22px', "Apple's header");
  assert.strictEqual(boxOf(el, 'zero').width, 0, 'a safe area is 0px');
  assert.strictEqual(boxOf(el, 'fallback').width, 30, 'no such variable');
  assert.strictEqual(boxOf(el, 'nested').width, 31, 'a fallback substituted');
  assert.strictEqual(boxOf(el, 'indexed').width, 12, 'indices it has none of');
  assert.strictEqual(boxOf(el, 'custom').width, 100, 'in a custom property');
  assert.strictEqual(boxOf(el, 'none').width, 400, 'neither: unset');
  // what it names is judged as it is substituted (WPT's css-env/syntax,
  // indexed-env): no name, and a negative index, are invalid at
  // computed-value time, and unset
  assert.strictEqual(boxOf(el, 'bad').width, 400, 'no name');
  assert.strictEqual(boxOf(el, 'bad2').width, 400, 'a negative index');
  assert.strictEqual(style('invalid')['--v'] ?? '', '', 'guaranteed-invalid');
  // what WPT's css-env/at-supports and supports-script ask: a value with an
  // env() in it is not parsed until it is substituted, and is supported
  // where its env()s are well formed (null, which an @supports enters)
  assert.notStrictEqual(supportsCondition('(color: env(test))'), false);
  assert.notStrictEqual(supportsCondition('(top: env(test 0 1, 1px))'), false);
  assert.notStrictEqual(supportsCondition('(top: env(test,))'), false);
  assert.strictEqual(supportsCondition('(top: env())'), false);
  // and a head no variable can have is judged as it is substituted, as it
  // is parsed (WPT's indexed-env)
  assert.notStrictEqual(supportsCondition('(top: env(test1 test2))'), false);
  assert.notStrictEqual(supportsCondition('(top: env(test 0.1))'), false);
});

test("a typed attr()'s units are lowercase, and an attr() in a container's style() query reads the container", async () => {
  // a value parsed as a type is serialized as it was parsed: `3EM` is
  // `3em`; and what a `style()` feature compares with is the container's,
  // its attributes as much as its custom properties
  const { node } = await render(
    '<style>#d { --l: attr(data-l type(<length>)); --s: attr(data-l) }' +
      ' #c { --foo: bar }' +
      ' @container style(--foo: attr(data-foo type(<custom-ident>))) { #t { color: #008000 } }' +
      '</style><div id="d" data-l="3EM"></div>' +
      '<div id="c" data-foo="bar"><p id="t">t</p></div>' +
      '<div data-foo="baz" style="--foo: bar"><p id="f">f</p></div>',
  );
  const el = view(node);
  const style = (id: string) => el.computedStyle(findById(el.document, id)!)!;
  const tree = treeOf(el) as {
    styles: Map<unknown, { style: ComputedStyle }>;
  };
  const custom = (name: string) =>
    tree.styles.get(findById(el.document, 'd'))!.style.custom?.get(name);
  assert.strictEqual(custom('--l'), '3em');
  assert.strictEqual(custom('--s'), '"3EM"', 'a string as written');
  assert.strictEqual(style('t').color, 'rgb(0, 128, 0)');
  assert.notStrictEqual(style('f').color, 'rgb(0, 128, 0)', "another's");
});

test('what an attr() reads is tainted, and a tainted value as or in a URL makes its declaration invalid, through var(), a fallback, if() and a registered property', async () => {
  // CSS Values 5, 8.7.2: a style sheet cannot send an attribute's value
  // anywhere. The value an attr() substitutes is tainted, and so is the
  // whole of a substitution made with one — a custom property, a var(),
  // its fallback, an if() whose condition read one. As or in a url(), a
  // src(), or a string an image() or an image-set() takes as a URL, it
  // leaves the property as though unset, and nothing is asked for;
  // anywhere else it stands
  const u = 'https://does-not-exist.test/404.png';
  const leak = 'https://leak.test/token.png';
  const asked: string[] = [];
  const rows: [string, string][] = [
    ['set', 'background-image: image-set(attr(data-foo))'],
    ['shorthand', 'background: image-set(attr(data-foo))'],
    ['src', 'background-image: src(attr(data-foo))'],
    ['image', 'background-image: image(attr(data-foo))'],
    ['string', 'background-image: attr(data-foo)'],
    ['typed', 'background-image: attr(data-url type(*))'],
    ['var', 'background-image: image-set(var(--s))'],
    ['registered', 'background-image: image-set(var(--r))'],
    ['fallback', 'background-image: image-set(var(--none, attr(data-foo)))'],
    ['if', `background-image: if(style(--s): url(${leak}); else: none)`],
    [
      'whole',
      `--w: url("${leak}") type(attr(data-foo)); background-image: var(--w)`,
    ],
    [
      'list',
      `--l: linear-gradient(red, blue), image-set(attr(data-foo)); background-image: var(--l)`,
    ],
    [
      'untouched',
      `background-image: if(style(--t): url(${u}); else: attr(data-foo))`,
    ],
    ['beside', `background-image: url(${u}), attr(data-g type(<image>))`],
    ['colour', `background-image: image("${u}", attr(data-c type(<color>)))`],
  ];
  const { node } = await render(
    '<style>@property --r {syntax: "<string>"; inherits: false; initial-value: "x"}' +
      ` div { --s: attr(data-foo); --r: attr(data-foo); --t: 1;` +
      ` --x: image-set(attr(data-foo)) }</style>` +
      rows
        .map(
          ([id, css]) =>
            `<div id="${id}" data-foo="${leak}" data-url="url(${leak})"` +
            ` data-g="linear-gradient(#000000, #ffffff)" data-c="blue"` +
            ` style='${css}'></div>`,
        )
        .join(''),
    400,
    {
      onResource: (r: { url: string }) => {
        asked.push(r.url);
        return null;
      },
    },
  );
  const el = view(node);
  const image = (id: string) =>
    el.computedStyle(findById(el.document, id)!)!['background-image'];
  for (const id of [
    'set',
    'shorthand',
    'src',
    'image',
    'string',
    'typed',
    'var',
    'registered',
    'fallback',
    'if',
    'whole',
    'list',
  ]) {
    assert.strictEqual(image(id), 'none', id);
  }
  // a branch not taken reads nothing, and an untainted url beside a
  // tainted image, or a tainted colour in an image(), is no tainted URL
  assert.strictEqual(image('untouched'), `url("${u}")`);
  assert.strictEqual(
    image('beside'),
    `url("${u}"), linear-gradient(rgb(0, 0, 0), rgb(255, 255, 255))`,
  );
  assert.strictEqual(image('colour'), `image(url("${u}"), rgb(0, 0, 255))`);
  // what a custom property holds is its own to show
  assert.strictEqual(
    el.customProperty(findById(el.document, 'set')!, '--x'),
    `image-set("${leak}")`,
  );
  assert.ok(asked.includes(u), 'the untainted url is asked for');
  assert.ok(!asked.includes(leak), 'no tainted one is');
});

test("a tainted custom property is tainted where an element inherits it or a rule wins over an untainted one's", async () => {
  // attr-universal-selector.html: `*` sets the property to the URL, `div`
  // to the attribute, and the attribute's is the one that stands
  const u = 'https://does-not-exist.test/404.png';
  const { node } = await render(
    '<style>@property --s {syntax: "<string>"; inherits: true; initial-value: "e"}' +
      ` * { --s: "${u}" } div { --s: attr(data-foo) }` +
      ' div, p { background-image: image-set(var(--s)) }' +
      ` #free { --s: "${u}" }</style>` +
      `<div id="d" data-foo="${u}"><p id="kid"></p><p id="free"></p></div>`,
  );
  const el = view(node);
  const image = (id: string) =>
    el.computedStyle(findById(el.document, id)!)!['background-image'];
  assert.strictEqual(image('d'), 'none');
  // `*` sets the child its own, untainted
  assert.strictEqual(image('kid'), `image-set(url("${u}") 1dppx)`);
  assert.strictEqual(image('free'), `image-set(url("${u}") 1dppx)`);
});

test("a CSS-wide keyword a var()'s fallback leaves as a custom property's whole value is the property's keyword", async () => {
  // wide-keyword-fallback-002.html: `--color: var(--foo, unset)` kept the
  // word `unset` for its value, so `color: var(--color)` was `color: unset`
  // and the text its parent's black, where the property is its parent's
  // green. What each comes to is Chrome's
  const { customProperties } = await import('../../src/html/css/vars.js');
  const parent = customProperties(
    new Map([
      ['--c', 'green'],
      ['--r', '1px'],
      ['--w', 'red'],
    ]),
    null,
  );
  const registered = new Map([
    ['--r', { inherits: false, initial: '0px', syntax: '<length>' }],
  ]);
  const own = customProperties(
    new Map([
      ['--c', 'var(--none, unset)'],
      ['--i', 'var(--none, inherit)'],
      ['--n', 'var(--c, x) var(--none, initial)'],
      ['--c2', 'var(--none,  INHERIT )'],
      ['--c3', 'var(--none, var(--none, revert-layer))'],
      ['--r', 'var(--none, unset)'],
      ['--w', 'var(--none, initial)'],
      // read after the keyword is the property's
      ['--read', 'var(--c) var(--w, none)'],
    ]),
    parent,
    null,
    registered,
  );
  assert.strictEqual(own.get('--c'), 'green', 'unset inherits');
  assert.strictEqual(own.get('--i'), undefined, 'inherit, of none');
  assert.strictEqual(own.get('--n'), 'green initial', 'a part of a value');
  assert.strictEqual(parent.get('--c2'), undefined);
  assert.strictEqual(own.get('--c2'), undefined, 'any case, and spaces');
  assert.strictEqual(own.get('--c3'), undefined, 'a fallback of a fallback');
  assert.strictEqual(own.get('--r'), '0px', 'registered, not inherited');
  assert.strictEqual(own.get('--w'), undefined, 'initial is no value');
  assert.strictEqual(own.get('--read'), 'green none');

  const { node } = await render(
    '<style>.outer1 { --color: #00ff00 } .outer2 { --color: var(--foo, unset) }' +
      ' .inner { color: var(--color) }</style>' +
      '<div class="outer1"><div class="outer2"><div class="inner" id="i">x</div></div></div>',
  );
  const el = view(node);
  assert.strictEqual(
    el.computedStyle(findById(el.document, 'i')!)!.color,
    'rgb(0, 255, 0)',
  );
});

test('an inherited tainted custom property stays tainted, and an untainted one that reads a tainted one is tainted whole', async () => {
  const u = 'https://does-not-exist.test/404.png';
  const { node } = await render(
    '<style>#p { --s: attr(data-foo) } #c { --t: var(--s) }' +
      ' p { background-image: image-set(var(--s)) }' +
      ' #c { background-image: image-set(var(--t)) }</style>' +
      `<div id="p" data-foo="${u}"><p id="k"></p><span id="c"></span></div>`,
  );
  const el = view(node);
  const image = (id: string) =>
    el.computedStyle(findById(el.document, id)!)!['background-image'];
  assert.strictEqual(image('k'), 'none', 'inherited');
  assert.strictEqual(image('c'), 'none', 'through another');
});

test('background-image computes to the images as written, its urls, colours and resolutions serialized', async () => {
  // CSSOM, as Chrome answers getComputedStyle: a url as a url() of a
  // string, and so the strings image() and image-set() take, and a src()
  // as the url() it names; a
  // gradient's colours computed and its default direction and centre left
  // out; an image-set() option's resolution in dppx, 1dppx where it has none
  const u = 'https://does-not-exist.test/404.png';
  const rows: [string, string, string][] = [
    ['none', 'none', 'none'],
    ['url', `url(${u})`, `url("${u}")`],
    ['set', `image-set("${u}")`, `image-set(url("${u}") 1dppx)`],
    [
      'set2',
      `image-set("a.png" 1x, url(b.png) 2X type("image/png"), "c.png" 192dpi)`,
      'image-set(url("a.png") 1dppx, url("b.png") 2dppx type("image/png"), url("c.png") 2dppx)',
    ],
    ['src', `src("${u}")`, `url("${u}")`],
    [
      'srcmod',
      `src("${u}" referrer-policy(no-referrer) cross-origin(anonymous))`,
      `url("${u}" cross-origin(anonymous) referrer-policy(no-referrer))`,
    ],
    ['image', `image("${u}")`, `image(url("${u}"))`],
    [
      'linear',
      'linear-gradient(to bottom, black, WHITE 50%)',
      'linear-gradient(rgb(0, 0, 0), rgb(255, 255, 255) 50%)',
    ],
    [
      'to',
      'linear-gradient(to right, #f00, transparent)',
      'linear-gradient(to right, rgb(255, 0, 0), rgba(0, 0, 0, 0))',
    ],
    [
      'radial',
      'radial-gradient(circle at center, red, currentColor)',
      'radial-gradient(circle, rgb(255, 0, 0), currentcolor)',
    ],
    [
      'layers',
      `url(a.png), linear-gradient(45deg, red 10PX, blue)`,
      'url("a.png"), linear-gradient(45deg, rgb(255, 0, 0) 10px, rgb(0, 0, 255))',
    ],
  ];
  const { node } = await render(
    rows
      .map(
        ([id, css]) => `<div id="${id}" style='background-image:${css}'></div>`,
      )
      .join('') +
      `<p id="short" style='background: url(${u}) no-repeat red'></p>` +
      `<p id="many" style='background: url(a.png), none, red'></p>` +
      '<p id="bad" style=\'background-image:url(a.png);background-image:"b.png"\'></p>',
  );
  const el = view(node);
  const image = (id: string) =>
    el.computedStyle(findById(el.document, id)!)!['background-image'];
  for (const [id, , want] of rows) assert.strictEqual(image(id), want, id);
  assert.strictEqual(image('short'), `url("${u}")`);
  assert.strictEqual(image('many'), 'url("a.png"), none, none');
  // a string alone is no image: the declaration is invalid
  assert.strictEqual(image('bad'), 'url("a.png")');
});

test('font-family reads as its list was written, serialized as the engines serialize it', async () => {
  // Chrome 151's answers, each read back from that browser, but where WPT's
  // css-fonts/parsing/ has moved past it: a name of identifiers is bare
  // where none of its words reads as a keyword (`New Century Schoolbook`),
  // and a generic family's name in another case is quoted (`"Serif"`), as
  // Firefox 161, Safari 27.2 and Chrome's experimental runs read them on
  // wpt.fyi, and Chrome 158 does not yet. Not its answer
  // for `BlinkMacSystemFont`, which on a Mac alone comes back `"system-ui"`:
  // here a page reads the name it wrote, as WebKit has it.
  const lists: [string, string][] = [
    // an identifier needs no quotes, whatever it was written with
    ['Inter', 'Inter'],
    [`'Inter'`, 'Inter'],
    ['"Inter"', 'Inter'],
    [`'a1'`, 'a1'],
    [`'a-b'`, 'a-b'],
    [`'_'`, '_'],
    ['-foo', '-foo'],
    [`'-apple-system'`, '-apple-system'],
    [`'日本語'`, '日本語'],
    ['F\\6Fo', 'Foo'],
    // and so are identifiers a space joins, none of them a keyword
    ['Helvetica Neue', 'Helvetica Neue'],
    ['Helvetica \t  Neue', 'Helvetica Neue'],
    // anything else is a string
    [`'Helvetica  Neue'`, '"Helvetica  Neue"'],
    [`'  Foo'`, '"  Foo"'],
    [`'Foo, Bar'`, '"Foo, Bar"'],
    [`'1996'`, '"1996"'],
    [`'1a'`, '"1a"'],
    [`'-1a'`, '"-1a"'],
    [`'-'`, '"-"'],
    [`'--'`, '"--"'],
    ['--foo', '"--foo"'],
    [`'a.b'`, '"a.b"'],
    ['Foo serif', '"Foo serif"'],
    ['inherit Foo', '"inherit Foo"'],
    [`''`, '""'],
    [`'', serif`, '"", serif'],
    // and escaped as one
    [`'Foo"Bar'`, '"Foo\\"Bar"'],
    [`"Foo\\"Bar"`, '"Foo\\"Bar"'],
    [`"Foo'Bar"`, `"Foo'Bar"`],
    [`"a\\\\b"`, '"a\\\\b"'],
    [`'a\\1 b'`, '"a\\1 b"'],
    [`"a\\A b"`, '"a\\a b"'],
    [`'a\\\nb'`, 'ab'],
    // a generic family is a keyword bare, in any case, and a name quoted
    ['monospace', 'monospace'],
    ['MONOSPACE', 'monospace'],
    ['Sans-Serif', 'sans-serif'],
    ['SYSTEM-UI', 'system-ui'],
    ['Math', 'math'],
    ['Cursive', 'cursive'],
    ['FANTASY', 'fantasy'],
    [`'monospace'`, '"monospace"'],
    ['"sans-serif"', '"sans-serif"'],
    [`'system-ui'`, '"system-ui"'],
    [`'math'`, '"math"'],
    [`serif, 'serif'`, 'serif, "serif"'],
    ['monospace, monospace', 'monospace, monospace'],
    // quoted in another case it is no generic family, but reads as one bare
    [`'Serif'`, '"Serif"'],
    [`'MONOSPACE'`, '"MONOSPACE"'],
    [`'Sans-Serif'`, '"Sans-Serif"'],
    // what is no keyword to Chrome is a name, in its own case
    ['UI-Sans-Serif', 'UI-Sans-Serif'],
    [`'ui-serif'`, 'ui-serif'],
    ['Emoji', 'Emoji'],
    [`'emoji'`, 'emoji'],
    [`'none'`, 'none'],
    // a CSS-wide keyword and `default` would mean that, in any case
    [`'inherit'`, '"inherit"'],
    [`'INHERIT'`, '"INHERIT"'],
    [`'Initial'`, '"Initial"'],
    ['"unset"', '"unset"'],
    [`'Revert-Layer'`, '"Revert-Layer"'],
    [`'default'`, '"default"'],
    [`'Default'`, '"Default"'],
    // and a list is its names, with nothing after them
    ['Inter , Arial,serif', 'Inter, Arial, serif'],
    [
      `'Inter', 'Helvetica Neue', Arial, sans-serif`,
      'Inter, Helvetica Neue, Arial, sans-serif',
    ],
    [
      '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto',
      '-apple-system, BlinkMacSystemFont, Segoe UI, Roboto',
    ],
  ];
  const { node } = await render(
    '<style>' +
      lists.map(([list], i) => `#l${i} { font-family: ${list} }`).join('') +
      '</style>' +
      lists.map((_, i) => `<i id="l${i}"></i>`).join(''),
  );
  const el = view(node);
  lists.forEach(([list, want], i) => {
    assert.strictEqual(
      el.computedStyle(findById(el.document, `l${i}`)!)?.['font-family'],
      want,
      list,
    );
  });
});

test('a host may name what no sheet could, and reads as it named it', async () => {
  // its family is no declaration, so nothing dropped it for being no name
  const { node } = await render('<p id="p">a</p>', 400, {
    fontFamily: `Host 9, 'Segoe UI', serif`,
  });
  const el = view(node);
  assert.strictEqual(
    el.computedStyle(findById(el.document, 'p')!)?.['font-family'],
    '"Host 9", Segoe UI, serif',
  );
});

test('font-family takes what Chrome takes, and a name that is none drops the declaration', async () => {
  // Chrome 151's answers, each read back from that browser, by way of a sheet
  // and of `font`: null is a declaration it dropped, whose element kept the
  // rule before it. Each has a sheet of its own, since some leave a bracket
  // open
  const lists: [string, string | null][] = [
    // a generic family is a word alone, and only as the first word is it one
    ['serif Foo', null],
    ['monospace monospace', null],
    ['cursive serif', null],
    ['SERIF Foo', null],
    ['Foo, serif Bar', null],
    ['serif Foo, Bar', null],
    ['s\\65rif Foo', null],
    ['serif/**/Foo', null],
    ['-webkit-body Foo', null],
    ['Foo, -webkit-body Bar', null],
    ['Foo serif', '"Foo serif"'],
    ['Foo -webkit-body', '"Foo -webkit-body"'],
    ['serif\\ Foo', '"serif Foo"'],
    ['serif\\,Foo', '"serif,Foo"'],
    // what is no keyword to Chrome may have words after it
    ['emoji Foo', '"emoji Foo"'],
    ['fangsong Foo', '"fangsong Foo"'],
    ['ui-serif Foo', '"ui-serif Foo"'],
    ['-webkit-standard Foo', '"-webkit-standard Foo"'],
    ['-apple-system Foo', '"-apple-system Foo"'],
    ['-WEBKIT-BODY', '-webkit-body'],
    ['-Webkit-Body, Foo', '-webkit-body, Foo'],
    [`'-webkit-body'`, '-webkit-body'],
    // a CSS-wide keyword or `default` is no name in a list, or alone
    ['Inter, inherit', null],
    ['inherit, Foo', null],
    ['Foo, Initial', null],
    ['Foo, unset', null],
    ['Foo, revert', null],
    ['Foo, revert-layer', null],
    ['Foo, revert-rule', null],
    ['default', null],
    ['DEFAULT', null],
    ['Foo, default', null],
    ['default, Foo', null],
    ['d\\65 fault', null],
    ['Foo, \\69nherit', null],
    ['FirstName, Initial, LastName', null],
    // and it is one with a word beside it, or as a string
    ['initial Foo', '"initial Foo"'],
    ['revert-rule Foo', '"revert-rule Foo"'],
    ['Foo inherit', '"Foo inherit"'],
    ['default Foo', '"default Foo"'],
    ['Foo default', '"Foo default"'],
    ['inherit\\ Foo', '"inherit Foo"'],
    [`'inherit', Foo`, '"inherit", Foo'],
    [`Foo, 'default'`, 'Foo, "default"'],
    [`'revert-rule'`, '"revert-rule"'],
    [`'REVERT-RULE'`, '"REVERT-RULE"'],
    // a string is a name whole, with nothing beside it
    [`'Foo Bar' Baz`, null],
    [`Foo 'Bar'`, null],
    [`'Foo' 'Bar'`, null],
    [`'Foo''Bar'`, null],
    [`'Foo'Bar`, null],
    [`Foo'Bar'`, null],
    [`'Foo'/**/'Bar'`, null],
    ['"Lucida" Grande, sans-serif', null],
    [`'a\nb'`, null],
    [`"a\nb", Bar`, null],
    // nothing else makes a name
    ['Red/Black, sans-serif', null],
    ['Ahem!, sans-serif', null],
    ['test@foo, sans-serif', null],
    ['#POUND, sans-serif', null],
    ['Hawaii 5-0, sans-serif', null],
    ['1Foo', null],
    ['-1a', null],
    ['-', null],
    ['Foo-->', null],
    ['Foo(Bar)', null],
    ['generic(kai)', null],
    ['Foo,', null],
    [',Foo', null],
    ['Foo, , Bar', null],
    ['--foo', '"--foo"'],
    ['__foo', '__foo'],
    ['Foo/**/Bar', 'Foo Bar'],
    // an escape is a name's, and may hold what would have ended it
    ['Foo\\ Bar', 'Foo Bar'],
    ['Foo\\, Bar', '"Foo, Bar"'],
    ['Foo\\  Bar', '"Foo  Bar"'],
    ['Foo\\,Bar', '"Foo,Bar"'],
    ['Foo\\ Bar Baz', 'Foo Bar Baz'],
    ['Foo\\ Bar, serif', 'Foo Bar, serif'],
    ['Foo\\ , Bar', '"Foo ", Bar'],
    ['Foo\\,,Bar', '"Foo,", Bar'],
    ['Foo\\ ', '"Foo "'],
    ['\\ Foo', '" Foo"'],
    ['\\,', '","'],
    ['Foo\\\\', '"Foo\\\\"'],
    ['Foo\\\\, Bar', '"Foo\\\\", Bar'],
    ['Foo\\\\\\, Bar', '"Foo\\\\, Bar"'],
    ['Foo\\"Bar', '"Foo\\"Bar"'],
    ['Foo\\/Bar', '"Foo/Bar"'],
    ['Foo\\.Bar', '"Foo.Bar"'],
    ['Foo\\!', '"Foo!"'],
    ['Foo\\;', '"Foo;"'],
    ['Foo\\{Bar', '"Foo{Bar"'],
    ['Foo\\}Bar', '"Foo}Bar"'],
    ['Foo\\(Bar\\)', '"Foo(Bar)"'],
    ['Foo\\\tBar', '"Foo\\9 Bar"'],
    ['Foo\\ Bar !important', 'Foo Bar'],
    ['Foo\\  !important', '"Foo "'],
    ['\\1F600 Foo', '😀Foo'],
    // but for a line, which an escape cannot hold outside a string
    ['Foo\\\nBar', null],
    ['Foo\\\rBar', null],
    ['Foo\\\fBar', null],
    // an escaped digit starts a name, which a digit cannot, and so does a
    // hyphen where a name goes on after it
    ['\\31 996', '"1996"'],
    ['\\31 996 Foo', '"1996 Foo"'],
    ['Foo \\31 996', '"Foo 1996"'],
    ['-\\31 a', '"-1a"'],
    ['\\2d', '"-"'],
    ['\\2d foo', '-foo'],
    ['\\2d\\2d foo', '"--foo"'],
    // a string ends where its quote does, whatever comes before that
    [`'a\\'b'`, `"a'b"`],
    [`'a\\\\'`, '"a\\\\"'],
    [`'a\\\\', Bar`, '"a\\\\", Bar'],
    [`'a\\\\\\'b', Bar`, `"a\\\\'b", Bar`],
    [`'a\\,b'`, '"a,b"'],
    [`'Foo\\ Bar'`, 'Foo Bar'],
    [`'a\\62'`, 'ab'],
    [`'a\\\fb'`, 'ab'],
    [`'a\\\rb'`, 'ab'],
    [`'a\\\r\nb'`, 'ab'],
    ['F\\000006Fo', '"F\\6 Fo"'],
  ];
  const { node } = await render(
    lists
      .map(
        ([list], i) =>
          `<style>#l${i} { font-family: Before; font-family: ${list};\n}</style>` +
          `<style>#s${i} { font: 20px Before; font: italic 12px ${list};\n}</style>`,
      )
      .join('') +
      lists.map((_, i) => `<i id="l${i}"></i><i id="s${i}"></i>`).join(''),
  );
  const el = view(node);
  const read = (id: string) => el.computedStyle(findById(el.document, id)!)!;
  lists.forEach(([list, want], i) => {
    assert.strictEqual(read(`l${i}`)['font-family'], want ?? 'Before', list);
    const short = read(`s${i}`);
    assert.strictEqual(short['font-family'], want ?? 'Before', `font: ${list}`);
    // and a family that is none is a `font` that is none, size and all
    assert.strictEqual(short['font-size'], want ? '12px' : '20px', list);
    assert.strictEqual(short['font-style'], want ? 'italic' : 'normal', list);
  });
});

test('the end of a style attribute closes a string left open, and a backslash escapes nothing there', async () => {
  // Chrome 151's answers, as `font-family` and through `font`. Not its answer
  // for `Foo\` itself, `Foo�`, which here is no name
  const lists: [string, string | null][] = [
    [`'Foo`, 'Foo'],
    ['"Foo', 'Foo'],
    [`'Foo, Bar`, '"Foo, Bar"'],
    [`Foo, 'Bar`, 'Foo, Bar'],
    [`'a\\`, 'a'],
    [`'\\'`, `"'"`],
    [`'`, '""'],
    [`'Foo' 'Bar`, null],
  ];
  const attribute = (text: string) => text.replace(/"/g, '&quot;');
  const { node } = await render(
    lists
      .map(
        ([list], i) =>
          `<i id="l${i}" style="font-family: Before; font-family: ${attribute(list)}"></i>` +
          `<i id="s${i}" style="font: 12px Before; font: 12px ${attribute(list)}"></i>`,
      )
      .join(''),
  );
  const el = view(node);
  lists.forEach(([list, want], i) => {
    for (const id of [`l${i}`, `s${i}`]) {
      assert.strictEqual(
        el.computedStyle(findById(el.document, id)!)?.['font-family'],
        want ?? 'Before',
        `${id}: ${list}`,
      );
    }
  });
});

test('a family reaches the text engine as what it names, and one with a comma in it not at all', async () => {
  // Chrome matches no face for `'Courier New, Arial'` and goes on to the next
  // name, which its widths say, where a list split at its commas had handed
  // the engine two families the page never wrote
  const lists: [string, string, string?][] = [
    ['Foo\\ Bar, serif', 'Foo Bar, serif'],
    ['Foo\\  Bar, serif', 'Foo  Bar, serif'],
    [`'F\\6Fo', serif`, 'Foo, serif'],
    [`'a\\'b', serif`, `a'b, serif`],
    [`'Foo\\\nBar', serif`, 'FooBar, serif'],
    ['\\31 996, serif', '1996, serif'],
    ['Courier   New, serif', 'Courier New, serif'],
    ['SERIF', 'serif'],
    ['Foo, s\\65rif', 'Foo, serif'],
    // past a name with a comma in it, however it was written
    ['Foo\\, Bar, serif', 'serif'],
    [`'Courier New, Arial', serif`, 'serif'],
    [`Foo, 'a,b', serif`, 'Foo, serif'],
    // and to the document's own font where nothing else is left, as a list
    // that ends in no generic family goes
    ['Foo\\,Bar', 'Host Sans'],
    [`''`, 'Host Sans'],
    ['Foo\\ Bar', 'Foo Bar, Host Sans'],
    // a generic family in any case is the end of a list
    ['BlinkMacSystemFont', 'BlinkMacSystemFont'],
    ['UI-Serif', 'UI-Serif'],
    // and a generic family quoted is a family's name, which no face has here,
    // so the engine is asked for none: kept for one that comes to answer it,
    // marked apart from the generic (CSS Fonts 4, 2.1)
    [`'serif'`, 'Host Sans', '\u0002serif, Host Sans'],
  ];
  const { node } = await render(
    '<style>' +
      lists.map(([list], i) => `#l${i} { font-family: ${list} }`).join('') +
      '</style>' +
      lists.map((_, i) => `<i id="l${i}">a</i>`).join(''),
    400,
    { fontFamily: 'Host Sans' },
  );
  const el = view(node);
  lists.forEach(([list, want, written = want], i) => {
    const box = boxOf(el, `l${i}`) as unknown as { style: ComputedStyle };
    assert.strictEqual(box.style.fontFamily, want, list);
    assert.strictEqual(box.style.familyWritten, written, list);
  });
});

test('every reader of a family reads it the one way', () => {
  // a drawing's text
  const shape = {
    units: { em: 16, rem: 16, vw: 0, vh: 0, scale: 1 },
    color: '#000000',
    scheme: 'light' as const,
  };
  const family = (value: string) => shapeValue('font-family', value, shape);
  assert.strictEqual(family('Foo\\ Bar, serif'), '"Foo Bar", serif');
  // which a list trims, and an engine's name is the same
  assert.strictEqual(family('Foo\\ '), '"Foo"');
  assert.strictEqual(family(`'a\\'b'`), `"a'b"`);
  for (const list of ['serif Foo', 'Foo, inherit', `'Foo' Bar`, `'a'b'`]) {
    assert.strictEqual(family(list), null, list);
  }
  assert.strictEqual(shapeFont('12px Foo\\ ', shape)?.['font-family'], '"Foo"');
  // a page's `document.fonts`
  assert.strictEqual(fontQuery('12px serif Foo'), null);
  assert.strictEqual(fontQuery('12px Foo, default'), null);
  assert.strictEqual(fontQuery(`12px 'Foo' Bar`), null);
  assert.deepStrictEqual(
    fontQuery(`12px Foo\\ Bar, 'a\\'b', 'c, d', 'serif', SERIF`)?.families,
    // a string's generic name is a family of its own, keyed as a face's is
    ['Foo Bar', `a'b`, 'c, d', '\u0002serif'],
  );
  // and a `@font-face`, whose name the list it is matched with has to read
  // the same
  const face = (name: string) =>
    parseStylesheet(`@font-face { font-family: ${name}; src: url(a.ttf) }`)
      .fontFaces[0]?.family;
  assert.strictEqual(face('Foo\\ Bar'), 'Foo Bar');
  assert.strictEqual(face('Foo  Bar'), 'Foo Bar');
  assert.strictEqual(face('Foo\\ '), 'Foo');
  assert.strictEqual(face(`'Foo Bar'`), 'Foo Bar');
  assert.strictEqual(face(`'a\\'b'`), `a'b`);
  assert.strictEqual(face('\\31 996'), '1996');
  // a generic family's name, a list, or none
  assert.strictEqual(face('serif'), undefined);
  assert.strictEqual(face('serif Foo'), undefined);
  assert.strictEqual(face('Foo, Bar'), undefined);
  assert.strictEqual(face(`'Foo, Bar'`), undefined);
  assert.strictEqual(face('Foo\\,Bar'), undefined);
  assert.strictEqual(face(`'Foo' Bar`), undefined);
  assert.strictEqual(face('inherit'), undefined);
});

test('an escape holds what it escapes wherever a value is split or trimmed', () => {
  assert.deepStrictEqual(splitCommas('Foo\\, Bar, Baz'), ['Foo\\, Bar', 'Baz']);
  assert.deepStrictEqual(splitCommas(`'a\\\\', b`), [`'a\\\\'`, 'b']);
  assert.deepStrictEqual(splitCommas(`'a\\', b', c`), [`'a\\', b'`, 'c']);
  assert.deepStrictEqual(splitCommas('Foo\\\\, Bar'), ['Foo\\\\', 'Bar']);
  assert.deepStrictEqual(splitValue('Foo\\ Bar Baz'), ['Foo\\ Bar', 'Baz']);
  assert.deepStrictEqual(splitValue(`'a\\\\' b`), [`'a\\\\'`, 'b']);
  assert.strictEqual(trimValue('  Foo\\  '), 'Foo\\ ');
  assert.strictEqual(trimValue('  Foo\\\\  '), 'Foo\\\\');
  assert.strictEqual(trimValue('  Foo\\\\\\  '), 'Foo\\\\\\ ');
  assert.strictEqual(trimValue('  Foo\\'), 'Foo\\');
  assert.strictEqual(trimValue('  Foo  '), 'Foo');
  assert.strictEqual(trimValue(' \n '), '');
});

test('an escaped digit that starts an identifier stays one, in any property', async () => {
  // Chrome 151's answers: a length is not an identifier that reads like one,
  // and what a digit after a `#` or a resolved hyphen starts is what it was
  const { node } = await render(
    '<style>' +
      '#a { width: 50px; width: \\31 00px }' +
      '#b { color: red; color: #\\31 23 }' +
      '#c { display: block; display: \\2d webkit-box }' +
      '</style><div id="a"></div><div id="b"></div><div id="c"></div>',
  );
  const el = view(node);
  const read = (id: string) => el.computedStyle(findById(el.document, id)!)!;
  assert.strictEqual(read('a').width, '50px');
  assert.strictEqual(read('b').color, 'rgb(17, 34, 51)');
  assert.strictEqual(read('c').display, '-webkit-box');
  assert.strictEqual(
    parseDeclarations('--x: \\31 a').find((d) => d.prop === '--x')?.value,
    '\\31 a',
  );
});

test('where no sheet named a family it reads as the host named one, and the host’s code face as what it stands for', async () => {
  // Chrome answers the font its settings name, `Times`, and `monospace` for
  // what its UA sheet sets in that generic, whichever face it comes to
  const { node } = await render(
    '<style>.shorthand { font: italic 12px/2 "Page Face" }' +
      '@font-face { font-family: Loaded; src: url(a.ttf) }</style>' +
      '<p id="p">a</p><a id="a" href="#">a</a><h1 id="h">a</h1>' +
      '<pre id="pre">a</pre><code id="code">a</code><kbd id="kbd">a</kbd>' +
      '<textarea id="field"></textarea>' +
      '<pre id="inherits" style="font-family: inherit">a</pre>' +
      '<pre id="initial" style="font-family: initial">a</pre>' +
      '<div style="font-family: Outer"><pre id="own">a</pre><b id="b">a</b></div>' +
      '<div class="shorthand" id="short">a</div>' +
      '<font id="face" face="Foo Bar, Arial">a</font>' +
      '<div id="declared" style="font-family: Loaded">a</div>' +
      '<div id="vars" style="--f: Inter, \'Helvetica Neue\'; font-family: var(--f)">a</div>',
    400,
    {
      fontFamily: `Host Sans, 'Segoe UI', serif`,
      monoFamily: `"Host Mono", monospace`,
    },
  );
  const el = view(node);
  const family = (id: string) =>
    el.computedStyle(findById(el.document, id)!)?.['font-family'];
  const host = 'Host Sans, Segoe UI, serif';
  for (const id of ['p', 'a', 'h', 'inherits', 'initial']) {
    assert.strictEqual(family(id), host, id);
  }
  for (const id of ['pre', 'code', 'kbd', 'field', 'own']) {
    assert.strictEqual(family(id), 'monospace', id);
  }
  assert.strictEqual(family('b'), 'Outer', 'inherited');
  // a list the sheet ended goes on to the document's family, and reads as
  // it ended
  assert.strictEqual(
    (boxOf(el, 'b') as unknown as { style: ComputedStyle }).style.fontFamily,
    `Outer, Host Sans, 'Segoe UI', serif`,
  );
  assert.strictEqual(family('short'), 'Page Face', 'through `font`');
  assert.strictEqual(family('face'), 'Foo Bar, Arial', 'through `face`');
  assert.strictEqual(family('vars'), 'Inter, Helvetica Neue');
  // a face of its own that has not loaded, which the list leaves out
  assert.strictEqual(family('declared'), 'Loaded');
  assert.ok(
    !(
      boxOf(el, 'declared') as unknown as { style: ComputedStyle }
    ).style.fontFamily.includes('Loaded'),
    'the engine is handed none of it yet',
  );
  assert.strictEqual(
    el.computedStyle(findById(el.document, 'p')!, 'before')?.['font-family'],
    host,
  );
});

/** What `font` reads of an element with `own` for its style, in a parent with
 *  `parent` for its, under `font: 16px Times`, which is what Chrome's unstyled
 *  element reads. */
async function fontsOf(
  cases: readonly (readonly [own: string, parent?: string])[],
): Promise<(string | undefined)[]> {
  const { node } = await render(
    '<div style="font: 16px Times">' +
      cases
        .map(
          ([own, parent = ''], i) =>
            `<div style="${parent}"><div id="f${i}" style="${own}">a</div></div>`,
        )
        .join('') +
      '</div>',
  );
  const el = view(node);
  return cases.map(
    (_, i) => el.computedStyle(findById(el.document, `f${i}`)!)?.font,
  );
}

test('font reads as its longhands come to, in the order every engine writes them', async () => {
  // what Chrome 151, Firefox 153 and WebKit 26 read of each, on a test page
  const cases: [string, string][] = [
    ['', '16px Times'],
    [
      'font: italic bold 16px/20px Inter, serif',
      'italic 700 16px / 20px Inter, serif',
    ],
    [`font: 13px 'Helvetica Neue'`, '13px Helvetica Neue'],
    ['font: 12px monospace', '12px monospace'],
    [`font-family: 'monospace'`, '16px "monospace"'],
    ['font-family: Inter, sans-serif', '16px Inter, sans-serif'],
    [
      'font: italic small-caps 700 condensed 12px/1.5 Georgia, serif',
      'italic small-caps 700 condensed 12px / 18px Georgia, serif',
    ],
    ['font: normal normal normal normal 12px serif', '12px serif'],
    ['font: 150% serif', '24px serif'],
    ['font: 12px/normal serif', '12px serif'],
    ['font-style: italic', 'italic 16px Times'],
    ['font-style: oblique', 'oblique 16px Times'],
    ['font-variant-caps: small-caps', 'small-caps 16px Times'],
    ['font-variant: small-caps', 'small-caps 16px Times'],
    ['font-weight: 400', '16px Times'],
    ['font-weight: 300', '300 16px Times'],
    ['font-weight: bold', '700 16px Times'],
    ['font-weight: bolder', '700 16px Times'],
    ['font-weight: 450', '450 16px Times'],
    // the width each keyword is, whichever way it was written
    ['font-stretch: ultra-condensed', 'ultra-condensed 16px Times'],
    ['font-stretch: 62.5%', 'extra-condensed 16px Times'],
    ['font-stretch: 75%', 'condensed 16px Times'],
    ['font-stretch: calc(50% + 25%)', 'condensed 16px Times'],
    ['font-stretch: 87.5%', 'semi-condensed 16px Times'],
    ['font-stretch: 100%', '16px Times'],
    ['font-stretch: normal', '16px Times'],
    ['font-stretch: 112.5%', 'semi-expanded 16px Times'],
    ['font-stretch: 125%', 'expanded 16px Times'],
    ['font-stretch: 150%', 'extra-expanded 16px Times'],
    ['font-stretch: 200%', 'ultra-expanded 16px Times'],
    ['font: semi-expanded 12px serif', 'semi-expanded 12px serif'],
    // a line height in pixels, whatever it was written in
    ['line-height: 1.5', '16px / 24px Times'],
    ['line-height: 150%', '16px / 24px Times'],
    ['line-height: 22px', '16px / 22px Times'],
    ['line-height: 2em', '16px / 32px Times'],
    ['line-height: calc(10px + 4px)', '16px / 14px Times'],
    ['line-height: 0', '16px / 0px Times'],
    ['line-height: normal', '16px Times'],
    ['font-size: 13px; line-height: 1.37', '13px / 17.81px Times'],
    ['font-size: 13.5px', '13.5px Times'],
    ['font-size: 0', '0px Times'],
    ['font-size: 1.25em', '20px Times'],
    // what it does not set
    ['letter-spacing: 1px', '16px Times'],
    ['text-rendering: optimizeLegibility', '16px Times'],
    ['font-synthesis: none', '16px Times'],
    ['font-palette: dark', '16px Times'],
    ['display: none; font: 12px serif', '12px serif'],
  ];
  const read = await fontsOf(cases.map(([own]) => [own]));
  cases.forEach(([own, want], i) => assert.strictEqual(read[i], want, own));
});

test('font-weight and font-style compute a calculation and an angle as every engine does', async () => {
  const cases: [own: string, prop: string, want: string][] = [
    ['font-weight: calc(100)', 'font-weight', '100'],
    // a calculation held to the range, where a number past it is refused
    ['font-weight: calc(sign(1rem - 1px) * 10000)', 'font-weight', '1000'],
    ['font-weight: calc(sign(1rem - 1px) * -10000)', 'font-weight', '1'],
    ['font-weight: 300; font-weight: 1001', 'font-weight', '300'],
    // the table of CSS Fonts 4, 2.2, a weight past either end kept
    ['font-weight: lighter', 'font-weight', '100'],
    ['font-weight: bolder', 'font-weight', '700'],
    ['font-style: oblique 10deg', 'font-style', 'oblique 10deg'],
    ['font-style: oblique -14deg', 'font-style', 'oblique -14deg'],
    ['font-style: oblique', 'font-style', 'oblique'],
    ['font-style: oblique 0deg', 'font-style', 'normal'],
    ['font-style: oblique calc(10deg - 10deg)', 'font-style', 'normal'],
    ['font-style: oblique 10grad', 'font-style', 'oblique 9deg'],
    ['font-style: oblique calc(100deg)', 'font-style', 'oblique 90deg'],
    ['font-style: oblique calc(-100deg)', 'font-style', 'oblique -90deg'],
    ['font-style: italic; font-style: oblique 91deg', 'font-style', 'italic'],
    [
      'font-style: oblique calc(sign(1rem - 1px) * 10deg)',
      'font-style',
      'oblique 10deg',
    ],
    ['font-style: oblique 20deg; font: 12px serif', 'font-style', 'normal'],
    ['font-style: oblique 20deg', 'font', 'oblique 20deg 16px Times'],
  ];
  const { node } = await render(
    '<div style="font: 16px Times">' +
      cases
        .map(([own], i) => `<div id="f${i}" style="${own}">a</div>`)
        .join('') +
      '</div>',
  );
  const el = view(node);
  cases.forEach(([own, prop, want], i) => {
    const style = el.computedStyle(findById(el.document, `f${i}`)!) as
      Record<string, string> | undefined;
    assert.strictEqual(style?.[prop], want, `${prop} of ${own}`);
  });
});

test("bolder and lighter go by the parent's weight, as CSS Fonts 4's table has them", async () => {
  const table: [base: number, lighter: string, bolder: string][] = [
    [99, '99', '400'],
    [100, '100', '400'],
    [349, '100', '400'],
    [350, '100', '700'],
    [549, '100', '700'],
    [550, '400', '900'],
    [749, '400', '900'],
    [750, '700', '900'],
    [900, '700', '900'],
    [901, '700', '901'],
  ];
  const { node } = await render(
    table
      .map(
        ([base], i) =>
          `<div style="font-weight: ${base}"><i id="l${i}" style="font-weight: lighter">a</i><b id="b${i}" style="font-weight: bolder">b</b></div>`,
      )
      .join(''),
  );
  const el = view(node);
  const weight = (id: string) =>
    (el.computedStyle(findById(el.document, id)!) as Record<string, string>)[
      'font-weight'
    ];
  table.forEach(([base, lighter, bolder], i) => {
    assert.strictEqual(weight(`l${i}`), lighter, `lighter of ${base}`);
    assert.strictEqual(weight(`b${i}`), bolder, `bolder of ${base}`);
  });
});

test('font reads nothing where a longhand has a value it has no way to say', async () => {
  // all three engines' answer, but for the two WebKit has no property for,
  // `font-variant-emoji` and `font-language-override`
  const own = [
    'font-stretch: 80%',
    'font-stretch: 110%',
    'font-stretch: 60%',
    'font-variant-numeric: tabular-nums',
    'font-variant-ligatures: none',
    'font-variant-ligatures: no-common-ligatures',
    'font-variant-ligatures: common-ligatures',
    'font-variant-position: sub',
    'font-variant-caps: all-small-caps',
    'font-variant-caps: petite-caps',
    'font-variant-caps: unicase',
    'font-variant-caps: titling-caps',
    'font-kerning: none',
    'font-kerning: normal',
    `font-feature-settings: 'tnum'`,
    `font-feature-settings: 'tnum' 0`,
    'font-variant-east-asian: jis78',
    'font-variant-east-asian: ruby full-width jis78',
    'font-variant-alternates: historical-forms',
    'font-variant-alternates: HISTORICAL-FORMS',
    'font-variant-alternates: stylistic(a) swash(b)',
    'font-variant-alternates: styleset(a, b)',
    'font-variant-emoji: text',
    'font-variant-emoji: emoji',
    'font-variant-emoji: unicode',
    'font-size-adjust: 0.5',
    'font-size-adjust: 0',
    'font-size-adjust: from-font',
    'font-size-adjust: cap-height 0.5',
    'font-size-adjust: cap-height from-font',
    'font-size-adjust: calc(0.25 + 0.25)',
    `font-variation-settings: 'wght' 500`,
    `font-variation-settings: 'wght' 500, 'wdth' 90`,
    `font-variation-settings: 'wght'500`,
    `font-variation-settings: 'wght' -1.5`,
    `font-variation-settings: 'wght' calc(1 + 1)`,
    'font-optical-sizing: none',
    'font-optical-sizing: NONE',
    `font-language-override: 'SRB'`,
    `font-language-override: 'S'`,
    'font-variant: none',
    'font-variant: jis78',
    'font-variant: emoji',
    'font-variant: small-caps tabular-nums',
    'font-variant: styleset(a, b) small-caps',
    // set after a `font`, which has no say then
    'font: 12px serif; font-variant-numeric: tabular-nums',
    'font: 12px serif; font-size-adjust: 0.5',
    // what `font-variant` leaves of a longhand it does not set
    'font-size-adjust: 0.5; font-variant: normal',
    // a bit of the field, and not all of it
    'font-size-adjust: 0.5; font-optical-sizing: none; font-size-adjust: initial',
  ];
  const read = await fontsOf(own.map((s) => [s]));
  own.forEach((s, i) => assert.strictEqual(read[i], '', s));
});

test('a value a longhand of font does not take, or its initial one, leaves font to read', async () => {
  const own = [
    'font-size-adjust: banana',
    'font-size-adjust: -1',
    'font-size-adjust: 0.5 cap-height',
    'font-size-adjust: cap-height',
    'font-size-adjust: banana 0.5',
    'font-size-adjust: cap-height 0.5 0.5',
    'font-size-adjust: none',
    'font-size-adjust: NONE',
    'font-optical-sizing: banana',
    'font-optical-sizing: auto',
    'font-optical-sizing: AUTO',
    `font-variation-settings: 'wght'`,
    `font-variation-settings: 'wg' 500`,
    `font-variation-settings: 'wght' on`,
    'font-variation-settings: normal',
    'font-variant-east-asian: banana',
    'font-variant-east-asian: jis78 jis83',
    'font-variant-east-asian: full-width proportional-width',
    'font-variant-east-asian: normal',
    'font-variant-alternates: banana',
    'font-variant-alternates: stylistic(1)',
    'font-variant-alternates: swash(a, b)',
    'font-variant-alternates: swash(a) swash(b)',
    'font-variant-alternates: swash()',
    'font-variant-alternates: normal',
    'font-variant-emoji: banana',
    'font-variant-emoji: normal',
    'font-language-override: SRB',
    `font-language-override: 'TOOLONG'`,
    `font-language-override: ''`,
    'font-language-override: normal',
    'font-variant: jis78 jis83',
    'font-variant: none jis78',
    'font-variant: normal jis78',
    'font-variant: normal',
    'font-variant-numeric: normal',
    'font-variant-ligatures: normal',
    'font-feature-settings: normal',
    'font-kerning: auto',
  ];
  const read = await fontsOf(own.map((s) => [s]));
  own.forEach((s, i) => assert.strictEqual(read[i], '16px Times', s));
});

test('font sets back all it cannot say, and those it cannot say inherit', async () => {
  const twelve = '12px serif';
  const sets = [
    `font-feature-settings: 'tnum'`,
    'font-kerning: none',
    'font-variant-numeric: tabular-nums',
    'font-variant-ligatures: none',
    'font-variant-position: sub',
    'font-variant-caps: all-small-caps',
    'font-stretch: 80%',
    'font-size-adjust: .5',
    `font-variation-settings: 'wght' 500`,
    'font-optical-sizing: none',
    'font-variant-east-asian: jis78',
    'font-variant-alternates: historical-forms',
    'font-variant-emoji: text',
    `font-language-override: 'SRB'`,
  ];
  const cases: [own: string, parent: string, want: string][] = [
    ...sets.flatMap((set): [string, string, string][] => [
      [`${set}; font: 12px serif`, '', twelve],
      ['font: 12px serif', set, twelve],
      ['', set, ''],
      ['font: inherit', set, ''],
      ['font: unset', set, ''],
    ]),
    // each property by itself, the others in the field left as they were
    ['font-size-adjust: none', 'font-size-adjust: .5', '16px Times'],
    ['font-size-adjust: initial', 'font-size-adjust: .5', '16px Times'],
    ['font-size-adjust: unset', 'font-size-adjust: .5', ''],
    ['font-size-adjust: inherit', 'font-size-adjust: .5', ''],
    ['font-variant-numeric: unset', 'font-variant-numeric: tabular-nums', ''],
    [
      'font-variant-numeric: initial',
      'font-variant-numeric: tabular-nums',
      '16px Times',
    ],
    ['font-kerning: unset', 'font-kerning: none', ''],
    ['font-feature-settings: unset', `font-feature-settings: 'tnum'`, ''],
    [
      'font-optical-sizing: auto; font-size-adjust: inherit',
      'font-optical-sizing: none',
      '16px Times',
    ],
    // what `inherit` has to bring back: a field an element inherited is the
    // parent's already, until something earlier on it says otherwise
    [
      `font-feature-settings: normal; font: inherit`,
      `font-feature-settings: 'tnum'`,
      '',
    ],
    ['font-size-adjust: none; font: inherit', 'font-size-adjust: .5', ''],
    ['font-size-adjust: .5; font: inherit', '', '16px Times'],
    [`font-feature-settings: 'tnum'; font: inherit`, '', '16px Times'],
    [
      'font-variant-east-asian: normal; font-variant: inherit',
      'font-variant-east-asian: jis78',
      '',
    ],
    ['font-variant-east-asian: jis78; font-variant: inherit', '', '16px Times'],
    // `font-variant` sets back the three it stands for and no others
    ['font-variant-east-asian: jis78; font-variant: normal', '', '16px Times'],
    [
      'font-variant: normal',
      'font-variant-numeric: tabular-nums',
      '16px Times',
    ],
    ['font-variant-east-asian: jis78; font-variant: none', '', ''],
    ['font-variant: inherit', 'font-variant-east-asian: jis78', ''],
    [
      'font-size-adjust: none; font-variant: inherit',
      'font-size-adjust: .5',
      '16px Times',
    ],
    ['font-size-adjust: .5; all: initial; font: 16px Times', '', '16px Times'],
    ['all: inherit', 'font-size-adjust: .5', ''],
  ];
  const read = await fontsOf(cases.map(([own, parent]) => [own, parent]));
  cases.forEach(([own, parent, want], i) =>
    assert.strictEqual(read[i], want, `${own} in ${parent}`),
  );
});

test('the longhands font cannot say read back as all three engines compute them', async () => {
  // Chrome's answers, which Firefox and WebKit share where they have the
  // property (CSS Fonts 4)
  const cases: [own: string, prop: string, want: string][] = [
    ['', 'font-variation-settings', 'normal'],
    [
      `font-variation-settings: "wght" 850`,
      'font-variation-settings',
      '"wght" 850',
    ],
    // each tag once, its last value, in the order of the tags
    [
      `font-variation-settings: 'wght' 400, 'opsz' 144, 'wdth' 125, 'wght' 1`,
      'font-variation-settings',
      '"opsz" 144, "wdth" 125, "wght" 1',
    ],
    [
      `font-variation-settings: "XHGT" calc(0.7)`,
      'font-variation-settings',
      '"XHGT" 0.7',
    ],
    [
      `font-variation-settings: "wght" sign(1em - 1px)`,
      'font-variation-settings',
      '"wght" 1',
    ],
    ['', 'font-size-adjust', 'none'],
    ['font-size-adjust: ex-height 0.5', 'font-size-adjust', '0.5'],
    [
      'font-size-adjust: cap-height calc(0.5 + 1)',
      'font-size-adjust',
      'cap-height 1.5',
    ],
    [
      'font-size-adjust: cap-height calc(-0.5)',
      'font-size-adjust',
      'cap-height 0',
    ],
    ['font-size-adjust: cap-height 0.5', 'font-size-adjust', 'cap-height 0.5'],
    ['', 'font-variant-east-asian', 'normal'],
    [
      'font-variant-east-asian: ruby full-width traditional',
      'font-variant-east-asian',
      'traditional full-width ruby',
    ],
    ['font-variant-emoji: emoji', 'font-variant-emoji', 'emoji'],
    ['', 'font-optical-sizing', 'auto'],
    ['font-optical-sizing: none', 'font-optical-sizing', 'none'],
    ['', 'font-language-override', 'normal'],
    [`font-language-override: "ENG "`, 'font-language-override', '"ENG"'],
    [
      'font-variant-alternates: historical-forms',
      'font-variant-alternates',
      'historical-forms',
    ],
    // and the shorthand that stands for three of them, in its order
    [
      'font-variant: emoji jis78 small-caps',
      'font-variant',
      'small-caps jis78 emoji',
    ],
    ['font-variant: tabular-nums', 'font-variant', 'tabular-nums'],
    // `font-synthesis` from its longhands, and the longhand it lacked
    ['', 'font-synthesis', 'weight style small-caps position'],
    ['font-synthesis: none', 'font-synthesis', 'none'],
    [
      'font-synthesis: oblique-only position',
      'font-synthesis',
      'oblique-only position',
    ],
    ['font-synthesis: weight', 'font-synthesis-style', 'none'],
    [
      'font-synthesis-position: none',
      'font-synthesis',
      'weight style small-caps',
    ],
    ['font-synthesis-position: normal', 'font-synthesis-position', 'auto'],
    [
      'font-synthesis: style oblique-only',
      'font-synthesis',
      'weight style small-caps position',
    ],
    // `font-width`, `font-stretch`'s own name now, which the page's realm
    // reads it by, and a calculation held to nought
    ['font-width: ultra-condensed', 'font-width', '50%'],
    ['font-stretch: calc(-100%)', 'font-width', '0%'],
  ];
  const { node } = await render(
    cases
      .map(
        ([own], i) =>
          `<div id="f${i}" style="${own.replace(/"/g, '&quot;')}">a</div>`,
      )
      .join(''),
  );
  const el = view(node);
  cases.forEach(([own, prop, want], i) => {
    const style = el.computedStyle(findById(el.document, `f${i}`)!) as
      Record<string, string> | undefined;
    assert.strictEqual(style?.[prop], want, `${prop} of ${own}`);
  });
  // and a `from-font` the font's own aspect, as the font sets it, which a
  // child inherits as that number (CSS Fonts 5, 2.5)
  const { node: other } = await render(
    '<div id="f" style="font: 100px serif; font-size-adjust: from-font">' +
      '<p id="c" style="font-size-adjust: inherit; font-size: 20px">a</p></div>',
  );
  const read = (id: string) =>
    (
      view(other).computedStyle(findById(view(other).document, id)!) as Record<
        string,
        string
      >
    )['font-size-adjust'];
  assert.match(read('f'), /^0\.\d+$/);
  assert.strictEqual(read('c'), read('f'));
});

test('the longhands font cannot say inherit their computed values', async () => {
  const { node } = await render(
    `<div style="font-variation-settings: 'wght' 500; font-size-adjust: cap-height 0.4; font-synthesis: none">` +
      `<div id="a">a</div><div id="b" style="font-size-adjust: inherit; font: 12px serif">b</div></div>`,
  );
  const el = view(node);
  const a = el.computedStyle(findById(el.document, 'a')!) as Record<
    string,
    string
  >;
  const b = el.computedStyle(findById(el.document, 'b')!) as Record<
    string,
    string
  >;
  assert.strictEqual(a['font-variation-settings'], '"wght" 500');
  assert.strictEqual(a['font-size-adjust'], 'cap-height 0.4');
  assert.strictEqual(a['font-synthesis'], 'none');
  // `font` sets them back, all but `font-synthesis`, which is no longhand
  // of it here
  assert.strictEqual(b['font-variation-settings'], 'normal');
  assert.strictEqual(b['font-size-adjust'], 'none');
});

test('font reads the host’s family where no sheet named one, in CSS pixels whatever the zoom', async () => {
  const { node } = await render(
    '<style>#p::before { content: "x"; font: italic 700 12px/2 Inter, serif }' +
      '@font-face { font-family: Loaded; src: url(a.ttf) }</style>' +
      '<p id="plain">a</p><pre id="pre">a</pre><i id="i">a</i>' +
      '<div id="z" style="zoom: 2; font: 12px/20px serif">a</div>' +
      '<div id="n" style="zoom: 2; font: 12px/1.5 serif">a</div>' +
      '<div id="declared" style="font: 12px Loaded">a</div>' +
      '<div id="p">a</div>',
    400,
    { fontFamily: `Host Sans, 'Segoe UI', serif`, monoFamily: 'Host Mono' },
  );
  const el = view(node);
  const font = (id: string, pseudo?: 'before') =>
    el.computedStyle(findById(el.document, id)!, pseudo)?.font;
  const host = 'Host Sans, Segoe UI, serif';
  const size = el.computedStyle(findById(el.document, 'plain')!)?.['font-size'];
  assert.strictEqual(font('plain'), `${size} ${host}`);
  assert.strictEqual(font('i'), `italic ${size} ${host}`);
  assert.match(font('pre')!, /^[\d.]+px monospace$/);
  assert.strictEqual(font('z'), '12px / 20px serif');
  assert.strictEqual(font('n'), '12px / 18px serif');
  // a face of its own that has not loaded, which the engine is handed none of
  assert.strictEqual(font('declared'), '12px Loaded');
  assert.strictEqual(
    font('p', 'before'),
    'italic 700 12px / 24px Inter, serif',
  );
});

metric(
  'font reads in CSS pixels on a display of two device pixels to one',
  async () => {
    const { node } = await render2x(
      '<div id="a" style="font: 12px/1.5 serif">a</div>' +
        '<div id="b" style="font: 12px/20px serif">a</div>',
    );
    const el = view(node);
    const font = (id: string) =>
      el.computedStyle(findById(el.document, id)!)?.font;
    assert.strictEqual(font('a'), '12px / 18px serif');
    assert.strictEqual(font('b'), '12px / 20px serif');
  },
);

test("attr()'s name may be a var(), and a type too, which are read once they are substituted", async () => {
  // attr-argument-grammar.html: `attr(var(--x))` is the attribute and the
  // type `--x` holds; one that is no name and type once it is substituted
  // is its fallback, or no value
  const { node } = await render(
    '<body style="margin:0"><style>div { height: 5px }' +
      ' #n { --x: data-w px; width: attr(var(--x)) }' +
      ' #t { --type: type(<length>); width: attr(data-l var(--type)) }' +
      ' #f { --x: data-w px; width: attr(var(--x), 9px) }' +
      ' #b { --x: data-w px, 1px; width: 50px; width: attr(var(--x), 8px) }' +
      ' #c { --y: data-c type(*); --c: attr(var(--y)) }' +
      '</style>' +
      '<div id="n" data-w="12"></div>' +
      '<div id="t" data-l="calc(10px + 3px)"></div>' +
      '<div id="f" data-w="wide"></div>' +
      '<div id="b" data-w="12"></div>' +
      '<div id="c" data-c="var(--c)"></div></body>',
  );
  const el = view(node);
  const width = (id: string) => boxOf(el, id).width;
  assert.strictEqual(width('n'), 12);
  assert.strictEqual(width('t'), 13);
  assert.strictEqual(width('f'), 9, 'not a number: the fallback');
  assert.strictEqual(width('b'), 8, 'no name and type: the fallback');
  // an attribute that reads the property its attr() is in is a cycle
  assert.strictEqual(el.customProperty(findById(el.document, 'c')!, '--c'), '');
});

test('attr() reads an attribute in a namespace a @namespace rule declares, and no prefix it does not, nor any', async () => {
  // CSS Values 5, 8.7: `attr(ns|name)` is the attribute in the namespace
  // the sheet's prefix stands for — as an XHTML document read as HTML
  // holds it, `prefix:name` under an `xmlns:prefix` — `|name` one in none,
  // an undeclared prefix none at all, and `*|name` no attr() at all
  const { node } = await render(
    '<style>@namespace color "http://www.example.com/";' +
      ' @namespace Other url(http://www.example.com/other);' +
      ' div { --a: attr(color|myAttr type(*), red);' +
      ' --b: attr(Other|myAttr type(*), red);' +
      ' --c: attr(foo|bar type(*), green);' +
      ' --d: attr(|bar type(*), red);' +
      ' --e: initial; --e: attr(*|bar type(*), green);' +
      ' --f: attr(other|myAttr type(*), none) }</style>' +
      '<section xmlns:color="http://www.example.com/" xmlns:o="http://www.example.com/other">' +
      '<div id="t" color:myAttr="green" o:myattr="blue" bar="lime"></div></section>',
  );
  const el = view(node);
  const prop = (name: string) =>
    el.customProperty(findById(el.document, 't')!, name);
  assert.strictEqual(prop('--a'), 'green');
  assert.strictEqual(prop('--b'), 'blue');
  assert.strictEqual(prop('--c'), 'green', 'undeclared: the fallback');
  assert.strictEqual(prop('--d'), 'lime', 'no namespace');
  assert.strictEqual(prop('--e'), '', 'a wildcard is no attr()');
  assert.strictEqual(prop('--f'), 'none', 'a prefix is case-sensitive');
});

test("a change of an attribute an attr() reads only by a var()'s name, or in a namespace, restyles the element", async () => {
  const { node } = await render(
    '<body style="margin:0"><style>div { height: 5px }' +
      ' #v { --x: data-w px; width: attr(var(--x)) }</style>' +
      '<div id="v" data-w="12"></div></body>',
  );
  const el = view(node);
  const v = findById(el.document, 'v')!;
  assert.strictEqual(boxOf(el, 'v').width, 12);
  v.attribs['data-w'] = '30';
  el.touchDocument([
    { type: 'attributes', target: v, attributeName: 'data-w', oldValue: '12' },
  ]);
  await waitFor(() => assert.strictEqual(boxOf(el, 'v').width, 30));
});

test('view-transition-name takes none, match-element, auto or a name, and view-transition-class names, none of them a keyword', () => {
  assert.strictEqual(specifiedValue('view-transition-name', 'Foo'), 'Foo');
  assert.strictEqual(
    specifiedValue('view-transition-name', 'maTch-element'),
    'match-element',
  );
  for (const bad of ['default', 'none none', '"foo"', '#fff', '12px']) {
    assert.strictEqual(specifiedValue('view-transition-name', bad), null, bad);
  }
  assert.strictEqual(specifiedValue('view-transition-class', 'a  b'), 'a b');
  assert.strictEqual(specifiedValue('view-transition-class', 'NONE'), 'none');
  for (const bad of ['default', 'foo none', 'foo 12px']) {
    assert.strictEqual(specifiedValue('view-transition-class', bad), null, bad);
  }
  assert.strictEqual(
    specifiedValue('view-transition-name', 'inherit'),
    undefined,
  );
});

test('the scroll-driven animation properties take their grammars, and are kept with their defaults left out', () => {
  const v = specifiedValue;
  assert.strictEqual(
    v('animation-timeline', 'scroll(y root)'),
    'scroll(root y)',
  );
  assert.strictEqual(
    v('animation-timeline', 'scroll(nearest block)'),
    'scroll()',
  );
  assert.strictEqual(
    v('animation-timeline', 'view(1px 2px y)'),
    'view(y 1px 2px)',
  );
  assert.strictEqual(v('animation-timeline', 'view(1px 1px)'), 'view(1px)');
  assert.strictEqual(
    v('animation-timeline', '--a, none, AUTO'),
    '--a, none, auto',
  );
  for (const bad of ['test1', 'auto auto', 'scroll(abc)', 'view(1px y 3px)']) {
    assert.strictEqual(v('animation-timeline', bad), null, bad);
  }
  assert.strictEqual(v('scroll-timeline-name', '--a, none'), '--a, none');
  assert.strictEqual(v('scroll-timeline-name', 'abc'), null);
  assert.strictEqual(
    v('view-timeline-inset', '1px 1px, auto auto'),
    '1px, auto',
  );
  assert.strictEqual(v('view-timeline-inset', '1px 2px 3px'), null);
  assert.strictEqual(v('timeline-scope', 'ALL'), 'all');
  assert.strictEqual(v('timeline-scope', 'none, --a'), null);
  assert.strictEqual(
    v('scroll-timeline', '--a inline, --b block'),
    '--a inline, --b',
  );
  assert.strictEqual(
    v('view-timeline', '--a 1px 2px inline'),
    '--a inline 1px 2px',
  );
  for (const bad of ['block none', '--a --a', '--a 500kg']) {
    assert.strictEqual(v('view-timeline', bad), null, bad);
  }
  // `el.style` keeps a shorthand as its longhands, and reads it back
  const longhands = expandShorthand('view-timeline', '--a inline 1px, --b')!;
  assert.deepStrictEqual(longhands, [
    ['view-timeline-name', '--a, --b'],
    ['view-timeline-axis', 'inline, block'],
    ['view-timeline-inset', '1px, auto'],
  ]);
  const kept = new Map(longhands);
  assert.strictEqual(
    composeShorthand('view-timeline', (n) => kept.get(n) ?? null),
    '--a inline 1px, --b',
  );
  kept.set('view-timeline-axis', 'inline');
  assert.strictEqual(
    composeShorthand('view-timeline', (n) => kept.get(n) ?? null),
    '',
    'lists of other lengths make none',
  );
});

test('the trigger properties el.style is handed take their grammars, and their shorthands set their longhands and read back from them', () => {
  const v = specifiedValue;
  for (const [prop, given, kept] of [
    ['timeline-trigger-activation-range-start', 'cover 0%', 'cover'],
    [
      'timeline-trigger-activation-range-end',
      'exit 1%, contain 100%',
      'exit 1%, contain',
    ],
    ['timeline-trigger-active-range-start', '0', '0px'],
    [
      'timeline-trigger-active-range-end',
      'contain calc(10px + 10%)',
      'contain calc(10% + 10px)',
    ],
    ['timeline-trigger-active-range-end', 'auto', 'auto'],
    ['timeline-trigger-name', '--a, none', '--a, none'],
    ['timeline-trigger-source', 'view(1px 2px y)', 'view(y 1px 2px)'],
    ['timeline-trigger-source', 'scroll(y root)', 'scroll(root y)'],
    ['timeline-trigger-active-range', 'normal', 'normal'],
    ['timeline-trigger-activation-range', 'entry 0%, exit', 'entry, exit'],
    [
      'timeline-trigger',
      '--t view() normal normal / cover auto',
      '--t view() / cover auto',
    ],
    ['timeline-trigger', '--t view() / cover 10%', '--t view() / cover 10%'],
    [
      'timeline-trigger',
      '--t view() / cover 10% auto',
      '--t view() / cover 10% auto',
    ],
    [
      'timeline-trigger',
      '--t view() contain 0% contain 100%',
      '--t view() contain',
    ],
    ['animation-trigger', '--a play pause, none', '--a play pause, none'],
    ['trigger-scope', 'ALL', 'all'],
  ] as const) {
    assert.strictEqual(v(prop, given), kept, `${prop}: ${given}`);
  }
  for (const [prop, bad] of [
    ['timeline-trigger-active-range-start', 'auto contain'],
    ['timeline-trigger-activation-range-end', 'none'],
    ['timeline-trigger-activation-range', '1s'],
    ['timeline-trigger', '--t view() /'],
    ['timeline-trigger', '--t view() contain contain cover'],
    ['animation-trigger', '--a play --b play'],
    ['animation-trigger', '--a play pause reset'],
  ] as const) {
    assert.strictEqual(v(prop, bad), null, `${prop}: ${bad}`);
  }
  const longhands = expandShorthand(
    'timeline-trigger',
    '--t view() contain 20% / cover 10%, --u',
  )!;
  assert.deepStrictEqual(longhands, [
    ['timeline-trigger-name', '--t, --u'],
    ['timeline-trigger-source', 'view(), auto'],
    ['timeline-trigger-activation-range-start', 'contain 20%, normal'],
    ['timeline-trigger-activation-range-end', 'contain, normal'],
    ['timeline-trigger-active-range-start', 'cover 10%, auto'],
    ['timeline-trigger-active-range-end', 'cover, auto'],
  ]);
  const kept = new Map(longhands);
  assert.strictEqual(
    composeShorthand('timeline-trigger', (n) => kept.get(n) ?? null),
    '--t view() contain 20% / cover 10%, --u',
  );
  assert.deepStrictEqual(
    expandShorthand('timeline-trigger-active-range', '10%'),
    [
      ['timeline-trigger-active-range-start', '10%'],
      ['timeline-trigger-active-range-end', 'auto'],
    ],
  );
  kept.set('timeline-trigger-activation-range-end', 'normal, 50%, 1%');
  assert.strictEqual(
    composeShorthand('timeline-trigger', (n) => kept.get(n) ?? null),
    '',
    'lists of other lengths make none',
  );
});

/**
 * A `::before` or an `::after` of every kind of box, and the elements whose
 * margins are read the same way (`e-…`). Every value is what Chrome 156
 * answers for this document in a window 400 wide. No row reads the
 * viewport's height, which the two renders below differ in.
 */
const USED_PAGE =
  '<!doctype html><style>' +
  'body { margin: 0; font: 16px/20px serif }' +
  '.w { width: 200px }' +
  '#pct::after, #sizing::before, #centred::before, #over::before, #sum::before,' +
  ' #turned::before, #wide::before, #wide-end::before, #wide-start::before,' +
  ' #wide-rtl::before, #rel::before, #sticky::before, #upright::before, #rl::before,' +
  ' #lr::before, #rl-auto::before, #zoomed::before { content: ""; display: block }' +
  // a block
  '#fit::before { content: "xxxxxxxxxxxxxxxxxxxxxxxx"; display: block; width: fit-content; max-width: 8px; overflow: hidden; margin-left: 10% }' +
  '#fill::before { content: "x"; display: block }' +
  '#pct { height: 100px }' +
  '#pct::after { width: 50%; height: 25%; padding: 2% 5px; border: 3px solid; margin: 5% 10% 0 }' +
  '#sizing::before { box-sizing: border-box; width: 50%; height: 30px; padding: 0 10px; border: 1px solid }' +
  '#centred::before { width: 100px; margin: 0 auto }' +
  '#over::before { width: 100px; margin-right: 10%; margin-left: 5% }' +
  '#sum::before { width: calc(50% + 3px); margin-left: calc(10% - 1px) }' +
  '#turned::before { width: 100px; height: 40px; transform: translateX(50%) }' +
  '#wide::before { width: 300px; margin: 0 auto }' +
  '#wide-end::before { width: 300px; margin-left: 10%; margin-right: auto }' +
  '#wide-start::before { width: 300px; margin-left: auto; margin-right: 10% }' +
  '#wide-rtl { direction: rtl }' +
  '#wide-rtl::before { width: 300px; margin: 0 auto }' +
  '#float::before { content: ""; float: right; width: 25%; height: 10px; margin-right: 10%; margin-left: auto }' +
  // inline
  '#inline::before { content: "x"; margin-left: 10%; padding-left: 5%; margin-top: 10%; width: 50px; height: 50px }' +
  '#shifted::before { content: "x"; position: relative; top: 10px; left: 5% }' +
  '#ib::before, #ib-span::before { content: ""; display: inline-block; width: 25%; height: 10px; margin-left: 10%; padding-left: 5% }' +
  // flex and grid
  '#flex { display: flex; height: 40px }' +
  '#flex::before { content: ""; width: 50%; margin-left: 10% }' +
  '#flex::after { content: ""; flex: 1; padding-left: 5% }' +
  '#blockified { display: flex }' +
  '#blockified::before { content: "x"; display: inline; width: 50%; height: 10px }' +
  '#column { display: flex; flex-direction: column; height: 100px }' +
  '#column::before { content: ""; flex: 1; margin-top: 10% }' +
  '#grid { display: grid; grid-template-columns: 50px 100px; height: 40px }' +
  '#grid::before { content: ""; margin-left: 10%; padding-left: 10% }' +
  '#grid::after { content: ""; margin-left: 10% }' +
  // a table cell
  '#cell::before { content: ""; display: table-cell; width: 40px; height: 10px; padding: 5%; margin-left: 10% }' +
  '#cell-px::before { content: ""; display: table-cell; width: 40px; height: 10px; margin-left: 5px }' +
  // positioned
  '#abs { position: relative; height: 100px; padding: 10px }' +
  '#abs::before { content: ""; position: absolute; top: 10%; left: 5px; width: 50%; height: 25%; margin-left: 10% }' +
  '#abs-auto { position: relative; height: 100px }' +
  '#abs-auto::before { content: ""; position: absolute; left: 0; right: 0; width: 100px; height: 10px; margin: 0 auto }' +
  '#abs-far::before { content: ""; position: absolute; left: 0; width: 10%; margin-left: 10% }' +
  '#rel::before { position: relative; top: 10px; left: 5% }' +
  '#fixed::before { content: ""; position: fixed; right: 10px; top: 5px; width: 10% }' +
  '#sticky::before { position: sticky; top: 5px; height: 10px }' +
  // vertical
  '#rl, #lr, #rl-auto { width: 100px; height: 200px; writing-mode: vertical-rl }' +
  '#lr { writing-mode: vertical-lr }' +
  '#rl::before { width: 30px; height: 50%; margin-top: 10%; margin-left: 5px; padding-top: 2px; padding-left: 4px; border-right: 1px solid }' +
  '#lr::before { width: 30px; height: 50%; margin-top: 10%; margin-bottom: 5%; margin-left: 5%; margin-right: 2.5% }' +
  '#rl-auto::before { width: 30px; height: 100px; margin: auto 0 }' +
  '#upright::before { writing-mode: vertical-rl; width: 30px; height: 50px; margin-left: 10% }' +
  // zoomed
  '#zoomed { zoom: 2; width: 100px }' +
  '#zoomed::before { width: 50%; height: 10px; margin-left: 10% }' +
  // on an element with no box
  '#contents, #contents-nest, #contents-nest > div { display: contents }' +
  '#contents::before { content: ""; display: block; width: 50%; height: 7px; margin-left: 10% }' +
  '#contents-deep::after { content: ""; display: block; width: 25%; height: 3px }' +
  // the same of elements
  '.e-centred { width: 100px; margin: 0 auto }' +
  '.e-end { width: 100px; margin-left: 10%; margin-right: auto }' +
  '.e-inline { margin-left: 10%; padding-left: 5%; margin-top: 10% }' +
  '.e-shifted { position: relative; top: 10px; left: 5% }' +
  '.e-ib { display: inline-block; width: 25%; height: 10px; margin-left: 10% }' +
  '.e-grid { display: grid; grid-template-columns: 50px 100px }' +
  '.e-grid > div { margin-left: 10%; padding-left: 10% }' +
  '.e-abs { position: relative; padding: 10px; height: 50px }' +
  '.e-abs > div { position: absolute; left: 0; width: 50%; margin-left: 10% }' +
  '.e-held { margin-bottom: 10% }' +
  '.e-held > div { height: 5px; margin-bottom: 30px }' +
  '.e-lr { writing-mode: vertical-lr; height: 200px }' +
  '.e-lr > div { margin-left: 5%; margin-right: 2.5% }' +
  // the `auto` margins of flex items: 40×10 in a 200×40 row, a 200×100 column
  '.f, .fc { display: flex; width: 200px; height: 40px }' +
  '.fc { flex-direction: column; height: 100px }' +
  '.f > div, .fc > div { width: 40px; height: 10px; flex: none }' +
  '#f-after::after { content: ""; width: 40px; height: 10px; margin-left: auto }' +
  '#f-before::before { content: ""; width: 40px; height: 10px; margin: auto }' +
  '.m { margin: auto }' +
  '.ml { margin-left: auto }' +
  '.mr { margin-right: auto }' +
  '.mt { margin-top: auto }' +
  '.mb { margin-bottom: auto }' +
  '.gap { gap: 20px 30px }' +
  '#f-held { margin: auto 15px auto auto }' +
  '#f-pct { margin: 5% auto auto 10% }' +
  '#f-pct-b { margin: auto 10% 5% auto }' +
  '.reverse { flex-direction: row-reverse }' +
  '.up { flex-direction: column-reverse }' +
  '.rtl { direction: rtl }' +
  '.f > #f-wide { width: 300px; margin: auto }' +
  '.f > #f-tall { height: 50px; margin: auto }' +
  '.fc > #f-column-wide { width: 300px; margin: auto }' +
  '#f-grown { flex: 1; max-width: 50px }' +
  '#f-spread { justify-content: space-between }' +
  '.wrap { flex-wrap: wrap; height: 120px }' +
  '.wrap.fc { height: 60px }' +
  '.wrap > div { width: 120px }' +
  '.wrap.fc > div { width: 30px; height: 30px }' +
  '.wrap.pair > div { width: 70px; height: 20px }' +
  '.wrap.small > div { width: 30px; height: 20px }' +
  '.again { flex-wrap: wrap-reverse }' +
  '.packed { align-content: flex-start }' +
  '.centred { align-content: center }' +
  '.spaced { align-content: space-between }' +
  '.wrap > div.full { height: auto }' +
  '.wrap > .full > div { height: 100% }' +
  '.wrap > div.capped { height: auto; max-height: 30px }' +
  '.wrap > div.high { height: 30px }' +
  '.wrap > .shifted { position: relative; left: 300px; top: 50px }' +
  '.wrap > .first { order: -1 }' +
  '#f-least { height: auto; min-height: 60px }' +
  '#f-most { height: auto; max-height: 30px }' +
  '#f-most > div { height: 50px }' +
  '#f-most > .m { height: 10px }' +
  '#f-edges { padding: 5px 10px; border: 3px solid; box-sizing: border-box }' +
  '#f-lines, #f-lines-up { align-items: baseline; align-content: flex-start }' +
  '#f-lines > .text, #f-lines-up > .text { height: auto; width: 60px }' +
  '.low { padding-top: 30px }' +
  '.deep { padding-bottom: 30px }' +
  '#f-nested { flex: 1; height: 30px; margin-left: 20px; display: flex }' +
  '#f-nested > div { width: 40px; height: 10px }' +
  '#f-rl { writing-mode: vertical-rl; width: 100px; height: 200px }' +
  '#f-rl > div { display: flex; height: 100px; width: 40px }' +
  '#f-rl > div > div { width: 10px; height: 20px; flex: none; margin: auto }' +
  '</style>' +
  [
    'fit',
    'fill',
    'pct',
    'sizing',
    'centred',
    'over',
    'sum',
    'turned',
    'wide',
    'wide-end',
    'wide-start',
    'wide-rtl',
    'float',
    'ib',
    'flex',
    'blockified',
    'column',
    'grid',
    'cell',
    'cell-px',
    'abs',
    'abs-auto',
    'abs-far',
    'rel',
    'fixed',
    'sticky',
    'upright',
  ]
    .map((id) => `<div class="w" id="${id}"></div>`)
    .join('') +
  '<div class="w"><span id="inline"></span></div>' +
  '<div class="w"><span id="shifted"></span></div>' +
  '<div class="w"><span id="ib-span"></span></div>' +
  '<div id="rl"></div><div id="lr"></div><div id="rl-auto"></div>' +
  '<div id="zoomed"></div>' +
  '<div class="w"><div id="contents"></div></div>' +
  '<div class="w"><div id="contents-nest"><div id="contents-deep"></div></div></div>' +
  '<div class="w"><div class="e-centred" id="e-centred"></div></div>' +
  '<div class="w"><div class="e-end" id="e-end"></div></div>' +
  '<div class="w"><span><b class="e-inline" id="e-inline">x</b></span></div>' +
  '<div class="w"><span><b class="e-shifted" id="e-shifted">x</b></span></div>' +
  '<div class="w"><span><b class="e-ib" id="e-ib"></b></span></div>' +
  '<div class="w e-grid"><div id="e-grid"></div></div>' +
  '<div class="w e-abs"><div id="e-abs"></div></div>' +
  '<div class="w"><div class="e-held" id="e-held"><div></div></div><div></div></div>' +
  '<div class="w e-lr"><div id="e-lr"></div></div>' +
  '<table style="width: 200px"><tr><td id="e-cell" style="margin-left: 10%"></td></tr></table>' +
  '<div class="f" id="f-after"></div>' +
  '<div class="f" id="f-before"></div>' +
  '<div class="f"><div class="m" id="f-both"></div></div>' +
  '<div class="f"><div class="ml" id="f-share"></div><div class="mr" id="f-share-b"></div></div>' +
  '<div class="f"><div class="mr" id="f-three"></div><div class="m" id="f-three-b"></div></div>' +
  '<div class="f gap"><div class="ml" id="f-gap"></div><div></div><div></div></div>' +
  '<div class="f"><div class="ml mt" id="f-held"></div></div>' +
  '<div class="f"><div id="f-pct"></div></div>' +
  '<div class="f"><div id="f-pct-b"></div></div>' +
  '<div class="f"><div class="ml" id="f-grown"></div><div></div></div>' +
  '<div class="f" id="f-spread"><div class="mr" id="f-spread-a"></div><div></div><div></div></div>' +
  '<div class="f reverse"><div class="ml" id="f-reverse"></div></div>' +
  '<div class="f reverse gap"><div class="ml" id="f-reverse-a"></div><div class="ml" id="f-reverse-b"></div><div></div></div>' +
  '<div class="f rtl"><div class="ml" id="f-rtl"></div></div>' +
  '<div class="f rtl"><div class="m" id="f-rtl-both"></div></div>' +
  '<div class="f"><div id="f-wide"></div></div>' +
  '<div class="f"><div id="f-tall"></div></div>' +
  '<div class="fc"><div class="m" id="f-column"></div></div>' +
  '<div class="fc"><div class="mt" id="f-down"></div></div>' +
  '<div class="fc"><div class="mb" id="f-up"></div></div>' +
  '<div class="fc gap"><div class="mt" id="f-column-gap"></div><div></div></div>' +
  '<div class="fc up"><div class="mb" id="f-column-up"></div><div></div></div>' +
  '<div class="fc rtl"><div class="ml" id="f-column-rtl"></div></div>' +
  '<div class="fc rtl"><div class="mr" id="f-column-rtl-b"></div></div>' +
  '<div class="fc"><div id="f-column-wide"></div></div>' +
  '<div class="f wrap"><div class="ml" id="f-wrap"></div><div></div><div class="m" id="f-wrap-b"></div></div>' +
  '<div class="f wrap gap pair"><div class="ml" id="f-wrap-gap"></div><div></div><div></div><div class="m" id="f-wrap-gap-b"></div></div>' +
  '<div class="f wrap reverse"><div class="ml" id="f-wrap-reverse"></div><div class="m" id="f-wrap-reverse-b"></div></div>' +
  '<div class="f wrap rtl pair"><div class="ml" id="f-wrap-rtl"></div><div></div><div class="mr mt" id="f-wrap-rtl-b"></div></div>' +
  '<div class="f wrap again"><div class="mt" id="f-again"></div><div class="mb" id="f-again-b"></div><div></div></div>' +
  '<div class="f wrap pair packed"><div class="high"></div><div class="mt" id="f-packed"></div><div></div></div>' +
  '<div class="f wrap pair centred"><div class="high"></div><div class="mt" id="f-centred"></div><div></div></div>' +
  '<div class="f wrap pair spaced"><div class="high"></div><div class="m" id="f-spaced"></div><div></div></div>' +
  '<div class="f wrap"><div class="full"></div><div class="mt" id="f-stretched"></div></div>' +
  '<div class="f wrap pair"><div class="full"></div><div class="mt" id="f-stretched-beside"></div><div></div></div>' +
  '<div class="f wrap"><div class="full"><div></div></div><div class="mt" id="f-stretched-holds"></div></div>' +
  '<div class="f wrap"><div class="capped"></div><div class="mt" id="f-capped"></div></div>' +
  '<div class="f wrap"><div class="ml mt shifted" id="f-shifted"></div><div class="first mr" id="f-first"></div></div>' +
  '<div class="fc wrap"><div class="mt"></div><div></div><div class="ml" id="f-column-wrap"></div><div class="m" id="f-column-wrap-b"></div></div>' +
  '<div class="fc wrap up small"><div class="ml" id="f-column-wrap-up"></div><div></div><div></div><div class="mt" id="f-column-wrap-up-b"></div></div>' +
  '<div class="fc wrap rtl small"><div class="mr" id="f-column-wrap-rtl"></div><div></div><div></div><div class="mb" id="f-column-wrap-rtl-b"></div></div>' +
  '<div class="f" id="f-least"><div class="m" id="f-least-a"></div></div>' +
  '<div class="f" id="f-most"><div></div><div class="m" id="f-most-a"></div></div>' +
  '<div class="f" id="f-edges"><div class="m" id="f-edges-a"></div></div>' +
  '<div class="f wrap small" id="f-lines"><div class="text deep">x</div><div class="text low">y</div><div class="mt" id="f-lines-a"></div></div>' +
  '<div class="f wrap small again" id="f-lines-up"><div class="text deep">x</div><div class="text low">y</div><div class="mb" id="f-lines-up-a"></div></div>' +
  '<div class="f"><div id="f-nested"><div class="m" id="f-nested-a"></div></div><div></div></div>' +
  '<div id="f-rl"><div><div id="f-rl-a"></div></div></div>';

/** All four margins of a row, top first, as `getComputedStyle` reads them. */
function margins(sides: string): Record<string, string> {
  const [top, right, bottom, left] = sides.split(' ');
  return {
    'margin-top': top,
    'margin-right': right,
    'margin-bottom': bottom,
    'margin-left': left,
  };
}

const USED_ROWS: [string, 'before' | 'after' | null, Record<string, string>][] =
  [
    ['fit', 'before', { width: '8px', height: '20px', 'margin-left': '20px' }],
    ['fill', 'before', { width: '200px', height: '20px' }],
    [
      'pct',
      'after',
      {
        width: '100px',
        height: '25px',
        'margin-top': '10px',
        'margin-right': '20px',
        'margin-left': '20px',
        'padding-top': '4px',
        'padding-bottom': '4px',
        'padding-left': '5px',
        'border-left-width': '3px',
        'inline-size': '100px',
        'block-size': '25px',
        'margin-inline-start': '20px',
      },
    ],
    ['sizing', 'before', { width: '100px', height: '30px' }],
    [
      'centred',
      'before',
      { height: '0px', 'margin-left': '50px', 'margin-right': '50px' },
    ],
    ['over', 'before', { 'margin-left': '10px', 'margin-right': '20px' }],
    ['sum', 'before', { width: '103px', 'margin-left': '19px' }],
    ['turned', 'before', { transform: 'matrix(1, 0, 0, 1, 50, 0)' }],
    ['wide', 'before', { 'margin-left': '0px', 'margin-right': '-100px' }],
    ['wide-end', 'before', { 'margin-left': '20px', 'margin-right': '-120px' }],
    ['wide-start', 'before', { 'margin-left': '0px', 'margin-right': '20px' }],
    ['wide-rtl', 'before', { 'margin-left': '-100px', 'margin-right': '0px' }],
    [
      'float',
      'before',
      { width: '50px', 'margin-left': '0px', 'margin-right': '20px' },
    ],
    [
      'inline',
      'before',
      {
        width: '50px',
        height: '50px',
        'margin-left': '10%',
        'margin-top': '10%',
        'padding-left': '5%',
      },
    ],
    [
      'shifted',
      'before',
      { top: '10px', right: '-10px', bottom: '-10px', left: '10px' },
    ],
    [
      'ib',
      'before',
      { width: '50px', 'margin-left': '20px', 'padding-left': '10px' },
    ],
    [
      'ib-span',
      'before',
      { width: '50px', 'margin-left': '20px', 'padding-left': '10px' },
    ],
    [
      'flex',
      'before',
      { width: '100px', height: '40px', 'margin-left': '20px' },
    ],
    [
      'flex',
      'after',
      { width: '70px', height: '40px', 'padding-left': '10px' },
    ],
    ['blockified', 'before', { display: 'block', width: '100px' }],
    [
      'column',
      'before',
      { width: '200px', height: '80px', 'margin-top': '20px' },
    ],
    [
      'grid',
      'before',
      {
        width: '40px',
        height: '40px',
        'margin-left': '5px',
        'padding-left': '5px',
      },
    ],
    ['grid', 'after', { width: '90px', 'margin-left': '10px' }],
    [
      'cell',
      'before',
      { 'margin-left': '0px', 'padding-top': '2px', 'padding-left': '2px' },
    ],
    ['cell-px', 'before', { 'margin-left': '5px' }],
    [
      'abs',
      'before',
      {
        width: '110px',
        height: '30px',
        'margin-left': '22px',
        top: '12px',
        right: '83px',
        bottom: '78px',
        left: '5px',
      },
    ],
    [
      'abs-auto',
      'before',
      {
        'margin-left': '50px',
        'margin-right': '50px',
        top: '0px',
        bottom: '90px',
      },
    ],
    [
      'abs-far',
      'before',
      { width: '40px', 'margin-left': '40px', left: '0px', right: '320px' },
    ],
    [
      'rel',
      'before',
      {
        width: '200px',
        top: '10px',
        right: '-10px',
        bottom: '-10px',
        left: '10px',
      },
    ],
    ['fixed', 'before', { width: '40px', right: '10px', left: '350px' }],
    ['sticky', 'before', { width: '200px', top: '5px' }],
    [
      'rl',
      'before',
      {
        width: '30px',
        height: '100px',
        'margin-top': '20px',
        'margin-left': '5px',
        'padding-top': '2px',
        'padding-left': '4px',
        'border-right-width': '1px',
        'inline-size': '100px',
        'block-size': '30px',
      },
    ],
    [
      'lr',
      'before',
      {
        height: '100px',
        'margin-top': '20px',
        'margin-right': '5px',
        'margin-bottom': '10px',
        'margin-left': '10px',
      },
    ],
    ['rl-auto', 'before', { 'margin-top': '50px', 'margin-bottom': '50px' }],
    ['upright', 'before', { 'margin-left': '20px' }],
    ['zoomed', 'before', { width: '50px', 'margin-left': '10px' }],
    ['contents', 'before', { width: '100px', 'margin-left': '20px' }],
    ['contents-deep', 'after', { width: '50px', height: '3px' }],
    ['e-centred', null, { 'margin-left': '50px', 'margin-right': '50px' }],
    ['e-end', null, { 'margin-left': '20px', 'margin-right': '80px' }],
    [
      'e-inline',
      null,
      { 'margin-left': '10%', 'margin-top': '10%', 'padding-left': '5%' },
    ],
    [
      'e-shifted',
      null,
      { top: '10px', right: '-10px', bottom: '-10px', left: '10px' },
    ],
    ['e-ib', null, { 'margin-left': '20px' }],
    ['e-grid', null, { 'margin-left': '5px', 'padding-left': '5px' }],
    ['e-abs', null, { 'margin-left': '22px' }],
    ['e-held', null, { 'margin-bottom': '20px' }],
    ['e-lr', null, { 'margin-left': '10px', 'margin-right': '5px' }],
    ['e-cell', null, { 'margin-left': '0px' }],
    ['f-after', 'after', margins('0px 0px 0px 160px')],
    ['f-before', 'before', margins('15px 80px 15px 80px')],
    ['f-both', null, margins('15px 80px 15px 80px')],
    ['f-share', null, margins('0px 0px 0px 60px')],
    ['f-share-b', null, margins('0px 60px 0px 0px')],
    ['f-three', null, margins('0px 40px 0px 0px')],
    ['f-three-b', null, margins('15px 40px 15px 40px')],
    ['f-gap', null, margins('0px 0px 0px 20px')],
    ['f-held', null, margins('15px 15px 15px 145px')],
    ['f-pct', null, margins('10px 140px 20px 20px')],
    ['f-pct-b', null, margins('20px 20px 10px 140px')],
    ['f-grown', null, margins('0px 0px 0px 110px')],
    ['f-spread-a', null, margins('0px 80px 0px 0px')],
    ['f-reverse', null, margins('0px 0px 0px 160px')],
    ['f-reverse-a', null, margins('0px 0px 0px 10px')],
    ['f-reverse-b', null, margins('0px 0px 0px 10px')],
    ['f-rtl', null, margins('0px 0px 0px 160px')],
    ['f-rtl-both', null, margins('15px 80px 15px 80px')],
    ['f-wide', null, margins('15px 0px 15px 0px')],
    ['f-tall', null, margins('0px 80px 0px 80px')],
    ['f-column', null, margins('45px 80px 45px 80px')],
    ['f-down', null, margins('90px 0px 0px 0px')],
    ['f-up', null, margins('0px 0px 90px 0px')],
    ['f-column-gap', null, margins('60px 0px 0px 0px')],
    ['f-column-up', null, margins('0px 0px 80px 0px')],
    ['f-column-rtl', null, margins('0px 0px 0px 160px')],
    ['f-column-rtl-b', null, margins('0px 160px 0px 0px')],
    ['f-column-wide', null, margins('45px 0px 45px 0px')],
    ['f-wrap', null, margins('0px 0px 0px 80px')],
    ['f-wrap-b', null, margins('15px 40px 15px 40px')],
    ['f-wrap-gap', null, margins('0px 0px 0px 30px')],
    ['f-wrap-gap-b', null, margins('15px 15px 15px 15px')],
    ['f-wrap-reverse', null, margins('0px 0px 0px 80px')],
    ['f-wrap-reverse-b', null, margins('25px 40px 25px 40px')],
    ['f-wrap-rtl', null, margins('0px 0px 0px 60px')],
    ['f-wrap-rtl-b', null, margins('40px 130px 0px 0px')],
    ['f-again', null, margins('30px 0px 0px 0px')],
    ['f-again-b', null, margins('0px 0px 30px 0px')],
    ['f-packed', null, margins('10px 0px 0px 0px')],
    ['f-centred', null, margins('10px 0px 0px 0px')],
    ['f-spaced', null, margins('5px 30px 5px 30px')],
    ['f-stretched', null, margins('55px 0px 0px 0px')],
    ['f-stretched-beside', null, margins('40px 0px 0px 0px')],
    ['f-stretched-holds', null, margins('55px 0px 0px 0px')],
    ['f-capped', null, margins('55px 0px 0px 0px')],
    ['f-shifted', null, margins('50px 0px 0px 80px')],
    ['f-first', null, margins('0px 80px 0px 0px')],
    ['f-column-wrap', null, margins('0px 0px 0px 70px')],
    ['f-column-wrap-b', null, margins('0px 35px 0px 35px')],
    ['f-column-wrap-up', null, margins('0px 0px 0px 70px')],
    ['f-column-wrap-up-b', null, margins('40px 0px 0px 0px')],
    ['f-column-wrap-rtl', null, margins('0px 70px 0px 0px')],
    ['f-column-wrap-rtl-b', null, margins('0px 0px 40px 0px')],
    ['f-least-a', null, margins('25px 80px 25px 80px')],
    ['f-most-a', null, margins('10px 60px 10px 60px')],
    ['f-edges-a', null, margins('7px 67px 7px 67px')],
    ['f-lines-a', null, margins('60px 0px 0px 0px')],
    ['f-lines-up-a', null, margins('0px 0px 60px 0px')],
    ['f-nested-a', null, margins('10px 50px 10px 50px')],
    ['f-rl-a', null, margins('40px 15px 40px 15px')],
  ];

for (const [scale, rendered] of [
  ['1x', render],
  ['2x', render2x],
] as const) {
  metric(
    `getComputedStyle reads the box of a ::before as Chrome does, at ${scale}`,
    async () => {
      const { node } = await rendered(USED_PAGE, 400);
      const el = view(node);
      for (const [id, pseudo, want] of USED_ROWS) {
        const style = el.computedStyle(findById(el.document, id)!, pseudo)!;
        const read = Object.fromEntries(
          Object.keys(want).map((name) => [name, style[name]]),
        );
        assert.deepStrictEqual(read, want, `${id} ${pseudo ?? ''}`);
      }
    },
  );
}

/**
 * Absolute boxes placed against an inline box, whose size is that of its
 * fragments and which keeps no rectangle. No text, so that no row reads a
 * font: its height is its padding, 10px, and its width what is in it. The
 * rows are left, top, right, bottom, width, height, and the left and right
 * margins, each what Chrome 156 answers for this document.
 */
const INLINE_CB_PAGE =
  '<!doctype html><style>' +
  'body { margin: 0; font: 0/0 serif }' +
  '.w { width: 200px }' +
  '.r { position: relative; padding: 5px 0 }' +
  '.f { display: inline-block; width: 40px; height: 10px }' +
  '.t { position: absolute; left: 5px; top: 2px; width: 10px; height: 3px }' +
  '#pct { left: 5px; top: 0; width: 25%; height: 50%; margin-left: 10% }' +
  '#ends { left: auto; top: auto; right: 0; bottom: 0 }' +
  '#both { right: 6px; bottom: 3px; width: auto; height: auto }' +
  '#stat { left: auto; top: auto }' +
  '#marg { margin: 3px 4px }' +
  '#auto { left: 0; right: 0; margin: 0 auto }' +
  '.pad { padding: 5px 7px; border: 1px solid }' +
  '.moved { left: 7px; top: 3px }' +
  '.thin { width: 50px }' +
  '.rtl { direction: rtl }' +
  '.big { zoom: 2 }' +
  '.b::before { content: ""; position: absolute; left: 5px; top: 2px; width: 25%; height: 3px; margin-left: 10% }' +
  '.bare { position: relative }' +
  '.bare::before { content: ""; position: absolute; left: 5px; top: 0; width: 25%; height: 10px; margin-left: 10% }' +
  '.bare-end::before { left: auto; top: auto; right: 0; bottom: 0; width: 30px; margin-left: 0 }' +
  '.bare-pct::before { left: 0; top: 50%; width: 50%; height: 50%; margin-left: 0 }' +
  '.text { font: 16px/20px serif }' +
  '</style>' +
  '<div class="w"><span class="r"><b class="f"></b><i class="t" id="filled"></i></span></div>' +
  '<div class="w"><span class="r"><b class="f"></b><i class="t" id="pct"></i></span></div>' +
  '<div class="w"><span class="r"><b class="f"></b><i class="t" id="ends"></i></span></div>' +
  '<div class="w"><span class="r"><b class="f"></b><i class="t" id="both"></i></span></div>' +
  '<div class="w"><span class="r"><b class="f"></b><i class="t" id="stat"></i></span></div>' +
  '<div class="w"><span class="r"><b class="f"></b><i class="t" id="marg"></i></span></div>' +
  '<div class="w"><span class="r"><b class="f"></b><i class="t" id="auto"></i></span></div>' +
  '<div class="w"><span class="r pad"><b class="f"></b><i class="t" id="padded"></i></span></div>' +
  '<div class="w"><span class="r moved"><b class="f"></b><i class="t" id="shifted"></i></span></div>' +
  '<div class="w thin"><span class="r"><b class="f"></b><b class="f"></b><i class="t" id="wrapped"></i></span></div>' +
  '<div class="w thin"><span class="r"><i class="t" id="first"></i><b class="f"></b><b class="f"></b></span></div>' +
  '<div class="w rtl"><span class="r"><b class="f"></b><i class="t" id="rtl"></i></span></div>' +
  '<div class="w big"><span class="r"><b class="f"></b><i class="t" id="zoomed"></i></span></div>' +
  '<div class="w"><span class="r b" id="before"><b class="f"></b></span></div>' +
  '<div class="w"><span class="bare" id="empty"></span></div>' +
  '<div class="w"><span class="bare bare-end" id="empty-end"></span></div>' +
  '<div class="w"><span class="bare bare-pct" id="empty-pct"></span></div>' +
  '<div class="w"><span class="bare" id="empty-space"> </span></div>' +
  '<div class="w text"><span class="bare" id="empty-text"></span></div>';

const INLINE_CB_ROWS: [string, 'before' | null, string][] = [
  ['filled', null, '5px 2px 25px 5px 10px 3px 0px 0px'],
  ['pct', null, '5px 0px 21px 5px 10px 5px 4px 0px'],
  ['ends', null, '30px 7px 0px 0px 10px 3px 0px 0px'],
  ['both', null, '5px 2px 6px 3px 29px 5px 0px 0px'],
  ['stat', null, '40px -5px -10px 12px 10px 3px 0px 0px'],
  ['marg', null, '5px 2px 17px -1px 10px 3px 4px 4px'],
  ['auto', null, '0px 2px 0px 5px 10px 3px 15px 15px'],
  ['padded', null, '5px 2px 39px 5px 10px 3px 0px 0px'],
  ['shifted', null, '5px 2px 25px 5px 10px 3px 0px 0px'],
  ['wrapped', null, '5px 2px 25px 15px 10px 3px 0px 0px'],
  ['first', null, '5px 2px 25px 15px 10px 3px 0px 0px'],
  ['rtl', null, '5px 2px 25px 5px 10px 3px 0px 0px'],
  ['zoomed', null, '5px 2px 25px 5px 10px 3px 0px 0px'],
  ['before', 'before', '5px 2px 21px 5px 10px 3px 4px 0px'],
  ['empty', 'before', '5px 0px -5px -10px 0px 10px 0px 0px'],
  ['empty-end', 'before', '-30px -10px 0px 0px 30px 10px 0px 0px'],
  ['empty-pct', 'before', '0px 0px 0px 0px 0px 0px 0px 0px'],
  ['empty-space', 'before', '5px 0px -5px -10px 0px 10px 0px 0px'],
  ['empty-text', 'before', '5px 0px -5px -10px 0px 10px 0px 0px'],
];

for (const [scale, rendered] of [
  ['1x', render],
  ['2x', render2x],
] as const) {
  metric(
    `an absolute box placed against an inline box reads the insets it was placed by, at ${scale}`,
    async () => {
      const { node } = await rendered(INLINE_CB_PAGE, 400);
      const el = view(node);
      const read = [
        'left',
        'top',
        'right',
        'bottom',
        'width',
        'height',
        'margin-left',
        'margin-right',
      ];
      const wrong: string[] = [];
      for (const [id, pseudo, want] of INLINE_CB_ROWS) {
        const style = el.computedStyle(findById(el.document, id)!, pseudo)!;
        const got = read.map((name) => style[name]).join(' ');
        if (got !== want) wrong.push(`${id}: ${got}, Chrome ${want}`);
      }
      assert.deepStrictEqual(wrong, []);
    },
  );
}

metric(
  'the insets read against an inline box stand once a scroll moves it',
  async () => {
    // what is placed in the inline box and the inline box scroll together, so
    // what the one is to the other stays as it was
    const { node } = await render(
      '<!doctype html><style>' +
        'body { margin: 0; font: 0/0 serif }' +
        '#list { width: 200px; height: 20px; overflow: auto }' +
        '#tall { height: 100px }' +
        '.r { position: relative; padding: 5px 0 }' +
        '.f { display: inline-block; width: 40px; height: 10px }' +
        '#t { position: absolute; left: 5px; top: 2px; width: 10px; height: 3px }' +
        '</style><div id="list"><div id="tall"><span class="r"><b class="f"></b>' +
        '<i id="t"></i></span></div></div>',
    );
    const el = view(node);
    const insets = () => {
      const style = el.computedStyle(findById(el.document, 't')!)!;
      return ['left', 'top', 'right', 'bottom'].map((side) => style[side]);
    };
    assert.deepStrictEqual(insets(), ['5px', '2px', '25px', '5px']);
    el.scrollElementTo(findById(el.document, 'list')!, { y: 30 });
    assert.deepStrictEqual(insets(), ['5px', '2px', '25px', '5px']);
  },
);

test('the margins of the root box read as laid out', async () => {
  // Chrome 156, in a window 400 wide
  const { node } = await render(
    '<!doctype html><html id="r"><style>html { width: 200px; margin: 0 auto 5% }' +
      ' body { margin: 0 0 30px }</style>' +
      '<body><div style="height: 10px"></div></body></html>',
  );
  const el = view(node);
  const style = el.computedStyle(findById(el.document, 'r')!)!;
  assert.deepStrictEqual(
    [style['margin-left'], style['margin-right'], style['margin-bottom']],
    ['100px', '100px', '20px'],
  );
});

test('a ::before with no box reads as its rules compute it', async () => {
  const { node } = await render(
    '<!doctype html><style>' +
      '#none::before { content: "x"; display: none; width: 50%; height: 10%; margin-left: 10%;' +
      ' padding-left: 5%; top: 10%; position: relative }' +
      '#empty::before { width: 50%; height: 10%; margin-left: 10%; padding-left: 5% }' +
      '#gone::before { content: none; width: 50%; margin-left: 10% }' +
      '#normal::after { content: normal; width: 50%; margin-left: 10% }' +
      '#unseen { display: none }' +
      '#unseen::before { content: "x"; display: block; width: 50%; margin-left: 10% }' +
      '#held::before { content: "x"; display: block; width: 50%; margin-left: 10% }' +
      // what it holds is set in a box, and that box is none of its own
      '#contents::before { content: "x"; display: contents; width: 50%; height: 10%;' +
      ' margin-left: 10%; padding-left: 5%; top: 10%; position: relative }' +
      '#through { display: contents }' +
      '#through::before { content: "x"; display: contents; width: 50%; margin-left: 10% }' +
      '</style><div id="none"></div><div id="empty"></div><div id="gone"></div>' +
      '<div id="normal"></div><div id="unseen"></div>' +
      '<div id="contents"></div><div><div id="through"></div></div>' +
      '<div style="display: none"><div id="held"></div></div>',
  );
  const el = view(node);
  // Chrome 156: width, height, margin-left, padding-left, top
  const rows = [
    ['none', 'before', '50% 10% 10% 5% 10%'],
    ['empty', 'before', '50% 10% 10% 5% auto'],
    ['gone', 'before', '50% auto 10% 0px auto'],
    ['normal', 'after', '50% auto 10% 0px auto'],
    ['unseen', 'before', '50% auto 10% 0px auto'],
    ['held', 'before', '50% auto 10% 0px auto'],
    ['contents', 'before', '50% 10% 10% 5% 10%'],
    ['through', 'before', '50% auto 10% 0px auto'],
  ] as const;
  for (const [id, pseudo, want] of rows) {
    const style = el.computedStyle(findById(el.document, id)!, pseudo)!;
    const read = ['width', 'height', 'margin-left', 'padding-left', 'top'];
    assert.strictEqual(
      read.map((name) => style[name]).join(' '),
      want,
      `${id} ${pseudo}`,
    );
  }
});

test('the first frame of a ::before takes its computed width, where its style reads its box', async () => {
  const { node } = await render(
    '<!doctype html><style>@keyframes k { to { width: 100px } }' +
      '#a { width: 200px }' +
      '#a::before { content: ""; display: block; width: 50%; animation: k 100s paused }' +
      '</style><div id="a"></div>',
  );
  const el = view(node);
  const a = findById(el.document, 'a')!;
  // Chrome 156's `getKeyframes()` and `getComputedStyle()` of it
  const frames = el.cssKeyframesOf(a, 'before', 'k')!;
  assert.strictEqual(frames[0].values.width, '50%');
  assert.strictEqual(el.computedStyle(a, 'before')!.width, '100px');
});

/**
 * The frame `getKeyframes()` makes up for a rule with none at 0, in every
 * kind of box. Every value is what Chrome 156 answers for this document in
 * a window 400 wide. `.p` animations are half way, so what is read off the
 * box is a box an animation has moved.
 */
const FRAME_PAGE =
  '<!doctype html><style>' +
  'body { margin: 0; font: 16px/20px serif }' +
  '@keyframes k { to { width: 1px; height: 1px; min-width: 1px; line-height: 1px;' +
  ' margin-top: 1px; margin-right: 1px; margin-bottom: 1px; margin-left: 1px;' +
  ' padding-top: 1px; padding-right: 1px; padding-bottom: 1px; padding-left: 1px;' +
  ' top: 1px; left: 1px; bottom: 1px; right: 1px; transform: translate(1px, 1px);' +
  ' border-left-width: 1px } }' +
  '@keyframes i { to { width: 1px; margin-left: 1px; padding-left: 1px } }' +
  '@keyframes m { to { margin-left: 30px; padding-left: 30px; width: 80% } }' +
  '@keyframes n { to { margin-left: 60%; padding-left: 40%; margin-top: 30px; padding-top: 30px } }' +
  '.w { width: 200px; height: 100px; position: relative }' +
  '.s, .a::before { animation: k 100s paused; width: 50%; height: 25%; min-width: 5%;' +
  ' line-height: 1.5; margin: 5% auto 0 10%; padding: 1em 3px calc(1% + 1px) 5%;' +
  ' top: 10px; left: 10%; transform: translate(10%, 5px); border-left: 2px solid }' +
  '.a::before { content: ""; display: block }' +
  '.ab, .ab-p::before { position: absolute; bottom: calc(5% + 2px) }' +
  '.ab-p::before { content: "" }' +
  '.pad { padding: 10px }' +
  '.grid { display: grid; grid-template-columns: 50px 100px }' +
  '.flex { display: flex }' +
  '#fl { margin-right: 3px }' +
  '.big { zoom: 2 }' +
  '.lr { writing-mode: vertical-lr; height: 200px }' +
  '.in { animation: i 100s paused; margin-left: 10%; padding-left: 5% }' +
  '.p { animation-duration: 100s; animation-delay: -50s; animation-play-state: paused;' +
  ' animation-timing-function: linear }' +
  '.p1 { animation-name: m; margin-left: 10%; padding-left: 5%; width: 50% }' +
  '.p2 { animation-name: n; margin-left: 10%; padding-left: 5%; margin-top: 10px; padding-top: 10px }' +
  '.pb::before { content: ""; display: block; animation: m 100s -50s paused linear;' +
  ' margin-left: 10%; padding-left: 5%; width: 50% }' +
  '</style>' +
  '<div class="w"><div id="el" class="s"></div></div>' +
  '<div class="w"><div id="b" class="a"></div></div>' +
  '<div class="w"><div id="ab" class="s ab"></div></div>' +
  '<div class="w"><div id="ab-b" class="a ab-p"></div></div>' +
  '<div class="w pad"><div id="padded" class="s"></div></div>' +
  '<div class="w grid"><div></div><div id="item" class="s"></div></div>' +
  '<div class="w flex"><div id="fl" class="s"></div></div>' +
  '<div class="w big"><div id="zoomed" class="s"></div></div>' +
  '<div class="w lr"><div id="vert" class="s"></div></div>' +
  '<div class="w"><span id="inline" class="in"></span></div>' +
  '<div class="w"><div id="p1" class="p p1"></div></div>' +
  '<div class="w"><div id="p2" class="p p2"></div></div>' +
  '<div class="w"><div id="pb" class="pb"></div></div>';

const FRAME_PROPERTIES = [
  'width',
  'height',
  'min-width',
  'line-height',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'top',
  'left',
  'bottom',
  'right',
  'transform',
  'border-left-width',
];

const FRAME_ROWS: [string, '' | 'before', string, string][] = [
  [
    'el',
    '',
    'k',
    '50% | 25% | 5% | 1.5 | 10px | 65px | 0px | 20px | 16px | 3px | 3px | 10px | 10px | 10% | auto | auto | translate(10%, 5px) | 2px',
  ],
  [
    'b',
    'before',
    'k',
    '50% | 25% | 5% | 1.5 | 10px | 65px | 0px | 20px | 16px | 3px | 3px | 10px | 10px | 10% | auto | auto | translate(10%, 5px) | 2px',
  ],
  [
    'ab',
    '',
    'k',
    '50% | 25% | 5% | 1.5 | 10px | 0px | 0px | 20px | 16px | 3px | 3px | 10px | 10px | 10% | calc(5% + 2px) | auto | translate(10%, 5px) | 2px',
  ],
  [
    'ab-b',
    'before',
    'k',
    '50% | 25% | 5% | 1.5 | 10px | 0px | 0px | 20px | 16px | 3px | 3px | 10px | 10px | 10% | calc(5% + 2px) | auto | translate(10%, 5px) | 2px',
  ],
  [
    'padded',
    '',
    'k',
    '50% | 25% | 5% | 1.5 | 10px | 65px | 0px | 20px | 16px | 3px | 3px | 10px | 10px | 10% | auto | auto | translate(10%, 5px) | 2px',
  ],
  [
    'item',
    '',
    'k',
    '50% | 25% | 5% | 1.5 | 5px | 0px | 0px | 10px | 16px | 3px | 2px | 5px | 10px | 10% | auto | auto | translate(10%, 5px) | 2px',
  ],
  [
    'fl',
    '',
    'k',
    '50% | 25% | 5% | 1.5 | 10px | 3px | 0px | 20px | 16px | 3px | 3px | 10px | 10px | 10% | auto | auto | translate(10%, 5px) | 2px',
  ],
  [
    'zoomed',
    '',
    'k',
    '50% | 25% | 5% | 1.5 | 10px | 65px | 0px | 20px | 16px | 3px | 3px | 10px | 10px | 10% | auto | auto | translate(10%, 5px) | 2px',
  ],
  [
    'vert',
    '',
    'k',
    '50% | 25% | 5% | 1.5 | 10px | 0px | 0px | 20px | 16px | 3px | 3px | 10px | 10px | 10% | auto | auto | translate(10%, 5px) | 2px',
  ],
  // an inline box has no rectangle to read a percentage of
  [
    'inline',
    '',
    'i',
    'auto | - | - | - | - | - | - | 10% | - | - | - | 5% | - | - | - | - | - | -',
  ],
  // a length as it is under the animation, anything else off the box
  [
    'p1',
    '',
    'm',
    '50% | - | - | - | - | - | - | 25px | - | - | - | 20px | - | - | - | - | - | -',
  ],
  [
    'p2',
    '',
    'n',
    '- | - | - | - | 10px | - | - | 70px | 10px | - | - | 45px | - | - | - | - | - | -',
  ],
];

for (const [scale, rendered] of [
  ['1x', render],
  ['2x', render2x],
] as const) {
  metric(
    `the frame getKeyframes() makes up reads margins and padding off the box, and the rest as computed, at ${scale}`,
    async () => {
      const { node } = await rendered(FRAME_PAGE, 400);
      const el = view(node);
      const wrong: string[] = [];
      for (const [id, pseudo, name, want] of FRAME_ROWS) {
        const element = findById(el.document, id)!;
        const { values } = el.cssKeyframesOf(element, pseudo, name)![0];
        const got = FRAME_PROPERTIES.map((p) => values[p] ?? '-').join(' | ');
        if (got !== want) wrong.push(`${id}: ${got}\n  Chrome: ${want}`);
      }
      assert.deepStrictEqual(wrong, []);
    },
  );
}

metric(
  'a ::before under an animation reads what is off its box in the frame getKeyframes() makes up, as its style does',
  async () => {
    const { node } = await render(FRAME_PAGE, 400);
    const el = view(node);
    const pb = findById(el.document, 'pb')!;
    const { values } = el.cssKeyframesOf(pb, 'before', 'm')![0];
    const style = el.computedStyle(pb, 'before')!;
    // Chrome 156, both of them
    assert.strictEqual(values['margin-left'], '25px');
    assert.strictEqual(style['margin-left'], '25px');
    assert.strictEqual(values['padding-left'], '20px');
    assert.strictEqual(style['padding-left'], '20px');
  },
);

/** Each read of a `transform`, and which of them Chrome 156 reads for this
 *  document. */
const TRANSFORM_PAGE =
  '<!doctype html><style>' +
  'body { margin: 0; font: 16px/20px serif }' +
  '.t { transform: translate(10px, 5px) rotate(10deg) }' +
  '.b::before { transform: translate(10px, 5px) }' +
  '#gone { display: none }' +
  '#under { display: none }' +
  '#contents { display: contents }' +
  '#pct { display: none; transform: translateX(10%) }' +
  '#none-before { display: none }' +
  '#none-before::before { content: "x" }' +
  '#under-before::before { content: "x" }' +
  '#off::before { content: "x"; display: none }' +
  '#drawn { width: 100px; height: 20px }' +
  '#drawn-before::before { content: "x"; display: block; width: 100px }' +
  '#contents-before::before { content: "x"; display: contents }' +
  '#hidden-box { content-visibility: hidden }' +
  '</style>' +
  '<div id="gone" class="t"></div>' +
  '<div id="pct"></div>' +
  '<div id="under"><div id="kid" class="t"></div><div id="under-before" class="b"></div></div>' +
  '<div id="contents" class="t"></div>' +
  '<div id="no-content" class="b"></div>' +
  '<div id="none-before" class="b"></div>' +
  '<div id="off" class="b"></div>' +
  '<div id="drawn" class="t"></div>' +
  '<div id="drawn-before" class="b"></div>' +
  '<div id="contents-before" class="b"></div>' +
  '<svg width="20" height="20"><rect id="shape" class="t" width="5" height="5" /></svg>' +
  '<div id="hidden-box"><div id="hid" class="t"></div></div>' +
  '<canvas><div id="fallback" class="t"></div></canvas>';

metric(
  'a transform reads none where nothing renders the element, and its matrix where something does',
  async () => {
    const { node } = await render(TRANSFORM_PAGE, 400);
    const el = view(node);
    const read = (id: string, pseudo: 'before' | null = null) =>
      el.computedStyle(findById(el.document, id)!, pseudo)!.transform;
    for (const id of ['gone', 'pct', 'kid', 'contents']) {
      assert.strictEqual(read(id), 'none', id);
    }
    for (const id of ['under-before', 'no-content', 'none-before', 'off']) {
      assert.strictEqual(read(id, 'before'), 'none', `${id}::before`);
    }
    assert.strictEqual(
      read('drawn'),
      'matrix(0.984808, 0.173648, -0.173648, 0.984808, 10, 5)',
    );
    assert.strictEqual(
      read('drawn-before', 'before'),
      'matrix(1, 0, 0, 1, 10, 5)',
    );
    // and what `content-visibility: hidden` skips is laid out for the read,
    // as Chrome lays it out
    assert.strictEqual(
      read('hid'),
      'matrix(0.984808, 0.173648, -0.173648, 0.984808, 10, 5)',
    );
    // a drawing's element reads its matrix, resolved against its fill box,
    // as Chromium, Firefox and WebKit read it
    assert.strictEqual(
      read('shape'),
      'matrix(0.984808, 0.173648, -0.173648, 0.984808, 10, 5)',
    );
    // a canvas's fallback reads the list it computes to here, where Chromium
    // and WebKit read none and Firefox its matrix
    assert.strictEqual(read('fallback'), 'translate(10px, 5px) rotate(10deg)');
    assert.strictEqual(
      read('contents-before', 'before'),
      'translate(10px, 5px)',
    );
  },
);

test('what a computed style reads from a box says so, by name and in camel case', async () => {
  const { node } = await render(
    '<div id="a" style="position: absolute; top: 1px; left: 1px; ' +
      'border: 1px solid; transform: translateX(10%)"></div>' +
      '<div id="b" style="position: relative; top: 1px; border: 1px solid; ' +
      'transform: translateX(10%); writing-mode: vertical-rl; direction: rtl"></div>' +
      // a grid, whose track lists are its tracks as laid out: of a template,
      // since a grid with neither one nor items reads `none`
      '<div id="c" style="display: grid; grid-template: 1px / 1px"></div>' +
      // and one with neither template, whose `grid-template` reads them
      '<div id="d" style="display: grid"><i></i></div>',
  );
  const el = view(node);
  const lines = { tracks: 1, named: new Map(), names: [[], []], areas: [] };
  const box = (at: number): Parameters<typeof cssomStyle>[2] => ({
    width: 100 + at,
    height: 200 + at,
    margin: [1 + at, 2 + at, 3 + at, 4 + at],
    // the same all round, or `border` reads '' at either
    border: [5 + at, 5 + at, 5 + at, 5 + at],
    padding: [9 + at, 10 + at, 11 + at, 12 + at],
    insets: [13 + at, 14 + at, 15 + at, 16 + at],
    grid: {
      cols: [[0, 100 + at]],
      rows: [[0, 200 + at]],
      colLines: lines,
      rowLines: lines,
      first: null,
      atNarrowest: 0,
      // an item in it, so that a grid with no template reads its tracks
      lanes: {
        cols: [],
        rows: [],
        areas: [],
        items: [boxOf(el, 'd') as unknown as Box],
      },
    },
  });
  // what any of them reads from its box
  const names = new Set<string>(SHORTHAND_NAMES);
  const moved = new Set<string>();
  for (const id of ['a', 'b', 'c', 'd']) {
    const { style } = boxOf(el, id) as unknown as { style: ComputedStyle };
    const one = cssomStyle(style, 1, box(0));
    const other = cssomStyle(style, 1, box(30));
    for (const name of [...Object.keys(one), ...SHORTHAND_NAMES]) {
      names.add(name);
      if (one[name] !== other[name]) moved.add(name);
    }
  }
  for (const name of names) {
    assert.strictEqual(comesFromBox(name), moved.has(name), name);
  }
  assert.ok(comesFromBox('marginInlineEnd'));
  assert.ok(comesFromBox('insetBlockStart'));
  assert.ok(comesFromBox('margin'));
  assert.ok(comesFromBox('borderBlockEnd'));
  assert.ok(!comesFromBox('--width'));
  assert.ok(!comesFromBox('display'));
});

/**
 * Each shorthand as Chrome 156 reads it, by `getPropertyValue` and in camel
 * case alike: the property, the `style` of an element in a box 400px by 300px
 * with black text at 16px, and what it reads, '' where its longhands cannot be
 * said in it. Written by asking Chrome, so change a row by asking it again.
 */
const SHORTHAND_ROWS: readonly (readonly [string, string, string])[] = [
  ['margin', 'margin: 15px 80px', '15px 80px'],
  ['margin', 'margin: 1px 2px 3px 4px', '1px 2px 3px 4px'],
  ['margin', 'margin: 1px 2px 3px', '1px 2px 3px'],
  ['margin', 'margin: 5px', '5px'],
  ['margin', 'margin: 10%', '40px'],
  ['margin', 'width: 100px; margin: 0 auto', '0px 150px'],
  ['margin', 'margin: -5px', '-5px'],
  ['margin', 'margin: 1.5px 2.25px', '1.5px 2.25px'],
  ['margin', 'display: inline; margin: 1px 2px', '1px 2px'],
  ['margin', 'display: none; margin: 10% auto 3px', '10% auto 3px'],
  ['margin', 'zoom: 2; margin: 1px 2px', '1px 2px'],
  ['padding', 'padding: 1px 2px', '1px 2px'],
  ['padding', 'padding: 10%', '40px'],
  ['padding', 'display: none; padding: 10% 3px', '10% 3px'],
  ['inset', 'position: absolute; inset: 1px 2px 3px 4px', '1px 2px 3px 4px'],
  [
    'inset',
    'position: absolute; top: 5px; left: 6px; width: 10px; height: 10px',
    '5px 384px 285px 6px',
  ],
  ['inset', 'position: relative; top: 5px', '5px 0px -5px'],
  ['inset', 'position: sticky; top: 1px', '1px auto auto'],
  ['inset', 'inset: 3px', '3px'],
  ['inset', 'display: none; position: absolute; inset: 10% 3px', '10% 3px'],
  [
    'border-width',
    'border: 1px solid; border-left-width: 2px',
    '1px 1px 1px 2px',
  ],
  ['border-width', 'border-style: solid; border-width: 1px 2px', '1px 2px'],
  ['border-width', 'border-width: 5px', '0px'],
  ['border-width', 'display: none; border-top: 2px solid', '2px 0px 0px'],
  [
    'border-style',
    'border-top: 2px dashed; border-bottom: 3px dotted',
    'dashed none dotted',
  ],
  ['border-style', 'border-style: solid', 'solid'],
  [
    'border-color',
    'border-color: red green blue yellow',
    'rgb(255, 0, 0) rgb(0, 128, 0) rgb(0, 0, 255) rgb(255, 255, 0)',
  ],
  ['border-color', 'border-color: red', 'rgb(255, 0, 0)'],
  ['border-color', 'border-color: rgba(1, 2, 3, 0.5)', 'rgba(1, 2, 3, 0.5)'],
  ['border-radius', 'border-radius: 1px 2px 3px 4px', '1px 2px 3px 4px'],
  ['border-radius', 'border-radius: 10px / 20px', '10px / 20px'],
  ['border-radius', 'border-radius: 10% 5px', '10% 5px'],
  ['border-radius', 'border-radius: calc(10% + 2px)', 'calc(10% + 2px)'],
  [
    'border-radius',
    'border-radius: 1px 2px 3px 4px / 5px 6px 7px 8px',
    '1px 2px 3px 4px / 5px 6px 7px 8px',
  ],
  ['border-radius', 'border-radius: 5px / 5px', '5px'],
  [
    'border-radius',
    'border-top-left-radius: 5px 7px',
    '5px 0px 0px / 7px 0px 0px',
  ],
  ['corner-shape', 'corner-shape: squircle', 'superellipse(2)'],
  [
    'corner-shape',
    'corner-shape: bevel notch',
    'superellipse(0) superellipse(-infinity)',
  ],
  [
    'corner-shape',
    'corner-top-left-shape: scoop',
    'superellipse(-1) superellipse(1) superellipse(1)',
  ],
  ['corner-shape', 'corner-shape: square', 'superellipse(infinity)'],
  ['corner-shape', 'corner-shape: superellipse(3)', 'superellipse(3)'],
  ['scroll-margin', 'scroll-margin: 1px 2px 3px 4px', '1px 2px 3px 4px'],
  ['scroll-margin', 'scroll-margin: 5px', '5px'],
  ['scroll-padding', 'scroll-padding: 1px 2px', '1px 2px'],
  ['scroll-padding', 'scroll-padding: 10%', '10%'],
  ['scroll-padding', 'scroll-padding: auto 5px', 'auto 5px'],
  ['margin-block', 'margin: 15px 80px', '15px'],
  ['margin-inline', 'margin: 15px 80px', '80px'],
  ['margin-inline', 'width: 100px; margin: 0 auto', '150px'],
  ['margin-block', 'margin-block: 1px 2px', '1px 2px'],
  ['margin-inline', 'margin-inline: 3px 4px', '3px 4px'],
  [
    'margin-block',
    'writing-mode: vertical-rl; margin: 1px 2px 3px 4px',
    '2px 4px',
  ],
  [
    'margin-inline',
    'writing-mode: vertical-rl; margin: 1px 2px 3px 4px',
    '1px 3px',
  ],
  ['margin-inline', 'direction: rtl; margin: 1px 2px 3px 4px', '2px 4px'],
  ['padding-block', 'padding: 1px 2px 3px 4px', '1px 3px'],
  ['padding-inline', 'padding: 1px 2px 3px 4px', '4px 2px'],
  ['inset-block', 'position: absolute; inset: 1px 2px 3px 4px', '1px 3px'],
  ['inset-inline', 'position: absolute; inset: 1px 2px 3px 4px', '4px 2px'],
  ['inset-inline', 'position: absolute; inset-inline: 3px', '3px'],
  ['inset-block', 'display: none', 'auto'],
  ['scroll-margin-block', 'scroll-margin: 1px 2px 3px 4px', '1px 3px'],
  ['scroll-margin-inline', 'scroll-margin: 1px 2px 3px 4px', '4px 2px'],
  [
    'scroll-margin-block',
    'writing-mode: vertical-rl; scroll-margin: 1px 2px 3px 4px',
    '2px 4px',
  ],
  ['scroll-padding-block', 'scroll-padding: 1px 2px', '1px'],
  [
    'scroll-padding-inline',
    'direction: rtl; scroll-padding: 1px 2px 3px 4px',
    '2px 4px',
  ],
  [
    'border-block-width',
    'border-style: solid; border-width: 1px 2px 3px 4px',
    '1px 3px',
  ],
  [
    'border-inline-width',
    'border-style: solid; border-width: 1px 2px 3px 4px',
    '4px 2px',
  ],
  [
    'border-block-style',
    'border-style: solid dashed dotted double',
    'solid dotted',
  ],
  [
    'border-inline-style',
    'border-style: solid dashed dotted double',
    'double dashed',
  ],
  [
    'border-block-color',
    'border-color: red green blue yellow',
    'rgb(255, 0, 0) rgb(0, 0, 255)',
  ],
  [
    'border-inline-color',
    'border-color: red green blue yellow',
    'rgb(255, 255, 0) rgb(0, 128, 0)',
  ],
  ['border-inline-color', 'border-color: red', 'rgb(255, 0, 0)'],
  ['border', 'border: 1px solid red', '1px solid rgb(255, 0, 0)'],
  ['border', 'border: medium solid', '3px solid rgb(0, 0, 0)'],
  ['border', 'border: 1.5px solid red', '1px solid rgb(255, 0, 0)'],
  ['border', 'border-style: none; border-width: 5px', '0px none rgb(0, 0, 0)'],
  ['border', 'border: hidden 2px', '0px hidden rgb(0, 0, 0)'],
  [
    'border',
    'display: none; border: 5px solid red',
    '5px solid rgb(255, 0, 0)',
  ],
  [
    'border',
    'display: inline; border: 1px solid red',
    '1px solid rgb(255, 0, 0)',
  ],
  ['border', 'color: red', '0px none rgb(255, 0, 0)'],
  ['border', 'border-color: transparent', '0px none rgba(0, 0, 0, 0)'],
  [
    'border',
    'border: 1px solid red; border-image: url(https://example.test/a.png) 1',
    '1px solid rgb(255, 0, 0)',
  ],
  ['border', 'border: 1px solid red; border-left-width: 2px', ''],
  ['border', 'border-top: 2px dashed blue', ''],
  ['border', 'border: 1px solid; border-color: red green', ''],
  ['border-top', 'border: 1px solid red', '1px solid rgb(255, 0, 0)'],
  [
    'border-right',
    'border-right: 2px dashed blue',
    '2px dashed rgb(0, 0, 255)',
  ],
  [
    'border-bottom',
    'border-bottom: 3px dotted lime',
    '3px dotted rgb(0, 255, 0)',
  ],
  ['border-left', 'border-left: 4px double red', '4px double rgb(255, 0, 0)'],
  ['border-top', 'display: none', '0px none rgb(0, 0, 0)'],
  ['border-block', 'border-block: 1px solid red', '1px solid rgb(255, 0, 0)'],
  ['border-block', 'border-block-start: 1px solid red', ''],
  [
    'border-inline',
    'border-inline: 2px dashed blue',
    '2px dashed rgb(0, 0, 255)',
  ],
  ['border-inline', 'border-inline-start: 2px dashed blue', ''],
  [
    'border-block',
    'writing-mode: vertical-rl; border-left: 1px solid red; border-right: 1px solid red',
    '1px solid rgb(255, 0, 0)',
  ],
  [
    'border-block-start',
    'border-top: 1px solid red',
    '1px solid rgb(255, 0, 0)',
  ],
  [
    'border-block-end',
    'border-bottom: 2px dashed blue',
    '2px dashed rgb(0, 0, 255)',
  ],
  [
    'border-inline-start',
    'border-left: 3px dotted lime',
    '3px dotted rgb(0, 255, 0)',
  ],
  [
    'border-inline-end',
    'border-right: 4px double red',
    '4px double rgb(255, 0, 0)',
  ],
  [
    'border-inline-start',
    'direction: rtl; border-right: 2px dashed blue',
    '2px dashed rgb(0, 0, 255)',
  ],
  ['outline', 'outline: 2px solid red', '2px solid rgb(255, 0, 0)'],
  ['outline', 'outline: 2px auto red', '2px auto rgb(255, 0, 0)'],
  [
    'outline',
    'outline-style: none; outline-width: 5px',
    '5px none rgb(0, 0, 0)',
  ],
  ['outline', 'outline: thick double', '5px double rgb(0, 0, 0)'],
  ['outline', 'outline: 0 solid', '0px solid rgb(0, 0, 0)'],
  ['outline', 'color: red', '3px none rgb(255, 0, 0)'],
  [
    'outline',
    'display: none; outline: 2px solid red',
    '2px solid rgb(255, 0, 0)',
  ],
  ['border-spacing', 'border-spacing: 1px 2px', '1px 2px'],
  ['border-spacing', 'border-spacing: 3px', '3px'],
  ['border-spacing', 'border-spacing: 0 2px', '0px 2px'],
  ['gap', 'gap: 10px 20px', '10px 20px'],
  ['gap', 'gap: 5px', '5px'],
  ['gap', 'row-gap: 5px', '5px normal'],
  ['gap', 'column-gap: 5px', 'normal 5px'],
  ['gap', 'gap: 10% 5px', '10% 5px'],
  ['gap', 'gap: 0', '0px'],
  ['gap', 'gap: calc(1px + 10%)', 'calc(10% + 1px)'],
  ['grid-gap', 'gap: 10px 20px', '10px 20px'],
  ['flex', 'flex: 1', '1 1 0%'],
  ['flex', 'flex: 2 3 40px', '2 3 40px'],
  ['flex', 'flex: none', '0 0 auto'],
  ['flex', 'flex: auto', '1 1 auto'],
  ['flex', 'flex: 1 1 10%', '1 1 10%'],
  ['flex', 'flex: 0 0 content', '0 0 content'],
  ['flex', 'flex: 0', '0 1 0%'],
  ['flex', 'flex: 1 0', '1 0 0%'],
  ['flex', 'flex-basis: 0', '0 1 0px'],
  ['flex', 'flex: 0 0 0', '0 0 0px'],
  ['flex', 'flex-basis: calc(10% + 5px)', '0 1 calc(10% + 5px)'],
  ['flex', 'flex-grow: 1.5', '1.5 1 auto'],
  ['flex', 'flex-shrink: 0', '0 0 auto'],
  ['flex', 'display: none; flex: 1', '1 1 0%'],
  ['flex-flow', 'flex-flow: column wrap', 'column wrap'],
  ['flex-flow', 'flex-direction: row-reverse', 'row-reverse nowrap'],
  ['flex-flow', 'flex-wrap: wrap-reverse', 'row wrap-reverse'],
  ['place-content', 'place-content: center', 'center'],
  ['place-content', 'place-content: center flex-start', 'center flow-start'],
  ['place-content', 'justify-content: flex-start', 'normal flow-start'],
  ['place-content', 'align-content: flex-end', 'flow-end normal'],
  [
    'place-content',
    'align-content: space-around; justify-content: space-evenly',
    'space-around space-evenly',
  ],
  ['place-content', 'justify-content: left', 'normal left'],
  ['place-items', 'place-items: center', 'center'],
  ['place-items', 'place-items: center flex-start', 'center flow-start'],
  ['place-items', 'justify-items: stretch', 'normal stretch'],
  ['place-self', 'place-self: center', 'center'],
  ['place-self', 'place-self: center flex-start', 'center flow-start'],
  ['place-self', 'place-self: auto center', 'auto center'],
  ['place-self', 'align-self: baseline', 'baseline auto'],
  [
    'place-self',
    'align-self: flex-end; justify-self: flex-start',
    'flow-end flow-start',
  ],
  ['grid-row', 'grid-row: 1 / 3', '1 / 3'],
  ['grid-row', 'grid-row: span 2', 'span 2'],
  ['grid-row', 'grid-row: foo', 'foo'],
  ['grid-row', 'grid-row: 2 foo / span 3 bar', '2 foo / span 3 bar'],
  ['grid-column', 'grid-column: span 2 / auto', 'span 2'],
  ['grid-column', 'grid-column: span 2 / span 3', 'span 2 / span 3'],
  ['grid-column', 'grid-column: foo 2', '2 foo'],
  ['grid-column', 'grid-column: span foo', 'span foo'],
  ['grid-column', 'grid-column: span 1 foo', 'span foo'],
  ['grid-column', 'grid-column: 1 / foo', '1 / foo'],
  ['grid-column', 'grid-column: -1', '-1'],
  ['grid-column', 'grid-column: auto / 3', 'auto / 3'],
  ['grid-column', 'grid-column: foo / foo', 'foo'],
  ['grid-column', 'grid-column: foo / bar', 'foo / bar'],
  ['grid-column', 'grid-column: 1 / 1', '1 / 1'],
  ['grid-column', 'grid-column: span 1', 'span 1'],
  ['grid-area', 'grid-area: 1 / 2 / 3 / 4', '1 / 2 / 3 / 4'],
  ['grid-area', 'grid-area: foo', 'foo'],
  [
    'grid-area',
    'grid-row: 1 / 3; grid-column: span 2 / auto',
    '1 / span 2 / 3',
  ],
  ['grid-area', 'grid-area: 1 / 2', '1 / 2'],
  ['grid-area', 'grid-row: foo', 'foo / auto'],
  ['grid-area', 'grid-column: 2', 'auto / 2'],
  ['grid-area', 'grid-area: a / a', 'a'],
  ['grid-area', 'grid-area: a / a / b', 'a / a / b'],
  ['grid-area', 'grid-area: 1 / a', '1 / a'],
  ['grid-area', 'grid-area: auto / auto / 2', 'auto / auto / 2'],
  ['grid-area', 'grid-area: auto / auto / auto / 2', 'auto / auto / auto / 2'],
  [
    'grid-area',
    'grid-column: span 2 / span 3',
    'auto / span 2 / auto / span 3',
  ],
  ['grid-area', 'grid-area: span 2', 'span 2'],
  ['grid-area', 'display: none', 'auto'],
  ['border-image', 'color: red', 'none'],
  [
    'border-image',
    'border-image: url(https://example.test/a.png) 10% / 20 / 30px repeat',
    'url("https://example.test/a.png") 10% / 20 / 30px repeat',
  ],
  // what is not initial, as CSSOM has a shorthand and WPT's
  // list-style-computed, where Chrome writes all three
  ['list-style', 'list-style: square inside', 'inside square'],
  ['list-style', 'list-style: none', 'none'],
  [
    'list-style',
    'list-style: lower-roman url(https://example.test/a.png)',
    'url("https://example.test/a.png") lower-roman',
  ],
  ['list-style', 'list-style-type: "x"', '"x"'],
  ['list-style', 'list-style-position: inside', 'inside'],
  ['list-style', 'display: none', 'outside'],
  [
    'list-style-image',
    'font-size: 40px; list-style-image: radial-gradient(circle calc(-0.5em + 10px) at 1px 2px, red, blue)',
    'radial-gradient(0px at 1px 2px, rgb(255, 0, 0), rgb(0, 0, 255))',
  ],
  [
    'background-image',
    'background-image: linear-gradient(black 0% 20px, 25%, green 30% 60%)',
    'linear-gradient(rgb(0, 0, 0) 0%, rgb(0, 0, 0) 20px, 25%, rgb(0, 128, 0) 30%, rgb(0, 128, 0) 60%)',
  ],
  [
    'content',
    'content: conic-gradient(from 0.25turn, red 0deg, blue calc(180deg - 10deg))',
    'conic-gradient(from 90deg, rgb(255, 0, 0) 0deg, rgb(0, 0, 255) 170deg)',
  ],
  ['list-style-type', 'list-style-type: "x"', '"x"'],
  [
    'background',
    'display: none',
    'rgba(0, 0, 0, 0) none repeat scroll 0% 0% / auto padding-box border-box',
  ],
  [
    'background',
    'background: red',
    'rgb(255, 0, 0) none repeat scroll 0% 0% / auto padding-box border-box',
  ],
  [
    'background',
    'background: url(https://example.test/a.png) no-repeat center / cover',
    'rgba(0, 0, 0, 0) url("https://example.test/a.png") no-repeat scroll 50% 50% / cover padding-box border-box',
  ],
  [
    'background',
    'background: url(https://example.test/a.png), linear-gradient(red, blue) red',
    'url("https://example.test/a.png") repeat scroll 0% 0% / auto padding-box border-box, rgb(255, 0, 0) linear-gradient(rgb(255, 0, 0), rgb(0, 0, 255)) repeat scroll 0% 0% / auto padding-box border-box',
  ],
  [
    'background',
    'background: fixed content-box padding-box',
    'rgba(0, 0, 0, 0) none repeat fixed 0% 0% / auto content-box padding-box',
  ],
  [
    'background',
    'background-image: url(https://example.test/a.png), url(https://example.test/b.png); background-repeat: no-repeat',
    'url("https://example.test/a.png") no-repeat scroll 0% 0% / auto padding-box border-box, rgba(0, 0, 0, 0) url("https://example.test/b.png") no-repeat scroll 0% 0% / auto padding-box border-box',
  ],
  [
    'background',
    'background-image: url(https://example.test/a.png), url(https://example.test/b.png), url(https://example.test/a.png); background-size: 10px, 20px',
    'url("https://example.test/a.png") repeat scroll 0% 0% / 10px auto padding-box border-box, url("https://example.test/b.png") repeat scroll 0% 0% / 20px auto padding-box border-box, rgba(0, 0, 0, 0) url("https://example.test/a.png") repeat scroll 0% 0% / 10px auto padding-box border-box',
  ],
  [
    'background',
    'background-size: 10px 20px; background-position: right 10px top 5px',
    'rgba(0, 0, 0, 0) none repeat scroll calc(100% - 10px) 5px / 10px 20px padding-box border-box',
  ],
  [
    'background',
    'background-repeat: repeat-x',
    'rgba(0, 0, 0, 0) none repeat-x scroll 0% 0% / auto padding-box border-box',
  ],
  [
    'background',
    'background-repeat: repeat-y',
    'rgba(0, 0, 0, 0) none repeat-y scroll 0% 0% / auto padding-box border-box',
  ],
  [
    'background',
    'background-repeat: space round',
    'rgba(0, 0, 0, 0) none space round scroll 0% 0% / auto padding-box border-box',
  ],
  [
    'background',
    'background-repeat: no-repeat repeat',
    'rgba(0, 0, 0, 0) none repeat-y scroll 0% 0% / auto padding-box border-box',
  ],
  [
    'background',
    'background-size: contain',
    'rgba(0, 0, 0, 0) none repeat scroll 0% 0% / contain padding-box border-box',
  ],
  [
    'background',
    'background-size: 50%',
    'rgba(0, 0, 0, 0) none repeat scroll 0% 0% / 50% auto padding-box border-box',
  ],
  [
    'background',
    'background-size: auto 10px',
    'rgba(0, 0, 0, 0) none repeat scroll 0% 0% / auto 10px padding-box border-box',
  ],
  [
    'background',
    'background-size: auto auto',
    'rgba(0, 0, 0, 0) none repeat scroll 0% 0% / auto padding-box border-box',
  ],
  [
    'background',
    'background-attachment: local',
    'rgba(0, 0, 0, 0) none repeat local 0% 0% / auto padding-box border-box',
  ],
  [
    'background',
    'background-clip: text',
    'rgba(0, 0, 0, 0) none repeat scroll 0% 0% / auto padding-box text',
  ],
  [
    'background',
    'background-origin: content-box',
    'rgba(0, 0, 0, 0) none repeat scroll 0% 0% / auto content-box border-box',
  ],
  [
    'background',
    'background-position: 10px',
    'rgba(0, 0, 0, 0) none repeat scroll 10px 50% / auto padding-box border-box',
  ],
  [
    'background',
    'background-position: bottom right',
    'rgba(0, 0, 0, 0) none repeat scroll 100% 100% / auto padding-box border-box',
  ],
  [
    'background',
    'background-position: 0 0',
    'rgba(0, 0, 0, 0) none repeat scroll 0px 0px / auto padding-box border-box',
  ],
  [
    'background',
    'background-image: none; background-repeat: repeat, no-repeat',
    'rgba(0, 0, 0, 0) none repeat scroll 0% 0% / auto padding-box border-box',
  ],
  [
    'background',
    'background-color: rgba(1, 2, 3, 0.5)',
    'rgba(1, 2, 3, 0.5) none repeat scroll 0% 0% / auto padding-box border-box',
  ],
  [
    'background',
    'background: currentcolor',
    'rgb(0, 0, 0) none repeat scroll 0% 0% / auto padding-box border-box',
  ],
  [
    'background',
    'background: linear-gradient(to right, red, blue)',
    'rgba(0, 0, 0, 0) linear-gradient(to right, rgb(255, 0, 0), rgb(0, 0, 255)) repeat scroll 0% 0% / auto padding-box border-box',
  ],
  [
    'background',
    'background-image: linear-gradient(red, blue), none',
    'linear-gradient(rgb(255, 0, 0), rgb(0, 0, 255)) repeat scroll 0% 0% / auto padding-box border-box, rgba(0, 0, 0, 0) none repeat scroll 0% 0% / auto padding-box border-box',
  ],
  [
    'background',
    'background-position: 10px 20px, 30px 40px; background-image: url(https://example.test/a.png), url(https://example.test/b.png)',
    'url("https://example.test/a.png") repeat scroll 10px 20px / auto padding-box border-box, rgba(0, 0, 0, 0) url("https://example.test/b.png") repeat scroll 30px 40px / auto padding-box border-box',
  ],
  [
    'background',
    'display: none; background: red 10% 20% / 50% no-repeat',
    'rgb(255, 0, 0) none no-repeat scroll 10% 20% / 50% auto padding-box border-box',
  ],
  ['columns', 'columns: 3 100px', '100px 3'],
  ['columns', 'columns: 3', '3'],
  ['columns', 'column-width: 100px', '100px'],
  ['columns', 'columns: auto', 'auto'],
  ['columns', 'column-count: 2; column-width: 1em', '16px 2'],
  ['column-rule', 'column-rule: 2px solid red', '2px solid rgb(255, 0, 0)'],
  ['column-rule', 'column-rule: 2px dotted', '2px dotted rgb(0, 0, 0)'],
  ['column-rule', 'column-rule: 0 none red', '0px rgb(255, 0, 0)'],
  ['column-rule', 'column-rule-style: hidden', '3px hidden rgb(0, 0, 0)'],
  ['column-rule', 'column-rule-color: red', '3px rgb(255, 0, 0)'],
  ['column-rule', 'display: none', '3px rgb(0, 0, 0)'],
  ['row-rule', 'row-rule: 2px solid red', '2px solid rgb(255, 0, 0)'],
  ['row-rule', 'row-rule-width: 1px', '1px rgb(0, 0, 0)'],
  ['rule', 'rule: 2px solid red', '2px solid rgb(255, 0, 0)'],
  ['rule', 'display: none', '3px rgb(0, 0, 0)'],
  ['rule', 'column-rule: 2px solid red', ''],
  // a list as it was written, its repeats as they were
  [
    'column-rule-width',
    'column-rule-width: repeat(calc(1 + 1), 2px, 4px), 6px',
    'repeat(2, 2px, 4px), 6px',
  ],
  [
    'column-rule',
    'column-rule: repeat(3, 2px solid red), 4px dotted blue',
    'repeat(3, 2px solid rgb(255, 0, 0)), 4px dotted rgb(0, 0, 255)',
  ],
  [
    'column-rule-color',
    'column-rule-color: color-mix(in srgb, red, blue), lime',
    'color(srgb 0.5 0 0.5), rgb(0, 255, 0)',
  ],
  ['column-rule', 'column-rule-style: solid, dotted', ''],
  ['rule-break', 'rule-break: intersection', 'intersection'],
  ['row-rule-visibility-items', 'rule-visibility-items: all', 'all'],
  ['rule-inset', 'rule-inset: 1em 50%', '16px 50% / 16px 50%'],
  ['row-rule-inset-cap-end', 'rule-inset: 1px overlap-join', 'overlap-join'],
  ['rule', 'row-rule: 2px solid red', ''],
  [
    'rule',
    'rule: 1px solid red; column-rule-break: none',
    '1px solid rgb(255, 0, 0)',
  ],
  ['transition', 'display: none', 'all'],
  ['transition', 'transition: opacity 1s ease-in 2s', 'opacity 1s ease-in 2s'],
  ['transition', 'transition: none', 'none'],
  ['transition', 'transition: all 1s', '1s'],
  ['transition', 'transition-property: none', 'none'],
  ['transition', 'transition-delay: 1s', '0s 1s'],
  ['transition', 'transition-timing-function: linear', 'linear'],
  ['transition', 'transition-behavior: allow-discrete', 'allow-discrete'],
  ['transition', 'transition: opacity 0s', 'opacity'],
  ['transition', 'transition: opacity 1s ease 0s', 'opacity 1s'],
  ['transition', 'transition: all 0s ease 0s normal', 'all'],
  [
    'transition',
    'transition: width 1s cubic-bezier(.1, .2, .3, .4)',
    'width 1s cubic-bezier(0.1, 0.2, 0.3, 0.4)',
  ],
  ['transition', 'transition: width 1s steps(2, end)', 'width 1s steps(2)'],
  ['transition', 'transition: none 1s', 'none 1s'],
  [
    'transition',
    'transition: opacity 1s, color 2s linear',
    'opacity 1s, color 2s linear',
  ],
  [
    'transition',
    'transition-property: opacity, color; transition-duration: 1s',
    'opacity 1s, color 1s',
  ],
  [
    'transition',
    'transition-property: a, b; transition-duration: 1s, 2s, 3s',
    'a 1s, b 2s',
  ],
  [
    'transition',
    'transition-property: a, b, c; transition-duration: 1s, 2s',
    'a 1s, b 2s, c 1s',
  ],
  ['transition', 'transition-duration: 0.5s, 1.25s', '0.5s'],
  [
    'transition',
    'transition: opacity 1s allow-discrete',
    'opacity 1s allow-discrete',
  ],
  [
    'transition',
    'transition: opacity 1s, color 2s; transition-delay: 1s',
    'opacity 1s 1s, color 2s 1s',
  ],
  ['transition', 'transition-property: --x', '--x'],
  ['animation', 'animation-name: a, b; animation-duration: 1s', '1s a, 1s b'],
  [
    'animation',
    'animation-name: a, b, c; animation-duration: 1s, 2s',
    '1s a, 2s b, 1s c',
  ],
  ['animation', 'animation-name: a; animation-duration: 1s, 2s', '1s a'],
  ['animation', 'animation-duration: 1s, 2s', '1s'],
  [
    'animation',
    'animation-name: a, b; animation-delay: 1s, 2s, 3s',
    '0s 1s a, 0s 2s b',
  ],
  [
    'animation',
    'animation: a 1s, b 2s; animation-timing-function: linear',
    '1s linear a, 2s linear b',
  ],
  ['container', 'display: none', 'none'],
  ['container', 'container: foo / inline-size', 'foo / inline-size'],
  ['container', 'container-name: foo', 'foo'],
  ['container', 'container-type: size', 'none / size'],
  ['container', 'container: foo bar / size', 'foo bar / size'],
  ['container', 'container: foo / normal', 'foo'],
  ['container', 'container-type: scroll-state', 'none / scroll-state'],
  [
    'container',
    'container-type: inline-size scroll-state',
    'none / inline-size scroll-state',
  ],
  ['text-wrap', 'display: none', 'wrap'],
  ['text-wrap', 'text-wrap: balance', 'balance'],
  ['text-wrap', 'text-wrap: nowrap', 'nowrap'],
  ['text-wrap', 'text-wrap: pretty', 'pretty'],
  ['text-wrap', 'text-wrap: nowrap balance', 'nowrap balance'],
  [
    'text-wrap',
    'white-space: nowrap; text-wrap-style: balance',
    'nowrap balance',
  ],
  ['text-wrap', 'white-space: pre-wrap; text-wrap-style: pretty', 'pretty'],
  ['text-wrap', 'white-space: pre', 'nowrap'],
  ['text-wrap', 'white-space: pre-line', 'wrap'],
  ['text-decoration', 'display: none', 'none'],
  ['text-decoration', 'text-decoration: underline', 'underline'],
  [
    'text-decoration',
    'text-decoration: underline overline',
    'underline overline',
  ],
  [
    'text-decoration',
    'text-decoration: underline dotted red',
    'underline dotted rgb(255, 0, 0)',
  ],
  [
    'text-decoration',
    'text-decoration: line-through wavy',
    'line-through wavy',
  ],
  ['text-decoration', 'text-decoration: underline 2px', 'underline 2px'],
  [
    'text-decoration',
    'text-decoration: underline 2px dotted red',
    'underline 2px dotted rgb(255, 0, 0)',
  ],
  [
    'text-decoration',
    'text-decoration: underline red',
    'underline rgb(255, 0, 0)',
  ],
  [
    'text-decoration',
    'text-decoration: underline solid currentcolor auto',
    'underline',
  ],
  ['text-decoration', 'text-decoration: none red', 'rgb(255, 0, 0)'],
  ['text-decoration', 'text-decoration-style: dashed', 'dashed'],
  ['text-decoration', 'text-decoration-color: red', 'rgb(255, 0, 0)'],
  ['text-decoration', 'text-decoration-color: rgb(0, 0, 0)', 'rgb(0, 0, 0)'],
  [
    'text-decoration',
    'color: red; text-decoration-line: underline',
    'underline',
  ],
  ['font-variant', 'display: none', 'normal'],
  ['font-variant', 'font-variant: none', 'none'],
  ['font-variant', 'font-variant: small-caps', 'small-caps'],
  ['font-variant', 'font-variant: all-small-caps', 'all-small-caps'],
  ['font-variant', 'font-variant: petite-caps', 'petite-caps'],
  ['font-variant', 'font-variant: oldstyle-nums', 'oldstyle-nums'],
  ['font-variant', 'font-variant: common-ligatures', 'common-ligatures'],
  ['font-variant', 'font-variant: no-common-ligatures', 'no-common-ligatures'],
  ['font-variant', 'font-variant: super', 'super'],
  [
    'font-variant',
    'font-variant: small-caps tabular-nums',
    'small-caps tabular-nums',
  ],
  ['font-variant', 'font-variant-ligatures: none', 'none'],
  [
    'font-variant',
    'font-variant-numeric: slashed-zero ordinal',
    'ordinal slashed-zero',
  ],
  ['font-variant', 'font-variant-caps: titling-caps', 'titling-caps'],
  ['font-variant', 'font-variant-position: sub', 'sub'],
  [
    'font-variant',
    'font-variant-ligatures: none; font-variant-caps: small-caps',
    '',
  ],
  [
    'font-variant',
    'font-variant: no-common-ligatures small-caps oldstyle-nums tabular-nums diagonal-fractions ordinal slashed-zero super',
    'no-common-ligatures small-caps oldstyle-nums tabular-nums diagonal-fractions ordinal slashed-zero super',
  ],
  [
    'font-variant',
    'font-variant: contextual common-ligatures',
    'common-ligatures contextual',
  ],
  [
    'font-variant',
    'font-variant: no-contextual no-historical-ligatures discretionary-ligatures no-common-ligatures',
    'no-common-ligatures discretionary-ligatures no-historical-ligatures no-contextual',
  ],
  [
    'font-variant',
    'font-variant: stacked-fractions lining-nums proportional-nums',
    'lining-nums proportional-nums stacked-fractions',
  ],
  ['font-variant', 'font-variant: sub all-petite-caps', 'all-petite-caps sub'],
  ['font-variant', 'font-variant: unicase', 'unicase'],
  ['font-variant', 'font-feature-settings: "tnum"', 'normal'],
  ['font-variant', 'font-kerning: none', 'normal'],
  // the templates as they compute where they say a track, the areas' strings
  // each with its row's size (WPT's grid-template-important and
  // grid-layout-properties)
  ['grid-template', 'grid-template: none', 'none'],
  [
    'grid-template',
    'grid-template: "test" max-content / max-content',
    '"test" max-content / max-content',
  ],
  ['grid-template', 'grid-template: "a b" 100px / 50px', '"a b" 100px / 50px'],
  [
    'grid-template',
    'grid-template: "a b" "a b" / 50px 50px',
    '"a b" "a b" / 50px 50px',
  ],
  [
    'grid-template',
    'grid-template: [a] auto [b] auto [c] / [d] auto [e] auto [f]',
    '[a] auto [b] auto [c] / [d] auto [e] auto [f]',
  ],
  [
    'grid-template',
    'display: grid; grid-template: 100px 100px / 200px 200px',
    '100px 100px / 200px 200px',
  ],
];

test('a computed style reads each shorthand as Chrome does, from its longhands as they resolve', async () => {
  const { node } = await render(
    '<div style="position: relative; width: 400px; height: 300px; color: #000; font: 16px Times">' +
      SHORTHAND_ROWS.map(
        ([, style], i) => `<div id="r${i}" style='${style}'>x</div>`,
      ).join('') +
      '</div>',
    1280,
  );
  const el = view(node);
  const wrong = SHORTHAND_ROWS.flatMap(([name, style, want], i) => {
    const got = el.computedStyle(findById(el.document, `r${i}`)!)?.[name];
    return got === want ? [] : [`${name} of ${style}: ${got}, not ${want}`];
  });
  assert.deepStrictEqual(wrong, []);
});

test('a computed style reads -webkit-border-radius as el.style writes it, two circular corners in three', async () => {
  const { node } = await render(
    '<div id="a" style="border-radius: 1px 2px">x</div>' +
      '<div id="b" style="border-radius: 1px 2px / 3px">x</div>' +
      '<div id="c" style="border-radius: 4px">x</div>',
  );
  const el = view(node);
  const read = (id: string): string | undefined =>
    el.computedStyle(findById(el.document, id)!)?.['-webkit-border-radius'];
  assert.equal(read('a'), '1px 2px 1px');
  assert.equal(read('b'), '1px 2px / 3px');
  assert.equal(read('c'), '4px');
});

/**
 * The longhands of a background, of a border image and of the logical
 * corners, as Chrome 156 reads them, as `SHORTHAND_ROWS` are: a page that
 * copies a control's style writes back what it reads of each, and one that
 * read nothing set nothing. Written by asking Chrome, so change a row by
 * asking it again — but for a background's lists and sizes, which are
 * Firefox's and Safari's, as WPT holds them: a list as long as it was given
 * whatever the images, and a width with no height read with its `auto`.
 */
const LONGHAND_ROWS: readonly (readonly [string, string, string])[] = [
  ['background-attachment', '', 'scroll'],
  [
    'background-attachment',
    'background: url(https://example.test/a.png) fixed, url(https://example.test/b.png)',
    'fixed, scroll',
  ],
  ['background-clip', '', 'border-box'],
  ['background-clip', 'background-clip: content-box', 'content-box'],
  ['background-clip', 'background-clip: text', 'text'],
  // as WPT's `background-computed` has them
  ['background-clip', 'background-clip: border-area text', 'border-area text'],
  [
    'background-clip',
    'background-clip: text border-area, content-box',
    'border-area text, content-box',
  ],
  [
    'background-clip',
    'background-clip: text, padding-box',
    'text, padding-box',
  ],
  // and through the shorthand, where `text` is a clip and the one box beside
  // it the origin alone
  ['background-clip', 'background: border-area text', 'border-area text'],
  ['background-clip', 'background: text border-area', 'border-area text'],
  ['background-clip', 'background: content-box text', 'text'],
  ['background-origin', 'background: content-box text', 'content-box'],
  ['background-origin', '', 'padding-box'],
  ['background-origin', 'background-origin: border-box', 'border-box'],
  ['background-repeat', '', 'repeat'],
  ['background-repeat', 'background-repeat: no-repeat repeat', 'repeat-y'],
  [
    'background-repeat',
    'background-image: url(https://example.test/a.png), url(https://example.test/b.png); background-repeat: no-repeat',
    'no-repeat',
  ],
  ['background-size', '', 'auto'],
  ['background-size', 'background-size: 10px', '10px auto'],
  ['background-size', 'background-size: auto 10px', 'auto 10px'],
  ['background-size', 'background-size: cover', 'cover'],
  ['background-position', '', '0% 0%'],
  [
    'background-position',
    'background-position: right 10px top 5px',
    'calc(100% - 10px) 5px',
  ],
  ['background-position', 'background-position: 20px 50%', '20px 50%'],
  ['background-position-x', 'background-position: 20px 50%', '20px'],
  ['background-position-y', 'background-position: 20px 50%', '50%'],
  // each axis as long as it was written, whatever the other was given, as
  // WPT's `background-computed` has them
  [
    'background-position-x',
    'background-position: 1px 2px, 3px 4px, 5px 6px; background-position-x: 7px',
    '7px',
  ],
  [
    'background-position-y',
    'background-position: 1px 2px, 3px 4px, 5px 6px; background-position-x: 7px',
    '2px, 4px, 6px',
  ],
  [
    'background-position-x',
    'background-position-y: 1px, 2px, 3px; background-position-x: 4px, 5px',
    '4px, 5px',
  ],
  [
    'background-position-y',
    'background-position-y: 1px, 2px, 3px; background-position-x: 4px, 5px',
    '1px, 2px, 3px',
  ],
  ['border-image-source', '', 'none'],
  [
    'border-image-source',
    'border-image-source: url(https://example.test/a.png)',
    'url("https://example.test/a.png")',
  ],
  [
    'border-image-source',
    'border-image-source: linear-gradient(45deg, red calc(10% + 5px), blue 90%)',
    'linear-gradient(45deg, rgb(255, 0, 0) calc(10% + 5px), rgb(0, 0, 255) 90%)',
  ],
  [
    'border-image-source',
    'border-image-source: radial-gradient(circle at calc(50% * 2 / 4) 40%, red, blue)',
    'radial-gradient(circle at 25% 40%, rgb(255, 0, 0), rgb(0, 0, 255))',
  ],
  [
    'border-image-source',
    'border-image: conic-gradient(from 90deg at 80% 90%, lime, black) 30 round',
    'conic-gradient(from 90deg at 80% 90%, rgb(0, 255, 0), rgb(0, 0, 0))',
  ],
  ['border-image-slice', '', '100%'],
  ['border-image-slice', 'border-image-slice: 10 20% fill', '10 20% fill'],
  ['border-image-slice', 'border-image-slice: 1 2 3 4', '1 2 3 4'],
  ['border-image-width', '', '1'],
  ['border-image-width', 'border-image-width: 2 10px', '2 10px'],
  // a math function, what it comes to below nought nought, and a length
  // beside a percentage, as WPT's `border-image-width-computed` has them
  [
    'border-image-width',
    'border-image-width: calc(20% + 10px) calc(-0.5em + 1px)',
    'calc(20% + 10px) 0px',
  ],
  ['border-image-width', 'border-image-width: calc(2 * 3)', '6'],
  ['border-image-outset', '', '0'],
  ['border-image-outset', 'border-image-outset: 1 2px', '1 2px'],
  ['border-image-outset', 'border-image-outset: 0px', '0px'],
  [
    'border-image-outset',
    'border-image-outset: 0 calc(0.5em + 10px) 3 calc(-0.5em - 10px)',
    '0 18px 3 0px',
  ],
  ['border-image-outset', 'border-image-outset: calc(10 - 5)', '5'],
  ['border-image-repeat', '', 'stretch'],
  ['border-image-repeat', 'border-image-repeat: round space', 'round space'],
  ['border-image-repeat', 'border-image-repeat: repeat', 'repeat'],
  ['border-start-start-radius', 'border-radius: 1px 2px 3px 4px', '1px'],
  ['border-start-end-radius', 'border-radius: 1px 2px 3px 4px', '2px'],
  ['border-end-start-radius', 'border-radius: 1px 2px 3px 4px', '4px'],
  ['border-end-end-radius', 'border-radius: 1px 2px 3px 4px', '3px'],
  [
    'border-start-end-radius',
    'border-radius: 1px 2px 3px 4px; direction: rtl',
    '1px',
  ],
  [
    'border-start-end-radius',
    'border-radius: 1px 2px 3px 4px; writing-mode: vertical-rl',
    '3px',
  ],
  [
    'border-end-start-radius',
    'border-radius: 1px 2px 3px 4px; writing-mode: vertical-lr',
    '2px',
  ],
  ['border-start-start-radius', 'border-top-left-radius: 5px 10px', '5px 10px'],
];

test('a computed style reads the longhands of backgrounds, border images and logical corners as Chrome does', async () => {
  const { node } = await render(
    '<div style="position: relative; width: 400px; height: 300px; color: #000; font: 16px Times">' +
      LONGHAND_ROWS.map(
        ([, style], i) => `<div id="r${i}" style='${style}'>x</div>`,
      ).join('') +
      '</div>',
    1280,
  );
  const el = view(node);
  const wrong = LONGHAND_ROWS.flatMap(([name, style, want], i) => {
    const got = el.computedStyle(findById(el.document, `r${i}`)!)?.[name];
    return got === want ? [] : [`${name} of ${style}: ${got}, not ${want}`];
  });
  assert.deepStrictEqual(wrong, []);
});

/** Every kind of box, for what a `min-width: auto` reads on it. */
const MIN_SIZE_PAGE =
  '<style>' +
  '.b::before, .a::after { content: "x" }' +
  '.o::before { content: "x"; position: absolute }' +
  '.h::before { content: "x"; display: none }' +
  '.k::before { content: "x"; min-width: min-content; min-height: stretch }' +
  '</style>' +
  '<div id="block"></div><span id="inline"></span>' +
  '<div id="inline-block" style="display: inline-block"></div>' +
  '<div id="float" style="float: left"></div>' +
  '<div id="absolute" style="position: absolute"></div>' +
  '<table><tr><td id="cell"></td></tr></table>' +
  '<div id="none" style="display: none"></div>' +
  '<div style="display: none"><span id="in-none"></span>' +
  '<div style="display: flex"><div id="item-in-none"></div></div></div>' +
  '<div id="contents" style="display: contents"></div>' +
  '<div id="flex" style="display: flex">' +
  '<div id="item"><div id="in-item"></div></div>' +
  '<span id="span-item"></span>' +
  '<div id="relative-item" style="position: relative"></div>' +
  '<div id="sticky-item" style="position: sticky"></div>' +
  '<div id="float-item" style="float: left"></div>' +
  '<div id="absolute-child" style="position: absolute"></div>' +
  '<div id="fixed-child" style="position: fixed"></div>' +
  '<div id="none-child" style="display: none"></div>' +
  '<div id="contents-child" style="display: contents">' +
  '<div id="through-contents"></div></div>' +
  '<div id="set" style="min-width: 5px; min-height: 10%"></div>' +
  // a browser takes no property's name here, so the declaration goes and
  // the item keeps its `auto`; here it finds the parent's computed `auto`
  '<div id="inherit" style="min-width: inherit(min-width)"></div>' +
  '</div>' +
  '<div style="display: inline-flex"><div id="inline-flex-item"></div></div>' +
  '<div id="grid" style="display: grid">' +
  '<div id="grid-item"></div><span id="span-grid-item"></span>' +
  '<div id="absolute-grid-child" style="position: absolute"></div>' +
  '<div id="none-grid-child" style="display: none"></div>' +
  '<div id="contents-grid-child" style="display: contents">' +
  '<div id="through-grid-contents"></div></div>' +
  '</div>' +
  '<div style="display: inline-grid"><div id="inline-grid-item"></div></div>' +
  '<div style="display: -webkit-box"><div id="webkit-box-child"></div></div>' +
  '<details open style="display: flex"><summary id="summary">s</summary>' +
  '<div id="details-content"></div></details>' +
  '<button style="display: flex"><div id="in-button"></div></button>' +
  '<div><template shadowrootmode="open"><div style="display: flex">' +
  '<slot></slot></div></template><b id="slotted"></b></div>' +
  '<div id="vertical" style="writing-mode: vertical-rl; min-height: 5px">' +
  '</div>' +
  '<div id="flex-before" class="b" style="display: flex"></div>' +
  '<div id="flex-after" class="a" style="display: flex"></div>' +
  '<div id="grid-before" class="b" style="display: grid"></div>' +
  '<div id="block-before" class="b"></div>' +
  '<div id="flex-absolute" class="o" style="display: flex"></div>' +
  '<div id="flex-hidden" class="h" style="display: flex"></div>' +
  '<div id="flex-no-content" style="display: flex"></div>' +
  '<div id="block-keyword" class="k"></div>';

/** Chrome's `getComputedStyle` on `MIN_SIZE_PAGE`: `min-width`, `min-height`,
 *  `min-inline-size` and `min-block-size`. */
const MIN_SIZE_READS: Record<string, string> = {
  block: '0px 0px 0px 0px',
  inline: '0px 0px 0px 0px',
  'inline-block': '0px 0px 0px 0px',
  float: '0px 0px 0px 0px',
  absolute: '0px 0px 0px 0px',
  cell: '0px 0px 0px 0px',
  none: '0px 0px 0px 0px',
  'in-none': '0px 0px 0px 0px',
  'item-in-none': '0px 0px 0px 0px',
  contents: '0px 0px 0px 0px',
  flex: '0px 0px 0px 0px',
  item: 'auto auto auto auto',
  'in-item': '0px 0px 0px 0px',
  'span-item': 'auto auto auto auto',
  'relative-item': 'auto auto auto auto',
  'sticky-item': 'auto auto auto auto',
  'float-item': 'auto auto auto auto',
  'absolute-child': '0px 0px 0px 0px',
  'fixed-child': '0px 0px 0px 0px',
  'none-child': '0px 0px 0px 0px',
  'contents-child': '0px 0px 0px 0px',
  'through-contents': 'auto auto auto auto',
  set: '5px 10% 5px 10%',
  inherit: 'auto auto auto auto',
  'inline-flex-item': 'auto auto auto auto',
  grid: '0px 0px 0px 0px',
  'grid-item': 'auto auto auto auto',
  'span-grid-item': 'auto auto auto auto',
  'absolute-grid-child': '0px 0px 0px 0px',
  'none-grid-child': '0px 0px 0px 0px',
  'contents-grid-child': '0px 0px 0px 0px',
  'through-grid-contents': 'auto auto auto auto',
  'inline-grid-item': 'auto auto auto auto',
  'webkit-box-child': '0px 0px 0px 0px',
  summary: 'auto auto auto auto',
  'details-content': '0px 0px 0px 0px',
  'in-button': 'auto auto auto auto',
  slotted: 'auto auto auto auto',
  vertical: '0px 5px 5px 0px',
  'flex-before': '0px 0px 0px 0px',
  'flex-before::before': 'auto auto auto auto',
  'flex-after': '0px 0px 0px 0px',
  'flex-after::after': 'auto auto auto auto',
  'grid-before': '0px 0px 0px 0px',
  'grid-before::before': 'auto auto auto auto',
  'block-before': '0px 0px 0px 0px',
  'block-before::before': '0px 0px 0px 0px',
  'flex-absolute': '0px 0px 0px 0px',
  'flex-absolute::before': '0px 0px 0px 0px',
  'flex-hidden': '0px 0px 0px 0px',
  'flex-hidden::before': '0px 0px 0px 0px',
  'flex-no-content': '0px 0px 0px 0px',
  'flex-no-content::before': '0px 0px 0px 0px',
  'block-keyword': '0px 0px 0px 0px',
  'block-keyword::before': 'min-content stretch min-content stretch',
};

test('a min-width or a min-height of auto reads as zero, but on a flex or a grid item with a box', async () => {
  const { node } = await render(MIN_SIZE_PAGE);
  const el = view(node);
  const read: Record<string, string> = {};
  for (const at of Object.keys(MIN_SIZE_READS)) {
    const [id, pseudo = null] = at.split('::');
    const cs = el.computedStyle(findById(el.document, id)!, pseudo)!;
    read[at] = [
      cs['min-width'],
      cs['min-height'],
      cs['min-inline-size'],
      cs['min-block-size'],
    ].join(' ');
  }
  assert.deepStrictEqual(read, MIN_SIZE_READS);
});

/** What each size keyword reads as, Chrome's `getComputedStyle` on every
 *  box of `keywordPage`: its prefixes go, and `-webkit-fill-available` is
 *  `stretch`. */
const SIZE_KEYWORDS: Record<string, string> = {
  'min-content': 'min-content',
  'max-content': 'max-content',
  'fit-content': 'fit-content',
  stretch: 'stretch',
  '-webkit-fill-available': 'stretch',
  '-webkit-min-content': 'min-content',
  '-webkit-max-content': 'max-content',
  '-webkit-fit-content': 'fit-content',
  'MAX-CONTENT': 'max-content',
};

/** The limits, which read as they compute on any box. */
const SIZE_LIMITS = [
  'min-width',
  'min-height',
  'max-width',
  'max-height',
  'min-inline-size',
  'min-block-size',
  'max-inline-size',
  'max-block-size',
];

/** The sizes, which read as they compute where no box takes them; on one
 *  that does, they read as the length it came to. */
const SIZES = ['width', 'height', 'inline-size', 'block-size'];

/** A box of each kind for each keyword on each property it reads as written,
 *  and the property and the keyword each `id` is for. */
function keywordPage(): {
  page: string;
  rows: Record<string, [property: string, keyword: string]>;
} {
  const flat = [...SIZE_LIMITS, ...SIZES];
  const kinds: [(style: string) => string, string[]][] = [
    [(style) => `<div style="${style}" ID></div>`, SIZE_LIMITS],
    [(style) => `<span style="${style}" ID></span>`, flat],
    [(style) => `<div style="display: none; ${style}" ID></div>`, flat],
    [(style) => `<div style="display: contents; ${style}" ID></div>`, flat],
    [
      (style) =>
        `<div style="display: flex"><div style="${style}" ID></div></div>`,
      SIZE_LIMITS,
    ],
    [
      (style) =>
        `<div style="display: grid"><div style="${style}" ID></div></div>`,
      SIZE_LIMITS,
    ],
  ];
  const rows: Record<string, [string, string]> = {};
  let page = '';
  for (const [box, properties] of kinds) {
    for (const property of properties) {
      for (const keyword of Object.keys(SIZE_KEYWORDS)) {
        const id = `k${Object.keys(rows).length}`;
        rows[id] = [property, keyword];
        page += box(`${property}: ${keyword}`).replace('ID', `id="${id}"`);
      }
    }
  }
  return { page, rows };
}

test('a size that is a keyword reads as the keyword, whatever length stands beside it', async () => {
  const { page, rows } = keywordPage();
  const { node } = await render(page);
  const el = view(node);
  const wrong: string[] = [];
  for (const [id, [property, keyword]] of Object.entries(rows)) {
    const cs = el.computedStyle(findById(el.document, id)!)!;
    if (cs[property] !== SIZE_KEYWORDS[keyword]) {
      wrong.push(`${id} ${property}: ${keyword} reads ${cs[property]}`);
    }
  }
  assert.deepStrictEqual(wrong, []);
});

test('what takes a computed value keeps a min-width of auto on any box, as getKeyframes() and commitStyles() read it', async () => {
  // Chrome's `getKeyframes()` on these, whose first frame is the style
  // under the animation, and its `commitStyles()` of the same two values
  const { node } = await render(
    '<style>@keyframes k { to { min-width: 10px; max-width: 10px } }' +
      '.k, .b::before { animation: k 100s paused }' +
      '.b::before { content: "x" }' +
      '.m, .b.m::before { min-width: min-content }</style>' +
      '<div id="block" class="k"></div><span id="inline" class="k"></span>' +
      '<div style="display: flex"><div id="item" class="k"></div></div>' +
      '<div id="flex" class="b" style="display: flex"></div>' +
      '<div id="block-before" class="b"></div>' +
      '<div id="keyword" class="k m"></div>' +
      '<div id="keyword-before" class="b m"></div>',
  );
  const el = view(node);
  const under = (id: string, pseudo: string) =>
    el.cssKeyframesOf(findById(el.document, id)!, pseudo, 'k')![0].values[
      'min-width'
    ];
  assert.strictEqual(under('block', ''), 'auto');
  assert.strictEqual(under('inline', ''), 'auto');
  assert.strictEqual(under('item', ''), 'auto');
  assert.strictEqual(under('flex', 'before'), 'auto');
  assert.strictEqual(under('block-before', 'before'), 'auto');
  assert.strictEqual(under('keyword', ''), 'min-content');
  assert.strictEqual(under('keyword-before', 'before'), 'min-content');
  for (const id of ['block', 'inline', 'item']) {
    assert.strictEqual(
      el.scriptAnimationValues(findById(el.document, id)!, 0, ['min-width']),
      'min-width\u0000auto',
      id,
    );
  }
  assert.strictEqual(
    el.scriptAnimationValues(findById(el.document, 'keyword')!, 0, [
      'min-width',
    ]),
    'min-width\u0000min-content',
  );
});

test('an animation-* longhand el.style is handed takes only a list of what the longhand takes', () => {
  const takes = (prop: string, value: string) =>
    specifiedValue(prop, value) !== null;
  for (const [prop, good, bad] of [
    ['animation-duration', '1s, auto', '-3s'],
    ['animation-duration', '0s', '0'],
    ['animation-delay', '-2s, 3ms', 'infinite'],
    ['animation-iteration-count', 'infinite, 2.5', '-2'],
    ['animation-direction', 'reverse, alternate', 'normal reverse'],
    ['animation-fill-mode', 'both', 'auto'],
    ['animation-play-state', 'paused, running', 'paused running'],
    ['animation-name', 'none, slide, "quoted"', 'one two'],
    ['animation-timing-function', 'steps(2, start)', 'steps(2,() start)'],
    ['animation-composition', 'add, accumulate', 'add replace'],
    ['animation-range-start', 'entry 10%', 'peek 50%'],
    ['animation-range-end', 'contain 100%', '1s 2s'],
  ] as const) {
    assert.ok(takes(prop, good), `${prop}: ${good}`);
    assert.ok(!takes(prop, bad), `${prop}: ${bad}`);
  }
  // what every property takes, and what is known once substituted
  assert.strictEqual(specifiedValue('animation-name', 'inherit'), undefined);
  assert.strictEqual(specifiedValue('animation-name', 'var(--x)'), undefined);
});

test('the scroll-timeline and view-timeline shorthands set their longhands, and getComputedStyle reads them back', async () => {
  const { node } = await render(
    '<div id="a" style="scroll-timeline: --s inline"></div>' +
      '<div id="b" style="view-timeline: --v x 1px 2px, --w"></div>',
  );
  const el = view(node);
  const style = (id: string) =>
    (boxOf(el, id) as unknown as { style: ComputedStyle }).style;
  const a = cssomStyle(style('a'), 1, null);
  assert.strictEqual(a['scroll-timeline-name'], '--s');
  assert.strictEqual(a['scroll-timeline-axis'], 'inline');
  assert.strictEqual(a['scroll-timeline'], '--s inline');
  const b = cssomStyle(style('b'), 1, null);
  assert.strictEqual(b['view-timeline'], '--v x 1px 2px, --w');
  assert.strictEqual(b['view-timeline-inset'], '1px 2px, auto');
});

test("the trigger properties compute as Chromium writes them, an active range's auto end the activation range's", async () => {
  const { node } = await render(
    '<div id="a" style="font-size: 10px; timeline-trigger: --t scroll(y root) contain 20% contain / cover 10%;' +
      ' trigger-scope: --t, --u; animation-trigger: --t play-forwards play-backwards"></div>' +
      '<div id="b" style="font-size: 10px; timeline-trigger-name: --a, none;' +
      ' timeline-trigger-activation-range-start: entry 1em; timeline-trigger-active-range-end: exit calc(41% + 1%)"></div>' +
      '<div id="c"></div>',
  );
  const el = view(node);
  const style = (id: string) =>
    cssomStyle(
      (boxOf(el, id) as unknown as { style: ComputedStyle }).style,
      1,
      null,
    );
  const a = style('a');
  assert.strictEqual(
    a['timeline-trigger'],
    '--t scroll(root y) contain 20% / cover 10%',
  );
  assert.strictEqual(a['timeline-trigger-source'], 'scroll(root y)');
  assert.strictEqual(
    a['timeline-trigger-activation-range-start'],
    'contain 20%',
  );
  assert.strictEqual(a['timeline-trigger-activation-range-end'], 'contain');
  assert.strictEqual(a['timeline-trigger-active-range-start'], 'cover 10%');
  assert.strictEqual(a['timeline-trigger-active-range-end'], 'cover');
  assert.strictEqual(a['trigger-scope'], '--t, --u');
  assert.strictEqual(
    a['animation-trigger'],
    '--t play-forwards play-backwards',
  );
  const b = style('b');
  assert.strictEqual(b['timeline-trigger-name'], '--a, none');
  assert.strictEqual(
    b['timeline-trigger-activation-range-start'],
    'entry 10px',
  );
  assert.strictEqual(b['timeline-trigger-active-range-start'], 'auto');
  assert.strictEqual(b['timeline-trigger-active-range-end'], 'exit 42%');
  const c = style('c');
  assert.strictEqual(c['timeline-trigger'], 'none');
  assert.strictEqual(c['timeline-trigger-source'], 'auto');
  assert.strictEqual(c['timeline-trigger-activation-range-start'], 'normal');
  assert.strictEqual(c['timeline-trigger-active-range-end'], 'auto');
  assert.strictEqual(c['trigger-scope'], 'none');
  assert.strictEqual(c['animation-trigger'], 'none');
});

test('the anchor positioning properties take their grammars, and anchor() and anchor-size() their canonical order where each may be', () => {
  const v = specifiedValue;
  assert.strictEqual(v('left', 'anchor(inside --foo)'), 'anchor(--foo inside)');
  // and a math function around them simplified, as CSS Values 4, 10.10
  // and 10.12 have it: its children sorted, the number first and what no
  // calculation sees into last (WPT anchor-parse-valid)
  for (const [given, canonical] of [
    ['calc(anchor(top --a, 0) + 10px)', 'calc(10px + anchor(--a top, 0px))'],
    [
      'calc((anchor(--foo top) + anchor(--bar bottom)) / 2)',
      'calc(0.5 * (anchor(--foo top) + anchor(--bar bottom)))',
    ],
    [
      'calc(0.5 * (anchor(--foo top) + anchor(--bar bottom)))',
      'calc(0.5 * (anchor(--foo top) + anchor(--bar bottom)))',
    ],
    [
      'anchor(--foo top, calc(0.5 * anchor(--bar bottom)))',
      'anchor(--foo top, calc(0.5 * anchor(--bar bottom)))',
    ],
    [
      'min(100px, 10%, anchor(--foo top), anchor(--bar bottom))',
      'min(100px, 10%, anchor(--foo top), anchor(--bar bottom))',
    ],
    [
      'calc(anchor(--foo left, 1px) + 10%)',
      'calc(10% + anchor(--foo left, 1px))',
    ],
    ['calc(anchor(--foo left, 0))', 'anchor(--foo left, 0px)'],
    ['anchor(--foo min(50%, 100%))', 'anchor(--foo calc(50%))'],
    ['calc(anchor(top) - 1in + 4px)', 'calc(-92px + anchor(top))'],
    [
      'calc(anchor(top) - (anchor(bottom) * 2))',
      'calc(anchor(top) - (2 * anchor(bottom)))',
    ],
  ]) {
    assert.strictEqual(v('top', given), canonical, given);
  }
  assert.strictEqual(
    v('width', 'anchor-size(width --foo)'),
    'anchor-size(--foo width)',
  );
  assert.strictEqual(v('width', 'anchor-size(10px)'), 'anchor-size(10px)');
  assert.strictEqual(
    v('width', 'anchor-size(width, 0)'),
    'anchor-size(width, 0px)',
  );
  assert.strictEqual(
    v('margin-left', 'anchor-size(--a height)'),
    'anchor-size(--a height)',
  );
  for (const [prop, bad] of [
    ['margin-top', 'anchor(--foo top)'],
    ['font-size', 'anchor-size(--foo width)'],
    ['top', 'anchor(--foo, top)'],
    ['top', 'anchor(--foo top bottom)'],
    ['top', 'anchor(foo top)'],
    ['width', 'anchor-size(, 10px)'],
    // a math function that comes to a unitless 0 is a number, no
    // fallback; a bare 0 is a length (WPT anchor-function-zero-fallback)
    ['width', 'anchor-size(width, calc(0))'],
    ['width', 'anchor-size(width, min(0, 0))'],
    ['height', 'anchor-size(height, max(0))'],
    ['left', 'anchor(left, calc(0))'],
  ]) {
    assert.strictEqual(v(prop, bad), null, `${prop}: ${bad}`);
  }
  assert.strictEqual(v('position-area', 'top left'), 'left top');
  assert.strictEqual(
    v('position-area', 'inline-start block-end'),
    'block-end inline-start',
  );
  assert.strictEqual(v('position-area', 'top span-all'), 'top');
  assert.strictEqual(v('position-area', 'center top'), 'center top');
  assert.strictEqual(v('position-area', 'start start'), 'start');
  for (const bad of [
    'none none',
    'top top',
    'left inline-start',
    'top left top',
  ]) {
    assert.strictEqual(v('position-area', bad), null, bad);
  }
  assert.strictEqual(
    v('position-try-fallbacks', 'flip-inline --foo'),
    '--foo flip-inline',
  );
  assert.strictEqual(
    v('position-try-fallbacks', 'top left, --a'),
    'left top, --a',
  );
  for (const bad of [
    'none, flip-start',
    'flip-inline --bar flip-block',
    'flip-y flip-y',
    '--foo left',
  ]) {
    assert.strictEqual(v('position-try-fallbacks', bad), null, bad);
  }
  assert.strictEqual(v('position-try', 'normal --foo'), '--foo');
  assert.strictEqual(
    v('position-try', 'most-width flip-x'),
    'most-width flip-x',
  );
  assert.strictEqual(v('position-try', 'flip-block most-height'), null);
  assert.strictEqual(v('anchor-scope', '--a, --b'), '--a, --b');
  assert.strictEqual(v('anchor-scope', 'none --a'), null);
  assert.strictEqual(v('position-anchor', 'NORMAL'), 'normal');
  assert.strictEqual(v('position-anchor', '--a, --b'), null);
  assert.strictEqual(v('anchor-name', 'foo'), null);
  // and `el.style` keeps `position-try` as its two longhands
  const kept = new Map(
    expandShorthand('position-try', 'most-width --a, flip-x')!,
  );
  assert.strictEqual(kept.get('position-try-order'), 'most-width');
  assert.strictEqual(
    composeShorthand('position-try', (n) => kept.get(n) ?? null),
    'most-width --a, flip-x',
  );
});

test('el.style keeps text-decoration as its four longhands', () => {
  // CSSOM 6.7: the shorthand sets its lines, thickness, style and colour,
  // what it leaves out at its initial value, and reads back from them
  // (WPT's text-decoration-shorthand)
  const kept = (value: string) =>
    new Map(expandShorthand('text-decoration', value));
  const back = (map: Map<string, string>) =>
    composeShorthand('text-decoration', (n) => map.get(n) ?? null);
  const all = kept('overline from-font dotted green');
  assert.deepStrictEqual(Object.fromEntries(all), {
    'text-decoration-line': 'overline',
    'text-decoration-thickness': 'from-font',
    'text-decoration-style': 'dotted',
    'text-decoration-color': 'green',
  });
  assert.strictEqual(back(all), 'overline from-font dotted green');
  const lines = kept('double overline underline');
  assert.strictEqual(lines.get('text-decoration-line'), 'underline overline');
  assert.strictEqual(lines.get('text-decoration-thickness'), 'auto');
  assert.strictEqual(lines.get('text-decoration-color'), 'currentcolor');
  assert.strictEqual(back(lines), 'underline overline double');
  assert.strictEqual(back(kept('solid')), 'none');
  assert.strictEqual(back(kept('inherit')), 'inherit');
});

test('getComputedStyle reads the anchor positioning properties, a logical position-area said with start and end', async () => {
  const { node } = await render(
    '<div id="a" style="position-area: inline-start block-end; anchor-scope: all;' +
      ' position-try: most-height flip-y --t, top left; position-anchor: auto;' +
      ' anchor-name: --x, --y"></div>' +
      '<div id="b" style="position-area: start span-all"></div>',
  );
  const el = view(node);
  const style = (id: string) =>
    (boxOf(el, id) as unknown as { style: ComputedStyle }).style;
  const a = cssomStyle(style('a'), 1, null);
  assert.strictEqual(a['position-area'], 'end start');
  assert.strictEqual(a['anchor-scope'], 'all');
  assert.strictEqual(a['position-try-order'], 'most-height');
  assert.strictEqual(a['position-try-fallbacks'], '--t flip-y, left top');
  assert.strictEqual(a['position-try'], 'most-height --t flip-y, left top');
  assert.strictEqual(a['position-anchor'], 'auto');
  assert.strictEqual(a['anchor-name'], '--x, --y');
  assert.strictEqual(
    cssomStyle(style('b'), 1, null)['position-area'],
    'block-start',
  );
});

test('an lh is the line height the cascade ends on, a font shorthand among them', async () => {
  // `lh` is read against the element's line height as the cascade settles
  // it, not as it stands when the rule holding the length is reached: a
  // `font` that outranks a `line-height` sets it, and so does a later
  // `line-height` that outranks the `font`.
  const { node } = await render(
    '<style>body{margin:0} p{margin:0;line-height:30px}' +
      ' .f{font:20px/2 serif} .l{line-height:25px} .h{height:1lh}</style>' +
      '<p id="a" class="f h">a</p><p id="b" class="h f l">b</p>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'a').height, 40, "the font's line height");
  assert.strictEqual(boxOf(el, 'b').height, 25, 'the later line-height');
});

test("a rem is the root element's font size, and the initial one in the root's own font size", async () => {
  // CSS Values 4, 6.1.1: a `rem` is the root element's computed font size,
  // and where it is on the root's own `font-size`, the property's initial
  // value. It was the initial size everywhere, so `html { font-size:
  // 62.5% }`, which a page sets to write its sizes in tenths of a rem, did
  // nothing for them: the Zen Garden's 220 set its text 1.6 times Chrome's
  // size. A keyword's size is the initial size's, as it was
  const { node } = await render(
    '<html style="font-size:1.5rem;padding-top:1rem"><body style="margin:0">' +
      '<p id="r" style="margin:0;line-height:1;font-size:2rem">rem</p>' +
      '<p id="k" style="margin:0;line-height:1;font-size:small">small</p>' +
      '<p style="margin:0;font-size:10px"><span id="s" style="display:' +
      'inline-block;width:3rem;height:1em"></span></p></body></html>',
  );
  const el = view(node);
  // the initial size, from the keyword's paragraph: small is 13/16 of it
  const initial = boxOf(el, 'k').height / 0.8125;
  const root = 1.5 * initial;
  const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
  assert.ok(
    near(boxOf(el, 'r').y, root),
    "the root's padding of 1rem is its own size, 1.5rem of the initial " +
      `${initial}px: ${boxOf(el, 'r').y}`,
  );
  assert.ok(
    near(boxOf(el, 'r').height, 2 * root),
    `2rem in the body is twice the root's size: ${boxOf(el, 'r').height}`,
  );
  assert.ok(
    near(boxOf(el, 's').width, 3 * root),
    `and 3rem three times it, however deep: ${boxOf(el, 's').width}`,
  );
});

test('a rem is the size of the <html> a document does not write, whatever is at its top', async () => {
  // A fragment's elements and a <body> written alone each have the document
  // for their parent, and each was taken for the root, so a rem came to the
  // size of the one styled before it. Chrome, Firefox and Safari have the
  // <html>'s size in all of these, 16px there and the palette's here
  const size = async (source: string): Promise<string | undefined> => {
    const { el } = await renderScrolled(source, 300);
    const found = el.computedStyle(findById(el.document, 't')!)?.['font-size'];
    await cleanup();
    return found;
  };
  const initial = await size('<p id="t">text</p>');
  assert.strictEqual(
    await size(
      '<div style="font-size:30px"><p id="t" style="font-size:1rem">b</p></div>',
    ),
    initial,
    'inside a large block',
  );
  assert.strictEqual(
    await size(
      '<body style="font-size:30px"><p id="t" style="font-size:1rem">b</p></body>',
    ),
    initial,
    'under a body with a size of its own',
  );
  assert.strictEqual(
    await size(
      '<style>html{font-size:20px}</style><div style="font-size:30px">' +
        '<p id="t" style="font-size:1rem">b</p></div>',
    ),
    '20px',
    'of a rule on the <html> the document does not write',
  );
});

test('zoom scales every length under it, rescales what is inherited from the parent’s zoom, and getComputedStyle answers unzoomed', async () => {
  // CSS Viewport 1, 5. A style's lengths are at its effective zoom, the
  // zooms from the root down multiplied, so a child sees its parent's at
  // its own: an `inherit`, an inherited font size and a `rem` are zoomed
  // where the element is, and a query reads them back as an unzoomed
  // element's, as Chrome answers
  const { node } = await render(
    '<html style="font-size:10px"><body style="margin:0">' +
      '<div style="width:50px;height:10px">' +
      '<div id="i" style="zoom:2;width:inherit;height:inherit"></div></div>' +
      '<div style="font-size:12px;line-height:1">' +
      '<p id="f" style="zoom:200%;margin:0">x</p></div>' +
      '<div style="zoom:2"><div id="n" style="zoom:2;width:1rem;height:5px">' +
      '</div></div>' +
      '<div id="z" style="zoom:0;width:7px;height:7px"></div></body></html>',
  );
  const el = view(node);
  const size = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
  assert.deepStrictEqual(size('i'), [100, 20], 'an inherit at its own zoom');
  assert.strictEqual(boxOf(el, 'f').height, 24, 'an inherited 12px at 2');
  assert.deepStrictEqual(size('n'), [40, 20], 'a rem, and zooms multiply');
  assert.deepStrictEqual(size('z'), [7, 7], 'a zoom of 0 is 1');
  const css = (id: string) => el.computedStyle(findById(el.document, id)!)!;
  assert.strictEqual(css('i').width, '50px');
  assert.strictEqual(css('f')['font-size'], '12px');
  assert.strictEqual(css('n').width, '10px');
  assert.strictEqual(css('n').zoom, '2');
  assert.strictEqual(css('z').zoom, '1');
  // and a page reads and tests the property as it does any other
  assert.strictEqual(specifiedValue('zoom', ' 150% '), '150%');
  assert.strictEqual(specifiedValue('zoom', '-1'), null);
  assert.strictEqual(supportsCondition('(zoom: normal)'), true);
  assert.strictEqual(supportsCondition('(zoom: -2)'), false);
});

test('a cursor takes a url(), an image-set() and a light-dark() of images and no gradient, and its hot spots may be calculations', async () => {
  // WPT's css-ui/cursor-calc-hotspot and parsing/cursor-valid and -invalid:
  // a calculation dropped the declaration, and a gradient inside another
  // image was kept
  const kept = (value: string) => specifiedValue('cursor', value);
  const url = 'url("https://e.test/a.png")';
  assert.strictEqual(kept('POINTER'), 'pointer');
  assert.strictEqual(
    kept(`${url} 1 calc(2 + 0), copy`),
    `${url} 1 calc(2), copy`,
  );
  assert.strictEqual(
    kept('image-set("https://e.test/a.png" 1x) 5 6, grab'),
    `image-set(${url} 1x) 5 6, grab`,
  );
  assert.strictEqual(
    kept(`light-dark(image-set("https://e.test/a.png" 1x), ${url}) 5 6, grab`),
    `light-dark(image-set(${url} 1x), ${url}) 5 6, grab`,
  );
  for (const bad of [
    'bogus',
    url,
    `${url} 1, copy`,
    `${url} 1 2 3, copy`,
    `${url} 1px 2px, copy`,
    'linear-gradient(red), copy',
    'image-set(linear-gradient(red) 1x), copy',
    `light-dark(${url}, linear-gradient(red)), copy`,
    'light-dark(linear-gradient(red), none), copy',
  ]) {
    assert.strictEqual(kept(bad), null, bad);
  }
  const { node } = await render(
    '<style>#a{font-size:20px;cursor:url(data:image/x-icon,) calc(7 * sign(1em - 18px)) 0,auto}' +
      '#b{cursor:url(data:image/x-icon,) calc(4 * sibling-index()) 0,auto}</style>' +
      '<section><div id="a"></div><div id="b"></div></section>',
  );
  const el = view(node);
  const css = (id: string) =>
    el.computedStyle(findById(el.document, id)!)!['cursor'];
  assert.strictEqual(css('a'), 'url("data:image/x-icon,") 7 0, auto');
  assert.strictEqual(css('b'), 'url("data:image/x-icon,") 8 0, auto');
});

test('a length left at its initial value is at the element’s zoom, as one an initial or a keyword names: a medium border is 3px zoomed', async () => {
  // CSS Viewport 1, 5: the initial `medium` is a length like any, and
  // getComputedStyle answers it unzoomed
  const { node } = await render(
    '<body style="margin:0"><div id="a" style="zoom:2;border-style:solid;outline-style:solid;width:10px"></div>' +
      '<div style="zoom:3"><div id="b" style="border-left:solid;border-top:initial solid;width:10px"></div></div>' +
      '<div id="c" style="zoom:2;border:thin solid;width:10px"></div></body>',
  );
  const el = view(node);
  const box = (id: string) =>
    boxOf(el, id) as unknown as {
      style: {
        borderLeftWidth: number;
        borderTopWidth: number;
        outlineWidth: number;
      };
    };
  assert.strictEqual(box('a').style.borderLeftWidth, 6);
  assert.strictEqual(box('a').style.outlineWidth, 6);
  assert.strictEqual(box('b').style.borderLeftWidth, 9, 'its ancestors’ zoom');
  assert.strictEqual(box('b').style.borderTopWidth, 9, 'an initial');
  assert.strictEqual(box('c').style.borderLeftWidth, 2, 'a keyword, as before');
  const css = (id: string) => el.computedStyle(findById(el.document, id)!)!;
  assert.strictEqual(css('a')['border-left-width'], '3px');
  assert.strictEqual(css('a')['outline-width'], '3px');
  assert.strictEqual(css('b')['border-top-width'], '3px');
});

test('an outline reads as it was written whatever the ring it is drawn as: its auto colour, its own width and offset, and inset', async () => {
  // WPT's css-ui/parsing/outline-color-computed and outline-offset-computed:
  // the palette's ring took the place of all three, so a page read the
  // ring's colour and an offset a pixel out
  const { node } = await render(
    '<body style="margin:0;color:rgb(0,0,255)">' +
      '<div id="ring" style="outline-style:auto;outline-offset:10px"></div>' +
      '<div id="own" style="outline:1px auto currentColor"></div>' +
      '<div id="solid" style="outline:4px solid;outline-color:auto"></div>' +
      '<div id="inset" style="outline:4px solid red;outline-offset:inset"></div>' +
      '</body>',
  );
  const el = view(node);
  const read = (id: string) => {
    const css = el.computedStyle(findById(el.document, id)!)!;
    return ['width', 'offset', 'color'].map((k) => css[`outline-${k}`]);
  };
  const blue = 'rgb(0, 0, 255)';
  assert.deepStrictEqual(read('ring'), ['3px', '10px', 'auto']);
  assert.deepStrictEqual(read('own'), ['1px', '0px', blue]);
  assert.deepStrictEqual(read('solid'), ['4px', '0px', blue]);
  assert.deepStrictEqual(read('inset'), ['4px', 'inset', 'rgb(255, 0, 0)']);
  // and drawn as before: the palette's ring, but in the text's colour where
  // that was named, and an inset one with its outer edge the border box's
  type Drawn = Record<'outlineWidth' | 'outlineOffset', number> & {
    outlineColor: string;
  };
  const style = (id: string) =>
    (boxOf(el, id) as unknown as { style: Drawn }).style;
  assert.notStrictEqual(style('ring').outlineColor, 'currentColor');
  assert.strictEqual(style('own').outlineColor, 'currentColor');
  assert.strictEqual(style('own').outlineWidth, style('ring').outlineWidth);
  assert.ok(style('ring').outlineOffset > 10, "past the ring's gap");
  assert.strictEqual(style('inset').outlineOffset, -4);
});

test('an outline-offset between two lengths is snapped as one declared is, and inset is no length', () => {
  // WPT's css-ui/animation/outline-offset-interpolation-rounding
  const at = (a: number, b: number, q: number) =>
    interpolateField('outlineOffset', a, b, q);
  assert.strictEqual(at(0, 10, 0.25), 2);
  assert.strictEqual(at(0, -10, 0.25), -2);
  assert.strictEqual(at(0, 1, 0.5), 1, 'never to nothing');
  assert.strictEqual(at(0, -1, 0.5), -1);
  assert.strictEqual(at(OUTLINE_INSET, 10, 0.25), undefined);
});

test('what only an inherit takes from a parent is zoomed as an inherited length is: corners, scroll margins, a shape, a column rule, a border image’s outset', async () => {
  const { node } = await render(
    '<body style="margin:0"><div style="border-radius:10px;scroll-margin:3px;column-rule-width:4px;' +
      'border-image-outset:5px;text-decoration-thickness:2px;shape-outside:circle(20px at 10px 10px)">' +
      '<div id="z" style="zoom:2;border-radius:inherit;scroll-margin:inherit;column-rule-width:inherit;' +
      'border-image-outset:inherit;text-decoration-thickness:inherit;shape-outside:inherit"></div></div></body>',
  );
  const style = (
    boxOf(view(node), 'z') as unknown as {
      style: ComputedStyle;
    }
  ).style;
  assert.deepStrictEqual(style.borderRadius, [20, 20, 20, 20]);
  assert.strictEqual(style.scrollMarginTop, 6);
  assert.strictEqual(style.columnRule.width, 8);
  assert.deepStrictEqual(style.borderImage.outset, [10, 10, 10, 10]);
  assert.strictEqual(style.textDecorationThickness, 4);
  const circle = (
    style.shapeOutside as unknown as { basic: { r: number; at: number[] } }
  ).basic;
  assert.deepStrictEqual([circle.r, ...circle.at], [40, 20, 20]);
});

test('an inherit reads as the parent’s value at any zoom, whatever the property holds its lengths in', async () => {
  // WPT's zoom/explicit-inherit/all-length-properties: a third of each at
  // `zoom: 3`, and laid out at a third
  const lengths: [string, string][] = [
    ['baseline-shift', '10px'],
    ['box-shadow', 'rgb(0, 0, 0) 10px 20px 0px 0px'],
    ['clip', 'rect(10px, 20px, 30px, 40px)'],
    ['clip-path', 'inset(10px)'],
    ['column-gap', '10px'],
    ['row-gap', '10px'],
    ['column-width', '10px'],
    ['contain-intrinsic-width', '10px'],
    ['contain-intrinsic-height', '10px'],
    ['flex-basis', '10px'],
    ['grid-template-columns', '10px minmax(20px, 1fr) fit-content(30px)'],
    ['grid-template-rows', 'repeat(2, 10px)'],
    ['grid-auto-rows', '10px'],
    ['object-position', '10px 50%'],
    ['object-view-box', 'inset(10px)'],
    ['overflow-clip-margin', '10px'],
    ['view-timeline-inset', '10px'],
    ['timeline-trigger-activation-range-start', '10px'],
    ['mask-position', '10px 20px'],
    ['mask-size', '10px 20px'],
    ['background-position', '10px 20px'],
    ['background-size', '10px 20px'],
    ['filter', 'blur(10px)'],
  ];
  const { node } = await render(
    lengths
      .map(
        ([name, value], i) =>
          `<div style="${name}:${value}"><div id="z${i}" style="zoom:3;${name}:inherit"></div></div>`,
      )
      .join(''),
  );
  const el = view(node);
  for (const [i, [name, value]] of lengths.entries()) {
    const at = findById(el.document, `z${i}`)!;
    assert.strictEqual(el.computedStyle(at)?.[name], value, name);
  }
});

test('-webkit-text-stroke is a width and a colour, inherited, and reads as they compute', async () => {
  const { node } = await render(
    '<div style="color:#00ff00;-webkit-text-stroke:3px"><b id="a"></b>' +
      '<b id="b" style="-webkit-text-stroke:green"></b>' +
      '<b id="c" style="-webkit-text-stroke:red 0.1px"></b>' +
      '<b id="d" style="zoom:2"></b>' +
      '<b id="e" style="-webkit-text-stroke:-1px"></b></div>',
  );
  const el = view(node);
  const read = (id: string) =>
    el.computedStyle(findById(el.document, id)!)?.['-webkit-text-stroke'];
  assert.deepStrictEqual(['a', 'b', 'c', 'd', 'e'].map(read), [
    '3px rgb(0, 255, 0)',
    '0px rgb(0, 128, 0)',
    '0.1px rgb(255, 0, 0)',
    '3px rgb(0, 255, 0)',
    '3px rgb(0, 255, 0)',
  ]);
});

test('an animation range an inherit takes from a parent is zoomed as an inherited length is', async () => {
  // WPT's zoom/animation-range: the offsets stayed at the parent's zoom
  const { node } = await render(
    '<body style="margin:0"><div style="animation-range: 100px 450px">' +
      '<div id="z" style="zoom:2;animation-range:inherit"></div></div></body>',
  );
  const style = (
    boxOf(view(node), 'z') as unknown as {
      style: ComputedStyle;
    }
  ).style;
  assert.deepStrictEqual(
    [style.animationRangeStart[0].offset, style.animationRangeEnd[0].offset],
    [200, 900],
  );
});

test('an lh in line-height is the parent’s line height, and a container query reads its container unzoomed', async () => {
  // CSS Values 4, 6.1.1, as an `em` in `font-size` is the parent's size:
  // read as the element's, `2lh` doubled itself in each pass that set it.
  // And a query is in the container's CSS pixels (CSS Viewport 1, 5)
  const { node } = await render(
    '<body style="margin:0"><div style="line-height:20px">' +
      '<p id="l" style="margin:0;line-height:2lh">x</p>' +
      '<p id="z" style="margin:0;zoom:2;line-height:2lh">x</p></div>' +
      '<style>.c{container-type:inline-size;width:100px}' +
      ' .q{height:5px} @container (width > 120px) {.q{height:50px}}</style>' +
      '<div class="c" style="zoom:2"><div id="q" class="q"></div></div></body>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'l').height, 40);
  assert.strictEqual(boxOf(el, 'z').height, 80, "the parent's, zoomed");
  assert.strictEqual(
    boxOf(el, 'q').height,
    10,
    'a 100px container is no wider than 120px',
  );
});

test('shape() is read as CSS Shapes 2 has it, and written back as its specified value', () => {
  const ctx = { em: 16, rem: 16, vw: 8, vh: 6, scale: 1 };
  const text = (value: string) => parseShapeFunction(value, ctx)?.text ?? null;
  // positions across first, a zero with a unit, the defaults left out
  assert.strictEqual(
    text(
      'shape(from top left, curve to center with 0 1px from origin / 2px 3px from end)',
    ),
    'shape(from left top, curve to center center with 0px 1px / 2px 3px from end)',
  );
  assert.strictEqual(
    text(
      'shape(from 1px 2px, curve by 3px 4px with 5px 6px from start, smooth by 1px 1px)',
    ),
    'shape(from 1px 2px, curve by 3px 4px with 5px 6px, smooth by 1px 1px)',
  );
  assert.strictEqual(
    text(
      'shape(evenodd from 0 0, arc by 1px 1px of 10% rotate 0deg large cw, close)',
    ),
    'shape(evenodd from 0px 0px, arc by 1px 1px of 10% cw large, close)',
  );
  for (const invalid of [
    'shape(from 0 0)',
    'shape(from 0 0 line to 1px 1px)',
    'shape(from 0 0, line to 1px 1px,)',
    'shape(from 0 0, hline to top)',
    'shape(from 0 0, curve by top left with 1px 1px)',
    'shape(from 0 0, curve to 1px 1px with 1px 2px 3px 4px)',
    'shape(from 0 0, arc by 1px 1px of 1px small large)',
  ]) {
    assert.strictEqual(text(invalid), null, invalid);
  }
});

test('a value el.style keeps is checked where its grammar is read, and kept as written where it is not', () => {
  // CSSOM 6.7: a value the property does not take is not set
  assert.strictEqual(
    specifiedValue('clip-path', 'shape(from 0 0, line to 1px 1px) content-box'),
    'shape(from 0px 0px, line to 1px 1px) content-box',
  );
  assert.strictEqual(specifiedValue('clip-path', 'shape(from 0 0)'), null);
  // what is only known once substituted, and what has no grammar here
  assert.strictEqual(
    specifiedValue('clip-path', 'shape(from var(--x) 0, close)'),
    undefined,
  );
  // the other basic shapes have theirs (`shape-outside.ts`)
  assert.strictEqual(
    specifiedValue('clip-path', 'circle(10px at left)'),
    'circle(10px at left center)',
  );
  assert.strictEqual(specifiedValue('clip-path', 'circle(10px 20px)'), null);
  assert.strictEqual(specifiedValue('mix-blend-mode', 'multiply'), undefined);
  // SVG's properties have theirs (`svg-properties.ts`)
  assert.strictEqual(specifiedValue('mask-type', 'Alpha'), 'alpha');
  assert.strictEqual(specifiedValue('mask-type', 'normal'), null);
  // `user-select` is one keyword (CSS UI 4, 6.1)
  assert.strictEqual(specifiedValue('user-select', ' NONE '), 'none');
  assert.strictEqual(specifiedValue('user-select', 'visible'), null);
  assert.strictEqual(specifiedValue('user-select', 'text contain'), null);
  assert.strictEqual(specifiedValue('user-select', 'inherit'), undefined);
  // and @supports, and CSS.supports, ask the same
  assert.strictEqual(
    supportsCondition('(clip-path: shape(from 0 0, line to 1px 1px))'),
    true,
  );
  assert.strictEqual(supportsCondition('(clip-path: shape(from 0 0))'), false);
});

test("clip-path's computed value is its shape's lengths and percentages, and a path() interpolates with a shape() command by command", async () => {
  const { node } = await render(
    '<style>div{width:100px;height:100px;font-size:16px}</style>' +
      '<div id="a" style="clip-path:shape(from center, hline to right, ' +
      'curve to top right with 10px 30px from origin / 1em 2px, arc by 1px 1px of 10% rotate 3.14159265rad)"></div>' +
      '<div id="b" style="clip-path:shape(from 0 0, hline by 50%, vline by 20px, close)"></div>' +
      '<div id="c" style="clip-path:path(&quot;M10 10 h50 v40 z&quot;)"></div>' +
      '<div id="d" style="clip-path:url(#c) "></div>',
  );
  const el = view(node);
  const style = (id: string) =>
    (boxOf(el, id) as unknown as { style: ComputedStyle }).style;
  assert.strictEqual(
    cssomStyle(style('a'), 1, null)['clip-path'],
    'shape(from 50% 50%, hline to 100%, curve to 100% 0% with 10px 30px / 16px 2px, ' +
      'arc by 1px 1px of 10% rotate 180deg)',
  );
  assert.strictEqual(cssomStyle(style('d'), 1, null)['clip-path'], 'url("#c")');
  // half way from a shape to a path read as the shape it is
  const half = interpolateField(
    'clipPath',
    style('b').clipPath,
    style('c').clipPath,
    0.5,
  ) as ComputedStyle['clipPath'];
  assert.strictEqual(
    cssomStyle({ ...style('b'), clipPath: half }, 1, null)['clip-path'],
    'shape(from 5px 5px, hline by calc(25% + 25px), vline by 30px, close)',
  );
});

test('a clip-path runs between two shapes that are one kind once computed', async () => {
  // WPT's clip-path-interpolation-xywh-rect, -002 and -shape, and
  // shape-outside-path-interpolation
  const between = async (
    from: string,
    to: string,
    at: number,
    property: 'clipPath' | 'shapeOutside' = 'clipPath',
  ): Promise<string | undefined> => {
    const name = property === 'clipPath' ? 'clip-path' : 'shape-outside';
    const { node } = await render(
      `<style>#a{${name}:${from}}#b{${name}:${to}}</style>` +
        '<div id="a"></div><div id="b"></div>',
    );
    const el = view(node);
    const style = (id: string) =>
      (boxOf(el, id) as unknown as { style: ComputedStyle }).style;
    const a = style('a');
    const value = interpolateField(
      property,
      a[property],
      style('b')[property],
      at,
    );
    if (value === undefined) return undefined;
    return cssomStyle({ ...a, [property]: value }, 1, null)[name];
  };
  // a rect() and an xywh() are the inset() they are, with one another
  assert.equal(
    await between('rect(auto auto auto auto)', 'rect(80% 20% 20% 80%)', 0.125),
    'inset(10%)',
  );
  // 10px each way, and 50px, 80% - 70px, -50px and 20%
  assert.equal(
    await between('inset(10px)', 'xywh(20% 50px 70px 100%)', 0.5),
    'inset(30px calc(40% - 30px) calc(0% - 20px) calc(10% + 5px))',
  );
  // square corners are corners of nothing, and no radius is less than it
  assert.equal(
    await between('inset(1px round 100px)', 'inset(101px)', 0.5),
    'inset(51px round 50px)',
  );
  assert.equal(
    await between('inset(1px round 100px)', 'inset(101px)', 1.5),
    'inset(151px)',
  );
  // a length run to a percentage is a sum of both at either end
  assert.equal(
    await between('inset(20px)', 'inset(40%)', 0),
    'inset(calc(0% + 20px))',
  );
  // a radius that is a side runs with nothing but itself
  assert.equal(
    await between(
      'circle(farthest-side at 25px 75%)',
      'circle(farthest-side at 50px center)',
      0.3,
    ),
    undefined,
  );
  assert.equal(
    await between('circle(10px at 0 0)', 'circle(20px at 10px 0)', 0.5),
    'circle(15px at 5px 0px)',
  );
  // an arc's size and sweep are all of it for anything past nothing, and
  // one radius beside two is both
  const small = 'shape(from 0 0, arc to 10px 0 of 10px small ccw)';
  const large = 'shape(from 0 0, arc to 10px 0 of 20px 30px large cw)';
  assert.equal(
    await between(small, large, 0.5),
    'shape(from 0px 0px, arc to 10px 0px of 15px 20px cw large)',
  );
  assert.equal(
    await between(small, large, -0.5),
    'shape(from 0px 0px, arc to 10px 0px of 5px 0px)',
  );
  // a path() between two is a path(), and one run with a shape() a shape()
  assert.equal(
    await between(
      'path("M 0 0 h 10 v 10 Z")',
      'path("M 10 0 h 30 v 20 Z")',
      0.5,
    ),
    'path("M 5 0 h 20 v 15 Z")',
  );
  assert.equal(
    await between(
      'path("M 12 34 C 5 5 45 67 89 123")',
      'path("M 20 26 C 13 13 61 51 113 99")',
      0.5,
      'shapeOutside',
    ),
    'path("M 16 30 C 9 9 53 59 101 111")',
  );
  assert.equal(
    await between(
      'shape(from 5px 5px, hline to 5px, vline to -5px, close)',
      'path("M 15 15 H 25 V -15 Z")',
      1,
    ),
    'shape(from 15px 15px, hline to 25px, vline to -15px, close)',
  );
});

test('two custom property sets are the same where every link of them is, however often asked', async () => {
  const { sameValue } = await import('../../src/html/css/style.js');
  const { CustomProps } = await import('../../src/html/css/vars.js');
  const chain = (values: Record<string, string | null>[]) => {
    let at: InstanceType<typeof CustomProps> | null = null;
    for (const own of values) {
      const next: InstanceType<typeof CustomProps> = new CustomProps(at);
      for (const [k, v] of Object.entries(own)) next.own.set(k, v);
      at = next;
    }
    return at!;
  };
  const a = chain([{ '--x': '1' }, { '--y': 'red', '--z': null }]);
  const b = chain([{ '--x': '1' }, { '--z': null, '--y': 'red' }]);
  const shared = chain([{ '--x': '1' }]);
  const c = new CustomProps(shared);
  c.own.set('--y', 'red');
  c.own.set('--z', null);
  const d = chain([{ '--x': '2' }, { '--y': 'red', '--z': null }]);
  const e = chain([{ '--y': 'red', '--z': null }]);
  for (let round = 0; round < 2; round += 1) {
    assert.strictEqual(sameValue(a, b), true, 'the same links, apart');
    assert.strictEqual(sameValue(a, c), true, 'a link shared');
    assert.strictEqual(sameValue(a, d), false, 'a parent otherwise');
    assert.strictEqual(sameValue(a, e), false, 'a link short');
    assert.strictEqual(sameValue(d, e), false);
    assert.strictEqual(sameValue({ custom: a }, { custom: b }), true);
  }
});

test('calc-size() reads as Chromium reads it, and is taken where it takes it', async () => {
  const { node } = await render(CALC_SIZE_DOCUMENT, 800);
  const el = view(node);
  const wrong: string[] = [];
  CALC_SIZE_READS.forEach(([size, value, kept, computed], i) => {
    const read = el.computedStyle(findById(el.document, `r${i}`)!)!;
    if (read[size] !== computed) {
      wrong.push(`${size}: ${value} reads ${read[size]}, not ${computed}`);
    }
    // a declaration the size does not take leaves `el.style` as it was
    const specified = specifiedValue(size, value);
    if (specified !== (kept === '' ? null : kept)) {
      wrong.push(`${size}: ${value} is kept as ${specified}, not ${kept}`);
    }
  });
  assert.deepStrictEqual(wrong, []);
});

test('calc-size() sizes every kind of box as Chromium does', async () => {
  const { node } = await render(CALC_SIZE_DOCUMENT, 800);
  const el = view(node);
  const size = (id: string): string => {
    const element = findById(el.document, id);
    const rect = element && el.elementRect(element);
    return rect ? `${rect.width}×${rect.height}` : 'none';
  };
  const wrong: string[] = [];
  CALC_SIZE_BOXES.forEach(([kind, style, box, around], i) => {
    const want = (of: readonly [number, number]) => `${of[0]}×${of[1]}`;
    if (size(`b${i}`) !== want(box)) {
      wrong.push(`${kind} ${style}: ${size(`b${i}`)}, not ${want(box)}`);
    }
    if (around && size(`o${i}`) !== want(around)) {
      wrong.push(
        `${kind} ${style}: around it ${size(`o${i}`)}, not ${want(around)}`,
      );
    }
  });
  assert.deepStrictEqual(wrong, []);
});

/**
 * Reads of the fixture Chromium answers otherwise on purpose. Chromium 156
 * refuses `text-overflow: "<string>"`, and reads `clip`; Firefox, CSS
 * Overflow 4, 4.1, and WPT's `text-overflow-string-*`, which this draws,
 * keep the string.
 */
const APART_FROM_CHROMIUM = new Set(['text-overflow:"x"']);

/**
 * Whether a read is the value of the fixture written as this writes it on
 * purpose. Chromium writes `order`, an <integer>, as a <number> of six
 * significant figures, `1.23457e+06`; Firefox, WebKit, CSS Values 4 and
 * WPT's `css-flexbox/parsing/order-computed` write it whole, as this does,
 * which is the same number to six figures.
 */
const readsAsChromiumMeans = (
  name: string,
  value: string,
  read: string | undefined,
): boolean =>
  name === 'order' &&
  /e[+-]/.test(value) &&
  read !== undefined &&
  /^-?\d+$/.test(read) &&
  Number(read).toPrecision(6) === Number(value).toPrecision(6);

/** What of `expected` a computed style reads otherwise, one line a read. */
/** A legacy name's longhand, which the host's record holds it under: the
 *  page's realm reads the alias as it (`COMPUTED_ALIASES`). */
const RECORD_NAMES: Readonly<Record<string, string>> = {
  'font-stretch': 'font-width',
};

function readsApart(
  label: string,
  read: Record<string, string>,
  expected: Readonly<Record<string, string>>,
): string[] {
  if (APART_FROM_CHROMIUM.has(label)) return [];
  const got = (name: string): string => read[RECORD_NAMES[name] ?? name];
  return Object.entries(expected)
    .filter(
      ([name, value]) =>
        got(name) !== value && !readsAsChromiumMeans(name, value, got(name)),
    )
    .map(([name, value]) => `${label}: ${name} ${got(name)}, not ${value}`);
}

test("an auto margin beside a float comes to all there is to its containing block's edge, the float and all", async () => {
  // csswg-drafts#9174, WPT's auto-margins-used-values-with-floats
  const boxes = ['margin:auto', 'margin-left:auto', 'margin-right:auto'];
  const held = (id: string, style: string, side: string) =>
    `<div style="display:flow-root;width:90px;${style}">` +
    `<div style="float:${side};width:20px;height:40px"></div>` +
    boxes
      .map(
        (margin, i) =>
          `<div id="${id}${i}" style="display:flow-root;width:40px;height:10px;${margin}"></div>`,
      )
      .join('') +
    '</div>';
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      held('r', '', 'right') +
      held('t', 'direction:rtl', 'right') +
      held('l', '', 'left') +
      '<div id="n" style="width:40px;height:10px;margin:auto"></div>',
  );
  const el = view(node);
  const sides = (id: string) => {
    const style = el.computedStyle(findById(el.document, id)!)!;
    return `${style['margin-left']} ${style['margin-right']}`;
  };
  const read = (id: string) => boxes.map((_, i) => sides(id + i));
  assert.deepEqual(read('r'), ['15px 35px', '30px 0px', '0px 50px']);
  assert.deepEqual(read('t'), ['15px 35px', '30px 0px', '0px 50px']);
  assert.deepEqual(read('l'), ['35px 15px', '50px 0px', '0px 30px']);
  const [left, right] = sides('n').split(' ');
  assert.equal(left, right, 'and no float, no more');
});

/** What reads otherwise than in Chromium, on purpose: a last baseline for
 *  `align-content`, which CSS Box Alignment 3 gives it and Firefox and Safari
 *  take, and Chromium does not. */
const NOT_CHROMIUMS: Record<string, Record<string, string>> = {
  'align-content:end;align-content:last baseline': {
    'align-content': 'last baseline',
    'place-content': 'last baseline normal',
  },
  'align-content:end;justify-content:end;place-content:last baseline': {
    'place-content': 'last baseline start',
    'align-content': 'last baseline',
    'justify-content': 'start',
  },
  'align-content:end;justify-content:end;place-content:last baseline center': {
    'place-content': 'last baseline center',
    'align-content': 'last baseline',
    'justify-content': 'center',
  },
};

/** What Chromium reads of a value since the release these were written from:
 *  `flex-start` and `flex-end` compute to `flow-start` and `flow-end`, and
 *  `<overflow-position> normal` is a value of every alignment but the
 *  content's (WPT's css-align/flow-start-and-end-serialization and
 *  parsing/align-items-valid). */
function asReadNow(
  style: string,
  expected: Record<string, string>,
): Record<string, string> {
  const safe = /^(align|justify)-(items|self):end;.*:(safe normal)$/.exec(
    style,
  );
  const now: Record<string, string> = {};
  for (const [name, value] of Object.entries(expected)) {
    now[name] = safe
      ? value.replace('end', safe[3])
      : /^(?:align|justify|place)-/.test(name)
        ? value.replace(/\bflex-(start|end)\b/g, 'flow-$1')
        : value;
  }
  return now;
}

test('the flex, alignment and other longhands read as Chromium reads them, a value a shorthand cannot read being refused whole', async () => {
  const { node } = await render(COMPUTED_READS_DOCUMENT, 800);
  const el = view(node);
  const wrong = COMPUTED_READS.flatMap(([style, expected], i) =>
    readsApart(
      style,
      el.computedStyle(findById(el.document, `r${i}`)!)!,
      NOT_CHROMIUMS[style] ?? asReadNow(style, expected),
    ),
  );
  assert.deepStrictEqual(wrong, []);
});

metric(
  'the same lengths read at 2x, which no read of a device pixel does',
  async () => {
    const { node } = await render2x(COMPUTED_READS_DOCUMENT, 800);
    const el = view(node);
    const wrong = COMPUTED_READS.flatMap(([style, expected], i) =>
      readsApart(
        style,
        el.computedStyle(findById(el.document, `r${i}`)!)!,
        NOT_CHROMIUMS[style] ?? asReadNow(style, expected),
      ),
    );
    assert.deepStrictEqual(wrong, []);
  },
);

test('what settling a box writes over reads as it was written, on a -webkit-box and on a box a position option flipped, and in what inherits or has no box', async () => {
  const { node } = await render(COMPUTED_PLACED_DOCUMENT, 800);
  const el = view(node);
  const wrong = COMPUTED_PLACED.flatMap(([id, pseudo, expected]) =>
    readsApart(
      `${id}${pseudo}`,
      el.computedStyle(
        findById(el.document, id)!,
        pseudo ? pseudo.slice(2) : null,
      )!,
      asReadNow('', expected),
    ),
  );
  assert.deepStrictEqual(wrong, []);
});

test('a computed style is a fast object, which a page may read tens of thousands of times a load', async () => {
  // past what `cssomAt` says of its literal, V8 makes it a dictionary, three
  // times as long to make and to send, and nothing else says so
  setFlagsFromString('--allow-natives-syntax');
  const fast = new Function('o', 'return %HasFastProperties(o)') as (
    o: unknown,
  ) => boolean;
  setFlagsFromString('--no-allow-natives-syntax');
  const { node } = await render('<p id="a">a</p>');
  const el = view(node);
  const read = el.computedStyle(findById(el.document, 'a')!);
  assert.ok(fast(read), `${Object.keys(read!).length} properties`);
});

test('a tree-counting function is the element’s own place among its siblings, read through a var() where it is used, and moves with a sibling taken out', async () => {
  const { node } = await render(
    '<style>body{margin:0} li{width:calc(sibling-index() * 10px);' +
      'height:calc(sibling-count() * 1px)} .v{--i:sibling-index()}' +
      ' .v > p{width:calc(var(--i) * 7px);height:5px;margin:0}</style>' +
      '<ul id="u"><li></li><li></li><li></li></ul>' +
      '<div class="v" id="v"><p></p><p></p></div>',
  );
  const el = view(node);
  const sizes = (id: string) =>
    boxOf(el, id).children.map((box) => `${box.width}x${box.height}`);
  // `<li>`s alike in every way share no style: each counts itself, and a
  // custom property counts the element that reads it
  assert.deepStrictEqual(sizes('u'), ['10x3', '20x3', '30x3']);
  assert.deepStrictEqual(sizes('v'), ['7x5', '14x5']);
  const ul = findById(el.document, 'u')!;
  const [first, second] = ul.children;
  removeNode(first);
  el.touchDocument([
    {
      type: 'childList',
      target: ul,
      addedNodes: [],
      removedNodes: [first],
      nextSibling: second,
    },
  ]);
  await act();
  assert.deepStrictEqual(sizes('u'), ['10x2', '20x2']);
});

test('an ident() joins its strings, integers and names into one name, escaped where it has to be, and its math is worked out in the element’s units', async () => {
  const integer = (math: string) => (math === 'calc(2 * 3)' ? 6 : null);
  const made = (value: string) => resolveIdentFunctions(value, integer);
  assert.strictEqual(made('ident("--a" 1 b)'), '--a1b');
  assert.strictEqual(made('--x, ident(--y calc(2 * 3))'), '--x, --y6');
  assert.strictEqual(
    made('flip-block ident("--" "a b")'),
    'flip-block --a\\ b',
  );
  // a digit where a name cannot start with one is written as its escape
  assert.strictEqual(made('ident(1 "x")'), '\\31 x');
  assert.strictEqual(made('ident("-" 2)'), '-\\32 ');
  // nothing, an argument of another kind, or math that is no number
  assert.strictEqual(made('ident("")'), null);
  assert.strictEqual(made('ident(1.5)'), null);
  assert.strictEqual(made('ident("a" calc(1px))'), null);
  const { node } = await render(
    '<style>p{font-size:20px;anchor-name:ident("--n" calc(42 * sign(1em - 19px)))}' +
      ' q{font-size:10px;anchor-name:ident("--n" calc(42 * sign(1em - 19px)))}</style>' +
      '<p id="p">a</p><q id="q">b</q>',
  );
  const el = view(node);
  const read = (id: string) =>
    el.computedStyle(findById(el.document, id)!)!['anchor-name'];
  assert.deepStrictEqual([read('p'), read('q')], ['--n42', '--n-42']);
});

test('an animation-name written as a string reads as an identifier, and as a string where it would read as a keyword', async () => {
  // CSS Animations 1, 3.2: a string is a name, `"none"` among them, and
  // CSSOM writes a name as the identifier it is where it can
  const { node } = await render(
    '<p id="a" style="animation-name: \'multi word\'">a</p>' +
      '<p id="b" style="animation-name: \'none\', \'INHERIT\', both">b</p>' +
      '<p id="c" style="animation-name: \'a\\22 b\'">c</p>' +
      '<p id="d" style="animation-name: multi\\ word">d</p>',
  );
  const el = view(node);
  const read = (id: string) =>
    el.computedStyle(findById(el.document, id)!)!['animation-name'];
  assert.deepStrictEqual(['a', 'b', 'c', 'd'].map(read), [
    'multi\\ word',
    '"none", "INHERIT", both',
    'a\\"b',
    'multi\\ word',
  ]);
});

test('an animation name is written as its identifier, a keyword as a string, and an empty string is none', () => {
  // CSS Animations 1, 3.2
  assert.strictEqual(specifiedValue('animation-name', 'NONE'), 'none');
  assert.strictEqual(
    specifiedValue('animation-name', '"multi word string"'),
    'multi\\ word\\ string',
  );
  assert.strictEqual(specifiedValue('animation-name', '"none"'), '"none"');
  assert.strictEqual(specifiedValue('animation-name', '""'), null);
});

test('break-inside reads back the keyword it was given, and orphans and widows a calculation rounded', async () => {
  const { node } = await render(
    '<div id="a" style="break-inside: avoid-page; orphans: calc(1 + 234); widows: calc(2.4)"></div>' +
      '<div id="b" style="break-inside: avoid-page; break-inside: initial"></div>',
  );
  const el = view(node);
  const style = (id: string) =>
    (boxOf(el, id) as unknown as { style: ComputedStyle }).style;
  const a = cssomStyle(style('a'), 1, null);
  assert.strictEqual(a['break-inside'], 'avoid-page');
  assert.strictEqual(a.orphans, '235');
  assert.strictEqual(a.widows, '2');
  assert.strictEqual(cssomStyle(style('b'), 1, null)['break-inside'], 'auto');
});

test("a move of the viewport moves what a custom highlight's style is kept by", () => {
  // WPT custom-highlight-dynamic-container-metrics-001: a `cqw` with no
  // container, and a `vw`, are the viewport's, and a highlight's style is
  // worked out as it is painted and kept until `highlightGeneration` moves
  const look = {
    color: '#000000',
    fontFamily: 'sans-serif',
    fontSize: 20,
    monoFamily: 'monospace',
    linkColor: '#0000ee',
    borderColor: '#808080',
    mutedColor: '#666666',
    background: '#ffffff',
    colorScheme: 'light',
    surface: '#ffffff',
  } as RootLook;
  const cascade = new Cascade([], look, 800, 600, 1);
  const at = cascade.highlightGeneration;
  cascade.viewportWidth = 800;
  cascade.viewportHeight = 600;
  assert.strictEqual(cascade.highlightGeneration, at, 'the same size');
  cascade.viewportWidth = 400;
  assert.ok(cascade.highlightGeneration > at, 'a narrower one');
  const then = cascade.highlightGeneration;
  cascade.viewportHeight = 300;
  assert.ok(cascade.highlightGeneration > then, 'a shorter one');
  assert.strictEqual(cascade.viewportWidth, 400);
  assert.strictEqual(cascade.viewportHeight, 300);
});

test('an inherited transform is the parent’s at the child’s zoom, a matrix’s translation as a length', () => {
  // CSS Viewport 1, 5: a length a child inherits is rescaled by its own
  // zoom, `transform: inherit` as much as any (WPT's zoom/transform-matrix-2d)
  const sheet = parseStylesheet(
    'p { transform: matrix(1, 0, 0, 1, 10, 20) translate(3px, 4px); translate: 5px 6px; perspective: 30px }' +
      ' b { zoom: 2; transform: inherit; translate: inherit; perspective: inherit }',
    0,
  );
  const look = {
    color: '#000000',
    fontFamily: 'sans-serif',
    fontSize: 20,
    monoFamily: 'monospace',
    linkColor: '#0000ee',
    borderColor: '#808080',
    mutedColor: '#666666',
    background: '#ffffff',
    colorScheme: 'light',
    surface: '#ffffff',
  } as RootLook;
  const cascade = new Cascade([sheet], look, 800, 600, 1, null, null);
  const b = createElement('b', {}, []);
  const p = createElement('p', {}, [b]);
  const ps = cascade.styleFor(p, cascade.initial, false);
  const bs = cascade.styleFor(b, ps, false);
  assert.deepStrictEqual(bs.transform, [
    { matrix: [1, 0, 0, 1, 20, 40] },
    { by: [6, 8] },
  ]);
  assert.deepStrictEqual(bs.translate, [10, 12, 0]);
  assert.strictEqual(bs.perspective, 60);
});

test('a registered property of the universal syntax that is invalid at computed-value time is the guaranteed-invalid value, and one of another syntax unset', async () => {
  // CSS Properties and Values 1, 2.8 (WPT's var-reference-registered-
  // properties-cycles, invalid-at-computed-value-time): `--c` took its
  // initial value, and `--e` its parent's
  const { customProperties } = await import('../../src/html/css/vars.js');
  const parent = customProperties(new Map([['--e', 'baz']]), null);
  const registered = new Map([
    ['--c', { inherits: false, initial: 'circle', syntax: '*' }],
    ['--e', { inherits: true, initial: null, syntax: '*' }],
    ['--l', { inherits: false, initial: '4px', syntax: '<length>' }],
  ]);
  const own = customProperties(
    new Map([
      ['--a', 'var(--b)'],
      ['--b', 'var(--a)'],
      ['--c', 'var(--a)'],
      ['--e', 'var(--unknown)'],
      ['--l', 'var(--unknown)'],
    ]),
    parent,
    null,
    registered,
  );
  assert.deepEqual(
    ['--c', '--e', '--l'].map((name) => own.get(name)),
    [undefined, undefined, '4px'],
  );
});

test("an ident() a custom property's substitution brings together computes to the name it comes to", async () => {
  // CSS Values 5, 6.2 (WPT's ident-function-taint-animation and
  // ident-function-substitution): `--d: ident(var(--s))` stayed
  // `ident(foo)`
  const { customProperties } = await import('../../src/html/css/vars.js');
  const parent = customProperties(new Map([['--s', 'foo']]), null);
  const own = customProperties(
    new Map([
      ['--d', 'ident(var(--s))'],
      ['--n', 'ident("item-" var(--i))'],
      ['--i', '3'],
      // with no var() in it, one in another's argument, and one that is
      // no name, which leaves the property invalid
      ['--x', 'ident("x")'],
      ['--m', 'ident(ident("my") ident("name"))'],
      ['--bad', 'ident(5px)'],
      // and a var() whose name one makes, which falls back where it is no
      // custom property's name
      ['--item-3', 'PASS'],
      ['--by', 'var(ident("--item-" var(--i)), FAIL)'],
      ['--nodash', 'var(ident("nodash"), PASS)'],
    ]),
    parent,
  );
  assert.deepEqual(
    ['--d', '--n', '--x', '--m', '--bad', '--by', '--nodash'].map((name) =>
      own.get(name),
    ),
    ['foo', 'item-3', 'x', 'myname', undefined, 'PASS', 'PASS'],
  );
});

test('a border-radius an animation runs reads its radii down only where they are not its radii across', async () => {
  // CSSOM 6.7.2: an animation runs a corner of one radius as numbers down
  // as well as across, which say nothing where they are the same (WPT's
  // group-children-animations)
  const { node } = await render(
    '<!doctype html><style>' +
      '@keyframes k { to { border-radius: 40px } }' +
      '@keyframes e { to { border-radius: 10px / 30px } }' +
      '#a, #b { width: 20px; height: 20px; border-radius: 20px }' +
      '#a { animation: k 100s paused } #b { animation: e 100s -50s linear paused }' +
      '</style><div id="a"></div><div id="b"></div>',
  );
  const el = view(node);
  const radius = (id: string) =>
    el.computedStyle(findById(el.document, id)!)!['border-radius'];
  assert.strictEqual(radius('a'), '20px');
  assert.strictEqual(radius('b'), '15px / 25px');
});

test('a corner of one radius runs against an elliptical one by its radii, and a length run to a percentage starts as their sum', async () => {
  // CSS Backgrounds 3, 5.1 (WPT's border-radius-interpolation): the radii
  // down, kept as null where they are those across, did not run
  const { interpolateField } =
    await import('../../src/html/css/interpolate.js');
  const { colorEnd } = await import('../../src/html/css/values.js');
  const round = { borderRadius: [20, 20, 20, 20], borderRadiusY: null };
  const oval = {
    borderRadius: [10, 10, 10, 10],
    borderRadiusY: [30, 30, 30, 30],
  };
  assert.deepEqual(
    interpolateField(
      'borderRadiusY',
      colorEnd(round, 'borderRadiusY'),
      colorEnd(oval, 'borderRadiusY'),
      0.5,
    ),
    [25, 25, 25, 25],
  );
  assert.deepEqual(
    interpolateField('borderRadius', [10, 0, 0, 0], [{ pct: 100 }, 0, 0, 0], 0),
    [{ pct: 0, px: 10 }, 0, 0, 0],
  );
});

test("a var()'s fallback that comes to revert-layer or revert-rule on a custom property rolls back as one written there", async () => {
  // CSS Cascade 5, 7.3.6 (WPT's revert-layer-in-fallback, revert-rule-in-
  // fallback): it was taken as `unset`, the parent's value
  const { customProperties } = await import('../../src/html/css/vars.js');
  const parent = customProperties(new Map([['--x', 'FAIL']]), null);
  const own = customProperties(
    new Map([
      ['--x', 'var(--unknown, revert-layer)'],
      ['--y', 'var(--unknown, revert-rule)'],
      ['--z', 'var(--unknown, revert-layer)'],
    ]),
    parent,
    null,
    null,
    null,
    null,
    new Map([
      ['--x', { layer: 'PASS', rule: undefined }],
      ['--y', { layer: undefined, rule: 'PASS' }],
      ['--z', { layer: undefined, rule: undefined }],
    ]),
  );
  assert.deepEqual(
    ['--x', '--y', '--z'].map((name) => own.get(name)),
    ['PASS', 'PASS', undefined],
  );
});

test('a declaration value has no bad string or URL, no stray bracket and no top-level ; or !', async () => {
  // CSS Syntax 3, 4.1 (WPT's register-property-syntax-parsing): what a
  // registered property's initial value has to be
  const { isDeclarationValue } = await import('../../src/html/css/vars.js');
  for (const ok of [
    'foo',
    'a (b) [c] {d}',
    '"x;y!"',
    'url(a.png)',
    "url('a b')",
  ]) {
    assert.ok(isDeclarationValue(ok), ok);
  }
  for (const bad of [
    ')',
    '([)]',
    'whee!',
    'semi;colon',
    '"\n',
    "url(moo '')",
  ]) {
    assert.ok(!isDeclarationValue(bad), bad);
  }
});

test('a shadow whose colour is no legacy colour runs in Oklab, and is drawn as the sRGB colour that comes to', async () => {
  // CSS Color 4, 12.4 (WPT's box-shadow-interpolation): a shadow's colour
  // kept nothing of how it was written, and ran in sRGB
  const { interpolateField } =
    await import('../../src/html/css/interpolate.js');
  const { colorEnd, parseColor } = await import('../../src/html/css/values.js');
  const black = {
    color: 'red',
    colorSource: null,
    boxShadow: [
      { x: 1, y: 1, blur: 1, spread: 1, color: '#000000', inset: false },
    ],
  };
  const white = {
    color: 'red',
    colorSource: null,
    boxShadow: [
      {
        x: 1,
        y: 1,
        blur: 1,
        spread: 1,
        color: parseColor('color(srgb 1 1 1)')!,
        source: 'color(srgb 1 1 1)',
        inset: false,
      },
    ],
  };
  const mixed = interpolateField(
    'boxShadow',
    colorEnd(black, 'boxShadow'),
    colorEnd(white, 'boxShadow'),
    0.3,
  ) as { color: string }[];
  assert.equal(mixed[0].color, '#2e2e2e');
});

test('a var() takes its name from another substitution, and a name or a fallback in a {} block', async () => {
  const { validVars } = await import('../../src/html/css/vars.js');
  // WPT's css-variables/variable-reference-name-substitution and
  // var-fallback-braces (CSS Variables 2, 3.1; CSS Values 5, 3.1)
  const props = new Map([
    ['--other', '10px'],
    ['--my', '--other'],
    ['--indirect', '--my'],
    ['--two', '--other --other'],
    ['--dashes', '--'],
  ]);
  const sub = (v: string) =>
    validVars(v) ? substitute(v, (name) => props.get(name)) : 'invalid';
  assert.equal(sub('var(var(--my))'), '10px');
  assert.equal(sub('var(var(var(--indirect)))'), '10px');
  assert.equal(sub('var( var(--my) )'), '10px');
  assert.equal(sub('var(var(--none), 30px)'), '30px');
  assert.equal(sub('var(var(--two), 50px)'), '50px');
  assert.equal(sub('var(var(--other), 60px)'), '60px');
  assert.equal(sub('var(var(--my), 20px) 1px'), '10px 1px');
  assert.equal(sub('var({--other})'), '10px');
  assert.equal(sub('var( { var(--my) }, 1px)'), '10px');
  assert.equal(sub('var({--none}, 90px)'), '90px');
  assert.equal(sub('var(--none, {a, b})'), 'a, b');
  assert.equal(sub('var(--none, { rgb(1, 2, 3) } )'), 'rgb(1, 2, 3)');
  assert.equal(sub('var(--none, {a} b)'), 'invalid');
  assert.equal(sub('var(--none, {a}, b)'), 'invalid');
  assert.equal(sub('var({--other} 1)'), 'invalid');
  assert.equal(sub('var({})'), 'invalid');
  assert.equal(sub('var(1px)'), 'invalid');
  // an env()'s as well, and an empty one is nothing between two brackets
  // (css-env/env-fallback-braces and -substitution)
  assert.equal(sub('env(none, { rgb(1, 2, 3) })'), 'rgb(1, 2, 3)');
  assert.equal(sub('env(none, {a} b)'), 'invalid');
  assert.equal(sub('[env(none,)]'), '[]');
});

test('an env() is taken as it is parsed whatever it names, but for nothing or a {} block, and a bracket its fallback leaves open refuses it', async () => {
  // CSS Environment Variables 1, 3 (WPT's css-env/syntax): what it names
  // is judged as it is substituted, as a var()'s value is
  const { validVars } = await import('../../src/html/css/vars.js');
  assert.equal(validVars('env(10px)'), true);
  assert.equal(validVars('env(env(test))'), true);
  assert.equal(validVars('env()'), false);
  assert.equal(validVars('env({})'), false);
  assert.equal(validVars('env(--x {--y})'), false);
  assert.equal(validVars('env(test, {)'), false);
  assert.equal(validVars('env(test, {})'), true);
});

test('a shadow in currentColor runs against a shadow of another colour as the colour it is on the element', async () => {
  // CSS Backgrounds 3, 7.2 (WPT's box-shadow-interpolation): the keyword
  // mixed with no colour, and the whole list went over at once
  const { interpolateField } =
    await import('../../src/html/css/interpolate.js');
  const { colorEnd } = await import('../../src/html/css/values.js');
  const shadow = (color: string) => [
    { x: 10, y: 10, blur: 10, spread: 10, color, inset: false },
  ];
  const black = {
    color: 'rgb(0, 128, 0)',
    colorSource: null,
    boxShadow: shadow('#000000'),
  };
  const ink = {
    color: 'rgb(0, 128, 0)',
    colorSource: null,
    boxShadow: shadow('currentColor'),
  };
  const mixed = interpolateField(
    'boxShadow',
    colorEnd(black, 'boxShadow'),
    colorEnd(ink, 'boxShadow'),
    0.5,
  ) as { color: string }[] | undefined;
  assert.ok(mixed, 'it runs');
  assert.equal(mixed[0].color, '#004000');
});

test('initial-letter computes as written, a size and a sink, and normal where it is none', async () => {
  // CSS Inline 3, 7.2 (WPT's various-values-important): it was no passive
  // property, and read as nothing
  const { PASSIVE } = await import('../../src/html/css/passive-properties.js');
  const take = PASSIVE['initial-letter'].take;
  assert.equal(PASSIVE['initial-letter'].initial, 'normal');
  assert.equal(take('123'), '123');
  assert.equal(take('3 DROP'), '3 drop');
  assert.equal(take('0.5'), null);
  // the sink is a whole number of lines (WPT's initial-letter-invalid)
  assert.equal(take('1 1.5'), null);
  assert.equal(take('1.5 2'), '1.5 2');
  // and a math function computes to the number it comes to, the sink
  // rounded as an integer is (WPT's initial-letter-computed and
  // initial-letter-sign-function)
  const computed = PASSIVE['initial-letter'].computed!;
  const ctx = { em: 16, rem: 16, vw: 800, vh: 600, scale: 1 };
  assert.equal(computed('1.23 calc(45.6)', ctx), '1.23 46');
  assert.equal(computed('calc(sign(1rem - 1px) * 1.5)', ctx), '1.5');
  assert.equal(computed('calc(2 * 1.5) drop', ctx), '3 drop');
  assert.equal(computed('1.23 raise', ctx), '1.23 raise');
});

test('a container shorthand is kept as its names and its type after a slash, and none of normal', async () => {
  // CSS Conditional 5, 3.3 (WPT's container-parsing): it was kept as
  // written, `/ normal` and all, and took `calc(3px)` for a name
  const { specifiedValue } = await import('../../src/html/css/specified.js');
  assert.equal(specifiedValue('container', 'foo bar / normal'), 'foo bar');
  assert.equal(specifiedValue('container', '  FOO  /size'), 'FOO / size');
  assert.equal(specifiedValue('container', 'none / normal'), 'none');
  assert.equal(specifiedValue('container', 'calc(3px) / inline-size'), null);
});

test("a word no calculation reads makes a property's math function no value of it", async () => {
  // CSS Values 4, 10.7 (WPT's calc-invalid-parsing): `calc(7px * up)` was
  // kept as written, a word in one taken for a keyword of another function
  const { specifiedValue } = await import('../../src/html/css/specified.js');
  assert.strictEqual(specifiedValue('width', 'calc(7px * up)'), null);
  assert.strictEqual(specifiedValue('width', 'min(10px, auto)'), null);
  assert.strictEqual(
    specifiedValue('width', 'calc(7px * pi)'),
    'calc(21.9911px)',
  );
  assert.notEqual(
    specifiedValue('width', 'calc-size(auto, size + 10px)'),
    null,
  );
});

test('a missing component carries into another space as Chrome carries it, in a relative colour and a mix', () => {
  // CSS Color 4, 12.2's analogous components, and the groups Chrome
  // carries besides (WPT's color-computed-none)
  const cases: [string, string][] = [
    // red, green and blue from one RGB space to another
    ['rgb(from rgb(none 50 100) r g b)', 'color(srgb none 0.196078 0.392157)'],
    // a lightness into HSL's, and a hue a grey has none of
    ['hsl(from lch(20 none 180) h s l)', 'hsl(none none 18.9376%)'],
    // `a` and `b` both missing are a missing chroma
    ['hsl(from lab(50 none none) h s l)', 'hsl(none none 46.6327%)'],
    // HWB's whiteness and blackness are HSL's saturation and lightness
    ['hsl(from hwb(180 none none) h s l)', 'hsl(180 none none)'],
    // all missing is all missing
    ['color-mix(in lab, hsl(none none none))', 'lab(none none none)'],
    ['lab(from oklab(0.5 none 0.1) l a b)', 'lab(42.2213 none 47.3951)'],
  ];
  for (const [value, want] of cases) {
    assert.strictEqual(colorFormText(value), want, value);
  }
});

test("a system colour is read in the element's colour scheme, wherever its color-scheme stands in the cascade", async () => {
  // the first pass settles the scheme, and the second applies none again:
  // a `*` rule's `initial` before an id's `dark` held a `color: CanvasText`
  // declared before the `dark` to the light scheme (WPT's color-scheme-
  // table-border-currentcolor-responsive)
  const { node } = await render(
    '<style>*{color-scheme:initial} #t{color:CanvasText;color-scheme:dark}' +
      '#u{color-scheme:dark;color:CanvasText}</style>' +
      '<div id="t">x</div><div id="u">y</div>',
    400,
  );
  const el = view(node);
  const color = (id: string) =>
    el.computedStyle(findById(el.document, id)!)?.color;
  assert.strictEqual(color('t'), color('u'));
});

test("a b and a strong are bolder than what holds them, as HTML's sheet has them", async () => {
  // HTML 15.3.4: `font-weight: bolder`, so a `<b>` in thin text is normal
  // weight and one in a `<b>` heavier again (WPT's b-strong-styles). They
  // were 700 wherever they were
  const { node } = await render(
    '<div style="font-weight:100"><b id="a">x<b id="b">y</b></b></div>' +
      '<div><strong id="c">x<strong id="d">y</strong></strong></div>',
  );
  const el = view(node);
  const w = (id: string) =>
    el.computedStyle(findById(el.document, id)!)!['font-weight'];
  assert.deepStrictEqual(['a', 'b', 'c', 'd'].map(w), [
    '400',
    '700',
    '700',
    '900',
  ]);
});

test('print-color-adjust is read and inherited, -webkit-print-color-adjust its alias', async () => {
  // nothing prints, so it adjusts nothing; a page reads it back (WPT's
  // css-color-adjust/inheritance)
  const { node } = await render(
    '<div id="p" style="print-color-adjust: exact"><span id="c">x</span></div>' +
      '<div id="w" style="-webkit-print-color-adjust: exact"></div><div id="n"></div>',
    400,
  );
  const el = view(node);
  const style = (id: string) =>
    el.computedStyle(findById(el.document, id)!)?.['print-color-adjust'];
  assert.strictEqual(style('c'), 'exact');
  assert.strictEqual(style('w'), 'exact');
  assert.strictEqual(style('n'), 'economy');
});

test('getComputedStyle reads margin-trim, will-change, a symbols() style and a content alternative as CSS writes them', async () => {
  const { node } = await render(
    '<div id="m" style="margin-trim: block-end block-start">x</div>' +
      '<div id="w" style="will-change: TRANSFORM, Not-A-Property, CONTENTS">x</div>' +
      '<ol id="l" style="list-style-type: symbols(symbolic \'a\')"><li>x</li></ol>' +
      "<div id=\"c\" style=\"content: counter(n, symbols(cyclic 'a' 'b')) / 'alt'\">x</div>",
  );
  const el = view(node);
  const at = (id: string, prop: string) =>
    el.computedStyle(findById(el.document, id)!)?.[prop];
  assert.strictEqual(at('m', 'margin-trim'), 'block');
  assert.strictEqual(
    at('w', 'will-change'),
    'TRANSFORM, Not-A-Property, contents',
  );
  assert.strictEqual(at('l', 'list-style-type'), 'symbols("a")');
  assert.strictEqual(
    at('c', 'content'),
    'counter(n, symbols(cyclic "a" "b")) / "alt"',
  );
  // a content and the same with an alternative are two values, which a
  // restyle that compares them keeps apart
  const plain = parseContent('open-quote');
  const alt = parseContent('open-quote / "x"');
  assert.strictEqual(sameValue(plain, alt), false);
  assert.strictEqual(sameValue(alt, parseContent('open-quote / "x"')), true);
});

test("Highlight is the colour the selection is lit in, in the palette's scheme", async () => {
  // a browser lights a selection in `Highlight`, and a page that paints its
  // own in it matches (WPT's system-color-hightlights-vs-getSelection)
  const at = async (props: Record<string, unknown>) => {
    const { node } = await render(
      '<div id="h" style="background-color: Highlight">x</div>',
      400,
      props,
    );
    const el = view(node);
    return el.computedStyle(findById(el.document, 'h')!)?.['background-color'];
  };
  assert.strictEqual(
    await at({ selectionColor: '#ff8800' }),
    'rgb(255, 136, 0)',
  );
  assert.notStrictEqual(await at({}), 'rgb(179, 215, 255)');
});

test('images and masks read back as they were set', async () => {
  const CASES: [string, string, string][] = [
    [
      'content',
      "image-set(url('http://a.test/b.png') 192dpi, linear-gradient(black, white) 1x)",
      'image-set(url("http://a.test/b.png") 2dppx, linear-gradient(rgb(0, 0, 0), rgb(255, 255, 255)) 1dppx)',
    ],
    ['object-fit', 'scale-down cover', 'cover scale-down'],
    ['object-fit', 'contain scale-down', 'scale-down'],
    ['clip-path', 'url(http://a.test/)', 'url("http://a.test/")'],
    ['mask-border-slice', '1 2 3 4 fill', '1 2 3 4 fill'],
    ['mask-border-width', 'auto', 'auto'],
    ['mask-border-outset', '10px 20px', '10px 20px'],
    ['mask-border-repeat', 'round space', 'round space'],
    ['mask-border-mode', 'luminance', 'luminance'],
    ['mask-border-source', 'url(http://a.test/)', 'url("http://a.test/")'],
    ['mask-border-slice', 'initial', '0'],
  ];
  const { node } = await render(
    CASES.map(
      ([p, v], i) =>
        `<div id="c${i}" style="${p}:${v.replace(/"/g, "'")}"></div>`,
    ).join(''),
  );
  const el = view(node);
  const wrong = CASES.flatMap(([prop, value, want], i) => {
    const got = el.computedStyle(findById(el.document, `c${i}`)!)?.[prop];
    return got === want ? [] : [`${prop}: ${value}: ${got}`];
  });
  assert.deepStrictEqual(wrong, []);
  // and as `el.style` keeps them
  assert.strictEqual(
    specifiedValue('background-image', 'image(rgb(0 128 255))'),
    'image(rgb(0, 128, 255))',
  );
  assert.strictEqual(
    specifiedValue(
      'background-image',
      '-webkit-image-set(url("a.png") calc(1dppx * sibling-index()))',
    ),
    'image-set(url("a.png") calc(1dppx * sibling-index()))',
  );
  assert.strictEqual(specifiedValue('mask-border-mode', 'both'), null);
});

test('color(rec2100-linear …) is rec2020’s primaries with no transfer', () => {
  // WPT's css-color-hdr/rec2100-linear-001 and -005
  const near = (text: string, want: readonly number[]) => {
    const got = /rgba?\(([^)]*)\)/.exec(parseColor(text) ?? '');
    const hex = /^#(..)(..)(..)$/.exec(parseColor(text) ?? '');
    const c = hex
      ? hex.slice(1).map((v) => parseInt(v, 16))
      : got![1].split(',').slice(0, 3).map(Number);
    want.forEach((v, i) => assert.ok(Math.abs(c[i] - v) <= 1, `${text}: ${c}`));
  };
  near('color(rec2100-linear 0.071079 0.198492 0.018999)', [0, 128, 0]);
  near('color(rec2100-linear 0.956687 0.988638 0.104405)', [255, 255, 0]);
  near('color(rec2100-linear 1 1 1)', [255, 255, 255]);
});
