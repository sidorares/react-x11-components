/**
 * Multi-column layout (CSS Multi-column 1), over the layout the block pass
 * makes of a container's content as one column: a strip a column wide and
 * as tall as it all comes to. What is here decides where the strip breaks,
 * and moves each piece of it to its column.
 *
 * Moved rather than laid out again, because a break changes nothing about a
 * box but where it is: every column is the same width, so a paragraph's
 * lines are the ones the strip gave it, and a box that a break misses is the
 * same box in another place. A box a break falls inside keeps one rect,
 * which takes in all its pieces as a browser's bounding rect of it does, and
 * its pieces beside it (`COLUMN_PIECES`); the lines of a paragraph go each to
 * its column (`COLUMN_LINES`).
 *
 * Where the breaks go is CSS Fragmentation 3's: between the lines of a block
 * and between sibling boxes — a flex box's lines and items, and a grid's
 * rows and items, among them (CSS Flexbox 1, 10; CSS Grid 1, 12) — never
 * inside a line, a replaced element, a table, a box that clips or
 * scrolls, one size containment applies to, or one that says
 * `break-inside: avoid` (4.1); before a box a forced break is on (3.1); not
 * before one a `break-before` or `break-after` avoids where an earlier
 * break will do (3.2, 4.4); `orphans` and `widows` lines of a block
 * kept together at either side of one (4.3), and a margin next to one
 * dropped where the break was not forced (5.2). A box with a height and
 * nothing in it has no line or box for a break to fall inside, and is cut
 * wherever a column ends; so is the room clearance leaves above a box or a
 * line, which is no margin. How tall the columns are is left to the user
 * agent where they balance (Multi-column 1, 7), and this does as Blink
 * does: the content's height over the number of columns, no less than the
 * tallest thing that cannot break, and then, while that many columns do not
 * hold it, taller by the least amount that lets one more thing into a
 * column — the smallest "space shortage" any break left
 * (`NGColumnLayoutAlgorithm`, `StretchColumnBlockSize`).
 *
 * What this cannot do for having laid the content out once: a float that
 * cannot be cut stays with the lines that were set beside it, where a
 * browser takes it to the next column and sets those lines again, wider;
 * a table goes to a column whole, where a browser breaks it between its
 * rows; and the items of a flex row, or of a grid's row, are broken at one
 * place down the strip, where a browser breaks each on its own account and
 * takes the rest of the row as far down as the item that went furthest.
 */
import { CONTAIN_LAYOUT, CONTAIN_SIZE, scrolls } from '../css/style.js';
import { transformed } from '../css/transform.js';
import { AUTO, gapOf } from '../css/values.js';
import {
  clampHeight,
  columnLineTrim,
  contained,
  containsOutOfFlow,
  establishesBFC,
  firstLineIn,
  firstFormattedLine,
  forgetOwnLayout,
  moveTo,
  relativeOffset,
  translationOf,
  unalignBroken,
} from './block.js';
import { lanesAreRows, rowSubgrid } from './css-grid.js';
import type { FontsLike } from './inline.js';
import { LINE_GAPS, annotates, pastLine } from './annotations.js';
import {
  annotated,
  CLEARED_FROM,
  PUSHED_FROM,
  COLUMN_BOXES,
  GRID_TRACKS,
  COLUMN_LINES,
  COLUMN_PIECES,
  COLUMN_ROWS,
  BROKEN_BY,
  END_TRIMMED,
  START_TRIMMED,
  columned,
} from './boxes.js';
import type { Box, ColumnPiece, LineBox, LineText } from './boxes.js';
import { LEGEND_PLACE, legendsPlaced } from './fieldset.js';
import { clipsOverflow, containingBlockOf } from '../paint.js';

/** A multicol container's columns: how many, how wide, and the gap. */
export interface Columns {
  count: number;
  width: number;
  gap: number;
}

/** Slack for sums of fractions of a pixel that should have come out even. */
const EPS = 1 / 128;

/** How far past the rows of its column a text's layout is left to draw at
 *  an end no other column's rows are beyond: a glyph taller than its line. */
const REACH = 2048;

/**
 * The columns a multicol container's content box of a width is set in (CSS
 * Multi-column 1, 3.4): as many as `column-count` says, or as many
 * `column-width` wide as fit, or the fewer of the two, and each as wide as
 * leaves a gap between them. Null for a box that is none, and for one laid
 * out at no width limit, whose content is one column as wide as it likes.
 */
export function columnsOf(box: Box, available: number): Columns | null {
  const style = box.style;
  if (!style.columns || (box.kind !== 'block' && box.kind !== 'table-cell')) {
    return null;
  }
  if (!Number.isFinite(available)) return null;
  // `normal` is an em between columns (4.1)
  const gap = style.columnGapNormal
    ? style.fontSize
    : gapOf(style.columnGap, available);
  let count: number;
  if (style.columnWidth === null) count = style.columnCount ?? 1;
  else {
    // a column is at least a pixel wide, as Blink has it: one of a
    // thousandth, with no gap, is no million columns a page
    const each = Math.max(1, style.columnWidth);
    const fit = Math.max(1, Math.floor((available + gap) / (each + gap)));
    count = style.columnCount === null ? fit : Math.min(style.columnCount, fit);
  }
  return {
    count,
    gap,
    width: Math.max(0, (available - (count - 1) * gap) / count),
  };
}

/** Something a break may come before and not inside: a line, or a box that
 *  is not broken. */
interface Unit {
  top: number;
  bottom: number;
  /** The block it is a line of. */
  block: Box | null;
  /** Whether it is a box with nothing in it, which a break may fall
   *  anywhere in: there is no line or box there for it to fall inside. */
  sliced: boolean;
  /** Its own height, before the edges of the boxes it starts and ends were
   *  added to it, and where it ends without those it ends. */
  size: number;
  end: number;
  /** The group it starts in, and the one it ends in: the same, but for a
   *  unit a break may fall anywhere in beside others (`groupsOf`). */
  group: Group;
  ends?: Group;
  /** Where it ends, where a box it is in ended it sooner for the breaks:
   *  what overflows a flex item, or a flex container of a height of its
   *  own, takes no part in where the columns break (`gather`). */
  below?: number;
  /** Where what it is starts, under the margin over the first thing in a
   *  box, which it has with it. */
  lead?: number;
  /** Whether what runs past `below`'s box is held there by an `overflow:
   *  clip` box, and is cut into no column after it (`cutIntoColumns`). */
  stays?: true;
  /** Whether `below` is where a grid item's area ends (`overflowsArea`):
   *  what runs past it is cut into the columns the item's own height
   *  reaches, and does not end with the rows after it. */
  area?: true;
  /** Of the first of an item in a column flex box or a lane down the page,
   *  that another comes before in it: where its margin box starts, which
   *  the next column starts at where a break comes between the two. */
  after?: true;
  /** Whether a forced break comes before it (CSS Fragmentation 3, 3.1),
   *  and where the column after it starts: above the margin it keeps. */
  forced?: number;
  /** Whether that break is between two boxes side by side in the flow, where
   *  it makes a column of the first though that has no height. */
  parted?: boolean;
  /** Whether a break before it is to be avoided (CSS Fragmentation 3,
   *  3.2): its own `break-before`, or the `break-after` of what is before
   *  it, is `avoid`. */
  avoid?: boolean;
  /** Whether it is room nothing stands in (`space`): what clearance left,
   *  or what a box is taller than its content. */
  room?: true;
  /** Whether it is a float, which stands beside the flow. */
  float?: true;
  /** What `text-box-trim` took off a line's start and its end, which it
   *  reaches past its block by there. */
  trimmed?: [number, number];
  /** The box of a block size of its own it is the first content of, where
   *  it is: where that box fits in the column it starts in, this stays in
   *  it however far it hangs out (`fill`). */
  pinned?: Box;
}

/** The units that overlap down the strip, which go together: one alone, or
 *  a float and the lines beside it. */
/**
 * Boxes that stand side by side down the strip — the items of a row of a
 * flex box or a grid, a table row's cells — each broken on its own account
 * (CSS Flexbox 1, 10; CSS Grid 1, 12; CSS Tables 3, 9): a lane an item, its
 * units in order. Where they reach is one group, which `fill` sets a lane
 * at a time, each lane's columns starting where its own break fell.
 */
interface Parallel {
  top: number;
  bottom: number;
  lanes: Unit[][];
  /** Whether each lane is items one under another, a line of a column
   *  flex box or a lane of grid lanes down the page (`laneSets`). */
  lines?: true;
  /** Whether those are a flex box's. */
  flex?: boolean;
  /** Which lane is the flow itself, its units in the document's order, where
   *  the boxes are not side by side but one over another (`flowSets`): what
   *  comes after goes on from where that lane ends. */
  flow?: number;
  /** The units of the flow that are the block the rest goes past. */
  lead?: Set<Unit>;
  /** Whether a break is forced inside a lane, which breaks the set though
   *  all of it fits in the column. */
  forces?: boolean;
  /** By the first unit of an item in such a lane, the item before it, where
   *  that has a height of its own: a break in it uses up as much of that
   *  height as it leaves at the column's foot. */
  held?: Map<Unit, Box>;
  /** Whether each lane's box has no height of its own, which the row
   *  stretches it to: what it holds under its content is no room it takes
   *  in a column, where the row is taller by being broken. */
  stretched: boolean[];
  /** The units of its items that hold nothing. */
  empty?: Set<Unit>;
  /** Where a flex box of one line and a height of its own ends its content:
   *  a break that pushed an item on makes it no taller (`laneFill`). */
  foot?: number;
  /** In a row of a flex box, the bottom margin of each lane's item: the row
   *  is as tall as what a break grew the item to and that. */
  margins?: number[];
  /** And where each of them that has a height of its own ends by it, no
   *  end for the rest. */
  tall?: number[];
  /** Where each gap between the rows of a grid starts and ends down the
   *  strip: one a break falls in is dropped there, and the rows after it
   *  start the next column, whatever item goes on beside them. */
  gaps?: [number, number][];
  /** Those, and where it is a subgrid's rows, the gaps of the grids around
   *  it, which its first row may follow. */
  around?: [number, number][];
  /** Whether a subgrid is among its items: an item of the rows around it as
   *  tall as they are, which a gap dropped inside it makes no shorter. */
  subgrid?: boolean;
  /** The rows of a grid its items are in, each set where the one before it
   *  came to (`rowsFill`). */
  rows?: GridRows;
}

/** Where `fill` set a unit of a lane: the columns it starts and ends in,
 *  where down the strip its lane's part of each column starts, and the
 *  column the lanes end in, with where down the strip that one starts. */
interface LanePlace {
  first: number;
  last: number;
  tops: Map<number, number>;
  set: Parallel;
  end: number;
  /** How far down the column they end in the row does, and the rows of a
   *  subgrid in it do (`Parallel.subgrid`). */
  reach?: number;
  within?: number;
  /** How far down the strip what cannot break hangs out of each column of
   *  the lane's own. */
  hang?: number[];
  /** Where a grid's item ends, which its rows say (`rowsFill`). */
  stop?: RowEnd;
}

/** A column, and how far down it. */
interface RowEnd {
  column: number;
  offset: number;
}

/** The rows of a grid a set of its items is in (`Parallel.rows`). */
interface GridRows {
  /** Where each starts and ends down the strip. */
  tracks: [number, number][];
  /** By lane: its item's first row and last, whether a break in it makes
   *  its row taller, and the margin under it where its rows stretch it, or
   *  null where it is as tall as it says. */
  /** Whether they are row lanes. */
  lanes: boolean;
  items: {
    from: number;
    to: number;
    grows: boolean;
    under: number | null;
    /** Whether no break is to fall in it. */
    keeps: boolean;
  }[];
}

interface Group {
  top: number;
  bottom: number;
  /** The boxes side by side it is, where it is those (`Parallel`). */
  parallel?: Parallel;
  /** The block it is a line of, where it is one line and nothing else. */
  block: Box | null;
  /** Whether it is one box a break may fall anywhere in. */
  sliced: boolean;
  /** Whether nothing in it has a height: the edges of boxes, at most. */
  empty: boolean;
  /** Where it ends, without the bottom edges of the boxes it ends. */
  end: number;
  /** The column it starts in, and the one it ends in: the same, unless it
   *  is sliced. */
  column: number;
  last: number;
  /** Where a forced break before it starts the next column, if one does. */
  forced?: number;
  /** Whether that break is between two boxes side by side in the flow, where
   *  it makes a column of the first though that has no height. */
  parted?: boolean;
  /** The boxes whose room under their content starts with it (`Room`). */
  rooms?: Room[];
  /** Whether a break before it is to be avoided, where another will do. */
  avoid?: boolean;
  /** The box of a block size of its own it is the first content of
   *  (`Unit.pinned`). */
  pinned?: Box;
}

/**
 * A box taller than its content — a height of its own, or one a column
 * flex box gave it — and where the room under its content starts. A break
 * inside it uses up the rest of its column, as Blink counts a fragment's
 * block size against the box's (CSS Fragmentation 3, 4.4 leaves the room a
 * break leaves to the user agent): the room is shorter by what the breaks
 * in it left at the columns' feet, down to nothing, and what follows it
 * starts that much higher. Its content goes on from where each break fell.
 * And longer by what a break dropped, a margin or a gap past the foot, in a
 * box of a height of its own: it is as tall for being broken there.
 */
interface Room {
  box: Box;
  /** Where the box starts and ends down the strip, and its content ends. */
  top: number;
  bottom: number;
  from: number;
  /** How much of the room is in its content box, which a break may take:
   *  its padding and border under that are its own. */
  spare: number;
  /** How much taller the breaks may make the box before they take any: a
   *  `max-height` it is under (`heldTo`). */
  grow?: number;
  /** Whether the box is no shorter for a margin a break in it dropped. */
  gives?: boolean;
}

/** A box's room taken in a column: the column, and where the column's top
 *  was down the strip for what the box holds, before what follows it was
 *  moved up by `shift`. */
interface Taken {
  box: Box;
  column: number;
  top: number;
}

interface Gathered {
  /** The multicol container whose content it is. */
  root: Box;
  /** Where what is gathered starts down the strip: under the rows of columns
   *  before it, where spanners part them (`layoutRows`). */
  start: number;
  units: Unit[];
  lines: Map<LineBox, Unit>;
  /** The boxes that go whole. */
  boxes: Map<Box, Unit>;
  /** The boxes a break may fall inside: the first and the last unit in
   *  each. */
  spans: Map<Box, [Unit, Unit]>;
  /** The boxes with a float in them that is set in a column on its own
   *  account: they do not move as one with what they hold. */
  loose: Set<Box>;
  /** Whether the last box gathered asked for a break after it, which comes
   *  before whatever follows it. */
  after?: boolean;
  /** Whether what is being gathered stands beside something else down
   *  the strip, in an item of a flex row or a grid, or a table's cell. */
  beside?: boolean;
  /** The subgrid whose rows are being gathered as lanes of its parent's,
   *  which a row of a laned grid is (`laneSets`). */
  subgrid?: Box;
  /** The room under each box's content where it is taller than its
   *  content, by the unit that is that room. */
  rooms?: Map<Unit, Box>;
  /** Whether the last box gathered avoids a break after it. */
  avoidAfter?: boolean;
  /** The boxes a break may fall inside that clone their edges at one
   *  (`box-decoration-break: clone`), in the order they were gathered. */
  cloned: Box[];
  /** The boxes `break-inside: avoid` keeps whole that are taller than a
   *  column, which a break falls inside after all (`layoutColumns`). */
  tall?: Set<Box>;
  /** The tables whose header group or footer group is repeated at each
   *  break inside them (`repeatedOf`). */
  repeats?: Map<Box, { header: Box | null; footer: Box | null }>;
  /** The rows of boxes side by side down the strip, each broken on its
   *  own account (`Parallel`). */
  sets?: Parallel[];
}

const NO_GROUP: Group = {
  top: 0,
  bottom: 0,
  block: null,
  sliced: false,
  empty: true,
  end: 0,
  column: 0,
  last: 0,
};

/** Whether no break may fall inside a box, whatever it holds: it is
 *  monolithic, or says so. It goes to a column with all that is in it. */
function whole(box: Box, avoiding = true): boolean {
  if (
    box.kind !== 'block' &&
    box.kind !== 'flex' &&
    !TABLE_PARTS.has(box.kind)
  ) {
    return true;
  }
  // — but for a break forced inside it, which nothing it says avoids (CSS
  // Fragmentation 3, 4.4)
  if (avoiding && box.style.breakInside === 'avoid' && !forcedWithin(box)) {
    return true;
  }
  // size containment makes a box monolithic (CSS Containment 2, 3.1), and
  // a forced break in it is none
  if (contained(box, CONTAIN_SIZE)) return true;
  // a flex container and a grid break between their lines and rows, and
  // inside an item a break may fall in (CSS Flexbox 1, 10; CSS Grid 1, 12),
  // and so does a flex or grid item, which is a formatting context of its
  // own and no monolithic one (CSS Fragmentation 3, 4.1)
  if (box.kind === 'flex' || box.parent?.kind === 'flex') {
    return monolithic(box);
  }
  // a transform makes no box monolithic (CSS Fragmentation 3, 4.1): a
  // positioned box's containing block made by one is broken as any block
  // is, though its pieces are drawn through the matrix of the whole
  // — nor does being a formatting context of its own: a `flow-root` is
  // broken as any block is, and only what scrolls or clips its overflow,
  // a multicol container, a clamp, and an orthogonal flow, whose block
  // axis is across the columns', go whole
  // — and a table's rows and row groups, which `overflow` does not apply to
  // (CSS Overflow 3, 3.1; WPT's css-break/table/overflow-scroll-row)
  if (box.kind === 'table-row' || box.kind === 'table-row-group') return false;
  if (!establishesBFC(box)) return false;
  return (
    monolithic(box) ||
    box.style.writingMode !== (box.parent?.style.writingMode ?? 'horizontal-tb')
  );
}

/** The boxes of a table, which breaks between its rows and inside its
 *  cells as a grid does between its rows and inside its items (CSS
 *  Fragmentation 3, 4; CSS Tables 3, 9): a row's cells stand side by side
 *  down the strip. */
const TABLE_PARTS: ReadonlySet<Box['kind']> = new Set([
  'table',
  'table-row-group',
  'table-row',
  'table-cell',
  'table-caption',
]);

/** Whether a flex or grid container, or an item of one, is a box no break
 *  may fall inside (CSS Fragmentation 3, 4.1): one that scrolls or clips,
 *  one size containment applies to, and anything else that makes a block a
 *  formatting context for a reason other than being one of those. */
function monolithic(box: Box): boolean {
  const style = box.style;
  if (scrolls(style) || style.lineClamp !== null) return true;
  if (style.columns && !ITEM_ROWS.has(box)) return true;
  if (contained(box, CONTAIN_SIZE)) return true;
  if (style.display.startsWith('inline')) return true;
  return false;
}

/**
 * Whether a box that holds nothing to break between may be cut anywhere: a
 * block with a height and nothing in it, floated or not, which a browser
 * carries on from one column to the next (CSS Fragmentation 3, 4.1 makes
 * only what cannot be cut monolithic: replaced content, and a box that
 * scrolls or clips).
 */
function sliceable(box: Box, avoiding = true): boolean {
  if (
    (box.kind !== 'block' &&
      box.kind !== 'flex' &&
      box.kind !== 'table' &&
      box.kind !== 'table-cell' &&
      // a caption is a block container like any (CSS 2.1 17.4), cut where
      // it holds nothing as a block is (WPT's css-break/table/
      // table-grid-paint-htb-ltr)
      box.kind !== 'table-caption') ||
    box.marker
  ) {
    return false;
  }
  const style = box.style;
  if ((avoiding && style.breakInside === 'avoid') || scrolls(style)) {
    return false;
  }
  // an orthogonal flow goes whole, with nothing in it too (WPT's css-break/
  // grid/grid-lanes/row-breaks-008)
  if (box.parent && style.writingMode !== box.parent.style.writingMode) {
    return false;
  }
  // a multicol container whose rows the columns about it cut is cut where
  // they end (`NESTED_ROWS`)
  if (NESTED_ROWS.has(box)) return true;
  if (style.columns) return false;
  // size containment makes a box monolithic (CSS Containment 2, 3.1)
  if (contained(box, CONTAIN_SIZE)) return false;
  if (box.lines?.length) return false;
  for (const child of box.children) {
    // a float that cannot be cut is something in it, which it goes with:
    // a `flow-root` that holds one is no empty box (WPT's
    // css-break/box-decoration-break-clone-013), where one that holds a
    // float with nothing in it is cut with it (float-stretching-bfc-000)
    if (flows(child)) return false;
    if (child.isFloat && !child.outOfFlow && !sliceable(child)) return false;
  }
  return true;
}

/** Whether a block's child is a box in its flow. */
function flows(child: Box): boolean {
  switch (child.kind) {
    case 'text':
    case 'break':
    case 'inline':
    case 'marker':
      return false;
    default:
      return !child.outOfFlow && !child.isFloat;
  }
}

/** Whether a `break-before` or `break-after` value forces a break in columns
 *  (CSS Fragmentation 3, 3.1): `column` does, and `page` and its kin, which
 *  CSS 2.1's `page-break-before: always` is one of, break pages alone. */
function forces(value: string | undefined): boolean {
  return value === 'column';
}

/** Whether a `break-before` or `break-after` value avoids a break in
 *  columns (CSS Fragmentation 3, 3.2): `avoid` and `avoid-column` do, and
 *  `avoid-page` and `avoid-region` are of other fragmentation contexts. */
function avoids(value: string | undefined): boolean {
  return value === 'avoid' || value === 'avoid-column';
}

/** Whether what a block holds runs on past its bottom over the in-flow
 *  box after it: the flow goes on from the block's bottom, and what it
 *  holds is overflow that takes no part in where that flow breaks. */
function overrunBySibling(box: Box): boolean {
  const parent = box.parent;
  if (!parent) return false;
  const siblings = parent.children;
  const reach = flowReach(box);
  const bottom = box.y + box.height;
  if (!(reach > bottom + EPS) || box.lines?.length) return false;
  // and only one leaf of it, which started inside the block: what has
  // places to break between past the block's bottom, its own lines or
  // boxes, is broken where they are (WPT's css-break/break-between-
  // avoid-011, orphans-in-parallel-flow)
  let over = 0;
  for (const child of box.children) {
    if (child.outOfFlow || child.isFloat || child.kind === 'text') continue;
    if (child.y + child.height <= bottom + EPS) continue;
    // a box of no height past the bottom has nothing to break between
    // (WPT's css-break/parallel-flow-trailing-margin-001: an empty flow
    // root with a bottom margin, after the leaf)
    if (!(child.height > 0) && !child.children.length) continue;
    if (
      // nor one a forced break takes to a column of its own, which the
      // flow after the block does not wait for (`flowSets`; WPT's css-break/
      // block-in-inline-000)
      forces(child.style.passive['break-before']) ||
      // one at the block's top started inside it, where the block is of
      // no height (a `max-height: 0` around a leaf taller than a column)
      (child.y >= bottom - EPS && child.y > box.y + EPS) ||
      child.children.length ||
      child.lines?.length ||
      (over += 1) > 1
    ) {
      return false;
    }
  }
  for (let i = siblings.indexOf(box) + 1; i < siblings.length; i += 1) {
    const next = siblings[i];
    if (next.outOfFlow || next.isFloat || next.kind === 'text') continue;
    // its margin with it, which a break drops where one falls in there
    return next.y - Math.max(0, next.marginTop) < reach - EPS;
  }
  return false;
}

/** Make a unit end, for the breaks, no lower than a box it is in. */
function clipped(unit: Unit, clip: number, stay = Infinity): Unit {
  if (unit.bottom > clip + EPS) {
    unit.below = unit.bottom;
    if (stay <= clip + EPS) unit.stays = true;
    unit.bottom = Math.max(clip, Math.min(unit.top, clip));
    unit.top = Math.min(unit.top, clip);
    unit.size = unit.bottom - unit.top;
    unit.end = Math.min(unit.end, unit.bottom);
  }
  return unit;
}

/** The floats and the out-of-flow boxes in a block's inline content, at
 *  any depth of inline box. */
function eachAside(box: Box, visit: (aside: Box) => void): void {
  for (const child of box.children) {
    if (child.isFloat || child.outOfFlow) visit(child);
    else if (child.kind === 'inline') eachAside(child, visit);
  }
}

/** How far down a box that goes whole reaches: its own bottom, and the
 *  floats that hang out of it where it does not hold them. */
function reachOf(box: Box): number {
  let bottom = box.y + box.height;
  if (box.kind !== 'block' || establishesBFC(box)) return bottom;
  const walk = (node: Box): void => {
    for (const child of node.children) {
      if (child.outOfFlow) continue;
      if (child.isFloat) {
        bottom = Math.max(
          bottom,
          child.y + child.height + Math.max(0, child.marginBottom),
        );
      } else if (child.kind === 'inline' || child.kind === 'block') walk(child);
    }
  };
  walk(box);
  return bottom;
}

/**
 * A float that goes whole, as a unit with the lines and the boxes beside
 * it, which it is set in a column with. One that can be cut anywhere is
 * none: it stands beside the flow, which breaks as it would without it,
 * and is cut where the columns end (`cutFloat`).
 */
function floatUnit(float: Box, from: Box, into: Gathered): void {
  if (columned.any) COLUMN_PIECES.delete(float);
  into.loose.add(from);
  // one `break-inside: avoid` cannot keep whole, taller than a column, is
  // cut where it stands (WPT's css-break/float-007 and -008)
  const tall = into.tall?.has(float) ?? false;
  const cut = sliceable(float, !tall);
  if (cut && !tall) return;
  const unit: Unit = {
    top: float.y - Math.max(0, float.marginTop),
    bottom: float.y + float.height + Math.max(0, float.marginBottom),
    block: null,
    sliced: cut,
    size: 0,
    end: 0,
    group: NO_GROUP,
  };
  unit.float = true;
  into.units.push(made(unit));
  into.boxes.set(float, unit);
}

/** The floats in an inline box, and in the inline boxes in it: none where
 *  a block is in it too, a spanner or a block in an inline, whose floats
 *  go with the flow that block breaks (WPT's css-multicol/
 *  multicol-span-float-003). */
function floatsIn(inline: Box): Box[] {
  const out: Box[] = [];
  const stack = [inline];
  for (let n = 0; stack.length && n < 4096; n += 1) {
    const at = stack.pop()!;
    for (const child of at.children) {
      if (child.isFloat && !child.outOfFlow) out.push(child);
      else if (child.kind === 'inline') stack.push(child);
      else if (
        flows(child) &&
        child.kind !== 'text' &&
        child.kind !== 'break'
      ) {
        return [];
      }
    }
  }
  return out;
}

/**
 * Whether a float is broken as a block in the flow is, its content gathered
 * as a block's: one that holds something to break between, and nothing that
 * overflows it, in a box that sets no lines beside it, which a float set whole beside them would keep
 * apart (CSS Fragmentation 3, 4.1: a float is no monolithic box). Set
 * whole, a float taller than its column ran past its foot, and what went
 * on below it in a flex item stood at the top of the next column (WPT's
 * css-break/float-001 and flexbox/single-line-column-flex-fragmentation-013).
 */
function floatBreaks(box: Box, float: Box): boolean {
  return (
    !box.lines?.length &&
    float.kind === 'block' &&
    !whole(float) &&
    !sliceable(float) &&
    // and what it holds ends inside it: one its content overflows goes
    // whole, its margins with it (WPT's css-break/float-015.tentative)
    float.children.every(
      (c) =>
        !flows(c) ||
        c.y + c.height <= float.contentY + float.contentHeight + EPS,
    )
  );
}

/** Whether a box is a flex box, and no grid nor a multicol container. */
function flexes(box: Box): boolean {
  return (
    box.kind === 'flex' &&
    (box.style.display === 'flex' || box.style.display === 'inline-flex') &&
    !box.style.grid &&
    !box.style.columns
  );
}

/**
 * Room in the flow that nothing stands in and no margin makes: what
 * clearance moved a box or a line down by. A break drops a margin beside
 * it (CSS Fragmentation 3, 5.2) and not this, which the columns take as
 * they would a box with nothing in it, cut wherever one ends.
 */
function space(
  top: number,
  bottom: number,
  /** The block whose lines it is between. */
  block: Box | null,
  into: Gathered,
): Unit {
  const unit: Unit = {
    top,
    bottom,
    block,
    sliced: true,
    size: 0,
    end: 0,
    group: NO_GROUP,
    room: true,
  };
  into.units.push(made(unit));
  return unit;
}

/**
 * Whether a box is the anonymous block around the start of an inline box a
 * block in it broke, with nothing on its line. A break between the two is
 * one to avoid: a block in a `<span>` that is all a bordered box holds goes
 * on to the next column with the border, as one straight in the box does
 * (CSS Fragmentation 3, 4.1; WPT's css-break/block-in-inline-009). Where no
 * column holds both, the block goes on without the border.
 */
function emptyStart(box: Box, among: readonly Box[]): boolean {
  if (box.kind !== 'block' || box.el || box.pseudo || box.height > EPS) {
    return false;
  }
  if (!flows(box) || !box.children.some((c) => c.kind === 'inline')) {
    return false;
  }
  const at = among.indexOf(box);
  const next = among[at + 1];
  if (!next || !BROKEN_BY.has(next) || !flows(next)) return false;
  // after something in the flow no border is above it to leave behind, and
  // the margin of the block after it is one the break drops (CSS
  // Fragmentation 3, 5.2; WPT's css-break/margin-at-break-003 and -004)
  for (let i = 0; i < at; i += 1) if (flows(among[i])) return false;
  let held = false;
  eachAside(box, () => {
    held = true;
  });
  return !held;
}

/**
 * The units of a box's content, in the strip, and which box or line each
 * is: a line for each line, a box for each box that goes whole, and the
 * content of any other block in its turn — whose own top edge goes with its
 * first and whose bottom with its last, since no break comes between a box's
 * edge and what it holds. Answers the first and the last in the flow.
 */
function gather(
  box: Box,
  into: Gathered,
  /** How far down what is gathered may reach, for the breaks. */
  clip = Infinity,
  /** Where a box around it that clips its overflow ends: what runs past it
   *  stays where it is, clipped, and is cut into no column after. */
  stay = Infinity,
): [Unit, Unit] | null {
  let first: Unit | null = null;
  let last: Unit | null = null;
  // the rows a spanner parts a multicol item's columns into, and the
  // spanners, each whole
  const parts = ITEM_ROWS.get(box);
  if (parts) {
    for (const [top, bottom] of parts) {
      const unit: Unit = {
        top: box.y + top,
        bottom: box.y + bottom,
        block: null,
        sliced: false,
        size: 0,
        end: 0,
        group: NO_GROUP,
      };
      into.units.push(clipped(made(unit), clip, stay));
      first ??= unit;
      last = unit;
    }
    return first && last ? [first, last] : null;
  }
  // what overflows a flex item, which a height of its own holds to less
  // than it holds, goes on into the columns after without pushing what
  // comes after the item: it is no part of where they break, as content
  // overflowing a box that is not broken is none (CSS Fragmentation 3,
  // 4.4) — the multicol container's own content aside, whose height is
  // what the columns are to make it. Not a flex container's items, which
  // are its content however tall its height holds it: they are broken,
  // and grow it where a break pushes something of theirs on (WPT's
  // css-break/flexbox/multi-line-row-flex-fragmentation-008)
  if (!box.style.columns && box.parent?.kind === 'flex') {
    if (growsInColumns(box)) growToContent(box);
    else clip = Math.min(clip, box.y + box.height);
  }
  // and what one leaf runs on out of a block of a height of its own, over
  // the box after the block in its flow: the flow goes on from the block's
  // bottom, and a margin the break drops after it starts the next column
  // (WPT's css-break/margin-at-break-001)
  if (
    !box.style.columns &&
    box.kind === 'block' &&
    box.parent?.kind === 'block' &&
    constrained(box) &&
    overrunBySibling(box)
  ) {
    clip = Math.min(clip, box.y + box.height);
  }
  // and what overflows a box that clips it at its end, `overflow: clip`,
  // stays in the column the box ends in, clipped there: it makes no column
  // of its own (CSS Overflow 3, 3; WPT's css-break/overflow-clip-005)
  if (!box.style.columns && box.style.overflowY === 'clip') {
    clip = Math.min(clip, box.y + box.height);
    stay = Math.min(stay, box.y + box.height);
  }
  // a flex container's items, and a grid's, stand side by side down the
  // strip: its first is the one that starts highest, its last the one that
  // ends lowest, which need not be the last in the tree
  const parallel = box.kind === 'flex' || box.kind === 'table-row';
  // and what stands beside something else down the strip: the items of a
  // flex row or a grid, and a table row's cells, but not a column flex
  // box's items, which stand one under another
  const beside = parallel && !columnFlex(box);
  // the units each item makes, where its row is broken a lane an item:
  // only the outermost such row, which takes in any inside it
  // — and a column flex box's lines, where it wraps, which stand side by
  // side with its items one under another in each
  const lined =
    parallel &&
    !beside &&
    box.style.flexWrap === 'wrap' &&
    box.style.flexDirection === 'column';
  const laning =
    (beside || lined) &&
    (!into.beside || into.subgrid === box) &&
    !box.style.columns;
  // and those each block in a flow makes, for those that overlap
  // (`flowSets`)
  const flowing =
    box.kind === 'block' &&
    box.children.length > 1 &&
    !into.beside &&
    !box.lines?.length;
  const itemsAt: [Box, number][] = [];
  const reach = (span: [Unit, Unit]): void => {
    if (!first || (parallel && span[0].top < first.top - EPS)) first = span[0];
    if (!last || !parallel || span[1].bottom >= last.bottom - EPS) {
      last = span[1];
    }
  };
  const lines = box.lines;
  if (lines?.length) {
    let under = box.contentY;
    for (const line of lines) {
      // room a line was set below — a `<br clear>`, a line that did not
      // fit beside a float — is no margin for a break to drop, where what
      // an annotation moved it down by is one
      const gap = annotated.any ? (LINE_GAPS.get(line) ?? 0) : 0;
      if (line.y - gap - under > EPS) {
        const room = space(under, line.y - gap, box, into);
        first ??= room;
      }
      under = line.y + line.height;
      const unit: Unit = {
        top: line.y,
        bottom: line.y + line.height,
        block: box,
        sliced: false,
        size: 0,
        end: 0,
        group: NO_GROUP,
      };
      const over = START_TRIMMED.get(line);
      const below = END_TRIMMED.get(line);
      if (over || below) unit.trimmed = [over ?? 0, below ?? 0];
      into.units.push(clipped(made(unit), clip, stay));
      into.lines.set(line, unit);
      first ??= unit;
      last = unit;
    }
    eachAside(box, (aside) => {
      if (aside.isFloat) floatUnit(aside, box, into);
    });
    return first && last ? [first, last] : null;
  }
  // where this box's units start, for the room its items leave
  const unitsFrom = into.units.length;
  // a forced break after the box before, which comes before this one
  let pending = false;
  // where the item that forces a break after it ends, in a box whose items
  // stand side by side: the break comes before what starts below that, a
  // later row, and an item beside it takes none of it. What no later row
  // takes is the box's own break after it (CSS Grid 1, 12; CSS Flexbox 1,
  // 10), as Blink propagates it out to the row around the box (WPT's
  // css-break/grid/grid-item-fragmentation-047)
  let pendingBelow = -Infinity;
  // and a `break-after: avoid` there, which avoids the break before this one
  let shunning = false;
  // a forced break before a box's first child is the box's own, which a box
  // with layout containment does not take on (CSS Containment 2, 3.2), so
  // there it is no break at all (WPT's css-contain/contain-layout-breaks-002)
  let heading = contained(box, CONTAIN_LAYOUT);
  // a table's captions and groups in the order it lays them out, its header
  // first and its footer last, wherever they are in the tree: down the
  // strip, which its breaks go by (WPT's css-break/table/
  // sections-and-captions-mixed-order)
  const children =
    box.kind === 'table' ? laidOrder(box.children) : box.children;
  // a table with no rows has its grid as tall as its height makes it, and
  // nothing in it: room a break may fall anywhere in, between its captions
  // (WPT's css-break/table/specified-block-size-004)
  const emptyGrid =
    box.kind === 'table' &&
    !box.children.some((c) => flows(c) && c.kind !== 'table-caption');
  let under = box.contentY;
  // where a column flex box's line is across, and the rules its lines but
  // the last end with, which are the box's own (CSS Flexbox 1, 10: a break
  // after the last item of any line is one after the box; WPT's css-break/flexbox/
  // multi-line-column-flex-fragmentation-024 and -026)
  let lineAt: number | null = null;
  let endsForced = false;
  let endsShunned = false;
  const gridRoom = (to: number): void => {
    if (to - under > EPS) {
      const room = space(under, to, null, into);
      first ??= room;
      last = room;
    }
  };
  // where each item of a grid ends its area, down the strip
  const areas = gridAreaSpans(box);
  // and those a negative margin draws up over the row before theirs, with
  // where that starts and the first unit of each
  const drawnUp: [number, number, number][] = [];
  // a fieldset's rendered legend, which is in its border (`placeLegend`)
  const placed = legendsPlaced.any ? LEGEND_PLACE.get(box) : undefined;
  const legend = placed?.legend;
  // — but not that of the columns' own fieldset, which is over them: a break
  // before what comes first in them is none (WPT's css-overflow/
  // scroll-markers/scroll-marker-group-014)
  if (placed && !placed.flipped && box !== into.root) {
    const rest = children.some((c) => c !== legend && (flows(c) || c.isFloat));
    // no break falls in the border, nor in the legend: both go whole, ahead
    // of what the fieldset holds (WPT's css-break/fieldset-003, -004, -006)
    const unit: Unit = {
      top: box.y,
      // — and with nothing else in it, the rest of the fieldset goes with it
      bottom:
        !rest && !constrained(box)
          ? box.y + box.height
          : box.y + Math.max(box.borderTop, placed.room),
      block: null,
      sliced: false,
      size: 0,
      end: 0,
      group: NO_GROUP,
    };
    into.units.push(clipped(made(unit), clip, stay));
    into.boxes.set(placed.legend, unit);
    reach([unit, unit]);
    // its padding is what it holds goes on with past a break after the legend
    if (rest && box.padTop > EPS) space(under - box.padTop, under, null, into);
  }
  for (const child of emptyGrid
    ? children.slice().sort((a, b) => a.y - b.y)
    : children) {
    if (child === legend) continue;
    if (laning || flowing) itemsAt.push([child, into.units.length]);
    // the top margin of a flex item is its line's, and no margin a break
    // drops: room down to the item, which the columns cut as any (CSS
    // Flexbox 1, 10)
    const over =
      flexes(box) && flows(child) && child.marginTop > EPS
        ? space(child.y - child.marginTop, child.y, box, into)
        : null;
    if (over) reach([over, over]);
    if (emptyGrid && flows(child)) {
      gridRoom(child.y - Math.max(0, child.marginTop));
      under = Math.max(under, child.y + child.height);
    }
    if (child.isFloat && !child.outOfFlow) {
      // the room a float pushed to the next column left above it, which
      // the box it is in starts with, and not with the float
      const pushedFrom = PUSHED_FROM.get(child);
      if (pushedFrom !== undefined) {
        const top = child.y - Math.max(0, child.marginTop);
        if (top - pushedFrom > EPS) {
          const room = space(pushedFrom, top, null, into);
          if (!parallel) {
            first ??= room;
            last ??= room;
          }
        }
      }
      if (!floatBreaks(box, child)) {
        floatUnit(child, box, into);
        continue;
      }
    } else if (!flows(child)) {
      // a float in an inline box, where the box sets no lines to go with
      // it: one as the box's own (WPT's css-multicol/multicol-fill-balance-
      // 035, a float in a `<span>` with nothing else in it)
      // — an element's own box, not an anonymous block a block in an
      // inline box split it into, whose floats go with that flow
      if (child.kind === 'inline' && !box.lines?.length && box.el) {
        for (const float of floatsIn(child)) floatUnit(float, box, into);
      }
      continue;
    }
    // what overflows a grid item's area takes no part in where the columns
    // break: the grid breaks between its rows, and an item that reaches
    // past the row it is in is cut into the columns after as overflow is,
    // and is no part of the row below it (CSS Grid 1, 12; WPT's
    // css-break/grid/grid-item-fragmentation-028)
    const [areaTop, area] = areas?.get(child) ?? [child.y, undefined];
    if (child.y < areaTop - EPS) {
      drawnUp.push([into.units.length, areaTop, child.y]);
    }
    // — one that starts past it, pushed there by a margin, is placed where
    // its margin puts it, and goes on to the column that reaches (WPT's
    // css-break/grid/grid-item-fragmentation-026)
    const itemClip =
      area === undefined || child.y >= area - EPS ? clip : Math.min(clip, area);
    if (columned.any) {
      COLUMN_PIECES.delete(child);
      REPEATED.delete(child);
    }
    const newLine = lined && lineAt !== null && Math.round(child.x) !== lineAt;
    if (lined) lineAt = Math.round(child.x);
    if (newLine) {
      endsForced ||= pending;
      endsShunned ||= shunning;
      pending = false;
      pendingBelow = -Infinity;
      shunning = false;
      // and a break avoided before a line's first item is avoided before the
      // box (-023)
      const start = first as Unit | null;
      if (start && avoids(child.style.passive['break-before'])) {
        start.avoid = true;
      }
    }
    const takes = pending && (!beside || child.y >= pendingBelow - EPS);
    // — and the first box's in one that goes whole, which it propagates to
    // that box whatever is broken in there (CSS Fragmentation 3, 3.1.1): a
    // multicol container's (WPT's css-multicol/spanner-fragmentation-009),
    // and one's `break-inside: avoid` keeps whole (css-break/
    // break-between-force-000)
    const before =
      takes ||
      (!heading &&
        (forces(child.style.passive['break-before']) ||
          (keeps(child) && startsWithForcedBreak(child))));
    heading = false;
    if (takes || !beside) {
      pending = false;
      pendingBelow = -Infinity;
    }
    // a break avoided before a box is avoided before its first unit, which
    // is where that break falls, however deep the unit is in it
    // — and before its first box's, in one that goes whole, which makes no
    // unit of its own (WPT's css-break/break-between-avoid-009)
    const shun =
      shunning ||
      avoids(child.style.passive['break-before']) ||
      (keeps(child) && startsWithBreak(child, avoids));
    shunning = false;
    // a forced break before the first unit of a box, which keeps the
    // margin after it (CSS Fragmentation 3, 5.2): the column starts above
    // the box's own
    const force = (content: Unit): void => {
      const unit = over ?? content;
      // and none past where a box around it is clipped, which makes no
      // column (WPT's css-break/overflow-clip-005)
      if (before && child.y - Math.max(0, child.marginTop) < clip - EPS) {
        // — a negative one too of a flex box's or a grid's item, which draws
        // the item up out of its column (WPT's css-break/flexbox/
        // multi-line-column-flex-fragmentation-032)
        const at =
          child.y -
          (box.kind === 'flex'
            ? child.marginTop
            : Math.max(0, child.marginTop));
        unit.forced = Math.min(unit.forced ?? Infinity, at);
        // a break between two boxes, the first of them empty (CSS
        // Fragmentation 3, 4.1's class A; WPT's css-break/
        // forced-break-at-fragmentainer-start-000)
        unit.parted =
          box.kind === 'block' &&
          box.children.indexOf(child) >
            box.children.findIndex((c) => c.el !== null && flows(c));
      }
      if (
        forces(child.style.passive['break-after']) ||
        (keeps(child) && endsWithForcedBreak(child))
      ) {
        pending = true;
        pendingBelow = Math.max(pendingBelow, child.y + child.height);
      } else if (!beside) pending = false;
      if (shun) unit.avoid = true;
      shunning =
        avoids(child.style.passive['break-after']) ||
        emptyStart(child, children);
    };
    // the room clearance set it down by, which is none of its margin
    const clear = CLEARED_FROM.get(child);
    if (clear !== undefined && child.y - clear > EPS) {
      const room = space(clear, child.y, null, into);
      if (!parallel) first ??= room;
    } else if (!first && !parallel && establishesBFC(child)) {
      // and the room a formatting context first in the box was set down by,
      // under a float it does not fit beside: a break falls there, with the
      // float before it (CSS Fragmentation 3, 4.1's class C; WPT's css-break/
      // class-c-breakpoint-after-float-003)
      const at = child.y - Math.max(0, child.marginTop);
      const under = Math.max(box.contentY, into.start);
      if (at - under > EPS) first = space(under, at, null, into);
    }
    const tall = into.tall?.has(child) ?? false;
    if (!tall && whole(child)) {
      const unit: Unit = {
        top: child.y,
        bottom: reachOf(child),
        block: null,
        sliced: sliceable(child),
        size: 0,
        end: 0,
        group: NO_GROUP,
      };
      into.units.push(clipped(made(unit), itemClip, stay));
      overflowsArea(unit, itemClip, clip);
      into.boxes.set(child, unit);
      // a box with nothing in it whose height is its border box's has its
      // cloned edges in that height, which its pieces share out: no room
      // is added at the break (WPT's css-break/box-decoration-break-clone-007)
      if (
        unit.sliced &&
        child.style.boxDecorationBreak === 'clone' &&
        child.style.boxSizing !== 'border-box'
      ) {
        into.cloned.push(child);
      }
      reach([unit, unit]);
      force(unit);
      continue;
    }
    if (child.kind === 'table') {
      const repeated = repeatedOf(child);
      if (repeated) (into.repeats ??= new Map()).set(child, repeated);
    }
    const outside = into.beside;
    const sub = into.subgrid;
    into.beside ||= beside;
    // a subgrid's rows are a laned grid's own, and are laned with them
    into.subgrid = laning && rowSubgrid(child) ? child : undefined;
    const span = gather(child, into, itemClip, stay);
    // the first piece of content of a box of a block size of its own, where
    // nothing of the box's comes before it (`fill`)
    if (
      span &&
      !span[0].sliced &&
      !span[0].pinned &&
      constrained(child) &&
      span[0].top <= child.contentY + EPS
    ) {
      span[0].pinned = child;
    }
    into.beside = outside;
    into.subgrid = sub;
    // a box `break-inside: avoid` cannot keep whole starts a column, where
    // nothing comes before it in it, and is broken where it must be (CSS
    // Fragmentation 3, 4.4: the break before it is the one to take)
    if (tall && span) {
      const at = child.y - Math.max(0, child.marginTop);
      span[0].forced = Math.min(span[0].forced ?? Infinity, at);
    }
    if (into.loose.has(child)) into.loose.add(box);
    const afterInside = into.after;
    into.after = false;
    const avoidInside = into.avoidAfter;
    into.avoidAfter = false;
    if (!span) {
      // a box cut where it holds nothing keeps its start edges whole and
      // its end edges whole: no break falls inside a border or a padding,
      // and one whose start edges do not fit goes on to the next column,
      // as Blink has it (WPT's css-break/borders-001)
      const edged = edgedSlices(child, tall, itemClip, stay, into);
      if (edged) {
        into.spans.set(child, edged);
        reach(edged);
        if (tall) {
          const at = child.y - Math.max(0, child.marginTop);
          edged[0].forced = Math.min(edged[0].forced ?? Infinity, at);
        }
        force(edged[0]);
        continue;
      }
      // nothing in its flow to break between: it goes whole, or is cut
      const unit: Unit = {
        top: child.y,
        bottom: child.y + child.height,
        block: null,
        sliced: sliceable(child, !tall),
        size: 0,
        end: 0,
        group: NO_GROUP,
      };
      into.units.push(clipped(made(unit), itemClip, stay));
      overflowsArea(unit, itemClip, clip);
      into.boxes.set(child, unit);
      // a box with nothing in it whose height is its border box's has its
      // cloned edges in that height, which its pieces share out: no room
      // is added at the break (WPT's css-break/box-decoration-break-clone-007)
      if (
        unit.sliced &&
        child.style.boxDecorationBreak === 'clone' &&
        child.style.boxSizing !== 'border-box'
      ) {
        into.cloned.push(child);
      }
      reach([unit, unit]);
      if (tall) {
        const at = child.y - Math.max(0, child.marginTop);
        unit.forced = Math.min(unit.forced ?? Infinity, at);
      }
      force(unit);
      continue;
    }
    // — and the margin over the first thing in it, where that stays in the
    // box: a break falls after it where the two do not fit a column
    // together (`splitLeads`)
    if (
      !span[0].lead &&
      span[0].top - (child.kind === 'table' ? child.y : child.contentY) > EPS &&
      child.kind !== 'flex' &&
      // what is over a cell's content is its `vertical-align`
      child.kind !== 'table-cell' &&
      !child.style.columns
    ) {
      span[0].lead = span[0].top;
    }
    span[0].top = Math.min(span[0].top, child.y);
    // a table's start edges are its grid's, below its top captions (CSS
    // 2.1 17.4): they go with its first row, and not with the caption
    // that starts the box (WPT's css-break/table/table-border-005)
    if (child.kind === 'table' && child.captionTop > EPS) {
      const grid = laidOrder(child.children).find(
        (c) => c.kind !== 'table-caption' && !c.outOfFlow,
      );
      const head = grid && (into.spans.get(grid)?.[0] ?? into.boxes.get(grid));
      if (head) head.top = Math.min(head.top, child.y + child.captionTop);
    }
    // what it is taller than its content is room a break may fall in, as
    // in a box with nothing in it (CSS Fragmentation 3, 4.1): stretched
    // over it, the last thing in it went to the next column for the room
    // under it — a scroll container under a spacer, in WPT's
    // css-anchor-position/anchor-scroll-003
    // — but for a flex container its content sizes, which is taller than
    // its items by their margins and its own padding: a break drops those
    const bottom = child.y + child.height;
    // and its end edges go with what ends it: no break falls between a
    // box's last content and its bottom border and padding, as Blink has
    // it (WPT's multicol-fill-balance-008) — but in a box that clones
    // them, which each piece has
    const foot =
      child.style.boxDecorationBreak === 'clone' ||
      // — and a column of flex items on one line has its bottom border with
      // the last of them as a block does (WPT's css-break/flexbox/
      // single-line-column-flex-fragmentation-023)
      (sizedByItems(child) &&
        (!child.style.flexDirection.startsWith('column') ||
          child.style.grid ||
          child.style.flexWrap !== 'nowrap'))
        ? 0
        : Math.max(0, child.borderBottom + child.padBottom);
    // and what of that is its last child's bottom margin is a margin a
    // break truncates (CSS Fragmentation 3, 5.2), as one between two boxes
    // is: no room a break carries on into the next column, so the box ends
    // at the foot of the column the break is in (`MARGIN_TAILS`; WPT's
    // css-break/trailing-child-margin-000)
    const margin = marginTail(child, span[1].bottom);
    if (margin > span[1].bottom + EPS) {
      MARGIN_TAILS.set(child, { from: span[1].bottom, to: margin });
    } else MARGIN_TAILS.delete(child);
    if (
      bottom - foot > Math.max(span[1].bottom, margin) + EPS &&
      !sizedByItems(child)
    ) {
      span[1] = clipped(
        space(Math.max(span[1].bottom, margin), bottom - foot, null, into),
        itemClip,
        stay,
      );
      if (!beside && !into.beside) {
        (into.rooms ??= new Map()).set(span[1], child);
      }
    }
    if (foot > EPS && bottom > span[1].bottom + EPS) {
      if (span[1].sliced) {
        const edge: Unit = {
          top: span[1].bottom,
          bottom,
          block: null,
          sliced: false,
          size: 0,
          end: 0,
          group: NO_GROUP,
        };
        into.units.push(clipped(made(edge), itemClip, stay));
        span[1] = edge;
      } else if (span[1].below === undefined && bottom <= itemClip + EPS) {
        span[1].bottom = bottom;
      }
    }
    into.spans.set(child, span);
    if (child.style.boxDecorationBreak === 'clone') into.cloned.push(child);
    reach(span);
    force(span[0]);
    if (afterInside === true) {
      pending = true;
      pendingBelow = Math.max(pendingBelow, child.y + child.height);
    }
    // a break avoided after a box's last child is avoided after the box
    shunning ||= avoidInside === true;
  }
  if (emptyGrid) gridRoom(box.contentY + box.contentHeight);
  // what a single-line flex container's items leave between them down the
  // strip is room of its own height a break may fall in, as in a box with nothing in
  // it (CSS Flexbox 1, 10): an item aligned to the end of a tall line stood
  // under the one aligned to its start in the next column, with the room
  // between them gone (WPT's css-break/flexbox/single-line-row-flex-
  // fragmentation-043). Between a multi-line one's lines is the gap a
  // break truncates, as it does a margin, and no room
  if (
    box.kind === 'flex' &&
    (box.style.display === 'flex' || box.style.display === 'inline-flex') &&
    box.style.flexWrap === 'nowrap' &&
    // a grid has the same kind and display, and breaks between its rows,
    // whose gaps a break truncates
    !box.style.grid &&
    !box.style.columns
  ) {
    // the room before the items, where there is any, is what the box
    // starts with, which its start edges go with
    const lead = flexRoom(
      into,
      unitsFrom,
      box,
      // — nor is what stands between two items of a column, which a break
      // there drops whole, a gap, a margin and what `justify-content` shares
      // out alike
      flexColumns(box) ? children : null,
    );
    if (lead && first) first = lead;
  }
  // — and grid lanes down the page, whose items stand one under another
  // in each lane, which they break in as one (WPT's css-break/grid/
  // grid-lanes/column-early-breaks-001)
  // — each item in one lane, or the lanes are not a column's each
  const stacked =
    box.style.gridLanes &&
    !lanesAreRows(box.style) &&
    itemsAt.every(([b]) => Math.abs(b.width - itemsAt[0][0].width) < EPS);
  // an item breaks with its row, wherever a negative margin draws it up to:
  // the break before the row comes before all of it (WPT's css-break/grid/
  // grid-item-fragmentation-027)
  for (const [from, areaTop, y] of drawnUp) {
    for (let i = from; i < into.units.length; i += 1) {
      const unit = into.units[i];
      if (unit.top > y + EPS) break;
      if (!(unit.bottom > areaTop + EPS)) continue;
      unit.top = Math.max(unit.top, areaTop);
      // and is held in the column before by no height of its own there
      unit.pinned = undefined;
    }
  }
  if (laning) laneSets(itemsAt, into, lined || stacked, areas);
  else if (flowing) flowSets(itemsAt, into);
  // and what a grid's items leave of its rows is room of its height as well
  for (const room of gridRooms(box, unitsFrom, into)) {
    clipped(room, clip, stay);
    if (!first || room.top < first.top - EPS) first = room;
    if (!last || room.bottom > last.bottom + EPS) last = room;
  }
  into.after = pending || endsForced;
  into.avoidAfter = shunning || endsShunned;
  return first && last ? [first, last] : null;
}

/** Room for the stretches of a flex container's strip, from its first unit
 *  to its last, that none of its units cover. */
function flexRoom(
  into: Gathered,
  from: number,
  box: Box,
  items: Box[] | null,
): Unit | null {
  const units = into.units
    .slice(from)
    .filter((u) => u.bottom > u.top + EPS)
    .sort((a, b) => a.top - b.top);
  if (!units.length) return null;
  let reached = units[0].bottom;
  const gaps: [number, number][] = [];
  // and before the first, where they are aligned away from the start:
  // `justify-content: end` leaves its room above them (WPT's css-break/
  // flexbox/single-line-column-flex-fragmentation-063)
  if (units[0].top > box.contentY + EPS) {
    gaps.push([box.contentY, units[0].top]);
  }
  for (const unit of units.slice(1)) {
    if (unit.top > reached + EPS) gaps.push([reached, unit.top]);
    reached = Math.max(reached, unit.bottom);
  }
  let lead: Unit | null = null;
  for (const [top, bottom] of gaps) {
    if (items?.some((c) => flows(c) && Math.abs(c.y + c.height - top) <= EPS)) {
      continue;
    }
    const unit = space(top, bottom, box, into);
    if (top <= box.contentY + EPS) lead = unit;
  }
  return lead;
}

/** Room for what of a grid's rows its items leave empty down the strip: a
 *  row with nothing in it, and what is under a short one's items. The grid
 *  is as tall as its rows, so a break falls in there as in a box with
 *  nothing in it (CSS Grid 1, 12; WPT's css-break/grid/grid-item-008),
 *  where the gutters between them are truncated as margins are. */
function gridRooms(box: Box, from: number, into: Gathered): Unit[] {
  const tracks = GRID_TRACKS.get(box);
  if (!tracks || tracks.lanes.stack) return [];
  const covers = into.units
    .slice(from)
    .filter((u) => u.bottom > u.top + EPS)
    .map((u): [number, number] => [u.top, u.bottom]);
  // an item is all of its box: a margin between what it holds is none of
  // the grid's room, and a break drops it (WPT's css-break/
  // soft-break-before-margin-001)
  for (const child of box.children) {
    if (!flows(child) || child.height <= EPS) continue;
    covers.push([child.y, child.y + child.height]);
  }
  covers.sort((a, b) => a[0] - b[0]);
  const rooms: Unit[] = [];
  let i = 0;
  let reached = -Infinity;
  for (const track of tracks.lanes.rows) {
    const end = box.contentY + track[1];
    let at = Math.max(box.contentY + track[0], reached);
    while (i < covers.length && covers[i][0] < end - EPS) {
      if (covers[i][0] > at + EPS) {
        rooms.push(space(at, covers[i][0], box, into));
      }
      reached = Math.max(reached, covers[i][1]);
      at = Math.max(at, reached);
      i += 1;
    }
    if (end > at + EPS) rooms.push(space(at, end, box, into));
  }
  return rooms;
}

/** Whether what a grid lanes container stacks goes down the page, in column
 *  lanes: row lanes are rows, as a grid's are. */
function stacksDown(stack: { rows: boolean } | undefined): boolean {
  return !!stack && !stack.rows;
}

/** The gaps between a grid's rows, down the strip (`Parallel.gaps`). */
function rowGaps(box: Box): [number, number][] | undefined {
  const tracks = GRID_TRACKS.get(box);
  if (!tracks || stacksDown(tracks.lanes.stack)) return undefined;
  const { rows } = tracks.lanes;
  return rows
    .slice(1)
    .map(([start], i): [number, number] => [
      box.contentY + rows[i][1],
      box.contentY + start,
    ]);
}

/** The gaps between a grid's rows, and where it is a subgrid in those, the
 *  gaps between the rows of each grid around it. */
function gapsAround(box: Box): [number, number][] | undefined {
  let gaps = rowGaps(box);
  for (let at = box; at.parent && rowSubgrid(at); at = at.parent) {
    const more = rowGaps(at.parent);
    if (more) gaps = gaps ? [...gaps, ...more] : more;
  }
  return gaps;
}

/**
 * The rows of a grid set down the columns one at a time: each starts where
 * the one before it came to, or the next column where a break comes between
 * them, and its items are set from there, each on its own account (CSS Grid
 * 1, 12). A row that grows (`rowsAmong`) is as tall as the break in it made
 * its item, and takes with it what spans it and has not ended in a column
 * before; one a break moved on leaves what spans it as tall as it was. Null
 * where the first row goes on whole, or nothing of it breaks.
 */
function rowsFill(
  set: Parallel,
  { tracks, items, lanes }: GridRows,
  k: number,
  columnTop: number,
  before: boolean,
  tall: (column: number) => number,
  lay: (
    lane: Unit[],
    index: number,
    from: {
      k: number;
      columnTop: number;
      start: number;
      before: boolean;
      loose?: boolean;
    },
  ) => {
    own: Map<Unit, LanePlace>;
    column: number;
    top: number;
    bottom: number;
  } | null,
  /** Whether no break ahead of the first row can stand for the one avoided
   *  before it. */
  stuck: boolean,
): (RowEnd & { placed: Map<Unit, LanePlace>[]; last: number }) | null {
  /** How far past each column's foot what cannot break hangs out of it,
   *  which its rows go down with. */
  let hung: number[] = [];
  const deep = (c: number): number => tall(c) + (hung[c] ?? 0);
  const advance = (from: RowEnd, by: number): RowEnd => {
    let { column, offset } = from;
    offset += by;
    for (let n = 0; offset > deep(column) + EPS && n < MOST_COLUMNS; n += 1) {
      offset -= deep(column);
      column += 1;
    }
    return { column, offset };
  };
  const past = (a: RowEnd, b: RowEnd): number => {
    let by = a.offset - b.offset;
    for (let c = b.column; c < a.column; c += 1) by += deep(c);
    for (let c = a.column; c < b.column; c += 1) by -= deep(c);
    return by;
  };
  // rows a break goes before for one after them it is avoided before
  const sooner = new Set<number>();
  // and rows one before which holds together an item their growing broke
  const kept = new Set<number>();
  for (let pass = 0; pass <= tracks.length; pass += 1) {
    const starts: RowEnd[] = [];
    const ends: RowEnd[] = [];
    const grown: number[] = [];
    const cameTo: RowEnd[] = [];
    /** Where an item of more rows than one ends. */
    const spanned = (item: GridRows['items'][number]): RowEnd => {
      let end = advance(
        starts[item.from],
        tracks[item.to][1] - tracks[item.from][0],
      );
      for (let r = item.from; r <= item.to; r += 1) {
        if (grown[r] > EPS && end.column >= starts[r].column) {
          end = advance(end, grown[r]);
        }
      }
      return end;
    };
    const placed: Map<Unit, LanePlace>[] = [];
    hung = [];
    let again = false;
    for (let r = 0; r < tracks.length && !again; r += 1) {
      const [from, to] = tracks[r];
      let at: RowEnd;
      let had = before;
      if (r === 0) {
        at = { column: k, offset: from - columnTop };
        // a row past the column's foot, after a gap a break falls in, starts
        // the next (WPT's css-gaps/grid/fragmentation/
        // grid-gap-decorations-fragmentation-008)
        if (before && at.offset >= tall(k) - EPS) {
          const foot = columnTop + tall(k);
          const gap = set.around?.some(([a, b]) => a <= foot + EPS && b > foot);
          // — and after the grid's own padding as far down it as that goes
          // on (WPT's css-gaps/grid/fragmentation/
          // grid-gap-decorations-fragmentation-041)
          at = { column: k + 1, offset: gap ? 0 : at.offset - tall(k) };
          had = at.offset > EPS;
        }
      } else {
        const { column, offset } = ends[r - 1];
        const gap = Math.max(0, from - tracks[r - 1][1]);
        // the gap a break falls in goes with it
        at =
          offset + gap >= deep(column) - EPS
            ? { column: column + 1, offset: 0 }
            : { column, offset: offset + gap };
        had = at.offset > EPS;
      }
      const mine = items.flatMap((item, i) => (item.from === r ? [i] : []));
      const units = mine.map((i) => set.lanes[i][0]).filter(Boolean);
      const moveOn = (): void => {
        at = { column: at.column + 1, offset: 0 };
        had = false;
      };
      if (
        had &&
        (sooner.has(r) ||
          kept.has(r) ||
          units.some((u) => u.forced !== undefined))
      ) {
        if (r === 0) return null;
        moveOn();
      }
      let laid: ReturnType<typeof lay>[] = [];
      for (let turn = kept.has(r) ? 1 : 0; turn < 2; turn += 1) {
        const columnAt = from - at.offset;
        const layAll = (loose: boolean) =>
          mine.map((i) =>
            lay(set.lanes[i], i, {
              k: at.column,
              columnTop: columnAt,
              start: from,
              before: had,
              loose,
            }),
          );
        laid = layAll(false);
        if (laid.every(Boolean)) break;
        const avoided = units.some((u) => u.avoid);
        if (!had || (r === 0 && !(avoided && stuck))) return null;
        // the break goes before the row, or before the one ahead of it where
        // it is avoided here
        if (
          r > 0 &&
          avoided &&
          !sooner.has(r - 1) &&
          starts[r - 1].column === at.column &&
          (r > 1 ? starts[r - 1].offset > EPS : false)
        ) {
          sooner.add(r - 1);
          again = true;
          break;
        }
        // — and with none ahead, `orphans` give way first (WPT's css-break/
        // grid/grid-item-fragmentation-036)
        if (avoided) {
          const loose = layAll(true);
          if (loose.every(Boolean)) {
            laid = loose;
            break;
          }
        }
        if (r === 0) return null;
        moveOn();
      }
      if (again) break;
      starts.push(at);
      for (const done of laid) {
        for (const [unit, { first: c, last, tops }] of done!.own) {
          // — and what a taller item has past its area is overflow, cut on its
          // own account (`overflowsArea`)
          if (unit.sliced || unit.area || c !== last) continue;
          const by = unit.bottom - tops.get(c)! - tall(c);
          if (by > EPS) hung[c] = Math.max(hung[c] ?? 0, by);
        }
      }
      const natural = advance(at, to - from);
      let end = natural;
      mine.forEach((i, n) => {
        const done = laid[n]!;
        placed[i] = done.own;
        if (!items[i].grows) return;
        // — in lanes with the margin under it, which a grid's row is not as
        // tall for (WPT's css-break/grid/grid-lanes/row-expansion-001)
        const came = {
          column: done.column,
          offset: done.bottom - done.top + (lanes ? (items[i].under ?? 0) : 0),
        };
        cameTo[i] = { column: done.column, offset: done.bottom - done.top };
        if (past(came, end) > EPS) end = came;
      });
      // an item no break is to fall in that its row grew past the column's
      // foot takes the row on to the next (WPT's css-break/grid/grid-lanes/
      // row-expansion-007)
      if (
        r > 0 &&
        had &&
        !kept.has(r) &&
        end.column > at.column &&
        mine.some((i) => {
          const { keeps: whole, to: until, under } = items[i];
          return whole && until === r && under !== null;
        })
      ) {
        kept.add(r);
        again = true;
        break;
      }
      grown.push(past(end, natural));
      // and a row is as tall as what goes on across the gap before it, which
      // a break dropped, leaves it (WPT's css-gaps/grid/subgrid/fragmentation/
      // subgrid-gap-decorations-fragmentation-021)
      for (const item of items) {
        if (item.to !== r || item.from === r || item.under === null) continue;
        const across = spanned(item);
        if (past(across, end) > EPS) end = across;
      }
      ends.push(end);
    }
    if (again) continue;
    let last = ends[ends.length - 1].column;
    items.forEach((item, i) => {
      const own = placed[i];
      let stop: RowEnd | undefined;
      if (item.under !== null) {
        stop = item.from === item.to ? ends[item.to] : spanned(item);
        // under its margin, but for one whose own content made the row as
        // tall, which takes none of it
        const own = item.from === item.to ? cameTo[i] : undefined;
        // — and what hangs out of a column beside it uses up its height
        // there, and none of it is in this one
        if (
          stop.offset > tall(stop.column) + EPS &&
          !set.lanes[i].some((unit) => !unit.sliced)
        ) {
          stop = { column: stop.column + 1, offset: item.under };
        }
        const offset = Math.max(
          stop.offset - item.under,
          own?.column === stop.column ? own.offset : -Infinity,
        );
        stop =
          offset >= 0 || stop.column === starts[item.from].column
            ? { column: stop.column, offset }
            : { column: stop.column - 1, offset: deep(stop.column - 1) };
        last = Math.max(last, stop.column);
      }
      for (const place of own.values()) {
        place.stop = stop;
        last = Math.max(last, place.last);
      }
      if (!stop) return;
      // and its columns as far as it goes
      for (const at of new Set([...own.values()].map((p) => p.tops))) {
        let c = Math.max(...at.keys());
        for (; c < stop.column; c += 1) at.set(c + 1, at.get(c)! + deep(c));
      }
    });
    return { ...ends[ends.length - 1], placed, last };
  }
  return null;
}

/** Where each item of a grid starts and ends its area down the strip, the
 *  start of the first row it spans and the end of the last: none for column
 *  lanes, whose items are placed down their lanes rather than in rows. */
function gridAreaSpans(box: Box): Map<Box, [number, number]> | null {
  const tracks = GRID_TRACKS.get(box);
  if (!tracks || stacksDown(tracks.lanes.stack)) return null;
  const { rows, areas, items } = tracks.lanes;
  let spans: Map<Box, [number, number]> | null = null;
  for (let i = 0; i < items.length; i += 1) {
    const [, , row, span] = areas[i];
    const track = rows[row + span - 1];
    if (!track) continue;
    (spans ??= new Map()).set(items[i], [
      box.contentY + (rows[row] ?? track)[0],
      box.contentY + track[1],
    ]);
  }
  return spans;
}

/**
 * The rows of a grid its items `among` are in. A break in an item makes its
 * row taller where it is in that one row, which is no length at its
 * greatest, and is as tall as what it holds — as Blink expands a row (CSS
 * Grid 1, 12; WPT's css-break/grid/grid-lanes/row-expansion-001): what
 * overflows any other is overflow, and the rows after it stay where they
 * were.
 */
function rowsAmong(grid: Box, among: Box[]): GridRows | undefined {
  const tracks = GRID_TRACKS.get(grid);
  if (!tracks || stacksDown(tracks.lanes.stack)) return undefined;
  const { rows, areas, items, heldRows } = tracks.lanes;
  const found = among.map((box) => {
    const at = items.indexOf(box);
    return at < 0 ? null : areas[at];
  });
  let first = Infinity;
  let last = -Infinity;
  for (const area of found) {
    if (!area || !rows[area[2]] || !rows[area[2] + area[3] - 1])
      return undefined;
    first = Math.min(first, area[2]);
    last = Math.max(last, area[2] + area[3] - 1);
  }
  return {
    lanes: grid.style.gridLanes,
    tracks: rows
      .slice(first, last + 1)
      .map(([a, b]) => [grid.contentY + a, grid.contentY + b]),
    items: among.map((box, i) => {
      const [, , row, span] = found[i]!;
      const auto = box.style.height === AUTO && !box.style.heightSize;
      const end = grid.contentY + rows[row + span - 1][1];
      const stretched =
        auto && box.y + box.height + Math.max(0, box.marginBottom) >= end - EPS;
      return {
        from: row - first,
        to: row + span - 1 - first,
        grows: auto && span === 1 && !heldRows?.[row],
        under: stretched ? Math.max(0, box.marginBottom) : null,
        keeps: box.style.breakInside === 'avoid',
      };
    }),
  };
}

/** A unit of a grid item cut at the end of its area: the item is broken as
 *  its own content is, and what it reaches past its area is overflow, cut
 *  into the columns its own height reaches (`cutIntoColumns`) and not at
 *  the breaks the rows after it make. */
function overflowsArea(unit: Unit, area: number, clip: number): void {
  if (unit.below !== undefined && area < clip - EPS) {
    unit.sliced = false;
    unit.area = true;
  }
}

/** The boxes that are a lane of a row of boxes side by side. */
const LANE_BOXES = new WeakSet<Box>();

/** The rooms of boxes with a height of their own that nothing in the flow
 *  follows, by the groups they are rooms in: taken after the last group. */
const TRAILING_ROOMS = new WeakMap<Group[], Room[]>();

/** Whether a break before or after an item of a box is its row's: a grid's,
 *  or a flex box's of rows (CSS Grid 1, 12; CSS Flexbox 1, 10). */
function ruledByRow(box: Box): boolean {
  const { style } = box;
  return style.grid ? !style.gridLanes || lanesAreRows(style) : flexRows(box);
}

/** Whether a box comes before one in the flow of a multicol container's
 *  columns, or before one it is the first thing in. */
function comesAfterABox(box: Box): boolean {
  let at = box;
  for (let depth = 0; at.parent && depth < 64; depth += 1) {
    const { parent } = at;
    const first = parent.children.find((c) => c.el !== null && flows(c));
    if (parent.kind === 'block' && first !== at) return true;
    if (GEOMETRY.has(parent) || parent.style.columns) return false;
    at = parent;
  }
  return false;
}

/**
 * Hand the breaks forced or avoided before the items that start a row to the
 * row: to the first unit of each of them, so that they go together, whichever
 * of them asked. Whether a break after the row is avoided.
 */
function rowRules(
  row: { box: Box; units: Unit[] }[],
  startOf: (item: { box: Box }) => number,
  shunned: boolean,
  /** Whether a row of the box came before this one. */
  later: boolean,
): boolean {
  // a break between two boxes, the first of them empty: a row before, or the
  // box before the one whose first row this is
  const parted = later || comesAfterABox(row[0].box.parent!);
  const starts = new Map<number, { box: Box; units: Unit[] }[]>();
  // a flex box's line is one row, wherever its alignment sets each item, and
  // the items of a grid's rows that lie over one another start each its own
  const line = flexRows(row[0].box.parent!);
  for (const item of row) {
    const at = line ? 0 : Math.round(startOf(item) * 8);
    const list = starts.get(at);
    if (list) list.push(item);
    else starts.set(at, [item]);
  }
  let avoided = shunned;
  for (const at of [...starts.keys()].sort((a, b) => a - b)) {
    const items = starts.get(at)!;
    let forced = Infinity;
    for (const { box, units } of items) {
      avoided ||=
        avoids(box.style.passive['break-before']) ||
        startsWithBreak(box, avoids);
      forced = Math.min(forced, units[0].forced ?? Infinity);
    }
    for (const { units } of items) {
      units[0].avoid = avoided || undefined;
      if (!Number.isFinite(forced)) continue;
      units[0].forced = forced;
      units[0].parted = parted || undefined;
    }
    avoided = false;
  }
  return row.some(
    ({ box }) =>
      avoids(box.style.passive['break-after']) || endsWithBreak(box, avoids),
  );
}

/**
 * The rows of a box whose items stand side by side, each item a lane of
 * the units it made: items whose extents overlap down the strip are one
 * row. A row of one item is none: its units go as any do.
 */
function laneSets(
  made: [Box, number][],
  into: Gathered,
  /** Whether the lanes are a column flex box's lines, each the items one
   *  under another across from the same place. */
  lines = false,
  /** Where each item of a grid starts and ends its area, which its row
   *  does, whatever it overflows it by (`gridAreaSpans`). */
  areas: Map<Box, [number, number]> | null = null,
): void {
  const items: { box: Box; units: Unit[] }[] = [];
  for (let i = 0; i < made.length; i += 1) {
    const [box, from] = made[i];
    const to = i + 1 < made.length ? made[i + 1][1] : into.units.length;
    if (!flows(box) || to <= from) continue;
    // the rules of a grid's item or a wrapped flex box's are its row's
    // (`rowRules`). A table row's cells' have the rows go as their units do,
    // where `fill` weighs those rules, and so do column lanes' — but for a
    // break only avoided there, which a lane weighs itself (`laneFill`; WPT's
    // css-break/grid/grid-lanes/column-early-breaks-001)
    const around = box.parent?.style;
    const ruled = !lines && !!box.parent && ruledByRow(box.parent);
    const lanesOwn = lines || (!!around?.gridLanes && !lanesAreRows(around));
    for (const side of ['break-before', 'break-after'] as const) {
      const v = box.style.passive[side];
      if (lines || ruled) continue;
      if (v !== undefined && v !== 'auto' && !(lanesOwn && avoids(v))) return;
    }
    // and so does one whose content starts with a forced break, which is
    // the row's to take (CSS Fragmentation 3, 3.1: a forced break at an
    // item's start goes out to the row; WPT's css-break/table/
    // break-before-table-cell-child). One later in it is its lane's own
    if (!lines && !ruled && startsWithForcedBreak(box)) return;
    items.push({ box, units: into.units.slice(from, to) });
  }
  if (lines) {
    const byLine = new Map<number, { box: Box; units: Unit[] }[]>();
    for (const item of items) {
      const at = Math.round(item.box.x);
      const line = byLine.get(at);
      if (line) line.push(item);
      else byLine.set(at, [item]);
    }
    if (byLine.size < 2) return;
    let top = Infinity;
    let end = -Infinity;
    const lanes: Unit[][] = [];
    const held = new Map<Unit, Box>();
    for (const line of byLine.values()) {
      const units: Unit[] = [];
      for (const [i, item] of line.entries()) {
        LANE_BOXES.add(item.box);
        const before = line[i - 1]?.box;
        if (before && Number.isFinite(laneHeld(before))) {
          const first = item.units.reduce((a, b) => (b.top < a.top ? b : a));
          held.set(first, before);
        }
        if (i > 0)
          item.units.reduce((a, b) => (b.top < a.top ? b : a)).after = true;
        for (const unit of item.units) {
          units.push(unit);
          top = Math.min(top, unit.top);
          end = Math.max(end, unit.bottom);
        }
      }
      lanes.push(units);
    }
    (into.sets ??= []).push({
      top,
      bottom: end,
      lanes,
      stretched: lanes.map(() => false),
      lines: true,
      flex: !!made[0][0].parent && flexColumns(made[0][0].parent),
      forces: lanes.some((lane) =>
        lane.some((unit, k) => k > 0 && unit.forced !== undefined),
      ),
      held: held.size ? held : undefined,
    });
    return;
  }
  // a grid's item starts its row where its area does, wherever a negative
  // margin draws it up to
  const startOf = ({ box }: { box: Box }): number =>
    Math.max(box.y, areas?.get(box)?.[0] ?? -Infinity);
  items.sort((a, b) => startOf(a) - startOf(b));
  let row: { box: Box; units: Unit[] }[] = [];
  let bottom = -Infinity;
  /** Whether a break after the row before is avoided. */
  let shunned = false;
  /** Whether a row came before it. */
  let later = false;
  const close = (): void => {
    if (row.length && row[0].box.parent && ruledByRow(row[0].box.parent)) {
      shunned = rowRules(row, startOf, shunned, later);
      later = true;
    }
    if (row.length > 1) {
      for (const item of row) LANE_BOXES.add(item.box);
      let top = Infinity;
      let end = -Infinity;
      for (const item of row) {
        for (const unit of item.units) {
          top = Math.min(top, unit.top);
          end = Math.max(end, unit.bottom);
        }
      }
      const lanes: Unit[][] = [];
      const stretched: boolean[] = [];
      // a grid's row is its track, which no margin grows once it is broken
      const { parent } = row[0].box;
      const margins =
        parent && flexRows(parent)
          ? row.map((item) => Math.max(0, item.box.marginBottom))
          : undefined;
      const foot =
        parent &&
        flexRows(parent) &&
        parent.style.flexWrap === 'nowrap' &&
        heightOwn(parent)
          ? parent.contentY + parent.contentHeight
          : undefined;
      for (const item of row) {
        // a table's cell is as tall as its rows, whatever its own height
        const tall =
          item.box.kind === 'table-cell' ||
          (item.box.style.height === AUTO && !item.box.style.heightSize);
        if (!rowSubgrid(item.box)) {
          lanes.push(item.units);
          stretched.push(tall);
          continue;
        }
        // a subgrid's items are in this grid's rows (CSS Grid 2, 9), so
        // the rows it holds are lanes of this one, each item broken on its
        // own account; set one after another in its lane, an item beside
        // another went on in the column the other ended in (WPT's
        // css-gaps/grid/subgrid/fragmentation/subgrid-gap-decorations-
        // fragmentation-007)
        const mine = new Set(item.units);
        const taken = new Set<Unit>();
        into.sets = (into.sets ?? []).filter((set) => {
          if (!set.lanes.every((lane) => lane.every((u) => mine.has(u)))) {
            return true;
          }
          set.lanes.forEach((lane, n) => {
            lanes.push(lane);
            stretched.push(set.stretched[n]);
            for (const u of lane) taken.add(u);
          });
          return false;
        });
        const rest = item.units.filter((u) => !taken.has(u));
        if (rest.length) {
          lanes.push(rest);
          stretched.push(tall);
        }
      }
      // a flex line taller than anything in it, by the box's own height, is
      // stretched to no item: each is as tall as it says, and what is under
      // their content is cut with them (WPT's css-gaps/flex/fragmentation/
      // flex-gap-decorations-fragmentation-021)
      if (margins && contentEnd(lanes, stretched) < end - EPS) {
        stretched.fill(false);
      }
      // and the items with nothing in them, beside one that makes the row as
      // tall as it is: each ends where the row does
      const hollow = row.map(({ box, units }) => {
        const unit = units.length === 1 ? into.boxes.get(box) : undefined;
        return !!unit?.sliced && unit === units[0];
      });
      const empty =
        lanes.length === row.length &&
        hollow.includes(true) &&
        contentEnd(
          lanes.filter((_, n) => !hollow[n]),
          stretched.filter((_, n) => !hollow[n]),
        ) >=
          end - EPS
          ? new Set(lanes.filter((_, n) => hollow[n]).map(([unit]) => unit))
          : undefined;
      // a break forced inside one breaks the row, though all of it fits
      // (WPT's css-break/grid/grid-item-fragmentation-040)
      const breaks = lanes.some((lane) =>
        lane.some(
          (unit, k) =>
            unit.forced !== undefined && (k > 0 || unit.top > top + EPS),
        ),
      );
      (into.sets ??= []).push({
        top,
        bottom: end,
        lanes,
        stretched,
        forces: breaks,
        margins,
        foot,
        empty,
        tall:
          lanes.length === row.length && margins
            ? row.map((item) => {
                // — but not one no break may fall in, which hangs out whole
                const h = whole(item.box) ? Infinity : laneHeld(item.box);
                return item.box.y + h;
              })
            : undefined,
        gaps: parent ? rowGaps(parent) : undefined,
        around: parent ? gapsAround(parent) : undefined,
        rows:
          parent && lanes.length === row.length
            ? rowsAmong(
                parent,
                row.map((item) => item.box),
              )
            : undefined,
        subgrid: row.some((item) => rowSubgrid(item.box)),
      });
    }
    row = [];
  };
  // the items of a flex box's line are one row, however far apart their
  // alignment sets them: all of them where it does not wrap, and where it
  // does those whose margin boxes are beside one another
  const holder = items[0]?.box.parent;
  const inLines = !!holder && flexRows(holder);
  const oneLine = inLines && holder.style.flexWrap === 'nowrap';
  for (const item of items) {
    if (row.length && !oneLine && startOf(item) >= bottom - EPS) close();
    row.push(item);
    const end =
      item.box.y +
      item.box.height +
      (inLines ? Math.max(0, item.box.marginBottom) : 0);
    bottom = Math.max(bottom, Math.min(end, areas?.get(item.box)?.[1] ?? end));
  }
  close();
}

/** How far down the strip what lanes hold goes, less the room a stretched
 *  one has under it. */
function contentEnd(lanes: Unit[][], stretched: boolean[]): number {
  let end = -Infinity;
  for (const [i, lane] of lanes.entries()) {
    let room: Unit | null = null;
    for (const unit of lane) {
      if (!room || unit.top > room.top) room = unit;
    }
    for (const unit of lane) {
      if (stretched[i] && unit === room && unit.room) continue;
      end = Math.max(end, unit.bottom);
    }
  }
  return end;
}

/**
 * The blocks of a flow that overlap down the strip: one a negative margin
 * draws up over the block before it, or one that comes after a block of a
 * height of its own, over what that block holds past it. Nothing about a
 * break holds two such together. The flow goes on in the column the block
 * before ends in, however far up it the margin takes the next (CSS
 * Fragmentation 3, 4.1: a break goes between siblings in the document's
 * order), and what overflows a block is broken on its own account beside it
 * (3, "parallel fragmentation flows"; WPT's css-break/block-in-inline-000 and
 * overflowed-block-with-no-room-after-000). So they are a set of lanes as the
 * items of a row are (`Parallel`): the flow, and what overflows its first
 * block. What only the strip says is one group without this, which goes to a
 * column whole.
 */
function flowSets(children: [Box, number][], into: Gathered): void {
  const all = into.units;
  const items: { box: Box; units: Unit[]; top: number; reach: number }[] = [];
  for (let i = 0; i < children.length; i += 1) {
    const [box, from] = children[i];
    const to = i + 1 < children.length ? children[i + 1][1] : all.length;
    if (!flows(box) || to <= from) {
      // a float's own units belong to no block of the flow
      if (to > from) items.push({ box, units: [], top: NaN, reach: NaN });
      continue;
    }
    const units = all.slice(from, to);
    let top = box.y;
    let reach = box.y + box.height;
    for (const unit of units) {
      if (unit.float) continue;
      // no block is over another by the half leading a trim took off a line
      // (WPT's css-inline/text-box-trim/text-box-trim-multicol-006)
      const [over, under] = unit.trimmed ?? [0, 0];
      top = Math.min(top, unit.top + over);
      reach = Math.max(reach, unit.bottom - under);
    }
    items.push({ box, units, top, reach });
  }
  for (let i = 0; i + 1 < items.length; i += 1) {
    const lead = items[i];
    let reach = lead.reach;
    let end = i;
    while (end + 1 < items.length && items[end + 1].top < reach - EPS) {
      end += 1;
      reach = Math.max(reach, items[end].reach);
    }
    if (end === i) continue;
    const run = items.slice(i, end + 1);
    i = end;
    const set = flowSet(run, into);
    if (!set) continue;
    for (const item of run) LANE_BOXES.add(item.box);
    (into.sets ??= []).push(set);
  }
}

/** The lanes of blocks that overlap in their flow, or null where they hold
 *  what a lane does not place: a float beside the flow, or a row of boxes
 *  side by side, which is lanes already, or a height of its own under a
 *  block's content, whose breaks the flow after it owes (`Room`). */
function flowSet(
  run: { box: Box; units: Unit[]; reach: number }[],
  into: Gathered,
): Parallel | null {
  const [lead, ...rest] = run;
  const taken = new Set<Unit>();
  for (const item of run) for (const unit of item.units) taken.add(unit);
  if (
    into.sets?.some((set) => set.lanes.some((l) => l.some((u) => taken.has(u))))
  ) {
    return null;
  }
  const flow: Unit[] = [];
  for (const item of rest) {
    for (const unit of item.units) {
      if (unit.float || into.rooms?.has(unit)) return null;
      flow.push(unit);
    }
    // a block after the first that holds more than it is tall
    if (item !== rest[rest.length - 1] && overrun(item)) return null;
  }
  const { box } = lead;
  const lanes: Unit[][] = [];
  const after = flow.length;
  if (overrun(lead)) {
    if (!holdsOne(box)) return null;
    // the block itself, which the flow goes past however what it holds is
    // broken: as a box with nothing in it is, by its height — but as far as
    // what cannot break first in it goes, which it is as tall in its column
    // as (WPT's css-break/tall-line-in-short-fragmentainer-002)
    const end = box.y + box.height;
    const first = lead.units.reduce((a, b) => (b.top < a.top ? b : a));
    const solid =
      !first.sliced && first.top <= box.contentY + EPS
        ? Math.min(end, first.bottom)
        : box.y;
    for (const [from, to, sliced] of [
      [solid, end, true],
      [box.y, solid, false],
    ] as const) {
      if (to - from <= EPS) continue;
      flow.unshift(
        made({
          top: from,
          bottom: to,
          block: null,
          sliced,
          size: 0,
          end: 0,
          group: NO_GROUP,
        }),
      );
    }
    lanes.push(lead.units);
  } else {
    if (lead.units.some((u) => u.float || into.rooms?.has(u))) return null;
    flow.unshift(...lead.units);
  }
  const own = flow.length - after;
  lanes.push(flow);
  let top = Infinity;
  let bottom = -Infinity;
  let forced = false;
  for (const lane of lanes) {
    for (const [i, unit] of lane.entries()) {
      top = Math.min(top, unit.top);
      bottom = Math.max(bottom, unit.bottom);
      if (i > 0 && unit.forced !== undefined) forced = true;
    }
  }
  return {
    top,
    bottom,
    lanes,
    stretched: lanes.map(() => false),
    flow: lanes.length - 1,
    lead: lanes.length > 1 ? new Set(flow.slice(0, own)) : undefined,
    forces: forced,
  };
}

/** Whether what a block holds runs on past its bottom. */
function overrun(item: { box: Box; reach: number }): boolean {
  return item.reach > item.box.y + item.box.height + EPS;
}

/** Whether a block is one its content overflows for a height of its own, or
 *  blocks around such a one and nothing else: its height is all it takes of
 *  the flow. */
function holdsOne(box: Box): boolean {
  let at = box;
  for (let depth = 0; depth < 64; depth += 1) {
    if (constrained(at)) return true;
    const held = at.children.filter(flows);
    if (held.length !== 1) return false;
    at = held[0];
  }
  return false;
}

/** Whether what a box holds makes no unit of its own to say a forced break
 *  at its start or its end, which the box has to: a multicol container, and
 *  a box `break-inside: avoid` keeps whole. */
function keeps(box: Box): boolean {
  return !!box.style.columns || box.style.breakInside === 'avoid';
}

/** Whether a break is forced between two boxes a box holds, at any depth:
 *  one at its start or its end is the box's own to take on. */
function forcedWithin(box: Box, depth = 0): boolean {
  if (box.lines?.length || depth > 64) return false;
  const held = box.children.filter(flows);
  return held.some(
    (child, i) =>
      (i > 0 &&
        (forces(child.style.passive['break-before']) ||
          startsWithForcedBreak(child))) ||
      (i < held.length - 1 &&
        (forces(child.style.passive['break-after']) ||
          endsWithForcedBreak(child))) ||
      (!whole(child, false) && forcedWithin(child, depth + 1)),
  );
}

/** Whether a box's content ends with a forced break: a `break-after`
 *  that forces one on its last box in the flow, or on that box's last,
 *  and so on down (CSS Fragmentation 3, 3.1.1). */
function endsWithForcedBreak(box: Box): boolean {
  return endsWithBreak(box, forces);
}

/** Whether the `break-after` of a box's last box in the flow, or that one's
 *  last, and so on down, is one `says` takes. */
function endsWithBreak(
  box: Box,
  says: (value: string | undefined) => boolean,
): boolean {
  let at: Box | undefined = box;
  for (let depth = 0; at && depth < 64; depth += 1) {
    if (at.lines?.length || contained(at, CONTAIN_LAYOUT)) return false;
    let last: Box | undefined;
    for (let i = at.children.length - 1; i >= 0 && !last; i -= 1) {
      const c = at.children[i];
      if (flows(c) && c.kind !== 'text' && c.kind !== 'break') last = c;
    }
    if (!last) return false;
    if (says(last.style.passive['break-after'])) return true;
    at = last;
  }
  return false;
}

/** Whether a box's content starts with a forced break: a `break-before`
 *  that forces one on its first box in the flow, or on that box's first,
 *  and so on down. */
function startsWithForcedBreak(box: Box): boolean {
  return startsWithBreak(box, forces);
}

/** Whether the `break-before` of a box's first box in the flow, or that
 *  one's first, and so on down, is one `says` takes. */
function startsWithBreak(
  box: Box,
  says: (value: string | undefined) => boolean,
): boolean {
  let at: Box | undefined = box;
  for (let depth = 0; at && depth < 64; depth += 1) {
    // a line comes first, and a box with layout containment takes none on
    // (CSS Containment 2, 3.2)
    if (at.lines?.length || contained(at, CONTAIN_LAYOUT)) return false;
    const first: Box | undefined = at.children.find(
      (c) => flows(c) && c.kind !== 'text' && c.kind !== 'break',
    );
    if (!first) return false;
    if (says(first.style.passive['break-before'])) return true;
    at = first;
  }
  return false;
}

/**
 * The units of a box with nothing in it that a break may fall anywhere in,
 * and a border or a padding at its start or its end: its start edges, which
 * go whole, the room between, which is cut anywhere, and its end edges,
 * which go whole. Null for a box that is none, or has no such edge, or
 * clones its edges at a break, which gives each piece them all.
 */
function edgedSlices(
  box: Box,
  tall: boolean,
  clip: number,
  stay: number,
  into: Gathered,
): [Unit, Unit] | null {
  if (!sliceable(box, !tall) || box.isFloat) return null;
  if (box.style.boxDecorationBreak === 'clone') return null;
  const head = box.borderTop + box.padTop;
  const foot = box.borderBottom + box.padBottom;
  if (!(head > EPS || foot > EPS)) return null;
  const top = box.y;
  const bottom = box.y + box.height;
  if (head + foot > box.height + EPS) return null;
  // one a box around it ends sooner for the breaks is its overflow, cut
  // into the columns it reaches as a whole (`place`)
  if (bottom > clip + EPS) return null;
  const unit = (from: number, to: number, sliced: boolean): Unit => {
    const u: Unit = {
      top: from,
      bottom: to,
      block: null,
      sliced,
      size: 0,
      end: 0,
      group: NO_GROUP,
    };
    into.units.push(clipped(made(u), clip, stay));
    return u;
  };
  const first = head > EPS ? unit(top, top + head, false) : null;
  const middle =
    bottom - foot - (top + head) > EPS
      ? unit(top + head, bottom - foot, true)
      : null;
  const last = foot > EPS ? unit(bottom - foot, bottom, false) : null;
  return [(first ?? middle ?? last)!, (last ?? middle ?? first)!];
}

/** The boxes the room under whose content starts with their last child's
 *  bottom margin, by where that margin starts and ends down the strip: no break
 *  carries that margin on into the next column (`gather`). */
const MARGIN_TAILS = new WeakMap<Box, { from: number; to: number }>();

/** Where the bottom margin of a box's last child in the flow ends down the
 *  strip, where that child ends at `under`, what the box's content ends at
 *  as gathered: `under` where there is none. */
function marginTail(box: Box, under: number): number {
  // — not a box of a height of its own, whose room under its content is
  // its height's, a margin in it or not, and goes on to the next column
  // (WPT's css-multicol/multicol-fill-auto-block-children-001)
  if (box.lines?.length || box.style.height !== AUTO || box.style.heightSize)
    return under;
  let last: Box | null = null;
  for (const child of box.children) if (flows(child)) last = child;
  if (!last || last.marginBottom <= EPS) return under;
  const end = last.y + last.height;
  if (Math.abs(end - under) > EPS) return under;
  return Math.min(end + last.marginBottom, box.contentY + box.contentHeight);
}

/** How much taller a box's content box is than what it holds needs, its
 *  last child's bottom margin among that: room no break leaves, and what a
 *  break may take of (`Room`). None for a box as tall as its content. */
function spareOf(box: Box, from: number): number {
  let need = from;
  const lines = box.lines;
  if (lines?.length) {
    const last = lines[lines.length - 1];
    need = Math.max(need, last.y + last.height);
  } else {
    for (const child of box.children) {
      if (!flows(child)) continue;
      need = Math.max(
        need,
        child.y + child.height + Math.max(0, child.marginBottom),
      );
    }
  }
  return box.contentY + box.contentHeight - need;
}

/** Whether a box is a flex container whose items stand one under another:
 *  a column, and not a grid, which has the same kind. */
function columnFlex(box: Box): boolean {
  const style = box.style;
  return (
    box.kind === 'flex' &&
    (style.display === 'flex' || style.display === 'inline-flex') &&
    (style.flexDirection === 'column' ||
      style.flexDirection === 'column-reverse')
  );
}

/** Whether a flex container or a grid is as tall as its content makes it:
 *  no height of its own, and none at least. */
function sizedByItems(box: Box): boolean {
  const style = box.style;
  return (
    box.kind === 'flex' &&
    style.height === AUTO &&
    style.minHeight === AUTO &&
    !style.heightKeyword &&
    !style.heightSize
  );
}

/** The units in groups, down the strip: each group what a break may come
 *  before. Units that overlap are one group, which no break divides. */
/** Note a unit's own extent, as it is made. */
function made(unit: Unit): Unit {
  unit.size = unit.bottom - unit.top;
  unit.end = unit.bottom;
  return unit;
}

function groupsOf(units: Unit[], sets?: Parallel[]): Group[] {
  const all = units;
  // the units of a row of boxes side by side stand for it as one, which is
  // set a lane at a time (`fill`)
  let stand: Map<Unit, Parallel> | null = null;
  if (sets?.length) {
    const members = new Set<Unit>();
    stand = new Map();
    const kept: Unit[] = [];
    for (const set of sets) {
      for (const lane of set.lanes) for (const unit of lane) members.add(unit);
      const first = set.lanes.flat().reduce((a, b) => (b.top < a.top ? b : a));
      // a forced break before any lane's first unit at the row's top is
      // the row's: an item `break-inside: avoid` too tall to keep whole
      // starts a column, and so does the row it is in, whose other lanes
      // go with it (WPT's css-break/grid/grid-lanes/row-breaks-015)
      let forced = first.forced;
      let { parted } = first;
      for (const lane of set.lanes) {
        for (const unit of lane) {
          if (unit.forced === undefined || unit.top > set.top + EPS) continue;
          forced = Math.min(forced ?? Infinity, unit.forced);
          parted ||= unit.parted;
        }
      }
      const unit: Unit = {
        top: set.top,
        bottom: set.bottom,
        block: null,
        sliced: false,
        size: set.bottom - set.top,
        end: set.bottom,
        group: NO_GROUP,
        forced,
        parted,
        avoid: first.avoid,
      };
      stand.set(unit, set);
      kept.push(unit);
    }
    for (const unit of units) if (!members.has(unit)) kept.push(unit);
    units = kept;
  }
  // in the order of their tops, which is the document's but for a float
  const sorted = units.slice().sort((a, b) => a.top - b.top);
  const groups: Group[] = [];
  const fresh = (unit: Unit, top: number, bottom: number): Group => ({
    top,
    bottom,
    block: unit.block,
    sliced: unit.sliced,
    empty: bottom - top <= EPS,
    end: Math.min(unit.end, bottom),
    column: 0,
    last: 0,
    forced:
      unit.forced !== undefined && top <= unit.top + EPS
        ? unit.forced
        : undefined,
    avoid: unit.avoid === true && top <= unit.top + EPS,
    parted: unit.parted === true && top <= unit.top + EPS,
    pinned: top <= unit.top + EPS ? unit.pinned : undefined,
  });
  // what no break may fall inside: what overlaps goes together
  let group: Group | null = null;
  const sliced: Unit[] = [];
  for (const unit of sorted) {
    if (unit.sliced) {
      sliced.push(unit);
      continue;
    }
    if (group && unit.top < group.bottom - EPS) {
      group.bottom = Math.max(group.bottom, unit.bottom);
      group.block = null;
      group.sliced = false;
      // more than the first content of the box it was pinned by
      group.pinned = undefined;
      group.empty &&= unit.size <= EPS;
      group.end = Math.max(group.end, unit.end);
      if (unit.forced !== undefined && unit.top <= group.top + EPS) {
        group.forced = Math.min(group.forced ?? Infinity, unit.forced);
        group.parted ||= unit.parted;
      }
      if (unit.avoid && unit.top <= group.top + EPS) group.avoid = true;
    } else {
      group = fresh(unit, unit.top, unit.bottom);
      group.empty = unit.size <= EPS;
      group.end = unit.end;
      groups.push(group);
    }
    unit.group = group;
    const set = stand?.get(unit);
    if (set) {
      // the first set a group stands for; one that overlaps it goes with
      // it, as it would unlaned
      if (!group.parallel) group.parallel = set;
      for (const lane of set.lanes) for (const u of lane) u.group = group;
    }
  }
  if (!sliced.length) return endBelow(all, groups);
  // and what a break may fall anywhere in, in what of the strip the rest
  // leaves: beside an item of a flex row it is cut where the item is not,
  // as the items of a row are each broken on their own account (CSS
  // Flexbox 1, 10). Where two overlap, the first in the strip stands for
  // both.
  const solid = groups.slice();
  let k = 0;
  let covered = -Infinity;
  for (const unit of sliced) {
    const pieces: Group[] = [];
    let at = Math.max(unit.top, covered);
    while (k < solid.length && solid[k].bottom <= at + EPS) k += 1;
    // a box of no height is a group of its own, where nothing covers it
    if (unit.bottom - unit.top <= EPS && at <= unit.top + EPS) {
      pieces.push(fresh(unit, unit.top, unit.bottom));
    }
    for (let j = k; at < unit.bottom - EPS; j += 1) {
      const next = solid[j];
      if (!next || next.top >= unit.bottom - EPS) {
        pieces.push(fresh(unit, at, unit.bottom));
        at = unit.bottom;
        break;
      }
      if (next.top > at + EPS) pieces.push(fresh(unit, at, next.top));
      at = Math.max(at, next.bottom);
    }
    covered = Math.max(covered, unit.bottom);
    groups.push(...pieces);
    // where it starts and ends: in the first and last piece of its own, or
    // in what it is beside
    unit.group =
      pieces[0] && pieces[0].top <= unit.top + EPS
        ? pieces[0]
        : groupAt(groups, unit.top, false);
    // a forced break before one that something beside it stands for is
    // a forced break before what stands for it
    if (unit.forced !== undefined && unit.group.top >= unit.top - EPS) {
      unit.group.forced = Math.min(unit.group.forced ?? Infinity, unit.forced);
      unit.group.parted ||= unit.parted;
    }
    if (unit.avoid && unit.group.top >= unit.top - EPS) unit.group.avoid = true;
    unit.ends = pieces[pieces.length - 1] ?? groupAt(groups, unit.bottom, true);
  }
  // what has no height before what starts where it is, as it was gathered
  groups.sort((a, b) => a.top - b.top || a.bottom - b.bottom);
  // and what overflows a box that ends it sooner for the breaks ends where
  // it reaches, among all the groups: it makes no break, and is cut into
  // the columns that reach it, as a browser carries an item's overflow on
  // into the next column (WPT's css-break/flexbox/*-fragmentation-002).
  // Asked while the groups beside it were still being made, it found only
  // those before it, and stayed in its first column, past its foot
  return endBelow(all, groups);
}

function endBelow(units: Unit[], groups: Group[]): Group[] {
  for (const unit of units) {
    if (unit.below !== undefined && !unit.area) {
      unit.ends = groupAt(groups, unit.below, true);
    }
  }
  return groups;
}

/** The group a point down the strip is in, for where a unit starts or
 *  ends that something beside it covers: at the edge between two, the one
 *  after it for a start and the one before for an end. */
function groupAt(groups: Group[], y: number, end: boolean): Group {
  let best: Group | null = null;
  for (const group of groups) {
    const inside = end
      ? group.top < y - EPS && y <= group.bottom + EPS
      : group.top <= y + EPS && y < group.bottom - EPS;
    if (inside && (!best || group.top > best.top)) best = group;
  }
  if (best) return best;
  // past every group, or before it: the nearest
  for (const group of groups) {
    if (group.top <= y + EPS && (!best || group.top >= best.top)) best = group;
  }
  return best ?? groups[0] ?? NO_GROUP;
}

interface Filled {
  /** The group each column starts with, where the column starts down the
   *  strip, and whether it starts inside that group, which the column
   *  before cut. */
  starts: number[];
  tops: number[];
  cut: boolean[];
  /** The least any break missed fitting what came after it by. */
  shortage: number;
  /** Whether a break was made where one is avoided, with none other to
   *  make. */
  shunned?: boolean;
  /** Whether something stands in a column it is taller than. */
  over: boolean;
  /** How far down each column its content starts, for the start edges of
   *  the boxes the break before it fell inside that clone them. */
  lifts: number[];
  /** How far up each column its content starts, for what `text-box-trim`
   *  takes off the line at its top (`Clones.trimStart`). */
  trims: number[];
  /** Where each break falls, for the boxes it clones the edges of. */
  ats: number[];
  /** The boxes whose room a break inside them took some of (`Room`). */
  taken: Taken[];
  /** Where each unit of a row of boxes side by side was set, where a
   *  break fell inside the row (`Parallel`). */
  lanes: Map<Unit, LanePlace>;
  /** How far down the strip what cannot break hangs out of each column
   *  it stands first in. */
  hang: number[];
}

/**
 * The edges a break clones (CSS Fragmentation 3, 5.4): the start and end
 * edges of every box with `box-decoration-break: clone` a break falls
 * inside, which the column before it ends with and the one after starts
 * with. Asked of the break before a group, or inside it.
 */
interface Clones {
  /** `y` is where a break inside the group falls, down the strip: a box
   *  that ends there is not broken by it. */
  start(at: number, inside: boolean, y: number): number;
  end(at: number, inside: boolean, y: number): number;
  /** What `text-box-trim` takes off the top of a column that starts with
   *  group `at`, and off the foot of one that ends with group `i`
   *  (`trimmedColumns`): a line's half leading, which the column has the
   *  room of. */
  trimStart?(at: number): number;
  trimEnd?(i: number): number;
}

/** The most columns content is set in: past it, the rest stays in the
 *  last. A column a fraction of a pixel tall would make one for every such
 *  fraction of a box that can be cut anywhere. */
const MOST_COLUMNS = 5000;

/**
 * The groups set in columns of a height: each column filled until the next
 * group does not fit, and broken there — or before there, where that would
 * leave fewer lines of a block than `orphans` at the foot of the column, or
 * fewer than `widows` at the head of the next: `orphans` first, and then as
 * many of `widows` as that leaves, which is how Blink weighs the two (a
 * block of four lines with `widows: 3` breaks two and two; CSS says only
 * that both are to be honoured, 4.3). What stands
 * first in a column stays there however tall, and the first `orphans` lines
 * of a block with it. A box that can be cut anywhere is cut at the foot of
 * the column, and goes on at the head of the next.
 */
function fill(
  groups: Group[],
  top: number,
  height: number,
  /** Whether the columns can be no taller: the container's own height, or
   *  its `max-height`, is what they are. */
  fixed: boolean,
  clones: Clones | null = null,
  /** How tall each column is, where they are not all `height` tall: the
   *  rows of columns `column-wrap` makes (`RowGrid`). */
  heightOf?: (column: number) => number,
  /** How many columns to leave empty before what stands first in a
   *  column and does not fit there, where a later one would hold more:
   *  the rest of a row cut short where the columns about the container
   *  end, for the taller row in the next of them (WPT's
   *  multicol-nested-013). */
  jumpFrom?: (column: number, need: number, soft?: boolean) => number,
): Filled {
  if (heightOf) height = heightOf(0);
  const starts = [0];
  const tops = [top];
  const cut = [false];
  const lifts = [0];
  /** What a column ending before a group, or inside it, keeps at its foot
   *  for the end edges it clones. */
  const drop = (at: number, inside: boolean, y = 0): number =>
    clones && at < groups.length ? clones.end(at, inside, y) : 0;
  /** What a column ending with a group takes off its foot, for the
   *  `text-box-trim` of the line it is. */
  const trimEnd = (i: number): number =>
    clones?.trimEnd && i >= 0 ? clones.trimEnd(i) : 0;
  const trimStart = (at: number): number =>
    clones?.trimStart && at < groups.length ? clones.trimStart(at) : 0;
  const trims = [trimStart(0)];
  let shortage = Infinity;
  let broke = false;
  let over = false;
  let head = 0;
  let columnTop = top + trims[0];
  /** Whether the group at the column's head is one the column before
   *  cut: it goes on from the column's top. */
  let goesOn = false;
  let i = 0;
  const missed = (index: number): void => {
    const by =
      groups[index].bottom +
      drop(index + 1, false) -
      trimEnd(index) -
      columnTop -
      height;
    if (by > EPS && by < shortage) shortage = by;
  };
  /** Whether nothing with a height has been set in the column before a
   *  group: the top edges of the boxes it starts, at most — or, `blank`,
   *  not even those. */
  const bare = (index: number, blank: boolean): boolean => {
    for (let k = head; k < index; k += 1) {
      const before = groups[k];
      if (blank ? before.bottom - before.top > EPS : !before.empty) {
        return false;
      }
    }
    return !goesOn;
  };
  /** Where each break inside a group falls for the boxes it clones the
   *  edges of: the column's foot, before the end edges came off it. */
  const ats = [top];
  /** What each break left at the foot of its column, and how far up what
   *  follows a box was moved for it (`Room`). */
  const slacks: {
    y: number;
    slack: number;
    foot: number;
    dropped: number;
  }[] = [];
  const shifts: { y: number; shift: number }[] = [];
  const taken: Taken[] = [];
  const lanes = new Map<Unit, LanePlace>();
  const hang: number[] = [];
  /** The last column what overflows a block beside the flow goes on in,
   *  which the flow may end before. */
  let beside = 0;
  const roomed = new Set<number>();
  /** Whether the flow is at its column's start before a group, whatever the
   *  column holds: the box before it, of a height of its own, ends at the
   *  column's top, and what it holds there overflows it (WPT's css-break/
   *  flexbox/single-line-column-flex-fragmentation-038). The room a flex
   *  container leaves between the two is the margin of the one after. */
  const flush = (index: number): boolean => {
    for (let k = index; k > head; k -= 1) {
      const { rooms } = groups[k];
      if (
        rooms?.some((r) => r.spare === Infinity && r.bottom - columnTop <= EPS)
      ) {
        return true;
      }
      const before = groups[k - 1];
      if (!before.sliced || before.block?.kind !== 'flex') return false;
    }
    return false;
  };
  /** Where to break, for a break before a group: before it, or, where a
   *  break there is avoided (`break-before` or `break-after: avoid`), at
   *  the last break before it in the column that is not, past something
   *  with a height — and before it after all where there is none (CSS
   *  Fragmentation 3, 4.4: the avoid rules are the first to give way). */
  const shunned = (at: number): number => {
    for (let j = at; j > head; j -= 1) {
      if (!groups[j].avoid) return j === at || !bare(j, true) ? j : at;
    }
    return at;
  };
  const next = (at: number, from: number, inside: boolean, y = from): void => {
    if (!inside) {
      if (groups[at].avoid && from !== groups[at].forced) broke = true;
      const foot = columnTop + height;
      // what of the strip is between what the column holds, or its foot, and
      // the break: a margin or a gap the break drops
      const under = at > head ? Math.max(foot, groups[at - 1].bottom) : foot;
      slacks.push({
        y: from,
        slack: Math.max(0, foot - from),
        foot: under,
        dropped: Math.max(0, from - under),
      });
    }
    const lift = clones ? clones.start(at, inside, y) : 0;
    const trim = inside ? 0 : trimStart(at);
    ats.push(y);
    starts.push(at);
    tops.push(from);
    cut.push(inside);
    lifts.push(lift);
    trims.push(trim);
    head = at;
    columnTop = from - lift + trim;
    goesOn = inside;
    i = at;
    if (heightOf) height = heightOf(starts.length - 1);
  };
  /** How tall column `c` is, this one or one to come. */
  const tall = (c: number): number => (heightOf ? heightOf(c) : height);
  /**
   * A row of boxes side by side that does not fit in what is left of the
   * column, set a lane at a time: each lane goes on in the next column
   * from before the first of its units that does not fit, as if nothing
   * were beside it, and the row ends in the column the last lane ends in,
   * as far down it as that lane reaches there. What follows the row goes
   * on from there. False where no lane breaks, which leaves the row to go
   * as a whole.
   */
  const laneFill = (row: number, set: Parallel): boolean => {
    const k = starts.length - 1;
    // what of the column comes before the row, which a lane's first unit
    // that does not fit goes on to the next column after
    const before = !bare(row, true);
    const placed: Map<Unit, LanePlace>[] = [];
    let end = k;
    let reach = 0;
    const ends: { column: number; top: number; bottom: number }[] = [];
    let short = Infinity;
    let hung = false;
    interface Origin {
      k: number;
      columnTop: number;
      start: number;
      before: boolean;
      /** Whether `orphans` and `widows` give way at its start, where a break
       *  before it is avoided. */
      loose?: boolean;
    }
    const origin: Origin = { k, columnTop, start: set.top, before };
    /** One lane set from the row's column on, breaking before each unit in
     *  `force` as well as where its units do not fit: what it set, where it
     *  ends, and a line `orphans` or `widows` would have it break before
     *  instead — or null where its first unit takes the row on whole. */
    const simulate = (
      lane: Unit[],
      index: number,
      force: Set<Unit>,
      /** Where it starts: a column, where that starts down the strip, where
       *  the lane's row does, and whether something comes before it there. */
      { k, columnTop, start, before, loose }: Origin = origin,
    ): {
      own: Map<Unit, LanePlace>;
      column: number;
      top: number;
      bottom: number;
      instead?: Unit;
    } | null => {
      const own = new Map<Unit, LanePlace>();
      let tops = new Map<number, number>([[k, columnTop]]);
      const spared: { y: number; left: number }[] = [];
      let column = k;
      let top = columnTop;
      let has = false;
      let bottom = -Infinity;
      // what a box the row stretches holds under its content, which comes
      // last in its lane: no room the lane takes
      // — the flow's own lane in the document's order: a block a margin draws
      // up over the one before it comes after it, in the column that one
      // ends in
      const sorted =
        set.flow === index ? lane : lane.slice().sort((a, b) => a.top - b.top);
      let content = sorted.length;
      if (set.stretched[index]) {
        while (content > 0 && sorted[content - 1].room) content -= 1;
        // — and one with nothing in it holds nothing at all
        if (content === 1 && set.empty?.has(sorted[0])) content = 0;
      }
      const put = (unit: Unit, first: number): void => {
        own.set(unit, { first, last: column, tops, set, end: 0 });
        has = true;
        if (sorted.indexOf(unit) < content) {
          bottom = Math.max(bottom, unit.bottom);
        }
      };
      const on = (from: number): void => {
        spared.push({ y: from, left: top + tall(column) - from });
        column += 1;
        top = from;
        tops.set(column, top);
        has = false;
      };
      /** The unit ahead of the `n`th to break before instead: the nearest
       *  no rule keeps with the one before it, where that is in this column
       *  too, and else the one just ahead. */
      const instead = (n: number): Unit => {
        for (let j = n - 1; j > 0; j -= 1) {
          if (own.get(sorted[j - 1])?.last !== column) break;
          if (!sorted[j].avoid) return sorted[j];
        }
        return sorted[n - 1];
      };
      for (const [n, unit] of sorted.entries()) {
        if (column - k >= MOST_COLUMNS) return null;
        if (n >= content) {
          // room under the content is set where the content ends
          own.set(unit, { first: column, last: column, tops, set, end: 0 });
          continue;
        }
        // the item before it, of a height of its own, ends as much sooner
        // as the breaks in it left at their columns' feet (`takeRoom`)
        const sooner = set.held?.get(unit);
        if (sooner) {
          const foot = sooner.y + sooner.height;
          let left = 0;
          for (const s of spared) {
            if (s.y > sooner.y + EPS && s.y < foot - EPS) left += s.left;
          }
          left = Math.min(left, foot - top);
          if (left > EPS) {
            // what is before it in the column stays where it is
            top += left;
            tops = new Map(tops).set(column, top);
          }
        }
        // a forced break before it, where something is before it
        if (
          (unit.forced !== undefined || force.has(unit)) &&
          (has ||
            (column === k &&
              (before ||
                // — the row it is in starts below the first of the set's, or
                // a margin is above it, the first of a later line of a flex
                // box: with none, the line is at the box's start, and the
                // break is none (WPT's css-break/flexbox/multi-line-column-
                // flex-fragmentation-029 and -039)
                (n === 0 &&
                  (unit.top > start + EPS || unit.room) &&
                  (set.lines ? index > 0 && !!set.flex : !set.margins)))))
        ) {
          const at = unit.forced ?? unit.top;
          on(set.lines ? at : Math.min(at, unit.top));
        }
        if (unit.bottom - top <= tall(column) + EPS || unit.size <= EPS) {
          put(unit, column);
          continue;
        }
        // what comes after something that hangs out of its column, which
        // cannot break, starts the next (WPT's css-break/table/
        // monolithic-overflow-006)
        const over = n > 0 ? sorted[n - 1] : undefined;
        if (
          over &&
          !over.sliced &&
          own.get(over)?.last === column &&
          over.bottom - top > tall(column) + EPS &&
          unit.top >= over.bottom - EPS
        ) {
          on(over.bottom);
          if (unit.bottom - top <= tall(column) + EPS) {
            put(unit, column);
            continue;
          }
        }
        if (unit.sliced) {
          // cut at the foot of each column it reaches; where the whole row
          // starts past the foot, the next column starts where the row
          // does, and the row gap before it is dropped at the break, as a
          // whole row's is (WPT's css-gaps/grid/fragmentation/
          // grid-gap-decorations-fragmentation-009)
          if (
            column === k &&
            !has &&
            start >= top + tall(column) - EPS &&
            unit.top >= start - EPS
          ) {
            on(start);
          }
          // a break avoided before it, where it starts at the column's foot,
          // goes before the unit ahead of it in its lane (CSS Fragmentation
          // 3, 4.4; WPT's css-break/flexbox/
          // multi-line-column-flex-fragmentation-018)
          const ahead = n > 0 ? sorted[n - 1] : undefined;
          if (
            unit.avoid &&
            ahead &&
            unit.top >= top + tall(column) - EPS &&
            own.get(ahead)?.first === column &&
            !force.has(ahead) &&
            (n > 1 || column > k || before)
          ) {
            return { own, column, top, bottom, instead: instead(n) };
          }
          // and the gap before an item, and the margin under the one before
          // it, are dropped at a break that falls in them, as a grid's are
          // (CSS Box Alignment 3, 8.5; WPT's css-gaps/flex/fragmentation/
          // flex-gap-decorations-fragmentation-025)
          if (unit.after && unit.top >= top + tall(column) - EPS) on(unit.top);
          while (unit.top >= top + tall(column) - EPS) {
            const foot = top + tall(column);
            const gap = set.gaps?.find(
              ([from, to]) =>
                from <= foot + EPS && to > foot && to <= unit.top + EPS,
            );
            on(gap ? gap[1] : foot);
          }
          const first = column;
          while (unit.bottom - top > tall(column) + EPS) {
            on(top + tall(column));
          }
          put(unit, first);
          continue;
        }
        // the first of its lane, set past the foot of the row's column by
        // its alignment: what is over it there is the row's own, which goes
        // on down the columns to it
        if (n === 0 && column === k && unit.top > start + EPS) {
          while (unit.top >= top + tall(column) - EPS) on(top + tall(column));
          if (column > k && unit.bottom - top <= tall(column) + EPS) {
            put(unit, column);
            continue;
          }
          // nothing is before it in its lane, but the room it hangs under
          if (column > k) has = true;
        }
        const by = unit.bottom - top - tall(column);
        if (by > EPS && by < short) short = by;
        const pin = set.flow !== undefined ? unit.pinned : undefined;
        if (
          (!has && (column > k || !before)) ||
          // or the first of a box of a height of its own that fits (`fill`)
          (pin &&
            pin.y >= top - EPS &&
            pin.y + pin.height <= top + tall(column) + EPS)
        ) {
          // first in its column: it stays, however tall
          hung = true;
          put(unit, column);
          continue;
        }
        // nothing of a lane fits where the row starts, after something:
        // the break goes before the row, which takes it all on, as Blink
        // breaks before a row an item would leave empty
        if (column === k && n === 0) return null;
        // the lines of a block kept together at either side of a break
        // (CSS Fragmentation 3, 4.3): too few would stay, and the block
        // goes on whole; or too few would go, and more go with them, as
        // many as leave `orphans` behind
        const block = unit.block;
        if (block) {
          const run = sorted.filter((u) => u.block === block && !u.sliced);
          const kk = run.indexOf(unit);
          const count = run.length;
          const orphans = Math.min(block.style.orphans, count);
          const widows = Math.min(block.style.widows, count);
          const firstColumn = own.get(run[0])?.first;
          if (kk > 0 && kk < orphans && firstColumn === column) {
            const lead = sorted.indexOf(run[0]);
            // and where they are the lane's first, the row goes on whole
            if (lead === 0 && column === k && before && !loose) return null;
            if (lead > 0 && !force.has(run[0])) {
              return { own, column, top, bottom, instead: run[0] };
            }
          } else if (kk > 0 && count - kk < widows) {
            const j = Math.max(orphans, count - widows);
            if (j > 0 && j < kk && !force.has(run[j])) {
              return { own, column, top, bottom, instead: run[j] };
            }
          }
        }
        // a break avoided before it goes before the unit ahead of it in
        // its lane instead, where that is in this column after something
        // (CSS Fragmentation 3, 4.4)
        if (unit.avoid && n > 0) {
          const ahead = sorted[n - 1];
          const at = own.get(ahead);
          // the block a flow goes past beside what overflows it: the break
          // goes before the block, and takes all of it on (WPT's css-break/
          // break-between-avoid-011)
          if (set.lead?.has(ahead) && column === k && before) return null;
          if (
            at &&
            at.first === column &&
            !force.has(ahead) &&
            (n > 1 || column > k || before)
          ) {
            return { own, column, top, bottom, instead: instead(n) };
          }
        }
        on(unit.top);
        put(unit, column);
      }
      return { own, column, top, bottom };
    };
    const settled = (
      lane: Unit[],
      index: number,
      from?: Origin,
    ): ReturnType<typeof simulate> => {
      const force = new Set<Unit>();
      let done = simulate(lane, index, force, from);
      for (let pass = 0; done?.instead && pass < 8; pass += 1) {
        force.add(done.instead);
        done = simulate(lane, index, force, from);
      }
      return done;
    };
    if (set.rows) {
      const rowsEnd = rowsFill(
        set,
        set.rows,
        k,
        columnTop,
        before,
        tall,
        settled,
        shunned(row) === row,
      );
      if (!rowsEnd) return false;
      placed.push(...rowsEnd.placed);
      end = rowsEnd.column;
      reach = rowsEnd.offset;
      beside = Math.max(beside, rowsEnd.last);
      if (rowsEnd.last === k) return false;
    } else {
      for (const [index, lane] of set.lanes.entries()) {
        const done = settled(lane, index);
        if (!done) return false;
        placed.push(done.own);
        ends.push({ column: done.column, top: done.top, bottom: done.bottom });
        end = Math.max(end, done.column);
      }
    }
    // with a break in no lane the row goes as a whole, but where something
    // in it hangs out of the column, which ends the boxes beside it there
    if (!set.rows && end === k) {
      if (!hung) return false;
      let past = -Infinity;
      for (const [unit, { tops: at }] of placed.flatMap((p) => [...p])) {
        if (unit.sliced || unit.area) continue;
        past = Math.max(past, unit.bottom - at.get(k)! + columnTop);
      }
      // — and not a row with more under it, which goes on
      if (past < set.bottom - EPS) return false;
      hang[k] = Math.max(hang[k] ?? -Infinity, past);
    }
    if (short < shortage) shortage = short;
    if (hung) over = true;
    if (set.flow !== undefined) {
      // blocks one over another in their flow: what comes after goes on from
      // where the flow's own lane ends, whatever columns what overflows its
      // first block goes on into
      for (const own of placed) {
        for (const [unit, place] of own) {
          place.end = end;
          lanes.set(unit, place);
        }
      }
      const { column: last } = ends[set.flow];
      const { tops: at } = placed[set.flow].values().next().value!;
      for (let c = k + 1; c <= last; c += 1) {
        const from = at.get(c)!;
        next(row, from, true, from);
      }
      beside = Math.max(beside, end);
      i = row + 1;
      goesOn = false;
      return true;
    }
    for (const [index, e] of ends.entries()) {
      if (e.column !== end) continue;
      // with as much of its item's margin as the row has under it, which is
      // none where the row's end is what the lane itself holds (WPT's
      // css-break/flexbox/single-line-row-flex-fragmentation-041)
      const under = Math.min(set.margins?.[index] ?? 0, set.bottom - e.bottom);
      // and no further than an item of a height of its own goes, which what
      // a break pushed on inside it runs past
      let own = Infinity;
      const tallest = set.tall?.[index] ?? Infinity;
      if (Number.isFinite(tallest)) {
        own = tallest - columnTop;
        for (let c = k; c < end; c += 1) own -= tall(c);
        own = Math.max(0, own);
      }
      reach = Math.max(
        reach,
        Math.min(
          e.bottom - e.top + under,
          Math.max(tall(end), e.bottom - e.top),
          own,
        ),
      );
    }
    // the columns the row makes: where down the strip each starts is where
    // its lanes' parts start, but for the last, which what follows the row
    // goes on in, under the lane that reaches furthest down it
    // — or as far down as the height of the flex box itself takes it there,
    // where that is its own: what a break left at a column's foot is of that
    // height, and an item it pushed on runs past the box's end (WPT's
    // css-break/flexbox/single-line-row-flex-fragmentation-043)
    // — and past a foot where what cannot break hangs out of a column, which
    // takes the box it is in on with it, and uses up as much of its height
    // (WPT's css-gaps/flex/fragmentation/flex-gap-decorations-
    // fragmentation-014)
    const past: number[] = [];
    const hangsOf = new Map<Map<Unit, LanePlace>, number[]>();
    for (const own of placed) {
      for (const [unit, { first: c, last, tops: at }] of own) {
        if (unit.sliced || unit.area || c !== last) continue;
        if (c === end && end > k) continue;
        const by = unit.bottom - at.get(c)! - tall(c);
        if (!(by > EPS)) continue;
        past[c] = Math.max(past[c] ?? 0, by);
        const hangs = (hangsOf.get(own) ?? hangsOf.set(own, []).get(own))!;
        hangs[c] = Math.max(hangs[c] ?? -Infinity, unit.bottom);
      }
    }
    let used = columnTop;
    for (let c = k; c < end; c += 1) {
      used += tall(c) + (past[c] ?? 0);
    }
    const hangs = (c: number, from: number): void => {
      if (!past[c]) return;
      hang[c] = Math.max(hang[c] ?? -Infinity, from + tall(c) + past[c]);
    };
    hangs(k, columnTop);
    const within = reach;
    if (set.subgrid) reach = Math.max(reach, set.bottom - used);
    for (const own of placed) {
      for (const [unit, place] of own) {
        place.end = end;
        place.reach = reach;
        place.within = within;
        place.hang = hangsOf.get(own);
        lanes.set(unit, place);
      }
    }
    const held = set.foot !== undefined && set.foot > used + EPS;
    for (let c = k + 1; c <= end; c += 1) {
      let from = Infinity;
      if (c === end) from = held ? used : set.bottom - reach;
      else {
        for (const own of placed) {
          const t = own.values().next().value?.tops.get(c);
          if (t !== undefined) from = Math.min(from, t);
        }
        if (!Number.isFinite(from)) from = columnTop + tall(c - 1);
        hangs(c, from);
      }
      next(row, from, true, from);
    }
    i = row + 1;
    goesOn = false;
    return true;
  };
  /** A box's room taken: what follows it starts as much higher. */
  const takeRoom = (room: Room): void => {
    // the room a box has under its content is less by what the breaks
    // inside it left, but what a box in it was moved up by already
    let left = 0;
    for (const b of slacks) {
      if (b.y <= room.top + EPS) continue;
      if (b.y < room.bottom - EPS) left += b.slack;
      if (room.gives) {
        // as much of what the break dropped as is in the box
        const dropped = Math.min(b.y, room.bottom) - Math.max(b.foot, room.top);
        if (b.dropped > 0 && dropped > 0) left -= dropped;
      }
    }
    for (const t of shifts) {
      if (t.y > room.top + EPS && t.y <= room.from + EPS) left -= t.shift;
    }
    left -= room.grow ?? 0;
    // and starts no higher than the column does, where what the box holds
    // went on past the column the box ends in
    if (room.spare === Infinity) {
      left = Math.min(left, Math.max(0, room.bottom - columnTop));
    }
    let shift = Math.min(left, room.spare);
    if (Math.abs(shift) <= EPS || (shift < 0 && !room.gives)) return;
    // a room the breaks made longer is cut at the foot of each column it
    // reaches
    while (
      shift < 0 &&
      room.from - shift - columnTop > height + EPS &&
      room.from - columnTop < height - EPS &&
      starts.length < MOST_COLUMNS
    ) {
      const fits = height - (room.from - columnTop);
      shift += fits;
      // in its room, or after it and before what follows
      const inside = room.spare !== Infinity;
      if (inside) {
        const at = { y: room.from, slack: fits, dropped: 0 };
        slacks.push({ ...at, foot: columnTop + height });
      }
      next(i, room.from, inside);
    }
    if (shift >= -EPS && shift <= EPS) return;
    const last = tops.length - 1;
    taken.push({ box: room.box, column: last, top: tops[last] });
    tops[last] += shift;
    columnTop += shift;
    shifts.push({ y: room.from, shift });
  };
  while (i < groups.length) {
    const group = groups[i];
    if (group.rooms && !roomed.has(i)) {
      roomed.add(i);
      for (const room of group.rooms) takeRoom(room);
    }
    if (
      group.forced !== undefined &&
      i !== head &&
      !flush(i) &&
      (group.parted || !bare(i, true)) &&
      starts.length < MOST_COLUMNS
    ) {
      // a forced break: the next column, whatever room is left in this one
      next(i, group.forced, false);
      continue;
    }
    // a row that starts at the column's foot, where a break before it is
    // avoided: the break goes before what it is to be kept with (WPT's
    // css-break/flexbox/multi-line-column-flex-fragmentation-023)
    if (
      group.parallel &&
      group.avoid &&
      i !== head &&
      group.top >= columnTop + height - EPS &&
      starts.length < MOST_COLUMNS
    ) {
      // and balanced columns are taller for it: by what lets the row in
      // (WPT's css-break/flexbox/multi-line-row-flex-fragmentation-037 and
      // -038)
      missed(i);
      const at = shunned(i);
      if (at !== i && at > head) {
        next(at, groups[at].top, false);
        continue;
      }
      broke = true;
    }
    if (
      group.parallel &&
      (group.bottom - columnTop > height + EPS || group.parallel.forces) &&
      starts.length < MOST_COLUMNS &&
      laneFill(i, group.parallel)
    ) {
      continue;
    }
    if (
      group.bottom + drop(i + 1, false) - trimEnd(i) - columnTop <=
        height + EPS ||
      // nothing at all, which takes no room wherever it is
      group.bottom - group.top <= EPS ||
      starts.length >= MOST_COLUMNS
    ) {
      i += 1;
      goesOn = false;
      continue;
    }
    missed(i);
    if (group.sliced && height >= 1) {
      // what fits of it stays, and the rest goes on; none of it fits where
      // it starts at the column's foot, and then all of it goes on
      const from = goesOn ? columnTop : group.top;
      const bottom = columnTop + height;
      const foot = bottom - drop(i, true, bottom);
      // — but a pixel of it at least in each column, where the edges a
      // break clones leave no room for it, or it would go on without end
      // (WPT's css-multicol/multicol-zero-height-003)
      const end = bottom - foot;
      const start = goesOn
        ? tops[tops.length - 1]
        : from +
          (clones && end > 0
            ? clones.start(i, true, from) - clones.start(i, false, from)
            : 0);
      if (
        fixed &&
        foot - start < 1 - EPS &&
        // where it starts in the column, and not under a margin past its foot
        (goesOn || group.top < bottom - EPS) &&
        (goesOn || i === head || bare(i, true))
      ) {
        over = true;
        if (group.bottom - end - start > 1 + EPS) {
          hang[starts.length - 1] = start + 1;
          next(i, start + 1, true, start + 1 + end);
        } else {
          i += 1;
          goesOn = false;
        }
        continue;
      }
      if (foot - from > EPS) next(i, foot, true, bottom);
      else next(shunned(i), groups[shunned(i)].top, false);
      continue;
    }
    // the first piece of content of a box of a block size of its own that
    // fits in what is left of the column stays there, however far it hangs
    // out, and only what follows it goes on, as Gecko and Blink set it
    // (w3c/csswg-drafts#6056; WPT's css-break/
    // tall-content-inside-constrained-block-000)
    const pin = group.pinned;
    if (
      pin &&
      pin.y >= columnTop - EPS &&
      pin.y + pin.height <= columnTop + height + EPS
    ) {
      over = true;
      i += 1;
      goesOn = false;
      continue;
    }
    if (jumpFrom && (i === head || bare(i, true))) {
      const jump = jumpFrom(starts.length - 1, group.bottom - columnTop);
      if (jump > 0 && starts.length + jump < MOST_COLUMNS) {
        for (let k = 0; k < jump; k += 1) next(i, group.top, false);
        continue;
      }
    }
    // first in its column but for boxes of no height, and under a margin it
    // does not fit with: it goes on to the next column, the margin truncated,
    // as Blink breaks there for want of a better place (CSS Fragmentation 3,
    // 4.4 and 5.2)
    if (
      fixed &&
      !group.block &&
      // below what the column clones at its top, which a break brings again
      group.top > columnTop + lifts[lifts.length - 1] + EPS &&
      bare(i, true)
    ) {
      next(i, group.top, false);
      continue;
    }
    if (
      i === head ||
      bare(i, true) ||
      (group.end - columnTop <= height + EPS &&
        // the end edges of a box its last content ends hang out of the
        // column, where they would make a break before that content: no
        // break falls between the two, and one before them gains nothing
        // in the next column (WPT's multicol-fill-balance-008 has them
        // make the columns taller where they are balanced)
        // — where nothing with a height is before it in the column, or only
        // the edges of boxes are, before which no break may fall: what
        // comes after content goes on with its edges to the next column,
        // as Blink breaks before the last line or box rather than in the
        // box's end padding (WPT's css-break/break-at-end-container-edge-
        // 000, fieldset-005), where a box with no valid break before it
        // lets its edges go (block-in-inline-008)
        (bare(i, false) ||
          (group.end < group.bottom - EPS &&
            (i === 0 || groups[i - 1].empty || groups[i - 1].sliced))))
    ) {
      // first in its column, or after nothing that takes any room, where
      // it stays however tall; or all of it fits but the bottom edge of a
      // box it ends, and nothing with a height has been set in the column
      // to break before it: the edge hangs out (where Blink breaks before
      // the edge, as a last resort)
      over = true;
      // what cannot break and hangs out takes the boxes it is in on with
      // it: their piece in the column goes as far down as it does, as
      // Blink grows a fragment over monolithic content that overflows its
      // fragmentainer (WPT's css-break/flexbox/monolithic-overflow-003)
      if (!group.block && !group.sliced) {
        const c = starts.length - 1;
        hang[c] = Math.max(hang[c] ?? -Infinity, group.end);
      }
      i += 1;
      goesOn = false;
      continue;
    }
    let at = i;
    const block = group.block;
    if (block) {
      // the lines of its block this one is among, and which of them it is
      const run = linesAbout(groups, i);
      const k = run.indexOf(i);
      const count = run.length;
      const orphans = Math.min(block.style.orphans, count);
      const widows = Math.min(block.style.widows, count);
      const a = run[0];
      if (a >= head && k > 0 && k < orphans) {
        // at the head of a row cut short, they go to the next row, where
        // it is taller (WPT's multicol-nested-018)
        const jump =
          a === head && jumpFrom
            ? jumpFrom(
                starts.length - 1,
                groups[run[orphans - 1]].bottom - columnTop,
                true,
              )
            : 0;
        if (jump > 0 && starts.length + jump < MOST_COLUMNS) {
          for (let n = 0; n < jump; n += 1) next(a, groups[a].top, false);
          continue;
        }
        if (a === head && !fixed) {
          // at the head of the column already: they stay, and hang out,
          // for a taller column to take them in
          missed(run[orphans - 1]);
          over = true;
          i = run[orphans - 1] + 1;
          goesOn = false;
          continue;
        }
        // too few would stay: the block goes to the next column whole —
        // or, at the head of a column that can be no taller, breaks where
        // it must, with fewer
        missed(run[orphans - 1]);
        // — but where a break is avoided before the block too, and nothing
        // before it takes the break instead, `orphans` gives way rather
        // than the avoid rule, as Blink weighs the two (WPT's css-break/
        // grid/grid-item-fragmentation-035: a grid item of two lines after
        // a row that `break-before: avoid` keeps it with)
        if (a !== head && !(groups[a].avoid && shunned(a) === a)) at = a;
      } else if (k > 0 && count - k < widows) {
        // Too few would go: more go with them, as many as leave `orphans`
        // behind, which may be fewer than `widows` asks for. Of the lines
        // set from this column on, where the block goes on from a column
        // before — and there, where not even all of them are enough, it
        // breaks where it would (as Blink breaks each: seven lines, three
        // to a column, under `widows: 5` are two, three and two).
        const lo = a >= head ? 0 : run.findIndex((line) => line >= head);
        const keep = count - lo - Math.min(block.style.widows, count - lo);
        if (lo === 0 || keep > 0) {
          const stay = Math.max(orphans, keep);
          if (stay < k - lo) at = run[lo + stay];
        }
      }
    }
    at = shunned(at);
    next(at, groups[at].top, false);
  }
  // the rooms of boxes nothing in the flow follows, which what is out of
  // it and placed after them goes from
  for (const room of TRAILING_ROOMS.get(groups) ?? []) takeRoom(room);
  // the columns past the flow's last that something beside it goes on in
  while (starts.length <= beside && starts.length < MOST_COLUMNS) {
    const foot = tops[tops.length - 1] + tall(starts.length - 1);
    starts.push(groups.length);
    tops.push(foot);
    ats.push(foot);
    cut.push(false);
    lifts.push(0);
    trims.push(0);
  }
  return {
    starts,
    tops,
    cut,
    shortage,
    shunned: broke,
    over,
    lifts,
    trims,
    ats,
    taken,
    lanes,
    hang,
  };
}

/** The lines of a block that a line is among, in order: the groups about
 *  it that are lines of its block, past the room between them — and those of
 *  the paragraph it is of, where a block in an inline box broke that
 *  (`brokenParagraph`), past the blocks. */
function linesAbout(groups: Group[], i: number): number[] {
  const block = groups[i].block;
  const run = [i];
  const pieces = block && brokenParagraph(block);
  if (pieces) {
    let at = block;
    for (let k = i - 1; k >= 0; k -= 1) {
      const { block: of, sliced } = groups[k];
      if (of && pieces.includes(of)) {
        at = of;
        if (!sliced) run.unshift(k);
      } else if (at === pieces[0]) break;
    }
    at = block;
    for (let k = i + 1; k < groups.length; k += 1) {
      const { block: of, sliced } = groups[k];
      if (of && pieces.includes(of)) {
        at = of;
        if (!sliced) run.push(k);
      } else if (at === pieces[pieces.length - 1]) break;
    }
    return run;
  }
  for (let k = i - 1; k >= 0 && groups[k].block === block; k -= 1) {
    if (!groups[k].sliced) run.unshift(k);
  }
  for (let k = i + 1; k < groups.length && groups[k].block === block; k += 1) {
    if (!groups[k].sliced) run.push(k);
  }
  return run;
}

/**
 * The anonymous blocks the lines of one paragraph are in, in order, where a
 * block in an inline box broke it in two or more (CSS 2.1 9.2.1.1); null for
 * a block that is no piece of one. Its lines are one paragraph's to
 * `orphans` and `widows`, as Blink and Gecko count them: one line after the
 * block, at a column's foot, has the ones before it for company. Counted a
 * piece at a time, both lines after it went to the next column (WPT's
 * css-position/position-absolute-in-inline-007b).
 */
function brokenParagraph(block: Box): Box[] | null {
  const siblings = block.parent?.children;
  if (block.el || block.pseudo || !siblings || !hasLine(block)) return null;
  const pieces = [block];
  const at = siblings.indexOf(block);
  for (const step of [-1, 1]) {
    let past = false;
    for (let i = at + step; i >= 0 && i < siblings.length; i += step) {
      const next = siblings[i];
      if (next.outOfFlow) continue;
      if (BROKEN_BY.has(next)) past = true;
      else if (past && !next.el && !next.pseudo && hasLine(next)) {
        past = false;
        if (step < 0) pieces.unshift(next);
        else pieces.push(next);
      } else break;
    }
  }
  return pieces.length > 1 ? pieces : null;
}

/** Whether a block has a line that shows: an inline box laid out apart, as
 *  one with a mask is, ends in a piece with a line of no height where it
 *  holds nothing after the block that broke it, which is no line of a
 *  paragraph's (WPT's css-masking/mask-image/mask-image-ib-split). */
function hasLine(block: Box): boolean {
  return !!block.lines?.some((line) => line.height > 0);
}

/**
 * The least height balanced columns can be where forced breaks part the
 * strip: each run between two of them takes whole columns of its own, so
 * the columns are no shorter than the least height at which the runs fit
 * in as many columns as there are (WPT's css-multicol/multicol-fill-
 * balance-025). Started from the strip over the count alone, the balancing
 * stepped past it.
 */
function forcedLeast(
  groups: Group[],
  from: number,
  strip: number,
  count: number,
): number {
  const at: number[] = [];
  let lines = 0;
  for (let i = 1; i < groups.length; i += 1) {
    const forced = groups[i].forced;
    if (forced !== undefined) at.push(Math.min(forced, groups[i].top));
  }
  // and those in each line of a column flex box, which breaks on its own
  for (const group of groups) {
    if (!group.parallel?.lines || !group.parallel.forces) continue;
    for (const lane of group.parallel.lanes) {
      const own: number[] = [];
      let end = -Infinity;
      for (const unit of lane) {
        if (unit.forced !== undefined) own.push(unit.forced);
        end = Math.max(end, unit.below ?? unit.bottom);
      }
      lines = Math.max(lines, leastFor(own, from, end - from, count));
    }
  }
  return Math.max(lines, leastFor(at, from, strip, count));
}

/** The same for one run of the strip and where it is broken. */
function leastFor(
  at: number[],
  from: number,
  strip: number,
  count: number,
): number {
  if (!at.length) return 0;
  const runs: number[] = [];
  let start = from;
  for (const y of at.sort((a, b) => a - b)) {
    runs.push(Math.max(0, y - start));
    start = y;
  }
  runs.push(Math.max(0, from + strip - start));
  if (runs.length > count) return 0;
  const fits = (h: number): boolean => {
    let used = 0;
    for (const run of runs) used += Math.max(1, Math.ceil(run / h - 1e-9));
    return used <= count;
  };
  // the least of the heights at which some run fills whole columns
  let least = Infinity;
  for (const run of runs) {
    for (let k = 1; k <= count; k += 1) {
      const h = run / k;
      if (h > 0 && h < least && fits(h)) least = h;
    }
  }
  return Number.isFinite(least) ? least : 0;
}

/**
 * The tallest thing in the strip no break may fall inside, which a column
 * is no shorter than: a box that goes whole, a line, and the lines of a
 * block that `orphans` keeps together at its start and `widows` at its end
 * (as Blink's initial balancing pass takes them,
 * `PropagateTallestUnbreakableBlockSize`). What a negative margin put above
 * the first column's top, `from`, takes no room in it (WPT's css-multicol/
 * multicol-fill-balance-038).
 */
function tallestOf(groups: Group[], from = -Infinity): number {
  let tallest = 0;
  for (let i = 0; i < groups.length; i += 1) {
    const group = groups[i];
    const block = group.block;
    if (group.sliced) continue;
    // a row of boxes side by side, which breaks a lane at a time: its
    // tallest unit
    if (group.parallel) {
      for (const lane of group.parallel.lanes) {
        for (const unit of lane) {
          if (!unit.sliced) tallest = Math.max(tallest, unit.bottom - unit.top);
        }
      }
      continue;
    }
    if (!block) {
      tallest = Math.max(tallest, group.bottom - Math.max(group.top, from));
      continue;
    }
    const run = linesAbout(groups, i);
    const count = run.length;
    const orphans = Math.min(block.style.orphans, count);
    const widows = Math.min(block.style.widows, count);
    tallest = Math.max(
      tallest,
      groups[run[orphans - 1]].bottom - group.top,
      groups[run[count - 1]].bottom - groups[run[count - widows]].top,
    );
    i = run[count - 1];
  }
  return tallest;
}

/**
 * How far down the strip from `from` the content's first piece no break may
 * fall inside reaches: a box that goes whole, a line, or the lines of a
 * block `orphans` keeps together at its start. Nothing where the first
 * thing may be cut anywhere.
 */
function leadingPiece(groups: Group[], from: number): number {
  const first = groups[0];
  if (!first || first.sliced) return 0;
  if (!first.block || first.parallel) return first.bottom - from;
  const run = linesAbout(groups, 0);
  const keep = Math.min(first.block.style.orphans, run.length);
  return groups[run[Math.max(1, keep) - 1]].bottom - from;
}

/**
 * Set a multicol container's content, laid out as one strip at its content
 * box's top, in its columns, and answer their height — the container's
 * content height, where it has none of its own.
 *
 * `strip` is the strip's height, its first and last margins in it, and
 * `limit` the tallest a column may be: the container's own height, or its
 * `max-height`. Past it the content goes on in columns beyond the
 * container's edge (8.2). Under `column-fill: auto` the columns are that
 * tall, each filled before the next is started, and where nothing limits
 * them the first holds everything (7.1).
 */
export function layoutColumns(
  box: Box,
  columns: Columns,
  strip: number,
  limit: number,
  /** Where the strip starts: the content box's top, or under a box that
   *  spans the columns (`spansColumns`). */
  top = box.contentY,
  /** Whether a spanner comes after it: columns before one are balanced,
   *  whatever `column-fill` says (CSS Multi-column 1, 7.1). */
  beforeSpanner = false,
  /** A row of columns among others about spanners (`layoutRows`): where
   *  its content was laid out down a strip that goes on from the row
   *  before's, and the geometry of all the rows it adds its columns to. */
  row?: { from: number; into: ColumnGeometry; grid: RowGrid | null },
  /** The fonts the lines were laid out in, for what `text-box-trim` takes
   *  off a line at a column's top or foot (`trimmedColumns`). */
  fonts?: FontsLike | null,
): number {
  // where the strip it is cut from starts, which the columns are set from
  // `top`
  const from = row ? row.from : top;
  ROWS_CUT.delete(box);
  const gatherAll = (tall?: Set<Box>): Gathered => {
    const into: Gathered = {
      root: box,
      start: from,
      units: [],
      lines: new Map(),
      boxes: new Map(),
      spans: new Map(),
      loose: new Set(),
      cloned: [],
      tall,
    };
    gather(box, into);
    return into;
  };
  let gathered: Gathered;
  // a box `break-inside: avoid` keeps whole that is taller than a column
  // can be is broken after all, as a last resort: where the columns' height
  // is known before the content is set (WPT's multicol-nested-028)
  // — or that of the columns about it, which cut its rows shorter (WPT's
  // multicol-nested-031)
  const about = columnsAround.current;
  const known = Math.min(
    knownHeight(box, limit, row ? row.grid : undefined),
    about && cutAbout(box, about.box) ? about.height : Infinity,
  );
  if (Number.isFinite(known)) unalignBroken(box, known);
  gathered = gatherAll();
  const headed =
    about &&
    cutAbout(box, about.box) &&
    box.style.passive['break-before'] === 'avoid' &&
    !Number.isFinite(limit)
      ? about.height - ((top - about.base + EPS) % about.height)
      : 0;
  /** Whether a box that avoids a break inside it has one for that. */
  let forced = false;
  if (Number.isFinite(known)) {
    const tall = new Set<Box>();
    for (let pass = 0; pass < 8; pass += 1) {
      const before = tall.size;
      for (const [b, unit] of gathered.boxes) {
        // — or than what is left of the column about the container, where the
        // box is first in one that avoids a break before it, which goes
        // before the box's own wish (WPT's multicol-nested-015)
        const first = unit === gathered.units[0] && headed;
        if (
          b.style.breakInside === 'avoid' &&
          unit.bottom - unit.top > (first ? headed : known) + EPS &&
          !whole(b, false)
        ) {
          tall.add(b);
        }
      }
      if (tall.size === before) break;
      gathered = gatherAll(tall);
    }
    forced = headed > 0 && tall.size > 0;
  }
  const grid = row ? row.grid : rowGridOf(box, limit);
  // not wrapping, the columns are as tall as `column-height` says
  // whatever the container's height (WPT's column-height-005)
  if (!grid && box.style.columnHeight !== null) {
    limit = box.style.columnHeight;
  }
  // a multicol container in another's columns of a known height has its
  // rows cut where those columns end, and starts a row at each one's top
  // (CSS Multi-column 1, 8.1; WPT's multicol-nested-013 and
  // column-height-027): one whose columns wrap, or with no height of its
  // own to fill, or one whose own height reaches past the foot of the
  // column it starts in, whose rows end where that height does (WPT's
  // multicol-breaking-000) — a row a spanner makes among them (WPT's
  // css-multicol/spanner-fragmentation-005, multicol-nested-017)
  const outer = columnsAround.current;
  /** Where the outer column a point down the strip is in ends. */
  const outerEnd = (y: number): number =>
    outer
      ? outer.base +
        (Math.floor((y - outer.base + EPS) / outer.height) + 1) * outer.height
      : Infinity;
  // — less the edges a break in it clones (CSS Fragmentation 3, 5.4), which
  // each of its pieces keeps at its foot, and at its head from the second on:
  // down the strip its rows follow one another with no room for them, as a
  // box the columns about it cut takes none for its own (`Clones`; WPT's
  // css-multicol/multicol-breaking-004)
  const cloning = outer !== null && box.style.boxDecorationBreak === 'clone';
  const clonedHead = cloning ? box.borderTop + box.padTop : 0;
  const clonedFoot = cloning ? box.borderBottom + box.padBottom : 0;
  /** Where a row that starts at a point down the strip is cut. */
  const cutAt = (y: number): number => {
    if (!outer || !(clonedHead + clonedFoot > EPS)) return outerEnd(y);
    const each = Math.max(1, outer.height - clonedHead - clonedFoot);
    const first = outerEnd(top) - clonedFoot;
    return first + Math.max(0, Math.floor((y - first + EPS) / each) + 1) * each;
  };
  const ownBottom = !grid && Number.isFinite(limit) ? top + limit : Infinity;
  let nested =
    outer !== null &&
    cutAbout(box, outer.box) &&
    (grid
      ? Number.isFinite(grid.height)
      : !Number.isFinite(limit) || ownBottom > cutAt(top) + EPS);
  // the rows of boxes side by side are set a lane at a time (`Parallel`),
  // but where a break clones edges or repeats a table's header, or the
  // columns are in rows of their own heights: those set a row as one
  const lanedIf = (cut: boolean): boolean =>
    !gathered.cloned.length &&
    !gathered.repeats?.size &&
    !cut &&
    !(grid && Number.isFinite(grid.height));
  let laned = lanedIf(nested);
  if (Number.isFinite(known)) splitLeads(gathered, known);
  let groups = groupsOf(gathered.units, laned ? gathered.sets : undefined);
  // a container of its own height that the column it starts in has no room
  // left for the first of its content in goes on whole to the next column,
  // where it fits, as a break before its first content is one before it
  // (WPT's multicol-nested-007 to -010)
  if (
    nested &&
    outer &&
    Number.isFinite(ownBottom) &&
    limit <= outer.height + EPS &&
    leadingPiece(groups, from) > outerEnd(top) - top + EPS
  ) {
    nested = false;
    laned = lanedIf(false);
    groups = groupsOf(gathered.units, laned ? gathered.sets : undefined);
  }
  for (const [unit, room] of gathered.rooms ?? []) {
    const group = unit.group;
    if (!group.sliced || group.top < unit.top - EPS) continue;
    const spare = spareOf(room, unit.top);
    if (spare <= EPS) continue;
    (group.rooms ??= []).push({
      box: room,
      top: room.y,
      bottom: room.y + room.height,
      from: unit.top,
      spare,
      gives: Number.isFinite(heldTo(room)) && room.style.height !== AUTO,
    });
  }
  // a box with a height of its own: a break inside it uses up what is left
  // of its column, so it ends where that height does, and what a break
  // pushed of its content on overflows it rather than pushing what follows
  // it down, as Blink counts a fragment against the box's block size (WPT's
  // css-break/flexbox/multi-line-row-flex-fragmentation-011 and -030, and
  // single-line-column-flex-fragmentation-011)
  for (const [item, span] of gathered.spans) {
    // an item of any flex box, whose room a break took as its own, or a
    // flex box of rows (`heightOwn`)
    const ofFlex =
      item.parent?.kind === 'flex' &&
      !item.style.columns &&
      (item.style.height !== AUTO || !!item.style.heightSize);
    const most = heldTo(item);
    if (
      !(ofFlex || heightOwn(item) || Number.isFinite(most)) ||
      (laned && LANE_BOXES.has(item))
    ) {
      continue;
    }
    const bottom = item.y + item.height;
    if (span[1].bottom < bottom - EPS) continue;
    // what follows the box, and not what it holds past its own end (WPT's
    // css-break/flexbox/auto-block-size-with-max-block-size-dynamic)
    const held =
      span[1].bottom > bottom + EPS ? groups.indexOf(span[1].group) : -1;
    const next = groups.find((g, i) => i > held && g.top >= bottom - EPS);
    let rooms: Room[];
    if (next) rooms = next.rooms ??= [];
    else if (!heightOwn(item)) continue;
    else {
      rooms = TRAILING_ROOMS.get(groups) ?? [];
      TRAILING_ROOMS.set(groups, rooms);
    }
    // ahead of that of a box it is in, which moves what follows that
    // box's content, and not what this one holds
    const around = rooms.findIndex(
      (r) => r.box !== item && within(item, r.box),
    );
    rooms.splice(around < 0 ? rooms.length : around, 0, {
      box: item,
      top: item.y,
      bottom,
      from: bottom,
      spare: Infinity,
      gives: Number.isFinite(most) && item.style.height !== AUTO,
      grow: ofFlex || heightOwn(item) ? 0 : Math.max(0, most - item.height),
    });
  }
  const clones = clonesOf(
    gathered,
    groups,
    fonts && !row ? trimmedColumns(box, gathered, groups, fonts) : null,
  );
  // as far down as the content goes, past a box with a height it overflows:
  // what stands out of a box takes room in a column as what is in it does
  for (const group of groups) strip = Math.max(strip, group.bottom - from);
  let height = 0;
  let filled: Filled | null = null;
  // how tall a column is that what is out of the flow is cut into, which
  // a container with less than a column of content is no shorter than
  let columnHeight = 0;
  const count = columns.count;
  // rows of columns (CSS Multi-column 2, 3.7): where each column's row
  // is and how tall the column is, and how far down the rows this sets
  // reach; a column's slot in its row is its index past the rows before
  let rowOf: ((c: number) => number) | null = null;
  let rowTop: (j: number) => number = () => top;
  let rowHeight: (j: number) => number = () => 0;
  /** Whether a row is what the column before had no room for of its last. */
  let rowGoesOn: (j: number) => boolean = () => false;
  let heights: ((c: number) => number) | undefined;
  let jump: ((c: number, need: number, soft?: boolean) => number) | undefined;
  let reach = 0;
  let ownRows = true;
  if (nested || (grid && Number.isFinite(grid.height))) {
    const H = grid ? grid.height : Infinity;
    const gap = grid ? grid.gap : 0;
    ownRows = Number.isFinite(H);
    // a row the content starts part way down, where the spanner before it
    // ended, or the next row, where that was in a gap
    let firstTop = top;
    let firstHeight = H;
    if (grid && Number.isFinite(H)) {
      const period = H + gap;
      let k0 = period > EPS ? Math.floor((top - grid.base + EPS) / period) : 0;
      if (k0 < 0) k0 = 0;
      firstHeight = H - (top - (grid.base + k0 * period));
      if (top - (grid.base + k0 * period) > EPS && firstHeight <= EPS) {
        firstTop = grid.base + (k0 + 1) * period;
        firstHeight = H;
      }
    }
    const tops: number[] = [];
    const sizes: number[] = [];
    const more = new Set<number>();
    rowGoesOn = (j) => more.has(j);
    /** Where the outer column a point down the strip is in ends, for a
     *  container the columns about it cut. */
    const rowEnd = (y: number): number => (nested ? cutAt(y) : Infinity);
    // the last row there is: the one the container's own height ends in,
    // past which its columns go on in that row beyond its edge, as they
    // do in one that is not cut (8.2)
    let lastRow = Infinity;
    // what of a row's own height the outer column before had no room for,
    // which the row goes on with at the next one's top (WPT's
    // column-height-025)
    let rest = 0;
    const make = (j: number): void => {
      while (tops.length <= j && tops.length <= lastRow) {
        let y: number;
        let h: number;
        if (!tops.length) {
          y = firstTop;
          h = firstHeight;
        } else {
          const k = tops.length - 1;
          const foot = tops[k] + sizes[k];
          const end = rowEnd(tops[k]);
          const goesOn = rest > EPS && Number.isFinite(rest);
          // the next row a gap down, or at the next outer column's top
          // where what is left of this one is no more than the gap
          y =
            !goesOn && foot + gap < end - EPS
              ? foot + gap
              : Math.max(foot, end);
          h = goesOn ? rest : H;
          if (goesOn) more.add(tops.length);
        }
        let end = rowEnd(y);
        // a row of its own height starts only where it fits in what is
        // left of the outer column, and else at the next one's top, where
        // it is cut to the column (WPT's column-height-028 and -025)
        if (
          end - y <= EPS ||
          (tops.length &&
            Number.isFinite(h) &&
            h - (end - y) > EPS &&
            outer &&
            end - y < outer.height - clonedHead - clonedFoot - EPS)
        ) {
          y = end;
          end = rowEnd(y);
        }
        const size = Math.min(h, end - y, ownBottom - y);
        tops.push(y);
        sizes.push(Math.max(0, size));
        rest = h - size;
        if (y + size >= ownBottom - EPS) lastRow = tops.length - 1;
      }
    };
    const rowAt = (j: number): number => (make(j), Math.min(j, lastRow));
    rowTop = (j) => tops[rowAt(j)];
    rowHeight = (j) => sizes[rowAt(j)];
    // what does not fit in a row the columns about the container cut short
    // goes to the next row, where it is taller
    jump = nested
      ? (c, need, soft) => {
          // lines `orphans` keeps together go on in the row they start in
          // where they are the first of the container and it avoids a break
          // before it, which leaving that row empty would be (WPT's
          // multicol-nested-019, and -016 after something) — and so do lines
          // after a box it has broken against its wish already (-015)
          const j = Math.floor(c / count);
          if (
            soft &&
            (c === 0 || (j === 0 && forced)) &&
            box.style.passive['break-before'] === 'avoid'
          ) {
            return 0;
          }
          if (need <= rowHeight(j) + EPS) return 0;
          if (rowAt(j + 1) === rowAt(j)) return 0;
          if (!(rowHeight(j + 1) > rowHeight(j) + EPS)) return 0;
          // which leaves the container's start edges alone in the column it
          // starts: no break falls between them and its first content, and
          // where nothing is before it there, columns of that height do not
          // hold it
          const about = columnsTried.current;
          if (c === 0 && about && outer) {
            const down = (box.y - outer.base + EPS) % outer.height;
            if (down < 2 * EPS) {
              about.over = true;
              about.short = Math.min(about.short, need - rowHeight(0));
            }
          }
          return (j + 1) * count - c;
        }
      : undefined;
    rowOf = (c) => rowAt(Math.floor(c / count));
    // a column of no height still takes a pixel of what can be cut, as
    // Blink moves on (WPT's column-height-022)
    const room = (j: number) => Math.max(rowHeight(j), 1);
    /** Each row's columns as balanced, where they are shorter than the
     *  row: the rows are filled first, and then each one's columns are
     *  made as short as still hold what the row holds (WPT's
     *  column-height-024, whose rows of forced breaks are a pixel). */
    const short: number[] = [];
    heights = (c) => short[rowOf!(c)] ?? room(rowOf!(c));
    filled = fill(groups, from, room(0), true, clones?.edges, heights, jump);
    const about = columnsTried.current;
    if (nested && about) {
      about.short = Math.min(about.short, filled.shortage);
      // and what hangs out of its columns wants taller ones about it (WPT's
      // css-multicol/multicol-fill-balance-022) — but in one of a height of
      // its own, only as tall as what cannot break is, since they give its
      // columns no more
      if (filled.over) {
        if (!ownRows && !Number.isFinite(ownBottom)) about.over = true;
        else if (outer) {
          const more = tallestOf(groups) - outer.height;
          if (more > EPS) {
            about.over = true;
            about.short = Math.min(about.short, more);
          }
        }
      }
    }
    // how far what is positioned in it reached the last time, which its last
    // row is balanced over too, while the columns about it are tried
    // (WPT's css-break/out-of-flow-in-multicolumn-096)
    const reached =
      nested && about && about.box !== box && (!row || row.grid === null)
        ? stripReach.hintOf(box, stripReach.countOf(box))
        : 0;
    const rowCount = rowOf(Math.max(1, filled.starts.length) - 1) + 1;
    if (groups.length && (box.style.columnFill !== 'auto' || beforeSpanner)) {
      for (let j = 0; j < rowCount; j += 1) {
        const first = j * count;
        const next = first + count;
        const lastRow = j === rowCount - 1;
        const ref = filled;
        // the row holds what is between its first column and the next
        // row's, which balancing it leaves where it is
        const holds = (f: Filled): boolean =>
          lastRow
            ? f.starts.length <= next && !f.over
            : f.starts[next] === ref.starts[next] &&
              Math.abs(f.tops[next] - ref.tops[next]) <= EPS &&
              f.cut[next] === ref.cut[next];
        const end = lastRow ? from + strip : ref.tops[next];
        const at = ref.starts[first];
        const until = lastRow ? groups.length : ref.starts[next] + 1;
        const most = room(j);
        short[j] = Math.min(
          most,
          Math.max(
            (end - ref.tops[first]) / count,
            tallestOf(groups.slice(at, until)),
          ),
        );
        let tried = fill(
          groups,
          from,
          room(0),
          true,
          clones?.edges,
          heights,
          jump,
        );
        for (let pass = 0; pass < 4096; pass += 1) {
          if (holds(tried)) break;
          if (short[j] >= most || !Number.isFinite(tried.shortage)) break;
          short[j] = Math.min(most, short[j] + tried.shortage);
          tried = fill(
            groups,
            from,
            room(0),
            true,
            clones?.edges,
            heights,
            jump,
          );
        }
        for (let pass = 0; lastRow && pass < 64 && reached > EPS; pass += 1) {
          const used = Math.max(
            1,
            Math.min(count, tried.starts.length - first),
          );
          const over =
            reached -
            (tried.tops[first + used - 1] +
              short[j] * (count - used + 1) -
              from);
          if (over <= EPS || short[j] >= most) break;
          short[j] = Math.min(
            most,
            short[j] + Math.max(over / (count - used + 1), 1 / 64),
          );
          tried = fill(
            groups,
            from,
            room(0),
            true,
            clones?.edges,
            heights,
            jump,
          );
        }
        if (holds(tried)) filled = tried;
        else delete short[j];
      }
    }
    height = room(0);
    columnHeight = room(0);
    const made = filled.starts.length;
    const end = rowOf(Math.max(1, made) - 1);
    // the last row's foot: before a spanner, where its balanced columns
    // end, which the spanner goes under where it fits in the row
    // (`layoutRows`); in rows of no height of their own, where its content
    // does; else the row's
    let foot = rowHeight(end);
    if (beforeSpanner || (!ownRows && short[end] !== undefined)) {
      foot = heights(end * count);
    } else if (!ownRows) {
      foot = 0;
      for (let c = end * count; c < made; c += 1) {
        const until = c + 1 < made ? filled.tops[c + 1] : from + strip;
        foot = Math.max(foot, until - filled.tops[c]);
      }
      // and a row whose columns part its content is all there is left of
      // the column about it, as Blink has it (WPT's multicol-nested-020)
      if (made - end * count > 1 && nested) foot = rowHeight(end);
      foot = Math.min(foot, rowHeight(end));
    }
    reach = groups.length ? rowTop(end) + foot - top : 0;
    // cut where the outer columns end wherever its rows reach past the first
    // one's foot, or its own height does, whatever its content fills
    if (nested && (end > 0 || ownBottom > cutAt(top) + EPS)) {
      NESTED_ROWS.add(box);
    } else NESTED_ROWS.delete(box);
    if (nested) ROWS_CUT.add(box);
    else ROWS_CUT.delete(box);
  } else if (grid) {
    // no height to wrap at: one row, but where forced breaks make more
    // columns than there are, rows of them, each as tall as its tallest
    // (WPT's column-wrap-no-constraints-002)
    const tall = fill(groups, from, Infinity, false, clones?.edges);
    const made = tall.starts.length;
    if (made > count) {
      filled = tall;
      const natural = (c: number) =>
        (c + 1 < made ? tall.tops[c + 1] : from + strip) - tall.tops[c];
      const tallest: number[] = [];
      for (let c = 0; c < made; c += 1) {
        const j = Math.floor(c / count);
        tallest[j] = Math.max(tallest[j] ?? 0, natural(c));
      }
      const tops = [top];
      for (let j = 1; j < tallest.length; j += 1) {
        tops.push(tops[j - 1] + tallest[j - 1] + grid.gap);
      }
      rowTop = (j) => tops[j] ?? tops[tops.length - 1];
      rowHeight = (j) => tallest[j] ?? 0;
      rowOf = (c) => Math.floor(c / count);
      heights = (c) => rowHeight(rowOf!(c));
      height = tallest[0];
      columnHeight = height;
      const end = tallest.length - 1;
      reach = rowTop(end) + rowHeight(end) - top;
    }
  }
  // where the content sets how tall the columns are, what is positioned in
  // them sets it too: an absolutely positioned box the container holds is
  // shared out between its columns with the flow, as Chromium balances
  // it (WPT's css-break/out-of-flow-in-multicolumn-069), from how far down
  // the strip it reached the last time (`stripReach`)
  // — in each row of columns about a spanner as well, each its own
  // (WPT's out-of-flow-in-multicolumn-015 and -097), though not in rows
  // `column-wrap` sets
  // and every row about a spanner is noted, balanced or not, so that a
  // box positioned in one that is not is found in it, and not taken for
  // the row before's, which it would make taller
  const balanced =
    box.style.columnFill !== 'auto' || beforeSpanner || !Number.isFinite(limit);
  // how far down the strip what is positioned in the row reached the last
  // time, where it is balanced over that
  let reached = 0;
  // and how tall the tallest part of it no break may fall inside was
  let uncut = 0;
  // — and one whose rows the columns about it cut, while those are tried
  // taller: how far what is positioned in it reached is what it is balanced
  // over the first time, which says how tall they are tried (WPT's css-break/
  // out-of-flow-in-multicolumn-096)
  const cutTried =
    !!filled &&
    nested &&
    !!columnsTried.current &&
    columnsTried.current.box !== box;
  if (
    (!filled || cutTried) &&
    (!row || row.grid === null) &&
    (balanced || row)
  ) {
    const flow = strip;
    const index = stripReach.note(box, from, flow, balanced);
    if (balanced && !filled) {
      reached = stripReach.hintOf(box, index);
      strip = Math.max(strip, reached);
      uncut = stripReach.wholeOf(box, index);
    }
  }
  if (filled) {
    // set in rows, above
  } else if (
    box.style.columnFill === 'auto' &&
    !beforeSpanner &&
    // but while a container about it asks how tall its content is, to share
    // out between its columns (`columnsTried`): what this one holds is
    // shared between its own too
    !(
      columnsTried.current &&
      columnsTried.current.box !== box &&
      Number.isNaN(columnsTried.current.height) &&
      !Number.isFinite(limit)
    )
  ) {
    height = Number.isFinite(limit) ? limit : strip;
    filled = fill(groups, from, height, height >= limit, clones?.edges);
    // where nothing limits them, only forced breaks part the content, and
    // the columns are as tall as the tallest of what they part it into,
    // not as all of it (WPT's css-multicol/multicol-fill-auto-004)
    if (!Number.isFinite(limit) && filled.starts.length > 1) {
      const { tops } = filled;
      height = 0;
      for (let c = 0; c < tops.length; c += 1) {
        const end = c + 1 < tops.length ? tops[c + 1] : from + strip;
        height = Math.max(height, end - tops[c]);
      }
      filled = fill(groups, from, height, true, clones?.edges);
    }
    columnHeight = height;
    // a container with a `max-height` and less than a column of content
    // is as tall as its content
    if (filled.starts.length === 1) {
      // less what `text-box-trim` took off its first line and its last
      const last = groups.length - 1;
      const end =
        last >= 0 && groups[last].bottom >= from + strip - EPS
          ? (clones?.edges.trimEnd?.(last) ?? 0)
          : 0;
      height = Math.min(height, strip - filled.trims[0] - end);
    }
  } else {
    const noted = stripReach.decided[stripReach.decided.length - 1];
    // balanced: the strip shared out, and no shorter than the tallest
    // thing that cannot break; then as much taller as lets the next thing
    // in, until the columns there are hold it all
    const tried =
      columnsTried.current?.box === box && !row ? columnsTried.current : null;
    const at = tried ? tried.height : NaN;
    // what overflows a box that ends it sooner for the breaks goes on in the
    // columns too, past the last forced break as the flow does (WPT's
    // css-break/flexbox/single-line-column-flex-fragmentation-032 and -039)
    let overrun = strip;
    for (const unit of gathered.units) {
      if (unit.below !== undefined && !unit.stays) {
        overrun = Math.max(overrun, unit.below - from);
      }
    }
    height = Math.min(
      limit,
      Number.isNaN(at)
        ? Math.max(
            strip / columns.count,
            tallestOf(groups, from),
            uncut,
            forcedLeast(groups, from, overrun, columns.count),
          )
        : at,
    );
    filled = fill(groups, from, height, height >= limit, clones?.edges);
    if (tried) {
      // at the height it was laid out at, or not at all: a taller column
      // cuts what is in it somewhere else (`columnsTried`)
      if (Number.isNaN(at)) {
        tried.fits = false;
        tried.next = Math.min(limit, strip / columns.count);
      } else {
        tried.fits =
          height >= limit ||
          (filled.starts.length <= columns.count &&
            !filled.over &&
            !tried.over);
        const by = Math.min(filled.shortage, tried.short);
        tried.next = Math.min(limit, Number.isFinite(by) ? height + by : at);
      }
    }
    for (let pass = 0; pass < 4096 && !tried; pass += 1) {
      // columns that break where a break is avoided are taller for it, as
      // Blink balances them (WPT's balance-break-avoidance-001)
      if (
        filled.starts.length <= columns.count &&
        !filled.over &&
        !filled.shunned
      ) {
        break;
      }
      if (height >= limit || !Number.isFinite(filled.shortage)) break;
      height = Math.min(limit, height + filled.shortage);
      filled = fill(groups, from, height, height >= limit, clones?.edges);
    }
    // and what is positioned has the columns there are to go on in after
    // the flow: past the last the flow starts, it has that one's room and
    // every empty one's, and where that is not as far as it reached, the
    // columns are taller (WPT's css-break/out-of-flow-in-multicolumn-094:
    // two boxes that cannot break, and one positioned after them, are two
    // columns of 200px, not three of 150px)
    for (let pass = 0; pass < 64 && reached > EPS; pass += 1) {
      const used = Math.max(1, Math.min(columns.count, filled.tops.length));
      const room =
        filled.tops[used - 1] + height * (columns.count - used + 1) - from;
      const short = reached - room;
      if (short <= EPS || height >= limit) break;
      height = Math.min(
        limit,
        height + Math.max(short / (columns.count - used + 1), 1 / 64),
      );
      filled = fill(groups, from, height, height >= limit, clones?.edges);
    }
    columnHeight = height;
    if (noted?.box === box) noted.height = height;
  }
  const done = filled;
  // the row of columns this is, for the rules between them: each column
  // that holds something, from the start of the line
  const rtl = box.style.direction === 'rtl';
  const step = columns.width + columns.gap;
  const across = (c: number): number => (rtl ? -c * step : c * step);
  const origin = rtl ? box.contentWidth - columns.width : 0;
  const used = groups.length ? done.starts.length : 0;
  // the columns past the flow's, which only what is positioned has, go on
  // in its last row beyond the container's edge: the columns about it are
  // broken for what is in the flow alone, as Blink has them
  if (rowOf && nested && !ownRows) {
    const rowIn = rowOf;
    const last = rowIn(Math.max(1, used) - 1);
    rowOf = (c) => Math.min(rowIn(c), last);
    columnHeight = Math.max(rowHeight(last), 1);
  }
  /** Where a column is across, and the top of its row, and how tall it
   *  is: in one row of `top`, or in the rows `column-wrap` makes. */
  const slot = (c: number): number => (rowOf ? c - rowOf(c) * count : c);
  const topOf = (c: number): number => (rowOf ? rowTop(rowOf(c)) : top);
  const heightOf = (c: number): number => (heights ? heights(c) : height);
  const left = (c: number): number => origin + across(slot(c));
  let rows = COLUMN_BOXES.get(box);
  if (!rows) COLUMN_BOXES.set(box, (rows = []));
  const rowsBefore = rows.length;
  if (rowOf) {
    const last = rowOf(Math.max(1, used) - 1);
    // rows `column-wrap` sets, a row gap apart, which a row rule is drawn in
    // (CSS Gap Decorations 1, 3.1.3); not those the columns about a nested
    // container cut short
    const wrap = grid ? {} : undefined;
    for (let j = 0; j <= last; j += 1) {
      const first = j * count;
      // the last row holds the columns past the container's own height too
      const holding = Math.max(
        0,
        j === last ? used - first : Math.min(count, used - first),
      );
      rows.push({
        top: rowTop(j) - box.contentY,
        // as tall as its columns: a row balanced shorter than it is, before
        // a spanner, has the spanner under its columns, which the rules
        // between them stop at — but where the container's own height goes
        // on past the row, its column boxes are the row's whole height, as
        // Blink's are (WPT's multicol-breaking-001)
        height:
          heights && !(nested && Number.isFinite(ownBottom) && !beforeSpanner)
            ? Math.min(rowHeight(j), heights(first))
            : rowHeight(j),
        lefts: Array.from({ length: holding }, (_, k) => left(first + k)),
        width: columns.width,
        // a row the columns about it cut has a rule before each column its
        // content runs on past its own height into, as the one row of a
        // container on its own has (WPT's
        // css-multicol/multicol-rule-nested-balancing-004)
        every: {
          count: grid ? count : Math.max(count, holding),
          left: origin,
          step: rtl ? -step : step,
        },
        wrap,
        ...(rowGoesOn(j) && { goesOn: true }),
      });
    }
  } else {
    rows.push({
      top: top - box.contentY,
      height,
      lefts: Array.from({ length: used }, (_, c) => left(c)),
      width: columns.width,
      every: {
        count: Math.max(used, count),
        left: origin,
        step: rtl ? -step : step,
      },
      // balanced columns are only as many as hold something, as Blink makes
      // a column box for content alone, where filled ones are all there are
      // (WPT's multicol-gap-decorations-026, -visibility-all-empty-columns)
      // — but for a count the container asks for, which it has however few
      // hold something (WPT's multicol-gap-decorations-028 and -032)
      exists:
        (box.style.columnFill === 'auto' && !beforeSpanner) ||
        box.style.columnCount !== null
          ? Math.max(used, count)
          : used,
    });
  }
  // where each column is, for what is out of the flow inside it, which is
  // laid out after all of this, in the strip (`stripOf`, `cutIntoColumns`)
  // past the start edges a break clones, which what is out of the flow
  // does not make room for: it is cut by how much of it each column has
  // taken, and goes on at the next column's top (WPT's
  // css-break/box-decoration-break-clone-005)
  // (`tops` is a copy: a frame moves it with the container, and leaves
  // how far the columns moved the strip as it was)
  const oofTops = done.tops.map((t, c) => t + done.lifts[c]);
  const stripTop = (c: number): number =>
    oofTops[c] ??
    oofTops[oofTops.length - 1] + (c - oofTops.length + 1) * columnHeight;
  const own: ColumnGeometry = {
    container: box,
    tops: [...oofTops],
    height: columnHeight,
    dx: left,
    dy: (c) => topOf(c) - stripTop(c),
    rowAt: (c) => [rowsBefore + (rowOf ? rowOf(c) : 0), slot(c)],
  };
  if (heights) own.ends = oofTops.map((t, c) => t + heightOf(c));
  const geometry = row ? joinGeometry(row.into, own) : own;
  GEOMETRY.set(box, geometry);
  columnsSet.any = true;
  const answer = rowOf ? reach : height;
  // all in one column where it started, and nothing to move — but a float
  // that is cut where the column ends, which may reach past it
  // — and nothing that overflows a box ending it sooner for the breaks
  // runs on past the first column, which is cut into the columns after
  // (`place`)
  // — and only where the first column is where the content was laid out:
  // right to left it is the one at the right
  if (
    left(0) === 0 &&
    from === top &&
    topOf(0) === top &&
    !done.trims[0] &&
    !gathered.loose.size &&
    (!groups.length || done.starts.length === 1) &&
    // and no box beside what hangs out of it, which ends at its foot
    !(done.hang.length && done.lanes.size) &&
    !gathered.units.some(
      (unit) =>
        unit.below !== undefined &&
        !unit.stays &&
        unit.below > top + heightOf(0) + EPS,
    ) &&
    // and no multicol container in it these columns cut the rows of runs
    // on past the first column (`cutRowsNested`, `beyond`)
    !nestedPast(gathered, top + heightOf(0))
  ) {
    return answer;
  }

  // the column each group starts in, and the one it ends in
  const { starts, tops, cut } = done;
  let c = 0;
  for (let i = 0; i < groups.length; i += 1) {
    while (
      c + 1 < starts.length &&
      starts[c + 1] <= i &&
      !(starts[c + 1] === i && cut[c + 1])
    ) {
      c += 1;
    }
    groups[i].column = c;
    while (c + 1 < starts.length && starts[c + 1] === i && cut[c + 1]) c += 1;
    groups[i].last = c;
  }
  // the first column at the start of the line: the right, right to left
  const { lifts, trims } = done;
  const breaks = clones?.breaks(starts, cut, done.ats);
  const placing = (at: number[]): Placing => ({
    gathered,
    tops: at,
    height,
    dx: left,
    dy: (c) => topOf(c) - at[c] + lifts[c] - trims[c],
    geometry,
    room: (c) =>
      at[c] + heightOf(c) - lifts[c] + trims[c] - (breaks?.[c + 1]?.drop ?? 0),
    breaks,
    lanes: done.lanes.size ? done.lanes : undefined,
    hang: done.hang.length ? done.hang : undefined,
  });
  const main = placing(tops);
  // a box whose room a break took some of: what it holds stands where the
  // column's top was before what follows it was moved up
  // — the first time it was taken in each column: a box's room under its
  // content and the room after it may each take some of one break's
  // slack, and what the box holds stands where the column's top was before
  // either (WPT's css-break/flexbox/single-line-column-flex-
  // fragmentation-037)
  const heldAt = new Map<Box, number[]>();
  for (const t of done.taken) {
    let at = heldAt.get(t.box);
    if (!at) heldAt.set(t.box, (at = tops.slice()));
    else if (at[t.column] !== tops[t.column]) continue;
    at[t.column] = t.top;
    const own = placing(at);
    own.holds = main.holds ??= new Map();
    main.holds.set(t.box, own);
  }
  place(box, null, main);
  return answer;
}

/** How tall a multicol container's columns are before its content is set
 *  in them, where that is known: the rows `column-height` makes, or what
 *  `column-height` says where they do not wrap, or the container's own
 *  height. Infinity where it is not. */
function knownHeight(box: Box, limit: number, grid?: RowGrid | null): number {
  const rows = grid === undefined ? rowGridOf(box, limit) : grid;
  if (rows)
    return Number.isFinite(rows.height) ? Math.max(rows.height, 1) : Infinity;
  if (box.style.columnHeight !== null) return box.style.columnHeight;
  return limit;
}

/** The columns of the multicol container whose content is being laid
 *  out down its strip, where they are of a known height: its content box's
 *  top, and that height (`layoutColumns`, which a multicol container in
 *  them reads, set by the block layout about its children). */
export const columnsAround: {
  current: { box: Box; base: number; height: number } | null;
} = { current: null };

/**
 * The multicol container being balanced about a multicol container in its
 * flow, and the height its columns are tried at. The one inside is cut
 * where the columns about it end, which only their height says, and that
 * is what balancing is to find: so the content is laid out at a height, set
 * in columns of it, and laid out again in taller ones until they hold it all
 * (`layoutBalanced`), as Blink balances (WPT's css-multicol/
 * multicol-breaking-005 and multicol-rule-nested-balancing-003).
 */
export const columnsTried: {
  current: {
    box: Box;
    /** How tall the columns are this time; not a number the first time,
     *  where the content's height is asked for with nothing in it cut. */
    height: number;
    /** Whether they hold it all, or can be no taller, and how tall they are
     *  to be tried next where they do not. */
    fits: boolean;
    next: number;
    /** The least a break inside a container in them missed fitting what
     *  came after it by. */
    short: number;
    /** Whether something no break may fall inside hangs out of a column of
     *  a container in them, which taller ones of theirs would hold. */
    over: boolean;
  } | null;
} = { current: null };

/** Whether a multicol container holds another in its flow, which its columns
 *  cut where they end: through blocks a break may fall inside alone. */
export function holdsMulticol(box: Box): boolean {
  return box.children.some(
    (child) =>
      child.kind === 'block' &&
      flows(child) &&
      (child.style.columns
        ? columnsOf(child, 1) !== null
        : !whole(child, false) && holdsMulticol(child)),
  );
}

/**
 * The columns a box out of the flow, laid out down their strip, is in, as
 * the multicol containers it holds have those they are in the flow of
 * (`columnsAround`): each ends its rows where a column does, once it is
 * known where down the strip the box stands (WPT's css-break/
 * out-of-flow-in-multicolumn-027 and -028). Null where it holds none, or
 * where the columns from its own on are not one after another down the
 * strip, each as tall as the last.
 */
export function columnsAbout(
  box: Box,
  geometry: ColumnGeometry,
): { box: Box; base: number; height: number } | null {
  const { tops, height, ends } = geometry;
  if (!(height >= 1) || !tops.length || !holdsMulticol(box)) return null;
  let c = 0;
  while (c + 1 < tops.length && tops[c + 1] <= box.y + EPS) c += 1;
  for (let k = c + 1; k < tops.length; k += 1) {
    if (Math.abs(tops[k] - tops[k - 1] - height) > EPS) return null;
  }
  for (let k = c; ends && k < ends.length; k += 1) {
    if (Math.abs(ends[k] - tops[k] - height) > EPS) return null;
  }
  // it is laid out at the origin, and moved to its place after (`layoutOwn`)
  return { box, base: tops[c] - box.y, height };
}

/** Whether the columns about a multicol container can cut its rows: it is a
 *  block in their flow, where a float, an item and what is out of the flow
 *  are placed some other way, which moves none of what it holds. */
export function cutAbout(box: Box, outer: Box): boolean {
  return (
    box.parent?.kind === 'block' &&
    !box.isFloat &&
    !box.outOfFlow &&
    !wholeBetween(box, outer)
  );
}

/** Whether a box between a multicol container and the one whose columns
 *  it is in goes whole, which carries the container with it whole. */
function wholeBetween(box: Box, outer: Box): boolean {
  for (let at = box.parent; at && at !== outer; at = at.parent) {
    if (whole(at)) return true;
  }
  return false;
}

/**
 * How far down its strip what is absolutely positioned in a multicol
 * container whose content sets how tall its columns are reaches, which its
 * columns are balanced over too. Positioned boxes are laid out after every
 * column is set (`layoutDocument`), so a container keeps how far they reached
 * the last time as a hint, and where a layout finds that it moved, the
 * document is laid out once more with the new one (`settle`): once, so it
 * always ends. A document with no such container notes nothing.
 */
export const stripReach = {
  /** The hints, by container, a row of its columns at a time: one where
   *  no spanner breaks them into rows. */
  hints: new WeakMap<Box, number[]>(),
  /** And how tall the tallest part of it no break may fall inside was, which
   *  a column is no shorter than, as it is than one of the flow's. */
  wholes: new WeakMap<Box, number[]>(),
  /** The rows of columns this layout balanced, in order: the container,
   *  which of its rows, where the row's strip starts and how far its flow
   *  reached down it; and how far what is positioned in each reached. The
   *  start is kept from the container's content box, which is moved to its
   *  place after it is laid out: kept as it stood then, what is positioned
   *  in it reached as much further as the container was moved (WPT's
   *  css-anchor-position/anchor-position-multicol-colspan-003). */
  decided: [] as {
    box: Box;
    index: number;
    from: number;
    flow: number;
    /** Whether the row is balanced, and so takes a hint at all. */
    balanced: boolean;
    /** How tall its columns came to. */
    height: number;
  }[],
  reached: new Map<object, number>(),
  tallest: new Map<object, number>(),
  hintOf(box: Box, index: number): number {
    return this.hints.get(box)?.[index] ?? 0;
  },
  wholeOf(box: Box, index: number): number {
    return this.wholes.get(box)?.[index] ?? 0;
  },
  /** How many of a container's rows of columns are noted so far. */
  countOf(box: Box): number {
    let count = 0;
    for (const d of this.decided) if (d.box === box) count += 1;
    return count;
  },
  /** A row of a container's columns, balanced or not: which of its rows. */
  note(box: Box, from: number, flow: number, balanced: boolean): number {
    const index = this.countOf(box);
    this.decided.push({
      box,
      index,
      from: from - box.contentY,
      flow,
      balanced,
      height: Infinity,
    });
    return index;
  },
  /** A positioned box laid out in a container's strip, against a box in
   *  it: in the row of columns whose strip it starts in. */
  reach(
    box: Box,
    containing: Box,
    container: Box,
    /** What a box out of the flow is positioned against. */
    against: (box: Box) => Box | null,
    /** Where down the strip the last row it may be in starts: the last of
     *  what it is positioned against (`lastRowTop`). */
    latest: number,
    /** The columns it was laid out down the strip of (`heldStrip`): the
     *  room breaks left in its containing block is none of the flow's. */
    geometry: ColumnGeometry,
  ): void {
    if (!this.decided.length) return;
    let entry: (typeof this.decided)[number] | null = null;
    for (const d of this.decided) {
      if (d.box !== container) continue;
      // at the foot of the last row what it is positioned against is in, it
      // is of that row, and not of the one after (WPT's css-multicol/
      // column-balancing-with-span-and-oof-002)
      const top = container.contentY + d.from;
      if (!entry || top <= Math.min(box.y, latest) + EPS) entry = d;
    }
    if (!entry) return;
    // only where what it is positioned against is in the container's
    // columns: in its flow, or itself out of the flow against a box in
    // them, and so on out. A box positioned against the container itself,
    // or past it, is no part of the columns, and nor is what is positioned
    // in it, as Chromium leaves them (WPT's css-break/
    // out-of-flow-in-multicolumn-083, css-multicol/
    // nested-oofs-in-relative-multicol)
    let at: Box | null = containing;
    while (at !== container) {
      if (!at) return;
      if (at.outOfFlow) {
        const cb = against(at);
        if (!cb || cb === container) return;
        at = cb;
      } else at = at.parent;
    }
    // a box no break may fall inside goes to a column whole, and is not
    // shared out (WPT's css-contain/contain-size-monolithic-002); but its
    // column is as tall as it is (css-break/out-of-flow-in-multicolumn-099)
    const goesWhole = whole(box);
    this.tallest.set(
      entry,
      Math.max(
        this.tallest.get(entry) ?? 0,
        goesWhole ? box.height : tallestWhole(box),
      ),
    );
    if (goesWhole) return;
    const reach = flowReach(box);
    const need = Math.max(
      0,
      acrossBreaks(reach, geometry, geometry.base ?? geometry, true) -
        (container.contentY + entry.from),
    );
    this.reached.set(entry, Math.max(this.reached.get(entry) ?? 0, need));
  },
  /** Take what this layout found as the hints, and the containers whose
   *  hint moved what a row of their columns is balanced over, which a
   *  layout that keeps their last one would not see (`forgetSizes`). */
  settle(): Box[] {
    const moved = new Set<Box>();
    const hints = new Map<Box, number[]>();
    const wholes = new Map<Box, number[]>();
    for (const entry of this.decided) {
      const { box, index, flow } = entry;
      const need = entry.balanced ? (this.reached.get(entry) ?? 0) : 0;
      const had = this.hints.get(box)?.[index] ?? 0;
      let list = hints.get(box);
      if (!list) hints.set(box, (list = []));
      list[index] = need;
      const tall = entry.balanced ? (this.tallest.get(entry) ?? 0) : 0;
      let talls = wholes.get(box);
      if (!talls) wholes.set(box, (talls = []));
      talls[index] = tall;
      // only where it is taller than the columns came to, or was the last
      // time: any other is what they were balanced over with it or without
      const before = this.wholeOf(box, index);
      if (
        Math.abs(tall - before) > EPS &&
        Math.max(tall, before) > entry.height + EPS
      ) {
        moved.add(box);
      }
      if (Math.abs(Math.max(flow, need) - Math.max(flow, had)) > EPS) {
        moved.add(box);
      }
    }
    for (const [box, list] of hints) {
      if (list.some((need) => need > EPS)) this.hints.set(box, list);
      else this.hints.delete(box);
    }
    for (const [box, talls] of wholes) {
      if (talls.some((tall) => tall > EPS)) this.wholes.set(box, talls);
      else this.wholes.delete(box);
    }
    this.decided = [];
    this.reached = new Map();
    this.tallest = new Map();
    return [...moved];
  },
};

/** The multicol containers in another's columns whose rows those columns
 *  cut (`layoutColumns`): broken as a box that can be cut anywhere, at the
 *  foot of a column, and what they hold moved by where it is down the
 *  strip (`moveNested`). */
const NESTED_ROWS = new WeakSet<Box>();

/**
 * An item of a flex box or a grid that is a multicol container whose
 * columns spanners part into rows: where each row and each spanner starts
 * and ends, from the item's top. The columns about it break between them,
 * as between what a block holds (CSS Multi-column 1, 8.1), and none is cut:
 * an item is laid out before it is placed, so its rows cannot end where
 * those columns do (`NESTED_ROWS`).
 */
const ITEM_ROWS = new WeakMap<Box, [number, number][]>();

/** Note the rows of a multicol container (`ITEM_ROWS`), or that it has none
 *  a spanner makes. */
export function noteItemRows(
  box: Box,
  rows: [number, number][] | null,
  limit = Infinity,
): void {
  if (
    rows &&
    rows.length > 1 &&
    box.parent?.kind === 'flex' &&
    !Number.isFinite(limit)
  ) {
    ITEM_ROWS.set(box, rows);
  } else ITEM_ROWS.delete(box);
}

/**
 * A multicol container in another's columns whose own are in rows a
 * spanner makes (`layoutRows`): broken by those columns as one whose rows
 * they cut is (`NESTED_ROWS`), where what is around it lets it, and each
 * spanner a column's foot falls inside cut there, a piece in each column it
 * reaches, as a block a column break falls inside is (CSS Multi-column 1,
 * 8.1). What the rows hold is moved by the column each starts in
 * (`moveNested`). A row of
 * columns that a column's foot falls inside is not cut, and goes on in the
 * column it starts in (WPT's css-multicol/spanner-fragmentation-000 to
 * -003 have none).
 */
export function cutRowsNested(
  box: Box,
  spanners: readonly Box[],
  limit: number,
  bottom: number,
): void {
  const outer = columnsAround.current;
  NESTED_ROWS.delete(box);
  ROWS_CUT.delete(box);
  // what a layout before cut, which this one may not
  if (columned.any)
    for (const spanner of spanners) COLUMN_PIECES.delete(spanner);
  if (
    outer === null ||
    box.parent?.kind !== 'block' ||
    box.isFloat ||
    box.outOfFlow ||
    wholeBetween(box, outer.box)
  ) {
    return;
  }
  const { base, height } = outer;
  if (!(height >= 1)) return;
  // the column feet down the strip the container reaches past
  const foot = (y: number): number =>
    base + (Math.floor((y - base + EPS) / height) + 1) * height;
  // past the container's end too, where a spanner's content runs on out of
  // the spanner, which goes on in the columns after (WPT's css-multicol/
  // spanner-fragmentation-004)
  // — and as far as a height of its own goes, which its content may not
  // fill (WPT's css-multicol/multicol-span-all-children-height-007)
  let reach = Number.isFinite(limit)
    ? Math.max(bottom, box.contentY + limit)
    : bottom;
  for (const spanner of spanners) reach = Math.max(reach, flowReach(spanner));
  if (foot(box.contentY) >= reach - EPS) return;
  NESTED_ROWS.add(box);
  ROWS_CUT.add(box);
  for (const spanner of spanners) {
    const top = spanner.y;
    const end = top + spanner.height;
    if (foot(top) >= end - EPS) continue;
    const pieces: ColumnPiece[] = [];
    for (let y = top; y < end - EPS && pieces.length < MOST_COLUMNS;) {
      const next = Math.min(end, foot(y));
      pieces.push({
        x: spanner.x,
        y,
        width: spanner.width,
        height: next - y,
        wholeY: top,
        wholeHeight: spanner.height,
      });
      y = next;
    }
    COLUMN_PIECES.set(spanner, pieces);
    columned.any = true;
  }
}

/**
 * The left of each column a box the columns cut clips in, across, where it
 * clips only across: its own pieces' columns, and the columns after its
 * last that what it holds runs on into, where it is a fragment of no
 * height that clips as its pieces do (WPT's css-break/overflow-clip-008:
 * an `overflow-x: clip` box 200px tall around a box 400px tall, in four
 * columns of 100px). Each is where the box's first piece would be in that
 * column. Null where what it holds reaches no column past its own.
 */
export function cutClipColumns(clipper: Box): number[] | null {
  if (!columned.any) return null;
  const own = COLUMN_PIECES.get(clipper);
  if (!own?.length) return null;
  const lefts = own.map((p) => p.x);
  const first = own[0].x;
  // where the strip had the box, across
  const strip = STRIP.get(clipper);
  const base = strip ? clipper.x - strip.dx : NaN;
  const add = (left: number): void => {
    if (!lefts.some((l) => Math.abs(l - left) < EPS)) {
      lefts.push(left);
      more = true;
    }
  };
  // the pieces of what it holds, each moved back to where it would be in
  // the box's first column, by how far its first piece is from the box's
  const stack = [...clipper.children];
  let more = false;
  for (let n = 0; stack.length && n < 4096; n += 1) {
    const at = stack.pop()!;
    if (at.outOfFlow) continue;
    const pieces = COLUMN_PIECES.get(at);
    if (!pieces) {
      // one that stands whole in a column, by how far the columns moved it
      // (WPT's css-break/grid/grid-lanes/overflow-clip-005)
      const by = STRIP.get(at)?.dx;
      if (by !== undefined && !Number.isNaN(base)) add(base + by);
      for (const child of at.children) stack.push(child);
      continue;
    }
    const offset = pieces[0].x - first;
    for (const piece of pieces) add(piece.x - offset);
  }
  return more ? lefts.sort((a, b) => a - b) : null;
}

/**
 * How far the clip of a box in the columns that clips a box positioned in
 * it is moved for each column the positioned box was cut into: its clip
 * stands where it is in its own column, and what it cuts goes on in later
 * ones, where the box that clips is a fragment of no height, but its
 * fragment there cuts it as the first one does (WPT's css-break/
 * out-of-flow-in-multicolumn-109: an `overflow-x: clip` box around a box
 * positioned 300px tall in three columns of 100px). Null where the clip is
 * no other column's: what the box holds is in one, or the box that clips
 * is cut itself, or is in none.
 */
export function clipShifts(clipper: Box, box: Box): [number, number][] | null {
  if (!columned.any || COLUMN_PIECES.has(clipper)) return null;
  const strip = stripOf(clipper);
  if (!strip) return null;
  const g = strip.geometry;
  if (!g.tops.length) return null;
  // the pieces of the box, or of what it holds: a relative box painted
  // under the clip holds the absolute one cut into the columns
  const pieces: ColumnPiece[] = [];
  const stack = [box];
  for (let n = 0; stack.length && n < 4096; n += 1) {
    const at = stack.pop()!;
    const own = COLUMN_PIECES.get(at);
    if (own) pieces.push(...own);
    else for (const child of at.children) stack.push(child);
  }
  if (pieces.length < 2) return null;
  const own = startsIn(strip.y, g.tops);
  const base = g.container.contentX;
  const shifts: [number, number][] = [];
  for (const piece of pieces) {
    // the column the piece was moved to: of those whose rows hold it, the
    // one furthest along that starts before it
    let column = -1;
    let best = -Infinity;
    // past the last column the flow came to, the columns what overflows
    // goes on in (`cutIntoColumns`)
    const last = g.tops.length - 1;
    for (let c = 0; c <= last + pieces.length; c += 1) {
      const top =
        (c <= last ? g.tops[c] : g.tops[last] + (c - last) * g.height) +
        g.dy(c);
      const left = base + g.dx(c);
      if (
        piece.y >= top - EPS &&
        piece.y < top + g.height - EPS &&
        piece.x >= left - EPS &&
        left > best
      ) {
        column = c;
        best = left;
      }
    }
    if (column < 0) return null;
    const dx = g.dx(column) - g.dx(own);
    const dy = g.dy(column) - g.dy(own);
    if (
      !shifts.some(([x, y]) => Math.abs(x - dx) < EPS && Math.abs(y - dy) < EPS)
    ) {
      shifts.push([dx, dy]);
    }
  }
  return shifts.length > 1 ? shifts : null;
}

/** The multicol containers whose rows the columns about them cut, however
 *  few of those rows their flow fills: what is out of their flow may reach
 *  further (`intoOuterColumns`). */
const ROWS_CUT = new WeakSet<Box>();

/** The rows a multicol container's columns wrap into (CSS Multi-column 2,
 *  3.6 and 3.7): as tall as `column-height` says, or as the container's
 *  own height or `max-height` (`limit`) where it says `auto`, or of no
 *  height at all, and a `row-gap` apart, from the content box's top. Null
 *  where they do not wrap: `column-wrap: auto` wraps where `column-height`
 *  is a length. */
export interface RowGrid {
  height: number;
  gap: number;
  base: number;
}

/** Where a spanner `height` tall that would start at `y` starts in rows
 *  of columns: the next row's top, where `y` is in a gap or the spanner
 *  does not fit in what is left of its row; null where it stays. */
export function spannerRow(
  grid: RowGrid,
  y: number,
  height: number,
): number | null {
  if (!Number.isFinite(grid.height)) return null;
  const period = grid.height + grid.gap;
  if (!(period > EPS)) return null;
  const k = Math.max(0, Math.floor((y - grid.base + EPS) / period));
  const off = y - (grid.base + k * period);
  if (off <= EPS) return null;
  if (off < grid.height - EPS && height <= grid.height - off + EPS) return null;
  return grid.base + (k + 1) * period;
}

export function rowGridOf(box: Box, limit: number): RowGrid | null {
  const style = box.style;
  const wrap =
    style.columnWrap === 'wrap' ||
    (style.columnWrap === 'auto' && style.columnHeight !== null);
  if (!wrap) return null;
  const height = style.columnHeight ?? limit;
  // `normal` is an em, as between the columns (CSS Box Alignment 3, 8.1)
  const gap = style.rowGapNormal
    ? style.fontSize
    : gapOf(style.rowGap, Number.isFinite(limit) ? limit : 0);
  return { height, gap, base: box.contentY };
}

/**
 * What `text-box-trim` takes off the lines the columns start and end with
 * (CSS Inline 3, 5.1): a multicol container's trims the first formatted
 * line of each column and the last, as Blink and Gecko have it, and a box
 * that clones its edges at a break (`box-decoration-break: clone`) trims
 * its lines on either side of a break inside it. The first column's top is
 * the container's first formatted line alone, where it has one. The
 * innermost trim wins: a line a box in it trimmed already is left as it
 * is, and so is one in a box that trims that side and does not clone.
 * An annotation past such a line takes room of the column instead, and so
 * is a trim of less than nothing (`pastLine`).
 * Null where nothing trims: nothing is asked of the columns then.
 */
function trimmedColumns(
  box: Box,
  gathered: Gathered,
  groups: Group[],
  fonts: FontsLike,
): Pick<Clones, 'trimStart' | 'trimEnd'> | null {
  const trims = (b: Box, end: boolean): boolean => {
    const trim = b.style.textBoxTrim;
    return trim === 'trim-both' || trim === (end ? 'trim-end' : 'trim-start');
  };
  const cloning = gathered.cloned.filter((b) => b.style.textBoxTrim !== 'none');
  // — one of these columns', and not of another document the process laid
  // out, which `annotated` says
  const marked =
    annotated.any && [...gathered.lines].some(([line]) => annotates(line));
  if (box.style.textBoxTrim === 'none' && !cloning.length && !marked) {
    return null;
  }
  const lineOf = new Map<Group, LineBox>();
  for (const [line, unit] of gathered.lines) {
    if (unit.group.block === unit.block) lineOf.set(unit.group, line);
  }
  /** Whether the line of `block` is trimmed at a break on that side: by
   *  the nearest box about it that trims the side, where that is the
   *  container, or a box that clones its edges at the break with nothing
   *  of its own between it and the line. A box that trims the side and
   *  does not clone keeps it untrimmed, its trim being for its first line
   *  or its last alone (WPT's text-box-trim-multicol-004 and -005). */
  const trimmedBy = (block: Box, end: boolean): boolean => {
    for (let at: Box | null = block; at; at = at.parent) {
      if (at === box) return trims(box, end);
      if (trims(at, end)) {
        return (
          at.style.boxDecorationBreak === 'clone' &&
          !(end ? at.borderBottom + at.padBottom : at.borderTop + at.padTop)
        );
      }
    }
    return false;
  };
  const first = trims(box, false) ? firstFormattedLine(box) : null;
  const memo = new Map<number, number>();
  const amount = (i: number, end: boolean): number => {
    const key = end ? -1 - i : i;
    let by = memo.get(key);
    if (by === undefined) {
      by = 0;
      const group = groups[i];
      const line = group && lineOf.get(group);
      if (line && group.block) {
        const own =
          i === 0 && !end ? line === first : trimmedBy(group.block, end);
        if (own) by = columnLineTrim(fonts, line, group.block, end);
        // and the room an annotation past the line takes of the column, as
        // where a formatting context starts, but for what the line stands
        // down in its group already
        const past = marked && pastLine(line, group.block, fonts);
        if (past && !end && i > 0) {
          by -= Math.max(0, past.start - (line.y - group.top));
        } else if (past && end) {
          by -= Math.max(0, past.end - (group.bottom - line.y - line.height));
        }
      }
      memo.set(key, by);
    }
    return by;
  };
  return {
    trimStart: (at) => amount(at, false),
    trimEnd: (i) => amount(i, true),
  };
}

/** A box that clones its edges at a break, and the groups it starts and
 *  ends in. */
interface Cloned {
  box: Box;
  first: number;
  last: number;
  start: number;
  end: number;
}

/** What a break before a column clones: the boxes it falls inside that do,
 *  and what the column before it keeps at its foot for their end edges. */
interface Break {
  open: Cloned[];
  drop: number;
}

/**
 * The boxes a break may fall inside that clone their edges at one, with
 * what the breaks ask of them (`Clones`), and, once the columns are set,
 * what each break clones (`Break`). Null where none does, which leaves the
 * columns as `slice` has them.
 */
function clonesOf(
  gathered: Gathered,
  groups: Group[],
  trims: Pick<Clones, 'trimStart' | 'trimEnd'> | null = null,
): {
  edges: Clones;
  breaks(
    starts: number[],
    cut: boolean[],
    ats: number[],
  ): (Break | undefined)[];
} | null {
  if (!gathered.cloned.length && !gathered.repeats?.size) {
    return trims
      ? {
          edges: { start: () => 0, end: () => 0, ...trims },
          breaks: (starts) => starts.map(() => undefined),
        }
      : null;
  }
  const index = new Map<Group, number>();
  groups.forEach((group, i) => index.set(group, i));
  const list: Cloned[] = [];
  // a table that repeats its header or footer at a break inside it holds
  // room for them as a box that clones its edges does: the header's at the
  // head of each column after one, and the footer's at the foot of each
  // column before one, between the header and the footer
  for (const [table, { header, footer }] of gathered.repeats ?? []) {
    const span = gathered.spans.get(table);
    if (!span) continue;
    const spacing = table.style.borderSpacingY;
    const groupOf = (box: Box | null, end: boolean): number | undefined => {
      if (!box) return undefined;
      const unit = gathered.boxes.get(box);
      if (unit) return index.get(unit.group);
      const inner = gathered.spans.get(box);
      return (
        inner &&
        index.get(end ? (inner[1].ends ?? inner[1].group) : inner[0].group)
      );
    };
    // with no header, from the table's top: a footer group is gathered
    // where it is in the tree, which may be first, and laid out at the end
    let top = groups.findIndex((g) => g.top >= table.y - EPS);
    if (top < 0) top = 0;
    const first = header ? groupOf(header, true) : top;
    const footerAt = groupOf(footer, false);
    const last =
      footerAt !== undefined
        ? // the break before the footer itself among them, which its place at
          // every column's foot leaves no room for
          footerAt
        : index.get(span[1].ends ?? span[1].group);
    if (first === undefined || last === undefined || last < first) continue;
    list.push({
      box: table,
      first,
      last,
      start: header ? header.height + spacing : 0,
      end: footer ? footer.height + spacing : 0,
    });
  }
  for (const box of gathered.cloned) {
    const whole = gathered.boxes.get(box);
    const span = gathered.spans.get(box) ?? (whole && [whole, whole]);
    if (!span) continue;
    const first = index.get(span[0].group);
    const last = index.get(span[1].ends ?? span[1].group);
    if (first === undefined || last === undefined) continue;
    list.push({
      box,
      first,
      last,
      // a fieldset's own border after its first piece, which its rendered
      // legend is in (WPT's css-break/box-decoration-break-clone-025)
      start:
        ((legendsPlaced.any ? LEGEND_PLACE.get(box)?.border : undefined) ??
          box.borderTop) + box.padTop,
      end: box.borderBottom + box.padBottom,
    });
  }
  if (!list.length) {
    return trims
      ? {
          edges: { start: () => 0, end: () => 0, ...trims },
          breaks: (starts) => starts.map(() => undefined),
        }
      : null;
  }
  const open = (at: number, inside: boolean, y: number): Cloned[] =>
    list.filter(
      (c) =>
        (inside
          ? c.first <= at && c.box.y + c.box.height > y + EPS
          : c.first < at) && c.last >= at,
    );
  const sum = (
    at: number,
    inside: boolean,
    y: number,
    side: 'start' | 'end',
  ): number => {
    let total = 0;
    for (const c of open(at, inside, y)) total += c[side];
    return total;
  };
  return {
    edges: {
      start: (at, inside, y) => sum(at, inside, y, 'start'),
      end: (at, inside, y) => sum(at, inside, y, 'end'),
      ...trims,
    },
    breaks(starts, cut, ats) {
      const out: (Break | undefined)[] = [undefined];
      for (let k = 1; k < starts.length; k += 1) {
        const at = starts[k];
        const inside = cut[k];
        const here = open(at, inside, ats[k]);
        if (!here.length) {
          out.push(undefined);
          continue;
        }
        let drop = 0;
        for (const c of here) drop += c.end;
        out.push({ open: here, drop });
      }
      return out;
    },
  };
}

/**
 * The header group and the footer group of a table that are repeated at
 * each break that falls inside the table (CSS Tables 3, 9.4): its first
 * `table-header-group` and its first `table-footer-group`, where they say
 * `break-inside: avoid`, as Blink repeats them. Null where neither is,
 * or where the table is in a box that clips.
 */
function repeatedOf(
  table: Box,
): { header: Box | null; footer: Box | null } | null {
  // not inside a box that clips, between it and the columns: the room a
  // repeated group takes in a column is no room of that box's own height,
  // which Blink counts it against, and that box would run on past where it
  // ends (WPT's repeated-section-in-clipped-overflow-001)
  for (let at = table.parent; at && !at.style.columns; at = at.parent) {
    if (at.style.overflowX !== 'visible' || at.style.overflowY !== 'visible') {
      return null;
    }
  }
  let header: Box | null = null;
  let footer: Box | null = null;
  for (const child of table.children) {
    if (child.kind !== 'table-row-group') continue;
    if (child.style.breakInside !== 'avoid') continue;
    const display = child.style.display;
    if (display === 'table-header-group') header ??= child;
    else if (display === 'table-footer-group') footer ??= child;
  }
  return header || footer ? { header, footer } : null;
}

/** The tables columns break whose header group or footer group is painted
 *  again at each break (`repeatsOf`). */
export const REPEATED = new WeakMap<
  Box,
  { header: Box | null; footer: Box | null }
>();

/** A table's children in the order its layout stacks them: its captions
 *  at the top, its first header group, its other groups where they are, its
 *  first footer group, and its captions at the bottom (CSS 2.1 17.2, 17.4). */
function laidOrder(children: Box[]): Box[] {
  const header = children.find((c) => c.style.display === 'table-header-group');
  const footer = children.find((c) => c.style.display === 'table-footer-group');
  if (!header && !footer && !children.some((c) => c.kind === 'table-caption')) {
    return children;
  }
  const bottom = (c: Box) =>
    c.kind === 'table-caption' && c.style.captionSide === 'bottom';
  const middle = children.filter(
    (c) => c !== header && c !== footer && !bottom(c),
  );
  const top = middle.filter((c) => c.kind === 'table-caption');
  const rest = middle.filter((c) => c.kind !== 'table-caption');
  return [
    ...top,
    ...(header ? [header] : []),
    ...rest,
    ...(footer ? [footer] : []),
    ...children.filter(bottom),
  ];
}

/** How far its own `position: relative` offset and translation have moved a
 *  box from where the columns set it. */
function movedBy(box: Box): [number, number] {
  let [x, y] = transformed(box.style) ? translationOf(box) : [0, 0];
  if (box.style.position === 'relative') {
    const [dx, dy] = relativeOffset(box);
    x += dx;
    y += dy;
  }
  return [x, y];
}

/**
 * Where a table's header and footer groups are painted again, and how far
 * from where each was laid out: the header at the head of each of its pieces
 * after the one it is in, as far as its rows go on, and the footer at the
 * foot of each its rows are in before its own. A piece of a caption alone
 * has neither (WPT's css-break/table/repeated-section/captions.tentative).
 * Read as they are painted, since columns about the table's move its pieces
 * after they were cut (`moveNested`).
 */
export function repeatsOf(
  table: Box,
): { group: Box; dx: number; dy: number }[] {
  const repeat = REPEATED.get(table);
  const pieces = COLUMN_PIECES.get(table);
  if (!repeat || !pieces) return [];
  const { header, footer } = repeat;
  const out: { group: Box; dx: number; dy: number }[] = [];
  /** The piece a box starts in, or ends in. */
  const pieceOf = (box: Box, end: boolean): number => {
    const own = COLUMN_PIECES.get(box);
    const part = own?.[end ? own.length - 1 : 0] ?? box;
    const [dx, dy] = movedBy(box);
    const x = part.x - dx;
    const y = (end ? part.y + part.height : part.y) - dy;
    const k = pieces.findIndex(
      (p) =>
        x + part.width > p.x + EPS &&
        x < p.x + p.width - EPS &&
        (end
          ? y > p.y + EPS && y <= p.y + p.height + EPS
          : y >= p.y - EPS && y < p.y + p.height - EPS),
    );
    return k < 0 ? (end ? pieces.length - 1 : 0) : k;
  };
  const rows = laidOrder(table.children).filter(
    (c) => c.kind === 'table-row-group' || c.kind === 'table-row',
  );
  const body = rows.filter((c) => c !== header && c !== footer);
  if (!body.length) return out;
  const from = header ? pieceOf(header, false) : pieceOf(body[0], false);
  const to = footer
    ? pieceOf(footer, false)
    : pieceOf(body[body.length - 1], true);
  // each goes as far from its column's top, or foot, as the first is moved
  const above = header ? movedBy(header)[1] : 0;
  const below = footer ? movedBy(footer)[1] : 0;
  for (let k = from; k <= to; k += 1) {
    const piece = pieces[k];
    if (header && k > from) {
      out.push({
        group: header,
        dx: piece.x - pieces[from].x,
        dy: piece.y - header.y + above,
      });
    }
    if (footer && k < to) {
      out.push({
        group: footer,
        dx: piece.x - pieces[to].x,
        dy: piece.y + piece.height - footer.height - footer.y + below,
      });
    }
  }
  return out;
}

/** Whether a box is another or inside it. */
function within(box: Box, around: Box): boolean {
  for (let at: Box | null = box; at; at = at.parent) {
    if (at === around) return true;
  }
  return false;
}

/**
 * A multicol container's columns as its last layout set them: where each
 * starts down the strip, how tall they are, and how far a piece of the
 * strip is moved to each — past the last column, more of the same height,
 * as content past the container's columns goes on in more of them (8.2).
 */
export interface ColumnGeometry {
  container: Box;
  tops: number[];
  /** Where each column ends down the strip, where they are not all
   *  `height` tall: the rows of columns a spanner parts. */
  ends?: number[];
  height: number;
  dx(column: number): number;
  dy(column: number): number;
  /** The columns of all the rows, where these are those down to one row
   *  (`throughRow`). */
  all?: ColumnGeometry;
  /** Which of the container's rows a column is in (`COLUMN_BOXES`), and
   *  which of that row's columns it is. */
  rowAt?(column: number): [row: number, column: number];
  /** The columns themselves, where these are them as a box broken over them
   *  holds them (`heldStrip`). */
  base?: ColumnGeometry;
}

/** Whether two geometries are of the same columns (`ColumnGeometry.base`). */
export function sameColumns(a: ColumnGeometry, b: ColumnGeometry): boolean {
  return (a.base ?? a) === (b.base ?? b);
}

/** Move where a multicol container's columns are with it, down by `dy`:
 *  what is out of the flow in it is cut into them after the flow, which a
 *  frame of a vertical writing mode moves its content in place before. */
export function moveColumns(box: Box, dy: number): void {
  const geometry = GEOMETRY.get(box);
  if (!geometry) return;
  // and each of the rows its spanners part, which `lastRowTop` reads
  const rows = JOINED.get(geometry) ?? [];
  for (const { tops, ends } of [geometry, ...rows.map((r) => r.geometry)]) {
    for (let i = 0; i < tops.length; i += 1) tops[i] += dy;
    if (ends) for (let i = 0; i < ends.length; i += 1) ends[i] += dy;
  }
}

/** Whether a layout has set any columns, which a positioned box asks
 *  before it looks for any (`stripOf`). */
export const columnsSet = { any: false };

/** Each multicol container's columns, as its last layout set them. */
const GEOMETRY = new WeakMap<Box, ColumnGeometry>();

/**
 * The columns of the rows a multicol container's spanners part (CSS
 * Multi-column 1, 6), as one geometry: each row's content was laid out
 * down a strip that goes on from the row before's (`layoutRows`), as
 * Blink's flow thread goes on past a spanner, so a block a spanner breaks
 * is one block down it, and what is positioned in it is laid out against
 * all of it and cut into the columns of both rows (`cutIntoColumns`).
 * Each column where its row's strip had it and as tall as its row's are,
 * and past the last, more of the last row's.
 */
export function joinedGeometry(container: Box): ColumnGeometry {
  const parts: { from: number; geometry: ColumnGeometry }[] = [];
  const at = (c: number): [ColumnGeometry, number] | null => {
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      if (c >= parts[i].from || i === 0) {
        return [parts[i].geometry, c - parts[i].from];
      }
    }
    return null;
  };
  const geometry: ColumnGeometry = {
    container,
    tops: [],
    ends: [],
    height: 0,
    dx: (c) => {
      const found = at(c);
      return found ? found[0].dx(found[1]) : 0;
    },
    dy: (c) => {
      const found = at(c);
      return found ? found[0].dy(found[1]) : 0;
    },
  };
  JOINED.set(geometry, parts);
  return geometry;
}

const JOINED = new WeakMap<
  ColumnGeometry,
  { from: number; geometry: ColumnGeometry }[]
>();

/** The row of columns before a spanner that a positioned box goes on in
 *  (`throughRow`). */
const HELD_ROW = new WeakMap<Box, number>();

/** The last row of columns a box a spanner breaks has a piece in, though
 *  there be nothing in it there, and the columns those rows are of. */
const LAST_ROW = new WeakMap<Box, { geometry: ColumnGeometry; row: number }>();

/** Note that the last row laid out so far holds a piece of a box a spanner
 *  breaks (`throughRow`). */
export function noteLastRow(box: Box, geometry: ColumnGeometry): void {
  const row = (JOINED.get(geometry)?.length ?? 0) - 1;
  if (row >= 0) LAST_ROW.set(box, { geometry, row });
}

/** The row of columns a point down the strip is in, where spanners part a
 *  container's columns into rows: at a row's foot, the one it ends. */
function rowAtFoot(geometry: ColumnGeometry, y: number): number {
  const rows = JOINED.get(geometry) ?? [];
  let r = 0;
  while (r + 1 < rows.length && rows[r + 1].geometry.tops[0] < y - EPS) r += 1;
  return r;
}

/**
 * The columns as an offset from the start of a containing block counts down
 * them: a whole column's height each from there, as Blink measures how much
 * of the block each column took, though a break ended the flow sooner in
 * one. A box with no offset down is where the flow has it, and one from the
 * end of a block its content sizes from where that ended.
 */
function offsetFrom(
  box: Box,
  containing: Box,
  strip: { geometry: ColumnGeometry; y: number; height: number },
): ColumnGeometry {
  const { geometry } = strip;
  const { tops, height } = geometry;
  // rows of columns have a height of their own each
  if (geometry.rowAt || tops.length < 2 || !(height >= 1)) return geometry;
  const { top, bottom } = box.style;
  if (top === AUTO && (bottom === AUTO || !heightOwn(containing))) {
    return geometry;
  }
  let c = 0;
  while (c + 1 < tops.length && tops[c + 1] <= strip.y + EPS) c += 1;
  const on = tops.map((_, k) => tops[c] + (k - c) * height);
  if (on.every((at, k) => Math.abs(at - tops[k]) <= EPS)) return geometry;
  const last = tops.length - 1;
  return {
    ...geometry,
    tops: on,
    ends: undefined,
    dy: (k) => geometry.dy(k) + tops[Math.min(k, last)] - on[Math.min(k, last)],
    all: geometry.all ?? geometry,
  };
}

/**
 * The columns a positioned box is cut into: down to the row its containing
 * block ends in, and past that row's last column in more beside it. A
 * spanner ends the row, and what is below it is of blocks the box is not in,
 * so the row after is no place for the box to go on in, as Blink has it
 * (WPT's css-multicol/column-balancing-with-span-and-oof-001). One whose
 * containing block the spanner breaks goes on in both its rows. `strip` is
 * the containing block's place down the strip.
 */
export function throughRow(
  box: Box,
  containing: Box,
  strip: { geometry: ColumnGeometry; y: number; height: number },
): ColumnGeometry {
  const { geometry } = strip;
  const rows = JOINED.get(geometry);
  if (!rows || rows.length < 2) {
    HELD_ROW.delete(box);
    return offsetFrom(box, containing, strip);
  }
  // the row of the box it is in, where that is a positioned box itself,
  // whose end down the strip is no place in the flow
  let row = -1;
  for (let at: Box | null = containing; at && row < 0; at = at.parent) {
    if (at === geometry.container) break;
    row = HELD_ROW.get(at) ?? (at.outOfFlow ? rows.length - 1 : -1);
  }
  if (row < 0) {
    const last = LAST_ROW.get(containing);
    row =
      last?.geometry === geometry
        ? last.row
        : Math.max(
            rowAtFoot(geometry, strip.y + strip.height),
            startRow(rows, strip.y),
          );
  }
  HELD_ROW.set(box, row);
  if (row >= rows.length - 1) return geometry;
  const { from, geometry: own } = rows[row];
  const made = rows[row + 1].from;
  return {
    container: geometry.container,
    tops: geometry.tops.slice(0, made),
    ends: geometry.ends?.slice(0, made),
    height: own.height,
    dx: (c) => (c < made ? geometry.dx(c) : own.dx(c - from)),
    dy: (c) => (c < made ? geometry.dy(c) : own.dy(c - from)),
    all: geometry,
  };
}

/** Where down the strip the last row a positioned box goes on into starts,
 *  once `throughRow` has said which that is. */
export function lastRowTop(box: Box, geometry: ColumnGeometry): number {
  const row = HELD_ROW.get(box);
  const rows = JOINED.get(geometry);
  return row !== undefined && rows?.[row]
    ? rows[row].geometry.tops[0]
    : Infinity;
}

/** The row a block that starts at a point down the strip starts in: at a
 *  row's top, that row. */
function startRow(
  rows: { from: number; geometry: ColumnGeometry }[],
  y: number,
): number {
  let r = 0;
  while (r + 1 < rows.length && rows[r + 1].geometry.tops[0] <= y + EPS) r += 1;
  return r;
}

/** Add a row's columns to the geometry of all the rows (`joinedGeometry`),
 *  and answer that. */
function joinGeometry(
  into: ColumnGeometry,
  own: ColumnGeometry,
): ColumnGeometry {
  const parts = JOINED.get(into);
  if (!parts) return own;
  parts.push({ from: into.tops.length, geometry: own });
  for (const top of own.tops) {
    into.tops.push(top);
    into.ends!.push(top + own.height);
  }
  into.height = own.height;
  return into;
}

/** How far columns moved a box from where the strip had it, and where it
 *  was — what is out of the flow inside the columns is laid out against
 *  (CSS Anchor Positioning 1, 2: a box inside the fragmentation context
 *  sees what is in it unfragmented). */
interface StripPlace {
  geometry: ColumnGeometry;
  dx: number;
  dy: number;
  width: number;
  height: number;
}
const STRIP = new WeakMap<Box, StripPlace>();

/** The size a box the columns took apart had in the strip, before they
 *  cut it: what a page reads as its used width and height (CSSOM 9, as
 *  Chrome answers for a fragmented box), which its border box, the union
 *  of its pieces, is not. Undefined for a box no columns cut. */
export function stripSize(
  box: Box,
): { width: number; height: number } | undefined {
  const pieces = COLUMN_PIECES.get(box);
  if (!pieces || pieces.length < 2) return undefined;
  const p = STRIP.get(box);
  return p && { width: p.width, height: p.height };
}

/** Note where the strip of `geometry`'s columns had a box the columns took
 *  apart some other way than `place` does: a block a spanner breaks, its
 *  rows one after another down the strip (`layoutRows`). */
export function setStripPlace(
  box: Box,
  geometry: ColumnGeometry,
  dx: number,
  dy: number,
  width: number,
  height: number,
): void {
  STRIP.set(box, { geometry, dx, dy, width, height });
}

/** Where an out-of-flow box's static position was from the corner of the
 *  box it is from, in the strip, before columns moved it (`place`). */
const STRIP_STATIC = new WeakMap<
  Box,
  {
    x: number;
    y: number;
    right: number;
    /** The column the position is in, and how far that moved it. */
    column?: number;
    dy?: number;
  }
>();

/** Forget where columns had an out-of-flow box's static position, as a
 *  layout places it anew (`placeStatic`). */
export function forgetStripStatic(box: Box): void {
  STRIP_STATIC.delete(box);
}

/** Move where an out-of-flow box's static position is from the box it is
 *  from, in the strip, by `dy`: a box a spanner breaks is in the strip as
 *  its first row has it, and what was laid out in a later row stood from
 *  where that row had it (`layoutRows`). */
export function restateStripStatic(box: Box, dy: number): void {
  const at = box.staticPosition;
  if (!at || at.inside || Math.abs(dy) <= EPS) return;
  const kept = STRIP_STATIC.get(box) ?? { x: at.x, y: at.y, right: at.right };
  STRIP_STATIC.set(box, { ...kept, y: kept.y + dy });
}

/**
 * Where a box inside a multicol container's columns is in the strip they
 * were cut from — its border box, unfragmented — and those columns; null
 * for a box in no columns. A multicol container is in the columns around
 * it, and not in its own, and a box that spans them, and what is in it, in
 * none.
 */
export function stripOf(box: Box): {
  geometry: ColumnGeometry;
  x: number;
  y: number;
  width: number;
  height: number;
} | null {
  let place: StripPlace | null = null;
  let placed: Box | null = null;
  // the nearest multicol container strictly above
  let geometry: ColumnGeometry | null = null;
  for (let at: Box | null = box; at; at = at.parent) {
    // a spanner, and what is in it, is across the columns and in none
    if (at.style.columnSpan && isSpanner(at)) return null;
    if (at !== box) {
      const g = GEOMETRY.get(at);
      if (g) {
        geometry = g;
        break;
      }
    }
  }
  if (!geometry) return null;
  // and the nearest box between that its columns moved, the box itself
  // among them: a place an earlier layout's columns gave one is none of
  // theirs
  for (
    let at: Box | null = box;
    at && at !== geometry.container && !place;
    at = at.parent
  ) {
    const p = STRIP.get(at);
    if (!p || !sameColumns(p.geometry, geometry)) continue;
    place = p;
    placed = at;
    geometry = p.geometry;
  }
  if (!place) {
    return {
      geometry,
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
    };
  }
  const own = placed === box;
  return {
    geometry,
    x: box.x - place.dx,
    y: box.y - place.dy,
    width: own ? place.width : box.width,
    height: own ? place.height : box.height,
  };
}

/** Where a geometry's column starts down the strip, past the last the flow
 *  came to too. */
function topIn({ tops, height }: ColumnGeometry, c: number): number {
  const n = tops.length;
  return c < n ? tops[c] : tops[n - 1] + (c - n + 1) * height;
}

/** The column a place down a strip is in: where what starts there is, or
 *  what ends there. */
export function columnIn(g: ColumnGeometry, y: number, end = false): number {
  const slack = end ? -EPS : EPS;
  let c = 0;
  while (c + 1 < MOST_COLUMNS && topIn(g, c + 1) <= y + slack) c += 1;
  return c;
}

/** Where a place down the strip of one geometry is down that of another of
 *  the same columns (`heldStrip`): the same place on the page. */
export function acrossBreaks(
  y: number,
  from: ColumnGeometry,
  to: ColumnGeometry,
  end = false,
): number {
  if (from === to) return y;
  const c = columnIn(from, y, end);
  return y + from.dy(c) - to.dy(c);
}

/**
 * Where a box broken over columns is down their strip as what is positioned
 * in it is placed in it: as tall as its pieces are together, and each column
 * down the strip from as far into the box as the pieces before it came to
 * (CSS Fragmentation 3, 4.1: the containing block is all of the box's
 * fragments one after another). The strip itself is the flow with no breaks
 * in it, and a break that pushes a box on to the next column leaves room at
 * the foot of the one before, which the box's piece there takes in: `top:
 * 20px` in a box whose first child is 20px tall and whose second went on to
 * the next column is under the first, as in every engine, where the strip
 * has the second there (WPT's css-break/flexbox/multi-line-row-flex-
 * fragmentation-018). The strip as it is where no break left any.
 */
export function heldStrip(
  box: Box,
  strip: NonNullable<ReturnType<typeof stripOf>>,
): NonNullable<ReturnType<typeof stripOf>> {
  const g = strip.geometry;
  const pieces = columned.any ? COLUMN_PIECES.get(box) : undefined;
  // rows of columns a spanner parts are of heights of their own, and a piece
  // whose edges are cloned is a box of its own
  if (!pieces || pieces.length < 2 || pieces[0].cloned || (g.ends && !g.base)) {
    return strip;
  }
  // the column of the first piece, which it was moved across to
  let first = columnIn(g, strip.y);
  const across = pieces[0].x - strip.x;
  for (let c = first; c >= 0; c -= 1) {
    if (Math.abs(g.dx(c) - across) <= EPS) {
      first = c;
      break;
    }
  }
  const last = first + pieces.length - 1;
  const tops: number[] = [];
  const ends: number[] = [];
  for (let c = 0; c <= first; c += 1) tops.push(topIn(g, c));
  let y = strip.y;
  let moved = false;
  for (let i = 1; i < pieces.length; i += 1) {
    y += pieces[i - 1].height;
    tops.push(y);
    if (Math.abs(y - topIn(g, first + i)) > EPS) moved = true;
  }
  const height = y + pieces[pieces.length - 1].height - strip.y;
  if (!moved) {
    if (Math.abs(height - strip.height) <= EPS) return strip;
    return { ...strip, height };
  }
  for (let c = 0; c <= last; c += 1) {
    ends.push(c >= first && c < last ? tops[c + 1] : tops[c] + g.height);
  }
  const held: ColumnGeometry = {
    container: g.container,
    base: g.base ?? g,
    tops,
    ends,
    height: g.height,
    dx: g.dx,
    dy: (c) => (c <= first ? g.dy(c) : g.dy(c) + topIn(g, c) - topIn(held, c)),
  };
  return { ...strip, geometry: held, height };
}

/**
 * Note where the strip had each box a frame holds in the columns of a
 * multicol container, before the frame is put back across (`reflectFrame`),
 * or a container holds, before the columns about it cut its rows
 * (`setNested`), and answer what keeps those places after it: neither moves
 * a box in the strip, and a place is kept as how far the box is from it
 * (`StripPlace`). Of `box` itself too where `inside` is the
 * columns it is in. What is out of the flow is placed after the frame, and
 * is in none yet.
 */
export function noteStrips(box: Box, inside?: ColumnGeometry): () => void {
  const noted: {
    box: Box;
    geometry: ColumnGeometry;
    x: number;
    from: number;
    width: number;
    height: number;
  }[] = [];
  const note = (at: Box): void => {
    const strip = stripOf(at);
    if (!strip) return;
    const { geometry, width, height } = strip;
    noted.push({
      box: at,
      geometry,
      x: strip.x,
      from: strip.y - geometry.tops[0],
      width,
      height,
    });
  };
  // and each line, which an inline box's fragments are read from
  // (`stripShiftOf`)
  const lines: [LineBox, ColumnGeometry, number, number][] = [];
  if (inside) note(box);
  const stack: [Box, ColumnGeometry | null][] = [[box, inside ?? null]];
  while (stack.length) {
    const [at, held] = stack.pop()!;
    const columns = GEOMETRY.get(at) ?? held;
    for (const line of (columns && at.lines) || []) {
      const moved = LINE_SHIFTS.get(line);
      lines.push([
        line,
        columns!,
        line.x - (moved?.dx ?? 0),
        line.y - (moved?.dy ?? 0) - columns!.tops[0],
      ]);
    }
    for (const child of at.children) {
      if (child.outOfFlow || child.kind === 'text' || child.kind === 'break') {
        continue;
      }
      if (columns) note(child);
      stack.push([child, columns]);
    }
  }
  return () => {
    for (const { box: at, geometry, x, from, width, height } of noted) {
      const dx = at.x - x;
      const dy = at.y - (geometry.tops[0] + from);
      STRIP.set(at, { geometry, dx, dy, width, height });
    }
    for (const [line, geometry, x, from] of lines) {
      const dy = line.y - (geometry.tops[0] + from);
      LINE_SHIFTS.set(line, { dx: line.x - x, dy });
    }
  };
}

/** Where a box's static position is in the strip (`stripOf`), from the
 *  box it is from: its corner there, and the position from it. */
export function stripStatic(
  box: Box,
  /** The columns it is wanted down the strip of, where that is another
   *  than the box's own (`heldStrip`). */
  into?: ColumnGeometry,
): {
  fromX: number;
  fromY: number;
  x: number;
  y: number;
  right: number;
} | null {
  const at = box.staticPosition;
  if (!at || at.inside) return null;
  const from = stripOf(at.from);
  const kept = STRIP_STATIC.get(box);
  if (!from) return null;
  const o = kept ?? at;
  const g = from.geometry;
  let y = o.y;
  if (into && into !== g) {
    const c = kept?.column ?? columnIn(g, from.y);
    y += (kept?.dy ?? g.dy(c)) - into.dy(c);
  }
  return { fromX: from.x, fromY: from.y, x: o.x, y, right: o.right };
}

/**
 * Set an out-of-flow box laid out in the strip of `geometry`'s columns in
 * them (CSS Fragmentation 3): moved whole to the column its top is in where
 * it fits there, and otherwise cut where each column ends, its pieces kept
 * beside it as a block's are (`COLUMN_PIECES`). Its strip place is kept for
 * what is positioned against it, and for an anchor reference to it.
 * `move` moves it, and what it holds, but for `stays`. Answers how much
 * taller a box its content sizes is for what a break in it pushed on.
 */
/**
 * A column that holds only what is positioned holds something, which the
 * rules between columns are drawn beside (CSS Multi-column 1, 4.3): what is
 * positioned is cut into them after the flow set them (WPT's css-break/
 * out-of-flow-in-multicolumn-109: a box positioned 300px tall in three
 * columns of 100px, which the flow leaves empty). In the row the column is
 * in, where spanners or the columns about the container make several (WPT's
 * css-break/out-of-flow-in-multicolumn-097, css-multicol/multicol-nested-
 * column-rule-002): the rows `column-wrap` sets keep the columns their flow
 * holds.
 */
function holdColumns(geometry: ColumnGeometry, last: number): void {
  const at = rowOfColumn(geometry, Math.min(last, MOST_COLUMNS - 1));
  const row = at && COLUMN_BOXES.get(geometry.container)?.[at[0]];
  if (!row || row.wrap) return;
  for (let k = row.lefts.length; k <= at[1]; k += 1) {
    row.lefts.push(row.every.left + k * row.every.step);
  }
  if (row.every.count < row.lefts.length) row.every.count = row.lefts.length;
}

/** Which of its container's rows a column is in (`COLUMN_BOXES`), and which
 *  of that row's columns it is. */
function rowOfColumn(
  geometry: ColumnGeometry,
  column: number,
): [row: number, column: number] | null {
  const parts = JOINED.get(geometry);
  if (!parts?.length) return geometry.rowAt?.(column) ?? null;
  let part = parts[0];
  for (const p of parts) if (p.from <= column) part = p;
  return part.geometry.rowAt?.(column - part.from) ?? null;
}

/** Whether a box between a box and the multicol container it is cut into
 *  the columns of clips its overflow down the strip, which cuts what the
 *  box shows in columns past its own: those hold no columns
 *  (`holdColumns`; WPT's css-break/overflow-clip-024). One that clips only
 *  across lets it run on into them (out-of-flow-in-multicolumn-109). */
function clippedWithin(box: Box, container: Box): boolean {
  for (let at = box.parent; at && at !== container; at = at.parent) {
    if (at.style.overflowY !== 'visible') return true;
  }
  return false;
}

/** The columns as what overflows a box that ends in column `c` of `to` goes
 *  on in them: from the foot of each to the next one's head, where the flow
 *  after the box may start that lower, past a margin the break dropped (WPT's
 *  css-break/margin-at-break-005), and a lane of a row starts each where its
 *  own part of it does. */
function runningOn(to: Placing, c: number): ColumnGeometry {
  const { geometry } = to;
  const { tops, height } = geometry;
  const on = to.tops.slice();
  for (let k = c + 1; k < on.length; k += 1) {
    on[k] = on[k - 1] + to.room(k - 1) - to.tops[k - 1];
  }
  if (
    on.length === tops.length &&
    on.every((top, k) => Math.abs(top - tops[k]) <= EPS)
  ) {
    return geometry;
  }
  const extended = (at: number[], k: number): number =>
    k < at.length ? at[k] : at[at.length - 1] + (k - at.length + 1) * height;
  return {
    ...geometry,
    tops: on,
    ends: on.map((top, k) => top + to.room(k) - to.tops[k]),
    dy: (k) =>
      (k < to.tops.length
        ? to.dy(k) + to.tops[k]
        : geometry.dy(k) + extended(tops, k)) - extended(on, k),
  };
}

/** How far down the strip each of a block's lines of text goes, where columns
 *  cut it (`cutIntoColumns`): none is cut itself, so one that a column's foot
 *  falls in starts the next column, and those after it follow. */
function linePushes(
  box: Box,
  topOf: (column: number) => number,
  endOf: (column: number) => number,
  held: (y: number) => number,
  clip: number,
  /** Whether the first stays in the column it starts in. */
  pinned: boolean,
): number[] {
  const lines = box.lines ?? [];
  const pushes: number[] = [];
  const orphans = Math.min(box.style.orphans, lines.length);
  const widows = Math.min(box.style.widows, lines.length);
  let by = 0;
  // the column the lines are in, and the first of them in it
  let column = -1;
  let head = 0;
  for (let n = 0; n < lines.length; n += 1) {
    const { height } = lines[n];
    const y = lines[n].y + by;
    let k = 0;
    while (k + 1 < MOST_COLUMNS && topOf(k + 1) <= held(y) + EPS) k += 1;
    pushes[n] = by;
    const cut =
      k + 1 < MOST_COLUMNS &&
      y + height > endOf(k) + EPS &&
      y > topOf(k) + EPS &&
      y + height <= clip + EPS &&
      height <= endOf(k + 1) - topOf(k + 1) + EPS &&
      (n > 0 || !pinned);
    const broken = cut || (n > 0 && k > column);
    column = cut ? k + 1 : k;
    if (!broken) continue;
    let at = n;
    if (head === 0 && n < orphans && !pinned) at = 0;
    else if (lines.length - n < widows) {
      at = Math.min(n, Math.max(head + 1, orphans, lines.length - widows));
    }
    by += topOf(column) - (lines[at].y + by);
    for (let m = at; m <= n; m += 1) pushes[m] = by;
    head = at;
  }
  return pushes;
}

/** Drops the pieces a box, and what it holds in its flow, were cut into. */
function forgetPieces(box: Box): void {
  COLUMN_PIECES.delete(box);
  for (const child of box.children) {
    if (child.outOfFlow || child.kind === 'text' || child.kind === 'break') {
      continue;
    }
    forgetPieces(child);
  }
}

export function cutIntoColumns(
  box: Box,
  geometry: ColumnGeometry,
  move: (box: Box, dx: number, dy: number) => void,
  /** Where down the strip a box around it that clips its overflow, an
   *  `overflow: clip` one, ends: what reaches past it stays in the column
   *  that box ends in, clipped there, and goes into none after (WPT's
   *  css-break/overflow-clip-014). */
  clip = Infinity,
  /** Where down the strip the box of a height of its own ends that this
   *  is the first content of, or its containing block (`overflowAt`):
   *  where that is in the column this starts in, so is what cannot break
   *  first in it, however far it hangs out (`Unit.pinned`). */
  overflow = Infinity,
): number {
  const { tops, height, ends } = geometry;
  // its place is kept in the columns of every row
  const all = geometry.all ?? geometry;
  if (!(height >= 1)) return 0;
  // a point past the clip is taken for one just above it
  const held = (y: number): number => Math.min(y, clip - 2 * EPS);
  const topOf = (c: number) =>
    c < tops.length
      ? tops[c]
      : tops[tops.length - 1] + (c - tops.length + 1) * height;
  const endOf = (c: number) =>
    ends && c < ends.length ? ends[c] : topOf(c) + height;
  let c = 0;
  while (c + 1 < MOST_COLUMNS && topOf(c + 1) <= held(box.y) + EPS) c += 1;
  // a box of no height where a column of the flow's ends stays in it, as
  // Blink keeps one, and one where a column only it has would end is at the
  // next one's top (WPT's css-break/out-of-flow-in-multicolumn-024)
  if (
    c > 0 &&
    c <= tops.length &&
    !(box.height > 0) &&
    Math.abs(endOf(c - 1) - box.y) <= EPS
  ) {
    c -= 1;
    AT_FOOT.add(box);
  } else AT_FOOT.delete(box);
  const was = { x: box.x, y: box.y, width: box.width, height: box.height };
  // moved whole only where all it holds in its flow is in the column too:
  // a box short enough for one, whose content runs on past it, is cut by
  // what runs on, as Blink fragments an out-of-flow box's overflow (WPT's
  // css-break/out-of-flow-in-multicolumn-002)
  // — and one no break may fall inside of is in that column whole, hanging
  // out of it, as Blink has it: what is out of the flow is not moved on to
  // the next (WPT's css-multicol/abspos-size-contained-in-inline-
  // containing-block-balanced)
  if (
    Math.min(flowReach(box), clip) <= endOf(c) + EPS ||
    (box.outOfFlow &&
      (box.kind === 'replaced' ||
        scrolls(box.style) ||
        contained(box, CONTAIN_SIZE)))
  ) {
    // and none of it in pieces an earlier cut made: a container balanced
    // over what is positioned in it is laid out a second time, taller
    // (`stripReach`), where the box cut in two the first time fits one
    // column, and kept its pieces (WPT's css-break/out-of-flow-in-
    // multicolumn-084)
    if (columned.any) forgetPieces(box);
    const dx = geometry.dx(c);
    const dy = geometry.dy(c);
    STRIP.set(box, {
      geometry: all,
      dx,
      dy,
      width: was.width,
      height: was.height,
    });
    if (dx || dy) move(box, dx, dy);
    if (box.outOfFlow && !clippedWithin(box, geometry.container)) {
      holdColumns(geometry, c);
    }
    return 0;
  }
  const pieces: ColumnPiece[] = [];
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  /** Cut the box at its columns' feet, as tall as `tall`. */
  const cutAt = (tall: number): void => {
    pieces.length = 0;
    x1 = Infinity;
    y1 = Infinity;
    x2 = -Infinity;
    y2 = -Infinity;
    // a box of no height keeps a piece in its own column, whatever runs on
    // out of it: with none it has no rect (WPT's css-break/overflowing-block-003)
    for (
      let k = c;
      k === c || topOf(k) < Math.min(was.y + tall, clip) - EPS;
      k += 1
    ) {
      const from = Math.max(was.y, topOf(k));
      const until = Math.min(was.y + tall, endOf(k));
      const piece: ColumnPiece = {
        x: was.x + geometry.dx(k),
        y: from + geometry.dy(k),
        width: was.width,
        height: Math.max(0, until - from),
        wholeY: was.y + geometry.dy(k),
        wholeHeight: tall,
      };
      pieces.push(piece);
      x1 = Math.min(x1, piece.x);
      y1 = Math.min(y1, piece.y);
      x2 = Math.max(x2, piece.x + piece.width);
      y2 = Math.max(y2, piece.y + piece.height);
      if (pieces.length >= MOST_COLUMNS) break;
    }
  };
  cutAt(was.height);
  // a multicol container in it whose rows end where these columns do, which
  // moves what it holds by where each is down the strip (`columnsAbout`)
  const nested = NESTED_ROWS.has(box);
  if (nested) {
    const tops: number[] = [];
    const reach = flowReach(box);
    do tops.push(topOf(tops.length));
    while (
      tops.length < MOST_COLUMNS &&
      topOf(tops.length) < Math.min(reach, clip) - EPS
    );
    setNested(box, { tops, dx: geometry.dx, dy: geometry.dy });
  }
  // what it holds cut as it is, each piece in the column it reaches down
  // the strip: its in-flow boxes, and its lines a line at a time (what is
  // out of the flow in it is laid out after it, and cut by itself)
  // — and, where they went to more than one column, painted a row of
  // each layout at a time, as the columns' own flow has them (`rowsOf`):
  // a layout is drawn whole from its first line otherwise, and its lines
  // in a later column with it (WPT's anchor-position-inline-004)
  const lines = nested ? [] : (box.lines ?? []);
  // what cannot break and does not fit in what is left of its column goes on
  // whole at the next column's top, pushing what comes after it, and hangs
  // out of that column where it is taller; and what comes after it starts
  // the one after (CSS Fragmentation 3, 4.1; WPT's css-break/
  // out-of-flow-in-multicolumn-012). But what is first in a box of a height
  // of its own that ends in the column stays there, as in the flow (WPT's
  // css-break/tall-content-inside-constrained-block-003 to -007)
  const pin = Math.min(
    overflow,
    constrained(box) ? was.y + was.height : Infinity,
  );
  const pinned = pin <= endOf(c) + EPS;
  const columnOf = new Map<LineBox, number>();
  // and so does a line of text, by as much as those after it with it: no
  // line is cut (WPT's css-break/out-of-flow-in-multicolumn-093)
  // — with as many of those before it as `orphans` and `widows` ask for
  // (CSS Fragmentation 3, 4.3)
  const pushes = lines.some((line) => line.atomics.length)
    ? null
    : linePushes(box, topOf, endOf, held, clip, pinned);
  for (const [n, line] of lines.entries()) {
    const down = pushes?.[n] ?? 0;
    let k = 0;
    while (k + 1 < MOST_COLUMNS && topOf(k + 1) <= held(line.y + down) + EPS) {
      k += 1;
    }
    columnOf.set(line, k);
    shiftLine(line, geometry.dx(k), geometry.dy(k) + down);
  }
  if (new Set(columnOf.values()).size > 1) {
    COLUMN_LINES.add(lines);
    rowsIn(lines, (line) => columnOf.get(line));
  }
  let led = false;
  let lift = 0;
  // where each child ended down the strip, and how far what a break pushed
  // on had moved what comes after it by then
  const pushed: { y: number; by: number }[] = [];
  for (const child of nested ? [] : box.children) {
    if (child.outOfFlow || child.kind === 'text' || child.kind === 'break') {
      continue;
    }
    const ended = child.y + child.height;
    if (Math.abs(lift) > EPS) move(child, 0, -lift);
    // one whose rows these columns cut breaks at each column's foot
    if (whole(child) && child.height > 0 && !NESTED_ROWS.has(child)) {
      let k = 0;
      while (k + 1 < MOST_COLUMNS && topOf(k + 1) <= held(child.y) + EPS) {
        k += 1;
      }
      if (child.y + child.height > endOf(k) + EPS && child.y < endOf(k) - EPS) {
        // `break-inside: avoid` keeps whole only what fits a column
        const lone = whole(child, false) && !sliceable(child);
        if (
          child.y > topOf(k) + EPS &&
          (led || !pinned) &&
          (lone || child.height <= endOf(k + 1) - topOf(k + 1) + EPS)
        ) {
          const push = topOf(k + 1) - child.y;
          move(child, 0, push);
          lift -= push;
          k += 1;
        }
        const end = endOf(k);
        if (lone && child.y + child.height > end + EPS) {
          if (columned.any) forgetPieces(child);
          const dx = geometry.dx(k);
          const dy = geometry.dy(k);
          STRIP.set(child, {
            geometry: all,
            dx,
            dy,
            width: child.width,
            height: child.height,
          });
          lift += child.y + child.height - end;
          if (dx || dy) move(child, dx, dy);
          led = true;
          pushed.push({ y: ended, by: -lift });
          continue;
        }
      }
    }
    lift -= cutIntoColumns(child, geometry, move, clip, led ? Infinity : pin);
    if (child.height > 0) led = true;
    pushed.push({ y: ended, by: -lift });
  }
  lift -= pushes?.[pushes.length - 1] ?? 0;
  // and a box whose content sets its height ends where its content does,
  // which what hung out of its columns lifted (WPT's css-break/
  // tall-content-inside-constrained-block-004)
  const grown =
    Math.abs(lift) > EPS && box.style.height === AUTO && !box.style.heightSize
      ? Math.max(-was.height, -lift)
      : 0;
  if (grown) cutAt(was.height + grown);
  // the columns it has a piece in, once what hangs out of one is in no other
  // (WPT's css-break/out-of-flow-in-multicolumn-105)
  if (box.outOfFlow && !clippedWithin(box, geometry.container)) {
    holdColumns(geometry, c + pieces.length - 1);
  }
  COLUMN_PIECES.set(box, pieces);
  columned.any = true;
  forgetOwnLayout(box);
  // what is out of the flow in it stands where the columns have the place it
  // would have been in the flow, as in a block of theirs (`place`): kept
  // from this box's corner, a box fixed to the viewport after what a
  // positioned box holds stood as far under its first column as down the
  // strip (WPT's css-multicol/fixedpos-static-pos-with-viewport-cb-001)
  for (const child of box.children) {
    const at = child.staticPosition;
    if (!child.outOfFlow || !at || at.inside || at.from !== box) continue;
    let y = was.y + at.y;
    // under what comes before it, which a break may have pushed on
    const under = pushed.filter((p) => p.y <= y + EPS).pop();
    if (under) y += under.by;
    let k = 0;
    if (lines.length) {
      let on = lines[0];
      let least = -Infinity;
      for (const line of lines) {
        // where it stood before it was moved to its column
        const stood = line.y - geometry.dy(columnOf.get(line)!);
        if (stood <= y + EPS && stood >= least) {
          on = line;
          least = stood;
        }
      }
      k = columnOf.get(on)!;
    } else {
      // at a break it is in the column the break ends (`columnAt`)
      while (k + 1 < MOST_COLUMNS && topOf(k + 1) < y - EPS) k += 1;
    }
    STRIP_STATIC.set(child, {
      x: at.x,
      y: y - was.y,
      right: at.right,
      column: k,
      dy: geometry.dy(k),
    });
    const width = at.right - at.x;
    at.x = was.x + at.x + geometry.dx(k) - x1;
    at.right = at.x + width;
    at.y = y + geometry.dy(k) - y1;
  }
  box.x = x1;
  box.y = y1;
  box.width = x2 - x1;
  box.height = y2 - y1;
  STRIP.set(box, {
    geometry: all,
    dx: x1 - was.x,
    dy: y1 - was.y,
    width: was.width,
    height: was.height + grown,
  });
  return grown;
}

interface Placing {
  geometry: ColumnGeometry;
  gathered: Gathered;
  /** Where each column starts, down the strip. */
  tops: number[];
  height: number;
  dx(column: number): number;
  dy(column: number): number;
  /** Where the room for content in a column ends down the strip: its foot,
   *  less the end edges the break after it clones. */
  room(column: number): number;
  /** What the break before each column clones, where any does. */
  breaks?: (Break | undefined)[];
  /** What places what a box holds, where it is not this: a box whose room
   *  a break took some of has what follows it moved up in the column its
   *  content ends in, and not its content (`Room`). */
  holds?: Map<Box, Placing>;
  /** Where each unit of a row of boxes side by side was set (`Parallel`),
   *  and, for a placing of one lane's, which lane it is and the placing of
   *  the columns it is made from (`lanePlacing`). */
  lanes?: Map<Unit, LanePlace>;
  lane?: Map<number, number>;
  base?: Placing;
  /** How far down the strip what cannot break hangs out of each column. */
  hang?: number[];
}

/** Whether a unit under a margin does not fit a column `height` tall with it
 *  (`splitLeads`). */
function leads(unit: Unit, height: number): boolean {
  const over = (unit.lead ?? unit.top) - unit.top;
  if (!(over > EPS)) return false;
  return unit.sliced
    ? over >= height - EPS
    : unit.bottom - unit.top > height + EPS;
}

/** Parts the margin over the first thing in a box from that thing, in columns
 *  `height` tall that do not hold the two together: the box starts where it
 *  did, and what is in it goes on to the next column, the rest of the margin
 *  truncated, as Blink breaks there for want of a better place (CSS
 *  Fragmentation 3, 4.4 and 5.2; WPT's css-break/table/caption-margin-005). */
function splitLeads(gathered: Gathered, height: number): void {
  const parted = new Map<Unit, Unit>();
  for (const unit of gathered.units) {
    const { lead, top } = unit;
    if (lead === undefined || !leads(unit, height)) continue;
    const over: Unit = made({
      top,
      bottom: top + Math.min(height, lead - top),
      block: null,
      sliced: false,
      size: 0,
      end: 0,
      group: NO_GROUP,
      forced: unit.forced,
      avoid: unit.avoid,
      parted: unit.parted,
    });
    unit.top = lead;
    unit.size = unit.bottom - lead;
    unit.forced = undefined;
    unit.avoid = undefined;
    parted.set(unit, over);
  }
  if (!parted.size) return;
  gathered.units = gathered.units.flatMap((unit) => {
    const over = parted.get(unit);
    return over ? [over, unit] : [unit];
  });
  for (const set of gathered.sets ?? []) {
    set.lanes = set.lanes.map((lane) =>
      lane.flatMap((unit) => {
        const over = parted.get(unit);
        return over ? [over, unit] : [unit];
      }),
    );
  }
  for (const [box, span] of gathered.spans) {
    const over = parted.get(span[0]);
    if (over && box.y < span[0].top - EPS)
      gathered.spans.set(box, [over, span[1]]);
  }
}

/** Whether a box in `box` has room under its content that a break took some
 *  of, and so stands by column tops of its own (`Placing.holds`). */
function roomWithin(box: Box, to: Placing): boolean {
  for (const held of to.holds?.keys() ?? []) {
    if (held !== box && within(held, box)) return true;
  }
  return false;
}

/** The columns as a lane of a row of boxes side by side has them: each
 *  starting down the strip where the lane's part of it does, set where the
 *  column is. */
function lanePlacing(to: Placing, lane: LanePlace): Placing {
  const base = to.base ?? to;
  const tops = base.tops.map((t, c) => lane.tops.get(c) ?? t);
  if (lane.set.rows) {
    // and what overflows it goes on down the columns after from there,
    // wherever the rows below it start in them (WPT's css-break/grid/
    // grid-lanes/row-breaks-012)
    for (let c = Math.max(...lane.tops.keys()) + 1; c < tops.length; c += 1) {
      tops[c] = tops[c - 1] + base.room(c - 1) - base.tops[c - 1];
    }
  }
  // and what is positioned against a box in the lane goes by the lane's own
  // columns down the strip, as `heldStrip` has a broken box's (WPT's
  // css-break/flexbox/multi-line-column-flex-fragmentation-037: 60px over
  // an item in the second line of a wrapped column)
  const g = base.geometry;
  let geometry = g;
  if (!g.ends && tops.some((t, c) => Math.abs(t - topIn(g, c)) > EPS)) {
    const own: ColumnGeometry = {
      container: g.container,
      base: g.base ?? g,
      tops,
      ends: tops.map((t) => t + g.height),
      height: g.height,
      dx: g.dx,
      dy: (c) => g.dy(c) + topIn(g, c) - topIn(own, c),
    };
    geometry = own;
  }
  return {
    ...base,
    geometry,
    tops,
    dy: (c) => base.dy(c) + (base.tops[c] ?? 0) - (tops[c] ?? 0),
    room: (c) => base.room(c) - (base.tops[c] ?? 0) + (tops[c] ?? 0),
    lane: lane.tops,
    hang: lane.hang,
    base,
  };
}

function shift(box: Box, column: number, to: Placing): void {
  const dx = to.dx(column);
  const dy = to.dy(column);
  STRIP.set(box, {
    geometry: to.geometry,
    dx,
    dy,
    width: box.width,
    height: box.height,
  });
  moveTo(box, box.x + dx, box.y + dy);
}

function shiftLine(line: LineBox, dx: number, dy: number): void {
  const was = LINE_SHIFTS.get(line);
  LINE_SHIFTS.set(
    line,
    was ? { dx: was.dx + dx, dy: was.dy + dy } : { dx, dy },
  );
  line.x += dx;
  line.y += dy;
  for (const text of line.texts) {
    text.drawX += dx;
    text.drawY += dy;
  }
  for (const placed of line.atomics) {
    placed.x += dx;
    placed.y += dy;
    moveTo(placed.box, placed.box.x + dx, placed.box.y + dy);
  }
  for (const edge of line.edges ?? []) edge.x += dx;
}

/** How far columns moved each line from where the strip had it, for what
 *  is laid out against the strip after them: an inline box's fragments,
 *  which a box positioned in it is placed by (`stripShiftOf`). A
 *  multicol container keeps none of its layout, so a line is new each
 *  time its columns are set. */
const LINE_SHIFTS = new WeakMap<LineBox, { dx: number; dy: number }>();

/** How far columns moved a line from where the strip had it, or nothing. */
export function stripShiftOf(
  line: LineBox,
): { dx: number; dy: number } | undefined {
  return LINE_SHIFTS.get(line);
}

/**
 * How large a box in a multicol container's columns is, and how far what it
 * holds reaches from its padding box's corner, down the strip they were cut
 * from: as if nothing broke it, which is what a page reads as its client box
 * and its scrolling area (CSSOM View 6; WPT's css-multicol/
 * scroll-width-height.tentative). Its pieces come to its height one after
 * another, and what it holds is where the strip had it. Null for a box in no
 * columns.
 */
export function stripArea(box: Box): {
  width: number;
  height: number;
  reachX: number;
  reachY: number;
} | null {
  if (!columnsSet.any) return null;
  const strip = stripOf(box);
  if (!strip) return null;
  const { container } = strip.geometry;
  const pieces = COLUMN_PIECES.get(box);
  const across = box.borderLeft + box.borderRight;
  const down = box.borderTop + box.borderBottom;
  const width = Math.max(0, (pieces ? pieces[0].width : box.width) - across);
  const height = Math.max(
    0,
    (pieces?.reduce((sum, p) => sum + p.height, 0) ?? box.height) - down,
  );
  const x = strip.x + box.borderLeft;
  const y = strip.y + box.borderTop;
  let reachX = width;
  let reachY = height;
  const stack = [box];
  while (stack.length) {
    const at = stack.pop()!;
    for (const line of at.lines ?? []) {
      const moved = stripShiftOf(line);
      reachX = Math.max(reachX, line.x + line.width - (moved?.dx ?? 0) - x);
      reachY = Math.max(reachY, line.y + line.height - (moved?.dy ?? 0) - y);
    }
    // what a multicol container in it holds is in columns of its own
    if (at !== box && at.style.columns) continue;
    for (const child of at.children) {
      if (child.kind === 'text' || child.kind === 'break') continue;
      if (child.kind !== 'inline') {
        // a box positioned against something outside it is no part of it
        if (child.outOfFlow) {
          let holder: Box | null = containingBlockOf(child);
          while (holder && holder !== box) holder = holder.parent;
          if (!holder) continue;
        }
        const s = stripOf(child);
        if (s?.geometry.container !== container) continue;
        reachX = Math.max(reachX, s.x + s.width - x);
        reachY = Math.max(reachY, s.y + s.height - y);
        // nor what a box in it clips
        if (clipsOverflow(child)) continue;
      }
      stack.push(child);
    }
  }
  return { width, height, reachX, reachY };
}

/** The column a point down the strip is in, between boxes: at a break it
 *  is in the column the break ends, which is where Blink leaves what is out
 *  of the flow and stood before the box the next column starts with. */
function columnAt(y: number, tops: number[]): number {
  let c = 0;
  while (c + 1 < tops.length && tops[c + 1] < y - EPS) c += 1;
  return c;
}

/**
 * Move what a multicol container in the columns holds (`NESTED_ROWS`), its
 * own rows set where they are down the strip already, each to the column
 * it is in there: its lines, and its boxes or their pieces, by where each
 * starts. A row starts at a column's top, which is that column's.
 */
function moveNested(box: Box, to: Moving): void {
  for (const line of box.lines ?? []) {
    const c = startsIn(line.y, to.tops);
    shiftLine(line, to.dx(c), to.dy(c));
  }
  for (const child of box.children) {
    if (child.kind === 'text' || child.kind === 'break') continue;
    // a box in a spanner with nothing in it to break between, which runs
    // on past a column's foot, is cut there, as the spanner is
    // (`cutRowsNested`; WPT's css-multicol/spanner-fragmentation-006)
    if (
      !child.outOfFlow &&
      !child.isFloat &&
      box.style.columnSpan &&
      !COLUMN_PIECES.has(child) &&
      !child.children.length &&
      !child.lines?.length
    ) {
      cutAtTops(child, to.tops);
    }
    moveOne(child, to);
    moveNested(child, to);
  }
}

/** Move what a multicol container in the columns holds to them
 *  (`moveNested`), each box where the container's own strip had it still
 *  (`noteStrips`): what is positioned in it is laid out against that strip
 *  after this. Left as they were, a block the container's rows broke over two
 *  outer columns was taken to start as far up the strip as its piece in the
 *  second is up the page (WPT's css-multicol/getclientrects-003). */
function setNested(box: Box, to: Moving): void {
  const restate = noteStrips(box);
  moveNested(box, to);
  restate();
}

/** Cut a box with nothing in it at each column top down the strip it runs
 *  on past (`moveNested`). */
function cutAtTops(child: Box, tops: number[]): void {
  const top = child.y;
  const end = top + child.height;
  const cuts = tops.filter((t) => t > top + EPS && t < end - EPS);
  if (!cuts.length) return;
  const pieces: ColumnPiece[] = [];
  let y = top;
  for (const t of [...cuts, end]) {
    pieces.push({
      x: child.x,
      y,
      width: child.width,
      height: t - y,
      wholeY: top,
      wholeHeight: child.height,
    });
    y = t;
  }
  COLUMN_PIECES.set(child, pieces);
  columned.any = true;
}

/** Whether a multicol container these columns gathered whole, whose
 *  rows they cut (`cutRowsNested`), runs on past `foot` down the strip. */
function nestedPast(gathered: Gathered, foot: number): boolean {
  for (const b of gathered.boxes.keys()) {
    if (NESTED_ROWS.has(b) && flowReach(b) > foot + EPS) return true;
  }
  return false;
}

/** What moves the content of a multicol container these columns cut on
 *  past the last of them the flow came to, as far down the strip as
 *  `reach`: in the columns after, set where the geometry has them, as a
 *  spanner's content that runs on out of it does (WPT's css-multicol/
 *  spanner-fragmentation-004). */
function beyond(to: Placing, reach: number): Moving {
  const g = to.geometry;
  const n = to.tops.length;
  if (!(g.height >= 1) || to.tops[n - 1] + g.height >= reach - EPS) return to;
  const m = g.tops.length;
  const topOf = (c: number): number =>
    c < m ? g.tops[c] : g.tops[m - 1] + (c - m + 1) * g.height;
  const tops = [...to.tops];
  while (
    tops.length < MOST_COLUMNS &&
    topOf(tops.length - 1) + g.height < reach - EPS
  ) {
    tops.push(topOf(tops.length));
  }
  return {
    tops,
    dx: (c) => (c < n ? to.dx(c) : g.dx(c)),
    dy: (c) => (c < n ? to.dy(c) : g.dy(c)),
  };
}

/** The column a row that starts at `y` down the strip is in: at a
 *  column's top, that column. */
function startsIn(y: number, tops: number[]): number {
  let c = 0;
  while (c + 1 < tops.length && tops[c + 1] <= y + EPS) c += 1;
  return c;
}

/** What moves a box by the column of the strip it is in. */
type Moving = Pick<Placing, 'tops' | 'dx' | 'dy'>;

/** The boxes of no height `cutIntoColumns` left at the foot of a column: where
 *  the next one's top is as far down the strip, they are not in it. */
const AT_FOOT = new WeakSet<Box>();

/** Move a box, or each of its pieces, by the column it is in, and not
 *  what it holds (`moveNested`). */
function moveOne(child: Box, to: Moving): void {
  const at = (y: number): number => startsIn(y, to.tops);
  {
    const pieces = COLUMN_PIECES.get(child);
    if (pieces?.length) {
      let x1 = Infinity;
      let y1 = Infinity;
      let x2 = -Infinity;
      let y2 = -Infinity;
      for (const piece of pieces) {
        const c = at(piece.y);
        piece.x += to.dx(c);
        piece.y += to.dy(c);
        piece.wholeY += to.dy(c);
        x1 = Math.min(x1, piece.x);
        y1 = Math.min(y1, piece.y);
        x2 = Math.max(x2, piece.x + piece.width);
        y2 = Math.max(y2, piece.y + piece.height);
      }
      child.x = x1;
      child.y = y1;
      child.width = x2 - x1;
      child.height = y2 - y1;
    } else {
      const c = at(AT_FOOT.has(child) ? child.y - 2 * EPS : child.y);
      child.x += to.dx(c);
      child.y += to.dy(c);
      if (child.marker) {
        child.marker.x += to.dx(c);
        child.marker.y += to.dy(c);
      }
    }
  }
}

/**
 * An out-of-flow box cut into the columns of a multicol container whose
 * rows the columns about it cut (`NESTED_ROWS`), set on in those columns,
 * as `moveNested` set the container's content in them: what is out of the
 * flow is laid out after the flow, and the columns about the container had
 * moved what is in it by then (WPT's css-break/
 * out-of-flow-in-multicolumn-020). And on out through each container
 * around that one whose rows its columns cut.
 */
export function intoOuterColumns(box: Box, geometry: ColumnGeometry): void {
  if (!ROWS_CUT.has(geometry.container)) return;
  const restate = noteStrips(box, geometry);
  outerColumnsFrom(box, geometry.container);
  restate();
}

/**
 * Where the containing block of an out-of-flow box positioned in a spanner
 * stands down the strip, where the spanner is of a multicol container whose
 * rows the columns about it cut: a spanner is in none of its own
 * container's columns, so nothing cuts what is positioned in it but the
 * columns about the container, which had cut the spanner and moved what is
 * in it by then (WPT's css-break/out-of-flow-in-multicolumn-077 to -080).
 * The box is laid out against that, as one in the columns is laid out in
 * their strip (`inColumns`), and cut after (`cutFromSpanner`). Null for any
 * other box.
 */
export function spannerStrip(containing: Box): {
  container: Box;
  x: number;
  y: number;
  width: number;
  height: number;
} | null {
  let spanner: Box | null = null;
  for (let at: Box | null = containing; at; at = at.parent) {
    if (at.style.columnSpan && isSpanner(at)) {
      spanner = at;
      break;
    }
    if (at.style.columns) return null;
  }
  if (!spanner) return null;
  // the container it spans: the nearest block above with columns
  let container: Box | null = spanner.parent;
  while (container && !container.style.columns) container = container.parent;
  if (!container || !ROWS_CUT.has(container)) return null;
  if (!COLUMN_PIECES.get(spanner)?.length) return null;
  const geometry = outerGeometry(container);
  if (!geometry) return null;
  // the column a place the columns moved is in now: of the columns whose
  // rows hold it, the one furthest along that starts before it
  const columnAt = (x: number, y: number): number => {
    const base = geometry.container.contentX;
    let found = 0;
    let best = -Infinity;
    for (let c = 0; c < geometry.tops.length; c += 1) {
      const top = geometry.tops[c] + geometry.dy(c);
      const left = base + geometry.dx(c);
      if (
        y >= top - EPS &&
        y < top + geometry.height - EPS &&
        x >= left - EPS &&
        left > best
      ) {
        found = c;
        best = left;
      }
    }
    return found;
  };
  // a box cut into pieces by its first one's whole box, any other by the
  // column it was moved to
  const pieces = COLUMN_PIECES.get(containing);
  if (pieces?.length) {
    const first = pieces[0];
    const c = columnAt(first.x, first.y);
    return {
      container,
      x: first.x - geometry.dx(c),
      y: first.wholeY - geometry.dy(c),
      width: first.width,
      height: first.wholeHeight,
    };
  }
  const c = columnAt(containing.x, containing.y);
  return {
    container,
    x: containing.x - geometry.dx(c),
    y: containing.y - geometry.dy(c),
    width: containing.width,
    height: containing.height,
  };
}

/** The columns about a multicol container whose rows they cut. */
function outerGeometry(container: Box): ColumnGeometry | null {
  for (let at = container.parent; at; at = at.parent) {
    const g = GEOMETRY.get(at);
    if (g) return g.tops.length && g.height >= 1 ? g : null;
  }
  return null;
}

/**
 * An out-of-flow box laid out against where its containing block in a
 * spanner stands down the strip (`spannerStrip`), cut at the feet of the
 * columns about the spanner's container as the spanner was
 * (`cutRowsNested`), and set on in them.
 */
export function cutFromSpanner(box: Box, container: Box): void {
  const outer = outerGeometry(container);
  if (!outer) return;
  const { tops, height } = outer;
  const top = box.y;
  const end = top + box.height;
  const foot = (y: number): number => {
    const c = startsIn(y, tops);
    return c < tops.length - 1
      ? tops[c + 1]
      : tops[c] + Math.max(1, Math.ceil((y - tops[c] + EPS) / height)) * height;
  };
  if (foot(top) < end - EPS) {
    const pieces: ColumnPiece[] = [];
    for (let y = top; y < end - EPS && pieces.length < MOST_COLUMNS;) {
      const next = Math.min(end, foot(y));
      pieces.push({
        x: box.x,
        y,
        width: box.width,
        height: next - y,
        wholeY: top,
        wholeHeight: box.height,
      });
      y = next;
    }
    COLUMN_PIECES.set(box, pieces);
    columned.any = true;
  }
  outerColumnsFrom(box, container);
}

function outerColumnsFrom(box: Box, from: Box): void {
  let container = from;
  for (let depth = 0; depth < 32 && ROWS_CUT.has(container); depth += 1) {
    let outer: ColumnGeometry | null = null;
    for (let at = container.parent; at; at = at.parent) {
      const g = GEOMETRY.get(at);
      if (g) {
        outer = g;
        break;
      }
    }
    if (!outer || !outer.tops.length) return;
    // as many columns as reach past what the box reaches
    const tops = [...outer.tops];
    const bottom = box.y + box.height;
    while (
      tops.length < MOST_COLUMNS &&
      tops[tops.length - 1] + outer.height < bottom - EPS &&
      outer.height >= 1
    ) {
      tops.push(tops[tops.length - 1] + outer.height);
    }
    const to: Moving = { tops, dx: outer.dx, dy: outer.dy };
    moveOne(box, to);
    moveNested(box, to);
    container = outer.container;
  }
}

/** Whether a box is a grid's subgrid in its rows, or an item of one. */
function inSubgrid(box: Box): boolean {
  return rowSubgrid(box) || (!!box.parent && rowSubgrid(box.parent));
}

/** Make an item that starts its column with its row as tall as the row came
 *  to there, where a gap dropped before the row left an item beside it that
 *  spans the gap longer than it (`Parallel.gaps`). */
function growToRow(box: Box, lane: LanePlace, top: number): void {
  const from = box.y - Math.max(0, box.marginTop);
  if (!lane.set.gaps?.some(([, to]) => Math.abs(to - from) <= EPS)) return;
  const reach = inSubgrid(box) ? lane.within : lane.reach;
  growTo(box, (reach ?? 0) + top - box.marginBottom);
}

/** Make an item taller, to `end` down the strip. */
function growTo(box: Box, end: number): void {
  const by = end - box.y - box.height;
  if (!(by > EPS)) return;
  box.height += by;
  box.layoutSerial = -Math.abs(box.layoutSerial);
}

/**
 * Move what a box holds to its columns: the container's content, with no
 * `span`, or that of a box a break falls inside, which is then its pieces.
 */
function place(box: Box, span: [Unit, Unit] | null, to: Placing): void {
  const { gathered } = to;
  // a box in a lane of a row of boxes side by side: its columns start where
  // its lane's part of each does (`Parallel`)
  // — the box of a lane, and what is in it, which takes the lane's placing
  // from the box (`LANE_BOXES`)
  let lane = span ? to.lanes?.get(span[0]) : undefined;
  if (lane && !to.lane && !LANE_BOXES.has(box)) lane = undefined;
  if (lane && to.lane !== lane.tops) to = lanePlacing(to, lane);
  const first = span ? (lane?.first ?? span[0].group.column) : 0;
  let last = span
    ? ((lane ? to.lanes?.get(span[1])?.last : undefined) ??
      (span[1].ends ?? span[1].group).last)
    : to.tops.length - 1;
  // a flex or grid item of a height of its own that ends in the column it
  // starts in, whose content runs on past the column: that is overflow,
  // broken on its own account in the columns after, as what overflows an
  // out-of-flow box is (`cutIntoColumns`; WPT's css-break/flexbox/
  // multi-line-row-flex-fragmentation-041.tentative)
  if (
    span &&
    span[0] !== span[1] &&
    span[1].below !== undefined &&
    !span[1].stays &&
    box.kind === 'block' &&
    box.parent?.kind === 'flex' &&
    constrained(box) &&
    !roomWithin(box, to) &&
    box.y + box.height <= to.room(first) + EPS &&
    flowReach(box) > to.room(first) + EPS
  ) {
    cutIntoColumns(box, runningOn(to, first), (b, dx, dy) =>
      moveTo(b, b.x + dx, b.y + dy),
    );
    return;
  }
  // a box that goes whole is in one column, though a row of boxes side by
  // side it overlaps is broken across more
  if (
    span &&
    span[0] === span[1] &&
    !span[0].sliced &&
    span[0].group.parallel &&
    !lane
  ) {
    last = first;
  }
  // and one the row stretches goes on to where the row ends
  const laned = lane;
  const stretched =
    laned !== undefined &&
    laned.set.flow === undefined &&
    gathered.boxes.get(box)?.sliced !== false &&
    // an item of grid lanes down the page, one under another in its lane,
    // with a height of its own is as tall as it is, which nothing
    // stretches to where its row ends
    !(
      laned.set.lines &&
      box.parent?.style.gridLanes &&
      (box.style.height !== AUTO || !!box.style.heightSize)
    ) &&
    // nor an item of a row with a height of its own
    !(
      !laned.set.lines &&
      box.kind !== 'table-cell' &&
      box.kind !== 'table' &&
      (box.style.height !== AUTO || !!box.style.heightSize)
    ) &&
    box.y + box.height >= laned.set.bottom - EPS;
  const stop = laned && LANE_BOXES.has(box) ? laned.stop : undefined;
  if (stop) last = stop.column;
  else if (stretched && !(laned.set.rows && LANE_BOXES.has(box))) {
    last = Math.max(last, laned.end);
  }
  if (
    span &&
    first === last &&
    !gathered.loose.has(box) &&
    // nor an item its rows end in this column, whose content goes on past it
    !(stop && (to.lanes?.get(span[1])?.last ?? last) > last)
  ) {
    // one beside what hangs out of the column, which the row is as tall as,
    // ends at the column's foot
    if (
      stretched &&
      !laned.set.rows &&
      first === laned.end &&
      LANE_BOXES.has(box) &&
      (to.base ?? to).hang?.[first] !== undefined &&
      laned.hang?.[first] === undefined &&
      box.y + box.height > to.room(first) + EPS
    ) {
      box.height = Math.max(0, to.room(first) - box.y);
      box.layoutSerial = -Math.abs(box.layoutSerial);
    }
    // a box that goes whole for the breaks, and overflows a box that ends
    // it sooner for them (`clipped`) past the room of its column: what runs
    // on is cut into the columns after it, as an out-of-flow box's is
    // (`cutIntoColumns`). Moved whole, a flex item's overflow ran down past
    // the foot of the multicol (WPT's css-break/flexbox/
    // flex-item-content-overflow-001a)
    const below = span[1].below;
    if (
      span[0] === span[1] &&
      below !== undefined &&
      !span[1].stays &&
      below > to.room(first) + EPS &&
      // but not one no break may fall in, which hangs out of it
      !(whole(box, false) && !sliceable(box)) &&
      !roomWithin(box, to)
    ) {
      cutIntoColumns(box, runningOn(to, first), (b, dx, dy) =>
        moveTo(b, b.x + dx, b.y + dy),
      );
      return;
    }
    // and one whose content runs on past its column has what it holds
    // placed a box at a time, so that such a box in it is reached
    if (
      !(span[0] !== span[1] && flowReach(box) > to.room(first) + EPS) &&
      // nor a multicol container these columns cut the rows of, whose
      // content runs on past its column (`cutRowsNested`)
      !(NESTED_ROWS.has(box) && flowReach(box) > to.room(first) + EPS)
    ) {
      // one whose last child's bottom margin a break falls in is one piece,
      // the rest of that margin truncated (`MARGIN_TAILS`)
      const tail = MARGIN_TAILS.get(box);
      const foot = to.room(first);
      const end = box.y + box.height;
      const top = box.y;
      if (stop) growTo(box, stop.offset + to.tops[first]);
      else if (stretched && laned.set.gaps && first === laned.end) {
        growToRow(box, laned, to.tops[first]);
      }
      shift(box, first, to);
      if (
        tail &&
        tail.to >= end - EPS &&
        tail.from <= foot + EPS &&
        end > foot + EPS
      ) {
        COLUMN_PIECES.set(box, [
          {
            x: box.x,
            y: box.y,
            width: box.width,
            height: foot - top,
            wholeY: box.y,
            wholeHeight: box.height,
          },
        ]);
        columned.any = true;
      }
      return;
    }
  }
  const was = { x: box.x, y: box.y, width: box.width, height: box.height };
  // The columns leave a box they cut, and what it holds, other than its own
  // layout did, so a flex box or a grid laid out again keeps no layout of it
  // as an item: its width was the one around its pieces, and each piece was
  // that wide the next time (WPT's css-break/flexbox/multi-line-row-flex-
  // fragmentation-056 and -057, multi-line-column-flex-fragmentation-046)
  if (span) box.layoutSerial = -Math.abs(box.layoutSerial);
  // the line an outside marker stands on, and where the strip has it
  const line = box.marker ? firstLineIn(box) : null;
  const marked = line && { line, x: line.x, y: line.y };
  // A box whose height is not what it holds came to — one of its own, or
  // one its content runs out of — is that tall across its pieces, the room
  // a break leaves at a column's foot taken out of it, as Blink consumes
  // it: pushed on past it, a grid item 200px tall over 250px of lines took
  // a third column, and it ends where the second ends (WPT's
  // css-break/grid/grid-item-fragmentation-017)
  const alone = span !== null && (!laned || laned.set.flow !== undefined);
  const strict = alone && (overflowsInFlow(box) || heightOwn(box));
  const most = strict
    ? box.height
    : alone
      ? heldTo(box)
      : laned && LANE_BOXES.has(box) && (laned.set.held || laned.set.tall)
        ? laneHeld(box)
        : Infinity;
  const own = Number.isFinite(most);
  // what it holds, by its own column tops where its room took some (`Room`)
  const inner = to.holds?.get(box) ?? to;
  const lines = box.lines;
  // what is out of the flow goes from where it would have stood, which is
  // kept from this box's corner: in the column of the line it would have
  // been on, or of the boxes it would have been between
  const asides: [Box, number][] = [];
  const aside = (child: Box): void => {
    const at = child.staticPosition;
    if (!child.outOfFlow || !at || at.from !== box) return;
    const y = was.y + at.y;
    let c = columnAt(y, inner.tops);
    if (lines?.length) {
      let on = lines[0];
      for (const line of lines) {
        if (line.y > y + EPS) break;
        on = line;
      }
      const unit = gathered.lines.get(on);
      if (unit) c = inner.lanes?.get(unit)?.first ?? unit.group.column;
    }
    asides.push([child, Math.min(last, Math.max(first, c))]);
  };
  // a multicol container whose rows these columns cut moves what it holds
  // itself, by where each is (`moveNested`), and nothing of it was gathered
  const nested = span !== null && (NESTED_ROWS.has(box) || ITEM_ROWS.has(box));
  if (nested) {
    // nothing to move here
  } else if (lines?.length) eachAside(box, aside);
  else for (const child of box.children) aside(child);
  if (nested) {
    // below, with its pieces
  } else if (lines?.length) {
    for (const line of lines) {
      // a line that was not gathered is in a box that went whole
      const unit = gathered.lines.get(line);
      const c = unit
        ? (inner.lanes?.get(unit)?.first ?? unit.group.column)
        : first;
      shiftLine(line, inner.dx(c), inner.dy(c));
    }
    if (first !== last) {
      COLUMN_LINES.add(lines);
      rowsOf(lines, gathered, inner.lanes);
      columned.any = true;
    }
    eachAside(box, (aside) => {
      const unit = gathered.boxes.get(aside);
      if (unit) place(aside, [unit, unit], inner);
      else if (aside.isFloat && !aside.outOfFlow) cutFloat(aside, inner);
    });
  } else {
    for (const child of box.children) {
      // a box that goes whole, or is cut where it holds nothing
      const unit = gathered.boxes.get(child);
      const whole = unit ? ([unit, unit] as [Unit, Unit]) : undefined;
      const range = whole ?? gathered.spans.get(child);
      if (range) place(child, range, inner);
      else if (child.isFloat && !child.outOfFlow) cutFloat(child, inner);
    }
  }
  if (span && first === last) {
    // in one column, with a float in it that went its own way: the box
    // itself, which what it holds was moved without
    // — or a multicol container whose rows these columns cut, whose content
    // runs on past the column: what it holds by the column each is in
    if (nested) setNested(box, beyond(to, flowReach(box)));
    STRIP.set(box, {
      geometry: to.geometry,
      dx: to.dx(first),
      dy: to.dy(first),
      width: box.width,
      height: box.height,
    });
    box.x += to.dx(first);
    box.y += to.dy(first);
    if (box.marker) {
      box.marker.x += to.dx(first);
      box.marker.y += to.dy(first);
    }
  } else if (span) {
    const pieces: ColumnPiece[] = [];
    let x1 = Infinity;
    let y1 = Infinity;
    let x2 = -Infinity;
    let y2 = -Infinity;
    let end = was.y + was.height;
    // a box the row stretches ends in the row's last column where the row
    // does, past where its lane's content does, and fills each column
    // before it to the foot: where it ends is said in the last column's
    // terms, which an earlier column's are not
    const toRowEnd =
      !!stop ||
      (stretched &&
        laned !== undefined &&
        !laned.set.rows &&
        last === laned.end);
    if (toRowEnd) {
      // — and a subgrid where its own last row does, which a gap a break
      // dropped between its rows brings up, and not the rows around it
      end = stop
        ? stop.offset + to.tops[last]
        : laned!.set.subgrid && laned!.within !== undefined && inSubgrid(box)
          ? laned!.within + to.tops[last]
          : laned!.set.bottom - (to.base ?? to).tops[last] + to.tops[last];
    }
    const clone = box.style.boxDecorationBreak === 'clone';
    /** The edges of the boxes a break clones that are this one or inside
     *  it: what of a column its piece takes for them. */
    const cloned = (at: Break | undefined, side: 'start' | 'end'): number => {
      let total = 0;
      for (const c of at?.open ?? []) {
        if (within(c.box, box)) total += c[side];
      }
      return total;
    };
    /** What is left of the height of a box that has one of its own. */
    let left = most;
    const overflowing = span?.[1].below !== undefined && !span[1].stays;
    /** What is left of the box where it overflows a box that ends it
     *  sooner for the breaks. */
    let rest = was.height;
    for (let c = first; c <= last; c += 1) {
      // no further than the box goes: what is gathered of one that holds
      // nothing of its own runs to the next unit of the flow, which may be
      // a column on
      // — but what overflows a box that ends it sooner has what is left of
      // it to go on with, past a margin the break dropped (WPT's css-break/
      // margin-at-break-005)
      if (
        c > first &&
        !toRowEnd &&
        to.tops[c] >= end - EPS &&
        !(overflowing && rest > EPS)
      ) {
        break;
      }
      if (own && c > first && left <= EPS) break;
      // one that starts past the column's foot starts in the next as far
      // down as that: what it is gathered with starts higher (WPT's
      // css-break/grid/grid-lanes/row-multi-lane-fragmentation-014 and
      // css-break/table/section-with-overflow-002) — but not at the column's
      // head, where it is in a column of no height too
      const down = was.height > EPS;
      if (
        down &&
        c < last &&
        was.y > to.tops[c] + EPS &&
        was.y >= to.room(c) - EPS &&
        to.tops[c + 1] < end - EPS
      ) {
        continue;
      }
      const from =
        c === first ? was.y : down ? Math.max(to.tops[c], was.y) : to.tops[c];
      // past the column's foot where what cannot break in the box hangs
      // out of it
      const hung = to.hang?.[c];
      // — as far as the box itself goes (WPT's css-break/monolithic-
      // overflow-005)
      const foot =
        hung !== undefined && hung > to.room(c) && hung > from
          ? Math.max(to.room(c), Math.min(hung, end))
          : to.room(c);
      // a box that goes on in the next column fills this one to its foot,
      // whatever ended the column: a forced break ends it sooner than what
      // the box holds came to (WPT's css-break/flexbox/auto-block-size-with-
      // max-block-size)
      const goesOn = c < last && to.tops[c + 1] < end - EPS;
      let until =
        c !== last
          ? toRowEnd || goesOn
            ? foot
            : Math.min(end, foot)
          : // one beside what hangs out of the column ends at its foot
            toRowEnd && laned && !laned.set.rows && first === laned.end
            ? Math.min(end, foot)
            : end;
      // — but one whose end edges alone go on, which no break falls in, ends
      // where what it holds does (WPT's css-break/fieldset-003)
      if (
        goesOn &&
        !toRowEnd &&
        until === foot &&
        box.style.boxDecorationBreak !== 'clone' &&
        Math.abs(to.tops[c + 1] - (end - box.borderBottom - box.padBottom)) <
          EPS
      ) {
        until = Math.min(until, Math.max(from, to.tops[c + 1]));
      }
      // a box whose last child's bottom margin a break falls in ends at the
      // column's foot, the rest of the margin truncated (`MARGIN_TAILS`)
      const tail = MARGIN_TAILS.get(box);
      if (
        c === last &&
        tail &&
        tail.to >= end - EPS &&
        tail.from <= foot + EPS &&
        end > foot + EPS
      ) {
        until = foot;
      }
      // what overflows a box that ends it sooner for the breaks goes on at
      // the top of the next column with what is left of its height, as a
      // browser's fragment carries it on: the flow after the box may start
      // that column lower, past a margin the break dropped, and owes the
      // overflow nothing (WPT's css-break/margin-at-break-001)
      if (overflowing && c > first) {
        until = Math.max(until, Math.min(foot, from + rest));
      }
      // a table whose grid starts only in a column after this one ends with
      // its captions here: its border is the grid's (CSS 2.1 17.4)
      const next = to.tops[c + 1];
      if (
        c < last &&
        box.kind === 'table' &&
        box.captionTop > EPS &&
        next !== undefined &&
        next <= was.y + box.captionTop + EPS
      ) {
        until = Math.min(until, next);
      }
      let y = from + to.dy(c);
      let height = Math.max(0, until - from);
      if (to.breaks) {
        // a piece reaches over the edges a break clones of the boxes in it,
        // and a cloned box's own: each of its pieces a whole box, which a
        // break ends at the column's foot, whatever its content came to
        // there, as Blink fills a fragment a break ends (WPT's
        // css-break/box-decoration-break-clone-020)
        const before = to.breaks[c];
        const after = to.breaks[c + 1];
        if (c > first) y -= cloned(before, 'start');
        if (c < last) {
          height = until + to.dy(c) + cloned(after, 'end') - y;
        } else height = until + to.dy(c) - y;
      }
      if (own) {
        height = Math.min(height, left);
        left -= Math.max(0, height);
      }
      rest -= Math.max(0, height);
      const piece: ColumnPiece = {
        x: was.x + to.dx(c),
        y,
        width: was.width,
        height: Math.max(0, height),
        wholeY: clone ? y : was.y + to.dy(c),
        wholeHeight: clone ? Math.max(0, height) : was.height,
        cloned: clone || undefined,
        unclone: clone ? was.y + to.dy(c) - y : undefined,
      };
      // a piece that goes on past where the whole box ends — a row's item
      // the breaks stretched, what hangs out of its column — is drawn as a
      // box that goes on as far: the whole box it is cut from is that much
      // taller
      if (!clone && piece.y + piece.height > piece.wholeY + piece.wholeHeight) {
        piece.wholeHeight = piece.y + piece.height - piece.wholeY;
      }
      pieces.push(piece);
      x1 = Math.min(x1, piece.x);
      y1 = Math.min(y1, piece.y);
      x2 = Math.max(x2, piece.x + piece.width);
      y2 = Math.max(y2, piece.y + piece.height);
    }
    // and one before the last, whose foot the room a break left runs on to,
    // has none of the box's bottom border, which no break falls in
    if (!clone && pieces.length > 1 && box.borderBottom > 0) {
      let end = pieces.length - 1;
      while (end > 0 && pieces[end].height <= EPS) end -= 1;
      for (const piece of pieces.slice(0, end)) {
        piece.wholeHeight = Math.max(
          piece.wholeHeight,
          piece.y + piece.height - piece.wholeY + box.borderBottom,
        );
      }
    }
    // a box of a height of its own is as tall for a margin a break in it
    // dropped (`Room.gives`): it fills each column it is in to the foot,
    // and ends where its height is used up
    const filled =
      left > EPS &&
      !laned &&
      !clone &&
      !to.breaks &&
      pieces.length > 0 &&
      box.style.height !== AUTO &&
      Number.isFinite(heldTo(box));
    if (filled) {
      const [head] = pieces;
      const on = beyond(to, to.tops[last] + most);
      left = most;
      pieces.length = 0;
      for (let c = first; left > EPS && c < on.tops.length; c += 1) {
        const from = c === first ? was.y : on.tops[c];
        const foot = c <= last ? to.room(c) : on.tops[c] + to.geometry.height;
        const height = Math.min(left, Math.max(0, foot - from));
        const y = from + on.dy(c);
        pieces.push({
          ...head,
          x: was.x + on.dx(c),
          y,
          height,
          wholeY: y - (most - left),
          wholeHeight: was.height,
        });
        left -= height;
      }
      x1 = Math.min(...pieces.map((p) => p.x));
      y1 = Math.min(...pieces.map((p) => p.y));
      x2 = Math.max(...pieces.map((p) => p.x + p.width));
      y2 = Math.max(...pieces.map((p) => p.y + p.height));
    }
    // what runs on past the foot of the last column the flow came to goes
    // on at the top of the columns after it, as a browser makes columns
    // for an item's overflow (WPT's css-break/flexbox/multi-line-row-flex-
    // fragmentation-093): the flow's own columns stop where its content
    // does, which what overflows a box in it may not
    // — past where what cannot break in it hangs out of that column, which
    // the box goes on as far as
    const tail = pieces[pieces.length - 1];
    const hung = to.hang?.[last];
    const foot =
      hung !== undefined && hung > to.room(last) ? hung : to.room(last);
    if (
      tail &&
      last === to.tops.length - 1 &&
      !strict &&
      !filled &&
      !toRowEnd &&
      !clone &&
      !to.breaks &&
      // nor what a box around it that clips its overflow holds in the
      // column that box ends in (WPT's css-break/overflow-clip-014)
      !(span && span[1].stays) &&
      end > foot + EPS
    ) {
      const geometry = to.geometry;
      const n = geometry.tops.length;
      const stripTop = (k: number): number =>
        k < n
          ? geometry.tops[k]
          : geometry.tops[n - 1] + (k - n + 1) * geometry.height;
      let left = end - foot;
      tail.height = Math.max(0, tail.height - left);
      for (let k = last + 1; left > EPS && pieces.length < MOST_COLUMNS; k++) {
        const height = Math.min(left, geometry.height);
        const piece: ColumnPiece = {
          x: was.x + geometry.dx(k),
          y: stripTop(k) + geometry.dy(k),
          width: was.width,
          height,
          wholeY: tail.wholeY,
          wholeHeight: tail.wholeHeight,
        };
        pieces.push(piece);
        x2 = Math.max(x2, piece.x + piece.width);
        y2 = Math.max(y2, piece.y + piece.height);
        left -= height;
      }
      y2 = Math.max(...pieces.map((p) => p.y + p.height));
    }
    COLUMN_PIECES.set(box, pieces);
    columned.any = true;
    STRIP.set(box, {
      geometry: to.geometry,
      dx: x1 - was.x,
      dy: y1 - was.y,
      width: was.width,
      height: was.height,
    });
    if (box.marker) {
      // with the line it stands on, which may be in a column after the
      // one the item starts in (WPT's css-multicol/multicol-list-item-008)
      box.marker.x += marked ? marked.line.x - marked.x : to.dx(first);
      box.marker.y += marked ? marked.line.y - marked.y : to.dy(first);
    }
    box.x = x1;
    box.y = y1;
    box.width = x2 - x1;
    box.height = y2 - y1;
    if (nested) setNested(box, beyond(to, flowReach(box)));
    const repeat = gathered.repeats?.get(box);
    if (repeat) REPEATED.set(box, repeat);
    else REPEATED.delete(box);
  }
  for (const [child, c] of asides) {
    const at = child.staticPosition!;
    STRIP_STATIC.set(child, {
      x: at.x,
      y: at.y,
      right: at.right,
      column: c,
      dy: inner.dy(c),
    });
    const width = at.right - at.x;
    at.x = was.x + at.x + inner.dx(c) - box.x;
    at.right = at.x + width;
    at.y = was.y + at.y + inner.dy(c) - box.y;
  }
}

/**
 * A float that can be cut anywhere, set in the columns it reaches: from
 * where it starts to the foot of that column, and then down each column
 * after it from the top, as much of it as is left. By how much of it each
 * column has taken, and not by where the strip has it: the flow beside it
 * drops a margin at a break, and the float has none there to drop.
 */
function cutFloat(float: Box, to: Placing): void {
  const { tops, height } = to;
  let c = 0;
  while (c + 1 < tops.length && tops[c + 1] <= float.y + EPS) c += 1;
  // past the foot of its column, in the margin a break dropped: at the
  // head of the next
  let at = float.y - tops[c];
  if (at >= height - EPS && c + 1 < tops.length) {
    c += 1;
    at = 0;
  }
  // — and where the flow came to no more columns, as far down the ones after
  // as the strip goes on. One above its column's top stays above it, as an
  // `initial-letter` may stand
  while (height >= 1 && at >= height - EPS && c < MOST_COLUMNS) {
    c += 1;
    at = Math.max(0, at - height);
  }
  const was = {
    x: float.x,
    y: float.y,
    width: float.width,
    height: float.height,
  };
  /** The edges a break clones of the boxes the float is in: it steers
   *  clear of them, at the head of the column after the break and at the
   *  foot of the one before (WPT's
   *  css-break/box-decoration-break-clone-006). */
  const cloned = (k: number, side: 'start' | 'end'): number => {
    let total = 0;
    for (const open of to.breaks?.[k]?.open ?? []) {
      if (within(float, open.box)) total += open[side];
    }
    return total;
  };
  /** And of all the boxes a break clones, which move the column's content
   *  down from its top. */
  const lifted = (k: number): number => {
    let total = 0;
    for (const open of to.breaks?.[k]?.open ?? []) total += open.start;
    return total;
  };
  const room = (k: number): number => height - cloned(k + 1, 'end');
  if (at + lifted(c) + was.height <= room(c) + EPS || !(height >= 1)) {
    moveTo(float, was.x + to.dx(c), tops[0] + at + lifted(c));
    return;
  }
  const pieces: ColumnPiece[] = [];
  let taken = 0;
  let x1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  const head = tops[0];
  for (let k = c; taken < was.height - EPS; k += 1) {
    // where the column's room for it starts, from the column's top: where
    // the strip has it, moved down with the column's content, and in a
    // column after, below the start edges cloned of the boxes it is in
    const from = k === c ? at + lifted(c) : cloned(k, 'start');
    const part = Math.max(
      0,
      Math.min(was.height - taken, Math.max(from, room(k)) - from),
    );
    const x = was.x + to.dx(k);
    pieces.push({
      x,
      y: head + from,
      width: was.width,
      height: part,
      wholeY: head + from - taken,
      wholeHeight: was.height,
    });
    x1 = Math.min(x1, x);
    x2 = Math.max(x2, x + was.width);
    y2 = Math.max(y2, head + from + part);
    taken += part;
    if (pieces.length >= MOST_COLUMNS) break;
  }
  COLUMN_PIECES.set(float, pieces);
  columned.any = true;
  float.x = x1;
  float.y = Math.min(head + at + lifted(c), head);
  float.width = x2 - x1;
  float.height = y2 - float.y;
  // its width is the one around its pieces now, which no layout is to keep
  float.layoutSerial = -Math.abs(float.layoutSerial);
}

/**
 * The rows each text's layout has in each column, for the layouts whose
 * lines columns took apart (`COLUMN_ROWS`).
 */
function rowsOf(
  lines: LineBox[],
  gathered: Gathered,
  lanes?: Map<Unit, LanePlace>,
): void {
  rowsIn(lines, (line) => {
    const unit = gathered.lines.get(line);
    return unit ? (lanes?.get(unit)?.first ?? unit.group.column) : undefined;
  });
}

/** `rowsOf`, with the column each line went to said by `columnOf`, or
 *  none where it went to none. */
function rowsIn(
  lines: LineBox[],
  columnOf: (line: LineBox) => number | undefined,
): void {
  const byLayout = new Map<LineText['layout'], Map<number, LineText[]>>();
  for (const line of lines) {
    const c = columnOf(line);
    if (c === undefined) continue;
    for (const text of line.texts) {
      let columns = byLayout.get(text.layout);
      if (!columns) byLayout.set(text.layout, (columns = new Map()));
      const texts = columns.get(c);
      if (texts) texts.push(text);
      else columns.set(c, [text]);
    }
  }
  for (const [layout, columns] of byLayout) {
    if (columns.size < 2) continue;
    const end = layout.lines.length - 1;
    for (const texts of columns.values()) {
      let top = Infinity;
      let bottom = -Infinity;
      let open = 0;
      for (const text of texts) {
        const natural = layout.lines[text.layoutLine];
        if (!natural) continue;
        top = Math.min(top, natural.y);
        bottom = Math.max(bottom, natural.y + natural.height);
        if (text.layoutLine === 0) open |= 1;
        if (text.layoutLine === end) open |= 2;
      }
      if (top === Infinity) continue;
      const rows = {
        top: open & 1 ? top - REACH : top,
        bottom: open & 2 ? bottom + REACH : bottom,
      };
      for (const text of texts) COLUMN_ROWS.set(text, rows);
    }
  }
}

/**
 * Whether a box is set across all the columns of the multicol container it
 * is a child of (`column-span: all`, CSS Multi-column 1, 6): a block-level
 * box in its flow, and in no inline box that holds the fixed boxes in it, as
 * a filtered one does, whose picture is of it in its column (WPT's
 * css-multicol/spanner-in-inline-filter-001).
 */
export function spansColumns(box: Box): boolean {
  return (
    box.style.columnSpan &&
    flows(box) &&
    // block-level: on an inline-block it does nothing
    !box.style.display.startsWith('inline') &&
    !inHoldingInline(box)
  );
}

/** Whether a block broke an inline box that holds the fixed boxes in it. */
function inHoldingInline(box: Box): boolean {
  for (
    let at: Box | null | undefined = BROKEN_BY.get(box);
    at?.kind === 'inline';
    at = at.parent
  ) {
    if (containsOutOfFlow(at, true)) return true;
  }
  return false;
}

/**
 * Whether a box spans the columns of a multicol container it is in, at any
 * depth (CSS Multi-column 1, 6): `spansColumns`, and every box between it
 * and the container a block in the container's flow and formatting
 * context. One in a formatting context of its own — a flex item, a box that
 * scrolls, a float — is set in its column as it would be without, as all
 * three engines have it, and so is one in a box that holds the fixed boxes
 * in it: a transform or a filter, whose picture is of what it holds.
 */
export function isSpanner(box: Box): boolean {
  if (!spansColumns(box)) return false;
  for (let at = box.parent; at; at = at.parent) {
    if (at.kind !== 'block') return false;
    if (at.style.columns) return true;
    if (!spannedThrough(at)) return false;
  }
  return false;
}

/**
 * The next box up a chain of containing blocks: the parent, but for a
 * spanner, whose containing block is the multicol container it spans (CSS
 * Multi-column 1, 6), past the boxes it is laid out through. What is
 * positioned in a spanner and not in it is positioned in the container,
 * and an anchor in one is in none of those boxes.
 */
export function containingParent(box: Box): Box | null {
  if (box.style.columnSpan && isSpanner(box)) {
    for (let at = box.parent; at; at = at.parent) {
      if (at.style.columns) return at;
    }
  }
  // a block an inline box was broken around is in that box, which the tree
  // has beside it: a relative or a filtered `<span>` around a block is the
  // containing block of what is positioned in the block (WPT's css-break/
  // out-of-flow-in-multicolumn-085)
  return BROKEN_BY.get(box) ?? box.parent;
}

/** Whether a box in a multicol container's columns holds one that asks to
 *  span them, at any depth of block: what its own style says decides
 *  whether that one does (`spannedThrough`). */
export function holdsSpanner(box: Box): boolean {
  let around = box.parent;
  while (around && !around.style.columns) around = around.parent;
  if (!around) return false;
  const stack = [...box.children];
  while (stack.length) {
    const at = stack.pop()!;
    if (spansColumns(at)) return true;
    if (at.kind === 'block' && !at.style.columns) stack.push(...at.children);
  }
  return false;
}

/** Whether a block in a multicol container's flow is one a spanner is laid
 *  out through: what its content is, in its turn, is the container's. Not
 *  one that is the containing block of the fixed boxes in it (WPT's
 *  css-multicol/multicol-span-all-010). */
function spannedThrough(box: Box): boolean {
  return (
    box.kind === 'block' &&
    flows(box) &&
    !box.style.columns &&
    !establishesBFC(box) &&
    !containsOutOfFlow(box, true)
  );
}

/**
 * A multicol container's content cut about the boxes that span its columns
 * (CSS Multi-column 1, 6): the rows of columns there are, one more than the
 * spanners, and what each box a spanner is in holds of each row it is in.
 * Null where no spanner is in it. A box a spanner is in is in each row from
 * the one before the first spanner in it to the one after the last, its
 * top edges in the first and its bottom ones in the last.
 */
export interface SpannedRows {
  spanners: Box[];
  /** The container and each box a spanner is in: what it holds of each
   *  row, by the row's index, and the first and the last it is in. */
  slices: Map<Box, { rows: Box[][]; first: number; last: number }>;
}

export function spannedRows(box: Box): SpannedRows | null {
  const spanners: Box[] = [];
  const slices: SpannedRows['slices'] = new Map();
  const holds = new Map<Box, boolean>();
  const hasSpanner = (b: Box, depth: number): boolean => {
    let found = holds.get(b);
    if (found !== undefined) return found;
    found = false;
    if (depth < 64) {
      for (const child of b.children) {
        if (spansColumns(child)) found = true;
        else if (spannedThrough(child) && hasSpanner(child, depth + 1)) {
          found = true;
        }
      }
    }
    holds.set(b, found);
    return found;
  };
  if (!hasSpanner(box, 0)) return null;
  const split = (b: Box, from: number): number => {
    const rows: Box[][] = [[]];
    let r = from;
    const row = (): Box[] => (rows[r - from] ??= []);
    row();
    for (const child of b.children) {
      if (spansColumns(child)) {
        spanners.push(child);
        r += 1;
        row();
      } else if (spannedThrough(child) && holds.get(child)) {
        const end = split(child, r);
        for (let i = r; i <= end; i += 1) {
          (rows[i - from] ??= []).push(child);
        }
        r = end;
      } else {
        row().push(child);
      }
    }
    const all: Box[][] = [];
    for (let i = 0; i < from; i += 1) all.push([]);
    for (let i = from; i <= r; i += 1) all.push(rows[i - from] ?? []);
    slices.set(b, { rows: all, first: from, last: r });
    return r;
  };
  split(box, 0);
  return { spanners, slices };
}

/** Forget the pieces an earlier layout broke a box's content in, where
 *  this one sets it in one column. */
export function forgetColumns(box: Box): void {
  if (!columned.any) return;
  for (const child of box.children) {
    if (!flows(child) || (child.kind !== 'block' && child.kind !== 'flex')) {
      continue;
    }
    if (COLUMN_PIECES.delete(child) || !whole(child)) forgetColumns(child);
  }
}

/** Whether a box has a block size of its own, whatever its content: a
 *  height, or a least or greatest one. */
function constrained(box: Box): boolean {
  const style = box.style;
  return (
    style.height !== AUTO || !!style.heightSize || style.maxHeight !== 'none'
  );
}

/** How far down a box reaches with what it holds in its flow: its own
 *  bottom, and its in-flow boxes' and lines', where they run on past it. */
/** Whether what a box holds in its flow, floats aside, runs on past its
 *  bottom: a height that is not its content's. A float is no part of its
 *  height, and hangs out of an auto one as much as a fixed one; nor is what
 *  a child lets run out of itself, which the child's height already left
 *  out (WPT's single-line-column-flex-fragmentation-072). */
/** Whether a box has a height of its own, which its pieces come to
 *  whatever a break pushed what it holds on to: not a table's parts, which
 *  are as tall as their rows make them. */
function heightOwn(box: Box): boolean {
  return (
    (box.style.height !== AUTO || !!box.style.heightSize) &&
    // a flex box of rows, or an item of one: in a column, an item's height
    // is where its flexing starts, and no more what it comes to
    // — not a grid, which has a flex box's kind
    // — and a flex box of columns of a height of its own, which an item
    // that cannot break pushed on takes from the room before it rather
    // than growing (WPT's css-break/flexbox/single-line-column-flex-
    // fragmentation-063)
    (flexRows(box) ||
      (flexColumns(box) && box.style.flexWrap === 'nowrap') ||
      (!!box.parent && flexRows(box.parent))) &&
    box.style.boxDecorationBreak !== 'clone' &&
    !box.style.columns
  );
}

/**
 * The most a box's pieces come to together, where that is not what its
 * content does: its height, where it has one of its own, or its
 * `max-height`; and Infinity where it has neither. A break inside a box
 * leaves room at the foot of a column, which Blink counts as much of the
 * box as what it holds: one of a height of its own ends that much sooner in
 * the next column, what it holds going on past its end, and what follows it
 * starts there (WPT's css-break/grid/grid-container-fragmentation-009). Not
 * a table's part, which is as tall as its rows make it, nor a box whose
 * edges a break clones.
 */
function heldTo(box: Box): number {
  const { style } = box;
  if (
    (box.kind !== 'block' && box.kind !== 'flex') ||
    style.boxDecorationBreak === 'clone' ||
    style.columns
  ) {
    return Infinity;
  }
  // an item of a flex box is as tall as its flexing made it, and so held to
  // that where its height is its own
  if (box.parent?.kind === 'flex' && !box.parent.style.grid) {
    // — and not its content, which a `flex-basis` down a column may say
    // (WPT's css-break/flexbox/single-line-column-flex-fragmentation-050)
    const byContent =
      columnFlex(box.parent) &&
      (style.flexBasis === 'content' || style.flexBasisKeyword !== null);
    return style.height !== AUTO && !byContent ? box.height : Infinity;
  }
  if (style.height !== AUTO || style.heightSize) return box.height;
  return style.maxHeight === 'none' ? Infinity : clampHeight(box, Infinity);
}

/** The same of an item in a line of a column flex box, or in a lane of grid
 *  lanes: its height, where that is its own. */
function laneHeld(box: Box): number {
  const { style } = box;
  return (box.kind === 'block' || box.kind === 'flex') &&
    style.boxDecorationBreak !== 'clone' &&
    !style.columns &&
    (style.height !== AUTO || style.heightSize)
    ? box.height
    : Infinity;
}

/**
 * Whether an item of a flex box of columns grows to hold what it holds
 * where the columns break it: one of no height of its own, in a flex box
 * of none, whose flexing left it shorter than its content, as Blink
 * expands an item of an indefinite size (WPT's css-break/flexbox/
 * single-line-column-flex-fragmentation-054: \`flex-basis: 10px;
 * min-height: 10px` around 150px).
 */
function growsInColumns(box: Box): boolean {
  const parent = box.parent!;
  return (
    flexColumns(parent) &&
    !heightOwn(box) &&
    box.style.height === AUTO &&
    !box.style.heightSize &&
    box.style.maxHeight === 'none' &&
    parent.style.height === AUTO &&
    !parent.style.heightSize &&
    parent.style.maxHeight === 'none'
  );
}

/** Grow an item `growsInColumns` to what it holds, moving the items after
 *  it down by as much and growing its flex box with them. */
function growToContent(box: Box): void {
  const parent = box.parent!;
  // to its children's boxes in its flow, and not what they let overflow,
  // which is no part of it (WPT's css-break/flexbox/single-line-column-
  // flex-fragmentation-072)
  let reach = box.y + box.height;
  for (const child of box.children) {
    if (!flows(child) || child.kind === 'text' || child.kind === 'break') {
      continue;
    }
    reach = Math.max(
      reach,
      child.y + child.height + Math.max(0, child.marginBottom),
    );
  }
  const by = reach - (box.y + box.height);
  if (!(by > EPS)) return;
  box.height += by;
  let after = false;
  for (const sibling of parent.children) {
    if (sibling === box) after = true;
    else if (after && !sibling.outOfFlow) {
      moveTo(sibling, sibling.x, sibling.y + by);
    }
  }
  parent.height += by;
}

/** Whether a box is a flex box of columns. */
function flexColumns(box: Box): boolean {
  const display = box.style.display;
  return (
    box.kind === 'flex' &&
    (display === 'flex' || display === 'inline-flex') &&
    !box.style.grid &&
    columnFlex(box)
  );
}

/** Whether a box is a flex box of rows: a flex box, and not a column. */
function flexRows(box: Box): boolean {
  const display = box.style.display;
  return (
    box.kind === 'flex' &&
    (display === 'flex' || display === 'inline-flex') &&
    !box.style.grid &&
    !columnFlex(box)
  );
}

function overflowsInFlow(box: Box): boolean {
  const bottom = box.y + box.height + EPS;
  for (const line of box.lines ?? []) {
    if (line.y + line.height > bottom) return true;
  }
  for (const child of box.children) {
    if (
      child.outOfFlow ||
      child.isFloat ||
      child.kind === 'text' ||
      child.kind === 'break'
    ) {
      continue;
    }
    if (child.y + child.height > bottom) return true;
  }
  return false;
}

/** How tall the tallest thing in a box's flow no break may fall inside is:
 *  a line, a box that goes whole, or one that says to avoid it. */
function tallestWhole(box: Box): number {
  let tallest = 0;
  for (const line of box.lines ?? []) tallest = Math.max(tallest, line.height);
  for (const child of box.children) {
    if (child.outOfFlow || child.kind === 'text' || child.kind === 'break') {
      continue;
    }
    tallest = Math.max(
      tallest,
      whole(child) || child.style.breakInside === 'avoid'
        ? child.height
        : tallestWhole(child),
    );
  }
  return tallest;
}

function flowReach(box: Box): number {
  let bottom = box.y + box.height;
  for (const line of box.lines ?? []) {
    bottom = Math.max(bottom, line.y + line.height);
  }
  for (const child of box.children) {
    if (child.outOfFlow || child.kind === 'text' || child.kind === 'break') {
      continue;
    }
    bottom = Math.max(bottom, flowReach(child));
  }
  return bottom;
}
