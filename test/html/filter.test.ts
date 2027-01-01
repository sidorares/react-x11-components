// <Html> — `filter`: its functions as computed and as they interpolate, the
// stacking context and the containing block a filter makes a box, and the
// colour functions run over what the box draws.
import { afterEach, test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert';
import {
  act,
  cleanup,
  expectPixel,
  pixelAt,
  renderX11,
  screen,
  waitFor,
  waitForPixel,
} from 'react-x11/test';
import type { DrawnNode } from 'react-x11';
import { Html, useHtmlHandle } from '../../src/index.js';
import { animationClock } from '../../src/html/node.js';
import { FilterStore, runsGraph } from '../../src/html/filters.js';
import { parseFilter } from '../../src/html/css/filter.js';
import {
  applyMatrices,
  blurPixels,
  castShadow,
  colourFilter,
  filterOutsets,
  interpolateFilters,
  runGraphRows,
  runSteps,
  stepsKey,
} from '../../src/html/css/filter.js';
import { addField, interpolateField } from '../../src/html/css/interpolate.js';
import type { ComputedStyle } from '../../src/html/css/style.js';
import { holdClock } from '../held-clock.js';
import { mulberry32 } from '../mulberry32.js';
import {
  FONTS,
  findById,
  boxOf,
  fillsOf,
  h,
  pixelsIn,
  render,
  pixelsPng,
  render2x,
  renderWithBytes,
  solidPng,
  view,
} from './harness.js';
import type { PaintOp } from './harness.js';
import { colorEnd, parseColor } from '../../src/html/css/values.js';
import { parseDocument } from 'htmlparser2';
import type { Element as DomElement } from 'domhandler';
import {
  compileFilter,
  feImagePixels,
  filterGraphOf,
  runFilter,
  shiftedFilter,
  turbulence,
} from '../../src/html/css/svg-filter.js';
import type { FilterSpace } from '../../src/html/css/svg-filter.js';

afterEach(cleanup);

/** The computed style of the element with `id`. */
function styleOf(node: Parameters<typeof view>[0], id: string): ComputedStyle {
  return (boxOf(view(node), id) as unknown as { style: ComputedStyle }).style;
}

/** A document on the in-process server, `width` wide, on white. */
async function drawn(source: string, width = 200) {
  return renderX11(
    h(
      'box',
      { style: { width, flexDirection: 'column' } },
      h(Html, {
        source: '<body style="margin:0;background:#ffffff">' + source,
        partial: false,
        'data-testname': 'doc',
      }),
    ),
    { width: width + 40, height: 160, fonts: FONTS! },
  );
}

test('a filter list is read into its functions, an amount left out taking all of the effect, and what is no list is dropped', async () => {
  const { node } = await render(
    '<style>' +
      '#a { filter: grayscale() }' +
      '#b { filter: grayscale(50%) sepia(.25) hue-rotate(.5turn) }' +
      '#c { -webkit-filter: invert(1) }' +
      '#d { filter: brightness(2); filter: brightness(-1) }' +
      '#e { filter: blur(2px) drop-shadow(1px 2px 3px red) }' +
      '#f { filter: url(#f) opacity() }' +
      // Tailwind's: each part a `var()` with an empty fallback
      '#g { --tw-blur: blur(4px);' +
      ' filter: var(--tw-blur,) var(--tw-brightness,) var(--tw-grayscale,) }' +
      '#h { filter: var(--tw-blur,) var(--tw-brightness,) }' +
      '#i { filter: none }' +
      '</style>' +
      '<p id="a">a</p><p id="b">b</p><p id="c">c</p><p id="d">d</p>' +
      '<p id="e">e</p><p id="f">f</p><p id="g">g</p><p id="h">h</p>' +
      '<p id="i">i</p>',
  );
  assert.deepStrictEqual(styleOf(node, 'a').filter, [
    { fn: 'grayscale', amount: 1 },
  ]);
  assert.deepStrictEqual(styleOf(node, 'b').filter, [
    { fn: 'grayscale', amount: 0.5 },
    { fn: 'sepia', amount: 0.25 },
    { fn: 'hue-rotate', angle: 180 },
  ]);
  assert.deepStrictEqual(styleOf(node, 'c').filter, [
    { fn: 'invert', amount: 1 },
  ]);
  assert.deepStrictEqual(
    styleOf(node, 'd').filter,
    [{ fn: 'brightness', amount: 2 }],
    'a negative amount is no amount',
  );
  assert.deepStrictEqual(styleOf(node, 'e').filter, [
    { fn: 'blur', radius: 2 },
    { fn: 'drop-shadow', x: 1, y: 2, blur: 3, color: 'red' },
  ]);
  assert.deepStrictEqual(styleOf(node, 'f').filter, [
    { fn: 'url', url: '#f', scale: 1 },
    { fn: 'opacity', amount: 1 },
  ]);
  assert.deepStrictEqual(styleOf(node, 'g').filter, [
    { fn: 'blur', radius: 4 },
  ]);
  assert.strictEqual(styleOf(node, 'h').filter, null, 'every part empty');
  assert.strictEqual(styleOf(node, 'i').filter, null);
});

test('the colour functions come to the matrices Filter Effects 1 gives them, opacity() to an alpha, and a url() has the whole list ignored', () => {
  const run = (list: Parameters<typeof colourFilter>[0], rgba: number[]) => {
    const filter = colourFilter(list)!;
    const out = new Uint8ClampedArray(4);
    applyMatrices(Uint8ClampedArray.from(rgba), out, filter.matrices);
    return [...out];
  };
  const red = [255, 0, 0, 255];
  // Rec. 709's weights, which the spec's grayscale() and Chrome use
  assert.deepStrictEqual(
    run([{ fn: 'grayscale', amount: 1 }], red),
    [54, 54, 54, 255],
  );
  assert.deepStrictEqual(
    run([{ fn: 'grayscale', amount: 0.5 }], red),
    [155, 27, 27, 255],
  );
  // more than all of it is all of it
  assert.deepStrictEqual(
    run([{ fn: 'grayscale', amount: 3 }], red),
    [54, 54, 54, 255],
  );
  assert.deepStrictEqual(
    run([{ fn: 'invert', amount: 1 }], red),
    [0, 255, 255, 255],
  );
  assert.deepStrictEqual(
    run([{ fn: 'sepia', amount: 1 }], [255, 255, 255, 255]),
    [255, 255, 239, 255],
    'each channel clamped',
  );
  assert.deepStrictEqual(
    run([{ fn: 'brightness', amount: 0.5 }], [255, 255, 255, 128]),
    [128, 128, 128, 128],
    'alpha left as it is',
  );
  assert.deepStrictEqual(
    run([{ fn: 'contrast', amount: 0 }], [10, 200, 90, 255]),
    [128, 128, 128, 255],
  );
  // each function's result clamped before the next: brightness(2) of a
  // light grey is white, and white's inverse black
  assert.deepStrictEqual(
    run(
      [
        { fn: 'brightness', amount: 2 },
        { fn: 'invert', amount: 1 },
      ],
      [200, 200, 200, 255],
    ),
    [0, 0, 0, 255],
  );
  assert.deepStrictEqual(
    run(
      [
        { fn: 'hue-rotate', angle: 360 },
        { fn: 'invert', amount: 1 },
      ],
      red,
    ),
    [0, 255, 255, 255],
    'a full turn is none',
  );
  const faded = colourFilter([
    { fn: 'opacity', amount: 0.5 },
    { fn: 'opacity', amount: 0.5 },
  ])!;
  assert.deepStrictEqual([faded.matrices.length, faded.alpha], [0, 0.25]);
  assert.strictEqual(
    colourFilter([
      { fn: 'grayscale', amount: 0 },
      { fn: 'saturate', amount: 1 },
    ]),
    null,
    'nothing to run',
  );
  // a url() is a step of its own, which the paint compiles for the box
  // or, where it names no `<filter>`, ignores the whole list for
  assert.deepStrictEqual(
    colourFilter([
      { fn: 'url', url: '#missing', scale: 1 },
      { fn: 'invert', amount: 1 },
    ])?.steps?.map((step) => step.kind),
    ['svg', 'colour'],
  );
  const blurred = colourFilter([
    { fn: 'grayscale', amount: 1 },
    { fn: 'blur', radius: 3 },
    { fn: 'blur', radius: 4 },
  ])!;
  assert.deepStrictEqual(
    [blurred.matrices.length, blurred.blur, blurred.css, blurred.steps],
    [1, 5, 'grayscale(1) blur(5px)', null],
    'two blurs are one, the root of the sum of their squares',
  );
  assert.notStrictEqual(
    colourFilter([{ fn: 'blur', radius: 4 }]),
    null,
    'a blur alone is something the pass does',
  );
  assert.strictEqual(
    colourFilter([{ fn: 'blur', radius: 4 }])!.key ===
      colourFilter([{ fn: 'blur', radius: 2 }])!.key,
    false,
    'two blurs of other deviations are told apart',
  );
  assert.deepStrictEqual(
    filterOutsets([
      { fn: 'blur', radius: 4 },
      { fn: 'invert', amount: 1 },
      { fn: 'blur', radius: 0.5 },
    ]),
    { left: 14, top: 14, right: 14, bottom: 14 },
    'three deviations a blur, rounded up, one after the other',
  );
  assert.strictEqual(filterOutsets([{ fn: 'invert', amount: 1 }]), null);
  assert.deepStrictEqual(
    filterOutsets([
      { fn: 'drop-shadow', x: 10, y: -2, blur: 4, color: '#000000' },
      { fn: 'drop-shadow', x: 0, y: 0, blur: 1, color: '#000000' },
    ]),
    { left: 5, top: 17, right: 25, bottom: 13 },
    'a shadow as far as what it is cast from reaches, moved and grown',
  );
  const shadowed = colourFilter([
    { fn: 'invert', amount: 1 },
    { fn: 'blur', radius: 2 },
    { fn: 'drop-shadow', x: 1, y: 2, blur: 3, color: 'currentColor' },
    { fn: 'opacity', amount: 0.5 },
    { fn: 'grayscale', amount: 1 },
  ])!;
  assert.deepStrictEqual(
    shadowed.steps!.map((step) =>
      step.kind === 'colour'
        ? `${step.css} ${step.matrices.length}`
        : step.kind === 'shadow'
          ? `shadow ${step.x} ${step.y} ${step.blur} ${step.color}`
          : step.kind,
    ),
    ['invert(1) blur(2px) 1', 'shadow 1 2 3 currentColor', 'grayscale(1) 1'],
    'a list with a shadow is its steps, in the order written',
  );
  assert.strictEqual(shadowed.alpha, 0.5, 'and opacity() is the box’s');
  assert.deepStrictEqual(
    filterOutsets([
      { fn: 'blur', radius: 4 },
      { fn: 'url', url: '#missing', scale: 1 },
    ]),
    { left: 12, top: 12, right: 12, bottom: 12 },
    "a url()'s region is the paint's to add",
  );
});

test("blur() is feGaussianBlur's: a Gaussian of the deviation it names over premultiplied colour, with nothing past the edges", () => {
  // the left half of a square opaque red, the right half nothing: across
  // the middle row, a Gaussian's edge at x = 32
  const size = 64;
  const edge = (sigma: number) => {
    const data = new Uint8ClampedArray(size * size * 4);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size / 2; x += 1) {
        data.set([255, 0, 0, 255], (y * size + x) * 4);
      }
    }
    blurPixels(data, size, size, sigma);
    const row = (size / 2) * size * 4;
    return (x: number) =>
      Array.from(data.subarray(row + x * 4, row + x * 4 + 4));
  };
  // how opaque a pixel whose middle is `d` past the edge is: 1 - Φ(d / σ)
  const phi = (z: number) => {
    // Abramowitz and Stegun 7.1.26, to well under a level of 255
    const t = 1 / (1 + 0.3275911 * (Math.abs(z) / Math.SQRT2));
    const erf =
      1 -
      ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) *
        t +
        0.254829592) *
        t *
        Math.exp(-(z * z) / 2);
    return z < 0 ? (1 - erf) / 2 : (1 + erf) / 2;
  };
  for (const sigma of [1, 4, 10]) {
    const at = edge(sigma);
    for (const x of [28, 30, 31, 32, 33, 35]) {
      const want = 255 * (1 - phi((x + 0.5 - 32) / sigma));
      const [r, g, b, a] = at(x);
      assert.ok(
        Math.abs(a - want) <= 5,
        `σ ${sigma}, x ${x}: alpha ${a}, a Gaussian's ${want.toFixed(1)}`,
      );
      // premultiplied: red fades into nothing, never into black
      if (a > 2)
        assert.deepStrictEqual([r, g, b], [255, 0, 0], `σ ${sigma}, x ${x}`);
    }
  }
  const at = edge(4);
  assert.deepStrictEqual(at(16), [255, 0, 0, 255], 'far inside, as it was');
  assert.deepStrictEqual(at(63), [0, 0, 0, 0], 'far outside, nothing');
});

test('two filter lists interpolate function by function, `none` and a shorter list filled out with functions at nothing, and lists not alike go over at half-way', () => {
  const at = (a: unknown, b: unknown, q: number) =>
    interpolateField('filter', a, b, q);
  assert.deepStrictEqual(
    at(
      [{ fn: 'grayscale', amount: 1 }],
      [{ fn: 'grayscale', amount: 0 }],
      0.25,
    ),
    [{ fn: 'grayscale', amount: 0.75 }],
  );
  assert.deepStrictEqual(
    at(null, [{ fn: 'brightness', amount: 2 }], 0.5),
    [{ fn: 'brightness', amount: 1.5 }],
    'brightness() at nothing is 1',
  );
  assert.deepStrictEqual(
    at(
      [{ fn: 'invert', amount: 1 }],
      [
        { fn: 'invert', amount: 0 },
        { fn: 'hue-rotate', angle: 90 },
      ],
      0.5,
    ),
    [
      { fn: 'invert', amount: 0.5 },
      { fn: 'hue-rotate', angle: 45 },
    ],
  );
  assert.strictEqual(
    at([{ fn: 'invert', amount: 1 }], [{ fn: 'sepia', amount: 1 }], 0.5),
    undefined,
    'not alike',
  );
  assert.strictEqual(
    interpolateFilters(
      [{ fn: 'url', url: '#a', scale: 1 }],
      [{ fn: 'url', url: '#b', scale: 1 }],
      0.5,
      () => 0,
    ),
    undefined,
  );
});

test('a filter makes a box the containing block of the absolute and the fixed boxes in it, an inline box as well', async () => {
  const { node } = await render(
    '<style>body { margin: 0 } .f { filter: grayscale(0) }' +
      '.at { position: absolute; left: 0; top: 0; width: 4px; height: 4px }' +
      '.fixed { position: fixed; left: 0; top: 0; width: 4px; height: 4px }' +
      '</style>' +
      '<div class="f" style="margin: 30px 0 0 50px; height: 10px">' +
      '<div id="a" class="at"></div><div id="b" class="fixed"></div></div>' +
      '<div style="margin: 30px 0 0 50px; height: 10px">' +
      '<div id="c" class="at"></div></div>' +
      '<p style="margin: 0 0 0 70px">x <span class="f">y' +
      '<span id="d" class="at"></span></span></p>',
  );
  const el = view(node);
  const a = boxOf(el, 'a');
  const b = boxOf(el, 'b');
  assert.deepStrictEqual([a.x, a.y], [50, 30], 'the absolute box');
  assert.deepStrictEqual([b.x, b.y], [50, 30], 'the fixed box');
  const c = boxOf(el, 'c');
  assert.deepStrictEqual([c.x, c.y], [0, 0], 'no filter, no containing block');
  assert.ok(boxOf(el, 'd').x > 70, 'the inline box holds it');
});

test('a transform or a perspective on an inline box makes it the containing block of nothing', async () => {
  // an inline box is not transformable (CSS Transforms 1, 3), so neither
  // applies to it, and an absolute box in it is placed in the block
  // around it (WPT's filter-cb-abspos-inline-003)
  const { node } = await render(
    '<style>body { margin: 0 }' +
      '.at { position: absolute; right: 0; top: 0; width: 4px; height: 4px }' +
      '</style>' +
      '<p style="margin: 0 0 0 70px">x <span style="perspective: 100px">y' +
      '<span id="a" class="at"></span></span></p>' +
      '<p style="margin: 0 0 0 70px">x <span style="transform: scale(1)">y' +
      '<span id="b" class="at"></span></span></p>',
  );
  const el = view(node);
  const right = el.abs.width;
  for (const id of ['a', 'b']) {
    const box = boxOf(el, id);
    assert.equal(box.x + box.width, right, `${id} is at the right edge`);
    assert.equal(box.y, 0, `${id} is at the top`);
  }
});

test('a filter makes a box a stacking context, which paints a box with a negative z-index in it over its background', async (t) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  const result = await drawn(
    '<div style="filter:grayscale(0);height:20px;background:#0000ff">' +
      '<div style="position:absolute;z-index:-1;left:0;top:0;width:20px;' +
      'height:20px;background:#00ff00"></div></div>' +
      '<div style="height:20px;background:#0000ff">' +
      '<div style="position:absolute;z-index:-1;left:0;top:20px;width:20px;' +
      'height:20px;background:#00ff00"></div></div>',
  );
  await expectPixel(result.ctx, 10, 10, '#00ff00', {
    message: 'over the filtered box',
  });
  await expectPixel(result.ctx, 10, 30, '#0000ff', {
    message: 'and under one with no filter',
  });
});

test("a filter's colour functions are run over the box and all it draws, an absolute box in it as well", async (t) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  const result = await drawn(
    '<div style="filter:grayscale();height:20px;background:#ff0000">' +
      '<div style="position:absolute;left:60px;top:0;width:20px;' +
      'height:20px;background:#ff0000"></div></div>' +
      '<div style="filter:invert(1);height:20px;background:#ff0000"></div>' +
      '<div style="filter:sepia(1);height:20px;background:#ffffff"></div>' +
      '<div style="filter:brightness(.5) opacity(.5);height:20px;' +
      'background:#000000"></div>' +
      '<div style="filter:url(#nothing) invert(1);height:20px;' +
      'background:#ff0000"></div>',
  );
  // drawn once unfiltered, read back, and drawn again from what was read
  await waitForPixel(result.ctx, 10, 10, '#363636', {
    message: 'grayscale() of red',
  });
  await expectPixel(result.ctx, 70, 10, '#363636', {
    message: 'the absolute box it holds',
  });
  await waitForPixel(result.ctx, 10, 30, '#00ffff', { message: 'invert(1)' });
  await waitForPixel(result.ctx, 10, 50, '#ffffef', { message: 'sepia(1)' });
  await waitForPixel(result.ctx, 10, 70, '#808080', {
    tolerance: 3,
    message: 'black at half over white',
  });
  await expectPixel(result.ctx, 10, 90, '#ff0000', {
    message: 'a list with a url() in it is ignored',
  });
});

test("a filter's url() runs the <filter> it names over the box and its region: a flood, an offset and a matrix", async (t) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  const result = await drawn(
    '<svg width="0" height="0" style="position:absolute">' +
      '<filter id="flood" x="0" y="0" width="1" height="1">' +
      '<feFlood flood-color="#00ff00"/></filter>' +
      '<filter id="moved" color-interpolation-filters="sRGB">' +
      '<feOffset dx="20"/></filter>' +
      '<filter id="swap" color-interpolation-filters="sRGB">' +
      '<feColorMatrix values="0 0 1 0 0  0 1 0 0 0  1 0 0 0 0  0 0 0 1 0"/>' +
      '</filter>' +
      '<filter id="empty"></filter></svg>' +
      '<div style="filter:url(#flood);height:20px;width:100px;background:#ff0000"></div>' +
      '<div style="filter:url(#moved);height:20px;width:100px;background:#ff0000"></div>' +
      '<div style="filter:url(#swap);height:20px;width:100px;background:#ff0000"></div>' +
      '<div style="filter:url(#empty);height:20px;width:100px;background:#ff0000"></div>' +
      '<div style="filter:url(#missing);height:20px;width:100px;background:#ff0000"></div>',
  );
  await waitForPixel(result.ctx, 10, 10, '#00ff00', { message: 'feFlood' });
  await waitForPixel(result.ctx, 10, 30, '#ffffff', {
    message: 'feOffset moves the box 20px on',
  });
  await expectPixel(result.ctx, 30, 30, '#ff0000', {
    message: 'and draws it there',
  });
  await expectPixel(result.ctx, 105, 30, '#ff0000', {
    message: 'past its border box, inside the region a tenth wider',
  });
  await waitForPixel(result.ctx, 10, 50, '#0000ff', {
    message: 'feColorMatrix swaps red and blue',
  });
  await expectPixel(result.ctx, 10, 70, '#ffffff', {
    message: 'a filter with no primitives draws nothing',
  });
  await expectPixel(result.ctx, 10, 90, '#ff0000', {
    message: 'a url() that names nothing has the list ignored',
  });
});

test('a <filter> that gives back its source is drawn as no filter, sharp under a scale', async (t) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // A blur of no deviation is its input (Filter Effects 1, 15.17). Filtered,
  // the box was drawn from a surface its own size, which the scale around
  // it blurred at its edge (WPT's filter-effects/filter-scale-001)
  const result = await drawn(
    '<svg width="0" height="0" style="position:absolute">' +
      '<filter id="none"><feGaussianBlur stdDeviation="0"/></filter></svg>' +
      '<div style="width:10px;height:10px;transform:scale(8);' +
      'transform-origin:0 0"><div style="width:10px;height:10px;' +
      'background:#008000;filter:url(#none)"></div></div>',
  );
  await waitForPixel(result.ctx, 40, 40, '#008000', { message: 'drawn' });
  await expectPixel(result.ctx, 79, 40, '#008000', {
    message: 'to its edge, not faded there',
  });
  await expectPixel(result.ctx, 81, 40, '#ffffff', {
    message: 'and no further',
  });
});

test("a <filter>'s region is a fraction of its box and the bounds of what it holds", async (t) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // Blink's reference box for an HTML element's filter takes in its
  // stacking children (`FilterReferenceBox`). Of the border box alone, the
  // region cut a child moved down out of its box at a tenth of the box past
  // it (WPT's filter-effects/filter-region-transformed-composited-child-001)
  const result = await drawn(
    '<svg width="0" height="0" style="position:absolute">' +
      '<filter id="swap" color-interpolation-filters="sRGB">' +
      '<feColorMatrix values="0 0 1 0 0  0 1 0 0 0  1 0 0 0 0  0 0 0 1 0"/>' +
      '</filter></svg>' +
      '<div style="position:absolute;left:0;top:0;width:40px;height:40px;' +
      'filter:url(#swap)"><div style="position:absolute;width:40px;' +
      'height:40px;background:#ff0000;transform:translate(0,40px)"></div></div>',
  );
  await waitForPixel(result.ctx, 20, 70, '#0000ff', {
    message: 'the child, filtered, well past its parent',
  });
});

test("a filter's url() runs its <filter> again where the filter changes, and not for any change to the document", async (t) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // glisse's docs touch their tree at every frame of a scroll, and the
  // glass sidebar ran its displacement maps at every one
  const result = await drawn(
    '<svg width="0" height="0" style="position:absolute">' +
      '<filter id="swap" color-interpolation-filters="sRGB">' +
      '<feColorMatrix id="m" values="0 0 1 0 0  0 1 0 0 0  1 0 0 0 0  0 0 0 1 0"/>' +
      '</filter></svg>' +
      '<div style="filter:url(#swap);height:20px;width:100px;background:#ff0000"></div>' +
      '<p id="other" style="margin:0">text</p>',
  );
  await waitForPixel(result.ctx, 10, 10, '#0000ff', {
    message: 'feColorMatrix swaps red and blue',
  });
  const node = view(screen.getByTestName('doc'));
  const run = FilterStore.prototype.filtered;
  let runs = 0;
  FilterStore.prototype.filtered = function (
    this: FilterStore,
    ...args: Parameters<typeof run>
  ) {
    const [kept, , key] = args;
    const k = kept as { out?: unknown; outFor?: string; rawSerial?: number };
    if (!k.out || k.outFor !== `${k.rawSerial} ${key}`) runs += 1;
    return run.apply(this, args);
  };
  t.after(() => {
    FilterStore.prototype.filtered = run;
  });
  const find = (id: string) =>
    findById(node.document, id) as unknown as {
      attribs: Record<string, string>;
      children: { data: string }[];
    };
  const other = find('other');
  const text = other.children[0];
  text.data = 'other text';
  node.touchDocument([{ type: 'characterData', target: text as never }]);
  node.invalidate(false, node, 'props');
  await act();
  await expectPixel(result.ctx, 10, 10, '#0000ff', {
    message: 'still swapped',
  });
  assert.strictEqual(runs, 0, 'the filter ran again for a change elsewhere');
  const m = find('m');
  const oldValue = m.attribs.values;
  m.attribs.values = '1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0';
  node.touchDocument([
    {
      type: 'attributes',
      target: m as never,
      attributeName: 'values',
      oldValue,
    },
  ]);
  node.invalidate(false, node, 'props');
  await waitForPixel(result.ctx, 10, 10, '#ff0000', {
    message: 'the filter as it is now',
  });
  assert.ok(runs > 0, 'the changed filter did not run');
});

test("a drawing's element is filtered by the <filter> its attribute names, and by a filter the rules give it", async (t) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // SvgView draws nothing of a filtered element: the copy stands an object
  // for it, which the document draws through the filter. A rule's filter
  // names no attribute of the drawing's, and drew nothing at all
  const result = await drawn(
    '<style>.shadowed { filter: drop-shadow(40px 0 0 #0000ff) }</style>' +
      '<svg width="200" height="20" style="display:block">' +
      '<filter id="flood" x="0" y="0" width="1" height="1">' +
      '<feFlood flood-color="#00ff00"/></filter>' +
      '<rect width="20" height="20" fill="#ff0000" filter="url(#flood)"/>' +
      '</svg>' +
      // a drawing of its own, with no filter attribute in it
      '<svg width="200" height="20" style="display:block">' +
      '<rect width="20" height="20" fill="#ff0000" class="shadowed"/>' +
      '</svg>',
  );
  await waitForPixel(result.ctx, 10, 10, '#00ff00', {
    message: "the attribute's feFlood",
  });
  await waitForPixel(result.ctx, 50, 30, '#0000ff', {
    message: "the rule's drop shadow",
  });
  await expectPixel(result.ctx, 10, 30, '#ff0000', {
    message: 'over the element it was cast from',
  });
});

test('a filtered image is drawn through the colour functions, and so is a filter inside a filter', async (t) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  const { result } = await renderWithBytes(
    '<body style="margin:0;background:#ffffff">' +
      '<img src="red.png" style="display:block;filter:grayscale()">' +
      '<div style="filter:grayscale(1)"><div style="filter:invert(1);' +
      'height:20px;background:#ff0000"></div></div>',
    { 'red.png': solidPng(40, 20, [255, 0, 0]) },
  );
  await waitForPixel(result.ctx, 10, 10, '#363636', {
    message: 'the image in grey',
  });
  // red inverted is cyan, and cyan in grey Rec. 709's green and blue
  await waitForPixel(result.ctx, 10, 30, '#c9c9c9', {
    message: 'grayscale(invert(red))',
  });
});

test("the root element's filter runs over the canvas", async (t) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // the body's background is the canvas's (CSS 2.1, 14.2), and the root's
  // filter is drawn over it, as Chrome and Firefox draw it: painted outside
  // the root's group, the canvas stayed white (WPT's filter-effects/
  // hidpi-invert-filter-background)
  const { result } = await renderWithBytes(
    '<html style="filter: invert(1)"><body style="margin:0;height:100px;' +
      'background:#ffff00"><div style="height:20px;background:#ff0000">' +
      '</div></body></html>',
    {},
  );
  await waitForPixel(result.ctx, 10, 10, '#00ffff', { message: 'the box' });
  await waitForPixel(result.ctx, 10, 60, '#0000ff', { message: 'the canvas' });
});

test("an SVG image's own style sheet colours its canvas, and what it links to is not asked for", async (t) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // WPT's svg-img-with-external-stylesheet
  const bytes = (markup: string) =>
    new TextEncoder().encode(
      `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20">${markup}</svg>`,
    );
  const { result } = await renderWithBytes(
    '<body style="margin:0;background:#ffffff">' +
      '<img src="a.svg" style="display:block">' +
      '<img src="b.svg" style="display:block">',
    {
      'a.svg': bytes(
        '<style xmlns="http://www.w3.org/1999/xhtml">:root { background-color: #008000 }</style>' +
          '<link xmlns="http://www.w3.org/1999/xhtml" rel="stylesheet" href="red.css"/>',
      ),
      'b.svg': bytes(
        '<style>svg { color: #0000ff; background: currentColor }</style>' +
          '<rect width="10" height="20" fill="#ff0000"/>',
      ),
    },
  );
  await waitForPixel(result.ctx, 20, 10, '#008000', { message: 'the canvas' });
  await waitForPixel(result.ctx, 20, 30, '#0000ff', {
    message: 'in the current colour',
  });
  await expectPixel(result.ctx, 5, 30, '#ff0000', {
    message: 'under what it draws',
  });
});

test("an SVG image is drawn through its root's filter", async (t) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // Filter Effects 1, 5: a filter applies to the root of an SVG image as to
  // any element. SvgView draws none, and the image was drawn unfiltered
  // (WPT's filter-effects/svg-image-root-filter)
  const svg = new TextEncoder().encode(
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"' +
      ' style="filter: grayscale()"><rect width="40" height="20"' +
      ' fill="#ff0000"/></svg>',
  );
  const sheet = new TextEncoder().encode(
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20">' +
      '<style>svg { filter: invert(1) }</style><rect width="40"' +
      ' height="20" fill="#ff0000"/></svg>',
  );
  const { result } = await renderWithBytes(
    '<body style="margin:0;background:#ffffff">' +
      '<img src="a.svg" style="display:block">' +
      '<img src="b.svg" style="display:block">',
    { 'a.svg': svg, 'b.svg': sheet },
  );
  await waitForPixel(result.ctx, 10, 10, '#363636', {
    message: 'by its style',
  });
  await waitForPixel(result.ctx, 10, 30, '#00ffff', {
    message: 'by its own style sheet',
  });
});

test('a filter at 2x is run over the device pixels the box covers, and no more', async (t) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  const { result } = await render2x(
    '<body style="margin:0;background:#ffffff">' +
      '<div style="filter:invert(1);width:40px;height:20px;' +
      'background:#ff0000"></div>',
  );
  // the document is at 20 logical pixels in, 40 device
  await waitForPixel(result.ctx, 40 + 78, 40 + 38, '#00ffff', {
    message: 'inside the box',
  });
  await expectPixel(result.ctx, 40 + 82, 40 + 38, '#ffffff', {
    message: 'past its right edge, 80 device pixels in',
  });
});

test('drop-shadow() is cast from the alpha of what is there so far, moved, blurred by its length as a deviation, and drawn under it', () => {
  // a 40 pixel black square at 100 to 140 across, as Chrome drew one with
  // `drop-shadow(10px 0 4px #000)`, read over white along its middle
  const width = 200;
  const height = 80;
  const square = () => {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 20; y < 60; y += 1) {
      for (let x = 100; x < 140; x += 1) {
        data.set([0, 0, 0, 255], (y * width + x) * 4);
      }
    }
    return data;
  };
  const data = square();
  castShadow(data, width, height, { x: 10, y: 0, blur: 4, color: '#000000' });
  const overWhite = (x: number) =>
    Math.round(255 * (1 - data[(40 * width + x) * 4 + 3] / 255));
  const chrome: Record<number, number> = {
    140: 2,
    144: 25,
    148: 93,
    150: 139,
    152: 183,
    154: 218,
    156: 240,
  };
  for (const x in chrome) {
    assert.ok(
      Math.abs(overWhite(Number(x)) - chrome[x]) <= 4,
      `x ${x}: ${overWhite(Number(x))}, Chrome's ${chrome[x]}`,
    );
  }
  assert.strictEqual(overWhite(120), 0, 'the square, over its shadow');
  assert.strictEqual(overWhite(96), 255, 'nothing cast the other way');
  // a colour function after a shadow runs over it, and one before does not
  const red = (list: Parameters<typeof colourFilter>[0]) => {
    const pixels = square();
    runSteps(pixels, width, height, colourFilter(list)!.steps!);
    return Array.from(
      pixels.subarray((40 * width + 145) * 4, (40 * width + 146) * 4),
    );
  };
  const shadow = {
    fn: 'drop-shadow',
    x: 10,
    y: 0,
    blur: 0,
    color: '#ff0000',
  } as const;
  assert.deepStrictEqual(
    red([{ fn: 'invert', amount: 1 }, shadow]),
    [255, 0, 0, 255],
    'invert() before it: a red shadow',
  );
  assert.deepStrictEqual(
    red([shadow, { fn: 'invert', amount: 1 }]),
    [0, 255, 255, 255],
    'invert() after it: the shadow inverted too',
  );
});

test('drop-shadow() draws a box past where it is, in currentColor where it names none, and its ink reaches as far', async (t) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  const result = await drawn(
    '<div id="b" style="margin:20px 0 0 100px;width:40px;height:40px;' +
      'background:#000000;color:#0000ff;' +
      'filter:drop-shadow(10px 0 4px)"></div>',
  );
  // half a pixel past the shadow's right edge, under half dark, as Chrome
  // drew it, and in the box's colour
  await waitForPixel(result.ctx, 150, 40, '#8b8bff', {
    tolerance: 6,
    message: 'past the edge of the shadow',
  });
  // and five and a half in, nine tenths dark, Chrome's 25 of 255
  await expectPixel(result.ctx, 144, 40, '#1919ff', {
    tolerance: 6,
    message: 'the shadow, past the box',
  });
  await expectPixel(result.ctx, 120, 40, '#000000', { message: 'the box' });
  await expectPixel(result.ctx, 96, 40, '#ffffff', {
    message: 'nothing cast the other way',
  });
  const box = boxOf(
    view(screen.getByTestName('doc') as DrawnNode),
    'b',
  ) as unknown as {
    boundsX: number;
    boundsY: number;
    boundsWidth: number;
    boundsHeight: number;
  };
  assert.deepStrictEqual(
    [box.boundsX, box.boundsY, box.boundsWidth, box.boundsHeight],
    [100 - 2, 20 - 12, 40 + 2 + 22, 40 + 24],
    'three deviations past the shadow, which is moved 10 across',
  );
});

test("a context that runs a filter itself draws a shadow a step at a time: what is there kept where it covers, filled with the shadow's colour, drawn at the offset through blur(), and what is there over it", () => {
  const drawn: string[] = [];
  let made = 0;
  const surface = () => {
    const name = `surface ${++made}`;
    let filter = 'none';
    const ctx: Record<string, unknown> = {
      globalCompositeOperation: 'source-over',
      fillStyle: '#000000',
      save() {},
      restore() {},
      clearRect: () => {},
      fillRect: () =>
        drawn.push(
          `fill ${name} ${ctx.fillStyle} ${ctx.globalCompositeOperation}`,
        ),
      drawImage: (image: { name: string }, x: number, y: number) =>
        drawn.push(
          `draw ${image.name} on ${name} at ${x},${y} through ${filter}`,
        ),
    };
    Object.defineProperty(ctx, 'filter', {
      get: () => filter,
      set: (v: string) => {
        filter = v;
      },
    });
    return { name, getContext: () => ctx, destroy() {} };
  };
  const store = new FilterStore(null, () => {}, undefined, surface);
  const kept = store.at({}, '', {}, 30, 20, 'k');
  assert.ok(store.group(kept));
  const steps = colourFilter([
    { fn: 'drop-shadow', x: 2, y: 3, blur: 2, color: '#ff0000' },
    { fn: 'invert', amount: 1 },
  ])!.steps!;
  const out = store.through(kept, 'key', steps);
  assert.ok(out, 'drawn through the context');
  assert.deepStrictEqual(drawn, [
    'draw surface 1 on surface 3 at 0,0 through none',
    'fill surface 3 #ff0000 source-in',
    'draw surface 3 on surface 2 at 2,3 through blur(2px)',
    'draw surface 1 on surface 2 at 0,0 through none',
    'draw surface 2 on surface 4 at 0,0 through invert(1)',
  ]);
  assert.strictEqual(store.through(kept, 'key', steps), out, 'kept');
  assert.strictEqual(store.unfiltered, false);
});

test('a wide shadow is made on a smaller copy and drawn up, and what it was made on is drawn on again by the next frame', () => {
  const drawn: string[] = [];
  let made = 0;
  const surface = () => {
    const name = `surface ${++made}`;
    let filter = 'none';
    const ctx: Record<string, unknown> = {
      globalCompositeOperation: 'source-over',
      fillStyle: '#000000',
      save() {},
      restore() {},
      clearRect: () => {},
      fillRect: () =>
        drawn.push(
          `fill ${name} ${ctx.fillStyle} ${ctx.globalCompositeOperation}`,
        ),
      drawImage: (
        image: { name: string },
        x: number,
        y: number,
        w?: number,
        h?: number,
      ) =>
        drawn.push(
          `draw ${image.name} on ${name} at ${x},${y}${w ? ` ${w}x${h}` : ''} through ${filter}`,
        ),
    };
    Object.defineProperty(ctx, 'filter', {
      get: () => filter,
      set: (v: string) => {
        filter = v;
      },
    });
    return { name, getContext: () => ctx, destroy() {} };
  };
  const store = new FilterStore(null, () => {}, undefined, surface);
  const owner = {};
  const kept = store.at(owner, '', {}, 30, 20, 'k');
  assert.ok(store.group(kept));
  const steps = colourFilter([
    { fn: 'drop-shadow', x: 2, y: 3, blur: 8, color: '#ff0000' },
  ])!.steps!;
  assert.ok(store.through(kept, 'one', steps));
  assert.deepStrictEqual(drawn, [
    'draw surface 1 on surface 2 at 0,0 15x10 through none',
    'fill surface 2 #ff0000 source-in',
    'draw surface 2 on surface 3 at 0,0 through blur(4px)',
    'draw surface 3 on surface 5 at 2,3 30x20 through none',
    'draw surface 5 on surface 4 at 0,0 through none',
    'draw surface 1 on surface 4 at 0,0 through none',
  ]);
  // only colours moved since: the shadows are what they were, and nothing
  // is cast again
  drawn.length = 0;
  store.stale(owner, '', true);
  kept.fresh = false;
  assert.ok(store.group(kept));
  assert.ok(store.through(kept, 'colours', steps));
  assert.deepStrictEqual(
    drawn.filter((d) => /source-in|blur/.test(d)),
    [],
    'no cast, no blur',
  );
  // two shadows: the second is cast from the group over the first, each
  // made small, and the box drawn once over both
  const two = new FilterStore(null, () => {}, undefined, surface);
  const kept2 = two.at({}, '', {}, 30, 20, 'k');
  assert.ok(two.group(kept2));
  drawn.length = 0;
  const pair = colourFilter([
    { fn: 'drop-shadow', x: 0, y: 10, blur: 8, color: '#000000' },
    { fn: 'drop-shadow', x: 0, y: 1, blur: 3, color: '#000000' },
  ])!.steps!;
  assert.ok(two.through(kept2, 'pair', pair));
  assert.strictEqual(
    drawn.filter((d) => / on surface \d+ at \d+,\d+ 30x20/.test(d)).length,
    2,
    'each shadow drawn up once',
  );
  assert.ok(drawn[drawn.length - 1].startsWith('draw surface'), 'the box last');
  // the next frame draws on what the last one did, and makes nothing
  drawn.length = 0;
  const before = made;
  assert.ok(store.through(kept, 'two', steps));
  assert.ok(made <= before + 1, 'at most one more, for the one in use');
});

test('shadows kept for a silhouette are drawn straight under the box, until it changes or something around it is made again', () => {
  const surface = () => {
    const ctx: Record<string, unknown> = {
      globalCompositeOperation: 'source-over',
      filter: 'none',
      save() {},
      restore() {},
      clearRect() {},
      fillRect() {},
      drawImage() {},
    };
    return { getContext: () => ctx, destroy() {} };
  };
  const store = new FilterStore(null, () => {}, undefined, surface);
  const steps = colourFilter([
    { fn: 'drop-shadow', x: 2, y: 3, blur: 8, color: '#ff0000' },
  ])!.steps!;
  const key = stepsKey(steps);
  const owner = {};
  const kept = store.at(owner, '', {}, 30, 20, 'k');
  assert.strictEqual(store.shadowsUnder(kept, key, 0, 0), null, 'none yet');
  assert.ok(store.group(kept));
  assert.ok(store.through(kept, key, steps));
  assert.ok(kept.under);
  assert.strictEqual(
    store.shadowsUnder(kept, key, 0, 0),
    kept.under!.surface,
    'kept for it',
  );
  assert.strictEqual(
    store.shadowsUnder(kept, key, 0.5, 0),
    null,
    'not where its corner falls elsewhere',
  );
  assert.strictEqual(store.shadowsUnder(kept, 'other', 0, 0), null);
  store.stale(owner, '', true);
  assert.ok(store.shadowsUnder(kept, key, 0, 0), 'colours moved: still kept');
  store.stale(owner, '', false);
  assert.strictEqual(store.shadowsUnder(kept, key, 0, 0), null, 'moved');
});

test('a build of subtrees makes stale the filtered boxes it reached, and those around them, and no others', () => {
  const surface = () => ({
    getContext: () => ({ save() {}, restore() {}, clearRect() {} }),
    destroy() {},
  });
  const store = new FilterStore(null, () => {}, undefined, surface);
  const root = { parent: null };
  const card = { parent: root };
  const inner = { parent: card };
  const side = { parent: root };
  const hits = [root, card, inner, side].map((el) =>
    store.at(el, '', {}, 10, 10, 'k'),
  );
  for (const hit of hits) hit.fresh = true;
  store.staleAmong(new Set([inner]));
  assert.deepStrictEqual(
    hits.map((h) => h.fresh),
    [false, false, false, true],
    'the element, what holds it, and not what is beside it',
  );
});

test('blur() draws the box past where it is by three deviations, its ink reaching as far, at any scale', async (t) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  const black =
    '<div id="b" style="margin:40px 0 0 40px;width:40px;height:40px;' +
    'background:#000000;filter:blur(4px)"></div>';
  const result = await drawn(black);
  // the box is at 40 to 80 each way, and a black edge blurred by a
  // deviation of 4 is a fifth dark 3.5 pixels out and a fifth light 3.5 in
  await waitForPixel(result.ctx, 36, 60, '#cecece', {
    tolerance: 6,
    message: 'past the left edge',
  });
  await expectPixel(result.ctx, 43, 60, '#313131', {
    tolerance: 6,
    message: 'inside it',
  });
  await expectPixel(result.ctx, 60, 60, '#000000', { message: 'its middle' });
  await expectPixel(result.ctx, 60, 83, '#cecece', {
    tolerance: 6,
    message: 'past its foot',
  });
  await expectPixel(result.ctx, 26, 60, '#ffffff', {
    message: 'past three deviations',
  });
  const box = boxOf(
    view(screen.getByTestName('doc') as DrawnNode),
    'b',
  ) as unknown as {
    boundsX: number;
    boundsY: number;
    boundsWidth: number;
    boundsHeight: number;
  };
  assert.deepStrictEqual(
    [box.boundsX, box.boundsY, box.boundsWidth, box.boundsHeight],
    [40 - 12, 40 - 12, 40 + 24, 40 + 24],
    'the ink the blur reaches, which a repaint of the strip it falls in meets',
  );
  cleanup();
  // a deviation of 4 CSS pixels is 8 device ones at 2x: 7.5 device
  // pixels from the edge, 1 - Φ(7.5 / 8) of the way to black outside it,
  // and Φ(7.5 / 8) inside
  const { result: big } = await render2x(
    '<body style="margin:0;background:#ffffff">' + black,
  );
  await waitForPixel(big.ctx, 40 + 80 - 8, 40 + 120, '#d3d3d3', {
    tolerance: 4,
    message: 'past the left edge at 2x',
  });
  await expectPixel(big.ctx, 40 + 80 + 7, 40 + 120, '#2c2c2c', {
    tolerance: 4,
    message: 'inside it at 2x',
  });
});

test('a hover that transitions a filter draws each frame through the filter it has then, from what was read once', async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  const clock = holdClock(t, animationClock);
  const result = await drawn(
    '<style>#a { height: 20px; background: #ff0000; filter: grayscale();' +
      ' transition: filter 160ms linear }' +
      '#a:hover { filter: grayscale(0) }</style><div id="a"></div>',
  );
  const ctx = result.ctx;
  await waitForPixel(ctx, 10, 10, '#363636', { message: 'at rest' });
  const el = view(screen.getByTestName('doc') as DrawnNode);
  const abs = (el as unknown as DrawnNode).abs;
  el.setHover(abs.x + 4, abs.y + 4);
  await act();
  const at = async (ms: number) => {
    while (animationClock.now() + 16 <= ms) {
      if (!(await clock.frame())) break;
    }
    await act();
  };
  await at(80);
  // half-way, painted in the frame itself rather than a read later
  await expectPixel(ctx, 10, 10, '#9b1b1b', {
    tolerance: 4,
    message: 'grayscale(.5) of red',
  });
  await at(176);
  await expectPixel(ctx, 10, 10, '#ff0000', {
    message: 'grayscale(0) is red',
  });
  assert.strictEqual(clock.pending, false, 'over');
  const [r] = await pixelAt(ctx, 10, 10);
  assert.strictEqual(r, 255);
});

test('a filter transition on a page an animation builds again at every frame draws each frame at the amount it has then', async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // ekazinich.com: its hero's screenshots go from grey to colour as a card
  // is hovered, on a page whose other animations build the document again.
  // A build left the pixels read for the box behind, and those frames drew
  // what was filtered last, at the amount it had then: the hover flashed
  // between grey and colour.
  const clock = holdClock(t, animationClock);
  const result = await drawn(
    '<style>#a { height: 20px; background: #ff0000; filter: grayscale();' +
      ' transition: filter 320ms linear }' +
      '#a:hover { filter: grayscale(0) }' +
      '@keyframes grow { from { width: 10px } to { width: 50px } }' +
      '#b { height: 4px; background: #0000ff; animation: grow 1s infinite }' +
      '</style><div id="a"></div><div id="b"></div>',
  );
  const ctx = result.ctx;
  await waitForPixel(ctx, 10, 10, '#363636', { message: 'at rest' });
  const el = view(screen.getByTestName('doc') as DrawnNode);
  const abs = (el as unknown as DrawnNode).abs;
  el.setHover(abs.x + 4, abs.y + 4);
  await act();
  const red = Uint8ClampedArray.of(255, 0, 0, 255);
  for (let frame = 0; frame < 12; frame += 1) {
    await clock.frame();
    await act();
    const amount = (
      boxOf(el, 'a') as unknown as { style: ComputedStyle }
    ).style.filter!.map((f) => ('amount' in f ? f.amount : 0))[0];
    const want = new Uint8ClampedArray(4);
    const colour = colourFilter([{ fn: 'grayscale', amount }]);
    if (colour) applyMatrices(red, want, colour.matrices);
    else want.set(red);
    const [r, g] = await pixelAt(ctx, 10, 10);
    assert.ok(
      Math.abs(r - want[0]) <= 4 && Math.abs(g - want[1]) <= 4,
      `frame ${frame}, grayscale(${amount.toFixed(3)}): ` +
        `drew ${r},${g}, wanted ${want[0]},${want[1]}`,
    );
  }
});

test('a filtered box a hover moves a fraction of a pixel at a time is drawn at every frame, at the amount it has then', async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // ekazinich.com's card is lifted as it turns to colour: its corner fell
  // on a new fraction of a pixel each frame, the box came to one height
  // and the next alternately, and a frame whose read was the other height
  // drew nothing
  const clock = holdClock(t, animationClock);
  const sizes = new Set<string>();
  const at = FilterStore.prototype.at;
  t.mock.method(
    FilterStore.prototype,
    'at',
    function (this: FilterStore, ...args: Parameters<typeof at>) {
      sizes.add(`${args[3]}x${args[4]}`);
      return at.apply(this, args);
    },
  );
  let reads = 0;
  const read = FilterStore.prototype.read;
  t.mock.method(
    FilterStore.prototype,
    'read',
    function (this: FilterStore, ...args: Parameters<typeof read>) {
      reads += 1;
      return read.apply(this, args);
    },
  );
  const result = await drawn(
    '<style>#a { height: 20px; background: #ff0000; filter: grayscale();' +
      ' transition: filter 320ms linear, transform 320ms linear }' +
      '#a:hover { filter: grayscale(0.5); transform: translateY(-3.7px) }' +
      '</style><div style="height:7px"></div><div id="a"></div>',
  );
  const ctx = result.ctx;
  await waitForPixel(ctx, 10, 17, '#363636', { message: 'at rest' });
  const el = view(screen.getByTestName('doc') as DrawnNode);
  const abs = (el as unknown as DrawnNode).abs;
  el.setHover(abs.x + 4, abs.y + 12);
  await act();
  const red = Uint8ClampedArray.of(255, 0, 0, 255);
  let started = 0;
  for (let frame = 0; frame < 12; frame += 1) {
    await clock.frame();
    await act();
    // the transition's start builds the boxes again, which reads
    if (frame === 1) started = reads;
    const style = (boxOf(el, 'a') as unknown as { style: ComputedStyle }).style;
    const amount = style.filter!.map((f) => ('amount' in f ? f.amount : 0))[0];
    const want = new Uint8ClampedArray(4);
    const colour = colourFilter([{ fn: 'grayscale', amount }]);
    if (colour) applyMatrices(red, want, colour.matrices);
    else want.set(red);
    const [r, g] = await pixelAt(ctx, 10, 17);
    assert.ok(
      Math.abs(r - want[0]) <= 4 && Math.abs(g - want[1]) <= 4,
      `frame ${frame}, grayscale(${amount.toFixed(3)}): ` +
        `drew ${r},${g}, wanted ${want[0]},${want[1]}`,
    );
  }
  assert.deepStrictEqual([...sizes], ['201x21'], 'one size, moving or not');
  // a move a fraction of a pixel at a time asks for no read: each frame
  // drew the box from the last read, resampled, where reads landing between
  // frames drew it crisp between them and it shimmered
  const moving = reads;
  assert.strictEqual(moving - started, 0, 'no read as it moved');
  // and once it has been still a while it is read where it is
  await clock.finish();
  await act();
  const store = (el as unknown as { _filtered: FilterStore })._filtered;
  const kept = store.at(
    boxOf(el, 'a').el as object,
    '',
    boxOf(el, 'a'),
    201,
    21,
    (
      store as unknown as { kept: Map<object, Map<string, { key: string }>> }
    ).kept
      .get(boxOf(el, 'a').el as object)!
      .get('')!.key,
  );
  await waitFor(() => assert.ok(reads > moving, 'read again once still'));
  await waitFor(() => assert.ok(kept.fresh, 'and drawn from it'));
  assert.deepStrictEqual(
    [kept.rawX, kept.rawY],
    [kept.phaseX, kept.phaseY],
    'from pixels at its own fraction',
  );
});

test("a context that runs a filter itself is handed the group, kept and drawn through canvas's filter again only as it or the filter changes, and one that does not is remembered", () => {
  // react-x11's native context runs the colour functions as canvas's
  // `filter`; ntk's has none. A context records what it was asked.
  const drawn: string[] = [];
  let made = 0;
  const surface = (runs: boolean) => {
    const name = `surface ${++made}`;
    const ctx: Record<string, unknown> = {
      save() {},
      restore() {},
      clearRect: () => drawn.push(`clear ${name}`),
      drawImage: (image: { name: string }) =>
        drawn.push(`draw ${image.name} on ${name} through ${ctx.filter}`),
    };
    let filter = 'none';
    if (runs) {
      Object.defineProperty(ctx, 'filter', {
        get: () => filter,
        set: (v: string) => {
          // as the native context: blur does not stick
          if (!/blur/.test(v)) filter = v;
        },
      });
    }
    return { name, getContext: () => ctx, destroy() {} };
  };
  const runs = new FilterStore(
    null,
    () => {},
    undefined,
    () => surface(true),
  );
  const el = {};
  const kept = runs.at(el, '', {}, 30, 20, 'k');
  const colour = colourFilter([
    { fn: 'grayscale', amount: 0.5 },
    { fn: 'hue-rotate', angle: 90 },
    { fn: 'opacity', amount: 0.5 },
  ])!;
  assert.strictEqual(colour.css, 'grayscale(0.5) hue-rotate(90deg)');
  assert.ok(runs.group(kept), 'the group, for the caller to paint');
  assert.strictEqual(kept.fresh, true);
  const out = runs.through(kept, colour.css);
  assert.ok(out);
  assert.strictEqual(runs.through(kept, colour.css), out, 'nothing changed');
  assert.ok(runs.through(kept, 'invert(1)'), 'another filter');
  assert.deepStrictEqual(drawn, [
    'clear surface 2',
    'draw surface 1 on surface 2 through grayscale(0.5) hue-rotate(90deg)',
    'clear surface 2',
    'draw surface 1 on surface 2 through invert(1)',
  ]);
  runs.stale(el, '');
  assert.strictEqual(kept.fresh, false, 'painted again as the box changes');
  assert.ok(runs.group(kept));
  assert.deepStrictEqual(drawn.at(-1), 'clear surface 1', 'the same surface');
  assert.strictEqual(runs.through(kept, 'blur(2px)'), null);
  assert.strictEqual(runs.unfiltered, true, 'a list that did not stick');
  assert.strictEqual(kept.fresh, false, 'and a read is asked for');
  const none = new FilterStore(
    null,
    () => {},
    undefined,
    () => surface(false),
  );
  const other = none.at(el, '', {}, 30, 20, 'k');
  assert.ok(none.group(other));
  assert.strictEqual(none.through(other, colour.css), null);
  assert.strictEqual(none.unfiltered, true, 'no filter at all');
});

test('a box that changed size while it was read is painted again as the read lands', async () => {
  // the paint at the new size asks for no read, one being under way, and
  // that one is of the old size: nothing asked again, and the box stayed
  // undrawn until something else repainted it
  const painted: object[] = [];
  const store = new FilterStore(null, (box) => painted.push(box));
  const el = {};
  const box = {};
  let land: (pixels: unknown) => void = () => {};
  const ctx = {
    getImageData: () => new Promise((done) => (land = done)),
  };
  const surface = { getContext: () => ctx } as never;
  assert.ok(store.read(store.at(el, '', box, 30, 20, 'k'), surface, ctx));
  const kept = store.at(el, '', box, 40, 20, 'k');
  assert.deepStrictEqual([kept.fresh, kept.reading], [false, true]);
  land({ width: 30, height: 20, data: new Uint8ClampedArray(30 * 20 * 4) });
  await new Promise((done) => setImmediate(done));
  assert.deepStrictEqual([kept.reading, kept.raw], [false, null]);
  assert.deepStrictEqual(painted, [box]);
});

// --- backdrop-filter ---------------------------------------------------------

test('a backdrop filter is read into its functions under either name, and makes a box a stacking context and the containing block of the absolute boxes in it', async () => {
  const { node } = await render(
    '<style>body { margin: 0 } .at { position: absolute; left: 0; top: 0;' +
      ' width: 4px; height: 4px }</style>' +
      '<div id="g" style="-webkit-backdrop-filter: blur(4px) saturate(2);' +
      ' margin: 30px 0 0 50px; height: 10px"><div id="a" class="at"></div></div>' +
      '<div id="n" style="backdrop-filter: none"></div>',
  );
  assert.deepStrictEqual(styleOf(node, 'g').backdropFilter, [
    { fn: 'blur', radius: 4 },
    { fn: 'saturate', amount: 2 },
  ]);
  assert.strictEqual(styleOf(node, 'n').backdropFilter, null);
  const a = boxOf(view(node), 'a');
  assert.deepStrictEqual([a.x, a.y], [50, 30], 'the absolute box in it');
});

interface Recorded {
  name: string;
  width: number;
  height: number;
  ops: string[];
  destroyed: boolean;
}

/** Surfaces whose contexts record what they draw, and take canvas's
 *  `filter`, `blur()` among it, as react-x11's native one does — or have
 *  none, as ntk's do not. */
function recordingSurfaces(log: Recorded[], filters = true) {
  return (width: number, height: number) => {
    const rec: Recorded = {
      name: `s${log.length}`,
      width,
      height,
      ops: [],
      destroyed: false,
    };
    log.push(rec);
    const ctx: Record<string, unknown> = {
      fillStyle: '',
      globalAlpha: 1,
      shadowColor: 'rgba(0, 0, 0, 0)',
      shadowBlur: 0,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      save() {},
      restore() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      bezierCurveTo() {},
      closePath() {},
      rect() {},
      roundRect() {},
      clip() {},
      transform(...m: number[]) {
        rec.ops.push(`transform ${m.map((v) => +v.toFixed(3)).join(' ')}`);
      },
      fillRect(x: number, y: number, w: number, h: number) {
        rec.ops.push(`fillRect ${ctx.fillStyle} ${x} ${y} ${w} ${h}`);
      },
      fill() {
        rec.ops.push(`fill ${ctx.fillStyle}`);
      },
      drawImage(image: { name?: string }, ...args: number[]) {
        rec.ops.push(`drawImage ${image.name} ${args.join(' ')}`);
      },
    };
    if (filters) {
      let filter = 'none';
      Object.defineProperty(ctx, 'filter', {
        get: () => filter,
        set: (v: string) => {
          filter = v;
          rec.ops.push(`filter ${v}`);
        },
      });
    }
    return {
      name: rec.name,
      getContext: () => ctx,
      destroy() {
        rec.destroyed = true;
      },
    };
  };
}

const GLASS =
  '<style>body { margin: 0 } div { position: absolute }' +
  // painted after every box in it, and not as a box is: a paint of what is
  // behind a box stops at the box whatever paints after it
  ' body { height: 200px; outline: 4px solid #00ff00; outline-offset: -4px }' +
  ' #under { left: 0; top: 0; width: 100px; height: 100px; background: #ff0000 }' +
  ' #glass { left: 20px; top: 10px; width: 200px; height: 100px;' +
  ' border-radius: 20px; backdrop-filter: blur(10px) saturate(2);' +
  ' background: rgba(255, 255, 255, 0.5) }' +
  ' #over { left: 150px; top: 0; width: 50px; height: 50px; background: #0000ff }' +
  '</style><div id="under"></div><div id="glass"></div><div id="over"></div>';

test('what is painted behind a box with a backdrop filter is painted small, its edges mirrored out, drawn through the filter, and drawn under the box cut to its border box', async () => {
  // Filter Effects 2, 3: the backdrop is what is painted before the box,
  // filtered, under the box. Painted at a scale that keeps the blur's
  // deviation two pixels across — ten pixels is a fifth — and its edges
  // mirrored out as far as the blur reaches, three deviations, as Chrome
  // reads a backdrop: what the page has round the box does not bleed in
  const { node } = await render(GLASS);
  const made: Recorded[] = [];
  const ops: PaintOp[] = [];
  await fillsOf(view(node), ops, { surface: recordingSurfaces(made) });
  const [inner, out, padded] = made;
  assert.deepStrictEqual(
    made.map((s) => [s.width, s.height]),
    [
      [40, 20],
      [40, 20],
      [52, 32],
    ],
    'the box a fifth, and six pixels round it',
  );
  assert.strictEqual(inner.ops[0], 'transform 0.2 0 0 0.2 -4 -2');
  const fills = inner.ops.filter((o) => o.startsWith('fillRect'));
  assert.ok(
    fills.some((o) => o.includes(String(parseColor('#ff0000')))),
    'what is under the box is in it',
  );
  assert.ok(
    !inner.ops.some((o) => o.includes(String(parseColor('#0000ff')))),
    'and what is painted after the box is not',
  );
  assert.ok(
    !inner.ops.some((o) => o.includes(String(parseColor('#00ff00')))),
    "nor the root box's outline, painted after all of it",
  );
  assert.ok(
    ops.some(
      (o) =>
        o.op === 'fill' && String(o.style) === String(parseColor('#00ff00')),
    ),
    'which the window has',
  );
  assert.strictEqual(
    padded.ops.filter((o) => o.startsWith(`drawImage ${inner.name}`)).length,
    9,
    'the inside and its edges and corners, mirrored',
  );
  assert.ok(padded.ops.includes('transform -1 0 0 1 6 0'), 'the left edge');
  assert.deepStrictEqual(
    out.ops,
    ['filter blur(2px) saturate(2)', `drawImage ${padded.name} -6 -6`],
    'through the filter, at the scale it was painted at',
  );
  assert.ok(inner.destroyed && padded.destroyed, 'let go once drawn');
  assert.ok(out.destroyed, 'and that at the end of the paint');
  // the window: under the box's own background, in its border box — the
  // square inside through a rectangle, the rounded bands through its outline
  const drawn = ops.filter(
    (o) => o.op === 'image' && o.x === 20 && o.y === 10 && o.w === 200,
  );
  assert.strictEqual(
    drawn.length,
    3,
    'the inside and the bands under its corners, its sides on whole pixels',
  );
  const clips = ops.filter((o) => o.op === 'clip');
  assert.ok(
    clips.some((o) => o.op === 'clip' && o.radii !== null),
    'the bands cut to the rounded outline',
  );
  assert.ok(
    clips.some(
      (o) =>
        o.op === 'clip' &&
        o.radii === null &&
        o.x === 20 &&
        o.y === 30 &&
        o.w === 200 &&
        o.h === 60,
    ),
    'the inside to a rectangle under the corners',
  );
  const first = ops.findIndex((o) => o.op === 'image');
  const own = ops.findIndex(
    (o) =>
      o.op === 'fill' && o.x === 20 && o.y === 10 && o.w === 200 && o.h === 100,
  );
  assert.ok(first >= 0 && own > first, 'before the box paints its own');
});

test("where the context runs no filter, what is behind a box with a backdrop filter is read back and filtered here, the page's canvas with it", async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // ntk has no `ctx.filter`, so the backdrop was dropped: drawn as it was
  // read, through the colour matrices. The canvas is behind every box, so
  // it is in the backdrop too, as WPT's backdrop-filters-invert has it
  const result = await drawn(
    // no background of the body's, which the canvas would take
    '<style>body { margin: 0; background: none !important }' +
      ' div { position: absolute }' +
      ' #under { left: 0; top: 0; width: 40px; height: 40px; background: #ff0000 }' +
      ' #glass { left: 0; top: 0; width: 80px; height: 40px;' +
      ' backdrop-filter: invert(1) }</style>' +
      '<div id="under"></div><div id="glass"></div>',
  );
  const ctx = result.ctx;
  await waitForPixel(ctx, 20, 20, '#00ffff', { message: 'red, inverted' });
  await waitForPixel(ctx, 60, 20, '#000000', {
    message: 'the canvas, inverted',
  });
  await waitForPixel(ctx, 100, 20, '#ffffff', {
    message: 'and none past the box',
  });
});

test('a backdrop blurred wider than its box holds what is behind the box and nothing past it', async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // the box is painted a few pixels across for such a blur, and was
  // rounded up to whole ones, the last of them partly of the page past the
  // box, which the blur spread over all of it; and its edges were mirrored
  // out once, where the blur reads several times the box's size past them,
  // so the backdrop was translucent (WPT's backdrop-filter-boundary)
  const result = await drawn(
    '<style>body { margin: 0 } div { position: absolute }' +
      ' #page { left: 0; top: 0; width: 200px; height: 90px; background: #00ff00 }' +
      ' #under { left: 10px; top: 10px; width: 70px; height: 50px; background: #ff0000 }' +
      ' #glass { left: 10px; top: 10px; width: 70px; height: 50px;' +
      ' backdrop-filter: blur(48px) }' +
      ' #mark { left: 100px; top: 10px; width: 20px; height: 20px;' +
      ' backdrop-filter: invert(1) }</style>' +
      '<div id="page"></div><div id="under"></div><div id="glass"></div>' +
      '<div id="mark"></div>',
  );
  const ctx = result.ctx;
  await waitForPixel(ctx, 110, 20, '#ff00ff', { message: 'the filters ran' });
  for (const [x, y] of [
    [12, 12],
    [45, 35],
    [77, 57],
  ]) {
    await waitForPixel(ctx, x, y, '#ff0000', {
      message: `red alone at ${x},${y}`,
    });
  }
});

test('what is behind a box with a backdrop filter is read again where an image behind it arrives', async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // read before the image was in, it was kept: no change to the tree says
  // that what is behind it is another (WPT's filter-effects/
  // backdrop-filter-boundary)
  let arrive: (bytes: Uint8Array) => void = () => {};
  const coming = new Promise<Uint8Array>((go) => (arrive = go));
  const { ctx } = await renderX11(
    h(Html, {
      source:
        '<body style="margin:0"><style>div { position: absolute; top: 0 }' +
        ' #under { left: 0; width: 80px; height: 40px; background: url(p.png) }' +
        ' #glass { left: 20px; width: 40px; height: 40px;' +
        ' backdrop-filter: invert(1) }</style>' +
        '<div id="under"></div><div id="glass"></div>',
      partial: false,
      onResource: async () => ({
        kind: 'image' as const,
        bytes: await coming,
      }),
    }),
    { width: 200, height: 60, fonts: FONTS },
  );
  await waitForPixel(ctx, 40, 20, '#000000', { message: 'the canvas' });
  arrive(solidPng(80, 40, [255, 0, 0]));
  await waitForPixel(ctx, 10, 20, '#ff0000', { message: 'the image' });
  await waitForPixel(ctx, 40, 20, '#00ffff', { message: 'and inverted' });
});

test("an inline drawing's filter shows the image and the drawing its feImage names by a URL", async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  const bytes = {
    'a.png': solidPng(8, 8, [0, 0, 255]),
    'b.svg': new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#00ff00"/></svg>',
    ),
  };
  const { ctx } = await renderX11(
    h(Html, {
      source:
        '<body style="margin:0"><svg width="80" height="40" style="display:block">' +
        '<filter id="a" x="0" y="0" width="1" height="1"><feImage href="a.png"/></filter>' +
        '<filter id="b" x="0" y="0" width="1" height="1"><feImage href="b.svg"/></filter>' +
        '<rect width="40" height="40" fill="#f00" filter="url(#a)"/>' +
        '<rect x="40" width="40" height="40" fill="#f00" filter="url(#b)"/></svg>',
      partial: false,
      onResource: (r: { url: string }) => ({
        kind: 'image' as const,
        bytes: bytes[r.url as keyof typeof bytes],
      }),
    }),
    { width: 200, height: 60, fonts: FONTS },
  );
  await waitForPixel(ctx, 20, 20, '#0000ff', { message: 'the image' });
  await waitForPixel(ctx, 60, 20, '#00ff00', { message: 'the drawing' });
});

test("an inline box's backdrop filter is drawn under each of its fragments", async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // an inline box was passed over, and drew no backdrop at all, and one with
  // nothing else to draw had no fragments to draw one under (WPT's
  // backdrop-filter-inline-positioning)
  const result = await drawn(
    '<style>body { margin: 0 }' +
      ' span { backdrop-filter: invert(1); padding: 30px; line-height: 20px }' +
      ' div { padding: 40px; background: #ffa500 }</style>' +
      '<div><span>x</span></div>',
  );
  // the span's padding box starts at the div's padding, 40px in
  await waitForPixel(result.ctx, 50, 50, '#005aff', {
    message: 'orange, inverted, in its padding',
  });
  await waitForPixel(result.ctx, 20, 50, '#ffa500', {
    message: 'and none before it',
  });
});

test('where backdrops are read back, a backdrop-filter of one url() is that <filter> run over what is behind the box', async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // a url() had the backdrop dropped: no context's filter runs one (WPT's
  // backdrop-filter-svg)
  const result = await drawn(
    '<style>body { margin: 0; background: #ffffff }' +
      ' div { position: absolute; left: 0; top: 0; width: 40px; height: 40px }' +
      ' #under { background: #ff00ff } #glass { backdrop-filter: url(#invert) }' +
      '</style><div id="under"></div><div id="glass"></div>' +
      '<svg width="0" height="0"><filter id="invert" color-interpolation-filters="sRGB">' +
      '<feComponentTransfer><feFuncR type="table" tableValues="1 0"/>' +
      '<feFuncG type="table" tableValues="1 0"/><feFuncB type="table" tableValues="1 0"/>' +
      '</feComponentTransfer></filter></svg>',
  );
  await waitForPixel(result.ctx, 20, 20, '#00ff00', {
    message: 'magenta, inverted by the <filter>',
  });
});

test("where backdrops are read back, a later box reads what is behind it with the earlier boxes' backdrops in it", async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // each read of a backdrop is a paint away: the later box was read while
  // the earlier box's was on its way, and kept that for good, so a card
  // over an inverted page showed the page inverted once and not twice
  // (WPT's backdrop-filter-over-earlier-backdrop-filter)
  const result = await drawn(
    '<style>body { margin: 0; background: #ffffff }' +
      ' div { position: absolute; top: 0; height: 40px }' +
      ' #under { left: 0; width: 80px; background: #ff0000 }' +
      ' #first, #second { backdrop-filter: invert(1) }' +
      ' #first { left: 0; width: 80px } #second { left: 40px; width: 40px }' +
      '</style><div id="under"></div><div id="first"></div><div id="second"></div>',
  );
  const ctx = result.ctx;
  await waitForPixel(ctx, 20, 20, '#00ffff', { message: 'inverted once' });
  await waitForPixel(ctx, 60, 20, '#ff0000', {
    message: 'inverted again, over the first backdrop',
  });
});

test("a box's filter takes in its backdrop, where the filter and the backdrop are both read back", async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // Filter Effects 2, 3: the backdrop is part of the box's content, which
  // its own filter is run over. ntk reads both back, and the group was read
  // before the backdrop's read came, so the box was greyed with no
  // backdrop in it (WPT's backdrop-filter-plus-filter): red greyed where
  // the inverted red, cyan, greyed is lighter
  const result = await drawn(
    '<style>body { margin: 0; background: none !important }' +
      ' div { position: absolute }' +
      ' #under { left: 0; top: 0; width: 40px; height: 40px; background: #ff0000 }' +
      ' #glass { left: 0; top: 0; width: 40px; height: 40px;' +
      ' backdrop-filter: invert(1); filter: grayscale(1) }</style>' +
      '<div id="under"></div><div id="glass"></div>',
  );
  // cyan through grayscale(1): 0.2126 · 0 + 0.7152 · 255 + 0.0722 · 255
  await waitForPixel(result.ctx, 20, 20, '#c9c9c9', {
    message: 'the backdrop, inverted and then greyed',
  });
});

test("a box's clip, clip-path and mask cut what its filter made, after it", async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // CSS Masking 1, 1.1: the filter, then the clips, then the mask. Cut
  // before it, a box's drop shadow reached past them (WPT's
  // css-masking/clip/clip-filter-order and clip-path-filter-order)
  const shadow = 'filter: drop-shadow(40px 0 0 #0000ff)';
  const result = await drawn(
    `<style>div { width: 40px; height: 20px; background: #ff0000; ${shadow} }` +
      '#c { position: absolute; top: 0; clip: rect(0px, 40px, 20px, 0px) }' +
      '#p { position: absolute; top: 20px; clip-path: inset(0) }' +
      '#m { position: absolute; top: 40px;' +
      ' mask-image: linear-gradient(#000, #000) }' +
      '#n { position: absolute; top: 60px }</style>' +
      '<div id="c"></div><div id="p"></div><div id="m"></div><div id="n"></div>',
  );
  const ctx = result.ctx;
  await waitForPixel(ctx, 60, 70, '#0000ff', { message: 'a shadow, uncut' });
  for (const [y, what] of [
    [10, 'clip'],
    [30, 'clip-path'],
    [50, 'mask'],
  ] as const) {
    await expectPixel(ctx, 20, y, '#ff0000', { message: `in its ${what}` });
    await expectPixel(ctx, 60, y, '#ffffff', { message: `cut by its ${what}` });
  }
});

test('a store past its budget gives up what the last paint did not draw, and nothing it did', () => {
  // a page whose nested blurs read more than the budget between them gave
  // up one read for another at every paint, and painted for good (the
  // reference of WPT's filter-effects/backdrop-filter-basic-blur)
  const store = new FilterStore(null, () => {}, 1000);
  const owners = [{}, {}, {}, {}];
  const draw = (owner: object): void => {
    const kept = store.at(owner, '', {}, 30, 20, 'k');
    if (kept.fresh) return;
    const data = new Uint8ClampedArray(30 * 20 * 4);
    const ctx = { getImageData: () => ({ width: 30, height: 20, data }) };
    store.read(kept, { getContext: () => ctx } as never, ctx);
  };
  const held = () => owners.map((owner) => store.has(owner, ''));
  store.painting();
  owners.slice(0, 3).forEach(draw);
  assert.deepStrictEqual(held(), [true, true, true, false]);
  store.painting();
  draw(owners[1]);
  draw(owners[3]);
  assert.deepStrictEqual(held(), [false, true, false, true]);
});

test("an inline box's blur reaches past its text, and is a float's in it too", async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // WPT's filter-effects/filtered-inline-applies-to-float: with the span's
  // own layer filtered as well as its lines, the float was in a group of
  // no size
  const result = await drawn(
    '<style>span{filter:blur(4px)}</style>' +
      '<div style="padding:20px 30px;width:140px">' +
      '<span><b style="background:#ff0000">wide</b>' +
      '<i style="float:right;width:40px;height:40px;background:#0000ff">' +
      '</i></span></div>',
  );
  await waitForPixel(result.ctx, 150, 40, '#0000ff', {
    message: 'the float',
  });
  const data = await pixelsIn(result.ctx, {
    x: 26,
    y: 30,
    width: 1,
    height: 1,
  });
  assert.ok(
    data[1] < 250 && data[1] > 100,
    `the glow four pixels before it: ${data.join()}`,
  );
});

test('a filtered shape in a mask masks by the luminance the filter made of it', async () => {
  // WPT's css-masking/mask-svg-content/mask-with-filter: drawn as itself,
  // its alpha was what the mask let through, whatever its colour
  const result = await drawn(
    '<style>body{margin:0}</style><svg width="120" height="60" ' +
      'style="display:block"><filter id="f"><feGaussianBlur ' +
      'stdDeviation="0.001"/></filter><mask id="m">' +
      '<rect width="120" height="60" fill="white"/>' +
      '<rect x="40" width="40" height="60" fill="black" filter="url(#f)"/>' +
      '<rect x="80" width="40" height="60" fill="#808080" ' +
      'filter="url(#f)"/></mask>' +
      '<rect width="120" height="60" fill="#0000ff" mask="url(#m)"/></svg>',
  );
  await waitForPixel(result.ctx, 60, 30, '#ffffff', { message: 'under black' });
  await waitForPixel(result.ctx, 100, 30, '#7f7fff', {
    message: 'under grey',
    tolerance: 4,
  });
  await waitForPixel(result.ctx, 20, 30, '#0000ff', { message: 'under white' });
});

test('a filter named in a data: URL is run over a block and over an inline box', async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // WPT's filter-effects/blur-text, a paragraph blurred so: a url() was
  // looked for in the document alone
  const url =
    "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg'>" +
    "<filter id='green'><feFlood flood-color='rgb(0,128,0)'/>" +
    "<feComposite in2='SourceAlpha' operator='in'/></filter></svg>#green";
  const result = await drawn(
    `<style>.f{filter:url("${url}")}</style>` +
      '<div class="f" style="width:40px;height:20px;background:#ff0000"></div>' +
      '<span class="f" style="background:#ff0000">wide enough</span>',
  );
  await waitForPixel(result.ctx, 20, 10, '#008000', { message: 'a block' });
  await waitForPixel(result.ctx, 2, 32, '#008000', { message: 'an inline' });
});

test('a filter named in another document is run over a box once the document may read it, as far as its region reaches', async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  const svg = (color: string) =>
    "<svg xmlns='http://www.w3.org/2000/svg'><filter id='f' x='0' y='0' " +
    `width='2' height='1'><feFlood flood-color='${color}'/></filter></svg>`;
  const asked: string[] = [];
  const { result } = await render(
    '<style>body{margin:0} div{width:40px;height:20px;background:#ff0000}' +
      '#a{filter:url(/own.svg#f)}' +
      "#b{filter:url('https://b.example/f.svg#f' cross-origin(anonymous))}" +
      "#c{filter:url('https://b.example/shut.svg#f')}</style>" +
      '<div id="a"></div><div id="b"></div><div id="c"></div>',
    400,
    {
      baseUrl: 'https://a.example/',
      // as over a network, past the layout that found no filter
      onResource: async (r: { url: string; cors?: { mode: string } }) => {
        asked.push(`${r.url} ${r.cors?.mode ?? ''}`);
        await new Promise((done) => setTimeout(done, 5));
        const own = r.url.startsWith('https://a.example/');
        return {
          kind: 'image',
          bytes: new TextEncoder().encode(svg(own ? '#008000' : '#0000ff')),
          url: r.url,
          headers: [
            ['Content-Type', 'image/svg+xml'],
            ...(r.url.includes('shut')
              ? []
              : [['Access-Control-Allow-Origin', '*'] as const]),
          ],
        };
      },
    },
  );
  const ctx = result.ctx;
  await waitForPixel(ctx, 20, 10, '#008000', { message: 'its own' });
  await waitForPixel(ctx, 70, 10, '#008000', { message: 'past the box' });
  await waitForPixel(ctx, 70, 30, '#0000ff', { message: 'let through' });
  // one no CORS let through names no filter, which has the list ignored
  await waitForPixel(ctx, 20, 50, '#ff0000', { message: 'not let through' });
  assert.deepStrictEqual(asked.sort(), [
    'https://a.example/own.svg anonymous',
    'https://b.example/f.svg anonymous',
    'https://b.example/shut.svg anonymous',
  ]);
});

test('a box both filtered and blended blends what its filter made', async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // CSS Compositing 1, 3.2: the group is blended, after its filter. The
  // filtered box was drawn unblended (WPT's filter-effects/
  // filter-with-mix-blend-mode): a grey square where a screen of it over
  // green is lighter green
  const result = await drawn(
    '<div style="background:#008000;padding:10px">' +
      '<div style="width:40px;height:20px;background:#ff0000;' +
      'filter:grayscale();mix-blend-mode:screen"></div>' +
      '<div style="width:40px;height:20px;background:#ff0000;' +
      'filter:grayscale();transform:rotate(180deg);' +
      'mix-blend-mode:screen"></div></div>',
  );
  const ctx = result.ctx;
  // grey 54 screened over green 128: 54 + 128 - 54 * 128 / 255
  await waitForPixel(ctx, 20, 20, '#369b36', { message: 'blended' });
  await expectPixel(ctx, 20, 40, '#369b36', {
    message: 'and through a matrix',
  });
});

test('a filtered box is cut by its clip-path before it is blended', async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // Filter, then clip, then blend: the shadow is cut away, and what is
  // left is screened over the ground, never a surface on the way
  const result = await drawn(
    '<div style="background:#008000;padding:10px;width:120px">' +
      '<div style="width:40px;height:20px;background:#ff0000;' +
      'filter:drop-shadow(40px 0 0 #0000ff);clip-path:inset(0);' +
      'mix-blend-mode:screen"></div></div>',
  );
  const ctx = result.ctx;
  // red 255 screened over green 128: #ff8000
  await waitForPixel(ctx, 30, 20, '#ff8000', { message: 'blended' });
  await expectPixel(ctx, 70, 20, '#008000', { message: 'the shadow cut' });
});

test('no backdrop is made where the box hides it, or no surface runs the filter', async () => {
  const { node } = await render(
    GLASS.replace('rgba(255, 255, 255, 0.5)', '#ffffff'),
  );
  const made: Recorded[] = [];
  const ops: PaintOp[] = [];
  await fillsOf(view(node), ops, { surface: recordingSurfaces(made) });
  assert.strictEqual(made.length, 0, 'an opaque background covers it');
  cleanup();
  const { node: plain } = await render(GLASS);
  await fillsOf(view(plain), ops, {
    surface: recordingSurfaces(made, false),
  });
  assert.ok(made.length > 0 && made.every((s) => s.destroyed), 'let go');
  assert.ok(
    !made.some((s) => s.ops.some((o) => o.startsWith('drawImage'))),
    'and nothing drawn from them',
  );
});

test("a turned or scaled box's backdrop is what is behind it in the window, cut to its border box as it is drawn", async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // Filter Effects 2, 3: a box drawn through a matrix had no backdrop at
  // all (WPT's backdrop-filter-transform, -scale-transform)
  const result = await drawn(
    '<style>body { margin: 0 } div { position: absolute }' +
      ' #under { left: 0; top: 0; width: 140px; height: 60px; background: #00ff00 }' +
      ' #scaled { left: 10px; top: 10px; width: 20px; height: 20px;' +
      ' transform: scale(2); transform-origin: 0 0; backdrop-filter: invert(1) }' +
      ' #turned { left: 80px; top: 10px; width: 40px; height: 40px;' +
      ' transform: rotate(45deg); backdrop-filter: invert(1) }</style>' +
      '<div id="under"></div><div id="scaled"></div><div id="turned"></div>',
  );
  const ctx = result.ctx;
  await waitForPixel(ctx, 45, 45, '#ff00ff', {
    message: 'green inverted where the scale draws the box',
  });
  await expectPixel(ctx, 55, 30, '#00ff00', { message: 'and not past it' });
  await waitForPixel(ctx, 100, 30, '#ff00ff', {
    message: 'under the middle of the turned box',
  });
  await expectPixel(ctx, 81, 11, '#00ff00', {
    message: 'and not in the corner the turn leaves',
  });
});

test("a scaled box's backdrop is blurred in the box's own coordinates", async () => {
  // Filter Effects 2, 3: blur(5px) under scale(2) is ten of the window's
  // pixels (WPT's backdrop-filter-on-transformed-layer)
  const { node } = await render(
    GLASS.replace(
      'border-radius: 20px; backdrop-filter: blur(10px) saturate(2);',
      'transform: scale(2); transform-origin: 0 0; backdrop-filter: blur(5px);',
    ),
  );
  const made: Recorded[] = [];
  await fillsOf(view(node), undefined, { surface: recordingSurfaces(made) });
  const [inner, out] = made;
  assert.ok(inner && out, 'a backdrop is made');
  assert.deepStrictEqual(
    [inner.width, inner.height],
    [80, 40],
    'of the window under the box, at the scale its blur keeps',
  );
  assert.strictEqual(out.ops[0], 'filter blur(2px)', 'blurred ten pixels');
});

test("an opaque colour hides a box's backdrop only where it is painted in the whole border box", async () => {
  // Filter Effects 2, 3: the backdrop is cut to the border box whatever the
  // background's clip, so a colour in the padding or the content box leaves
  // it to be seen round that (WPT's backdrop-filter-with-background-clip-*)
  for (const [clip, makes] of [
    ['border-box', false],
    ['padding-box', true],
    ['content-box', true],
    ['content-box, border-box', false],
    ['border-box, content-box', true],
  ] as const) {
    const layers = clip.includes(',') ? 'url(none.png), #ffffff' : '#ffffff';
    const { node } = await render(
      GLASS.replace(
        'background: rgba(255, 255, 255, 0.5)',
        `background: ${layers}; background-clip: ${clip};` +
          ' border: 10px solid transparent; padding: 10px',
      ),
    );
    const made: Recorded[] = [];
    await fillsOf(view(node), undefined, { surface: recordingSurfaces(made) });
    assert.strictEqual(made.length > 0, makes, `under ${clip}`);
    cleanup();
  }
});

test("a box's backdrop is cut to its border box on whole pixels, as its background is", async () => {
  // a box half a pixel down drew half a row of its backdrop over what was
  // above it, where its background starts a row lower (WPT's
  // backdrop-filter-plus-will-change-opacity)
  const { node } = await render(
    GLASS.replace('left: 20px; top: 10px;', 'left: 20.4px; top: 10.6px;')
      .replace('border-radius: 20px;', '')
      .replace('rgba(255, 255, 255, 0.5)', 'none'),
  );
  const ops: PaintOp[] = [];
  await fillsOf(view(node), ops, { surface: recordingSurfaces([]) });
  const clips = ops.filter((o) => o.op === 'clip');
  const images = ops.filter((o) => o.op === 'image');
  assert.ok(images.length > 0, 'the backdrop is drawn');
  assert.ok(
    clips.some(
      (o) =>
        o.op === 'clip' &&
        o.x === 20 &&
        o.y === 11 &&
        o.w === 200 &&
        o.h === 100,
    ),
    'cut to the pixels its edges fall nearest',
  );
});

test("a box's backdrop holds the backdrop of a box with one painted before it, made once a paint", async () => {
  const { node } = await render(
    GLASS.replace(
      '<div id="over">',
      '<div id="second" style="left: 60px; top: 40px; width: 200px;' +
        ' height: 100px; backdrop-filter: blur(10px);' +
        ' background: rgba(0, 0, 0, 0.1)"></div><div id="over">',
    ),
  );
  const made: Recorded[] = [];
  await fillsOf(view(node), undefined, { surface: recordingSurfaces(made) });
  assert.strictEqual(made.length, 6, 'three surfaces a box, and no more');
  const firstOut = made[1];
  const secondInner = made[3];
  assert.ok(
    secondInner.ops.some((o) => o.startsWith(`drawImage ${firstOut.name}`)),
    "the first box's filtered backdrop drawn into the second's",
  );
});

test("a drop-shadow() in a backdrop-filter is cast by what is behind the box, in the box's colour", async () => {
  // WPT's filter-effects/drop-shadow-currentcolor-dynamic-003: the box's
  // backdrop is the 50px of its half faded parent, whose shadow falls on
  // the other half of the box. The parent and that backdrop are one group,
  // faded once
  const { result } = await render(
    '<style>body{margin:0}.root{opacity:.5;width:50px;height:100px;' +
      'background:#008000;color:#0000ff}' +
      '.card{width:100px;height:100px;' +
      'backdrop-filter:drop-shadow(50px 0 0 currentcolor)}</style>' +
      '<div class="root"><div class="card"></div></div>',
  );
  await waitFor(async () => {
    await expectPixel(result.ctx, 75, 50, '#8080ff');
  });
  await expectPixel(result.ctx, 25, 50, '#80c080');
  await expectPixel(result.ctx, 110, 50, '#ffffff');
});

test('a faded box with a border has its backdrop once that is read back', async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // the third box of WPT's filter-effects/backdrop-filter-basic-blur: the
  // group a fade makes was kept as it was painted first, with no backdrop
  const result = await drawn(
    '<style>body{margin:0}div{width:60px;height:60px}</style>' +
      '<div style="background:#ffff00;padding:10px"><div style="opacity:.5;' +
      'border:2px solid #000000;backdrop-filter:invert(1)"></div></div>',
  );
  await waitForPixel(result.ctx, 40, 40, '#808080', { message: 'half blue' });
});

test('a box seen in perspective, or turned with text in it, has the backdrop it is drawn over, cut to it as it is drawn', async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // WPT's filter-effects/backdrop-filter-3d-transform-perspective: what was
  // behind the box as laid out was painted with it on its surface, which
  // was kept while that was still being read back, and never had it
  const result = await drawn(
    '<style>body{margin:0;color:transparent}.p{position:absolute;left:0;' +
      'top:0;width:100px;height:100px;background:#ffff00;perspective:600px}' +
      '.p div{width:100px;height:100px;border-radius:50%;' +
      'backdrop-filter:invert(1);transform:rotateY(60deg)}' +
      '.t{position:absolute;left:100px;top:0;width:100px;height:100px;' +
      'background:linear-gradient(#ff0000 50%,#00ff00 50%)}' +
      '.t div{position:absolute;left:10px;top:40px;width:80px;height:20px;' +
      'backdrop-filter:invert(1);transform:rotate(90deg)}</style>' +
      '<div class="p"><div></div></div><div class="t"><div>x</div></div>',
  );
  const ctx = result.ctx;
  await waitForPixel(ctx, 50, 50, '#0000ff', { message: 'its middle' });
  await expectPixel(ctx, 12, 50, '#ffff00');
  // in the corner its radius leaves, and out of it at the middle
  await expectPixel(ctx, 28, 8, '#ffff00');
  await expectPixel(ctx, 50, 8, '#0000ff');
  await waitForPixel(ctx, 143, 20, '#00ffff', { message: 'over the red' });
  await expectPixel(ctx, 143, 80, '#ff00ff');
  await expectPixel(ctx, 115, 48, '#ff0000');
});

test('a box that crosses another in a 3D scene has its backdrop only where it is in front', async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // each part it is painted in had the whole of its backdrop under it, over
  // the box it crosses
  const result = await drawn(
    '<style>body{margin:0}.p{width:100px;height:100px;background:#ffff00;' +
      'perspective:600px}.c{transform-style:preserve-3d;height:100px}' +
      '.c div{position:absolute;width:100px;height:100px}</style>' +
      '<div class="p"><div class="c"><div style="background:#ff0000;' +
      'transform:rotateY(40deg)"></div><div style="transform:' +
      'rotateY(-40deg);backdrop-filter:invert(1)"></div></div></div>',
  );
  await waitForPixel(result.ctx, 75, 50, '#00ffff', { message: 'in front' });
  await expectPixel(result.ctx, 25, 50, '#ff0000', { message: 'behind red' });
});

test("a box's backdrop is read from the nearest backdrop root around it, and nothing painted outside that", async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // Filter Effects 2, 3.1: an opacity under 1, a filter, a clip path, a
  // blend or a will-change naming one makes a backdrop root, and what the
  // box's filter reads is what the root's group has drawn up to the box.
  // Read from the whole document, the cyan around each root came out red
  // (WPT's backdrop-filter-backdrop-root-*)
  const cell = (style: string, top: number) =>
    `<div style="position:absolute;left:0;top:${top}px;width:20px;` +
    `height:20px;background:#008000;${style}">` +
    '<div style="position:absolute;left:20px;top:0;width:20px;' +
    'height:20px;backdrop-filter:invert(1)"></div></div>';
  const result = await drawn(
    '<style>body { margin: 0 } #c { position: relative; width: 60px;' +
      ' height: 140px; background: #00ffff }</style><div id="c">' +
      cell('', 0) +
      cell('opacity:0.8', 20) +
      cell('will-change:opacity', 40) +
      cell('filter:invert(0)', 60) +
      cell('clip-path:inset(-100px)', 80) +
      cell('mix-blend-mode:multiply', 100) +
      '</div>',
  );
  const ctx = result.ctx;
  await waitForPixel(ctx, 30, 10, '#ff0000', {
    message: 'no root but the document: its cyan, inverted',
  });
  for (const [y, what] of [
    [30, 'an opacity'],
    [50, 'a will-change'],
    [70, 'a filter'],
    [90, 'a clip path'],
    [110, 'a blend'],
  ] as const) {
    await waitForPixel(ctx, 30, y, '#00ffff', {
      message: `under ${what}, nothing the root drew there to invert`,
    });
  }
});

test('a share of the effect is no more than all of it, and a math function below nought is nought', () => {
  // Filter Effects 1, 13.1, and CSS Values 4, 10.12
  const ctx = { em: 16, rem: 16, vw: 1, vh: 1, scale: 1 };
  assert.deepStrictEqual(parseFilter('grayscale(300%) brightness(2)', ctx), [
    { fn: 'grayscale', amount: 1 },
    { fn: 'brightness', amount: 2 },
  ]);
  assert.deepStrictEqual(parseFilter('contrast(calc(-10))', ctx), [
    { fn: 'contrast', amount: 0 },
  ]);
  assert.strictEqual(parseFilter('contrast(-10)', ctx), undefined);
});

test("a filter's amount and turn take a length of the element's units in a calculation", () => {
  // CSS Values 4, 10.11: `sign(1em - 1px)` is a number, whose lengths are
  // the element's; read with no units, the function was no filter (WPT's
  // filter-effects/filter-sign-function)
  const ctx = { em: 16, rem: 16, vw: 1, vh: 1, scale: 1 };
  assert.deepStrictEqual(
    parseFilter('contrast(calc(sign(1em - 1px) * 2))', ctx),
    [{ fn: 'contrast', amount: 2 }],
  );
  assert.deepStrictEqual(
    parseFilter('hue-rotate(calc(sign(1em - 1px) * 2deg))', ctx),
    [{ fn: 'hue-rotate', angle: 2 }],
  );
});

test("a drop-shadow in currentColor runs as the element's colour, and a shorter list as the longer's functions at nothing at either end", () => {
  // WPT's filter-interpolation-002 and -004: kept as the keyword, no colour
  // mixed with it, and the list went over half way
  const ctx = { em: 16, rem: 16, vw: 800, vh: 600, scale: 1 };
  const style = {
    color: '#ffffff',
    colorSource: null,
    filter: parseFilter('drop-shadow(0 0)', ctx),
  };
  assert.deepEqual(
    interpolateField(
      'filter',
      colorEnd(style, 'filter'),
      parseFilter('drop-shadow(20px 10px 30px #008000)', ctx),
      0.5,
    ),
    [{ fn: 'drop-shadow', x: 10, y: 5, blur: 15, color: '#80c080' }],
  );
  const short = parseFilter('blur(6px)', ctx);
  const long = parseFilter('blur(10px) hue-rotate(180deg)', ctx);
  assert.deepEqual(interpolateField('filter', short, long, 0), [
    { fn: 'blur', radius: 6 },
    { fn: 'hue-rotate', angle: 0 },
  ]);
  assert.deepEqual(interpolateField('filter', short, long, 1), long);
});

test('none run to a filter list is that list at nothing at either end', () => {
  // Filter Effects 1, 10.4: `contrast(0)` to `none` is `contrast(1)` at its
  // end, where the end was taken as written, `none`
  assert.deepStrictEqual(
    interpolateField('filter', [{ fn: 'contrast', amount: 0 }], null, 1),
    [{ fn: 'contrast', amount: 1 }],
  );
  assert.deepStrictEqual(
    interpolateField(
      'backdropFilter',
      null,
      [{ fn: 'grayscale', amount: 1 }],
      0,
    ),
    [{ fn: 'grayscale', amount: 0 }],
  );
  assert.strictEqual(interpolateField('filter', null, null, 1), null);
});

test('a filter list adds onto what is under it, a backdrop as much as a filter, and accumulates function by function', () => {
  // Filter Effects 1, 15.4: `add` appends, and `accumulate` adds each
  // amount less its value at nothing, the shorter list filled out; lists
  // that are not alike leave the value alone
  const blur = (radius: number) => ({ fn: 'blur' as const, radius });
  const bright = (amount: number) => ({ fn: 'brightness' as const, amount });
  assert.deepStrictEqual(
    addField('backdropFilter', [blur(10)], [blur(40)], false),
    [blur(10), blur(40)],
  );
  assert.deepStrictEqual(
    addField('backdropFilter', [bright(0.25)], [bright(0.5)], true),
    [bright(-0.25)],
  );
  assert.deepStrictEqual(
    addField('filter', [blur(10), bright(0.75)], [blur(40)], true),
    [blur(50), bright(0.75)],
  );
  assert.deepStrictEqual(
    addField(
      'backdropFilter',
      [{ fn: 'contrast', amount: 0.75 }],
      [blur(40)],
      true,
    ),
    [blur(40)],
  );
});

test('a shadow cast from the same silhouette is made once and is what a fresh cast makes', () => {
  const width = 24;
  const height = 20;
  const make = (inner: number) => {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 4; y < 16; y += 1) {
      for (let x = 4; x < 16; x += 1) {
        const i = (y * width + x) * 4;
        data[i] = inner;
        data[i + 1] = 255 - inner;
        data[i + 3] = 255;
      }
    }
    return data;
  };
  const shadow = { x: 3, y: 2, blur: 3, color: '#000000' };
  const a = make(10);
  castShadow(a, width, height, shadow);
  // the colours inside change and the silhouette does not: the cast is
  // kept, and the result is the one a first cast makes of those colours
  const b = make(200);
  castShadow(b, width, height, shadow);
  const c = make(200);
  castShadow(c, width, height, { ...shadow, blur: 3.0001 });
  for (let i = 0; i < b.length; i += 1) {
    assert.ok(Math.abs(b[i] - c[i]) <= 1, `byte ${i}: ${b[i]} against ${c[i]}`);
  }
  // another silhouette is another cast
  const d = make(200);
  d[(10 * width + 17) * 4 + 3] = 255;
  castShadow(d, width, height, shadow);
  assert.notDeepEqual(Array.from(d), Array.from(b));
});

/** The `<filter>` with `id` in `markup`, and a lookup of the rest. */
function filterIn(markup: string, id = 'f') {
  const doc = parseDocument(markup, { xmlMode: true });
  const find = (n: unknown, want: string): DomElement | null => {
    const el = n as DomElement;
    if (el.attribs?.id === want) return el;
    for (const c of (el as { children?: unknown[] }).children ?? []) {
      const r = find(c, want);
      if (r) return r;
    }
    return null;
  };
  return { el: find(doc, id)!, lookup: (want: string) => find(doc, want) };
}

const SPACE: FilterSpace = {
  matrix: [1, 0, 0, 1, 0, 0],
  bbox: { x: 0, y: 0, width: 100, height: 100 },
  viewport: [300, 150],
  color: '#008000',
};

/** `compileFilter` run over a 100 by 100 box, the left half red and the
 *  right green, and the pixel at (`x`, `y`) in user units. */
function filtered(markup: string, space: FilterSpace = SPACE) {
  const { el, lookup } = filterIn(markup);
  const compiled = compileFilter(el, space, lookup);
  if (!compiled || compiled === 'none') return compiled;
  const { x: rx, y: ry, width: W, height: H } = compiled.region;
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const ux = x + rx;
      const uy = y + ry;
      if (ux < 0 || ux >= 100 || uy < 0 || uy >= 100) continue;
      const i = (y * W + x) * 4;
      if (ux < 50) data[i] = 255;
      else data[i + 1] = 128;
      data[i + 3] = 255;
    }
  }
  const out = runFilter(compiled, { width: W, height: H, data });
  return {
    region: compiled.region,
    at: (x: number, y: number) => {
      const i = ((y - ry) * W + (x - rx)) * 4;
      return [...out.data.slice(i, i + 4)];
    },
  };
}

test("a <filter>'s region is a tenth of the box past it each way, and nothing past it is drawn", () => {
  const run = filtered('<filter id="f"><feOffset/></filter>');
  assert.ok(run && run !== 'none');
  assert.deepStrictEqual(run.region, {
    x: -10,
    y: -10,
    width: 120,
    height: 120,
  });
  const user = filtered(
    '<filter id="f" filterUnits="userSpaceOnUse" x="10" y="0" width="20" height="10"><feOffset/></filter>',
  );
  assert.ok(user && user !== 'none');
  assert.deepStrictEqual(user.region, { x: 10, y: 0, width: 20, height: 10 });
  assert.strictEqual(
    filtered('<filter id="f"></filter>'),
    'none',
    'a filter with no primitive draws nothing',
  );
  assert.strictEqual(
    filtered('<filter id="f" width="0"><feOffset/></filter>'),
    'none',
    'nor one of no area',
  );
  assert.strictEqual(
    filtered('<filter id="f"><feOffset/></filter>', { ...SPACE, bbox: null }),
    'none',
    'nor one in units of a box that has none',
  );
});

test("feOffset and feDropShadow move by the user space's turn, not its scale alone", () => {
  // a user space turned half round about the box's middle: user (x, y) is
  // device (100 - x, 100 - y), so the red user half is on the device right
  const turned: FilterSpace = { ...SPACE, matrix: [-1, 0, 0, -1, 100, 100] };
  for (const markup of [
    '<filter id="f" color-interpolation-filters="sRGB"><feOffset dx="20"/></filter>',
    '<filter id="f" color-interpolation-filters="sRGB"><feDropShadow dx="20" dy="0" stdDeviation="0" flood-color="blue"/></filter>',
  ]) {
    const { el, lookup } = filterIn(markup);
    const compiled = compileFilter(el, turned, lookup);
    assert.ok(compiled && compiled !== 'none');
    const { x: rx, y: ry, width: W, height: H } = compiled.region;
    const data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const dx = x + rx;
        const dy = y + ry;
        if (dx < 0 || dx >= 100 || dy < 0 || dy >= 100) continue;
        const i = (y * W + x) * 4;
        if (dx >= 50) data[i] = 255;
        else data[i + 1] = 128;
        data[i + 3] = 255;
      }
    }
    const out = runFilter(compiled, { width: W, height: H, data }).data;
    const at = (x: number, y: number) => {
      const i = ((y - ry) * W + (x - rx)) * 4;
      return [...out.slice(i, i + 4)];
    };
    // 20 user units right is 20 device pixels left
    if (markup.includes('feOffset')) {
      // the red half reaches device 30
      assert.deepStrictEqual(at(35, 50).slice(0, 2), [255, 0], markup);
      assert.deepStrictEqual(at(25, 50).slice(0, 2), [0, 128], markup);
    } else {
      // the shadow falls past the box's left, and nothing past its right
      assert.deepStrictEqual(at(-5, 50), [0, 0, 255, 255], markup);
      assert.deepStrictEqual(at(105, 50), [0, 0, 0, 0], markup);
    }
  }
});

test('feFlood, feOffset and feColorMatrix, in sRGB and in linearRGB', () => {
  const flood = filtered(
    '<filter id="f" color-interpolation-filters="sRGB"><feFlood flood-color="rgb(0%, 100%, 50%)" flood-opacity=".5"/></filter>',
  );
  assert.ok(flood && flood !== 'none');
  assert.deepStrictEqual(flood.at(-5, -5), [0, 255, 128, 128]);
  // a flood in linearRGB comes out the colour it was given, give or take
  // a level of the round trip
  const linear = filtered(
    '<filter id="f"><feFlood flood-color="rgb(0%, 100%, 50%)"/></filter>',
  );
  assert.ok(linear && linear !== 'none');
  const [r, g, b, a] = linear.at(50, 50);
  assert.deepStrictEqual([r, g, a], [0, 255, 255]);
  assert.ok(Math.abs(b - 128) <= 1, `blue ${b}`);
  const moved = filtered(
    '<filter id="f" color-interpolation-filters="sRGB"><feOffset dx="60"/></filter>',
  );
  assert.ok(moved && moved !== 'none');
  assert.deepStrictEqual(moved.at(50, 50), [0, 0, 0, 0], 'nothing moved there');
  assert.deepStrictEqual(
    moved.at(70, 50),
    [255, 0, 0, 255],
    'the red half, on',
  );
  const swapped = filtered(
    '<filter id="f" color-interpolation-filters="sRGB"><feColorMatrix values="0 0 1 0 0  0 1 0 0 0  1 0 0 0 0  0 0 0 1 0"/></filter>',
  );
  assert.ok(swapped && swapped !== 'none');
  assert.deepStrictEqual(swapped.at(10, 10), [0, 0, 255, 255]);
});

test('feDisplacementMap moves by its map, and a tainted map moves nothing', () => {
  const map = (flood: string) =>
    filtered(
      '<filter id="f" color-interpolation-filters="sRGB">' +
        `<feFlood flood-color="${flood}"/>` +
        '<feDisplacementMap in="SourceGraphic" xChannelSelector="G" yChannelSelector="B" scale="100"/></filter>',
      { ...SPACE, color: 'rgb(0%, 100%, 50%)' },
    );
  const moved = map('rgb(0%, 100%, 50%)');
  assert.ok(moved && moved !== 'none');
  // each pixel takes the one 50 across: the green half comes left
  assert.deepStrictEqual(moved.at(10, 50), [0, 128, 0, 255]);
  assert.deepStrictEqual(moved.at(70, 50), [0, 0, 0, 0]);
  const tainted = map('currentColor');
  assert.ok(tainted && tainted !== 'none');
  assert.deepStrictEqual(tainted.at(10, 50), [255, 0, 0, 255], 'as it was');
});

test('a primitive reads the result it names, the one before for a name nothing made, and its subregion cuts it', () => {
  const run = filtered(
    '<filter id="f" color-interpolation-filters="sRGB">' +
      '<feFlood flood-color="#0000ff" result="blue"/>' +
      '<feFlood flood-color="#ffff00" x="0" y="0" width="20" height="20"/>' +
      '<feMerge><feMergeNode in="blue"/><feMergeNode in="nothing"/></feMerge></filter>',
  );
  assert.ok(run && run !== 'none');
  assert.deepStrictEqual(run.at(5, 5), [255, 255, 0, 255], 'the yellow corner');
  assert.deepStrictEqual(run.at(50, 50), [0, 0, 255, 255], 'blue under it');
  const composed = filtered(
    '<filter id="f" color-interpolation-filters="sRGB">' +
      '<feFlood flood-color="#0000ff" x="0" y="0" width="30" height="100"/>' +
      '<feComposite in="SourceGraphic" operator="in"/></filter>',
  );
  assert.ok(composed && composed !== 'none');
  assert.deepStrictEqual(composed.at(10, 50), [255, 0, 0, 255]);
  assert.deepStrictEqual(composed.at(40, 50), [0, 0, 0, 0], 'out of the flood');
});

test("feComposite's operators keep of each input what Compositing and Blending says", () => {
  // half-transparent blue over half-transparent red, in sRGB: each
  // operator's share of each worked out by hand
  const of = (op: string, k = '') =>
    filtered(
      '<filter id="f" color-interpolation-filters="sRGB">' +
        '<feFlood flood-color="#ff0000" flood-opacity=".5" result="r"/>' +
        '<feFlood flood-color="#0000ff" flood-opacity=".5" result="b"/>' +
        `<feComposite in="b" in2="r" operator="${op}" ${k}/></filter>`,
    );
  const at = (op: string, k = '') => {
    const run = of(op, k);
    assert.ok(run && run !== 'none');
    return run.at(50, 50);
  };
  // straight colour of a premultiplied result, rounded as the pass rounds it
  assert.deepStrictEqual(at('over'), [85, 0, 170, 191]);
  assert.deepStrictEqual(at('in'), [0, 0, 255, 64]);
  assert.deepStrictEqual(at('out'), [0, 0, 255, 64]);
  assert.deepStrictEqual(at('atop'), [128, 0, 128, 128]);
  assert.deepStrictEqual(at('xor'), [128, 0, 128, 128]);
  assert.deepStrictEqual(at('lighter'), [128, 0, 128, 255]);
  assert.deepStrictEqual(
    at('arithmetic', 'k1="0" k2="1" k3="1" k4="0"'),
    [128, 0, 128, 255],
  );
});

/** How many generated filters the subregion sweep runs, and the first
 *  one's seed. */
const SPAN_SEEDS = Number(process.env.SPAN_SEEDS ?? 40);
const SPAN_FROM = Number(process.env.SPAN_FROM ?? 1);

test('a primitive worked out within its subregion comes to what it does worked out over all of the region', () => {
  // glisse's scroll edges are four blurs and a dozen composites in a band
  // at the top and one at the foot of a sidebar, each worked out over all
  // of the sidebar's height and cut to its band after
  const ops = ['over', 'in', 'out', 'atop', 'xor', 'lighter', 'arithmetic'];
  for (let seed = SPAN_FROM; seed < SPAN_FROM + SPAN_SEEDS; seed += 1) {
    const rand = mulberry32(seed);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
    const sub = () =>
      rand() < 0.3
        ? ''
        : ` x="${Math.floor(rand() * 60) - 10}" y="${Math.floor(rand() * 60) - 10}"` +
          ` width="${1 + Math.floor(rand() * 80)}" height="${1 + Math.floor(rand() * 80)}"`;
    const names: string[] = ['SourceGraphic'];
    let body = '';
    for (let i = 0; i < 2 + Math.floor(rand() * 8); i += 1) {
      const result = `r${i}`;
      const a = pick(names);
      const b = pick(names);
      const kind = pick([
        'flood',
        'composite',
        'blur',
        'matrix',
        'transfer',
        'merge',
        'offset',
      ]);
      body +=
        kind === 'flood'
          ? `<feFlood flood-color="${pick(['#ff0000', '#00ff00', '#123456'])}" flood-opacity="${rand().toFixed(2)}"${sub()} result="${result}"/>`
          : kind === 'composite'
            ? `<feComposite in="${a}" in2="${b}" operator="${pick(ops)}" k1="${rand().toFixed(2)}" k2="${rand().toFixed(2)}" k3="${rand().toFixed(2)}" k4="${(rand() - 0.5).toFixed(2)}"${sub()} result="${result}"/>`
            : kind === 'blur'
              ? `<feGaussianBlur in="${a}" stdDeviation="${(rand() * 6).toFixed(1)}"${sub()} result="${result}"/>`
              : kind === 'matrix'
                ? `<feColorMatrix in="${a}" type="saturate" values="${rand().toFixed(2)}"${sub()} result="${result}"/>`
                : kind === 'transfer'
                  ? `<feComponentTransfer in="${a}"${sub()} result="${result}"><feFuncA type="linear" slope="${rand().toFixed(2)}" intercept="${(rand() / 2).toFixed(2)}"/></feComponentTransfer>`
                  : kind === 'merge'
                    ? `<feMerge${sub()} result="${result}"><feMergeNode in="${a}"/><feMergeNode in="${b}"/></feMerge>`
                    : `<feOffset in="${a}" dx="${Math.floor(rand() * 20) - 10}" dy="${Math.floor(rand() * 20) - 10}"${sub()} result="${result}"/>`;
      names.push(result);
    }
    const space = pick(['sRGB', 'linearRGB']);
    const { el, lookup } = filterIn(
      `<filter id="f" filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" x="-20" y="-20" width="140" height="140" color-interpolation-filters="${space}">${body}</filter>`,
    );
    const compiled = compileFilter(el, SPACE, lookup);
    assert.ok(compiled && compiled !== 'none', `seed ${seed}`);
    const { width: W, height: H } = compiled.region;
    const data = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < data.length; i += 1) {
      data[i] = Math.floor(rand() * 256);
    }
    const within = runFilter(compiled, { width: W, height: H, data }).data;
    const whole = runFilter(
      compiled,
      { width: W, height: H, data },
      {},
      false,
    ).data;
    let apart = 0;
    for (let i = 0; i < within.length; i += 1) {
      if (within[i] !== whole[i]) apart += 1;
    }
    assert.strictEqual(apart, 0, `seed ${seed}: ${body}`);
  }
});

/** How many generated filters the row sweep runs, and the first one's
 *  seed. */
const ROW_SEEDS = Number(process.env.ROW_SEEDS ?? 40);
const ROW_FROM = Number(process.env.ROW_FROM ?? 1);

test('a filter run again over the rows that changed comes to what it does run over all of them', () => {
  // a hover in glisse's sidebar changes a few rows between the two bands
  // its scroll edges blur, and ran all of the filter again
  const ops = ['over', 'in', 'out', 'atop', 'xor', 'lighter', 'arithmetic'];
  const W = 100;
  const H = 160;
  let banded = 0;
  for (let seed = ROW_FROM; seed < ROW_FROM + ROW_SEEDS; seed += 1) {
    const rand = mulberry32(seed);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
    // bands at the top and the foot, as glisse's, and anywhere
    const sub = () => {
      const r = rand();
      if (r < 0.2) return '';
      const y = r < 0.5 ? -20 : r < 0.8 ? 100 : Math.floor(rand() * 140) - 20;
      return ` x="-20" y="${y}" width="140" height="${10 + Math.floor(rand() * 60)}"`;
    };
    const names: string[] = ['SourceGraphic'];
    let body = '';
    for (let i = 0; i < 2 + Math.floor(rand() * 10); i += 1) {
      const result = `r${i}`;
      const a = pick(names);
      const b = pick(names);
      const kind = pick(['flood', 'composite', 'blur', 'matrix', 'offset']);
      body +=
        kind === 'flood'
          ? `<feFlood flood-color="${pick(['#ff0000', '#123456'])}" flood-opacity="${rand().toFixed(2)}"${sub()} result="${result}"/>`
          : kind === 'composite'
            ? `<feComposite in="${a}" in2="${b}" operator="${pick(ops)}" k1="0" k2="1" k3="1" k4="0"${sub()} result="${result}"/>`
            : kind === 'blur'
              ? `<feGaussianBlur in="${a}" stdDeviation="${(rand() * 8).toFixed(1)}"${sub()} result="${result}"/>`
              : kind === 'matrix'
                ? `<feColorMatrix in="${a}" type="saturate" values="${rand().toFixed(2)}"${sub()} result="${result}"/>`
                : `<feOffset in="${a}" dx="${Math.floor(rand() * 10) - 5}" dy="${Math.floor(rand() * 20) - 10}"${sub()} result="${result}"/>`;
      names.push(result);
    }
    const { el, lookup } = filterIn(
      `<filter id="f" filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" x="-20" y="-20" width="140" height="${H + 20}" color-interpolation-filters="sRGB">${body}</filter>`,
    );
    const compiled = compileFilter(el, SPACE, lookup);
    assert.ok(compiled && compiled !== 'none', `seed ${seed}`);
    const step = { kind: 'graph' as const, filter: compiled, key: 'f' };
    const before = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < before.length; i += 1) {
      before[i] = Math.floor(rand() * 256);
    }
    // a few rows changed, somewhere
    const after = before.slice();
    const r0 = Math.floor(rand() * H);
    const r1 = Math.min(H, r0 + 1 + Math.floor(rand() * 12));
    for (let i = r0 * W * 4; i < r1 * W * 4; i += 1) {
      after[i] = Math.floor(rand() * 256);
    }
    const out = before.slice();
    runSteps(out, W, H, [step]);
    const whole = after.slice();
    runSteps(whole, W, H, [step]);
    if (!runGraphRows(out, after, W, H, compiled, r0, r1)) continue;
    banded += 1;
    let apart = 0;
    for (let i = 0; i < out.length; i += 1) if (out[i] !== whole[i]) apart += 1;
    assert.strictEqual(apart, 0, `seed ${seed}, rows ${r0} to ${r1}: ${body}`);
  }
  assert.ok(banded > ROW_SEEDS / 4, `${banded} run over some rows alone`);
});

test('a negative stdDeviation is none on its axis, leaving the input as it was there, as every engine draws it', () => {
  // css/filter-effects/feGaussianBlur-negative-deviation.svg and
  // feDropShadow-negative-deviation.svg: since #2251 ran the filter, a
  // negative deviation drew nothing at all
  for (const blur of ['-1', '-1 -1']) {
    const f = filtered(
      `<svg><filter id="f"><feGaussianBlur stdDeviation="${blur}"/></filter></svg>`,
    );
    assert.ok(f && f !== 'none');
    assert.deepStrictEqual(f.at(10, 10), [255, 0, 0, 255], blur);
    assert.deepStrictEqual(f.at(90, 90), [0, 128, 0, 255], blur);
  }
  // one axis blurred and the other not: the edge across stays sharp
  const across = filtered(
    '<svg><filter id="f"><feGaussianBlur stdDeviation="-1 4"/></filter></svg>',
  );
  assert.ok(across && across !== 'none');
  assert.deepStrictEqual(across.at(49, 50), [255, 0, 0, 255]);
  assert.deepStrictEqual(across.at(50, 50), [0, 128, 0, 255]);
  const shadow = filtered(
    '<svg><filter id="f"><feDropShadow stdDeviation="-1" dx="0" dy="0"/></filter></svg>',
  );
  assert.ok(shadow && shadow !== 'none');
  assert.deepStrictEqual(shadow.at(10, 10), [255, 0, 0, 255]);
});

test("a drawing's empty shape is not rendered, and nor is the result of the filter it names", async (t) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // css/filter-effects/svg-empty-element-with-filter-001: since #2251 ran
  // the filter, a flood over a rect of no size covered the drawing
  const result = await drawn(
    '<svg width="100" height="100" style="display:block">' +
      '<filter id="f" filterUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">' +
      '<feFlood flood-color="#ff0000"/></filter>' +
      '<rect x="10" y="10" width="0" height="0" filter="url(#f)"/>' +
      '<circle cx="40" cy="40" r="0" filter="url(#f)"/>' +
      '<path d="" filter="url(#f)"/>' +
      '<polygon points="" filter="url(#f)"/>' +
      '<rect x="80" y="80" width="10" height="10" fill="#0000ff"/>' +
      '</svg>',
  );
  await waitForPixel(result.ctx, 85, 85, '#0000ff', { message: 'drawn' });
  await expectPixel(result.ctx, 50, 50, '#ffffff', {
    message: 'no flood of an empty shape',
  });
});

test("a drawing's element blends with what the drawing drew under it, and in a group that isolates with what the group drew alone", async (t) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // css/compositing/svg/mix-blend-mode-svg-rectangle and
  // mix-blend-mode/mix-blend-mode-plus-lighter-svg-basic: `SvgView` drew
  // each element over what was under it, whatever its mode
  const result = await drawn(
    '<style>.add { mix-blend-mode: plus-lighter; opacity: 0.6 }</style>' +
      '<svg width="200" height="80" style="display:block">' +
      '<rect width="40" height="40" fill="#00ffff"/>' +
      '<rect width="40" height="40" fill="#ff0000" style="mix-blend-mode: multiply"/>' +
      '<g style="isolation: isolate">' +
      '<rect class="add" x="100" width="40" height="40" fill="#000064"/>' +
      '<rect class="add" x="120" y="20" width="40" height="40" fill="#000064"/>' +
      '</g>' +
      '</svg>',
  );
  // aqua times red
  await waitForPixel(result.ctx, 20, 20, '#000000', {
    message: 'multiplied',
    tolerance: 2,
  });
  // each rect alone is its blue at 0.6 over the page's white, as the group
  // was drawn over nothing and then over the page
  await expectPixel(result.ctx, 105, 5, '#6666a2', {
    message: 'one rect, the group over white',
    tolerance: 3,
  });
  // where they meet, the two added in the group: 0.6 + 0.6 of the blue,
  // opaque, and none of the page's white, which an element added straight
  // onto the page would have kept
  await expectPixel(result.ctx, 130, 30, '#000078', {
    message: 'the two added, in the group',
    tolerance: 3,
  });
});

test('a drawing that is a stacking context keeps what blends in it to itself, a will-change group too, and a use of a blending element blends', async (t) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // WPT's svg/render/reftests/blending-svg-*: a root under `contain: paint`
  // isolated nothing, so a black `difference` over a green page left the
  // page green; a group a `will-change: opacity` made a group isolated
  // nothing; and a `<use>` of a blending rect was drawn by `SvgView`, which
  // blends nothing
  const result = await drawn(
    '<div style="background:#008000;width:300px">' +
      '<svg width="40" height="40" style="display:block;contain:paint">' +
      '<rect width="40" height="40" fill="#000000" style="mix-blend-mode: difference"/>' +
      '</svg>' +
      '<svg width="40" height="40" style="display:block">' +
      '<g style="will-change: opacity">' +
      '<rect width="40" height="40" fill="#000000" style="mix-blend-mode: difference"/>' +
      '</g></svg>' +
      '<svg width="40" height="40" style="display:block">' +
      '<defs><rect id="r" width="40" height="40" fill="#ff0000" style="mix-blend-mode: multiply"/></defs>' +
      '<use href="#r"/></svg>' +
      '</div>',
  );
  await waitForPixel(result.ctx, 20, 20, '#000000', {
    message: 'a root that is a stacking context, isolated',
    tolerance: 2,
  });
  await waitForPixel(result.ctx, 20, 60, '#000000', {
    message: 'a will-change group, isolated',
    tolerance: 2,
  });
  // red times the page's green
  await waitForPixel(result.ctx, 20, 100, '#000000', {
    message: 'the use of a blending rect, multiplied',
    tolerance: 2,
  });
});

test("an feTurbulence's plane is made once and kept, and a run that cuts it to its subregion leaves what is kept whole", () => {
  // a page's hand-drawn strokes are a group under feTurbulence whose paths a
  // script moves at every frame of a scroll: the noise is the same at every
  // frame, and was made again at each
  const whole = filtered(
    '<filter id="f" filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" x="0" y="0" width="100" height="100"><feTurbulence type="fractalNoise" baseFrequency=".05" numOctaves="2" seed="913"/></filter>',
  );
  const cut = filtered(
    '<filter id="f" filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" x="0" y="0" width="100" height="100"><feTurbulence type="fractalNoise" baseFrequency=".05" numOctaves="2" seed="913" x="0" y="0" width="50" height="100"/></filter>',
  );
  const again = filtered(
    '<filter id="f" filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" x="0" y="0" width="100" height="100"><feTurbulence type="fractalNoise" baseFrequency=".05" numOctaves="2" seed="913"/></filter>',
  );
  assert.ok(whole && whole !== 'none' && cut && cut !== 'none');
  assert.ok(again && again !== 'none');
  // the cut run has nothing past its subregion, and the noise inside it
  assert.deepStrictEqual(cut.at(75, 40), [0, 0, 0, 0]);
  assert.deepStrictEqual(cut.at(25, 40), whole.at(25, 40));
  for (let y = 0; y < 100; y += 7) {
    for (let x = 0; x < 100; x += 7) {
      assert.deepStrictEqual(again.at(x, y), whole.at(x, y), `${x},${y}`);
    }
  }
  assert.ok(whole.at(75, 40)[3] > 0);
});

/** Filter Effects 1, 9.21's reference code, as it is written there: a
 *  channel at a time, an octave at a time. */
function referenceTurbulence(
  W: number,
  H: number,
  p: {
    seed: number;
    octaves: number;
    fractal: boolean;
    bx: number;
    by: number;
  },
  region: { x: number; y: number },
  matrix: number[],
): Float32Array {
  const BSize = 0x100;
  const BM = 0xff;
  const PerlinN = 0x1000;
  const M = 2147483647;
  const random = (s: number) => {
    s = 16807 * (s % 127773) - 2836 * Math.floor(s / 127773);
    return s <= 0 ? s + M : s;
  };
  let seed = p.seed;
  if (seed <= 0) seed = -(seed % (M - 1)) + 1;
  if (seed > M - 1) seed = M - 1;
  const sel = new Int32Array(BSize + BSize + 2);
  const gradient = [0, 1, 2, 3].map(() =>
    Array.from({ length: BSize + BSize + 2 }, () => new Float64Array(2)),
  );
  for (let k = 0; k < 4; k += 1) {
    for (let i = 0; i < BSize; i += 1) {
      sel[i] = i;
      for (let j = 0; j < 2; j += 1) {
        seed = random(seed);
        gradient[k][i][j] = ((seed % (BSize + BSize)) - BSize) / BSize;
      }
      const g = gradient[k][i];
      const s = Math.sqrt(g[0] * g[0] + g[1] * g[1]);
      g[0] /= s;
      g[1] /= s;
    }
  }
  for (let i = BSize - 1; i > 0; i -= 1) {
    const k = sel[i];
    seed = random(seed);
    const j = seed % BSize;
    sel[i] = sel[j];
    sel[j] = k;
  }
  for (let i = 0; i < BSize + 2; i += 1) {
    sel[BSize + i] = sel[i];
    for (let k = 0; k < 4; k += 1) {
      gradient[k][BSize + i][0] = gradient[k][i][0];
      gradient[k][BSize + i][1] = gradient[k][i][1];
    }
  }
  const noise2 = (ch: number, vx: number, vy: number) => {
    const s = (t: number) => t * t * (3 - 2 * t);
    const lerp = (t: number, a: number, b: number) => a + t * (b - a);
    let t = vx + PerlinN;
    const bx0 = Math.trunc(t) & BM;
    const bx1 = (bx0 + 1) & BM;
    const rx0 = t - Math.trunc(t);
    const rx1 = rx0 - 1;
    t = vy + PerlinN;
    const by0 = Math.trunc(t) & BM;
    const by1 = (by0 + 1) & BM;
    const ry0 = t - Math.trunc(t);
    const ry1 = ry0 - 1;
    const i = sel[bx0];
    const j = sel[bx1];
    const g = gradient[ch];
    const dot = (b: number, rx: number, ry: number) =>
      rx * g[b][0] + ry * g[b][1];
    const a = lerp(
      s(rx0),
      dot(sel[i + by0], rx0, ry0),
      dot(sel[j + by0], rx1, ry0),
    );
    const b = lerp(
      s(rx0),
      dot(sel[i + by1], rx0, ry1),
      dot(sel[j + by1], rx1, ry1),
    );
    return lerp(s(ry0), a, b);
  };
  const det = matrix[0] * matrix[3] - matrix[1] * matrix[2];
  const inv = [
    matrix[3] / det,
    -matrix[1] / det,
    -matrix[2] / det,
    matrix[0] / det,
    (matrix[2] * matrix[5] - matrix[3] * matrix[4]) / det,
    (matrix[1] * matrix[4] - matrix[0] * matrix[5]) / det,
  ];
  const out = new Float32Array(W * H * 4);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const px = region.x + x + 0.5;
      const py = region.y + y + 0.5;
      const ux = inv[0] * px + inv[2] * py + inv[4];
      const uy = inv[1] * px + inv[3] * py + inv[5];
      const i = (y * W + x) * 4;
      for (let ch = 0; ch < 4; ch += 1) {
        let sum = 0;
        let fx = p.bx;
        let fy = p.by;
        let ratio = 1;
        for (let o = 0; o < p.octaves; o += 1) {
          const v = noise2(ch, ux * fx, uy * fy);
          sum += (p.fractal ? v : Math.abs(v)) / ratio;
          fx *= 2;
          fy *= 2;
          ratio *= 2;
        }
        const value = p.fractal ? (sum + 1) / 2 : sum;
        out[i + ch] = value < 0 ? 0 : value > 1 ? 1 : value;
      }
      const a = out[i + 3];
      out[i] *= a;
      out[i + 1] *= a;
      out[i + 2] *= a;
    }
  }
  return out;
}

test("feTurbulence's noise is the reference code's to the bit, fractal and turbulence, through any matrix, inside its subregion and nothing past it", () => {
  const rand = mulberry32(2026);
  for (let seed = 1; seed <= 60; seed += 1) {
    const W = 3 + Math.floor(rand() * 40);
    const H = 3 + Math.floor(rand() * 40);
    const turn = rand() * Math.PI * 2;
    const scale = 0.3 + rand() * 3;
    const skew = rand() < 0.3 ? rand() - 0.5 : 0;
    const matrix = [
      Math.cos(turn) * scale,
      Math.sin(turn) * scale,
      -Math.sin(turn) * scale + skew,
      Math.cos(turn) * scale,
      (rand() - 0.5) * 2000,
      (rand() - 0.5) * 2000,
    ];
    const p = {
      seed: Math.round((rand() - 0.3) * (rand() < 0.2 ? 1e10 : 50)),
      octaves: 1 + Math.floor(rand() * 5),
      fractal: rand() < 0.5,
      bx: rand() < 0.1 ? 0 : rand() * 0.3,
      by: rand() < 0.1 ? 0 : rand() * 0.3,
    };
    const region = {
      x: Math.floor((rand() - 0.5) * 600),
      y: Math.floor((rand() - 0.5) * 600),
      width: W,
      height: H,
    };
    const made = turbulence(W, H, p, {
      region,
      matrix,
    } as unknown as Parameters<typeof turbulence>[3]);
    const want = referenceTurbulence(W, H, p, region, matrix);
    assert.deepStrictEqual(made, want, `seed ${seed}: ${JSON.stringify(p)}`);
    // within a span, the same inside it and nothing outside
    const span = { x0: 1, y0: 2, x1: W - 1, y1: H - 1 };
    const cut = turbulence(
      W,
      H,
      p,
      { region, matrix } as unknown as Parameters<typeof turbulence>[3],
      span,
    );
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const inside = x >= 1 && x < W - 1 && y >= 2 && y < H - 1;
        for (let c = 0; c < 4; c += 1) {
          const i = (y * W + x) * 4 + c;
          assert.strictEqual(cut[i], inside ? want[i] : 0, `seed ${seed}`);
        }
      }
    }
  }
});

test('a plane read twice by one primitive is not converted under the other read, and a displacement moves its `in` in its own space', () => {
  // each plane read for the last time is converted where it is rather than
  // copied: a displacement map of the source by itself reads one plane as
  // both inputs, and the second read converted the first's
  const twice = filtered(
    '<filter id="f" color-interpolation-filters="linearRGB"><feDisplacementMap in="SourceGraphic" in2="SourceGraphic" scale="12" xChannelSelector="R" yChannelSelector="A"/></filter>',
  );
  const apart = filtered(
    '<filter id="f" color-interpolation-filters="linearRGB"><feOffset in="SourceGraphic" result="copy"/><feDisplacementMap in="SourceGraphic" in2="copy" scale="12" xChannelSelector="R" yChannelSelector="A"/></filter>',
  );
  assert.ok(twice && twice !== 'none' && apart && apart !== 'none');
  for (let y = -10; y < 110; y += 3) {
    for (let x = -10; x < 110; x += 3) {
      assert.deepStrictEqual(twice.at(x, y), apart.at(x, y), `${x},${y}`);
    }
  }
  // the red half moved by its own red, so the green half shows across the
  // line between them
  assert.deepStrictEqual(twice.at(10, 50), [255, 0, 0, 255]);
});

// --- a filter graph run by the context (docs/prd-svg-filters-gpu.md) ---------

test('an feImage that names an image fills its subregion with it, as its preserveAspectRatio places it', () => {
  // Filter Effects 1, 9.15: a two pixel image, red then green, into a 100
  // by 100 subregion
  const image = {
    width: 2,
    height: 1,
    data: new Uint8ClampedArray([255, 0, 0, 255, 0, 128, 0, 255]),
  };
  const pixels = (fit: string) => {
    const { el, lookup } = filterIn(
      `<filter id="f" x="0" y="0" width="1" height="1">` +
        `<feImage href="a.png" preserveAspectRatio="${fit}"/></filter>`,
    );
    const compiled = compileFilter(el, SPACE, lookup);
    assert.ok(compiled && compiled !== 'none');
    const out = feImagePixels(compiled.primitives[0], compiled.region, image);
    return (x: number, y: number) => {
      const i = (y * out.width + x) * 4;
      return [...out.data.slice(i, i + 4)];
    };
  };
  const none = pixels('none');
  assert.deepStrictEqual(none(10, 5), [255, 0, 0, 255], 'stretched: red');
  assert.deepStrictEqual(none(90, 95), [0, 128, 0, 255], 'and green');
  const meet = pixels('xMidYMid meet');
  assert.deepStrictEqual(meet(10, 10), [0, 0, 0, 0], 'met: nothing above');
  assert.deepStrictEqual(meet(10, 50), [255, 0, 0, 255], 'and it, centred');
  const start = pixels('xMinYMin meet');
  assert.deepStrictEqual(start(10, 10), [255, 0, 0, 255], 'at the top');
  assert.deepStrictEqual(start(10, 60), [0, 0, 0, 0], 'and nothing below');
});

test("an feImage's subregion places its image whole, where the filter region cuts it", () => {
  // a subregion three times the region each way, and the image's middle
  // third is what the region shows (WPT's
  // feimage-subregion-beyond-filter-region)
  const image = { width: 9, height: 1, data: new Uint8ClampedArray(36) };
  for (let x = 0; x < 9; x += 1) {
    const green = x >= 3 && x < 6;
    image.data.set(green ? [0, 128, 0, 255] : [255, 0, 0, 255], x * 4);
  }
  const { el, lookup } = filterIn(
    `<filter id="f" filterUnits="userSpaceOnUse" x="0" y="0" width="90" height="90">` +
      `<feImage x="-90" y="-90" width="270" height="270" href="a.png" preserveAspectRatio="none"/></filter>`,
  );
  const compiled = compileFilter(el, SPACE, lookup);
  assert.ok(compiled && compiled !== 'none');
  const moved = shiftedFilter(compiled, 7, 0);
  for (const filter of [compiled, moved]) {
    const out = feImagePixels(filter.primitives[0], filter.region, image);
    for (const x of [20, 45, 70]) {
      const i = (45 * out.width + x) * 4;
      assert.deepStrictEqual(
        [...out.data.slice(i, i + 4)],
        [0, 128, 0, 255],
        `at ${x}`,
      );
    }
  }
});

test("a box's filter shows an feImage of an element and an feImage of a drawing, read with the box", async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // an element is drawn from its subregion's corner, as a <use> of it is,
  // and a drawing fitted into its own; what the functions before the
  // <filter> do to the box they do to neither
  const drawing =
    "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'>" +
    "<rect width='1' height='1' fill='green'/></svg>";
  const { result } = await render(
    '<style>body { margin: 0 } div { width: 40px; height: 20px;' +
      ' background: red } #shown { fill: blue }' +
      ' #a { filter: url(#element) } #b { filter: url(#drawn) }' +
      ' #c { filter: brightness(0) url(#element) }</style>' +
      '<div id="a"></div><div id="b"></div><div id="c"></div>' +
      '<svg width="0" height="0"><defs>' +
      '<rect id="shown" x="10" width="10" height="20"/></defs>' +
      '<filter id="element" x="0" y="0" width="1" height="1">' +
      '<feImage href="#shown" x="10" y="0"/>' +
      '<feMerge><feMergeNode in="SourceGraphic"/><feMergeNode/></feMerge>' +
      '</filter>' +
      '<filter id="drawn" primitiveUnits="objectBoundingBox" x="0" y="0"' +
      ` width="1" height="1"><feImage href="${drawing}" x="0" y="0"` +
      ' width=".5" height="1" preserveAspectRatio="none"/><feTile/></filter>' +
      '</svg>',
  );
  const ctx = result.ctx;
  await waitForPixel(ctx, 25, 10, '#0000ff', { message: 'the element' });
  await waitForPixel(ctx, 5, 10, '#ff0000', { message: 'the box beside it' });
  await waitForPixel(ctx, 5, 30, '#008000', { message: 'the drawing' });
  await waitForPixel(ctx, 35, 30, '#008000', { message: 'and its tile' });
  await waitForPixel(ctx, 25, 50, '#0000ff', { message: 'not darkened' });
  await waitForPixel(ctx, 5, 50, '#000000', { message: 'as the box is' });
});

test("an inline box's filter is run over what it has on its lines", async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // its text, its background and an inline-block in it, and nothing beside
  // it on the line; and a <filter>'s region is of its fragments
  const inner =
    '<i style="display:inline-block;width:10px;height:10px;background:red"></i>';
  const { result, node } = await render(
    '<style>body { margin: 0; font: 20px/30px sans-serif } div { height: 30px }' +
      ' span { background: red } #a { filter: brightness(0) }' +
      ' #b { filter: url(#blue) }</style>' +
      `<div>${inner}<span id="a">${inner} xx</span>${inner}</div>` +
      `<div>${inner}<span id="b">${inner} xx</span>${inner}</div>` +
      '<svg width="0" height="0"><filter id="blue" x="0" y="0" width="1" height="1"' +
      ' color-interpolation-filters="sRGB"><feColorMatrix' +
      ' values="0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 0 0 1 0"/></filter></svg>',
  );
  const ctx = result.ctx;
  const el = view(node);
  const spot = async (id: string, color: string) => {
    const box = el.elementRect(findById(el.document, id)!)!;
    const y = Math.round(box.y + 2);
    const right = Math.floor(box.x + box.width);
    await waitForPixel(ctx, right - 2, y, color, { message: `#${id}'s end` });
    await expectPixel(ctx, Math.ceil(box.x) + 1, y, color, {
      message: `#${id}'s start`,
    });
    // what is beside it on the line is as it was
    const beside = Math.round(box.y + box.height / 2);
    await expectPixel(ctx, 2, beside, '#ff0000', { message: 'before it' });
    await expectPixel(ctx, right + 5, beside, '#ff0000', {
      message: 'after it',
    });
  };
  await spot('a', '#000000');
  await spot('b', '#0000ff');
  // and taken off, it is drawn as it was
  const a = findById(el.document, 'a')!;
  a.attribs.style = 'filter: none';
  await act(() => {
    el.touchDocument([
      { type: 'attributes', target: a, attributeName: 'style' },
    ]);
  });
  const box = el.elementRect(a)!;
  await waitForPixel(
    ctx,
    Math.ceil(box.x) + 1,
    Math.round(box.y + 2),
    '#ff0000',
    {
      message: 'unfiltered',
    },
  );
});

test('a filter runs over a box in which something that draws nothing reaches past the viewer', async (t: TestContext) => {
  // WPT's filter-unbounded-child-in-layer-plane: a child faded to nothing,
  // turned through its perspective's eye, has no end on the page, and the
  // filter of all the box shows was dropped as too large to run
  if (!FONTS) return t.skip('no font files for the in-process server');
  const { result, node } = await render(
    '<style>body { margin: 0 } #f { position: relative; width: 200px;' +
      ' height: 100px; perspective: 100px; filter: drop-shadow(60px 0 #0000ff) }' +
      ' #f i { position: absolute; top: 0; left: 0; width: 2000px; height: 100px;' +
      ' background: red; transform: rotateY(70deg); opacity: 0 }' +
      ' #f b { position: absolute; top: 20px; left: 20px; width: 40px;' +
      ' height: 40px; background: #00ff00 }</style>' +
      '<div id="f"><i></i><b></b></div>',
  );
  const { x, y } = view(node).abs;
  await waitForPixel(result.ctx, x + 100, y + 40, '#0000ff', {
    message: 'its shadow',
  });
  await expectPixel(result.ctx, x + 40, y + 40, '#00ff00');
  await expectPixel(result.ctx, x + 150, y + 40, '#ffffff');
});

test('a hidden drawing draws what is visible in it again, and what a filter makes of what is not', async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  const { result } = await render(
    '<style>body { margin: 0 } svg { display: block; visibility: hidden }' +
      ' .shown { visibility: visible }</style>' +
      '<svg width="60" height="20"><rect width="20" height="20" fill="red"/>' +
      '<rect class="shown" x="20" width="20" height="20" fill="blue"/>' +
      '<g visibility="visible"><rect x="40" width="20" height="20" fill="blue"/></g></svg>' +
      '<svg width="60" height="20"><filter id="f" filterUnits="userSpaceOnUse"' +
      ' x="0" y="0" width="20" height="20"><feFlood flood-color="green"/></filter>' +
      '<rect width="60" height="20" fill="red" filter="url(#f)"/></svg>' +
      '<svg width="60" height="20"><rect width="60" height="20" fill="red"/></svg>',
  );
  const ctx = result.ctx;
  await waitForPixel(ctx, 30, 10, '#0000ff', { message: 'by a rule' });
  await waitForPixel(ctx, 50, 10, '#0000ff', { message: 'by an attribute' });
  await waitForPixel(ctx, 10, 30, '#008000', { message: 'the flood' });
  await expectPixel(ctx, 10, 10, '#ffffff', { message: 'hidden as it was' });
  await expectPixel(ctx, 40, 30, '#ffffff', { message: 'past the region' });
  await expectPixel(ctx, 30, 50, '#ffffff', { message: 'and one all hidden' });
});

test("a box's filter shows the image an feImage names, once it is in", async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // it drew nothing at all: the image was never asked for (WPT's
  // effect-reference-feimage-001 to -004)
  const png = pixelsPng(2, 1, (x) => (x ? [0, 128, 0] : [255, 0, 0]));
  const { result } = await renderWithBytes(
    '<style>body { margin: 0 } #f { width: 40px; height: 20px;' +
      ' filter: url(#r) }</style><div id="f"></div>' +
      '<svg width="0" height="0"><filter id="r" x="0" y="0" width="100%"' +
      ' height="100%"><feImage href="pic.png" preserveAspectRatio="none"/>' +
      '</filter></svg>',
    { 'pic.png': png },
  );
  const ctx = result.ctx;
  await waitForPixel(ctx, 5, 10, '#ff0000', { message: 'its red half' });
  await waitForPixel(ctx, 35, 10, '#008000', { message: 'its green half' });
});

test('an feImage asks for the image it names as it is put in, though nothing it filters is drawn, and not for an element of its document', async () => {
  // WPT's query-encoding `SVG <feImage>`: the filter is on a rect of no size,
  // so no paint ever compiles it, and Chrome fetches the image all the same
  const asked: string[] = [];
  await renderX11(
    h(Html, {
      source:
        '<svg><filter id="f"><feImage href="pic.png"/>' +
        '<feImage href="#r"/></filter><rect id="r" filter="url(#f)"/></svg>',
      partial: false,
      baseUrl: 'https://a.test/',
      onResource: (r: { url: string }) => {
        asked.push(r.url);
        return null;
      },
    }),
    { backend: 'mock' },
  );
  await waitFor(() => assert.ok(asked.length > 0, 'nothing asked'));
  assert.deepStrictEqual(asked, ['https://a.test/pic.png']);
});

test('a <filter> handed to a context is its primitives as numbers: lengths in region pixels, colours premultiplied, a tainted map moving nothing, and no feImage', () => {
  const graphOf = (markup: string, space: FilterSpace = SPACE) => {
    const { el, lookup } = filterIn(markup);
    const compiled = compileFilter(el, space, lookup);
    assert.ok(compiled && compiled !== 'none');
    return { compiled, graph: filterGraphOf(compiled) };
  };
  // FreeHand's, at 2x and drawn 30 across and 40 down
  const at2x: FilterSpace = { ...SPACE, matrix: [2, 0, 0, 2, 30, 40] };
  const { compiled, graph } = graphOf(
    '<filter id="f" x="-5%" y="-5%" width="110%" height="110%">' +
      '<feTurbulence type="fractalNoise" baseFrequency=".035" numOctaves="2" seed="7" result="n"/>' +
      '<feDisplacementMap in="SourceGraphic" in2="n" scale="3.2"/></filter>',
    at2x,
  );
  assert.ok(graph);
  const r = compiled.region;
  assert.deepStrictEqual([graph.width, graph.height], [r.width, r.height]);
  // user units to region pixels: the region's corner is the surface's
  assert.deepStrictEqual(graph.matrix, [2, 0, 0, 2, 30 - r.x, 40 - r.y]);
  assert.deepStrictEqual(
    graph.primitives.map((p) => [p.kind, p.inputs, p.space]),
    [
      ['feturbulence', [], 'linear'],
      ['fedisplacementmap', ['SourceGraphic', 0], 'linear'],
    ],
  );
  assert.deepStrictEqual(graph.primitives[0].params, {
    bx: 0.035,
    by: 0.035,
    octaves: 2,
    fractal: true,
    seed: 7,
  });
  assert.deepStrictEqual(graph.primitives[1].params, {
    scaleX: 6.4,
    scaleY: 6.4,
    xc: 3,
    yc: 3,
  });
  assert.deepStrictEqual(graph.primitives[0].sub, [0, 0, r.width, r.height]);
  assert.strictEqual(graph.precision, undefined, 'half floats do');
  // a map made from the source moves nothing (9.13)
  const tainted = graphOf(
    '<filter id="f"><feOffset dx="3" result="o"/><feDisplacementMap in="SourceGraphic" in2="o" scale="9"/></filter>',
    at2x,
  ).graph!;
  assert.deepStrictEqual(tainted.primitives[0].params, { dx: 6, dy: 0 });
  assert.deepStrictEqual(
    [tainted.primitives[1].params.scaleX, tainted.primitives[1].params.scaleY],
    [0, 0],
  );
  // a flood's colour premultiplied; a transfer function as numbers
  const flood = graphOf(
    '<filter id="f"><feFlood flood-color="#ff0000" flood-opacity="0.5"/>' +
      '<feComponentTransfer><feFuncR type="table" tableValues="0 1 0"/><feFuncA type="linear" slope="2"/></feComponentTransfer></filter>',
  ).graph!;
  assert.deepStrictEqual(flood.primitives[0].params, {
    rgba: [0.5, 0, 0, 0.5],
  });
  assert.deepStrictEqual(flood.primitives[1].params, {
    funcs: [
      { type: 'table', tableValues: [0, 1, 0] },
      null,
      null,
      { type: 'linear', slope: 2, intercept: 0 },
    ],
  });
  // a light placed in region pixels, and 32-bit planes asked for
  const lit = graphOf(
    '<filter id="f"><feSpecularLighting><fePointLight x="10" y="20" z="5"/></feSpecularLighting></filter>',
    at2x,
  );
  const light = lit.graph!.primitives[0].params.light as Record<string, number>;
  assert.deepStrictEqual(
    [light.x, light.y, light.z],
    [30 + 20 - lit.compiled.region.x, 40 + 40 - lit.compiled.region.y, 10],
  );
  assert.strictEqual(lit.graph!.precision, 'float');
  // an feImage's picture is no graph's: the caller runs it
  const imaged = graphOf(
    '<filter id="f"><feImage href="#x"/></filter><rect id="x" width="5" height="5"/>',
  );
  assert.strictEqual(imaged.graph, null);
});

test('a graph a context runs is drawn from the group onto a surface kept until the group or the graph changes, and one it cannot run is remembered', () => {
  const calls: string[] = [];
  let made = 0;
  let answer = true;
  const surface = () => {
    const name = `surface ${++made}`;
    const ctx = {
      save() {},
      restore() {},
      clearRect: () => calls.push(`clear ${name}`),
      drawImage() {},
      drawFilterGraph: (source: { name: string }, graph: { width: number }) => {
        calls.push(`graph ${source.name} on ${name} ${graph.width}`);
        return answer;
      },
    };
    return { name, getContext: () => ctx, destroy() {} };
  };
  const store = new FilterStore(null, () => {}, undefined, surface);
  const graph = {
    width: 30,
    height: 20,
    matrix: [1, 0, 0, 1, 0, 0],
    primitives: [],
  } as never;
  const el = {};
  const kept = store.at(el, 'drawing filter graph', {}, 30, 20, 'k');
  assert.ok(store.group(kept));
  const out = store.throughGraph(kept, graph, 'g');
  assert.ok(out);
  assert.strictEqual(
    store.throughGraph(kept, graph, 'g'),
    out,
    'nothing changed',
  );
  assert.deepStrictEqual(calls, [
    'clear surface 2',
    'graph surface 1 on surface 2 30',
  ]);
  store.stale(el, 'drawing filter graph');
  assert.ok(store.group(kept));
  assert.ok(store.throughGraph(kept, graph, 'g'), 'the group painted again');
  assert.strictEqual(calls.length, 5);
  answer = false;
  assert.strictEqual(store.throughGraph(kept, graph, 'other'), null);
  assert.strictEqual(store.throughGraph(kept, graph, 'other'), null);
  assert.strictEqual(
    calls.filter((c) => c.startsWith('graph')).length,
    3,
    'a graph refused is not asked again',
  );
  assert.strictEqual(
    runsGraph(surface().getContext(), graph),
    false,
    'no primitives listed',
  );
  const listing = {
    ...surface().getContext(),
    filterGraph: { primitives: new Set(['feflood']) },
  };
  assert.strictEqual(
    runsGraph(listing, { primitives: [{ kind: 'feflood' }] } as never),
    true,
  );
  assert.strictEqual(
    runsGraph(listing, {
      primitives: [{ kind: 'feflood' }, { kind: 'feblend' }],
    } as never),
    false,
    'all of a graph or none',
  );
});

test("a drawing's element is run through its <filter> by a context that runs the graph, with nothing read back, and by a read where it answers it cannot", async (t) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  const source =
    '<svg width="200" height="40" style="display:block">' +
    '<filter id="flood" x="0" y="0" width="1" height="1">' +
    '<feFlood flood-color="#00ff00"/></filter>' +
    '<rect width="20" height="20" fill="#ff0000" filter="url(#flood)"/>' +
    '</svg>';
  // ntk's context runs no graph: one is stood in for it, which fills what it
  // is asked to with blue so what drew it shows, and says what it was handed
  const handed: { kinds: string[]; width: number; height: number }[] = [];
  let reads = 0;
  let answer = true;
  const probe = await drawn('<p>x');
  const proto = Object.getPrototypeOf(probe.ctx) as Record<string, unknown>;
  cleanup();
  const getImageData = proto.getImageData as (...a: unknown[]) => unknown;
  Object.defineProperty(proto, 'filterGraph', {
    configurable: true,
    get: () => ({ primitives: new Set(['feflood']) }),
  });
  proto.drawFilterGraph = function (
    this: { fillStyle: string; fillRect(...a: number[]): void },
    _source: unknown,
    graph: { width: number; height: number; primitives: { kind: string }[] },
    dx: number,
    dy: number,
  ) {
    handed.push({
      kinds: graph.primitives.map((p) => p.kind),
      width: graph.width,
      height: graph.height,
    });
    if (!answer) return false;
    this.fillStyle = '#0000ff';
    this.fillRect(dx, dy, graph.width, graph.height);
    return true;
  };
  // a read the filter store asks for, not the test's own of the window
  proto.getImageData = function (this: unknown, ...a: unknown[]) {
    if (/filters\.[tj]s/.test(new Error().stack ?? '')) reads += 1;
    return getImageData.apply(this, a);
  };
  t.after(() => {
    delete proto.filterGraph;
    delete proto.drawFilterGraph;
    proto.getImageData = getImageData;
  });
  const run = await drawn(source);
  await waitForPixel(run.ctx, 10, 10, '#0000ff', {
    message: 'drawn by the graph the context ran',
  });
  assert.deepStrictEqual(handed[0], {
    kinds: ['feflood'],
    width: 20,
    height: 20,
  });
  assert.strictEqual(reads, 0, 'nothing read back');
  cleanup();
  answer = false;
  handed.length = 0;
  const refused = await drawn(source.replace('#00ff00', '#00fe00'));
  await waitForPixel(refused.ctx, 10, 10, '#00fe00', {
    message: 'the read and runFilter, where it cannot',
  });
  assert.ok(handed.length >= 1);
  assert.ok(reads >= 1, 'read back');
});

test("what a context ran a drawing's <filter> for is kept while the element draws the same: moved by whole pixels, or the document changed elsewhere, and run again once it draws otherwise", async (t) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // microsoft.github.io/FreeHand filters a group a region larger than the
  // window, and its script changes the page at every step of a scroll:
  // run again at each, the graph was most of every frame
  let runs = 0;
  const probe = await drawn('<p>x');
  const proto = Object.getPrototypeOf(probe.ctx) as Record<string, unknown>;
  cleanup();
  Object.defineProperty(proto, 'filterGraph', {
    configurable: true,
    get: () => ({ primitives: new Set(['feflood']) }),
  });
  proto.drawFilterGraph = function (
    this: { fillStyle: string; fillRect(...a: number[]): void },
    _source: unknown,
    graph: { width: number; height: number },
    dx: number,
    dy: number,
  ) {
    runs += 1;
    this.fillStyle = '#0000ff';
    this.fillRect(dx, dy, graph.width, graph.height);
    return true;
  };
  t.after(() => {
    delete proto.filterGraph;
    delete proto.drawFilterGraph;
  });
  let handle: ReturnType<typeof useHtmlHandle> | null = null;
  function Page() {
    handle = useHtmlHandle();
    return h(Html, {
      source:
        '<body style="margin:0;background:#ffffff">' +
        '<div id="above" style="height:10px"></div>' +
        '<svg width="200" height="40" style="display:block">' +
        '<filter id="flood" x="0" y="0" width="1" height="1">' +
        '<feFlood flood-color="#00ff00"/></filter>' +
        '<rect id="r" width="20" height="20" fill="#ff0000" ' +
        'filter="url(#flood)"/><rect id="other" x="100" width="5" ' +
        'height="5" fill="#ff0000"/></svg>',
      partial: false,
      ref: handle.ref,
      'data-testname': 'doc',
    });
  }
  const page = await renderX11(
    h('box', { style: { width: 200, flexDirection: 'column' } }, h(Page)),
    { width: 240, height: 160, fonts: FONTS },
  );
  await act();
  await waitForPixel(page.ctx, 10, 20, '#0000ff', { message: 'run' });
  assert.strictEqual(runs, 1, 'run once');
  const doc = handle!.document;
  // the drawing moved down by whole pixels
  findById(doc, 'above')!.attribs.style = 'height:30px';
  await act(() => handle!.refresh());
  await waitForPixel(page.ctx, 10, 40, '#0000ff', { message: 'moved' });
  // and something else in it changed
  findById(doc, 'other')!.attribs.fill = '#00ffff';
  await act(() => handle!.refresh());
  await waitForPixel(page.ctx, 102, 32, '#00ffff', { message: 'changed' });
  await waitForPixel(page.ctx, 10, 40, '#0000ff', { message: 'kept' });
  assert.strictEqual(runs, 1, 'kept');
  // the element itself changed
  findById(doc, 'r')!.attribs.width = '30';
  await act(() => handle!.refresh());
  await waitForPixel(page.ctx, 25, 40, '#0000ff', { message: 'wider' });
  assert.strictEqual(runs, 2, 'run again');
});

test('a <filter> that names another by an href takes nothing of it', () => {
  // Filter Effects 1 has no such attribute any more (WPT's
  // href-filter-element): with no primitive of its own it draws nothing
  const { el, lookup } = filterIn(
    '<filter id="f" href="#g"/><filter id="g"><feFlood/></filter>',
  );
  const compiled = compileFilter(el, SPACE, lookup);
  assert.strictEqual(compiled, 'none');
});

test("a filter's region may be a math function, and is level with the page in a vertical writing mode", async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // WPT's filter-region-calc-001 and reference-filter-geometry-006
  const flood = (id: string, region: string) =>
    `<filter id="${id}" ${region}><feFlood flood-color="#00ff00"/></filter>`;
  const result = await drawn(
    '<style>body { margin: 0 }</style>' +
      '<svg width="0" height="0" style="position:absolute">' +
      flood('c', 'x="0" y="0" width="calc(25% + 0.25px)" height="1"') +
      flood(
        'v',
        'x="5" y="30" width="20" height="10" filterUnits="userSpaceOnUse"',
      ) +
      '</svg>' +
      '<div style="width:80px;height:20px;background:#ff0000;filter:url(#c)"></div>' +
      '<div style="width:80px;height:60px;writing-mode:vertical-rl">' +
      '<div style="width:40px;height:60px;background:#ff0000;filter:url(#v)"></div></div>',
  );
  const ctx = result.ctx;
  await waitForPixel(ctx, 35, 10, '#00ff00', { message: 'within the half' });
  await expectPixel(ctx, 45, 10, '#ffffff', { message: 'past the half' });
  // the box is at the right of its flow, from 40 to 80 across
  await waitForPixel(ctx, 50, 55, '#00ff00', { message: 'in the region' });
  await expectPixel(ctx, 42, 55, '#ffffff', { message: 'left of it' });
  await expectPixel(ctx, 50, 45, '#ffffff', { message: 'over it' });
});

test('an element whose opacity an animation holds is a backdrop root at an opacity of 1', async (t: TestContext) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // Web Animations 1, 5.6, and WPT's
  // backdrop-filter-backdrop-root-animation-in-effect
  const result = await drawn(
    '<style>body { margin: 0 } #g { background: #00ffff }' +
      '@keyframes f { from { opacity: 1 } to { opacity: 1 } }' +
      '#r { animation: f 1ms forwards } #b, #c { width: 20px; height: 20px;' +
      ' backdrop-filter: invert(1) }</style>' +
      '<div id="g"><div id="r"><div id="b"></div></div><div id="c"></div></div>',
  );
  const ctx = result.ctx;
  await waitForPixel(ctx, 10, 30, '#ff0000', { message: 'of the document' });
  await waitForPixel(ctx, 10, 10, '#00ffff', { message: 'of its root' });
});
