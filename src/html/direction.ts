// An element's directionality (HTML 3.2.6.4), which `:dir()` reads: what its
// `dir` says, or its text's first strong letter's where that says `auto` or
// it is a `<bdi>`, or else its parent's. Laid out text has a direction of
// its own (`layout/inline.ts`), which this does not set: `dir` is a
// presentational hint, and `auto` an isolate the bidi algorithm resolves.
import bidiModule from 'bidi-js';
import type { Bidi } from 'bidi-js';
import type { AnyNode, Element } from 'domhandler';

import {
  ShadowRoot,
  attr,
  childrenOf,
  flatChildrenOf,
  isElement,
  namespaceOf,
  tagOf,
} from './dom.js';
import { controlValue, inputType, typedText } from './form.js';

let BIDI: Bidi | null = null;

/** bidi-js, made the first time a paragraph needs it. Its declarations
 *  give a CommonJS module a default export, which NodeNext reads as the
 *  module object; Node and a bundler both hand over its factory. */
export function bidiJs(): Bidi {
  if (!BIDI) {
    const factory = bidiModule as unknown as
      (() => Bidi) | { default: () => Bidi };
    BIDI = (typeof factory === 'function' ? factory : factory.default)();
  }
  return BIDI;
}

/** A character of the supplementary planes, as its two code units. */
const ASTRAL = /[\uD800-\uDBFF][\uDC00-\uDFFF]/g;
const HAS_ASTRAL = /[\uD800-\uDBFF][\uDC00-\uDFFF]/;

/** A character of each bidi class in the Basic Multilingual Plane, to stand
 *  in for one outside it (`bidiText`): ntk's own, so the two agree. */
const STAND_INS: Readonly<Record<string, string>> = {
  R: '\u05D0',
  AL: '\u0627',
  AN: '\u0660',
  EN: '0',
  NSM: '\u0300',
  BN: '\u00AD',
  ET: '%',
  ES: '+',
  CS: ',',
  ON: '!',
};

/**
 * `text` for bidi-js to resolve the levels of: each character of the
 * supplementary planes that is no left-to-right letter as two characters of
 * its bidi class from the Basic Multilingual Plane, one for each code unit.
 *
 * bidi-js reads a string a code unit at a time and takes a surrogate for a
 * left-to-right letter, so Cypriot, Adlam and their neighbours were
 * left-to-right text, and an emoji, which is neutral, was strong. ntk hands
 * bidi-js the same stand-ins (its `embeddingLevels`), and what `<Html>`
 * resolves a paragraph's levels with has to agree with what the engine
 * orders, letter for letter. The text is as long as it was.
 */
export function bidiText(text: string): string {
  if (!HAS_ASTRAL.test(text)) return text;
  const { getBidiCharTypeName } = bidiJs();
  return text.replace(ASTRAL, (pair) => {
    const one = STAND_INS[getBidiCharTypeName(pair)];
    return one ? one + one : pair;
  });
}

/** A text's embedding levels, resolved over `bidiText`. */
export function embeddingLevelsOf(
  text: string,
  direction: 'ltr' | 'rtl',
): Uint8Array {
  return bidiJs().getEmbeddingLevels(bidiText(text), direction).levels;
}

/**
 * The order one line of a text is drawn in, from its left, an index of a code
 * unit each (UAX #9, L1 and L2): what reads from right to left turned round,
 * the white space at its end the paragraph's. Null where it is the order it
 * is written in.
 */
export function visualOrder(
  text: string,
  direction: 'ltr' | 'rtl',
): number[] | null {
  const levels = Uint8Array.from(embeddingLevelsOf(text, direction));
  const base = direction === 'rtl' ? 1 : 0;
  for (let i = levels.length - 1; i >= 0 && /\s/.test(text[i]); i -= 1) {
    levels[i] = base;
  }
  let top = 0;
  for (const level of levels) top = Math.max(top, level);
  if (!top) return null;
  const order = Array.from(levels, (_, i) => i);
  for (let level = top; level > 0; level -= 1) {
    for (let from = 0; from < order.length; from += 1) {
      if (levels[order[from]] < level) continue;
      let to = from;
      while (to < order.length && levels[order[to]] >= level) to += 1;
      for (let a = from, b = to - 1; a < b; a += 1, b -= 1) {
        [order[a], order[b]] = [order[b], order[a]];
      }
      from = to;
    }
  }
  return order;
}

/** The levels of a paragraph and the base one they are in, `auto` as its
 *  first strong letter says. */
export function paragraphLevels(
  text: string,
  direction: 'ltr' | 'rtl' | 'auto',
): { levels: Uint8Array; base: number } {
  const found = bidiJs().getEmbeddingLevels(
    bidiText(text),
    direction === 'auto' ? undefined : direction,
  );
  return { levels: found.levels, base: found.paragraphs[0]?.level ?? 0 };
}

type Direction = 'ltr' | 'rtl';

/** What a text's first strong letter makes of a direction, null for none. */
function firstStrong(text: string): Direction | null {
  const { getBidiCharTypeName } = bidiJs();
  for (const letter of text) {
    const type = getBidiCharTypeName(letter);
    if (type === 'L') return 'ltr';
    if (type === 'R' || type === 'AL') return 'rtl';
  }
  return null;
}

/** What says a direction of its own, which a walk of what holds it for a
 *  first strong letter passes over. */
const PASSED_OVER = new Set(['bdi', 'script', 'style', 'textarea']);

function saysDirection(el: Element): boolean {
  const dir = attr(el, 'dir')?.toLowerCase();
  return dir === 'ltr' || dir === 'rtl' || dir === 'auto';
}

/** The first strong letter in what an element holds (HTML's "contained text
 *  auto directionality"), in tree order, and what a slot was given for what
 *  it holds. A walk with a stack of its own: nothing bounds a document's
 *  depth, and a direction is asked of what the parser just gave it. */
function heldDirection(el: Element): Direction | null {
  const stack: AnyNode[] = [el];
  while (stack.length) {
    const node = stack.pop()!;
    if (node.type === 'text') {
      const found = firstStrong(node.data);
      if (found) return found;
      continue;
    }
    if (!isElement(node)) continue;
    // HTML's: an SVG `<style>` or `<script>` holds text like any element
    if (
      node !== el &&
      ((PASSED_OVER.has(tagOf(node)) &&
        namespaceOf(node) === 'http://www.w3.org/1999/xhtml') ||
        saysDirection(node))
    ) {
      continue;
    }
    // a slot in a shadow tree has its host's direction, whatever it is
    // given (HTML 3.2.6.4, "contained text auto directionality"), but for
    // one asked for its own `auto`, which reads what it was given
    if (node !== el && tagOf(node) === 'slot') {
      const host = hostOf(node);
      if (host) return directionOf(host);
    }
    const kids =
      tagOf(node) === 'slot' ? flatChildrenOf(node) : childrenOf(node);
    for (let i = kids.length - 1; i >= 0; i -= 1) stack.push(kids[i]);
  }
  return null;
}

/** The input types whose value says an `auto` direction (HTML 3.2.6.4,
 *  "auto-directionality form-associated elements"). */
const AUTO_INPUTS = new Set([
  'hidden',
  'text',
  'search',
  'tel',
  'url',
  'email',
  'password',
  'submit',
  'reset',
  'button',
]);

/** The host of the shadow tree a node is in, or null in a document. */
function hostOf(node: AnyNode): Element | null {
  let at: AnyNode | null = node;
  while (at?.parent) at = at.parent;
  return at instanceof ShadowRoot ? at.host : null;
}

/** What an element with `auto` takes: a field's text, or what it holds. With
 *  no strong letter, left to right, as Blink has it: a parent's right to
 *  left is not asked. */
function autoDirection(el: Element): Direction {
  const tag = tagOf(el);
  // the auto-directionality form-associated elements take it from their
  // value (HTML 3.2.6.4); any other input holds nothing, and is ltr
  const found =
    tag === 'textarea' || (tag === 'input' && AUTO_INPUTS.has(inputType(el)))
      ? firstStrong(controlValue(el, typedText))
      : tag === 'input'
        ? null
        : heldDirection(el);
  return found ?? 'ltr';
}

/** An element's directionality. A telephone number reads left to right
 *  whatever is around it. The top of a shadow tree takes its host's. */
export function directionOf(el: Element): Direction {
  let at: Element | null = el;
  while (at) {
    const dir = attr(at, 'dir')?.toLowerCase();
    if (dir === 'ltr' || dir === 'rtl') return dir;
    if (dir === 'auto' || tagOf(at) === 'bdi') return autoDirection(at);
    if (tagOf(at) === 'input' && inputType(at) === 'tel') return 'ltr';
    const parent: AnyNode | null = at.parent;
    at =
      parent instanceof ShadowRoot
        ? parent.host
        : parent && isElement(parent)
          ? parent
          : null;
  }
  return 'ltr';
}

/** The element a change to text at `node` can turn the direction of: the
 *  nearest around it that says one, where that is one read from its text. */
export function directionHolder(node: AnyNode): Element | null {
  for (let at: AnyNode | null = node; at && isElement(at); at = at.parent) {
    if (saysDirection(at) || tagOf(at) === 'bdi') {
      const dir = attr(at, 'dir')?.toLowerCase();
      return dir === 'ltr' || dir === 'rtl' ? null : at;
    }
  }
  return null;
}
