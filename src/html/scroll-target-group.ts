/**
 * Scroll marker groups made of links (CSS Overflow 5, 3.1.2): an element
 * whose `scroll-target-group` is `auto` holds the links in it to elements
 * of the document, and the one whose target is scrolled to is active —
 * `:target-current` — with those before it `:target-before` and those
 * after it `:target-after` (3.1.7). A table of contents that lights the
 * section in view, with no script.
 *
 * Which marker is active is the spec's example algorithm (3.1.8), which
 * Chrome follows: the targets' nearest common scroll container, each
 * target's position the scroll that brings it to the scrollport's start,
 * the positions nothing can scroll to spread into the first and last
 * eighth of the scrollport, and the last target at or before the scroll,
 * or one whose start is in the first half of the scrollport where the one
 * before it is more than half a scrollport behind. A target in a scroll
 * container of its own is reached through that container, which is a
 * candidate in its place.
 *
 * Kept by element at module scope, as a scroll button's state is
 * (`scroll-buttons.ts`), since a cascade has no element view: the view
 * works it out after each layout and each scroll (`noteScrollMarkers`)
 * and tells a change as one of `-rx-scroll-marker`, an attribute nothing
 * has. Only the block axis down the page and the inline axis across it
 * are read, as the page has them: a group in a vertical writing mode is
 * read as a horizontal one.
 */

import type { Element } from 'domhandler';

import type { Box } from './layout/boxes.js';
import { isScroller, scrollStateOf } from './layout/scroll.js';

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

/** A link of a group, and the element it scrolls to. */
export interface ScrollMarker {
  marker: Element;
  target: Element;
}

/** What working a group's active marker out asks of the element view. */
export interface MarkerGeometry {
  /** An element's first box, or null for none. */
  boxOf(el: Element): Box | null;
  /** The viewport, in the document's device pixels, and how far the
   *  document reaches: the scroller of targets in no scroll container. */
  viewport: { x: number; y: number; width: number; height: number } | null;
  documentWidth: number;
  documentHeight: number;
}

/**
 * The groups of a tree: each element whose box says `scroll-target-group:
 * auto`, in the order of the tree.
 */
export function scrollTargetGroups(root: Box): Element[] {
  const out: Element[] = [];
  const seen = new Set<Element>();
  const walk = (box: Box): void => {
    const el = box.el;
    if (
      el &&
      !box.pseudo &&
      !seen.has(el) &&
      box.style.passive['scroll-target-group'] === 'auto'
    ) {
      seen.add(el);
      out.push(el);
    }
    for (const child of box.children) walk(child);
  };
  walk(root);
  return out;
}

/**
 * The scroll markers of a group, in the order of the tree: each `<a>` in
 * it whose nearest group is this one and whose `href` names an element of
 * the document (`targetOf`). A group in it holds its own.
 */
export function scrollMarkersOf(
  group: Element,
  isGroup: (el: Element) => boolean,
  targetOf: (link: Element) => Element | null,
): ScrollMarker[] {
  const out: ScrollMarker[] = [];
  const walk = (at: Element): void => {
    for (const child of at.children) {
      if (!('attribs' in child)) continue;
      const el = child as Element;
      if (isGroup(el)) continue;
      if (el.name.toLowerCase() === 'a' && el.attribs.href !== undefined) {
        const target = targetOf(el);
        if (target) out.push({ marker: el, target });
      }
      walk(el);
    }
  };
  walk(group);
  return out;
}

/** A scroller: a scroll container's box, or the viewport (null). */
type Scroller = Box | null;

/** The scrollers from the viewport down to a box's nearest, outermost
 *  first: the viewport (null) always first. */
function scrollersAround(box: Box): Scroller[] {
  const out: Scroller[] = [];
  for (let at = box.parent; at; at = at.parent) {
    if (isScroller(at)) out.push(at);
  }
  out.push(null);
  return out.reverse();
}

/** A scroller's scroll, its scrollport and how far it scrolls on an axis,
 *  and where a box's start is as a scroll of it: the scroll that brings
 *  the box's border box to the scrollport's start. */
interface Axis {
  position: number;
  port: number;
  range: number;
  at(box: Box): number;
}

function axisOf(
  scroller: Scroller,
  axis: 'x' | 'y',
  geometry: MarkerGeometry,
): Axis | null {
  if (scroller) {
    const state = scrollStateOf(scroller);
    const start =
      axis === 'y'
        ? scroller.y + scroller.borderTop
        : scroller.x + scroller.borderLeft;
    const position = axis === 'y' ? state.y : state.x;
    const port = axis === 'y' ? state.clientHeight : state.clientWidth;
    const size = axis === 'y' ? state.height : state.width;
    return {
      position,
      port,
      range: Math.max(0, size - port),
      at: (box) => (axis === 'y' ? box.y : box.x) - start + position,
    };
  }
  const view = geometry.viewport;
  if (!view) return null;
  const position = axis === 'y' ? view.y : view.x;
  const port = axis === 'y' ? view.height : view.width;
  const size = axis === 'y' ? geometry.documentHeight : geometry.documentWidth;
  return {
    position,
    port,
    range: Math.max(0, size - port),
    at: (box) => (axis === 'y' ? box.y : box.x),
  };
}

/**
 * The candidate a scroller has active on an axis, of those given with
 * their boxes (3.1.8, step 3.4): every candidate whose position is the
 * one selected, in the order given.
 */
function selectOnAxis<T>(
  items: { item: T; box: Box }[],
  axis: Axis,
): { item: T; box: Box }[] {
  const { position, port, range } = axis;
  const positions = items.map(({ box }) => axis.at(box));
  if (range > 0) {
    // the positions the scroll cannot reach, spread through the first and
    // last of what it can
    const distribute = Math.min(port / 8, range / 2);
    const before = positions.filter((p) => p < distribute);
    if (before.length) {
      const min = Math.min(...before);
      for (let i = 0; i < positions.length; i++) {
        const p = positions[i]!;
        if (p < distribute) {
          positions[i] =
            distribute === min
              ? 0
              : ((p - min) / (distribute - min)) * distribute;
        }
      }
    }
    const from = range - distribute;
    const after = positions.filter((p) => p > from);
    if (after.length) {
      const max = Math.max(...after);
      for (let i = 0; i < positions.length; i++) {
        const p = positions[i]!;
        if (p > from) {
          positions[i] =
            max === from
              ? range
              : ((p - from) / (max - from)) * distribute + from;
        }
      }
    }
  }
  const sorted = [...new Set(positions)].sort((a, b) => a - b);
  let selected: number | null = null;
  for (let i = 0; i < sorted.length; i++) {
    const p = sorted[i]!;
    const reached = p <= position;
    const near =
      i > 0 && sorted[i - 1]! < position - port / 2 && p < position + port / 2;
    if (reached || near) selected = p;
  }
  if (selected === null) selected = sorted[0] ?? null;
  return items.filter((_, i) => positions[i] === selected);
}

/**
 * The active marker of a group, or null where none of its targets has a
 * box. `markers` are in the order of the tree.
 */
export function activeScrollMarker(
  markers: readonly ScrollMarker[],
  geometry: MarkerGeometry,
): Element | null {
  const boxed: { marker: Element; target: Element; box: Box }[] = [];
  for (const m of markers) {
    const box = geometry.boxOf(m.target);
    if (box) boxed.push({ ...m, box });
  }
  if (!boxed.length) return null;
  // the targets' nearest common scroll container: the deepest scroller
  // every chain from the viewport down passes through
  const chains = boxed.map(({ box }) => scrollersAround(box));
  let depth = 0;
  for (;;) {
    const next = chains[0]![depth + 1];
    if (next === undefined) break;
    if (!chains.every((chain) => chain[depth + 1] === next)) break;
    depth += 1;
  }
  let scroller: Scroller = chains[0]![depth]!;
  let targets = boxed;
  for (;;) {
    // what this scroller scrolls of the targets: those whose nearest
    // scroller it is, and the scrollers in it that hold the rest, each
    // in the place of its first target
    const items: { item: Box | null; box: Box; targets: typeof boxed }[] = [];
    const inner = new Map<Box, (typeof items)[number]>();
    for (const t of targets) {
      const chain = scrollersAround(t.box);
      const at = chain.indexOf(scroller);
      const below = chain[at + 1];
      if (!below) {
        items.push({ item: null, box: t.box, targets: [t] });
        continue;
      }
      const held = inner.get(below);
      if (held) held.targets.push(t);
      else {
        const entry = { item: below, box: below, targets: [t] };
        inner.set(below, entry);
        items.push(entry);
      }
    }
    let chosen = items;
    for (const axis of ['y', 'x'] as const) {
      if (chosen.length < 2) break;
      const read = axisOf(scroller, axis, geometry);
      if (!read) break;
      const picked = selectOnAxis(
        chosen.map((c) => ({ item: c, box: c.box })),
        read,
      );
      chosen = picked.map((p) => p.item);
    }
    const first = chosen[0]!;
    if (first.item === null || first.targets.length === 0) {
      return first.targets[0]?.marker ?? null;
    }
    // a scroller in this one: its targets, from its own scroll
    scroller = first.item;
    targets = first.targets;
    if (targets.length === 1) return targets[0]!.marker;
  }
}
