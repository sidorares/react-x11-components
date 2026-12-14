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

/** Where a marker stands among its scroller's children, and in its group. */
export interface MarkerPlace {
  /** The element whose `::scroll-marker` this is. */
  origin: Element;
  /** The scroll container its group is of. */
  scroller: Element;
  /** Whether its group is placed after the scroller. */
  after: boolean;
  /** Its place in the group's order. */
  index: number;
  /** Whether the group is in `tabs` mode. */
  tabs: boolean;
}

const STAND_INS = new WeakMap<Element, Element>();
const PLACES = new WeakMap<Element, MarkerPlace>();

/** The stand-in for an element's `::scroll-marker`, made once, placed as
 *  `place` says. */
export function markerStandIn(place: MarkerPlace): Element {
  let el = STAND_INS.get(place.origin);
  if (!el) {
    el = new Element('-rx-scroll-marker', {});
    STAND_INS.set(place.origin, el);
  }
  el.parent = place.scroller;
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
