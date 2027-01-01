// A gap's rule and the columns as `el.style` keeps them
// (src/html/css/gap-rule-specified.ts, `columns` and its longhands in
// grammars.ts): a list in canonical form or not at all, a shorthand as its
// longhands' lists of one shape, and read back from them. What each case
// expects is what Chromium, Firefox and WebKit answer; WPT's
// `css/css-multicol/parsing/` and `css/css-gaps/parsing/` hold the rest.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  composeShorthand,
  expandShorthand,
  specifiedValue,
} from '../../src/html/css/specified.js';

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

test("a gap rule's longhand is a list of its values, with repeats", () => {
  assert.equal(kept('column-rule-width', '0'), '0px');
  assert.equal(
    kept('row-rule-width', 'repeat(auto, 10px, 20px), 30px'),
    'repeat(auto, 10px, 20px), 30px',
  );
  assert.equal(kept('column-rule-style', 'dotted, RIDGE'), 'dotted, ridge');
  assert.equal(
    kept('rule-color', 'repeat(3, red, green, blue)'),
    'repeat(3, red, green, blue)',
  );
  for (const [prop, bad] of [
    ['column-rule-width', 'auto'],
    ['column-rule-width', '10'],
    ['column-rule-width', '-20px'],
    ['column-rule-width', '30%'],
    ['column-rule-width', 'thin medium thick'],
    ['column-rule-style', 'auto'],
    ['column-rule-color', 'green blue'],
    ['column-rule-color', 'auto'],
    ['rule-color', 'repeat(0, red)'],
    ['rule-color', 'repeat(auto, red), red, repeat(auto, blue)'],
  ]) {
    assert.equal(kept(prop, bad), '', `${prop}: ${bad}`);
  }
});

test('a gap rule shorthand is its longhands, each entry as short as it goes', () => {
  assert.equal(kept('column-rule', 'currentcolor hidden medium'), 'hidden');
  assert.equal(kept('column-rule', 'currentcolor none medium'), 'medium');
  assert.equal(
    kept('column-rule', 'solid 10px rgb(0, 0, 255)'),
    '10px solid rgb(0, 0, 255)',
  );
  assert.equal(
    kept('rule', 'repeat(4, blue, 5px red)'),
    'repeat(4, blue, 5px red)',
  );
  const sets = new Map(
    expandShorthand(
      'column-rule',
      'repeat(3, lime 16px, dashed purple, 10px dotted)',
    )!,
  );
  assert.equal(sets.get('column-rule-width'), 'repeat(3, 16px, medium, 10px)');
  assert.equal(
    sets.get('column-rule-style'),
    'repeat(3, none, dashed, dotted)',
  );
  assert.equal(
    sets.get('column-rule-color'),
    'repeat(3, lime, purple, currentcolor)',
  );
  // lists of two shapes make no shorthand
  assert.equal(
    composeShorthand('column-rule', (n) =>
      n === 'column-rule-width'
        ? '1px, 2px'
        : n === 'column-rule-style'
          ? 'solid'
          : 'red',
    ),
    '',
  );
  for (const bad of [
    'reverse',
    '10',
    'red medium green',
    'red 5px solid red',
    'repeat()',
    'repeat(auto, )',
  ]) {
    assert.equal(kept('column-rule', bad), '', bad);
  }
});

test('columns are a width and a count, auto left out, the width first', () => {
  const cases: [string, string][] = [
    ['auto 3', '3'],
    ['2 10px', '10px 2'],
    ['auto auto', 'auto'],
    ['1 0', '0px 1'],
    ['2 10px / auto', '10px 2'],
    ['auto / 100px', 'auto / 100px'],
  ];
  for (const [value, expected] of cases)
    assert.equal(kept('columns', value), expected, value);
  for (const bad of [
    'none',
    '10px 20px',
    '10 20',
    '0 0',
    '0 7px',
    'auto auto auto',
    '/ 100px',
    'auto /',
  ]) {
    assert.equal(kept('columns', bad), '', bad);
  }
  assert.equal(kept('column-width', '0'), '0px');
  for (const bad of ['none', '10', '-20px', '30%', 'auto 40px']) {
    assert.equal(kept('column-width', bad), '', bad);
  }
  assert.equal(kept('column-span', 'none all'), '');
  assert.equal(kept('column-span', 'all'), 'all');
});

test("a gap rule's insets are its ends' longhands, and read back from them", () => {
  // the caps' pair and after a slash the junctions', which are the caps'
  // where left out; one value where every end has it
  const inset = (v: string) => kept('column-rule-inset', v);
  assert.equal(inset('0'), '0px');
  assert.equal(inset('10px 20px'), '10px 20px / 10px 20px');
  assert.equal(inset('10px / 20px 30px'), '10px 10px / 20px 30px');
  assert.equal(inset('10px 20px / -5px'), '10px 20px / -5px -5px');
  assert.equal(
    inset('overlap-join overlap-join / overlap-join'),
    'overlap-join',
  );
  assert.equal(inset('10px 10px 20px'), '');
  assert.equal(inset('/ 10px'), '');
  assert.equal(inset('10'), '');
  assert.equal(kept('row-rule-inset-cap', '5% 10%'), '5% 10%');
  assert.equal(kept('rule-inset-start', '10px 20px'), '');
  assert.deepStrictEqual(expandShorthand('row-rule-inset-start', '-20px'), [
    ['row-rule-inset-cap-start', '-20px'],
    ['row-rule-inset-junction-start', '-20px'],
  ]);
  assert.equal(expandShorthand('rule-inset', '1px')!.length, 8);
  assert.deepStrictEqual(expandShorthand('rule-break', 'none'), [
    ['column-rule-break', 'none'],
    ['row-rule-break', 'none'],
  ]);
  // and nothing where the ends of it differ, or the two axes do
  const of = (said: Record<string, string>) => (n: string) =>
    said[n] ?? (n.startsWith('column') ? '1px' : '2px');
  assert.equal(composeShorthand('column-rule-inset', of({})), '1px');
  assert.equal(composeShorthand('rule-inset', of({})), '');
  assert.equal(
    composeShorthand(
      'column-rule-inset-start',
      of({ 'column-rule-inset-cap-start': '3px' }),
    ),
    '',
  );
});

test("grid-lanes takes its direction between its string and its tracks, in the order it is written, and a line's sum is in canonical order", () => {
  assert.equal(
    kept('grid-lanes', '"a b c" row track-reverse 1fr 2fr 3fr'),
    '"a b c" 1fr 2fr 3fr row track-reverse',
  );
  assert.equal(
    kept('grid-lanes', 'repeat(2, auto) row track-reverse fill-reverse'),
    'repeat(2, auto) row track-reverse fill-reverse',
  );
  assert.equal(kept('grid-lanes', '1fr row 2fr'), '');
  assert.equal(
    kept('grid-column-start', 'span calc(sibling-index() - 2)'),
    'span calc(-2 + sibling-index())',
  );
});
