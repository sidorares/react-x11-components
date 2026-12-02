/**
 * CSS's scroll-spy (CSS Overflow 5, 3.1): an element whose
 * `scroll-target-group` is `auto` is a scroll marker group container, each
 * `<a>` in it whose link names an element of its own document — and for
 * which it is the nearest such container — is a scroll marker, and the
 * element its fragment indicates is that marker's scroll target. One marker
 * of a group is active at a time, and matches `:target-current` (3.1.7):
 * the one whose target its scroll container is scrolled to (3.1.8).
 *
 * The view works out which after each layout and each scroll
 * (`HtmlViewNode._noteScrollMarkers`) and tells a change as one of
 * `-rx-target-current`, an attribute nothing has, so a scroll restyles the
 * two links that changed in place and lays nothing out. What is active is
 * kept by element at module scope, as a `::scroll-button()`'s state is
 * (`scroll-buttons.ts`), since a cascade has no view. This module is that
 * state and the arithmetic of choosing, which reads no box.
 */

import type { Element } from 'domhandler';

/** The markers that are active, which `:target-current` matches. */
const CURRENT = new WeakSet<Element>();

/** Whether any style in the process has taken `scroll-target-group: auto`:
 *  until one has, no document has a group to look for, and a layout or a
 *  scroll asks nothing more. */
let seen = false;

/** A style took `scroll-target-group: auto` (`applyDeclaration`). */
export function noteScrollTargetGroup(): void {
  seen = true;
}

/** Whether a document may have a scroll marker group to look for. */
export function scrollTargetGroupsSeen(): boolean {
  return seen;
}

/** Whether `:target-current` matches an element: an active scroll marker. */
export function isTargetCurrent(el: Element): boolean {
  return CURRENT.has(el);
}

/** Make a marker active or not; whether that changed what it matches. */
export function setTargetCurrent(el: Element, current: boolean): boolean {
  if (CURRENT.has(el) === current) return false;
  if (current) CURRENT.add(el);
  else CURRENT.delete(el);
  return true;
}

/** What a scroll container chooses among — a target, or a scroll container
 *  in it that holds targets — with the scroll offset on each axis that
 *  brings it into view, lined up as its `scroll-snap-align` says, and its
 *  start where it says none. */
export interface MarkerCandidate<T> {
  item: T;
  x: number;
  y: number;
}

/** Where a scroll container is scrolled to on each axis, how far it can
 *  scroll on each, the size of its scrollport, and which axis is its block
 *  axis, which chooses first. */
export interface MarkerScroller {
  x: number;
  y: number;
  rangeX: number;
  rangeY: number;
  width: number;
  height: number;
  block: 'x' | 'y';
}

/**
 * The candidate a scroll container is scrolled to (CSS Overflow 5, 3.1.8,
 * as Chromium chooses it, whose tests are what holds a browser to it): the
 * candidates its block axis chooses, and where that leaves more than one,
 * the first of those its inline axis chooses. Null for none. The candidates
 * come in tree order, which an exact tie goes by.
 */
export function chooseCandidate<T>(
  candidates: readonly MarkerCandidate<T>[],
  scroller: MarkerScroller,
): T | null {
  if (!candidates.length) return null;
  const on = (
    axis: 'x' | 'y',
    from: readonly MarkerCandidate<T>[],
  ): MarkerCandidate<T>[] =>
    chooseOnAxis(
      from.map((c) => ({ item: c, at: c[axis] })),
      scroller[axis],
      axis === 'x' ? scroller.rangeX : scroller.rangeY,
      axis === 'x' ? scroller.width : scroller.height,
    ).map((chosen) => chosen.item);
  const block = on(scroller.block, candidates);
  if (block.length === 1) return block[0].item;
  const inline = on(scroller.block === 'y' ? 'x' : 'y', block);
  return inline.length ? inline[0].item : null;
}

/**
 * The candidates one axis of a scroll container chooses, by the scroll
 * offset on it that brings each into view (`at`), where it is scrolled to
 * (`scrolled`), how far it can scroll (`range`) and its scrollport's size
 * (`port`) — every one where it cannot scroll on the axis, which leaves the
 * choice to the other:
 *
 * - Those within an eighth of a scrollport of either end of the range, or
 *   half the range where that is less, are spread over that much of it,
 *   the least at its start and the greatest at its end: a target the
 *   container cannot be scrolled to, near its end, is chosen as it is
 *   scrolled there.
 * - The greatest at or before where it is scrolled to is chosen, the least
 *   where none is — unless the least past it, within half a scrollport, is
 *   strictly nearer, which takes a target lined up a fraction of a pixel
 *   past the scroll, and one that has come well into view below a section
 *   scrolled mostly away.
 *
 * Every candidate at the offset chosen is chosen, in the order given.
 */
export function chooseOnAxis<T>(
  places: readonly { item: T; at: number }[],
  scrolled: number,
  range: number,
  port: number,
): { item: T; at: number }[] {
  if (!(range > 0) || places.length < 2) return places.slice();
  const reserve = Math.min(port / 8, range / 2);
  const end = range - reserve;
  let low = Infinity;
  let high = -Infinity;
  for (const { at } of places) {
    if (at < low) low = at;
    if (at > high) high = at;
  }
  const spread = places.map(({ item, at }) => {
    let to = at;
    if (at < reserve) to = ((at - low) / (reserve - low)) * reserve;
    else if (at > end) to = ((at - end) / (high - end)) * reserve + end;
    return { item, at: to };
  });
  // in order of where each is, and of the order given where two are at one
  const order = spread
    .map((_, i) => i)
    .sort((a, b) => {
      const d = spread[a].at - spread[b].at;
      return d || a - b;
    });
  let before = spread[order[0]].at;
  let after: number | null = null;
  for (const i of order) {
    const at = spread[i].at;
    if (at <= scrolled) before = at;
    else if (after === null && at < scrolled + port / 2) after = at;
  }
  const pick =
    after !== null && after - scrolled < scrolled - before ? after : before;
  return order.filter((i) => spread[i].at === pick).map((i) => places[i]);
}
