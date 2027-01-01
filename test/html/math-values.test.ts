// Math functions as a specified value keeps them (CSS Values 4, 10):
// `specifiedMath` parses one, checks its types against the property's,
// simplifies what needs no layout and serializes it as Chrome does, and
// refuses what is wrong with it; a value it cannot judge is left as
// written. WPT's `css/css-values/` holds the rest.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { cleanup } from 'react-x11/test';

import {
  progressOf,
  specifiedMath,
  unboundedClamps,
} from '../../src/html/css/math.js';
import {
  parseMathChannel,
  parseMathNumberWith,
} from '../../src/html/css/calc.js';
import { specifiedValue } from '../../src/html/css/specified.js';
import {
  parseLength,
  parseNumber,
  resolve,
} from '../../src/html/css/values.js';
import type { UnitContext } from '../../src/html/css/values.js';

const UNITS: UnitContext = { em: 16, rem: 16, vw: 800, vh: 600, scale: 1 };
import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { boxOf, render, scriptedPage, view } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

test('a math function is simplified as far as values that need no layout go', () => {
  const cases: [string, string, string][] = [
    ['opacity', 'cos(0)', 'calc(1)'],
    ['opacity', 'round(1.5)', 'calc(2)'],
    ['width', 'round(10px, 3px)', 'calc(9px)'],
    ['height', 'round(up, 10px, 3px)', 'calc(12px)'],
    ['rotate', 'atan2(1, 1)', 'calc(45deg)'],
    ['transition-delay', 'calc(1000ms)', 'calc(1s)'],
    ['width', 'calc(1in)', 'calc(96px)'],
    ['width', 'hypot(3px, 4px)', 'calc(5px)'],
    ['width', 'clamp(1px, 2px, 3px)', 'calc(2px)'],
    ['opacity', 'pow(2, 3)', 'calc(8)'],
    ['width', 'calc(1px + 1%)', 'calc(1% + 1px)'],
    ['width', 'min(10px, 1em)', 'min(10px, 1em)'],
    ['width', 'calc(infinity * 1px)', 'calc(infinity * 1px)'],
    ['opacity', 'calc(NaN)', 'calc(NaN)'],
    [
      'orphans',
      'calc(pow(2, sign(1em - 18px)))',
      'calc(pow(2, sign(1em - 18px)))',
    ],
    ['letter-spacing', 'clamp(10px, 35px /* foo */, 30px)', 'calc(30px)'],
  ];
  for (const [prop, value, expected] of cases) {
    assert.equal(specifiedMath(prop, value), expected, `${prop}: ${value}`);
  }
});

test('what is wrong with one, its syntax or its types, is refused, and what it cannot judge is left', () => {
  for (const [prop, value] of [
    ['opacity', 'round(1, , 2)'],
    ['opacity', 'round(0px)'],
    ['width', 'mod(1px)'],
    ['width', 'calc(1px * 1px)'],
    ['width', 'calc(1px + 2)'],
    ['animation-duration', 'calc(sign(50%) * 1s)'],
    ['width', 'calc(1px+2px)'],
  ]) {
    assert.equal(specifiedMath(prop, value), null, `${prop}: ${value}`);
  }
  for (const [prop, value] of [
    ['width', 'calc(anchor(top) + 1px)'],
    ['background-position', 'calc(2px + 3px) calc(4px + 5px)'],
    ['scroll-margin-top', 'calc(1px + 1px)'],
    ['width', '10px'],
  ]) {
    assert.equal(specifiedMath(prop, value), undefined, `${prop}: ${value}`);
  }
});

test('a property that takes one value takes nothing after a math function, and a tab size is a number or a length', () => {
  // WPT's calc-numbers and calc-letter-spacing: kept as written, such a
  // value took the place of the one before it and the cascade read nothing
  for (const [prop, value] of [
    ['letter-spacing', 'calc(10px) bla'],
    ['letter-spacing', 'calc(bla) 10px'],
    ['tab-size', 'calc(10px) bla'],
    ['opacity', 'calc(2 / 4) * 1px'],
    ['width', 'calc(10px) /* a comment */ 2px'],
    ['tab-size', 'calc(100%)'],
    ['tab-size', 'calc(1 + 1px)'],
  ]) {
    assert.equal(specifiedMath(prop, value), null, `${prop}: ${value}`);
  }
  assert.equal(
    specifiedMath('width', 'calc(10px) /* a comment */'),
    'calc(10px)',
  );
  assert.equal(specifiedMath('tab-size', 'calc(2 * 3)'), 'calc(6)');
  assert.equal(specifiedMath('tab-size', 'calc(2 * -4)'), 'calc(-8)');
  assert.equal(specifiedMath('tab-size', 'calc(1px + 1px)'), 'calc(2px)');
  // what may be more than the function is the property's own to read
  for (const [prop, value] of [
    ['scale', 'calc(2) 3'],
    ['rotate', 'calc(10deg) x'],
    ['text-indent', 'calc(10px) hanging'],
    ['transition-duration', 'calc(1s), 2s'],
  ]) {
    assert.equal(specifiedMath(prop, value), undefined, `${prop}: ${value}`);
  }
});

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a tab size and an opacity a math function comes to are computed, a tab size held at nought',
  async () => {
    const page = await scriptedPage(
      `<div id="e"></div><script>
      var e = document.getElementById('e'), r = [];
      for (var v of ['calc(2 * 3)', 'calc(2 * -4)', 'calc(2 / 4)', 'calc(-10px)']) {
        e.style.tabSize = v;
        r.push(getComputedStyle(e).tabSize);
      }
      e.style.tabSize = '12345';
      e.style.tabSize = 'calc(10px) bla';
      r.push(e.style.tabSize, getComputedStyle(e).tabSize);
      e.style.opacity = 'calc(90%)';
      r.push(getComputedStyle(e).opacity);
      e.style.opacity = 'calc(2 / 4) * 1px';
      r.push(getComputedStyle(e).opacity);
      console.log('out ' + JSON.stringify(r));
    </script>`,
    );
    const out = JSON.parse(await page.until('out'));
    page.result.unmount();
    assert.deepEqual(out, [
      '6',
      '0',
      '0.5',
      '0px',
      '12345',
      '12345',
      '0.9',
      '0.9',
    ]);
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  "a page's el.style keeps a math function simplified, and nothing of an invalid one",
  async () => {
    const page = await scriptedPage(
      `<div id="e"></div><script>
      var e = document.getElementById('e'), r = [];
      e.style.width = 'round(10px, 3px)';
      r.push(e.style.width);
      e.style.width = 'mod(1px)';
      r.push(e.style.width);
      e.style.opacity = 'cos(0)';
      r.push(e.style.opacity, getComputedStyle(e).opacity);
      console.log('out ' + JSON.stringify(r));
    </script>`,
    );
    const out = JSON.parse(await page.until('out'));
    page.result.unmount();
    assert.deepEqual(out, ['calc(9px)', 'calc(9px)', 'calc(1)', '1']);
  },
);

test('a calculation in line-height, font-stretch, a weight and a miter limit is typed and simplified, takes nothing after it, and reads as the number it comes to', async (t) => {
  // each row is Chrome's: what el.style keeps, '' for none, and what the
  // same declaration in a rule computes to (WPT's css-fonts/variations/
  // font-shorthand and font-stretch)
  if (!SCRIPTS_CONTAINED) return t.skip('no contained realm');
  const cases = [
    ['line-height', 'calc(1.1 * 3)', 'calc(3.3)', '52.8px'],
    ['line-height', 'calc(1) 1', '', 'normal'],
    ['line-height', 'calc(-1)', 'calc(-1)', '0px'],
    ['line-height', 'calc(1em * 2)', 'calc(2em)', '32px'],
    ['line-height', 'calc(10% * 2)', 'calc(20%)', '3.2px'],
    ['line-height', 'calc(1px + 1)', '', 'normal'],
    ['font-stretch', 'calc(100%) 100%', '', '100%'],
    ['font-stretch', 'calc(-5%)', 'calc(-5%)', '0%'],
    ['font-stretch', 'calc(5%*2)', 'calc(10%)', '10%'],
    ['font-stretch', 'calc(5px)', '', '100%'],
    ['font-stretch', 'calc(5)', '', '100%'],
    ['stroke-miterlimit', 'calc(1.1 * 3)', 'calc(3.3)', '3.3'],
    ['stroke-miterlimit', 'calc(-1)', 'calc(-1)', '0'],
    ['stroke-miterlimit', 'calc(1px)', '', '4'],
    ['stroke-miterlimit', 'calc(1) 1', '', '4'],
    ['font-weight', 'calc(900.7 - 200.1 * 2)', 'calc(500.5)', '500.5'],
    [
      'font',
      'calc(900.7 - 200.1 * 2) 12px Arial',
      'calc(500.5) 12px Arial',
      '500.5 12px Arial',
    ],
    [
      'font',
      '12px/calc(1.1 * 3) Arial',
      '12px / calc(3.3) Arial',
      '12px / 39.6px Arial',
    ],
  ];
  const page = await scriptedPage(
    `<div id="t"></div><script>
      const t = document.getElementById('t');
      const sheet = document.head.appendChild(document.createElement('style'));
      const out = ${JSON.stringify(cases)}.map(([name, value]) => {
        t.style.cssText = '';
        sheet.textContent = '';
        t.style.setProperty(name, value);
        const kept = t.style.getPropertyValue(name);
        t.style.cssText = '';
        sheet.textContent = '#t { font-size: 16px; ' + name + ': ' + value + ' }';
        const read = getComputedStyle(t).getPropertyValue(name);
        return [name, value, kept, read, CSS.supports(name, value)];
      });
      console.log('out ' + JSON.stringify(out));
    </script>`,
  );
  assert.deepEqual(
    JSON.parse(await page.until('out')),
    cases.map(([name, value, kept, read]) => [name, value, kept, read, !!kept]),
  );
  page.result.unmount();
});

test('a percentage times a length and over another is the share it comes to, which layout resolves', () => {
  // CSS Values 4, 10.8.1: `20% * 0.5em / 1px` is 160% in a 16px font, and
  // `20% / 0.5em * 1px` 2.5%; a quotient by a percentage is a different
  // value at every width, and none here
  assert.deepEqual(parseLength('calc(20% * 0.5em / 1px)', UNITS), {
    pct: 160,
    px: 0,
  });
  assert.deepEqual(parseLength('calc(20% / 0.5em * 1px)', UNITS), {
    pct: 2.5,
    px: 0,
  });
  assert.deepEqual(parseLength('calc(1px * (10% + 2px) / 1px)', UNITS), {
    pct: 10,
    px: 2,
  });
  // a length times a length over a percentage is a length, of what the
  // percentage is of (CSS Values 4, 10.7.2)
  assert.equal(
    resolve(parseLength('calc(52px * 1px / 10%)', UNITS)!, 400),
    1.3,
  );
  assert.equal(parseLength('calc(10% * 10%)', UNITS), null);
});

test("a clamp()'s bound of none bounds nothing: it is the min() or the max() of the other two, as specified and as computed", () => {
  // CSS Values 5, 9.2; WPT css/css-values/clamp-length-serialize,
  // clamp-partial-serialize.tentative, clamp-length-invalid
  const cases: [string, string, string | null][] = [
    ['width', 'clamp(none, 33px, 30px)', 'calc(30px)'],
    ['width', 'clamp(33px, 30px, none)', 'calc(33px)'],
    ['width', 'clamp( none , 30px , none )', 'calc(30px)'],
    ['margin-top', 'clamp(none, 2px, 3em)', 'min(2px, 3em)'],
    ['margin-top', 'clamp(1em, 2px, none)', 'max(1em, 2px)'],
    [
      'margin-top',
      'clamp(1px, 2px, clamp(none, 4px, 5em))',
      'clamp(1px, 2px, min(4px, 5em))',
    ],
    ['letter-spacing', 'clamp(none, none, none)', null],
    ['z-index', 'clamp(10, -none, 20)', null],
    ['width', 'min(none, 1px)', null],
  ];
  assert.deepEqual(
    cases.map(([property, value]) => [
      property,
      value,
      specifiedMath(property, value),
    ]),
    cases,
  );
  // and a computed one, a length's, a number's and a channel's
  assert.equal(parseLength('clamp(none, 30px, 33px)', UNITS), 30);
  assert.equal(parseLength('clamp(35px, 30px, none)', UNITS), 35);
  assert.equal(parseNumber('clamp(none, 33, 30)'), 30);
  assert.equal(parseNumber('round(none, 3)'), null);
  assert.deepEqual(parseMathChannel('clamp(none, 30, none)'), {
    value: 30,
    unit: '',
  });
  assert.equal(
    unboundedClamps('rgb(clamp(none, r, clamp(3, g, none)) 0 0)'),
    'rgb(min(r, max(3, g)) 0 0)',
  );
});

test("a transform's function takes a math function in an argument, typed as the function takes it", () => {
  assert.equal(
    specifiedMath('transform', 'rotate(asin(1))'),
    'rotate(calc(90deg))',
  );
  assert.equal(
    specifiedMath(
      'transform',
      'rotate(acos(0)) translate(round(10px, 3px), 5%)',
    ),
    'rotate(calc(90deg)) translate(calc(9px), 5%)',
  );
  assert.equal(specifiedMath('transform', 'rotate(asin(1deg))'), null);
  assert.equal(specifiedMath('transform', 'rotate(min(1deg, 2))'), null);
  assert.equal(specifiedMath('transform', 'rotate(45deg)'), undefined);
  assert.equal(specifiedMath('transform', 'foo(calc(1px))'), undefined);
});

test('sibling-index() and sibling-count() are numbers of no argument in a math function as specified, simplified around', () => {
  // CSS Values 5, 9. A value with one was kept as written whatever it said,
  // `sibling-index(1)` and `calc(1px * sibling-index())` in an angle among
  // them (WPT's calc-sibling-function-parsing)
  const kept: [string, string, string][] = [
    ['left', 'calc(1px * sibling-index( ))', 'calc(1px * sibling-index())'],
    ['z-index', 'calc(sibling-index())', 'sibling-index()'],
    ['z-index', 'sibling-count()', 'sibling-count()'],
    [
      'rotate',
      'calc(sibling-index() * 2rad * pi)',
      'calc(360deg * sibling-index())',
    ],
    [
      'rotate',
      'calc(1turn * sibling-count())',
      'calc(360deg * sibling-count())',
    ],
    [
      'animation-duration',
      'calc(250ms * sibling-index())',
      'calc(0.25s * sibling-index())',
    ],
  ];
  for (const [prop, value, expected] of kept) {
    assert.equal(specifiedValue(prop, value), expected, `${prop}: ${value}`);
  }
  const refused: [string, string][] = [
    ['left', 'calc(1px * sibling-index(100px))'],
    ['left', 'calc(10 * sibling-index())'],
    ['z-index', 'sibling-count(1)'],
    ['rotate', 'calc(1px * sibling-index())'],
    ['opacity', 'calc(1ms * sibling-index())'],
  ];
  for (const [prop, value] of refused) {
    assert.equal(specifiedValue(prop, value), null, `${prop}: ${value}`);
  }
});

test('a colour whose channel counts the element’s siblings is kept in its canonical form, and refused where the count is of no channel’s type', async (t) => {
  // each row is Chrome's: what el.style keeps, '' for none, and what it
  // computes to of the second of two children (WPT's alpha-color-parsing-valid)
  if (!SCRIPTS_CONTAINED) return t.skip('no contained realm');
  const cases = [
    [
      'alpha(from green / calc(sibling-index() * 0.2))',
      'alpha(from green / calc(0.2 * sibling-index()))',
      'color(srgb 0 0.501961 0 / 0.4)',
    ],
    [
      'rgb(from green calc(sibling-index() * 2) g b)',
      'rgb(from green calc(2 * sibling-index()) g b)',
      'color(srgb 0.0156863 0.501961 0)',
    ],
    [
      'rgb(1 2 3 / calc(sibling-index() * 0.2))',
      'rgb(1 2 3 / calc(0.2 * sibling-index()))',
      'rgba(1, 2, 3, 0.4)',
    ],
    [
      'rgb(calc(sibling-index() * 10) 2 3)',
      'rgb(calc(10 * sibling-index()) 2 3)',
      'rgb(20, 2, 3)',
    ],
    [
      'hsl(calc(sibling-count() * 10) 20% 30%)',
      'hsl(calc(10 * sibling-count()) 20 30)',
      'rgb(92, 71, 61)',
    ],
    [
      'color(srgb calc(sibling-index() * 0.1) 0 0)',
      'color(srgb calc(0.1 * sibling-index()) 0 0)',
      'color(srgb 0.2 0 0)',
    ],
    [
      'oklch(calc(sibling-index() * 0.1) 0.1 20)',
      'oklch(calc(0.1 * sibling-index()) 0.1 20)',
      'oklch(0.2 0.1 20)',
    ],
    [
      'color-mix(in srgb, red calc(sibling-index() * 10%), blue)',
      'color-mix(in srgb, red calc(10% * sibling-index()), blue)',
      'color(srgb 0.2 0 0.8)',
    ],
    ['rgb(sibling-index() 2 3)', 'rgb(sibling-index() 2 3)', 'rgb(2, 2, 3)'],
    [
      'hwb(sibling-index() 10% 10%)',
      'hwb(sibling-index() 10 10)',
      'rgb(230, 32, 26)',
    ],
    [
      'rgb(1 2 3 / sibling-index())',
      'rgb(1 2 3 / sibling-index())',
      'rgb(1, 2, 3)',
    ],
    ['rgb(calc(sibling-index() * 1px) 2 3)', '', 'rgba(0, 0, 0, 0)'],
  ];
  const page = await scriptedPage(
    `<main><p></p><div id="t"></div></main><script>
      const t = document.getElementById('t');
      console.log('out ' + JSON.stringify(${JSON.stringify(cases)}.map(([value]) => {
        t.style.backgroundColor = '';
        t.style.backgroundColor = value;
        return [value, t.style.backgroundColor, getComputedStyle(t).backgroundColor];
      })));
    </script>`,
  );
  assert.deepEqual(JSON.parse(await page.until('out')), cases);
  page.result.unmount();
});

test('progress() is a math function as specified: three arguments of one type and no more than one dimension, held to its span but where no-clamp says', () => {
  // CSS Values 5, 10.1. `progress()` was no function the specified value
  // knew, so every one was kept as written, `progress()` and
  // `progress(from 1, 0)` among them (WPT's progress-invalid and
  // progress-serialize)
  const refused = [
    'progress()',
    'progress(1, 0)',
    'progress(from 1, 0)',
    'progress(to,,,,)',
    'progress(no-clamp)',
    'progress(no-clamp, 1, 0, 1)',
    'progress(1 no-clamp, 0, 1)',
    'progress(5%, 0px, 10px)',
    'progress(10px * 10px, 10px * 10px, 10px * 10px)',
  ];
  for (const v of refused) assert.equal(specifiedMath('opacity', v), null, v);
  assert.equal(
    specifiedMath('letter-spacing', 'calc(1px * progress(10deg, 0, 10))'),
    null,
  );
  const cases: [string, string, string][] = [
    ['opacity', 'progress(100px, 0px, 100px)', 'calc(1)'],
    ['opacity', 'progress(10em, 0px, 10em)', 'progress(10em, 0px, 10em)'],
    [
      'opacity',
      'progress(no-clamp 10em, 0px, 10rem)',
      'progress(no-clamp 10em, 0px, 10rem)',
    ],
    ['opacity', 'progress(1%, (10% - 10%), 100%)', 'calc(0.01)'],
    ['opacity', 'calc(0.5 * progress(200px, 0px, 100px))', 'calc(0.5)'],
    ['opacity', 'calc(0.5 * progress(no-clamp 200px, 0px, 100px))', 'calc(1)'],
    ['opacity', 'progress(2rad, 1rad, 1rad)', 'calc(0)'],
    ['opacity', 'progress(no-clamp 2rad, 1rad, 1rad)', 'calc(infinity)'],
    ['opacity', 'progress(no-clamp 0rad, 1rad, 1rad)', 'calc(-infinity)'],
    ['width', 'calc(50px * progress(100px, 0px, 100px))', 'calc(50px)'],
  ];
  for (const [prop, value, want] of cases) {
    assert.equal(specifiedMath(prop, value), want, value);
  }
  // and the same value computed
  assert.equal(progressOf(5, 0, 10), 0.5);
  assert.equal(progressOf(15, 0, 10), 1);
  assert.equal(progressOf(15, 0, 10, 'no-clamp'), 1.5);
  assert.equal(progressOf(1, 1, 1, 'no-clamp'), 0);
  assert.equal(parseNumber('progress(no-clamp -10px, 0px, 10px)'), -1);
  assert.equal(parseNumber('progress(-10px, 0px, 10px)'), 0);
});

test('calc-mix() is a weighted sum of values of one type, as specified and as computed', async () => {
  // CSS Values 5, 6.3 (WPT's calc-mix-invalid, -serialize and -computed)
  const refused = [
    'calc-mix()',
    'calc-mix(1, )',
    'calc-mix(0,, 0)',
    'calc-mix(1 50, 3)',
    'calc-mix(1 150%, 3)',
    'calc-mix(1 -50%, 3)',
    'calc-mix(1px 50%, 3px 50%)',
    'calc-mix(1% 50%, 3 50%)',
  ];
  for (const v of refused) assert.equal(specifiedMath('scale', v), null, v);
  const cases: [string, string, string][] = [
    ['scale', 'calc-mix(1 25%, 3 25%, 5 50%)', 'calc(3.5)'],
    // a weight left out is an even share of what the others leave, and
    // those past 100% are brought down to it
    ['scale', 'calc-mix(1, 3, 5 50%)', 'calc(3.5)'],
    ['scale', 'calc-mix(1 75%, 3 75%, 5, 7)', 'calc(2)'],
    ['scale', 'calc-mix(1 25%, 3 25%)', 'calc(1)'],
    [
      'text-indent',
      'calc-mix(10px 75%, 3em 75%, 5em)',
      'calc-mix(10px 50%, 3em 50%)',
    ],
    ['text-indent', 'calc-mix(1% * sibling-index() 0%, 3px 0%)', 'calc(0%)'],
    // a weight only the element says leaves the mix as it was written
    [
      'scale',
      'calc-mix(1 calc(50% * sibling-index()), 3)',
      'calc-mix(1 calc(50% * sibling-index()), 3)',
    ],
    ['scale', 'calc-mix(1 calc(150%), 3)', 'calc-mix(1 calc(150%), 3)'],
  ];
  for (const [prop, value, want] of cases) {
    assert.equal(specifiedMath(prop, value), want, value);
  }
  const { node } = await render(
    '<style>body{margin:0;font-size:10px}</style>' +
      '<div id="a" style="width:calc-mix(10em 50%, 30px 50%)"></div>' +
      '<div id="b" style="width:calc(10px + calc-mix(10% 50%, 30% 50%))"></div>' +
      '<div id="c" style="width:calc-mix(100px calc(150%), 300px 100%)"></div>' +
      '<div id="d" style="width:calc-mix(min(50%, 300px) 25%, 40px)"></div>',
    400,
  );
  const el = view(node);
  assert.deepEqual(
    [...'abcd'].map((id) => boxOf(el, id).width),
    [65, 90, 200, 80],
  );
});

test('NaN, a nought below nought and a base of 1 come through the math functions as CSS has them', () => {
  // CSS Values 4, 10.3.1, 10.6 and 10.9 (WPT's hypot-pow-sqrt-computed,
  // exp-log-compute and signed-zero)
  const cases: [string, string][] = [
    ['pow(NaN, 0)', 'calc(NaN)'],
    ['hypot(infinity, NaN)', 'calc(NaN)'],
    ['log(2, 1)', 'calc(NaN)'],
    ['calc(1 / log(1, 0.5))', 'calc(infinity)'],
    ['clamp(-1, 1 / sign(mod(-1, -1)), 1)', 'calc(-1)'],
    ['clamp(-1, 1 / sign(rem(-1, -1)), 1)', 'calc(-1)'],
  ];
  for (const [value, want] of cases) {
    assert.equal(specifiedMath('scale', value), want, value);
  }
  for (const v of ['pow(nan, 0)', 'hypot(infinity, nan)', 'log(2, 1)']) {
    assert.equal(parseNumber(v), 0, v);
  }
  // a factor of 1 is kept, as it is written
  assert.equal(
    specifiedMath('left', 'calc(0px - 1 * (min(20%, 20px) - 10px))'),
    'calc(0px - (1 * (-10px + min(20%, 20px))))',
  );
});

test("a calculation reads the element's own units in fr, orphans, a line height's percentage and the root's rlh", async () => {
  const { node } = await render(
    '<!DOCTYPE html><html><style>:root{line-height:30px;padding-left:2rlh}body{margin:0;font-size:20px}</style>' +
      '<div style="display:grid;width:300px;grid-template-columns:' +
      'calc(1fr + 1fr * sign(1em - 10px)) 1fr">' +
      '<div id="a"></div><div id="b"></div></div>' +
      // 10% of the font's size over a pixel is 2
      '<div id="c" style="font-size:20px;line-height:calc(10% / 1px)">x</div>',
    500,
  );
  const el = view(node);
  assert.equal(boxOf(el, 'a').x, 60);
  assert.equal(boxOf(el, 'a').width, 200);
  assert.equal(boxOf(el, 'b').width, 100);
  assert.equal(boxOf(el, 'c').height, 40);
});

test('progress() is where a value is between two, held to them, and a border-image-slice takes a math function in its units', async (t) => {
  if (!SCRIPTS_CONTAINED)
    return t.skip('scripts need --experimental-vm-modules');
  const page = await scriptedPage(
    `<style>:root { font-size: 10px }</style><div id="e"></div><script>
    var e = document.getElementById('e');
    var out = [];
    for (var v of ['calc(sign(20rem - 20px) * 180)', 'calc(progress(10rem, 20px, 100px) * 180%)',
                   'calc(progress(60px, 20px, 100px) * 100)', 'calc(progress(1px, 1px, 1px) * 4) fill']) {
      e.style.borderImageSlice = v;
      out.push(getComputedStyle(e).borderImageSlice);
    }
    console.log('out ' + JSON.stringify(out));</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, ['180', '180%', '50', '0 fill']);
});

test('a zero below nought in a relative unit keeps its sign, as specified and as computed', async (t) => {
  // CSS Values 4, 10.9: `sign(-0em)` is -0, and `1 / sign(-0em)` an
  // infinity below nought, which a clamp holds at its least; written into
  // a dimension's text as `0em`, every such zero was above nought
  const em = (token: string): number | null => {
    const len = parseLength(token, UNITS);
    return typeof len === 'number' ? len : null;
  };
  assert.ok(Object.is(parseMathNumberWith('sign(-0em)', em), -0));
  assert.ok(Object.is(parseMathNumberWith('sign(-0px)', em), -0));
  assert.equal(parseMathNumberWith('clamp(-1, 1 / sign(-0em), 1)', em), -1);
  assert.equal(
    specifiedMath('scale', 'clamp(-1, calc(1 / sign(sign(-0em))), 1)'),
    'clamp(-1, 1 / sign(sign(-0em)), 1)',
  );
  if (!SCRIPTS_CONTAINED)
    return t.skip('scripts need --experimental-vm-modules');
  const page = await scriptedPage(
    '<div id="e" style="scale: clamp(-1, calc(1 / sign(-0em)), 1)"></div>' +
      '<script>console.log("out " + getComputedStyle(document.getElementById("e")).scale);</script>',
  );
  const out = await page.until('out');
  page.result.unmount();
  assert.equal(out, '-1');
});

test('a percentage in a number a calculation makes is of the base layout knows', () => {
  // CSS Values 4, 10.9 and 10.7.2 (WPT's calc-percentage-in-number-
  // functions): `calc(100% / round(100% / 100px))` was no length, and
  // `round(100% / 100px)` no number
  const ctx = { em: 16, rem: 16, vw: 8, vh: 6, scale: 1 } as UnitContext;
  const cases: [string, number][] = [
    ['calc(100% / round(100% / 100px))', 100],
    ['calc(100% / sqrt(100% / 25px))', 100],
    ['calc(100% * mod(100% / 160px, 1))', 200],
    ['calc(1px * round(100% / 100px))', 4],
  ];
  for (const [v, px] of cases) {
    const len = parseLength(v, ctx)!;
    assert.ok(len !== null, v);
    assert.equal(resolve(len, 400), px, v);
    assert.equal(specifiedValue('width', v) !== null, true, v);
  }
});

test('an infinite angle is a whole number of turns, an infinite time past a million seconds, and NaN beside a percentage is NaN', async () => {
  // CSS Values 4, 10.9 (WPT's calc-infinity-nan-computed)
  const { parseAngle } = await import('../../src/html/css/transform.js');
  const { parseTime } = await import('../../src/html/css/animation.js');
  const { resolve } = await import('../../src/html/css/values.js');
  // clamped to the largest length it turned 268 degrees
  for (const v of ['calc(infinity * 1deg)', 'calc(-infinity * 1turn)']) {
    assert.strictEqual(Math.abs(parseAngle(v)! % 360), 0, v);
  }
  assert.ok(parseTime('calc(infinity * 1s)')! >= 1e9);
  assert.ok(parseTime('calc(-infinity * 1s)')! <= -1e9);
  // NaN is what the comparison comes to, which is 0 as it is used
  const { parseMath } = await import('../../src/html/css/calc.js');
  const px = (t: string): number | null =>
    /px$/.test(t) ? Number(t.slice(0, -2)) : null;
  const nan = parseMath('max(50%, NaN * 1px)', px)!;
  assert.strictEqual(resolve(nan, 400), 0);
});

test('a percentage of nothing compares as a number does, and a color-scheme is read whole', () => {
  // opacity's percentage is a fraction, so min() and clamp() of them come
  // to one (WPT's opacity-valid); a length's is of a base that may be
  // negative, and stays a comparison
  assert.strictEqual(specifiedValue('opacity', 'min(50%, 0%)'), 'calc(0%)');
  assert.strictEqual(
    specifiedValue('opacity', 'clamp(50%, 80%, 70%)'),
    'calc(70%)',
  );
  assert.notStrictEqual(specifiedValue('width', 'min(50%, 0%)'), 'calc(0%)');
  // every word is read, and `only` is last (WPT's color-scheme-invalid,
  // color-scheme-valid)
  assert.strictEqual(specifiedValue('color-scheme', 'light normal'), null);
  assert.strictEqual(specifiedValue('color-scheme', 'light inherit'), null);
  assert.strictEqual(
    specifiedValue('color-scheme', 'only light dark'),
    'light dark only',
  );
});

/** What `script`, a function's body, comes to in a page of `body`. */
async function answered(body: string, script: string): Promise<unknown> {
  const page = await scriptedPage(
    `${body}<script>console.log('R ' + JSON.stringify((() => {${script}})()))</script>`,
  );
  return JSON.parse(await page.until('R '));
}

test(
  "an if()'s style() compares as the element computes, and ident(), inherit() and random-item() are read by their grammar",
  { skip: !SCRIPTS_CONTAINED && 'no contained script engine' },
  async () => {
    // WPT's if-conditionals, if-cycle, sibling-function-if-style-query,
    // ident-function-*, inherit-function-*, random-in-ident and
    // random-item-nested
    const body =
      '<style>' +
      '@property --c { syntax: "<color>"; inherits: true; initial-value: blue }' +
      '@property --l { syntax: "<length>"; inherits: false; initial-value: 3px }' +
      '#o { --i: outer } #e { font-size: 20px; --x: 3 }</style>' +
      '<div id="o"><p></p><div id="e"></div></div>';
    const read =
      'const e = document.getElementById("e"); return cases.map(([own, prop, value]) => {' +
      ' e.style.cssText = own; const n = e.style.length; e.style.setProperty(prop, value);' +
      ' return e.style.length === n ? null : getComputedStyle(e).getPropertyValue(prop) })';
    const conditions: [string, string, boolean][] = [
      // a registered property's values are its type's
      ['--c: green', 'style(--c: #008000)', true],
      ['--l: 2em', 'style(--l: 40px)', true],
      ['--x: 1.0', 'style(--x: 1)', false],
      // a keyword is what it comes to here
      ['--i: outer', 'style(--i: inherit)', true],
      ['--i: inner', 'style(--i: unset)', false],
      ['--l: 3px', 'style(--l: unset)', true],
      // a range is in the element's units, and may count its siblings
      ['', 'style(10em > 199px)', true],
      ['', 'style(sibling-index() = 2)', true],
      ['', 'style(random(1, 10) < random(11, 30))', true],
      // a var() of nothing matches nothing, and a condition may be one
      ['', 'style(--none: var(--none))', false],
      ['--else: else', 'var(--else)', true],
      // what is no condition holds nowhere
      ['', 'style(--x) and invalid', false],
    ];
    const values: [string, string, string | null][] = [
      ['--r', 'if(style(--x): a; else: b!)', null],
      ['view-transition-name', 'ident(3 "a")', '\\33 a'],
      ['color', 'inherit(--none, {rgb(1, 2, 3)})', 'rgb(1, 2, 3)'],
      ['color', 'random-item({fixed 0}, rgb(1, 2, 3), blue)', 'rgb(1, 2, 3)'],
      ['width', 'attr(data-foo &, 30px)', '30px'],
      // and what is none as it is parsed
      ['view-transition-name', 'ident()', null],
      ['view-transition-name', 'ident(a, b)', null],
      ['view-transition-name', 'ident(a {})', null],
      ['left', 'inherit(, 1px)', null],
      ['color', 'inherit(--x, red {})', null],
    ];
    const cases = [
      ...conditions.map(([own, test]) => [
        own,
        '--r',
        `if(${test}: yes; else: no)`,
      ]),
      ...values.map(([prop, value]) => ['', prop, value]),
      ['', 'animation-name', 'ident("a" random(1, 999))'],
    ];
    const got = (await answered(
      body,
      `const cases = ${JSON.stringify(cases)}; ${read}`,
    )) as (string | null)[];
    const name = got.pop();
    assert.deepEqual(
      got.map((v, i) => `${cases[i][0]} ${cases[i][2]} = ${v}`),
      [
        ...conditions.map(
          ([own, , yes], i) => `${own} ${cases[i][2]} = ${yes ? 'yes' : 'no'}`,
        ),
        ...values.map(([, value, to]) => ` ${value} = ${to}`),
      ],
    );
    assert.match(name!, /^a\d+$/);
    // the units are the element's in a document that registers nothing too
    assert.equal(
      await answered(
        '<div id="e" style="font-size: 20px; --r: if(style(10em > 199px): yes; else: no)"></div>',
        'return getComputedStyle(document.getElementById("e")).getPropertyValue("--r")',
      ),
      'yes',
    );
  },
);

test(
  "a position's logical sides are the writing mode's, and a ::part() rule's attr() and siblings are its host's",
  { skip: !SCRIPTS_CONTAINED && 'no contained script engine' },
  async () => {
    // WPT's position-computed, attr-pseudo-element-originating and
    // tree-scoped-sibling-function
    const modes: [string, string][] = [
      ['', '0% 0%'],
      ['direction: rtl; ', '100% 0%'],
      ['writing-mode: vertical-rl; ', '100% 0%'],
      ['writing-mode: vertical-lr; direction: rtl; ', '0% 100%'],
      ['writing-mode: sideways-lr; ', '0% 100%'],
    ];
    const styles = [
      ...modes.map(([mode]) => `${mode}object-position: x-start y-start`),
      'object-position: y-end 20% x-end 10px',
    ];
    assert.deepEqual(
      await answered(
        // a `revert-rule` ahead of them, which styles the part once more
        '<style>#h::part(--p) { color: revert-rule;' +
          ' width: attr(data-w type(<length>), 1px);' +
          ' order: sibling-index() }</style><img id="i">' +
          '<div id="h" data-w="30px"><template shadowrootmode="open">' +
          '<i></i><b part="--p" data-w="5px"></b></template></div>',
        `const i = document.getElementById('i'), h = document.getElementById('h');
        const out = ${JSON.stringify(styles)}.map((s) => {
          i.style.cssText = s; return getComputedStyle(i).objectPosition });
        const part = () => { const s = getComputedStyle(h.shadowRoot.querySelector('b'));
          return s.order + ' ' + s.width };
        out.push(part()); h.setAttribute('data-w', '40px'); out.push(part());
        return out;`,
      ),
      [
        ...modes.map(([, at]) => at),
        'calc(100% - 10px) 80%',
        '1 30px',
        '1 40px',
      ],
    );
  },
);

test(
  "a frame's viewport units leave out the scrollbars its root always shows",
  { skip: !SCRIPTS_CONTAINED && 'no contained script engine' },
  async () => {
    // WPT's viewport-units-scrollbars-compute
    const page = await scriptedPage(
      `<iframe id="f" style="width: 200px; height: 100px"></iframe><script>
      const f = document.getElementById('f'), d = f.contentDocument;
      const at = (flow) => { d.body.innerHTML = '<style>* { margin: 0 } html { overflow: ' + flow +
        ' } div { height: 100vw }</style><div></div>';
        return f.contentWindow.getComputedStyle(d.querySelector('div')).height };
      console.log('R ' + [at('visible'), at('scroll')].join());</script>`,
      5000,
      {},
      1,
      undefined,
      {},
      { scrollbars: 'classic' },
    );
    const line = await page.until('R ');
    const [all, less] = line.split(',').map(parseFloat);
    assert.equal(all, 200);
    assert.ok(less < all && less > 150, `${less}`);
  },
);
