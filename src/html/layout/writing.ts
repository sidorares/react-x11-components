// Vertical writing modes (CSS Writing Modes 4), as a frame turned on its
// side.
//
// A box whose writing mode is vertical inside one that is horizontal is the
// root of an orthogonal flow (7.3). Everything it holds is laid out by the
// horizontal layout this engine has — block flow, lines, floats, tables —
// in a frame whose x is the flow's inline axis and whose y its block axis,
// and the frame is painted turned a quarter, clockwise for `vertical-rl`,
// `vertical-lr` and `sideways-rl` and the other way for `sideways-lr`. The
// frame is an anonymous block box, the root's only child, carrying the turn
// as its transform, so every walk that already goes through a transform —
// paint, the hit test, the damage, a rect read back — goes through this
// one. The root itself is laid out by its parent as any box, in the page's
// own axes, and sizes itself from what its frame came to (`layoutFramed` in
// `block.ts`).
//
// What makes the boxes in the frame lay out in its axes is their styles:
// each is its style turned (`framedStyle`), its physical sides and sizes
// handed to the frame's — the box's right margin is the frame's top in
// `vertical-rl` — so that the horizontal layout reads the flow's block and
// inline sides where it reads top and left. The element's own style, the
// one the cascade keeps and a script reads, is the page's.
//
// `vertical-lr` stacks its lines left to right, which a turn clockwise does
// not: the frame is laid out as `vertical-rl`'s is and its lines and blocks
// put back in the other order down the frame afterwards (`reflectFrame`),
// each moved and none mirrored, so that its glyphs stay the right way up.
import type { Box, LineBox, TextLayoutLike } from './boxes.js';
import { COLUMN_PIECES, FLEX_LINES, RUBY_COLUMNS, columned } from './boxes.js';
import { LEGEND_PLACE, legendsPlaced } from './fieldset.js';
import type { BoxShadow, ComputedStyle, WritingMode } from '../css/style.js';
import {
  copyStyle,
  INLINE_BEFORE_ABSOLUTE,
  turnClippedAxis,
} from '../css/style.js';
import { AUTO } from '../css/values.js';
import type { Len } from '../css/values.js';
import type { Matrix, Primitive, TransformFunction } from '../css/transform.js';
import { lift, multiply4 } from '../css/transform3d.js';
import { mapAnchorCalls } from '../css/anchor.js';
import type {
  AnchorInset,
  AnchorSize,
  AnchorSizeRef,
  InsetSide,
} from '../css/anchor.js';
import type { AnchorSizeField } from '../css/style.js';
import type { TextRun } from '../../richtext/index.js';

/** Each orthogonal flow root's frame, by the root. */
export const FRAMES = new WeakMap<Box, Box>();

/** Each frame's root, by the frame. */
export const FRAME_ROOTS = new WeakMap<Box, Box>();

/** The turn a frame is drawn through, as the writing mode that turns so,
 *  where it is no writing mode of its root's: the frame of a horizontal box
 *  in a vertical flow's frame, which turns back what that frame turned
 *  (`makeFrame`'s `back`). */
const FRAME_TURNS = new WeakMap<Box, WritingMode>();

/** The writing mode a frame is turned as, relative to the axes its root is
 *  laid out in: its root's own, or the turn back of a frame in a frame. */
export function frameTurn(frame: Box): WritingMode {
  return FRAME_TURNS.get(frame) ?? FRAME_ROOTS.get(frame)!.style.writingMode;
}

/** Whether a frame of this writing mode may hold the frame of a horizontal
 *  box, which turns back what it turned. A frame that is put back across
 *  (`reflectFrame`) moves what it holds after it is laid out, and a block
 *  in its flow, or a grid's item, in its flow or placed in its area, is
 *  moved whole with its own frame, as an absolute or a fixed box is, which
 *  is placed after the flow was put back (`placedAfterReflection`), and a
 *  float, which is put back across with its frame (`floatsPutBack`). */
export function holdsTurnBack(
  mode: WritingMode,
  style: ComputedStyle,
  into: Box,
): boolean {
  if (mode === 'horizontal-tb') return false;
  if (!reflects(mode)) return true;
  return (
    style.float !== 'none' ||
    (into.kind === 'flex' && into.style.grid) ||
    style.position === 'static' ||
    style.position === 'relative' ||
    // and a box out of the flow, which is placed after the frame was put
    // back across (`placedAfterReflection`) and is not put back itself
    style.position === 'absolute' ||
    style.position === 'fixed'
  );
}

/** Whether the tree being laid out or painted holds a frame
 *  (`BoxTree.vertical`), set as a layout or a paint of a tree begins: what
 *  the layout's and the paint's questions of each box ask first, so a
 *  document in no vertical writing mode asks a boolean and no more. */
export const framed = { any: false };

/** The quarter turn a frame is drawn through: clockwise, as `rotate(90deg)`
 *  turns it, and the other way. Written as matrices, which are exact where
 *  a turn's cosine is not quite 0. */
const CLOCKWISE: TransformFunction[] = [{ matrix: [0, 1, -1, 0, 0, 0] }];
const ANTICLOCKWISE: TransformFunction[] = [{ matrix: [0, -1, 1, 0, 0, 0] }];

/** Whether a writing mode's frame is turned the other way: `sideways-lr`'s
 *  lines run up the page. */
export function turnsUp(mode: WritingMode): boolean {
  return mode === 'sideways-lr';
}

/** Whether a writing mode stacks its lines left to right while its glyphs
 *  are turned clockwise, which the frame is laid out the other way for and
 *  put back (`reflectFrame`). */
export function reflects(mode: WritingMode): boolean {
  return mode === 'vertical-lr';
}

/**
 * Make `box`, a block container in a vertical writing mode inside a
 * horizontal one, the root of an orthogonal flow: what it holds goes into
 * an anonymous block, its frame, turned a quarter, and every box in the
 * frame takes its style turned into the frame's axes. `frameStyle` is the
 * frame's own, an anonymous block's style under the root's.
 */
export function makeFrame(
  box: Box,
  frameStyle: ComputedStyle,
  /** For a horizontal box in a vertical flow's frame, the writing mode of
   *  the frame it is in: its own frame turns back what that one turned, and
   *  what it holds keeps the page's styles, which are its axes again. */
  back: WritingMode | null = null,
  /** Roots of frames to come that the walk turns and does not go into:
   *  what they hold is in the axes of their own frames. */
  later: ReadonlySet<Box> | null = null,
): Box {
  const mode: WritingMode = back
    ? turnsUp(back)
      ? 'vertical-rl'
      : 'sideways-lr'
    : box.style.writingMode;
  const style = copyStyle(frameStyle);
  style.display = 'block';
  if (!back && setsUpright(box.style)) style.direction = 'ltr';
  style.transform = turnsUp(mode) ? ANTICLOCKWISE : CLOCKWISE;
  style.transformOrigin = [0, 0];
  // a multicol container's columns are its frame's: they run along its
  // inline axis and are as tall as its block size, which the frame lays out
  // as a horizontal flow's (CSS Multi-column 1, 3)
  if (box.style.columns) {
    const own = box.style;
    style.columns = own.columns;
    style.columnCount = own.columnCount;
    style.columnWidth = own.columnWidth;
    style.columnGap = own.columnGap;
    style.columnGapNormal = own.columnGapNormal;
    style.columnFill = own.columnFill;
    style.columnRule = own.columnRule;
    // and the rows `column-height` and `column-wrap` set them in, a row gap
    // apart, and the rules in those gaps (CSS Multi-column 2, 3.7; CSS Gap
    // Decorations 1): all of them logical, so none is turned
    style.columnHeight = own.columnHeight;
    style.columnWrap = own.columnWrap;
    style.rowGap = own.rowGap;
    style.rowGapNormal = own.rowGapNormal;
    style.rowRule = own.rowRule;
    style.ruleOverlap = own.ruleOverlap;
    // and as tall as the root's block size, which its columns are filled to
    // (3.4): the root's content box, which the frame fills across
    if (own.boxSizing === 'content-box' && !own.widthKeyword) {
      style.height = own.width;
      style.maxHeight = own.maxWidth;
    }
    const root = copyStyle(own);
    root.columns = 0;
    box.style = root;
  }
  // A grid's tracks are its frame's too (CSS Writing Modes 4, 7.3; CSS
  // Grid 1, 7.1): the frame is the grid, laid out in the frame's axes,
  // which are a horizontal grid's, its columns down the page and its rows
  // across; and the root is a block around it. Where the root has a width
  // of its own, which is the grid's block size, the frame is as tall as
  // the root's content box, which its rows fill.
  // A flex box's lines are its frame's the same way (CSS Flexbox 1, 2: its
  // main axis is its writing mode's inline axis for a row, which is the
  // frame's across): the frame is the flex box, and the root a block
  // around it.
  // A root's `text-box-trim` trims the lines its frame holds, which run in
  // the frame's axes: the frame trims them, as a horizontal box trims its
  // own, and the root holds them as laid out (CSS Inline 3, 5.1; WPT's
  // text-box-trim-half-leading-block-box-002)
  if (box.style.textBoxTrim !== 'none') {
    style.textBoxTrim = box.style.textBoxTrim;
    const root = copyStyle(box.style);
    root.textBoxTrim = 'none';
    box.style = root;
  }
  // A table's rows and columns are its frame's as a grid's tracks are (CSS
  // Writing Modes 4, 7.3; CSS 2.1 17.2): the frame is the table, laid out
  // in the frame's axes with all of its own style turned into them — its
  // edges, its sizes, its spacing — so that its rows run down the frame,
  // across the page; and the root is a bare block around it, which keeps
  // only what places it in the page's flow. A horizontal one in a vertical
  // flow's frame, which has turned its style already, is its own frame in
  // the style it had on the page.
  const table = box.kind === 'table';
  let frameOwn = style;
  if (table) {
    frameOwn = tableFrameStyle(
      back
        ? copyStyle(UNFRAMED.get(box.style) ?? box.style)
        : framedStyle(box.style, mode),
      style,
    );
    box.style = tableRootStyle(box.style, frameStyle);
    box.kind = 'block';
  }
  const grid = box.kind === 'flex';
  if (grid) {
    const own = box.style;
    const to = style as unknown as Record<string, unknown>;
    const from = own as unknown as Record<string, unknown>;
    const fields = own.grid ? GRID_CONTAINER_FIELDS : FLEX_CONTAINER_FIELDS;
    for (const field of fields) to[field] = from[field];
    style.display = 'flex';
    if (own.width !== 'auto' && !own.widthKeyword) style.height = { pct: 100 };
    // and no taller than the root's greatest width, where that is a length
    // of its content box: a column's lines wrap at it, as a horizontal one's
    // wrap at a `max-height` (CSS Flexbox 1, 9.3; WPT's
    // flexbox-flex-wrap-flexing-003)
    else if (
      typeof own.maxWidth === 'number' &&
      own.boxSizing === 'content-box' &&
      !own.maxWidthKeyword
    ) {
      style.maxHeight = own.maxWidth;
    }
    const root = copyStyle(own);
    root.display = own.display === 'inline-flex' ? 'inline-block' : 'block';
    root.grid = false;
    root.gridLanes = false;
    box.style = root;
    box.kind = 'block';
  }
  const frame = new (box.constructor as typeof Box)(
    table ? 'table' : grid ? 'flex' : 'block',
    null,
    frameOwn,
  );
  // a list item's marker goes beside its first line, which is the frame's
  // and turned with it: none is drawn for it yet
  box.marker = null;
  const children = box.children;
  box.children = [];
  box.append(frame);
  // the top layer is against the viewport, not the flow: a
  // `::view-transition` (and a `::backdrop`) on a vertical root must stay
  // on the root in the page's axes — putting it in the frame would turn
  // its groups and swap their width/height (`*-root-vertical-writing-mode`,
  // `massive-element-*-of-viewport-*` under `vertical-lr`)
  const intoFrame: Box[] = [];
  for (const child of children) {
    if (child.topLayer) {
      child.parent = box;
      box.children.push(child);
    } else {
      child.parent = frame;
      intoFrame.push(child);
    }
  }
  frame.children = intoFrame;
  if (back) {
    FRAME_TURNS.set(frame, mode);
    FRAMES.set(box, frame);
    FRAME_ROOTS.set(frame, box);
    return frame;
  }
  const turned = new Map<ComputedStyle, ComputedStyle>();
  const stack: Box[] = [...intoFrame];
  while (stack.length) {
    const at = stack.pop()!;
    // a box in the top layer is laid out against the viewport and drawn in
    // the page's axes, wherever in the frame its element is, so it and what
    // it holds keep the page's styles (WPT's dialog centering): turned, a
    // dialog's width was its height
    if (at.topLayer) continue;
    let own = turned.get(at.style);
    if (!own) {
      own = framedStyle(at.style, mode);
      turned.set(at.style, own);
    }
    at.style = own;
    if (later?.has(at)) continue;
    for (const child of at.children) stack.push(child);
  }
  FRAMES.set(box, frame);
  FRAME_ROOTS.set(frame, box);
  return frame;
}

/** A table's frame's style: the table's own in the frame's axes, `out`,
 *  given the turn of `frame` and none of what places it in the page's flow,
 *  which its root keeps (`tableRootStyle`). */
function tableFrameStyle(
  out: ComputedStyle,
  frame: ComputedStyle,
): ComputedStyle {
  out.display = 'table';
  out.transform = frame.transform;
  out.transformOrigin = frame.transformOrigin;
  out.translate = null;
  out.rotate = null;
  out.scale = null;
  out.position = 'static';
  out.float = 'none';
  out.clear = 'none';
  out.zIndex = 'auto';
  out.alignmentBaseline = 'baseline';
  out.baselineShift = 0;
  for (const side of FRAME_SIDES) {
    (out as unknown as Record<string, unknown>)[`margin${side}`] = 0;
    (out as unknown as Record<string, unknown>)[side.toLowerCase()] = AUTO;
  }
  return out;
}

/** A vertical table's root: a block, inline where the table is, with what
 *  places the table in the page's flow and nothing it draws. */
function tableRootStyle(
  own: ComputedStyle,
  anonymous: ComputedStyle,
): ComputedStyle {
  const out = copyStyle(anonymous);
  out.display = own.display === 'inline-table' ? 'inline-block' : 'block';
  out.position = own.position;
  out.float = own.float;
  out.clear = own.clear;
  out.zIndex = own.zIndex;
  out.alignmentBaseline = own.alignmentBaseline;
  out.baselineShift = own.baselineShift;
  out.transform = own.transform;
  out.transformOrigin = own.transformOrigin;
  out.translate = own.translate;
  out.rotate = own.rotate;
  out.scale = own.scale;
  const from = own as unknown as Record<string, unknown>;
  const to = out as unknown as Record<string, unknown>;
  for (const side of FRAME_SIDES) {
    to[`margin${side}`] = from[`margin${side}`];
    to[side.toLowerCase()] = from[side.toLowerCase()];
  }
  // and what makes it an item of a flex box or a grid, which the root is
  // in the table's place: how it flexes, where it is placed and how it is
  // aligned
  for (const field of ITEM_FIELDS) to[field] = from[field];
  return out;
}

/** What makes a box an item of the flex box or the grid it is in, which a
 *  vertical table's root keeps (`tableRootStyle`). All of them are of the
 *  container's axes, so none is turned. */
const ITEM_FIELDS = [
  'flexGrow',
  'flexShrink',
  'flexBasis',
  'flexBasisSize',
  'flexBasisKeyword',
  'flexRead',
  'order',
  'alignSelf',
  'alignSelfText',
  'justifySelf',
  'justifySelfText',
  'gridColumnStart',
  'gridColumnEnd',
  'gridRowStart',
  'gridRowEnd',
] as const satisfies readonly (keyof ComputedStyle)[];

/** What makes a box a flex container, which a vertical flex box's frame
 *  takes from its root (`makeFrame`): the direction and the wrapping, the
 *  gaps and their rules, and the alignment of the lines and of the items.
 *  All of them logical, so none is turned. */
const FLEX_CONTAINER_FIELDS = [
  'flexDirection',
  'flexWrap',
  'flexBalance',
  'columnGap',
  'columnGapNormal',
  'rowGap',
  'rowGapNormal',
  'justifyContent',
  'justifyContentText',
  'alignContent',
  'alignContentText',
  'justifyItems',
  'justifyItemsText',
  'alignItems',
  'alignItemsText',
  'columnRule',
  'rowRule',
] as const;

/** What makes a box a grid container, which a vertical grid's frame takes
 *  from its root (`makeFrame`): the templates, the implicit tracks and the
 *  flow, the gaps and their rules, and the alignment of the tracks and of
 *  the items. All of them logical, so none is turned. */
const GRID_CONTAINER_FIELDS = [
  'grid',
  'gridLanes',
  'gridColumns',
  'gridRows',
  'gridAreas',
  'gridAutoFlow',
  'gridAutoColumns',
  'gridAutoColumnsWritten',
  'gridAutoRows',
  'gridAutoRowsWritten',
  'gridLanesDirection',
  'gridLanesPack',
  'fitTolerance',
  'columnGap',
  'columnGapNormal',
  'rowGap',
  'rowGapNormal',
  'justifyContent',
  'justifyContentText',
  'alignContent',
  'alignContentText',
  'justifyItems',
  'justifyItemsText',
  'alignItems',
  'alignItemsText',
  'columnRule',
  'rowRule',
] as const;

type Side = 'Top' | 'Right' | 'Bottom' | 'Left';

/** Which physical side each of the frame's — top, right, bottom, left —
 *  is: a turn clockwise puts the frame's top at the page's right, and one
 *  the other way at its left. */
const CLOCKWISE_SIDES: readonly Side[] = ['Right', 'Bottom', 'Left', 'Top'];
const ANTICLOCKWISE_SIDES: readonly Side[] = ['Left', 'Top', 'Right', 'Bottom'];
/** `vertical-lr`'s margins: laid out as `vertical-rl`'s and its blocks put
 *  back in the other order across (`reflectFrame`), the margin a block has
 *  before it in the frame is the one after it on the page. */
const REFLECTED_MARGINS: readonly Side[] = ['Left', 'Bottom', 'Right', 'Top'];

/** Whether a box in `mode`'s frame takes its margins reflected
 *  (`REFLECTED_MARGINS`): a block, a float or a positioned box, which
 *  `reflectFrame` puts back across. An inline-level one is on a line, and a
 *  line is moved whole, so its right margin is still on the page's right. */
function reflectsMargins(
  style: { display: string },
  mode: WritingMode,
): boolean {
  if (!reflects(mode)) return false;
  const display = style.display;
  return !(
    display === 'inline' ||
    display === 'inline-block' ||
    display === 'inline-flex' ||
    display === 'inline-table'
  );
}
const FRAME_SIDES: readonly Side[] = ['Top', 'Right', 'Bottom', 'Left'];

/** A box's margins in `mode`'s frame — top, right, bottom, left — where the
 *  frame has the box once `reflectFrame` has put its blocks back across: a
 *  box that takes them reflected (`reflectsMargins`) was laid out with the
 *  margin before it that is after it now, so its top and bottom are the
 *  other way round. What a scroll container's frame counts of its
 *  children's margin boxes (`frameBounds` in `scroll.ts`). */
export function marginsPutBack(
  box: Pick<
    Box,
    'style' | 'marginTop' | 'marginRight' | 'marginBottom' | 'marginLeft'
  >,
  mode: WritingMode,
): [number, number, number, number] {
  return reflectsMargins(box.style, mode)
    ? [box.marginBottom, box.marginRight, box.marginTop, box.marginLeft]
    : [box.marginTop, box.marginRight, box.marginBottom, box.marginLeft];
}

/** The style each turned one was made from (`framedStyle`): what a float's
 *  `shape-outside` is laid down from, on the page, before it is turned into
 *  the frame (`float-shape.ts`). */
export const UNFRAMED = new WeakMap<ComputedStyle, ComputedStyle>();

/** Whether `text-orientation: upright` sets a style's text, which makes its
 *  used direction `ltr` and its characters all strongly left to right, as
 *  Gecko has it (CSS Writing Modes 4, 5.1): a table in it runs down the
 *  page whatever its `direction`. */
export function setsUpright(style: ComputedStyle): boolean {
  const mode = style.writingMode;
  return (
    style.textOrientation === 'upright' &&
    (mode === 'vertical-rl' || mode === 'vertical-lr')
  );
}

/**
 * A style as the frame of a writing mode lays it out: its physical sides
 * each handed to the side of the frame that is drawn there, its widths to
 * its heights, its corners to the corners they are drawn at and its
 * shadows' offsets turned back — so that a box laid out in the frame and
 * drawn turned with it has its right margin on the page's right.
 */
export function framedStyle(
  style: ComputedStyle,
  mode: WritingMode,
): ComputedStyle {
  const out = copyStyle(style);
  UNFRAMED.set(out, style);
  if (setsUpright(style)) out.direction = 'ltr';
  // what was inline-level before it was made absolute still is: its
  // static position is on its line (`staticPositions`), which a mark kept
  // by the style it was made with says
  if (INLINE_BEFORE_ABSOLUTE.has(style)) INLINE_BEFORE_ABSOLUTE.add(out);
  const up = turnsUp(mode);
  const sides = up ? ANTICLOCKWISE_SIDES : CLOCKWISE_SIDES;
  const margins = reflectsMargins(style, mode) ? REFLECTED_MARGINS : sides;
  const from = style as unknown as Record<string, unknown>;
  const to = out as unknown as Record<string, unknown>;
  for (let i = 0; i < 4; i += 1) {
    const side = FRAME_SIDES[i];
    const page = sides[i];
    to[`padding${side}`] = from[`padding${page}`];
    to[`border${side}Width`] = from[`border${page}Width`];
    to[`border${side}Style`] = from[`border${page}Style`];
    to[`border${side}Color`] = from[`border${page}Color`];
    to[`margin${side}`] = from[`margin${margins[i]}`];
    to[side.toLowerCase()] = from[page.toLowerCase()];
  }
  out.width = style.height;
  out.height = style.width;
  out.minWidth = style.minHeight;
  out.minHeight = style.minWidth;
  out.maxWidth = style.maxHeight;
  out.maxHeight = style.maxWidth;
  out.widthKeyword = style.heightKeyword;
  out.heightKeyword = style.widthKeyword;
  out.minWidthKeyword = style.minHeightKeyword;
  out.minHeightKeyword = style.minWidthKeyword;
  out.maxWidthKeyword = style.maxHeightKeyword;
  out.maxHeightKeyword = style.maxWidthKeyword;
  out.widthSize = style.heightSize;
  out.heightSize = style.widthSize;
  out.minWidthSize = style.minHeightSize;
  out.minHeightSize = style.minWidthSize;
  out.maxWidthSize = style.maxHeightSize;
  out.maxHeightSize = style.maxWidthSize;
  out.containIntrinsicWidth = style.containIntrinsicHeight;
  out.containIntrinsicHeight = style.containIntrinsicWidth;
  out.containIntrinsicAutoWidth = style.containIntrinsicAutoHeight;
  out.containIntrinsicAutoHeight = style.containIntrinsicAutoWidth;
  out.overflowX = style.overflowY;
  out.overflowY = style.overflowX;
  turnClippedAxis(style, out);
  // a table's spacing is across its columns and then down its rows, in its
  // own writing mode, whatever the page's (all three engines take it so):
  // a vertical one's is in the frame's axes already
  if (style.writingMode === 'horizontal-tb') {
    out.borderSpacing = style.borderSpacingY;
    out.borderSpacingY = style.borderSpacing;
  }
  if (style.aspectRatio) {
    out.aspectRatio = {
      ...style.aspectRatio,
      ratio: 1 / style.aspectRatio.ratio,
    };
  }
  // the corners, from the one the frame's top left is drawn at round, each
  // radius across the frame its radius down the page
  const shift = up ? 3 : 1;
  const across = style.borderRadius;
  const down = style.borderRadiusY ?? across;
  const at = (list: readonly unknown[], i: number) => list[(i + shift) % 4];
  out.borderRadius = [0, 1, 2, 3].map((i) =>
    at(down, i),
  ) as ComputedStyle['borderRadius'];
  const radiiY = [0, 1, 2, 3].map((i) =>
    at(across, i),
  ) as ComputedStyle['borderRadiusY'] & object;
  out.borderRadiusY = radiiY.every((r, i) => r === out.borderRadius[i])
    ? null
    : radiiY;
  if (style.cornerShape.some((k) => k !== 1)) {
    out.cornerShape = [0, 1, 2, 3].map((i) =>
      at(style.cornerShape, i),
    ) as unknown as ComputedStyle['cornerShape'];
  }
  if (style.boxShadow)
    out.boxShadow = style.boxShadow.map((s) => turned(s, up));
  if (style.textShadow) {
    out.textShadow = style.textShadow.map((s) => turned(s, up));
  }
  turnTransforms(style, out, up);
  turnAnchoring(style, out, mode);
  return out;
}

/**
 * What places a box against its anchor, in the frame's axes: each
 * `anchor()` inset at the frame's side drawn where the page's is, reading
 * the anchor's side drawn where it reads, and each `anchor-size()` the
 * frame's size the page's is — the logical sides and sizes as they are,
 * which the layout reads against the writing modes there — and the
 * `@position-try` rules' styles turned as the box's is.
 */
function turnAnchoring(
  style: ComputedStyle,
  out: ComputedStyle,
  mode: WritingMode,
): void {
  const insets = style.anchorInsets;
  if (insets) {
    const turnedInsets: Partial<Record<InsetSide, AnchorInset>> = {};
    for (const [side, inset] of Object.entries(insets) as [
      InsetSide,
      AnchorInset,
    ][]) {
      turnedInsets[frameSideOf(side, mode)] = mapAnchorCalls(inset, (ref) =>
        typeof ref.side === 'string' && PHYSICAL.has(ref.side)
          ? { ...ref, side: frameSideOf(ref.side as PhysicalSide, mode) }
          : ref,
      );
    }
    out.anchorInsets = turnedInsets;
  }
  const sizes = style.anchorSizes;
  if (sizes) {
    const across = (ref: AnchorSizeRef): AnchorSizeRef =>
      ref.size === 'width'
        ? { ...ref, size: 'height' }
        : ref.size === 'height'
          ? { ...ref, size: 'width' }
          : ref;
    // each field at the frame's the page's is laid out at, as
    // `framedStyle` hands the box's own over: a margin as its margins are
    const sides = turnsUp(mode) ? ANTICLOCKWISE_SIDES : CLOCKWISE_SIDES;
    const margins = reflectsMargins(style, mode) ? REFLECTED_MARGINS : sides;
    const to: Record<string, AnchorSizeField> = {
      width: 'height',
      height: 'width',
      minWidth: 'minHeight',
      minHeight: 'minWidth',
      maxWidth: 'maxHeight',
      maxHeight: 'maxWidth',
    };
    for (let i = 0; i < 4; i += 1) {
      const frame = FRAME_SIDES[i];
      to[sides[i].toLowerCase()] = frame.toLowerCase() as AnchorSizeField;
      to[`margin${margins[i]}`] = `margin${frame}` as AnchorSizeField;
    }
    const turnedSizes: Partial<Record<AnchorSizeField, AnchorSize>> = {};
    for (const [field, size] of Object.entries(sizes) as [
      AnchorSizeField,
      AnchorSize,
    ][]) {
      turnedSizes[to[field] ?? field] = mapAnchorCalls(size, across);
    }
    out.anchorSizes = turnedSizes;
  }
  if (style.positionTryStyles) {
    out.positionTryStyles = style.positionTryStyles.map(
      (tried) => tried && framedStyle(tried, mode),
    );
  }
}

const PHYSICAL = new Set<string>(['top', 'right', 'bottom', 'left']);

/** A shadow's offset in the frame's axes: the one the turn takes to the
 *  offset written. */
function turned(shadow: BoxShadow, up: boolean): BoxShadow {
  return up
    ? { ...shadow, x: -shadow.y, y: shadow.x }
    : { ...shadow, x: shadow.y, y: -shadow.x };
}

/** Shadows of the page's as a frame `turns` quarter turns round lays them
 *  out (`quarterTurnsOf`): a highlight's, which is no box's to turn. */
export function turnedShadows(
  shadows: BoxShadow[],
  turns: number,
): BoxShadow[] {
  if (turns === 0) return shadows;
  return shadows.map((s) =>
    turns === 2 ? { ...s, x: -s.x, y: -s.y } : turned(s, turns === 3),
  );
}

/**
 * A box's own transforms in the frame's axes (CSS Writing Modes 4, 7.1:
 * they are physical): the frame draws the box through its turn, so a
 * transform kept as written was the page's turned with it, and a
 * `translateY()` in a vertical flow moved the box across the page. Each
 * function is the page's taken through the turn and back — what the
 * frame's matrix `R` makes of `M` is `R⁻¹ M R` — written as the function
 * that is, so that a percentage in a translation is still of the side of
 * the box it was of: the page's width is the frame's height. And the
 * origin they are about is the same point of the box.
 */
function turnTransforms(
  style: ComputedStyle,
  out: ComputedStyle,
  up: boolean,
): void {
  if (style.transform) {
    out.transform = style.transform.map((fn) => turnedFunction(fn, up));
  }
  if (style.translate) {
    const [x, y, z] = style.translate;
    out.translate = up ? [negated(y), x, z] : [y, negated(x), z];
  }
  if (style.rotate) out.rotate = turnedPrimitive(style.rotate, up);
  if (style.scale) {
    const [x, y, z] = style.scale;
    out.scale = [y, x, z];
  }
  // the point of the box the origin is, from the frame's top left: the
  // frame's top is the page's right where it turns clockwise, its left
  // where it turns the other way
  const [ox, oy] = style.transformOrigin;
  out.transformOrigin = up ? [fromFarEnd(oy), ox] : [oy, fromFarEnd(ox)];
}

/** The frame's quarter turns as matrices, and each one's way back. */
const CLOCKWISE_M: Matrix = [0, 1, -1, 0, 0, 0];
const ANTICLOCKWISE_M: Matrix = [0, -1, 1, 0, 0, 0];

function turnedFunction(fn: TransformFunction, up: boolean): TransformFunction {
  if ('by' in fn) {
    const [x, y] = fn.by;
    return { ...fn, by: up ? [negated(y), x] : [y, negated(x)] };
  }
  const prim = fn.fn ? { fn: turnedPrimitive(fn.fn, up) } : {};
  if ('matrix' in fn) {
    // the linear part is the same through either turn; the translation is
    // the page's turned back
    const [a, b, c, d, e, f] = fn.matrix;
    return {
      matrix: [d, -c, -b, a, up ? -f : f, up ? e : -e],
      ...prim,
    };
  }
  const turn = up ? ANTICLOCKWISE_M : CLOCKWISE_M;
  const back = up ? CLOCKWISE_M : ANTICLOCKWISE_M;
  return {
    solid: multiply4(lift(back), multiply4(fn.solid, lift(turn))),
    ...prim,
  };
}

function turnedPrimitive<T extends Primitive>(p: T, up: boolean): T;
function turnedPrimitive(p: Primitive, up: boolean): Primitive {
  switch (p.kind) {
    case 'scale':
      return { ...p, x: p.y, y: p.x };
    case 'skew':
      return { ...p, x: -p.y, y: -p.x };
    case 'rotate3d':
      // a turn about an axis in the page is about that axis in the frame
      return up ? { ...p, x: -p.y, y: p.x } : { ...p, x: p.y, y: -p.x };
    default:
      // a turn in the plane, and a perspective, are the same either way
      return p;
  }
}

/** A length the other way. */
function negated(len: Len): Len {
  if (typeof len === 'number') return -len;
  if (len === AUTO) return len;
  if (len.of?.text !== undefined) {
    return { ...len, of: { ...len.of, text: `calc(-1 * (${len.of.text}))` } };
  }
  if (len.of) {
    return {
      ...len,
      of: {
        ...len.of,
        // a weighted sum is negated term by term, and keeps its weights
        max: len.of.weights ? len.of.max : !len.of.max,
        args: len.of.args.map(negated),
      },
    };
  }
  return len.px === undefined
    ? { ...len, pct: -len.pct }
    : { ...len, pct: -len.pct, px: -len.px };
}

/** A length from the far end of what it is a length along: `100%` less it.
 *  A `min()` or a `max()` of a percentage, which no `Pct` says less from,
 *  is left as it is. */
function fromFarEnd(len: Len): Len {
  if (typeof len === 'number') return { pct: 100, px: -len };
  if (len === AUTO || len.of) return len;
  return { pct: 100 - len.pct, px: -(len.px ?? 0) };
}

/**
 * Whether a character stands upright in a vertical line where its
 * `text-orientation` is `mixed`: the scripts and symbols Unicode's
 * Vertical_Orientation gives `U` or `Tu` (UAX #50) — Han, kana, Hangul,
 * Yi, Bopomofo, the CJK symbols and punctuation, fullwidth forms and the
 * enclosed and pictographic symbols — where the rest of the text is set
 * turned on its side. `Tr` (a bracket, a long vowel mark) is upright too,
 * since its vertical form is the face's to give (`vert`).
 */
export function uprightInMixed(cp: number): boolean {
  if (cp < 0x1100) {
    return (
      cp === 0xa7 ||
      cp === 0xa9 ||
      cp === 0xae ||
      cp === 0xb1 ||
      cp === 0xbc ||
      cp === 0xbd ||
      cp === 0xbe ||
      cp === 0xd7 ||
      cp === 0xf7
    );
  }
  if (cp <= 0x11ff) return true; // Hangul Jamo
  if (cp >= 0x2460 && cp <= 0x24ff) return true; // enclosed alphanumerics
  if (cp >= 0x25a0 && cp <= 0x27bf) return true; // shapes, symbols, dingbats
  if (cp >= 0x2e80 && cp <= 0xa4cf) return true; // CJK through Yi
  if (cp >= 0xa960 && cp <= 0xa97f) return true; // Hangul Jamo Extended-A
  if (cp >= 0xac00 && cp <= 0xd7ff) return true; // Hangul
  if (cp >= 0xe000 && cp <= 0xfaff) return true; // private use, compatibility
  if (cp >= 0xfe10 && cp <= 0xfe1f) return true; // vertical forms
  if (cp >= 0xfe30 && cp <= 0xfe6f) return true; // compatibility, small forms
  // fullwidth forms, but the hyphen-minus and the three signs between the
  // semicolon and the question mark, which are turned as their halfwidth
  // ones are
  if (cp >= 0xff00 && cp <= 0xff60) {
    return cp !== 0xff0d && (cp < 0xff1c || cp > 0xff1e);
  }
  if (cp >= 0xffe0 && cp <= 0xffe7) return true;
  if (cp >= 0x1f000 && cp <= 0x1faff) return true; // pictographs, emoji
  return cp >= 0x20000 && cp <= 0x3fffd; // the CJK supplementary planes
}

/**
 * A run a vertical line sets upright, one character of it, carries the
 * layout that character is drawn from, upright, under this key: a laid run
 * hands its run back as its `span`, and a copy of the run made on the way
 * to the engine — `{ ...run, nowrap }` — keeps it, as it would not keep
 * the run's identity. No engine reads it, and no cache compares it: the
 * run's spacing has a hair in it no horizontal run's has
 * (`uprightItems`).
 *
 * Upright text is laid out in the frame as a horizontal line, each upright
 * character a run of its own spaced to an em, which is how far a vertical
 * line advances over an upright glyph, and the run is left out of what the
 * frame draws and drawn after the frame, upright, at where the turn puts
 * its cell's middle (`paintUpright` in `paint.ts`). So no engine is asked
 * to turn a glyph back, and ntk, which turns none, draws it as it draws
 * any.
 */
const UPRIGHT = Symbol('upright');

/** Mark a run as set upright, drawn from `glyph`. */
export function setUpright(
  run: TextRun,
  glyph: TextLayoutLike,
  /** How far along the line the glyph is drawn from its cell's middle: a
   *  punctuation trimmed to half its cell keeps the half its ink is in. */
  shift = 0,
): void {
  (run as unknown as Record<symbol, TextLayoutLike>)[UPRIGHT] = glyph;
  if (shift) (run as unknown as Record<symbol, number>)[SHIFT] = shift;
}

const SHIFT = Symbol('upright shift');

/** How far along the line a run set upright draws its glyph from its
 *  cell's middle (`setUpright`). */
function uprightShiftOf(run: TextRun | undefined): number {
  return (run && (run as unknown as Record<symbol, number>)[SHIFT]) || 0;
}

const HYPHEN = Symbol('hyphen');

/** The glyphs a line that breaks at an upright soft hyphen's run ends in,
 *  a cell each, one under the other (`setUpright`, for the run they are the
 *  hyphen of): nothing of the run is drawn where no line breaks there. */
export function setHyphenGlyphs(
  run: TextRun,
  glyphs: readonly TextLayoutLike[],
): void {
  setUpright(run, glyphs[0]);
  (run as unknown as Record<symbol, readonly TextLayoutLike[]>)[HYPHEN] =
    glyphs;
}

/** The glyph a run set upright is drawn from, or undefined for any other
 *  run. */
export function uprightGlyphOf(
  run: TextRun | undefined,
): TextLayoutLike | undefined {
  return run && (run as unknown as Record<symbol, TextLayoutLike>)[UPRIGHT];
}

/** One upright character on a layout's line, from the layout's origin: its
 *  cell across, the middle of its em box down, and its glyph's layout. */
export interface UprightCell {
  x: number;
  width: number;
  /** How far along the line from the cell's middle its glyph is drawn. */
  shift: number;
  /** Where its middle is down the frame, from the layout's origin. */
  middle: number;
  glyph: TextLayoutLike;
  /** Where its run starts in the layout's text, in code units. */
  at: number;
}

/** How far a face's central baseline is above its alphabetic one: half way
 *  between its ascent and its descent, each a whole number of pixels, as
 *  Blink takes them, and the odd one over the baseline (`ascentOnLine` in
 *  `inline.ts`). */
export function liftOf(face: { ascent: number; descent: number }): number {
  const ascent = Math.round(face.ascent);
  return ascent - Math.ceil((ascent + Math.round(face.descent)) / 2);
}

/** A layout's upright cells, a list for each of its lines — null for a
 *  layout with none — worked out once for the layout, which is kept across
 *  passes (`TextLayoutCache`). */
const CELLS = new WeakMap<TextLayoutLike, UprightCell[][] | null>();

/** The cells of a layout's lines that are set upright, or null where none
 *  is (`setUpright`). */
export function uprightCells(layout: TextLayoutLike): UprightCell[][] | null {
  let cells = CELLS.get(layout);
  if (cells !== undefined) return cells;
  cells = null;
  for (let i = 0; i < layout.lines.length; i += 1) {
    const line = layout.lines[i];
    for (const run of line.runs) {
      const glyph = uprightGlyphOf(run.span);
      if (!glyph) continue;
      const hyphen = (
        run.span as unknown as Record<symbol, readonly TextLayoutLike[]>
      )[HYPHEN];
      const shown = (run as { hyphen?: boolean }).hyphen;
      if (hyphen ? !shown : run.end <= run.start) continue;
      cells ??= layout.lines.map(() => []);
      const glyphs = hyphen ?? [glyph];
      const width = run.width / glyphs.length;
      for (let k = 0; k < glyphs.length; k += 1) {
        const own = glyphs[k].lines[0];
        cells[i].push({
          x: line.x + run.x + k * width,
          shift: uprightShiftOf(run.span),
          width,
          middle: own ? line.baseline - liftOf(own) : line.y + line.height / 2,
          glyph: glyphs[k],
          at: run.start,
        });
      }
    }
  }
  CELLS.set(layout, cells);
  return cells;
}

/** Whether every run of a layout that draws a glyph is set upright: what
 *  the frame need not draw at all. */
export function allUpright(layout: TextLayoutLike): boolean {
  for (const line of layout.lines) {
    for (const run of line.runs) {
      if (run.end <= run.start) continue;
      if (!uprightGlyphOf(run.span)) return false;
    }
  }
  return true;
}

/** The lines of each box `reflectFrame` put back in the other order, by
 *  the box and the pass of it, so that a box no layout has laid out again
 *  since is not put back twice. */
const REFLECTED = new WeakMap<Box, number>();

/** Whether what a box holds is still to be put back across it: it runs left
 *  to right, and `reflectFrame` has not been over its last layout. A layout
 *  kept from an earlier pass over the frame has been, and its lines are
 *  where they go. */
export function awaitsReflection(box: Box): boolean {
  const mode = box.style.writingMode;
  return (
    (mode === 'vertical-lr' || mode === 'sideways-lr') &&
    REFLECTED.get(box) !== box.layoutSerial
  );
}

/** For a grid, or grid lanes, in a `vertical-lr` frame, the height its
 *  rows, or its lanes' stacking, were put back across in (`reflectFrame`):
 *  laid out from its content box's top, as `vertical-rl`'s, a row at
 *  `[a, b]` of it is at `rows - b` to `rows - a` after, as a column of a
 *  right-to-left grid is mirrored in `GridTracks.mirror`. */
export const ROWS_MIRRORED = new WeakMap<Box, number>();

/**
 * Put a `vertical-lr` frame's lines and blocks back in the order its block
 * axis runs, left to right: laid out down the frame as `vertical-rl`'s,
 * which the turn draws right to left, each line and each block in flow is
 * moved to where it would be laid out from the other end — moved whole,
 * and nothing in it mirrored — and what is in each block put back so
 * within it. A block no layout has laid out since it was put back
 * (`layoutSerial`) is left as it is.
 */
export function reflectFrame(
  frame: Box,
  /** How far across the root's content box is: what the frame's own
   *  blocks are put back across, whatever they come to. */
  extent: number,
  move: (box: Box, dx: number, dy: number) => void,
  moveLine: (line: LineBox, dy: number) => void,
  /** Whether a box is a formatting context of its own, which its floats
   *  are put back across (`establishesBFC`). */
  formattingRoot: (box: Box) => boolean = () => false,
  /** Whether the frame's own flow runs left to right. A `vertical-rl`
   *  frame's does not: only the blocks in it that run left to right — a
   *  `vertical-lr` flex item in a `vertical-rl` box — have what is in them
   *  put back, each across its own content box. */
  frameLeftToRight = true,
): void {
  const floats = floatsPutBack(frame, extent, formattingRoot, frameLeftToRight);
  const stack: Box[] = [frame];
  while (stack.length) {
    const box = stack.pop()!;
    // a block container's lines and blocks: a table's rows and an inline
    // box's text are where their own layout put them, and only what is in
    // them is put back
    // and a grid's items, which it places from its rows, and grid lanes',
    // which they stack, down the frame
    const grid = box.kind === 'flex' && box.style.grid;
    // and a flex box's items, which it lays out from its cross start, the
    // frame's top: in a flow that runs left to right that is the page's
    // left, and the items are put back across its content box as blocks
    // are, which puts its lines, its cross axis and a column's main axis
    // the right way round (WPT's css-flexbox/flex-aspect-ratio-img-vert-lr)
    const flex = box.kind === 'flex' && !box.style.grid;
    const container =
      box.kind === 'block' ||
      box.kind === 'table-cell' ||
      box.kind === 'table-caption' ||
      grid ||
      flex;
    // a block that runs right to left in it — a `vertical-rl` aside in a
    // `vertical-lr` flow — was laid out as it reads: it is moved whole by
    // what it is in, and its own lines and blocks are left in its order
    // (WPT's css-writing-modes/available-size-020, its reference), where
    // what is in it that runs left to right is still put back
    const leftToRight =
      (box === frame && frameLeftToRight) ||
      box.style.writingMode === 'vertical-lr' ||
      box.style.writingMode === 'sideways-lr';
    if (
      box.kind === 'table' &&
      leftToRight &&
      REFLECTED.get(box) !== box.layoutSerial
    ) {
      REFLECTED.set(box, box.layoutSerial);
      reflectTable(box, move);
    }
    // a ruby column's base and its annotations are placed about the line,
    // whose over side is at the right in this flow too, and stack no way: put
    // back across, an annotation was under its base, and the base off the
    // line's middle (WPT's ruby-overhang-spaces-vertical-006)
    if (
      container &&
      leftToRight &&
      !RUBY_COLUMNS.has(box) &&
      REFLECTED.get(box) !== box.layoutSerial
    ) {
      REFLECTED.set(box, box.layoutSerial);
      const top = box.contentY;
      const bottom = top + (box === frame ? extent : box.contentHeight);
      // and a multicol container's rows of columns, which its rules are
      // worked out from as `vertical-rl`'s
      if (grid || box.style.columns) ROWS_MIRRORED.set(box, bottom - top);
      // and a flex row's lines, each of whose items is as far from the
      // line's other end now
      const ruled = grid ? undefined : FLEX_LINES.get(box);
      if (ruled && !box.style.flexDirection.startsWith('column')) {
        for (const line of ruled) {
          line.leads = line.leads.map((lead, i) => {
            const b = line.items[i];
            return line.size - lead - b.height - b.marginTop - b.marginBottom;
          });
        }
      }
      if (box.lines) {
        // what is on a line is moved with it (`moveLine`)
        for (const line of box.lines) {
          moveLine(line, top + bottom - 2 * line.y - line.height);
        }
      } else {
        // a fieldset's legend, in its border at the frame's top, goes to
        // its border at the bottom, its block start once put back
        // (`LegendPlace.flipped`)
        const place = legendsPlaced.any ? LEGEND_PLACE.get(box) : undefined;
        const legend = place?.flipped ? place.legend : null;
        for (const child of box.children) {
          if (child === legend) {
            move(child, 0, 2 * box.y + box.height - 2 * child.y - child.height);
            continue;
          }
          if (child.outOfFlow || child.isFloat) continue;
          // a turn-back root's own frame is placed in it, turned, and its
          // box is not where it draws: the root is moved, and it with it
          if (FRAME_ROOTS.has(child)) continue;
          // a box columns broke is in a column a piece at a time, each put
          // back across on its own: moved whole, a piece of it in a column
          // it fills less of kept the other end of that column, and the
          // whole box its background is placed in ran the way it was laid
          // out (WPT's css-break/background-image-002)
          const pieces = columned.any ? COLUMN_PIECES.get(child) : undefined;
          const was = pieces?.map((p) => [p.y, p.wholeY]);
          move(child, 0, top + bottom - 2 * child.y - child.height);
          pieces?.forEach((p, i) => {
            p.y = top + bottom - was![i][0] - p.height;
            p.wholeY = top + bottom - was![i][1] - p.wholeHeight;
          });
        }
      }
      // an out-of-flow box is laid out after, from where it would have
      // been in this flow, which is put back across by its own size then:
      // one in an inline box among the lines too, whose static position is
      // the block's (`staticPositions`)
      const mirror = top + bottom - 2 * box.y;
      const statics = (holder: Box): void => {
        for (const child of holder.children) {
          if (child.kind === 'inline') statics(child);
          const at = child.outOfFlow ? child.staticPosition : null;
          if (at && at.from === box && !at.inside) at.mirror = mirror;
        }
      };
      statics(box);
    }
    for (const child of box.children) {
      if (
        child.kind !== 'text' &&
        child.kind !== 'break' &&
        child.kind !== 'replaced' &&
        // a frame in the frame turns back what it turned, and what is in it
        // is laid out across the page, as nothing is to be put back
        !FRAME_ROOTS.has(child)
      ) {
        stack.push(child);
      }
    }
  }
  // a float is put back across the formatting context it is in, as the
  // lines beside it are, wherever the blocks around it went
  for (const { float, root, y } of floats) {
    move(float, 0, root.contentY + y - float.y);
  }
}

/** The floats of a frame `reflectFrame` is to put back, each with where it
 *  is to be from the top of the formatting context it is in: a block's
 *  float is moved with the block, which is put back across what holds it,
 *  and the float has to be put back across its formatting context. Floats
 *  of a box already put back since its last layout are left as they are. */
function floatsPutBack(
  frame: Box,
  extent: number,
  formattingRoot: (box: Box) => boolean,
  frameLeftToRight: boolean,
): { float: Box; root: Box; y: number }[] {
  const out: { float: Box; root: Box; y: number }[] = [];
  const walk = (box: Box, root: Box | null): void => {
    for (const child of box.children) {
      if (
        child.kind === 'text' ||
        child.kind === 'break' ||
        FRAME_ROOTS.has(child)
      ) {
        continue;
      }
      if (child.isFloat && !child.outOfFlow && root) {
        // from the top of its formatting context, put back across it
        const bottom =
          root.contentY + (root === frame ? extent : root.contentHeight);
        out.push({ float: child, root, y: bottom - child.y - child.height });
      }
      // a floated image is put back as any float is, and holds nothing
      if (child.kind === 'replaced') continue;
      const leftToRight =
        child.style.writingMode === 'vertical-lr' ||
        child.style.writingMode === 'sideways-lr';
      const own =
        child.outOfFlow || child.isFloat || formattingRoot(child)
          ? leftToRight && REFLECTED.get(child) !== child.layoutSerial
            ? child
            : null
          : root;
      walk(child, own);
    }
  };
  walk(
    frame,
    frameLeftToRight && REFLECTED.get(frame) !== frame.layoutSerial
      ? frame
      : null,
  );
  return out;
}

/**
 * A table in a flow that runs left to right, laid out as `vertical-rl`'s
 * (`reflectFrame`): its captions put back across the whole of it, so that
 * a caption on its block-start side is at the page's left, the table box
 * between them, and its row groups, rows and cells across its content box
 * each where the other order of rows has it — a cell on its own, since one
 * that spans rows starts at the other end of them. The table's own edges
 * stay on the sides they were laid out on, which are the page's.
 */
function reflectTable(
  table: Box,
  move: (box: Box, dx: number, dy: number) => void,
): void {
  const top = table.y;
  const height = table.height;
  const captionTop = table.captionTop;
  const captionBottom = table.captionBottom;
  // the table box's content box, which the captions put at another place
  // as they change ends
  const to =
    top + height - captionBottom - table.borderBottom - table.padBottom;
  const start = top + captionBottom + table.borderTop + table.padTop;
  const across = (y: number, h: number): number => start + to - y - h;
  // A table columns broke is in a column a piece at a time, and each piece
  // of it is put back across the column, as a block's is: what is left of
  // a caption at the top of the second column was at its far end
  if (columned.any && COLUMN_PIECES.has(table)) {
    reflectPieces(table, move);
    table.captionTop = captionBottom;
    table.captionBottom = captionTop;
    return;
  }
  const placed: [Box, number][] = [];
  for (const child of table.children) {
    if (child.kind === 'table-caption') {
      placed.push([child, top + top + height - child.y - child.height]);
    } else if (child.kind === 'table-row-group') {
      placed.push([child, across(child.y, child.height)]);
      for (const row of child.children) {
        if (row.kind !== 'table-row') continue;
        placed.push([row, across(row.y, row.height)]);
        for (const cell of row.children) {
          if (cell.kind === 'table-cell') {
            placed.push([cell, across(cell.y, cell.height)]);
          }
        }
      }
    }
  }
  // parents first, and `move` takes a box and all it holds, so what is
  // left of a box's move is from where its parent's left it
  for (const [box, y] of placed) {
    if (y !== box.y) move(box, 0, y - box.y);
  }
  // and its collapsed borders' row lines, which are drawn from where the
  // table layout put them, from its corner
  const lines = table.collapsed?.flipped ? table.collapsed.lineY : null;
  if (lines) {
    for (let i = 0; i < lines.length; i += 1) {
      lines[i] = across(top + lines[i], 0) - top;
    }
  }
  table.captionTop = captionBottom;
  table.captionBottom = captionTop;
}

/**
 * The parts of a table columns broke put back across them (`reflectTable`):
 * each caption, row group, row and cell, and each piece of one a break falls
 * in. The table was put back across the columns itself, a piece of it in
 * each from one's top to another's foot, so that what is across it is
 * across them.
 */
function reflectPieces(
  table: Box,
  move: (box: Box, dx: number, dy: number) => void,
): void {
  const around = 2 * table.y + table.height;
  const across = (y: number, h: number): number => around - y - h;
  const parts: Box[] = [];
  for (const child of table.children) {
    if (child.kind === 'table-caption') parts.push(child);
    if (child.kind !== 'table-row-group') continue;
    parts.push(child);
    for (const row of child.children) {
      if (row.kind !== 'table-row') continue;
      parts.push(row);
      for (const cell of row.children) {
        if (cell.kind === 'table-cell') parts.push(cell);
      }
    }
  }
  const placed = parts.map((part) => ({
    part,
    y: across(part.y, part.height),
    pieces: COLUMN_PIECES.get(part)?.map((p) => ({
      y: across(p.y, p.height),
      wholeY: across(p.wholeY, p.wholeHeight),
    })),
  }));
  // parents first, and `move` takes a box and all it holds
  for (const { part, y, pieces } of placed) {
    if (y !== part.y) move(part, 0, y - part.y);
    COLUMN_PIECES.get(part)?.forEach((p, i) => {
      p.y = pieces![i].y;
      p.wholeY = pieces![i].wholeY;
    });
  }
}

/** The writing mode of the frame a box is laid out in (`makeFrame`), or
 *  null for a box in none. */
export function frameModeOf(box: Box): WritingMode | null {
  const frame = frameOf(box);
  return frame ? frameTurn(frame) : null;
}

/** The frame a box is laid out in, the nearest, or null for a box in
 *  none. A box in the top layer is in none of those around its element: it
 *  is laid out and drawn in the page's axes (`makeFrame`). */
export function frameOf(box: Box): Box | null {
  if (box.topLayer) return null;
  for (let at = box.parent; at; at = at.parent) {
    if (FRAME_ROOTS.has(at)) return at;
    if (at.topLayer) return null;
  }
  return null;
}

/** Whether a box is, or is laid out in, a frame that is put back across
 *  after its layout (`reflectFrame`): a `vertical-lr` flow's. */
export function putBackAcross(box: Box): boolean {
  if (!framed.any) return false;
  const frame = FRAME_ROOTS.has(box) ? box : frameOf(box);
  return frame !== null && reflects(frameTurn(frame));
}

/** Whether a box is laid out in a frame: a subgrid in a vertical writing
 *  mode makes none, and is laid out level with its text, whatever else the
 *  document holds (`BoxTree.vertical`). */
export function inFrame(box: Box): boolean {
  return FRAME_ROOTS.has(box) || frameOf(box) !== null;
}

export type PhysicalSide = 'top' | 'right' | 'bottom' | 'left';

const LOWER: readonly PhysicalSide[] = ['top', 'right', 'bottom', 'left'];

/** The side of a frame of `mode` that a side of the page is laid out at:
 *  the page's right is the frame's top, in the modes turned clockwise. */
export function frameSideOf(
  side: PhysicalSide,
  mode: WritingMode,
): PhysicalSide {
  const sides = turnsUp(mode) ? ANTICLOCKWISE_SIDES : CLOCKWISE_SIDES;
  return LOWER[sides.indexOf(capital(side))];
}

/** The side of the page a side of a frame of `mode` is drawn at. */
export function pageSideOf(
  side: PhysicalSide,
  mode: WritingMode,
): PhysicalSide {
  const sides = turnsUp(mode) ? ANTICLOCKWISE_SIDES : CLOCKWISE_SIDES;
  return sides[LOWER.indexOf(side)].toLowerCase() as PhysicalSide;
}

function capital(side: PhysicalSide): Side {
  return (side[0].toUpperCase() + side.slice(1)) as Side;
}

export interface FrameRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A rectangle laid out in a frame of `mode` as the page has it, through
 *  the turn about the frame's corner (`makeFrame`). */
export function pageRectOf(
  frame: Box,
  rect: FrameRect,
  mode: WritingMode,
): FrameRect {
  const ox = frame.x;
  const oy = frame.y;
  // across the frame is down the page; down the frame is across it, to the
  // left where the frame is turned clockwise
  return turnsUp(mode)
    ? {
        x: ox + (rect.y - oy),
        y: oy - (rect.x + rect.width - ox),
        width: rect.height,
        height: rect.width,
      }
    : {
        x: ox - (rect.y + rect.height - oy),
        y: oy + (rect.x - ox),
        width: rect.height,
        height: rect.width,
      };
}

/** A rectangle laid out where `box` is as the page has it: through the
 *  turn of each frame around the box, the nearest first. */
export function onPage(box: Box, rect: FrameRect): FrameRect {
  let out = rect;
  for (let frame = frameOf(box); frame; frame = frameOf(frame)) {
    out = pageRectOf(frame, out, frameTurn(frame));
  }
  return out;
}

/** A rectangle of the page as the frames around `box` lay it out: what
 *  `onPage` does, undone, the outermost frame first. */
export function offPage(box: Box, rect: FrameRect): FrameRect {
  const frames: Box[] = [];
  for (let frame = frameOf(box); frame; frame = frameOf(frame)) {
    frames.push(frame);
  }
  let out = rect;
  for (let i = frames.length - 1; i >= 0; i -= 1) {
    out = frameRectOf(frames[i], out, frameTurn(frames[i]));
  }
  return out;
}

/** A rectangle in what `box` holds as the page has it: `onPage`, through
 *  the box's own turn too where it is a frame. */
export function heldOnPage(box: Box, rect: FrameRect): FrameRect {
  return onPage(
    box,
    FRAME_ROOTS.has(box) ? pageRectOf(box, rect, frameTurn(box)) : rect,
  );
}

/** A rectangle of the page in what `box` holds: `heldOnPage`, undone. */
export function heldOffPage(box: Box, rect: FrameRect): FrameRect {
  const out = offPage(box, rect);
  return FRAME_ROOTS.has(box) ? frameRectOf(box, out, frameTurn(box)) : out;
}

/** How many quarter turns clockwise the frames around a box turn it on the
 *  page, 0 to 3: 0 for a box in none, or in a frame that turns back what
 *  the frame around it turned. */
export function quarterTurnsOf(box: Box): number {
  let turns = 0;
  for (let frame = frameOf(box); frame; frame = frameOf(frame)) {
    turns += turnsUp(frameTurn(frame)) ? 3 : 1;
  }
  return turns % 4;
}

/** A rectangle of the page as a frame of `mode` lays it out: the turn
 *  `pageRectOf` draws the frame through, undone. */
export function frameRectOf(
  frame: Box,
  rect: FrameRect,
  mode: WritingMode,
): FrameRect {
  const ox = frame.x;
  const oy = frame.y;
  return turnsUp(mode)
    ? {
        x: ox + (oy - (rect.y + rect.height)),
        y: oy + (rect.x - ox),
        width: rect.height,
        height: rect.width,
      }
    : {
        x: ox + (rect.y - oy),
        y: oy + (ox - (rect.x + rect.width)),
        width: rect.height,
        height: rect.width,
      };
}

/** Where a point of a framed box's margin box, `p` across and `q` down it
 *  as the page has it, is in the frame's axes, from the margin box's top
 *  left: `w` and `h` the margin box's size on the page. A `vertical-lr`
 *  frame is laid out as `vertical-rl`'s and put back across, so what its
 *  lines go around is the page's mirrored (`reflectFrame`). */
export function intoFrame(
  p: number,
  q: number,
  w: number,
  h: number,
  mode: WritingMode,
): [number, number] {
  if (turnsUp(mode)) return [h - q, p];
  return reflects(mode) ? [q, p] : [q, w - p];
}

/** A framed box's borders, paddings and margins as the page has them, its
 *  top first: `pageSides` and `pageMargins` of the frame's. */
export function pageEdgesOf(
  box: Box,
  mode: WritingMode,
): {
  border: [number, number, number, number];
  pad: [number, number, number, number];
  margin: [number, number, number, number];
} {
  return {
    border: pageSides(
      [box.borderTop, box.borderRight, box.borderBottom, box.borderLeft],
      mode,
    ),
    pad: pageSides(
      [
        box.padTop ?? 0,
        box.padRight ?? 0,
        box.padBottom ?? 0,
        box.padLeft ?? 0,
      ],
      mode,
    ),
    margin: pageMargins(
      [box.marginTop, box.marginRight, box.marginBottom, box.marginLeft],
      mode,
      box.style,
    ),
  };
}

/** The four values of a framed box's sides, the frame's top first, as the
 *  page's sides they are drawn at, its top first: what a box laid out in
 *  a frame came to, as `getComputedStyle` reads it. */
export function pageSides<T>(
  frame: readonly [T, T, T, T],
  mode: WritingMode,
): [T, T, T, T] {
  return drawnAt(frame, turnsUp(mode) ? ANTICLOCKWISE_SIDES : CLOCKWISE_SIDES);
}

/** A framed box's margins as `pageSides` has its other sides, which
 *  `vertical-lr` hands its frame in another order (`REFLECTED_MARGINS`). */
export function pageMargins<T>(
  frame: readonly [T, T, T, T],
  mode: WritingMode,
  /** The box's style, whose display says whether its margins were
   *  reflected (`reflectsMargins`). */
  style: { display: string },
): [T, T, T, T] {
  return reflectsMargins(style, mode)
    ? drawnAt(frame, REFLECTED_MARGINS)
    : pageSides(frame, mode);
}

function drawnAt<T>(
  frame: readonly [T, T, T, T],
  sides: readonly Side[],
): [T, T, T, T] {
  const out = [...frame] as [T, T, T, T];
  for (let i = 0; i < 4; i += 1) out[FRAME_SIDES.indexOf(sides[i])] = frame[i];
  return out;
}

/** Whether an item's lines stack the other way across a vertical flex box
 *  or grid from the box's own: the one left to right, the other right to
 *  left. */
export function stacksAgainst(
  container: ComputedStyle,
  item: ComputedStyle,
): boolean {
  const c = container.writingMode;
  const i = item.writingMode;
  if (c === 'horizontal-tb' || i === 'horizontal-tb') return false;
  const ltr = (m: string) => m === 'vertical-lr' || m === 'sideways-lr';
  return ltr(c) !== ltr(i);
}
