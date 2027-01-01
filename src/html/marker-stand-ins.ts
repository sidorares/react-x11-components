/**
 * What stands in for a `::scroll-marker` where the focus goes by element
 * (CSS Overflow 5, 3.1.4 and 7): a marker is a pseudo-element, and the
 * stops, Tab's order and the focus are all of elements. So each marker has
 * an element of its own, in no document's children, whose `parent` is the
 * scroll container its group is of: what walks up from it — the flat tree,
 * `:focus-within`, the scope Tab is in — finds the scroller, as the spec
 * has the scroller and all around it `:focus-within` while a marker has
 * the focus. Where it stands among the scroller's children is said here
 * (`markerPlace`), since no list of children holds it: before all of them
 * for a group placed `before`, and after all of them for one placed
 * `after`, which is the focus navigation order of 7.3.
 *
 * Nothing of a page's ever sees one: the page hears the scroller for it,
 * which is the active element while a marker has the focus (7.1).
 */

import { Element } from 'domhandler';

/** Where a scroll control stands among its scroller's children: a
 *  `::scroll-marker` in its group, or a `::scroll-button()`. */
export interface MarkerPlace {
  /** A marker's, or a button's. */
  kind: 'marker' | 'button';
  /** The element whose `::scroll-marker` this is; a button's scroller. */
  origin: Element;
  /** The scroll container its group is of, or its button scrolls. */
  scroller: Element;
  /** Whether a marker's group is placed after the scroller. */
  after: boolean;
  /** Its place in the group's order, or among the buttons. */
  index: number;
  /** Whether a marker's group is in `tabs` mode. */
  tabs: boolean;
  /** A button's logical direction. */
  direction?: string;
  /**
   * The element a marker stands just before, where it is the active marker
   * of a group in `tabs` mode: its own, the focus navigation scope it owns
   * (CSS Overflow 5, 3.1.4), so that Tab goes from it into its slide.
   */
  beside?: Element | null;
}

const STAND_INS = new WeakMap<Element, Element>();
const BUTTON_STAND_INS = new WeakMap<Element, Map<string, Element>>();
const PLACES = new WeakMap<Element, MarkerPlace>();

/** The stand-in for a scroll control, made once, placed as `place` says. */
export function markerStandIn(place: MarkerPlace): Element {
  let el: Element | undefined;
  if (place.kind === 'button') {
    let of = BUTTON_STAND_INS.get(place.scroller);
    if (!of) BUTTON_STAND_INS.set(place.scroller, (of = new Map()));
    el = of.get(place.direction!);
    if (!el) {
      el = new Element('-rx-scroll-button', {});
      of.set(place.direction!, el);
    }
  } else {
    el = STAND_INS.get(place.origin);
    if (!el) {
      el = new Element('-rx-scroll-marker', {});
      STAND_INS.set(place.origin, el);
    }
  }
  el.parent = place.beside?.parent ?? place.scroller;
  PLACES.set(el, place);
  return el;
}

/** Where a stand-in stands, or null for any other element. */
export function markerPlace(el: unknown): MarkerPlace | null {
  return PLACES.get(el as Element) ?? null;
}

/** The stand-in made for an element's `::scroll-marker`, or null. */
export function standInOf(origin: Element): Element | null {
  return STAND_INS.get(origin) ?? null;
}

/** The stand-in made for a scroller's `::scroll-button()`, or null. */
export function buttonStandIn(
  scroller: Element,
  direction: string,
): Element | null {
  return BUTTON_STAND_INS.get(scroller)?.get(direction) ?? null;
}

/** Whether a stand-in comes before its scroller itself, which is around
 *  it: a button, and a marker of a group placed before it (7.3). */
export function aheadOfScroller(place: MarkerPlace): boolean {
  return !place.beside && (place.kind === 'button' || !place.after);
}

/** Where a stand-in stands among the children of what it is in, which
 *  `siblings` are: before them all, after them all, or just before the
 *  element it stands beside. */
export function standInIndex(
  place: MarkerPlace,
  siblings: readonly unknown[],
): number {
  if (place.beside) return siblings.indexOf(place.beside) - 0.5;
  if (place.kind === 'button') return place.index - 1e9;
  return place.after ? siblings.length + place.index : place.index - 2e9;
}
