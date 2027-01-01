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
 * or one whose start is in the first half of the scrollport and nearer the
 * scroll than the one before it, as Chrome has it. A target in a scroll
 * container of its own is reached through that container, which is a
 * candidate in its place.
 *
 * Kept by element at module scope, as a scroll button's state is
 * (`scroll-buttons.ts`), since a cascade has no element view: the view
 * works it out after each layout and each scroll (`noteScrollMarkers`)
 * and tells a change as one of `-rx-scroll-marker`, an attribute nothing
 * has. The targets are told apart along the scroller's block axis first, and
 * then along its inline one.
 */

import type { Element } from 'domhandler';
import { compareDocumentPosition } from 'domutils';

import { verticalMode } from './css/style.js';
import { flatParentOf } from './dom.js';
import type { Box } from './layout/boxes.js';
import { isScroller, scrollStateOf } from './layout/scroll.js';
import { columnOf } from './scroll-marker-state.js';

export {
  scrollMarkerState,
  setScrollMarkerState,
  scrollMarkerPseudoState,
  setScrollMarkerPseudoState,
  scrollMarkerFocus,
  setScrollMarkerFocus,
  scrollMarkerGroupFocused,
  setScrollMarkerGroupFocus,
  setScrollPartPointed,
} from './scroll-marker-state.js';
export type { ScrollMarkerState } from './scroll-marker-state.js';

/** A link of a group, and the element it scrolls to. */
export interface ScrollMarker {
  marker: Element;
  target: Element;
}

/** What working a group's active marker out asks of the element view. */
export interface MarkerGeometry {
  /** An element's first box, or null for none. */
  boxOf(el: Element): Box | null;
  /** Where a box's border box is, an inline one's around its fragments. */
  placeOf(box: Box): { x: number; y: number; width: number; height: number };
  /** How far from the scrollport's start a box's start is where a scroll
   *  brings it into view: its `scroll-snap-align`, in the scroller's
   *  `scroll-padding` and with its `scroll-margin` (CSSOM View 7.1). */
  alignOf(
    scroller: Box | null,
    box: Box,
    axis: 'x' | 'y',
    port: number,
  ): number;
  /** A scroller's current scroll target (CSS Overflow 5, 3.1.6): the
   *  element the scroll that left it where it is brought into view. */
  aimOf(scroller: Box | null): Element | null;
  /** Which of a multicol container's columns an element in it starts in, of
   *  those given by their stand-ins, or null for none. */
  columnHolding(el: Element, columns: readonly Element[]): Element | null;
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
      at: (box) =>
        geometry.placeOf(box)[axis] -
        start +
        position -
        geometry.alignOf(scroller, box, axis, port),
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
    at: (box) =>
      geometry.placeOf(box)[axis] - geometry.alignOf(null, box, axis, port),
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
      i > 0 &&
      p < position + port / 2 &&
      p - position < position - sorted[i - 1]!;
    if (reached || near) selected = p;
  }
  if (selected === null) selected = sorted[0] ?? null;
  return items.filter((_, i) => positions[i] === selected);
}

/** Which of a scroller's items its current scroll target is, or is in: the
 *  innermost of those around it, or null where it is in none. */
function aimedAt<T extends { targets: { target: Element }[] }>(
  items: readonly T[],
  aim: Element | null,
  geometry: MarkerGeometry,
): T | null {
  const holding = (target: Element): T | null =>
    items.find((item) => item.targets.some((t) => t.target === target)) ?? null;
  for (let at: Element | null = aim; at; at = flatParentOf(at)) {
    const found = holding(at);
    if (found) return found;
    // or the column of a container around it that it is in
    const columns = items.flatMap((item) =>
      item.targets
        .map((t) => t.target)
        .filter((target) => columnOf(target)?.container === at),
    );
    const column = columns.length
      ? geometry.columnHolding(aim!, columns)
      : null;
    if (column) return holding(column);
  }
  // or the last one before it in the tree, whose section it is in (WPT's
  // targeted-scroll-marker-selection)
  if (!aim) return null;
  let before: T | null = null;
  let nearest: Element | null = null;
  for (const item of items) {
    for (const { target } of item.targets) {
      if (columnOf(target) || !precedes(target, aim)) continue;
      if (nearest && !precedes(nearest, target)) continue;
      nearest = target;
      before = item;
    }
  }
  return before;
}

/** Whether `a` comes before `b` in the tree, and holds none of it. */
function precedes(a: Element, b: Element): boolean {
  // domutils' PRECEDING without its CONTAINS
  return (compareDocumentPosition(a, b) & 10) === 2;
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
    const aimed = aimedAt(items, geometry.aimOf(scroller), geometry);
    if (aimed) chosen = [aimed];
    // the scroller's block axis first (WPT's scroll-marker-selection-in-2d)
    for (const axis of scroller && verticalMode(scroller.style.writingMode)
      ? (['x', 'y'] as const)
      : (['y', 'x'] as const)) {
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
