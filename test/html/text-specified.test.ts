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
import type { ComputedStyle } from '../../src/html/css/style.js';
import { boxOf, findById, render, view } from './harness.js';

afterEach(cleanup);

test('a bare zero spacing is the length it stands for, distribute is inter-character, and tab-size takes no percentage', () => {
  assert.equal(specifiedValue('letter-spacing', '0'), '0px');
  assert.equal(specifiedValue('word-spacing', '0'), '0px');
  assert.equal(specifiedValue('text-justify', 'distribute'), 'inter-character');
  assert.equal(specifiedValue('tab-size', 'calc(40% + 50px)'), null);
  assert.equal(specifiedValue('tab-size', '10%'), null);
});

test('text-shadow is written colour first, an emphasis mark is where auto puts it, and baseline-shift is one value', async () => {
  // WPT's text-shadow-valid and -computed, css-text-decor's inheritance and
  // baseline-shift-invalid
  assert.equal(
    specifiedValue('text-shadow', '10px 20px 30px lime, 1px 2px'),
    'lime 10px 20px 30px, 1px 2px',
  );
  assert.equal(specifiedValue('text-shadow', '1px 2px 3px 4px'), null);
  assert.equal(specifiedValue('text-shadow', 'inset 1px 2px'), null);
  assert.equal(specifiedValue('baseline-shift', 'calc(2em + 3ex), 0'), null);
  assert.equal(
    specifiedValue('baseline-shift', 'calc(2em + 3ex)'),
    'calc(2em + 3ex)',
  );
  const { node } = await render(
    '<p id="a" style="font-size:40px;color:#0000ff;text-shadow:' +
      'calc(10px - .5em) calc(10px - .5em) calc(10px - .5em)">a</p>' +
      '<p id="b" style="text-shadow:1px 1px -1px red">b</p>',
  );
  const el = view(node);
  const read = (id: string, name: string) =>
    el.computedStyle(findById(el.document, id)!)![name];
  assert.equal(read('a', 'text-shadow'), 'rgb(0, 0, 255) -10px -10px 0px');
  assert.equal(read('b', 'text-shadow'), 'none', 'no negative blur');
  assert.equal(read('a', 'text-emphasis-position'), 'auto');
});

test('an error line is the whole of a text-decoration-line, a wavy underline in its own colour, and a decoration colour inherits where asked', async () => {
  // CSS Text Decoration 4, 2.1 (WPT's text-decoration-line-computed,
  // text-decoration-line-spelling-error-color-001, css-text-decor's
  // inheritance)
  const { node } = await render(
    '<p id="a" style="text-decoration:spelling-error blue">a</p>' +
      '<p id="b" style="text-decoration-line:grammar-error">b</p>' +
      '<p id="c" style="text-decoration-line:underline spelling-error">c</p>' +
      '<div style="text-decoration-color:#123456">' +
      '<p id="d" style="text-decoration-color:inherit">d</p></div>',
  );
  const el = view(node);
  const read = (id: string, name: string) =>
    el.computedStyle(findById(el.document, id)!)![name];
  assert.equal(read('a', 'text-decoration-line'), 'spelling-error');
  assert.equal(read('b', 'text-decoration-line'), 'grammar-error');
  assert.equal(read('c', 'text-decoration-line'), 'none', 'alone or none');
  assert.equal(read('d', 'text-decoration-color'), 'rgb(18, 52, 86)');
  const drawn = (id: string) => {
    const { style } = boxOf(el, id) as unknown as { style: ComputedStyle };
    return [style.underline, style.underlineStyle];
  };
  assert.deepEqual(drawn('a'), ['#ff0000', 'wavy']);
  assert.deepEqual(drawn('b'), ['#008000', 'wavy']);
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
