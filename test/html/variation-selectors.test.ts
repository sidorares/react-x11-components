// <Html> — which face of a list a character with a variation selector is set
// in, and an emoji under `font-variant-emoji` (CSS Fonts 4, 5.3 and 6.11;
// WPT's css-fonts/variation-sequences and font-variant-emoji-003 and -004);
// and the marks on a letter made a small capital.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { cleanup } from 'react-x11/test';

import { fontAxes } from '../../src/html/layout/axes.js';
import type { FaceSettings } from '../../src/html/layout/axes.js';
import type { DocumentRun, FontsLike } from '../../src/html/layout/inline.js';
import { faceMatching } from '../../src/html/css/parse.js';
import { linesOf, metric, render, view } from './harness.js';

afterEach(cleanup);

const CAT = '\u{1f408}';
const INFO = '\u2139';

/** A `cmap` of one format 14 subtable: each selector with the characters it
 *  is listed with, as the character's own glyph or as another. */
function cmap(
  selectors: Record<number, { own?: number; other?: number }>,
): Uint8Array {
  const list = Object.entries(selectors);
  const out = new DataView(new ArrayBuffer(12 + 10 + 11 * list.length + 200));
  out.setUint16(2, 1);
  out.setUint16(6, 5);
  out.setUint32(8, 12);
  out.setUint16(12, 14);
  out.setUint32(18, list.length);
  const u24 = (at: number, v: number): void => {
    out.setUint8(at, v >> 16);
    out.setUint16(at + 1, v & 0xffff);
  };
  let free = 10 + 11 * list.length;
  list.forEach(([selector, { own, other }], i) => {
    u24(22 + 11 * i, Number(selector));
    for (const [point, at] of [
      [own, 25 + 11 * i],
      [other, 29 + 11 * i],
    ] as const) {
      if (point === undefined) continue;
      out.setUint32(at, free);
      out.setUint32(12 + free, 1);
      u24(16 + free, point);
      free += 9;
    }
  });
  return new Uint8Array(out.buffer);
}

const face = (tables: Record<string, Uint8Array>, chars: string) => ({
  hasGlyph: (point: number) => chars.includes(String.fromCodePoint(point)),
  metrics: () => ({ ascent: 8, descent: 2, lineGap: 0 }),
  fk: {
    unitsPerEm: 1000,
    directory: {
      tables: Object.fromEntries(
        Object.entries(tables).map(([tag, b]) => [tag, { length: b.length }]),
      ),
    },
    _getTableStream: (tag: string) => ({ buffer: tables[tag], pos: 0 }),
  },
});

const cat = CAT.codePointAt(0)!;
const FACES: Record<string, unknown> = {
  Colour: face(
    { cmap: cmap({ 0xfe0f: { own: cat } }), CBDT: new Uint8Array(4) },
    CAT + INFO,
  ),
  Plain: face({ cmap: cmap({ 0xfe0e: { other: cat } }) }, CAT + INFO),
  Bare: face({ cmap: cmap({}) }, CAT + INFO),
};
const SETTINGS: FaceSettings = {
  active: false,
  ranged: false,
  setting: () => null,
  primary: (list) => list,
  forText: (list) => list,
};

/** The pieces a run is laid out in, each with its list's first family. */
function pieces(run: Partial<DocumentRun>): string[] {
  let seen: DocumentRun[] = [];
  const engine = {
    match: (family: string) => FACES[family.split(',')[0].trim()],
    layout: (content: DocumentRun[]) => {
      seen = content;
      return { width: 0, height: 0, lines: [] };
    },
  } as unknown as FontsLike;
  fontAxes(engine, SETTINGS).layout([run as DocumentRun], { size: 10 }, {});
  return seen.map((r) => `${r.family!.split(',')[0]}:${r.text}`);
}

test('a variation sequence is in the first face that has it, not its character', () => {
  const family = 'Bare, Colour, Plain';
  assert.deepEqual(
    pieces({ family, text: `a${CAT}\ufe0eb${CAT}\ufe0f${CAT}` }),
    [
      'Bare:a',
      `Plain:${CAT}\ufe0e`,
      'Bare:b',
      `Colour:${CAT}\ufe0f`,
      `Bare:${CAT}`,
    ],
  );
  // one no face lists is in the first that shows the character so, and any
  // other selector changes nothing
  assert.deepEqual(pieces({ family, text: `${INFO}\ufe0f` }), [
    `Colour:${INFO}\ufe0f`,
  ]);
  assert.deepEqual(pieces({ family, text: `${CAT}\ufe00` }), [
    `Bare:${CAT}\ufe00`,
  ]);
});

test('font-variant-emoji picks the face an emoji is shown in', () => {
  const shown = (emoji: DocumentRun['emoji'], text: string): string[] =>
    pieces({ family: 'Plain, Colour', text, emoji });
  assert.deepEqual(shown('emoji', CAT), [`Colour:${CAT}`]);
  assert.deepEqual(shown('text', CAT), [`Plain:${CAT}`]);
  // `unicode`: as each is by default, a cat in colour and an ℹ as text
  assert.deepEqual(shown('unicode', CAT + INFO), [
    `Colour:${CAT}`,
    `Plain:${INFO}`,
  ]);
  // a selector in the text wins, and a digit is no emoji
  assert.deepEqual(shown('text', `${CAT}\ufe0f`), [`Colour:${CAT}\ufe0f`]);
  assert.deepEqual(shown('emoji', '12'), ['Plain:12']);
});

metric('a mark is as small as the small capital it is on', async () => {
  const { node } = await render(
    '<p id="p" style="font-variant-caps:small-caps">Ta\u0300b</p>',
    400,
  );
  const line = linesOf(view(node), 'p')[0].texts[0].layout
    .lines[0] as unknown as {
    runs: { span: { text: string; size: number } }[];
  };
  const spans = [...new Set(line.runs.map((run) => run.span))];
  assert.deepEqual(
    spans.map((s) => s.text),
    ['T', 'A\u0300B'],
  );
});

test("a face's weight of a calculation is the weight it comes to, or normal", () => {
  const weight = (value: string) => faceMatching({ weight: value })?.weight;
  assert.deepEqual(weight('calc(300 * 2) 900'), [600, 900]);
  assert.deepEqual(weight('calc(2000) calc(0)'), [400, 400]);
  assert.deepEqual(weight('calc(0 / 0)'), [400, 400]);
  assert.equal(weight('2000'), undefined);
});
