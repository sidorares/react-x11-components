// `display: grid`, the subset documents are written in (CSS Grid 1).
//
// Tailwind's `grid grid-cols-3 gap-4`, a card list of `repeat(auto-fill,
// minmax(16rem, 1fr))`, a sidebar and a column in `16rem 1fr`, a page of
// `auto 1fr auto` rows: tracks of lengths, percentages, `fr`s, `auto`,
// `minmax()` and `fit-content()`, with `repeat()` by a count or by what
// fits, sized by what is in them as the track sizing algorithm has it
// (`tracks.ts`); items placed by line, span, name or area, or in order into
// the first cell free along the rows or down the columns, `dense` or not
// (the lines and their names are `grid-lines.ts`'s); gaps; the tracks
// placed by `justify-content` and `align-content`; and each item stretched
// to its area or aligned in it. And subgrids (CSS Grid 2, 9), which take
// their tracks from their parent grid on an axis, its lines' names with
// them, and whose items size those tracks with the parent's own: a row of
// cards, each a subgrid down the rows, keeps the parts of one card level
// with the same parts of the next. Items aligned by their first baselines
// meet the lowest of their row's, and the row is sized with what that moves
// them (`alignBaselines`), and items aligned so across a column meet the
// furthest of theirs, the column sized again with what that moves them
// (`alignColumnBaselines`), a vertical item's baseline its first line's.
//
// A subgrid is laid out by its parent, which hands it what it takes from
// it (`SUBGRIDS`): its lines before anything is placed; its columns'
// items are placed then too, for the parent to size its columns with,
// and the parent's columns handed down before the subgrid is laid out at
// its width; its items' heights there are what the parent sizes its rows
// with, and the subgrid is laid out again on them once they are sized.
//
// A grid container is a flex container to the box tree (`display: grid`
// reads as `flex` and sets `ComputedStyle.grid`): its children are the
// same blockified items, it holds its floats, and `flex.ts` hands it here.
// Unlike flex, the algorithm is written out rather than handed to Yoga,
// which has none; what it needs of an item — its width at no limit and at
// the smallest, and its height at a width — is what tables already ask.
import { AUTO, gapOf, isPct, resolve, resolveOrNull } from '../css/values.js';
import type { Len } from '../css/values.js';
import type {
  ComputedStyle,
  GridTemplate,
  GridTrack,
  SubgridNames,
  WrittenTrack,
} from '../css/style.js';
import {
  CONTAIN_INLINE_SIZE,
  CONTAIN_LAYOUT,
  CONTAIN_PAINT,
  CONTAIN_SIZE,
  scrollsAlong,
} from '../css/style.js';
import {
  Box,
  GRID_AREA_WIDTH,
  GRID_TRACKS,
  inOrder,
  isBlank,
  ROWS_UP,
} from './boxes.js';
import {
  GREATEST_ACROSS,
  FLEXED_HEIGHT,
  MIN_CONTENT_PROBE,
  STRETCHED_ACROSS,
  USED_HEIGHT,
  centreButton,
  clampHeight,
  sizedBy as sizeFrom,
  sizedWidth,
  clampWidth,
  contained,
  heightGiven,
  heightInArea,
  heightThroughRatio,
  intrinsicContained,
  itemsTakeHeight,
  keepLaid,
  laidWholeAround,
  lentEdges,
  marginsInNoRoom,
  mayKeepLaid,
  measureIntrinsicWidth,
  moveTo,
  ownLeastWidth,
  noteReadsContainingWidth,
  percentBaseInside,
  relativeWidthBase,
  takesPercentHeights,
  percentInset,
  percentOwn,
  percentPadding,
  positionOutOfFlow,
  resolveEdges,
  setAsideOf,
  takesHeight,
  widestAtHeight,
  narrowestAtHeight,
  trackContributions,
  wholeAgain,
  widthThroughRatio,
  handedQuirk,
  translate,
} from './block.js';
import type { LaidUnder, LayoutContext } from './block.js';
import type { FontsLike } from './inline.js';
import {
  centralBaseline,
  firstAlignedBaselineIn,
  lastAlignedBaselineIn,
  mirroredBaselineIn,
  mirroredLastBaselineIn,
} from './inline.js';
import {
  FRAMES,
  framed,
  frameTurn,
  inFrame,
  pageRectOf,
  putBackAcross,
  quarterTurnsOf,
  reflects,
  turnsUp,
  stacksAgainst,
} from './writing.js';
import { gridLines, placement, subgridLines, withLead } from './grid-lines.js';
import type { GridLines } from './grid-lines.js';
import { sizeTracks } from './tracks.js';
import type { SizingTrack, TrackItem, TrackMax, TrackMin } from './tracks.js';
import { isFieldset, legendPlacedIn } from './fieldset.js';

export interface Item {
  box: Box;
  col: number;
  cols: number;
  row: number;
  rows: number;
  /** Min-content and max-content widths, margin box, taken when asked. */
  min: number;
  max: number;
  /** Whether it is a table stretched across its area (`STRETCHED_ACROSS`),
   *  which `layoutItem` decides. */
  across: boolean;
  /** For an item of a subgrid that sizes its parent's tracks, the margin
   *  the subgrids it is in add before and after it along the axis they
   *  are sized on (`throughSubgrid`); none for an item of the grid. */
  before: number;
  after: number;
  /** Whether it, or a subgrid it is in, has no line of its own in row or
   *  column lanes, and stands for itself at each place it could have: it
   *  has all the edges of the subgrids around it at every one (CSS Grid 3,
   *  3.4). */
  auto?: boolean;
  /** Which edges of a subgrid it is, where it is no box: `before` and `after`
   *  are all it makes of its track. */
  edge?: 'start' | 'end' | 'both';
  /** Its border box's height as the subgrid it is in laid it out, which
   *  its parent's rows are sized with; NaN for its box's own. */
  height: number;
  /** For an item aligned by its first baseline, how far down its row it is
   *  moved to meet the lowest of its row's (CSS Box Alignment 3, 9.3),
   *  which the row is sized with (CSS Grid 1, 11.5); undefined for one
   *  that is not. */
  shim?: number;
  /** For one aligned by its last baseline, how far up from its row's end
   *  it is moved to meet the furthest of its row's from there, which the
   *  row is sized with as well. */
  shimEnd?: number;
  /** And across its column, for one aligned by its first baseline there
   *  (`alignColumnBaselines`), which the column is sized with. */
  shimX?: number;
  /** Whether `shimX` is from its column's end: one whose lines stack the
   *  other way from the column's (`alignColumnBaselines`). */
  shimXEnd?: boolean;
}

/** Whether a grid lanes container's lanes are rows, its stacking axis the
 *  inline one: `row`, or `normal` with a row template and no column one
 *  (CSS Grid 3, 2.3). */
export function lanesAreRows(style: ComputedStyle): boolean {
  const direction = style.gridLanesDirection;
  if (direction.startsWith('row')) return true;
  if (direction.startsWith('column')) return false;
  return style.gridColumns === null && style.gridRows !== null;
}

/**
 * The first of a grid's items in row-major order: the one furthest to the
 * start of the first row that holds an item, which the grid's baseline is
 * taken from (CSS Grid 1, 10.6).
 */
export function firstItem(items: Item[]): Box | null {
  let first: Item | null = null;
  for (const item of items) {
    if (
      first === null ||
      item.row < first.row ||
      (item.row === first.row && item.col < first.col)
    ) {
      first = item;
    }
  }
  // but where items in that row are aligned by their baselines, theirs,
  // which they share (10.6)
  if (first) {
    let shared: Item | null = null;
    let byLast: Item | null = null;
    for (const item of items) {
      if (item.row !== first.row) continue;
      if (item.shim !== undefined && (!shared || item.col < shared.col)) {
        shared = item;
      }
      // one aligned by its last baseline is in the group of the row it
      // ends in
      if (
        item.shimEnd !== undefined &&
        item.rows === 1 &&
        (!byLast || item.col < byLast.col)
      ) {
        byLast = item;
      }
    }
    if (shared ?? byLast) return (shared ?? byLast)!.box;
  }
  return first?.box ?? null;
}

/**
 * The last of a grid's items in row-major order, which the grid's last
 * baseline is taken from (CSS Grid 1, 10.6): of those in its last row, the
 * one furthest to its end — or where items in that row are aligned by
 * their baselines, one of those, which share theirs, by its last baseline
 * where some are and else by its first.
 */
export function lastItem(items: Item[]): Box | null {
  let row = -1;
  for (const item of items) row = Math.max(row, item.row + item.rows - 1);
  let last: Item | null = null;
  let byLast: Item | null = null;
  let byFirst: Item | null = null;
  for (const item of items) {
    if (item.row + item.rows - 1 !== row) continue;
    if (
      last === null ||
      item.row > last.row ||
      (item.row === last.row && item.col > last.col)
    ) {
      last = item;
    }
    if (item.shimEnd !== undefined && (!byLast || item.col < byLast.col)) {
      byLast = item;
    }
    if (
      item.shim !== undefined &&
      item.row === row &&
      (!byFirst || item.col < byFirst.col)
    ) {
      byFirst = item;
    }
  }
  return (byLast ?? byFirst ?? last)?.box ?? null;
}

/**
 * Align the items each row aligns by their first baselines (CSS Box
 * Alignment 3, 9.3): an item's baseline from its margin box's top — its
 * content's first, or its border box's bottom where it has none — and each
 * moved down by what the lowest of its row's is below its own (`shim`).
 * An item spanning rows shares the baseline of its first. One with an
 * `auto` margin across the rows, or that is a subgrid of them, takes no
 * part, and nor does one whose `last baseline` aligns it to the end, or
 * whose height turns on its rows (`cyclic`).
 */
export function alignBaselines(
  items: Item[],
  style: ComputedStyle,
  cyclic: (item: Item) => boolean,
  /** Whether the grid's items are put back across after it is laid out
   *  (`reflectFrame`), each whole: the baseline that meets the others' is
   *  then as far from its bottom as it is from its top here. */
  across = false,
  /** Whether items aligned by their last baselines are lined up by them,
   *  where they are not set at their rows' ends, their fallback. */
  lastBaselines = true,
  /** The text engine, where the grid is vertical: its items are lined up
   *  by their lines' central baselines (`firstAlignedBaselineIn`). */
  fonts: FontsLike | null = null,
  /** Where the grid is a subgrid of its parent's rows, the baselines its
   *  rows share with the parent's items there (`SubgridAxis.baselines`). */
  shared: SubgridAxis['baselines'] = undefined,
  /** Whether a subgrid's items share the grid's rows' baselines: not in a
   *  horizontal grid in another flow's frame. */
  subgrids = false,
): void {
  /** A subgrid's item in the grid's group: the item its subgrid handed on
   *  (`SubgridAxis.items`), which the rows are sized with, and where the
   *  grid's subgrid it is in shares the row: the subgrid's row and how far
   *  its track starts or ends inside the grid's. */
  interface Held {
    axis: SubgridAxis;
    row: number;
    edge: number;
    handed: Item;
  }
  type Entry = { item: Item; offset: number; held?: Held };
  const central = fonts !== null && centralBaseline(style);
  const rows = new Map<number, Entry[]>();
  // and those aligned by their last baselines, each group by the row it
  // ends in, which it is set at the end of: how far each is from its
  // margin box's bottom to its last baseline
  const ends = new Map<number, Entry[]>();
  const join = (item: Item, text: string, edge = 0, held?: Held) => {
    const child = item.box;
    const last = text.startsWith('last');
    // One whose lines stack the other way across the grid is in its row's
    // other group, its first baseline with the last ones, as a flex box's
    // is (`baselineGroup`)
    const against = stacksAgainst(style, child.style);
    const toEnd = last !== against;
    if (toEnd && !lastBaselines) return;
    // How far its baseline will be from its border box's start across the
    // grid, the bottom of one put back across. Its lines are put back
    // across it where they run left to right, each whole
    // (`mirroredBaselineIn`), wherever the grid's items are; and one with
    // no baseline has one made up in its middle where the grid's dominant
    // baseline is the central one, and at its line-under edge otherwise.
    const flipped = across !== against;
    const found = flipped
      ? last
        ? mirroredLastBaselineIn(child, fonts)
        : mirroredBaselineIn(child, fonts)
      : last
        ? lastAlignedBaselineIn(child, fonts)
        : firstAlignedBaselineIn(child, fonts);
    let at: number;
    if (found === null) {
      at = central ? child.height / 2 : across ? 0 : child.height;
    } else {
      at = found - child.y;
      if (against) at = child.height - at;
    }
    const offset =
      edge +
      (toEnd ? child.height - at + child.marginBottom : at + child.marginTop);
    const groups = toEnd ? ends : rows;
    const row = toEnd ? item.row + item.rows - 1 : item.row;
    const list = groups.get(row);
    const entry = { item, offset, held };
    if (list) list.push(entry);
    else groups.set(row, [entry]);
  };
  for (const item of items) {
    item.shim = undefined;
    item.shimEnd = undefined;
    const child = item.box;
    const own = child.style;
    // A subgrid of the rows is aligned by none of its own, and its items,
    // and those of a subgrid in it at any depth, share the baselines of the
    // grid's rows they are in with the grid's items there (CSS Grid 2, 9),
    // the margins, borders and paddings of the subgrids at their edges as
    // more margin for an item at that edge (`throughSubgrid`). The subgrid
    // is handed what each of its rows shares, which it hands on in turn.
    const sub = SUBGRIDS.get(child)?.rows;
    if (sub) {
      sub.baselines = { first: new Map(), last: new Map() };
      if (!subgrids) continue;
      const [before, after, half] = subgridRowEdges(child, sub);
      for (const moved of throughSubgrid(item, 'rows')) {
        const inner = moved.box;
        if (moved.edge !== undefined || !inner.parent) continue;
        const owner = inner.parent;
        const handed = SUBGRIDS.get(owner)?.rows?.items?.find(
          (it) => it.box === inner,
        );
        if (!handed) continue;
        handed.shim = undefined;
        handed.shimEnd = undefined;
        const text =
          inner.style.alignSelf === AUTO
            ? owner.style.alignItemsText
            : inner.style.alignSelfText;
        if (!/(^|\s)baseline$/.test(text)) continue;
        if (autoMargins(inner, 'y').some(Boolean) || cyclic(moved)) continue;
        const last = text.startsWith('last');
        const row = (last ? moved.row + moved.rows - 1 : moved.row) - item.row;
        join(moved, text, last ? moved.after : moved.before, {
          axis: sub,
          row,
          edge: last
            ? row === item.rows - 1
              ? after
              : half
            : row === 0
              ? before
              : half,
          handed,
        });
      }
      continue;
    }
    const text =
      own.alignSelf === AUTO ? style.alignItemsText : own.alignSelfText;
    if (!/(^|\s)baseline$/.test(text)) continue;
    if (autoMargins(child, 'y').some(Boolean) || cyclic(item)) continue;
    join(item, text);
  }
  for (const [row, list] of rows) {
    let lowest = -Infinity;
    for (const { offset } of list) lowest = Math.max(lowest, offset);
    lowest = Math.max(lowest, shared?.first.get(row) ?? -Infinity);
    for (const { item, offset, held } of list) {
      if (held) {
        held.handed.shim = lowest - offset;
        held.axis.baselines!.first.set(held.row, lowest - held.edge);
      } else item.shim = lowest - offset;
    }
  }
  for (const [row, list] of ends) {
    let furthest = -Infinity;
    for (const { offset } of list) furthest = Math.max(furthest, offset);
    furthest = Math.max(furthest, shared?.last.get(row) ?? -Infinity);
    for (const { item, offset, held } of list) {
      if (held) {
        held.handed.shimEnd = furthest - offset;
        held.axis.baselines!.last.set(held.row, furthest - held.edge);
      } else item.shimEnd = furthest - offset;
    }
  }
}

/** Whether a style's own start, along the page's `x` axis or its `y` one,
 *  is at its right or its bottom: its direction along its lines, which a
 *  vertical mode runs down and `sideways-lr` up, and across them its lines'
 *  order, right to left but in the `-lr` modes. */
function startsHigh(style: ComputedStyle, x: boolean): boolean {
  const mode = style.writingMode;
  const rtl = style.direction === 'rtl';
  if (mode === 'horizontal-tb') return x && rtl;
  if (!x) return rtl !== (mode === 'sideways-lr');
  return mode !== 'vertical-lr' && mode !== 'sideways-lr';
}

/**
 * Whether `self-start` or `self-end`, which an alignment's text ends in,
 * is the other end of the grid's inline axis, or its block axis, from
 * `start` or `end` (CSS Box Alignment 3, 4.1): the item's own start is at
 * the other end of that axis from the grid's, by its direction or its
 * writing mode. The axes are the page's, so a grid in a frame compares as
 * one on the page does.
 */
function selfAgainst(
  text: string,
  item: ComputedStyle,
  grid: ComputedStyle,
  inline: boolean,
): boolean {
  if (!/self-(?:start|end)$/.test(text)) return false;
  const x = inline === (grid.writingMode === 'horizontal-tb');
  return startsHigh(item, x) !== startsHigh(grid, x);
}

/** Whether a position that runs an item past its area's start keeps it at
 *  the start instead: a `safe` one, and a last baseline's fallback, `safe
 *  end` (CSS Box Alignment 3, 4.2 and 4.4). */
export function keptIn(text: string): boolean {
  return text.startsWith('safe ') || text === 'last baseline';
}

/** An alignment's start for its end and its end for its start. */
function otherEnd<T extends string>(keyword: T): T {
  return (
    keyword === 'flex-start'
      ? 'flex-end'
      : keyword === 'flex-end'
        ? 'flex-start'
        : keyword
  ) as T;
}

/**
 * Align the items each column aligns by their first baselines (CSS Box
 * Alignment 3, 9.3), as `alignBaselines` aligns a row's: each moved along
 * the column by what the furthest of its group's is past its own
 * (`shimX`), from the columns' start. An item's baseline across the
 * columns is its first line's where its lines run down them — a box in a
 * writing mode orthogonal to the grid's, in a frame of its own — and its
 * start edge where they run along them, which it synthesizes it from
 * (9.1). Those whose lines stack the way the columns run share a group
 * with those that synthesize theirs, and those whose lines stack the other
 * way, `vertical-rl`'s in a left-to-right grid, have one of their own, as
 * Chromium groups them. Whether any item moved.
 */
export function alignColumnBaselines(
  items: Item[],
  style: ComputedStyle,
  rtl: boolean,
  /** The column an item's group is of: its first, or for grid lanes the
   *  lane it was placed in. */
  columnOf: (item: Item) => number = (item) => item.col,
  /** The text engine, which a vertical item's central baseline is worked
   *  out with (`firstAlignedBaselineIn`); none lines it up by its alphabetic one. */
  fonts: FontsLike | null = null,
  /** Whether an item's width turns on a column its content sizes, which its
   *  baseline would size in turn: it takes no part (CSS Grid 1, 11.5). */
  cyclic: (item: Item) => boolean = () => false,
): boolean {
  const groups = new Map<string, { item: Item; offset: number }[]>();
  // the grid's own dominant baseline is a vertical one's central baseline
  // where its columns run down the page (CSS Inline 3, 4.3.1), but where
  // its text is set sideways, which keeps the alphabetic one
  const central = /^vertical/.test(style.writingMode) && centralBaseline(style);
  for (const item of items) {
    const child = item.box;
    const own = child.style;
    const text =
      own.justifySelf === 'auto' ? style.justifyItemsText : own.justifySelfText;
    if (!/(^|\s)baseline$/.test(text ?? '')) continue;
    if (
      SUBGRIDS.get(child)?.cols ||
      autoMargins(child, 'x').some(Boolean) ||
      cyclic(item)
    ) {
      continue;
    }
    const last = text.startsWith('last');
    const start = rtl
      ? child.x + child.width + child.marginRight
      : child.x - child.marginLeft;
    // one with no baseline across the columns synthesizes it: halfway
    // between its edges where the grid's dominant baseline is the central
    // one, and from its line-under edge on the page otherwise, the left of
    // an axis across the page and the bottom of one down it, wherever the
    // frames the grid is laid out in turn that (9.1, as Chromium has it)
    const turns = framed.any ? quarterTurnsOf(child) : 0;
    let at = central
      ? child.x + child.width / 2
      : turns === 0 || turns === 3
        ? child.x
        : child.x + child.width;
    let against = false;
    const frame = framed.any ? FRAMES.get(child) : undefined;
    // its last baseline is its last line's, read as its first is; a
    // vertical line's dominant baseline is its central one, above the
    // alphabetic one the frame lays its lines out on
    const found = !frame
      ? null
      : last
        ? lastAlignedBaselineIn(frame, fonts)
        : firstAlignedBaselineIn(frame, fonts);
    if (frame) {
      const turn = frameTurn(frame);
      if (found !== null) {
        at = pageRectOf(
          frame,
          { x: frame.x, y: found, width: 0, height: 0 },
          turn,
        ).x;
      }
      // its lines stack along the columns' start to end, or the other way,
      // whether it has a line or synthesizes its baseline for want of one
      const forward = turnsUp(turn) || reflects(turn);
      against = rtl ? forward : !forward;
    }
    // One whose lines stack the other way takes part in its column's last
    // baselines (CSS Box Alignment 3, 9.1): measured from its end, and with
    // none to meet, at its end, last baseline's fallback. At the start, a
    // `vertical-lr` box in a right-to-left grid stood beside a `vertical-rl`
    // one it shares no baseline with (WPT's grid-justify-baseline-001).
    // `last baseline` is the other group of the two, and one that spans
    // columns shares the group of the column at its end where it is at the
    // end (grid-justify-baseline-002 and -005)
    const toEnd = against !== last;
    const end = rtl
      ? child.x - child.marginLeft
      : child.x + child.width + child.marginRight;
    const offset = toEnd
      ? rtl
        ? at - end
        : end - at
      : rtl
        ? start - at
        : at - start;
    item.shimXEnd = toEnd;
    const column = columnOf(item) + (toEnd ? item.cols - 1 : 0);
    const key = `${column} ${toEnd}`;
    const list = groups.get(key);
    if (list) list.push({ item, offset });
    else groups.set(key, [{ item, offset }]);
  }
  let moved = false;
  for (const list of groups.values()) {
    let furthest = -Infinity;
    for (const { offset } of list) furthest = Math.max(furthest, offset);
    for (const { item, offset } of list) {
      item.shimX = furthest - offset;
      if (item.shimX > 0) moved = true;
    }
  }
  return moved;
}

/**
 * Lay out a grid container's children. Returns the content height.
 *
 * A subgrid whose rows run up its grid's (`ROWS_UP`, an orthogonal one in
 * a writing mode whose lines run up) is laid out top down, as any grid is,
 * and what it holds put back across its content box after: its tracks were
 * handed to it from its own start (`placedFor`), which is its bottom.
 */
export function layoutGrid(
  box: Box,
  ctx: LayoutContext,
  contentWidth: number,
): number {
  const height = layoutGridDown(box, ctx, contentWidth);
  putRowsUp(box, height);
  return height;
}

/** Put back across its content box what a subgrid whose rows run up its
 *  grid's (`ROWS_UP`) was laid out from the top down as. */
export function putRowsUp(box: Box, height: number): void {
  if (!ROWS_UP.has(box)) return;
  const top = box.contentY;
  // across all of the height it is given, where that is more than its
  // tracks (WPT's subgrid/grid-gap-009)
  const given = percentBaseInside(box);
  const extent = Number.isFinite(given) ? given : height;
  for (const child of box.children) {
    // a margin box is put back, its margins the page's sides' already
    const margins = child.outOfFlow ? 0 : child.marginTop - child.marginBottom;
    translate(
      child,
      0,
      2 * top + extent - 2 * child.y - child.height + margins,
    );
  }
}

function layoutGridDown(
  box: Box,
  ctx: LayoutContext,
  contentWidth: number,
): number {
  const style = box.style;
  const boxes: Box[] = [];
  // what this pass set aside of it, laid out again from the whole list
  const legend = legendPlacedIn(box);
  for (const child of wholeAgain(box, ctx)) {
    if (child.kind === 'text' && isBlank(child.text)) continue;
    if (child.outOfFlow) {
      // where it is as the grid's one item, in an area whose edges are the
      // grid's padding edges (9.1)
      positionOutOfFlow(child, box, ctx, false);
      continue;
    }
    // a fieldset's legend, which its layout placed above the grid
    if (child === legend) continue;
    boxes.push(child);
  }
  // the axes it takes from the grid it is an item of, where it is a
  // subgrid of that grid (CSS Grid 2, 9), which that grid's layout says
  const sub = SUBGRIDS.get(box) ?? null;
  // Its columns run from its start edge, the right where it runs right to
  // left (CSS Grid 1, 7.1): they are sized and placed from there, and its
  // items placed in them mirrored.
  const rtl = style.direction === 'rtl';
  /** Whether an item comes to less at its narrowest than at its widest, with
   *  no rows yet: the first of what a sizing of the columns asks it. */
  const wrapsNarrower = (child: Box): boolean => {
    child.percentHeightBase = NaN;
    const [narrowest, widest] = trackContributions(child, ctx);
    return narrowest < widest;
  };
  // a height of the grid's own, which the rows' `repeat()` counts against
  let definite = percentBaseInside(box);
  // Under size containment, what it comes to with nothing in it (CSS
  // Containment 2, 3.2): its width is that already, and so is its height,
  // or its `contain-intrinsic-height`, within its limits, which its items
  // are then laid out in, their rows' percentages of it. As `auto`, a row
  // `50%` of a `height: min-content` grid was as tall as what was in it
  const bare =
    !sub && contained(box, CONTAIN_SIZE | CONTAIN_INLINE_SIZE)
      ? emptyGrid(box, contentWidth, definite, ctx)
      : undefined;
  if (bare && !Number.isFinite(definite) && contained(box, CONTAIN_SIZE)) {
    const held =
      (intrinsicContained(box, 'height') ?? bare.height) + box.verticalExtra;
    definite = Math.max(0, clampHeight(box, held, held) - box.verticalExtra);
  }
  // A grid is no narrower at its widest than at its narrowest, which is not
  // given where a height reaches its items: its columns at their narrowest
  // make the rows taller, what wraps there being on more lines, and a ratio
  // makes that wider than its columns at their widest do, all on one line. A
  // ratio beside words, in a box as wide as its content. Only an item that
  // comes to less at its narrowest can do that: asked of all of them, a ratio
  // twelve grids deep was laid out 77,722 times
  const atNarrowest =
    contentWidth === Infinity &&
    !sub &&
    boxes.some(takesHeight) &&
    boxes.some(wrapsNarrower)
      ? narrowestOfGrid(box, ctx)
      : 0;
  // a probe of its narrowest is of no width of its own, which a `repeat()`
  // is counted against its greatest width for
  const plan = planGrid(
    box,
    boxes,
    contentWidth,
    definite,
    sub,
    ctx.probing && contentWidth === MIN_CONTENT_PROBE ? NaN : contentWidth,
  );
  const { items, keepCols, keepRows } = plan;
  const cols = plan.cols;
  const rowDefs = plan.rows;
  const colGap = plan.colGap;
  let rowGap = plan.rowGap;
  const rowCount = rowDefs.length;
  // While the columns are sized, a row whose greatest size is a length is
  // that size, and any other has none (CSS Grid 1, 12.1): what an item's
  // height is then, where it is one — which a ratio makes a width of
  const fixedRows: (number | null)[] = [];
  /** The rows whose least size is their content's. */
  const contentRows: boolean[] = [];
  // a subgrid whose rows its parent has yet to size has those of a length
  // less its own edges, as it will have them (`fromParent`)
  const rowsLess = sub?.rows ? edgesOff(box, sub.rows) : null;
  for (let r = 0; r < rowCount; r += 1) {
    const { min, max } = sizing(rowDefs[r], definite);
    const less = rowsLess?.[r] ?? 0;
    fixedRows.push(typeof max === 'number' ? Math.max(0, max - less) : null);
    contentRows.push(typeof min !== 'number');
  }
  // and once they are sized, what they came to
  let sizedRows: { heights: number[]; tops: number[] } | null = null;
  const spanBefore = (item: Item): number => {
    // an item of a subgrid, which its rows are not this grid's
    if (item.row < 0) return NaN;
    if (sizedRows !== null) {
      return extent(sizedRows.heights, sizedRows.tops, item.row, item.rows);
    }
    return fixedSpan(item);
  };
  /** The height of an item's rows where each has a length for its greatest
   *  size, and none where one does not: what they are before any sizing. */
  const fixedSpan = (item: Item): number => {
    if (item.row < 0) return NaN;
    let span = rowGap * Math.max(0, item.rows - 1);
    for (let r = item.row; r < item.row + item.rows; r += 1) {
      const fixed = fixedRows[r];
      if (fixed === null || fixed === undefined) return NaN;
      span += fixed;
    }
    return span;
  };
  // An item's percentage heights are of its area's, which the rows it
  // spans are, rather than the grid's: of that where they are known now,
  // and of nothing — `auto` — where they are not, until they are
  for (const item of items) item.box.percentHeightBase = spanBefore(item);

  /** Whether an item may be wider for its rows, in a row this layout has laid
   *  out, since a kept one's is of the width before. */
  const takingHeight = (item: Item): boolean =>
    item.row < cut && (takesHeight(item.box) || orthogonalAuto(item.box));
  const measure = (item: Item): void => {
    if (item.max >= 0) return;
    const extra = item.before + item.after;
    if (item.edge) {
      item.min = item.max = extra;
      return;
    }
    const [narrowest, widest] = trackContributions(item.box, ctx);
    item.min = narrowest + extra;
    item.max = widest + extra;
  };
  // a percentage of a width a probe of the grid's narrowest lays it out at
  // is of no width known, and is treated as `auto` (CSS Grid 1, 7.2.1):
  // of the probe's nothing, `grid-template-columns: 25%` made a
  // `min-content` grid as narrow as nothing
  const colTracks = cols.map((track) =>
    sizing(
      track,
      ctx.probing && contentWidth === MIN_CONTENT_PROBE ? NaN : contentWidth,
    ),
  );
  const sizeCols = (): { widths: number[]; lefts: number[] } => {
    const colItem = (item: Item): TrackItem => ({
      start: item.col,
      span: item.cols,
      edge: item.edge !== undefined,
      minContent: () => (measure(item), item.min + (item.shimX ?? 0)),
      maxContent: () => (measure(item), item.max + (item.shimX ?? 0)),
      minimum: () =>
        leastWidth(item, colTracks, colGap, measure, ctx, item.shimX),
    });
    const sizes = sizeTracks(colTracks, sizedBy(items, 'cols').map(colItem), {
      available: contentWidth,
      least: leastWidthInside(box),
      gap: colGap,
      stretch:
        style.justifyContent === 'normal' || style.justifyContent === 'stretch',
    });
    return {
      widths: sizes,
      lefts: starts(
        sizes,
        colGap,
        inlineAligned(style.justifyContent, style.justifyContentText, rtl),
        contentWidth,
        style.justifyContentText.startsWith('safe '),
      ),
    };
  };
  let widths: number[];
  let lefts: number[];
  // a subgrid's columns are its parent's, where it has them yet
  const givenCols = sub?.cols ? fromParent(sub.cols, colGap, box, 'x') : null;
  if (givenCols) {
    widths = givenCols.sizes;
    lefts = givenCols.at;
  } else {
    ({ widths, lefts } = sizeCols());
  }
  // and a subgrid among the items takes its columns from these
  const handOnCols = (): void => {
    for (const item of items) {
      const cols = SUBGRIDS.get(item.box)?.cols;
      if (!cols) continue;
      cols.placed = placedFor(cols, spanOf(widths, lefts, item.col, item.cols));
      cols.gap = colGap;
    }
  };
  handOnCols();

  // a height of the grid's own, or else the least it may be, which the
  // `fr` rows and the `auto` ones fill: its `min-height`, or the height a
  // column it is an item of flexed it to (`USED_HEIGHT`)
  const own = Number.isFinite(definite);
  const least = own ? 0 : Math.max(leastHeight(box), USED_HEIGHT.get(box) ?? 0);
  // the rows from `cut` on, where a layout that stops leaves them as they
  // were (`cutAt`)
  let cut = cutAt(box, items, rowDefs, ctx, sub, own || least > 0);
  const kept = cut < rowCount ? KEPT_ROWS.get(box)! : null;

  // each item at its area's width, for its height
  const layOut = (
    from: number,
    to: number,
    /** Whether the rows are being sized again, an item's own percentage
     *  heights `auto` there as they were the first time. */
    again = false,
  ): void => {
    for (const item of items) {
      if (item.row < from || item.row >= to) continue;
      let rows = spanBefore(item);
      if (percentOwn(item.box)) {
        if (again) rows = fixedSpan(item);
        // and of a row its content gives a least size, whatever its
        // greatest, they are `auto` for what it makes of the row (11.5):
        // `minmax(min-content, 50px)` was 50px at its least, for an item
        // `height: 100%` (WPT's flex-content-resolution-rows-002)
        for (let r = item.row; r < item.row + item.rows; r += 1) {
          if (contentRows[r]) rows = NaN;
        }
        if (again || Number.isNaN(rows)) item.box.percentHeightBase = rows;
      }
      layoutItem(item, extent(widths, lefts, item.col, item.cols), ctx, rows);
    }
  };
  for (const item of items) {
    item.shimX = undefined;
    item.shimXEnd = undefined;
  }
  layOut(0, cut);
  // the items aligned by their baselines across each column, moved along it
  // to meet the furthest of theirs, and the columns sized again with them
  // (CSS Grid 1, 11.5): only where one moves, and so only where an item's
  // lines run across the columns, since one whose lines run along them
  // has its edge for its baseline
  if (
    !givenCols &&
    alignColumnBaselines(items, style, rtl, undefined, ctx.engine, (item) => {
      // an item whose width turns on a column its content sizes, which its
      // baseline would size in turn, takes no part (CSS Grid 1, 11.5)
      const own = item.box.style;
      if (
        !isPct(own.width) &&
        !isPct(own.minWidth) &&
        !(own.maxWidth !== 'none' && isPct(own.maxWidth))
      ) {
        return false;
      }
      for (let c = item.col; c < item.col + item.cols; c += 1) {
        const track = colTracks[c];
        if (
          track &&
          (typeof track.min !== 'number' || typeof track.max !== 'number')
        ) {
          return true;
        }
      }
      return false;
    })
  ) {
    const before = widths;
    ({ widths, lefts } = sizeCols());
    if (widths.some((width, i) => Math.abs(width - before[i]) > 1e-6)) {
      handOnCols();
      layOut(0, cut);
    }
  }
  // what a subgrid's items make of its parent's rows: their heights at
  // these widths, before a row stretches them
  const handOnRows = (): void => {
    if (!sub?.rows) return;
    sub.rows.items = items.map((item) => ({
      ...item,
      height: item.box.height,
    }));
  };
  handOnRows();

  // the items aligned by their baselines in each row, whoever sized the
  // rows: a subgrid's own, where its parent sized them (`givenRows`)
  const alignRows = (): void => {
    // as they were laid out last, each moved down to meet the others
    alignBaselines(
      items,
      style,
      (item) => {
        // an item whose height turns on a row its content sizes, which its
        // baseline would size in turn, takes no part (CSS Grid 1, 11.5)
        if (!percentOwn(item.box)) return false;
        for (
          let r = item.row;
          r < item.row + item.rows && r < rowCount;
          r += 1
        ) {
          const { min, max } = sizing(rowDefs[r], definite);
          if (typeof min !== 'number' || typeof max !== 'number') return true;
        }
        return false;
      },
      putBackAcross(box),
      // a grid laid out in a frame lines its items' last baselines up as
      // it has them where the frame is its own, a vertical grid's, put
      // back across after (`reflectFrame`) or not, and not where it is
      // another flow's, its baselines across the page being no line's
      box.style.writingMode === 'horizontal-tb'
        ? !(framed.any && inFrame(box))
        : true,
      box.style.writingMode === 'horizontal-tb' ? null : ctx.engine,
      sub?.rows?.baselines,
      box.style.writingMode !== 'horizontal-tb' ||
        !(framed.any && inFrame(box)),
    );
  };
  // the rows sized and placed, in the grid's height or its own
  const placeRows = (): {
    heights: number[];
    tops: number[];
    height: number;
  } => {
    alignRows();
    // the rows against a height: percentages of it, or `auto` without one
    // — and those from the cut on the sizes they were, their items left
    // out
    const sizeRows = (base: number, available: number, atLeast: number) => {
      const rowTracks: SizingTrack[] = [];
      for (let r = 0; r < rowCount; r += 1) {
        rowTracks.push(
          r < cut
            ? sizing(rowDefs[r], base)
            : { min: kept!.heights[r], max: kept!.heights[r] },
        );
      }
      if (rowsLess) lessEdges(rowTracks, rowsLess);
      let sizedItems = sizedBy(items, 'rows');
      if (cut < rowCount) sizedItems = sizedItems.filter((i) => i.row < cut);
      return sizeTracks(
        rowTracks,
        sizedItems.map((item) => rowItem(item, rowTracks, rowGap, ctx)),
        {
          available,
          least: atLeast,
          gap: rowGap,
          stretch: style.alignContent === 'stretch',
        },
      );
    };
    let heights = sizeRows(definite, own ? definite : Infinity, least);
    // and flexible rows that would make it taller than its greatest height
    // are shared that height instead (CSS Grid 1, 12.7.1), as they are its
    // least where they would make it shorter
    // — where it has any: `fractionOf` comes to 1 for a grid with none, and
    // a grid of `auto` rows was squeezed to its `max-height`, its items
    // running past it, where every engine lets the rows hold their content
    // (WPT's grid-track-ignores-max-size-001 and -002)
    if (!own && rowDefs.some(flexibleTrack)) {
      const most = greatestHeight(box);
      let sum = rowGap * Math.max(0, heights.length - 1);
      for (const h of heights) sum += h;
      if (most !== null && sum > most + 1e-6) {
        heights = sizeRows(definite, Math.max(most, least), least);
      }
    }
    // with no height of its own, the grid is as tall as its rows come to
    // with their percentages `auto`, and the percentages are of that (7.2.1)
    // — and it stays that tall, what the rows come to then running past it
    // or leaving room in it
    let tall = NaN;
    // and flexible rows whose factors come to less than one are shared the
    // height that makes (12.7.1), which is definite by then
    if (
      !own &&
      ([...plan.explicitRows, style.gridAutoRows].some(percentTrack) ||
        fractionOf(rowDefs) < 1)
    ) {
      tall = rowGap * Math.max(0, heights.length - 1);
      for (const h of heights) tall += h;
      // within its greatest height, which it is no taller than (WPT's
      // grid-percentage-auto-rows-indefinite-height-003)
      tall = Math.max(Math.min(tall, greatestHeight(box) ?? tall), least);
      heights = sizeRows(tall, tall, 0);
    }
    let height = rowGap * Math.max(0, heights.length - 1);
    for (const h of heights) height += h;
    if (!Number.isNaN(tall)) height = tall;
    // with no height of its own, a percentage gap is of the height its rows
    // come to without it, and the rows are placed with it where the grid is
    // that tall
    if (!own && isPct(style.rowGap)) {
      rowGap = gapOf(style.rowGap, Math.max(height, least));
    }
    // the rows are placed in the grid's height — which one from its
    // `aspect-ratio` grows to what it holds (CSS Sizing 4, 5.2) — or with no
    // height of its own, in its least height or its rows'
    const grows =
      own &&
      style.height === AUTO &&
      style.aspectRatio !== null &&
      style.minHeight === AUTO;
    // no taller than its greatest height, which content larger than it is
    // aligned in as in a height of its own (WPT's grid-content-alignment-
    // overflow-001)
    const most = own ? null : greatestHeight(box);
    const room =
      own && !grows
        ? definite
        : Math.max(
            own ? definite : least,
            most === null ? height : Math.min(most, height),
          );
    const tops = starts(
      heights,
      rowGap,
      style.alignContent,
      room,
      style.alignContentText.startsWith('safe '),
    );
    return { heights, tops, height };
  };
  const placeSizedRows = () => {
    const placed = placeRows();
    return { heights: placed.heights, tops: placed.tops };
  };
  let heights: number[];
  let tops: number[];
  let height: number;
  const givenRows = sub?.rows ? fromParent(sub.rows, rowGap, box, 'y') : null;
  if (givenRows) {
    // a subgrid's rows are its parent's, sized with everything in it, and
    // its items still line up by their baselines in them
    alignRows();
    heights = givenRows.sizes;
    tops = givenRows.at;
    height = givenRows.size;
  } else {
    ({ heights, tops, height } = placeRows());
    // and where the rows it kept come to start above where the layout
    // stops, they are laid out after all, as a block's child is
    if (cut < rowCount && box.contentY + tops[cut] <= ctx.until!) {
      layOut(cut, rowCount);
      cut = rowCount;
      ({ heights, tops, height } = placeRows());
    }
  }
  // What an item's width came to may turn on the rows: what a ratio makes of
  // the height it stretches down, in it or in a flex box or a grid it hands
  // that height on to. So with the rows sized its columns are sized again,
  // and once only, and then the rows (CSS Grid 1, 12.1, steps 3 and 4). What
  // no height reaches is measured once: its sizes are as they were. The grid
  // stays as tall as the first rows made it, as in Chromium, what the second
  // ones add running past it.
  // — and an item of a subgrid of its columns, whose height is what the
  // subgrid's rows gave it (`subgridTakers`)
  // — and not in a subgrid row lanes are measuring for their rows, which
  // hands them its items at their content's heights
  const unsized = !givenRows && inUnsizedLanes(box);
  // — which is as tall as these rows make it: laid out in no height known,
  // one `height: 100%` or stretched gave its items its content's (WPT's
  // css-grid/grid-lanes/subgrid/grid-lanes-subgridded-to-grid/column/
  // grid-lanes-subgrid-004, whose reference is a grid)
  if (!givenCols && !unsized) {
    for (const item of items) {
      const child = item.box;
      if (item.row < 0 || item.row >= cut) continue;
      if (!SUBGRIDS.get(child)?.cols || !takesHeight(child)) continue;
      const base = child.percentHeightBase;
      // whether its items had a height to go by, whatever it came to
      const known = Number.isFinite(percentBaseInside(child));
      const tall = extent(heights, tops, item.row, item.rows);
      child.percentHeightBase = tall;
      const given = heightGiven(child);
      if (given === null || (known && Math.abs(given - child.height) < 0.01)) {
        child.percentHeightBase = base;
        continue;
      }
      FLEXED_HEIGHT.set(child, Math.max(0, given - child.verticalExtra));
      try {
        layoutItem(item, extent(widths, lefts, item.col, item.cols), ctx, tall);
      } finally {
        FLEXED_HEIGHT.delete(child);
      }
    }
  }
  const takers = givenCols || unsized ? [] : subgridTakers(items, cut);
  if (!givenCols && !unsized && (items.some(takingHeight) || takers.length)) {
    sizedRows = { heights, tops };
    const again: { item: Item; base: number; serial: number }[] = [];
    const heightOf = new Map<Item, number>();
    for (const { item, tall } of takers) heightOf.set(item, tall);
    for (const item of [...items.filter(takingHeight), ...heightOf.keys()]) {
      const child = item.box;
      const base = child.percentHeightBase;
      const tall = heightOf.get(item) ?? spanBefore(item);
      if (!measuresAgainAt(child, tall, ctx)) continue;
      again.push({ item, base, serial: child.layoutSerial });
      item.min = -1;
      item.max = -1;
    }
    const before = widths;
    if (again.length) ({ widths, lefts } = sizeCols());
    if (
      again.some(({ item, serial }) => {
        return item.box.layoutSerial !== serial || widthTakesRows(item);
      }) ||
      widths.some((width, i) => Math.abs(width - before[i]) > 1e-6)
    ) {
      handOnCols();
      // the rows sized again with an item's own percentage heights as
      // unknown as they were the first time (12.1, step 4): of the rows the
      // first sizing found, a canvas `height: 200%` in an `auto` row made it
      // twice as tall, and itself twice that (WPT's
      // grid-item-percentage-quirk-001)
      layOut(0, cut, true);
      // — but not a subgrid's the parent has yet to size, which would hand
      // it back what its items made of the lengths it gave
      if (givenRows) handOnRows();
      if (!givenRows) ({ heights, tops } = placeSizedRows());
    } else {
      // nothing moved: as the rows found it, and kept as a layout keeps it
      for (const { item, base } of again) item.box.percentHeightBase = base;
    }
  }
  // an item that takes a percentage of its area's height, which is known
  // now, is laid out again with it — and one whose least or greatest height
  // is `stretch`, which is what its margins leave of that height (CSS
  // Sizing 4, 6.1): in an `auto` row the grid stretched, `min-height:
  // stretch` was its content's (WPT's css-sizing/stretch/
  // stretch-min-block-size-001)
  for (const item of items) {
    if (item.row >= cut) continue;
    const child = item.box;
    const tall = extent(heights, tops, item.row, item.rows);
    // what a parent whose columns these are sizes them again with
    if (givenCols) AREA_HEIGHT.set(child, tall);
    if (Object.is(child.percentHeightBase, tall)) continue;
    if (!percentOwn(child) && !stretchLimited(child)) {
      // one that is moved by it is laid out no other way
      if (percentInset(child)) child.percentHeightBase = tall;
      continue;
    }
    child.percentHeightBase = tall;
    layoutItem(item, extent(widths, lefts, item.col, item.cols), ctx, tall);
  }
  // the width the columns are mirrored in where they run right to left:
  // the grid's content box, or with no limit on it, as far as they reach
  const mirror = Number.isFinite(contentWidth)
    ? contentWidth
    : widths.length
      ? lefts[widths.length - 1] + widths[widths.length - 1]
      : 0;
  GRID_TRACKS.set(box, {
    cols: tracksOf(widths, lefts, keepCols),
    rows: tracksOf(heights, tops, keepRows),
    colLines: plan.colLines,
    rowLines: plan.rowLines,
    first: firstItem(items),
    last: lastItem(items),
    atNarrowest,
    mirror: rtl ? mirror : undefined,
    subgridded: sub ? { cols: !!sub.cols, rows: !!sub.rows } : undefined,
    empty: bare,
    lanes: {
      cols: widths.map((w, i) => [lefts[i], lefts[i] + Math.max(0, w)]),
      rows: heights.map((h, i) => [tops[i], tops[i] + Math.max(0, h)]),
      areas: items.map((item) => [item.col, item.cols, item.row, item.rows]),
      items: items.map((item) => item.box),
      heldRows: fixedRows.map((fixed) => fixed !== null),
    },
  });

  for (const item of items) {
    if (item.row >= cut) continue;
    const child = item.box;
    const area = extent(widths, lefts, item.col, item.cols);
    const tall = extent(heights, tops, item.row, item.rows);
    const subgrid = SUBGRIDS.get(child);
    const justifyText =
      child.style.justifySelf === 'auto'
        ? style.justifyItemsText
        : child.style.justifySelfText;
    let justify = inlineAligned(
      child.style.justifySelf === 'auto'
        ? style.justifyItems
        : child.style.justifySelf,
      justifyText,
      rtl,
    );
    if (selfAgainst(justifyText, child.style, style, true)) {
      justify = otherEnd(justify);
    }
    let align =
      child.style.alignSelf === AUTO ? style.alignItems : child.style.alignSelf;
    const alignText =
      child.style.alignSelf === AUTO
        ? style.alignItemsText
        : child.style.alignSelfText;
    if (selfAgainst(alignText, child.style, style, false)) {
      align = otherEnd(align);
    }
    const outerWidth = child.width + child.marginLeft + child.marginRight;
    const outerHeight = child.height + child.marginTop + child.marginBottom;
    // `auto` margins take the free space in the area first (CSS Grid 1,
    // 10.2), and an item with them is not stretched
    // at its start and its end, which are its right and its left in a grid
    // that runs right to left
    const [left, right] = autoMargins(child, 'x');
    const [atStart, atEnd] = rtl ? [right, left] : [left, right];
    const [top, bottom] = autoMargins(child, 'y');
    // An item past its area is at its start where its margins are `auto` (CSS
    // Grid 1, 10.2) or its alignment is `safe`, and runs past both sides of
    // it, or its start, where a position says so and no more (CSS Box
    // Alignment 3, 4.4)
    let dx = 0;
    let safeX = true;
    if (subgrid?.cols) {
      // a subgrid is stretched across its area, whatever aligns it
    } else if (atStart || atEnd) {
      dx = (area - outerWidth) * (atStart && atEnd ? 0.5 : atStart ? 1 : 0);
    } else if (item.shimX !== undefined) {
      dx = item.shimXEnd ? area - outerWidth - item.shimX : item.shimX;
      safeX = !item.shimXEnd;
    } else if (justify === 'center' || justify === 'flex-end') {
      dx = (area - outerWidth) / (justify === 'center' ? 2 : 1);
      safeX = keptIn(justifyText);
    }
    let dy = 0;
    let safeY = true;
    if (subgrid?.rows) {
      // A subgrid is its area's height whatever its own height and
      // alignment say (CSS Grid 2, 9), and laid out again in it, its rows
      // now the rows it spans here
      subgrid.rows.placed = placedFor(
        subgrid.rows,
        spanOf(heights, tops, item.row, item.rows),
      );
      subgrid.rows.gap = rowGap;
      const height = Math.max(
        child.verticalExtra,
        tall - child.marginTop - child.marginBottom,
      );
      FLEXED_HEIGHT.set(child, height - child.verticalExtra);
      try {
        layoutAcross(item, child.width, area, ctx);
      } finally {
        FLEXED_HEIGHT.delete(child);
      }
      child.height = height;
    } else if (top || bottom) {
      dy = (tall - outerHeight) * (top && bottom ? 0.5 : top ? 1 : 0);
    }
    // one aligned by its baseline meets its row's, and is not stretched: as
    // far from the row's start, or in the last group from its end, as that
    // takes
    else if (item.shim !== undefined) dy = item.shim;
    else if (item.shimEnd !== undefined) {
      dy = tall - outerHeight - item.shimEnd;
    } else if (align === 'center') {
      dy = (tall - outerHeight) / 2;
      safeY = keptIn(alignText);
    } else if (align === 'flex-end') {
      dy = tall - outerHeight;
      safeY = keptIn(alignText);
    }
    // and one that takes no part aligns to the start, its fallback, and
    // is not stretched either
    else if (
      (align === 'stretch' || align === 'normal') &&
      child.style.height === AUTO &&
      !child.style.heightKeyword &&
      (align === 'stretch' ||
        (!keepsOwnSize(child) && !child.style.aspectRatio))
    ) {
      // a stretched item is its area's height, within its own least and
      // greatest (10.3): taller than what it holds, or shorter where its
      // tracks let it be, what it holds then running past it. An image or
      // a box with an `aspect-ratio` keeps its own height under `normal`,
      // which stretches only an item with neither a natural size nor a
      // ratio, and is stretched by `stretch`, the grid's or its own (6.2,
      // and CSS Box Alignment 3, 6.1). Most form controls stretch
      // (`keepsOwnSize`).
      const stretched = tall - child.marginTop - child.marginBottom;
      const inArea = Math.max(stretched, child.verticalExtra);
      const sized = child.style.heightSize;
      // and a `calc-size()` of `auto` is of that height, which it may run
      // past as it may anything
      const height = clampHeight(
        child,
        sized
          ? sizeFrom(
              sized,
              inArea,
              child.setExtraY,
              child.style.boxSizing,
              tall,
            )
          : inArea,
      );
      // and one with a ratio that is not stretched across is as wide as
      // that height makes it (CSS Sizing 4, 5.1)
      const wide =
        child.style.width === AUTO &&
        !child.style.widthKeyword &&
        !(justify === 'stretch' && !left && !right) &&
        height !== child.height
          ? widthThroughRatio(child, height)
          : null;
      const width =
        wide === null ? child.width : clampWidth(child, wide, area, ctx);
      // what is in it takes its percentages of that height, which a
      // stretch makes definite, as it does a flex item's — and an item that
      // is a flex or grid container lays its own items out in it (11.1:
      // "the grid area's width and height are considered definite for this
      // purpose"): a card's `margin-top: auto` takes what its row is taller
      // than the card by, its `flex: 1` grows into it (CSS Flexbox 8.1,
      // 9.7). Its content's own height is the same layout, and kept.
      // A table shares out among its rows what the area is taller than
      // they are (`layoutTable`), and is no shorter than they are however
      // short its area: its rows are the least it can be, as they are
      // where it has a height of its own (CSS 2.1 17.5.3).
      if (
        child.kind !== 'replaced' &&
        (wide !== null ||
          takesPercentHeights(child) ||
          itemsTakeHeight(child, height, ctx) ||
          (child.kind === 'flex' && height !== child.height) ||
          // and an orthogonal flow, whose lines run that way, along all of
          // that height: laid out at its content's, its text stayed at the
          // top of an item that starts it at the bottom, or centres it
          (framed.any && FRAMES.has(child) && height !== child.height) ||
          (child.kind === 'table' && height > child.height + 0.01))
      ) {
        FLEXED_HEIGHT.set(child, Math.max(0, height - child.verticalExtra));
        try {
          layoutAcross(item, width, area, ctx);
        } finally {
          FLEXED_HEIGHT.delete(child);
        }
      }
      child.width = width;
      child.height =
        child.kind === 'table' ? Math.max(height, child.height) : height;
      centreButton(child);
    }
    // `dx` from its area's start, which is its right where it runs right
    // to left
    moveTo(
      child,
      rtl
        ? box.contentX +
            mirror -
            lefts[item.col] -
            (safeX ? Math.max(0, dx) : dx) -
            outerWidth +
            child.marginLeft
        : box.contentX +
            lefts[item.col] +
            child.marginLeft +
            (safeX ? Math.max(0, dx) : dx),
      box.contentY +
        tops[item.row] +
        child.marginTop +
        (safeY ? Math.max(0, dy) : dy),
    );
  }
  // what is from the cut on is set aside, where it was and as tall
  if (cut < rowCount) {
    const aside = new Set<Box>();
    for (const item of items) if (item.row >= cut) aside.add(item.box);
    setAsideOf(box, aside, height, ctx);
  }
  if (!ctx.probing) {
    const areas: number[] = [];
    for (const item of items) {
      areas.push(item.col, item.cols, item.row, item.rows);
    }
    KEPT_ROWS.set(box, {
      items: items.map((item) => item.box),
      areas,
      heights,
      tops,
    });
  }
  return height;
}

/** What a grid's last layout that was not a probe made of its rows: the
 *  items it placed, by box and by area, and the rows' sizes and tops from
 *  its content top. */
interface KeptRows {
  items: Box[];
  /** Each item's column, columns spanned, row and rows spanned. */
  areas: number[];
  heights: number[];
  tops: number[];
}

/** By grid, what a layout that stops keeps of its rows (`cutAt`). */
const KEPT_ROWS = new WeakMap<Box, KeptRows>();

/**
 * The first of a grid's rows a layout that stops (`until`) keeps as they
 * were, its items set aside: the first whose last layout started below
 * where the layout stops, on a grid laid out before with the same items in
 * the same areas — or the row count, for none. A row's size is its items'
 * alone but where something shares the grid's height out among its rows,
 * so the rows are laid out whole where one is a share (`fr`) or a
 * percentage, the gap is one, the grid has a height of its own or a least
 * one (`fixed`), an item spans the cut, an item is a subgrid or the grid
 * is one, or the layout is a probe, crosses a fresh tree (`reach`) or is
 * in columns. Next.js's blog is a grid of cards, 1,008 boxes laid out at
 * every step of a drag, most of them below the window.
 */
function cutAt(
  box: Box,
  items: Item[],
  rowDefs: GridTrack[],
  ctx: LayoutContext,
  sub: Subgrid | null,
  fixed: boolean,
): number {
  const rows = rowDefs.length;
  const until = ctx.until;
  if (
    until === undefined ||
    ctx.reach !== undefined ||
    ctx.probing ||
    sub !== null ||
    fixed ||
    isPct(box.style.rowGap)
  ) {
    return rows;
  }
  const kept = KEPT_ROWS.get(box);
  if (
    !kept ||
    kept.heights.length !== rows ||
    kept.items.length !== items.length
  ) {
    return rows;
  }
  let cut = rows;
  for (let r = 1; r < rows; r += 1) {
    if (box.contentY + kept.tops[r] > until) {
      cut = r;
      break;
    }
  }
  if (cut === rows) return rows;
  for (const track of rowDefs) {
    if (percentTrack(track)) return rows;
    const max = track.max;
    if (typeof max === 'object' && max !== null && 'fr' in max) return rows;
  }
  const areas = kept.areas;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (
      kept.items[i] !== item.box ||
      areas[i * 4] !== item.col ||
      areas[i * 4 + 1] !== item.cols ||
      areas[i * 4 + 2] !== item.row ||
      areas[i * 4 + 3] !== item.rows ||
      SUBGRIDS.has(item.box) ||
      (item.row < cut && item.row + item.rows > cut) ||
      (item.row >= cut && ctx.holders?.has(item.box))
    ) {
      return rows;
    }
  }
  return laidWholeAround(box) ? rows : cut;
}

/**
 * What a grid hands an item of its that is a subgrid along an axis (CSS
 * Grid 2, 9): the subgrid's tracks there are the grid's that it spans, so
 * its lines and their names come from the grid, and so do their sizes —
 * which the grid finds with the subgrid's items among its own, and only
 * then hands down. Made afresh by each layout of the grid, before it lays
 * the subgrid out.
 */
export interface SubgridAxis {
  /** The subgrid's lines: the grid's over its span, with their names and
   *  the subgrid's own (`subgridLines`). */
  lines: GridLines;
  /** The grid's track sizing functions over the span, which the subgrid
   *  sizes its tracks by until the grid has sized them. */
  defs: GridTrack[];
  /** The first of the grid's tracks it spans. */
  from: number;
  /** The grid's gap along the axis. */
  gap: number;
  /** Whether the subgrid's columns run the other way from its parent's,
   *  its `direction` being the other (CSS Grid 2, 9): its lines, tracks
   *  and items are its parent's over its span the other way round. */
  flipped: boolean;
  /** The grid's tracks over the span once it has sized them: their sizes,
   *  and where each starts from where the first does. */
  placed: { sizes: number[]; at: number[] } | null;
  /** The subgrid's items in its own lines, which the grid sizes its tracks
   *  with: placed before the grid's columns are sized, and for the rows,
   *  as tall as the subgrid's last layout made them at their widths. */
  items: Item[] | null;
  /** Down the rows, the baselines of the grid's rows the subgrid's items
   *  share with the grid's own (CSS Grid 2, 9), by the subgrid's row: how
   *  far below the track's start the row's first baseline is, and how far
   *  above its end its last baseline is (`alignBaselines`). */
  baselines?: { first: Map<number, number>; last: Map<number, number> };
}

interface Subgrid {
  cols: SubgridAxis | null;
  rows: SubgridAxis | null;
}

/**
 * Hand an item the height its area has for a second sizing of the tracks
 * across (CSS Grid 1, 12.1, steps 3 and 4), and say whether it measures
 * otherwise at it: what it measured before is forgotten where it does, and
 * its percentage base is put back where it does not. An orthogonal item
 * not stretched down its area has the area's height for the room its lines
 * wrap in, which it fits its content to (CSS Writing Modes 4, 7.3).
 */
export function measuresAgainAt(
  child: Box,
  height: number,
  ctx: LayoutContext,
): boolean {
  const base = child.percentHeightBase;
  child.percentHeightBase = height;
  const given =
    heightGiven(child) ??
    (orthogonalAuto(child) && Number.isFinite(height) ? height : null);
  if (given === null || laidAsGiven(child, given, ctx)) {
    child.percentHeightBase = base;
    return false;
  }
  // an orthogonal flow's root is as wide as its frame comes to at the
  // height it is given, which what it measured before was not at
  if (framed.any && FRAMES.has(child)) {
    child.intrinsicMinContent = -1;
    child.intrinsicMaxContent = -1;
  }
  return true;
}

/** The height of the area a subgrid of its parent's columns last laid an
 *  item out in, its own rows' or rows it takes from its parent: what the
 *  item's height is when the parent sizes its columns again with it
 *  (`subgridTakers`). */
const AREA_HEIGHT = new WeakMap<Box, number>();

/** Note the height of the area an item of a subgrid of its parent's columns
 *  is laid out in (`AREA_HEIGHT`). */
export function noteAreaHeight(child: Box, tall: number): void {
  AREA_HEIGHT.set(child, tall);
}

/**
 * The items of a grid's subgrids of its columns, at any depth, that may be
 * wider for the height their rows give them — an orthogonal flow, a ratio —
 * and that height, which their subgrid's layout recorded (`AREA_HEIGHT`).
 * A subgrid's rows that are its own are sized by its layout, which the
 * parent's first sizing of its columns comes before, so such an item is
 * measured there with no height and is measured again here with its row's
 * (CSS Grid 2, 9; CSS Grid 1, 12.1, steps 3 and 4).
 */
export function subgridTakers(
  items: Item[],
  until: number,
): { item: Item; tall: number }[] {
  const out: { item: Item; tall: number }[] = [];
  const into = (item: Item): void => {
    const inner = SUBGRIDS.get(item.box)?.cols?.items;
    if (!inner) return;
    for (const it of inner) {
      // one in column lanes that no line puts in them is measured for each
      // it could be in, and not at the height it came to in the one it is
      if (it.auto) continue;
      if (SUBGRIDS.get(it.box)?.cols) {
        into(it);
        continue;
      }
      const child = it.box;
      if (!takesHeight(child) && !orthogonalAuto(child)) continue;
      const tall = AREA_HEIGHT.get(child);
      if (tall !== undefined && Number.isFinite(tall)) {
        out.push({ item: it, tall });
      }
    }
  };
  for (const item of items) if (item.row < until) into(item);
  return out;
}

/** The subgrids among a grid's items, each with what the grid hands it
 *  (`SubgridAxis`), by box; set by the grid's layout for its items alone,
 *  and none for a box that is no subgrid. */
const SUBGRIDS = new WeakMap<Box, Subgrid>();

/** Whether a box is a subgrid of its grid's columns, as that grid's layout
 *  has said, which its width is not its own in. */
export function subgridsColumns(box: Box): boolean {
  return !!SUBGRIDS.get(box)?.cols;
}

/** Whether a grid item is a subgrid in its rows, whose items are in its
 *  parent's rows and are broken as theirs are (`laneSets`). */
export function rowSubgrid(box: Box): boolean {
  return SUBGRIDS.get(box)?.rows != null;
}

/** A grid's items placed in its lines, and the tracks they are in, an
 *  `auto-fit` one no item is in gone: what its layout sizes, and what a
 *  parent grid reads of a subgrid's columns before it lays it out. */
interface Plan {
  items: Item[];
  colLines: GridLines;
  rowLines: GridLines;
  cols: GridTrack[];
  rows: GridTrack[];
  /** The rows' tracks as the template has them. */
  explicitRows: GridTrack[];
  keepCols: boolean[] | null;
  keepRows: boolean[] | null;
  colGap: number;
  rowGap: number;
}

/**
 * Place a grid's items (`boxes`, its in-flow children) and find the
 * tracks they are in: the explicit grid's — the templates', and as many
 * more as the areas need — and those the placement makes past it. A
 * subgrid's are its parent's in each axis it takes from it (`sub`), where
 * it has as many tracks as it spans and no more, an item past them pulled
 * back into them. Each item that is a subgrid itself is handed its lines
 * here, and its columns' items are placed too (`SUBGRIDS`).
 */
function planGrid(
  box: Box,
  boxes: Box[],
  contentWidth: number,
  definite: number,
  sub: Subgrid | null,
  /** The width its columns' `repeat()` is counted against: `contentWidth`,
   *  but none for a probe of its narrowest. */
  counted = contentWidth,
  /** Whether this is a plan of no items, for what the grid comes to empty
   *  (`emptyGrid`), which orders nothing it holds. */
  bare = false,
): Plan {
  const style = box.style;
  for (const child of boxes) {
    // While the columns are sized, the area an item is in has no width for
    // the percentages in its margins and its padding to be of, and they
    // are of nothing (CSS Sizing 3, 5.2.1): a column is as wide as what
    // is in the item. They are of the area once it has a width
    // (`layoutItem`). Taken of the grid's width, an item `margin: 0 25%`
    // made its `min-content` column half the grid wide.
    resolveEdges(child, 0);
  }
  // placed, and painted, in `order`
  if (!bare) inOrder(box, boxes);
  // the gaps: a percentage of the grid's content size along them, and of
  // nothing where that is not known yet (CSS Box Alignment 3, 8.3); a
  // subgrid's `normal` is its parent's
  const colGap =
    sub?.cols && style.columnGapNormal
      ? sub.cols.gap
      : gapOf(style.columnGap, contentWidth);
  const rowGap =
    sub?.rows && style.rowGapNormal
      ? sub.rows.gap
      : gapOf(style.rowGap, definite);

  const areas = style.gridAreas;
  const template = sub?.cols
    ? inherited(sub.cols)
    : trackList(
        style.gridColumns,
        counted,
        colGap,
        undefined,
        leastAlong(box, false),
        mostAlong(box, false),
      );
  const rowList = sub?.rows
    ? inherited(sub.rows)
    : trackList(
        style.gridRows,
        definite,
        rowGap,
        undefined,
        leastAlong(box, true),
        mostAlong(box, true),
      );
  const explicitCols = sub?.cols
    ? sub.cols.lines.tracks
    : Math.max(template.tracks.length, areas?.columns ?? 0);
  const explicitRows = sub?.rows
    ? sub.rows.lines.tracks
    : Math.max(rowList.tracks.length, areas?.rows ?? 0);
  // an item placed before the explicit grid makes implicit tracks there
  // (CSS Grid 1, 7.5), which every line is counted past: a subgrid's lines
  // are its parent's, and it has none
  const leadCols = sub?.cols
    ? 0
    : leadingTracks(
        boxes,
        gridLines(explicitCols, template.names, areas, 'columns'),
        false,
      );
  const leadRows = sub?.rows
    ? 0
    : leadingTracks(
        boxes,
        gridLines(explicitRows, rowList.names, areas, 'rows'),
        true,
      );
  const colLines =
    sub?.cols?.lines ??
    withLead(
      gridLines(explicitCols, template.names, areas, 'columns'),
      leadCols,
    );
  const rowLines =
    sub?.rows?.lines ??
    withLead(gridLines(explicitRows, rowList.names, areas, 'rows'), leadRows);
  const items = place(
    boxes,
    colLines,
    rowLines,
    style.gridAutoFlow,
    sub?.cols ? explicitCols : null,
    sub?.rows ? explicitRows : null,
  );
  // every row the explicit grid has, whether or not an item is in it
  const allRows = items.reduce(
    (n, item) => Math.max(n, item.row + item.rows),
    leadRows + explicitRows,
  );
  const explicit = rowList.tracks;
  const autoCol = implicitTrack(
    style.gridAutoColumnsWritten,
    style.gridAutoColumns,
  );
  const autoRow = implicitTrack(style.gridAutoRowsWritten, style.gridAutoRows);
  const cols: GridTrack[] = [];
  for (let c = 0; c < leadCols; c += 1) cols.push(autoCol(c - leadCols));
  cols.push(...template.tracks);
  // an item placed past the explicit grid makes tracks of its own
  const widest = items.reduce(
    (n, item) => Math.max(n, item.col + item.cols),
    Math.max(items.length > 0 ? 1 : 0, leadCols + explicitCols),
  );
  while (cols.length < widest) {
    cols.push(autoCol(cols.length - leadCols - template.tracks.length));
  }
  const allRowDefs: GridTrack[] = [];
  for (let r = 0; r < allRows; r += 1) {
    allRowDefs.push(
      (r >= leadRows ? explicit[r - leadRows] : undefined) ??
        autoRow(r < leadRows ? r - leadRows : r - leadRows - explicit.length),
    );
  }
  // the subgrids among the items, in the lines they span
  for (const item of items) {
    const subgrid = subgridOf(item, colLines, rowLines, cols, allRowDefs, [
      colGap,
      rowGap,
    ]);
    if (!subgrid) {
      SUBGRIDS.delete(item.box);
      continue;
    }
    SUBGRIDS.set(item.box, subgrid);
    // its columns' items, which this grid's columns are sized with
    if (subgrid.cols) {
      const child = item.box;
      subgrid.cols.items = child.style.gridLanes
        ? lanesSubgridItems(child, subgrid.cols, 'cols')
        : planGrid(child, inFlow(child), NaN, percentBaseInside(child), subgrid)
            .items;
    }
  }
  // An `auto-fit` repetition no item is in collapses (7.2.3.2): it is out
  // of the sizing and the distribution, and the gaps on either side of it
  // are one. The items are placed in the tracks that stay, and the ones
  // that go are put back as nothing where the lines are read.
  const keepCols = keptTracks(
    cols.length,
    template.fit && [template.fit[0] + leadCols, template.fit[1] + leadCols],
    items,
    true,
  );
  const keepRows = keptTracks(
    allRows,
    rowList.fit && [rowList.fit[0] + leadRows, rowList.fit[1] + leadRows],
    items,
    false,
  );
  const rowDefs = keepRows
    ? allRowDefs.filter((_, r) => keepRows[r])
    : allRowDefs;
  if (keepCols) {
    const kept = cols.filter((_, c) => keepCols[c]);
    cols.length = 0;
    cols.push(...kept);
  }
  if (keepCols || keepRows) {
    const colAt = indexOfKept(keepCols);
    const rowAt = indexOfKept(keepRows);
    for (const item of items) {
      if (colAt) item.col = colAt[item.col];
      if (rowAt) item.row = rowAt[item.row];
    }
  }
  return {
    items,
    colLines,
    rowLines,
    cols,
    rows: rowDefs,
    explicitRows: explicit,
    keepCols,
    keepRows,
    colGap,
    rowGap,
  };
}

/** How many implicit tracks the items' lines make before a grid's explicit
 *  grid on an axis (CSS Grid 1, 7.5): as many as the line furthest before
 *  its first is, up to the grid's limit. */
export function leadingTracks(
  boxes: Box[],
  lines: GridLines,
  rows: boolean,
): number {
  let lead = 0;
  for (const child of boxes) {
    const s = child.style;
    const [from] = rows
      ? placement(s.gridRowStart, s.gridRowEnd, lines, true)
      : placement(s.gridColumnStart, s.gridColumnEnd, lines, true);
    if (from !== null && from < 0) lead = Math.max(lead, -from);
  }
  // as far as line -10000, which is where Gecko and Blink clamp a grid's
  // lines (CSS Grid 2, 7.10)
  return Math.min(lead, 9999);
}

/**
 * Make an item of a grid lanes container a subgrid of its lanes (CSS Grid
 * 3, 3.2), on the axis the lanes are: its lines the lanes' from `from`
 * across `span`, with the names of theirs where it was placed by them, and
 * its tracks' sizing functions theirs. Its columns' items are planned in
 * them, which size the lanes (`laneSubgridItems`). The other axis, which
 * stacks, it takes from no one. Whether it is a subgrid of them: a box
 * that is not is cleared of what an earlier layout handed it.
 */
export function laneSubgrid(
  child: Box,
  lines: GridLines,
  defs: GridTrack[],
  from: number,
  span: number,
  gap: number,
  axis: 'cols' | 'rows',
): boolean {
  const style = child.style;
  const names =
    axis === 'cols' ? style.gridColumns?.subgrid : style.gridRows?.subgrid;
  if (
    !style.grid ||
    // grid lanes in grid lanes subgrid the lanes where theirs are on the
    // same axis, and never in their stacking axis (CSS Grid 3, 3.2)
    (style.gridLanes && lanesAreRows(style) !== (axis === 'rows')) ||
    !names ||
    laidOutApart(child)
  ) {
    SUBGRIDS.delete(child);
    return false;
  }
  const which = axis === 'cols' ? 'columns' : 'rows';
  const flipped = axis === 'cols' ? runsAgainst(child) : rowsAgainst(child);
  const sub: SubgridAxis = {
    lines: subgridLines(
      lines,
      from,
      span,
      names,
      style.gridAreas,
      which,
      flipped,
    ),
    defs: spanned(defs, from, span, flipped),
    from,
    gap,
    flipped,
    placed: null,
    items: null,
  };
  const subgrid: Subgrid =
    axis === 'cols' ? { cols: sub, rows: null } : { cols: null, rows: sub };
  SUBGRIDS.set(child, subgrid);
  if (axis === 'cols') {
    sub.items = style.gridLanes
      ? lanesSubgridItems(child, sub, 'cols')
      : planGrid(child, inFlow(child), NaN, percentBaseInside(child), subgrid)
          .items;
  }
  return true;
}

/**
 * A grid lanes subgrid's items in its lanes, which size its parent's tracks
 * there (CSS Grid 2, 9): each where its line puts it, and one with none at
 * every start it could have, since where it goes is only known once the
 * items before it are laid out (CSS Grid 3, 3.4). Each that subgrids the
 * lanes in turn is set up in them (`laneSubgrid`). Down row lanes, each
 * is as tall as the subgrid's last layout made it (`heights`), which hands
 * them on from there.
 */
export function lanesSubgridItems(
  box: Box,
  sub: SubgridAxis,
  axis: 'cols' | 'rows',
  heights = false,
): Item[] {
  const rows = axis === 'rows';
  const lines = sub.lines;
  const n = Math.max(1, lines.tracks);
  const bare = gridLines(
    n,
    Array.from({ length: n + 1 }, () => []),
    null,
    rows ? 'rows' : 'columns',
  );
  const out: Item[] = [];
  for (const child of inFlow(box)) {
    if (!heights) resolveEdges(child, 0);
    const s = child.style;
    const [first, wanted] = rows
      ? placement(s.gridRowStart, s.gridRowEnd, lines, true)
      : placement(s.gridColumnStart, s.gridColumnEnd, lines, true);
    const [given, cut] =
      first === null ? [null, wanted] : fromFirstLine(first, wanted);
    const span = Math.min(cut, n);
    const start = given === null ? null : Math.min(given, n - span);
    if (!heights) {
      laneSubgrid(
        child,
        start === null ? bare : lines,
        sub.defs,
        start ?? 0,
        span,
        sub.gap,
        axis,
      );
    }
    const height = heights ? child.height : NaN;
    const at = (p: number): Item => ({
      box: child,
      col: rows ? 0 : p,
      cols: rows ? 1 : span,
      row: rows ? p : 0,
      rows: rows ? span : 1,
      min: -1,
      max: -1,
      across: false,
      before: 0,
      after: 0,
      height,
    });
    if (start !== null) out.push(at(start));
    else {
      for (let p = 0; p + span <= n; p += 1) {
        out.push(span < n ? { ...at(p), auto: true } : at(p));
      }
    }
  }
  return out;
}

/** What a grid hands a subgrid of it on an axis, where it is one. */
export function subgridAxisOf(
  box: Box,
  axis: 'cols' | 'rows',
): SubgridAxis | null {
  return SUBGRIDS.get(box)?.[axis] ?? null;
}

/** A lanes subgrid's items as items of the lanes, in their tracks from
 *  `from`, with its margin, border and padding at its edges (CSS Grid 2,
 *  9): its columns' as planned, its rows' as its last layout made them. */
export function laneSubgridItems(
  child: Box,
  from: number,
  span: number,
  axis: 'cols' | 'rows',
  loose = false,
): Item[] {
  const across = axis === 'cols';
  return throughSubgrid(
    {
      box: child,
      col: across ? from : 0,
      cols: across ? span : 1,
      row: across ? 0 : from,
      rows: across ? 1 : span,
      min: -1,
      max: -1,
      across: false,
      before: 0,
      after: 0,
      height: NaN,
    },
    axis,
    loose,
  );
}

/** Hand a lanes subgrid the lanes it was placed in, sized, before it is
 *  laid out in them: what they are, where each starts, and their gap. */
export function laneSubgridPlaced(
  child: Box,
  axis: 'cols' | 'rows',
  sizes: number[],
  at: number[],
  defs: GridTrack[],
  from: number,
  span: number,
  gap: number,
): void {
  const sub = SUBGRIDS.get(child)?.[axis];
  if (!sub) return;
  sub.defs = spanned(defs, from, span, sub.flipped);
  sub.placed = placedFor(sub, spanOf(sizes, at, from, span));
  sub.gap = gap;
}

/** A grid's children that are its items: what is in its flow. */
function inFlow(box: Box): Box[] {
  const legend = legendPlacedIn(box);
  return box.children.filter(
    (child) =>
      !child.outOfFlow &&
      child !== legend &&
      !(child.kind === 'text' && isBlank(child.text)),
  );
}

/** A subgrid's track list on an axis it takes from its parent: the
 *  parent's tracks over its span, and its lines' names. */
export function inherited(axis: SubgridAxis): ReturnType<typeof trackList> {
  return {
    tracks: axis.defs,
    names: axis.lines.names as string[][],
    fit: null,
  };
}

/** Whether a grid in a grid lays out what it holds apart from it, as an
 *  independent formatting context, and so subgrids nothing of it. */
function laidOutApart(child: Box): boolean {
  return (
    child.style.containerType !== 'normal' ||
    contained(child, CONTAIN_LAYOUT | CONTAIN_PAINT)
  );
}

/**
 * Whether an item of a grid is a subgrid, and on which axes: a grid
 * container with `subgrid` for its rows or its columns, which is no
 * subgrid where it lays out what it holds apart from the grid — as layout
 * or paint containment has it do, or being a size container — and its
 * template on that axis `none` (CSS Grid 2, 7.2.4; CSS Conditional 5, 5.1).
 * An item is in flow: an absolutely positioned box is none either.
 */
function subgridOf(
  item: Item,
  colLines: GridLines,
  rowLines: GridLines,
  cols: GridTrack[],
  rows: GridTrack[],
  [colGap, rowGap]: [number, number],
): Subgrid | null {
  const child = item.box;
  const style = child.style;
  // a grid lanes container subgrids its lanes and never its stacking axis
  // (CSS Grid 3, 3.2)
  const lanes = style.gridLanes
    ? lanesAreRows(style)
      ? 'rows'
      : 'cols'
    : null;
  const across = lanes === 'rows' ? undefined : style.gridColumns?.subgrid;
  const down = lanes === 'cols' ? undefined : style.gridRows?.subgrid;
  if (!style.grid || (!across && !down) || laidOutApart(child)) {
    return null;
  }
  const axis = (
    names: SubgridNames,
    lines: GridLines,
    defs: GridTrack[],
    from: number,
    span: number,
    gap: number,
    which: 'columns' | 'rows',
  ): SubgridAxis => {
    const flipped =
      which === 'columns' ? runsAgainst(child) : rowsAgainst(child);
    return {
      lines: subgridLines(
        lines,
        from,
        span,
        names,
        style.gridAreas,
        which,
        flipped,
      ),
      defs: spanned(defs, from, span, flipped),
      from,
      gap,
      flipped,
      placed: null,
      items: null,
    };
  };
  return {
    cols: across
      ? axis(across, colLines, cols, item.col, item.cols, colGap, 'columns')
      : null,
    rows: down
      ? axis(down, rowLines, rows, item.row, item.rows, rowGap, 'rows')
      : null,
  };
}

/**
 * What sizes a grid's tracks on an axis: its items, but for a subgrid on
 * that axis, which is as if it held nothing (CSS Grid 2, 9) and whose
 * items size them instead (`throughSubgrid`).
 */
function sizedBy(items: Item[], axis: 'cols' | 'rows'): Item[] {
  if (!items.some((item) => SUBGRIDS.get(item.box)?.[axis])) return items;
  const out: Item[] = [];
  for (const item of items) {
    if (SUBGRIDS.get(item.box)?.[axis]) out.push(...throughSubgrid(item, axis));
    else out.push(item);
  }
  return out;
}

/**
 * A subgrid's items as items of its parent on an axis the subgrid takes
 * from it (CSS Grid 2, 9): in the parent's tracks, and with the subgrid's
 * margin, border and padding at an edge of it as more margin for an item
 * at that edge, and half what its gap is more than its parent's for one
 * that is not — an item of a subgrid in it as its items are, the margins
 * adding up. The margin at an edge is the track's there whatever is in it,
 * as an empty item's (`Item.edge`), which takes no part of a gap. The other
 * axis is the subgrid's, and none of the parent's.
 */
function throughSubgrid(
  item: Item,
  axis: 'cols' | 'rows',
  /** Whether it has no line of its own in the lanes, or is in a subgrid that
   *  has none: each track it could be in is as large as the largest of its
   *  own, its gaps' share of an empty one among them (CSS Grid 3, 3.4.1). */
  loose = false,
): Item[] {
  const box = item.box;
  const sub = SUBGRIDS.get(box)?.[axis];
  if (!sub?.items) return [];
  const across = axis === 'cols';
  const inner: Item[] = [];
  for (const child of sub.items) {
    if (SUBGRIDS.get(child.box)?.[axis]) {
      for (const it of throughSubgrid(child, axis, loose || child.auto)) {
        inner.push(child.auto ? { ...it, auto: true } : it);
      }
    } else inner.push(child);
  }
  const startOf = (it: Item) => (across ? it.col : it.row);
  const spanOfItem = (it: Item) => (across ? it.cols : it.rows);
  const n = across ? item.cols : item.rows;
  const at = across ? item.col : item.row;
  // across, its start is its right in a grid that runs right to left
  const [edgeBefore, edgeAfter] = across ? inlineEdges(box) : blockEdges(box);
  const style = box.style;
  const gap = across
    ? style.columnGapNormal
      ? sub.gap
      : gapOf(style.columnGap, NaN)
    : style.rowGapNormal
      ? sub.gap
      : gapOf(style.rowGap, NaN);
  const half = (gap - sub.gap) / 2;
  const out: Item[] = [];
  const add = (it: Item, start: number, span: number) => {
    const end = start + span;
    const moved: Item = {
      ...it,
      min: -1,
      max: -1,
      before:
        it.before +
        (it.edge === 'end' && !loose
          ? 0
          : start === 0 || it.auto
            ? edgeBefore
            : half),
      after:
        it.after +
        (it.edge === 'start' && !loose
          ? 0
          : end === n || it.auto
            ? edgeAfter
            : half),
    };
    if (across) {
      // in the parent's columns, the other way round where they run the
      // other way
      moved.col = at + (sub.flipped ? n - end : start);
      if (sub.flipped && it.edge && it.edge !== 'both') {
        moved.edge = it.edge === 'start' ? 'end' : 'start';
      }
      moved.cols = span;
      moved.row = -1;
    } else {
      moved.row = at + (sub.flipped ? n - end : start);
      if (sub.flipped && it.edge && it.edge !== 'both') {
        moved.edge = it.edge === 'start' ? 'end' : 'start';
      }
      moved.rows = span;
      moved.col = -1;
    }
    out.push(moved);
  };
  for (const it of inner) add(it, startOf(it), spanOfItem(it));
  const edge = (at: Item['edge']): Item => {
    return { ...item, before: 0, after: 0, shim: 0, edge: at };
  };
  if (n > 1) {
    add(edge('start'), 0, 1);
    if (loose && n > 2) add(edge('both'), 1, 1);
    add(edge('end'), n - 1, 1);
  } else add(edge('both'), 0, 1);
  return out;
}

/** How far a subgrid of its parent's rows moves its tracks in from the
 *  parent's (`throughSubgrid`): its margin, border and padding before its
 *  first row and after its last, and half what its gap is more than its
 *  parent's on each side of a gap. */
function subgridRowEdges(
  box: Box,
  sub: SubgridAxis,
): [before: number, after: number, half: number] {
  const style = box.style;
  const gap = style.rowGapNormal ? sub.gap : gapOf(style.rowGap, NaN);
  return [...blockEdges(box), (gap - sub.gap) / 2];
}

/** Forget what a subgrid of its parent's rows, and those in it, measured of
 *  their widths, which were at other rows. */
export function forgetWidthsAtRows(box: Box): void {
  box.intrinsicMinContent = -1;
  box.intrinsicMaxContent = -1;
  for (const child of box.children) {
    if (SUBGRIDS.get(child)?.rows) forgetWidthsAtRows(child);
  }
}

/** Whether a grid is a subgrid of row lanes that have yet to size it, or of
 *  the rows of one. */
function inUnsizedLanes(box: Box): boolean {
  const rows = SUBGRIDS.get(box)?.rows;
  if (!rows || rows.placed) return false;
  const around = box.parent;
  return !!around && (around.style.gridLanes || inUnsizedLanes(around));
}

/** What the edges of a subgrid of its parent's rows take off each of them:
 *  what is before its first and after its last, its half of a gap either side
 *  of the rest, and what the subgrids around it take off them. */
function edgesOff(box: Box, sub: SubgridAxis): number[] {
  const [before, after, half] = subgridRowEdges(box, sub);
  const last = sub.defs.length - 1;
  const around = box.parent && SUBGRIDS.get(box.parent)?.rows;
  const outer = around
    ? edgesOff(box.parent!, around).slice(sub.from, sub.from + last + 1)
    : [];
  if (sub.flipped) outer.reverse();
  return sub.defs.map(
    (_, t) =>
      (t === 0 ? before : half) + (t === last ? after : half) + (outer[t] ?? 0),
  );
}

/** Take a subgrid's edges off its tracks of a length (`edgesOff`). */
function lessEdges(tracks: SizingTrack[], off: number[]): void {
  tracks.forEach((track, t) => {
    const less = off[t] ?? 0;
    const { min, max } = track;
    if (typeof min === 'number') track.min = Math.max(0, min - less);
    if (typeof max === 'number') track.max = Math.max(0, max - less);
  });
}

/** A subgrid's margin, border and padding at the start and at the end of
 *  its own rows: its top and its bottom, or its bottom and its top where
 *  its rows run up (`rowsRunUp`). Its margins are the other way round in a
 *  flow that runs left to right, which takes them so (`REFLECTED_MARGINS`). */
function blockEdges(box: Box): [number, number] {
  const mode = box.parent?.style.writingMode;
  const reflected = mode === 'vertical-lr' || mode === 'sideways-lr';
  const top =
    (reflected ? box.marginBottom : box.marginTop) + box.borderTop + box.padTop;
  const bottom =
    (reflected ? box.marginTop : box.marginBottom) +
    box.borderBottom +
    box.padBottom;
  return rowsRunUp(box) ? [bottom, top] : [top, bottom];
}

/**
 * Whether `normal` sizes a grid item as a replaced element, at its own size
 * (CSS Grid 1, 6.2): an image, a drawing, a frame, and of the form controls
 * a colour well, a `<progress>` and a `<meter>`, as Chromium has them. The
 * rest are inline blocks to CSS, whatever draws them, and stretch across
 * their area and down it as any box does: a field is as wide as its column,
 * and a checkbox in a 50px cell is 50px square, its mark in its middle
 * (WPT's grid-align-baseline-nested-intrinsic-sizing-001,
 * stretch-grid-item-checkbox-input, -radio-input, and
 * grid-self-alignment-stretch-input-range's `place-self: normal`).
 */
function keepsOwnSize(box: Box): boolean {
  return box.kind === 'replaced' && !STRETCHED_CONTROLS.has(box.replaced);
}

const STRETCHED_CONTROLS = new Set<Box['replaced']>([
  'input',
  'textarea',
  'select',
  'button',
  'file',
  'checkbox',
  'radio',
  'range',
]);

/** Whether an `overflow` makes a box a scroll container, which has no
 *  automatic least size (CSS Grid 1, 6.6): not a field, a drop-down or an
 *  input button, whose own box scrolls nothing, as in Chromium (WPT's
 *  stretch-grid-item-text-input-overflow), and a `<textarea>` as any box. */
function scrollable(box: Box): boolean {
  switch (box.replaced) {
    case 'input':
    case 'select':
    case 'button':
    case 'file':
      return false;
    default:
      return true;
  }
}

/** A subgrid's margin, border and padding at the start and at the end of
 *  its own columns: its left and its right, or its right and its left where
 *  it runs right to left. */
function inlineEdges(box: Box): [number, number] {
  const left = box.marginLeft + box.borderLeft + box.padLeft;
  const right = box.marginRight + box.borderRight + box.padRight;
  return box.style.direction === 'rtl' ? [right, left] : [left, right];
}

/** Whether a grid item's columns run the other way from its grid's: its
 *  `direction` is the other one. */
function runsAgainst(child: Box): boolean {
  const parent = child.parent?.style.direction ?? 'ltr';
  return child.style.direction !== parent;
}

/** Whether a grid's rows run up the frame it is laid out in: laid out from
 *  the frame's top and put back across after, by its own layout where it is
 *  an orthogonal subgrid (`ROWS_UP`), and with the rest of the flow where it
 *  is a vertical one that runs left to right (`reflectFrame`). */
function rowsRunUp(box: Box): boolean {
  const mode = box.style.writingMode;
  return ROWS_UP.has(box) || mode === 'vertical-lr' || mode === 'sideways-lr';
}

/** Whether a subgrid's rows run the other way from its grid's: its first is
 *  its grid's last of those it spans, as tall as the one at the other end. */
function rowsAgainst(child: Box): boolean {
  return !!child.parent && rowsRunUp(child) !== rowsRunUp(child.parent);
}

/** The parent's tracks a subgrid spans, the other way round where it
 *  runs the other way. */
function spanned(
  defs: GridTrack[],
  from: number,
  span: number,
  flipped: boolean,
): GridTrack[] {
  const out = defs.slice(from, from + span);
  return flipped ? out.reverse() : out;
}

/** Where a subgrid's tracks are, from its own start: where its parent
 *  placed them, from the far end of its span where it runs the other way. */
function placedFor(
  sub: SubgridAxis,
  placed: { sizes: number[]; at: number[] },
): { sizes: number[]; at: number[] } {
  if (!sub.flipped || !placed.sizes.length) return placed;
  const n = placed.sizes.length;
  const reach = placed.at[n - 1] + placed.sizes[n - 1];
  const sizes: number[] = [];
  const at: number[] = [];
  for (let t = n - 1; t >= 0; t -= 1) {
    sizes.push(placed.sizes[t]);
    at.push(reach - placed.at[t] - placed.sizes[t]);
  }
  return { sizes, at };
}

/**
 * An alignment keyword across a grid, read from its start to its end:
 * `left` and `right` are the physical sides, which in a grid that runs right
 * to left are its end and its start (CSS Box Alignment 3, 4.1), where every
 * other keyword is already one of the two. `text` is the value as written.
 */
export function inlineAligned(
  keyword: string,
  text: string,
  rtl: boolean,
): string {
  if (!rtl) return keyword;
  const word = text.trim().split(/\s+/).pop();
  if (word === 'left') return 'flex-end';
  if (word === 'right') return 'flex-start';
  return keyword;
}

/** Where `count` tracks from `from` are: their sizes, and where each
 *  starts from where the first does. */
function spanOf(
  sizes: number[],
  at: number[],
  from: number,
  count: number,
): { sizes: number[]; at: number[] } {
  const end = Math.min(sizes.length, from + count);
  const origin = at[from] ?? 0;
  return {
    sizes: sizes.slice(from, end),
    at: at.slice(from, end).map((a) => a - origin),
  };
}

/**
 * A subgrid's tracks on an axis it takes from its parent, from its content
 * edge, once the parent has sized them (CSS Grid 2, 9): where the parent's
 * are, less the subgrid's margin, border and padding before them — the
 * first starting at its content edge and the last ending at its far one,
 * those being an item's margins there — and each side of a gap between
 * them moved in by half what its own gap is more than its parent's. Null
 * where the parent has not sized them yet.
 */
export function fromParent(
  axis: SubgridAxis,
  gap: number,
  box: Box,
  dir: 'x' | 'y',
): { sizes: number[]; at: number[]; size: number } | null {
  const placed = axis.placed;
  if (!placed?.sizes.length) return null;
  const { sizes, at } = placed;
  const n = sizes.length;
  const [before, after] = dir === 'x' ? inlineEdges(box) : blockEdges(box);
  const size = Math.max(0, at[n - 1] + sizes[n - 1] - before - after);
  const half = (gap - axis.gap) / 2;
  const out = { sizes: [] as number[], at: [] as number[], size };
  for (let t = 0; t < n; t += 1) {
    const end = t === n - 1 ? size : at[t] + sizes[t] - before - half;
    // the last ends at the far content edge whatever its size, so one the
    // edge is wider than starts there too, and its line there is the last
    // line: kept where the parent's track starts, `3 / -1` ran past the
    // content edge by what the edge is wider (WPT's subgrid/abs-pos-002).
    // Not one a gap is wider than, which starts past half the gap, wherever
    // it ends, as every track does (subgrid/grid-gap-012)
    const from = at[t] - before;
    const start =
      t === 0 ? 0 : (t === n - 1 ? Math.min(from, end) : from) + half;
    out.at.push(start);
    // below nothing where its gap takes more than there is of it, so that an
    // area of several tracks ends at the last's own end (`extent`)
    out.sizes.push(end - start);
  }
  return out;
}

/** An axis's explicit tracks and the names of their lines, a `repeat()`
 *  of what fits counted out against its size where it has one, and once
 *  where it has none (CSS Grid 1, 7.2.3.2). */
export function trackList(
  template: GridTemplate | null,
  width: number,
  gap: number,
  /** How many times an auto repetition repeats, where something else has
   *  worked it out: grid lanes, whose repetitions may be sized by their
   *  content (CSS Grid 3, 3.1.1). */
  repetitions?: number,
  /** Where `width` is no size, the least the axis may come to: a
   *  `repeat()` is counted to fill that (`leastAlong`). */
  least = 0,
  /** Where `width` is no size, the most the axis may come to, NaN for no
   *  limit: a `repeat()` is counted to fit in that, or in `least` where
   *  that is more (`mostAlong`). */
  most = NaN,
): {
  tracks: GridTrack[];
  names: string[][];
  /** The tracks an `auto-fit` repeated, from and to. */
  fit: [number, number] | null;
} {
  if (!template) return { tracks: [], names: [[]], fit: null };
  const { repeat } = template;
  if (!repeat) {
    return { tracks: template.tracks, names: template.names, fit: null };
  }
  const outer = template.tracks;
  const unit = repeat.tracks;
  // what one repetition takes: its tracks' maximums where those are
  // lengths, no less than a minimum that is one, and their minimums where
  // they are not (7.2.3.2)
  const base = Number.isFinite(width) ? width : 0;
  const fixed = (track: GridTrack): number => {
    const least = lengthOf(track.min, base) ?? 0;
    return Math.max(lengthOf(track.max, base) ?? least, least);
  };
  const others = outer.reduce((sum, t) => sum + fixed(t), 0);
  const each = unit.reduce((sum, t) => sum + fixed(t), 0);
  let count = repetitions ?? 1;
  // with no size of its own, a greatest size is what it may not overflow,
  // a least size more than that being what it comes to: `max-width:
  // 300px` of 100px columns has three, where one repetition was counted
  // (7.2.3.2, as every engine has a least size over a greatest)
  const fits = Number.isFinite(width)
    ? width
    : Number.isFinite(most)
      ? Math.max(most, least)
      : NaN;
  if (repetitions === undefined && Number.isFinite(fits) && each > 0) {
    const room = fits - others - gap * outer.length;
    count = Math.max(1, Math.floor((room + gap) / (each + gap * unit.length)));
  } else if (repetitions === undefined && least > 0 && each > 0) {
    // with no size and a least one, as few as fill that (7.2.3.2)
    const room = least - others - gap * outer.length;
    count = Math.max(1, Math.ceil((room + gap) / (each + gap * unit.length)));
  }
  // the repetitions' lines where they meet carry the names of both sides
  const tracks: GridTrack[] = [];
  const names: string[][] = [];
  for (let i = 0; i < repeat.at; i += 1) {
    names.push(template.names[i]);
    tracks.push(outer[i]);
  }
  let line = [...template.names[repeat.at]];
  for (let k = 0; k < Math.min(count, 1000); k += 1) {
    line.push(...repeat.names[0]);
    for (let j = 0; j < unit.length; j += 1) {
      names.push(line);
      tracks.push(unit[j]);
      line = [...repeat.names[j + 1]];
    }
  }
  line.push(...repeat.after);
  for (let i = repeat.at; i < outer.length; i += 1) {
    names.push(line);
    tracks.push(outer[i]);
    line = [...template.names[i + 1]];
  }
  names.push(line);
  const repeated = Math.min(count, 1000) * unit.length;
  return {
    tracks,
    names,
    fit: repeat.fit ? [repeat.at, repeat.at + repeated] : null,
  };
}

/**
 * Place the items (CSS Grid 1, 8.5), which come in order-modified document
 * order, and each step takes them in it: an item with both its lines where
 * it says; one that names only the lines across the flow — its row, where
 * the grid fills its rows — in the first place free along them, past the
 * ones placed there before it; and the rest in order from a cursor that moves
 * along the flow and on to the next line of it — to the next where an
 * item's own line is before it — or, `dense`, from the start each time.
 * `grid-auto-flow: column` is the same with the axes turned round.
 */
function place(
  boxes: Box[],
  cols: GridLines,
  rows: GridLines,
  flow: ComputedStyle['gridAutoFlow'],
  /** How many columns, and rows, a subgrid has on an axis it takes from
   *  its parent: all it has, an area past them pulled back into them. */
  colLimit: number | null = null,
  rowLimit: number | null = null,
): Item[] {
  const byColumn = flow.startsWith('column');
  const dense = flow.endsWith('dense');
  // in the flow's terms: `a` along it, `b` across it
  const taken: boolean[][] = [];
  const free = (b: number, a: number, bs: number, as: number) => {
    for (let r = b; r < b + bs; r += 1) {
      for (let c = a; c < a + as; c += 1) if (taken[r]?.[c]) return false;
    }
    return true;
  };
  const take = (b: number, a: number, bs: number, as: number) => {
    for (let r = b; r < b + bs; r += 1) {
      const line = (taken[r] ??= []);
      for (let c = a; c < a + as; c += 1) line[c] = true;
    }
  };
  const placed = boxes.map((box) => {
    const style = box.style;
    const [col, colSpan] = clampTo(
      placement(
        style.gridColumnStart,
        style.gridColumnEnd,
        cols,
        colLimit !== null,
      ),
      colLimit,
    );
    const [row, rowSpan] = clampTo(
      placement(style.gridRowStart, style.gridRowEnd, rows, rowLimit !== null),
      rowLimit,
    );
    return byColumn
      ? { box, a: row ?? -1, as: rowSpan, b: col ?? -1, bs: colSpan }
      : { box, a: col ?? -1, as: colSpan, b: row ?? -1, bs: rowSpan };
  });
  // 1. what says both where it goes
  for (const p of placed) if (p.a >= 0 && p.b >= 0) take(p.b, p.a, p.bs, p.as);
  // 2. what says only which line of the flow
  const past = new Map<number, number>();
  for (const p of placed) {
    if (p.b < 0 || p.a >= 0) continue;
    let a = dense ? 0 : (past.get(p.b) ?? 0);
    while (!free(p.b, a, p.bs, p.as) && a < 10_000) a += 1;
    p.a = a;
    take(p.b, a, p.bs, p.as);
    past.set(p.b, a + p.as);
  }
  // 3. how long a line of the flow is: the explicit grid's and the
  // implicit tracks before it, and as long as the items with a place along
  // it and the longest span without one need
  const along = byColumn ? rows : cols;
  let length = (along.lead ?? 0) + along.tracks;
  for (const p of placed)
    length = Math.max(length, p.a >= 0 ? p.a + p.as : p.as);
  // 4. the rest, in order, from the cursor
  let cursorB = 0;
  let cursorA = 0;
  for (const p of placed) {
    if (p.b >= 0) continue;
    if (dense) {
      cursorB = 0;
      cursorA = 0;
    }
    if (p.a >= 0) {
      let b = p.a < cursorA ? cursorB + 1 : cursorB;
      while (!free(b, p.a, p.bs, p.as)) b += 1;
      p.b = b;
    } else {
      let b = cursorB;
      let a = cursorA;
      for (;;) {
        if (a + p.as > length) {
          b += 1;
          a = 0;
          continue;
        }
        if (free(b, a, p.bs, p.as)) break;
        a += 1;
      }
      p.b = b;
      p.a = a;
    }
    take(p.b, p.a, p.bs, p.as);
    cursorB = p.b;
    cursorA = p.a + p.as;
  }
  return placed.map((p) => {
    // and what the placement put past a subgrid's last track, in it
    const [col, cols] = clampTo(byColumn ? [p.b, p.bs] : [p.a, p.as], colLimit);
    const [row, rows] = clampTo(byColumn ? [p.a, p.as] : [p.b, p.bs], rowLimit);
    return {
      box: p.box,
      row: row!,
      rows,
      col: col!,
      cols,
      min: -1,
      max: -1,
      across: false,
      before: 0,
      after: 0,
      height: NaN,
    };
  });
}

/**
 * An area on an axis of a subgrid, which has no tracks past those it
 * spans (CSS Grid 2, 9): pulled back as a grid too large for the UA's
 * limit is (CSS Grid 1, 8.5.1) — cut at the last line, or where it starts
 * past it, one track, the last. Engines pull an area back before the
 * placement finds where the rest go, which is what the placement then
 * flows around. As it was where there is no limit.
 */
export function clampTo(
  [start, span]: [number | null, number],
  limit: number | null,
): [number | null, number] {
  if (limit === null) return [start, span];
  if (start === null) return [null, Math.min(span, limit)];
  [start, span] = fromFirstLine(start, span);
  if (start >= limit) return [limit - 1, 1];
  return [start, Math.min(span, limit - start)];
}

/**
 * An area on an axis of a subgrid that starts before its first line, as a
 * span counted back past it to a name does: cut at the first line, one
 * track where it ends before it (CSS Grid 2, 9), as one past its last line
 * is cut at that. It was moved along whole, as in a grid with no tracks
 * before its first line, and `span b 2 / b 2` ended a track late (WPT's
 * subgrid/line-names-004). Its placement is asked for the line before the
 * first (`placement`'s `before`).
 */
export function fromFirstLine(start: number, span: number): [number, number] {
  if (start >= 0) return [start, span];
  return [0, Math.max(1, span + start)];
}

/** A track's minimum or maximum where it is a length or a percentage of
 *  `base`, never below zero; null where it is content or an `fr`. */
function lengthOf(
  len: GridTrack['min'] | GridTrack['max'],
  base: number,
): number | null {
  if (typeof len === 'number') return Math.max(0, len);
  if (
    typeof len === 'object' &&
    len !== null &&
    !('fr' in len) &&
    !('fit' in len) &&
    isPct(len)
  ) {
    return Math.max(0, resolve(len, base));
  }
  return null;
}

/** The size of the tracks from one to `count` after it, the gaps and the
 *  space distributed between them included. */
export function extent(
  sizes: number[],
  at: number[],
  from: number,
  count: number,
): number {
  const last = Math.min(sizes.length, from + count) - 1;
  if (last < from) return 0;
  return Math.max(0, at[last] + sizes[last] - at[from]);
}

/**
 * The content size a size-contained grid comes to as though it held no
 * items (CSS Containment 2, 3.2): its explicit tracks — a `repeat()`
 * counted as for any grid, an `auto-fit` one's tracks collapsed, as no item
 * is in them — sized with nothing in them in the room it is laid out in,
 * and the gaps between. So a column `minmax(50px, 100px)` is 50 at the
 * grid's narrowest and 100 at its widest, and one its content sizes is
 * nothing. What it holds is still placed and laid out in the tracks the
 * grid's own layout sizes with it, as Blink and Gecko lay it out (WPT's
 * contain-size-grid-003, whose items size an `auto` column the grid is no
 * wider for).
 */
export function emptyGrid(
  box: Box,
  contentWidth: number,
  definite: number,
  ctx: LayoutContext,
): { width: number; height: number } {
  const narrowest = ctx.probing && contentWidth === MIN_CONTENT_PROBE;
  const own = Number.isFinite(definite);
  const plan = planGrid(
    box,
    [],
    contentWidth,
    definite,
    null,
    narrowest ? NaN : contentWidth,
    true,
  );
  const across = sizeTracks(
    plan.cols.map((track) => sizing(track, narrowest ? NaN : contentWidth)),
    [],
    {
      available: contentWidth,
      least: leastWidthInside(box),
      gap: plan.colGap,
      stretch: false,
    },
  );
  const down = sizeTracks(
    plan.rows.map((track) => sizing(track, definite)),
    [],
    {
      available: own ? definite : Infinity,
      least: own ? 0 : leastHeight(box),
      gap: plan.rowGap,
      stretch: false,
    },
  );
  const sum = (sizes: number[], gap: number): number => {
    let total = gap * Math.max(0, sizes.length - 1);
    for (const size of sizes) total += size;
    return total;
  };
  return { width: sum(across, plan.colGap), height: sum(down, plan.rowGap) };
}

/** How wide a grid's tracks come at their narrowest, for a layout of it with
 *  no limit that has its own going on: the box as that layout has it. */
function narrowestOfGrid(box: Box, ctx: LayoutContext): number {
  const { width, height, percentHeightBase } = box;
  const edges = lentEdges(box);
  try {
    const narrowest = measureIntrinsicWidth(box, ctx, MIN_CONTENT_PROBE, true);
    return narrowest - box.horizontalExtra;
  } finally {
    edges();
    box.width = width;
    box.height = height;
    box.percentHeightBase = percentHeightBase;
  }
}

/** An item's max-content width, its border box's: measured once in the
 *  box's life, as a table cell's is (`Box.intrinsicMaxContent`). Its
 *  content's, whatever width it has of its own (`minContentOf`). */
function maxContentOf(box: Box, ctx: LayoutContext): number {
  if (box.intrinsicMaxContent < 0) {
    box.intrinsicMaxContent = measureIntrinsicWidth(
      box,
      ctx,
      Infinity,
      box.kind !== 'replaced',
    );
  }
  return box.intrinsicMaxContent;
}

/**
 * An item's min-content width, its border box's. What it is measured for is
 * what it contributes to its columns, and the width a percentage makes of
 * them is not known then: a box that is not replaced is as wide as its
 * content for that, whatever its own `width` says, and a replaced element
 * takes its percentage of nothing (CSS Sizing 3, 5.2.1). A width that is a
 * length is weighed apart (`trackContributions`).
 */
function minContentOf(box: Box, ctx: LayoutContext): number {
  return measureIntrinsicWidth(
    box,
    ctx,
    MIN_CONTENT_PROBE,
    box.kind !== 'replaced',
  );
}

/**
 * Lay an item out in its area: stretched across it where its width is
 * `auto` and it is stretched, or at its content's width, no wider than
 * the area, where it is aligned instead.
 *
 * The area is the item's containing block (CSS Grid 1, 3.3), so it is its
 * width that a percentage in the item's margins, its padding, its
 * `min-width` and its `max-width` is of (6.4, and CSS 2.1 8.3, 8.4 and
 * 10.4), whatever width the item comes to in it. With its own width
 * standing for its area's, an item `width: 50%; max-width: 80%` was four
 * tenths of its column, and one `min-width: 50%` aligned to the start was
 * as wide as its text.
 */
export function layoutItem(
  item: Item,
  area: number,
  ctx: LayoutContext,
  /** The height of the rows it spans, where they have one yet. */
  rows: number,
  /** Whether it is sized to its content in the area, whatever aligns it:
   *  grid lanes' items along the stacking axis (`grid-lanes.ts`). */
  fit = false,
): void {
  const child = item.box;
  const style = child.style;
  const parent = child.parent?.style;
  const justify =
    style.justifySelf === 'auto'
      ? (parent?.justifyItems ?? 'normal')
      : style.justifySelf;
  resolveEdges(child, area);
  GRID_AREA_WIDTH.set(child, area);
  const margins = child.marginLeft + child.marginRight;
  const room = Math.max(0, area - margins);
  const subgrid = SUBGRIDS.get(child);
  if (subgrid?.cols) {
    // a subgrid is stretched across its area whatever its own width and
    // alignment say, its columns being its area's (CSS Grid 2, 9)
    item.across = false;
    layoutAcross(item, room, area, ctx);
    return;
  }
  // its border box's height before the rows are sized, where it has one —
  // which a subgrid's rows do not have, being its parent's
  const keyword = style.widthKeyword;
  const tall = subgrid?.rows
    ? null
    : heightInArea(child, rows, fit || stretchesDownOnly(child));
  // Its content's widths, border box: measured once in its life, with the
  // percentages in its padding of nothing, as they are while the columns
  // are sized, and here with what those come to of its area. Measuring
  // resolves its edges against nothing, and they are put back.
  const padded = percentPadding(child);
  const content = (): [number, number] => {
    // and at the height its area gives it, where that reaches a ratio in
    // what it holds (`widestAtHeight`): the columns were sized again for
    // it, and kept to what it measured before, a box `justify-self:
    // center` sized by its child's ratio was no width in a column as wide
    // as that child (WPT's grid-aspect-ratio-041)
    const widest = widestAtHeight(child, ctx);
    if (widest !== null) {
      const narrowest = narrowestAtHeight(child, ctx) ?? widest;
      resolveEdges(child, area);
      return [narrowest + padded, widest + padded];
    }
    let probed = false;
    if (child.intrinsicMaxContent < 0) {
      maxContentOf(child, ctx);
      probed = true;
    }
    if (child.intrinsicMinContent < 0) {
      child.intrinsicMinContent = minContentOf(child, ctx);
      probed = true;
    }
    if (probed) resolveEdges(child, area);
    return [
      child.intrinsicMinContent + padded,
      child.intrinsicMaxContent + padded,
    ];
  };
  // `stretch` fills its area, and so does `normal` but for a replaced
  // element, which it sizes as a block's is: a box with a ratio is as wide
  // as a block would be where it has no height yet (CSS Grid 1, 6.2)
  const across =
    !fit &&
    (justify === 'stretch' || (justify === 'normal' && !keepsOwnSize(child))) &&
    !autoMargins(child, 'x').some(Boolean);
  // a height it has already, through a ratio: its width, whatever its
  // content says, where `stretch` does not fill its area (CSS Sizing 4,
  // 5.1)
  const fills =
    !fit && justify === 'stretch' && !autoMargins(child, 'x').some(Boolean);
  const through =
    style.width === AUTO && !fills && tall !== null
      ? widthThroughRatio(child, tall)
      : null;
  let width: number;
  if (style.width !== AUTO) {
    const extra = style.boxSizing === 'border-box' ? 0 : child.setExtraX;
    width = resolve(style.width, area, room - extra) + extra;
  } else if (through !== null) {
    width = clampWidth(child, through, area, ctx);
    // and no narrower than its content where it shows what overflows it
    // (5.2), as a block with a ratio is
    if (child.kind !== 'replaced' && showsOverflow(child) && !keyword) {
      width = Math.max(width, content()[0]);
    }
  } else if (keyword) {
    // a width of its content's is that, whatever aligns it
    const [narrowest, widest] = content();
    const fit =
      typeof keyword === 'object'
        ? resolve(keyword.fit, area, Infinity) -
          child.marginLeft -
          child.marginRight
        : room;
    width =
      keyword === 'stretch'
        ? room
        : keyword === 'min-content'
          ? narrowest
          : keyword === 'max-content'
            ? widest
            : Math.min(widest, Math.max(narrowest, fit));
  } else if (across) {
    width = room;
  } else {
    // fit-content: no wider than its content at its widest, nor narrower
    // than at its narrowest, which may run past its area
    const [narrowest, widest] = content();
    width = Math.min(widest, Math.max(narrowest, room));
  }
  if (style.width === AUTO && through === null) {
    width = sizedWidth(child, width, area);
  }
  if (child.kind !== 'replaced') {
    // a table stretched across is as wide as its area, which in a block's
    // flow it would shrink from to its columns (`STRETCHED_ACROSS`)
    item.across =
      across &&
      child.kind === 'table' &&
      style.width === AUTO &&
      !keyword &&
      through === null;
    layoutAcross(item, width, area, ctx);
    return;
  }
  // a replaced element sizes itself from its style: then it is given the
  // width it was stretched to, or the one its height makes, and the height
  // its ratio makes of that width where it has none of its own
  ctx.layoutSubtree(child, area);
  if (style.width !== AUTO || keyword) return;
  if (through !== null) {
    child.width = width;
    child.height = tall!;
  } else if (fills || across) {
    // `normal` stretches most form controls across as `stretch` does
    // (`keepsOwnSize`)
    child.width = clampWidth(child, width, area, ctx);
    const down =
      style.height === AUTO ? heightThroughRatio(child, child.width) : null;
    if (down !== null) child.height = clampHeight(child, down);
  }
}

/** Whether `normal` stretches an item with a ratio down its area: only where
 *  nothing stretches it across, which would leave its ratio nothing to say. */
function stretchesDownOnly(child: Box): boolean {
  const justify =
    child.style.justifySelf === 'auto'
      ? (child.parent?.style.justifyItems ?? 'normal')
      : child.style.justifySelf;
  return (
    child.style.widthKeyword !== null ||
    (justify !== 'normal' && justify !== 'stretch')
  );
}

/** Whether what an item's ratio makes of its rows is its width, which a
 *  layout from before they were sized did not know — or what an orthogonal
 *  flow's lines stack to at that height, where its width is its content's
 *  (the reference of WPT's css-grid/grid-lanes/grid-placement/
 *  row-explicit-placement-007.tentative). */
function widthTakesRows(item: Item): boolean {
  const child = item.box;
  if (child.style.width !== AUTO) return false;
  if (orthogonalAuto(child) && stretchesDownOnly(child)) return true;
  const tall = heightInArea(
    child,
    child.percentHeightBase,
    stretchesDownOnly(child),
  );
  return tall !== null && widthThroughRatio(child, tall) !== null;
}

/** Lay an item out at a width: a table stretched across its area at that
 *  width as its own (`STRETCHED_ACROSS`), for this layout alone — or keep
 *  the layout an earlier one gave it there (`keptItem`). */
export function layoutAcross(
  item: Item,
  width: number,
  area: number,
  ctx: LayoutContext,
): void {
  const child = item.box;
  if (keptItem(item, width, area, ctx)) return;
  if (!item.across) ctx.layoutSubtree(child, width, area);
  else {
    STRETCHED_ACROSS.add(child);
    try {
      ctx.layoutSubtree(child, width, area);
    } finally {
      STRETCHED_ACROSS.delete(child);
    }
  }
  if (child.kind === 'replaced' || SUBGRIDS.has(child)) return;
  const laid: ItemLaid = {
    ctx,
    probe: ctx.probing === true,
    pass: ctx.probing ? NaN : (ctx.reusePass ?? NaN),
    under: ctx.under,
    scale: ctx.scale,
    fonts: ctx.engine,
    serial: child.layoutSerial,
    width,
    area,
    base: child.percentHeightBase,
    quirk: handedQuirk(child),
    flexed: FLEXED_HEIGHT.get(child),
    used: USED_HEIGHT.get(child),
    across: item.across,
    edges: edgesOf(child),
    height: child.height,
    natural: null,
  };
  // A stretch lays out again, at its area's height, an item whose content
  // takes a percentage of it (`percentHeightsIn`), right after the layout
  // at its content's own: that one's answer is kept with it, for the first
  // of the two a later layout of the grid asks.
  const was = ITEM_LAID.get(child);
  if (
    laid.flexed !== undefined &&
    was?.ctx === ctx &&
    was.flexed === undefined &&
    !was.probe &&
    !laid.probe
  ) {
    laid.natural = was;
  }
  ITEM_LAID.set(child, laid);
}

/**
 * What an item's last layout in its grid was laid out from (`layoutAcross`),
 * where a later layout of the grid may keep it as that one left it, as a
 * block in a flow is kept (`mayKeepLaid`): the same width in the same area,
 * the same heights handed down, the same edges, and nothing in it changed
 * since (`forgetSizes`, which drops this). joshwcomeau.com's article is a
 * grid of a hundred paragraphs, and every one was set again for a sparkle
 * beside one of them, three times a second.
 */
interface ItemLaid {
  /** The layout it was made in, and whether as a probe of a size. */
  ctx: LayoutContext;
  probe: boolean;
  pass: number;
  under: LaidUnder;
  scale: number | undefined;
  fonts: FontsLike | null;
  serial: number;
  width: number;
  area: number;
  base: number;
  quirk: number;
  flexed: number | undefined;
  used: number | undefined;
  across: boolean;
  edges: number[];
  height: number;
  /** Where this is a stretch's layout, the one at its content's own height
   *  just before it. */
  natural: ItemLaid | null;
}

const ITEM_LAID = new WeakMap<Box, ItemLaid>();

/** Forget the layout a grid's later one would keep of an item (`ItemLaid`):
 *  its lengths, or those of something in it, changed in place, or what is
 *  in it was built again (`forgetSizes`). */
export function forgetGridItem(box: Box): void {
  ITEM_LAID.delete(box);
}

/**
 * Keep the layout an earlier layout of its grid gave an item at `width` in
 * `area` (`ItemLaid`), as its height there, for the grid to stretch and
 * move it: false where anything it was laid out from is otherwise. One this
 * layout made is kept as it is; one an earlier layout made is this one's
 * from here on (`keepLaid`). And an earlier layout's at its content's own
 * height, which a stretch's followed, is answered from where the stretch
 * will follow it again, for a content that takes a percentage of the
 * stretched height: the item still has the stretch's.
 */
function keptItem(
  item: Item,
  width: number,
  area: number,
  ctx: LayoutContext,
): boolean {
  const child = item.box;
  const last = ITEM_LAID.get(child);
  if (last === undefined || last.serial !== child.layoutSerial) return false;
  const flexed = FLEXED_HEIGHT.get(child);
  const used = USED_HEIGHT.get(child);
  const natural = last.natural;
  const laid =
    last.flexed === flexed && last.used === used
      ? last
      : natural !== null &&
          last.ctx !== ctx &&
          natural.flexed === flexed &&
          natural.used === used &&
          takesPercentHeights(child)
        ? natural
        : null;
  if (
    laid === null ||
    laid.width !== width ||
    laid.area !== area ||
    laid.across !== item.across ||
    !Object.is(laid.base, child.percentHeightBase) ||
    !Object.is(laid.quirk, handedQuirk(child)) ||
    !sameEdges(laid.edges, child)
  ) {
    return false;
  }
  if (last.ctx === ctx) {
    if (ctx.probing || laid.probe) return false;
  } else {
    if (!mayKeepLaid(child, ctx, laid)) return false;
    keepLaid(child, ctx);
    for (const one of natural ? [last, natural] : [last]) {
      one.ctx = ctx;
      one.pass = ctx.reusePass!;
    }
  }
  child.height = laid.height;
  return true;
}

/** A box's edges as a layout resolves them: margins, borders, padding,
 *  each from the top round. */
function edgesOf(box: Box): number[] {
  return [
    box.marginTop,
    box.marginRight,
    box.marginBottom,
    box.marginLeft,
    box.borderTop,
    box.borderRight,
    box.borderBottom,
    box.borderLeft,
    box.padTop,
    box.padRight,
    box.padBottom,
    box.padLeft,
  ];
}

function sameEdges(edges: readonly number[], box: Box): boolean {
  const now = edgesOf(box);
  for (let i = 0; i < now.length; i += 1) if (edges[i] !== now[i]) return false;
  return true;
}

/** Whether a box's content is its least size through a ratio, which it is
 *  where the box shows what overflows it and its least width is `auto`
 *  (CSS Sizing 4, 5.2). */
function showsOverflow(box: Box): boolean {
  const style = box.style;
  return (
    style.minWidth === AUTO &&
    !style.minWidthKeyword &&
    (style.overflowX === 'visible' || style.overflowX === 'clip') &&
    (style.overflowY === 'visible' || style.overflowY === 'clip')
  );
}

/** Which tracks of an axis stay: all but those of an `auto-fit`
 *  repetition that no item is in, which collapse (CSS Grid 1, 7.2.3.2).
 *  Null where they all stay. */
function keptTracks(
  count: number,
  fit: [number, number] | null,
  items: readonly Item[],
  columns: boolean,
): boolean[] | null {
  if (!fit) return null;
  const used = new Array<boolean>(count).fill(false);
  for (const item of items) {
    const from = columns ? item.col : item.row;
    const span = columns ? item.cols : item.rows;
    for (let t = from; t < Math.min(count, from + span); t += 1) used[t] = true;
  }
  let collapsed = false;
  const keep = used.map((inUse, t) => {
    const stays = inUse || t < fit[0] || t >= fit[1];
    if (!stays) collapsed = true;
    return stays;
  });
  return collapsed ? keep : null;
}

/** Where each track that stays is among those that do. */
export function indexOfKept(keep: boolean[] | null): number[] | null {
  if (!keep) return null;
  const at: number[] = [];
  let n = 0;
  for (const stays of keep) {
    at.push(n);
    if (stays) n += 1;
  }
  return at;
}

/** Each track's start and end, the collapsed ones back among the others
 *  as nothing, at the end of the one before. */
export function tracksOf(
  sizes: number[],
  at: number[],
  keep: boolean[] | null,
): [number, number][] {
  if (!keep) return sizes.map((size, i) => [at[i], at[i] + size]);
  const out: [number, number][] = [];
  let edge = at.length ? at[0] : 0;
  let k = 0;
  for (const stays of keep) {
    if (stays) {
      out.push([at[k], at[k] + sizes[k]]);
      edge = at[k] + sizes[k];
      k += 1;
    } else out.push([edge, edge]);
  }
  return out;
}

/** A track's sizing functions, its lengths resolved against the size of the
 *  axis: a percentage of a size the tracks are still finding is `auto`
 *  (CSS Grid 1, 7.2.1), and `fit-content()` of one its content's widest. */
export function sizing(track: GridTrack, base: number): SizingTrack {
  const length = (len: Len): number | null =>
    typeof len === 'number'
      ? Math.max(0, len)
      : len === AUTO || !Number.isFinite(base)
        ? null
        : Math.max(0, resolve(len, base));
  const { min, max } = track;
  const least: TrackMin =
    min === 'min-content' || min === 'max-content'
      ? min
      : (length(min) ?? 'auto');
  let most: TrackMax;
  if (max === 'min-content' || max === 'max-content') most = max;
  else if (typeof max === 'object' && max !== null && 'fr' in max) {
    most = { fr: max.fr };
  } else if (typeof max === 'object' && max !== null && 'fit' in max) {
    const fit = length(max.fit);
    most = fit === null ? 'max-content' : { fit };
  } else most = length(max) ?? 'auto';
  return { min: least, max: most };
}

/**
 * The least an item makes the columns it is in (CSS Grid 1, 11.5, its
 * "minimum contribution"): its narrowest where it has a width of its own,
 * and its own least width where it has one of those. What it is moved by to
 * meet its column's baseline is more margin (11.5, step 1), which leaves an
 * automatic minimum that much less of a fixed track (WPT's
 * grid-minimum-contribution-baseline-shim-vertical-lr).
 */
export function leastWidth(
  item: Item,
  tracks: SizingTrack[],
  gap: number,
  measure: (item: Item) => void,
  ctx: LayoutContext,
  shim = 0,
): number {
  if (item.edge) return item.before + item.after + shim;
  const box = item.box;
  const style = box.style;
  const own = marginsInNoRoom(box) + item.before + item.after;
  const margins = own + shim;
  measure(item);
  // a keyword is a size of its content, which `fit-content` is at its least,
  // as the three engines take it (WPT's grid-item-min-contribution-fit-
  // content-001)
  if (
    (style.width !== AUTO && !isPct(style.width)) ||
    style.widthKeyword === 'min-content' ||
    style.widthKeyword === 'max-content' ||
    style.widthKeyword === 'fit-content'
  ) {
    return item.min + shim;
  }
  if (style.minWidthKeyword || style.minWidth !== AUTO) {
    return ownLeastWidth(box, ctx) + margins;
  }
  // and no box is narrower than its padding and borders
  return (
    Math.max(
      automaticMinimum(
        item.col,
        item.cols,
        tracks,
        gap,
        scrollable(box) && scrollsAlong(style, 'x'),
        margins,
        item.min - own,
      ),
      ownLeastWidth(box, ctx),
    ) + margins
  );
}

/**
 * An item's automatic least size (CSS Grid 1, 6.6): its content's, where it
 * shows what overflows it and is in an `auto` track — the only track, where
 * one of them is an `fr` — and no larger than the tracks' lengths leave it
 * room for where every one of them has a length for a maximum; else none.
 */
function automaticMinimum(
  start: number,
  count: number,
  tracks: SizingTrack[],
  gap: number,
  /** Whether it scrolls along the axis. */
  scrolls: boolean,
  margins: number,
  content: number,
): number {
  // a scroll container has none; `clip` is not one (CSS Overflow 3, 3.1)
  if (scrolls) return 0;
  const end = Math.min(tracks.length, start + count);
  let auto = false;
  let flexible = false;
  let fixed = true;
  let room = gap * Math.max(0, end - start - 1) - margins;
  for (let t = start; t < end; t += 1) {
    const { min, max } = tracks[t];
    if (min === 'auto') auto = true;
    if (typeof max === 'object' && 'fr' in max) flexible = true;
    if (typeof max === 'number') room += max;
    else fixed = false;
  }
  if (!auto || (flexible && end - start > 1)) return 0;
  return Math.max(0, fixed ? Math.min(content, room) : content);
}

/** What an item makes of the rows it is in: its height at its area's
 *  width, whichever the constraint, and the least it can be, as a
 *  column's. */
export function rowItem(
  item: Item,
  tracks: SizingTrack[],
  gap: number,
  /** What measures an orthogonal item's frame (`orthogonalRange`). */
  ctx?: LayoutContext,
): TrackItem {
  if (item.edge) {
    const outer = () => item.before + item.after;
    return {
      start: item.row,
      span: item.rows,
      minContent: outer,
      maxContent: outer,
      minimum: outer,
      edge: true,
    };
  }
  const box = item.box;
  const margins =
    box.marginTop +
    box.marginBottom +
    item.before +
    item.after +
    (item.shim ?? 0) +
    (item.shimEnd ?? 0);
  const height = () => (Number.isNaN(item.height) ? box.height : item.height);
  const outer = () => height() + margins;
  // an item whose lines run down the rows gives them its inline sizes, its
  // narrowest and its widest, where its height is at the one it was laid
  // out at (CSS Writing Modes 4, 7.3; CSS Grid 1, 6.6)
  const range = ctx ? orthogonalRange(box) : null;
  const least = range ? () => range.least + margins : outer;
  return {
    start: item.row,
    span: item.rows,
    minContent: least,
    maxContent: range ? () => range.most + margins : outer,
    minimum: () => {
      const style = box.style;
      if (style.height !== AUTO && !isPct(style.height)) return outer();
      if (style.minHeight !== AUTO) {
        const extra = style.boxSizing === 'border-box' ? 0 : box.setExtraY;
        const least =
          typeof style.minHeight === 'number' ? style.minHeight + extra : 0;
        return least + margins;
      }
      // and no box is shorter than its padding and borders, as no column
      // is narrower (`leastWidth`): the automatic minimum is its content
      // box's, which a fixed track's room cuts and the edges are past
      return (
        Math.max(
          automaticMinimum(
            item.row,
            item.rows,
            tracks,
            gap,
            scrollable(box) && scrollsAlong(style, 'y'),
            margins,
            range ? range.least : height(),
          ),
          box.verticalExtra,
        ) + margins
      );
    },
  };
}

/**
 * The tracks `grid-auto-columns` or `grid-auto-rows` sizes, by where each
 * is from the explicit grid's edge (CSS Grid 1, 7.6): the first past its
 * end takes the first size of the list and on in turn, and the last before
 * its start the last size and back. Only the first was taken, so
 * `grid-auto-columns: 0px 100%` made every implicit column 0px wide.
 */
function implicitTrack(
  written: WrittenTrack[] | null,
  first: GridTrack,
): (from: number) => GridTrack {
  if (!written || written.length < 2) return () => first;
  const n = written.length;
  return (from) => written[((from % n) + n) % n].track;
}

/**
 * Whether an item is an orthogonal flow's root with no height of its own,
 * whose width is its frame's block size at the height its rows give it
 * (`frameInlineSize`): the grid's columns are sized again for it once the
 * rows are. Asked of the grid's own items alone, and not through
 * `takesHeight`, which every grid around it asks of what it holds: there,
 * a dozen grids around one item laid it out three times as often.
 */
function orthogonalAuto(box: Box): boolean {
  return framed.any && box.style.height === AUTO && FRAMES.has(box);
}

/**
 * Whether an orthogonal item comes to what it was laid out as at the height
 * its rows give it: its lines are all on one line at either, its frame laid
 * out at its widest and the height no less, so no line of it moves. Most
 * such items are laid out in rows their own widest sized.
 */
function laidAsGiven(box: Box, given: number, ctx: LayoutContext): boolean {
  if (takesHeight(box) || !orthogonalAuto(box)) return false;
  const frame = FRAMES.get(box)!;
  const range = orthogonalRange(box);
  if (!range) return false;
  const widest = range.most - box.verticalExtra;
  return (
    frame.width >= widest - 0.01 && given - box.verticalExtra >= widest - 0.01
  );
}

/**
 * The border-box heights an orthogonal flow's root in a grid's rows comes
 * to at its narrowest and at its widest: its frame's least and greatest
 * inline sizes, which are how tall it is (CSS Writing Modes 4, 7.3), with
 * its own edges down the page. Laid out at the room down the page, its
 * height is only the second, or the room: a row `fit-content()` sizes took
 * it for its narrowest too, and an item that wraps to fit the row was taken
 * to need its whole line. Null for any other box, and for one with a
 * height of its own, which its layout already has.
 */
export function orthogonalRange(box: Box): {
  least: number;
  most: number;
} | null {
  if (!orthogonalAuto(box)) return null;
  // one with a ratio is as tall as its width makes it, its own or its
  // column's, whatever its lines come to (CSS Sizing 4, 5.1; the reference of WPT's
  // css-grid/grid-lanes/subgrid/grid-lanes-subgridded-to-grid/row/
  // grid-lanes-subgrid-003)
  if (box.style.aspectRatio?.ratio) return null;
  // measured before its frame was laid out (`frameInlineSize`): measured
  // here, after, the frame would be left laid out at a probe's width
  const frame = FRAMES.get(box)!;
  if (frame.intrinsicMinContent < 0 || frame.intrinsicMaxContent < 0) {
    return null;
  }
  const extra = box.verticalExtra;
  const narrowest = frame.intrinsicMinContent;
  const widest = Math.max(narrowest, frame.intrinsicMaxContent);
  // a height, a least or a greatest one of its content's is one of the two
  // whichever is asked (WPT's css-grid/grid-lanes/alignment/
  // column-fill-reverse-justify-self-001.tentative, whose reference is a
  // grid), and any other keeps between them
  const style = box.style;
  if (style.heightSize) return null;
  let least = style.heightKeyword === 'max-content' ? widest : narrowest;
  let most = style.heightKeyword === 'min-content' ? narrowest : widest;
  if (style.maxHeightKeyword === 'min-content') {
    least = narrowest;
    most = narrowest;
  }
  if (style.minHeightKeyword === 'max-content') {
    least = widest;
    most = widest;
  }
  return { least: least + extra, most: most + extra };
}

/** A grid's least content width, which with no limit on its width its `auto`
 *  tracks stretch to as they do to a width it has, and not at its narrowest,
 *  where they are as narrow as they come. */
export function leastWidthInside(box: Box): number {
  const { minWidth, boxSizing } = box.style;
  // a percentage is of its containing block's width, a grid area's where
  // it is a grid item (WPT's grid-auto-repeat-dynamic-001)
  let base = 0;
  if (minWidth !== AUTO && isPct(minWidth)) {
    base = relativeWidthBase(box);
    noteReadsContainingWidth(box);
  }
  const least = minWidth === AUTO ? null : resolveOrNull(minWidth, base);
  if (least === null || !Number.isFinite(least)) return 0;
  const edges =
    boxSizing === 'border-box'
      ? box.horizontalExtra
      : box.horizontalExtra - box.setExtraX;
  return Math.max(0, least - edges);
}

/**
 * The least a grid's content box may come to along an axis, which a
 * `repeat()` with no size to count against is counted to fill (CSS Grid 1,
 * 7.2.3.2): its own `min-width` or `min-height`, or the other's through its
 * `aspect-ratio` (CSS Sizing 4, 5.1), whichever is more. A square
 * `min-height: 60px` of 50px columns had one, where it has two.
 */
export function leastAlong(box: Box, rows: boolean): number {
  const own = rows ? leastHeight(box) : leastWidthInside(box);
  const ratio = box.style.aspectRatio?.ratio;
  if (!ratio || !(ratio > 0)) return own;
  const across = rows
    ? leastWidthInside(box) / ratio
    : leastHeight(box) * ratio;
  return Math.max(own, Number.isFinite(across) ? across : 0);
}

/**
 * The most a grid's content box may come to along an axis, which a
 * `repeat()` with no size to count against is counted to fit in (CSS Grid
 * 1, 7.2.3.2): its `max-height`, a length or a percentage of a height, or
 * its `max-width`, a length or a percentage of a width its measure is told
 * (`GREATEST_ACROSS`); NaN where it has none.
 */
export function mostAlong(box: Box, rows: boolean): number {
  if (rows) return greatestHeight(box) ?? NaN;
  const { boxSizing } = box.style;
  const maxWidth = GREATEST_ACROSS.get(box) ?? box.style.maxWidth;
  if (typeof maxWidth !== 'number') return NaN;
  const edges =
    boxSizing === 'border-box'
      ? box.horizontalExtra
      : box.horizontalExtra - box.setExtraX;
  return Math.max(0, maxWidth - edges);
}

/** A grid's greatest content height where it has one, a length or a
 *  percentage of a height; null for none. */
export function greatestHeight(box: Box): number | null {
  const style = box.style;
  if (style.maxHeight === 'none') return null;
  if (style.aspectRatio !== null && isPct(style.maxHeight)) {
    // through its ratio it is a width too, which a `repeat()` is counted by
    // (WPT's grid-auto-repeat-dynamic-003)
    noteReadsContainingWidth(box);
  }
  const px = resolveOrNull(style.maxHeight, box.percentHeightBase);
  if (px === null || !Number.isFinite(px)) return null;
  return Math.max(
    0,
    style.boxSizing === 'border-box'
      ? px - box.verticalExtra
      : px + box.setExtraY - box.verticalExtra,
  );
}

/** A grid's least content height where it has no height of its own: its
 *  `min-height`, a length or a percentage of a height. */
export function leastHeight(box: Box): number {
  const style = box.style;
  // a fieldset's is its own, and not the box's in it that its rows are laid
  // out in (HTML 15.3.13)
  if (style.minHeight === AUTO || isFieldset(box)) return 0;
  if (style.aspectRatio !== null && isPct(style.minHeight)) {
    // through its ratio it is a width too, which a `repeat()` is counted by
    // (WPT's grid-auto-repeat-dynamic-003)
    noteReadsContainingWidth(box);
  }
  const px = resolveOrNull(style.minHeight, box.percentHeightBase);
  if (px === null || !Number.isFinite(px)) return 0;
  return Math.max(
    0,
    style.boxSizing === 'border-box'
      ? px - box.verticalExtra
      : px + box.setExtraY - box.verticalExtra,
  );
}

/**
 * Where each track starts from the grid's content edge, with the space the
 * tracks leave placed as `justify-content` or `align-content` has it (CSS
 * Box Alignment 3, 5.1): before them, after them, between them or around
 * each — none where the axis has no size of its own. `center` and `end`
 * overflow the start as well, where the tracks are larger than the room,
 * unless they are `safe`; the distributions fall back to the start.
 */
export function starts(
  sizes: number[],
  gap: number,
  distribution: string,
  room: number,
  safe = false,
): number[] {
  let used = gap * Math.max(0, sizes.length - 1);
  for (const size of sizes) used += size;
  const free = Number.isFinite(room) ? room - used : 0;
  const n = sizes.length;
  let at = 0;
  let between = 0;
  if (n && (safe ? free > 0 : free !== 0)) {
    if (distribution === 'center') at = free / 2;
    else if (
      distribution === 'end' ||
      distribution === 'flex-end' ||
      distribution === 'right'
    ) {
      at = free;
    } else if (free > 0 && distribution === 'space-between') {
      between = n > 1 ? free / (n - 1) : 0;
    } else if (free > 0 && distribution === 'space-around') {
      between = free / n;
      at = between / 2;
    } else if (free > 0 && distribution === 'space-evenly') {
      between = free / (n + 1);
      at = between;
    }
  }
  const out: number[] = [];
  for (const size of sizes) {
    out.push(at);
    at += size + gap + between;
  }
  return out;
}

/** Which of an item's margins on an axis are `auto`, start and end. */
export function autoMargins(box: Box, axis: 'x' | 'y'): [boolean, boolean] {
  const style = box.style;
  return axis === 'x'
    ? [style.marginLeft === AUTO, style.marginRight === AUTO]
    : [style.marginTop === AUTO, style.marginBottom === AUTO];
}

/** Whether a track's least or greatest size is a percentage. */
/** What the flex factors of some tracks come to, or 1 where none has one. */
export function fractionOf(defs: readonly GridTrack[]): number {
  let sum = 0;
  for (const { max } of defs) {
    if (typeof max === 'object' && 'fr' in max) sum += max.fr;
  }
  return sum || 1;
}

/** Whether a track's greatest size is a share of the free space (`fr`). */
export function flexibleTrack(track: GridTrack): boolean {
  const { max } = track;
  return typeof max === 'object' && max !== null && 'fr' in max;
}

export function percentTrack(track: GridTrack): boolean {
  const { min, max } = track;
  if (typeof min === 'object' && isPct(min)) return true;
  if (typeof max !== 'object' || max === null) return false;
  if ('fr' in max) return false;
  if ('fit' in max) return typeof max.fit === 'object' && isPct(max.fit);
  return isPct(max);
}

/** Whether a grid item's least or greatest height is `stretch`, which its
 *  area's height is the room of. */
function stretchLimited(box: Box): boolean {
  const style = box.style;
  return (
    style.heightKeyword === 'stretch' ||
    style.minHeightKeyword === 'stretch' ||
    style.maxHeightKeyword === 'stretch'
  );
}
