// A place in the DOM as a place in the document's text, and the other way
// round: what a page's selection and its ranges are measured by. The text
// a document draws is its text nodes' with white space collapsed and a
// `text-transform` applied (`Builder._textNode`), so a text node's offset
// and the text's are walked side by side, a run of collapsed white space
// being the one space, or none, it came to.
import type { AnyNode, ChildNode, Element, Text } from 'domhandler';
import { isTag, isText } from 'domhandler';
import type { BoxTree, TextSource } from './layout/boxes.js';
import { languageOf } from './css/cascade.js';
import { lowerIn, tailoredLanguage, upperIn } from './css/text-transform.js';
import {
  ShadowRoot,
  flatChildrenOf,
  flatParentOf,
  shadowRootOf,
} from './dom.js';

const isSpace = (c: number): boolean =>
  c === 32 || c === 9 || c === 10 || c === 13 || c === 12;

/** A mark that sits on the letter before it, which a case may compose with
 *  it, drop or leave: a Greek capital's tonos. */
const isMark = (c: number): boolean => c >= 0x300 && c <= 0x36f;

const isHigh = (c: number): boolean => c >= 0xd800 && c <= 0xdbff;

/**
 * How many units of a node's data at `i` came to how many of its text at
 * `j`, where a `text-transform` changed the letter there: its upper, lower
 * or title case in the node's language or in none, which may be longer than
 * the letter and its marks, as `SS` is than `ß`, or shorter, as a Greek
 * capital is without its tonos. A character for a character otherwise, as
 * `full-width` and `math-auto` are.
 */
function changedAt(
  data: string,
  i: number,
  text: string,
  j: number,
  lang: string | null,
): [number, number] {
  let end = i + (isHigh(data.charCodeAt(i)) ? 2 : 1);
  while (end < data.length && isMark(data.charCodeAt(end))) end += 1;
  const letter = data.slice(i, end);
  for (const of of lang ? [lang, null] : [null]) {
    const upper = upperIn(letter, of);
    const first = String.fromCodePoint(upper.codePointAt(0)!);
    const title = first + upper.slice(first.length).toLowerCase();
    for (const form of [upper, lowerIn(letter, of), title]) {
      if (!text.startsWith(form, j)) continue;
      // and no part of a letter with marks the text goes on with
      if (isMark(text.charCodeAt(j + form.length))) continue;
      return [letter.length, form.length];
    }
  }
  return [
    isHigh(data.charCodeAt(i)) ? 2 : 1,
    isHigh(text.charCodeAt(j)) ? 2 : 1,
  ];
}

/**
 * Walk a text node's data and the text it came to side by side, to `offset`
 * in one of them: `inData` where the offset is the node's, else the
 * text's. Answers the offset in the other.
 */
function walk(
  data: string,
  text: string,
  offset: number,
  inData: boolean,
  /** Past the white space collapsed away where the walk stops, to the
   *  letter it is drawn before. */
  pastCollapsed = false,
  /** The language a case is tailored for in the node (`tailoredLanguage`),
   *  asked where one changed a letter to other than one. */
  language: () => string | null = () => null,
) {
  let i = 0;
  let j = 0;
  let lang: string | null | undefined;
  while (inData ? i < offset : j < offset) {
    if (i >= data.length) break;
    const c = data.charCodeAt(i);
    const d = text.charCodeAt(j);
    const marked = isMark(data.charCodeAt(i + 1));
    if (c === d && !isSpace(c) && !marked) {
      i += 1;
      j += 1;
      continue;
    }
    if (isSpace(c)) {
      if (j < text.length && isSpace(d)) {
        // the run's one space: what is left of the run collapsed into it,
        // where the text goes on with something else
        i += 1;
        j += 1;
        while (
          (inData ? i < offset : true) &&
          i < data.length &&
          isSpace(data.charCodeAt(i)) &&
          !(j < text.length && isSpace(text.charCodeAt(j)))
        ) {
          i += 1;
        }
      } else i += 1; // collapsed away
      continue;
    }
    // a letter `text-transform` changed, or may have
    if (c < 0x80 && d < 0x80 && !marked) {
      i += 1;
      j += 1;
      continue;
    }
    if (lang === undefined) lang = language();
    const [from, to] = changedAt(data, i, text, j, lang);
    // a place inside it is as far into what it came to
    if (inData && offset < i + from) j += Math.min(offset - i, to);
    else j += to;
    i += from;
  }
  while (
    pastCollapsed &&
    !inData &&
    i < data.length &&
    isSpace(data.charCodeAt(i)) &&
    !(j < text.length && isSpace(text.charCodeAt(j)))
  ) {
    i += 1;
  }
  return inData ? Math.min(j, text.length) : Math.min(i, data.length);
}

/** The language a node's text is cased for, where it has rules of its own. */
function languageIn(node: Text): () => string | null {
  return () => {
    const el = flatParentOf(node);
    return el && isTag(el) ? tailoredLanguage(languageOf(el as Element)) : null;
  };
}

function sourceOf(tree: BoxTree, node: Text): TextSource | null {
  let map = BY_NODE.get(tree);
  if (!map) {
    map = new Map();
    for (const s of tree.textNodes ?? []) map.set(s.node, s);
    BY_NODE.set(tree, map);
  }
  return map.get(node) ?? null;
}

const BY_NODE = new WeakMap<BoxTree, Map<Text, TextSource>>();

/** What a source's text is in the document's: `end` may be a unit past
 *  it where the line took back a space it ended on. */
function textOf(tree: BoxTree, s: TextSource): string {
  return tree.text.slice(s.start, Math.min(s.end, tree.text.length));
}

/** The stretch of the document's text around a unit that came from its
 *  text nodes, one straight after another: null in generated content and a
 *  control's label, which came from none. */
export function nodeTextAround(
  tree: BoxTree,
  unit: number,
): { start: number; end: number } | null {
  const list = tree.textNodes ?? [];
  let first = sourceAt(list, unit);
  if (first < 0) return null;
  let last = first;
  while (first > 0 && list[first - 1].end >= list[first].start) first -= 1;
  while (last + 1 < list.length && list[last + 1].start <= list[last].end) {
    last += 1;
  }
  return { start: list[first].start, end: list[last].end };
}

/** Whether a unit of the document's text came from a text node of it. */
export function isNodeText(tree: BoxTree, unit: number): boolean {
  return sourceAt(tree.textNodes ?? [], unit) >= 0;
}

/** The source that holds a unit, or -1 where none does. */
function sourceAt(list: readonly TextSource[], unit: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].start <= unit) lo = mid + 1;
    else hi = mid;
  }
  let first = lo - 1;
  // of two that start at one unit, one has no text
  while (first > 0 && list[first].end <= unit) first -= 1;
  return first < 0 || list[first].end <= unit ? -1 : first;
}

/**
 * The node after `node` in the flat tree, the order the document's text is
 * drawn in: into a host's shadow tree, a slot's assigned nodes, and out of
 * a shadow tree after its host. Past what `node` holds where `skip`. A
 * light child of a host is where its slot is, and one no slot takes is in
 * no flat tree, and has nothing after it.
 */
function following(node: AnyNode, skip: boolean): AnyNode | null {
  // past a shadow tree is past what its host draws
  if (skip && node instanceof ShadowRoot) return following(node.host, true);
  if (!skip) {
    const kids = flatChildrenOf(node);
    if (kids.length) return kids[0];
  }
  for (let at: AnyNode | null = node; at; at = flatUp(at)) {
    const next = flatNext(at);
    if (next) return next;
  }
  return null;
}

/** Whether a node is a light child of a shadow host: in the flat tree only
 *  where a slot takes it, among what that slot is assigned. */
function slotted(node: AnyNode): boolean {
  const parent = node.parent;
  return !!parent && isTag(parent) && shadowRootOf(parent as Element) !== null;
}

/** The node after `node` among its flat tree siblings. */
function flatNext(node: AnyNode): AnyNode | null {
  if (!slotted(node)) return node.next;
  const slot = flatParentOf(node as ChildNode);
  if (!slot) return null;
  const sibs = flatChildrenOf(slot);
  return sibs[sibs.indexOf(node as ChildNode) + 1] ?? null;
}

/** The node whose flat tree siblings come after `node`'s, at its end: its
 *  slot, a shadow tree's host, or its parent — a host for a light child
 *  no slot takes, which is at no place of its own. */
function flatUp(node: AnyNode): AnyNode | null {
  const parent = node.parent;
  if (!parent) return null;
  if (parent instanceof ShadowRoot) return parent.host;
  if (slotted(node)) return flatParentOf(node as ChildNode) ?? parent;
  return parent;
}

/**
 * Where a DOM boundary point is in the document's text, in code units: in
 * a text node that came to text, its offset walked into it; anywhere else,
 * the start of the first text after the point, or the end of the text.
 * Where `breakAt` is given, a `<br>` after the point and before that text
 * is where it is instead — the line feed it came to, which `breakAt`
 * answers for the element, or null where it came to none.
 */
export function unitOfPoint(
  tree: BoxTree,
  node: AnyNode,
  offset: number,
  breakAt?: (br: Element) => number | null,
): number {
  if (isText(node)) {
    const s = sourceOf(tree, node);
    if (s) {
      const text = textOf(tree, s);
      return (
        s.start + walk(node.data, text, offset, true, false, languageIn(node))
      );
    }
    const after = following(node, true);
    return after ? unitBefore(tree, after, breakAt) : tree.text.length;
  }
  const kids = (node as Element).children ?? [];
  const at: AnyNode | null =
    offset < kids.length ? kids[offset] : following(node, true);
  return at ? unitBefore(tree, at, breakAt) : tree.text.length;
}

/** Where the first text at or after a node, in tree order, starts — or
 *  the first `<br>`, where `breakAt` answers for it. */
function unitBefore(
  tree: BoxTree,
  from: AnyNode,
  breakAt?: (br: Element) => number | null,
): number {
  for (let at: AnyNode | null = from; at; at = following(at, false)) {
    if (isText(at)) {
      const s = sourceOf(tree, at);
      if (s) return s.start;
    } else if (breakAt && isTag(at) && at.name === 'br') {
      const unit = breakAt(at);
      if (unit !== null) return unit;
    }
  }
  return tree.text.length;
}

/**
 * The DOM boundary point a place in the document's text is: in the text
 * node it came from, or null where it came from none — generated content,
 * a control's label.
 */
export function pointOfUnit(
  tree: BoxTree,
  unit: number,
  /** Where the place is a range's end: at the end of the text before it,
   *  where it is one text's end and the next's start. */
  end = false,
  /** Where white space collapsed away is before the place, after it: a
   *  line's start is at its first letter, as a caret moved there is. */
  pastCollapsed = false,
): { node: Text; offset: number } | null {
  const list = tree.textNodes ?? [];
  // the last source that starts at or before the unit — before it, for an
  // end past the start of the first
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const start = list[mid].start;
    if (start < unit || (start === unit && !(end && mid > 0))) lo = mid + 1;
    else hi = mid;
  }
  const s = list[lo - 1];
  if (!s) return list[0] ? { node: list[0].node, offset: 0 } : null;
  const text = textOf(tree, s);
  const into = Math.min(unit - s.start, text.length);
  return {
    node: s.node,
    offset: walk(
      s.node.data,
      text,
      into,
      false,
      pastCollapsed && !end,
      languageIn(s.node),
    ),
  };
}
