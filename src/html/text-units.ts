// What a double and a triple click take of the document's text, and where a
// caret goes a word at a time: a word is ICU's (`Intl.Segmenter`), as every
// engine's is, and of one block, whose text the document's runs straight on
// into the next one's with nothing between them.
import type { Box, BoxTree } from './layout/boxes.js';
import { paragraphLevels } from './direction.js';
import { nodeTextAround } from './dom-text.js';

/** A stretch of the document's text, in code units. */
export interface TextUnit {
  start: number;
  end: number;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });

const HANGUL = /\p{Script=Hangul}/u;
const LATIN = /\p{Script=Latin}/u;
const SPACE = /\s/;
/** What a word is made of, where white space and punctuation are none. */
const WORD = /[\p{L}\p{N}\p{M}_]/u;

const high = (c: number): boolean => c >= 0xd800 && c < 0xdc00;
const low = (c: number): boolean => c >= 0xdc00 && c < 0xe000;

/** The character a code unit is in: a surrogate pair is one. */
function charAt(text: string, i: number): string {
  const c = text.charCodeAt(i);
  if (low(c) && i > 0 && high(text.charCodeAt(i - 1))) i -= 1;
  return i < text.length && i >= 0
    ? String.fromCodePoint(text.codePointAt(i)!)
    : '';
}

/**
 * The stretch of a text a place is in that a caret and a triple click keep
 * to: the text of the innermost block around it, or its line of it between
 * two forced breaks, which the text has as line feeds. Where a block ends
 * and the next starts, the one it is the end of where `atEnd`.
 */
export function paragraphAt(
  tree: BoxTree,
  at: number,
  atEnd = false,
): TextUnit {
  const text = tree.text;
  const inside = Math.max(0, Math.min(at - (atEnd ? 1 : 0), text.length - 1));
  let start = 0;
  let end = text.length;
  let box: Box | null = null;
  let lo = 0;
  let hi = tree.textBoxes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tree.textBoxes[mid].textStart <= inside) lo = mid + 1;
    else hi = mid;
  }
  box = tree.textBoxes[lo - 1] ?? null;
  while (box && !box.lines) box = box.parent;
  if (box && box.subtreeTextEnd > box.subtreeTextStart) {
    start = box.subtreeTextStart;
    end = box.subtreeTextEnd;
  }
  const before = Math.min(at, end);
  const feed = before > 0 ? text.lastIndexOf('\n', before - 1) : -1;
  if (feed >= start) start = feed + 1;
  const next = text.indexOf('\n', at);
  if (next >= 0 && next < end) end = next;
  return { start: Math.min(start, end), end };
}

/** The word, the run of white space or the mark a code unit of a paragraph
 *  is in, as ICU divides it, and where Hangul meets Latin letters, which
 *  every engine parts and ICU's rules (UAX 29) do not. */
export function segmentAt(text: string, i: number, within: TextUnit): TextUnit {
  const { start, end } = within;
  if (i < start || i >= end) return { start: i, end: i };
  const found = segmenter.segment(text.slice(start, end)).containing(i - start);
  if (!found) return { start: i, end: i };
  let from = start + found.index;
  let to = from + found.segment.length;
  if (HANGUL.test(found.segment) && LATIN.test(found.segment)) {
    const kind = (at: number): number => {
      const c = charAt(text, at);
      return HANGUL.test(c) ? 1 : LATIN.test(c) ? 2 : 0;
    };
    const own = kind(i);
    const parts = (at: number): boolean => {
      const other = kind(at);
      return own !== 0 && other !== 0 && other !== own;
    };
    for (let at = i; at > from; at -= 1) if (parts(at - 1)) from = at;
    for (let at = i; at < to; at += 1) if (parts(at)) to = at;
  }
  return { start: from, end: to };
}

/** The word a double click on a character takes: the one it is in, and in
 *  the white space between two words the one before it, as core's own text
 *  takes it. */
export function wordAt(text: string, i: number, within: TextUnit): TextUnit {
  let at = Math.max(within.start, Math.min(i, within.end - 1));
  while (at > within.start && SPACE.test(text[at] ?? '')) at -= 1;
  return segmentAt(text, at, within);
}

/**
 * Where a caret goes a word on: past what is no word, and to the end of the
 * word it comes to, or back to the start of one. A word ends with its
 * block, whatever the next one starts with, and where generated content
 * does: no caret is in that.
 */
export function wordStep(tree: BoxTree, at: number, back: boolean): number {
  const text = tree.text;
  let around: TextUnit | null = null;
  const word = (i: number): boolean => {
    if (!WORD.test(charAt(text, i))) return false;
    around = nodeTextAround(tree, i);
    return around !== null;
  };
  const kept = (unit: TextUnit): TextUnit => ({
    start: Math.max(unit.start, around?.start ?? 0),
    end: Math.min(unit.end, around?.end ?? text.length),
  });
  if (back) {
    while (at > 0 && !word(at - 1)) at -= 1;
    if (at <= 0) return 0;
    return segmentAt(text, at - 1, kept(paragraphAt(tree, at, true))).start;
  }
  while (at < text.length && !word(at)) at += 1;
  if (at >= text.length) return text.length;
  return segmentAt(text, at, kept(paragraphAt(tree, at))).end;
}

/** A line of text some of which reads right to left, as it is drawn. */
export interface TurnedLine extends TextUnit {
  /** The embedding level of each code unit. */
  levels: number[];
  /** The level of the paragraph: odd where it runs right to left. */
  base: number;
  /** The code units from left to right, from the line's start. */
  order: number[];
}

/** A line of a paragraph as the bidi algorithm orders it (UAX 9, L1 and
 *  L2). */
export function turnedLine(
  text: string,
  paragraph: TextUnit,
  line: TextUnit,
  direction: 'ltr' | 'rtl' | 'auto',
): TurnedLine {
  const start = Math.max(paragraph.start, line.start);
  const end = Math.max(start, Math.min(paragraph.end, line.end));
  const { levels: all, base } = paragraphLevels(
    text.slice(paragraph.start, paragraph.end),
    direction,
  );
  const levels = [
    ...all.subarray(start - paragraph.start, end - paragraph.start),
  ];
  for (let i = levels.length - 1; i >= 0; i -= 1) {
    if (!SPACE.test(text[start + i])) break;
    levels[i] = base;
  }
  const order = levels.map((_, i) => i);
  for (let level = Math.max(0, ...levels); level > 0; level -= 1) {
    for (let from = 0; from < order.length; from += 1) {
      if (levels[order[from]] < level) continue;
      let to = from;
      while (to < order.length && levels[order[to]] >= level) to += 1;
      order.splice(from, to - from, ...order.slice(from, to).reverse());
      from = to;
    }
  }
  return { start, end, levels, base, order };
}

/** Which side of the letters of a line a place in its text is at, counted
 *  from the left. Between two that read in different directions it is at
 *  the edge of each, which are apart on the line, and is where the one the
 *  paragraph's own direction is nearer has it. */
export function edgeAt(line: TurnedLine, at: number): number {
  const i = at - line.start;
  const { levels, order } = line;
  const before = i > 0 ? levels[i - 1] : Infinity;
  const after = i < levels.length ? levels[i] : Infinity;
  if (before === Infinity && after === Infinity) return 0;
  return before < after
    ? order.indexOf(i - 1) + (before % 2 ? 0 : 1)
    : order.indexOf(i) + (after % 2 ? 1 : 0);
}

/** The letter a caret at an edge goes over to the left or to the right, or
 *  -1 at the line's end. */
function passedAt(line: TurnedLine, edge: number, left: boolean): number {
  return line.order[left ? edge - 1 : edge] ?? -1;
}

/** Whether a caret goes back through the text to go left or right from an
 *  edge of a line: over a letter that reads the other way it goes on. */
export function goesBack(
  line: TurnedLine,
  edge: number,
  left: boolean,
): boolean {
  const over = passedAt(line, edge, left);
  return left === !((over < 0 ? line.base : line.levels[over]) % 2);
}

/** Where a caret at an edge of a line goes a letter to the left or to the
 *  right, or null past the line's end. */
export function besideAt(
  line: TurnedLine,
  edge: number,
  left: boolean,
): { units: number; edge: number } | null {
  if (passedAt(line, edge, left) < 0) return null;
  const { levels, order, start } = line;
  const to = left ? edge - 1 : edge + 1;
  const a = order[to - 1] ?? -1;
  const b = order[to] ?? -1;
  // where the letter of the two the paragraph's direction is nearer has it
  const i =
    b < 0 || (a >= 0 && levels[a] < levels[b])
      ? a + (levels[a] % 2 ? 0 : 1)
      : b + (levels[b] % 2 ? 1 : 0);
  return { units: start + i, edge: to };
}
