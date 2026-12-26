// `Range.expand(unit)`, which Blink and WebKit have and no specification
// does: a range grown to the word, the sentence, the block or the document
// around each of its ends, as `Selection.modify` moves by them. An editor
// written for WebKit asks for the word at the caret with it. It reads the
// text of the block a point is in, as that block draws it, and stays in the
// tree the point is in: what a shadow tree holds is no text of the document's
// (https://issues.chromium.org/issues/567936269).
import { Document, Element, Text } from 'domhandler';
import type { AnyNode, ParentNode } from 'domhandler';

import { shadowRootOf, tagOf } from '../dom.js';

export type ExpandUnit = 'word' | 'sentence' | 'block' | 'document';

/** A point of a tree, as DOM has it: a node and an offset in it. */
export type TreePoint = readonly [node: AnyNode, offset: number];

/** What is drawn as one thing among text, which no word goes across. */
const DRAWN_WHOLE = new Set([
  'audio',
  'button',
  'canvas',
  'embed',
  'iframe',
  'img',
  'input',
  'meter',
  'object',
  'progress',
  'select',
  'svg',
  'textarea',
  'video',
]);
/** Object replacement character, which stands for one of those. */
const OBJECT = '\ufffc';

/** The text of a block, with where each piece of it is in the tree. */
interface Run {
  text: string;
  pieces: { at: number; length: number; node: AnyNode }[];
}

const isBlock = (display: string | null): boolean =>
  display !== null && !/^(?:inline|contents|ruby)/.test(display);

/**
 * The points `start` and `end` go to, or null where there is no text around
 * them to grow to, and the range stays as it is. `displayOf` answers an
 * element's computed `display`, null where it says none.
 */
export function expandRange(
  start: TreePoint,
  end: TreePoint,
  unit: ExpandUnit,
  displayOf: (el: Element) => string | null,
): [TreePoint, TreePoint] | null {
  const from = reached(start, unit, displayOf);
  const to =
    start[0] === end[0] && start[1] === end[1]
      ? from
      : reached(end, unit, displayOf);
  return from && to ? [from[0], to[1]] : null;
}

/** The unit's two ends around one point. */
function reached(
  point: TreePoint,
  unit: ExpandUnit,
  displayOf: (el: Element) => string | null,
): [TreePoint, TreePoint] | null {
  // the block the point is in, or its tree
  let block: AnyNode = point[0];
  let around: AnyNode = block;
  for (let at: AnyNode | null = point[0]; at; at = at.parent) {
    around = at;
    if (!(at instanceof Element)) continue;
    const display = displayOf(at);
    if (display === 'none') return null;
    if (
      unit !== 'document' &&
      !(block instanceof Element && isBlock(displayOf(block)))
    ) {
      block = at;
    }
  }
  if (
    unit === 'document' ||
    !(block instanceof Element && isBlock(displayOf(block)))
  ) {
    block = around;
  }
  if (!(block instanceof Element || block instanceof Document)) return null;
  const run: Run = { text: '', pieces: [] };
  let index = -1;
  const visit = (parent: ParentNode): void => {
    parent.children.forEach((kid, i) => {
      if (index < 0 && parent === point[0] && i >= point[1]) {
        index = run.text.length;
      }
      if (kid instanceof Text) {
        if (kid === point[0]) index = run.text.length + point[1];
        if (!kid.data) return;
        run.pieces.push({
          at: run.text.length,
          length: kid.data.length,
          node: kid,
        });
        // white space as it collapses, which ends no sentence
        run.text += kid.data.replace(/[\t\n\r]/g, ' ');
        return;
      }
      if (!(kid instanceof Element)) return;
      const tag = tagOf(kid);
      if (tag === 'br') run.text += '\n';
      else if (DRAWN_WHOLE.has(tag)) {
        run.pieces.push({ at: run.text.length, length: 1, node: kid });
        run.text += OBJECT;
      } else {
        const display = displayOf(kid);
        if (display === 'none') return;
        const apart = isBlock(display);
        if (apart) run.text += '\n';
        // what a host holds is drawn where its slots are, and its shadow
        // tree is another: one thing among the text around it
        if (!shadowRootOf(kid) || holds(kid, point[0])) visit(kid);
        else {
          run.pieces.push({ at: run.text.length, length: 1, node: kid });
          run.text += OBJECT;
        }
        if (apart) run.text += '\n';
      }
      if (index < 0 && kid === point[0]) index = run.text.length;
    });
    if (index < 0 && parent === point[0]) index = run.text.length;
  };
  visit(block as ParentNode);
  if (index < 0 || !run.text.trim()) return null;
  let a = 0;
  let b = run.text.length;
  if (unit === 'word' || unit === 'sentence') {
    // the end of a paragraph has no word after it, and stays where it is
    if (unit === 'word' && /^(?: *\n| *$)/.test(run.text.slice(index))) {
      return [point, point];
    }
    const at = Math.min(index, b - 1);
    const segment = new Intl.Segmenter(undefined, { granularity: unit })
      .segment(run.text)
      .containing(at);
    if (!segment) return null;
    a = segment.index;
    b = a + segment.segment.length;
  }
  // the white space a line starts and ends with is not drawn, and the space
  // between two sentences is the first one's
  if (unit !== 'word') {
    while (a < b && /\s/.test(run.text[a])) a += 1;
    if (/^(?:\n|$)/.test(run.text.slice(b)) || run.text[b - 1] === '\n') {
      while (b > a && /\s/.test(run.text[b - 1])) b -= 1;
    }
  }
  const first = pointAt(run, a, false);
  const last = pointAt(run, b, true);
  return first && last ? [first, last] : null;
}

/** Whether `node` is `el` or in it. */
function holds(el: Element, node: AnyNode): boolean {
  for (let at: AnyNode | null = node; at; at = at.parent) {
    if (at === el) return true;
  }
  return false;
}

/** Where a place in a block's text is in its tree: in the piece it starts,
 *  or the one it ends. */
function pointAt(run: Run, at: number, ends: boolean): TreePoint | null {
  const { pieces } = run;
  const found = ends
    ? pieces.filter((p) => p.at < at).pop()
    : pieces.find((p) => at < p.at + p.length);
  if (!found) return null;
  const { node } = found;
  if (node instanceof Text) {
    return [node, Math.max(0, Math.min(found.length, at - found.at))];
  }
  const parent = node.parent;
  return parent
    ? [parent, parent.children.indexOf(node as never) + +ends]
    : null;
}
