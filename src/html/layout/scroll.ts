// Scroll containers inside a document: a box whose `overflow` is other than
// `visible` and `clip` scrolls what it holds (CSS Overflow 3, 3).
//
// A scroll moves the content and nothing else, so it is done the way
// `position: relative` is: after layout, the boxes and lines a scroll
// container holds are moved by its offset (`applyScrollOffsets`), and its
// clip cuts them, which it did already. Everything that reads a box — paint
// and its culling, the hit test, the selection, `elementRect`, the controls,
// frames and players mounted beside the document — finds it where it is
// drawn, with no notion of a scroll in any of them. What the offsets are is
// the element's, kept by the element across builds and layouts
// (`HtmlViewNode`), and each layout moves the boxes it made by them again.
//
// What a scroll container moves is what it is the scroll container of: its
// lines, its in-flow boxes and the out-of-flow boxes whose containing block
// it holds. A box positioned against something outside it stays, as it is
// not clipped by it either (CSS 2.1 11.1.1): a fixed header inside a
// scrolling `main` stays where it is.
import type { Element } from 'domhandler';
import type { ComputedStyle } from '../css/style.js';
import type { Len } from '../css/values.js';

import {
  CONTAIN_LAYOUT,
  CONTAIN_PAINT,
  scrolls,
  scrollsAlong,
} from '../css/style.js';
import {
  COLLAPSED_END,
  collapsesThrough,
  contained,
  placedMatrix,
  relativeOffset,
  translationOf,
} from './block.js';
import {
  CLAMPED,
  CLAMP_ESCAPES,
  clampCutAround,
  COLLAPSED_CELLS,
  COLUMN_BOXES,
  COLUMN_PIECES,
  END_TRIMMED,
  GRID_TRACKS,
  PICKER_SCROLLS,
  pseudoScrollElement,
  pseudoScrolls,
  SCOPE_TREES,
  clampBox,
  unclampBox,
} from './boxes.js';
import { drawnThrough, mapRect, transformed } from '../css/transform.js';
import {
  FRAMES,
  FRAME_ROOTS,
  ROWS_MIRRORED,
  frameModeOf,
  frameTurn,
  frameOf,
  framed,
  marginsPutBack,
  onPage,
  pageRectOf,
  quarterTurnsOf,
  turnsUp,
} from './writing.js';
import type { Box, BoxTree, LineBox } from './boxes.js';
import { GUTTERS, NO_GUTTER, gutters } from './gutters.js';
import type { Gutter } from './gutters.js';
import { lanesAreRows } from './css-grid.js';
import { hungReach, uncutLine } from './inline.js';
import { legendPlacedIn } from './fieldset.js';
import { clipsOverflow, containingBlockOf, hasRect, holds } from '../paint.js';

/** Where a scroll container is scrolled to, in CSS pixels from the start
 *  of its content. */
export interface ScrollOffset {
  x: number;
  y: number;
}

/** What a scroll container reads back: where it is scrolled to, how far it
 *  can be, and its scrollport, as `scrollTop`, `scrollHeight` and
 *  `clientHeight` answer — CSS pixels. */
export interface ScrollState {
  /** Where it is scrolled to, from the left and the top of its scrollable
   *  overflow: 0 to how far it can be. Its content is moved by this less
   *  `originX` and `originY`. */
  x: number;
  y: number;
  /** Where its scroll origin is (CSS Overflow 3, 2.3), on the same scale:
   *  0 where it is at the left or the top, and how far it can be scrolled
   *  where it is at the right or the bottom — an `rtl` box's, a
   *  `vertical-rl` one's, a reversed flex box's — whose scrollable
   *  overflow is what spills past its left or its top. What it is
   *  scrolled to before anything scrolls it, and what `scrollLeft` and
   *  `scrollTop` count from, which are negative from such an origin. */
  originX: number;
  originY: number;
  /** The scrollable overflow's size (`scrollWidth`, `scrollHeight`): at
   *  least the scrollport's. */
  width: number;
  height: number;
  /** The padding box, which is the scrollport: no room is taken for a
   *  scroll bar, which is drawn over the content where it is drawn at all,
   *  as an overlay scroll bar is. */
  clientWidth: number;
  clientHeight: number;
  /** The border's width at its top and its left (`clientTop`). */
  clientTop: number;
  clientLeft: number;
  /** The axis it was written to `clip` on, beside one that scrolls: a
   *  single-axis scroll container (CSS Overflow 4, 3.1), which no scroll
   *  moves on that axis (`maxScroll`), though its content reaches past it. */
  clipped?: 'x' | 'y';
}

/** A scroll container's scroll as a page reads it (`scrollLeft`,
 *  `scrollWidth` and their kin), in CSS pixels: `x` and `y` from its scroll
 *  origin, negative from one at its right or its bottom. */
export type ElementScroll = Omit<ScrollState, 'originX' | 'originY'>;

/** How a box and what it holds are moved: `translate` in `block.ts`, with
 *  the boxes `stays` names left where they are, and what they hold. */
export type MoveBox = (
  box: Box,
  dx: number,
  dy: number,
  stays?: (box: Box) => boolean,
) => void;

/** The offsets a tree's layout moves its scroll containers by, by their
 *  elements, in CSS pixels, and the scale the tree is laid out at: the
 *  node's, handed over before each layout. */
const OFFSETS = new WeakMap<
  BoxTree,
  { offsets: ReadonlyMap<Element, ScrollOffset>; scale: number }
>();

/** How far each sticky box was moved from where the flow has it, by
 *  `applyRelativeOffsets` and since by `restick` (`block.ts`): a new place
 *  for it is that far less from where it is, and how far a scroll
 *  container reaches is measured where the flow has it, as a browser's
 *  scrollable overflow is. */
export const STUCK = new WeakMap<Box, [number, number]>();

/** The offset each scroll container's content is moved by now. A layout
 *  puts every box it lays out back where no scroll has it, and clears its
 *  entry as it moves it again. */
const APPLIED = new WeakMap<Box, ScrollOffset>();

/** The trees some layout moved a scroll container's content in, whose
 *  next layout clears what it moved them by. */
const SCROLLED = new WeakSet<BoxTree>();

/** Each scroll container's scrollable overflow, worked out once a layout
 *  (`extentOf`): what its content comes to doesn't change as it scrolls. */
let extents = new WeakMap<Box, Extent>();

/** How far a scroll container's content reaches past its scrollport,
 *  from its padding box's corner, at no scroll: `width` and `height` from
 *  the corner to the right and down, and `left` and `top` how far it
 *  spills past the left and the top. */
interface Extent {
  width: number;
  height: number;
  left: number;
  top: number;
}

/**
 * Whether a scroll container's scroll origin is at its right, and at its
 * bottom (CSS Overflow 3, 2.3): where its content starts, as its writing
 * mode, its direction and a flex box's reversed axes have it, which a
 * scroll stays at as its content grows, and past which what spills is
 * unreachable — so an `rtl` box scrolls what spills to its left, and a
 * `column-reverse` flex box what spills past its top.
 */
export function endOrigins(box: Box): [boolean, boolean] {
  const style = box.style;
  const rtl = style.direction === 'rtl';
  const vertical = style.writingMode !== 'horizontal-tb';
  // On the page: the block axis starts at the right in `vertical-rl` and
  // `sideways-rl`, and the inline axis at its end under `rtl`, and at the
  // bottom in `sideways-lr`, which runs it up the page.
  // A vertical flow in another that is turned the other way has no frame of
  // its own: it is laid out along the other's lines, from the left.
  const up = style.writingMode === 'sideways-lr';
  const frame = vertical ? frameOf(box) : null;
  const along = frame ? turnsUp(frameTurn(frame)) : up;
  let x = vertical ? along === up && style.writingMode.endsWith('-rl') : rtl;
  let y = vertical && rtl !== along;
  // a vertical flex box in a horizontal flow is a block, the scroll
  // container, around a frame that is the flex box (`makeFrame`): its
  // directions are still the root's to read, in the page's axes
  const display = FRAMES.get(box)?.style.display ?? style.display;
  if (display === 'flex' || display === 'inline-flex') {
    const dir = style.flexDirection;
    const row = dir === 'row' || dir === 'row-reverse';
    // a reversed main axis starts at the other end of its axis
    if (dir.endsWith('-reverse')) {
      if (row !== vertical) x = !x;
      else y = !y;
    }
    // and `wrap-reverse` its cross axis, one line or many: its cross-start
    // is where its block or inline axis ends (CSS Flexbox 1, 5.2; css-
    // overflow/scrollable-overflow-transform-unreachable-region)
    if (style.flexWrap === 'wrap-reverse') {
      if (row !== vertical) y = !y;
      else x = !x;
    }
  }
  // and grid lanes start where they are filled from, down the lanes with
  // `fill-reverse` and across them with `track-reverse` (CSS Grid 3, 2.4)
  if (style.gridLanes) {
    const fill = style.gridLanesDirection.includes('fill-reverse');
    const track = style.gridLanesDirection.includes('track-reverse');
    const rows = lanesAreRows(style);
    if (rows ? fill : track) {
      if (vertical) y = !y;
      else x = !x;
    }
    if (rows ? track : fill) {
      if (vertical) x = !x;
      else y = !y;
    }
  }
  // and in the axes of the frames around it (`layout/writing.ts`), by its
  // own writing mode and not the frame's: a horizontal scroller in a
  // `vertical-rl` flow starts at the page's left, the frame's bottom. A
  // frame turned clockwise has the page's bottom at its right and the page's
  // left at its bottom, and one turned the other way the page's right at its
  // bottom and the page's top at its right.
  for (const up of turnsAround(box)) [x, y] = up ? [!y, x] : [y, !x];
  return [x, y];
}

/** Whether each frame around a box is turned anticlockwise, the outermost
 *  first. */
function turnsAround(box: Box): boolean[] {
  const ups: boolean[] = [];
  if (!framed.any) return ups;
  for (let frame = frameOf(box); frame; frame = frameOf(frame)) {
    ups.push(turnsUp(frameTurn(frame)));
  }
  return ups.reverse();
}

/**
 * An offset of a scroll container from its scroll origin — `scrollLeft`
 * and `scrollTop` — as the page has it, from one in the axes of the frames
 * it is laid out in (`layout/writing.ts`), the nearest first: a frame turned
 * clockwise has its content moved across by what moves the page's down,
 * and down by what moves the page's leftwards. A box in no frame has the
 * page's axes.
 */
export function scrollOnPage(box: Box, at: ScrollOffset): ScrollOffset {
  let { x, y } = at;
  for (let frame = frameOf(box); frame; frame = frameOf(frame)) {
    const up = turnsUp(frameTurn(frame));
    [x, y] = up ? [y, -x] : [-y, x];
  }
  // and no -0 a page reads as one
  return { x: x + 0, y: y + 0 };
}

/** An offset from a scroll container's scroll origin as the page has it,
 *  in the axes of the frames it is laid out in (`scrollOnPage` undone). */
export function scrollInFrame(box: Box, at: ScrollOffset): ScrollOffset {
  let { x, y } = at;
  for (const up of turnsAround(box)) [x, y] = up ? [-y, x] : [y, -x];
  return { x, y };
}

/** A scroll container's scroll as the page has it, from the low end of each
 *  of the page's axes, with how far each goes and its scrollport's size:
 *  what scrolls it is in the axes of its frames (`scrollStateOf`). */
export interface PageScroll extends ScrollOffset {
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export function pageScrollOf(box: Box, state: ScrollState): PageScroll {
  const out: PageScroll = {
    x: state.x,
    y: state.y,
    maxX: maxScroll(state, 'x'),
    maxY: maxScroll(state, 'y'),
    width: state.clientWidth,
    height: state.clientHeight,
  };
  for (let frame = frameOf(box); frame; frame = frameOf(frame)) {
    const { x, y, maxX, maxY, width, height } = out;
    const up = turnsUp(frameTurn(frame));
    out.x = up ? y : maxY - y;
    out.y = up ? maxX - x : x;
    out.maxX = maxY;
    out.maxY = maxX;
    out.width = height;
    out.height = width;
  }
  return out;
}

/** A place `pageScrollOf` counts as it does, in the axes of the frames. */
export function pageScrollInFrame(
  box: Box,
  state: ScrollState,
  at: ScrollOffset,
): ScrollOffset {
  let { x, y } = at;
  let maxX = maxScroll(state, 'x');
  let maxY = maxScroll(state, 'y');
  const turns = [...turnsAround(box)];
  // the limits at each frame, the outermost's first, as `x` and `y` are
  if (turns.length % 2) [maxX, maxY] = [maxY, maxX];
  for (const up of turns) {
    [x, y] = up ? [maxY - y, x] : [y, maxX - x];
    [maxX, maxY] = [maxY, maxX];
  }
  return { x, y };
}

/** Whether a box is laid out in a frame turned an odd number of times,
 *  whose width is the page's height. */
export function turnedOnPage(box: Box): boolean {
  let turned = false;
  for (let frame = frameOf(box); frame; frame = frameOf(frame)) {
    turned = !turned;
  }
  return turned;
}

/** How many boxes measuring scroll containers has walked (`extentOf`), for a
 *  test to count what a paint walks. */
let extentWalkedCount = 0;
export function extentWalked(): number {
  return extentWalkedCount;
}

/**
 * How far below a box's content top what a layout that stopped set aside
 * of its children ends (`setAside`): what it set aside is as tall as it
 * was, and a scroll container's scrollable overflow reaches as far
 * (`extentOf`), so a container scrolled down its content stays where it
 * was while a drag lays out only what it shows. From the content top, and
 * not as a place, since what moves a box after its layout — a relative
 * offset, a scroll around it — moves its content top with it.
 */
export const ASIDE_REACH = new WeakMap<Box, number>();

/** How far down a tree's next layout scrolls a scroll container's content,
 *  in the device pixels its boxes are laid out in: what the node handed
 *  over for its element (`setScrollOffsets`), before `applyScrollOffsets`
 *  keeps it within how far the container can be scrolled. */
export function wantedScrollTop(tree: BoxTree, box: Box): number {
  const given = OFFSETS.get(tree);
  const el = scrollElementOf(box);
  const want = el ? given?.offsets.get(el) : undefined;
  return want ? want.y * given!.scale : 0;
}

/** Whether a layout of `tree` moves any scroll container's content, or
 *  did: what a kept block's offsets are taken off for (`unoffsetHeld`). */
export function scrollsAny(tree: BoxTree): boolean {
  return !!OFFSETS.get(tree)?.offsets.size || SCROLLED.has(tree);
}

/** Hand a tree the offsets its layouts move its scroll containers by, in
 *  CSS pixels, and the scale its boxes are laid out at. */
export function setScrollOffsets(
  tree: BoxTree,
  offsets: ReadonlyMap<Element, ScrollOffset>,
  scale: number,
): void {
  OFFSETS.set(tree, { offsets, scale });
}

/** The element a scroll container's offset and bars are kept by: its own,
 *  and for a customizable select's picker, which is a pseudo-element's box,
 *  one that stands for it (`PICKER_SCROLLS`), as for a `::before`, an
 *  `::after` and a `::scroll-marker-group` that scroll. */
export function scrollElementOf(box: Box): Element | null {
  if (box.el || !box.pseudo) return box.el;
  if (box.pseudo === 'picker') return PICKER_SCROLLS.get(box) ?? null;
  return scrolls(box.style) && pseudoScrolls(box)
    ? pseudoScrollElement(box)
    : null;
}

/**
 * Whether a box is a scroll container: an element's box that clips what
 * overflows it, with an `overflow` that scrolls on either axis — `hidden`
 * included, which a script may scroll and the wheel may not. The root's and
 * the `<body>`'s `overflow` are the viewport's by now
 * (`propagateOverflow`), and the viewport is the box around the document.
 */
export function isScroller(box: Box): boolean {
  return (
    scrolls(box.style) &&
    (box.el !== null ||
      box.pseudo === 'picker' ||
      (box.pseudo !== null && pseudoScrolls(box))) &&
    clipsOverflow(box)
  );
}

/** Whether the wheel scrolls a scroll container on an axis: `auto` and
 *  `scroll` do, `hidden` does not (CSS Overflow 3, 3.1). */
export function wheelScrolls(box: Box, axis: 'x' | 'y'): boolean {
  const v = axis === 'x' ? box.style.overflowX : box.style.overflowY;
  return v === 'auto' || v === 'scroll';
}

/**
 * Move every scroll container's content by the offset its element is
 * scrolled to, each kept within how far it can be: after layout, and before
 * the ink bounds are worked out, as `position: relative` is. A container
 * with no offset moves nothing and costs a style read. Given `moved`, only
 * down the boxes in it, which every scroll container is
 * (`Blockers.moved` in `block.ts`).
 */
export function applyScrollOffsets(
  tree: BoxTree,
  move: MoveBox,
  moved?: ReadonlySet<Box>,
): void {
  extents = new WeakMap();
  const given = OFFSETS.get(tree);
  const offsets = given?.offsets;
  const s = given?.scale ?? 1;
  if (!offsets?.size && !SCROLLED.has(tree)) return;
  if (offsets?.size) SCROLLED.add(tree);
  else SCROLLED.delete(tree);
  const stack: Box[] = [tree.root];
  while (stack.length) {
    const box = stack.pop()!;
    // laid out where no scroll has it
    APPLIED.delete(box);
    const el = scrollElementOf(box);
    const want = el ? offsets?.get(el) : undefined;
    if (want && (want.x || want.y) && isScroller(box)) {
      scrollFromOrigin(box, want.x * s, want.y * s, move);
    }
    for (let i = box.children.length - 1; i >= 0; i -= 1) {
      const child = box.children[i];
      if (!moved || moved.has(child)) stack.push(child);
    }
  }
}

/**
 * `applyScrollOffsets` for what `box` holds alone, after a layout of it and
 * of nothing else (`layoutApart` in `block.ts`): each box in it laid out
 * where no scroll has it, and each scroll container in it moved by its
 * offset; and the scrollable overflow kept for each scroll container around
 * it forgotten, since what it holds may reach elsewhere now (`extentOf`).
 * A container around it is scrolled from its start, or the layout is not
 * one of `box` alone.
 */
export function applyScrollOffsetsIn(
  tree: BoxTree,
  box: Box,
  move: MoveBox,
): void {
  for (let up = box.parent; up; up = up.parent) extents.delete(up);
  const given = OFFSETS.get(tree);
  const offsets = given?.offsets;
  const s = given?.scale ?? 1;
  const stack: Box[] = [box];
  while (stack.length) {
    const at = stack.pop()!;
    APPLIED.delete(at);
    extents.delete(at);
    const el = scrollElementOf(at);
    const want = el ? offsets?.get(el) : undefined;
    if (want && (want.x || want.y) && isScroller(at)) {
      SCROLLED.add(tree);
      scrollFromOrigin(at, want.x * s, want.y * s, move);
    }
    for (let i = at.children.length - 1; i >= 0; i -= 1) {
      stack.push(at.children[i]);
    }
  }
}

/**
 * Scroll a container's content to an offset, in the device pixels its boxes
 * are laid out in, kept within how far it can be: moved by the difference
 * from where it is now. Answers the offset it came to. The ink bounds are
 * the caller's to work out again.
 */
export function scrollContent(
  box: Box,
  x: number,
  y: number,
  move: MoveBox,
): ScrollOffset {
  const state = scrollStateOf(box);
  const to = {
    x: clampOffset(x, maxScroll(state, 'x')),
    y: clampOffset(y, maxScroll(state, 'y')),
  };
  const dx = to.x - state.x;
  const dy = to.y - state.y;
  // how far its content is moved from where its layout put it
  const moved = { x: to.x - state.originX, y: to.y - state.originY };
  if (dx || dy) {
    const stays = (child: Box) => staysPut(child, box);
    moveLines(box.lines, -dx, -dy);
    for (const child of box.children) {
      if (!stays(child)) move(child, -dx, -dy, stays);
    }
    // and a box anchored to something it scrolls, outside it, with its
    // anchor (CSS Anchor Positioning 1, 6.2, the default scroll shift)
    for (const { box: anchored, x, y } of anchoredAcross(box)) {
      // as far as the transforms between carry the scroll on its page
      const [mx, my] = mapped(
        scrollMapFor(anchored, box),
        scrollsAlong(box.style, 'x') ? dx : 0,
        scrollsAlong(box.style, 'y') ? dy : 0,
      );
      if ((x && mx) || (y && my)) {
        // what in it is positioned against something outside it stays,
        // a fixed box in it among them, which follows its own anchor
        move(anchored, x ? -mx : 0, y ? -my : 0, (child) =>
          escapes(child, anchored),
        );
        // and the scroll containers around it reach as far as it is now,
        // which what was measured of them at the layout says nothing of
        forgetExtentsAround(anchored);
      }
    }
  }
  if (moved.x || moved.y) APPLIED.set(box, moved);
  else APPLIED.delete(box);
  return to;
}

/** `scrollContent` to an offset from the scroll origin, as the node keeps
 *  one and `scrollLeft` reads it: negative from an origin at the right or
 *  the bottom. */
function scrollFromOrigin(box: Box, x: number, y: number, move: MoveBox): void {
  const state = scrollStateOf(box);
  scrollContent(box, x + state.originX, y + state.originY, move);
}

/** How a scroll of `scroller` carries `anchored`'s anchor on its page, as
 *  its layout noted it (`AnchorScroll.maps`). */
function scrollMapFor(anchored: Box, scroller: Box): ScrollMap | null {
  let root = anchored;
  while (root.parent) root = root.parent;
  const state = ANCHOR_SCROLLS.get(root)?.get(anchored);
  const i = state ? state.scrollers.indexOf(scroller) : -1;
  return (i >= 0 && state!.maps?.[i]) || null;
}

/** Forget what was measured of how far the scroll containers around a box
 *  reach (`extentOf`): a scroll moved the box with an anchor it scrolls,
 *  and they reach as far as it is now (CSS Overflow 3, 2.2). */
export function forgetExtentsAround(box: Box): void {
  for (let at = box.parent; at; at = at.parent) extents.delete(at);
}

/**
 * Take a scroll container's content back to where its layout put it, from
 * where it is scrolled to (`APPLIED`): what a layout that keeps a block an
 * earlier one laid out does to each container in it, which the scroll after
 * the flow then scrolls as it does a container just laid out
 * (`applyScrollOffsets`). Nothing anchored, in a tree that keeps a block.
 */
export function scrollBack(box: Box, move: MoveBox): void {
  const at = APPLIED.get(box);
  if (!at) return;
  APPLIED.delete(box);
  const stays = (child: Box) => staysPut(child, box);
  moveLines(box.lines, at.x, at.y);
  for (const child of box.children) {
    if (!stays(child)) move(child, at.x, at.y, stays);
  }
}

/**
 * How far the scroll containers around a box moved it from where layout
 * put it, across and down, in the device pixels its boxes are laid out in:
 * the offsets of those that move it, which a box positioned against
 * something outside one is not (`escapes`). What CSSOM View's offset
 * attributes add back, since they measure a box where it is laid out
 * (`offsetTop`, 7).
 */
export function scrolledBy(box: Box): [number, number] {
  let x = 0;
  let y = 0;
  for (let scroller = box.parent; scroller; scroller = scroller.parent) {
    const at = APPLIED.get(scroller);
    if (at && scrollMoves(scroller, box)) {
      x += at.x;
      y += at.y;
    }
  }
  return [x, y];
}

/** How far a scroll container's own scroll moved what it holds from where
 *  its layout put it, across and down: what is drawn of its content as it
 *  scrolls, its gap rules among it, is moved back by as much. */
export function ownScroll(box: Box): [number, number] {
  const at = APPLIED.get(box);
  return at ? [at.x, at.y] : [0, 0];
}

/**
 * Whether a scroll container's scroll moves a box: the box is in it, and
 * neither the box nor any box between them is positioned against
 * something outside it (`escapes`), which `scrollContent` leaves where it
 * is with all it holds. What a script's `scrollIntoView` asks of each
 * scroll container around an element (CSSOM View 7.1).
 */
export function scrollMoves(scroller: Box, box: Box): boolean {
  for (let b: Box | null = box; b !== scroller; b = b.parent) {
    if (!b || escapes(b, scroller)) return false;
  }
  return box !== scroller;
}

/** A scroll offset within `[0, max]`, in whole hundredths: a script's
 *  `scrollTop = 10.004` moves nothing a pixel would show. */
function clampOffset(v: number, max: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.round(Math.min(Math.max(0, max), Math.max(0, v)) * 100) / 100;
}

/** Whether an out-of-flow box is positioned against something outside a
 *  scroll container, which then neither moves it nor clips it — or
 *  outside a sticky or a relative box, whose offset moves it no more than
 *  a scroll does (`applyRelativeOffsets`, `placeSticky`). */
export function escapes(box: Box, scroller: Box): boolean {
  if (!box.outOfFlow) return false;
  return !holds(scroller, containingBlockOf(box));
}

/** What a scroll container's scroll leaves where it is: what escapes it, and
 *  the tree of a view transition started on it, which stands over it as the
 *  top layer does over a document (CSS View Transitions 2, 6). */
export function staysPut(box: Box, scroller: Box): boolean {
  return (
    SCOPE_TREES.get(scroller) === box ||
    escapes(box, scroller) ||
    // a fieldset's legend, which is no part of the content it scrolls
    legendPlacedIn(scroller) === box
  );
}

function moveLines(
  lines: readonly LineBox[] | null | undefined,
  dx: number,
  dy: number,
): void {
  if (!lines) return;
  for (const line of lines) {
    line.x += dx;
    line.y += dy;
    for (const text of line.texts) {
      text.drawX += dx;
      text.drawY += dy;
    }
    for (const placed of line.atomics) {
      placed.x += dx;
      placed.y += dy;
    }
    for (const edge of line.edges ?? []) edge.x += dx;
  }
}

/** Where a scroll container is scrolled to, how far it can be, and its
 *  scrollport, in the device pixels its boxes are laid out in. */
/**
 * How far a scroll container can be scrolled on an axis, in device pixels:
 * its scrollable overflow less its scrollport, each on the pixel grid, as
 * Blink takes `scrollHeight` and `clientHeight` for it — so a container
 * whose content ends a fraction of a pixel down scrolls to a whole pixel,
 * and `scrollTop` at its end is `scrollHeight - clientHeight`.
 */
export function maxScroll(state: ScrollState, axis: 'x' | 'y'): number {
  if (state.clipped === axis) return 0;
  return axis === 'x'
    ? Math.max(0, Math.round(state.width) - Math.round(state.clientWidth))
    : Math.max(0, Math.round(state.height) - Math.round(state.clientHeight));
}

export function scrollStateOf(box: Box): ScrollState {
  const at = APPLIED.get(box);
  const clientWidth = Math.max(0, box.width - box.borderLeft - box.borderRight);
  const clientHeight = Math.max(
    0,
    box.height - box.borderTop - box.borderBottom,
  );
  const extent = extentOf(box, at);
  // from an origin at the right or the bottom, what spills past the left
  // or the top is what scrolls, and what spills the other way does not
  const [endX, endY] = endOrigins(box);
  // on the pixel grid, as `maxScroll` takes how far it can go: a fraction
  // left in it was a `scrollLeft` of -0.28 where a script scrolled an
  // `rtl` container as far right as it goes, which is 0 (css-overflow/
  // unicode-bidi-plaintext-scroll-direction)
  const spillX = endX ? Math.round(extent.left) : 0;
  const spillY = endY ? Math.round(extent.top) : 0;
  // and one that scrolls on one axis stays on the other where its layout
  // put what it holds, at whichever end that is
  const held = clippedAxisOf(box.style);
  const originX = held.clipped === 'x' ? 0 : spillX;
  const originY = held.clipped === 'y' ? 0 : spillY;
  return {
    x: (at?.x ?? 0) + originX,
    y: (at?.y ?? 0) + originY,
    width: endX ? clientWidth + spillX : Math.max(clientWidth, extent.width),
    height: endY
      ? clientHeight + spillY
      : Math.max(clientHeight, extent.height),
    originX,
    originY,
    clientWidth,
    clientHeight,
    clientTop: box.borderTop,
    clientLeft: box.borderLeft,
    ...held,
  };
}

/** A single-axis scroll container's clipped axis, as `ScrollState` has it:
 *  nothing where it scrolls on both. */
function clippedAxisOf(style: ComputedStyle): { clipped?: 'x' | 'y' } {
  if (!scrollsAlong(style, 'x')) return { clipped: 'x' };
  if (!scrollsAlong(style, 'y')) return { clipped: 'y' };
  return NOTHING;
}

const NOTHING = {};

/**
 * How far a scroll container's content reaches from its padding box's
 * corner, at no scroll, as Blink measures `scrollWidth` and `scrollHeight`
 * (CSS Overflow 3, 2.2, scrollable overflow): its in-flow children's margin
 * boxes and lines, and the boxes and lines in them, with its end padding
 * past them; the out-of-flow boxes positioned against it or inside it, by
 * their border boxes; and none of what a box inside it clips, past that
 * box. Measured where its content is now, and taken back by the offset it
 * was moved by.
 */
/** The rectangle around a frame and all it holds, in the frame's own
 *  axes: its box, and the boxes and lines in it, but for what a box in it
 *  clips. */
function frameBounds(
  frame: Box,
  /** Whether the frame is a scroll container's content, whose in-flow
   *  bounds count: a grid's tracks (`gridReach`), and its children's
   *  margin boxes, as `reachOf` takes a scroll container's own children
   *  (CSS Overflow 3, 2.2; css-overflow/orthogonal-flow-with-inline-end-
   *  margin, scrollable-overflow-height-with-flex-item-margin-inline-end). */
  scroller = false,
  /** A scroll container's `Reachable`, on the page, and how far a sticky
   *  box around the frame moved it there: each child of the frame counts
   *  only where it reaches past the origin's side, as a child of a scroll
   *  container in no frame does (`reachable`). */
  origin: Reachable | null = null,
  dx = 0,
  dy = 0,
  /** Which half of it alone, for a scroll container: `'flow'` is its
   *  in-flow bounds, which its end padding goes past, and `'drawn'` what its
   *  children draw, which it does not (`reachOf`'s `plain`). */
  half: 'flow' | 'drawn' | null = null,
): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const drawnAlone = half === 'drawn';
  let x1 = drawnAlone ? Infinity : frame.x;
  let y1 = drawnAlone ? Infinity : frame.y;
  let x2 = drawnAlone ? -Infinity : frame.x + frame.width;
  let y2 = drawnAlone ? -Infinity : frame.y + frame.height;
  const tracks = scroller && !drawnAlone ? gridReach(frame) : null;
  if (tracks) {
    x1 = Math.min(x1, tracks.x1);
    y1 = Math.min(y1, tracks.y1);
    x2 = Math.max(x2, tracks.x2);
    y2 = Math.max(y2, tracks.y2);
  }
  for (const drawn of (!drawnAlone && frame.lines) || []) {
    const line = uncutLine(drawn);
    x1 = Math.min(x1, line.x);
    y1 = Math.min(y1, line.y);
    x2 = Math.max(x2, line.x + line.width);
    y2 = Math.max(y2, line.y + line.height);
  }
  // its children's margin boxes are a scroll container's in-flow bounds,
  // which nothing cuts, a negative margin drawing its side in: a child
  // `margin: -100px` had the end padding past its border box
  // (cssom-view/scrollWidthHeight-negative-margin-002)
  if (scroller && !drawnAlone) {
    const mode = frameTurn(frame);
    for (const child of frame.children) {
      if (child.kind === 'text' || child.kind === 'break') continue;
      if (child.outOfFlow || !hasRect(child)) continue;
      const [mt, mr, mb, ml] = marginsPutBack(child, mode);
      x1 = Math.min(x1, child.x - ml);
      y1 = Math.min(y1, child.y - mt);
      x2 = Math.max(x2, child.x + child.width + mr);
      y2 = Math.max(y2, child.y + child.height + mb);
    }
  }
  if (half === 'flow') return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
  if (origin) {
    const turn = frameTurn(frame);
    for (const child of frame.children) {
      const own = subtreeBounds([child]);
      if (!own) continue;
      const at = pageRectOf(frame, own, turn);
      const took: Took = [
        at.x + dx,
        at.y + dy,
        at.x + at.width + dx,
        at.y + at.height + dy,
        false,
        true,
      ];
      if (!reachable([took], origin)) continue;
      x1 = Math.min(x1, own.x);
      y1 = Math.min(y1, own.y);
      x2 = Math.max(x2, own.x + own.width);
      y2 = Math.max(y2, own.y + own.height);
    }
  } else {
    const all = subtreeBounds(frame.children);
    if (all) {
      x1 = Math.min(x1, all.x);
      y1 = Math.min(y1, all.y);
      x2 = Math.max(x2, all.x + all.width);
      y2 = Math.max(y2, all.y + all.height);
    }
  }
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

/**
 * A root element of an `auto` width whose lines run down the page is as wide
 * as what it holds, end margins and all, where that is wider than the
 * viewport: its frame is that tall (`layoutFramed`), the root itself no wider
 * than the viewport. In a `vertical-lr` one what the frame holds is put back
 * across the root (`reflectFrame`) and the frame's own box is not, so it is
 * taken as put back here: a body's right margin was no part of what the page
 * scrolls, which a `vertical-rl` page's left one was (WPT's
 * css-writing-modes/sizing-orthog-htb-in-vlr-001 and -013).
 */
function rootFrameExtent(
  frame: Box,
  bounds: { x: number; y: number; width: number; height: number },
): void {
  const root = FRAME_ROOTS.get(frame)!;
  if (root.parent?.parent) return;
  if (root.style.writingMode !== 'vertical-lr' || root.style.width !== 'auto') {
    return;
  }
  const y1 = Math.min(bounds.y, frame.y + root.contentWidth - frame.height);
  bounds.height += bounds.y - y1;
  bounds.y = y1;
}

/** The rectangle around `boxes` and all they hold, in the axes they are
 *  laid out in, but for what a box among them clips; null for nothing. */
function subtreeBounds(
  boxes: readonly Box[],
  /** A box measured as its matrix leaves it: the one a caller maps. */
  unturned: Box | null = null,
): {
  x: number;
  y: number;
  width: number;
  height: number;
} | null {
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  const stack: Box[] = [...boxes];
  const lines = (box: Box) => {
    for (const drawn of box.lines ?? []) {
      const line = uncutLine(drawn);
      x1 = Math.min(x1, line.x);
      y1 = Math.min(y1, line.y);
      x2 = Math.max(x2, line.x + line.width);
      y2 = Math.max(y2, line.y + line.height);
    }
  };
  while (stack.length) {
    const box = stack.pop()!;
    if (box.kind === 'text' || box.kind === 'break') continue;
    // one in the top layer is laid out against the viewport, in the page's
    // axes, wherever in the frame its element is (`makeFrame`), and scrolls
    // with nothing the frame is in: read in the frame's, a popover opened
    // at the start of a `sideways-lr` page was past the page's top, and
    // the page scrolled as far as that
    if (box.topLayer) continue;
    // a frame in the frame, which what it holds is turned back in: in this
    // frame's axes as its turn draws it
    if (FRAME_ROOTS.has(box)) {
      const at = pageRectOf(box, frameBounds(box), frameTurn(box));
      x1 = Math.min(x1, at.x);
      y1 = Math.min(y1, at.y);
      x2 = Math.max(x2, at.x + at.width);
      y2 = Math.max(y2, at.y + at.height);
      continue;
    }
    // a box drawn through a matrix reaches where the matrix draws it and
    // all it holds, as it does in no frame (`reachOf`): in a frame, its
    // matrix is in the frame's axes (`turnTransforms`)
    if (box !== unturned && hasRect(box) && drawnThrough(box.style)) {
      const m = placedMatrix(box);
      if (m) {
        const inner = subtreeBounds([box], box);
        const at =
          inner && mapRect(m, inner.x, inner.y, inner.width, inner.height);
        if (at && Number.isFinite(at.x) && Number.isFinite(at.y)) {
          x1 = Math.min(x1, at.x);
          y1 = Math.min(y1, at.y);
          x2 = Math.max(x2, at.x + at.width);
          y2 = Math.max(y2, at.y + at.height);
        }
        continue;
      }
    }
    if (hasRect(box)) {
      x1 = Math.min(x1, box.x);
      y1 = Math.min(y1, box.y);
      x2 = Math.max(x2, box.x + box.width);
      y2 = Math.max(y2, box.y + box.height);
    }
    if (clipsOverflow(box)) continue;
    lines(box);
    for (const child of box.children) stack.push(child);
  }
  return x2 >= x1 && y2 >= y1
    ? { x: x1, y: y1, width: x2 - x1, height: y2 - y1 }
    : null;
}

/**
 * Where a box that clips without scrolling cuts what it holds, as far as it
 * lets it past its padding box: its overflow clip edge (CSS Overflow 4,
 * 3.2), the box `overflow-clip-margin` names moved out by its length, on
 * an axis that clips, and nowhere on one that lets overflow show. Null for
 * a scroll container, and for an edge no further out than the padding
 * box on both axes, which lets nothing past it: under `overflow-x: clip`
 * alone what it holds reaches as far down as it does (WPT's clip-003).
 */
function clipEdgeOf(
  box: Box,
): { x1: number; y1: number; x2: number; y2: number } | null {
  const style = box.style;
  if (scrolls(style)) return null;
  const painted = contained(box, CONTAIN_PAINT);
  const clipX = painted || style.overflowX === 'clip';
  const clipY = painted || style.overflowY === 'clip';
  const margin = style.overflowClipMargin;
  const which = style.overflowClipBox;
  const inset = (border: number, pad: number) =>
    which === 'border-box'
      ? 0
      : which === 'content-box'
        ? border + pad
        : border;
  const t = inset(box.borderTop, box.padTop) - margin;
  const r = inset(box.borderRight, box.padRight) - margin;
  const b = inset(box.borderBottom, box.padBottom) - margin;
  const l = inset(box.borderLeft, box.padLeft) - margin;
  // nothing past the padding box on an axis that clips
  if (
    (!clipX || (l >= box.borderLeft && r >= box.borderRight)) &&
    (!clipY || (t >= box.borderTop && b >= box.borderBottom)) &&
    clipX &&
    clipY
  ) {
    return null;
  }
  return {
    x1: clipX ? box.x + l : -Infinity,
    y1: clipY ? box.y + t : -Infinity,
    x2: clipX ? box.x + box.width - r : Infinity,
    y2: clipY ? box.y + box.height - b : Infinity,
  };
}

/** How far content reaches, raw: the furthest right and down, and the
 *  least left and up, of what is in the flow and of what is out of it,
 *  each its own (`reachOf`). `right` and `bottom` are of what the end
 *  padding goes past, the margin boxes of the boxes in the flow and the
 *  lines beside them; `plainRight` and `plainBottom` of what it does not,
 *  whatever those boxes hold or draw past their own margins. */
interface Reach {
  right: number;
  bottom: number;
  plainRight: number;
  plainBottom: number;
  outRight: number;
  outBottom: number;
  leftmost: number;
  topmost: number;
  /** And of what the start padding goes past no further, as `plainRight`
   *  is of the end. */
  plainLeftmost: number;
  plainTopmost: number;
  outLeftmost: number;
  outTopmost: number;
}

/**
 * The out-of-flow boxes a box that clips holds that are positioned against
 * something outside it, and so not clipped by it, each without what it
 * holds. A walk of its children's lists: only an out-of-flow box asks
 * where its containing block is.
 */
function unclippedIn(clipper: Box): Box[] {
  let found: Box[] | null = null;
  const stack: Box[] = [...clipper.children];
  while (stack.length) {
    const box = stack.pop()!;
    if (box.kind === 'text' || box.kind === 'break') continue;
    extentWalkedCount += 1;
    if (box.outOfFlow && escapes(box, clipper)) {
      (found ??= []).push(box);
      continue;
    }
    for (const child of box.children) stack.push(child);
  }
  return found ?? NO_ESCAPERS;
}

const NO_ESCAPERS: Box[] = [];

/** A rectangle `reachOf` took, and how: out of the flow, and plain. */
type Took = [number, number, number, number, boolean, boolean];

/** A scroll container's padding box, where its content is measured, and
 *  whether its scroll origin is at its right and at its bottom. */
interface Reachable {
  left: number;
  top: number;
  right: number;
  bottom: number;
  endX: boolean;
  endY: boolean;
}

/** A scroll container's `Reachable`, in the coordinates its content is
 *  measured in where it is scrolled to: its padding box moved back by the
 *  scroll. */
function originOf(
  box: Box,
  left: number,
  top: number,
  at: ScrollOffset | undefined,
): Reachable {
  const [endX, endY] = endOrigins(box);
  const x = left - (at?.x ?? 0);
  const y = top - (at?.y ?? 0);
  return {
    left: x,
    top: y,
    right: x + Math.max(0, box.width - box.borderLeft - box.borderRight),
    bottom: y + Math.max(0, box.height - box.borderTop - box.borderBottom),
    endX,
    endY,
  };
}

/**
 * Whether what a child of a scroll container overflows with reaches past
 * its scroll origin's side, as Blink's `AdjustOverflowForScrollOrigin`
 * keeps it (CSS Overflow 3, 2.2, the unreachable scrollable overflow
 * region): the rectangle around all of it, cut to that side of the
 * container's padding box on each axis, has an area. So a box wholly above
 * the top of a container whose origin is at its top widens it no more than
 * it deepens it (css-overflow/overflow-outside-padding, scrollable-
 * overflow-transform-009).
 */
function reachable(took: readonly Took[], origin: Reachable): boolean {
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const t of took) {
    x1 = Math.min(x1, t[0]);
    y1 = Math.min(y1, t[1]);
    x2 = Math.max(x2, t[2]);
    y2 = Math.max(y2, t[3]);
  }
  if (!(x2 > x1 && y2 > y1)) return false;
  const across = origin.endX ? x1 < origin.right : x2 > origin.left;
  const down = origin.endY ? y1 < origin.bottom : y2 > origin.top;
  return across && down;
}

/**
 * How far `children` and `lines` reach, as CSS Overflow 3, 2.2's scrollable
 * overflow takes them, as Blink measures it: the in-flow children's margin
 * boxes, the boxes and lines in them, the out-of-flow boxes by their border
 * boxes, and none of what a box inside clips past that box, or of what
 * `escaping` says is positioned against something outside. `holder`'s set
 * aside content, moved by `holderDy`, with it (`ASIDE_REACH`), reaching
 * from `left`.
 *
 * Only the children's margin boxes and the lines beside them are what a
 * scroll container's end padding goes past, a negative end margin taken
 * off: a child's own border box where that margin draws its edge inside
 * it, and what a child holds, reach as far as they reach and no padding
 * further, as Chromium, Firefox and WebKit all have it. Padded with the
 * rest, a last child a negative margin drew up scrolled by the margin, and
 * a row with negative side margins across by the padding.
 */
function reachOf(
  left: number,
  lines: readonly LineBox[] | null,
  children: readonly Box[],
  escaping: (child: Box) => boolean,
  holder: Box | null,
  holderDy: number,
  /** A box measured as its matrix leaves it: the one a caller maps. */
  unturned: Box | null = null,
  /** Whether `children` are a scroll container's own, whose in-flow bounds
   *  count: their margin boxes and the lines beside them, which its end
   *  padding goes past. A box that does not scroll has none, and what it
   *  holds reaches by its border boxes alone (CSS Overflow 3, 2.2, as
   *  Blink's `ScrollableOverflowCalculator` unites the in-flow bounds only
   *  for a scroll container; css-overflow/scrollable-overflow-with-flex-
   *  item-margin-inline-end). */
  inflow = true,
  /** A scroll container's padding box and which of its ends its scroll
   *  origin is at, in the coordinates `children` are measured in: each
   *  child's overflow reaches only where it reaches past the origin's
   *  side (`reachable`). */
  origin: Reachable | null = null,
  /** Whether it is the viewport's that is measured (`viewportReach`). */
  viewport = false,
): Reach {
  let right = -Infinity;
  let bottom = -Infinity;
  let plainRight = -Infinity;
  let plainBottom = -Infinity;
  let outRight = -Infinity;
  let outBottom = -Infinity;
  // and how far it reaches the other way, past the left and the top, which
  // scrolls from an origin at the right or the bottom (`endOrigins`)
  let leftmost = Infinity;
  let topmost = Infinity;
  let plainLeftmost = Infinity;
  let plainTopmost = Infinity;
  let outLeftmost = Infinity;
  let outTopmost = Infinity;
  // what a child of a scroll container overflows with, while it is walked:
  // its border box and all it holds, but for its margin box, which is the
  // container's in-flow bounds (`reachable`)
  let group: Took[] | null = null;
  // the frame a scroll container is laid out in, which may have put its
  // blocks back across, their margins with them (`marginsPutBack`)
  const mode = framed.any && holder ? frameModeOf(holder) : null;
  const take = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    outOfFlow: boolean,
    /** In the flow, and nothing the end padding goes past. */
    plain = false,
  ) => {
    if (group && (outOfFlow || plain)) {
      group.push([x1, y1, x2, y2, outOfFlow, plain]);
      return;
    }
    put(x1, y1, x2, y2, outOfFlow, plain);
  };
  const put = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    outOfFlow: boolean,
    plain: boolean,
  ) => {
    if (outOfFlow) {
      outRight = Math.max(outRight, x2);
      outBottom = Math.max(outBottom, y2);
      outLeftmost = Math.min(outLeftmost, x1);
      outTopmost = Math.min(outTopmost, y1);
    } else {
      if (plain) {
        plainRight = Math.max(plainRight, x2);
        plainBottom = Math.max(plainBottom, y2);
        plainLeftmost = Math.min(plainLeftmost, x1);
        plainTopmost = Math.min(plainTopmost, y1);
      } else {
        right = Math.max(right, x2);
        bottom = Math.max(bottom, y2);
        leftmost = Math.min(leftmost, x1);
        topmost = Math.min(topmost, y1);
      }
    }
  };
  // `dx` and `dy` take a sticky box, and what is in it, back to where the
  // flow has it
  const linesOf = (
    lines: readonly LineBox[] | null,
    outOfFlow: boolean,
    dx: number,
    dy: number,
    plain = false,
  ) => {
    for (const drawn of lines ?? []) {
      // `text-overflow` is how a line is drawn, and takes nothing from how
      // far it reaches (CSS Overflow 3, 5.1): a page asks whether a text was
      // cut by `scrollWidth > clientWidth`
      const line = uncutLine(drawn);
      let x1 = line.x;
      let x2 = line.x + line.width;
      for (const text of line.texts) {
        const natural = text.layout.lines[text.layoutLine];
        if (natural) {
          x1 = Math.min(x1, text.drawX + natural.x);
          x2 = Math.max(x2, text.drawX + natural.x + natural.width);
        }
        // and what `hanging-punctuation` has past the line
        const hung = hungReach(text);
        if (hung) {
          x1 = Math.min(x1, hung.from);
          x2 = Math.max(x2, hung.to);
        }
      }
      take(
        x1 + dx,
        line.y + dy,
        x2 + dx,
        line.y + line.height - (END_TRIMMED.get(drawn) ?? 0) + dy,
        outOfFlow,
        plain,
      );
    }
  };
  const walk = (
    child: Box,
    outOfFlow: boolean,
    margins: boolean,
    dx: number,
    dy: number,
  ) => {
    // an out-of-flow box positioned against the scroll container is a child
    // of its own, whatever it is in
    if (
      group !== null &&
      child.outOfFlow &&
      child.parent !== holder &&
      !escaping(child) &&
      containingBlockOf(child) === holder
    ) {
      grouped(() => walkBox(child, outOfFlow, margins, dx, dy));
      return;
    }
    walkBox(child, outOfFlow, margins, dx, dy);
  };
  // each child's overflow, kept only where it reaches past the scroll
  // origin's side, as Blink's `AddOverflow` adjusts it for the origin
  const grouped = (run: () => void) => {
    if (!origin) {
      run();
      return;
    }
    const outer = group;
    group = [];
    run();
    const took = group;
    group = outer;
    if (reachable(took, origin)) for (const t of took) put(...t);
  };
  const walkBox = (
    child: Box,
    outOfFlow: boolean,
    margins: boolean,
    dx: number,
    dy: number,
  ) => {
    extentWalkedCount += 1;
    if (child.kind === 'text' || child.kind === 'break') return;
    // a cell its table took out with its row or column is not there, and
    // what it holds overflows nothing (css-tables/visibility-collapse-row-005)
    if (child.kind === 'table-cell' && COLLAPSED_CELLS.has(child)) return;
    if (holder && child.parent === holder && legendPlacedIn(holder) === child) {
      return;
    }
    // what a clamp hides is nowhere, but for what escapes it, and a float
    // it cuts reaches the clamp point and no further (CSS Overflow 4,
    // 5.3.1; WPT's line-clamp-with-floats-010)
    if (CLAMPED.has(child) && !UNSEEN.has(child)) {
      for (const at of CLAMP_ESCAPES.get(child) ?? []) {
        walk(at, outOfFlow, false, dx, dy);
      }
      return;
    }
    if (child.isFloat && !child.outOfFlow) {
      const cut = clampCutAround(child);
      const foot = cut ? cut.contentY + cut.contentHeight : Infinity;
      if (child.y + child.height > foot) {
        if (foot > child.y) {
          take(
            child.x + dx,
            child.y + dy,
            child.x + child.width + dx,
            foot + dy,
            outOfFlow,
            true,
          );
        }
        return;
      }
    }
    if (child.outOfFlow) {
      if (escaping(child)) return;
      outOfFlow = true;
      margins = false;
    }
    const stuck = child.style.position === 'sticky' ? STUCK.get(child) : null;
    if (stuck) {
      dx -= stuck[0];
      dy -= stuck[1];
    }
    // a vertical writing mode's frame is laid out turned, and drawn where
    // its turn has it, with all it holds
    if (FRAME_ROOTS.has(child)) {
      const own = margins && holder !== null && child.parent === holder;
      for (const half of own ? (['flow', 'drawn'] as const) : [null]) {
        const bounds = frameBounds(
          child,
          own,
          own ? origin : null,
          dx,
          dy,
          half,
        );
        if (!(bounds.width >= 0 && bounds.height >= 0)) continue;
        if (viewport) rootFrameExtent(child, bounds);
        const at = pageRectOf(child, bounds, frameTurn(child));
        take(
          at.x + dx,
          at.y + dy,
          at.x + at.width + dx,
          at.y + at.height + dy,
          outOfFlow,
          !margins || half === 'drawn',
        );
      }
      return;
    }
    // a box drawn through a matrix — a turn, a scale, a skew — reaches
    // where the matrix draws it and all it holds, by its border box and
    // not its margins (CSS Overflow 3, 2.2; css-overflow/scrollable-
    // overflow-transform-*); its translation is layout's, and moved it
    if (child !== unturned && hasRect(child) && drawnThrough(child.style)) {
      const m = placedMatrix(child);
      if (m) {
        const inner = reachOf(left, null, [child], escaping, null, 0, child);
        const x1 = Math.min(
          inner.leftmost,
          inner.plainLeftmost,
          inner.outLeftmost,
        );
        const y1 = Math.min(
          inner.topmost,
          inner.plainTopmost,
          inner.outTopmost,
        );
        const x2 = Math.max(inner.right, inner.plainRight, inner.outRight);
        const y2 = Math.max(inner.bottom, inner.plainBottom, inner.outBottom);
        if (x2 > x1 && y2 > y1) {
          const at = mapRect(m, x1, y1, x2 - x1, y2 - y1);
          if (
            at.width + at.height > 0 &&
            Number.isFinite(at.x) &&
            Number.isFinite(at.y)
          ) {
            take(
              at.x + dx,
              at.y + dy,
              at.x + at.width + dx,
              at.y + at.height + dy,
              outOfFlow,
              true,
            );
          }
        }
        return;
      }
    }
    // a scroll container's own child counts by its margin box with no
    // area of its own as much as with one, as all three engines count it
    // (Blink's `BoxFragmentBuilder::AddChild`); anything else with no area
    // overflows with nothing; and an anonymous block with no width or no
    // height overflows with nothing whatever it is, since Blink makes no
    // such box: the 10×0 one the fix-up leaves after a block in an inline
    // box, where the flow put it before the block's relative offset moved
    // the block up, reached as far as that place (css-overflow/scrollable-
    // overflow-relative-positioned-block-in-inline). A box of an element
    // 0px wide and 2000px tall reaches 2000px down, as all three engines
    // have it (cssom-view/scrollWidthHeight-contain-layout)
    if (
      hasRect(child) &&
      (margins || child.width + child.height > 0) &&
      !(
        child.el === null &&
        !child.pseudo &&
        child.kind === 'block' &&
        !(child.width > 0 && child.height > 0)
      )
    ) {
      const x2 = child.x + dx + child.width;
      const y2 = child.y + dy + child.height;
      if (margins) {
        // its margin box, an end margin as it is: what the padding is past
        // — but where layout moved it, by a relative offset or by its
        // transform's translation, in a scroll container's own walk, the
        // padding is past its margin box where the flow has it (CSS
        // Overflow 3, 2.2: the alignment rectangle is laid out with no
        // relative offsets, and Blink's in-flow bounds with no transform;
        // css-overflow/scrollable-overflow-padding, scrollable-overflow-
        // transform-009), and where it is drawn it is overflow as any box
        // is, its border box with no padding past it (css-flexbox/overflow-
        // area-003). Only in a scroll container's own walk (`holder`): what
        // a clip lets past a box inside it is where that is drawn, and a
        // scrollable containing block is measured before any offset is
        // applied. A float drawn back into its scroller by a `translateY`
        // as far as its `top` took it out has the translation's 575px of
        // padding past it no more (css-overflow/float-with-relpos-and-
        // transform)
        let ox = 0;
        let oy = 0;
        if (holder !== null && child.kind !== 'inline') {
          if (child.style.position === 'relative') {
            [ox, oy] = relativeOffset(child);
          }
          if (transformed(child.style)) {
            const [tx, ty] = translationOf(child);
            ox += tx;
            oy += ty;
          }
        }
        // a box whose margins collapse through it sits past the margins
        // before it, and its margin box ends where they, collapsed with its
        // own, end (`COLLAPSED_END`)
        const end = COLLAPSED_END.get(child);
        const through = end !== undefined && collapsesThrough(child);
        let { marginTop, marginRight, marginBottom, marginLeft } = child;
        if (through) {
          marginTop = 0;
          marginBottom = Math.max(0, end);
        }
        if (mode) {
          const put = marginsPutBack(
            {
              style: child.style,
              marginTop,
              marginRight,
              marginBottom,
              marginLeft,
            },
            mode,
          );
          [marginTop, marginRight, marginBottom, marginLeft] = put;
        }
        // the end margin is the one away from the scroll origin, and as it
        // is: at the left of a right-to-left scroller
        const endLeft = origin?.endX === true;
        const endTop = origin?.endY === true;
        const x1 =
          child.x + dx - (endLeft ? marginLeft : Math.max(0, marginLeft));
        const y1 = child.y + dy - (endTop ? marginTop : Math.max(0, marginTop));
        const right = x2 + (endLeft ? Math.max(0, marginRight) : marginRight);
        const under = y2 + (endTop ? Math.max(0, marginBottom) : marginBottom);
        if (ox || oy) {
          take(child.x + dx, child.y + dy, x2, y2, false, true);
          take(x1 - ox, y1 - oy, right - ox, under - oy, false);
        } else take(x1, y1, right, under, false);
        // and its border box, where a negative one ends that inside it
        if (
          (endLeft ? marginLeft : marginRight) < 0 ||
          (endTop ? marginTop : marginBottom) < 0
        ) {
          take(child.x + dx, child.y + dy, x2, y2, false, true);
        }
      } else if (
        // of what the viewport scrolls (`viewportReach`), a box with no area
        // is none, as all three engines have it: an empty block moved 3em
        // over by its offset, and an empty absolute one off the screen,
        // brought a scrollbar up (WPT's css-display/run-in/run-in-contains-
        // relpos-block-001, the-dialog-element/top-layer-containing-block)
        !viewport ||
        (child.width > 0 && child.height > 0)
      ) {
        take(child.x + dx, child.y + dy, x2, y2, outOfFlow, true);
      }
    }
    // an outside marker hangs off its item's border box, at its start, and
    // is scrollable overflow where it reaches past the container's end: a
    // right-to-left item's to its right (css-lists/list-style-type-string-007)
    const marker = child.marker;
    const mark = marker?.image ?? marker?.layout;
    if (marker && mark && mark.width > 0) {
      take(
        marker.x + dx,
        marker.y + dy,
        marker.x + mark.width + dx,
        marker.y + mark.height + dy,
        outOfFlow,
        true,
      );
    }
    // what a box clips is its own to scroll; but what one that does not
    // scroll lets show past its padding box, out to its overflow clip edge,
    // reaches the scroll container as what it holds would
    if (clipsOverflow(child)) {
      // and what is in it positioned against something outside it is not
      // cut by it (an overflow clip is of what has the box in its
      // containing block chain), so it reaches as it would anywhere: an
      // absolute box in a block `height: 0; overflow: hidden` scrolled its
      // scroll container nowhere (WPT's position-absolute-under-non-
      // containing-stacking-context)
      for (const past of unclippedIn(child)) {
        walk(past, outOfFlow, margins, dx, dy);
      }
      const edge = clipEdgeOf(child);
      if (edge) {
        const inner = reachOf(
          left,
          child.lines,
          child.children,
          escaping,
          null,
          0,
        );
        const x1 = Math.max(
          edge.x1,
          Math.min(inner.leftmost, inner.plainLeftmost, inner.outLeftmost),
        );
        const y1 = Math.max(
          edge.y1,
          Math.min(inner.topmost, inner.plainTopmost, inner.outTopmost),
        );
        const x2 = Math.min(
          edge.x2,
          Math.max(inner.right, inner.plainRight, inner.outRight),
        );
        const y2 = Math.min(
          edge.y2,
          Math.max(inner.bottom, inner.plainBottom, inner.outBottom),
        );
        if (x2 > x1 && y2 > y1) {
          take(x1 + dx, y1 + dy, x2 + dx, y2 + dy, outOfFlow, true);
        } else if (y2 > y1 && edge.y2 === Infinity) {
          // all of it cut across, and it reaches down all the same where
          // only that axis clips, as Chromium has it (WPT's clip-003)
          const x = child.x + dx;
          take(x, y1 + dy, x + child.width, y2 + dy, outOfFlow, true);
        } else if (x2 > x1 && edge.x2 === Infinity) {
          const y = child.y + dy;
          take(x1 + dx, y, x2 + dx, y + child.height, outOfFlow, true);
        }
      }
      return;
    }
    // and what overflows a box of layout containment is ink, and no one's to
    // scroll (CSS Containment 2, 3.3)
    if (contained(child, CONTAIN_LAYOUT)) return;
    // each column of a multicol container is a box that overflows it, as wide
    // as a column whatever margins what is in it has (as Blink's fragments
    // are; WPT's css-multicol/multicol-overflowing-001)
    // — and one the columns about it cut has its rows down the strip, which
    // reach no further than its pieces do (multicol-fill-balance-020)
    if (child.style.columns) {
      const foot = COLUMN_PIECES.has(child)
        ? child.y + child.height + dy
        : Infinity;
      for (const row of COLUMN_BOXES.get(child) ?? []) {
        for (const x of row.lefts) {
          const x1 = child.contentX + x + dx;
          const y1 = child.contentY + row.top + dy;
          const y2 = Math.max(y1, Math.min(foot, y1 + row.height));
          take(x1, y1, x1 + row.width, y2, outOfFlow, true);
        }
      }
    }
    linesOf(child.lines, outOfFlow, dx, dy, true);
    for (const inner of child.children) walk(inner, outOfFlow, false, dx, dy);
    aside(child, outOfFlow, dy, true);
  };
  // and what a layout that stopped set aside, which reaches as far below
  // its holder's content as it did: the container's own content is where
  // it is scrolled to, and what is in it moved with it
  const aside = (
    holder: Box,
    outOfFlow: boolean,
    dy: number,
    plain = false,
  ) => {
    const reach = ASIDE_REACH.get(holder);
    if (reach !== undefined)
      take(
        left,
        holder.contentY + dy,
        left,
        holder.contentY + reach + dy,
        outOfFlow,
        plain,
      );
  };
  linesOf(lines, false, 0, 0, !inflow);
  for (const child of children) {
    grouped(() => walk(child, false, inflow && child !== unturned, 0, 0));
  }
  if (holder) aside(holder, false, holderDy, !inflow);
  return {
    right,
    bottom,
    plainRight,
    plainBottom,
    outRight,
    outBottom,
    leftmost,
    topmost,
    plainLeftmost,
    plainTopmost,
    outLeftmost,
    outTopmost,
  };
}

/**
 * A scroll container's scrollable containing block (CSS Position 4, 2.1):
 * its padding box, grown to the padding edge of its scrollable overflow
 * area — its in-flow content's margin boxes with its padding past them,
 * either way from its scroll origin — leaving out the boxes out of the
 * flow, and where relative offsets and transforms move what it holds,
 * which a layout has applied to none of it yet. In the device pixels its
 * boxes are laid out in, as its layout left them, with nothing scrolled.
 */
export function scrollableRect(
  box: Box,
  padding: { x: number; y: number; width: number; height: number },
): { x: number; y: number; width: number; height: number } {
  const {
    right,
    bottom,
    plainRight,
    plainBottom,
    leftmost,
    topmost,
    plainLeftmost,
    plainTopmost,
  } = reachOf(padding.x, box.lines, box.children, () => true, null, 0);
  const x1 = Math.min(
    padding.x,
    leftmost === Infinity ? padding.x : leftmost - box.padLeft,
    plainLeftmost,
  );
  const y1 = Math.min(
    padding.y,
    topmost === Infinity ? padding.y : topmost - box.padTop,
    plainTopmost,
  );
  const x2 = Math.max(
    padding.x + padding.width,
    right === -Infinity ? -Infinity : right + box.padRight,
    plainRight,
  );
  const y2 = Math.max(
    padding.y + padding.height,
    bottom === -Infinity ? -Infinity : bottom + box.padBottom,
    plainBottom,
  );
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

/**
 * How far the viewport's scrollable overflow reaches across, in the
 * document's coordinates (CSS Overflow 3, 2.2): the root box's margin box
 * and what it holds, as a scroll container's content is measured
 * (`reachOf`) — but for a box fixed to the viewport, which scrolls with
 * nothing. What the pane around the element scrolls across to; `right`
 * from the initial containing block's left, `left` how far what is in it
 * spills past that left.
 */
export function viewportReach(root: Box): {
  right: number;
  left: number;
  top: number;
  bottom: number;
} {
  const reach = reachOf(
    0,
    null,
    [root],
    (child) => child.style.position === 'fixed' && !containingBlockOf(child),
    null,
    0,
    null,
    true,
    null,
    true,
  );
  return {
    right: Math.max(
      reach.right === -Infinity ? 0 : reach.right,
      reach.plainRight === -Infinity ? 0 : reach.plainRight,
      reach.outRight === -Infinity ? 0 : reach.outRight,
    ),
    left: Math.max(
      0,
      reach.leftmost === Infinity ? 0 : -reach.leftmost,
      reach.plainLeftmost === Infinity ? 0 : -reach.plainLeftmost,
      reach.outLeftmost === Infinity ? 0 : -reach.outLeftmost,
    ),
    top: Math.max(
      0,
      reach.topmost === Infinity ? 0 : -reach.topmost,
      reach.plainTopmost === Infinity ? 0 : -reach.plainTopmost,
      reach.outTopmost === Infinity ? 0 : -reach.outTopmost,
    ),
    bottom: Math.max(
      reach.bottom === -Infinity ? 0 : reach.bottom,
      reach.plainBottom === -Infinity ? 0 : reach.plainBottom,
      reach.outBottom === -Infinity ? 0 : reach.outBottom,
    ),
  };
}

function extentOf(box: Box, at: ScrollOffset | undefined): Extent {
  let extent = extents.get(box);
  if (extent) return extent;
  // a box that does not scroll — `scrollWidth` of an `overflow: visible` or
  // a `clip` one — has no in-flow bounds, nor padding past them
  const scroller = isScroller(box);
  const left = box.x + box.borderLeft;
  const top = box.y + box.borderTop;
  const {
    outRight,
    outBottom,
    outLeftmost,
    outTopmost,
    plainBottom,
    plainTopmost,
    ...inFlow
  } = reachOf(
    left,
    box.lines,
    box.children,
    (child) => staysPut(child, box),
    box,
    -(at?.y ?? 0),
    null,
    scroller,
    scroller ? originOf(box, left, top, at) : null,
  );
  const shift = { x: at?.x ?? 0, y: at?.y ?? 0 };
  let { right, bottom, leftmost, topmost, plainRight, plainLeftmost } = inFlow;
  // and a multicol container's own columns, each a box as wide as a column
  // whatever is in it, as a nested one's are (`reachOf`; WPT's
  // column-scroll-marker-003)
  for (const row of COLUMN_BOXES.get(box) ?? []) {
    for (const x of row.lefts) {
      const at = box.contentX + x - shift.x;
      plainLeftmost = Math.min(plainLeftmost, at);
      plainRight = Math.max(plainRight, at + row.width);
    }
  }
  // and a scroll container's grid tracks, whatever is in them: its areas
  // are what its content is aligned in (CSS Overflow 3, 2.2)
  const tracks = scroller ? gridReach(box) : null;
  if (tracks) {
    leftmost = Math.min(leftmost, tracks.x1 - shift.x);
    topmost = Math.min(topmost, tracks.y1 - shift.y);
    right = Math.max(right, tracks.x2 - shift.x);
    bottom = Math.max(bottom, tracks.y2 - shift.y);
  }
  // the end padding is past the in-flow content, and the out-of-flow boxes
  // reach as far as they reach
  const width = Math.max(
    right === -Infinity ? 0 : right + shift.x - left + box.padRight,
    plainRight === -Infinity ? 0 : plainRight + shift.x - left,
    outRight === -Infinity ? 0 : outRight + shift.x - left,
  );
  const height = Math.max(
    bottom === -Infinity ? 0 : bottom + shift.y - top + box.padBottom,
    plainBottom === -Infinity ? 0 : plainBottom + shift.y - top,
    outBottom === -Infinity ? 0 : outBottom + shift.y - top,
  );
  // past the left and the top, with the start padding there: the end
  // padding of an origin at the right or the bottom
  const spill = (
    edge: number,
    least: number,
    plainLeast: number,
    outLeast: number,
    pad: number,
    by: number,
  ) =>
    Math.max(
      0,
      least === Infinity ? 0 : edge - (least + by - pad),
      plainLeast === Infinity ? 0 : edge - (plainLeast + by),
      outLeast === Infinity ? 0 : edge - (outLeast + by),
    );
  extent = {
    width,
    height,
    left: spill(
      left,
      leftmost,
      plainLeftmost,
      outLeftmost,
      box.padLeft,
      shift.x,
    ),
    top: spill(top, topmost, plainTopmost, outTopmost, box.padTop, shift.y),
  };
  extents.set(box, extent);
  return extent;
}

/** Where a grid container's tracks reach, in the document's coordinates at
 *  no scroll; null for a box that is no grid, or has none. */
function gridReach(
  box: Box,
): { x1: number; y1: number; x2: number; y2: number } | null {
  const tracks = box.style.grid ? GRID_TRACKS.get(box) : undefined;
  if (!tracks?.cols.length || !tracks.rows.length) return null;
  const { cols, rows, mirror } = tracks;
  const left = cols[0][0];
  const right = cols[cols.length - 1][1];
  const top = rows[0][0];
  const bottom = rows[rows.length - 1][1];
  // in a frame whose blocks were put back across, its rows were with them
  const down = framed.any ? ROWS_MIRRORED.get(box) : undefined;
  return {
    x1: box.contentX + (mirror === undefined ? left : mirror - right),
    x2: box.contentX + (mirror === undefined ? right : mirror - left),
    y1: box.contentY + (down === undefined ? top : down - bottom),
    y2: box.contentY + (down === undefined ? bottom : down - top),
  };
}

/**
 * A scroll container's bar on one axis, in the device pixels its boxes are
 * laid out in: the track it runs in and the thumb, which is drawn over the
 * content as an overlay bar is, the way core draws a pane's
 * (`scrollbarGeometry`), so a document's lists and the pane around it look
 * alike.
 */
export interface ScrollBar {
  axis: 'x' | 'y';
  trackStart: number;
  trackLength: number;
  thumbStart: number;
  thumbLength: number;
  /** Where the bar is across the axis, and how thick. */
  crossStart: number;
  thickness: number;
  /** How far the thumb and the content can travel. */
  travel: number;
  range: number;
  /** The track of a classic bar, as wide as the room it takes
   *  (`gutters.ts`), which is drawn under the thumb; none for one that is
   *  drawn over the content. */
  track?: { x: number; y: number; width: number; height: number };
}

/** Which bars an `auto` box showed as it was last laid out, 1 for the one
 *  along its bottom and 2 for the one down its side: by its element, which a
 *  build keeps. */
const AUTO_BARS = new WeakMap<Element, number>();

/** The boxes laid out in the pass under way that show a bar only where what
 *  they hold overflows (`settleBars`). */
let autoBarred = new Set<Box>();

/**
 * Take the room a box's classic scrollbars need out of it, inside its border
 * (`gutters.ts`; CSS Overflow 3, 3.2 and 3.3), as its edges are resolved: a
 * bar down the side the page has at its right, or its left where it reads
 * right to left, and one along its bottom, each where its `overflow` is
 * `scroll`, or is `auto` and what it held overflowed as it was last laid
 * out; and what `scrollbar-gutter: stable` keeps for the bar its content's
 * lines run up to, on both sides under `both-edges`.
 */
export function takeGutter(box: Box): void {
  const bars = gutters.bars;
  const style = box.style;
  if (!bars || !scrolls(style)) return;
  const was = gutters.any ? GUTTERS.get(box) : undefined;
  let gutter: Gutter | null = null;
  if (
    style.scrollbarWidth !== 'none' &&
    box.kind !== 'replaced' &&
    isScroller(box)
  ) {
    const auto = style.overflowX === 'auto' || style.overflowY === 'auto';
    if (auto) autoBarred.add(box);
    const shown = auto ? (AUTO_BARS.get(scrollElementOf(box)!) ?? 0) : 0;
    let x = style.overflowX === 'scroll' || (shown & 1) !== 0;
    let y = style.overflowY === 'scroll' || (shown & 2) !== 0;
    const turns = framed.any ? quarterTurnsOf(box) : 0;
    const keeps = style.passive?.['scrollbar-gutter'];
    // the bar at the end of its lines: down its side where they run across
    // the page, and along its bottom where they run down it
    const across = style.writingMode === 'horizontal-tb';
    const stable =
      typeof keeps === 'string' && keeps.startsWith('stable')
        ? across === (turns % 2 === 0)
          ? 'y'
          : 'x'
        : null;
    if (x || y || stable) {
      const hidden = bars.hidden(box);
      if (hidden.x) x = false;
      if (hidden.y) y = false;
      const size = style.scrollbarWidth === 'thin' ? bars.thin : bars.thickness;
      const takesX = x || (stable === 'x' && !hidden.x);
      const takesY = y || (stable === 'y' && !hidden.y);
      if (takesX || takesY) {
        gutter = {
          ...NO_GUTTER,
          x,
          y,
          comesX: x && style.overflowX !== 'scroll' && stable !== 'x',
          comesY: y && style.overflowY !== 'scroll' && stable !== 'y',
        };
        const both = keeps === 'stable both-edges';
        // the page's right for the bar that runs down the page and its
        // bottom for the other, on whichever side of the box a frame of a
        // writing mode has them (`scrollBarsOf`)
        if (takesY) {
          const left =
            turns === 0
              ? across && style.direction === 'rtl'
              : turns === 2 || turns === 3;
          gutter.atLeft = left;
          const wide = hidden.width ?? size;
          if (left || (both && stable === 'y')) gutter.left = wide;
          if (!left || (both && stable === 'y')) gutter.right = wide;
        }
        if (takesX) {
          const top = turns === 1 || turns === 2;
          gutter.atTop = top;
          const tall = hidden.height ?? size;
          if (top || (both && stable === 'x')) gutter.top = tall;
          if (!top || (both && stable === 'x')) gutter.bottom = tall;
        }
      }
    }
  }
  if (!gutter) {
    if (was) GUTTERS.delete(box);
    return;
  }
  // no more than a size of the box's own has room for, so that a box of no
  // height with a bar along its bottom is of none (WPT's
  // overflow-rtl-scroll-left)
  const wide = roomOf(box, style.width, style.minWidth, box.horizontalExtra);
  if (wide < gutter.left + gutter.right) {
    gutter.left = Math.min(gutter.left, wide);
    gutter.right = Math.min(gutter.right, wide - gutter.left);
  }
  const tall = roomOf(box, style.height, style.minHeight, box.verticalExtra);
  if (tall < gutter.top + gutter.bottom) {
    gutter.top = Math.min(gutter.top, tall);
    gutter.bottom = Math.min(gutter.bottom, tall - gutter.top);
  }
  gutters.any = true;
  GUTTERS.set(box, gutter);
  box.borderTop += gutter.top;
  box.borderRight += gutter.right;
  box.borderBottom += gutter.bottom;
  box.borderLeft += gutter.left;
}

/** How much a box's content has across or down of a size of its own that is
 *  a length, its padding and its border being `extra`; without end where it
 *  has none. */
function roomOf(box: Box, size: Len, least: Len, extra: number): number {
  if (typeof size !== 'number') return Infinity;
  const set = typeof least === 'number' ? Math.max(size, least) : size;
  return Math.max(0, box.style.boxSizing === 'border-box' ? set - extra : set);
}

/** Whether a bar shows where `content` is what is scrolled along it,
 *  `client` the scrollport's size with the bars there are, `other` the room
 *  the bar across from it takes, and `shows` whether it shows now. One that
 *  shows goes only where `drops` says. */
function barNeeded(
  shows: boolean,
  content: number,
  client: number,
  drops: boolean,
): boolean {
  if (content > client + 0.5) return true;
  return shows && !drops;
}

/** Which bars an `auto` box that shows `was` of them shows for what it
 *  holds, 1 across and 2 down: the ones that overflow, on either axis, and
 *  not one that is there only because the other is. One that shows goes
 *  only where `drops` is true. */
function autoBarsFor(box: Box, was: number, drops: boolean): number {
  const state = scrollStateOf(box);
  const gutter = GUTTERS.get(box) ?? NO_GUTTER;
  const autoX = box.style.overflowX === 'auto';
  const autoY = box.style.overflowY === 'auto';
  // and none on a box of no size across from it, whose contents nobody
  // sees: a bar would make it one (Blink's `ComputeScrollbarExistence`;
  // WPT's scrollbar-empty-002)
  let x =
    autoX &&
    state.clientHeight + gutter.top + gutter.bottom > 0 &&
    barNeeded((was & 1) !== 0, state.width, state.clientWidth, drops);
  let y =
    autoY &&
    state.clientWidth + gutter.left + gutter.right > 0 &&
    barNeeded((was & 2) !== 0, state.height, state.clientHeight, drops);
  if (
    was === 3 &&
    drops &&
    state.width <= state.clientWidth + gutter.left + gutter.right + 0.5 &&
    state.height <= state.clientHeight + gutter.top + gutter.bottom + 0.5
  ) {
    x = false;
    y = false;
  }
  return (x ? 1 : 0) | (y ? 2 : 0);
}

/**
 * The classic bars an `auto` box's content asks for as it stands, or null
 * for a box a layout asks none of (`takeGutter`). What moves in it with no
 * layout, by a transform taken in place, is compared by this: a bar that
 * comes or goes takes or gives room, which only a layout does.
 */
export function autoBarsWanted(box: Box): number | null {
  const style = box.style;
  if (style.overflowX !== 'auto' && style.overflowY !== 'auto') return null;
  if (style.scrollbarWidth === 'none' || box.kind === 'replaced') return null;
  if (!isScroller(box)) return null;
  return autoBarsFor(box, AUTO_BARS.get(scrollElementOf(box)!) ?? 0, true);
}

/** Whether two readings of a container's bars draw the same thumbs. */
export function sameThumbs(
  a: readonly ScrollBar[],
  b: readonly ScrollBar[],
): boolean {
  return (
    a.length === b.length &&
    a.every((bar, i) => {
      const to = b[i];
      return (
        bar.axis === to.axis &&
        bar.thumbStart === to.thumbStart &&
        bar.thumbLength === to.thumbLength &&
        bar.crossStart === to.crossStart &&
        bar.thickness === to.thickness
      );
    })
  );
}

/**
 * Work out again which bars the boxes the last pass laid out show, and the
 * viewport, where their `overflow` is `auto`: the ones that overflow, on
 * either axis, and not one that is there only because the other is. The
 * boxes whose bars changed, for the document to be laid out again with, or
 * null where none did. A bar that shows goes only where `drops` is true.
 */
export function settleBars(
  tree: BoxTree,
  document: { width: number; height: number },
  viewportHeight: number,
  drops: boolean,
): Box[] | null {
  const seen = autoBarred;
  autoBarred = new Set();
  const moved: Box[] = [];
  const decided = tree.classicBars?.decided;
  for (const box of seen) {
    if (decided && box.el === decided) continue;
    const was = AUTO_BARS.get(scrollElementOf(box)!) ?? 0;
    const now = autoBarsFor(box, was, drops);
    if (now === was) continue;
    AUTO_BARS.set(scrollElementOf(box)!, now);
    moved.push(box);
  }
  const viewport = tree.classicBars?.viewport;
  let turned = false;
  if (viewport) {
    const gutter = viewportGutter(tree);
    const flow = tree.viewportOverflow;
    const across = viewportAcross(tree) - gutter.left - gutter.right;
    const down = viewportHeight - gutter.bottom;
    let x =
      flow.x === 'auto' &&
      barNeeded(viewport.overflowsX, document.width, across, drops);
    let y =
      flow.y === 'auto' &&
      barNeeded(viewport.overflowsY, document.height, down, drops);
    // each there for the other alone, as a box's are
    if (
      drops &&
      viewport.overflowsX &&
      viewport.overflowsY &&
      document.width <= viewportAcross(tree) + 0.5 &&
      document.height <= viewportHeight + 0.5
    ) {
      x = false;
      y = false;
    }
    if (x !== viewport.overflowsX || y !== viewport.overflowsY) {
      viewport.overflowsX = x;
      viewport.overflowsY = y;
      turned = true;
    }
  }
  return moved.length || turned ? moved : null;
}

/** How wide the viewport a tree was last laid out in is, its bars in it. */
const VIEWPORT_ACROSS = new WeakMap<BoxTree, number>();

function viewportAcross(tree: BoxTree): number {
  return VIEWPORT_ACROSS.get(tree) ?? 0;
}

/** The room the viewport's classic bars take of a layout `width` across,
 *  noted for `settleBars`. */
export function takeViewportGutter(tree: BoxTree, width: number): Gutter {
  if (!tree.classicBars) return NO_GUTTER;
  VIEWPORT_ACROSS.set(tree, width);
  return viewportGutter(tree);
}

/**
 * What of the viewport its classic scrollbars take whatever the document
 * comes to: a bar its root element's `overflow: scroll` always shows, and a
 * gutter `scrollbar-gutter: stable` keeps, both of them under `both-edges`.
 * The viewport units leave it out, and not the room of a bar that comes and
 * goes, since what they size would decide whether it does (CSS Values 4,
 * 6.1.2; WPT's viewport-units-scrollbars-* and viewport-units-gutter-*).
 */
export function viewportReserve(tree: BoxTree): {
  width: number;
  height: number;
} {
  const bars = tree.classicBars;
  const viewport = bars?.viewport;
  if (!bars || !viewport || viewport.width === 'none') return NO_ROOM;
  // nor the page's own, whatever their size, which no engine leaves out
  // (WPT's viewport-units-scrollbars-custom-001)
  if (viewport.hidden.own) return NO_ROOM;
  const flow = tree.viewportOverflow;
  const { gutter, vertical } = viewport;
  const size = viewport.width === 'thin' ? bars.thin : bars.thickness;
  const stable = gutter.startsWith('stable');
  const kept = gutter === 'stable both-edges' ? 2 * size : size;
  const width = stable && !vertical ? kept : flow.y === 'scroll' ? size : 0;
  const height = stable && vertical ? kept : flow.x === 'scroll' ? size : 0;
  return width || height ? { width, height } : NO_ROOM;
}

const NO_ROOM = { width: 0, height: 0 };

/** The room the viewport's classic scrollbars take, and which show: what
 *  its root element's `overflow`, or its body's, `scrollbar-gutter` and
 *  `scrollbar-width` say (CSS Overflow 3, 3.3; CSS Scrollbars 1). */
export function viewportGutter(tree: BoxTree): Gutter {
  const bars = tree.classicBars;
  const viewport = bars?.viewport;
  if (!bars || !viewport || viewport.width === 'none') return NO_GUTTER;
  const flow = tree.viewportOverflow;
  const x = (flow.x === 'scroll' || viewport.overflowsX) && !viewport.hidden.x;
  const y = (flow.y === 'scroll' || viewport.overflowsY) && !viewport.hidden.y;
  const { hidden, vertical } = viewport;
  const stable = viewport.gutter.startsWith('stable');
  const down = y || (stable && !vertical && !hidden.y);
  const along = x || (stable && vertical && !hidden.x);
  if (!down && !along) return NO_GUTTER;
  const size = viewport.width === 'thin' ? bars.thin : bars.thickness;
  return {
    ...NO_GUTTER,
    x,
    y,
    right: down ? (hidden.width ?? size) : 0,
    bottom: along ? (hidden.height ?? size) : 0,
  };
}

/** Core's bar: 6 logical pixels thick (4 where `scrollbar-width: thin`),
 *  2 in from the edge, its thumb no shorter than 20. */
const BAR = 6;
const THIN_BAR = 4;
const BAR_INSET = 2;
const MIN_THUMB = 20;
/** How far past the drawn bar a press still takes it: the bar is thin,
 *  the pointer's target is not (core's `SCROLLBAR_SLOP`). */
const BAR_SLOP = 4;

/**
 * Where a scroll container's bars can be, whatever its content reaches: a
 * strip as thick as a bar and its inset along each edge of its padding
 * box, in the coordinates its rect is in. A layout that changes how far
 * what it holds reaches shows, moves or takes away its bars without
 * changing its rect, its style or its ink, so what claims a change in it
 * claims these too (`HtmlViewNode._claimBarsAround`). Each edge, since a
 * frame of a writing mode draws them on the sides the page has at its
 * right and bottom. Empty for a box no wheel scrolls or that draws none.
 */
export function barStrips(
  box: Box,
  scale: number,
): { x: number; y: number; width: number; height: number }[] {
  if (!isScroller(box) || box.style.scrollbarWidth === 'none') return [];
  if (!wheelScrolls(box, 'x') && !wheelScrolls(box, 'y')) return [];
  // and a classic one's room is outside what its border leaves
  const gutter = (gutters.any && GUTTERS.get(box)) || NO_GUTTER;
  const t =
    1 * scale +
    Math.max(
      (BAR + BAR_INSET) * scale,
      gutter.top,
      gutter.right,
      gutter.bottom,
      gutter.left,
    );
  const x = box.x + box.borderLeft - gutter.left;
  const y = box.y + box.borderTop - gutter.top;
  const w = Math.max(0, box.x + box.width - box.borderRight + gutter.right - x);
  const h = Math.max(
    0,
    box.y + box.height - box.borderBottom + gutter.bottom - y,
  );
  if (!(w > 0 && h > 0)) return [];
  const a = Math.min(t, w);
  const b = Math.min(t, h);
  return [
    { x: x + w - a, y, width: a, height: h },
    { x, y: y + h - b, width: w, height: b },
    { x, y, width: a, height: h },
    { x, y, width: w, height: b },
  ];
}

/**
 * The bars a scroll container draws: on each axis whose `overflow` the user
 * may scroll (`auto`, `scroll`) and whose content overflows, but where
 * `scrollbar-width: none` or a page's `::-webkit-scrollbar` (`hiddenOf`)
 * hides it. Each stops short of the other's corner where both show.
 *
 * Asked in the order the answers cost: the style, then the extent, a walk of
 * what the container holds once a layout, then `hiddenOf`, a selector match
 * every time. So `overflow: hidden`, which a script may scroll and which no
 * bar shows on, costs a style read however much it holds, and a paint never
 * measures it: `scrollStateOf` does, for what reads `scrollHeight`.
 */
export function scrollBarsOf(
  box: Box,
  scale: number,
  hiddenOf?: (box: Box) => { x: boolean; y: boolean },
  /** Whether the document's bars are classic, which its layout made room
   *  for: what shows is what took it. */
  classic = false,
): ScrollBar[] {
  if (classic) {
    const gutter = gutters.any ? GUTTERS.get(box) : undefined;
    if (!gutter || (!gutter.x && !gutter.y)) return [];
    const state = scrollStateOf(box);
    return classicBarsIn(
      {
        x: box.x + box.borderLeft - gutter.left,
        y: box.y + box.borderTop - gutter.top,
        width: box.width - box.borderLeft - box.borderRight,
        height: box.height - box.borderTop - box.borderBottom,
      },
      gutter,
      state,
      scale,
    );
  }
  const wheelX = wheelScrolls(box, 'x');
  const wheelY = wheelScrolls(box, 'y');
  if (!wheelX && !wheelY) return [];
  if (!isScroller(box) || box.style.scrollbarWidth === 'none') return [];
  const state = scrollStateOf(box);
  const overflowsX = wheelX && state.width > state.clientWidth + 0.5;
  const overflowsY = wheelY && state.height > state.clientHeight + 0.5;
  if (!overflowsX && !overflowsY) return [];
  const hidden = hiddenOf?.(box);
  const x = overflowsX && !hidden?.x;
  const y = overflowsY && !hidden?.y;
  const thickness =
    (box.style.scrollbarWidth === 'thin' ? THIN_BAR : BAR) * scale;
  const inset = BAR_INSET * scale;
  const left = box.x + box.borderLeft;
  const top = box.y + box.borderTop;
  const bars: ScrollBar[] = [];
  const bar = (axis: 'x' | 'y'): ScrollBar | null => {
    const horizontal = axis === 'x';
    const viewport = horizontal ? state.clientWidth : state.clientHeight;
    const content = horizontal ? state.width : state.height;
    const crossSize = horizontal ? state.clientHeight : state.clientWidth;
    if (crossSize < thickness + inset) return null;
    const shorten = (horizontal ? y : x) ? thickness + inset : 0;
    const length = viewport - shorten;
    if (length <= 0) return null;
    const thumbLength = Math.min(
      length,
      Math.max(MIN_THUMB * scale, (length * length) / content),
    );
    const range = content - viewport;
    const travel = Math.max(0, length - thumbLength);
    const scroll = horizontal ? state.x : state.y;
    const trackStart = horizontal ? left : top;
    return {
      axis,
      trackStart,
      trackLength: length,
      thumbStart: trackStart + (range > 0 ? (scroll / range) * travel : 0),
      thumbLength,
      crossStart: (horizontal ? top : left) + crossSize - thickness - inset,
      thickness,
      travel,
      range,
    };
  };
  if (y) {
    const b = bar('y');
    if (b) bars.push(b);
  }
  if (x) {
    const b = bar('x');
    if (b) bars.push(b);
  }
  // in a frame of a writing mode, whose turn draws them on the page: each
  // on the side of the box the page has at its right or its bottom. Its
  // thumb stays: how far the box is scrolled is in the frame's axes too, so
  // the turn puts the thumb where it puts what the box shows
  const turns = framed.any ? quarterTurnsOf(box) : 0;
  if (turns) {
    const flips = (axis: 'x' | 'y'): boolean =>
      turns !== (axis === 'x' ? 3 : 1);
    for (const b of bars) {
      if (flips(b.axis)) {
        const from = b.axis === 'x' ? top : left;
        const size = b.axis === 'x' ? state.clientHeight : state.clientWidth;
        b.crossStart = 2 * from + size - b.crossStart - b.thickness;
      }
      // and it stops short of the other's corner, which is where its track
      // starts once the other is on that side
      if (bars.length === 2 && flips(b.axis === 'x' ? 'y' : 'x')) {
        b.trackStart += thickness + inset;
        b.thumbStart += thickness + inset;
      }
    }
  }
  return bars;
}

/** How far inside a classic bar's track its thumb is. */
const CLASSIC_INSET = 3;

/**
 * The classic bars around a scrollport: `port` its corner with the room at
 * its left and top taken off, and the size of what shows its content, and
 * `gutter` that room. Each is a track beside the content, there whether or
 * not there is anything to scroll, and a thumb in it where there is.
 */
export function classicBarsIn(
  port: { x: number; y: number; width: number; height: number },
  gutter: Gutter,
  state: { x: number; y: number; width: number; height: number },
  scale: number,
): ScrollBar[] {
  const left = port.x + gutter.left;
  const top = port.y + gutter.top;
  const width = Math.max(0, port.width);
  const height = Math.max(0, port.height);
  const out: ScrollBar[] = [];
  const add = (
    axis: 'x' | 'y',
    track: { x: number; y: number; width: number; height: number },
  ): void => {
    const along = axis === 'x';
    const length = along ? track.width : track.height;
    const across = along ? track.height : track.width;
    if (!(length > 0 && across > 0)) return;
    const content = along ? state.width : state.height;
    const range = Math.max(0, content - length);
    const thumbLength =
      range > 0.5
        ? Math.min(length, Math.max(MIN_THUMB * scale, length ** 2 / content))
        : 0;
    const travel = length - thumbLength;
    const at = range > 0.5 ? ((along ? state.x : state.y) / range) * travel : 0;
    const trackStart = along ? track.x : track.y;
    const inset = Math.min(CLASSIC_INSET * scale, across / 3);
    out.push({
      axis,
      trackStart,
      trackLength: length,
      thumbStart: trackStart + at,
      thumbLength,
      crossStart: (along ? track.y : track.x) + inset,
      thickness: across - 2 * inset,
      travel,
      range,
      track,
    });
  };
  if (gutter.y) {
    const size = gutter.atLeft ? gutter.left : gutter.right;
    add('y', {
      x: gutter.atLeft ? port.x : left + width,
      y: top,
      width: size,
      height,
    });
  }
  if (gutter.x) {
    const size = gutter.atTop ? gutter.top : gutter.bottom;
    add('x', {
      x: left,
      y: gutter.atTop ? port.y : top + height,
      width,
      height: size,
    });
  }
  return out;
}

/** A bar's thumb as a rectangle. */
export function thumbRect(bar: ScrollBar): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  return bar.axis === 'x'
    ? {
        x: bar.thumbStart,
        y: bar.crossStart,
        width: bar.thumbLength,
        height: bar.thickness,
      }
    : {
        x: bar.crossStart,
        y: bar.thumbStart,
        width: bar.thickness,
        height: bar.thumbLength,
      };
}

/** Whether a point is on a bar, within a slop of it, and on its thumb or
 *  its track. */
export function scrollBarHit(
  bar: ScrollBar,
  x: number,
  y: number,
  scale: number,
): 'thumb' | 'track' | null {
  const across = bar.axis === 'x' ? y : x;
  const along = bar.axis === 'x' ? x : y;
  const slop = BAR_SLOP * scale;
  if (
    across < bar.crossStart - slop ||
    across > bar.crossStart + bar.thickness + slop
  ) {
    return null;
  }
  if (along < bar.trackStart || along > bar.trackStart + bar.trackLength) {
    return null;
  }
  return along >= bar.thumbStart && along <= bar.thumbStart + bar.thumbLength
    ? 'thumb'
    : 'track';
}

/** Each anchor-positioned box and the box of its default anchor, by the
 *  root of the tree they were laid out in (`noteDefaultAnchor`). */
const DEFAULT_ANCHORS = new WeakMap<
  Box,
  Map<Box, { anchor: Box; x: boolean; y: boolean }>
>();

/** A layout begins resolving anchors in the tree under `root`: what the
 *  last one noted is of boxes it may have replaced. */
export function clearDefaultAnchors(root: Box): void {
  DEFAULT_ANCHORS.delete(root);
  READ_ANCHORS.delete(root);
  VISIBILITY.delete(root);
  ANCHOR_SCROLLS.delete(root);
}

/** Each box `position-visibility` may hide, by the root of its tree:
 *  whether it overflowed its containing block where layout placed it, and
 *  whether it refers to a default anchor it has none of (`anchor-valid`). */
const VISIBILITY = new WeakMap<
  Box,
  Map<Box, { overflows: boolean; invalid: boolean }>
>();

/** Layout placed a box `position-visibility` may hide. */
export function noteVisibility(
  root: Box,
  box: Box,
  overflows: boolean,
  invalid?: boolean,
): void {
  let map = VISIBILITY.get(root);
  if (!map) VISIBILITY.set(root, (map = new Map()));
  map.set(box, {
    overflows,
    invalid: invalid ?? map.get(box)?.invalid ?? false,
  });
}

/**
 * Which boxes `position-visibility` hides now (CSS Anchor Positioning 1,
 * 5.4), strongly — passed over by paint and by the paint bounds, as a box
 * past a clamp point is (`CLAMPED`): one with `no-overflow` that
 * overflowed its containing block, and one with `anchors-visible` whose
 * default anchor a box between the two clips away entirely — or the
 * viewport does, for a box fixed to it whose anchor the pane scrolls,
 * given where the pane has it (`viewport`, in the document's device
 * pixels). The boxes that were hidden or shown by it.
 */
export function positionVisibilityBoxes(root: Box): Box[] {
  return [...(VISIBILITY.get(root)?.keys() ?? [])];
}

/** The boxes `position-visibility` hides, which are hidden as `visibility`
 *  hides one: still there, and reached by what scrolls them, where a box past
 *  a clamp point is nowhere (WPT's anchor-scroll-011). */
const UNSEEN = new WeakSet<Box>();

export function updatePositionVisibility(
  root: Box,
  viewport: Viewport | null = null,
): Box[] {
  const map = VISIBILITY.get(root);
  if (!map?.size) return [];
  const anchors = DEFAULT_ANCHORS.get(root);
  const scrolled = ANCHOR_SCROLLS.get(root);
  const changed: Box[] = [];
  for (const [box, { overflows, invalid }] of map) {
    const bits = box.style.positionVisibility;
    const anchor = anchors?.get(box)?.anchor;
    const hidden =
      (!!(bits & 4) && invalid) ||
      (!!(bits & 2) && overflows) ||
      (!!(bits & 1) &&
        !!anchor &&
        (invisible(anchor) ||
          clippedAway(anchor, box) ||
          (scrolled?.get(box)?.pane === 1 &&
            !!viewport &&
            // on the axes it follows its anchor on: where it does not, the
            // pane's scroll is no clip between them, as Chromium has it
            anchor.kind !== 'inline' &&
            outside(
              // a rect in a frame of a writing mode is in the frame's axes
              (framed.any && frameOf(anchor) !== null
                ? onPage(anchor, {
                    x: anchor.x,
                    y: anchor.y,
                    width: anchor.width,
                    height: anchor.height,
                  })
                : anchor) as Box,
              viewport,
              scrolled.get(box)!,
            ))));
    if (hidden === CLAMPED.has(box)) continue;
    if (hidden) {
      clampBox(box);
      UNSEEN.add(box);
    } else {
      unclampBox(box);
      UNSEEN.delete(box);
    }
    changed.push(box);
  }
  return changed;
}

/** Whether an anchor is not seen however it is placed (CSS Anchor
 *  Positioning 1, 5.4): `visibility` hides it, or it is in a box hidden
 *  already — by `position-visibility`, an anchored box whose own anchor is
 *  gone, which a box anchored to it goes with in turn, the boxes before it
 *  in the order they are laid out having been asked first. */
function invisible(anchor: Box): boolean {
  if (anchor.style.visibility !== 'visible') return true;
  for (let at: Box | null = anchor; at; at = at.parent) {
    if (CLAMPED.has(at)) return true;
  }
  return false;
}

/** Whether a box is wholly outside a rectangle — but for one of no size,
 *  which is outside nothing it is on the edge of. */
function outside(
  anchor: Box,
  r: { x: number; y: number; width: number; height: number },
  axes: { x: boolean; y: boolean } = { x: true, y: true },
): boolean {
  if (anchor.kind === 'inline') return false;
  return (
    (axes.x && (anchor.x >= r.x + r.width || anchor.x + anchor.width <= r.x)) ||
    (axes.y && (anchor.y >= r.y + r.height || anchor.y + anchor.height <= r.y))
  );
}

/** Whether a box that clips what overflows it, between an anchor and the
 *  containing block of the box it anchors, leaves nothing of the anchor. */
function clippedAway(anchor: Box, box: Box): boolean {
  // an inline box has no rectangle of its own to cut, only its lines'
  if (anchor.kind === 'inline') return false;
  const cb = containingBlockOf(box);
  // up the anchor's chain of containing blocks: a box positioned out of a
  // clip is not cut by it
  const up = (b: Box): Box | null =>
    b.style.position === 'absolute' || b.style.position === 'fixed'
      ? containingBlockOf(b)
      : b.parent;
  // each on the page where a frame of a writing mode is between them, whose
  // axes are its own
  const nested = framed.any && frameOf(anchor) !== null;
  const seen = nested
    ? onPage(anchor, {
        x: anchor.x,
        y: anchor.y,
        width: anchor.width,
        height: anchor.height,
      })
    : anchor;
  for (let at = up(anchor); at && at !== cb; at = up(at)) {
    if (!clipsOverflow(at)) continue;
    const clip = {
      x: at.x + at.borderLeft,
      y: at.y + at.borderTop,
      width: at.width - at.borderLeft - at.borderRight,
      height: at.height - at.borderTop - at.borderBottom,
    };
    if (outside(seen as Box, nested ? onPage(at, clip) : clip)) return true;
  }
  return false;
}

/** Every anchor a placement read where it was, with the containing block
 *  of each box placed against it, by the root of its tree: what a
 *  transform that changes in place moves out from under the boxes placed
 *  against it (`movesAnchors`). */
const READ_ANCHORS = new WeakMap<Box, Map<Box, Set<Box | null>>>();

/** Layout placed a box against `anchor` where it was then. */
export function noteAnchorRead(
  root: Box,
  anchor: Box,
  containing: Box | null,
): void {
  let map = READ_ANCHORS.get(root);
  if (!map) READ_ANCHORS.set(root, (map = new Map()));
  let blocks = map.get(anchor);
  if (!blocks) map.set(anchor, (blocks = new Set()));
  blocks.add(containing);
}

/**
 * Whether `box` is, or holds, an anchor some placement read, and is inside
 * the containing block of the box placed against it — whose transform
 * moving it moves where that box goes (CSS Anchor Positioning 1, 2: an
 * anchor's position includes its transforms, and those of the boxes around
 * it up to that containing block, `movedAnchorRect`). One at or around the
 * containing block moves the anchor and what is placed against it as one:
 * a slide deck slides in a slide that holds a demonstration of anchors,
 * and every frame of the slide laid the whole document out.
 */
export function movesAnchors(root: Box, box: Box): boolean {
  const map = READ_ANCHORS.get(root);
  if (!map) return false;
  for (const [anchor, blocks] of map) {
    for (const containing of blocks) {
      for (
        let at: Box | null = anchor;
        at && at !== containing;
        at = at.parent
      ) {
        if (at === box) return true;
      }
    }
  }
  return false;
}

/** Layout placed `box` against `anchor`, its default anchor, across
 *  where `x` and down where `y`: the axes its scroll moves it on. */
export function noteDefaultAnchor(
  root: Box,
  box: Box,
  anchor: Box,
  x: boolean,
  y: boolean,
): void {
  let map = DEFAULT_ANCHORS.get(root);
  if (!map) DEFAULT_ANCHORS.set(root, (map = new Map()));
  map.set(box, { anchor, x, y });
}

/** The axes a box was last noted to follow its default anchor on
 *  (`noteDefaultAnchor`), or null where it has none. */
export function defaultAnchorOf(
  root: Box,
  box: Box,
): { anchor: Box; x: boolean; y: boolean } | null {
  return DEFAULT_ANCHORS.get(root)?.get(box) ?? null;
}

/** Whether a scroll container's scroll moves a box: inside it, and not
 *  positioned against something outside it on the way down. */
function movedBy(scroller: Box, b: Box): boolean {
  for (let at: Box | null = b; at; at = at.parent) {
    if (at === scroller) return true;
    if (at.parent === scroller && escapes(at, scroller)) return false;
    if (at.outOfFlow && !holds(scroller, containingBlockOf(at))) return false;
  }
  return false;
}

/** The boxes anchored to something inside `scroller`, that are outside it
 *  themselves: what its scroll moves with their anchors — and what is
 *  anchored to those in turn (`followersOf`). */
export function anchoredAcross(
  scroller: Box,
): { box: Box; x: boolean; y: boolean }[] {
  return followersOf(
    scroller,
    (anchor, anchored) =>
      anchor !== scroller &&
      movedBy(scroller, anchor) &&
      !movedBy(scroller, anchored),
  );
}

/** The boxes anchored to `moved` or to something in it, that are outside
 *  it themselves, and what is anchored to those in turn: what a move of it
 *  that is no layout's — `position: sticky` placing it again, for one —
 *  moves with their anchors (CSS Anchor Positioning 1, 3.3: the remembered
 *  scroll offset takes in what a scroll does to a sticky box). */
export function anchoredWith(
  moved: Box,
): { box: Box; x: boolean; y: boolean }[] {
  return followersOf(
    moved,
    (anchor, anchored) => within(anchor, moved) && !within(anchored, moved),
  );
}

/**
 * The anchored boxes of the tree `at` is in whose default anchors a move
 * moves and the boxes not (`moves`), on the axes each follows its anchor
 * on — and, as a chain, every box anchored to one of those or to something
 * in it, and not in it itself, on the axes it and the one before it both
 * follow on: the default scroll shift of a box whose default anchor is an
 * anchored box a scroll shifts is that one's, since its anchor is where
 * that shift has it (3.3).
 */
function followersOf(
  at: Box,
  moves: (anchor: Box, anchored: Box) => boolean,
): { box: Box; x: boolean; y: boolean }[] {
  let root = at;
  while (root.parent) root = root.parent;
  const map = DEFAULT_ANCHORS.get(root);
  if (!map?.size) return [];
  const out: { box: Box; x: boolean; y: boolean }[] = [];
  const taken = new Set<Box>();
  for (const [anchored, { anchor, x, y }] of map) {
    if (moves(anchor, anchored)) {
      out.push({ box: anchored, x, y });
      taken.add(anchored);
    }
  }
  // what is anchored to a box that moves, the boxes it moves taken in
  // turn, which a chain of any length comes to
  for (let i = 0; i < out.length; i += 1) {
    const by = out[i];
    for (const [anchored, { anchor, x, y }] of map) {
      if (taken.has(anchored)) continue;
      if (!within(anchor, by.box) || within(anchored, by.box)) continue;
      const along = { box: anchored, x: x && by.x, y: y && by.y };
      if (!along.x && !along.y) continue;
      out.push(along);
      taken.add(anchored);
    }
  }
  return out;
}

/** Whether `box` is `around` or in it. */
function within(box: Box, around: Box): boolean {
  for (let at: Box | null = box; at; at = at.parent) {
    if (at === around) return true;
  }
  return false;
}

/** Where the pane around a document has the viewport: its corner, in the
 *  document's device pixels — how far the pane's scroll moves what is
 *  fixed to it from where it was laid out — and its size. */
export interface Viewport {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The viewport each tree's next layout is seen through, handed over by
 *  the node before it (`setViewport`). */
const VIEWPORTS = new WeakMap<BoxTree, Viewport>();

/** Hand a tree where the pane around it has the viewport, for an anchored
 *  box whose anchor the pane scrolls and it does not, or the other way
 *  round. */
export function setViewport(tree: BoxTree, viewport: Viewport | null): void {
  if (viewport) VIEWPORTS.set(tree, viewport);
  else VIEWPORTS.delete(tree);
}

/** Where a tree's layout has the viewport (`setViewport`), or null. */
export function viewportOf(tree: BoxTree): Viewport | null {
  return VIEWPORTS.get(tree) ?? null;
}

/** How far a tree's next layout scrolls a scroll container's content, both
 *  ways, in the device pixels its boxes are laid out in. */
export function wantedScroll(tree: BoxTree, box: Box): ScrollOffset {
  const given = OFFSETS.get(tree);
  const el = scrollElementOf(box);
  const want = el ? given?.offsets.get(el) : undefined;
  if (!want) return { x: 0, y: 0 };
  return { x: want.x * given!.scale, y: want.y * given!.scale };
}

/**
 * An anchor-positioned box whose default anchor is in another scroll
 * context than its own (CSS Anchor Positioning 1, 3.3): scrolled by scroll
 * containers that do not scroll the box, or by the pane where the box is
 * fixed to the viewport — or fixed where the box is not. How a scroll
 * displaces the anchor from the box, what the box's anchor references were
 * taken at (its remembered scroll offset), and what it has to fit in,
 * which a scroll asks again with no layout (`refitAnchored`).
 */
/** What a scroll of a container by one device pixel across and down
 *  does on the page an anchored box is placed in (`scrollMapOf`): across
 *  goes to `[a, b]`, down to `[c, d]`. */
export type ScrollMap = readonly [number, number, number, number];

export interface AnchorScroll {
  /** The scroll containers that scroll the anchor and not the box. */
  scrollers: readonly Box[];
  /** How each of them moves the anchor on the box's page, where the
   *  transforms between say more than its offset (`ScrollMap`). */
  maps?: readonly (ScrollMap | null)[];
  /** 1 where the pane scrolls the anchor and not the box, -1 where it
   *  scrolls the box and not the anchor, 0 where it scrolls both. */
  pane: number;
  /** How the pane's scroll moves the anchor in the axes the box is laid
   *  out in, where those are a vertical writing mode's frame's and not the
   *  page's (`ScrollMap`). */
  paneMap?: ScrollMap | null;
  /** The axes the box follows its anchor on. */
  x: boolean;
  y: boolean;
  /** The displacement its layout placed it at, which a scroll shifts it
   *  from by its difference from what it is now. */
  rx: number;
  ry: number;
  /** Its inset-modified containing block, from its margin box's corner as
   *  laid out, before any shift, and its margin box's size. */
  room: { x: number; y: number; width: number; height: number };
  /** The edges of that rectangle a scroll that moves the anchor leaves
   *  where they are — the containing block's, and not the anchor's — as
   *  bits: left 1, right 2, top 4, bottom 8. Only those can a scroll take
   *  the box over, since the others move with it. */
  fixedEdges: number;
  width: number;
  height: number;
  /** Whether its insets left it no room at all, which nothing fits. */
  corrected: boolean;
  /** Whether it was over an edge that moves with the anchor as it was laid
   *  out: a box an area's cell is too small for, held inside its
   *  containing block. It still is, wherever a scroll takes them both. */
  overMoving?: boolean;
  /** Whether a placement that no longer fits is laid out again, to try its
   *  position options (6.5). */
  refits: boolean;
  /** The displacement its layout was at, once the layout has scrolled
   *  everything (`settleAnchorScrolls`): what was tried there is not tried
   *  again at a scroll that moves nothing. */
  dx: number | null;
  dy: number | null;
}

/** Each anchored box in another scroll context than its default anchor's,
 *  by the root of its tree. */
const ANCHOR_SCROLLS = new WeakMap<Box, Map<Box, AnchorScroll>>();

export function noteAnchorScroll(
  root: Box,
  box: Box,
  state: AnchorScroll,
): void {
  let map = ANCHOR_SCROLLS.get(root);
  if (!map) ANCHOR_SCROLLS.set(root, (map = new Map()));
  map.set(box, state);
}

/** The anchored boxes of a tree in another scroll context than their
 *  default anchors' (`AnchorScroll`), or none. */
export function anchorScrollsOf(root: Box): ReadonlyMap<Box, AnchorScroll> {
  return ANCHOR_SCROLLS.get(root) ?? NO_ANCHOR_SCROLLS;
}

const NO_ANCHOR_SCROLLS: ReadonlyMap<Box, AnchorScroll> = new Map();

/**
 * The scroll containers that scroll a box's default anchor and not the box,
 * and whether the pane does (`AnchorScroll.pane`), with `atViewport` saying
 * whether a box is drawn fixed to the viewport; null where nothing scrolls
 * one and not the other.
 */
export function scrollContextOf(
  anchor: Box,
  box: Box,
  atViewport: (box: Box) => boolean,
): { scrollers: Box[]; pane: number } | null {
  let scrollers: Box[] | null = null;
  for (let at = anchor.parent; at; at = at.parent) {
    if (isScroller(at) && movedBy(at, anchor) && !movedBy(at, box)) {
      (scrollers ??= []).push(at);
    }
  }
  const fixedBox = atViewport(box);
  const fixedAnchor = atViewport(anchor);
  const pane = fixedBox === fixedAnchor ? 0 : fixedBox ? 1 : -1;
  if (!scrollers && !pane) return null;
  return { scrollers: scrollers ?? [], pane };
}

/** How far a scroll container is scrolled from its scroll origin, which
 *  is how far it moves its content from where its layout put it. */
function scrolledFromOrigin(scroller: Box): ScrollOffset {
  const state = scrollStateOf(scroller);
  return { x: state.x - state.originX, y: state.y - state.originY };
}

/** How far scrolls displace a box's default anchor from it now: the
 *  offsets of the scroll containers between them, as they are scrolled to
 *  (`offsetOf`), and the pane's, where the viewport is. */
export function displacementOf(
  context: {
    scrollers: readonly Box[];
    maps?: readonly (ScrollMap | null)[];
    pane: number;
    paneMap?: ScrollMap | null;
  },
  viewport: { x: number; y: number } | null,
  offsetOf: (scroller: Box) => ScrollOffset = scrolledFromOrigin,
): [number, number] {
  let x = 0;
  let y = 0;
  context.scrollers.forEach((scroller, i) => {
    const at = offsetOf(scroller);
    // a container clipped on an axis is no scroll container on it, and
    // what it is scrolled there is no scroll a box follows its anchor by
    const [dx, dy] = mapped(
      context.maps?.[i],
      scrollsAlong(scroller.style, 'x') ? at.x : 0,
      scrollsAlong(scroller.style, 'y') ? at.y : 0,
    );
    x += dx;
    y += dy;
  });
  if (context.pane && viewport) {
    const [vx, vy] = mapped(context.paneMap, viewport.x, viewport.y);
    x += context.pane * vx;
    y += context.pane * vy;
  }
  return [x, y];
}

/** An offset `x, y` of a scroll container as it moves what it holds on a
 *  page `map` says it is carried to (`ScrollMap`). */
function mapped(
  map: ScrollMap | null | undefined,
  x: number,
  y: number,
): [number, number] {
  return map ? [map[0] * x + map[2] * y, map[1] * x + map[3] * y] : [x, y];
}

/** Whether an anchored box still fits what it has to (`AnchorScroll.room`)
 *  with its anchor displaced by `d`: shifted from where it was laid out by
 *  the default scroll shift, the difference from the displacement it was
 *  laid out at, against the edges of the room that stay where they are. */
export function fitsDisplaced(
  state: AnchorScroll,
  [dx, dy]: readonly [number, number],
): boolean {
  if (state.corrected || state.overMoving) return false;
  const sx = state.x ? state.rx - dx : 0;
  const sy = state.y ? state.ry - dy : 0;
  const { room, fixedEdges: f } = state;
  return (
    (!(f & 1) || sx >= room.x - 0.5) &&
    (!(f & 2) || sx + state.width <= room.x + room.width + 0.5) &&
    (!(f & 4) || sy >= room.y - 0.5) &&
    (!(f & 8) || sy + state.height <= room.y + room.height + 0.5)
  );
}

/** Note where a layout has the anchors of its tree displaced to, once it
 *  has scrolled everything (`applyScrollOffsets`). */
export function settleAnchorScrolls(
  root: Box,
  viewport: { x: number; y: number } | null,
): void {
  for (const state of ANCHOR_SCROLLS.get(root)?.values() ?? []) {
    const [dx, dy] = displacementOf(state, viewport);
    state.dx = dx;
    state.dy = dy;
  }
}

/**
 * After a scroll — of a container in the document, or of the pane, which
 * has the viewport at `viewport` now — what it did to the anchored boxes
 * whose anchors it displaced: whether each still fits, noted for
 * `position-visibility`, and whether one with position options no longer
 * does where its layout did not try them, which a layout does (CSS Anchor
 * Positioning 1, 6.5): true where one is owed.
 */
export function refitAnchored(
  root: Box,
  viewport: { x: number; y: number } | null,
): boolean {
  const map = ANCHOR_SCROLLS.get(root);
  if (!map) return false;
  let owed = false;
  for (const [box, state] of map) {
    const d = displacementOf(state, viewport);
    const fits = fitsDisplaced(state, d);
    if (box.style.positionVisibility & 2) noteVisibility(root, box, !fits);
    // a box with position options determines them again at every update of
    // the rendering, which is an anchor recalculation point (CSS Anchor
    // Positioning 1, 3.3 and 6.5): laid out where the scroll has its anchor
    // now, fitting or not, as its cells and its option come to there
    if (
      state.refits &&
      (Math.abs(d[0] - (state.dx ?? NaN)) > 0.5 ||
        Math.abs(d[1] - (state.dy ?? NaN)) > 0.5)
    ) {
      owed = true;
    }
  }
  return owed;
}

/** How far each box is moved by the pane's scroll (`followPane`), from
 *  where its layout left it. */
const PANE_SHIFT = new WeakMap<Box, [number, number]>();

/** A layout places a box afresh, with no shift of the pane's on it. */
export function forgetPaneShift(box: Box): void {
  PANE_SHIFT.delete(box);
}

/**
 * Move each anchored box whose anchor the pane scrolls and it does not —
 * fixed to the viewport, anchored in the document — or the other way round
 * with its anchor, on the axes it follows it on, to where the pane has the
 * viewport now (CSS Anchor Positioning 1, 3.3): the default scroll shift a
 * scroll of the pane makes, which lays nothing out. The boxes it moved, or
 * null.
 */
export function followPane(
  root: Box,
  viewport: { x: number; y: number } | null,
  move: MoveBox,
): Box[] | null {
  const map = ANCHOR_SCROLLS.get(root);
  if (!map) return null;
  let moved: Box[] | null = null;
  for (const [box, state] of map) {
    if (!state.pane) continue;
    const [vx, vy] = viewport
      ? mapped(state.paneMap, viewport.x, viewport.y)
      : [0, 0];
    const wantX = state.x ? -state.pane * vx : 0;
    const wantY = state.y ? -state.pane * vy : 0;
    const [hadX, hadY] = PANE_SHIFT.get(box) ?? [0, 0];
    if (wantX === hadX && wantY === hadY) continue;
    const dx = wantX - hadX;
    const dy = wantY - hadY;
    // what in it is positioned against something outside it stays, as a
    // scroll leaves it: a fixed box in a fixed box is the viewport's, and
    // moved with this one, it was moved again by its own shift
    move(box, dx, dy, (child) => escapes(child, box));
    forgetExtentsAround(box);
    PANE_SHIFT.set(box, [wantX, wantY]);
    (moved ??= []).push(box);
    // and what is anchored to it, or to something in it, as a chain: its
    // anchor is where the pane's scroll has it (3.3), but for a box the
    // pane's scroll moves on its own account
    for (const follower of anchoredWith(box)) {
      if (map.get(follower.box)?.pane) continue;
      if (!follower.x && !follower.y) continue;
      move(follower.box, follower.x ? dx : 0, follower.y ? dy : 0, (child) =>
        escapes(child, follower.box),
      );
      forgetExtentsAround(follower.box);
      moved.push(follower.box);
    }
  }
  return moved;
}
