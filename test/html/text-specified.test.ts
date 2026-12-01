// <Html> — CSS Text's properties as `el.style` keeps them and
// `getComputedStyle` reads them: a bare zero spacing, `distribute`,
// `tab-size`'s percentages, and the `white-space` shorthand's three
// longhands. WPT's `css/css-text/parsing/` holds the rest.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { cleanup } from 'react-x11/test';

import { specifiedValue } from '../../src/html/css/specified.js';
import {
  parseWhiteSpace,
  whiteSpaceText,
} from '../../src/html/css/white-space.js';
import { findById, render, view } from './harness.js';

afterEach(cleanup);

test('a bare zero spacing is the length it stands for, distribute is inter-character, and tab-size takes no percentage', () => {
  assert.equal(specifiedValue('letter-spacing', '0'), '0px');
  assert.equal(specifiedValue('word-spacing', '0'), '0px');
  assert.equal(specifiedValue('text-justify', 'distribute'), 'inter-character');
  assert.equal(specifiedValue('tab-size', 'calc(40% + 50px)'), null);
  assert.equal(specifiedValue('tab-size', '10%'), null);
});

test('white-space takes its longhands keywords in any order, each once, and serializes as one keyword where one says them', () => {
  const cases: [string, string | null][] = [
    ['collapse', 'normal'],
    ['wrap collapse', 'normal'],
    ['nowrap preserve', 'pre'],
    ['preserve', 'pre-wrap'],
    ['wrap break-spaces', 'break-spaces'],
    ['preserve-breaks', 'pre-line'],
    ['nowrap preserve-breaks', 'preserve-breaks nowrap'],
    ['discard-after discard-before', 'discard-before discard-after'],
    ['discard-inner preserve nowrap', 'preserve nowrap discard-inner'],
    ['balance', null],
    ['pre discard-before', null],
    ['normal discard-before', null],
    ['discard-before discard-before', null],
    ['wrap nowrap', null],
  ];
  for (const [value, want] of cases) {
    const parts = parseWhiteSpace(value);
    assert.equal(parts && whiteSpaceText(parts), want, value);
    assert.equal(specifiedValue('white-space', value), want, value);
  }
});

test('white-space sets what it keeps of the white space and whether it wraps, and break-spaces reads back as itself', async () => {
  const { node } = await render(
    '<p id="a" style="white-space:nowrap preserve"></p>' +
      '<p id="b" style="white-space:break-spaces"></p>' +
      '<p id="c" style="white-space-collapse:break-spaces"></p>',
  );
  const el = view(node);
  const read = (id: string, name: string) =>
    el.computedStyle(findById(el.document, id)!)![name];
  assert.equal(read('a', 'white-space'), 'pre');
  assert.equal(read('b', 'white-space-collapse'), 'break-spaces');
  assert.equal(read('c', 'white-space-collapse'), 'break-spaces');
});
