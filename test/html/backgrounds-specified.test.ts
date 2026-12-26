// The background layers' properties as `el.style` keeps them
// (src/html/css/backgrounds-specified.ts): a list a layer at a time, each in
// canonical form or none of it kept. What each case expects is what
// Chromium answers; WPT's `css/css-backgrounds/parsing/` holds the rest.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  composeShorthand,
  expandShorthand,
  specifiedValue,
} from '../../src/html/css/specified.js';

const kept = (prop: string, value: string): string | null | undefined =>
  specifiedValue(prop, value);

test('a layer list is kept a layer at a time, or not at all', () => {
  assert.equal(
    kept('background-attachment', 'scroll, FIXED, local'),
    'scroll, fixed, local',
  );
  assert.equal(kept('background-attachment', 'local, none'), null);
  assert.equal(kept('background-origin', 'fill-box'), null);
  assert.equal(kept('background-clip', 'text border-area'), 'border-area text');
  assert.equal(kept('background-clip', 'border-box text'), null);
  assert.equal(kept('background-clip', 'border'), null);
  assert.equal(kept('background-attachment', 'inherit'), undefined);
});

test('a repeat and a size are as short as they go', () => {
  assert.equal(kept('background-repeat', 'repeat repeat'), 'repeat');
  assert.equal(kept('background-repeat', 'repeat no-repeat'), 'repeat-x');
  assert.equal(kept('background-repeat', 'no-repeat repeat'), 'repeat-y');
  assert.equal(
    kept('background-repeat', 'space round, repeat-x'),
    'space round, repeat-x',
  );
  assert.equal(kept('background-repeat', 'repeat repeat-x'), null);
  assert.equal(kept('background-size', '1px'), '1px auto');
  assert.equal(kept('background-size', 'auto auto'), 'auto');
  assert.equal(
    kept('background-size', 'auto 1px, 2% 3%, contain'),
    'auto 1px, 2% 3%, contain',
  );
  assert.equal(kept('background-size', '2% -3%'), null);
  assert.equal(kept('background-size', '1px 2px 3px'), null);
});

test('a position is across then down, a side before its offset', () => {
  for (const [value, want] of [
    ['1px', '1px center'],
    ['center left', 'left center'],
    ['top left', 'left top'],
    ['bottom', 'center bottom'],
    ['center right 7%', 'right 7% center'],
    ['top 17px right 18px', 'right 18px top 17px'],
    ['bottom 16% left', 'left bottom 16%'],
    ['-0px .5%', '0px 0.5%'],
  ] as const) {
    assert.equal(kept('background-position', value), want, value);
  }
  for (const bad of [
    'left right',
    '1% center 2px',
    'right 7% 50%',
    '50% top 8px',
  ]) {
    assert.equal(kept('background-position', bad), null, bad);
  }
  assert.equal(
    kept('background-position-x', 'calc(10px - 0.5em), left -20%'),
    'calc(-0.5em + 10px), left -20%',
  );
  assert.equal(kept('background-position-x', 'x-start'), 'x-start');
  assert.equal(kept('background-position-x', 'top'), null);
  assert.equal(kept('background-position-y', 'center 10px'), null);
  assert.equal(
    kept('background-position-y', 'bottom 10px, y-end'),
    'bottom 10px, y-end',
  );
});

test('the mask shorthand refuses what the cascade refuses', () => {
  // CSS Masking 1, 7.10: each part at most once, and a size only after a
  // position
  for (const bad of ['none alpha luminance', 'none / auto', 'none scroll']) {
    assert.strictEqual(specifiedValue('mask', bad), null, bad);
  }
  assert.notStrictEqual(specifiedValue('mask', 'none left top / cover'), null);
});

test("a mask layer's longhands take what CSS Masking 1 says, and a prefixed operator Porter-Duff's", () => {
  // CSS Masking 1, 7: a position with no three-value forms, boxes, an
  // operator and a mode; `-webkit-mask-composite` has names of its own
  assert.strictEqual(specifiedValue('mask-composite', 'xor'), null);
  assert.strictEqual(specifiedValue('mask-composite', 'Exclude'), 'exclude');
  assert.notStrictEqual(specifiedValue('-webkit-mask-composite', 'xor'), null);
  assert.strictEqual(specifiedValue('mask-mode', 'auto'), null);
  assert.strictEqual(specifiedValue('mask-position', 'left 4px top'), null);
  assert.strictEqual(specifiedValue('mask-origin', 'fill-box'), 'fill-box');
  assert.strictEqual(specifiedValue('-webkit-mask-clip', 'no-clip'), 'no-clip');
});

test('a filter list is kept as Chromium writes it', () => {
  // WPT's filter-parsing-valid and backdrop-filter-parsing-valid
  for (const [written, text] of [
    ['none', 'none'],
    ['BLUR(0)', 'blur(0px)'],
    ['blur()', 'blur()'],
    ['hue-rotate(0) hue-rotate(10.0deg)', 'hue-rotate(0deg) hue-rotate(10deg)'],
    [
      'grayscale(300%) opacity(2) sepia(1.0)',
      'grayscale(100%) opacity(1) sepia(1)',
    ],
    ['brightness(300%) saturate(5.5)', 'brightness(300%) saturate(5.5)'],
    ['drop-shadow(1px 2px 3px red)', 'drop-shadow(red 1px 2px 3px)'],
    ['drop-shadow(#abc 0 0 0)', 'drop-shadow(rgb(170, 187, 204) 0px 0px 0px)'],
  ] as const) {
    assert.equal(kept('filter', written), text, written);
    assert.equal(kept('backdrop-filter', written), text, written);
  }
  for (const written of ['url(#a #b)', 'blur(-1px)', 'opacity(-1)']) {
    assert.equal(kept('filter', written), null, written);
  }
});

test('a box shadow is its colour, its lengths and inset, in that order, whatever order it was written in', () => {
  assert.equal(kept('box-shadow', 'inset 1px 2px red'), 'red 1px 2px inset');
  assert.equal(
    kept('box-shadow', 'inset 1px -2px, -3px 4px red'),
    '1px -2px inset, red -3px 4px',
  );
  assert.equal(
    kept('box-shadow', '-4px 4px 0 0 green'),
    'green -4px 4px 0px 0px',
  );
  assert.equal(
    kept('box-shadow', 'inset #f00 4px -4px'),
    'rgb(255, 0, 0) 4px -4px inset',
  );
  assert.equal(kept('box-shadow', '1px 1px calc(-1px)'), '1px 1px calc(-1px)');
  assert.equal(kept('box-shadow', 'NONE'), 'none');
  // and what no shadow is, refused as the cascade refuses it
  assert.equal(kept('box-shadow', '1px calc(2px + 2%)'), null);
  assert.equal(kept('box-shadow', '1px 2px -3px'), null);
  assert.equal(kept('box-shadow', 'red 1px 2px blue'), null);
  assert.equal(kept('box-shadow', 'none, 1px 2px'), null);
  assert.equal(kept('box-shadow', 'inherit'), undefined);
  assert.equal(kept('box-shadow', 'var(--s) 1px 2px'), undefined);
});

test("a url()'s request modifiers are kept in the grammar's order, each once, and only after its string", () => {
  const url = 'url("https://a.example/a.png"';
  assert.equal(
    kept(
      'background-image',
      `${url} referrer-policy(NO-REFERRER) integrity('sha384-x') cross-origin(anonymous))`,
    ),
    `${url} cross-origin(anonymous) integrity("sha384-x") referrer-policy(no-referrer))`,
  );
  assert.equal(
    kept(
      'background-image',
      `image-set(${url} cross-origin(use-credentials)) 2x)`,
    ),
    `image-set(${url} cross-origin(use-credentials)) 2x)`,
  );
  assert.equal(
    kept('background-image', 'url("" integrity(""))'),
    'url("" integrity(""))',
  );
  for (const bad of [
    `${url} cross-origin())`,
    `${url} cross-origin(anonymous foo))`,
    `${url} cross-origin(anonymous) cross-origin(anonymous))`,
    `${url} integrity(sha384-x))`,
    `${url} referrer-policy(never))`,
    `${url} crossorigin(anonymous))`,
    'url(a.png cross-origin(anonymous))',
    'url(cross-origin(anonymous) "a.png")',
  ]) {
    assert.equal(kept('background-image', bad), null, bad);
  }
});

test('the background shorthand is its longhands, a layer at a time, and composes back as Chromium writes it', () => {
  // WPT's css-backgrounds/parsing/background-shorthand and -serialization
  const set = (value: string) =>
    Object.fromEntries(expandShorthand('background', value) ?? []);
  assert.deepEqual(
    set('purple url("https://example.com/") repeat-x top left'),
    {
      'background-image': 'url("https://example.com/")',
      'background-position-x': 'left',
      'background-position-y': 'top',
      'background-size': 'auto',
      'background-repeat': 'repeat-x',
      'background-attachment': 'scroll',
      'background-origin': 'padding-box',
      'background-clip': 'border-box',
      'background-color': 'purple',
    },
  );
  assert.equal(set('no-repeat 12px')['background-position-x'], '12px');
  assert.equal(set('no-repeat 12px')['background-position-y'], 'center');
  assert.equal(set('border-area')['background-origin'], 'border-box');
  assert.equal(set('border-area')['background-clip'], 'border-area');
  assert.equal(
    set('border-area padding-box')['background-origin'],
    'padding-box',
  );
  assert.equal(set('border-box content-box')['background-clip'], 'content-box');
  assert.equal(
    set('url(a) 1px 2px / 3px 4px space round local, red url(b)')[
      'background-size'
    ],
    '3px 4px, auto',
  );
  // a colour is the last layer's alone, and a component said twice is no
  // layer
  assert.equal(expandShorthand('background', 'red, url(a)'), null);
  assert.equal(expandShorthand('background', 'repeat round repeat-x'), null);
  const back = (value: string) =>
    composeShorthand('background', (n) => set(value)[n] ?? null);
  assert.equal(back('yellow'), 'yellow');
  assert.equal(
    back('no-repeat url("/favicon.ico")'),
    'url("/favicon.ico") no-repeat',
  );
  assert.equal(back('url("a") 0% 0% / 10rem'), 'url("a") 0% 0% / 10rem auto');
  assert.equal(back('padding-box border-box'), 'none');
  assert.equal(back('repeat red'), 'red');
  assert.equal(back('url("a"), none, url("b")'), 'url("a"), none, url("b")');
  assert.equal(back('content-box red'), 'content-box red');
  assert.equal(back('border-area border-box'), 'border-area');
  assert.equal(back('border-area padding-box'), 'padding-box border-area');
  assert.equal(back('inherit'), 'inherit');
  // a longhand missing, or one a var() is still to say, is no shorthand
  assert.equal(
    composeShorthand('background', (n) =>
      n === 'background-clip' ? null : (set('red')[n] ?? null),
    ),
    '',
  );
});

test('background-position is its two axes, a side and its offset one of them, and composes back from them', () => {
  // CSS Backgrounds 4, 2.4 (WPT's css/cssom/style-background-position-
  // longhands)
  const set = (value: string) =>
    expandShorthand('background-position', value)?.map(([, v]) => v);
  assert.deepEqual(set('left 10px top 20px'), ['left 10px', 'top 20px']);
  assert.deepEqual(set('top'), ['center', 'top']);
  assert.deepEqual(set('center top 10px'), ['center', 'top 10px']);
  assert.deepEqual(set('right 1px center, 3px'), [
    'right 1px, 3px',
    'center, center',
  ]);
  assert.deepEqual(set('inherit'), ['inherit', 'inherit']);
  assert.equal(set('red'), undefined);
  const back = (x: string | null, y: string | null) =>
    composeShorthand('background-position', (n) => (n.endsWith('x') ? x : y));
  assert.equal(back('10px', '20px'), '10px 20px');
  assert.equal(back('right 10px', '20px'), 'right 10px top 20px');
  assert.equal(back('center', 'bottom 1px'), 'center bottom 1px');
  assert.equal(back('1px, 2px', 'top, bottom'), '1px top, 2px bottom');
  // what one position cannot say is none
  assert.equal(back('1px, 2px', 'top'), '');
  assert.equal(back('x-start 1px', 'top'), '');
  assert.equal(back('inherit', 'top'), '');
  assert.equal(back('1px', null), '');
});

test('a -webkit- gradient is read as the gradient it draws, its keywords where it starts and its angle from the right (the Compat Standard)', async () => {
  const { unprefixedGradient } =
    await import('../../src/html/css/webkit-gradient.js');
  const { gradientSyntax } =
    await import('../../src/html/css/gradient-syntax.js');
  assert.equal(
    unprefixedGradient('-webkit-linear-gradient(top, green 50%, red 50%)'),
    'linear-gradient(to bottom, green 50%, red 50%)',
  );
  assert.equal(
    unprefixedGradient('-webkit-linear-gradient(left top, red, blue)'),
    'linear-gradient(to right bottom, red, blue)',
  );
  assert.equal(
    unprefixedGradient('-webkit-repeating-linear-gradient(0deg, red, blue)'),
    'repeating-linear-gradient(90deg, red, blue)',
  );
  assert.equal(
    unprefixedGradient('-webkit-radial-gradient(1px 2px, 3% 4%, red, blue)'),
    'radial-gradient(3% 4% at 1px 2px, red, blue)',
  );
  assert.equal(
    unprefixedGradient('-webkit-radial-gradient(circle cover, red, blue)'),
    'radial-gradient(circle farthest-corner, red, blue)',
  );
  assert.equal(unprefixedGradient('linear-gradient(red, blue)'), undefined);
  // a negative radius, and a stop whose colour is not first, are none
  assert.equal(
    gradientSyntax('-webkit-radial-gradient(1px 2px, -3% 4%, red, blue)'),
    false,
  );
  assert.equal(
    gradientSyntax('-webkit-radial-gradient(1px 2px, 3% 4% red, blue)'),
    false,
  );
  assert.equal(
    gradientSyntax('-webkit-radial-gradient(1px 2px, 0% 4%, red, blue)'),
    true,
  );
});
