// <Html> — `text-spacing-trim` (CSS Text 4, 9.3): fullwidth punctuation
// two of which stand side by side, one of them set at half its width with
// the face's `halt` (or `vhal` down a vertical line). WPT's
// `css/css-text/text-spacing-trim/` holds the rest, in Noto CJK subsets
// that have the alternates; here the faces have none, so what is checked
// is which characters are asked for them.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { cleanup } from 'react-x11/test';

import { drawnText, linesOf, render, view } from './harness.js';
import {
  TrimClass,
  trimClass,
  trimsAfter,
  trimsBefore,
} from '../../src/html/layout/spacing-trim.js';

afterEach(cleanup);

interface Run {
  text: string;
  features?: Readonly<Record<string, number>>;
}

/** Each of a block's lines: its text, then each run of it that asks for
 *  `halt`, in brackets. */
async function marked(source: string, id = 'p'): Promise<string[]> {
  const { node } = await render(source, 400);
  const el = view(node);
  const all = drawnText(el);
  return linesOf(el, id).map((line) => {
    const seen = new Set<Run>();
    let out = '';
    for (const text of line.texts) {
      const natural = text.layout.lines[text.layoutLine] as unknown as {
        runs: { span?: Run }[];
      };
      for (const run of natural.runs) {
        const span = run.span;
        if (!span || seen.has(span)) continue;
        seen.add(span);
        if (span.features?.halt) out += `[${span.text}]`;
      }
    }
    const at = line as unknown as { textStart: number; textEnd: number };
    return all.slice(at.textStart, at.textEnd) + out;
  });
}

const PAGE = '<style>body{margin:0} p{font:20px/1 sans-serif;margin:0}</style>';

test('a punctuation is of the class its language puts its glyph in', () => {
  // a full stop and a comma are centred only in Traditional Chinese
  assert.equal(trimClass(0x3002, 'ja', false), TrimClass.Close);
  assert.equal(trimClass(0x3002, 'zh-hans', false), TrimClass.Close);
  assert.equal(trimClass(0x3002, 'zh-hant', false), TrimClass.Middle);
  // a colon at the left only in Simplified Chinese, and turned down a line
  // only in Japanese; a semicolon upright down a line in all three
  assert.equal(trimClass(0xff1a, 'zh-hans', false), TrimClass.Close);
  assert.equal(trimClass(0xff1a, 'ja', false), TrimClass.Middle);
  assert.equal(trimClass(0xff1a, 'ja', true), TrimClass.Middle);
  assert.equal(trimClass(0xff1a, 'zh-hant', true), TrimClass.Other);
  assert.equal(trimClass(0xff1b, 'ja', true), TrimClass.Other);
  // quotes proportional in Japanese
  assert.equal(trimClass(0x201c, 'ja', false), TrimClass.OpenNarrow);
  assert.equal(trimClass(0x201c, 'zh-hans', false), TrimClass.Open);
  assert.equal(trimClass(0x3000, 'ja', false), TrimClass.Middle);
});

test('a closing punctuation is trimmed before another or a middle one, and an opening one after anything but another letter', () => {
  const { Open, Close, Middle, OpenNarrow, CloseNarrow, Other } = TrimClass;
  assert.ok(trimsBefore(Close, Close));
  assert.ok(trimsBefore(Close, CloseNarrow));
  assert.ok(trimsBefore(Close, Middle));
  assert.ok(!trimsBefore(Close, Open));
  assert.ok(!trimsBefore(Middle, Middle));
  assert.ok(trimsAfter(Open, Open));
  assert.ok(trimsAfter(OpenNarrow, Open));
  assert.ok(trimsAfter(Close, Open));
  assert.ok(trimsAfter(Middle, Open));
  assert.ok(!trimsAfter(CloseNarrow, Open));
  assert.ok(!trimsAfter(Other, Open));
});

test('adjacent fullwidth punctuation asks for halt on the one it trims, across inline boxes', async () => {
  const lines = await marked(
    PAGE +
      '<p id="p">国（（国 国）（国 国））国 国（）国 国）<span>（国</span></p>',
  );
  assert.deepEqual(lines, [
    '国（（国 国）（国 国））国 国（）国 国）（国[（][（][）][（]',
  ]);
});

test('space-all, and a run that asks for its own spacing, trim nothing', async () => {
  const lines = await marked(
    PAGE +
      '<p id="p" style="text-spacing-trim:space-all">国（（国' +
      '<span style="text-spacing-trim:normal;font-feature-settings:\'palt\' 1">（（</span></p>',
  );
  assert.deepEqual(lines, ['国（（国（（']);
});

test('an opening punctuation a line starts at is not trimmed for what ends the line before', async () => {
  const lines = await marked(
    PAGE + '<p id="p" style="width:4em">国国国）（国国）（国</p>',
  );
  assert.deepEqual(lines, ['国国国）', '（国国）', '（国']);
});

test("down a vertical line a cell set upright asks the engine for no alternate spacing, its own or the trim's", async () => {
  // the cell's length is its spacing alone: `halt` asked of the engine
  // across the frame as well took half an em more off it
  const { node } = await render(
    PAGE +
      '<p id="p" style="writing-mode:vertical-rl">国）（国' +
      "<span style=\"font-feature-settings:'halt' 1, 'vhal' 1\">（</span></p>",
    400,
  );
  const el = view(node);
  let brackets = 0;
  for (const line of linesOf(el, 'p')) {
    for (const text of line.texts) {
      const natural = text.layout.lines[text.layoutLine] as unknown as {
        runs: { span?: Run }[];
      };
      for (const run of natural.runs) {
        if (run.span?.text !== '（') continue;
        assert.equal(run.span.features?.vhal, undefined);
        assert.equal(run.span.features?.halt, undefined);
        brackets += 1;
      }
    }
  }
  assert.equal(brackets, 2);
});
