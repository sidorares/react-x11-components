// `random()` (CSS Values 5, 8.2): what a call comes to for its base value,
// which calls share a base value, what makes one none, and the cascade and
// `el.style` taking it. WPT's `css/css-values/random-*` holds the rest.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import {
  randomValue,
  resolveRandoms,
  validRandoms,
} from '../../src/html/css/random.js';
import { specifiedValue } from '../../src/html/css/specified.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = nodeTest;
const scripted = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

test('a call comes to its minimum where its maximum is no more, nothing where either is no finite number, and a step from its minimum', () => {
  assert.equal(randomValue(0.5, 0, 100, null), 50);
  assert.equal(randomValue(0.5, 100, 10, null), 100);
  assert.equal(randomValue(0.5, -10, -100, null), -10);
  assert.ok(Number.isNaN(randomValue(0.5, NaN, 100, null)));
  assert.ok(Number.isNaN(randomValue(0.5, 10, 100, NaN)));
  assert.ok(Number.isNaN(randomValue(0.5, 10, Infinity, null)));
  // an infinite minimum is no more than its maximum
  assert.equal(randomValue(0.5, Infinity, 100, null), Infinity);
  assert.equal(randomValue(0.5, Infinity, Infinity, 10), Infinity);
  // a step of nought or less is none, and an infinite one the minimum
  assert.equal(randomValue(0.5, 40, 50, -5), 45);
  assert.equal(randomValue(0.5, 10, 100, Infinity), 10);
  // 0, 3, … 99: thirty-four values, the eighteenth of them
  assert.equal(randomValue(0.5, 0, 100, 3), 51);
  assert.equal(randomValue(0.99, 0, 10, 5), 10);
  assert.equal(randomValue(0, 0, 10, 5), 0);
});

test('a call is one where its sharing is well formed and its arguments are calculations', () => {
  const valid = [
    'random(0px, 100px)',
    'random(--foo, 0px, 100px, 3px)',
    'random(element-scoped property-index-scoped, 0px, 100px)',
    'random(ua-width-1 element-scoped, 10px, 20%)',
    'random(fixed 0.5, 0px, 100px)',
    'random(fixed calc(2 / 4), 0%, 100%)',
    'random(fixed random(0, 1), 0px, 100px)',
    'random(10 * 100px, 200em / 2)',
    'rgb(from blue r g random(--foo, b, 150 + b))',
  ];
  const invalid = [
    'random()',
    'random(1px)',
    'random(1px, 2px, )',
    'random(foo, 1px, 2px)',
    'random(1px, 2px, 1px foo)',
    'random(--foo --bar, 1px, 2px)',
    'random(fixed -1, 1px, 2px)',
    'random(fixed 0.5px, 1px, 2px)',
    'random(fixed 0.5 auto, 1px, 2px)',
    'random(property-scoped ua-width, 1px, 2px)',
    'random(element-scoped element-scoped, 1px, 2px)',
  ];
  assert.deepEqual(
    valid.filter((v) => !validRandoms(v)),
    [],
  );
  assert.deepEqual(
    invalid.filter((v) => validRandoms(v)),
    [],
  );
});

test('a call is keyed by what it shares by: the property and its place, on its element, where it names nothing', () => {
  const keys: [string, boolean][] = [];
  const base = (key: string, element: boolean): number => {
    keys.push([key, element]);
    return 0.5;
  };
  const resolve = (value: string, property = 'width') =>
    resolveRandoms(value, property, base);
  assert.equal(resolve('random(0px, 100px)'), '50px');
  assert.equal(
    resolve('random(--foo, 0px, 10px) random(property-scoped, 0, 4, 2)'),
    '5px 2',
  );
  assert.equal(resolve('random(element-scoped ua-x, 0deg, 90deg)'), '45deg');
  // a call inside another's arguments comes after it
  assert.equal(
    resolve('random(fixed random(0, 1), 0px, 100px)', 'margin'),
    '50px',
  );
  assert.deepEqual(keys, [
    [' ua-width-1', true],
    ['--foo ', false],
    [' ua-width', false],
    [' ua-x', true],
    [' ua-margin-2', true],
  ]);
  // `fixed` is its own base, held below 1, and asks for none
  keys.length = 0;
  assert.equal(resolve('random(fixed 0.25, 0px, 100px)'), '25px');
  assert.deepEqual(keys, []);
  assert.notEqual(resolve('random(fixed 2, 0, 100)'), '100');
  // units that differ are a calculation of the arguments
  assert.equal(
    resolve('random(10px, 50%)'),
    'max((10px), calc((10px) + 0.5 * ((50%) - (10px))))',
  );
  // what is no finite number is the calculation that writes it
  assert.equal(resolve('random(NaN, 10)'), 'calc(NaN)');
  assert.equal(resolve('random(10, infinity)'), 'calc(NaN)');
  assert.equal(resolve('random(foo, 1px, 2px)'), null);
});

test('a call is specified with its sharing written out and its arguments simplified, and a fixed one of one absolute unit as what it comes to', () => {
  const cases: [string, string, string | null | undefined][] = [
    [
      'width',
      'random(0px, 100px)',
      'random(element-scoped ua-width-1, 0px, 100px)',
    ],
    [
      'width',
      'random(auto, 0px, 100px, 3px)',
      'random(element-scoped ua-width-1, 0px, 100px, 3px)',
    ],
    ['width', 'random(--foo, 0px, 100px)', 'random(--foo, 0px, 100px)'],
    [
      'font-size',
      'random(--foo property-scoped, 0px, 100px)',
      'random(--foo ua-font-size, 0px, 100px)',
    ],
    [
      'height',
      'random(property-scoped element-scoped, 0px, 100px)',
      'random(element-scoped ua-height, 0px, 100px)',
    ],
    [
      'width',
      'random(ua-x element-scoped, 10px, 20%)',
      'random(element-scoped ua-x, 10px, 20%)',
    ],
    ['width', 'random(fixed 0.5, 0px, 100px)', 'calc(50px)'],
    ['width', 'random(fixed 0.5, 0px, 100px, 3px)', 'calc(51px)'],
    [
      'width',
      'random(fixed calc(2 / 4), 0%, 100%)',
      'random(fixed calc(0.5), 0%, 100%)',
    ],
    [
      'width',
      'random(10 * 100px, 200em / 2)',
      'random(element-scoped ua-width-1, 1000px, 100em)',
    ],
    [
      'rotate',
      'random(--foo, 25deg, 1turn, 5deg)',
      'random(--foo, 25deg, 360deg, 5deg)',
    ],
    // keyed by the standard name of an alias
    [
      '-webkit-animation-delay',
      'random(1s, 3s)',
      'random(element-scoped ua-animation-delay-1, 1s, 3s)',
    ],
    // a custom property's is as written, and one of another type is none
    ['--x', 'random(1px, 3px)', undefined],
    ['width', 'random(10deg, 20deg)', null],
  ];
  assert.deepEqual(
    cases.map(([prop, value]) => specifiedValue(prop, value)),
    cases.map(([, , out]) => out),
  );
});

scripted(
  "an element's random() is its own where it names nothing, and shared where it names a dashed ident",
  async () => {
    const page = await scriptedPage(
      `<style>
      .a { width: random(0px, 300000px) }
      .b { width: random(--shared, 0px, 300000px) }
      @property --n { syntax: '<number>'; inherits: false; initial-value: 0 }
      @property --r { syntax: '<number>'; inherits: false; initial-value: random(1, 2) }
      .n { --n: random(fixed 0.5, 0, 10) }
    </style>
    <div class="a"></div><div class="a"></div>
    <div class="b" id="b1"></div><div class="b" id="b2"></div>
    <div class="n" id="n"></div>
    <div id="e"></div><script>
    var w = function (id) {
      var el = document.getElementById(id) ||
        document.querySelectorAll('.a')[Number(id.slice(1)) - 1];
      return getComputedStyle(el).width; };
    var e = document.getElementById('e');
    e.style.width = 'random(10deg, 20deg)';
    var refused = e.style.width;
    e.style.width = 'random(--foo, 0px, 100px)';
    var kept = e.style.width;
    var c = getComputedStyle(document.getElementById('n'));
    console.log('out ' + JSON.stringify([
      w('a1') !== w('a2'), w('b1') === w('b2'), parseFloat(w('a1')) <= 300000,
      refused, kept, CSS.supports('width', 'random(1px, 2deg)'),
      c.getPropertyValue('--n'), c.getPropertyValue('--r')]));</script>`,
    );
    const out = JSON.parse(await page.until('out'));
    page.result.unmount();
    assert.deepEqual(out, [
      true,
      true,
      true,
      '',
      'random(--foo, 0px, 100px)',
      false,
      '5',
      // an initial value with a random() in it registers nothing
      '',
    ]);
  },
);
