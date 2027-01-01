// What `getComputedStyle` answers for the longhands a style holds and a page
// seldom reads, which `computed.ts` composes as they are read: a filter, an
// origin against the box, grid lines, tracks and areas, counters, quotes,
// the font's features and variants, and the keywords `appearance`,
// `touch-action` and `scrollbar-color` keep beside what they draw by. Each
// answer is Chrome's.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const STYLE = [
  'width: 100px',
  'height: 40px',
  'filter: blur(2px) brightness(50%) drop-shadow(red 1px 2px 3px) hue-rotate(1turn)',
  'backdrop-filter: grayscale(25%)',
  'transform-origin: 10% 3px',
  'counter-reset: a 2 b',
  "quotes: '«' '»'",
  'grid-row-start: span 2 x',
  'grid-auto-rows: minmax(10px, 1fr)',
  "grid-template-areas: 'a a .' 'b c c'",
  'touch-action: pan-y pan-left',
  'appearance: button',
  'scrollbar-color: red blue',
  "font-feature-settings: 'liga' 5, 'kern', 'dlig', 'liga' 0",
  'font-variant-numeric: tabular-nums oldstyle-nums',
  'font-kerning: none',
  'overflow-wrap: anywhere',
  'white-space: pre-line',
  'row-gap: 4px',
].join(';');

test('the longhands a page seldom reads compute as Chrome writes them', async () => {
  const page = await scriptedPage(
    `<div id="e" style="${STYLE}"></div><script>
      var cs = getComputedStyle(document.getElementById('e'));
      console.log('out ' + JSON.stringify([
        'filter', 'backdropFilter', 'transformOrigin', 'perspectiveOrigin',
        'counterReset', 'counterIncrement', 'quotes', 'gridRowStart',
        'gridAutoRows', 'gridTemplateAreas', 'touchAction', 'appearance',
        'scrollbarColor', 'fontFeatureSettings', 'fontVariantNumeric',
        'fontVariantCaps', 'fontKerning', 'overflowWrap', 'whiteSpaceCollapse',
        'gridRowGap', 'pageBreakInside',
      ].map(function (k) { return cs[k]; })));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    'blur(2px) brightness(0.5) drop-shadow(rgb(255, 0, 0) 1px 2px 3px) hue-rotate(360deg)',
    'grayscale(0.25)',
    '10px 3px',
    '50px 20px',
    'a 2 b 0',
    'none',
    '"«" "»"',
    'span 2 x',
    'minmax(10px, 1fr)',
    '"a a ." "b c c"',
    'pan-left pan-y',
    'button',
    'rgb(255, 0, 0) rgb(0, 0, 255)',
    '"dlig", "kern", "liga" 0',
    'oldstyle-nums tabular-nums',
    'normal',
    'none',
    'anywhere',
    'preserve-breaks',
    '4px',
    'auto',
  ]);
});

test('a computed style is read only, and an element in no document reads empty strings', async () => {
  const page = await scriptedPage(
    `<div id="e"></div><script>
      var cs = getComputedStyle(document.getElementById('e'));
      var threw = [];
      try { cs.setProperty('color', 'red'); } catch (x) { threw.push(x.name); }
      try { cs.removeProperty('color'); } catch (x) { threw.push(x.name); }
      var gone = getComputedStyle(document.createElement('div'));
      console.log('out ' + JSON.stringify([threw, gone.color, gone.mask, gone.noSuchProperty === undefined]));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    ['NoModificationAllowedError', 'NoModificationAllowedError'],
    '',
    '',
    true,
  ]);
});

test("a mask layer's longhands are read back, each a value a layer", async () => {
  // CSS Masking 1, 7: as Chrome writes them, a size with its height
  const page = await scriptedPage(
    `<div id="m" style="mask: no-repeat 10px 20px / 30px luminance, linear-gradient(red, blue) subtract"></div><script>
      var cs = getComputedStyle(document.getElementById('m'));
      console.log('out ' + JSON.stringify([
        'maskRepeat', 'maskSize', 'maskPosition', 'maskComposite', 'maskMode',
        'maskImage',
      ].map(function (k) { return cs[k]; })));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    'no-repeat, repeat',
    '30px auto, auto',
    '10px 20px, 0% 0%',
    'add, subtract',
    'luminance, match-source',
    'none, linear-gradient(rgb(255, 0, 0), rgb(0, 0, 255))',
  ]);
});

test("a mask's boxes are read by their names, and the mask shorthand as Chrome writes it", async () => {
  // CSS Masking 1, 7.5, 7.6 and 7.10: an SVG box and `no-clip` were taken
  // for the HTML box they paint as, `no-clip` for the border box, and the
  // shorthand read '' (WPT parsing/mask-computed)
  const page = await scriptedPage(
    `<div id="a" style="mask: intersect no-clip space round 1px 2px / contain view-box, stroke-box linear-gradient(red, blue) luminance"></div>
    <div id="b" style="mask: border-box border-box"></div>
    <div id="c" style="mask: border-box content-box"></div>
    <div id="d" style="mask: no-clip content-box"></div>
    <div id="e" style="mask-origin: fill-box; mask-clip: no-clip"></div>
    <div id="f" style="mask: url(https://example.com/) 0 0 / contain"></div>
    <script>
      var read = function (id, k) { return getComputedStyle(document.getElementById(id))[k]; };
      console.log('out ' + JSON.stringify([
        read('a', 'mask'), read('a', 'maskClip'), read('a', 'maskOrigin'),
        read('b', 'mask'), read('c', 'mask'), read('d', 'mask'),
        read('e', 'maskOrigin'), read('e', 'maskClip'), read('e', 'mask'),
        read('f', 'mask'),
      ]));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    '1px 2px / contain space round view-box no-clip intersect, ' +
      'linear-gradient(rgb(255, 0, 0), rgb(0, 0, 255)) stroke-box luminance',
    'no-clip, stroke-box',
    'view-box, stroke-box',
    'none',
    'border-box content-box',
    'content-box no-clip',
    'fill-box',
    'no-clip',
    'fill-box no-clip',
    'url("https://example.com/") 0% 0% / contain',
  ]);
});

test('float computes to none on an absolute or a fixed box, with no box as well', async () => {
  // CSS 2.1 9.7; WPT's CSS2/floats/computed-float-position-absolute
  const page = await scriptedPage(
    '<style>.t{float:left}</style>' +
      '<div class="t" id="a" style="position:absolute;display:none"></div>' +
      '<div class="t" id="b" style="position:fixed;display:contents"></div>' +
      '<div class="t" id="c" style="position:relative"></div><script>' +
      "console.log('out ' + JSON.stringify(['a', 'b', 'c'].map(function (id) {" +
      ' return getComputedStyle(document.getElementById(id)).float; })));' +
      '</script>',
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, ['none', 'none', 'left']);
});

test('aspect-ratio computes to both its numbers, a lone one over 1', async () => {
  // CSS Sizing 4, 7.1: a ratio of nothing is kept as written, though it
  // lays out as none; a calculation is its number
  const values = [
    'auto',
    '1.3',
    '16/9',
    '0 / 9',
    'auto 1',
    '0 auto',
    'sign(1rem - 1px) / sign(1rem - 1px)',
    'inherit',
  ];
  const page = await scriptedPage(
    `<div id="p" style="aspect-ratio: 2 / 3">${values
      .map((v, i) => `<div id="e${i}" style="aspect-ratio: ${v}"></div>`)
      .join('')}</div><script>
      var out = [];
      for (var i = 0; i < ${values.length}; i++)
        out.push(getComputedStyle(document.getElementById('e' + i)).aspectRatio);
      console.log('out ' + JSON.stringify(out));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    'auto',
    '1.3 / 1',
    '16 / 9',
    '0 / 9',
    'auto 1 / 1',
    'auto 0 / 1',
    '1 / 1',
    '2 / 3',
  ]);
});

test('aspect-ratio is kept by el.style as both its numbers, auto first', async () => {
  const values = ['16', '16 /9', '16 auto', 'calc(1) / 2', '-1', 'auto auto'];
  const page = await scriptedPage(
    `<div id="e"></div><script>
      var e = document.getElementById('e');
      console.log('out ' + JSON.stringify(${JSON.stringify(values)}.map(function (v) {
        e.style.aspectRatio = '';
        e.style.aspectRatio = v;
        return e.style.aspectRatio;
      })));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    '16 / 1',
    '16 / 9',
    'auto 16 / 1',
    'calc(1) / 2',
    '',
    '',
  ]);
});

test('a -webkit-inline-box that clamps its lines reads as the inline block it is', async () => {
  // as a `-webkit-box` reads as `flow-root` there (CSS Overflow 4, 5.1.1;
  // WPT's css-overflow/parsing/webkit-box-computed), and a floated one as
  // the block kind of what it is
  const cases: [string, string][] = [
    ['', '-webkit-inline-box'],
    ['-webkit-box-orient:vertical', '-webkit-inline-box'],
    ['-webkit-line-clamp:3', '-webkit-inline-box'],
    [
      '-webkit-box-orient:vertical;-webkit-line-clamp:none',
      '-webkit-inline-box',
    ],
    ['-webkit-box-orient:vertical;-webkit-line-clamp:3', 'inline-block'],
    ['-webkit-box-orient:vertical;line-clamp:2', 'inline-block'],
    ['float:left', '-webkit-box'],
    ['-webkit-box-orient:vertical;-webkit-line-clamp:3;float:left', 'block'],
  ];
  const page = await scriptedPage(
    cases
      .map(
        ([css]) =>
          `<div class="t" style="display:-webkit-inline-box;${css}">x</div>`,
      )
      .join('') +
      `<script>
      console.log('out ' + JSON.stringify([...document.querySelectorAll('.t')].map(function (el) {
        return getComputedStyle(el).display;
      })));
    </script>`,
  );
  const out = JSON.parse(await page.until('out')) as string[];
  page.result.unmount();
  assert.deepEqual(
    cases.map(([css], i) => [css, out[i]]),
    cases,
  );
});

test('overflow-clip-margin computes to its box first and its length, each left out where it says nothing', async () => {
  // CSS Overflow 4, 3.2, as Chromium writes it: the padding box is left
  // out, and a length of nothing beside another box. `getComputedStyle`
  // answered '' (WPT's css-overflow/parsing/overflow-clip-margin-computed)
  const page = await scriptedPage(
    `<div id="a" style="overflow-clip-margin: 10px content-box"></div>
    <div id="b" style="overflow-clip-margin: padding-box"></div>
    <div id="c" style="overflow-clip-margin: border-box 0px"></div>
    <div id="d" style="overflow-clip-margin: calc(0.5em + 100px);font-size:16px"></div>
    <div id="e"></div><script>
      console.log('out ' + JSON.stringify(['a', 'b', 'c', 'd', 'e'].map(function (id) {
        return getComputedStyle(document.getElementById(id)).overflowClipMargin;
      })));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    'content-box 10px',
    '0px',
    'border-box',
    '108px',
    '0px',
  ]);
});

test('contain-intrinsic-size computes, logical halves and shorthand too, and el.style keeps one half where two are the same', async () => {
  // `getComputedStyle` answered '' for all of them (WPT's
  // css-sizing/contain-intrinsic-size/parsing/contain-intrinsic-size-computed
  // and -valid)
  const page = await scriptedPage(
    `<div id="e" style="contain-intrinsic-size: auto 1px 2em;font-size:10px"></div>
    <div id="v" style="writing-mode:vertical-rl;contain-intrinsic-width:none;contain-intrinsic-height:auto none"></div><script>
      var e = getComputedStyle(document.getElementById('e'));
      var v = getComputedStyle(document.getElementById('v'));
      var s = document.createElement('div').style;
      var kept = ['5px 5px', 'none none', 'auto 1px auto 1px', 'auto 1px 1px', '-1px -1px'].map(function (x) {
        s.containIntrinsicSize = ''; s.containIntrinsicSize = x; return s.containIntrinsicSize;
      });
      console.log('out ' + JSON.stringify([
        e.containIntrinsicWidth, e.containIntrinsicHeight, e.containIntrinsicSize,
        e.containIntrinsicInlineSize, v.containIntrinsicInlineSize,
        v.containIntrinsicBlockSize, v.containIntrinsicSize,
      ].concat(kept)));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    'auto 1px',
    '20px',
    'auto 1px 20px',
    'auto 1px',
    'auto none',
    'none',
    'none auto none',
    '5px',
    'none',
    'auto 1px',
    'auto 1px 1px',
    '',
  ]);
});

test('user-select reads auto in an element of none or all, which it does as', async () => {
  // WPT's css-ui/user-select-inheritance
  const page = await scriptedPage(
    `<div id="a" style="user-select: none"><p id="b"><b id="c">c</b></p></div>
     <div style="user-select: all"><p id="d">d</p></div><script>
      console.log('out ' + ['a', 'b', 'c', 'd'].map(function (id) {
        return getComputedStyle(document.getElementById(id)).userSelect;
      }).join(' '));
    </script>`,
  );
  assert.strictEqual(await page.until('out'), 'none auto auto auto');
  page.result.unmount();
});

test('appearance computes to none but on a control the UA sheet gives a look, and its -webkit- aliases read the property', async () => {
  // WPT's widgets/appearance/default-styles, whose answers are Chrome's:
  // `appearance` is `none` initially (CSS UI 4, 7.2), and a computed style
  // read `-webkit-appearance` as nothing
  const page = await scriptedPage(
    `<div id="d"></div><p id="u" style="user-select: none"></p><script>
      var made = function (ns, tag, type) {
        var el = document.createElementNS(ns, tag);
        if (type) el.setAttribute('type', type);
        document.body.appendChild(el);
        return el;
      };
      var html = 'http://www.w3.org/1999/xhtml';
      var read = function (el) {
        var cs = getComputedStyle(el);
        return cs.getPropertyValue('appearance') + '/' + cs.getPropertyValue('-webkit-appearance') + '/' + cs.webkitAppearance;
      };
      console.log('out ' + JSON.stringify([
        read(made(html, 'input')),
        read(made(html, 'input', 'RANGE')),
        read(made(html, 'select')),
        read(made(html, 'button')),
        read(made(html, 'textarea')),
        read(made(html, 'progress')),
        read(made(html, 'input', 'hidden')),
        read(made(html, 'input', 'file')),
        read(made(html, 'input', 'image')),
        read(document.getElementById('d')),
        read(made(null, 'input')),
        read(made('http://www.w3.org/2000/svg', 'input')),
        getComputedStyle(document.getElementById('u')).getPropertyValue('-webkit-user-select'),
        getComputedStyle(document.getElementById('u')).webkitUserSelect,
      ]));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  const auto = 'auto/auto/auto';
  const none = 'none/none/none';
  assert.deepEqual(out, [
    auto,
    auto,
    auto,
    auto,
    auto,
    auto,
    none,
    none,
    none,
    none,
    none,
    none,
    'none',
    'none',
  ]);
});

test("a drawing's element resolves its transform and its origin against its fill box or its viewport", async () => {
  // WPT's transform-origin-014 and transform-percent-009: an element in an
  // inline <svg> has no box of its own, and reads its percentages against
  // the reference box `transform-box` names (CSS Transforms 1, 4)
  const page = await scriptedPage(
    `<style>
      rect { transform-origin: 50% 50%; transform: translate(50%, 50%) }
      #a { transform-box: fill-box }
    </style>
    <svg width="300" height="150">
      <rect id="a" x="100" y="100" width="100" height="40"/>
      <rect id="b" width="10" height="10"/>
      <svg viewBox="0 0 50 30" width="100" height="100">
        <rect id="c" width="10" height="10"/>
      </svg>
      <svg y="100" width="80" height="60">
        <rect id="d" width="10" height="10"/>
      </svg>
    </svg>
    <svg style="width: 120px; height: 70px">
      <rect id="e" width="10" height="10"/>
    </svg>
    <script>
    var read = function (id) {
      var s = getComputedStyle(document.getElementById(id));
      return [s.transformOrigin, s.transform];
    };
    console.log('out ' + JSON.stringify(['a', 'b', 'c', 'd', 'e'].map(read)));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    ['50px 20px', 'matrix(1, 0, 0, 1, 50, 20)'],
    ['150px 75px', 'matrix(1, 0, 0, 1, 150, 75)'],
    ['25px 15px', 'matrix(1, 0, 0, 1, 25, 15)'],
    ['40px 30px', 'matrix(1, 0, 0, 1, 40, 30)'],
    ['60px 35px', 'matrix(1, 0, 0, 1, 60, 35)'],
  ]);
});

test('the -webkit- names of a transform take a bare number as pixels where WebKit did, and getComputedStyle reads them as the property', async () => {
  // WPT's webkit-transform-valid, webkit-perspective-valid and -invalid,
  // and transform-computed under its -webkit- name: Chromium's aliases
  const page = await scriptedPage(
    `<div id="a"></div>
    <script>
    var a = document.getElementById('a');
    a.style.setProperty('-webkit-transform', 'perspective(10)');
    a.style.setProperty('-webkit-perspective', '25');
    a.style.setProperty('-webkit-transform-origin', '1px 2px');
    var s = getComputedStyle(a);
    var b = document.createElement('div');
    b.style.setProperty('-webkit-perspective', 'calc(25)');
    var t = document.createElement('div');
    t.style.setProperty('transform', 'perspective(10)');
    console.log('out ' + JSON.stringify([
      a.style.getPropertyValue('-webkit-transform'),
      a.style.getPropertyValue('-webkit-perspective'),
      s.getPropertyValue('-webkit-transform'),
      s.getPropertyValue('-webkit-perspective'),
      s.getPropertyValue('-webkit-transform-origin'),
      s.transform,
      b.style.getPropertyValue('-webkit-perspective'),
      t.style.getPropertyValue('transform'),
    ]));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    'perspective(10px)',
    '25px',
    'matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -0.1, 0, 0, 0, 1)',
    '25px',
    '1px 2px',
    'matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -0.1, 0, 0, 0, 1)',
    '',
    '',
  ]);
});

test('font-variation-settings reads as an animation runs it, as declared where none does', async () => {
  // WPT's font-variation-settings-interpolation and
  // sibling-index-keyframe-font-variation-settings-dynamic: read from the
  // text the declaration kept, an animated value read as the declared one
  const page = await scriptedPage(
    '<style>@keyframes run { from { font-variation-settings: "wght" 100, "wdth" 50 }' +
      ' to { font-variation-settings: "wght" 300, "wdth" 150 } }' +
      ' #a { font-variation-settings: "wdth" 80, "wght" 2; animation: run 1000s linear -500s paused }' +
      ' #b { font-variation-settings: "wdth" 80, "wght" 2 }' +
      ' #c { animation: run 1000s step-end }</style>' +
      '<div id="a"></div><div id="b"></div><div id="c"></div>' +
      '<script>console.log("fvs " + JSON.stringify(["a", "b", "c"].map(function (id) {' +
      ' return getComputedStyle(document.getElementById(id)).fontVariationSettings; })));</script>',
  );
  assert.deepEqual(JSON.parse(await page.until('fvs')), [
    '"wdth" 100, "wght" 200',
    '"wdth" 80, "wght" 2',
    '"wdth" 50, "wght" 100',
  ]);
});
