// The borders' properties as `el.style` keeps them
// (src/html/css/borders-specified.ts): a longhand in canonical form or not
// at all, a shorthand as its longhands, and the shorthand read back from
// them as short as it goes. What each case expects is what Chromium answers;
// WPT's `css/css-borders/` and `css/css-backgrounds/parsing/` hold the rest.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  composeShorthand,
  expandShorthand,
  specifiedValue,
} from '../../src/html/css/specified.js';
import {
  borderDeclared,
  collapseBorders,
} from '../../src/html/css/borders-specified.js';
import { borderImageTakes } from '../../src/html/css/style.js';
import { mulberry32 } from '../mulberry32.js';

/** What a shorthand reads back as once it is set, or what a longhand is
 *  kept as; '' for a value the property does not take. */
function kept(prop: string, value: string): string {
  const specified = specifiedValue(prop, value);
  if (specified === null) return '';
  if (specified === undefined) return value;
  const longhands = expandShorthand(prop, specified);
  if (!longhands) return specified;
  const set = new Map(longhands);
  return composeShorthand(prop, (n) => set.get(n) ?? null) ?? '';
}

test('a border is its width, its style and its colour, initial ones left out', () => {
  assert.equal(kept('border', 'green double thin'), 'thin double green');
  assert.equal(kept('border', 'none'), 'medium');
  assert.equal(kept('border-top', '0 solid'), '0px solid');
  assert.equal(kept('border', 'currentColor'), 'medium');
  for (const bad of [
    'auto',
    'red red',
    '1px 2px',
    'solid dotted',
    '-1px',
    'thin double green 1px',
  ]) {
    assert.equal(kept('border', bad), '', bad);
  }
  const sets = new Map(expandShorthand('border', 'thin')!);
  assert.equal(sets.get('border-image-slice'), '100%');
  assert.equal(sets.get('border-left-style'), 'none');
});

test('four sides are kept as few as say them', () => {
  assert.equal(
    kept('border-width', '0 thin 1em medium'),
    '0px thin 1em medium',
  );
  assert.equal(kept('border-width', '1px 2px 1px 2px'), '1px 2px');
  assert.equal(kept('border-style', 'dotted dashed dotted'), 'dotted dashed');
  assert.equal(
    kept('border-color', '#00FF00 currentColor'),
    'rgb(0, 255, 0) currentcolor',
  );
  assert.equal(
    kept('border-color', 'hsl(120 100% 50% / 50%)'),
    'rgba(0, 255, 0, 0.5)',
  );
  assert.equal(kept('background-color', '#0F08'), 'rgba(0, 255, 0, 0.533)');
  assert.equal(kept('border-top-width', 'calc(1px + 2px)'), 'calc(3px)');
  for (const [prop, bad] of [
    ['border-width', '-1px'],
    ['border-width', '1px 1px 1px 1px 1px'],
    ['border-width', '10%'],
    ['border-style', 'auto'],
    ['border-top-color', 'red blue'],
  ]) {
    assert.equal(kept(prop, bad), '', `${prop}: ${bad}`);
  }
});

test('a flow-relative border is kept as its physical one is: an axis as its two ends as few as say them, a side as a line, a longhand in canonical form', () => {
  // CSS Logical Properties 1, 4.4
  assert.equal(
    kept('border-block-start', 'green double thin'),
    'thin double green',
  );
  assert.equal(
    kept('border-inline-end', 'calc(10px - 0.5em) dotted red'),
    'calc(-0.5em + 10px) dotted red',
  );
  assert.equal(kept('border-block', 'solid'), 'solid');
  assert.equal(kept('border-block-width', '10px 10px'), '10px');
  assert.equal(kept('border-inline-width', 'medium 0'), 'medium 0px');
  assert.equal(kept('border-block-style', 'hidden hidden'), 'hidden');
  assert.equal(
    kept('border-inline-color', 'rgb(2, 3, 4) rgb(2, 3, 4)'),
    'rgb(2, 3, 4)',
  );
  assert.equal(kept('border-block-color', '#234'), 'rgb(34, 51, 68)');
  assert.equal(specifiedValue('border-block-end-width', '0'), '0px');
  assert.equal(
    specifiedValue('border-inline-start-color', '#234'),
    'rgb(34, 51, 68)',
  );
  for (const [prop, bad] of [
    ['border-block-width', '1px 2px 3px'],
    ['border-inline-style', 'solid red'],
    ['border-block', 'solid solid'],
  ]) {
    assert.equal(kept(prop, bad), '', `${prop}: ${bad}`);
  }
  assert.deepEqual(expandShorthand('border-inline-color', 'rgb(1, 1, 1) red'), [
    ['border-inline-start-color', 'rgb(1, 1, 1)'],
    ['border-inline-end-color', 'red'],
  ]);
  const longhands = new Map(expandShorthand('border-block', '1px solid red'));
  assert.equal(longhands.get('border-block-end-style'), 'solid');
  assert.equal(
    composeShorthand('border-block-start', (n) => longhands.get(n) ?? null),
    '1px solid red',
  );
  // two ends that differ are no one line
  longhands.set('border-block-end-style', 'dashed');
  assert.equal(
    composeShorthand('border-block', (n) => longhands.get(n) ?? null),
    '',
  );
});

test('a radius is up to four across and four down, the second left out where it is the first', () => {
  assert.equal(kept('border-radius', '1px 2px / 3px'), '1px 2px / 3px');
  assert.equal(kept('border-radius', '1px 2px / 1px 2px'), '1px 2px');
  assert.equal(
    kept('border-radius', '10% 1em 2px 3px / 4px 5px 6px 7px'),
    '10% 1em 2px 3px / 4px 5px 6px 7px',
  );
  assert.equal(kept('border-radius', 'calc(10% + 1px)'), 'calc(10% + 1px)');
  assert.equal(kept('border-top-left-radius', '1px 1px'), '1px');
  assert.equal(kept('-webkit-border-radius', '1px 2px'), '1px / 2px');
  // and two circular corners in three, since two there are one ellipse, so
  // what it reads sets the same corners again (WPT's
  // `webkit-border-radius-valid`)
  assert.equal(kept('-webkit-border-radius', '1px 2px 1px'), '1px 2px 1px');
  const circles = new Map(borderDeclared('border-radius', '1px 2px'));
  const read = composeShorthand(
    '-webkit-border-radius',
    (n) => circles.get(n) ?? null,
  )!;
  assert.equal(read, '1px 2px 1px');
  assert.deepEqual(
    new Map(borderDeclared('-webkit-border-radius', read)),
    circles,
  );
  for (const bad of [
    '1px /',
    '/ 1px',
    '-1px',
    '1px 2px 3px 4px 5px',
    '1px / 2px / 3px',
    'auto',
  ]) {
    assert.equal(kept('border-radius', bad), '', bad);
  }
});

/** A block's declarations as `cssText` writes them. */
function cssText(declarations: [string, string][]): string {
  return collapseBorders(
    declarations.map(([prop, value]) => ({ prop, value, important: false })),
  )
    .map((d) => `${d.prop}: ${d.value};`)
    .join(' ');
}
const set = (prop: string, value: string): [string, string][] =>
  expandShorthand(prop, specifiedValue(prop, value) as string)!;

test('cssText has a shorthand where the block declares all its longhands', () => {
  assert.equal(
    cssText(set('border', '1px solid #fff')),
    'border: 1px solid rgb(255, 255, 255);',
  );
  assert.equal(
    cssText(set('border-top', '1px solid')),
    'border-top: 1px solid;',
  );
  const changed = set('border', '1px solid').map(([n, v]): [string, string] =>
    n === 'border-top-width' ? [n, '2px'] : [n, v],
  );
  assert.equal(
    cssText(changed),
    'border-width: 2px 1px 1px; border-style: solid; border-color: currentcolor; border-image: none;',
  );
  const radius = set('border-radius', '10px').map(([n, v]): [string, string] =>
    n === 'border-top-left-radius' ? [n, '20px'] : [n, v],
  );
  assert.equal(cssText(radius), 'border-radius: 20px 10px 10px;');
  assert.equal(
    cssText([
      ['border-top-width', 'inherit'],
      ['border-right-width', 'inherit'],
      ['border-bottom-width', 'inherit'],
      ['border-left-width', '1px'],
    ]),
    'border-top-width: inherit; border-right-width: inherit; border-bottom-width: inherit; border-left-width: 1px;',
  );
  // and a block that says a shorthand is read as its longhands again
  assert.deepEqual(borderDeclared('border-width', '1px 2px'), [
    ['border-top-width', '1px'],
    ['border-right-width', '2px'],
    ['border-bottom-width', '1px'],
    ['border-left-width', '2px'],
  ]);
  assert.equal(borderDeclared('border-width', 'var(--w)'), null);
});

test('the border-image shorthand refuses what the cascade refuses', () => {
  // CSS Backgrounds 3, 6.7
  for (const bad of [
    'auto',
    'fill',
    '1 2 3 4 5',
    '1 / -2px',
    '1 / none / 1px',
  ]) {
    assert.strictEqual(specifiedValue('border-image', bad), null, bad);
  }
  assert.notStrictEqual(
    specifiedValue('border-image', '1 / 2px / 3px round'),
    null,
  );
});

/** `border-image`'s longhands from a declaration of it, its image kept as
 *  written. */
const imageSet = (value: string): Map<string, string> | null => {
  const longhands = borderDeclared('border-image', value, (t) => t);
  return longhands && new Map(longhands);
};
const imageKept = (value: string): string | null => {
  const set = imageSet(value);
  return set && composeShorthand('border-image', (n) => set.get(n) ?? null);
};

test('the border-image shorthand is its five longhands, and reads back from them as short as it goes', () => {
  // CSS Backgrounds 3, 6.8; each as Chromium answers
  assert.deepEqual(
    [...imageSet('url("a.png") fill 1 2% 3 4%')!],
    [
      ['border-image-source', 'url("a.png")'],
      ['border-image-slice', '1 2% 3 4% fill'],
      ['border-image-width', '1'],
      ['border-image-outset', '0'],
      ['border-image-repeat', 'stretch'],
    ],
  );
  const set = imageSet('1 2% 3 4% / 5% / 6 repeat round')!;
  assert.equal(set.get('border-image-source'), 'none');
  assert.equal(set.get('border-image-width'), '5%');
  assert.equal(set.get('border-image-outset'), '6');
  assert.equal(set.get('border-image-repeat'), 'repeat round');
  assert.equal(imageSet('space space')!.get('border-image-repeat'), 'space');
  assert.equal(imageSet('1 1 1 1')!.get('border-image-slice'), '1');
  for (const [value, read] of [
    ['none', 'none'],
    ['stretch', 'none'],
    ['none 100% / 1 / 0 stretch', 'none'],
    ['url("a.png") 1 2 3 4 fill / 1 / 0 stretch', 'url("a.png") 1 2 3 4 fill'],
    ['url("a.png")', 'url("a.png")'],
    ['none space space', 'space'],
    ['none 1 / 1 / 0 stretch', '1'],
    ['fill 1 2% 3 4% / auto', '1 2% 3 4% fill / auto'],
    ['1 / / 1px', '1 / / 1px'],
    ['none 1 / 1 / 1px stretch', '1 / / 1px'],
    ['1 / 1px 2% 3 auto / 2 2 2 2', '1 / 1px 2% 3 auto / 2'],
  ]) {
    assert.equal(imageKept(value), read, value);
  }
  // and each of them through the cascade's grammar, whose answers it takes
  assert.equal(imageSet('1 / -2px'), null);
  assert.equal(imageSet('1 fill 2'), null);
  assert.equal(imageSet('repeat repeat repeat'), null);
});

test("a border image's longhands are kept as its shorthand sets them", () => {
  // CSS Backgrounds 3, 6; each as Chromium answers
  assert.equal(kept('border-image-slice', 'fill 1 2% 3 4%'), '1 2% 3 4% fill');
  assert.equal(kept('border-image-slice', '1 1 1 1 FILL'), '1 fill');
  assert.equal(kept('border-image-repeat', 'space space'), 'space');
  assert.equal(kept('border-image-repeat', 'Round Stretch'), 'round stretch');
  assert.equal(kept('border-image-width', '1 1 1 1'), '1');
  assert.equal(kept('border-image-width', '0 auto 2% 0'), '0 auto 2% 0');
  assert.equal(kept('border-image-outset', '0 0px'), '0 0px');
  assert.equal(kept('border-image-outset', '1px 1px'), '1px');
  // and a math function as written, the cascade's to judge
  assert.equal(kept('border-image-slice', 'calc(1 + 2)'), 'calc(1 + 2)');
});

test('what the border-image shorthand sets, the cascade takes, and it reads back as itself', () => {
  const words = [
    'none',
    'url(a.png)',
    'linear-gradient(red, blue)',
    'stretch',
    'repeat',
    'round',
    'space',
    'fill',
    '0',
    '1',
    '2.5',
    '-1',
    '20%',
    '-5%',
    '3px',
    '0px',
    'auto',
    '/',
    '/',
    '/',
  ];
  const ctx = { em: 16, rem: 16, vw: 1, vh: 1, scale: 1 };
  const random = mulberry32(2026_12_06);
  let expanded = 0;
  for (let n = 0; n < 4000; n++) {
    const length = 1 + Math.floor(random() * 8);
    const value = Array.from(
      { length },
      () => words[Math.floor(random() * words.length)],
    ).join(' ');
    const set = imageSet(value);
    assert.equal(set !== null, borderImageTakes(value, ctx), value);
    if (!set) continue;
    expanded += 1;
    const read = composeShorthand('border-image', (k) => set.get(k) ?? null)!;
    assert.ok(borderImageTakes(read, ctx), `${value} reads as ${read}`);
    assert.deepEqual(imageSet(read), set, `${value} reads as ${read}`);
  }
  assert.ok(expanded > 400, `only ${expanded} values were taken`);
});

test("a colour property's value is kept as the colour it is, as Chromium keeps it", () => {
  // `color` was kept as written: a hex, an `hsl()` and a percentage `rgb()`
  // as themselves, a system colour in its case (WPT's css-color/parsing/
  // color-valid*, CSS2/syntax/colors-007)
  for (const [value, want] of [
    ['#234', 'rgb(34, 51, 68)'],
    ['#FEDCBA', 'rgb(254, 220, 186)'],
    ['rgb(100%, 0%, 0%)', 'rgb(255, 0, 0)'],
    ['rgba(2, 3, 4, 50%)', 'rgba(2, 3, 4, 0.5)'],
    ['rgb(+40%, +40%, +40%)', 'rgb(102, 102, 102)'],
    ['rgb(-2, 3, 4)', 'rgb(0, 3, 4)'],
    ['hsl(120 30% 50%)', 'rgb(89, 166, 89)'],
    // an hwb() is legacy sRGB too, a byte half way between two is the one
    // above, and a whiteness and a blackness past 100% come to a grey
    ['hwb(120 30% 50%)', 'rgb(77, 128, 77)'],
    ['hwb(0 200% 100%)', 'rgb(170, 170, 170)'],
    ['hsl(calc(-infinity) 100% 50%)', 'rgb(255, 0, 0)'],
    ['ActiveText', 'activetext'],
    ['RED', 'red'],
    ['currentColor', 'currentcolor'],
    // a `none` keeps it: an rgb()'s in color(srgb …), an hwb()'s in hwb()
    ['rgb(none none none)', 'color(srgb none none none)'],
    ['rgb(none none none / .5)', 'color(srgb none none none / 0.5)'],
    ['hsla(none none none)', 'hsl(none none none)'],
    ['hwb(120 none 50%)', 'hwb(120 none 50%)'],
    // a component written plainly is the number it comes to, and one
    // written as math the calculation, simplified
    ['color(srgb 0% 10% .2)', 'color(srgb 0 0.1 0.2)'],
    ['color(srgb 0 0 0 / 1)', 'color(srgb 0 0 0)'],
    ['lab(20 0 10/50%)', 'lab(20 0 10 / 0.5)'],
    ['lab(400 0 10/50%)', 'lab(100 0 10 / 0.5)'],
    ['lab(0 0 0 / -10%)', 'lab(0 0 0 / 0)'],
    ['lab(calc(50%) 50% 0.5)', 'lab(calc(50%) 62.5 0.5)'],
    [
      'color(srgb calc(0.5 + 1) calc(0.5 - 1) calc(0.5) / calc(-0.5 + 1))',
      'color(srgb calc(1.5) calc(-0.5) calc(0.5) / calc(0.5))',
    ],
    ['color(srgb 0 calc(infinity) 0)', 'color(srgb 0 calc(infinity) 0)'],
    ['color(srgb calc(0 / 0) 0 0)', 'color(srgb calc(NaN) 0 0)'],
    ['color(srgb calc(NaN) 0 0)', 'color(srgb calc(NaN) 0 0)'],
  ]) {
    for (const prop of ['color', 'outline-color', 'border-block-end-color']) {
      assert.equal(specifiedValue(prop, value), want, `${prop}: ${value}`);
    }
  }
  // what this reads no canonical form of is kept as written
  assert.equal(
    specifiedValue('color', 'color-mix(in srgb, red, blue)'),
    undefined,
  );
  assert.equal(
    specifiedValue('color', 'rgb(from red r g b)'),
    'rgb(from red r g b)',
  );
});

test('a mix, a relative colour and a colour with a calculation only the cascade works out are kept in their canonical forms', () => {
  for (const [value, want] of [
    // the default method left out, each colour's percentage after it and
    // the one missing the rest of 100%, a legacy colour's bytes unrounded
    [
      'color-mix(in oklab, 25% oklab(0.1 0.2 0.3), oklab(0.5 0.6 0.7))',
      'color-mix(oklab(0.1 0.2 0.3) 25%, oklab(0.5 0.6 0.7) 75%)',
    ],
    ['color-mix(in hsl, red 50%, blue)', 'color-mix(in hsl, red, blue)'],
    [
      'color-mix(in lch shorter hue, hsl(120, 100%, 50%), red)',
      'color-mix(in lch, rgb(0, 255, 0), red)',
    ],
    [
      'color-mix(in srgb, red, green 25%, blue 25%)',
      'color-mix(in srgb, red 50%, green 25%, blue 25%)',
    ],
    ['color-mix(in srgb, red 100%)', 'color-mix(in srgb, red)'],
    // `rgba()` as `rgb()`, its origin kept as a colour is, a channel's
    // calculation in its canonical order, `calc()` of a keyword kept
    [
      'rgba(from rgb(20%, 40%, 60%, 80%) r calc(g * 2) b / 25%)',
      'rgb(from rgba(51, 102, 153, 0.8) r calc(2 * g) b / 25%)',
    ],
    [
      'oklch(from red calc(l) c calc(1 / h))',
      'oklch(from red calc(l) c calc(1 / h))',
    ],
    [
      'color(from color(xyz 7 -20.5 100) xyz x y z)',
      'color(from color(xyz-d65 7 -20.5 100) xyz-d65 x y z)',
    ],
    // a calculation only the cascade works out, the rest as kept
    [
      'rgba(calc(50% + (sign(1em - 10px) * 10%)), 400%, -400%, 50%)',
      'rgb(calc(50% + (10% * sign(1em - 10px))) 255 0 / 0.5)',
    ],
    [
      'hsla(calc(50deg + (sign(1em - 10px) * 10deg)) -100% 300% / 0.5)',
      'hsl(calc(50deg + (10deg * sign(1em - 10px))) 0 300 / 0.5)',
    ],
    [
      'lch(calc(50 + (sign(1em - 10px) * 10)) 30 50deg / 50%)',
      'lch(calc(50 + (10 * sign(1em - 10px))) 30 50 / 0.5)',
    ],
    ['color(xyz 20% 0 10/50%)', 'color(xyz-d65 0.2 0 10 / 0.5)'],
  ]) {
    assert.equal(specifiedValue('color', value) ?? value, want, value);
  }
});

test('a border whose colour function is no colour is no border', () => {
  // WPT's css-borders/parsing/border-shorthand
  assert.equal(specifiedValue('border', '2px solid color-mix(42deg)'), null);
  assert.equal(
    specifiedValue('border', '2px solid color-mix(in srgb, red, blue)'),
    '2px solid color-mix(in srgb, red, blue)',
  );
});

test("a side's radii, and a corner's radius with its shape, are kept as few as say them", () => {
  // CSS Borders 4, 3.3 and 3.9; WPT css-borders/corner-shape and
  // css-borders/tentative/parsing
  for (const [prop, value, want] of [
    ['border-top-radius', '1px 2% / 3%', '1px 2% / 3%'],
    ['border-inline-end-radius', '10px 10px / 5px 5px', '10px / 5px'],
    ['corner-top-left', '10px / 5px notch', 'notch 10px 5px'],
    ['corner-top-left', 'round 30%', '30%'],
    [
      'corner-top',
      '10px 20px / 5px bevel scoop',
      'bevel scoop 10px 20px / 5px',
    ],
    ['corner-top', 'bevel', 'bevel'],
    ['corner-top', 'round', '0px'],
    ['corner', '0% bevel', 'bevel 0%'],
    [
      'corner',
      'bevel square bevel square 10px / 100%',
      'bevel square 10px / 100%',
    ],
    ['corner', '1px 2px 3px bevel', 'bevel 1px 2px 3px'],
    // none: too many, shapes in two places, a radius below nothing
    ['border-top-radius', '1px 2px 3px', ''],
    ['corner-top', 'bevel 10px scoop', ''],
    ['corner-top-left', 'bevel scoop 10px', ''],
    ['corner', '-1px bevel', ''],
    ['corner', 'bevel /', ''],
  ]) {
    assert.equal(kept(prop, value), want, `${prop}: ${value}`);
  }
});
