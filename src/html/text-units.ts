// What a double and a triple click take of the document's text, and where a
// caret goes a word at a time: a word is ICU's (`Intl.Segmenter`), as every
// engine's is, and of one block, whose text the document's runs straight on
// into the next one's with nothing between them.
import type { Box, BoxTree } from './layout/boxes.js';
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
