// What a page's script is told a property takes (CSSOM 6.7, "set a CSS
// declaration"): `el.style`'s setter, `setProperty`, `cssText` and
// `CSS.supports()` give one answer, a value its property does not take
// changing nothing and reading back as `''`. The values are WPT's, from `css/*/parsing/`'s
// `-invalid` and `-valid` tests, which hold the rest.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** For each [property, value]: what the setter, `setProperty`, `cssText`
 *  and `CSS.supports()` make of it, as `set`/`''` and `true`/`false`. */
async function answers(
  cases: [string, string][],
): Promise<[string, string, string, boolean][]> {
  const page = await scriptedPage(
    `<div id="e"></div><script>
    var e = document.getElementById('e');
    var out = ${JSON.stringify(cases)}.map(function (c) {
      e.removeAttribute('style');
      e.style[c[0]] = c[1];
      var setter = e.style.getPropertyValue(c[0]) ? 'set' : '';
      e.removeAttribute('style');
      e.style.setProperty(c[0], c[1]);
      var set = e.style.getPropertyValue(c[0]) ? 'set' : '';
      e.removeAttribute('style');
      e.style.cssText = c[0] + ': ' + c[1];
      var text = e.style.getPropertyValue(c[0]) ? 'set' : '';
      return [setter, set, text, CSS.supports(c[0], c[1])];
    });
    console.log('out ' + JSON.stringify(out));</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  return out;
}

const INVALID: [string, string][] = [
  ['color', '4'],
  ['color', '#12345'],
  ['color', 'rgb(1, 2)'],
  ['caret-color', 'none'],
  ['background-image', 'none, auto'],
  ['box-shadow', '1 2'],
  ['opacity', 'red'],
  ['z-index', '1.5'],
  ['letter-spacing', '1'],
  ['font-family', 'a, , b'],
  ['font-size-adjust', 'auto'],
  ['font-size-adjust', '0.5 ex-height'],
  ['font-variation-settings', '700'],
  ['font-weight', '1623'],
  ['font-weight', 'bold 900'],
  ['font-variant', 'small-caps all-small-caps'],
  ['font-variant-numeric', 'lining-nums oldstyle-nums'],
  ['width', 'none'],
  ['height', '-10px'],
  ['min-width', 'none'],
  ['max-width', 'auto'],
  ['max-height', 'max-content 10px'],
  ['background-image', 'linear-gradient(red, blue, lab)'],
  ['background-image', 'linear-gradient(in lab shorter hue, red, blue)'],
  ['background-image', 'radial-gradient(circle -10px at center, red, blue)'],
  ['background-image', 'radial-gradient(at top 0px, red, blue)'],
  ['background-image', 'conic-gradient(lab lab, red, blue)'],
  ['background-image', 'cross-fade(101% red, green)'],
  // a colour by its grammar: a mix's commas and its method, a relative
  // colour's channels, which are numbers, and ASCII's letters alone
  ['color', 'color-mix(in srgb red, blue)'],
  ['color', 'color-mix(in srgb, red blue)'],
  ['color', 'color-mix(red, blue, in srgb)'],
  ['color', 'color-mix(in lab longer hue, red, blue)'],
  ['color', 'color-mix(in srgb, red 150%, blue)'],
  ['color', 'blac\u212a'],
  ['color', 'rgb(from red calc(r + 1%) g b)'],
  ['color', 'hsl(from red calc(h + 1deg) s l)'],
  ['color', 'alpha(from red)'],
  ['color', 'alpha(from red / r)'],
  ['color', 'color-layers(normal)'],
  ['color', 'color-layers(plus-lighter, red, blue)'],
  ['color', 'rgb(clamp(10, none, 20) 0 0)'],
  ['color', 'rgb(sign(0% - 0px), 0, 0)'],
  ['color', 'alpha(from red / calc(r * 0.5))'],
  ['color', 'color-layers(calc(12px + 100%), red, blue)'],
  // a logical property, by the physical one it stands for, and an axis's
  // shorthand, by two of its longhand's values at most
  ['block-size', 'none'],
  ['inline-size', '-10px'],
  ['min-block-size', 'none'],
  ['max-inline-size', 'auto'],
  ['border-block-start-style', 'auto'],
  ['border-inline-style', 'hidden inset dashed'],
  ['border-block-width', '-20px'],
  ['border-inline-end-color', 'rgb(1,2,3,4,5)'],
  ['inset-block-start', 'red'],
  ['margin-inline', '1px 2px 3px'],
  // an outline is a width, a style and a colour, each once, and no
  // `invert`; its offset one length or `inset` (WPT's css-ui/parsing)
  ['outline', 'invert solid'],
  ['outline', 'thin outset thick'],
  ['outline-style', 'hidden'],
  ['outline-offset', 'auto'],
  ['outline-offset', '1%'],
  ['outline-offset', '2px 3px'],
  ['outline-offset', 'inset 3px'],
  // `all` takes a CSS-wide keyword alone (WPT's css-cascade/parsing/all-invalid)
  ['all', 'auto'],
  ['all', 'none'],
  ['all', 'unset inherit'],
  ['all', 'opacity transform'],
];

const VALID: [string, string][] = [
  ['color', 'red'],
  ['color', 'rgb(1 2 3 / 50%)'],
  ['color', 'color-mix(in srgb, red, blue)'],
  ['color', 'color-mix(in srgb, red)'],
  ['color', 'color-mix(red 30%, blue)'],
  ['color', 'color-mix(in hsl longer hue, red, blue)'],
  ['color', 'rgb(from red calc(r * 0.5) g b / alpha)'],
  ['color', 'hsl(from red calc(h + 10) s l)'],
  ['color', 'color(from red display-p3 r g calc(b + 0.1))'],
  ['color', 'alpha(from red / 50%)'],
  ['color', 'alpha(from currentcolor / calc(alpha * 0.5))'],
  ['color', 'color-layers(multiply, red, blue)'],
  ['color', 'rgb(calc(0 / 0), 0, 0)'],
  [
    'color',
    'color(srgb calc(50% * 3) calc(-150% / 3) calc(50%) / calc(-50% * 3))',
  ],
  ['color', '/**/transparent'],
  ['color', 'rgb(0\t,  51 ,255)'],
  ['caret-color', 'auto'],
  ['background-image', 'url("a.png"), linear-gradient(red, blue)'],
  ['box-shadow', 'inset 1px 2px 3px 4px red, 0 0 1px'],
  ['opacity', '50%'],
  ['z-index', 'auto'],
  ['letter-spacing', 'normal'],
  ['font-family', 'Arial, sans-serif'],
  ['display', 'inline-block'],
  ['font-size-adjust', 'cap-height 0.5'],
  ['font-variation-settings', '"wght" 700'],
  ['font-weight', '650'],
  ['font-variant', 'small-caps lining-nums common-ligatures'],
  [
    'background-image',
    'linear-gradient(to right in oklch longer hue, red, blue)',
  ],
  [
    'background-image',
    'radial-gradient(ellipse 10px 20% at left 10px top 20px, red, blue)',
  ],
  [
    'background-image',
    'conic-gradient(from 45deg at 10% 20%, red 0deg 90deg, blue)',
  ],
  ['background-image', '-webkit-linear-gradient(top, red, blue)'],
  ['width', 'calc(1px + 2%)'],
  ['width', 'fit-content(10px)'],
  ['min-width', 'auto'],
  ['max-width', 'none'],
  ['height', 'stretch'],
  ['color', 'var(--x)'],
  ['box-shadow', 'inherit'],
  ['block-size', 'fit-content(10px)'],
  ['max-inline-size', 'none'],
  ['border-block-style', 'dotted dashed'],
  ['border-inline-width', 'thin 2px'],
  ['border-block-end-color', 'currentcolor'],
  ['inset-inline', 'auto 10%'],
  ['margin-block', 'auto'],
  ['outline', 'dashed thin'],
  ['outline', '0'],
  ['outline-color', 'auto'],
  ['outline-offset', 'inset'],
  ['all', 'initial'],
  ['all', 'revert-layer'],
];

test('an SVG paint takes a system colour and a light-dark(), in the scheme of the element they are on, and a mark is drawn in Mark', async () => {
  // WPT's system-color-compute and system-color-consistency: `fill: Menu`
  // was no paint, and a `<mark>` had colours of its own
  const page = await scriptedPage(
    `<style>.menu { fill: Menu; stroke: light-dark(red, blue) }
      .child { fill: inherit; stroke: inherit }</style>
    <div class="menu" style="color-scheme: light">
      <i class="menu" style="color-scheme: dark"></i>
      <b class="child" style="color-scheme: dark"></b></div>
    <mark>m</mark><div id="e"></div><script>
    var read = function (at) {
      var s = getComputedStyle(document.querySelector(at));
      return [s.fill, s.stroke];
    };
    var e = document.getElementById('e');
    e.style.fill = 'Menu';
    e.style.stroke = 'Nothing';
    var mark = getComputedStyle(document.querySelector('mark'));
    e.style.color = 'MarkText';
    e.style.backgroundColor = 'Mark';
    var named = getComputedStyle(e);
    console.log('out ' + JSON.stringify([
      read('div.menu'), read('i'), read('b'), [e.style.fill, e.style.stroke],
      mark.color === named.color && mark.backgroundColor === named.backgroundColor,
    ]));</script>`,
  );
  const out = JSON.parse(await page.until('out')) as [
    string[],
    string[],
    string[],
    string[],
    boolean,
  ];
  page.result.unmount();
  const [light, dark, inherited, kept, same] = out;
  assert.match(light[0], /^rgb\(/);
  assert.match(dark[0], /^rgb\(/);
  assert.notEqual(light[0], dark[0], 'a menu’s ground in each scheme');
  assert.deepEqual(inherited, light, 'inherited as it computed');
  assert.deepEqual([light[1], dark[1]], ['rgb(255, 0, 0)', 'rgb(0, 0, 255)']);
  assert.deepEqual(kept, ['menu', ''], 'as el.style keeps it');
  assert.ok(same, 'a mark in Mark and MarkText');
});

test('a value its property does not take is refused alike by the setter, setProperty, cssText and CSS.supports()', async () => {
  const out = await answers(INVALID);
  assert.deepEqual(
    out.map((a, i) => [...INVALID[i], ...a]),
    INVALID.map((c) => [...c, '', '', '', false]),
  );
});

test('a var() or an env() that is no substitution is refused, and the value before it stands', async () => {
  // an `env()` with no name, as a sheet refuses it (CSS Custom Properties
  // 1, 3): set over `env(test)`, it took the value away, which read back as
  // nothing
  const page = await scriptedPage(
    `<div id="e"></div><script>
    var e = document.getElementById('e');
    var out = ['env()', 'var()', 'env(, 1px)', 'var(--a'].map(function (v) {
      e.style.top = 'env(test)';
      e.style.setProperty('top', v);
      var set = e.style.top;
      e.style.top = v;
      var setter = e.style.top;
      e.style.cssText = 'top: env(test); top: ' + v;
      return [v, set, setter, e.style.top, CSS.supports('top', v)];
    });
    console.log('out ' + JSON.stringify(out));</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    ['env()', 'env(test)', 'env(test)', 'env(test)', false],
    ['var()', 'env(test)', 'env(test)', 'env(test)', false],
    ['env(, 1px)', 'env(test)', 'env(test)', 'env(test)', false],
    // a value its end closes is one
    ['var(--a', 'var(--a)', 'var(--a)', 'var(--a)', true],
  ]);
});

test('a value it does take is kept alike by all four, and one read only as it is substituted is kept as written', async () => {
  const out = await answers(VALID);
  assert.deepEqual(
    out.map((a, i) => [...VALID[i], ...a]),
    VALID.map((c) => [...c, 'set', 'set', 'set', true]),
  );
});

/** What the setter keeps of each [property, value], read back. */
async function readBack(cases: [string, string][]): Promise<string[]> {
  const page = await scriptedPage(
    `<div id="e"></div><script>
    var e = document.getElementById('e');
    var out = ${JSON.stringify(cases)}.map(function (c) {
      e.removeAttribute('style');
      e.style[c[0]] = c[1];
      return e.style.getPropertyValue(c[0]);
    });
    console.log('out ' + JSON.stringify(out));</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  return out;
}

test('a colour half way between two reads at its own alpha, not at the nearest byte', async () => {
  // WPT's background-color-interpolation: 0.625 read as 0.624
  const page = await scriptedPage(
    `<div id="e"></div><script>
    var a = document.getElementById('e').animate(
      { backgroundColor: ['rgba(0, 0, 255, 0.5)', 'rgba(0, 255, 0, 0.75)'] }, 1000);
    a.pause();
    a.currentTime = 500;
    console.log('out ' + getComputedStyle(document.getElementById('e')).backgroundColor);</script>`,
  );
  const out = await page.until('out');
  page.result.unmount();
  assert.equal(out, 'rgba(0, 153, 102, 0.625)');
});

test('a colour computes to the alpha a browser writes, one mixed by two weights of nothing is seen through, and a hue is no percentage', async () => {
  // WPT's computed-color, color-computed-color-mix-function,
  // color-computed-relative-color and color-invalid-relative-color
  const page = await scriptedPage(
    `<div id="e"></div><script>
    var e = document.getElementById('e');
    console.log('out ' + JSON.stringify([
      '#00800080',
      'rgba(0, 0, 0, 0.7)',
      'rgb(0 0 0 / 1%)',
      'color-mix(in srgb, color(srgb .1 .2 .3) 0%, color(srgb .5 .6 .7) 0%)',
      'color-mix(in lch, lch(10% 20 30deg / .4) 0%, lch(50% 60 70deg / .8) 0%)',
      'rgb(from rgb(none none none / none) r g b)',
      'hsl(from red 10% s l)',
      'hsl(from red calc(10%) s l)',
      'hsl(from red calc(h + 10) 50% l / 50%)',
    ].map(function (v) {
      e.style.color = '';
      e.style.color = v;
      return e.style.color === '' ? 'none' : getComputedStyle(e).color;
    })));</script>`,
  );
  const out = JSON.parse(await page.until('out')) as string[];
  page.result.unmount();
  assert.deepEqual(out, [
    'rgba(0, 128, 0, 0.5)',
    'rgba(0, 0, 0, 0.7)',
    'rgba(0, 0, 0, 0.01)',
    'color(srgb 0.3 0.4 0.5 / 0)',
    'lch(36.6667 46.6667 50 / 0)',
    'color(srgb none none none / none)',
    'none',
    'none',
    'color(srgb 0.75 0.333333 0.25 / 0.5)',
  ]);
});

test('a legacy colour inside another reads back in bytes, and is computed from as it was given', async () => {
  // WPT's color-valid-color-mix-function, color-valid-relative-color and
  // alpha-color-parsing-valid
  const page = await scriptedPage(
    `<style>#r { color: color-mix(in srgb, hsl(180 0% 50%), hsl(180 0% 50%)) }</style>
    <div id="e"></div><script>
    var e = document.getElementById('e');
    var out = [
      'color-mix(hsl(120deg 10% 20%), hwb(30deg 30% 40%))',
      'hwb(from hwb(120deg 20% 50% / .5) h w none / alpha)',
      'alpha(from hsl(120 50% 50%) / 0.5)',
      'oklch(from hsl(180 0% 50%) l c h)',
      'color-mix(in srgb, hsl(180 0% 50%), hsl(180 0% 50%))',
    ].map(function (v) {
      e.style.color = v;
      return [e.style.color, getComputedStyle(e).color];
    });
    e.style.setProperty('--c', 'color-mix(rgb(1.5, 2.5, 3.5), red)');
    out.push([e.style.getPropertyValue('--c'),
      document.styleSheets[1].cssRules[0].style.color]);
    console.log('out ' + JSON.stringify(out));</script>`,
  );
  const out = JSON.parse(await page.until('out')) as string[][];
  page.result.unmount();
  assert.deepEqual(
    out.map(([read]) => read),
    [
      'color-mix(rgb(46, 56, 46), rgb(153, 115, 77))',
      'hwb(from rgba(51, 128, 51, 0.5) h w none / alpha)',
      'alpha(from rgb(64, 191, 64) / 0.5)',
      'oklch(from rgb(128, 128, 128) l c h)',
      'color-mix(in srgb, rgb(128, 128, 128), rgb(128, 128, 128))',
      // a custom property's is as written
      'color-mix(rgb(1.5, 2.5, 3.5), red)',
    ],
  );
  // 127.5 grey, where 128's is 0.501961
  assert.equal(out[4][1], 'color(srgb 0.5 0.5 0.5)');
  assert.equal(
    out[5][1],
    'color-mix(in srgb, rgb(128, 128, 128), rgb(128, 128, 128))',
  );
});
test('a value Chromium, Firefox and WebKit all take is kept in the form all three write it back in', async () => {
  const cases: [string, string, string][] = [
    // a tag and a number, the number a math function or a tree count
    ['font-variation-settings', '"wght" sign(2px)', '"wght" calc(1)'],
    [
      'font-variation-settings',
      '"wght" sibling-index()',
      '"wght" sibling-index()',
    ],
    [
      'font-variation-settings',
      "'wght' 1e3, 'slnt' -450.0e-1",
      '"wght" 1000, "slnt" -45',
    ],
    ['font-variation-settings', '"wght" calc(100px + 200px)', ''],
    ['font-variation-settings', '"abc\\7F" 0.5', ''],
    // a <position>, which has no three-value form
    ['object-position', '10%', '10% center'],
    ['object-position', 'bottom 10% right 20%', 'right 20% bottom 10%'],
    ['object-position', 'center left 1px', ''],
    ['object-position', 'auto', ''],
    // generated content: its items, then its alternative text, strings,
    // counters and attr() alone, a counter's decimal style left out
    ['content', 'counter(c, DECIMAL) / "alt"', 'counter(c) / "alt"'],
    [
      'content',
      'counters(c, ".", symbols(symbolic "a"))',
      'counters(c, ".", symbols("a"))',
    ],
    ['content', 'open-quote \'a\' url("p.png")', 'open-quote "a" url("p.png")'],
    ['content', 'counter(\\})', 'counter(\\})'],
    ['content', 'attr()', ''],
    ['content', 'counter(c, none)', ''],
    ['content', 'counters(c)', ''],
    ['content', 'counter(c, symbols(numeric "a"))', ''],
    ['content', '"a" / no-close-quote', ''],
    ['content', '"a" / url("p.png")', ''],
    // a list item's marker: its position, image and type, each once and
    // written back where not initial, and one `none` for both
    ['list-style', 'disc outside none', 'outside'],
    ['list-style', 'none inside', 'inside none'],
    ['list-style', 'none url("a.png")', 'url("a.png") none'],
    ['list-style', 'square url("a.png") inside', 'inside url("a.png") square'],
    ['list-style', 'outside outside', 'outside outside'],
    ['list-style', 'symbols(symbolic "a") inside', 'inside symbols("a")'],
    ['list-style-type', 'symbols(symbolic "a" "b")', 'symbols("a" "b")'],
    ['list-style-type', 'symbols(cyclic "a")', 'symbols(cyclic "a")'],
    ['list-style-type', 'symbols(numeric "a")', ''],
    ['list-style-type', 'symbols(fixed url("a.png"))', ''],
    ['list-style', 'inside disc outside', ''],
    ['list-style', 'square circle', ''],
    ['list-style-image', 'auto', ''],
    ['list-style-image', 'url("a.png") none', ''],
    // and `light-dark()` of two images, which #2434 refused (WPT's
    // css-color/light-dark-image)
    [
      'list-style-image',
      'light-dark(url("a.png"), url("b.png"))',
      'light-dark(url("a.png"), url("b.png"))',
    ],
    // quotes: a keyword, or strings in pairs
    ['quotes', 'NONE', 'none'],
    ['quotes', 'Match-Parent', 'match-parent'],
    ['quotes', '\'\u00bb\' ""', '"\u00bb" ""'],
    ['quotes', 'normal', ''],
    ['quotes', 'auto auto', ''],
    ['quotes', '"a" "b" "c"', ''],
    // a counter's name, with the number it stands for where none is
    // written: 0, or 1 for an increment, and none for a reversed() reset
    ['counter-reset', 'chapter', 'chapter 0'],
    [
      'counter-increment',
      'first -1 second third 99',
      'first -1 second 1 third 99',
    ],
    ['counter-set', 'section calc(1)', 'section calc(1)'],
    [
      'counter-reset',
      'reversed(first) -1 reversed(second) third',
      'reversed(first) -1 reversed(second) third 0',
    ],
    ['counter-reset', 'a\\ 8 9', 'a\\ 8 9'],
    ['counter-increment', 'reversed(chapter)', ''],
    ['counter-reset', 'none chapter', ''],
    ['counter-set', 'section 3.14', ''],
    ['counter-reset', 'section -1, imagenum 99', ''],
    ['counter-increment', 'inherit 1', ''],
    // an if() is substituted before a property's grammar reads it
    [
      'background-image',
      'image-set(if(style(--true): url(a.png); else: url(b.png);))',
      'image-set(if(style(--true): url("a.png"); else: url("b.png");))',
    ],
  ];
  const out = await readBack(cases.map(([p, v]) => [p, v]));
  assert.deepEqual(
    out.map((got, i) => [cases[i][0], cases[i][1], got]),
    cases,
  );
});

test('a name no property has is an expando on the style, as in a browser, and makes no declaration', async () => {
  const page = await scriptedPage(
    `<style>@font-face { font-family: f; src: url(f.woff2); }</style>
    <div id="e"></div><script>
    var e = document.getElementById('e');
    var before = 'bend' in e.style;
    e.style.bend = 'auto';
    e.style['--x'] = '1';
    e.style.setProperty('corners', 'round');
    e.style.setProperty('--y', '2');
    e.style.color = 'red';
    e.style.webkitTransform = 'rotate(1deg)';
    var face = document.styleSheets[1].cssRules[0].style;
    face.setProperty('font-display', 'swap');
    console.log('out ' + JSON.stringify([
      before, e.style.bend, e.style.getPropertyValue('bend'),
      e.style.getPropertyValue('corners'), e.style['--x'],
      e.style.getPropertyValue('--x'), e.style.getPropertyValue('--y'),
      e.style.cssText, 'color' in e.style, 'backgroundColor' in e.style,
      'webkitTransform' in e.style, face.getPropertyValue('font-display'),
    ]));</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    false,
    'auto',
    '',
    '',
    '1',
    '',
    '2',
    '--y: 2; color: red; -webkit-transform: rotate(1deg);',
    true,
    true,
    true,
    'swap',
  ]);
});

test('a keyword property takes its keywords each at most once, as the three browsers do, and writes them back in its own order', async () => {
  const cases: [string, string, string][] = [
    ['object-fit', 'scale-down cover', 'cover scale-down'],
    ['object-fit', 'contain scale-down', 'scale-down'],
    ['object-fit', 'contain cover', ''],
    ['object-fit', 'auto', ''],
    ['font-synthesis', 'small-caps style weight', 'weight style small-caps'],
    ['font-synthesis', 'none weight', ''],
    ['text-align', '-webkit-match-parent', ''],
    ['text-align', 'match-parent', 'match-parent'],
    ['font-synthesis', 'style oblique-only', ''],
    ['font-style', 'italic oblique', ''],
    ['font-style', 'auto', ''],
    ['font-style', 'oblique 10deg', 'oblique 10deg'],
    [
      'text-decoration-line',
      'blink overline underline',
      'underline overline blink',
    ],
    ['text-decoration-line', 'none underline', ''],
    ['text-decoration-line', 'underline underline', ''],
    ['text-decoration-line', 'spelling-error overline', ''],
    ['text-overflow', 'clip ellipsis clip', ''],
    ['text-overflow', '"-"', '"-"'],
    ['vertical-align', 'super middle first', 'first middle super'],
    ['vertical-align', 'baseline 0', 'baseline'],
    ['vertical-align', 'sub super', ''],
    ['vertical-align', 'none', ''],
    ['alignment-baseline', 'hanging', 'hanging'],
    ['alignment-baseline', 'top', ''],
    ['baseline-shift', '0', '0px'],
    ['baseline-shift', 'center', 'center'],
    ['baseline-shift', '5', ''],
    ['baseline-shift', '20px sub', ''],
    ['baseline-shift', 'calc(2em + 3ex), 0', ''],
    ['display', 'list-item flow-root inline', 'inline flow-root list-item'],
    ['display', 'flex inline', 'inline-flex'],
    ['display', 'ruby block', 'block ruby'],
    ['display', 'flow', 'block'],
    ['display', 'ruby list-item', ''],
    ['display', 'flex ruby', ''],
    ['opacity', '50%', '0.5'],
    ['opacity', '2.5e-1', '0.25'],
    // WPT's css-color/parsing/opacity-auto-valid.tentative
    ['opacity', 'auto', 'auto'],
    ['opacity', 'auto 0.5', ''],
    ['opacity', '1.', ''],
    ['image-orientation', 'from-image', 'from-image'],
    ['image-orientation', '30deg', ''],
    // a second colour is the character's under a block caret (CSS UI 4,
    // 6.2.2; WPT's css-ui/parsing/caret-color-valid and -invalid)
    ['caret-color', 'auto auto', ''],
    ['caret-color', 'auto red', ''],
    ['caret-color', 'red green', 'red green'],
    ['caret-color', 'red none', ''],
    ['caret-color', 'red green blue', ''],
    ['caret-color', '50%', ''],
    ['caret-color', 'auto', 'auto'],
    ['caret-color', 'currentcolor auto', 'currentcolor auto'],
    ['initial-letter', 'drop 1.23', '1.23 drop'],
    ['initial-letter', 'drop', ''],
    ['initial-letter', '0', ''],
    ['baseline-source', 'auto first', ''],
    ['hanging-punctuation', 'first last force-end', 'first last force-end'],
    ['hanging-punctuation', 'force-end allow-end', ''],
    ['block-ellipsis', 'auto', ''],
    ['scroll-marker-group', 'before, after', ''],
    ['max-lines', 'auto 8', '8 auto'],
    ['max-lines', '0', ''],
    ['max-lines', '3 4', ''],
    ['continue', 'auto discard', ''],
    ['continue', 'discard', 'discard'],
    [
      'border-shape',
      'circle() border-box circle() content-box',
      'circle() circle() content-box',
    ],
    ['border-shape', 'circle() padding-box margin-box', ''],
    ['border-shape', 'padding-box circle()', ''],
    ['border-shape', 'nonsense', ''],
    [
      'border-shape',
      'circle(farthest-corner at center)',
      'circle(farthest-corner at center center)',
    ],
    [
      'border-shape',
      'ellipse(closest-corner farthest-corner at 20px 50px)',
      'ellipse(closest-corner farthest-corner at 20px 50px)',
    ],
  ];
  const out = await readBack(cases.map(([p, v]) => [p, v]));
  assert.deepEqual(
    out.map((got, i) => [cases[i][0], cases[i][1], got]),
    cases,
  );
});

test('a system colour is taken by every colour property, as a page that paints a selection sets it (rida.dev: el.style.backgroundColor = "Highlight")', async () => {
  const cases: [string, string][] = [
    ['background-color', 'Highlight'],
    ['background-color', 'HighlightText'],
    ['background-color', 'Canvas'],
    ['border-top-color', 'CanvasText'],
    ['border-left-color', 'AccentColor'],
    ['background-color', 'notacolour'],
  ];
  const out = await answers(cases);
  assert.deepEqual(
    out.map(([, , , supports], i) => [cases[i][1], supports]),
    cases.map(([, v]) => [v, v !== 'notacolour']),
  );
  for (const [setter, set, text, supports] of out.slice(0, -1)) {
    assert.deepEqual(
      [setter, set, text, supports],
      ['set', 'set', 'set', true],
    );
  }
  assert.deepEqual(out.at(-1), ['', '', '', false]);
});

test("a @font-face's descriptors read back by their own grammar, as all three browsers read them", async () => {
  // WPT's css-fonts/parsing/font-face-*.html and variations/
  // at-font-face-descriptors.html: what reads '' is dropped
  const cases: [string, string, string][] = [
    ['src', 'local(A) dummy()', ''],
    ['src', 'local(  A  B )', 'local("A B")'],
    ['src', 'local(inherit)', ''],
    ['src', 'local("inherit")', 'local("inherit")'],
    ['src', 'local(two idents)', 'local("two idents")'],
    ['src', 'url(/path/to/font.ttf)', 'url("/path/to/font.ttf")'],
    [
      'src',
      'url("foo.ttf") format(opentype) tech(features-opentype, color-COLRv0)',
      'url("foo.ttf") format(opentype) tech(features-opentype, color-colrv0)',
    ],
    ['src', 'url("foo.ttf") tech(features-opentype) format(opentype)', ''],
    ['src', 'url("foo.ttf") tech("variations")', ''],
    ['src', 'url("foo.ttf") format("opentype", "truetype")', ''],
    ['src', 'url("foo.ttf") format(xyzzy)', ''],
    // an entry that is none is dropped, and the rest stand
    ['src', 'url(foo.ttf) format(bad), url(bar.ttf)', 'url("bar.ttf")'],
    // a string that names no format is of none that is supported
    ['src', 'url(foo.ttf) format("xyzwoff")', ''],
    [
      'src',
      'url(foo.ttf) format("wof"), url(bar.ttf) format("woff2-variations")',
      'url("bar.ttf") format("woff2-variations")',
    ],
    ['src', 'local(), local(initial)', ''],
    ['size-adjust', '110%', '110%'],
    ['size-adjust', '-1%', ''],
    ['ascent-override', 'normal', 'normal'],
    ['ascent-override', '10px', ''],
    ['line-gap-override', '-1%', ''],
    ['font-weight', 'auto', 'auto'],
    ['font-weight', 'lighter', ''],
    ['font-weight', '500 500', '500'],
    ['font-weight', '400 200', '400 200'],
    ['font-weight', 'calc(100.5*3 + 50.5)', 'calc(352)'],
    ['font-weight', '1000.001', ''],
    ['font-stretch', 'auto', 'auto'],
    ['font-stretch', '125', ''],
    ['font-stretch', 'calc(50%*2 - 20%)', 'calc(80%)'],
    ['font-width', '75% 125%', '75% 125%'],
    ['font-style', 'auto', 'auto'],
    ['font-style', 'oblique 0deg', 'normal'],
    ['font-style', 'oblique 0rad', 'normal'],
    ['font-style', 'oblique 10deg 10deg', 'oblique 10deg'],
    ['font-style', 'oblique 20deg 10deg', 'oblique 20deg 10deg'],
    ['font-style', 'oblique -100deg 20deg', ''],
    ['font-style', 'oblique 20', ''],
    ['font-style', 'italic 20deg', ''],
    // CSS Syntax 3, 7.1, over the tokens: WPT's css-syntax/urange-parsing
    ['unicode-range', 'u+a?', 'U+A0-AF'],
    ['unicode-range', 'U+0-10ffff, u+1e-20', 'U+0-10FFFF, U+1E-20'],
    ['unicode-range', 'u+0aaaaa', 'U+AAAAA'],
    ['unicode-range', 'u+0-0a', 'U+0-A'],
    ['unicode-range', 'u+?????', 'U+0-FFFFF'],
    ['unicode-range', 'u + abc', ''],
    ['unicode-range', 'u+efg', ''],
    ['unicode-range', 'u+aaaaaaa', ''],
    ['unicode-range', 'u+0-110000', ''],
    ['unicode-range', 'u+??????', ''],
    ['unicode-range', 'u+0?-0a', ''],
    ['unicode-range', 'u+0+1', ''],
    ['unicode-range', 'u+1, u+2-1', ''],
  ];
  const page = await scriptedPage(
    `<style id="s"></style><script>
    var sheet = document.getElementById('s').sheet;
    var out = ${JSON.stringify(cases)}.map(function (c) {
      sheet.insertRule('@font-face { ' + c[0] + ': ' + c[1] + ' }');
      var style = sheet.cssRules[0].style;
      var read = style.getPropertyValue(c[0]);
      sheet.deleteRule(0);
      return read;
    });
    sheet.insertRule('@font-face { font-family: A; font-stretch: condensed; font-width: expanded; font-weight: lighter }');
    var rule = sheet.cssRules[0];
    rule.style.fontWeight = 'bold';
    rule.style.fontWeight = 'bolder';
    out.push(rule.style.getPropertyValue('font-stretch'), rule.cssText);
    console.log('out ' + JSON.stringify(out));</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  cases.forEach(([name, value, want], i) =>
    assert.equal(out[i], want, `${name}: ${value}`),
  );
  assert.deepEqual(out.slice(cases.length), [
    'expanded',
    '@font-face { font-family: A; font-stretch: expanded; font-weight: bold; }',
  ]);
});

test("a face's FontFace attributes serialize its descriptors as the rule wrote them", async () => {
  const page = await scriptedPage(
    `<style>@font-face { font-family: r; src: local(Arial); font-stretch: 200% 50%; font-style: oblique 90deg -90deg; font-weight: 900 100 }
    @font-face { font-family: o; src: local(Arial); font-style: oblique 0deg }
    @font-face { font-family: p; src: local(Arial); font-style: oblique 0deg 10deg }</style>
    <script>var out = [];
    document.fonts.forEach(function (f) { out.push([f.family, f.style, f.weight, f.stretch]); });
    console.log('out ' + JSON.stringify(out));</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    ['r', 'oblique 90deg -90deg', '900 100', '200% 50%'],
    ['o', 'normal', '400', 'normal'],
    ['p', 'oblique 0deg 10deg', '400', 'normal'],
  ]);
});

test('list-style sets its three longhands, and reads back from them', async () => {
  const page = await scriptedPage(
    `<div id="e"></div><script>
    var e = document.getElementById('e');
    e.style.listStyle = 'none inside';
    var out = [e.style.listStylePosition, e.style.listStyleImage, e.style.listStyleType];
    e.style.listStyleType = 'square';
    out.push(e.style.listStyle);
    console.log('out ' + JSON.stringify(out));</script>`,
  );
  const got = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(got, ['inside', 'none', 'none', 'inside square']);
});

test('outline sets its three longhands, each left at its initial value where it is not said, and reads back from them', async () => {
  const page = await scriptedPage(
    `<div id="e"></div><script>
    var e = document.getElementById('e');
    e.style.outline = '3px ridge blue';
    var out = [e.style.outlineWidth, e.style.outlineStyle, e.style.outlineColor,
      e.style.outlineOffset, e.style.outline];
    e.style.outline = 'dashed';
    out.push(e.style.outlineWidth, e.style.outlineColor);
    e.style.outlineWidth = '0';
    out.push(e.style.outlineWidth, e.style.outline);
    e.style.outlineOffset = '-0';
    out.push(e.style.outlineOffset);
    console.log('out ' + JSON.stringify(out));</script>`,
  );
  const got = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(got, [
    '3px',
    'ridge',
    'blue',
    '',
    '3px ridge blue',
    'medium',
    'currentcolor',
    '0px',
    '0px dashed',
    '0px',
  ]);
});

test('a document in quirks mode takes a bare number for a length where the unitless length quirk does, in its sheets and in el.style', async () => {
  // Quirks Mode 3.3: `height: 100` is 100px with no doctype; an escaped
  // number (`1\31 ` reads as 11) is no number, `border` takes no quirk, and
  // `line-height` keeps its number
  const run = async (doctype: string) => {
    const page = await scriptedPage(
      '<style>#s{width:40}#x{width:1\\31 }#b{border:solid 7;width:10px}</style>' +
        '<div id="s"></div><div id="x"></div><div id="b"></div><div id="e"></div><script>' +
        "var e = document.getElementById('e');" +
        "e.style.height = 100; e.style.margin = '1 2'; e.style.lineHeight = 3;" +
        'function w(id) { return document.getElementById(id).offsetWidth; }' +
        "console.log('out ' + [document.compatMode, e.style.height, e.style.margin, e.style.lineHeight, e.offsetHeight, w('s'), w('x') === 11, w('b')].join('|'));" +
        '</script>',
      5000,
      {},
      1,
      doctype,
    );
    const out = await page.until('out');
    page.result.unmount();
    return out.split('|');
  };
  const quirks = await run('');
  assert.deepEqual(quirks.slice(0, 7), [
    'BackCompat',
    '100px',
    '1px 2px',
    '3',
    '100',
    '40',
    'false',
  ]);
  assert.notEqual(quirks[7], '24', 'border takes no quirk');
  const standards = await run('<!doctype html>');
  assert.deepEqual(standards.slice(0, 5), ['CSS1Compat', '', '', '3', '0']);
  assert.notEqual(standards[5], '40');
});

test('line-height takes a number that turns on a length', async () => {
  // CSS Values 4, 10.7 (WPT's line-height-computed): `sign()` of a length is
  // a number, and the whole of it was no value
  const page = await scriptedPage(
    `<div id="e" style="font-size: 10px; line-height: calc(3 + sign(1em - 20px))">x</div>
    <script>console.log('out ' + getComputedStyle(document.getElementById('e')).lineHeight);</script>`,
  );
  const out = await page.until('out');
  page.result.unmount();
  assert.equal(out.trim(), '20px');
});

test('vertical-align is a shorthand of alignment-baseline and baseline-shift, each its own to set', async () => {
  // CSS Inline 3, 4.2 (WPT's css-inline/parsing): the longhands read as
  // though nothing had set them, and the shorthand's newer values were lost
  const cases: [string, string, string, string][] = [
    ['vertical-align: middle', 'middle', '0px', 'middle'],
    ['vertical-align: 10px', 'baseline', '10px', '10px'],
    ['vertical-align: center', 'baseline', 'center', 'center'],
    [
      'vertical-align: last hanging 1em',
      'hanging',
      '40px',
      'last hanging 40px',
    ],
    [
      'vertical-align: sub; alignment-baseline: central',
      'central',
      'sub',
      'central sub',
    ],
    [
      'baseline-shift: 20%; vertical-align: baseline',
      'baseline',
      '0px',
      'baseline',
    ],
    [
      'vertical-align: middle 5px; baseline-shift: initial',
      'middle',
      '0px',
      'middle',
    ],
  ];
  const page = await scriptedPage(
    `<div id="e"></div><script>
    var e = document.getElementById('e');
    console.log('out ' + JSON.stringify(${JSON.stringify(cases)}.map(function (c) {
      e.setAttribute('style', 'font-size: 40px;' + c[0]);
      var s = getComputedStyle(e);
      return [c[0], s.alignmentBaseline, s.baselineShift, s.verticalAlign];
    })));</script>`,
  );
  const out = JSON.parse((await page.until('out')).trim());
  page.result.unmount();
  assert.deepEqual(out, cases);
});

test('flex-line-count is a whole number of one or more, and a math function computes to one', async () => {
  // CSS Flexbox 2, 6.1: `<integer [1,∞]>` (WPT's `css-flexbox/balance/
  // flex-line-count-*`), where it took whatever it was given
  const cases = ['1', '2', '1.5', '0', '-1', 'auto', 'wrap'];
  const computed = ['round(up, calc(7/2))', 'calc(NaN)', 'calc(1 - 5)'];
  const page = await scriptedPage(
    `<div id="e"></div><script>
    var e = document.getElementById('e');
    var out = ${JSON.stringify(cases)}.map(function (v) {
      e.removeAttribute('style');
      e.style['flex-line-count'] = v;
      return e.style.getPropertyValue('flex-line-count');
    }).concat(${JSON.stringify(computed)}.map(function (v) {
      e.removeAttribute('style');
      e.style.setProperty('flex-line-count', v);
      return getComputedStyle(e).getPropertyValue('flex-line-count');
    }));
    e.removeAttribute('style');
    out.push(getComputedStyle(e).getPropertyValue('flex-line-count'));
    console.log('out ' + JSON.stringify(out));</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, ['1', '2', '', '', '', '', '', '4', '1', '1', '1']);
});

test("a legacy name alias is its property's under either name, and written under the standard one", async () => {
  // CSS Cascade 5, 3.3: the `-webkit-` names of flex layout and the grid
  // gaps' old names are their properties at parse time, where `el.style`
  // kept each a declaration of its own (WPT's `webkit-aliases`,
  // `legacy-gap-aliases-001`)
  const pairs = [
    ['-webkit-align-content', 'align-content'],
    ['-webkit-flex', 'flex'],
    ['-webkit-flex-flow', 'flex-flow'],
    ['-webkit-order', 'order'],
    ['grid-gap', 'gap'],
    ['grid-row-gap', 'row-gap'],
    // and CSS UI 4, 7.2.2's, which WPT's webkit-appearance-* hold to it
    ['-webkit-appearance', 'appearance'],
    // and CSS Text 3, 5.5's (WPT's word-wrap-alias)
    ['word-wrap', 'overflow-wrap'],
    // and the Compatibility Standard's (WPT's
    // custom-elements/reactions/CSSStyleDeclaration)
    ['-webkit-filter', 'filter'],
  ];
  const page = await scriptedPage(
    `<div id="e"></div><script>
    var out = ${JSON.stringify(pairs)}.map(function (p) {
      var e = document.createElement('div');
      e.style.setProperty(p[0], 'inherit');
      var read = [e.style.getPropertyValue(p[0]), e.style.getPropertyValue(p[1]), e.style.cssText];
      e = document.createElement('div');
      e.style.setProperty(p[1], 'var(--w)');
      read.push(e.style.getPropertyValue(p[0]));
      e = document.createElement('div');
      e.setAttribute('style', p[0] + ': var(--v)');
      read.push(e.style.getPropertyValue(p[1]));
      return read;
    });
    console.log('out ' + JSON.stringify(out));</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  pairs.forEach(([old, name], i) =>
    assert.deepEqual(
      out[i],
      ['inherit', 'inherit', `${name}: inherit;`, 'var(--w)', 'var(--v)'],
      old,
    ),
  );
});

test("appearance takes its grammar's keywords alone, under every name a page writes it", async () => {
  // CSS UI 4, 7.2: `none`, `auto` and the compatibility keywords; a control
  // part's name an engine once took is no value, and drops its declaration
  // from a block and from a sheet (WPT's appearance-cssom-001)
  const values = ['none', 'button', 'menulist-button', 'push-button', 'caret'];
  const page = await scriptedPage(
    `<style id="sheet">#s { appearance: none; -webkit-appearance: push-button; }</style>
    <button id="b">b</button><button id="s">s</button><script>
    var b = document.getElementById('b');
    var out = ${JSON.stringify(values)}.map(function (v) {
      b.removeAttribute('style');
      b.style.setProperty('-webkit-appearance', v);
      return [b.style.webkitAppearance, b.style.WebkitAppearance,
        b.style.appearance, getComputedStyle(b).appearance];
    });
    out.push(getComputedStyle(document.getElementById('s')).appearance);
    out.push(document.getElementById('sheet').sheet.cssRules[0].style.cssText);
    console.log('out ' + JSON.stringify(out));</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    ['none', 'none', 'none', 'none'],
    ['button', 'button', 'button', 'button'],
    [
      'menulist-button',
      'menulist-button',
      'menulist-button',
      'menulist-button',
    ],
    ['', '', '', 'auto'],
    ['', '', '', 'auto'],
    'none',
    'appearance: none;',
  ]);
});

test("a property a block declares twice is its once, by the last declaration, but a normal one never takes an important one's place", async () => {
  // as Blink and Gecko parse a block (WPT's variable-cssText and
  // cssstyledeclaration-csstext-important): kept, every declaration of
  // a `style` attribute read back, a `var()` one among them
  const blocks = [
    'color: green; color: blue',
    'color: green; color: var(--p)',
    'background: var(--p); background: green',
    'color: red !important; color: blue',
    'color: red; color: blue !important; color: green',
    '-webkit-order: 1; order: 2',
    '--a: 1; --a: 2',
  ];
  const page = await scriptedPage(
    `<div id="e"></div><script>
    var e = document.getElementById('e');
    var out = ${JSON.stringify(blocks)}.map(function (b) {
      e.setAttribute('style', b);
      return [e.style.cssText, e.style.length];
    });
    console.log('out ' + JSON.stringify(out));</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    ['color: blue;', 1],
    ['color: var(--p);', 1],
    // the shorthand is its nine longhands, written back as it
    ['background: green;', 9],
    ['color: red !important;', 1],
    ['color: blue !important;', 1],
    ['order: 2;', 1],
    ['--a: 2;', 1],
  ]);
});

test('a percentage in an angle has nothing to be a share of, inside a math function as outside one', async () => {
  // CSS Values 4, 10.7; WPT's percentage-without-context
  const refused: [string, string][] = [
    ['background', 'linear-gradient(calc(sign(50%) * 1turn), red, blue)'],
    ['background-image', 'linear-gradient(calc(sign(50%) * 1turn), red, blue)'],
    ['filter', 'hue-rotate(calc(sign(50%) * 1deg))'],
    ['offset-rotate', 'auto calc(sign(50%) * 1deg)'],
    ['color', 'hsl(calc(sign(50%) * 1deg) 82% 43%)'],
    ['color', 'oklch(50% 0.1 calc(sign(50%) * 1deg))'],
  ];
  // where it is a share of something, as a stop's position, a colour's
  // lightness or a red channel, it stands
  const taken: [string, string][] = [
    ['background-image', 'linear-gradient(red calc(sign(50%) * 10px), blue)'],
    ['filter', 'hue-rotate(calc(10deg))'],
    ['offset-rotate', 'calc(10deg)'],
    ['color', 'hsl(10deg calc(sign(50%) * 50%) 43%)'],
    ['color', 'hsl(calc(10) 82% 43%)'],
  ];
  const out = await answers([...refused, ...taken]);
  assert.deepEqual(
    out.slice(0, refused.length).map((a, i) => [...refused[i], ...a]),
    refused.map((c) => [...c, '', '', '', false]),
  );
  for (const [i, c] of taken.entries()) {
    const [setter, , , supports] = out[refused.length + i];
    assert.deepEqual([setter, supports], ['set', true], c.join(': '));
  }
});
