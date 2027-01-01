// Where each scroll marker of a group is, and which has the focus
// (`scroll-target-group.ts`), kept by element at module scope: a module of
// its own, with nothing of layout in it, so that the cascade and the script
// host, which a worker's thread loads, read it without loading layout and
// paint.

import type { Element } from 'domhandler';

/** Where a scroll marker is in its group: the active one, or before or
 *  after it in the group's order. */
export type ScrollMarkerState = 'current' | 'before' | 'after';

const STATES = new WeakMap<Element, ScrollMarkerState>();

/** What `:target-current`, `:target-before` and `:target-after` read. */
export function scrollMarkerState(el: Element): ScrollMarkerState | null {
  return STATES.get(el) ?? null;
}

/** Set a marker's state; whether that changed anything. */
export function setScrollMarkerState(
  el: Element,
  state: ScrollMarkerState | null,
): boolean {
  if ((STATES.get(el) ?? null) === state) return false;
  if (state) STATES.set(el, state);
  else STATES.delete(el);
  return true;
}

/** Each `::scroll-marker`'s state, by its element: apart from the
 *  element's own, since an `<a>` in a carousel's item can be a link marker
 *  of a group and the item's marker both. */
const PSEUDO_STATES = new WeakMap<Element, ScrollMarkerState>();

/** What `::scroll-marker:target-current` and its kin read. */
export function scrollMarkerPseudoState(el: Element): ScrollMarkerState | null {
  return PSEUDO_STATES.get(el) ?? null;
}

/** Set a `::scroll-marker`'s state; whether that changed anything. */
export function setScrollMarkerPseudoState(
  el: Element,
  state: ScrollMarkerState | null,
): boolean {
  if ((PSEUDO_STATES.get(el) ?? null) === state) return false;
  if (state) PSEUDO_STATES.set(el, state);
  else PSEUDO_STATES.delete(el);
  return true;
}

/** The element whose `::scroll-marker` has the focus, by element: whether
 *  the focus shows, `:focus-visible` (CSS Overflow 5, 7.2). */
const MARKER_FOCUS = new WeakMap<Element, boolean>();

/** What `::scroll-marker:focus` reads: null where the marker has no
 *  focus, and else whether it shows. */
export function scrollMarkerFocus(el: Element): boolean | null {
  return MARKER_FOCUS.get(el) ?? null;
}

/** Give an element's `::scroll-marker` the focus, or take it; whether that
 *  changed anything. */
export function setScrollMarkerFocus(
  el: Element,
  visible: boolean | null,
): boolean {
  if ((MARKER_FOCUS.get(el) ?? null) === visible) return false;
  if (visible === null) MARKER_FOCUS.delete(el);
  else MARKER_FOCUS.set(el, visible);
  return true;
}

/** The scroll containers one of whose `::scroll-marker`s has the focus,
 *  whose `::scroll-marker-group` is `:focus-within` (CSS Overflow 5, 7.2). */
const GROUP_FOCUS = new WeakSet<Element>();

/** What `::scroll-marker-group:focus-within` reads, of its scroller. */
export function scrollMarkerGroupFocused(el: Element): boolean {
  return GROUP_FOCUS.has(el);
}

/** Say whether one of a scroller's markers has the focus; whether that
 *  changed anything. */
export function setScrollMarkerGroupFocus(el: Element, on: boolean): boolean {
  if (GROUP_FOCUS.has(el) === on) return false;
  if (on) GROUP_FOCUS.add(el);
  else GROUP_FOCUS.delete(el);
  return true;
}

/** The scroll controls the pointer is over and those it holds pressed, by
 *  element: a `::scroll-marker`, its `::scroll-marker-group`, and a
 *  `::scroll-button()` as `scroll-button <direction>`. */
const POINTED = new WeakMap<Element, Set<string>>();

/** What `:hover` and `:active` after one of them read. */
export function scrollPartPointed(
  el: Element,
  part: string,
  state: 'hover' | 'active',
): boolean {
  return POINTED.get(el)?.has(`${state} ${part}`) ?? false;
}

/** Say whether the pointer is over a scroll control, or holds it. */
export function setScrollPartPointed(
  el: Element,
  part: string,
  state: 'hover' | 'active',
  on: boolean,
): void {
  let of = POINTED.get(el);
  if (!of) POINTED.set(el, (of = new Set()));
  if (on) of.add(`${state} ${part}`);
  else of.delete(`${state} ${part}`);
}
