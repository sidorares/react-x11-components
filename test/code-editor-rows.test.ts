// `<CodeEditor lineWrapping>`'s two pure halves, with no display: where a
// line breaks into rows (`rowEnd`), and the count of rows each line takes
// with where each line starts (`LineRows`). The editor itself is held to
// them in test/code-editor.test.ts.
import { test } from 'node:test';
import assert from 'node:assert';

import { guessRows, LineRows, rowEnd } from '../src/code-editor/rows.js';
import { mulberry32 } from './mulberry32.js';

/** A line's rows at `columns` a row, in a face where every UTF-16 unit is
 *  one column wide — what `xAt` reads off a monospace layout. */
function rowsOf(text: string, columns: number): string[] {
  const xAt = (u16: number): number => u16 * 10;
  const rows: string[] = [];
  let start = 0;
  for (;;) {
    const end = rowEnd(text, start, columns * 10, xAt, 10);
    assert.ok(end > start || text.length === 0, `a row moves on: ${start}`);
    rows.push(text.slice(start, end));
    if (end >= text.length) return rows;
    start = end;
  }
}

test('a row breaks after the last space that fits, and the spaces after it hang', () => {
  assert.deepStrictEqual(rowsOf('aaa bbb ccc ddd', 8), ['aaa bbb ', 'ccc ddd']);
  assert.deepStrictEqual(
    rowsOf('aaa bbb   ccc', 7),
    ['aaa bbb   ', 'ccc'],
    'the spaces past the edge stay on the row they follow',
  );
  assert.deepStrictEqual(rowsOf('aaa bbb', 7), ['aaa bbb'], 'all of it fits');
  assert.deepStrictEqual(rowsOf('', 7), [''], 'an empty line is a row');
  assert.deepStrictEqual(
    rowsOf('well-known words', 8),
    ['well-', 'known ', 'words'],
    'after a hyphen between letters too',
  );
  assert.deepStrictEqual(
    rowsOf('a -b', 3),
    ['a ', '-b'],
    'not after a hyphen with no letter before it',
  );
});

test('a word wider than a row is cut at the width, whole characters', () => {
  assert.deepStrictEqual(rowsOf('abcdefghij', 4), ['abcd', 'efgh', 'ij']);
  assert.deepStrictEqual(
    rowsOf('ab abcdefghij', 4),
    ['ab ', 'abcd', 'efgh', 'ij'],
    'the word starts a row of its own first',
  );
  assert.deepStrictEqual(
    rowsOf('    abcdefghij', 6),
    ['    ab', 'cdefgh', 'ij'],
    'indentation is no row of its own',
  );
  // a surrogate pair is two units and one character
  const smile = '\u{1F600}';
  assert.deepStrictEqual(
    rowsOf(`ab${smile}cd`, 3),
    ['ab', `${smile}c`, 'd'],
    'never between the halves of a surrogate pair',
  );
  // a combining mark goes with the letter it marks
  assert.deepStrictEqual(
    rowsOf('abcéfg', 4),
    ['abc', 'éfg'],
    'never before a combining mark',
  );
  assert.deepStrictEqual(
    rowsOf('abc', 0),
    ['a', 'b', 'c'],
    'a character that fits nowhere is a row by itself',
  );
});

test('a row is found from its own x, whatever the glyphs before it measure', () => {
  // A wide character is two columns, as a CJK one in a code face: the rows
  // break where the glyphs end, not at a count of characters.
  const text = 'ab漢字cd漢字ef';
  const widths = [...text].map((ch) => (ch.charCodeAt(0) > 0xff ? 20 : 10));
  const xAt = (u16: number): number =>
    widths.slice(0, u16).reduce((a, b) => a + b, 0);
  const rows: string[] = [];
  for (let start = 0; start < text.length;) {
    const end = rowEnd(text, start, 60, xAt, 10);
    rows.push(text.slice(start, end));
    start = end;
  }
  assert.deepStrictEqual(rows, ['ab漢字', 'cd漢字', 'ef']);
});

test('any row a line breaks into is no wider than the width, from any guess', () => {
  // the search is found from the guess outward: held to every guess, every
  // width, over generated lines of words, spaces and wide characters
  const random = mulberry32(0x5eed);
  for (let n = 0; n < 400; n++) {
    let text = '';
    const length = Math.floor(random() * 120);
    while (text.length < length) {
      const r = random();
      text += r < 0.2 ? ' ' : r < 0.25 ? '-' : r < 0.3 ? '漢' : 'x';
    }
    const widths = [...text].map((ch) => (ch === '漢' ? 20 : 10));
    const offsets = [0];
    for (const w of widths) offsets.push(offsets[offsets.length - 1] + w);
    const xAt = (u16: number): number => offsets[u16];
    const width = 20 + Math.floor(random() * 300);
    const column = 1 + random() * 30;
    for (let start = 0; start < text.length;) {
      const end = rowEnd(text, start, width, xAt, column);
      assert.ok(end > start, `a row moves on, ${JSON.stringify(text)}`);
      // what is drawn of the row — its spaces hang — fits, unless it is a
      // character that fits nowhere
      let ink = end;
      while (ink > start + 1 && text[ink - 1] === ' ') ink--;
      assert.ok(
        xAt(ink) - xAt(start) <= width || ink === start + 1,
        `row ${JSON.stringify(text.slice(start, end))} of ${JSON.stringify(text)} at ${width}`,
      );
      // and as much of the line as fits: the next row's first character
      // would not have
      if (end < text.length && text[end - 1] !== ' ' && text[end - 1] !== '-') {
        assert.ok(
          xAt(end + 1) - xAt(start) > width,
          `row ${JSON.stringify(text.slice(start, end))} stopped short at ${width}`,
        );
      }
      start = end;
    }
  }
});

test('the row index answers what summing the counts would', () => {
  // `LineRows` against an array summed from the start each time, over
  // generated edits: counts set, lines spliced in and out.
  const random = mulberry32(0xc0de);
  const model: number[] = [];
  const index = new LineRows();
  const fill = (n: number): number[] =>
    Array.from({ length: n }, () => 1 + Math.floor(random() * 5));
  model.push(...fill(50));
  index.reset(model.slice());
  for (let step = 0; step < 2000; step++) {
    const r = random();
    if (r < 0.4 && model.length > 0) {
      const line = Math.floor(random() * model.length);
      const rows = 1 + Math.floor(random() * 6);
      const delta = index.set(line, rows);
      assert.strictEqual(delta, rows - model[line]);
      model[line] = rows;
    } else {
      const from = Math.floor(random() * (model.length + 1));
      const removed = Math.floor(random() * Math.min(4, model.length - from));
      const inserted = fill(r < 0.7 ? removed : Math.floor(random() * 4));
      model.splice(from, removed, ...inserted);
      index.splice(from, removed, inserted);
    }
    assert.strictEqual(index.length, model.length);
    let sum = 0;
    for (let line = 0; line < model.length; line++) {
      assert.strictEqual(index.rowOf(line), sum, `rowOf(${line})`);
      assert.strictEqual(index.rowsOf(line), model[line]);
      for (let k = 0; k < model[line]; k++) {
        assert.strictEqual(index.lineAt(sum + k), line, `lineAt(${sum + k})`);
      }
      sum += model[line];
    }
    assert.strictEqual(index.total(), sum);
    if (model.length > 0) {
      assert.strictEqual(index.lineAt(sum + 5), model.length - 1, 'clamped');
    }
  }
});

test('the row index takes a paste of two hundred thousand lines', () => {
  const index = new LineRows();
  index.reset([1, 1]);
  index.splice(1, 0, new Array<number>(200_000).fill(2));
  assert.strictEqual(index.length, 200_002);
  assert.strictEqual(index.total(), 400_002);
  assert.strictEqual(index.lineAt(400_001), 200_001);
  index.splice(1, 200_000, []);
  assert.strictEqual(index.total(), 2);
});

test('an unseen line is guessed from its length', () => {
  assert.strictEqual(guessRows(0, 80), 1);
  assert.strictEqual(guessRows(80, 80), 1);
  assert.strictEqual(guessRows(81, 80), 2);
  assert.strictEqual(guessRows(400, 80), 5);
  assert.strictEqual(guessRows(400, 0), 1, 'no width: a row');
});
