// Where each scroll marker of a group is, and which has the focus
// (`scroll-target-group.ts`), kept by element at module scope: a module of
// its own, with nothing of layout in it, so that the cascade and the script
// host, which a worker's thread loads, read it without loading layout and
// paint.

import { Element } from 'domhandler';

/** A multicol container's columns, each an element of its own, by index. */
const COLUMNS = new WeakMap<Element, Element[]>();
const IS_COLUMN = new WeakSet<Element>();

/**
 * What stands in for a column of a multicol container where a scroll marker
 * goes by element (CSS Overflow 5, 5.1): a `::column::scroll-marker`'s
 * state, its place in its group and what a press scrolls to are its
 * column's, which is no element. In no list of children, its `parent` is
 * the container, and nothing of a page's ever sees one.
 */
export function columnElement(container: Element, index: number): Element {
  let of = COLUMNS.get(container);
  if (!of) COLUMNS.set(container, (of = []));
  let el = of[index];
  if (!el) {
    el = of[index] = new Element('-rx-column', {});
    IS_COLUMN.add(el);
  }
  el.parent = container;
  return el;
}

/** The container and the index of a column's stand-in, or null for any
 *  other element. */
export function columnOf(
  el: Element,
): { container: Element; index: number } | null {
  if (!IS_COLUMN.has(el)) return null;
  const container = el.parent as Element;
  return { container, index: COLUMNS.get(container)!.indexOf(el) };
}

/** The element a marker's rules are matched against: a column's container. */
export function markerSubject(el: Element): Element {
  return IS_COLUMN.has(el) ? (el.parent as Element) : el;
}

/** The column a `::column::scroll-marker` is being styled for, whose state
 *  its rules read where they ask the container (`stylingColumn`). */
let styled: Element | null = null;

export function stylingColumn<T>(column: Element | null, style: () => T): T {
  const was = styled;
  styled = column;
  try {
    return style();
  } finally {
    styled = was;
  }
}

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
  return PSEUDO_STATES.get(styled ?? el) ?? null;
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
  return MARKER_FOCUS.get(styled ?? el) ?? null;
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
  const of = part === 'scroll-marker' ? (styled ?? el) : el;
  return POINTED.get(of)?.has(`${state} ${part}`) ?? false;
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
