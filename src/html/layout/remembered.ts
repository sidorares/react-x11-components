/**
 * The last remembered size (CSS Sizing 4, 5.4): the content box an element
 * last came to while nothing contained its size, kept by the element for
 * `contain-intrinsic-size: auto` to read back once something does —
 * `content-visibility: auto` skipping it off screen, above all, which would
 * otherwise collapse a long page's off-screen sections to their
 * placeholder lengths and move the scroll bar at every one that comes in.
 *
 * It is logical, an inline and a block size, each kept apart, so a box that turns vertical
 * keeps it the other way round, and it is the element's, not a box's: it
 * outlives every build, a `display: none` and a change of display type.
 * Taken at the rendering update's resize step (`HtmlViewNode.rememberSizes`)
 * and dropped there, in an axis, for an element no longer connected, or one
 * with a box and no `auto` that way; dropped at once where a layout reads
 * it for a box whose style has no `auto` that way (`intrinsicContained` in
 * `block.ts`). It stands for the length only while `content-visibility`
 * skips the box's contents.
 */

import type { Element } from 'domhandler';

/** A remembered size: device pixels, as a layout's are. */
export interface RememberedSize {
  inline?: number;
  block?: number;
}

/** What each element remembers, read by layout. */
export const REMEMBERED = new WeakMap<Element, RememberedSize>();

/**
 * The elements with a remembered size, for the resize step to go over:
 * a set apart from `REMEMBERED`, which cannot be walked. An element that
 * leaves its document is taken out at the next step.
 */
export const REMEMBERING = new Set<Element>();

/** Whether a style has said `contain-intrinsic-size: auto` in this
 *  process: until one has, the resize step has nothing to take. */
export const INTRINSIC_AUTO = { seen: false };

/** Remembers `size` for `el`, in the axes it has, keeping the others. */
export function remember(el: Element, size: RememberedSize): void {
  const kept = REMEMBERED.get(el);
  REMEMBERED.set(el, {
    inline: size.inline ?? kept?.inline,
    block: size.block ?? kept?.block,
  });
  REMEMBERING.add(el);
}

/** Forgets what `el` remembered, in one axis or both. */
export function forget(el: Element, axis?: keyof RememberedSize): void {
  const kept = REMEMBERED.get(el);
  if (!kept) return;
  if (axis) {
    const left = { ...kept, [axis]: undefined };
    if (left.inline !== undefined || left.block !== undefined) {
      REMEMBERED.set(el, left);
      return;
    }
  }
  REMEMBERED.delete(el);
  REMEMBERING.delete(el);
}
