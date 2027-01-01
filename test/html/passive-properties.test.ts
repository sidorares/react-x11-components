// The properties a style holds and reads back that nothing here lays out or
// paints by yet (`src/html/css/passive-properties.ts`): `el.style` takes
// each only as its grammar does, an inherited one passes to the children,
// and `getComputedStyle` and Typed OM read them. WPT's
// `css-typed-om/the-stylepropertymap/properties/` holds the rest.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import {
  composeShorthand,
  expandShorthand,
  specifiedValue,
} from '../../src/html/css/specified.js';
import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { mixPassive } from '../../src/html/css/passive-mix.js';
import { mulberry32 } from '../mulberry32.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

nodeTest(
  'each passive property takes its grammar, in its canonical form',
  () => {
    const cases: [string, string, string | null][] = [
      ['resize', 'Both', 'both'],
      ['resize', 'up', null],
      ['text-underline-position', 'right under', 'under right'],
      ['scrollbar-gutter', 'both-edges stable', 'stable both-edges'],
      [
        'white-space-trim',
        'discard-inner discard-before',
        'discard-before discard-inner',
      ],
      ['background-blend-mode', 'multiply, SCREEN', 'multiply, screen'],
      ['background-blend-mode', 'multiply, up', null],
      ['column-height', '-1px', null],
      ['offset-rotate', 'reverse 30deg', 'reverse 30deg'],
      ['offset-rotate', '5turn auto', 'auto 5turn'],
      // a bare zero is no angle here, and one mode is all it takes
      ['offset-rotate', '0', null],
      ['offset-rotate', 'auto reverse', null],
      // a math function is one part, spaces and all
      ['offset-anchor', 'calc(20% + 10px) center', 'calc(20% + 10px) center'],
      ['offset-position', 'right 10% bottom 20em', 'right 10% bottom 20em'],
      // three values are no `<position>` (CSS Values 4, 9.4)
      ['offset-position', 'left 10% top', null],
      // a position as the pair it is: across first, `center` for an axis
      // one value leaves out
      ['offset-anchor', 'top left', 'left top'],
      ['offset-position', '100px', '100px center'],
      ['offset-position', 'top', 'center top'],
      ['offset-anchor', 'left left', null],
      // a ray's arguments in order, its default size left out
      [
        'offset-path',
        'ray(at 10px 10px 0deg contain)',
        'ray(0deg contain at 10px 10px)',
      ],
      ['offset-path', 'ray(0rad closest-side)', 'ray(0rad)'],
      ['offset-path', 'ray(closest-side)', null],
      ['offset-path', 'fill-box ellipse(50% 60%)', 'ellipse(50% 60%) fill-box'],
      ['offset-path', 'inset(10% 20%) border-box', 'inset(10% 20%)'],
      ['offset-path', 'path("M 20 30 A 60 70 80")', null],
      // a path's first command in the case it was written in, square
      // corners of a `rect()` or an `xywh()` left out, and a ray's angle
      // simplified
      ['offset-path', "path('m 20 0  h -100')", 'path("m 20 0 h -100")'],
      ['offset-path', 'xywh(0px 1% 2px 3em round 0)', 'xywh(0px 1% 2px 3em)'],
      [
        'offset-path',
        'rect(0px 100% auto 4em round 0 1px)',
        'rect(0px 100% auto 4em round 0px 1px)',
      ],
      ['offset-path', 'inset(0px round 0)', 'inset(0px round 0px)'],
      [
        'offset-path',
        'ray(calc(180deg - 45deg) farthest-side)',
        'ray(calc(135deg) farthest-side)',
      ],
      ['offset-path', 'ray(calc(20% + 1px))', null],
      ['page', 'default', null],
      ['hyphenate-limit-chars', 'auto auto auto', 'auto'],
      ['hyphenate-limit-chars', '5 2 2', '5 2'],
      ['hyphenate-limit-chars', 'auto auto 2', 'auto auto 2'],
      ['hyphenate-limit-chars', '5 2 calc(3.1)', '5 2 3'],
      ['hyphenate-limit-chars', '1 2 1.2', null],
      ['hyphenate-limit-chars', '1 2 3 4', null],
      ['hyphenate-limit-lines', 'NO-LIMIT', 'no-limit'],
      ['hyphenate-limit-lines', '-1', null],
      ['text-spacing-trim', 'trim-start', 'trim-start'],
      ['text-spacing-trim', 'allow-end space-first', null],
      ['text-fit', 'grow per-line 132%', 'grow per-line 132%'],
      ['text-fit', 'grow 150% consistent', null],
      // and as Chrome 158 takes the rest
      ['text-fit', 'GROW', 'grow'],
      ['text-fit', 'grow consistent', 'grow consistent'],
      ['text-fit', 'none per-line', 'none per-line'],
      ['text-fit', 'none 50%', 'none 50%'],
      ['text-fit', 'grow 0%', 'grow 0%'],
      ['text-fit', 'grow calc(100% + 50%)', 'grow calc(150%)'],
      ['text-fit', 'grow -10%', null],
      ['text-fit', 'per-line grow', null],
      ['text-fit', 'consistent', null],
      ['text-fit', 'grow grow', null],
      ['text-emphasis-style', 'filled dot', 'dot'],
      ['text-emphasis-style', 'filled', 'filled'],
      ['text-emphasis-style', 'open', 'open'],
      ['text-emphasis-position', 'right under', 'under'],
      ['text-emphasis-position', 'left over', 'over left'],
      ['word-break', 'manual', 'manual'],
      ['word-break', 'normal keep-all', null],
      ['text-align', 'Justify-All', 'justify-all'],
      ['text-align', 'auto', null],
      ['text-wrap', 'balance nowrap', 'nowrap balance'],
      ['text-wrap', 'auto wrap', 'wrap'],
      ['text-wrap', 'wrap wrap', null],
      [
        'text-decoration',
        'double overline underline',
        'underline overline double',
      ],
      [
        'text-decoration',
        'overline green from-font',
        'overline from-font green',
      ],
      ['text-decoration', 'solid currentcolor auto', 'none'],
      ['text-decoration', 'overline blue underline', null],
      ['text-decoration', 'red line-through green', null],
    ];
    for (const [name, value, expected] of cases) {
      assert.equal(specifiedValue(name, value), expected, `${name}: ${value}`);
    }
  },
);

test('a passive property computes as it was set, an inherited one in the children, and reads at its initial value otherwise', async () => {
  const page = await scriptedPage(
    `<div id="a" style="hyphens: auto; resize: both"><p id="b"></p></div><script>
    var a = document.getElementById('a'), b = document.getElementById('b');
    console.log('out ' + JSON.stringify([
      getComputedStyle(a).hyphens, getComputedStyle(b).hyphens,
      getComputedStyle(a).resize, getComputedStyle(b).resize,
      getComputedStyle(b).scrollBehavior,
      b.computedStyleMap().get('hyphens').toString(),
      (b.style.resize = 'nonsense', b.style.resize),
    ]));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, ['auto', 'auto', 'both', 'none', 'auto', 'auto', '']);
});

nodeTest(
  'overscroll-behavior is one or two axis keywords, chain among them, set as its longhands and read back as few as say them',
  () => {
    // CSS Overscroll Behavior 1, 3 (WPT's css-overscroll-behavior/parsing/
    // overscroll-behavior-valid and -invalid)
    for (const [name, bad] of [
      ['overscroll-behavior', 'normal'],
      ['overscroll-behavior', '0'],
      ['overscroll-behavior', 'contain contain contain'],
      ['overscroll-behavior', 'contain junk'],
      ['overscroll-behavior-x', 'contain contain'],
      ['overscroll-behavior-inline', 'normal'],
      ['overscroll-behavior-block', 'none none'],
    ]) {
      assert.equal(specifiedValue(name, bad), null, `${name}: ${bad}`);
    }
    for (const name of [
      'overscroll-behavior-x',
      'overscroll-behavior-y',
      'overscroll-behavior-inline',
      'overscroll-behavior-block',
    ]) {
      assert.equal(specifiedValue(name, 'Chain'), 'chain', name);
    }
    assert.equal(specifiedValue('overscroll-behavior', 'none NONE'), 'none');
    assert.equal(
      specifiedValue('overscroll-behavior', 'chain auto'),
      'chain auto',
    );
    assert.deepEqual(expandShorthand('overscroll-behavior', 'contain'), [
      ['overscroll-behavior-x', 'contain'],
      ['overscroll-behavior-y', 'contain'],
    ]);
    assert.deepEqual(expandShorthand('overscroll-behavior', 'none auto'), [
      ['overscroll-behavior-x', 'none'],
      ['overscroll-behavior-y', 'auto'],
    ]);
    const read = (x: string | null, y: string | null) =>
      composeShorthand('overscroll-behavior', (name) =>
        name === 'overscroll-behavior-x'
          ? x
          : name === 'overscroll-behavior-y'
            ? y
            : null,
      );
    assert.equal(read('auto', 'auto'), 'auto');
    assert.equal(read('contain', 'none'), 'contain none');
    assert.equal(read('contain', null), '');
  },
);

test("overscroll-behavior's logical longhands are an axis each by the writing mode, and its shorthand computes as few as say it", async () => {
  // WPT's css-overscroll-behavior/overscroll-behavior-logical, inheritance
  // and parsing/overscroll-behavior-computed: the inline axis is across in
  // a horizontal flow, whatever its direction, and down in a vertical one
  const logical =
    'overscroll-behavior-block: contain; overscroll-behavior-inline: none';
  const page = await scriptedPage(
    `<div id="h" style="${logical}"><p id="c"></p></div>
    <div id="v" style="${logical}; writing-mode: vertical-rl"></div>
    <div id="r" style="${logical}; direction: rtl"></div>
    <div id="s" style="overscroll-behavior: chain contain"></div>
    <div id="t" style="overscroll-behavior: none; overscroll-behavior: inherit"></div>
    <script>
    var read = (id) => {
      var s = getComputedStyle(document.getElementById(id));
      return [s.overscrollBehaviorX, s.overscrollBehaviorY,
        s.overscrollBehaviorInline, s.overscrollBehaviorBlock,
        s.overscrollBehavior];
    };
    var c = getComputedStyle(document.getElementById('c'));
    console.log('out ' + JSON.stringify([
      read('h'), read('v'), read('r'), read('s'), read('t'),
      c.overscrollBehaviorBlock,
    ]));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    ['none', 'contain', 'none', 'contain', 'none contain'],
    ['contain', 'none', 'none', 'contain', 'contain none'],
    ['none', 'contain', 'none', 'contain', 'none contain'],
    ['chain', 'contain', 'chain', 'contain', 'chain contain'],
    ['auto', 'auto', 'auto', 'auto', 'auto'],
    'auto',
  ]);
});

test("css-text's properties compute as their grammars and their writing modes say", async () => {
  const page = await scriptedPage(
    `<div id="a" style="text-emphasis: open; line-break: anywhere; text-wrap: nowrap stable; accent-color: black"></div>
    <div id="b" style="writing-mode: vertical-lr; text-emphasis-style: filled; text-emphasis-color: red"></div>
    <script>
    var a = getComputedStyle(document.getElementById('a'));
    var b = getComputedStyle(document.getElementById('b'));
    console.log('out ' + JSON.stringify([
      a.textEmphasisStyle, a.lineBreak, a.textWrapMode, a.textWrapStyle,
      a.textWrap, b.textEmphasisStyle, b.textEmphasis,
      // a colour reads as one (WPT's media-pseudo-classes-in-has)
      b.textEmphasisColor, a.accentColor, b.accentColor,
    ]));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    'open circle',
    'anywhere',
    'nowrap',
    'stable',
    'nowrap stable',
    'sesame',
    'sesame rgb(255, 0, 0)',
    'rgb(255, 0, 0)',
    'rgb(0, 0, 0)',
    'auto',
  ]);
});

test('baseline-shift runs as a length, and adds onto the one under it', async () => {
  // CSS Inline 3, 4.4, and WPT's baseline-shift-composition: an animation
  // that adds sums its lengths with the element's own, and one that
  // replaces runs from the sum to its own value
  const page = await scriptedPage(
    `<div id="a" style="baseline-shift: 50px"></div><script>
    var a = document.getElementById('a');
    var out = [];
    [[{ baselineShift: '100px', composite: 'add' },
      { baselineShift: '200px', composite: 'add' }],
     [{ baselineShift: '100px', composite: 'add' },
      { baselineShift: '200px', composite: 'replace' }],
     [{ baselineShift: 'sub' }, { baselineShift: '10px' }]].forEach(
      function (frames) {
        var anim = a.animate(frames, { duration: 1000, fill: 'both' });
        anim.pause();
        [0, 0.5, 1].forEach(function (at) {
          anim.currentTime = 1000 * at;
          out.push(getComputedStyle(a).baselineShift);
        });
        anim.cancel();
      });
    console.log('out ' + JSON.stringify(out));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    ...['150px', '200px', '250px'],
    ...['150px', '175px', '200px'],
    // a keyword goes over half way
    ...['sub', '10px', '10px'],
  ]);
});

test('a transition named for a property that only goes over whole holds it to the half under allow-discrete, and starts none without', async () => {
  // CSS Transitions 2, 3.1 (WPT's css-fonts/discrete-no-interpolation,
  // css-color-adjust/animation/forced-color-adjust-no-interpolation): named,
  // it went over at once, where `all` ran it
  const cases = [
    ['font-synthesis-weight', 'auto', 'none'],
    ['forced-color-adjust', 'auto', 'none'],
    ['font-optical-sizing', 'auto', 'none'],
    ['font-variant-alternates', 'normal', 'historical-forms'],
    ['font-variant-east-asian', 'normal', 'full-width'],
    ['mix-blend-mode', 'normal', 'multiply'],
  ];
  const page = await scriptedPage(
    `<div id="t"></div><script>
      var t = document.getElementById('t');
      var read = function (name) { return getComputedStyle(t).getPropertyValue(name); };
      var out = ${JSON.stringify(cases)}.map(function (c) {
        var got = [c[0]];
        ['allow-discrete', 'normal'].forEach(function (behavior) {
          t.style.cssText = c[0] + ':' + c[1];
          read(c[0]);
          t.style.transition = c[0] + ' 1s linear ' + behavior;
          t.style.setProperty(c[0], c[2]);
          read(c[0]);
          var a = t.getAnimations()[0];
          if (!a) return got.push('none');
          a.pause();
          a.currentTime = 400;
          got.push(a.transitionProperty, read(c[0]));
          a.currentTime = 600;
          got.push(read(c[0]));
          a.cancel();
        });
        t.style.cssText = '';
        var anim = t.animate([[c[0], c[1]], [c[0], c[2]]].map(function (f) {
          var o = {};
          o[f[0].replace(/-(.)/g, function (_, l) { return l.toUpperCase(); })] = f[1];
          return o;
        }), 1000);
        anim.pause();
        anim.currentTime = 600;
        got.push(read(c[0]));
        anim.cancel();
        return got;
      });
      console.log('out ' + JSON.stringify(out));
    </script>`,
  );
  assert.deepEqual(
    JSON.parse(await page.until('out')),
    cases.map(([name, from, to]) => [name, name, from, to, 'none', to]),
  );
  page.result.unmount();
});

test('font-palette takes a palette-mix(), written short and computed', async () => {
  // WPT's css-fonts/parsing/palette-mix-valid, -invalid and -computed
  const cases: [string, string, string][] = [
    [
      'palette-mix(in oklab, 30% light, dark)',
      'palette-mix(light 30%, dark 70%)',
      '',
    ],
    [
      'palette-mix(in xyz, light 50%, dark 50%)',
      'palette-mix(in xyz-d65, light, dark)',
      '',
    ],
    [
      'PALETTE-MIX(in LCH shorter hue, Light, --Foo 10%)',
      'palette-mix(in lch, light 90%, --Foo 10%)',
      '',
    ],
    [
      'palette-mix(in hsl longer hue, palette-mix(light 30%, normal) 20%, dark)',
      'palette-mix(in hsl longer hue, palette-mix(light 30%, normal 70%) 20%, dark 80%)',
      '',
    ],
    ['palette-mix(in srgb, dark 100%)', 'palette-mix(in srgb, dark)', ''],
    ['palette-mix(in srgb, dark 50%)', 'palette-mix(in srgb, dark 50%)', ''],
    [
      'palette-mix(in srgb, dark 50%, light, --foo)',
      'palette-mix(in srgb, dark 50%, light 25%, --foo 25%)',
      '',
    ],
    [
      'palette-mix(in srgb, light calc(50%), dark)',
      'palette-mix(in srgb, light calc(50%), dark)',
      'palette-mix(in srgb, light, dark)',
    ],
    [
      'palette-mix(light calc(sign(1rem - 1px) * 10%), dark 40%)',
      'palette-mix(light calc(10% * sign(-1px + 1rem)), dark 40%)',
      'palette-mix(light 10%, dark 40%)',
    ],
    ['palette-mix(in oklab dark, light)', '', 'normal'],
    ['palette-mix(in oklch shorter, dark, light)', '', 'normal'],
    ['palette-mix(in srgb longer hue, dark, light)', '', 'normal'],
    ['palette-mix(dark 150%, light)', '', 'normal'],
    ['palette-mix(dark -10%)', '', 'normal'],
    ['palette-mix(dark 60%, , light 40%)', '', 'normal'],
    ['palette-mix(dark 60% light 40%)', '', 'normal'],
    ['palette-mix(inherit, light)', '', 'normal'],
  ];
  const page = await scriptedPage(
    `<div id="t"></div><script>
      var t = document.getElementById('t');
      console.log('out ' + JSON.stringify(${JSON.stringify(cases)}.map(function (c) {
        t.style.fontPalette = '';
        t.style.fontPalette = c[0];
        return [c[0], t.style.fontPalette, getComputedStyle(t).fontPalette];
      })));
    </script>`,
  );
  assert.deepEqual(
    JSON.parse(await page.until('out')),
    cases.map(([value, kept, computed]) => [value, kept, computed || kept]),
  );
  page.result.unmount();
});

test('font-palette runs as a mix of its two ends, and adds nothing', async () => {
  // WPT's css-fonts/animations/font-palette-interpolation
  const page = await scriptedPage(
    `<div id="p" style="font-palette: dark"><div id="t"></div></div><script>
      var t = document.getElementById('t');
      var run = function (from, to, at, composite) {
        var a = t.animate({ fontPalette: [from, to] },
          { duration: 1000, composite: composite || 'replace' });
        a.pause();
        a.currentTime = at;
        var text = getComputedStyle(t).fontPalette;
        a.cancel();
        return text;
      };
      console.log('out ' + JSON.stringify([
        run('light', 'dark', 0), run('light', 'dark', 300),
        run('light', 'dark', 500), run('normal', 'inherit', 600),
        run('--a', 'palette-mix(in srgb, dark 30%, --b)', 400),
        run('light', 'light', 300), run('light', 'normal', 500, 'add')]));
    </script>`,
  );
  assert.deepEqual(JSON.parse(await page.until('out')), [
    'light',
    'palette-mix(light 70%, dark 30%)',
    'palette-mix(light, dark)',
    'palette-mix(normal 40%, dark 60%)',
    'palette-mix(--a 60%, palette-mix(in srgb, dark 30%, --b 70%) 40%)',
    'light',
    'palette-mix(light, normal)',
  ]);
  page.result.unmount();
});

test("dynamic-range-limit runs as a mix of its two ends' shares of each keyword", async () => {
  // CSS Color HDR 1, 5.1: each keyword's share runs, and what it comes to
  // reads as a keyword with all of it or a mix of those with any (WPT's
  // css-color-hdr/interpolation)
  const page = await scriptedPage(
    `<div id="a"></div><script>
    var a = document.getElementById('a');
    var out = [];
    [['no-limit', 'standard'],
     ['dynamic-range-limit-mix(constrained 90%, standard 10%)',
      'dynamic-range-limit-mix(no-limit 10%, standard 90%)']].forEach(function (pair) {
      var anim = a.animate({ dynamicRangeLimit: pair }, { duration: 1000, fill: 'both' });
      anim.pause();
      [0, 0.25, 0.5].forEach(function (at) {
        anim.currentTime = 1000 * at;
        out.push(getComputedStyle(a).dynamicRangeLimit);
      });
      anim.cancel();
    });
    console.log('out ' + JSON.stringify(out));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    'no-limit',
    'dynamic-range-limit-mix(standard 25%, no-limit 75%)',
    'dynamic-range-limit-mix(standard 50%, no-limit 50%)',
    'dynamic-range-limit-mix(standard 10%, constrained 90%)',
    'dynamic-range-limit-mix(standard 30%, constrained 67.5%, no-limit 2.5%)',
    'dynamic-range-limit-mix(standard 50%, constrained 45%, no-limit 5%)',
  ]);
});

test('hyphenate-limit-chars runs each count as an integer, auto kept', async () => {
  // CSS Text 4, 6.3, and WPT's hyphenate-limit-chars-interpolation: each
  // count rounded as integers run, and `auto` where that leaves one under
  // 1, which no count is; a second left
  // out is `auto` and a third the second, and a third the same as the
  // second is left out of what it reads
  const page = await scriptedPage(
    `<div id="a"></div><script>
    var a = document.getElementById('a');
    var out = [];
    [['5 1 2', '17 5 10'], ['auto 1 2', 'auto 5 10'], ['5', '17'],
     ['5', 'auto']].forEach(function (pair) {
      var anim = a.animate({ hyphenateLimitChars: pair },
        { duration: 1000, fill: 'both' });
      anim.pause();
      [0, 0.25, 0.5, 0.75, 1].forEach(function (at) {
        anim.currentTime = 1000 * at;
        out.push(getComputedStyle(a).hyphenateLimitChars);
      });
      anim.cancel();
    });
    console.log('out ' + JSON.stringify(out));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    ...['5 1 2', '8 2 4', '11 3 6', '14 4 8', '17 5 10'],
    ...['auto 1 2', 'auto 2 4', 'auto 3 6', 'auto 4 8', 'auto 5 10'],
    ...['5 auto', '8 auto', '11 auto', '14 auto', '17 auto'],
    // a number does not run to `auto`, and goes over half way
    ...['5', '5', 'auto', 'auto', 'auto'],
  ]);
  // and past the ends, as an easing that overshoots takes them
  const mix = (a: string, b: string, q: number) =>
    mixPassive(
      { 'hyphenate-limit-chars': a },
      { 'hyphenate-limit-chars': b },
      q,
    )?.['hyphenate-limit-chars'];
  assert.equal(mix('5 1 2', '17 5 10', -0.5), 'auto');
  assert.equal(mix('5 1 2', '17 5 10', -0.25), 'auto');
  assert.equal(mix('5 1 2', '17 5 10', 1.5), '23 7 14');
  assert.equal(mix('auto 1 2', 'auto 5 10', -0.25), 'auto');
  assert.equal(mix('5', '17', -0.5), 'auto');
  // `hyphenate-limit-lines` is one count, held to none
  const lines = (a: string, b: string, q: number) =>
    mixPassive(
      { 'hyphenate-limit-lines': a },
      { 'hyphenate-limit-lines': b },
      q,
    )?.['hyphenate-limit-lines'];
  assert.equal(lines('10', '20', 0.3), '13');
  assert.equal(lines('10', '0', 1.5), '0');
  assert.equal(lines('no-limit', '4', 0.3), undefined);
});

test('the offset properties compute to their lengths and percentages, and their angle in degrees', async () => {
  // WPT's css/motion/parsing/offset-*-computed: a position's keywords are
  // percentages, an edge's offset from the far side 100% less it, an `em`
  // a length, and `reverse` half a turn after `auto`
  const page = await scriptedPage(
    `<div id="a" style="font-size: 40px"></div><script>
    var a = document.getElementById('a');
    var read = function (name, value) {
      a.style.setProperty(name, value);
      return getComputedStyle(a).getPropertyValue(name);
    };
    console.log('out ' + JSON.stringify([
      read('offset-position', 'left bottom'),
      read('offset-position', 'right 10% bottom 5em'),
      read('offset-position', 'top 10px right -20%'),
      read('offset-position', 'calc(5em + 20%) center'),
      read('offset-anchor', 'right 4em'),
      read('offset-anchor', 'auto'),
      read('offset-distance', 'calc(10px - 0.5em)'),
      read('offset-distance', 'calc(40% - 30px)'),
      read('offset-rotate', 'reverse'),
      read('offset-rotate', 'reverse -50grad'),
      read('offset-rotate', 'calc(90deg - 0.5turn - 300grad + 0rad)'),
      read('offset-rotate', 'auto'),
      read('offset-path', 'ray(0.25turn at center top)'),
    ]));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    '0% 100%',
    '90% calc(100% - 200px)',
    '120% 10px',
    'calc(20% + 200px) 50%',
    '100% 160px',
    'auto',
    '-10px',
    'calc(40% - 30px)',
    'auto 180deg',
    'auto 135deg',
    '-360deg',
    'auto',
    'ray(90deg at 50% 0%)',
  ]);
});

test('offset-path computes a basic shape as shape-outside computes one, its box after it where it is not the border box', async () => {
  // WPT's offset-path-computed and offset-path-shape-computed: lengths in
  // pixels, a centre as a position from the corner where one was said,
  // `rect()` and `xywh()` as the `inset()` they come to
  const page = await scriptedPage(
    `<style>html { font-size: 16px }</style>
    <div id="a"></div><script>
    var a = document.getElementById('a');
    var read = function (value) {
      a.style.offsetPath = value;
      return getComputedStyle(a).offsetPath;
    };
    console.log('out ' + JSON.stringify([
      read('inset(0px 1px 2% 3em)'),
      read('circle()'),
      read('circle(4% at top right)'),
      read('ellipse(closest-side closest-side at 10% 20%) padding-box'),
      read('xywh(0 1% 2px 3em round 0 1px)'),
      read('rect(0px 1% auto 3em)'),
      read('polygon(1px 2px, 3em 4%)'),
      read('shape(from 1em 50px, line to 10rem 10%)'),
      read('ray(45deg)'),
    ]));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    'inset(0px 1px 2% 48px)',
    'circle()',
    'circle(4% at 100% 0%)',
    'ellipse(at 10% 20%) padding-box',
    'inset(1% calc(100% - 2px) calc(99% - 48px) 0px round 0px 1px)',
    'inset(0px 99% 0% 48px)',
    'polygon(1px 2px, 48px 4%)',
    'shape(from 16px 50px, line to 160px 10%)',
    'ray(45deg)',
  ]);
});

nodeTest(
  'offset sets its five longhands, and reads back from them as short as it goes',
  () => {
    // CSS Motion Path 1, 4: a position, then a path, then a distance and a
    // rotation in either order, each in one piece and only after a path,
    // then an anchor after a slash
    const cases: [string, string | null][] = [
      ['100px none auto 90deg', '100px center none auto 90deg'],
      ['top right / top left', 'right top / left top'],
      ['normal none reverse', 'none reverse'],
      ['auto', 'auto'],
      ['none 30deg reverse', 'none reverse 30deg'],
      ['none calc(20% + 10px) auto', 'none calc(20% + 10px)'],
      ['path("M 0 0 H 1") auto 0rad', 'path("M 0 0 H 1")'],
      ['path("M 0 0 H 1") 100px 0deg', 'path("M 0 0 H 1") 100px 0deg'],
      ['ray(sides 0deg) 50% 90deg auto', 'ray(0deg sides) 50% auto 90deg'],
      ['30deg', null],
      ['auto 30deg 90px', null],
      ['none /', null],
      ['/ left top', null],
      ['none / 10px 20px 30deg', null],
      ["path('m 0 0 h 100') 100px 0", null],
      ["path('m 0 0 h 100') reverse 100px 30deg", null],
      ["path('m 0 0 h 100') auto reverse", null],
    ];
    for (const [value, expected] of cases) {
      assert.equal(specifiedValue('offset', value), expected, value);
    }
    assert.deepEqual(
      expandShorthand(
        'offset',
        'left bottom ray(0rad closest-corner) 10px auto 30deg / right bottom',
      ),
      [
        ['offset-position', 'left bottom'],
        ['offset-path', 'ray(0rad closest-corner)'],
        ['offset-distance', '10px'],
        ['offset-rotate', 'auto 30deg'],
        ['offset-anchor', 'right bottom'],
      ],
    );
  },
);

nodeTest(
  'whatever offset takes, its longhands take, and they read back as it does',
  () => {
    // generated values: each part said or not, in the shorthand's order, a
    // rotation's two parts in either order and a distance on either side
    const random = mulberry32(0x0ff5e7);
    const pick = <T>(xs: readonly T[]): T =>
      xs[Math.floor(random() * xs.length)];
    const positions = [
      '',
      'normal',
      'auto',
      'left',
      'top right',
      '10px 20%',
      'center center',
      'right 10% bottom 2em',
      'calc(10% + 2px) top',
    ];
    const paths = [
      '',
      'none',
      'path("M 0 0 H 10")',
      'ray(45deg)',
      'ray(farthest-side 1turn contain)',
      'circle(10px)',
      'inset(5%) fill-box',
      'border-box',
    ];
    const distances = ['', '0px', '0', '25%', '-3px', 'calc(10% - 1em)'];
    const rotates = [
      '',
      'auto',
      'reverse',
      '30deg',
      'auto 0deg',
      '1rad reverse',
      'auto -0.5turn',
    ];
    const anchors = ['', 'auto', 'left top', 'bottom', '1px 2px'];
    let taken = 0;
    for (let n = 0; n < 3000; n += 1) {
      const rest =
        random() < 0.5
          ? [pick(distances), pick(rotates)]
          : [pick(rotates), pick(distances)];
      const anchor = pick(anchors);
      const value = [
        pick(positions),
        pick(paths),
        ...rest,
        anchor && `/ ${anchor}`,
      ]
        .filter(Boolean)
        .join(' ');
      const said = specifiedValue('offset', value);
      if (!said) continue;
      taken += 1;
      const longhands = expandShorthand('offset', said)!;
      const of = new Map(longhands);
      for (const [part, v] of longhands) {
        assert.equal(specifiedValue(part, v), v, `${value}: ${part}`);
      }
      assert.equal(
        composeShorthand('offset', (part) => of.get(part) ?? null),
        said,
        value,
      );
      assert.equal(specifiedValue('offset', said), said, value);
      assert.deepEqual(expandShorthand('offset', said), longhands, value);
    }
    assert.ok(taken > 500, `${taken} values taken`);
  },
);

test('offset in a sheet sets the longhands a box is placed by, and inherit sets each', async () => {
  const page = await scriptedPage(
    `<style>
      #a { offset: path('M 0 0 H 100') 25% reverse / right bottom }
      #b { offset: 10px 20px }
      #p { offset: ray(90deg) 30px 45deg }
      #c { offset: inherit }
    </style>
    <div id="a"></div><div id="b"></div><div id="p"><div id="c"></div></div>
    <script>
    var read = function (id) {
      var s = getComputedStyle(document.getElementById(id));
      return [s.offsetPosition, s.offsetPath, s.offsetDistance, s.offsetRotate, s.offsetAnchor];
    };
    console.log('out ' + JSON.stringify([read('a'), read('b'), read('c')]));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    ['normal', 'path("M 0 0 H 100")', '25%', 'auto 180deg', '100% 100%'],
    ['10px 20px', 'none', '0px', 'auto', 'auto'],
    ['normal', 'ray(90deg)', '30px', '45deg', 'auto'],
  ]);
});

test('text-fit computes without consistent, nothing after none and a calculation as its percentage, and inherits', async () => {
  // Chrome 158's answers
  const page = await scriptedPage(
    `<div id="a"><p id="b"></p></div><script>
    var a = document.getElementById('a'), b = document.getElementById('b');
    var out = [];
    ['grow consistent', 'none per-line', 'grow calc(100% + 50%)',
     'shrink per-line-all 60%'].forEach(function (v) {
      a.style.textFit = v;
      out.push(a.style.textFit, getComputedStyle(a).textFit,
        getComputedStyle(b).textFit);
    });
    console.log('out ' + JSON.stringify(out));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    'grow consistent',
    'grow',
    'grow',
    'none per-line',
    'none',
    'none',
    'grow calc(150%)',
    'grow 150%',
    'grow 150%',
    'shrink per-line-all 60%',
    'shrink per-line-all 60%',
    'shrink per-line-all 60%',
  ]);
});

test('dynamic-range-limit computes a mix to its shares, a keyword where one has them all, and inherits', async () => {
  // WPT's css-color-hdr answers
  const page = await scriptedPage(
    `<div id="a"><p id="b"></p></div><script>
    var a = document.getElementById('a'), b = document.getElementById('b');
    var out = [getComputedStyle(a).dynamicRangeLimit];
    ['standard',
     'dynamic-range-limit-mix(no-limit 80%, standard 60%, constrained 60%)',
     'dynamic-range-limit-mix(no-limit 100%, standard 0%)',
     'dynamic-range-limit-mix(dynamic-range-limit-mix(standard 10%, no-limit 30%) 20%, standard 80%)',
     'dynamic-range-limit-mix(no-limit 0%, standard 0%)'].forEach(function (v) {
      a.style.dynamicRangeLimit = '';
      a.style.dynamicRangeLimit = v;
      out.push(a.style.dynamicRangeLimit, getComputedStyle(b).dynamicRangeLimit);
    });
    console.log('out ' + JSON.stringify(out));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    'no-limit',
    'standard',
    'standard',
    'dynamic-range-limit-mix(no-limit 80%, standard 60%, constrained 60%)',
    'dynamic-range-limit-mix(standard 30%, constrained 30%, no-limit 40%)',
    'dynamic-range-limit-mix(no-limit 100%, standard 0%)',
    'no-limit',
    'dynamic-range-limit-mix(dynamic-range-limit-mix(standard 10%, no-limit 30%) 20%, standard 80%)',
    'dynamic-range-limit-mix(standard 85%, no-limit 15%)',
    '',
    'no-limit',
  ]);
});

test('text-size-adjust takes a calculation, computes none to 100%, and runs as a percentage', async () => {
  // CSS Mobile Text Size Adjustment 1 (WPT's css-size-adjust)
  const page = await scriptedPage(
    `<div id="a"></div><script>
    var a = document.getElementById('a'), out = [];
    ['none', 'calc(10% + 5%)', '80%', '-5%', '3px'].forEach(function (v) {
      a.style.textSizeAdjust = '';
      a.style.textSizeAdjust = v;
      out.push(a.style.textSizeAdjust + '|' + getComputedStyle(a).textSizeAdjust);
    });
    a.style.textSizeAdjust = '';
    [['60%', '50%', 0.3], ['10%', '0%', 1.5], ['auto', '70%', 0.3]].forEach(function (c) {
      var anim = a.animate({ textSizeAdjust: [c[0], c[1]] }, { duration: 1000, fill: 'both', easing: c[2] > 1 ? 'cubic-bezier(0, 1.5, 1, 1.5)' : 'linear' });
      anim.pause();
      anim.currentTime = c[2] > 1 ? 500 : 1000 * c[2];
      out.push(getComputedStyle(a).textSizeAdjust);
      anim.cancel();
    });
    console.log('out ' + JSON.stringify(out));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    'none|100%',
    'calc(15%)|15%',
    '80%|80%',
    '|auto',
    '|auto',
    '57%',
    '0%',
    'auto',
  ]);
});
