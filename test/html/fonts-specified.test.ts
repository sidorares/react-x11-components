// The font properties as `el.style` keeps them
// (src/html/css/font-specified.ts): a longhand in canonical form or not at
// all, `font` and `font-variant` as their longhands, and each read back
// from them, or '' where they make no value of it. What each case expects
// is what Chromium, Firefox and WebKit answer where they agree; WPT's
// `css/css-fonts/parsing/` holds the rest.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  composeShorthand,
  expandShorthand,
  specifiedValue,
} from '../../src/html/css/specified.js';
import { collapseFonts } from '../../src/html/css/font-specified.js';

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

test('a longhand is kept in its canonical form', () => {
  assert.equal(kept('font-weight', 'bold'), 'bold');
  assert.equal(kept('font-weight', '700'), '700');
  assert.equal(kept('font-weight', '1001'), '');
  assert.equal(kept('font-weight', '0'), '');
  assert.equal(kept('font-style', 'oblique 0deg'), 'normal');
  assert.equal(kept('font-style', 'oblique 20deg'), 'oblique 20deg');
  assert.equal(kept('font-style', 'oblique 91deg'), '');
  assert.equal(kept('font-width', '-1%'), '');
  assert.equal(kept('font-width', 'condensed'), 'condensed');
  assert.equal(
    kept('font-variant-east-asian', 'full-width jis83'),
    'jis83 full-width',
  );
  assert.equal(kept('font-feature-settings', '"liga" 1'), '"liga"');
  assert.equal(kept('font-feature-settings', '"liga" off'), '"liga" 0');
});

test('a font-language-override is a string of one to four printable ASCII characters, its trailing spaces left out', () => {
  // CSS Fonts 4, 3.8: an OpenType language tag
  assert.equal(kept('font-language-override', '"KSW"'), '"KSW"');
  assert.equal(kept('font-language-override', '"en  "'), '"en"');
  assert.equal(kept('font-language-override', '" en "'), '" en"');
  assert.equal(kept('font-language-override', '"1 %"'), '"1 %"');
  assert.equal(kept('font-language-override', '"turkish"'), '');
  assert.equal(kept('font-language-override', '"xøx"'), '');
  assert.equal(kept('font-language-override', '""'), '');
  assert.equal(kept('font-language-override', '"ENG  "'), '');
});

test('a family is quoted only where its words would not read back as it', () => {
  assert.equal(kept('font-family', 'Serif'), 'serif');
  assert.equal(kept('font-family', '"Serif"'), '"Serif"');
  assert.equal(
    kept('font-family', '"New Century Schoolbook", serif'),
    'New Century Schoolbook, serif',
  );
  assert.equal(kept('font-family', 'serif,'), '');
});

test('a font reads back from its longhands, as short as it goes', () => {
  assert.equal(
    kept('font', 'normal medium/normal sans-serif'),
    'medium sans-serif',
  );
  assert.equal(
    kept('font', 'italic small-caps bold condensed 12px/1.5 serif'),
    'italic small-caps bold condensed 12px / 1.5 serif',
  );
  assert.equal(
    kept('font', 'oblique 10deg 12px serif'),
    'oblique 10deg 12px serif',
  );
  for (const bad of ['12px', 'serif', 'bold bold 12px serif', '12px/ serif']) {
    assert.equal(kept('font', bad), '', bad);
  }
  const sets = new Map(expandShorthand('font', '12px serif')!);
  assert.equal(sets.get('font-kerning'), 'auto');
  assert.equal(sets.get('font-variant-ligatures'), 'normal');
});

test('a font is no value where a longhand says what it cannot', () => {
  const sets = new Map(expandShorthand('font', '12px serif')!);
  sets.set('font-variant-caps', 'titling-caps');
  assert.equal(
    composeShorthand('font', (n) => sets.get(n) ?? null),
    '',
  );
});

test('a block keeps a system font, and a CSS-wide keyword, as the font it was set to', () => {
  // a block is kept as its text, and each longhand of a system font is a
  // marker no longhand reads: left apart, `el.style.font = 'caption'` was
  // gone from the attribute it was written to
  // (WPT's system-fonts-serialization)
  for (const value of ['caption', 'inherit', 'revert-layer']) {
    const block = [...expandShorthand('font', value)!].map(
      ([prop, longhand]) => ({ prop, value: longhand, important: false }),
    );
    assert.deepEqual(collapseFonts(block), [
      { prop: 'font', value, important: false },
    ]);
  }
});

test('a font writes a width as its keyword, and a block keeps a percentage as the longhand it was', () => {
  // as every engine has it (WPT's font-shorthand-serialization-font-stretch):
  // `font` reads a percentage, or a calculation that is only one, as the
  // keyword it is, and none that is no keyword's; and a block whose width
  // is a percentage is not folded into `font`, where it would read back as
  // the keyword
  const sets = new Map(expandShorthand('font', '12px serif')!);
  const font = (width: string) => {
    sets.set('font-width', width);
    return composeShorthand('font', (n) => sets.get(n) ?? null);
  };
  assert.equal(font('50%'), 'ultra-condensed 12px serif');
  assert.equal(font('calc(50%)'), 'ultra-condensed 12px serif');
  assert.equal(font('50.01%'), '');
  assert.equal(font('calc(50% + 1%)'), '');
  sets.set('font-width', '50%');
  const out = collapseFonts(
    [...sets].map(([prop, value]) => ({ prop, value, important: false })),
  );
  assert.ok(
    out.some((d) => d.prop === 'font-width' && d.value === '50%'),
    out.map((d) => d.prop).join(' '),
  );
});

test('a block of all the longhands reads as the shorthand', () => {
  const longhands = expandShorthand('font', 'bold 12px serif')!;
  const out = collapseFonts(
    longhands.map(([prop, value]) => ({ prop, value, important: false })),
  );
  assert.deepEqual(
    out.map((d) => `${d.prop}: ${d.value}`),
    ['font: bold 12px serif'],
  );
});
