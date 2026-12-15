// `frame-sizing` (CSS Sizing 4, 5.3): an `<iframe>` whose document opted in
// with `<meta name=responsive-embedded-sizing>` before its `<body>` has an
// internal layout intrinsic size, the width and height of that document's
// scrolling area, set at its first layout after its parse ends, again at its
// `load`, and at its window's `requestResize()`; and `frame-sizing` takes
// one dimension of the frame's natural size from it, the other HTML's 300 by
// 150.
//
// Two views meet here: the one drawing the frame's document, which knows the
// size (`setFrameContentSize`), and the one drawing the page around the
// frame, which lays its box out (`frameSizingIntrinsic`) and is told when it
// moves (`watchFrameSizes`). They share no node, so they share this, keyed
// by the frame element and its document.

import type { Document, Element } from './dom.js';
import type { ComputedStyle } from './css/style.js';
import { verticalMode } from './css/style.js';

/** The internal layout intrinsic size of each `<iframe>` that has one, in
 *  CSS pixels. */
const SIZES = new WeakMap<Element, { width: number; height: number }>();

/** The view laying out each document, told an `<iframe>` in it has another
 *  internal layout intrinsic size. */
const WATCHERS = new WeakMap<Document, (frame: Element) => void>();

/** The document an element is in, the top of its tree. */
function documentOf(el: Element): Document | null {
  let at: { parent: unknown; type?: string } = el;
  while (at.parent) at = at.parent as typeof at;
  return at.type === 'root' ? (at as unknown as Document) : null;
}

/** Have `told` hear of each `<iframe>` in `doc` whose size moves. */
export function watchFrameSizes(
  doc: Document,
  told: (frame: Element) => void,
): void {
  WATCHERS.set(doc, told);
}

/**
 * Set an `<iframe>`'s internal layout intrinsic size, or forget it (null):
 * the document it shows has said what size it is, or a new one that did not
 * opt in replaced it. The view laying the frame out is told where it moved.
 */
export function setFrameContentSize(
  frame: Element,
  size: { width: number; height: number } | null,
): void {
  const was = SIZES.get(frame);
  if (size === null) {
    if (!was) return;
    SIZES.delete(frame);
  } else {
    if (was && was.width === size.width && was.height === size.height) {
      return;
    }
    SIZES.set(frame, size);
  }
  const doc = documentOf(frame);
  if (doc) WATCHERS.get(doc)?.(frame);
}

/** Whether a document opted in to give its frame its size: a
 *  `<meta name=responsive-embedded-sizing>` in its `<head>`, which is where
 *  the parser leaves one met before the `<body>` opened. */
export function respondsToEmbedding(doc: Document): boolean {
  for (const top of doc.children) {
    if (top.type !== 'tag' || (top as Element).name !== 'html') continue;
    for (const part of (top as Element).children) {
      if (part.type !== 'tag' || (part as Element).name !== 'head') continue;
      for (const el of (part as Element).children) {
        if (
          el.type === 'tag' &&
          (el as Element).name === 'meta' &&
          ((el as Element).attribs.name ?? '').toLowerCase() ===
            'responsive-embedded-sizing'
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * An `<iframe>`'s natural size in device pixels: HTML's 300 by 150, with the
 * dimension `frame-sizing` names taken from its document's size where it
 * has one, a logical one by the frame's own writing mode.
 */
export function frameSizingIntrinsic(
  frame: Element,
  style: ComputedStyle,
  scale: number,
): { width: number; height: number } {
  let width = 300;
  let height = 150;
  const sizing = style.passive['frame-sizing'];
  const own = sizing && sizing !== 'auto' ? SIZES.get(frame) : undefined;
  if (own) {
    const vertical = verticalMode(style.writingMode);
    const takes =
      sizing === 'content-width'
        ? 'width'
        : sizing === 'content-height'
          ? 'height'
          : (sizing === 'content-block-size') !== vertical
            ? 'height'
            : 'width';
    if (takes === 'width') width = own.width;
    else height = own.height;
  }
  return { width: width * scale, height: height * scale };
}
