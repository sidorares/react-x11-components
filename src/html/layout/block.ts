// Block layout: the driver, and the formatting context everything else hangs
// off.
//
// Boxes are laid out into **absolute document coordinates** in one pass. The
// alternative — relative offsets resolved by a second walk — buys incremental
// relayout of a subtree, and it is not worth it here: paint, hit testing and
// the selection accessors all want absolute rectangles, and every one of them
// runs far more often than layout does. So layout writes what they read.
//
// Float coordinates are absolute for the same reason, which is what lets the
// inline pass ask "how wide is the line at this y" without knowing whose
// formatting context it is inside.
import type { Element } from 'domhandler';
import { initialLetterOf, initialLetters } from '../css/initial-letter.js';
import {
  BASE_SELECTS,
  implicitAnchorOf,
  isInputButton,
  isRootElement,
  tagOf,
  topLayerOrder,
  flatParentOf,
} from '../dom.js';
import type { ShownCue } from '../dom.js';
import { capturedAsNew } from '../transition.js';
import {
  AUTO,
  gapOf,
  inkColor,
  isPct,
  isTransparent,
  resolve,
  resolveOrNull,
} from '../css/values.js';
import type { Len } from '../css/values.js';
import { sizeAt } from '../css/calc-size.js';
import { resolveStretch, stretches } from '../css/stretch.js';
import { OWN_COLOR, ownColors } from '../css/style.js';
import {
  anchorCalls,
  anchorInset,
  anchorMathValue,
  nestedValue,
  areaAlignment,
  areaLines,
  areaTracks,
  isAnchorMath,
  mapAnchorCalls,
  startOf,
} from '../css/anchor.js';
import type {
  AnchorInset,
  AnchorSide,
  AnchorSize,
  AnchorSizeKind,
  AnchorRef,
  AnchorSizeRef,
  InsetSide,
  PositionArea,
  TryTactic,
  WritingAxes,
} from '../css/anchor.js';
import type {
  AnchorSizeField,
  BorderStyle,
  ComputedStyle,
  WritingMode,
  ContentSize,
  GridLine,
  SizeOf,
} from '../css/style.js';
import {
  masked,
  ANCHOR_SIZE_UNSET,
  CONTAIN_INLINE_SIZE,
  CONTAIN_LAYOUT,
  CONTAIN_PAINT,
  CONTAIN_SIZE,
  WILL_CONTAIN,
  WILL_HOLD_ABSOLUTE,
  WILL_HOLD_FIXED,
  WILL_HOLD_FIXED_BOX,
  INLINE_BEFORE_ABSOLUTE,
  MARKER_NUMERIC,
  anchorsImplicitly,
  scrolls,
  scrollsAlong,
  ROUND_CORNERS,
} from '../css/style.js';
import { viewBoxIn } from '../css/object-view-box.js';
import type { ObjectViewBox } from '../css/object-view-box.js';
import {
  about,
  drawnThrough,
  linearOf,
  matrix4Of,
  matrixOf,
  outOfPlane,
  transformed,
  translation4,
} from '../css/transform.js';
import {
  ASIDE_REACH,
  STUCK,
  anchoredWith,
  anchorScrollsOf,
  endOrigins,
  scrollableRect,
  type ScrollMap,
  applyScrollOffsets,
  applyScrollOffsetsIn,
  clearDefaultAnchors,
  defaultAnchorOf,
  displacementOf,
  escapes as positionedOutside,
  forgetPaneShift,
  isScroller,
  noteAnchorRead,
  viewportReach,
  noteAnchorScroll,
  noteDefaultAnchor,
  noteVisibility,
  scrollBack,
  scrollContextOf,
  scrollsAny,
  settleAnchorScrolls,
  updatePositionVisibility,
  scrollStateOf,
  scrolledBy,
  settleBars,
  takeGutter,
  takeViewportGutter,
  ownScroll,
  viewportOf,
  wantedScroll,
  wantedScrollTop,
} from './scroll.js';
import type { ScrollOffset, Viewport } from './scroll.js';
import { gutters } from './gutters.js';
import type { Matrix, Placed } from '../css/transform.js';
import {
  affineOf,
  determinant4,
  facesAway,
  lift,
  multiply4,
  perspective4,
  project,
  projectionIsAffine,
  projectionOf,
  translate4,
} from '../css/transform3d.js';
import type { Mat4, Projection } from '../css/transform3d.js';
import { lineOf, spanToName } from './grid-lines.js';
import type { GridLines } from './grid-lines.js';
import {
  columnsOf,
  forgetColumns,
  layoutColumns,
  spansColumns,
  spannedRows,
  rowGridOf,
  stripShiftOf,
  columnsAbout,
  columnsAround,
  cutAbout,
  columnsTried,
  cutRowsNested,
  spannerRow,
  holdsMulticol,
  isSpanner,
  containingParent,
  joinedGeometry,
  noteItemRows,
  lastRowTop,
  noteLastRow,
  forgetStripStatic,
  restateStripStatic,
  setStripPlace,
  columnsSet,
  cutIntoColumns,
  intoOuterColumns,
  cutFromSpanner,
  spannerStrip,
  stripReach,
  throughRow,
  moveColumns,
  noteStrips,
  stripOf,
  stripStatic,
  acrossBreaks,
  columnIn,
  heldStrip,
  sameColumns,
} from './multicol.js';
import type { ColumnGeometry, Columns, SpannedRows } from './multicol.js';
import {
  symbolMarker,
  END_TRIMMED,
  START_TRIMMED,
  BOX_RAISES,
  Box,
  CANVAS_AREAS,
  CUE_BOXES,
  CUE_REGIONS,
  CLAMP_ESCAPES,
  clampBox,
  CLAMP_CUT,
  COLUMN_BOXES,
  CLEARED_FROM,
  PUSHED_FROM,
  COLUMN_PIECES,
  CUT_BLOCKS,
  CUT_HEAD,
  BROKEN_BY,
  CUT_PIECES,
  GRID_AREA_WIDTH,
  GRID_TRACKS,
  FIRST_LINE,
  layerMarks,
  GENERATED_FROM,
  INLINE_OFFSETS,
  MOVED_OFF_LINES,
  FOREIGN_ROOTS,
  LINE_BOX_RAISES,
  RUBY_COLUMNS,
  annotated,
  SHIFTED_LINES,
  STICKY_SIZES,
  TEXT_RAISES,
  TEXT_SHIFTS,
  columned,
  containmentApplies,
  CLAMPED,
  isBlank,
  unclampBox,
  FIT_FACTORS,
  ownStretch,
} from './boxes.js';
import type {
  BoxTree,
  ColumnPiece,
  RubyColumn,
  FirstLineStyler,
  ForeignObject,
  Intrinsic,
  InlineDecoration,
  LineBox,
  TextLayoutLike,
  MarginStrut,
  Marker,
} from './boxes.js';
import { FloatContext } from './floats.js';
import { REMEMBERED, forget, remember } from './remembered.js';
import { floatShapeOf, shapeImagesOf } from './float-shape.js';
import type { ShapeImageSource } from './float-shape.js';
import { drawingViewport, foreignRect, setForeignInk } from '../svg.js';
import {
  baselineKind,
  ellipsizes,
  CUT_LINES,
  caretX,
  blockIndent,
  LETTER_INDENTED,
  blockIndents,
  cutByEngine,
  emptyLinePoint,
  EMPTY_BASE_BASELINES,
  faceExtentOf,
  edgeMetric,
  fittedStyle,
  featuresOf,
  isButton,
  joinsBefore,
  layoutInline,
  lineHeightMultiplier,
  overflowStyleOf,
  spaceBreaksOnly,
  lineRuns,
  widestPiece,
  strutOf,
  withCentralLines,
  emphasisOf,
  marksOf,
  uncutWidth,
  widestWord,
  breaksBetweenLetters,
  quirkLines,
  combinedMarkerRun,
  advanceOf,
  fontOf,
  TAB_ORIGINS,
  dominantLift,
  hasCentralLines,
  baseWidth,
  runFor,
  spaceAdvance,
} from './inline.js';
import type {
  DocumentRun,
  FontsLike,
  InlineOptions,
  InlineResult,
} from './inline.js';
import {
  aboveMoved,
  emBoxOfStyle,
  marksPast,
  partReach,
  pastLine,
  readsAbove,
  spaceAnnotated,
} from './annotations.js';
import { marginTrimOf, passiveValue } from '../css/passive-properties.js';
import {
  offsetMatrix,
  offsetMatrixOf,
  setOffsetMatrix,
  elementById,
  svgShapeSubpaths,
} from '../css/motion.js';
import type { TextRun } from '../../richtext/index.js';
import { forgetGridItem, lanesAreRows, subgridsColumns } from './css-grid.js';
import {
  balancedWidest,
  columnLines,
  forgetMaxContent,
  layoutFlex,
  measuredMaxContent,
  readsPercentBase,
  replacedMinimum,
} from './flex.js';
import {
  COLLAPSED_HEIGHT,
  finishCaptions,
  givenHeight,
  layoutTable,
} from './table.js';
import { MATH_ROLES, MATH_WIDTHS, mathml } from './math-boxes.js';
import { layoutMathAt } from './math.js';
import { collapseEdges } from './collapse.js';
import {
  FRAMES,
  FRAME_ROOTS,
  frameTurn,
  framed,
  frameOf,
  inFrame,
  offPage,
  onPage,
  quarterTurnsOf,
  frameRectOf,
  frameSideOf,
  pageSideOf,
  putBackAcross,
  reflectFrame,
  reflects,
  ROWS_MIRRORED,
  turnsUp,
  uprightCells,
} from './writing.js';
import type { PhysicalSide } from './writing.js';
import {
  isFieldset,
  LEGEND_PLACE,
  legendsPlaced,
  renderedLegend,
  RENDERED_LEGENDS,
} from './fieldset.js';
import type { LegendPlace } from './fieldset.js';
import {
  boundsAfterMove,
  clipsFor,
  inkOnly,
  computePaintBounds,
  containingBlockOf,
  DOCUMENT_FLOW,
  drawnAtViewport,
  drawsNothing,
  FIXED_BOXES,
  fixedToViewport,
  forgetLayers,
  OUT_OF_FLOW_REACH,
  brokenZIndex,
  stackAfterLayout,
} from '../paint.js';

export interface LayoutContext {
  fonts: FontsLike | null;
  /** The alpha of an image or a gradient a float's `shape-outside` names,
   *  which its lines go around (`float-shape.ts`); none where nothing
   *  hands images in. */
  shapeImages?: ShapeImageSource | null;
  /** The engine `fonts` lay text out by (`FontsLike.engine`), which what a
   *  layout keeps of a box was laid out by. */
  engine: FontsLike | null;
  /** Device pixels to a CSS pixel, the unit every length here is in: what
   *  `text-wrap: pretty` scales its scores by (`InlineOptions.scale`). */
  scale?: number;
  /** Whether any block has a `::first-line` (`BoxTree.firstLine`). */
  firstLine?: boolean;
  /** Each box's style on a first line (`BoxTree.firstLineStyler`). */
  firstLineStyler?: FirstLineStyler | null;
  /** Whether a float or an out-of-flow box is in an inline box
   *  (`BoxTree.nestedOutOfLine`). */
  nestedOutOfLine?: boolean;
  /** Whether any box paints its background through its text
   *  (`BoxTree.clipText`). */
  clipText?: boolean;
  viewportWidth: number;
  viewportHeight: number;
  /** Set once a box is placed against the initial containing block, whose
   *  height is the viewport's (`LayoutResult.readsViewportHeight`). */
  readViewportHeight?: boolean;
  /** The viewport's height this layout is made under, and whether it read
   *  it, which every box it notes it laid out keeps (`LaidUnder`). */
  under: LaidUnder;
  /** Out-of-flow boxes, collected in flow order and laid out afterwards —
   *  an absolutely positioned box may be positioned against an ancestor
   *  whose size is not known until its in-flow content has been laid out. */
  positioned: { box: Box; containing: Box }[];
  /** The boxes each anchor name is on, in the document's order, found the
   *  first time a positioned box asks (`indexAnchors`); null where the tree
   *  has no `anchor-name`, and undefined until then. */
  anchors?: Map<string, Box[]> | null;
  /** The root the anchors are found under. */
  anchorRoot?: Box | null;
  /** Each box's place in the tree's order, found with the anchors: what
   *  says whether an anchor precedes the box it anchors. */
  anchorOrder?: Map<Box, number>;
  /** Each element's own box, its first, found with the anchors: what an
   *  implicit anchor element is found as (`implicitAnchorBox`). */
  elementBoxes?: Map<Element, Box>;
  /** The elements' styles, for what has no box to carry one: an
   *  `anchor-scope` on a `display: contents` element (`scopedAway`). */
  elementStyles?: ReadonlyMap<Element, { style: ComputedStyle }>;
  /** Where the pane around the document has the viewport (`setViewport`),
   *  for a box fixed to it anchored in the document, or the other way
   *  round. */
  viewport?: Viewport | null;
  /** Set where a fixed box was placed against the viewport as the pane has
   *  it scrolled (`viewportInRootFrame`). */
  atScroll?: boolean;
  /** How far the layout scrolls a scroll container's content
   *  (`wantedScroll`). */
  scrollOf?: (box: Box) => ScrollOffset;
  /** What transitions make of an anchored box's placed values
   *  (`PlacedTransition`), where its document runs them. */
  placedTransition?: PlacedTransition;
  /** While an anchored box is placed, the displacement of its default
   *  anchor its anchor references are taken at (`layoutPositioned`), which
   *  the anchors scrolled with that one are seen moved back by
   *  (`anchorRect`). */
  anchorShift?: { anchor: Box; x: number; y: number } | null;
  /** Whether the layout answers a question about the document's size,
   *  which no frame draws (`layoutAsks`). */
  question?: boolean;
  /** Which layout this is, where it may keep a block an earlier layout laid
   *  out (`reuseLaid`): one of the whole document, of a tree with no
   *  anchor, no vertical flow, no `::first-line` and no foreign object. */
  reusePass?: number;
  /** The blocks this layout kept rather than laid out, which it takes the
   *  offsets the passes after the flow put on off (`keepLaid`), and whose
   *  ink, where nothing in them moved, the walk after it keeps
   *  (`computePaintBounds`). */
  reused?: Set<Box>;
  /** The boxes whose offsets this layout has taken off (`unoffsetHeld`): a box
   *  it kept and then lays out again may keep what it holds, which has none on
   *  any more. */
  bare?: Set<Box>;
  /** The boxes no layout keeps, those that hold a box out of the flow, and
   *  those the passes after a flow move something in (`reuseBlockers`). */
  blockers?: Blockers;
  /** The boxes out of the flow in the blocks this layout kept, which it
   *  does not lay out and the document reaches as far as (`keptPositionedIn`). */
  keptPositioned?: Box[];
  /** Whether a box in the tree is offset after the flow — relative, by a
   *  transform's translation or by a scroll — whose offsets a kept block
   *  has taken off what it holds (`unoffsetHeld`). Where none is, nothing
   *  is taken off, and a kept block is not walked: a walk of all it holds
   *  that reads each box's style was, for a stream's chunk, a walk of the
   *  whole document above the chunk. */
  offsets?: boolean;
  /**
   * Lay a box and everything under it out at a width, at the origin.
   *
   * The recursion back into this file that `flex.ts` and `table.ts` need — a
   * flex item contains blocks, a table cell contains anything at all — passed
   * on the context rather than imported, because the cycle is genuine and the
   * alternative is a module that registers itself at import time. This
   * package's tree-shaking contract forbids exactly that (AGENTS.md, "no side
   * effects at import time anywhere else"), and a field is cheaper than the
   * exception would be.
   *
   * `containing` is the width of the box's containing block where `width`
   * is the box's own, as a flex layout sized it: what the percentages in
   * its padding, its margins and its width limits are of (CSS 2.1 8.3,
   * 8.4, 10.4). Left out, `width` is both — a box probed at the room there
   * is for it. For a table cell it is the width of its row, which its
   * padding's percentages are of, and it says the cell is laid out in its
   * columns: at `width`, whatever its limits say.
   */
  layoutSubtree(box: Box, width: number, containing?: number): void;
  /** How many flex boxes' Yoga passes are running, one inside the last's
   *  measure (`layoutFlex`). */
  flexDepth?: number;
  /** The clamp of the line-clamp container whose formatting context is
   *  being laid out, if any (`layoutInternals`). */
  clamp?: Clamp | null;
  /** Where a layout made while the width is still moving stops, in
   *  document coordinates (`layoutDocument`'s `until`): the flow lays out
   *  no box that starts below it, and sets the rest aside (`setAside`). */
  until?: number;
  /** Whether this layout stops anywhere (`until`, `LayoutContext.keep`), so
   *  that a box may be missing what it set aside from `children`. */
  stopping?: boolean;
  /** The boxes this pass set children aside in, each with the whole list
   *  it had, and the pass's number, which marks what was set aside
   *  (`HELD_BACK`). */
  setAside?: Map<Box, Box[]>;
  pass?: number;
  /** The boxes that hold one placed against something outside them
   *  (`escapingHolders`), which a layout that stops lays out — with all
   *  but such boxes set aside in each — rather than set aside. */
  holders?: ReadonlySet<Box>;
  /**
   * How many of a box's first children a layout made while the width is
   * still moving keeps above where it starts (`keepAbove`), by box: they
   * are not laid out, keep their boxes and their place in the flow, and
   * are set aside as what is below where it stops is (`setAside`), until a
   * layout lays them out again.
   */
  keep?: Map<Box, number>;
  /**
   * The box what can be seen starts at, in a tree no layout has laid out:
   * a layout that stops does not stop before it is laid out, and then stops
   * `below` past where it landed (`layoutDocument`'s `reach`).
   */
  reach?: { box: Box; below: number };
  /** Whether this lays a box out to measure it, rather than where it goes
   *  (`probeWhole`, `measureIntrinsicWidth`): a probe keeps nothing, stops
   *  nowhere, and leaves the places the flow keeps by (`FLOW_PLACE`). */
  probing?: boolean;
  /** How far down a scroll container's content is scrolled once the layout
   *  is done (`wantedScrollTop`), where a layout stops: one stops where
   *  what it shows ends (`layoutBox`). */
  scrollTopOf?: (box: Box) => number;
}

/**
 * A line-clamp container's clamp, carried through its formatting context as
 * the lines in it are laid out (CSS Overflow 4, 5.2 and 5.3.1). Only the
 * lines of that formatting context count: a box that makes one of its own
 * is laid out with none, and counts as a block.
 */
interface Clamp {
  /** The line-clamp container. */
  box: Box;
  /** How many more lines show before the clamp point. */
  left: number;
  /** Whether the clamp point is passed: every box after it in the flow is
   *  invisible, and takes no room (`CLAMPED`). */
  done: boolean;
  /**
   * For `line-clamp: auto`, whose clamp point is after as many lines as
   * the box's height holds: the first pass lays the content out whole and
   * counts the lines that end above `floor` — the box's content bottom, in
   * document coordinates — with what closes below each. `over` once one
   * does not; null where the lines are cut rather than counted.
   */
  fit: {
    floor: number;
    /** The lines up to the last that ends in the room, of `seen`. */
    lines: number;
    /** Every line met. A line past the room may be followed by one that
     *  is not, where a box around them is cut at a limit of its own. */
    seen: number;
    over: boolean;
    /** The last box of a formatting context of its own that ends in the
     *  room, after `afterLines` lines: the clamp point is after it where no
     *  line after it is counted. */
    after?: Box;
    afterLines?: number;
    /** Whether the content is a multicol container's strip
     *  (`layoutDiscarded`), where a margin makes no column. */
    strip?: boolean;
  } | null;
  /** A clamp point after a box rather than a line (`fit.after`): every
   *  box in the flow after it is past the clamp point. */
  after?: Box;
}

export interface LayoutResult {
  width: number;
  height: number;
  /**
   * Whether the layout read the viewport's height: a percentage height on
   * the root element, or a box positioned against the initial containing
   * block. A document that did lays out differently in a viewport of
   * another height, and one that did not — most — lays out the same.
   */
  readsViewportHeight: boolean;
  /** Whether the layout stopped where it was asked to (`until`), with the
   *  boxes past it set aside and its height a guess at theirs. */
  partial: boolean;
}

/**
 * The children each box's last layout set aside, by the pass that did
 * (`setAside`): put back before the tree is laid out again, and what tells
 * a box set aside from one laid out (`heldBack`).
 */
const SET_ASIDE = new WeakMap<
  BoxTree,
  { pass: number; boxes: Map<Box, Box[]> }
>();

/**
 * How far each tree's document is moved right from where its layout put
 * it: what spills past the left of a viewport whose scroll origin is at its
 * right (CSS Overflow 3, 2.3) — an `rtl` page's, a `vertical-rl` one's —
 * which the pane around the element scrolls from 0, so the document is
 * drawn that far in and the pane starts there (`viewportShiftOf`). Taken
 * off before the next layout, which lays it out where it always did, and
 * put back after it; a box fixed to the viewport is none of it.
 */
const VIEWPORT_SHIFT = new WeakMap<BoxTree, number>();

/** The same down: how far each tree's document is moved down for what
 *  spills past the top of a viewport whose scroll origin is at its bottom
 *  — a vertical page's under `direction: rtl`, a `sideways-lr` one's under
 *  `ltr` (`viewportShiftYOf`). */
const VIEWPORT_SHIFT_Y = new WeakMap<BoxTree, number>();

/**
 * What transitions make of an anchored box's values once it is placed:
 * `after` is the style it was placed by, its `anchor()` insets and
 * `anchor-size()` sizes come to lengths, by the position option `option`
 * (-1 for its own), and `anchored` the fields of it an anchor function
 * gave a value. An `anchor()` is the length it comes to (CSS Anchor
 * Positioning 1, 3.2), so a transition of one starts when that length
 * moves — the anchor moved, a name moved to another, the default anchor
 * is another — and as a box takes another option (6.5), which the cascade
 * sees nothing of. Answers the style to place it by: `after`, or a copy
 * of it at what the transitions under way have come to.
 */
export type PlacedTransition = (
  box: Box,
  after: ComputedStyle,
  option: number,
  anchored: ReadonlySet<string>,
) => ComputedStyle;

const PLACED_TRANSITIONS = new WeakMap<BoxTree, PlacedTransition>();

/** Hand a tree what transitions its anchored boxes' placed values
 *  (`PlacedTransition`), or take it away. */
export function setPlacedTransitions(
  tree: BoxTree,
  fn: PlacedTransition | null,
): void {
  if (fn) PLACED_TRANSITIONS.set(tree, fn);
  else PLACED_TRANSITIONS.delete(tree);
}

/** How far `tree`'s document is moved right for its scroll origin
 *  (`VIEWPORT_SHIFT`), in device pixels: 0 for one whose origin is at its
 *  left, and one that spills nothing past it. */
export function viewportShiftOf(tree: BoxTree): number {
  return VIEWPORT_SHIFT.get(tree) ?? 0;
}

/** How far `tree`'s document is moved down for its scroll origin
 *  (`VIEWPORT_SHIFT_Y`), in device pixels. */
export function viewportShiftYOf(tree: BoxTree): number {
  return VIEWPORT_SHIFT_Y.get(tree) ?? 0;
}

/** A viewport in the document's coordinates as the layout has them: the
 *  node hands it over where the document is drawn, moved right by `by`
 *  and down by `down`. */
function unshifted<V extends { x: number; y: number }>(
  v: V | null,
  by: number,
  down = 0,
): V | null {
  return v && (by || down) ? { ...v, x: v.x - by, y: v.y - down } : v;
}

/** The style the document's principal writing mode is the root element's
 *  of, where the tree's root box is an anonymous one around it — as it is
 *  where the root element's writing mode is vertical, a frame turned inside
 *  the box that stands for the viewport. */
function principalStyle(root: Box): ComputedStyle {
  return (root.el ? root : (root.children.find((c) => c.el) ?? root)).style;
}

/** Whether a document's viewport has its scroll origin at its right: its
 *  principal writing mode, the root's, starts across at the right — `rtl`
 *  in a horizontal one, and `vertical-rl` and `sideways-rl`. */
function viewportStartsRight(root: Box): boolean {
  const style = principalStyle(root);
  return style.writingMode === 'horizontal-tb'
    ? style.direction === 'rtl'
    : style.writingMode.endsWith('-rl');
}

/** Whether a document's viewport has its scroll origin at its bottom: its
 *  principal writing mode runs its lines up — a vertical one under `rtl`,
 *  but `sideways-lr`, which is turned the other way, under `ltr`. */
function viewportStartsBottom(root: Box): boolean {
  const style = principalStyle(root);
  if (style.writingMode === 'horizontal-tb') return false;
  return (style.direction === 'rtl') !== (style.writingMode === 'sideways-lr');
}

/** Move the document across by `dx` and down by `dy`, all but what is
 *  fixed to the viewport, and what a layout that stopped set aside with
 *  it. */
function shiftDocument(tree: BoxTree, dx: number, dy = 0): void {
  translate(tree.root, dx, dy, fixedToViewport);
  for (const boxes of SET_ASIDE.get(tree)?.boxes.values() ?? []) {
    for (const box of boxes) {
      if (!fixedToViewport(box)) translate(box, dx, dy, fixedToViewport);
    }
  }
}

/** The pass that set a box aside, with everything in it. */
const HELD_BACK = new WeakMap<Box, number>();

/** Passes that set boxes aside, counted, for `HELD_BACK`. */
let setAsidePasses = 0;

/** The pass a box's flow was last probed in (`LayoutContext.probing`): a
 *  probe lays out the children a layout would keep, and leaves them where
 *  it measured them, so a flow probed in a pass keeps none of them. */
const PROBED = new WeakMap<Box, number>();

/** Trees with a box set aside that something laid out is placed against
 *  (`escapes`): laid out whole from then on. */
const LAID_WHOLE = new WeakSet<BoxTree>();

/** Whether a layout that stopped found a box it set aside placed by
 *  something it laid out, and laid the tree out whole (`escapes`). */
export function laidWhole(tree: BoxTree): boolean {
  return LAID_WHOLE.has(tree);
}

/** Every out-of-flow box in a tree, found once (`escapes`). */
const OUT_OF_FLOW = new WeakMap<BoxTree, Box[]>();

/** Put back what the last layout of a tree set aside: before the next
 *  layout of it, or a build of some of its subtrees, which splices them
 *  into the boxes' whole lists (`HtmlViewNode._subtreeBuild`). */
export function putBack(tree: BoxTree): void {
  const aside = SET_ASIDE.get(tree);
  if (!aside) return;
  SET_ASIDE.delete(tree);
  UNSEEN.delete(tree);
  for (const [box, children] of aside.boxes) {
    box.children = children;
    ASIDE_REACH.delete(box);
  }
}

/**
 * The children of each box its tree's last layout set aside some of, whole
 * (`setAside`), or null where it set none aside: what an index of the boxes
 * by element goes down, so that it is the same whenever it is made.
 */
export function asideOf(tree: BoxTree): ReadonlyMap<Box, Box[]> | null {
  return SET_ASIDE.get(tree)?.boxes ?? null;
}

/** Whether the tree's last layout set this box aside, with what it holds
 *  (`heldBack` asks it of a box and every box it is in). */
export function setAsideHere(tree: BoxTree, box: Box): boolean {
  const aside = SET_ASIDE.get(tree);
  return aside !== undefined && HELD_BACK.get(box) === aside.pass;
}

/** Whether the tree's last layout set aside any box. */
export function asideIn(tree: BoxTree): boolean {
  return SET_ASIDE.has(tree);
}

/** Whether the tree's last layout set aside some of a box's children in
 *  its flow: a walk down `children` passes them (`asideOf`). One it set
 *  aside for drawing nothing is `unseenIn`'s. */
export function setAsideIn(tree: BoxTree, box: Box): boolean {
  const whole = SET_ASIDE.get(tree)?.boxes.get(box);
  if (!whole) return false;
  const unseen = UNSEEN.get(tree);
  if (!unseen) return true;
  for (const child of whole) {
    if (!unseen.has(child) && !box.children.includes(child)) return true;
  }
  return false;
}

/** The children of a box its tree's last layout set aside for drawing
 *  nothing (`unseenWhileStopped`). */
export function unseenIn(tree: BoxTree, box: Box): readonly Box[] {
  const unseen = UNSEEN.get(tree);
  if (!unseen) return NO_BOXES;
  const whole = SET_ASIDE.get(tree)?.boxes.get(box);
  return whole ? whole.filter((child) => unseen.has(child)) : NO_BOXES;
}

/** Whether a box was set aside for drawing nothing, or is in one that
 *  was, and in nothing set aside for another reason. */
export function unseenHeld(tree: BoxTree, box: Box): boolean {
  const unseen = UNSEEN.get(tree);
  const aside = SET_ASIDE.get(tree);
  if (!unseen || !aside) return false;
  for (let at: Box | null = box; at; at = at.parent) {
    if (HELD_BACK.get(at) === aside.pass) return unseen.has(at);
  }
  return false;
}

const NO_BOXES: readonly Box[] = [];

/**
 * Whether a box was set aside by its tree's last layout, or is in one that
 * was: it was not laid out, its geometry is a width ago, and nothing that
 * reads the layout — the paint, the hit test, the widgets mounted over the
 * document — finds it from the root. A tree laid out whole has none.
 */
export function heldBack(tree: BoxTree, box: Box): boolean {
  const aside = SET_ASIDE.get(tree);
  if (!aside) return false;
  for (let at: Box | null = box; at; at = at.parent) {
    if (HELD_BACK.get(at) === aside.pass) return true;
  }
  return false;
}

/**
 * Set aside a box's children from `from` on, the ones in flow and the
 * floats, which start below where the layout stops (`LayoutContext.until`).
 * Its out-of-flow children stay: what they are placed against may be
 * laid out. How tall the ones set aside were when last laid out, which is
 * what the box is taller by — a guess, until the layout that lays them out.
 */
function setAside(
  box: Box,
  children: Box[],
  from: number,
  ctx: LayoutContext,
): number {
  const kept = children.slice(0, from);
  const holders = ctx.holders;
  let first: Box | null = null;
  let last: Box | null = null;
  // the holders kept among what is set aside, which the flow lays out
  // after it and whose heights it adds again
  let held = 0;
  let heldSince = 0;
  for (let i = from; i < children.length; i += 1) {
    const child = children[i];
    if (child.outOfFlow) {
      kept.push(child);
      continue;
    }
    if (holders?.has(child)) {
      kept.push(child);
      if (first)
        heldSince += child.height + child.marginTop + child.marginBottom;
      continue;
    }
    HELD_BACK.set(child, ctx.pass!);
    if (child.isFloat || child.kind === 'text') continue;
    first ??= child;
    last = child;
    held = heldSince;
  }
  if (!ctx.setAside!.has(box)) ctx.setAside!.set(box, children);
  box.children = kept;
  if (!first || !last) return 0;
  const span =
    last.y +
    last.height +
    last.marginBottom -
    (first.y - first.marginTop) -
    held;
  return Number.isFinite(span) && span > 0 ? span : 0;
}

/**
 * A box's children with what this pass set aside of them taken back, for
 * a layout of it at another width or another place in the pass, or a
 * probe, which stops nowhere: laid out again from the whole list.
 */
export function wholeAgain(box: Box, ctx: LayoutContext): Box[] {
  const whole = ctx.setAside?.get(box);
  if (whole) {
    for (const child of whole) HELD_BACK.delete(child);
    ctx.setAside!.delete(box);
    ASIDE_REACH.delete(box);
    box.children = whole;
  }
  return box.children;
}

/**
 * Set aside those of a box's children in `aside`, which a layout that
 * stops (`until`) leaves where they were, as tall as they were: what of
 * them is below where it stops, reaching `reach` below the box's content
 * top. A grid's rows are set aside so (`layoutGrid`).
 */
export function setAsideOf(
  box: Box,
  aside: ReadonlySet<Box>,
  reach: number,
  ctx: LayoutContext,
): void {
  const children = box.children;
  if (!ctx.setAside!.has(box)) ctx.setAside!.set(box, children);
  const kept: Box[] = [];
  for (const child of children) {
    if (aside.has(child)) HELD_BACK.set(child, ctx.pass!);
    else kept.push(child);
  }
  box.children = kept;
  ASIDE_REACH.set(box, reach);
}

/**
 * By tree, the absolute boxes its last layout left where they were, with
 * what they hold, for drawing nothing (`unseenWhileStopped`).
 */
const UNSEEN = new WeakMap<BoxTree, Set<Box>>();

/** By tree, the boxes that hold a widget — a control, a player, an
 *  embedded element — and the widget's own: found once. */
const WIDGET_HOLDERS = new WeakMap<BoxTree, Set<Box>>();

function widgetHolders(tree: BoxTree): Set<Box> {
  let holders = WIDGET_HOLDERS.get(tree);
  if (holders) return holders;
  holders = new Set();
  for (const list of [tree.controls, tree.media, tree.embedded]) {
    for (const box of list) {
      for (let at: Box | null = box; at && !holders.has(at); at = at.parent) {
        holders.add(at);
      }
    }
  }
  WIDGET_HOLDERS.set(tree, holders);
  return holders;
}

/**
 * Whether a layout that stops (`until`) may leave an absolute box where
 * its last layout put it, set aside with all it holds as what is below
 * the viewport is: one that draws nothing all through (`drawsNothing`) —
 * hidden, or faded to nothing — that a layout has placed, and that holds
 * no widget, which is mounted over the document wherever the box is. Where
 * it is matters to nothing a reader sees, and the layout at rest gives it
 * its place. GitHub keeps its menus so, laid out shrink-to-fit, and they
 * were a third of every step of a drag. Not a fixed box, which the paint
 * finds by a list of its own (`FIXED_BOXES`), nor one in the top layer, nor
 * any in a tree that anchors, where a box may be placed against it.
 */
function unseenWhileStopped(tree: BoxTree, box: Box): boolean {
  if (box.style.position !== 'absolute' || box.topLayer) return false;
  if (box.layoutSerial === 0 || !box.parent || tree.anchors) return false;
  return drawsNothing(box) && !widgetHolders(tree).has(box);
}

/** Set an absolute box aside from its parent (`unseenWhileStopped`), and
 *  note how far below the parent's content it reached, which a scroll
 *  container's extent counts (`ASIDE_REACH`). */
function holdUnseen(box: Box, ctx: LayoutContext): void {
  const parent = box.parent!;
  const children = parent.children;
  if (!ctx.setAside!.has(parent)) ctx.setAside!.set(parent, children);
  parent.children = children.filter((child) => child !== box);
  HELD_BACK.set(box, ctx.pass!);
  const reach =
    (OUT_OF_FLOW_REACH.get(box) ?? box.y + box.height) - parent.contentY;
  const was = ASIDE_REACH.get(parent);
  if (Number.isFinite(reach) && !(was !== undefined && was >= reach)) {
    ASIDE_REACH.set(parent, reach);
  }
}

/**
 * Whether a box the tree's last layout left where it was for drawing
 * nothing draws now: a restyle in place showed it, and the document is
 * laid out again to place it.
 */
export function showsUnseen(tree: BoxTree): boolean {
  const boxes = UNSEEN.get(tree);
  if (!boxes) return false;
  for (const box of boxes) if (!drawsNothing(box)) return true;
  return false;
}

/** A shrink-to-fit box's content laid out at no width limit, all of it:
 *  a probe stops nowhere (`until`). */
function probeWhole(box: Box, ctx: LayoutContext, floats: FloatContext): void {
  const { until, probing, reach } = ctx;
  ctx.until = undefined;
  ctx.reach = undefined;
  ctx.probing = true;
  standsOff += 1;
  try {
    layoutInternals(box, ctx, Infinity, 0, 0, floats);
  } finally {
    ctx.until = until;
    ctx.reach = reach;
    ctx.probing = probing;
    standsOff -= 1;
  }
}

/** Whether a box is a multicol container, or in one: laid out whole. Its
 *  content is one strip its columns balance, so it neither stops where
 *  the viewport ends nor keeps what is above it. A scroll container stops
 *  where what it shows ends (`layoutBox`). */
export function laidWholeAround(box: Box): boolean {
  for (let at: Box | null = box; at; at = at.parent) {
    if (at.style.columns) return true;
  }
  return false;
}

/**
 * Whether a box set aside is one something laid out places: a fixed box,
 * drawn where the viewport is wherever the flow has it, or an absolute one
 * whose offsets put it against a box that was laid out. One placed where
 * the flow would have it is below where the layout stopped.
 */
function escapes(tree: BoxTree): boolean {
  for (const box of outOfFlowOf(tree)) {
    if (!heldBack(tree, box)) continue;
    if (box.style.position === 'fixed' || box.topLayer) return true;
    if (box.style.top === AUTO && box.style.bottom === AUTO) continue;
    const containing = placedAround(box);
    if (containing && !heldBack(tree, containing)) return true;
  }
  return false;
}

/** Every out-of-flow box in a tree, found once. */
function outOfFlowOf(tree: BoxTree): Box[] {
  let boxes = OUT_OF_FLOW.get(tree);
  if (!boxes) {
    boxes = [];
    const stack: Box[] = [tree.root];
    while (stack.length) {
      const box = stack.pop()!;
      if (box.outOfFlow) boxes.push(box);
      for (const child of box.children) stack.push(child);
    }
    OUT_OF_FLOW.set(tree, boxes);
  }
  return boxes;
}

/**
 * Where a block-level child was last laid out in its parent's flow,
 * against the parent's content top then — which holds wherever the parent
 * has moved since, as long as the child has not been laid out again
 * (`FLOW_GEN`). A layout that keeps the child (`keepAbove`) resumes the
 * flow after it from here: as far below the content top as it ended, with
 * the margin it left hanging, and the floats as low as they reached.
 */
interface FlowPlace {
  /** The parent's flow it was laid out in, or kept by (`FLOW_GEN`). */
  gen: number;
  /** Its border box's top and bottom, against the content top. */
  top: number;
  bottom: number;
  /** The margin hanging below it, for the next sibling to collapse with. */
  hanging: MarginStrut;
  /** How low the floats of the flow it is in reached once it was laid out,
   *  against the content top; -Infinity where none had. */
  floats: number;
  /** Whether its margins collapsed through it, empty: the flow does not
   *  resume after one, where the margins hanging are more than its own. */
  through: boolean;
}

const FLOW_PLACE = new WeakMap<Box, FlowPlace>();

/** How many times each box's flow was laid out, not counting probes: what a
 *  child's place is current against (`FlowPlace.gen`). */
const FLOW_GEN = new WeakMap<Box, number>();

/**
 * What a block's last layout in its parent's flow was laid out from, from
 * outside it, and what of the box it left that its parent's flow resets
 * before it lays a child out (`resolveEdges`): where nothing it is laid out
 * from has changed, and neither it nor anything in it has been laid out
 * since or changed (`Box.layoutSerial`, `forgetSizes`), a later layout of
 * the flow keeps it, moved to where it goes (`reuseLaid`). A page's script
 * that changes one card lays out the card and the boxes it is in, and moves
 * the rest.
 */
interface Laid {
  /** The layout it was laid out in (`LayoutContext.reusePass`). */
  pass: number;
  serial: number;
  /** The room its flow had, its percentage height base, the viewport's
   *  height and the scale and the fonts it was laid out at. Not the
   *  viewport's width, which is `mayKeepLaid`'s to say. */
  width: number;
  base: number;
  /** The quirk's base it handed on (`handedQuirk`). */
  quirk: number;
  under: LaidUnder;
  scale: number | undefined;
  fonts: FontsLike | null;
  /** Where it went from where the flow had it, before any offset moved it. */
  dx: number;
  dy: number;
  /** Its bottom margin with what came out through its bottom edge. */
  marginBottom: number;
  bottomStrut: MarginStrut | null;
  /** The first box out of the flow it left waiting to be positioned, where
   *  it left any, and where: a later layout in this one finds it there, or
   *  a clamp took it back (`layoutClamped`). */
  queued: { at: number; first: LayoutContext['positioned'][number] } | null;
}

const LAID = new WeakMap<Box, Laid>();

/**
 * What a block in a flow came to the last time a probe laid it out
 * (`LayoutContext.probing`), for a later probe of the flow to take in its
 * place (`STOOD`). A probe lays a box out at no width, or at none at all,
 * to measure it, and all it reads of a block in a flow is how far down it
 * reaches, the margin it leaves hanging and what the walk of what it drew
 * finds (`intrinsicWidth`) — the same at the same room, while nothing in it
 * changes (`forgetSizes`, which drops this). Laid out again instead, at
 * each probe, the blocks of a webmail page's list of messages were laid out
 * at no width whenever a spinner came into its footer, and again at their
 * own width by the layout after, which could keep none of them.
 */
interface Stand {
  /** What it was laid out from, as a kept block's (`Laid`). */
  width: number;
  base: number;
  quirk: number;
  under: LaidUnder;
  scale: number | undefined;
  fonts: FontsLike | null;
  /** The layout it is of (`Box.layoutSerial`), which a walk reads. */
  serial: number;
  /** How far below where the flow placed it its border box reaches, and
   *  its bottom margin with what came out through its bottom edge. */
  bottom: number;
  hanging: MarginStrut;
  /** What a walk of that layout reads of it (`intrinsicWidth`), read as
   *  it was laid out: its width, the widest thing in it — NaN for a box
   *  with a width of its own, whose walk reads none — and whether a line
   *  in it was cut short. */
  boxWidth: number;
  inner: number;
  cut: boolean;
}

/** By box, what it came to in the probes that laid it out, one a room, the
 *  latest last: no more than `STAND_WIDTHS` of them. A probe of a pane
 *  measures what is in it at its widest and its narrowest, and lays it out
 *  at the widths between that a flex layout asks of it, each in its turn. */
const STANDS = new WeakMap<Box, Stand[]>();
const STAND_WIDTHS = 8;

/** Note what a box came to in a probe, in place of one in that room. */
function noteStand(box: Box, stand: Stand): void {
  const made = STANDS.get(box);
  if (made === undefined) {
    STANDS.set(box, [stand]);
    return;
  }
  const at = made.findIndex((one) => one.width === stand.width);
  if (at >= 0) made.splice(at, 1);
  made.push(stand);
  if (made.length > STAND_WIDTHS) made.shift();
}

/** What a box came to in the probe layout it has, where one noted it. */
function standOf(box: Box): Stand | undefined {
  const made = STANDS.get(box);
  if (made === undefined) return undefined;
  for (let i = made.length - 1; i >= 0; i -= 1) {
    if (made[i].serial === box.layoutSerial) return made[i];
  }
  return undefined;
}

/**
 * The blocks a probe took from what they came to before (`Stand`), where
 * their flow did not lay them out: they are where the last layout of them
 * put them, which is not where the probe has them, and a walk of what the
 * probe drew reads them from this. Until their flow places them again.
 */
const STOOD = new WeakMap<Box, Stand>();
/** Whether any block has stood for a probe, so that a flow with none to
 *  forget asks nothing. */
let stoodAny = false;

/** How many probes are under way (`measureIntrinsicWidth`), whose walks
 *  read the blocks that stood for them: a walk of a layout reads what it
 *  laid out. And how many of them take none: the shrink-to-fit probe's
 *  caller reads the words of what it laid out (`wordBound`), which a block
 *  that stood has as its last layout set them. */
let probesOpen = 0;
let standsOff = 0;

/** How many blocks probes took from what they came to before, for a test
 *  to count. */
let standsTaken = 0;
export function standsMade(): number {
  return standsTaken;
}

/** How many layouts were left partial — a block stood in them, or a probe
 *  kept a layout one stood in — counted, so that a layout around one can
 *  tell it is partial too (`LAID_OWN`, a flex item's `Natural`), which no
 *  layout but a probe may keep. */
let partials = 0;
export function partialsMade(): number {
  return partials;
}
/** Note that a probe kept a partial layout, which makes the one around it
 *  partial. */
export function keptPartial(): void {
  partials += 1;
}

/** What a block came to in a probe, where it is to stand for it in this
 *  one: laid out in the same room, from the same things. */
function standFor(child: Box, ctx: LayoutContext, width: number): Stand | null {
  const made = STANDS.get(child);
  if (made === undefined) return null;
  // one laid out by what is above it comes to what that says
  if (annotated.any && readsAbove(child)) return null;
  let stand: Stand | undefined;
  for (let i = made.length - 1; i >= 0; i -= 1) {
    if (made[i].width === width) {
      stand = made[i];
      break;
    }
  }
  if (
    stand === undefined ||
    !Object.is(stand.base, child.percentHeightBase) ||
    !Object.is(stand.quirk, handedQuirk(child)) ||
    !heightHolds(stand.under, ctx) ||
    stand.scale !== ctx.scale ||
    stand.fonts !== ctx.engine
  ) {
    return null;
  }
  return stand;
}

/**
 * Note what a block a probe has just laid out came to (`Stand`), its walk
 * read now: what a later walk of the probe reads of it then, as of a block
 * that stood, each block once. A walk at the narrowest reads none of this
 * (`narrowestOf`), which no layout says.
 */
function standAfter(
  child: Box,
  ctx: LayoutContext,
  width: number,
  childY: number,
): void {
  let inner = NaN;
  const seen = { cut: false };
  if (typeof child.style.width !== 'number') {
    inner = intrinsicWidth(
      child,
      seen,
      undefined,
      Number.isFinite(width) ? undefined : ctx,
    );
  }
  noteStand(child, {
    width,
    base: child.percentHeightBase,
    quirk: handedQuirk(child),
    under: ctx.under,
    scale: ctx.scale,
    fonts: ctx.engine,
    serial: child.layoutSerial,
    bottom: child.y + child.height - childY,
    hanging: bottomOf(child),
    boxWidth: child.width,
    inner,
    cut: seen.cut,
  });
}

/**
 * The viewport's height a layout was made under, and whether the layout
 * read it (`LayoutResult.readsViewportHeight`), which it is taken to have
 * until it ends. One a layout, shared by every box it notes it laid out
 * (`Laid`, a grid item's `ItemLaid`, a flex item's `Natural`): a layout
 * that read none of it laid them out as it would have under any height,
 * and a later layout keeps them under another (`heightHolds`). A pane's
 * height is a frame's to decide, after the document's first layout, and
 * the layout after that one laid out again every block, every flex item
 * and every grid item the first had laid out.
 */
export interface LaidUnder {
  height: number;
  read: boolean;
}

/** Whether what a layout made under `under` holds under this layout's
 *  viewport: the same height, or one that layout read none of. */
function heightHolds(under: LaidUnder, ctx: LayoutContext): boolean {
  if (under.height !== ctx.viewportHeight && under.read) return false;
  // a frame kept in a block reads the height it read, or a move of the
  // height would lay nothing out (`frameInlineSize`)
  if (framed.any && under.read) ctx.readViewportHeight = true;
  return true;
}

/** Every layout that may keep blocks counted, for `Laid.pass`. */
let reusePasses = 0;

/** How many blocks layouts have kept (`reuseLaid`), for a test to say that
 *  some were. */
let keptBlocks = 0;
export function blocksKept(): number {
  return keptBlocks;
}

/** Note what a block just laid out in a flow at `contentLeft` and `y`, in
 *  `width`, was laid out from (`Laid`). */
function noteLaid(
  child: Box,
  ctx: LayoutContext,
  contentLeft: number,
  y: number,
  width: number,
  /** How many boxes waited to be positioned before it was laid out. */
  waiting: number,
): void {
  if (ctx.blockers!.blockers.has(child)) {
    LAID.delete(child);
    return;
  }
  LAID.set(child, {
    pass: ctx.reusePass!,
    serial: child.layoutSerial,
    width,
    base: child.percentHeightBase,
    quirk: handedQuirk(child),
    under: ctx.under,
    scale: ctx.scale,
    fonts: ctx.engine,
    dx: child.x - contentLeft,
    dy: child.y - y,
    marginBottom: child.marginBottom,
    bottomStrut: child.bottomStrut,
    queued:
      ctx.positioned.length > waiting
        ? { at: waiting, first: ctx.positioned[waiting] }
        : null,
  });
}

/**
 * Keep a block an earlier layout laid out (`Laid`), where it goes in this
 * one: moved there with all it holds, from where it is drawn — its own
 * relative offset and those of the boxes it is in are put on again after
 * the flow, and the offsets inside it are still on, which those passes
 * leave (`LayoutContext.reused`). False where anything it was laid out from
 * is otherwise, or it was laid out since: a probe of what it is in. The
 * height its percentages are of is otherwise only where it reads one
 * (`readsPercentBase`): a stretched flex item is laid out before its height
 * is definite and after, and every block in YouTube's `#primary` was laid
 * out twice at every frame its player wrote a length.
 *
 * Laid out earlier in this layout it is only moved: none of that is on it
 * yet, what is in it is waiting to be positioned already, and its ink is no
 * ink of before to keep. A flex box lays out what it holds at each size it
 * asks about, one inside another: a mail page's list of messages was laid
 * out ten times a layout at the one width, nine of them for nothing. But
 * not in a layout that stops, which may have cut it short for being lower
 * down than it is now.
 */
function reuseLaid(
  child: Box,
  ctx: LayoutContext,
  contentLeft: number,
  y: number,
  width: number,
): boolean {
  const laid = LAID.get(child);
  if (
    laid === undefined ||
    laid.serial !== child.layoutSerial ||
    laid.width !== width ||
    (!Object.is(laid.base, child.percentHeightBase) &&
      readsPercentBase(child)) ||
    !Object.is(laid.quirk, handedQuirk(child)) ||
    !heightHolds(laid.under, ctx) ||
    laid.scale !== ctx.scale ||
    laid.fonts !== ctx.engine ||
    ctx.blockers!.blockers.has(child) ||
    !Number.isFinite(child.x) ||
    !Number.isFinite(child.y) ||
    // and an annotation on its first line has the room it had above it
    (annotated.any &&
      ctx.fonts !== null &&
      aboveMoved(child, ctx.fonts, establishesBFC))
  ) {
    return false;
  }
  if (laid.pass !== ctx.reusePass) keepLaid(child, ctx);
  else if (
    ctx.until !== undefined ||
    (laid.queued && ctx.positioned[laid.queued.at] !== laid.queued.first)
  ) {
    return false;
  }
  child.marginBottom = laid.marginBottom;
  child.bottomStrut = laid.bottomStrut;
  moveTo(child, contentLeft + laid.dx, y + laid.dy);
  return true;
}

/**
 * Whether a layout may keep a box an earlier layout laid out, as that one
 * left it (`reuseLaid`, and a flex item's `keptNatural`): where both keep
 * boxes (`LayoutContext.reusePass`), at the same viewport height — or at
 * another the earlier one read none of (`heightHolds`) — scale and fonts,
 * the box no blocker (`reuseBlockers`) and placed where it can be moved
 * from. What the box itself was laid out from is the caller's to
 * compare, and whether anything in it changed since is `forgetSizes`'.
 *
 * At any viewport width. Only a box placed against the initial containing
 * block reads one (`containingRect`), and that box is a blocker, as all
 * around it are; a `vw` is a style's, whose restyle forgets what it changes
 * (`forgetSizes`). Compared, every step of a window's edge threw away
 * every kept layout there was, and a mail page laid its 2,499 senders and
 * its rows out again at the widths they already had: 13,000 boxes for 4px.
 */
export function mayKeepLaid(
  box: Box,
  ctx: LayoutContext,
  was: {
    pass: number;
    under: LaidUnder;
    scale: number | undefined;
    fonts: FontsLike | null;
  },
  /** Whether a probe may keep it: its caller has asked what a probe needs
   *  of the layout it keeps (`keepsNatural`). */
  probes = false,
): boolean {
  return (
    ctx.reusePass !== undefined &&
    (probes || !ctx.probing) &&
    !Number.isNaN(was.pass) &&
    was.pass !== ctx.reusePass &&
    heightHolds(was.under, ctx) &&
    was.scale === ctx.scale &&
    was.fonts === ctx.engine &&
    !ctx.blockers!.blockers.has(box) &&
    Number.isFinite(box.x) &&
    Number.isFinite(box.y)
  );
}

/**
 * Keep a box an earlier layout laid out (`mayKeepLaid`), for its caller to
 * move where this layout puts it: what it holds, where its layout put it,
 * as a flow reads a block it has just laid out — the offsets the passes
 * after the last flow put on are taken off, and put on again after this
 * one, once a layout however many times it keeps the box — and the boxes
 * out of the flow in it, which this layout does not lay out, counted in
 * the document's reach.
 */
export function keepLaid(box: Box, ctx: LayoutContext): void {
  if (ctx.reused!.has(box)) return;
  const { holders, moved } = ctx.blockers!;
  if (ctx.offsets !== false && moved.has(box)) {
    unoffsetHeld(box, moved, ctx.bare!);
  }
  ctx.reused!.add(box);
  if (holders.has(box)) keptPositionedIn(box, holders, ctx.keptPositioned!);
  keptBlocks += 1;
}

/**
 * The boxes no layout keeps (`LayoutContext.blockers`), the ones that hold
 * a box out of the flow (`Blockers.holders`), and the ones the passes after
 * a flow move something in (`Blockers.moved`). A box out of the flow is
 * laid out after the flow against its containing block, so a block that
 * holds one can be kept where that block is in it too, and the box moves
 * with it; the boxes between the two cannot, and neither can the box. A
 * box in the top layer, or fixed to the viewport, is placed against no box
 * in the document, and a relative or a sticky inline box broken around
 * blocks moves blocks beside what holds it (`CUT_BLOCKS`): every box around
 * one is a blocker. A sticky box is none: where it sticks is worked out
 * again after every flow, from where the flow put it, and a kept block
 * takes the shift off it as it takes a relative offset off
 * (`unoffsetHeld`). Once a tree.
 */
function reuseBlockers(tree: BoxTree): Blockers {
  let found = BLOCKERS.get(tree);
  if (found) return found;
  found = {
    blockers: new Set<Box>(),
    holders: new Set<Box>(),
    moved: new Set<Box>(),
  };
  BLOCKERS.set(tree, found);
  noteBlockers([tree.root], found);
  return found;
}

/** `reuseBlockers` of the boxes on `stack` and all they hold: where one
 *  is placed against what is outside it, the boxes between, and those that
 *  hold it; and where one is moved after the flow, it and those that hold
 *  it. One loop with all of it in it: a walk of every box of a tree, whose
 *  step a function of its own made a loop that its optimized code left at
 *  every box with children, and was thrown away for leaving. */
function noteBlockers(
  stack: Box[],
  { blockers, holders, moved }: Blockers,
): void {
  while (stack.length) {
    const box = stack.pop()!;
    const position = box.style.position;
    // what an anchor places is placed after the flow, and what it holds may
    // inherit insets or sizes its anchor functions or a position option came
    // to (`inheritAnchored`), which no style says until its layout and which
    // each option it tries makes again: all of it is laid out every time,
    // and walked by those passes
    if (box.outOfFlow && placedByAnchor(box.style)) {
      for (let up: Box | null = box; up && !moved.has(up); up = up.parent) {
        moved.add(up);
      }
      const held = [...box.children];
      while (held.length) {
        const at = held.pop()!;
        moved.add(at);
        blockers.add(at);
        for (const child of at.children) held.push(child);
      }
    }
    if (movesAfterFlow(box)) {
      for (let up: Box | null = box; up && !moved.has(up); up = up.parent) {
        moved.add(up);
      }
    }
    // what is in a flow in another writing mode is laid out with what holds
    // it, or moved whole with it where that is kept: its heights run across
    // the page, so no block in it is kept alone
    if (framed.any && FRAMES.has(box)) {
      const held = [box];
      while (held.length) {
        const at = held.pop()!;
        blockers.add(at);
        for (const child of at.children) held.push(child);
      }
    }
    // what a box trims its first or last line in is moved and cut down by
    // the trim after its own layout, which a layout keeping it would do
    // again: the box is kept whole, or laid out whole
    if (box.style.textBoxTrim !== 'none') {
      const held = [...box.children];
      while (held.length) {
        const at = held.pop()!;
        blockers.add(at);
        for (const child of at.children) held.push(child);
      }
    }
    if (
      box.outOfFlow ||
      box.topLayer ||
      // an inline box broken around blocks moves them with its offset,
      // and they are beside the block that holds it (`CUT_BLOCKS`)
      ((position === 'relative' || position === 'sticky') &&
        box.kind === 'inline' &&
        box.cut !== 0)
    ) {
      const placed = box.outOfFlow || box.topLayer;
      // the box it is placed against, which holds it whole — but for one an
      // anchor places, which is placed against wherever that anchor is, and
      // is laid out with every box up to the root (`placedByAnchor`)
      const containing =
        placed &&
        !box.topLayer &&
        box.style.position !== 'fixed' &&
        !placedByAnchor(box.style)
          ? placedAround(box)
          : null;
      if (!placed || !movesWithFlow(box, containing)) {
        let at: Box | null = box;
        for (; at && at !== containing; at = at.parent) blockers.add(at);
      }
      if (placed) {
        for (let up = box.parent; up && !holders.has(up); up = up.parent) {
          holders.add(up);
        }
      }
    }
    for (const child of box.children) stack.push(child);
  }
}

/**
 * Whether a box out of the flow is placed by an anchor (CSS Anchor
 * Positioning 1): one it names, or its implicit one, through an inset, a
 * size, a `position-area`, its position options or `anchor-center`. Where
 * it is turns on where the anchor is, anywhere in the document, so no block
 * around it is kept (`noteBlockers`): a tree with anchors had kept none at
 * all, and chrome.dev/css-wrapped-2026, whose demos anchor a few boxes,
 * laid out all of its 9,900 boxes five times over at every step of a
 * scroll that showed or hid its header, some 2.5 s each.
 */
export function placedByAnchor(s: ComputedStyle): boolean {
  return (
    s.positionAnchor !== null ||
    s.anchorInsets !== null ||
    s.anchorSizes !== null ||
    s.positionArea !== null ||
    s.positionTryFallbacks !== null ||
    s.justifyAnchorCenter ||
    s.alignAnchorCenter
  );
}

/**
 * Whether an absolute box is placed by nothing of the box it is placed
 * against (`containing`), so that a block kept around it moves it where the
 * block goes (`translate`), as its own layout would have: one with no
 * inset is where the flow put it (CSS 2.1 10.3.7, 10.6.4), and one whose
 * size and edges are lengths of its own is as large whatever that box
 * comes to. A link's `sr-only` label for a screen reader is one —
 * `position: absolute; width: 1px; height: 1px; margin: -1px` — and with
 * it a blocker, every paragraph, list and aside around such a link on
 * joshwcomeau.com was laid out again at every layout of the page, at rest
 * and at each step of a drag. Not where a scroll container is between the
 * two, whose scroll leaves the box where it is (`escapes`).
 */
function movesWithFlow(box: Box, containing: Box | null): boolean {
  const s = box.style;
  if (s.position !== 'absolute' || box.topLayer) return false;
  if (placedByAnchor(s)) return false;
  if (s.top !== AUTO || s.right !== AUTO || s.bottom !== AUTO) return false;
  if (s.left !== AUTO) return false;
  if (typeof s.width !== 'number' || typeof s.height !== 'number') {
    return false;
  }
  if (s.widthKeyword || s.heightKeyword) return false;
  if (s.minWidthKeyword || s.maxWidthKeyword) return false;
  if (s.minHeightKeyword || s.maxHeightKeyword || s.maxHeightSize) return false;
  if (isPct(s.minWidth) || isPct(s.minHeight)) return false;
  if (s.maxWidth !== 'none' && isPct(s.maxWidth)) return false;
  if (s.maxHeight !== 'none' && isPct(s.maxHeight)) return false;
  for (const edge of [
    s.marginTop,
    s.marginRight,
    s.marginBottom,
    s.marginLeft,
    s.paddingTop,
    s.paddingRight,
    s.paddingBottom,
    s.paddingLeft,
  ]) {
    if (isPct(edge)) return false;
  }
  for (let at = box.parent; at && at !== containing; at = at.parent) {
    if (isScroller(at)) return false;
  }
  return true;
}

/**
 * `reuseBlockers` of a tree a build of subtrees made from `from`
 * (`buildSubtrees`), from `from`'s: its boxes but those it `replaced`, and
 * what each of the `added` boxes is and holds — where a box around one of
 * them stays a blocker for what a replaced box was, which keeps less and
 * never more. Nothing where `from` was never laid out keeping blocks: the
 * walk of the new tree is its first layout's. A stream's chunk makes a new
 * tree, and a walk of all of it for this was a twentieth of its layout.
 */
export function carryBlockers(
  from: BoxTree,
  to: BoxTree,
  replaced: readonly ReadonlySet<Box>[],
  added: readonly Box[],
): void {
  const was = BLOCKERS.get(from);
  if (!was) return;
  const found: Blockers = {
    blockers: new Set(was.blockers),
    holders: new Set(was.holders),
    moved: new Set(was.moved),
  };
  for (const boxes of replaced) {
    for (const box of boxes) {
      found.blockers.delete(box);
      found.holders.delete(box);
      found.moved.delete(box);
    }
  }
  noteBlockers([...added], found);
  BLOCKERS.set(to, found);
}

/** What `reuseBlockers` found of a tree. */
interface Blockers {
  blockers: Set<Box>;
  holders: Set<Box>;
  /**
   * Every box the passes after a flow move, or move what it holds
   * (`movesAfterFlow`), and every box that holds one: the boxes those
   * passes, and the one that takes what they did off a kept block
   * (`unoffsetHeld`), walk. A box outside it has nothing in it any of them
   * moves, and they pass it by: joshwcomeau.com's article is 3,380 boxes,
   * a tenth of them in it, and each walked all of them at every layout of
   * the page.
   */
  moved: Set<Box>;
}

const BLOCKERS = new WeakMap<BoxTree, Blockers>();

/**
 * Whether the passes after a flow move a box, or what it holds
 * (`Blockers.moved`): a relative box an inset moves — one with none moves
 * nowhere, and joshwcomeau.com's inline code and links are 314 of them — a
 * sticky one, a transformed one but for an inline box, which no transform
 * moves, and a scroll container, whose scroll moves what it holds.
 */
function movesAfterFlow(box: Box): boolean {
  if (box.kind === 'text' || box.kind === 'break') return false;
  const style = box.style;
  const position = style.position;
  if (position === 'sticky') return true;
  if (
    position === 'relative' &&
    (style.top !== AUTO ||
      style.right !== AUTO ||
      style.bottom !== AUTO ||
      style.left !== AUTO)
  ) {
    return true;
  }
  return (box.kind !== 'inline' && transformed(style)) || isScroller(box);
}

/**
 * Note that boxes restyled in place may be ones the passes after a flow
 * move now (`Blockers.moved`): a transform a hover or an animation put on
 * it, or an inset on a relative box, which a restyle in place takes where
 * nothing else about the box changes (`hoverChange`, `lengthChange`).
 * Whatever else makes a box one — a position, an overflow — builds the
 * boxes again, and the tree it builds is noted as it is laid out. Never
 * taken out: a box in it that moves nothing costs a walk.
 */
export function noteMoving(tree: BoxTree, boxes: Iterable<Box>): void {
  const moved = BLOCKERS.get(tree)?.moved;
  if (!moved) return;
  for (const box of boxes) {
    if (moved.has(box) || !movesAfterFlow(box)) continue;
    for (let up: Box | null = box; up && !moved.has(up); up = up.parent) {
      moved.add(up);
    }
  }
}

/**
 * Take off what the passes after a flow moved the boxes in a block by —
 * their transforms' translations, their relative and sticky offsets and
 * their scrolls (`applyRelativeOffsets`, `restickAll`,
 * `applyScrollOffsets`) — and not the block's own, which moves all it
 * holds alike: what it holds is where the block's last layout put it, from
 * its corner, and a flow that reads it finds it there. Each is a move of
 * the same boxes, and moves add up in any order. A relative offset is
 * worked out again from sizes a kept block keeps; a sticky one is not,
 * since where it sticks turns on where the block is, so it is taken off by
 * how far it moved the box (`STUCK`), which the element's scroll of the
 * pane (`restickToViewport`) and a scroll container's (`restickWithin`)
 * keep as they move it. What a box in the top layer or an inline broken
 * around blocks moves is in no kept block (`reuseBlockers`).
 */
function unoffsetHeld(
  block: Box,
  moved: ReadonlySet<Box>,
  bare: Set<Box>,
): void {
  for (const child of block.children) {
    if (moved.has(child)) unoffset(child, moved, bare);
  }
  scrollBack(block, translate);
}

function unoffset(box: Box, moved: ReadonlySet<Box>, bare: Set<Box>): void {
  if (bare.has(box)) return;
  bare.add(box);
  for (const child of box.children) {
    if (moved.has(child)) unoffset(child, moved, bare);
  }
  if (box.kind === 'text' || box.kind === 'break') return;
  const style = box.style;
  if (transformed(style) && box.kind !== 'inline') {
    const [dx, dy] = translationOf(box);
    if (dx || dy) translate(box, -dx, -dy, inTopLayer);
  }
  if (style.position === 'relative') {
    const [dx, dy] = relativeOffset(box);
    if (dx || dy) {
      offsetBox(box, -dx, -dy, false);
      if (box.kind === 'inline') offsetInline(box, -dx, -dy);
    }
  } else if (style.position === 'sticky') {
    const stuck = STUCK.get(box);
    if (stuck) {
      // where the flow has it, and no shift on, until the passes after
      // this flow work one out
      STUCK.delete(box);
      const [dx, dy] = stuck;
      if (dx || dy) {
        offsetBox(box, -dx, -dy, true);
        if (box.kind === 'inline') offsetInline(box, -dx, -dy);
      }
    }
  }
  scrollBack(box, translate);
}

/** The boxes out of the flow in a block a layout kept, which it lays out
 *  none of and counts in the document's reach (`LayoutContext.keptPositioned`):
 *  found down the boxes that hold one (`Blockers.holders`). */
function keptPositionedIn(
  box: Box,
  holders: ReadonlySet<Box>,
  into: Box[],
): void {
  for (const child of box.children) {
    if (child.outOfFlow) into.push(child);
    if (holders.has(child)) keptPositionedIn(child, holders, into);
  }
}

/** Whether a flow is in a multicol container, or is one's. */
function inMulticol(box: Box): boolean {
  for (let at: Box | null = box; at; at = at.parent) {
    if (at.style.columns) return true;
  }
  return false;
}

/**
 * The blocks a layout made while the width is still moving keeps above
 * where it starts, by the box whose flow they lead (`LayoutContext.keep`):
 * the run of first children of each box on the way down to what is at
 * `top` — the top of what can be seen, in document coordinates — that
 * ended above it when last laid out, with their ink. What is kept is not
 * laid out: it keeps its boxes and its height, so what can be seen is laid
 * out where it was, whatever a page above it comes to at the new width,
 * and a layout at the width the drag rests at lays it out again
 * (`layoutDocument`, `_stopAt`). Wikipedia's longest articles reflowed at
 * the rate of all of the article above the paragraph being read, and laid
 * out whole at every step of a drag past half way down.
 *
 * A run stops before a box laid out as no part of its parent's flow — out
 * of the flow, or not since the parent's last layout — and before one
 * that holds a box placed against something outside it, a fixed box or
 * an absolute one with offsets, which would be left where it was. And it
 * ends with a block the flow can resume after: not a float, not an empty
 * block its margins collapse through, and none whose floats reach down to
 * the first child laid out, since the floats of what is kept are not in
 * the flow that is laid out. The walk goes on down into the block after
 * the run that reaches below `top` — by its ink, since a box as tall as the
 * viewport, `html { height: 100% }`, holds a document that runs on below
 * it — and into each item of a flex, grid or table container that does,
 * since a grid's columns are side by side: a page's column of text, and
 * the menu beside it. A multicol container, an inline formatting context
 * and a line-clamp container are laid out whole.
 */
function keepAbove(tree: BoxTree, top: number): Map<Box, number> | null {
  const keep = new Map<Box, number>();
  const root = tree.root;
  keepIn(root, root.contentY, 0, top, escapingHolders(tree), keep, 0);
  return keep.size ? keep : null;
}

/**
 * `keepAbove` in one box: `contentTop` is where its content starts now, in
 * document coordinates, and `drift` how far that is from the coordinates
 * its last layout gave it — a box kept is not moved with its parent, and
 * neither is anything in it, so what it holds is off by as much.
 */
function keepIn(
  box: Box,
  contentTop: number,
  drift: number,
  top: number,
  escaping: Set<Box>,
  keep: Map<Box, number>,
  depth: number,
): void {
  if (depth > MAX_KEEP_DEPTH) return;
  if (box.style.columns || box.style.lineClamp !== null) return;
  // what a scroll container holds is where it is scrolled to
  if (isScroller(box)) return;
  if (box.kind === 'flex' || box.kind === 'table') {
    // placed by their container's algorithm, and laid out with it
    for (const item of box.children) {
      if (item.outOfFlow || item.kind === 'text') continue;
      const at = item.y + drift;
      if (at > top || at + reachOf(item) <= top) continue;
      const inner = item.contentY + drift;
      keepIn(item, inner, drift, top, escaping, keep, depth + 1);
    }
    return;
  }
  if (box.kind !== 'block' || establishesInlineContext(box)) return;
  const children = box.children;
  const gen = FLOW_GEN.get(box);
  // the run that ended above `top`, ink and all, and the last block in it
  // the flow can resume after
  let resume = 0;
  for (let run = 0; run < children.length; run += 1) {
    const child = children[run];
    if (child.outOfFlow || child.kind === 'text' || escaping.has(child)) break;
    const place = FLOW_PLACE.get(child);
    if (!place || place.gen !== gen) break;
    if (
      contentTop + place.bottom > top ||
      contentTop + place.top + reachOf(child) > top
    ) {
      break;
    }
    if (!child.isFloat && !place.through) resume = run + 1;
  }
  // …whose floats end above the first child laid out
  for (; resume > 0; resume -= 1) {
    const next = FLOW_PLACE.get(children[resume]);
    if (!next || next.gen !== gen) continue;
    const last = FLOW_PLACE.get(children[resume - 1])!;
    if (
      !children[resume - 1].isFloat &&
      !last.through &&
      last.floats <= next.top
    ) {
      break;
    }
  }
  if (resume > 0 && resume < children.length) keep.set(box, resume);
  // on down into the block what can be seen starts in, past what ends
  // above it after the run, which is laid out
  for (let i = resume; i < children.length; i += 1) {
    const child = children[i];
    if (child.outOfFlow || child.isFloat || child.kind === 'text') continue;
    const place = FLOW_PLACE.get(child);
    if (!place || place.gen !== gen) return;
    const at = contentTop + place.top;
    if (at > top) return;
    if (at + reachOf(child) <= top) continue;
    const inner = at + child.borderTop + child.padTop;
    keepIn(child, inner, at - child.y, top, escaping, keep, depth + 1);
    return;
  }
}

/** How deep `keepAbove` goes before it stops looking: deeper than any
 *  document nests the paragraph it is reading in. */
const MAX_KEEP_DEPTH = 64;

/** How far below its own top what a box draws reaches, as last laid out
 *  and drawn: its height, or its ink where what it holds overflows it. */
function reachOf(box: Box): number {
  const ink = box.boundsHeight > 0 ? box.boundsY + box.boundsHeight - box.y : 0;
  return Math.max(box.height, ink);
}

/**
 * The box at the top of what can be seen, as the tree was last laid out —
 * what a layout at another width keeps where it is on screen: CSS Scroll
 * Anchoring 1's anchor node (6.2), but for floats, which do not move with
 * the flow. Walked in tree order from the root: a block that starts at or
 * below `top`, in document coordinates, is the anchor; one that reaches
 * across it is looked in, and is the anchor where it holds no block but
 * lines of text; one in which nothing reaches below `top` — a menu column
 * beside the text, its links at the page's top — is passed over for the
 * next. Null for a document with no block reaching below `top`.
 */
export function anchorAt(tree: BoxTree, top: number): Box | null {
  framed.any = tree.vertical;
  return anchorIn(tree.root, top, 0);
}

function anchorIn(box: Box, top: number, depth: number): Box | null {
  if (depth > MAX_KEEP_DEPTH) return null;
  for (const child of box.children) {
    if (child.outOfFlow || child.isFloat || child.kind === 'text') continue;
    if (isInlineLevel(child) || !(child.height > 0)) continue;
    if (child.y + reachOf(child) <= top) continue;
    if (child.y >= top) return child;
    // what a vertical flow holds is laid out across the page, and moves
    // with its root (`layoutFramed`)
    if (framed.any && FRAMES.has(child)) return child;
    const inside = anchorIn(child, top, depth + 1);
    if (inside) return inside;
    if (establishesInlineContext(child) || child.kind === 'replaced') {
      return child;
    }
  }
  return null;
}

/** Note where a child of a flow was laid out (`FLOW_PLACE`), against the
 *  flow's content top. *//** Note where a child of a flow was laid out (`FLOW_PLACE`), against the
 *  flow's content top. */
function placed(
  child: Box,
  gen: number,
  contentTop: number,
  hanging: MarginStrut,
  floats: FloatContext,
  through: boolean,
): void {
  const reach = floats.bottom;
  FLOW_PLACE.set(child, {
    gen,
    top: child.y - contentTop,
    bottom: child.y + child.height - contentTop,
    hanging,
    floats: reach === -Infinity ? -Infinity : reach - contentTop,
    through,
  });
}

/**
 * The boxes that hold a box placed against something outside them: a
 * fixed box, drawn where the viewport is wherever the flow has it, or an
 * absolute one whose offsets put it against a containing block further
 * out. Kept (`keepAbove`), the box would be left where it was, wherever
 * what it is placed against went.
 */
function escapingHolders(tree: BoxTree): Set<Box> {
  let holders = HOLDERS.get(tree);
  if (holders) return holders;
  holders = new Set<Box>();
  HOLDERS.set(tree, holders);
  for (const box of outOfFlowOf(tree)) {
    const fixed = box.style.position === 'fixed' || box.topLayer;
    if (!fixed && box.style.top === AUTO && box.style.bottom === AUTO) {
      continue;
    }
    const containing = fixed ? null : placedAround(box);
    for (let at = box.parent; at && at !== containing; at = at.parent) {
      if (holders.has(at)) break;
      holders.add(at);
    }
  }
  return holders;
}

/** By tree, what `escapingHolders` found, once: what is out of the flow is
 *  the tree's (`outOfFlowOf`). */
const HOLDERS = new WeakMap<BoxTree, Set<Box>>();

/**
 * Lay the whole document out at a width — or, given `until`, what starts
 * above it, with the rest set aside (`setAside`); and given `above`, the
 * top of what can be seen, what ends below it, with the blocks that ended
 * above it kept as they were (`keepAbove`). Given `seenAt`, a box of a tree
 * no layout has laid out, where what can be seen starts, it stops nowhere
 * before that box is laid out, and `below` past where it lands: the boxes
 * a breakpoint built have no places to keep, and the text above the box
 * may come to more at the new band than `until` allowed for.
 */
export function layoutDocument(
  tree: BoxTree,
  fonts: FontsLike | null,
  viewportWidth: number,
  viewportHeight: number,
  scale = 1,
  until?: number,
  above?: number,
  seenAt?: { box: Box; below: number },
): LayoutResult {
  // a tree with a formula in it, from then on: kept, since another tree is
  // laid out apart from its document's pass (`layoutApart`) with no word
  if (tree.mathml) mathml.any = true;
  // a multicol container whose columns its content sizes is balanced over
  // what is absolutely positioned in it too, which is laid out after it:
  // where that moved, the document is laid out once more with what it
  // reached, and only once (`stripReach`)
  const outer = {
    decided: stripReach.decided,
    reached: stripReach.reached,
    tallest: stripReach.tallest,
  };
  stripReach.decided = [];
  stripReach.reached = new Map();
  stripReach.tallest = new Map();
  try {
    // Where the pane shows the document is where the last layout drew it, for
    // each pass of this one: the shift a pass leaves is of nothing the pane
    // has yet. Taken from the pass before, the second pass a classic
    // scrollbar asks for had an `rtl` page's viewport the page's width away
    // (WPT's anchor-scroll-position-try-002).
    const drawn = { x: viewportShiftOf(tree), y: viewportShiftYOf(tree) };
    const args = [
      tree,
      fonts,
      viewportWidth,
      viewportHeight,
      scale,
      until,
      above,
      seenAt,
      drawn,
    ] as const;
    let result = layoutDocumentPass(...args);
    const moved = stripReach.settle();
    if (moved.length) {
      // laid out again, what it holds as much as the container: a block a
      // layout keeps hands on none of the positioned boxes in it
      const up = new Set<Box>();
      for (const box of moved) forgetSizesIn(box, up);
      result = layoutDocumentPass(...args);
      stripReach.settle();
    }
    // The bars an `auto` box shows are of what it holds, which only a
    // layout says, so where one comes or goes the document is laid out
    // again with it: each time for the boxes in the ones the time before
    // changed, and one goes only the first time, so that none goes on
    // coming and going (`settleBars`).
    for (let i = 0; tree.classicBars && i < BAR_PASSES; i += 1) {
      const drops = i === 0 && !tree.classicBars.keeps;
      const barred = settleBars(tree, result, viewportHeight, drops);
      if (barred === null) break;
      const up = new Set<Box>();
      for (const box of barred) forgetSizesIn(box, up);
      result = layoutDocumentPass(...args);
      stripReach.settle();
    }
    return result;
  } finally {
    stripReach.decided = outer.decided;
    stripReach.reached = outer.reached;
    stripReach.tallest = outer.tallest;
  }
}

/** How many times a layout is done again for the scrollbars it changed. */
const BAR_PASSES = 6;

function layoutDocumentPass(
  tree: BoxTree,
  fonts: FontsLike | null,
  viewportWidth: number,
  viewportHeight: number,
  scale = 1,
  until?: number,
  above?: number,
  seenAt?: { box: Box; below: number },
  /** How far the last layout the pane has shown moved the document
   *  (`VIEWPORT_SHIFT`). */
  drawn = { x: 0, y: 0 },
): LayoutResult {
  // what the last layout set aside is laid out, or set aside again
  putBack(tree);
  // where the last layout put it, which a layout keeps what it kept of
  const shifted = VIEWPORT_SHIFT.get(tree) ?? 0;
  const shiftedDown = VIEWPORT_SHIFT_Y.get(tree) ?? 0;
  if (shifted || shiftedDown) {
    shiftDocument(tree, -shifted, -shiftedDown);
    VIEWPORT_SHIFT.delete(tree);
    VIEWPORT_SHIFT_Y.delete(tree);
  }
  const marks = layerMarks.moved;
  // whether any box's layout asks whether it holds a frame
  framed.any = tree.vertical;
  // and the scrollbars that take room: the viewport's out of what the
  // initial containing block is of (CSS Overflow 3, 3.3), and each box's as
  // its edges are resolved
  gutters.bars = tree.classicBars ?? null;
  const window = [viewportWidth, viewportHeight] as const;
  if (gutters.bars) {
    const gutter = takeViewportGutter(tree, viewportWidth);
    viewportWidth = Math.max(0, viewportWidth - gutter.right);
    viewportHeight = Math.max(0, viewportHeight - gutter.bottom);
  }
  quirkHeights.any = tree.quirks === true;
  quirkLines.any = tree.lineQuirks === true;
  // and whether the layers gathered after it ask for a broken block's
  // inline box (`brokenZIndex`)
  brokenZIndex.any = tree.positionedInline;
  const cuts =
    (until !== undefined || above !== undefined) && !LAID_WHOLE.has(tree);
  if (cuts && !OUT_OF_FLOW.has(tree)) escapes(tree);
  const keep = cuts && above !== undefined ? keepAbove(tree, above) : null;
  const reusing = !cuts && !tree.firstLine && !tree.foreign;
  const ctx: LayoutContext = {
    fonts,
    shapeImages: shapeImagesOf(tree),
    engine: fonts?.engine ?? fonts,
    scale,
    viewportWidth,
    viewportHeight,
    under: { height: viewportHeight, read: true },
    positioned: [],
    stopping: cuts,
    layoutSubtree: (box, width, containing) =>
      layoutSubtree(box, ctx, width, containing),
    firstLine: tree.firstLine,
    firstLineStyler: tree.firstLineStyler,
    nestedOutOfLine: tree.nestedOutOfLine,
    clipText: tree.clipText,
    anchorRoot: tree.anchors ? tree.root : null,
    elementStyles: tree.anchors ? tree.styles : undefined,
    ...(reusing
      ? {
          reusePass: ++reusePasses,
          reused: new Set<Box>(),
          bare: new Set<Box>(),
          blockers: reuseBlockers(tree),
          keptPositioned: [],
          offsets: tree.relative || scrollsAny(tree),
        }
      : null),
    // a box that takes a position option, or leaves one, may be in a tree
    // that had no anchor before the change or has none after it
    placedTransition: PLACED_TRANSITIONS.get(tree),
    ...(tree.anchors
      ? {
          viewport: unshifted(viewportOf(tree), drawn.x, drawn.y),
          scrollOf: (box: Box) => wantedScroll(tree, box),
          question: QUESTIONS.has(tree),
        }
      : null),
    ...(cuts
      ? {
          until,
          setAside: new Map<Box, Box[]>(),
          pass: ++setAsidePasses,
          holders: escapingHolders(tree),
          scrollTopOf: (box: Box) => wantedScrollTop(tree, box),
          ...(keep ? { keep } : null),
          ...(seenAt ? { reach: seenAt } : null),
        }
      : null),
  };
  const root = tree.root;
  // what the last layout noted of anchored boxes is of where it placed
  // them, and of boxes that may be anchored no more
  if (tree.anchors) clearDefaultAnchors(root);
  // The root box is the initial containing block, and where the markup
  // writes no element for it, it stands in for one too (`Cascade.rootStyle`):
  // a fragment's `<body>`, or the `<html>` implied around a `<body>`. It is
  // laid out where that element is, inside its margins, so a border on it is
  // drawn where the margins leave it, and not at the window's edge; what
  // takes the initial containing block for its own — a box positioned
  // against it, the canvas — takes the viewport (`containingRect`,
  // `DOCUMENT_FLOW`). A body is a block in the formatting context of the
  // `<html>` around it, which has no edges of its own here, so its top
  // margin collapses with its first block's where nothing parts them, and
  // the box starts where that margin ends, as a body in an `<html>` does.
  // The root element's margins collapse with nothing (CSS 2.1 8.3.1).
  resolveEdges(root, viewportWidth);
  const body = tree.impliedHtml !== null;
  if (body) STANDS_FOR_BODY.add(root);
  const own = standInHeight(tree, viewportHeight);
  if (own !== null && own.outer !== null) handPercentBase(root, own.inner);
  // what a `<foreignObject>` holds is laid out in the object's rectangle,
  // whose height its percentages are of, as Chromium has it (WPT's
  // mask-clip-5: a `<div>` of `height: 100%` filled it)
  else if (FOREIGN_ROOTS.has(root)) {
    handPercentBase(root, Math.max(0, viewportHeight - root.verticalExtra));
  }
  if (body || tree.impliedRoot) {
    // and is as wide as that element is, a block in a containing block the
    // viewport wide — the `<html>` implied around a body, with no edges
    // here, or the initial containing block around the root element — so
    // its `width`, its limits and its `auto` margins are its own: a body
    // set `max-width: 100px; margin: 0 auto` was the window wide at its
    // left edge, where Chrome centres it. That containing block's
    // direction is the implied `<html>`'s, or the root element's own
    // (CSS 2.1 10.1), which says which margin an over-constrained width
    // leaves to the room.
    root.width = blockWidth(root, viewportWidth, viewportWidth, ctx);
    const rtl =
      (tree.impliedHtml ?? root.style).direction === 'rtl' ||
      rootFromRight(root);
    placeBlock(root, 0, 0, viewportWidth, rtl);
  } else {
    root.x = root.marginLeft;
    root.width = Math.max(
      root.horizontalExtra,
      viewportWidth - root.marginLeft - root.marginRight,
    );
  }
  const contentWidth = root.contentWidth;
  const floats = new FloatContext(root.contentX, root.contentX + contentWidth);
  root.y = body
    ? marginOf(collapsedTopMargin(root, viewportWidth, floats))
    : root.marginTop;
  // the initial containing block is the viewport's size, which a percentage
  // height on the root element resolves against (CSS 2.1 10.1, 10.5); a
  // fragment has no root element, and the box standing in for its body has
  // the body's `auto` height to give, and a root box standing in for the
  // root element took its height, or a limit on it, of the viewport above
  let readsViewportHeight = own?.viewport === true;
  for (const child of root.children) {
    if (!child.el || !isRootElement(child.el)) continue;
    child.percentHeightBase = viewportHeight;
    if (readsPercentHeight(child.style)) readsViewportHeight = true;
    // and a vertical root element, whose frame is as wide as the viewport
    // is tall (`frameInlineSize`): read from `percentHeightBase`, it was
    // laid out at the height the pane had before it had one, and kept it
    const frame = framed.any ? FRAMES.get(child) : undefined;
    if (frame && !frameRunsAcross(frame)) readsViewportHeight = true;
    // and a quirks-mode root element that fills it (`quirkFill`)
    if (quirkHeights.any && quirkFill(child) !== null) {
      readsViewportHeight = true;
    }
  }
  const flow = layoutChildren(root, ctx, floats, root.contentY, contentWidth);
  const aside = ctx.setAside;
  if (aside?.size) {
    SET_ASIDE.set(tree, { pass: ctx.pass!, boxes: aside });
    // a box set aside that something laid out places would be missing
    // from where it is drawn: this tree is laid out whole
    if (escapes(tree)) {
      LAID_WHOLE.add(tree);
      forgetLayers(tree);
      return layoutDocument(tree, fonts, ...window, scale);
    }
  }
  // A formatting context holds its floats and the margins of its last
  // blocks: the initial containing block, the root element. A body does
  // not: its floats hang out of it into the `<html>` around it, which
  // holds them, and its last blocks' margins collapse with its own below
  // it, as they do out of any block.
  const floatBottom = floats.bottom === -Infinity ? -Infinity : floats.bottom;
  const contains = establishesBFC(root);
  const grown =
    (contains
      ? Math.max(flow.height, floatBottom - root.contentY)
      : flow.height) + root.verticalExtra;
  // An element the root box stands in for is as tall as what it holds
  // where its height is `auto`, within its `min-height` and `max-height`
  // (CSS 2.1 10.7), as one written in the markup is: `html { min-height:
  // 100% }` is a window tall however little the page holds. A minimum
  // that sets the height has parted the last block's bottom margin from
  // the body's (`layoutChildren`), which reads the same limits.
  root.height = own === null ? grown : (own.outer ?? clampHeight(root, grown));
  const flowBottom = Math.max(
    root.y + root.height + marginOf(join(flow.hanging, root.marginBottom)),
    floatBottom,
  );
  DOCUMENT_FLOW.set(tree, { width: viewportWidth, height: flowBottom });

  // Positioned boxes last, and in the order they were found, so a later one
  // can be positioned against an earlier one's resolved rectangle.
  // Where the layout stops, one that draws nothing waits for the layout
  // at rest (`unseenWhileStopped`).
  const stopped = aside !== undefined && ctx.until !== undefined;
  let unseen: Set<Box> | null = null;
  // in a tree with anchors, in the order a browser lays them out: as each
  // containing block's layout ends, and those a positioned box holds with
  // it — so an anchor is laid out before a box anchored to it that comes
  // first in the tree, as CSS Anchor Positioning 1, 2.3 has it acceptable
  // the cues a video shows, against its content box, after the flow that
  // placed it (WebVTT 7.2)
  for (const video of tree.media) {
    for (const child of video.children) {
      if (CUE_BOXES.has(child) || CUE_REGIONS.has(child)) {
        ctx.positioned.push({ box: child, containing: video });
      }
    }
  }
  // and what a drawable canvas holds, against its content box
  for (const canvas of tree.embedded) {
    for (const child of canvas.children) {
      if (CANVAS_AREAS.has(child)) {
        ctx.positioned.push({ box: child, containing: canvas });
      }
    }
  }
  const finish = tree.anchors ? finishOrder(root) : null;
  if (finish) inFinishOrder(ctx.positioned, 0, finish);
  for (let i = 0; i < ctx.positioned.length; i += 1) {
    const { box, containing } = ctx.positioned[i];
    if (stopped && unseenWhileStopped(tree, box)) {
      holdUnseen(box, ctx);
      (unseen ??= new Set()).add(box);
      continue;
    }
    const found = ctx.positioned.length;
    // laid out in the strip of the columns it is inside, and cut into them
    const strip = inColumns(box, containing);
    // or in a spanner the columns about its container cut: laid out
    // against where its containing block stands down their strip
    const spanned = strip ? null : spannerStrip(containing);
    let cut: [number, number, number, number] | null = null;
    if (spanned) {
      cut = [containing.x, containing.y, containing.width, containing.height];
      containing.x = spanned.x;
      containing.y = spanned.y;
      containing.width = spanned.width;
      containing.height = spanned.height;
    }
    layoutPositioned(box, containing, ctx);
    // laid out again where it holds a multicol container, now that it is
    // known where in the columns it stands: they cut that one's rows
    const about = strip && columnsAbout(box, strip.geometry);
    if (about) {
      ctx.positioned.length = found;
      forgetOwnLayout(box);
      columnsAround.current = about;
      try {
        layoutPositioned(box, containing, ctx);
      } finally {
        columnsAround.current = null;
      }
    }
    if (spanned && cut) {
      [containing.x, containing.y, containing.width, containing.height] = cut;
    }
    const mirrored = !!strip && stripMirrored(box, containing, strip);
    // a frame is put back across as it is laid out (`layoutFramed`), and a
    // box positioned in one is laid out after that: what it holds is put
    // back across its own content box once it is
    if (putBackAcross(box) && !mirrored) {
      putFrameAcross(box, box.contentHeight);
    }
    if (strip) {
      const through = throughRow(box, containing, strip);
      // placed as its frame reads, whose columns were put back across one by
      // one, and cut into them as the strip runs
      if (mirrored) {
        const about = mirroredAbout(box, containing, strip, ctx);
        translate(box, 0, 2 * (about.y - box.y) + about.height - box.height);
      }
      stripReach.reach(
        box,
        containing,
        strip.geometry.container,
        containingBlockFor,
        lastRowTop(box, strip.geometry),
        strip.geometry,
      );
      cutIntoColumns(
        box,
        through,
        (b, dx, dy) => translate(b, dx, dy, () => false),
        clipDownStrip(containing, strip.geometry),
        overflowAt(containing),
      );
      if (mirrored) acrossColumns(box, strip.geometry);
      intoOuterColumns(box, strip.geometry);
    } else if (spanned) {
      cutFromSpanner(box, spanned.container);
    }
    if (finish && ctx.positioned.length > found) {
      if (found > i + 1) {
        ctx.positioned.splice(i + 1, 0, ...ctx.positioned.splice(found));
      }
      inFinishOrder(
        ctx.positioned,
        i + 1,
        finish,
        i + 1 + ctx.positioned.length - found,
      );
    }
  }
  for (const video of tree.media) layoutCues(video, ctx);
  if (unseen) {
    UNSEEN.set(tree, unseen);
    if (!SET_ASIDE.has(tree)) {
      SET_ASIDE.set(tree, { pass: ctx.pass!, boxes: aside! });
    }
  }

  // `position: relative` moves a box after everything else has been placed
  // against where it *was* — which is the whole of what makes it relative —
  // and the ink bounds are computed after that, so culling sees where boxes
  // ended up rather than where they were laid out.
  // Where the layout keeps blocks, only down what holds a box any of the
  // passes after the flow move (`Blockers.moved`).
  const moved = ctx.blockers?.moved;
  motionScale = ctx.scale ?? 1;
  if (tree.relative) {
    applyRelativeOffsets(root, viewportWidth, viewportHeight, fonts, moved);
  }
  // and a scroll container moves what it holds by where it is scrolled to,
  // the same way: everything else reads the boxes where they are drawn
  applyScrollOffsets(tree, translate, moved);
  // and `position-visibility` hides what it hides where all of that left
  // the boxes, with how far that scrolled the anchors noted
  if (tree.anchors) settleAnchorScrolls(root, ctx.viewport ?? null);
  updatePositionVisibility(root, ctx.viewport ?? null);
  // and a sticky box keeps to the scroll container it is in where it is
  // scrolled to, which it was placed in as though it were scrolled to its
  // start; the ones the viewport keeps are the element's to place again
  // where the pane around it is scrolled to (`restickToViewport`)
  const viewportSticky = tree.relative
    ? restickAll(root, moved, {
        x: 0,
        y: 0,
        width: viewportWidth,
        height: viewportHeight,
      })
    : null;
  if (ctx.atScroll) PLACED_AT_SCROLL.add(tree);
  else PLACED_AT_SCROLL.delete(tree);
  if (viewportSticky) VIEWPORT_STICKY.set(tree, viewportSticky);
  else VIEWPORT_STICKY.delete(tree);
  // and a viewport whose scroll origin is at its right scrolls what spills
  // past its left, which the document is moved right by, so the pane
  // reaches it from 0 (`VIEWPORT_SHIFT`); before the ink, which is where
  // the boxes are drawn
  const spill = viewportStartsRight(root)
    ? Math.round(viewportReach(root).left)
    : 0;
  // and one whose origin is at its bottom what spills past its top, which
  // the document is moved down by the same way (`VIEWPORT_SHIFT_Y`)
  const spillDown = viewportStartsBottom(root)
    ? Math.round(viewportReach(root).top)
    : 0;
  if (spill > 0 || spillDown > 0) {
    shiftDocument(tree, Math.max(0, spill), Math.max(0, spillDown));
    if (spill > 0) VIEWPORT_SHIFT.set(tree, spill);
    if (spillDown > 0) VIEWPORT_SHIFT_Y.set(tree, spillDown);
  }
  // ahead of the ink, which what an object shows past its rectangle is in
  if (tree.foreign) layoutForeign(tree.foreign, fonts, scale);
  // the ink of what nothing laid out or moved, where the layout kept
  // blocks, as the walk after the last layout found it
  const reach = computePaintBounds(
    root,
    tree.movedInline,
    moved ? { moves: moved, kept: ctx.reused! } : undefined,
  );
  stackAfterLayout(tree, layerMarks.moved !== marks, asideIn(tree));

  // The document is as tall as what overflows the root, not the root: an
  // `html, body { height: 100% }` a window tall holds a message longer than
  // the window, and the element sizes to all of it. Not what a box that
  // clips its overflow holds: that is its own to scroll, and the root's
  // scrollable overflow takes in a positioned box only where no box on the
  // way to it clips it (CSS Overflow 3, 2.2): an absolute box 900px down
  // an `overflow: hidden` card made a page a browser shows 400px tall run
  // on to 980, blank
  let bottom = Math.max(flowBottom + Math.max(0, spillDown), reach);
  // and how far across a positioned box no box clips reaches, which the
  // ink of a box that clips what it holds leaves out where it is
  // positioned against something outside that box
  let positionedRight = -Infinity;
  let fixed: Box[] | null = null;
  for (const { box } of ctx.positioned) {
    if (box.style.position === 'fixed' && fixedToViewport(box))
      (fixed ??= []).push(box);
  }
  // and not one in a box fixed to the viewport, which goes with that box
  // wherever the viewport is scrolled to (CSS Overflow 3, 2.2): Sage's
  // journals keep an off-canvas panel fixed a window tall, its tabs a
  // window tall each and headed by `sr-only` headings, absolute, 4,000px
  // down it, and every article ran on into a page of blank for them
  const atViewport = (box: Box): boolean =>
    fixed !== null && drawnAtViewport(box);
  // and the ones in the blocks it kept, which no box fixed to the viewport
  // is among (`reuseBlockers`)
  // A box in a frame is laid out in the frame's axes, which are not the
  // page's: `viewportReach` measures it, through the turn, for a tree with
  // a vertical writing mode in it (`turned`). Read as the page's, a 100px
  // box at the corner of a `vertical-lr` root reached a viewport's width
  // past its right and its foot, and the pane drew a scroll bar for it.
  let turned = tree.vertical && !root.el;
  const inTurn = (box: Box): boolean =>
    framed.any && inFrame(box) && (turned = true);
  // And one drawn through a matrix, its own or that of a box around it, is
  // where that puts it and as large, which its place in the layout is not:
  // a drawing 2,384px wide in a box scaled to a third made the page scroll
  // across all of it (WPT's svg/text/reftests/transform-dynamic-change).
  // Asked only where it would reach past the rest as it was laid out
  const inMatrix = (box: Box): boolean => underMatrix(box) && (turned = true);
  for (const box of ctx.keptPositioned ?? []) {
    if (box.style.position === 'fixed' || clipsFor(box, root).length) continue;
    if (inkOnly(box) || atViewport(box) || inTurn(box)) continue;
    const foot = OUT_OF_FLOW_REACH.get(box) ?? box.y + box.height;
    if (foot > bottom && inMatrix(box)) continue;
    bottom = Math.max(bottom, foot);
  }
  for (const { box } of ctx.positioned) {
    if (box.style.position === 'fixed') continue;
    if (clipsFor(box, root).length || inkOnly(box) || atViewport(box)) continue;
    if (inTurn(box)) continue;
    const foot = OUT_OF_FLOW_REACH.get(box) ?? box.y + box.height;
    const right = box.x + box.width;
    if ((foot > bottom || right > viewportWidth + 0.5) && inMatrix(box)) {
      continue;
    }
    // but one with no area, which scrolls nothing (`viewportReach`)
    if (box.width > 0 && box.height > 0) {
      positionedRight = Math.max(positionedRight, right);
    }
    // and what it holds, where it does not clip it: a page set in an
    // absolute wrapper 497px tall runs on below it, and the document with
    // it — design 094 was a window tall and no taller, its text past the
    // end of the scroll
    bottom = Math.max(bottom, foot);
  }
  // and what a frame holds past its foot: what the frame a vertical root
  // element turns holds, which the root, filling the viewport's height,
  // does not reach, and a positioned box in a frame, by where it is on the
  // page
  const pageReach = turned ? viewportReach(root) : null;
  if (pageReach) bottom = Math.max(bottom, pageReach.bottom);
  if (fixed) FIXED_BOXES.set(tree, fixed);
  else FIXED_BOXES.delete(tree);
  // what this layout laid out holds under another height where it read
  // none of this one's
  ctx.under.read = readsViewportHeight || ctx.readViewportHeight === true;
  // and as wide as the viewport's scrollable overflow reaches, which the
  // pane scrolls across to (`viewportReach`): measured only where the ink
  // reaches past the viewport, which all of it is inside, so a page with
  // nothing wider than its window walks nothing for it
  const inkRight = root.boundsX + root.boundsWidth;
  // from an origin at the right, what spills past the right is out of reach,
  // and the document is as wide as the window and what spills past its left
  const width = viewportStartsRight(root)
    ? viewportWidth + spill
    : inkRight > viewportWidth + 0.5 || positionedRight > viewportWidth + 0.5
      ? Math.max(
          viewportWidth,
          (pageReach ?? viewportReach(root)).right,
          positionedRight,
        )
      : viewportWidth;
  return {
    width,
    // from an origin at the bottom, what spills past the bottom is out of
    // reach, and the document is as tall as the window and what spills
    // past its top
    height: spillDown > 0 ? viewportHeight + spillDown : bottom,
    // whether the viewport shows a classic scrollbar is of its height too
    readsViewportHeight: ctx.under.read || !!tree.classicBars?.viewport,
    partial: (aside?.size ?? 0) > 0,
  };
}

/** Whether a box is drawn through a matrix, its own or that of a box around
 *  it, which holds all that is positioned in it. */
function underMatrix(box: Box): boolean {
  for (let at: Box | null = box; at; at = at.parent) {
    if (drawnThrough(at.style)) return true;
  }
  return false;
}

/** How far across a box reaches, its border box or what it inks. */
function reachAcross(box: Box): number {
  return Math.max(box.x + box.width, box.boundsX + box.boundsWidth);
}

/**
 * A layout of the boxes out of the flow in `roots` alone, each against its
 * containing block where the last layout left it, and of nothing else: a
 * box positioned out of the flow moves nothing outside it (CSS 2.1, 9.6),
 * so where a restyle in place took lengths only of such boxes, or of what
 * is in them (`apartRoots` in `node.ts`), the document is as it was around
 * them. `layoutDocument` keeps the blocks beside the path down to them and
 * moves each, which grows with the page: YouTube writes a `left` and a
 * `width` on the bars of its player at every frame it plays, and that was
 * 1.7 ms a frame on a page of 8,753 elements and 2.7 ms on one of 24,593.
 *
 * The passes after the flow are done for what each holds — relative
 * offsets and its own translation, scroll offsets — and its ink worked out
 * and carried up (`boundsAfterMove`). The containing block is where those
 * passes left it, so each box comes out where they would have moved it.
 * `was` is what the last layout came to, which this one is the same as
 * but where a box laid out here reached the document's foot.
 *
 * Null, with what was laid out to be laid out again by `layoutDocument`,
 * wherever that cannot be said: anchors, which may be placed against any
 * box; a vertical flow, a `::first-line`, a foreign object or columns,
 * whose layouts read more than a box's containing block; boxes set aside;
 * a containing block that is an inline box or a grid; a box between the
 * containing block and the root that an offset moves; a sticky box in a
 * root; a root that reached the document's foot, which may be shorter
 * now; and one that reached past the viewport across, before or now,
 * which the document's width is of.
 */

export function layoutApart(
  tree: BoxTree,
  roots: readonly Box[],
  fonts: FontsLike | null,
  viewportWidth: number,
  viewportHeight: number,
  scale: number,
  was: LayoutResult,
  /** Roots a build of subtrees has just made (`HtmlViewNode._subtreeBuild`),
   *  whose boxes reached nowhere before: the boxes they replace, and what
   *  those held, are the caller's to have held to `was`. */
  made?: ReadonlySet<Box>,
  /** The boxes that build took boxes out of. */
  parents?: readonly Box[],
  /** The tree that build made `tree` of, whose layout this one goes on
   *  from (`carryLayout`). */
  from?: BoxTree,
): LayoutResult | null {
  if (
    tree.anchors ||
    tree.vertical ||
    tree.firstLine ||
    tree.foreign ||
    // whether what one holds has bars is asked of a whole layout
    tree.classicBars ||
    columned.any ||
    asideIn(tree) ||
    was.partial ||
    // what the document is moved right by is no containing block's
    VIEWPORT_SHIFT.has(tree) ||
    VIEWPORT_SHIFT_Y.has(tree)
  ) {
    return null;
  }
  const containing = new Map<Box, Box>();
  /** How far down each box out of the flow in a root reached, before. */
  const before = new Map<Box, number>();
  /** And how far across, which the document's width is of. */
  const beforeRight = new Map<Box, number>();
  for (const root of roots) {
    if (!root.outOfFlow || !root.parent) return null;
    const cb = containingBlockFor(root) ?? tree.root;
    if (cb.kind === 'inline' || GRID_TRACKS.has(cb)) return null;
    for (let at: Box | null = root.parent; at && at !== cb; at = at.parent) {
      if (at.style.position !== 'static' || transformed(at.style)) return null;
    }
    // a scroll container from it up to its containing block, that one
    // included, moves it by where it is scrolled to, which the layout of it
    // alone would leave out (`applyScrollOffsetsIn`)
    for (let at: Box | null = root.parent; at; at = at.parent) {
      const [sx, sy] = ownScroll(at);
      if (sx || sy) return null;
      if (at === cb) break;
    }
    containing.set(root, cb);
    const fresh = made?.has(root) === true;
    const stack: Box[] = [root];
    while (stack.length) {
      const box = stack.pop()!;
      if (box.style.position === 'sticky') return null;
      if (box.outOfFlow) {
        before.set(
          box,
          fresh ? -Infinity : (OUT_OF_FLOW_REACH.get(box) ?? NaN),
        );
        if (!fresh) beforeRight.set(box, reachAcross(box));
      }
      for (const child of box.children) stack.push(child);
    }
  }
  const marks = layerMarks.moved;
  framed.any = false;
  gutters.bars = null;
  quirkHeights.any = tree.quirks === true;
  quirkLines.any = tree.lineQuirks === true;
  brokenZIndex.any = tree.positionedInline;
  const ctx: LayoutContext = {
    fonts,
    shapeImages: shapeImagesOf(tree),
    engine: fonts?.engine ?? fonts,
    scale,
    viewportWidth,
    viewportHeight,
    under: { height: viewportHeight, read: true },
    positioned: [],
    layoutSubtree: (box, width, within) =>
      layoutSubtree(box, ctx, width, within),
    firstLine: false,
    firstLineStyler: tree.firstLineStyler,
    nestedOutOfLine: tree.nestedOutOfLine,
    clipText: tree.clipText,
    anchorRoot: null,
  };
  for (const root of roots) {
    ctx.positioned.push({ box: root, containing: containing.get(root)! });
  }
  for (let i = 0; i < ctx.positioned.length; i += 1) {
    const { box, containing: cb } = ctx.positioned[i];
    layoutPositioned(box, cb, ctx);
  }
  const done = new Set<Box>();
  motionScale = ctx.scale ?? 1;
  for (const root of roots) {
    applyRelativeOffsets(root, viewportWidth, viewportHeight, fonts);
    applyScrollOffsetsIn(tree, root, translate);
    if (!made && !boundsAfterMove(root, tree.movedInline, done)) return null;
  }
  // What a build took out, put in or made smaller changes the ink of the
  // boxes around it, which are walked again, and of nothing else: every
  // other block's ink is kept from the walk before (`KeptInk`), which the
  // walk also makes paint's lists of the children it changed again with.
  // Worked out whole, NewsSite's dropdown walked the ink of every box of
  // the page at each of its toggles.
  if (made) {
    if (parents) {
      const moves = new Set<Box>();
      const up = (from: Box | null): void => {
        for (let at = from; at && !moves.has(at); at = at.parent) {
          moves.add(at);
        }
      };
      for (const root of roots) up(root.parent);
      for (const parent of parents) up(parent);
      computePaintBounds(tree.root, tree.movedInline, {
        moves,
        kept: new Set([tree.root]),
      });
    } else computePaintBounds(tree.root, tree.movedInline);
  }
  stackAfterLayout(tree, layerMarks.moved !== marks, false);
  // the document's foot, which only a box that reaches past what else
  // does can move, as `layoutDocument` reads it
  let height = was.height;
  for (const { box } of ctx.positioned) {
    if (box.style.position === 'fixed' || clipsFor(box, tree.root).length) {
      continue;
    }
    const old = before.get(box) ?? NaN;
    const now = OUT_OF_FLOW_REACH.get(box) ?? box.y + box.height;
    if (old === now) continue;
    if (!(old < was.height)) return null;
    // where a matrix draws it is measured with the document (`inMatrix`)
    if (now > height && underMatrix(box)) return null;
    height = Math.max(height, now);
  }
  // and its width, which a box laid out alone moves only where it reached
  // past the viewport before or reaches past it now: the document is laid
  // out whole for that, where what else reaches across is measured. A
  // build's new roots replaced boxes whose reach is not known, so in a
  // document wider than its viewport they do too
  const across = viewportWidth + 0.5;
  if (made && was.width > across) return null;
  for (const { box } of ctx.positioned) {
    if (box.style.position === 'fixed') continue;
    if ((beforeRight.get(box) ?? -Infinity) > across) return null;
    if (reachAcross(box) > across) return null;
  }
  if (from && from !== tree) carryLayout(from, tree, ctx.positioned);
  const read = ctx.readViewportHeight === true || was.readsViewportHeight;
  return {
    width: was.width,
    height,
    readsViewportHeight: read,
    partial: false,
  };
}

/**
 * Hand on what a layout keeps by its tree, from the tree `from` to `tree`,
 * which a build of subtrees made of it and whose new boxes alone were laid
 * out (`layoutApart`): where the canvas is painted to, the sticky boxes the
 * viewport keeps and the boxes fixed to it, `placed` among them. A new tree
 * had none of it, so a box fixed to the viewport was claimed as though the
 * pane had not scrolled, the pane's next scroll dragged it along with the
 * text, and a sticky header stayed where it was.
 */
function carryLayout(
  from: BoxTree,
  tree: BoxTree,
  placed: readonly { box: Box }[],
): void {
  // what the build took out has no way up to the root
  const stays = (box: Box): boolean => {
    let at = box;
    while (at.parent?.children.includes(at)) at = at.parent;
    return at === tree.root;
  };
  const flow = DOCUMENT_FLOW.get(from);
  if (flow) DOCUMENT_FLOW.set(tree, flow);
  const sticky = VIEWPORT_STICKY.get(from)?.filter(stays);
  if (sticky?.length) VIEWPORT_STICKY.set(tree, sticky);
  // a new list, as each layout makes (`fixedHeld`)
  const fixed = FIXED_BOXES.get(from)?.filter(stays) ?? [];
  for (const { box } of placed) {
    if (box.style.position !== 'fixed' || !fixedToViewport(box)) continue;
    if (!fixed.includes(box)) fixed.push(box);
  }
  if (fixed.length) FIXED_BOXES.set(tree, fixed);
}

/**
 * The HTML of each `<foreignObject>` in the document's drawings, laid out
 * as a document of its own (`ForeignObject`): the object's `width` and
 * `height` its viewport, in device pixels — a user unit is a CSS pixel of
 * the drawing's, zoomed as its box is, and the drawing's `viewBox` and
 * transforms are a matrix the paint draws it through. Laid out again only
 * where that size moved, since nothing in the object is laid out against
 * anything outside it: its box is the containing block of all it holds,
 * fixed boxes among them (SVG 2, 23.2). Before the drawing's box is laid
 * out it has no size, and a percentage of its viewport is of none.
 */
function layoutForeign(
  objects: ReadonlyMap<Element, ForeignObject>,
  fonts: FontsLike | null,
  scale: number,
): void {
  for (const object of objects.values()) {
    const svg = object.svg;
    if (!svg.el) continue;
    const unit = scale * svg.style.effectiveZoom;
    const viewport = drawingViewport(
      svg.el,
      svg.contentWidth / unit,
      svg.contentHeight / unit,
    );
    const rect = foreignRect(object.el, viewport);
    const width = rect.width * unit;
    const height = rect.height * unit;
    if (
      object.scale === unit &&
      object.width === width &&
      object.height === height
    ) {
      continue;
    }
    object.scale = unit;
    object.width = width;
    object.height = height;
    // one of no size draws nothing, and is laid out all the same: what it
    // holds is measured, as mermaid sizes an object from its label
    layoutDocument(object.tree, fonts, width, height, scale);
    const root = object.tree.root;
    setForeignInk(
      object.el,
      object.clips || !(root.boundsWidth > 0)
        ? null
        : {
            x1: root.boundsX / unit,
            y1: root.boundsY / unit,
            x2: (root.boundsX + root.boundsWidth) / unit,
            y2: (root.boundsY + root.boundsHeight) / unit,
          },
    );
  }
}

/**
 * How tall the element the root box stands in for says it is, where that
 * is definite (CSS 2.1 10.5), and what its percentages are of. A
 * fragment's root box stands in for its body: a length, `100vh` among
 * them, or a percentage of the `<html>` implied around it where that has a
 * height of its own — a length, or a percentage of the viewport, as
 * `html, body { height: 100% }` fills a window. A document with a `<body>`
 * and no `<html>` has it standing in for the `<html>` implied around the
 * body, which is the root element: its percentages are of the viewport
 * (10.1), as an `<html>` written in the markup has them. The base is the
 * root box's own, which its `min-height` and `max-height` resolve
 * against as well, whether or not its height is set.
 *
 * Its border box, and its content box, which what it holds takes its
 * percentages of — null and NaN where the height is `auto`, and the box
 * is as tall as what is in it, within its limits; `viewport` where any of
 * it read the viewport's height. Null where the document has an `<html>`
 * of its own, and the root box is the initial containing block alone.
 */
function standInHeight(
  tree: BoxTree,
  viewportHeight: number,
): { outer: number | null; inner: number; viewport: boolean } | null {
  const html = tree.impliedHtml;
  if (!html && !tree.impliedRoot) return null;
  const root = tree.root;
  const style = root.style;
  const base = html
    ? resolveOrNull(html.height, viewportHeight)
    : viewportHeight;
  root.percentHeightBase = base ?? NaN;
  const viewport = readsPercentHeight(style) && (!html || isPct(html.height));
  const set = resolveOrNull(style.height, root.percentHeightBase);
  if (set === null) return { outer: null, inner: NaN, viewport };
  const extra = root.verticalExtra;
  const outer = clampHeight(
    root,
    style.boxSizing === 'border-box' ? Math.max(set, extra) : set + extra,
  );
  return { outer, inner: Math.max(0, outer - extra), viewport };
}

/** Whether a box's height, or a limit on it, is a percentage. */
function readsPercentHeight(style: ComputedStyle): boolean {
  const { height, minHeight, maxHeight } = style;
  return (
    isPct(height) ||
    isPct(minHeight) ||
    (maxHeight !== 'none' && isPct(maxHeight))
  );
}

/** No margin at all, shared: most joins leave a strut as it was. */
const NO_MARGIN: MarginStrut = Object.freeze({ pos: 0, neg: 0 });

/** One margin, as a strut to collapse others with. */
function marginStrut(margin: number): MarginStrut {
  if (margin > 0) return { pos: margin, neg: 0 };
  if (margin < 0) return { pos: 0, neg: margin };
  return NO_MARGIN;
}

/**
 * A strut with one more margin collapsed into it: the largest positive
 * and the most negative stay apart, and add up only where the margin is
 * read (`marginOf`) — CSS 8.3.1's rule, whole. A `-8px` pull still works
 * against a `40px` push and comes out at `32`, and a third margin after
 * them collapses with the two, not with their sum.
 */
function join(strut: MarginStrut, margin: number): MarginStrut {
  if (margin > strut.pos) return { pos: margin, neg: strut.neg };
  if (margin < strut.neg) return { pos: strut.pos, neg: margin };
  return strut;
}

/** Two sets of adjoining margins collapsed into one. */
function joinStruts(a: MarginStrut, b: MarginStrut): MarginStrut {
  if (b.pos <= a.pos && b.neg >= a.neg) return a;
  if (a.pos <= b.pos && a.neg >= b.neg) return b;
  return { pos: Math.max(a.pos, b.pos), neg: Math.min(a.neg, b.neg) };
}

/** The margin a strut comes to. */
function marginOf(strut: MarginStrut): number {
  return strut.pos + strut.neg;
}

/** A box's bottom margin as the next sibling's collapses with it, with
 *  what came out through its bottom edge where anything did. */
function bottomOf(box: Box): MarginStrut {
  return box.bottomStrut ?? marginStrut(box.marginBottom);
}

/**
 * A block's top margin as its placement uses it: its own, collapsed with
 * every margin that adjoins it (CSS 2.1 8.3.1). That is its first in-flow
 * child's while nothing parts them — no top border, no top padding, no
 * formatting context of its own, no line of text first — and that child's
 * first child's, down the chain; and past a child that is empty, its bottom
 * margin and the next child's top, because an empty block's two margins
 * adjoin each other. The children the chain went through are marked, so
 * their own layout does not apply the margin a second time. Without it
 * `<div><p>` stood a paragraph's margin lower than `<p>`, and a `<div>`
 * holding only an absolute image stood the rest of a document a body's
 * margin lower than a browser does.
 */
function collapsedTopMargin(
  box: Box,
  containingWidth: number,
  floats: FloatContext | null = null,
  y = 0,
  pending: MarginStrut = NO_MARGIN,
  ctx?: LayoutContext,
): MarginStrut {
  floatsPassed = false;
  floatsLeft = 0;
  floatsRight = 0;
  passedLeft = false;
  passedRight = false;
  walkFloats = floats;
  walkY = y;
  walkPending = pending;
  walkCtx = ctx;
  return absorbChildren(box, containingWidth, marginStrut(box.marginTop));
}

/** What the walk measures a box of an intrinsic width with, where it has
 *  one (`walkWidth`). */
let walkCtx: LayoutContext | undefined;

/**
 * The border-box width the walk lays a box's children out in. A width of
 * its content's — `fit-content` and its kin — is its content's, which a
 * percentage of its children's padding is of: taken as the room, a child
 * `padding-top: 100%` in a `width: fit-content` box of no content stopped
 * the margin that collapses through it to 0px wide, so a block that clears
 * a float took clearance it is past without (WPT's
 * float-clearance-with-margin-collapse-and-fit-content-and-padding-percentage).
 * Measuring it lays out what it holds, which walks margins too, so the
 * walk's state is put back after.
 */
function walkWidth(at: Box, width: number): number {
  const style = at.style;
  if (
    !walkCtx ||
    style.width !== AUTO ||
    !(style.widthKeyword || fitsContent(at))
  ) {
    return blockWidth(at, width);
  }
  const held = [
    floatsPassed,
    floatsLeft,
    floatsRight,
    passedLeft,
    passedRight,
    walkFloats,
    walkY,
    walkPending,
    walkCtx,
  ] as const;
  try {
    return blockWidth(at, width, width, walkCtx);
  } finally {
    [
      floatsPassed,
      floatsLeft,
      floatsRight,
      passedLeft,
      passedRight,
      walkFloats,
      walkY,
      walkPending,
      walkCtx,
    ] = held;
  }
}

/** Whether the last `absorbChildren` went through every child in flow of
 *  its box, each empty and absorbed whole — which is what lets the caller
 *  take that box's bottom margin too. Read straight after the call. */
let throughAll = false;
/** Whether the walk has passed a float, and how wide the floats it passed
 *  on each side are, their margin boxes as their styles state them — NaN
 *  once one does not. Such a float is placed where the margin ends, so it
 *  moves with the margin, and a new formatting context the margin reaches
 *  next has to be able to sit beside it. */
let floatsPassed = false;
let floatsLeft = 0;
let floatsRight = 0;
/** Which sides the floats the walk passed are on. */
let passedLeft = false;
let passedRight = false;
/** Where the margin the walk collapses starts, and the floats placed before
 *  it: what says whether a cleared child in it has clearance. */
let walkFloats: FloatContext | null = null;
let walkY = 0;
let walkPending: MarginStrut = NO_MARGIN;

/**
 * Collapse into `margin` the margins of `at`'s children that adjoin its top
 * edge, marking each child it takes, and return it. The walk stops at the
 * first child something parts from the margin — a line, a clearance, a
 * border, padding or height, a formatting context of its own — and counts
 * a child empty only where its layout is sure to agree, since this runs
 * before anything is laid out and the parent is placed by what it answers:
 * an inline box with an edge, or a percentage, stops it where it might have
 * gone on.
 */
function absorbChildren(
  at: Box,
  width: number,
  margin: MarginStrut,
): MarginStrut {
  // a box that trims its end trims what adjoins it there: where its
  // margins collapse through it, every child's, which reach its top only
  // by way of its bottom (CSS Box 4, 3.3)
  if (marginTrimOf(at.style.passive) & 2) {
    const taken = absorbInto(at, width, margin);
    return throughAll ? margin : taken;
  }
  return absorbInto(at, width, margin);
}

function absorbInto(at: Box, width: number, margin: MarginStrut): MarginStrut {
  let whole = true;
  /** `at`'s content width, worked out when a child first needs it: most
   *  blocks start with text, and never do. */
  let inner = -1;
  for (const child of at.children) {
    if (child.outOfFlow) continue;
    if (child.kind === 'text') {
      if (makesNoLine(child)) continue;
      // a line box stops a margin
      whole = false;
      break;
    }
    const floated = child.isFloat;
    const inLine =
      !floated &&
      (child.kind === 'inline' ||
        child.kind === 'break' ||
        isInlineLevel(child));
    if (inLine) {
      const made = phantom(child, true);
      if (made === 0) {
        whole = false;
        break;
      }
      if (made === 1) continue;
    }
    if (inner < 0) {
      if (!topOpen(at)) {
        whole = false;
        break;
      }
      inner = Math.max(0, walkWidth(at, width) - at.horizontalExtra);
    }
    if (floated) {
      passFloat(child, inner);
      continue;
    }
    if (inLine) {
      passFloatsIn(child, inner);
      continue;
    }
    resolveEdges(child, inner);
    /** The margin that collapses up through the child's top edge, where
     *  it had to be worked out before the child was taken. */
    let through: MarginStrut | null = null;
    if (child.style.clear !== 'none') {
      // Where it would be with `clear: none` is where its top margin and
      // every one that comes up through its top edge put it: a large
      // margin inside it takes it past the floats as surely as its own
      // (CSS 2.1 9.5.2). The walk into it is undone where it has
      // clearance, which it passes no float for.
      const passed = passedFloats(child.style.clear);
      const walked = passed ? null : saveWalk();
      if (!passed) {
        through = absorbChildren(child, inner, join(margin, child.marginTop));
      }
      if (passed || hasClearance(child, through!)) {
        if (walked) restoreWalk(walked);
        child.topAbsorbed = 0;
        whole = false;
        break;
      }
    }
    if (
      floatsPassed &&
      (child.kind === 'replaced' || establishesBFC(child)) &&
      !fitsBeside(child, inner)
    ) {
      // it would be pushed below the floats the margin carries, so it
      // separates from them as clearance does: the margin stops above it,
      // and it sits under the floats rather than a margin under them
      child.topAbsorbed = 3;
      whole = false;
      break;
    }
    margin =
      through ?? absorbChildren(child, inner, join(margin, child.marginTop));
    if (!throughAll || !bottomOpen(child)) {
      child.topAbsorbed = 1;
      whole = false;
      break;
    }
    child.topAbsorbed = 2;
    margin = join(margin, child.marginBottom);
  }
  throughAll = whole && (inner >= 0 || topOpen(at));
  return margin;
}

/** Whether the edge a box's blocks start from is its frame's bottom: in a
 *  `vertical-lr` flow, which is laid out as `vertical-rl` and put back across
 *  (`reflectFrame`). Its blocks' margins are laid out the other way round for
 *  that (`REFLECTED_MARGINS`), and a box's own border and padding are not. */
function startsAtBottom(box: Box): boolean {
  return (
    framed.any && box.style.writingMode === 'vertical-lr' && putBackAcross(box)
  );
}

/** A box's border and padding between its block-start edge and its first
 *  child, which keep the two margins there apart (CSS 2.1 8.3.1). */
function startEdge(box: Box): number {
  return startsAtBottom(box)
    ? box.borderBottom + box.padBottom
    : box.borderTop + box.padTop;
}

/** And between its last child and its block-end edge. */
function endEdge(box: Box): number {
  return startsAtBottom(box)
    ? box.borderTop + box.padTop
    : box.borderBottom + box.padBottom;
}

/** Whether a box's top margin adjoins its first child's: a block, with no
 *  border or padding at the top and no formatting context of its own. */
function topOpen(box: Box): boolean {
  return (
    box.kind === 'block' &&
    startEdge(box) === 0 &&
    !establishesBFC(box) &&
    // a box that trims its start lets no margin through its top: what
    // would collapse up through it is trimmed to none (CSS Box 4, 3.3)
    !(marginTrimOf(box.style.passive) & 1)
  );
}

/** Whether nothing at an empty block's bottom holds its margins apart: no
 *  border, padding or height there — nor a height its ratio gives it from
 *  its width — and no marker to stand a line tall. A percentage says no,
 *  whatever it resolves to. */
function bottomOpen(box: Box): boolean {
  const { height, minHeight, aspectRatio } = box.style;
  return (
    endEdge(box) === 0 &&
    !box.marker &&
    (height === 0 ||
      (height === AUTO &&
        !aspectRatio &&
        box.style.heightKeyword !== 'stretch')) &&
    (minHeight === AUTO || minHeight === 0) &&
    box.style.minHeightKeyword !== 'stretch'
  );
}

/** Whether a list item's marker has a line to stand on: not where the item
 *  has none, nor where its one line is a phantom one, of an empty inline
 *  box, no height and nothing on it, which a marker makes a line in a
 *  browser as it does for an empty item (WPT's css-pseudo/marker-font-
 *  properties, whose item holds an empty `<span>`). */
function markerHasLine(box: Box): boolean {
  const first = firstLineIn(box);
  if (!first) return false;
  return !(
    box.lines?.length === 1 &&
    box.lines[0] === first &&
    first.height === 0 &&
    !first.texts.length &&
    !first.atomics.length
  );
}

/** Whether a text makes no line of its own: white space that collapses
 *  away. A no-break space is not white space to CSS, though `\s` says it
 *  is, and white space that is kept makes a line. */
function makesNoLine(text: Box): boolean {
  const ws = text.style.whiteSpace;
  return (ws === 'normal' || ws === 'nowrap') && COLLAPSIBLE.test(text.text);
}
const COLLAPSIBLE = /^[ \t\n\r\f]*$/;

/** Whether an inline box makes no line either — nothing in it that does,
 *  and no margin, border or padding on any side: the phantom line of CSS
 *  2.1 9.4.2. `0` where it makes one, `1` where it does not, and `2` where
 *  it does not and holds a float, which the walk has to pass. The children
 *  go first: most inline boxes hold text, and that answers without a look
 *  at their edges. `across` asks of the edges at its start and end alone,
 *  which is what a margin collapses through: one above or below an inline
 *  box takes no room on its line, and a margin goes through it in all three
 *  engines (WPT's css-inline phantom-line-boxes). */
function phantom(box: Box, across = false): 0 | 1 | 2 {
  if (box.kind !== 'inline' || box.style.display !== 'inline') return 0;
  let made: 1 | 2 = 1;
  for (const child of box.children) {
    if (child.outOfFlow) continue;
    if (child.isFloat) {
      made = 2;
      continue;
    }
    if (child.kind === 'text') {
      if (makesNoLine(child)) continue;
      return 0;
    }
    const inner = phantom(child, across);
    if (inner === 0) return 0;
    if (inner === 2) made = 2;
  }
  const style = box.style;
  if (
    !noLength(style.marginLeft) ||
    !noLength(style.marginRight) ||
    !noLength(style.paddingLeft) ||
    !noLength(style.paddingRight) ||
    hasBorder(style.borderLeftStyle, style.borderLeftWidth) ||
    hasBorder(style.borderRightStyle, style.borderRightWidth)
  ) {
    return 0;
  }
  return across ||
    (noLength(style.marginTop) &&
      noLength(style.marginBottom) &&
      noLength(style.paddingTop) &&
      noLength(style.paddingBottom) &&
      !hasBorder(style.borderTopStyle, style.borderTopWidth) &&
      !hasBorder(style.borderBottomStyle, style.borderBottomWidth))
    ? made
    : 0;
}

/** Pass the floats in a phantom inline box, at any depth. */
function passFloatsIn(box: Box, width: number): void {
  for (const child of box.children) {
    if (child.isFloat) passFloat(child, width);
    else if (child.kind === 'inline') passFloatsIn(child, width);
  }
}

function noLength(len: Len): boolean {
  return len === 0 || len === AUTO;
}

function hasBorder(style: BorderStyle, width: number): boolean {
  return style !== 'none' && style !== 'hidden' && width !== 0;
}

/** Count a float the walk passes toward the room a new formatting context
 *  after it would have beside it. */
function passFloat(float: Box, width: number): void {
  resolveEdges(float, width);
  floatsPassed = true;
  if (float.style.float === 'right') {
    floatsRight += statedOuterWidth(float, width);
    passedRight = true;
  } else {
    floatsLeft += statedOuterWidth(float, width);
    passedLeft = true;
  }
}

/** Whether the walk passed a float that a `clear` clears, which the margin
 *  carries down with it: a child that clears one has clearance whatever
 *  its margin is. */
function passedFloats(clear: Box['style']['clear']): boolean {
  return (
    ((clear === 'left' || clear === 'both') && passedLeft) ||
    ((clear === 'right' || clear === 'both') && passedRight)
  );
}

/**
 * Whether a cleared child in the margin the walk collapses has clearance
 * from a float placed before the walk, which parts it from that margin
 * (CSS 2.1 9.5.2): where `through`, the margin that collapses up through
 * its top edge, does not take it below the float already. A child with none
 * is like any other, and the margin goes on up through it: stopped there, a
 * large margin under a float was spent inside its parent, whose background
 * showed above it.
 */
function hasClearance(child: Box, through: MarginStrut): boolean {
  if (!walkFloats) return true;
  const floor = walkFloats.clearance(child.style.clear);
  if (floor === -Infinity) return false;
  return walkY + marginOf(joinStruts(walkPending, through)) < floor;
}

/** What the walk has passed, to be put back where a look ahead into a
 *  child is undone. */
function saveWalk(): [boolean, number, number, boolean, boolean] {
  return [floatsPassed, floatsLeft, floatsRight, passedLeft, passedRight];
}

function restoreWalk([passed, left, right, onLeft, onRight]: ReturnType<
  typeof saveWalk
>): void {
  floatsPassed = passed;
  floatsLeft = left;
  floatsRight = right;
  passedLeft = onLeft;
  passedRight = onRight;
}

/** Whether a new formatting context fits beside the floats the walk passed
 *  (CSS 2.1 9.5), as `layoutBesideFloats` places it: where its width and
 *  theirs are stated, whether its border box, set in from its margins or
 *  the floats, ends before them or the room does; where the floats' are
 *  not, yes, and a box of `width: auto` there shrinks to the room it has. */
function fitsBeside(box: Box, width: number): boolean {
  const stated =
    statedOuterWidth(box, width) - box.marginLeft - box.marginRight;
  const lo = floatsLeft ? floatsLeft : -Infinity;
  const hi = floatsRight ? width - floatsRight : Infinity;
  const [start, end] = besideFloats(box, 0, width, lo, hi);
  const across = Number.isNaN(stated)
    ? Math.max(box.horizontalExtra, end - start)
    : stated;
  return box.parent?.style.direction === 'rtl'
    ? !(end - across < Math.max(Math.min(0, box.marginLeft), lo) - 0.01)
    : !(
        start + across >
        Math.min(width - Math.min(0, box.marginRight), hi) + 0.01
      );
}

/** A box's margin-box width as its style states it, before it is laid out:
 *  NaN for `width: auto`, which only layout can answer. */
function statedOuterWidth(box: Box, containingWidth: number): number {
  const { width, boxSizing } = box.style;
  if (width === AUTO) return NaN;
  const set = resolve(width, containingWidth, NaN);
  const border =
    boxSizing === 'border-box'
      ? Math.max(set, box.setExtraX)
      : set + box.setExtraX;
  return border + box.marginLeft + box.marginRight;
}

/**
 * Whether a box's top and bottom margins collapse through it: a block with
 * no height, no border or padding, no line in it and no formatting context
 * of its own, whose blocks are all the same (CSS 2.1 8.3.1). An empty
 * `<div>` between two paragraphs is the case: its margins and theirs are
 * one margin, where they were stacked.
 */
/**
 * The empty blocks at the end of `box`, and at the end of its last child
 * that is not empty, and so on down, whose margins collapse through each
 * bottom edge to a box that trims its end (CSS Box 4, 3.3): their margins
 * adjoin that end too, so each is put where the content before it ends,
 * as the trimming box puts its own (`trailing`). A border, padding, a
 * height or a formatting context of its own stops the walk, as it stops
 * the margin.
 */
function trimEndThrough(box: Box): void {
  for (let at: Box | null = box; at;) {
    if (
      at.kind === 'text' ||
      at.borderBottom ||
      at.padBottom ||
      specifiedHeight(at) !== null ||
      establishesBFC(at)
    ) {
      return;
    }
    const flow: Box[] = at.children.filter((c) => !c.outOfFlow && !c.isFloat);
    let i: number = flow.length - 1;
    while (i >= 0 && flow[i].kind !== 'text' && collapsesThrough(flow[i])) {
      i -= 1;
    }
    // no border or padding below: the content ends where the box does
    const end = at.y + at.height;
    for (let j = i + 1; j < flow.length; j += 1) {
      if (flow[j].y !== end) translate(flow[j], 0, end - flow[j].y);
    }
    const next: Box | null = i >= 0 ? flow[i] : null;
    at = next && !isInlineLevel(next) && next.kind !== 'inline' ? next : null;
  }
}

export function collapsesThrough(box: Box): boolean {
  if (box.kind !== 'block' || box.height !== 0) return false;
  if (box.lines?.length || establishesBFC(box)) return false;
  const min = resolveOrNull(box.style.minHeight, box.percentHeightBase);
  if (min !== null && min > 0) return false;
  for (const child of box.children) {
    if (child.outOfFlow || child.isFloat) continue;
    // what is in line made a line or did not, and the lines said which
    if (
      child.kind === 'text' ||
      child.kind === 'inline' ||
      child.kind === 'break' ||
      isInlineLevel(child)
    ) {
      continue;
    }
    if (!collapsesThrough(child)) return false;
  }
  return true;
}

/** What a box's children came to: their height, and the margin still hanging
 *  past the last of them when the box's own bottom edge does not stop it. */
interface FlowResult {
  height: number;
  hanging: MarginStrut;
}

/**
 * Lay out a box's children as a block formatting context's contents, or as
 * one inline formatting context when they are all inline-level.
 */
function layoutChildren(
  box: Box,
  ctx: LayoutContext,
  floats: FloatContext,
  contentTop: number,
  contentWidth: number,
  leading = 0,
): FlowResult {
  const contentLeft = box.contentX;
  if (establishesInlineContext(box)) {
    // a line box stops a margin: the leading one is spent above the lines
    const height = layoutInlineContent(
      box,
      ctx,
      floats,
      contentTop + leading,
      contentWidth,
      contentLeft,
    );
    return { height: height + leading, hanging: NO_MARGIN };
  }

  let y = contentTop;
  /** The margin left hanging by the previous sibling — or, before the first
   *  child, the one `leading` hands down — for collapsing. */
  let pendingMargin = marginStrut(leading);
  /** Which edges trim what touches them (`margin-trim`, CSS Box 4, 3.3),
   *  and whether the start is still trimming: until a child in flow that
   *  its margins do not collapse through, whatever adjoins the content's
   *  top edge — the first child's margin, the margins collapsed up into
   *  it, and those of empty blocks before it — is none. */
  // a frame lays out what its root holds, so its root's trim is the
  // frame's (an orthogonal flow's root, `writing.ts`)
  const trim = marginTrimOf(
    ((framed.any && FRAME_ROOTS.get(box)) || box).style.passive,
  );
  if (trim) marginsTrimmed.any = true;
  let trimStart = (trim & 1) !== 0;
  /** The empty blocks since the last child that is not, which a trimmed
   *  end puts where that child ends: their margins are none. */
  let trailing: Box[] | null = null;
  /** The last child in flow that its margins do not collapse through:
   *  where its own bottom margin reaches a trimmed end, so do the margins
   *  of the empty blocks at its end (`trimEndThrough`). */
  let lastSolid: Box | null = null;
  /** How many floats were placed before this box's content began, while
   *  nothing has yet fixed where the content is: a margin that collapses
   *  up through its top edge would take the ones placed since down with
   *  it (`clearanceSince`). Infinity once a child in flow has fixed it,
   *  and from the start where a border, padding or a formatting context
   *  of its own does. */
  let openFloats = topOpen(box) ? floats.count : Infinity;
  let first = true;
  /** Whether every child in flow so far was absorbed whole into this box's
   *  top margin: the walk that marked the next child reached it only
   *  through them, so past any other its mark is an earlier pass's. Asked
   *  of the box only once a child carries a mark, which few do. */
  let open: boolean | null = null;
  /** Whether the margin still hanging collapsed with a top margin that has
   *  clearance, an empty block cleared past a float's, and the margin that
   *  makes: the block's own two and what the empty blocks after it add to
   *  them. It stays in this box rather than escape its bottom (CSS 2.1
   *  8.3.1, 10.6.3). */
  let cleared = false;
  let afterClear = NO_MARGIN;
  /** The cleared block's own top margin: its top border edge is that far
   *  inside the margin its margins and the ones after it collapse to. */
  let clearTop = 0;
  // this box's first formatted line is its first child's in flow (CSS 2.1
  // 5.12.1), which its `::first-line` is handed to
  let firstLine = ctx.firstLine ? firstLineOf(box) : null;
  // and the room a list item's marker takes on it (`MARKER_ROOM`): an
  // inside marker's is handed down to the line it is on, and an outside
  // one's is room above the baseline of the first child that has a line,
  // which goes lower where the marker reaches higher (`MARKER_ASCENT`)
  let pushed = MARKER_ASCENT.get(box) ?? null;
  let marked = pushed === null ? (MARKER_ROOM.get(box) ?? null) : null;
  const clamp = ctx.clamp ?? null;
  // A layout that stops (`until`) lays out no child that starts below
  // where it stops, and sets it aside. One this pass set aside already, in
  // a layout of this box at another width or another place, is laid out
  // again from the whole list, and set aside again where it starts below.
  // a probe, which stops nowhere, lays out what was set aside too
  let children = wholeAgain(box, ctx);
  let stopped = false;
  /** Whether this flow is in a multicol container, which sets what it
   *  holds in its columns once it is laid out: no child of it is kept
   *  (`reuseLaid`). Asked once, where a child might be. */
  let inColumnsFlow: boolean | null = null;
  /** Whether this flow is a multicol container's or a scroll
   *  container's, or in one, which is laid out whole (`laidWholeAround`).
   *  Asked once, where the layout would stop. */
  let inColumns: boolean | null = null;
  // The places this flow puts its children in are kept against this
  // layout of it (`FLOW_PLACE`); a probe's are no place at all
  const probing = ctx.probing === true;
  const gen = probing ? 0 : (FLOW_GEN.get(box) ?? 0) + 1;
  if (probing) PROBED.set(box, ctx.pass ?? 0);
  else FLOW_GEN.set(box, gen);
  // A layout that keeps what is above where it starts (`keepAbove`) lays
  // out none of the first children it keeps, and resumes the flow after
  // them where it was: as far below the content top as they reached, with
  // the margin they left hanging. What they place in the flow — their
  // floats, the first line, a marker's room — is all above it.
  const keeps = probing ? undefined : ctx.keep?.get(box);
  if (
    keeps !== undefined &&
    keeps < children.length &&
    clamp === null &&
    PROBED.get(box) !== ctx.pass &&
    !(inColumns ??= laidWholeAround(box))
  ) {
    const last = FLOW_PLACE.get(children[keeps - 1]);
    if (last) {
      if (!ctx.setAside!.has(box)) ctx.setAside!.set(box, children);
      for (let i = 0; i < keeps; i += 1) {
        const child = children[i];
        HELD_BACK.set(child, ctx.pass!);
        const place = FLOW_PLACE.get(child);
        if (place) place.gen = gen;
      }
      box.children = children = children.slice(keeps);
      y = contentTop + last.bottom;
      pendingMargin = last.hanging;
      first = false;
      open = false;
      openFloats = Infinity;
      firstLine = null;
      marked = null;
      pushed = null;
    }
  }

  // a fieldset's rendered legend, which its layout placed apart
  // (`placeLegend`)
  const legend = legendsPlaced.any ? LEGEND_PLACE.get(box)?.legend : undefined;
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index];
    if (child === legend) continue;
    if (stopped) {
      // what is set aside, but for what holds a box placed against
      // something outside it, which is laid out to reach that box
      if (!child.outOfFlow && !ctx.holders?.has(child)) continue;
    } else if (
      ctx.until !== undefined &&
      y > ctx.until &&
      ctx.reach === undefined &&
      !(inColumns ??= laidWholeAround(box))
    ) {
      // the rest as tall as it was, after the margin hanging above it
      y += marginOf(pendingMargin) + setAside(box, children, index, ctx);
      ASIDE_REACH.set(box, y - contentTop);
      pendingMargin = NO_MARGIN;
      open = false;
      openFloats = Infinity;
      cleared = false;
      stopped = true;
      if (!child.outOfFlow && !ctx.holders?.has(child)) continue;
    }
    if (child.kind === 'text' && isBlank(child.text)) continue;
    // Past a line-clamp container's clamp point, a box in flow or floating
    // is invisible and takes no room (CSS Overflow 4, 5.3.1); a positioned
    // box keeps its place, invisible only where its containing block is.
    if (clamp !== null && !child.outOfFlow) {
      if (clamp.done) {
        hideClamped(child);
        // what it holds that is positioned against this box or one around
        // it is no part of what is hidden, and is placed as though the
        // box it is in were here
        const top = y + marginOf(pendingMargin);
        for (const escaped of CLAMP_ESCAPES.get(child) ?? []) {
          placeStatic(escaped, box, contentLeft, contentWidth, top);
          ctx.positioned.push({
            box: escaped,
            containing: containingBlockFor(escaped) ?? box,
          });
        }
        continue;
      }
      unclampBox(child);
    }
    const handedHere = firstLine !== null;
    if (firstLine && !child.outOfFlow && !child.isFloat) {
      if (!FIRST_LINE.has(child)) HANDED.set(child, firstLine);
      firstLine = null;
    }
    // the room a marker takes on the line this child starts, which its
    // layout reads (`MARKER_ROOM`), is no part of what it was laid out from
    const markedHere = marked !== null;
    if (marked && !child.outOfFlow && !child.isFloat) {
      MARKER_ROOM.set(child, marked);
      marked = null;
    }
    if (child.outOfFlow) {
      const top = y + marginOf(pendingMargin);
      if (INLINE_BEFORE_ABSOLUTE.has(child.style)) {
        // one that was inline-level is on a line of its own, beside the
        // floats there, where the line's alignment puts what it holds
        const band = floats.bandAt(
          top,
          1,
          contentLeft,
          contentLeft + contentWidth,
        );
        // and where nothing in flow comes before it, on the first line,
        // past its `text-indent`
        const indent = first ? blockIndent(box, contentWidth) : 0;
        const rtl = box.style.direction === 'rtl';
        const at = emptyLinePoint(
          box.style,
          band.left + (rtl ? 0 : indent),
          band.right - (rtl ? indent : 0),
        );
        placeStatic(child, box, at, 0, top);
      } else placeStatic(child, box, contentLeft, contentWidth, top);
      ctx.positioned.push({
        box: child,
        containing: containingBlockFor(child) ?? box,
      });
      continue;
    }
    if (child.isFloat) {
      layoutFloat(
        child,
        ctx,
        floats,
        y + marginOf(pendingMargin),
        contentLeft,
        contentWidth,
      );
      if (!probing)
        placed(child, gen, contentTop, pendingMargin, floats, false);
      continue;
    }

    resolveEdges(child, contentWidth);
    // A child whose margin this box already spent — collapsed through its
    // top edge — sits at the content top; any other brings its own margin,
    // collapsed with its first descendants' where nothing parts them.
    let absorbed = child.topAbsorbed;
    if (absorbed !== 0 && !(open ??= topOpen(box))) absorbed = 0;
    let top = absorbed
      ? NO_MARGIN
      : collapsedTopMargin(child, contentWidth, floats, y, pendingMargin, ctx);
    if (trimStart) {
      // the walk still marks what it took, which no layout adds again
      top = NO_MARGIN;
      pendingMargin = NO_MARGIN;
    }
    const collapsed = joinStruts(pendingMargin, top);
    // After an empty block cleared past a float, what collapses with its
    // margins is placed from its top border edge, less its own top
    // margin, which is above that edge: the depth the margin they make
    // reaches below it (CSS 2.1 8.3.1), as the box's bottom is below it
    // where the block is the last in it
    const at: number = cleared
      ? y + Math.max(0, marginOf(joinStruts(afterClear, top)) - clearTop)
      : y + marginOf(collapsed);
    let childY = at;
    const clear = child.style.clear;
    const clearance = floats.clearance(clear);
    if (clearance > -Infinity) {
      // A float placed before anything fixed where this box's content is
      // goes down with the margin where `clear` is none, so the child is
      // never below it there: it has clearance, and its border edge goes
      // under the floats whatever its margin is, which may take it back
      // up (CSS 2.1 9.5.2, as the browsers read it). A margin under a
      // float in an empty block put a block that cleared it the margin
      // below the float, and its parent's background showed between.
      // And one the walk that placed this box reached through every child
      // before it, and stopped at for its clearance, has it too: where
      // it would have been with `clear: none`, its margin collapsed up
      // through this box's top, is above the floats, so its border edge
      // goes under them, and its own margin, held apart there, may not
      // take it lower. The clearance is negative then. Not under a box
      // that cleared floats itself, whose top is fixed under them and no
      // margin moves: where that top is below this child's floats already,
      // it would be there with `clear: none`, and has no clearance. A child
      // that cleared a left float shorter than the right one its parent
      // cleared went up out of the parent, to the left one's foot.
      if (
        (openFloats !== Infinity &&
          floats.clearanceSince(clear, openFloats) > -Infinity) ||
        (child.topAbsorbed === 0 &&
          (open ?? topOpen(box)) &&
          !(box.style.clear !== 'none' && y >= clearance))
      ) {
        childY = clearance;
      } else if (clearance > childY) childY = clearance;
    }

    const counted = clamp?.fit?.seen ?? 0;
    const floatMark = floats.count;
    // A probe takes a block it laid out before in the same room, from the
    // same things, for what it came to then (`Stand`), where nothing but
    // the room reaches into it: no float, no clearance, no first line or
    // marker handed down, no clamp, no columns, no other way to write. Not
    // a table, which the pass keeps at a width it laid it out at already
    // (`kept`): standing, it would leave the layout around it partial,
    // which no layout but a probe may keep, and a table in a table's cell
    // was laid out again at every level
    const standable =
      probing &&
      standsOff === 0 &&
      clamp === null &&
      !markedHere &&
      !handedHere &&
      pushed === null &&
      childY === at &&
      child.kind !== 'replaced' &&
      child.kind !== 'table' &&
      floats.bottom <= childY &&
      !framed.any &&
      !(columned.any && (inColumnsFlow ??= inMulticol(box)));
    const stand = standable ? standFor(child, ctx, contentWidth) : null;
    if (stand !== null) {
      trimStart = false;
      STOOD.set(child, stand);
      stoodAny = true;
      standsTaken += 1;
      partials += 1;
      first = false;
      CLEARED_FROM.delete(child);
      open = false;
      y = childY + stand.bottom;
      pendingMargin = stand.hanging;
      openFloats = Infinity;
      cleared = false;
      afterClear = NO_MARGIN;
      clearTop = 0;
      continue;
    }
    if (stoodAny) STOOD.delete(child);
    // A block laid out by an earlier layout from what it has now — the same
    // room, the same percentage base, no float reaching into it — and
    // neither laid out nor changed since (`reuseLaid`) is moved to where
    // this one puts it, all it holds with it (`LAID`)
    const keepable =
      ctx.reused !== undefined &&
      !probing &&
      clamp === null &&
      !markedHere &&
      child.kind !== 'replaced' &&
      floats.bottom <= childY &&
      !(columned.any && (inColumnsFlow ??= inMulticol(box)));
    if (keepable && reuseLaid(child, ctx, contentLeft, childY, contentWidth)) {
      // laid out where it was, and moved here
    } else {
      const waiting = ctx.positioned.length;
      if (
        !floats.isEmpty &&
        (child.kind === 'replaced' || establishesBFC(child))
      ) {
        layoutBesideFloats(
          child,
          ctx,
          floats,
          contentLeft,
          childY,
          contentWidth,
        );
      } else {
        layoutBlockLevel(child, ctx, floats, contentLeft, childY, contentWidth);
      }
      // what it was laid out from, for a later layout to keep it by, where
      // it put no float in this flow
      if (keepable && floats.count === floatMark) {
        noteLaid(child, ctx, contentLeft, childY, contentWidth, waiting);
      } else LAID.delete(child);
      // and for a later probe, what it came to
      if (standable && floats.count === floatMark && !collapsesThrough(child)) {
        standAfter(child, ctx, contentWidth, childY);
      }
    }
    if (pushed !== null) {
      const line = firstLineIn(child);
      if (line) {
        // a line trimmed at its top, or one this item will trim, is the
        // root inline box's text and no more: the marker on it reaches as
        // high as its face does, its half-leading trimmed with the line's
        // (CSS Inline 3, 5.1; WPT's text-box-trim-list-001)
        const want =
          box.marker &&
          ctx.fonts &&
          (START_TRIMMED.has(line) ||
            (box.style.textBoxTrim !== 'none' &&
              box.style.textBoxTrim !== 'trim-end'))
            ? Math.min(pushed, trimmedMarkerAscent(box, box.marker, ctx.fonts))
            : pushed;
        const push = want - (line.y + line.baseline - child.y);
        if (push > 0) {
          translate(child, 0, push);
          floats.moveSince(floatMark, push);
        }
        pushed = null;
      }
    }
    // a block with none of the flow's lines in it — an image, a box of a
    // formatting context of its own — puts the clamp point of an `auto`
    // clamp before it where it ends below the room
    const fit = clamp?.fit;
    if (fit && fit.seen === counted) {
      const bottom =
        child.y +
        child.height -
        child.padBottom -
        child.borderBottom +
        closingBelow(child, clamp!.box);
      if (bottom > fit.floor) fit.over = true;
      // and after it where it ends in the room: the box is the last thing
      // that fits, and the clamp point after it where no line after it
      // does (`clampFromFit`). A box of a formatting context of its own
      // holds lines that are none of the clamp's to count (WPT's
      // `line-clamp-auto-034`); a spacer before a first line past the
      // room is all that fits, and a clamp point before all of the content
      // hid it (`-069`); and an empty block that clears a float after the
      // last line that fits keeps the float with it (`-045`)
      else {
        fit.after = child;
        fit.afterLines = fit.seen;
      }
    }
    if (clamp?.after === child) clamp.done = true;
    first = false;
    const moved = childY !== at;
    if (moved) CLEARED_FROM.set(child, at);
    else CLEARED_FROM.delete(child);
    if (clearance > -Infinity && clearingBreak(child)) {
      CLEAR_FLOOR.set(child, clearance);
    } else CLEAR_FLOOR.delete(child);
    if (!moved && collapsesThrough(child)) {
      // nothing in it parts its margins: they and the ones either side of
      // it are one (CSS 2.1 8.3.1), still hanging for what comes next —
      // or, where the walk took them all into this box's top margin, spent
      if (absorbed === 2) {
        pendingMargin = collapsed;
        if (!probing)
          placed(child, gen, contentTop, pendingMargin, floats, true);
        continue;
      }
      open = false;
      if (trim & 2) (trailing ??= []).push(child);
      pendingMargin = trimStart
        ? NO_MARGIN
        : joinStruts(collapsed, bottomOf(child));
      if (!probing && isScroller(box)) {
        COLLAPSED_END.set(child, y + marginOf(pendingMargin) - child.y);
      }
      if (cleared) {
        afterClear = joinStruts(joinStruts(afterClear, top), bottomOf(child));
      }
      if (!probing) placed(child, gen, contentTop, pendingMargin, floats, true);
      continue;
    }
    open = false;
    trimStart = false;
    trailing = null;
    lastSolid = child;
    y = child.y + child.height;
    pendingMargin = bottomOf(child);
    openFloats = Infinity;
    // cleared, and empty: its margins collapse together, and what follows
    // collapses with them, a top margin that has clearance (CSS 2.1 8.3.1)
    cleared = moved && collapsesThrough(child);
    // clearance parts its margins from those before it
    if (cleared) COLLAPSED_END.delete(child);
    afterClear = cleared ? joinStruts(top, bottomOf(child)) : NO_MARGIN;
    clearTop = cleared ? marginOf(top) : 0;
    if (!probing) {
      placed(child, gen, contentTop, pendingMargin, floats, cleared);
    }
  }

  // what adjoins the content's bottom edge is trimmed away where it says
  // so: the last child's margin, those collapsed into it from inside it,
  // and the empty blocks' after it
  if (trim & 2) {
    pendingMargin = NO_MARGIN;
    afterClear = NO_MARGIN;
    if (trailing) {
      for (const empty of trailing) {
        if (empty.y !== y) translate(empty, 0, y - empty.y);
      }
    }
    if (lastSolid) trimEndThrough(lastSolid);
  }
  // The last child's bottom margin collapses through the parent's bottom
  // edge unless a border, padding, a specified height or a formatting
  // context of its own stops it — which is why a `<div>` around a `<p>` is
  // not 16px taller than the paragraph. The margin is not *lost*, though: it
  // escapes, and the caller merges it into the box's own bottom margin so
  // the next sibling still sees it. Dropping it here was the bug that made
  // `<div><p>…</p></div><p>…</p>` set the two paragraphs solid.
  // A percentage of a height that depends on content computes to `auto`
  // (CSS 2.1 10.5), and lets it through as `auto` does: a `height: 100%`
  // wrapper in an `auto` body kept its last child's margin inside it
  if (
    !first &&
    !cleared &&
    endEdge(box) === 0 &&
    specifiedHeight(box) === null &&
    !establishesBFC(box)
  ) {
    const height = y - contentTop;
    // A minimum height that makes the box taller parts the margin from its
    // bottom, and spends it: the margin neither escapes nor makes the box
    // taller still. 8.3.1 has it collapse only through a box of no
    // `min-height`; browsers part it only where the minimum is what sets
    // the height, and the suite has it so. A maximum the content overflows
    // parts it too, as Chrome parts it: the box ends at the maximum, and
    // what it holds runs past its bottom with the margin (WPT's
    // `line-clamp-auto-063`'s reference)
    // one under size containment is as tall as nothing (`finishHeight`), so
    // any minimum is what sets its height (WPT's css-contain/contain-size-
    // min-height-margin-001)
    const natural =
      (contained(box, CONTAIN_SIZE) ? 0 : height) + box.verticalExtra;
    const limited = clampHeight(box, natural);
    const parted =
      (box.style.minHeight !== AUTO && limited > natural) ||
      (box.style.maxHeight !== 'none' && limited < natural) ||
      // and so does a height its ratio makes, which is no `auto` one
      // (WPT's block-aspect-ratio-with-margin-collapsing-003)
      ratioHeight(box) !== null;
    return { height, hanging: parted ? NO_MARGIN : pendingMargin };
  }
  // The cleared block's top border edge is where it would be with a border
  // at its bottom, its top margin's depth inside the margin they all make:
  // the box ends where that margin does, below the edge by what exceeds
  // the top margin (8.3.1, 10.6.3)
  if (cleared) {
    return {
      height: y + Math.max(0, marginOf(afterClear) - clearTop) - contentTop,
      hanging: NO_MARGIN,
    };
  }
  return {
    height: y + marginOf(pendingMargin) - contentTop,
    hanging: NO_MARGIN,
  };
}

/**
 * How far down its floats a size container was last placed, by its
 * element, in the update under way (`beginForward`). Its width decides
 * what its container queries answer, which decides its height, which
 * decides where it fits beside the floats, which decides its width: so
 * layout only moves forward (CSS Conditional 5, 3.1, inline-size
 * containment), and a pass a query's new answer asks for starts no higher
 * than the one before put the container. Started from the top each time,
 * a container beside floats that leave it less room lower down was wide
 * and tall, narrow and short, at alternate passes, and drawn as whichever
 * the last pass made of it under the other's styles.
 */
const FORWARD = new WeakMap<Element, { update: number; by: number }>();
let forwardUpdate = 0;

/** A new update of a document's layout: what the passes of the one before
 *  moved forward starts from the top again. */
export function beginForward(): void {
  forwardUpdate += 1;
}

/**
 * A block that makes its own formatting context — a table, a box that
 * clips its overflow — or a block-level image does not flow round the
 * floats beside it: it is a rectangle beside them (CSS 2.1 9.5), in the
 * room they leave at its top, or lower down where it does not fit there.
 * An image floated left with an `overflow: hidden` block of text beside it
 * is the layout this is for; the block ran under the image.
 */
function layoutBesideFloats(
  box: Box,
  ctx: LayoutContext,
  floats: FloatContext,
  contentLeft: number,
  y: number,
  contentWidth: number,
): void {
  const right = contentLeft + contentWidth;
  const style = box.style;
  // auto margins, and HTML's alignment, place the box in the room the
  // floats leave, as browsers do
  const inRoom =
    style.marginLeft === AUTO ||
    style.marginRight === AUTO ||
    !!box.parent?.style.alignBlocks;
  const rtl = box.parent?.style.direction === 'rtl';
  // Otherwise its margins are its containing block's, and may overlap a
  // float on their own side; its border box may not. So a column beside a
  // 200px sidebar with a margin of 220px starts 220px in, not 420px. A
  // float is looked for as far out as a negative margin takes the box
  resolveEdges(box, contentWidth);
  const reachLeft = inRoom
    ? contentLeft
    : Math.min(contentLeft, contentLeft + box.marginLeft);
  const reachRight = inRoom ? right : Math.max(right, right - box.marginRight);
  let at = y;
  // a size container goes no higher than a pass before this one put it
  // (`FORWARD`), in a layout that is no probe's
  const forward =
    style.containerType !== 'normal' && ctx.probing !== true ? box.el : null;
  if (forward) {
    const moved = FORWARD.get(forward);
    if (moved?.update === forwardUpdate) at = y + moved.by;
  }
  for (let tries = 0; tries < 64; tries += 1) {
    let band = floats.bandAt(at, 1, reachLeft, reachRight, !inRoom);
    let fits = false;
    // The room is what the floats leave over the box's whole height, not at
    // its top: a float that starts lower down, beside the box, narrows it
    // too (CSS 2.1 9.5). Known only once the box is laid out, so a box
    // that runs into one is laid out again in what is left.
    for (let settle = 0; settle < 8; settle += 1) {
      const room = band.right - band.left;
      const lo = band.left > reachLeft ? band.left : -Infinity;
      const hi = band.right < reachRight ? band.right : Infinity;
      if (inRoom) layoutBlockLevel(box, ctx, floats, band.left, at, room);
      else {
        const [start, end] = besideFloats(box, contentLeft, right, lo, hi);
        layoutBlockLevel(
          box,
          ctx,
          floats,
          start - box.marginLeft,
          at,
          end - start + box.marginLeft + box.marginRight,
          contentWidth,
        );
      }
      // its border box, from its top: its margins may overlap a float, and
      // a negative top margin takes the box up past one it then meets
      const over = floats.bandAt(
        at,
        box.height,
        reachLeft,
        reachRight,
        !inRoom,
      );
      if (over.left > band.left + 0.5 || over.right < band.right - 0.5) {
        band = over;
        continue;
      }
      // Where no float narrows the room on either side, the box is where
      // it would be were there none, and one too wide for its containing
      // block overflows it here: below the floats it would be the same box
      // in the same room. Blink tests a fit only against a side a float is
      // on (`can_expand_outside_opportunity`, BlockLayoutAlgorithm::
      // LayoutNewFormattingContext). Design 209's 247px heading, which
      // clips its overflow, in a 240px column beside a float that ends
      // left of the column, went under the float, 555px down.
      if (lo === -Infinity && hi === Infinity) fits = true;
      // Beside a float, its negative margins are none (`besideFloats`)
      // while they come to no more than the room the floats leave in the
      // containing block, and past that it waits below them, where they
      // are its own in full: so `margin-left: -17px` beside a float that
      // leaves 16px of a 30px line is 47px wide under it, and `-16px`
      // 16px wide beside it, as every engine has it (the suite's
      // floats-wrap-bfc-with-margin-001 and -002)
      else if (
        !inRoom &&
        -(Math.min(0, box.marginLeft) + Math.min(0, box.marginRight)) >
          Math.min(band.right, right) - Math.max(band.left, contentLeft) + 0.01
      ) {
        fits = false;
      }
      // What is too wide overflows at the end of the line, as far as a
      // negative margin there takes it, but no further into a float or
      // past the room; at the start it would run into the floats, and
      // waits below them (the suite's floats-wrap-bfc-with-margin tests)
      else if (inRoom) {
        fits = box.marginLeft + box.width + box.marginRight <= room + 0.5;
      } else if (rtl) {
        const limit = Math.max(contentLeft + Math.min(0, box.marginLeft), lo);
        fits = box.x >= limit - 0.5;
      } else {
        const limit = Math.min(right - Math.min(0, box.marginRight), hi);
        fits = box.x + box.width <= limit + 0.5;
      }
      // no room is room for a box of no width, where the floats only meet;
      // where they pass each other there is less than none, and the box
      // would stand in one of them
      if (
        fits &&
        band.right - band.left < 0.5 &&
        floats.crossedAt(at, box.height, reachLeft, reachRight, !inRoom)
      ) {
        fits = false;
      }
      break;
    }
    if (fits) {
      if (forward && at > y) {
        FORWARD.set(forward, { update: forwardUpdate, by: at - y });
      }
      if (inRoom && (band.left > contentLeft || band.right < right)) {
        AUTO_BESIDE.set(box, [band.left - contentLeft, right - band.right]);
      }
      return;
    }
    // under the float it meets, which may start below its top
    const below = floats.nextEdgeBelow(at, Math.max(1, box.height));
    if (below === null || below <= at) break;
    at = below;
  }
  if (forward && at > y) {
    FORWARD.set(forward, { update: forwardUpdate, by: at - y });
  }
  layoutBlockLevel(box, ctx, floats, contentLeft, at, contentWidth);
}

/**
 * The left and right edges a block with a formatting context of its own
 * has for its border box beside floats that reach `lo` from the left and
 * `hi` from the right (infinite where none does): each margin set in from
 * its containing block's edge, or the float's where that is further in.
 */
function besideFloats(
  box: Box,
  left: number,
  right: number,
  lo: number,
  hi: number,
): [number, number] {
  // Where a float narrows the containing block's room on either side, a
  // negative margin takes the box no further out than the containing
  // block's edge, as every engine has it; where none does, the margins
  // are the containing block's in full. The suite's
  // floats-wrap-bfc-with-margin-006 to -009 propose otherwise, and pass in
  // no browser.
  const beside = lo > left || hi < right;
  const ml = beside ? Math.max(0, box.marginLeft) : box.marginLeft;
  const mr = beside ? Math.max(0, box.marginRight) : box.marginRight;
  return [Math.max(left + ml, lo), Math.min(right - mr, hi)];
}

function layoutInlineContent(
  box: Box,
  ctx: LayoutContext,
  floats: FloatContext,
  top: number,
  contentWidth: number,
  contentLeft: number,
): number {
  const initial = initialLetters.any
    ? initialIn(box, ctx, floats, top, contentWidth)
    : null;
  const lead = initial?.lead ?? 0;
  const contentTop = top + lead;
  // a line-clamp container whose clamp point is at its start shows none of
  // its own lines
  const clamp = ctx.clamp ?? null;
  if (clamp !== null && (clamp.done || clamp.left <= 0)) {
    box.lines = [];
    box.floatRow = 0;
    return 0;
  }
  // An absolute box's static position is the block's; a float is placed
  // on the line it is on, as the lines reach it (`floatBoxes`).
  const floated = placeOutOfLine(
    box,
    box,
    ctx,
    contentTop,
    contentWidth,
    contentLeft,
  );
  // Atomics have to be sized before the line breaker can place them.
  sizeAtomics(box, ctx, contentWidth);

  const firstLine = ctx.firstLine ? firstLineOf(box) : null;
  const options = {
    fonts: ctx.fonts,
    width: contentWidth,
    startY: contentTop,
    floats,
    originX: contentLeft,
    scale: ctx.scale,
    firstLined: firstLine !== null,
    // and not in a document laid out a few pixels wide, which is core asking
    // how narrow it can be
    cutsInNoRoom: !ctx.probing && ctx.viewportWidth > box.style.fontSize * 2,
    clipText: ctx.clipText,
    firstStrut: MARKER_ROOM.get(box),
    floatBoxes: floated
      ? {
          size: (child: Box) => {
            const width = sizeFloat(child, ctx, contentWidth);
            if (child === initial?.box) standInitial(initial);
            return width;
          },
          place: (child: Box, y: number) =>
            // among a line's content, where it is placed beside the lines
            // and goes on with them, not pushed on its own (WPT's
            // css-break/float-010)
            placeFloat(child, floats, y, contentLeft, contentWidth, ctx, false),
        }
      : undefined,
    // the lines the clamp leaves, where it cuts rather than counts
    clamp:
      clamp !== null && clamp.fit === null && clamp.left !== Infinity
        ? {
            lines: clamp.left,
            ellipsis: box.style.blockEllipsis,
            follows: followsInFlow(box, clamp.box),
            legacy: clamp.box.style.clampContinue === 'legacy',
          }
        : undefined,
  };
  // A `::first-line` that sets the line's fonts moves where it breaks, so
  // the line is found in them (`InlineOptions.firstLineStyle`); its text
  // takes the pseudo-element's colour there too
  const restyled =
    firstLine && ctx.firstLineStyler && setsFonts(firstLine, box.style)
      ? { style: firstLine, styler: ctx.firstLineStyler }
      : undefined;
  const lay = () =>
    layoutInline(
      box,
      restyled ? { ...options, firstLineStyle: restyled } : options,
    );
  let result = lay();
  // a tab in a ruby on these lines, laid out again from where its line has
  // it; where a float was placed with them they are left as they came
  for (let round = 0; round < 4 && !floated; round += 1) {
    if (!placeRubyTabs(box, ctx, result, contentWidth)) break;
    result = lay();
  }
  if (
    firstLine &&
    !restyled &&
    firstLine.color !== box.style.color &&
    result.lines.length
  ) {
    // the first line's text in its `::first-line` colour, laid out again
    // with its runs cut where the line ends (CSS 2.1 5.12.1), beside the
    // floats the first pass placed — and measured with them
    const placed = result;
    result = layoutInline(box, {
      ...options,
      floatBoxes: undefined,
      firstLine: {
        color: firstLine.color,
        from: box.style.color,
        end: result.lines[0].textEnd,
      },
    });
    if (placed.lines.length === result.lines.length) {
      placed.lines.forEach((line, i) => {
        if (line.floats) result.lines[i].floats = line.floats;
      });
    }
    result.floatRow = placed.floatRow;
  }
  box.floatRow = result.floatRow ?? 0;
  if (annotated.any && ctx.fonts) {
    centreOverSpaces(result.lines, ctx.fonts);
    result.height = spaceAnnotated(
      box,
      result.lines,
      result.height,
      ctx.fonts,
      establishesBFC,
      clearedAfter(box),
      initial?.raised,
    );
    // the letter with the first line, where an annotation moved that
    const moved = initial && result.lines.length ? result.lines[0].y : 0;
    if (moved > 0) translate(initial!.box, 0, moved);
  }
  if (clamp !== null) {
    countLines(clamp, box, result, contentTop, options.clamp, ctx.fonts);
  }
  // a colour, a gradient or an image: with only the colour asked for, a
  // `::first-line`'s background image or gradient drew nothing (WPT's
  // background-image-first-line, linear-gradient-currentcolor-first-line)
  if (
    firstLine &&
    ctx.fonts &&
    result.lines.length &&
    (!isTransparent(firstLine.backgroundColor) ||
      firstLine.backgroundGradient ||
      firstLine.backgroundImage ||
      firstLine.backgroundImages)
  ) {
    result.lines[0].background = {
      style: firstLine,
      ...faceExtentOf(ctx.fonts, firstLine),
    };
  }
  const grouped = floats.isEmpty
    ? groupAligned(box, result.lines, contentWidth)
    : 0;
  if (grouped) contentLeft += grouped;
  // The inline pass works in content-box coordinates; move the result into
  // document space now, so nothing below this line has to know the
  // difference.
  for (const line of result.lines) {
    line.x += contentLeft;
    line.y += contentTop;
    for (const placed of line.atomics) {
      placed.x += contentLeft;
      placed.y += contentTop;
      moveTo(placed.box, placed.x, placed.y + placed.box.marginTop);
    }
    for (const text of line.texts) {
      text.drawX += contentLeft;
      text.drawY += contentTop;
    }
    for (const edge of line.edges ?? []) edge.x += contentLeft;
  }
  box.lines = result.lines;
  return result.height + lead;
}

/**
 * How far along a block's lines go as one for `text-group-align` (CSS Text 4,
 * 7.4): the least box that holds them all aligned in the block, each line
 * where `text-align` has it in that box. An anonymous block's lines are its
 * container's. None beside a float, whose lines have no one room.
 */
function groupAligned(
  box: Box,
  lines: readonly LineBox[],
  width: number,
): number {
  let of = box;
  while (!of.el && !of.pseudo && of.parent) of = of.parent;
  const said = of.style.passive['text-group-align'];
  if (!said || said === 'none' || !lines.length || !Number.isFinite(width)) {
    return 0;
  }
  let from = Infinity;
  let to = -Infinity;
  for (const line of lines) {
    from = Math.min(from, line.x);
    to = Math.max(to, line.x + line.width);
  }
  const room = width - (to - from);
  if (!(room > 0)) return 0;
  const rtl = of.style.direction === 'rtl';
  const atRight = said === 'right' || said === (rtl ? 'start' : 'end');
  const at = said === 'center' ? room / 2 : atRight ? room : 0;
  return at - from;
}

/** A block's initial letter, and where it stands on the block's lines. */
interface Initial {
  box: Box;
  /** How far down the block its lines start: for what of the letter is over
   *  the first of them, and past the letters of the blocks before it. */
  lead: number;
  /** As much of that as is over it. */
  raised: number;
  /** Its baseline, and the foot of the line it sinks to, from there. */
  baseline: number;
  foot: number;
  /** The first line's `text-indent`. */
  indent: number;
}

/** How far a block's initial letter is raised over its first line. */
const RAISED = new WeakMap<Box, number>();

/** The initial letter of a block's lines (CSS Inline 3, 7): the float the
 *  cascade made of its `::first-letter` (`_sizeInitialLetter`). */
function initialIn(
  box: Box,
  ctx: LayoutContext,
  floats: FloatContext,
  top: number,
  width: number,
): Initial | null {
  LETTER_INDENTED.delete(box);
  RAISED.delete(box);
  const find = (at: Box): Box | null => {
    for (const child of at.children) {
      if (child.pseudo === 'first-letter') return child;
      const found = child.kind === 'inline' ? find(child) : null;
      if (found) return found;
    }
    return null;
  };
  const letter = ctx.fonts && find(box);
  const how = letter?.isFloat ? initialLetterOf(letter.style) : null;
  if (!letter || !how) return null;
  const strut = strutOf(ctx.fonts!, box.style);
  const line = strut.ascent + strut.descent;
  // the first line's `text-indent` is the letter's, which starts it
  const indent = blockIndent(box, width);
  LETTER_INDENTED.add(box);
  // a letter that sinks less than it is tall stands over the first line,
  // which goes down by as much
  const raised = Math.max(0, how.size - how.sink) * line;
  if (raised) RAISED.set(box, raised);
  return {
    box: letter,
    lead: Math.max(0, floats.initialFoot - top) + raised,
    raised,
    // its cap height is level with the first line's, raised or not — and in
    // a vertical line, whose letters stand about its middle, the letter's is
    // the middle of the lines it is as tall as
    baseline:
      (hasCentralLines(box.style)
        ? (how.size * line) / 2 + dominantLift(ctx.fonts!, letter.style)
        : strut.ascent + (how.size - 1) * line) - raised,
    foot: how.sink * line,
    indent,
  };
}

/** How far below its baseline a line of one text's ink reaches, by its
 *  engine's coverage; null where it has none to say. */
function inkFoot(line: LineBox): number | null {
  const [text, more] = line.texts;
  if (!text || more) return null;
  const layout = text.layout as TextLayoutLike & {
    coverage?(options: {
      pad: number;
    }): { width: number; height: number; data: Uint8Array } | null;
  };
  let foot = INK_FEET.get(layout);
  if (foot !== undefined) return foot;
  foot = null;
  const covered = layout.coverage?.({ pad: 1 });
  if (covered) {
    const { width, height, data } = covered;
    for (let y = height - 1; y >= 0 && foot === null; y -= 1) {
      let most = 0;
      for (let x = 0; x < width; x += 1) {
        most = Math.max(most, data[y * width + x]);
      }
      // a row its ink covers in part is reached as far as it covers
      if (most > 8) foot = y + most / 255 - 1 - layout.lines[0].baseline;
    }
  }
  INK_FEET.set(layout, foot);
  return foot;
}

const INK_FEET = new WeakMap<TextLayoutLike, number | null>();

/** Set an initial letter's margins so that, placed as a float at the top of
 *  the first line, it stands where it goes, and what is beside it goes
 *  around its ink, down to the line it sinks to at least: around its box, a
 *  letter with no descender shortened the line under it. */
function standInitial({ box, baseline, foot, indent }: Initial): void {
  const line = box.lines?.[0];
  if (!line) return;
  const top = baseline - (line.y + line.baseline - box.y);
  box.marginTop += top;
  if (box.style.float === 'right') box.marginRight += indent;
  else box.marginLeft += indent;
  if (!box.padBottom && !box.borderBottom) {
    const ink = inkFoot(line);
    if (ink !== null) {
      box.marginBottom -= box.height - (line.y + line.baseline - box.y) - ink;
    }
  }
  box.marginBottom = Math.max(
    box.marginBottom,
    foot - box.marginTop - box.height,
  );
}

/**
 * A block's lines, counted against the clamp: the ones left, or for an
 * `auto` clamp's first pass, the ones that end above its floor. The clamp
 * point is passed where they were cut, or where they were all the lines
 * left and more of the container follows them.
 */
function countLines(
  clamp: Clamp,
  box: Box,
  result: InlineResult,
  contentTop: number,
  cut: InlineOptions['clamp'],
  fonts: FontsLike | null,
): void {
  const fit = clamp.fit;
  if (fit !== null) {
    // the last line before the clamp point is the container's last, which a
    // `text-box-trim` of it or of a box around the line trims (WPT's
    // text-box-trim-line-clamp-auto-001)
    let trims = false;
    for (let at: Box | null = box; at && !trims; at = at.parent) {
      const trim = at.style.textBoxTrim;
      trims = trim === 'trim-end' || trim === 'trim-both';
      if (at === clamp.box) break;
    }
    // every line is asked, not only those before the first past the room:
    // a line that overflows a box of a `max-height` keeps the margin after
    // it in the box, so the container cut after it can end higher than cut
    // after the line before (WPT's `line-clamp-auto-063`)
    for (const line of result.lines) {
      // with an annotation past it, which the container holds as well
      const past =
        annotated.any && fonts ? (pastLine(line, box, fonts)?.end ?? 0) : 0;
      const trim =
        trims && fonts ? roomPast(fonts, line, box.style, startsUnder(box)) : 0;
      const bottom = contentTop + line.y + line.height + past - trim;
      fit.seen += 1;
      if (bottomIfCut(box, clamp.box, bottom, !fit.strip) > fit.floor)
        fit.over = true;
      else fit.lines = fit.seen;
    }
    return;
  }
  clamp.left -= result.lines.length;
  if (result.cut || (clamp.left <= 0 && cut?.follows)) clamp.done = true;
  // a float placed from the lines the clamp dropped is past the clamp
  // point, and hidden with them (CSS Overflow 4, 5.3.1; WPT's
  // line-clamp-with-floats-003), where one on the last line kept stays
  // (-005)
  //
  // and an inline box all of whose text the clamp dropped, or the ellipsis
  // displaced, is past the clamp point too, and what is positioned against
  // it is hidden with it (WPT's `line-clamp-with-abspos-015` and `-017`)
  const last = result.cut ? result.lines[result.lines.length - 1] : null;
  const foot = last ? contentTop + last.y + last.height : contentTop;
  const kept = result.cut ? (last?.textEnd ?? 0) : Infinity;
  //
  // as is an image or an inline-block on none of the lines left, which is
  // nowhere, and was drawn at the corner of the page (`line-clamp-043`)
  const onLines = new Set<Box>();
  for (const line of result.lines) {
    for (const { box: atomic } of line.atomics) onLines.add(atomic);
  }
  const stack = [...box.children];
  while (stack.length) {
    const at = stack.pop()!;
    if (at.outOfFlow || at.kind === 'text' || at.kind === 'break') continue;
    if (!at.isFloat && at.kind !== 'inline') {
      // one on a line is the line's to hide (`ellipsizeLines`), and the next
      // layout of the lines shows it again
      if (result.cut && !onLines.has(at)) {
        hideClamped(at);
        ellipsizes.any = true;
      }
    } else if (at.isFloat) {
      if (!result.cut) continue;
      if (at.y - Math.max(0, at.marginTop) >= foot - 0.01) hideClamped(at);
      else unclampBox(at);
    } else if (at.kind === 'inline') {
      placedAgainst(at, firstTextAt(at) >= kept);
      stack.push(...at.children);
    }
  }
}

/**
 * Hide, or show, what is absolutely positioned against an inline box or a
 * box in it: an inline box past the clamp point is drawn as its lines are,
 * which the clamp cut, and its opacity and its filter still reach what in
 * it is positioned against something the clamp does not hide (WPT's
 * `line-clamp-with-abspos-024`), so it is not hidden itself.
 */
function placedAgainst(inline: Box, hidden: boolean): void {
  const stack = [...inline.children];
  while (stack.length) {
    const at = stack.pop()!;
    if (at.kind === 'text' || at.kind === 'break' || at.isFloat) continue;
    if (at.outOfFlow) {
      let against = false;
      for (let up = containingBlockFor(at); up; up = up.parent) {
        if (up === inline) {
          against = true;
          break;
        }
      }
      if (against && hidden) hideClamped(at);
      else unclampBox(at);
      continue;
    }
    if (at.kind === 'inline') stack.push(...at.children);
  }
}

/** Where an inline box's text starts in its block's, or -Infinity where it
 *  holds none, which no clamp is taken to have dropped: an inline box keeps
 *  no place of its own (`countLines`). */
function firstTextAt(box: Box): number {
  const stack = [box];
  while (stack.length) {
    const at = stack.pop()!;
    if (at.outOfFlow || at.isFloat) continue;
    if (at.kind === 'text' || at.kind === 'break') return at.textStart;
    for (let i = at.children.length - 1; i >= 0; i -= 1) {
      stack.push(at.children[i]);
    }
  }
  return -Infinity;
}

/** What a box past a clamp point holds that is absolutely positioned
 *  against a box outside it, which the clamp does not hide (CSS Overflow 4,
 *  5.3.1; WPT's `line-clamp-with-abspos-025` and `-026`): null where there
 *  is none. What such a box holds is its own to lay out. */
function escapingClamp(hidden: Box): Box[] | null {
  let out: Box[] | null = null;
  const stack = [...hidden.children];
  while (stack.length) {
    const at = stack.pop()!;
    if (at.kind === 'text' || at.kind === 'break') continue;
    if (at.outOfFlow) {
      const containing = containingBlockFor(at);
      let inside = false;
      for (let up = containing; up; up = up.parent) {
        if (up === hidden) {
          inside = true;
          break;
        }
      }
      if (!inside) {
        (out ??= []).push(at);
        continue;
      }
    }
    for (const child of at.children) stack.push(child);
  }
  return out;
}

/** Where down a multicol container's strip a positioned box's containing
 *  block ends, where it is in the columns: what the positioned box holds
 *  past that is overflow (`cutIntoColumns`), as Blink fragments it (WPT's
 *  css-break/tall-content-inside-constrained-block-004). Infinity for one
 *  in none of them, or in several. */
function overflowAt(containing: Box): number {
  const strip = stripOf(containing);
  if (!strip) return Infinity;
  const held = heldStrip(containing, strip);
  const end = held.y + held.height;
  // one in more columns than one holds nothing of it in the last
  const broken = strip.geometry.tops.some(
    (top) => top > held.y + 1e-6 && top < end - 1e-6,
  );
  return broken ? Infinity : end;
}

/** Where down a multicol container's strip the nearest box from a
 *  positioned box's containing block out to the container that clips
 *  what overflows it, `overflow: clip`, ends, or Infinity: what is
 *  positioned in it is clipped there, in the column the box ends in
 *  (`cutIntoColumns`). */
function clipDownStrip(containing: Box, geometry: ColumnGeometry): number {
  let bottom = Infinity;
  for (let at: Box | null = containing; at && at !== geometry.container;) {
    if (at.style.overflowY === 'clip' && !at.style.columns) {
      const strip = stripOf(at);
      if (strip) {
        const held = heldStrip(at, strip);
        bottom = Math.min(
          bottom,
          acrossBreaks(held.y + held.height, held.geometry, geometry, true),
        );
      }
    }
    at = at.parent;
  }
  return bottom;
}

/** Mark a box past a clamp point, and take from everything in it the lines
 *  a layout before gave it: a hidden box is not laid out, and nothing —
 *  a selection, a caret — may find text in it where it stood. */
function hideClamped(box: Box): void {
  clampBox(box);
  const escapes = escapingClamp(box);
  const before = CLAMP_ESCAPES.get(box);
  // the order of the layers reads them, so a change is one of `layerMarks`
  if (
    (before?.length ?? 0) !== (escapes?.length ?? 0) ||
    before?.some((at, i) => at !== escapes![i])
  ) {
    layerMarks.moved += 1;
  }
  if (escapes) CLAMP_ESCAPES.set(box, escapes);
  else CLAMP_ESCAPES.delete(box);
  const kept = escapes ? new Set(escapes) : null;
  const stack = [box];
  while (stack.length) {
    const at = stack.pop()!;
    at.lines = null;
    // nor the width a probe at no limit gave it, which nothing lays it out
    // again from: the document reaches as far across as a box past a
    // wrapped line says, and an infinite one blanked the window
    if (!Number.isFinite(at.width)) at.width = 0;
    for (const child of at.children) {
      if (!kept?.has(child)) stack.push(child);
    }
  }
}

/**
 * How far below a box's content a line-clamp container's content ends,
 * where the clamp point is just after it: the bottom padding, border and
 * margin of the box and of each block around it in the container, the
 * margins collapsed where nothing parts them.
 */
/**
 * Where a line-clamp container's content would end, were it clamped after a
 * line that ends at `bottom` in a block in it: each box around the line
 * ending where its own height says, its `height` and its limits applied to
 * what it would hold to the line, and a bottom margin collapsing out of it
 * only where nothing ends it first (CSS Overflow 4, 5.3.1: an `auto` clamp
 * point is the last after which the container does not overflow). A line
 * in a box of a height of its own is past the container where that box is,
 * however high the line, and one that overflows a box of no height, or of
 * a `max-height`, or of size containment, is not.
 */
function bottomIfCut(
  box: Box,
  container: Box,
  bottom: number,
  /** Whether the margins after the line count: none makes a column of a
   *  multicol container's own (WPT's `discard-multicol-008`). */
  margins = true,
): number {
  let margin = 0;
  for (let at: Box | null = box; at && at !== container; at = at.parent) {
    const top = at.y + at.borderTop + at.padTop;
    const edge = at.padBottom + at.borderBottom;
    // a box under size containment is as tall as though it held nothing,
    // what it holds overflowing it (CSS Containment 2, 3.2; WPT's
    // `line-clamp-auto-046`)
    const content = contained(at, CONTAIN_SIZE)
      ? (intrinsicContained(at, 'height') ?? 0)
      : Math.max(0, bottom + (edge ? margin : 0) - top);
    const natural = content + at.verticalExtra;
    const set = resolveOrNull(at.style.height, at.percentHeightBase);
    const outer =
      set === null
        ? natural
        : at.style.boxSizing === 'border-box'
          ? Math.max(set, at.setExtraY)
          : set + at.setExtraY;
    const used = clampHeight(at, outer);
    bottom = at.y + used;
    // a margin that hangs out of a box goes on hanging where the box ends
    // with its content, and stops where an edge or a height ends it
    if (edge || used !== natural) margin = 0;
    margin = Math.max(margin, at.marginBottom);
  }
  return margins ? bottom + margin : bottom;
}

function closingBelow(box: Box, container: Box): number {
  let below = 0;
  let margin = 0;
  for (let at: Box | null = box; at && at !== container; at = at.parent) {
    const edge = at.padBottom + at.borderBottom;
    if (edge) {
      below += margin + edge;
      margin = 0;
    }
    margin = Math.max(margin, at.marginBottom);
  }
  return below + margin;
}

/**
 * Whether anything in flow follows a block in a line-clamp container — a
 * block after it, or after a block around it. Then a clamp point is just
 * after its last line, which ends in an ellipsis (CSS Overflow 4, 4.2);
 * where nothing does, the lines end where the content does.
 */
function followsInFlow(box: Box, container: Box): boolean {
  for (let at = box; at !== container && at.parent; at = at.parent) {
    const siblings = at.parent.children;
    // what the margins of the blocks after it are percentages of: no layout
    // has come to them yet, so theirs are read from their styles
    const width = Math.max(0, at.parent.width - at.parent.horizontalExtra);
    // how far the margin after the lines reaches, which an empty block
    // collapsing into it reaches no further than
    let beyond = false;
    for (let i = siblings.indexOf(at) + 1; i < siblings.length; i += 1) {
      const next = siblings[i];
      if (next.outOfFlow || next.isFloat) continue;
      // an element's empty block whose margins collapse into the one before
      // it, reaching no further, puts the clamp point after itself, and the
      // last thing before it is then no line, which ends in no ellipsis
      // (WPT's `line-clamp-auto-031`, `-032` and `-039`); a block of
      // phantom lines is nothing
      if (makesNothing(next)) {
        if (!(next.el && next.kind === 'block')) continue;
        if (marginReach(next, width) > at.marginBottom) {
          beyond = true;
        } else if (!beyond) return false;
        continue;
      }
      return true;
    }
  }
  return false;
}

/**
 * How far the margins of a box that makes nothing (`makesNothing`) reach:
 * its own and those of the blocks in it, which collapse through it, as their
 * styles give them against `width`. What a layout left on the box is no
 * answer: none before the line it follows has read it, so a clamp that asked
 * it kept the line from being cut on new boxes and cut it on the same boxes
 * laid out again.
 */
function marginReach(box: Box, width: number): number {
  if (box.kind !== 'block') return 0;
  const { marginTop, marginBottom } = box.style;
  let reach = Math.max(edge(marginTop, width), edge(marginBottom, width));
  const inner = Math.max(
    0,
    width -
      edge(box.style.marginLeft, width) -
      edge(box.style.marginRight, width),
  );
  for (const child of box.children) {
    if (child.outOfFlow || child.isFloat) continue;
    reach = Math.max(reach, marginReach(child, inner));
  }
  return reach;
}

/** Whether a box in flow makes neither a line nor a height of its own: a
 *  block of phantom lines — the rest of an inline box a block broke — with
 *  no edge or height to part it, which puts no clamp point after the line
 *  before it. */
function makesNothing(box: Box): boolean {
  if (box.kind === 'text') return makesNoLine(box);
  if (box.kind === 'inline') return phantom(box) !== 0;
  if (box.kind !== 'block' || establishesBFC(box)) return false;
  const style = box.style;
  if (
    style.height !== AUTO ||
    style.minHeight !== AUTO ||
    !noLength(style.paddingTop) ||
    !noLength(style.paddingBottom) ||
    hasBorder(style.borderTopStyle, style.borderTopWidth) ||
    hasBorder(style.borderBottomStyle, style.borderBottomWidth)
  ) {
    return false;
  }
  for (const child of box.children) {
    if (child.outOfFlow || child.isFloat) continue;
    if (!makesNothing(child)) return false;
  }
  return true;
}

/** Whether a `::first-line` style sets its line's text otherwise than its
 *  block's: in another face, size or line height, spaced apart, or in
 *  capitals. */
function setsFonts(line: ComputedStyle, block: ComputedStyle): boolean {
  return (
    line.fontFamily !== block.fontFamily ||
    line.fontSize !== block.fontSize ||
    line.textSize !== block.textSize ||
    line.fontWeight !== block.fontWeight ||
    line.fontStyle !== block.fontStyle ||
    line.fontStretch !== block.fontStretch ||
    line.lineHeight !== block.lineHeight ||
    line.lineHeightIsLength !== block.lineHeightIsLength ||
    line.letterSpacing !== block.letterSpacing ||
    line.wordSpacing !== block.wordSpacing ||
    line.fontVariantCaps !== block.fontVariantCaps ||
    line.fontVariantNumeric !== block.fontVariantNumeric ||
    line.fontVariantLigatures !== block.fontVariantLigatures ||
    line.fontVariantPosition !== block.fontVariantPosition ||
    line.fontKerning !== block.fontKerning ||
    line.fontFeatureSettings !== block.fontFeatureSettings ||
    line.fontVariantEastAsian !== block.fontVariantEastAsian ||
    line.fontAlternateFeatures !== block.fontAlternateFeatures ||
    line.fontPalette !== block.fontPalette ||
    line.textTransform !== block.textTransform
  );
}

/** `::first-line` styles handed down to the first child in flow of a box
 *  that has one, whose first line is the box's (`layoutChildren`). */
const HANDED = new WeakMap<Box, ComputedStyle>();

/** The `::first-line` style a box's first line takes: its own, or one an
 *  ancestor handed it. */
function firstLineOf(box: Box): ComputedStyle | null {
  return FIRST_LINE.get(box) ?? HANDED.get(box) ?? null;
}

/** The colour an inline box in `block` has on its first line where that is
 *  the `::first-line`'s, as its text's is (`firstLineColour`), or null for
 *  one that has its own there: what its background, its border and its
 *  shadows draw for `currentColor`. */
export function firstLineInk(block: Box, box: Box): string | null {
  const line = firstLineOf(block);
  return line &&
    line.color !== block.style.color &&
    box.style.color === block.style.color &&
    !(ownColors.any && OWN_COLOR.has(box.style))
    ? line.color
    : null;
}

/** Size every atomic in an inline context. */
function sizeAtomics(box: Box, ctx: LayoutContext, contentWidth: number): void {
  for (const child of box.children) {
    if (child.outOfFlow || child.isFloat) continue;
    if (child.kind === 'inline') {
      sizeAtomics(child, ctx, contentWidth);
      continue;
    }
    if (child.kind === 'text' || child.kind === 'break') continue;
    resolveEdges(child, contentWidth);
    layoutAtomic(child, ctx, contentWidth);
  }
}

/** Whether a ruby column's base holds a tab its white space keeps, in it or
 *  in a ruby in it. Kept by the box, whose text is one for its life. */
const RUBY_TABS = new WeakMap<Box, boolean>();
function rubyTabbed(base: Box): boolean {
  let tabbed = RUBY_TABS.get(base);
  if (tabbed === undefined) {
    tabbed = false;
    const stack = [...base.children];
    while (!tabbed && stack.length) {
      const at = stack.pop()!;
      if (at.kind === 'text') {
        const { whiteSpace } = at.style;
        tabbed =
          (whiteSpace === 'pre' || whiteSpace === 'pre-wrap') &&
          at.text.includes('\t');
        continue;
      }
      const ruby = RUBY_COLUMNS.get(at);
      if (ruby) stack.push(...ruby.base.children);
      else if (at.kind === 'inline') stack.push(...at.children);
    }
    RUBY_TABS.set(base, tabbed);
  }
  return tabbed;
}

/**
 * The ruby columns of a block's lines whose bases hold a tab, laid out
 * again with the stops of the line they are on (CSS Text 3, 4.2, whose tab
 * stops are the block container's): a column is an atomic inline here, laid
 * out before the line places it, from whose own start its tabs were set
 * (WPT's ruby-tab-in-base-001 to -003). Whether any moved, and the lines are
 * to be made again.
 */
function placeRubyTabs(
  block: Box,
  ctx: LayoutContext,
  result: InlineResult,
  contentWidth: number,
): boolean {
  let moved = false;
  const rtl = block.style.direction === 'rtl';
  for (const line of result.lines) {
    for (const placed of line.atomics) {
      const column = placed.box;
      const base = RUBY_COLUMNS.get(column)?.base;
      if (!base || !rubyTabbed(base)) continue;
      // from the edge the block's own stops are counted from to the base's
      const within = rtl
        ? contentWidth -
          placed.x -
          (base.contentX + base.contentWidth - column.x)
        : placed.x + base.contentX - column.x;
      const origin = (TAB_ORIGINS.get(block) ?? 0) + within;
      if (!Number.isFinite(origin)) continue;
      if (Math.abs((TAB_ORIGINS.get(base) ?? 0) - origin) < 1e-6) continue;
      TAB_ORIGINS.set(base, origin);
      LAID_OWN.delete(column);
      forgetSizes(base);
      resolveEdges(column, contentWidth);
      layoutAtomic(column, ctx, contentWidth);
      moved = true;
    }
  }
  return moved;
}

/** An inline-level box that lays out as a block inside: `inline-block`, a
 *  replaced element, an `inline-table`. */
function layoutAtomic(
  box: Box,
  ctx: LayoutContext,
  availableWidth: number,
): void {
  if (box.kind === 'replaced') {
    sizeReplaced(box, availableWidth);
    return;
  }
  const width = shrinkToFitWidth(box, ctx, availableWidth);
  layoutOwn(box, ctx, width);
  const ruby = RUBY_COLUMNS.get(box);
  if (ruby) placeRuby(box, ruby, ctx);
}

/** How far down the floats a formatting context holds reach, by where they
 *  stand now. */
function floatsFoot(box: Box): number {
  let foot = -Infinity;
  for (const child of box.children) {
    if (child.outOfFlow) continue;
    if (child.isFloat) {
      foot = Math.max(foot, child.y + child.height + child.marginBottom);
    } else if (
      child.kind === 'inline' ||
      (child.kind === 'block' && !establishesBFC(child))
    ) {
      foot = Math.max(foot, floatsFoot(child));
    }
  }
  return foot;
}

/** Whether a box that made no line holds anything in its flow: a float or an
 *  absolute box is none of it, nor inline boxes with nothing in them. */
function inFlowIn(box: Box): boolean {
  return box.children.some(
    (child) =>
      !child.outOfFlow &&
      !child.isFloat &&
      child.kind !== 'text' &&
      (child.kind !== 'inline' || inFlowIn(child)),
  );
}

/**
 * Centre a ruby's annotations over the spaces beside its base that are the
 * base's own as well as over its letters (CSS Ruby 1, 2.2), where the line
 * draws them: a space at a line's end or at its start is no part of it
 * (WPT's collapse-trailing-whitespace and ruby-box-generation-001). An
 * annotation wider than its base stands as it is.
 */
function centreOverSpaces(lines: readonly LineBox[], fonts: FontsLike): void {
  for (const line of lines) {
    line.atomics.forEach(({ box }, i) => {
      const ruby = RUBY_COLUMNS.get(box);
      if (!ruby || (!ruby.lead && !ruby.trail)) return;
      const first = ruby.annotations[0];
      if (!first) return;
      const wide = (space: Box | undefined, drawn: boolean): number =>
        space && drawn
          ? spaceAdvance(fonts, runFor(' ', space.style, space.el))
          : 0;
      const { lead, trail } = ruby;
      const before = wide(
        lead,
        i > 0 || line.texts.some((t) => t.textStart < (lead?.textStart ?? 0)),
      );
      const after = wide(
        trail,
        i < line.atomics.length - 1 ||
          line.texts.some((t) => t.textEnd > (trail?.textEnd ?? 0)),
      );
      const align = passiveValue(box.style.passiveInherited, 'ruby-align');
      let by =
        align === 'start'
          ? -before
          : align === 'space-between'
            ? 0
            : (after - before) / 2;
      if (box.style.direction === 'rtl') by = -by;
      const base = baseWidth(ruby.base);
      if (ruby.annotations.some((a) => baseWidth(a) > base)) by = 0;
      const moved =
        ruby.moved?.serial === first.layoutSerial ? ruby.moved.by : 0;
      if (by !== moved) {
        for (const a of ruby.annotations) translate(a, by - moved, 0);
      }
      ruby.moved = { by, serial: first.layoutSerial };
    });
  }
}

/**
 * Set a ruby column's annotations over its base, or under it, by each
 * one's `ruby-position` (CSS Ruby 1, 3.1): its em box against the edge of
 * what the base holds, the em boxes of its text and the boxes on its line,
 * and each further annotation on that side beyond the one before it
 * (`partReach`). The column is as tall as its base, and an annotation is
 * past it: the line makes the room, where what is beside it has none
 * (`spaceAnnotated`).
 *
 * Asked after every layout of the column, the one `layoutOwn` keeps among
 * them, and so it moves each block by how far it is from where it goes,
 * which is nothing the second time.
 */
function placeRuby(column: Box, ruby: RubyColumn, ctx: LayoutContext): void {
  const { base } = ruby;
  const { fonts } = ctx;
  // without its emphasis marks, which go outside its annotations
  const reach = fonts ? partReach(base, fonts, false) : null;
  let over = base.y;
  let under = base.y + base.height;
  if (fonts) {
    const line = base.lines?.[0];
    let baseline: number | null = line ? line.y + line.baseline : null;
    let font = base.style;
    if (reach) ({ over, under } = reach);
    else if (
      !base.lines?.length &&
      ruby.annotations.length > 0 &&
      !inFlowIn(base)
    ) {
      // under an annotation, a base with nothing in it, or nothing in its
      // flow, is still a line of the ruby's: as tall as its strut, on that
      // strut's baseline, as a ruby base is an inline box of nothing in
      // Blink and Gecko (WPT's empty-ruby-base-container and
      // ruby-base-container-float), in the font of the `<rb>` it is, where
      // it is one
      font =
        base.children.find((child) => child.kind === 'inline')?.style ?? font;
      const strut = strutOf(fonts, font);
      base.height = strut.ascent + strut.descent;
      EMPTY_BASE_BASELINES.set(base, strut.ascent);
      baseline = base.y + strut.ascent;
    }
    if (!reach && baseline !== null) {
      const em = emBoxOfStyle(fonts, font);
      over = baseline - em.ascent;
      under = baseline + em.descent;
    }
  }
  if (base.lines?.length || inFlowIn(base)) EMPTY_BASE_BASELINES.delete(base);
  const from = over;
  const to = under;
  for (let i = 0; i < ruby.annotations.length; i++) {
    const annotation = ruby.annotations[i];
    const below = ruby.positions[i].includes('under');
    const own = fonts
      ? partReach(annotation, fonts)
      : { over: annotation.y, under: annotation.y + annotation.height };
    // an empty one takes no room, wherever it is
    if (!own) {
      translate(annotation, 0, (below ? under : over) - annotation.y);
      continue;
    }
    // an annotation's margins, borders and padding down the column take
    // room there, as an interlinear annotation's box does (CSS Ruby 1,
    // 3.3): its `<rt>` is an inline box in the holder, whose own edges
    // down a line take none (WPT's interlinear-block-margin-box)
    const { before, after } = blockEdgesOf(annotation);
    const tall = own.under - own.over;
    const goes = below ? under + before : over - after - tall;
    translate(annotation, 0, goes - own.over);
    if (below) under += before + tall + after;
    else over -= before + tall + after;
  }
  const marks = marksPast(
    base,
    over < from ? over : null,
    under > to ? under : null,
  );
  over = Math.min(over, marks.over);
  under = Math.max(under, marks.under);
  column.height = base.height + column.verticalExtra;
  ruby.reach = {
    over: over - column.y,
    under: under - column.y,
    // past its base, or past the base of a ruby in it
    above: over < from || !!reach?.above,
    below: under > to || !!reach?.below,
  };
}

/** The margins, borders and padding an annotation's inline boxes have at
 *  its top and its bottom: of the `<rt>` the holder holds, or of an `<rtc>`
 *  and the `<rt>` in it. */
function blockEdgesOf(annotation: Box): { before: number; after: number } {
  let before = 0;
  let after = 0;
  for (let at: Box | undefined = annotation.children[0]; at;) {
    if (at.kind !== 'inline') break;
    // an inline box keeps no margins down its line, so they are read from
    // its style, a percentage of the annotation's width
    const width = annotation.contentWidth;
    before +=
      (resolveOrNull(at.style.marginTop, width) ?? 0) +
      at.borderTop +
      at.padTop;
    after +=
      (resolveOrNull(at.style.marginBottom, width) ?? 0) +
      at.borderBottom +
      at.padBottom;
    if (at.style.rubyKind !== 'ruby-text-container') break;
    at = at.children.find((child) => child.kind === 'inline');
  }
  return { before, after };
}

/**
 * Lay out a box that sizes itself — a float, an inline-block, an absolute
 * box — at its own width, where nothing outside it reaches in: or, where
 * this pass has already laid it out at that width with the same edges,
 * leave it as it was and move it back to where a layout puts it.
 *
 * Measuring a box's content lays its content out, and so a float in a
 * float was laid out twice a level — as its parent measured, and as its
 * parent was laid out at the width it measured — and a hundred of them,
 * the markup of a broken page, never finished. What a caller does to the
 * box after its layout is move it, and stretch its height, which is put
 * back; its own, and its content's, are the layout's.
 */
function layoutOwn(box: Box, ctx: LayoutContext, width: number): void {
  const laid = LAID_OWN.get(box);
  if (
    laid !== undefined &&
    laid.ctx === ctx &&
    // and nothing, a probe of its content, has laid it out since
    laid.serial === box.layoutSerial &&
    (ctx.probing === true || !laid.partial) &&
    laid.width === width &&
    // NaN where no height is a base, which `===` would never find again
    Object.is(laid.base, box.percentHeightBase) &&
    Object.is(laid.quirk, handedQuirk(box)) &&
    laid.padTop === box.padTop &&
    laid.padRight === box.padRight &&
    laid.padBottom === box.padBottom &&
    laid.padLeft === box.padLeft &&
    // and was put somewhere it can be moved back from: a right float in a
    // content measured at no width limit stands at an infinite x, and
    // moved back by it, came out at NaN
    Number.isFinite(box.x) &&
    Number.isFinite(box.y)
  ) {
    if (laid.partial) partials += 1;
    box.height = laid.height;
    moveTo(box, 0, 0);
    return;
  }
  const stands = partials;
  layoutInternals(box, ctx, width, 0, 0);
  LAID_OWN.set(box, {
    ctx,
    serial: box.layoutSerial,
    width,
    base: box.percentHeightBase,
    quirk: handedQuirk(box),
    padTop: box.padTop,
    padRight: box.padRight,
    padBottom: box.padBottom,
    padLeft: box.padLeft,
    height: box.height,
    partial: partials !== stands,
  });
}

/** Forget the layout `layoutOwn` keeps of a box for a later request in the
 *  same pass: what a caller did to it was more than move it. Columns cut
 *  an out-of-flow box into pieces after it is laid out (`cutIntoColumns`),
 *  each piece and what it holds moved to its column, and a frame of a
 *  vertical writing mode lays its positioned boxes out twice in a pass;
 *  kept, the second took the rect around the pieces for the box's own. */
export function forgetOwnLayout(box: Box): void {
  LAID_OWN.delete(box);
}

/** Every box's layout counted, for `Box.layoutSerial`. */
let layoutSerial = 0;

/** Count a box's layout that `layoutBoxAt` did not make: a MathML box's,
 *  which its parent's algorithm lays out. */
export function stampLayout(box: Box): void {
  box.layoutSerial = ++layoutSerial;
}

/** The MathML box being laid out as the block it is to CSS, for its text
 *  (`layoutFlowAt`), which `layoutBoxAt` then does not hand to MathML. */
let flowing: Box | null = null;

/**
 * Lay a MathML token out as the block it is to CSS, with its border box at
 * `x`, `y` and `width` wide: its text on a line. At no width limit it is
 * a probe's, which measures its content as `probeWhole`'s does.
 */
export function layoutFlowAt(
  box: Box,
  ctx: LayoutContext,
  width: number,
  x: number,
  y: number,
): void {
  const was = flowing;
  flowing = box;
  const { until, probing, reach } = ctx;
  const probe = !Number.isFinite(width);
  if (probe) {
    ctx.until = undefined;
    ctx.reach = undefined;
    ctx.probing = true;
    standsOff += 1;
  }
  try {
    layoutBoxAt(box, ctx, width, x, y);
  } finally {
    flowing = was;
    if (probe) {
      ctx.until = until;
      ctx.reach = reach;
      ctx.probing = probing;
      standsOff -= 1;
    }
  }
}

/** Lay a child of a MathML box out as CSS lays an atomic inline out, at its
 *  own width in `available`, with its edges resolved already: what a MathML
 *  element of another `display`, a table say, is in a formula. */
export function layoutAtomicAt(
  box: Box,
  ctx: LayoutContext,
  available: number,
): void {
  layoutAtomic(box, ctx, available);
}

/** How many boxes have been laid out, for a test to count what a layout
 *  lays out again. */
export function boxLayoutsMade(): number {
  return layoutSerial;
}

/** How many boxes have been moved, for a test to count what moving what a
 *  layout keeps walks. */
let boxMoves = 0;
export function boxesMoved(): number {
  return boxMoves;
}

/**
 * Whether a box's layout is one this pass made at `width`, with the same
 * edges and the same height to take percentages of, and nothing has laid
 * it out since (`keep`): what a table in a table in a table is asked for
 * again at every level, and at the same width each time. Its height is put
 * back, where a caller may have stretched it; where it stands is the
 * caller's to move it to.
 */
function kept(box: Box, ctx: LayoutContext, width: number): boolean {
  const laid = LAID_OWN.get(box);
  if (
    laid === undefined ||
    laid.ctx !== ctx ||
    laid.serial !== box.layoutSerial ||
    (laid.partial && ctx.probing !== true) ||
    laid.width !== width ||
    !Object.is(laid.base, box.percentHeightBase) ||
    !Object.is(laid.quirk, handedQuirk(box)) ||
    laid.padTop !== box.padTop ||
    laid.padRight !== box.padRight ||
    laid.padBottom !== box.padBottom ||
    laid.padLeft !== box.padLeft ||
    !Number.isFinite(box.x) ||
    !Number.isFinite(box.y)
  ) {
    return false;
  }
  if (laid.partial) partials += 1;
  box.height = laid.height;
  return true;
}

/** Note the layout a box was just given, at `width`, for `kept`: one left
 *  partial since `stands` (`partialsMade`) is partial. */
function keep(
  box: Box,
  ctx: LayoutContext,
  width: number,
  stands: number,
): void {
  LAID_OWN.set(box, {
    partial: partials !== stands,
    ctx,
    serial: box.layoutSerial,
    width,
    base: box.percentHeightBase,
    quirk: handedQuirk(box),
    padTop: box.padTop,
    padRight: box.padRight,
    padBottom: box.padBottom,
    padLeft: box.padLeft,
    height: box.height,
  });
}

/** What `layoutOwn` laid each box out at, and in which pass. */
const LAID_OWN = new WeakMap<
  Box,
  {
    ctx: LayoutContext;
    serial: number;
    width: number;
    base: number;
    quirk: number;
    padTop: number;
    padRight: number;
    padBottom: number;
    padLeft: number;
    height: number;
    /** Whether a block in it stood for a probe (`STOOD`), and is where an
     *  earlier layout put it: only a probe may keep it. */
    partial: boolean;
  }
>();

function layoutBlockLevel(
  box: Box,
  ctx: LayoutContext,
  outerFloats: FloatContext,
  contentLeft: number,
  y: number,
  containingWidth: number,
  /** What percentages are of: the containing block's width, where the
   *  room is narrower than it beside floats */
  percentBase = containingWidth,
): void {
  resolveEdges(box, percentBase);

  if (box.kind === 'replaced') {
    sizeReplaced(box, percentBase, containingWidth);
    // a field or a drop-down keeps its own width under `normal`, and fills
    // its line where `justify-self` says to (CSS Box Alignment 3, 6.1;
    // WPT's css-align/blocks/justify-self-widgets)
    if (
      box.style.justifySelfText === 'stretch' &&
      box.style.width === AUTO &&
      !box.style.widthKeyword &&
      box.style.marginLeft !== AUTO &&
      box.style.marginRight !== AUTO &&
      isControl(box) &&
      Number.isFinite(containingWidth)
    ) {
      const room = containingWidth - box.marginLeft - box.marginRight;
      box.width = clampWidth(
        box,
        Math.max(box.horizontalExtra, room),
        percentBase,
      );
    }
    placeBlock(box, contentLeft, y, containingWidth);
    return;
  }

  const width = blockWidth(box, containingWidth, percentBase, ctx);
  if (box.kind === 'table' && kept(box, ctx, width)) {
    // laid out at this width earlier in the pass, and not since: put where
    // a layout would put it, and moved there whole
    const laid = box.width;
    const x = box.x;
    const top = box.y;
    box.width = width;
    placeBlock(box, contentLeft, y, containingWidth);
    if (laid !== width && Number.isFinite(containingWidth)) {
      box.width = laid;
      placeBlock(box, contentLeft, y, containingWidth);
    }
    box.width = laid;
    const to = { x: box.x, y: box.y };
    box.x = x;
    box.y = top;
    moveTo(box, to.x, to.y);
    return;
  }
  box.width = width;
  placeBlock(box, contentLeft, y, containingWidth);
  const stands = partials;
  layoutInternals(box, ctx, width, box.x, box.y, outerFloats);
  // what can be seen starts here: the layout stops as far past it as it
  // was asked to (`LayoutContext.reach`)
  if (ctx.reach?.box === box) {
    ctx.until = box.y + ctx.reach.below;
    ctx.reach = undefined;
  }
  if (
    box.kind === 'table' &&
    box.width !== width &&
    Number.isFinite(containingWidth)
  ) {
    // a table shrinks to its columns once it is laid out, where it was
    // placed as wide as its room: placed again, its auto margins centre it
    // — in a room that has a width, and not in the unbounded one a
    // shrink-to-fit probe lays it out in
    const x = box.x;
    placeBlock(box, contentLeft, y, containingWidth);
    const dx = box.x - x;
    box.x = x;
    translate(box, dx, 0);
  }
  if (box.kind === 'table') keep(box, ctx, width, stands);
}

/**
 * Lay a block-level box out as a block in a containing block of a width,
 * at its own `width` or at the room its margins leave, with the offset its
 * margins give it; the caller moves it into place. What a table's caption
 * is, in the box around the table.
 */
export function layoutBlockIn(
  box: Box,
  ctx: LayoutContext,
  containingWidth: number,
): void {
  resolveEdges(box, containingWidth);
  const width = blockWidth(box, containingWidth, containingWidth, ctx);
  box.width = width;
  placeBlock(box, 0, 0, containingWidth);
  layoutInternals(box, ctx, width, box.x, 0);
}

/**
 * The width a min-content probe lays a box out at: none at all. Every line
 * breaks at every opportunity there, and the widest is the longest word —
 * which is what both text engines answer at zero; react-x11's CoreText
 * engine answers it at zero only, and at a pixel breaks inside words, so a
 * probe a pixel wide gave every table cell on macOS a min-content a
 * character or two wide.
 */
export const MIN_CONTENT_PROBE = 0;

/**
 * Lay a box out at a width and report the widest thing it drew.
 *
 * This is what a table column asks twice — once unbounded for max-content,
 * once at a hair's width for min-content — and it exists rather than the
 * caller reading `box.width` because a `width: auto` box laid out unbounded
 * *is* unbounded: it fills its containing block, and its containing block was
 * `Infinity`. The answer has to come from what the content came to, which is
 * exactly what `intrinsicWidth` walks.
 *
 * A box with a width of its own answers with it, as its contribution to
 * whatever is sizing it — unless `content` asks for what the content
 * alone came to, which is how a table cell's is taken: its `width` is
 * weighed apart, and answered with the width the probe laid it out at,
 * a cell set to 10% measured no wider than its padding.
 */
export function measureIntrinsicWidth(
  box: Box,
  ctx: LayoutContext,
  available: number,
  content = false,
  /** What its own padding and borders are a percentage of, where that is
   *  not nothing (`edgesOfContent`). */
  edges?: number,
): number {
  // not through `ctx.layoutSubtree`, which is this and one frame more on
  // the stack for every level of a document that measures what it holds
  // (`layoutTable`) — and with no stop: a probe measures all of what the
  // box holds, which a layout that stops (`until`) would leave out of a
  // probe at no width, as tall as its words
  const { until, probing, reach } = ctx;
  ctx.until = undefined;
  ctx.reach = undefined;
  ctx.probing = true;
  // and the walk of what it laid out reads the blocks that stood for it
  probesOpen += 1;
  try {
    try {
      layoutSubtree(box, ctx, available, edges, true);
    } finally {
      ctx.until = until;
      ctx.reach = reach;
      ctx.probing = probing;
    }
    const specified = box.style.width;
    if (!content && specified !== AUTO && Number.isFinite(box.width)) {
      return box.width;
    }
    // nothing is drawn in what is replaced, which is the size it was given
    if (box.kind === 'replaced') return box.width;
    return (
      intrinsicWidth(
        box,
        undefined,
        available === MIN_CONTENT_PROBE ? ctx : undefined,
        available === Infinity ? ctx : undefined,
      ) + box.horizontalExtra
    );
  } finally {
    probesOpen -= 1;
  }
}

/**
 * Lay a box and everything under it out at a width, where it stands — what
 * `LayoutContext.layoutSubtree` hands to `flex.ts` and `css-grid.ts`, and
 * what the shrink-to-fit probe and a table's cells use. A replaced box is
 * sized rather than laid out, because there is nothing inside it to lay out.
 *
 * Where it stands, and not at the origin, since its caller moves it to its
 * place after and a move walks all it holds. At the origin, what a layout
 * keeps in a box was moved there and then out again by each box around it
 * that is laid out so: a webmail page's rows and its strip of senders, in
 * some twenty flex boxes one inside another, were walked some 60 times a
 * step of a window's edge, to land where they were. Standing, a box its layout leaves where it was
 * moves nothing, and one that goes elsewhere moves once. So nothing a
 * subtree's layout reads may be a position: what is in it is read from its
 * corner, and what stops a layout (`until`) is said from it here, where it
 * is said from the origin.
 */
export function layoutSubtree(
  box: Box,
  ctx: LayoutContext,
  width: number,
  /** Its containing block's width, where `width` is the box's own. */
  containing?: number,
  /** Whether this lays it out to measure it (`measureIntrinsicWidth`). */
  measuring = false,
): void {
  const base = containing ?? width;
  resolveEdges(box, Number.isFinite(base) ? base : 0);
  if (box.kind === 'replaced') {
    sizeReplaced(box, width);
    box.x = 0;
    box.y = 0;
    return;
  }
  // Within its limits, a percentage among them of its containing block's
  // width and not of its own: a flex item `max-width: 50%` that the flex
  // layout made half its row was laid out at a quarter of it. An
  // intrinsic limit is among them, as it is in a block's flow: without it,
  // a flex or grid item `min-width: max-content` that its layout made as
  // wide as its content was laid out at a smaller `max-width`, where the
  // minimum wins (CSS Sizing 3, 3.1). Not where the box is laid out to be
  // measured, since that is what an intrinsic limit is measured from.
  //
  // A table cell laid out in its columns, which hand it its row's width,
  // is as wide as they are (CSS Tables 3, 3.10.2): its limits are theirs
  // to weigh (3.8.2), and have been. Clamped again, `td { max-width:
  // 50px }` in a column 200 wide set its text in 50 of it. Probed for
  // what it asks of them, at none, it keeps within its length limits as
  // any box does; a percentage one is of nothing and does not hold it.
  let borderBox = Infinity;
  if (Number.isFinite(width)) {
    // and a grid measured is its tracks at their narrowest, which a least
    // width of its own would stretch: they are no contribution of its own,
    // and what they come to is asked of what is around it
    // and a subgrid of its grid's columns is as wide as its area, whatever
    // limits it has of its own there (CSS Grid 2, 9; WPT's
    // subgrid-stretch)
    if ((measuring && box.style.grid) || subgridsColumns(box)) {
      borderBox = Math.max(width, box.horizontalExtra);
    } else if (box.kind !== 'table-cell') {
      borderBox = clampWidth(box, width, base, measuring ? undefined : ctx);
    } else if (containing !== undefined) borderBox = width;
    else borderBox = clampWidth(box, width, NaN);
  }
  // an unbounded probe leaves a box that goes nowhere as it was (`moveTo`),
  // and an infinite corner would be every position under it
  const x = Number.isFinite(box.x) ? box.x : 0;
  const y = Number.isFinite(box.y) ? box.y : 0;
  if (y !== 0 && ctx.until !== undefined) ctx.until += y;
  layoutInternals(box, ctx, borderBox, x, y);
  if (y !== 0 && ctx.until !== undefined) ctx.until -= y;
}

/**
 * Lay a box's inside out and give it a height. `outerFloats` is the parent's
 * float context, passed only when this box does *not* establish one of its
 * own — which is the difference between text flowing beside a float that
 * started in an earlier sibling and text that starts below it.
 *
 * A line-clamp container's clamp is carried through its formatting context
 * (`Clamp`), and a box that makes one of its own is laid out outside it.
 */
function layoutInternals(
  box: Box,
  ctx: LayoutContext,
  borderBoxWidth: number,
  x: number,
  y: number,
  outerFloats?: FloatContext,
): void {
  const outer = ctx.clamp ?? null;
  // a probe measures how wide the content is, which the clamp is no part
  // of (WPT's `line-clamp-intrinsic-size-001` to `-004`)
  const lines = ctx.probing ? null : box.style.lineClamp;
  if (
    lines === null &&
    box.style.clampContinue === 'discard' &&
    box.style.columns &&
    !ctx.probing
  ) {
    layoutDiscarded(box, ctx, borderBoxWidth, x, y, outerFloats);
    ctx.clamp = outer;
    return;
  }
  if (
    lines === null &&
    box.style.columns &&
    !ctx.probing &&
    balancesAbout(box)
  ) {
    ctx.clamp = null;
    layoutBalanced(box, ctx, borderBoxWidth, x, y, outerFloats);
    ctx.clamp = outer;
    return;
  }
  if (
    lines === null &&
    (outer === null || !establishesBFC(box) || framesClamp(outer, box))
  ) {
    layoutBox(box, ctx, borderBoxWidth, x, y, outerFloats);
    return;
  }
  if (lines === null) {
    ctx.clamp = null;
    layoutBox(box, ctx, borderBoxWidth, x, y, outerFloats);
  } else {
    layoutClamped(box, ctx, lines, borderBoxWidth, x, y, outerFloats);
  }
  ctx.clamp = outer;
}

/**
 * A line-clamp container, laid out with its clamp. `line-clamp: auto`'s
 * clamp point is after the lines its height holds, where it has a height
 * of its own (CSS Overflow 4, 5.3.1): the content is laid out whole to
 * count them, and again cut after them, where they are not all of it.
 */
function layoutClamped(
  box: Box,
  ctx: LayoutContext,
  lines: number,
  borderBoxWidth: number,
  x: number,
  y: number,
  outerFloats?: FloatContext,
): void {
  const frame = framed.any ? FRAMES.get(box) : undefined;
  // a count with `auto` beside it clamps at whichever comes first (CSS
  // Overflow 4, 5.3; WPT's `line-clamp-041`)
  const floor =
    lines !== Infinity && !box.style.maxLinesAuto
      ? Infinity
      : frame
        ? framedFloor(box)
        : autoFloor(box, y);
  if (floor === Infinity) {
    // counted against the number, or where `auto` has no height to fill,
    // against none: the boxes a clamp hid before show again
    ctx.clamp = { box, left: lines, done: false, fit: null };
    layoutBox(box, ctx, borderBoxWidth, x, y, outerFloats);
    return;
  }
  const fit: NonNullable<Clamp['fit']> = {
    floor,
    lines: 0,
    seen: 0,
    over: false,
  };
  ctx.clamp = { box, left: Infinity, done: false, fit };
  const positioned = ctx.positioned.length;
  layoutBox(box, ctx, borderBoxWidth, x, y, outerFloats);
  if (!fit.over && fit.seen <= lines) return;
  ctx.positioned.length = positioned;
  const fitted = fit.over ? clampFromFit(box, fit) : null;
  ctx.clamp =
    fitted && (fitted.after ? fit.afterLines! : fitted.left) < lines
      ? fitted
      : { box, left: lines, done: false, fit: null };
  layoutBox(box, ctx, borderBoxWidth, x, y, outerFloats);
}

/**
 * A multicol container of `continue: discard`: what does not fit in its
 * columns makes no overflow column and is discarded, the last line it keeps
 * ending in a block ellipsis where `block-ellipsis` asks for one (CSS
 * Overflow 4, 5.2; WPT's line-clamp/discard/discard-multicol-001). Its
 * content is laid out down one strip a column wide, so it is clamped as an
 * `auto` clamp is, at a floor as many column heights down the strip as it
 * has columns. One with no height of its own has no floor, and is laid out
 * as any.
 */
function layoutDiscarded(
  box: Box,
  ctx: LayoutContext,
  borderBoxWidth: number,
  x: number,
  y: number,
  outerFloats?: FloatContext,
): void {
  const end = autoFloor(box, y);
  const columns = columnsOf(box, borderBoxWidth - box.horizontalExtra);
  ctx.clamp = null;
  if (end === Infinity || !columns || columns.count < 1) {
    layoutBox(box, ctx, borderBoxWidth, x, y, outerFloats);
    return;
  }
  const top = y + box.borderTop + box.padTop;
  const fit: NonNullable<Clamp['fit']> = {
    floor: top + (end - top) * columns.count,
    strip: true,
    lines: 0,
    seen: 0,
    over: false,
  };
  ctx.clamp = { box, left: Infinity, done: false, fit };
  const positioned = ctx.positioned.length;
  layoutBox(box, ctx, borderBoxWidth, x, y, outerFloats);
  if (!fit.over) return;
  ctx.positioned.length = positioned;
  ctx.clamp = clampFromFit(box, fit);
  layoutBox(box, ctx, borderBoxWidth, x, y, outerFloats);
}

/** Whether a multicol container is balanced about one in its flow, whose
 *  rows its columns cut: at the outermost of a few nested ones, or each
 *  height tried of one would try every height of the one inside. */
function balancesAbout(box: Box): boolean {
  return (
    columnsTried.current === null &&
    box.kind === 'block' &&
    box.style.columnFill !== 'auto' &&
    box.style.columnHeight === null &&
    columnsAround.current === null &&
    holdsMulticol(box) &&
    spannedRows(box) === null
  );
}

/** The most heights a multicol container's columns are tried at. */
const MOST_TRIED = 64;

/**
 * A multicol container balanced about another in its flow: laid out once to
 * say how tall its content is, and then with its columns as tall as a share
 * of that, and as much taller as lets the next thing in, until they hold it
 * all (`columnsTried`).
 */
function layoutBalanced(
  box: Box,
  ctx: LayoutContext,
  borderBoxWidth: number,
  x: number,
  y: number,
  outerFloats?: FloatContext,
): void {
  const tried = {
    box,
    height: NaN,
    fits: true,
    next: NaN,
    short: Infinity,
    over: false,
  };
  // what it holds is laid out again at each height, and none of it kept from
  // the one before (`inMulticol`), though it is the first of the process
  columned.any = true;
  const positioned = ctx.positioned.length;
  const decided = stripReach.decided.length;
  columnsTried.current = tried;
  try {
    for (let pass = 0; pass < MOST_TRIED; pass += 1) {
      ctx.positioned.length = positioned;
      stripReach.decided.length = decided;
      tried.fits = true;
      tried.short = Infinity;
      tried.over = false;
      layoutBox(box, ctx, borderBoxWidth, x, y, outerFloats);
      if (tried.fits || !(tried.next >= 1)) break;
      if (tried.next <= tried.height) break;
      tried.height = tried.next;
    }
  } finally {
    columnsTried.current = null;
  }
}

/** Whether a box is the frame of a line-clamp container in a vertical
 *  writing mode (`makeFrame`): what the container holds, turned, which
 *  its clamp counts the lines of, where any other formatting context of
 *  its own is laid out outside the clamp around it. */
function framesClamp(clamp: Clamp, box: Box): boolean {
  return framed.any && FRAMES.get(clamp.box) === box;
}

/** Where an `auto` clamp's lines have to end by in the frame of a
 *  container in a vertical writing mode: its block size is its width, and
 *  the frame is laid out from 0, its lines down what is across the page. */
function framedFloor(box: Box): number {
  const set = resolveOrNull(box.style.width, NaN);
  const outer =
    set === null
      ? Infinity
      : box.style.boxSizing === 'border-box'
        ? Math.max(set, box.setExtraX)
        : set + box.setExtraX;
  const width = clampWidth(box, outer, NaN);
  return Number.isFinite(width) ? width - box.horizontalExtra : Infinity;
}

/** The clamp an `auto` clamp's count comes to, which its content is laid
 *  out again under: after the lines that fit, or after the box of a
 *  formatting context of its own that fits after them. */
function clampFromFit(box: Box, fit: NonNullable<Clamp['fit']>): Clamp {
  return fit.after && fit.afterLines! >= fit.lines
    ? { box, left: Infinity, done: false, fit: null, after: fit.after }
    : { box, left: fit.lines, done: fit.lines === 0, fit: null };
}

/** Where an `auto` clamp's lines have to end by, in document coordinates:
 *  the content bottom of a box as tall as its `height`, or `max-height`,
 *  lets it be — Infinity where neither is set. */
function autoFloor(box: Box, y: number): number {
  const set = resolveOrNull(box.style.height, box.percentHeightBase);
  const outer =
    set === null
      ? Infinity
      : box.style.boxSizing === 'border-box'
        ? Math.max(set, box.setExtraY)
        : set + box.setExtraY;
  const height = clampHeight(box, outer);
  return Number.isFinite(height)
    ? y + height - box.padBottom - box.borderBottom
    : Infinity;
}

function layoutBox(
  box: Box,
  ctx: LayoutContext,
  borderBoxWidth: number,
  x: number,
  y: number,
  outerFloats?: FloatContext,
): void {
  const until = ctx.until;
  if (until === undefined || ctx.probing || !isScroller(box)) {
    layoutBoxAt(box, ctx, borderBoxWidth, x, y, outerFloats);
    return;
  }
  // What a scroll container holds is where it is scrolled to, not where
  // the document's viewport is: it stops a viewport past what its
  // scrollport shows, or past where the document stops if that is sooner,
  // scrolled — the coordinates its content is laid out in are no scroll's
  ctx.until = scrollerUntil(box, ctx, until, y);
  try {
    layoutBoxAt(box, ctx, borderBoxWidth, x, y, outerFloats);
  } finally {
    ctx.until = until;
  }
}

/**
 * Where a layout that stops at `until` stops inside a scroll container laid
 * out at `y`: as far below what its scrollport shows as the document's
 * layout stops below what the viewport shows, where its height bounds the
 * scrollport, and where the document's stops otherwise — each moved down
 * by how far the container is scrolled. Wikipedia's menus, RFC 9110's
 * contents and every docs site's sidebar are scroll containers a window
 * tall, and were laid out whole at every step of a drag.
 */
function scrollerUntil(
  box: Box,
  ctx: LayoutContext,
  until: number,
  y: number,
): number {
  const scrolled = ctx.scrollTopOf?.(box) ?? 0;
  const own = percentBaseInside(box);
  const client = Number.isFinite(own)
    ? own
    : clampHeight(box, Infinity) - box.verticalExtra;
  const shows = y + box.borderTop + box.padTop + client;
  return scrolled + Math.min(until, shows + ctx.viewportHeight);
}

/** A fieldset's rendered legend this layout places (`placeLegend`): one in
 *  a block container across the page. In a multicol fieldset it is in the
 *  border and in none of the columns, as Blink sets it in the fieldset and
 *  its columns in the box inside (WPT's css-multicol/multicol-span-all-
 *  fieldset-*). */
function legendToPlace(box: Box): Box | null {
  const style = box.style;
  const legend =
    (box.kind === 'block' || box.kind === 'flex') &&
    // laid out horizontally: in the page's writing mode, or in a vertical
    // flow's frame (`layout/writing.ts`), whose top is a `vertical-rl`
    // fieldset's block start and its bottom a `vertical-lr` one's
    // (`legendFlipped`)
    (style.writingMode === 'horizontal-tb' || (framed.any && inFrame(box)))
      ? renderedLegend(box)
      : null;
  // one whose legend a layout placed before, and none now: its border is
  // its own again, which `resolveEdges` gave the room
  if (!legend && legendsPlaced.any) {
    const was = LEGEND_PLACE.get(box);
    if (was && LEGEND_PLACE.delete(box)) {
      if (was.flipped) box.borderBottom = usedBorderBottom(style);
      else box.borderTop = usedBorderTop(style);
    }
  }
  return legend;
}

/** Whether a fieldset's legend goes in its frame's bottom border: one that
 *  runs left to right, whose frame is put back across after it is laid
 *  out (`LegendPlace.flipped`). */
function legendFlipped(box: Box): boolean {
  const mode = box.style.writingMode;
  return (
    (mode === 'vertical-lr' || mode === 'sideways-lr') &&
    framed.any &&
    inFrame(box)
  );
}

/** A box's block-end border as its style gives it, in its frame. */
function usedBorderBottom(style: ComputedStyle): number {
  return style.borderBottomStyle === 'none' ||
    style.borderBottomStyle === 'hidden'
    ? 0
    : style.borderBottomWidth;
}

/** A box's block-start border as its style gives it. */
function usedBorderTop(style: ComputedStyle): number {
  return style.borderTopStyle === 'none' || style.borderTopStyle === 'hidden'
    ? 0
    : style.borderTopWidth;
}

/**
 * Lay a fieldset's rendered legend out and place it in the room the
 * fieldset's block-start border takes (HTML 15.3.13): as wide as it needs
 * across the fieldset's content box, placed there as a block is by its
 * margins and `justify-self`, and down the page with its border box
 * centred over the border, or at the top less its margin where it is
 * taller. The room is the border's width or the legend's margin box,
 * whichever reaches further, and the fieldset's content is laid out from
 * there: the box's `borderTop` is that room until its next layout, which
 * `resolveEdges` keeps for a layout kept from this one. The legend is laid
 * out apart from its flow, which passes over it (`layoutChildren`), and
 * what else the fieldset holds takes a percentage height of what is left
 * of the fieldset's height past the legend.
 */
function placeLegend(
  box: Box,
  legend: Box,
  ctx: LayoutContext,
  contentWidth: number,
): LegendPlace {
  const flipped = legendFlipped(box);
  const border = flipped
    ? usedBorderBottom(box.style)
    : usedBorderTop(box.style);
  legendsPlaced.any = true;
  RENDERED_LEGENDS.add(legend);
  resolveEdges(legend, contentWidth);
  if (legend.kind === 'replaced') sizeReplaced(legend, contentWidth);
  else layoutOwn(legend, ctx, shrinkToFitWidth(legend, ctx, contentWidth));
  const free =
    contentWidth - legend.width - legend.marginLeft - legend.marginRight;
  const rtl = box.style.direction === 'rtl';
  const autoLeft = legend.style.marginLeft === AUTO;
  const autoRight = legend.style.marginRight === AUTO;
  const along =
    autoLeft && autoRight
      ? 0.5
      : autoLeft
        ? 1
        : autoRight
          ? 0
          : (blockJustify(legend) ?? (rtl ? 1 : 0));
  const x =
    box.contentX +
    legend.marginLeft +
    (free > 0 ? free * along : rtl ? free : 0);
  let offset = legend.marginTop;
  if (border > legend.height) offset += (border - legend.height) / 2;
  moveTo(legend, x, box.y + offset);
  const room = Math.max(border, offset + legend.height + legend.marginBottom);
  const shift =
    legend.height > border ? offset + (legend.height - border) / 2 : 0;
  if (flipped) box.borderBottom = room;
  else box.borderTop = room;
  const place: LegendPlace = { legend, border, room, shift, flipped };
  LEGEND_PLACE.set(box, place);
  // what else it holds takes a percentage of what the legend leaves
  const spill = room - border;
  const base = legend.percentHeightBase;
  if (spill > 0 && Number.isFinite(base)) {
    const left = Math.max(0, base - spill);
    for (const child of box.children) {
      if (child === legend) continue;
      child.percentHeightBase = left;
      if (child.kind === 'inline') handPercentBase(child, left);
    }
  }
  return place;
}

function layoutBoxAt(
  box: Box,
  ctx: LayoutContext,
  borderBoxWidth: number,
  x: number,
  y: number,
  outerFloats?: FloatContext,
): void {
  box.layoutSerial = ++layoutSerial;
  // laid out after all, and what it holds with it
  if (ctx.reused?.size) ctx.reused.delete(box);
  box.x = x;
  box.y = y;
  box.width = borderBoxWidth;
  const contentWidth = box.contentWidth;
  // a fieldset's rendered legend, placed in the room its block-start
  // border takes (`placeLegend`): that border is its own width until then
  const legend = legendToPlace(box);
  if (legend) {
    box.borderTop = usedBorderTop(box.style);
    box.borderBottom = usedBorderBottom(box.style);
  }
  givePercentBase(box, percentBaseInside(box));

  // a formula's root, or a MathML table's cell, laid out by MathML's
  // algorithm for it (`layout/math.ts`); a token's text is a block's
  // line, which that lays out as one (`layoutFlowAt`)
  if (mathml.any && box !== flowing) {
    const role = MATH_ROLES.get(box);
    if (role !== undefined) {
      layoutMathAt(box, ctx, role, contentWidth);
      return;
    }
  }
  if (box.kind === 'flex') {
    // a flex or grid fieldset's legend, above the items the rest make
    if (legend) placeLegend(box, legend, ctx, contentWidth);
    if (heldByItsContent(box)) {
      layoutFlexHeld(box, ctx, contentWidth);
      return;
    }
    const height = layoutFlex(box, ctx, contentWidth);
    finishHeight(box, emptyHostLine(box, height, ctx.fonts));
    return;
  }
  if (box.kind === 'table') {
    const height = layoutTable(box, ctx, contentWidth);
    finishHeight(box, height);
    finishCaptions(box);
    return;
  }
  // the root of a flow in a vertical writing mode, which holds its frame
  if (framed.any) {
    const frame = FRAMES.get(box);
    if (frame) {
      layoutFramed(box, frame, ctx);
      return;
    }
  }

  const place = legend ? placeLegend(box, legend, ctx, contentWidth) : null;

  // A multicol container's content is laid out as one column, all of it,
  // and then set in the columns there are (`layoutColumns`)
  const columns = columnsOf(box, contentWidth);
  // the rows of columns the last layout set its content in, which this
  // one sets again (`layoutColumns`)
  if (box.style.columns) {
    COLUMN_BOXES.delete(box);
    noteItemRows(box, null);
  }
  const flowWidth = columns ? columns.width : contentWidth;
  const ownFloats = establishesBFC(box) || !outerFloats;
  const floats = ownFloats
    ? new FloatContext(box.contentX, box.contentX + flowWidth)
    : outerFloats;
  // the line a pass before gave a marker, which this one may not
  if (box.marker) box.lines = null;
  // the floats there are before what the item holds is laid out: a marker
  // with no line of the item's to stand before goes past those alone
  const floatsBefore = floats?.count ?? 0;
  if (box.marker && ctx.fonts) {
    const room = markerRoom(box, box.marker, ctx.fonts);
    if (room) MARKER_ROOM.set(box, room);
    else MARKER_ROOM.delete(box);
    if (box.style.listStylePosition === 'inside') MARKER_ASCENT.delete(box);
    else MARKER_ASCENT.set(box, markerAscent(box, box.marker, ctx.fonts));
  }
  // a column wide while its content is laid out, for what reads the box
  // it is in rather than the width it is handed
  // and about a box that spans them, in rows of columns (`layoutRows`):
  // one column as much as more, a spanner the end of a set of columns that
  // holds the floats before it (WPT's css-multicol/multicol-span-float-002)
  const spanned = columns ? spannedRows(box) : null;
  const rows =
    columns && spanned
      ? layoutRows(box, ctx, columns, contentWidth, borderBoxWidth, spanned)
      : null;
  if (columns) box.width = columns.width + box.horizontalExtra;
  // a multicol container in these columns cuts its rows where they end, so
  // it is told how tall they are, where that is known (`columnsAround`)
  const around = columnsAround.current;
  if (columns && rows === null) {
    columnsAround.current = columnsHeightOf(box);
  }
  let flow: { height: number; hanging: MarginStrut };
  try {
    flow =
      rows === null
        ? layoutChildren(box, ctx, floats, box.contentY, flowWidth)
        : { height: rows, hanging: NO_MARGIN };
  } finally {
    columnsAround.current = around;
  }
  box.width = borderBoxWidth;
  // A list item with a marker and no line holds one, the marker's, a line
  // of its own face tall: an empty `<li>` is a line tall in a browser, and
  // an inline-block around one sits on its marker's baseline.
  let height = flow.height;
  // an outside marker is moved by the floats placed before what the item
  // holds, and not by one of its own content's (WPT's css-lists/outside-
  // marker-with-float-in-content)
  const markerFloats = floatsBefore;
  if (box.marker && ctx.fonts && !markerHasLine(box)) {
    const own = strutOf(ctx.fonts, box.style);
    // as tall as the marker on it, as a first line with text is
    const room = MARKER_ROOM.get(box);
    const strut = room
      ? {
          ascent: Math.max(own.ascent, room.ascent),
          descent: Math.max(own.descent, room.descent),
        }
      : own;
    const line = strut.ascent + strut.descent;
    box.lines = [
      {
        x: box.contentX,
        y: box.contentY,
        width: 0,
        height: line,
        baseline: strut.ascent,
        texts: [],
        textStart: box.subtreeTextStart,
        textEnd: box.subtreeTextStart,
        atomics: [],
      },
    ];
    height = Math.max(height, line);
  }
  // its first and last lines trimmed to their text (CSS Inline 3, 5.1), a
  // multicol container's as its columns are filled (`trimmedColumns`), but
  // for one a spanner breaks into rows: its first line and its last, on a
  // spanner or in a column (WPT's text-box-trim-multicol-013)
  let trimmed = 0;
  if (box.style.textBoxTrim !== 'none' && (!columns || rows !== null)) {
    if (ctx.fonts) {
      const whole = height;
      height = trimTextBox(box, height, ctx.fonts);
      trimmed = whole - height;
    }
  }
  // A box that establishes a formatting context contains its own floats, so
  // it has to be at least as tall as they are. One that does not, does not —
  // that is the classic "collapsed parent" every author has met.
  // A line-clamp container clips its floats at its content box's foot
  // rather than holding them, whether or not a clamp point fell in it (CSS
  // Overflow 4, 5.3.1; WPT's line-clamp-with-floats-011, -016 and -017).
  const clamped = box.style.lineClamp !== null;
  if (clamped) CLAMP_CUT.add(box);
  else CLAMP_CUT.delete(box);
  // where a trim moved the lines, what floats among them moved with them
  const foot = trimmed && ownFloats ? floatsFoot(box) : floats.bottom;
  const withFloats =
    ownFloats && !clamped
      ? Math.max(height, foot === -Infinity ? 0 : foot - box.contentY)
      : height;
  if (rows !== null) finishHeight(box, rows - trimmed);
  else if (columns) {
    finishHeight(
      box,
      layoutColumns(
        box,
        columns,
        withFloats,
        // columns are a pixel tall at least, as Blink makes them, whatever
        // the container's height (WPT's css-multicol/multicol-zero-height-001)
        Math.max(1, columnLimit(box)),
        box.contentY,
        false,
        undefined,
        ctx.fonts,
      ),
    );
  } else if (place) {
    // As tall as the legend's room and what it holds, where its height is
    // its content's; one of its own is its border's and what it holds,
    // the legend's room past its border taken from it, and no less than
    // the room (HTML 15.3.13). Under size containment the legend counts
    // for nothing, as what else the fieldset holds does, and there is no
    // such least: as Chromium lays one out (WPT's contain-size-fieldset-002
    // and -003), where since the legend went in the border (#2698) a
    // contained fieldset was as tall as its legend
    if (place.flipped) {
      box.borderBottom = place.border;
      finishHeight(box, withFloats + place.room - place.border);
      box.borderBottom = place.room;
    } else {
      box.borderTop = place.border;
      finishHeight(box, withFloats + place.room - place.border);
      box.borderTop = place.room;
    }
    if (!contained(box, CONTAIN_SIZE)) {
      box.height = Math.max(box.height, box.verticalExtra);
    }
  } else {
    if (box.style.columns) forgetColumns(box);
    const past =
      annotated.any && ctx.fonts && clearingBreak(box)
        ? pastBreak(box, ctx.fonts)
        : 0;
    finishHeight(
      box,
      Math.max(past, emptyHostLine(box, withFloats, ctx.fonts)),
    );
  }
  // The margin that escaped through this box's bottom edge becomes part of
  // its own: the parent's flow loop reads `child.marginBottom` for the next
  // sibling's collapse, which is exactly where an escaped margin goes.
  // Kept as a strut too, for the next sibling's margins to collapse with
  // all of the ones it came to rather than with their sum.
  // Not out of a quirks-mode body stretched past what it holds, whose last
  // margin is then inside it (`quirkFill`).
  const past =
    quirkHeights.any &&
    box.height > withFloats + box.verticalExtra + 0.01 &&
    quirkFill(box) !== null;
  if (!past && (flow.hanging.pos || flow.hanging.neg)) {
    const bottom = join(flow.hanging, box.marginBottom);
    box.bottomStrut = bottom;
    box.marginBottom = marginOf(bottom);
  } else box.bottomStrut = null;
  if (box.marker) layoutMarker(box, box.marker, ctx, floats, markerFloats);
  if (isButtonBlock(box) || contentAlignment(box)) {
    BUTTON_CONTENT.set(box, { height: withFloats, down: 0 });
    centreButton(box);
  }
}

/**
 * How a block container's `align-content` sets its content down it (CSS
 * Box Alignment 3, 5.1): a fraction of the room its height leaves, and
 * whether it may go past the start where the content overflows — or null
 * for `normal`, which leaves it at the top in the flow it shares with its
 * parent. Any other value makes the container an independent formatting
 * context (`establishesBFC`), its margins held in. `space-between` and
 * `stretch` fall back to the start and `space-around` and `space-evenly`
 * to a safe centre, one box of content being one thing to distribute. Not
 * a flex box's or a grid's, which align their lines and tracks, nor a
 * table's, nor an orthogonal flow's root or its frame, which the root
 * places (`alignedAcross`).
 */
export function contentAlignment(
  box: Box,
): { along: number; unsafe: boolean } | null {
  const text = box.style.alignContentText;
  if (text === 'normal' || !text) return null;
  // a caption is a block container too; a cell is the table's to align
  // (`cellAlign`)
  if (
    (box.kind !== 'block' && box.kind !== 'table-caption') ||
    box.style.grid
  ) {
    return null;
  }
  if (framed.any && (FRAMES.has(box) || FRAME_ROOTS.has(box))) return null;
  return alignmentOf(text);
}

/** An `align-content`'s words, as `contentAlignment` answers them. */
function alignmentOf(text: string): { along: number; unsafe: boolean } {
  const unsafe = text.startsWith('unsafe ');
  const word = text.replace(/^(?:safe|unsafe) /, '');
  const along =
    word === 'center' || word === 'space-around' || word === 'space-evenly'
      ? 0.5
      : word === 'end' || word === 'flex-end' || word === 'last baseline'
        ? 1
        : 0;
  return { along, unsafe };
}

/** How far across its root, from its block start, an orthogonal flow's
 *  `align-content` sets its frame (`contentAlignment`, turned). */
function alignedAcross(box: Box, frame: Box, room: number): number {
  const text = box.style.alignContentText;
  if (text === 'normal' || !text || frame.kind !== 'block') return 0;
  if (box.style.grid || isButtonBlock(box)) return 0;
  const { along, unsafe } = alignmentOf(text);
  const left = (room - frame.height) * along;
  return Number.isFinite(left) ? (unsafe ? left : Math.max(0, left)) : 0;
}

/**
 * The root of an orthogonal flow (CSS Writing Modes 4, 7.3), laid out by its
 * parent in the page's axes and holding its frame, which is laid out in the
 * flow's: across the frame is down the page (`layout/writing.ts`).
 *
 * The frame is as wide as the root's height where the root has one of its
 * own, and else as wide as its content asks within the room there is down
 * the page — its containing block's height where that is definite, and the
 * viewport's where it is not (7.3.1), less the root's own margins, borders
 * and padding down it: fit-content, its max-content where that fits and no
 * narrower than its min-content. The root is as tall as that, and as wide
 * as its parent's layout made it, which asks it for what the frame came to
 * down its own block axis — a probe through `intrinsicWidth`, and a block's
 * flow, where `auto` would fill the line, through `framedWidth`, which lays
 * the frame out for it here; the frame's corner goes where
 * the turn puts the flow's start, the right of the root's content box for
 * the modes turned clockwise and its bottom left for `sideways-lr`.
 *
 * The frame is laid out whole: what a layout that stops would stop at is a
 * height down the page, and the frame's heights are across it.
 */
function layoutFramed(box: Box, frame: Box, ctx: LayoutContext): void {
  const mode = frameTurn(frame);
  const inline = limitedByFrame(
    box,
    frame,
    ctx,
    frameInlineSize(box, frame, ctx),
  );
  const across = box.contentWidth;
  // laid out already, at this inline size, for its root's width to be
  // found from (`framedWidth`), and by nothing since
  const sized = SIZED_FROM.get(frame);
  SIZED_FROM.delete(frame);
  // a table's frame fills a root its flex box or grid sized, as a table
  // that is an item does (`STRETCHED_ACROSS`, `FLEXED_HEIGHT`)
  const filled = frame.kind === 'table' && fillsItsRoot(box, frame, across);
  if (filled) layFilling(box, frame, ctx, inline, across);
  else if (
    sized === undefined ||
    sized.serial !== frame.layoutSerial ||
    sized.inline !== inline
  ) {
    layFrame(frame, ctx, inline, across);
  } else {
    // as it was laid out, where the root has handed its own height on
    frame.percentHeightBase = NaN;
  }
  // what it holds counts for nothing under size containment, down its
  // block as along its lines (`finishHeight`)
  const block = contained(box, CONTAIN_SIZE)
    ? (intrinsicContained(box, 'width') ?? 0)
    : frame.height;
  // an orthogonal flow is as wide as its block size, at its least and its
  // most alike (7.3.2): what its parent sizes it from
  box.intrinsicMinContent = block + box.horizontalExtra;
  finishHeight(box, inline);
  let room = Number.isFinite(across) ? across : block;
  if (filled && box.outOfFlow) {
    // and a table's is no smaller than what is in it either way, whatever
    // its insets leave
    box.height = Math.max(box.height, frame.width + box.verticalExtra);
    if (frame.height > room) {
      room = frame.height;
      box.width = room + box.horizontalExtra;
    }
  }
  if (turnsUp(mode)) {
    // where the root ends, to the fraction: what the frame holds is snapped
    // where the page would snap it as it is drawn (`paintTurned`), and a
    // corner moved to a whole pixel set its lines at another fraction from
    // the same lines on the page
    moveTo(frame, box.contentX, box.contentY + box.contentHeight);
  } else moveTo(frame, box.contentX + room, box.contentY);
  if (reflects(mode)) {
    putFrameAcross(frame, room);
  } else if (mode === 'vertical-rl' || mode === 'sideways-rl') {
    // what in it runs left to right is put back across within itself
    putFrameAcross(frame, room, false);
  }
  const aligned = alignedAcross(box, frame, room);
  if (aligned) {
    translate(
      frame,
      mode === 'vertical-rl' || mode === 'sideways-rl' ? -aligned : aligned,
      0,
    );
  }
  // top-layer siblings left on the root outside the frame (`makeFrame`):
  // a `::view-transition` is against the viewport in the page's axes
  for (const child of box.children) {
    if (child === frame || (!child.outOfFlow && !child.topLayer)) continue;
    placeStatic(child, box, box.contentX, box.contentWidth, box.contentY);
    ctx.positioned.push({
      box: child,
      containing: containingBlockFor(child) ?? box,
    });
  }
}

/**
 * Whether a vertical table's frame is laid out to fill its root: the root
 * is the item of a flex box or a grid in the table's place (`makeFrame`),
 * so what the container made of it is the table's size, as it is a
 * horizontal table's, or is positioned and stretched between two insets
 * (`positionedIn`). Not while its root's width is still being found.
 */
function fillsItsRoot(box: Box, frame: Box, across: number): boolean {
  if (box.outOfFlow) {
    return (
      FLEXED_HEIGHT.has(box) ||
      (STRETCHED_ACROSS.has(box) && Number.isFinite(across))
    );
  }
  const parent = box.parent;
  if (!parent || parent.kind !== 'flex' || box.outOfFlow) return false;
  return Number.isFinite(across) || frameGiven(box) !== null;
}

/**
 * `layFrame` for a table that fills its root (`fillsItsRoot`). Across the
 * frame it is as wide as the height its root was given, where its `auto`
 * width would shrink to its columns (`STRETCHED_ACROSS`). Down the frame
 * it is as tall as its root's width, which its rows share: where it has no
 * height of its own there, and along a row of a flex box, whose items are
 * the size their line flexed them to whatever their own (CSS Flexbox 1,
 * 9.7).
 */
function layFilling(
  box: Box,
  frame: Box,
  ctx: LayoutContext,
  inline: number,
  across: number,
): void {
  const parent = box.parent!;
  const style = frame.style;
  const placed = box.outOfFlow;
  const alongRow =
    !parent.style.grid && parent.style.flexDirection.startsWith('row');
  const tall =
    Number.isFinite(across) &&
    (placed
      ? STRETCHED_ACROSS.has(box)
      : alongRow || (style.height === AUTO && !style.heightKeyword));
  const wide = placed ? FLEXED_HEIGHT.has(box) : frameGiven(box) !== null;
  resolveEdges(frame, inline);
  if (wide) STRETCHED_ACROSS.add(frame);
  if (tall) FLEXED_HEIGHT.set(frame, Math.max(0, across - frame.verticalExtra));
  try {
    layFrame(frame, ctx, inline, across);
  } finally {
    STRETCHED_ACROSS.delete(frame);
    FLEXED_HEIGHT.delete(frame);
  }
  // with no rows to share it out among, the table's box is that tall
  // itself, as a flex box or a grid makes the box of one that is its item
  if (tall && frame.height < across) frame.height = across;
}

/** Lay a frame out at its corner at an inline size, a percentage height in
 *  it of `across`, its root's content width, and whole (`layoutFramed`). */
function layFrame(
  frame: Box,
  ctx: LayoutContext,
  inline: number,
  across: number,
): void {
  const { until, reach, keep } = ctx;
  ctx.until = undefined;
  ctx.reach = undefined;
  ctx.keep = undefined;
  try {
    resolveEdges(frame, inline);
    frame.percentHeightBase = Number.isFinite(across) ? across : NaN;
    layoutInternals(frame, ctx, inline, 0, 0);
  } finally {
    ctx.until = until;
    ctx.reach = reach;
    ctx.keep = keep;
  }
}

/**
 * The border-box width of an orthogonal flow's root whose `width` is
 * `auto`, in a block's flow: its frame's block size and its own edges. Its
 * width is its block size, which comes to what it holds where it has none
 * of its own, as a block's height does (CSS Writing Modes 4, 7.3.2) — and
 * not the room its margins leave, which is the page's inline size and runs
 * across it. Stretched so, `<div style="writing-mode:vertical-lr">` around
 * a line of text was as wide as the line it stood on, where all three
 * engines make it as wide as its own line.
 *
 * The frame is laid out here, at the inline size `layoutFramed` lays it out
 * at, and is not laid out again there (`SIZED_FROM`): its layout reads no
 * width of the root's but a percentage of it, which is of nothing while the
 * width is what it comes to.
 */
function framedWidth(box: Box, frame: Box, ctx: LayoutContext): number {
  const inline = frameInlineSize(box, frame, ctx);
  // as the root lays it out, a formatting context of its own, which a
  // clamp around it does not reach (`layoutInternals`)
  const outer = ctx.clamp;
  const queued = ctx.positioned.length;
  ctx.clamp = null;
  try {
    // and its own clamp, which the frame's block size, the root's width,
    // is cut to (`layoutClamped`)
    const lines = box.style.lineClamp;
    const floor = lines === Infinity ? framedFloor(box) : Infinity;
    if (floor === Infinity) {
      if (lines !== null) {
        ctx.clamp = { box, left: lines, done: false, fit: null };
      }
      layFrame(frame, ctx, inline, NaN);
    } else {
      const fit: NonNullable<Clamp['fit']> = {
        floor,
        lines: 0,
        seen: 0,
        over: false,
      };
      ctx.clamp = { box, left: Infinity, done: false, fit };
      layFrame(frame, ctx, inline, NaN);
      if (fit.over) {
        ctx.clamp = clampFromFit(box, fit);
        layFrame(frame, ctx, inline, NaN);
      }
    }
  } finally {
    ctx.clamp = outer;
  }
  // a clamp of its own is a layout of its own, which the frame is laid out
  // again in, and what this one queued is queued again there
  if (box.style.lineClamp === null) {
    SIZED_FROM.set(frame, { serial: frame.layoutSerial, inline });
  } else ctx.positioned.length = queued;
  // as though it held nothing, under size containment: the width its
  // `contain-intrinsic-width` gives it, which is its block size here
  if (contained(box, CONTAIN_SIZE)) {
    return (intrinsicContained(box, 'width') ?? 0) + box.horizontalExtra;
  }
  const block = Number.isFinite(frame.height) ? frame.height : 0;
  return block + box.horizontalExtra;
}

/**
 * Whether a box is the root element of a document whose principal writing
 * mode runs its blocks right to left, `vertical-rl` or `sideways-rl`, its
 * own or the `<body>`'s it takes (`principalStyleOf`): the initial
 * containing block's block axis starts at its right, so the root is placed
 * against the viewport's right, and its width, its block size, is what it
 * holds where it is `auto` (CSS Writing Modes 4, 8; CSS 2.1 10.3.3), as
 * all three engines lay it out. A root that runs left to right still fills
 * the line (`principal`), whose start is the viewport's.
 */
function rootFromRight(box: Box): boolean {
  const el = box.el;
  if (el === null || !framed.any) return false;
  const mode = box.style.writingMode;
  if (mode !== 'vertical-rl' && mode !== 'sideways-rl') return false;
  return (
    isRootElement(el) && (box.parent === null || box.parent.parent === null)
  );
}

/**
 * Whether an orthogonal flow's root is the root element or its `<body>`,
 * whose writing mode is the document's principal one, which a browser hands
 * to the initial containing block and lays the root element out in (CSS
 * Writing Modes 4, 8): no orthogonal flow there, and its lines start at the
 * viewport's start, the right of it for `vertical-rl`, where all three
 * engines start them. No principal writing mode is handed on here, so the
 * box fills the line as before, and its lines start there too.
 */
function principal(box: Box): boolean {
  const el = box.el;
  if (el === null) return false;
  if (isRootElement(el)) return true;
  if (tagOf(el) !== 'body') return false;
  // in the root element's box, or in the tree's root standing in for the
  // `<html>` a document that wrote none implies — and with no containment
  // on either, which keeps the body's writing mode to the body, as it
  // keeps its `overflow` (CSS Containment 2, 3; `propagateOverflow`)
  const up = box.parent;
  if (!up || (up.el ? !isRootElement(up.el) : up.parent !== null)) {
    return false;
  }
  return !box.style.contain && !up.style.contain;
}

/** A frame `framedWidth` laid out for its root's width, the layout it was
 *  and the inline size it was at, until `layoutFramed` takes it. */
const SIZED_FROM = new WeakMap<Box, { serial: number; inline: number }>();

/** The height of a root's content box where it has one before its frame
 *  is laid out, which the frame is then as wide as: null where it is what
 *  the frame comes to. */
function frameGiven(box: Box): number | null {
  const own = percentBaseInside(box);
  if (Number.isFinite(own)) return own;
  // a height a grid's sized rows, or a flex row of a height, stretch it
  // down, which is as good as one of its own (CSS Sizing 4, 5.1): a row
  // `fit-content()` sized from its narrowest is what it wraps to fit
  if (box.style.height === AUTO && box.parent && !box.outOfFlow) {
    const given = heightGiven(box);
    if (given !== null && Number.isFinite(given)) {
      return Math.max(0, given - box.verticalExtra);
    }
  }
  return null;
}

/**
 * A frame's inline size within its root's `min-height` and `max-height`
 * where either is a size of its content (`limitedByContent`): its content
 * down the page is what the frame holds along its lines, at its narrowest
 * for `min-content` and at its widest for the rest, which `clampHeight`
 * has no way to know (WPT's fieldset min-inline-size: a fieldset's UA
 * `min-inline-size: min-content` is a `min-height` in a vertical one, and
 * a vertical fieldset `height: 0` came out 0 tall).
 */
function limitedByFrame(
  box: Box,
  frame: Box,
  ctx: LayoutContext,
  inline: number,
): number {
  const style = box.style;
  if (!limitedByContent(style)) return inline;
  const of = (keyword: ContentSize): number => {
    if (keyword === 'min-content') {
      if (frame.intrinsicMinContent < 0) {
        frame.intrinsicMinContent = measureIntrinsicWidth(
          frame,
          ctx,
          MIN_CONTENT_PROBE,
        );
      }
      return frame.intrinsicMinContent;
    }
    if (frame.intrinsicMaxContent < 0) {
      frame.intrinsicMaxContent = measureIntrinsicWidth(frame, ctx, Infinity);
    }
    return frame.intrinsicMaxContent;
  };
  let out = inline;
  const most = style.maxHeightKeyword;
  if (most !== null && most !== 'stretch') out = Math.min(out, of(most));
  const least = style.minHeightKeyword;
  if (least !== null && least !== 'stretch') out = Math.max(out, of(least));
  return out;
}

/**
 * A frame's inline size where the root's ratio makes one of its width: no
 * less than what the frame holds at its narrowest, unless the root clips it
 * or has a least height of its own — the automatic minimum of a box with a
 * ratio (CSS Sizing 4, 5.2), which down a horizontal box is its content's
 * height (`finishHeight`). A vertical box `width: 100px; aspect-ratio: 2/1`
 * around one 100px long was 50 (WPT's css-sizing/aspect-ratio/
 * block-aspect-ratio-017).
 */
function ratioFloor(
  box: Box,
  frame: Box,
  ctx: LayoutContext,
  given: number,
): number {
  const { style } = box;
  if (
    !style.aspectRatio ||
    style.minHeight !== AUTO ||
    style.minHeightKeyword !== null ||
    scrolls(style) ||
    FLEXED_HEIGHT.has(box) ||
    INSET_HEIGHT.has(box) ||
    specifiedHeight(box) !== null ||
    ratioHeight(box) === null
  ) {
    return given;
  }
  if (frame.intrinsicMinContent < 0) {
    frame.intrinsicMinContent = measureIntrinsicWidth(
      frame,
      ctx,
      MIN_CONTENT_PROBE,
    );
  }
  if (frame.intrinsicMinContent <= given) return given;
  return (
    clampHeight(box, frame.intrinsicMinContent + box.verticalExtra) -
    box.verticalExtra
  );
}

/** How wide a frame is laid out, which is how tall its root's content box
 *  is (`layoutFramed`). */
function frameInlineSize(box: Box, frame: Box, ctx: LayoutContext): number {
  const given = frameGiven(box);
  if (given !== null) return ratioFloor(box, frame, ctx, given);
  // the initial containing block's, which is the viewport's height, read
  // as a percentage height on the root reads it (`readsViewportHeight`)
  let base = box.percentHeightBase;
  // The initial containing block's size along the frame's inline axis on
  // the page: its height for a frame turned a quarter from the page, and
  // its width for a horizontal box's in a vertical flow's frame, which
  // turns back what that one turned (CSS Writing Modes 4, 7.3.1: WPT's
  // css-writing-modes/sizing-orthog-htb-in-vlr-001)
  const across = frameRunsAcross(frame);
  const icb = across ? ctx.viewportWidth : ctx.viewportHeight;
  const readIcb = (): void => {
    if (!across) ctx.readViewportHeight = true;
  };
  // else its containing block's greatest height, where that is definite,
  // and no more than the initial containing block's (CSS Writing Modes 4,
  // 7.3.1, step 2: WPT's css-writing-modes/available-size-001, and -015,
  // whose `min-height` raises its `max-height` past the viewport)
  if (!Number.isFinite(base)) {
    const most = maxContentHeightOf(box.parent);
    if (Number.isFinite(most)) {
      base = Math.min(most, icb);
      readIcb();
    }
  }
  // else the nearest scroll container's above it, where its height is
  // definite, held to the viewport's as well — as Chrome reads 7.3.1, and
  // WPT's available-size-003 and -005 ask: not what is left of it after
  // what comes before, nor its own padding's
  if (!Number.isFinite(base)) {
    const port = scrollportHeightAbove(box);
    if (Number.isFinite(port)) {
      base = Math.min(port, icb);
      readIcb();
    }
  }
  if (!Number.isFinite(base)) {
    base = icb;
    readIcb();
  }
  // an absolute box's room is its inset-modified containing block's (CSS
  // Position 3, 4.1): what its insets down the page leave of the height
  let insets = 0;
  if (box.outOfFlow && Number.isFinite(base)) {
    insets =
      (resolveOrNull(box.style.top, base) ?? 0) +
      (resolveOrNull(box.style.bottom, base) ?? 0) +
      (STATIC_GIVES.get(box) ?? 0);
  }
  // a percentage of a containing block with no height of its own is of
  // the room the flow falls back to, as all three engines take it (7.3.1:
  // WPT's css-writing-modes/sizing-orthog-prct-vlr-in-htb-001) — but for a
  // grid item, whose containing block is its area, which is no height yet
  // while the grid sizes its tracks: there it is `auto`, as a percentage
  // of what is not definite is (CSS Grid 1, 6.6; WPT's
  // grid-item-percentage-sizes-001, where a vertical item `height: 100%`
  // took the viewport's height for its rows)
  const ofArea =
    !Number.isFinite(box.percentHeightBase) && !!box.parent?.style.grid;
  if (!box.style.heightKeyword && Number.isFinite(base) && !ofArea) {
    const set = resolveOrNull(box.style.height, base);
    if (set !== null && Number.isFinite(set)) {
      const borderBox =
        box.style.boxSizing === 'border-box'
          ? Math.max(set, box.setExtraY)
          : Math.max(0, set) + box.setExtraY;
      return Math.max(0, clampHeight(box, borderBox) - box.verticalExtra);
    }
  }
  const room = clampHeight(
    box,
    Math.max(0, base - insets - box.marginTop - box.marginBottom),
  );
  const available = Math.max(0, room - box.verticalExtra);
  // the root element's is no orthogonal flow in a browser, which hands its
  // writing mode to the initial containing block: it fills it, as a
  // horizontal root fills the viewport's width, whatever it holds
  if (box.el && isRootElement(box.el) && box.parent?.parent === null) {
    return available;
  }
  // What it holds counts for nothing along its lines under inline-size
  // containment, as under size containment (CSS Containment 3, 3.2): its
  // `contain-intrinsic` size that way, which is down the page here, is all
  // its content comes to, at its widest and its narrowest alike
  if (widthContained(box)) {
    const held = intrinsicContained(box, 'height') ?? 0;
    return clampHeight(box, held + box.verticalExtra) - box.verticalExtra;
  }
  // What it holds takes its percentages down the frame of the root's width
  // where that is definite, as the frame is laid out (`layFrame`), and is
  // measured at that, and again where that moves: measured at none, a
  // canvas `width: 100%` in a vertical box its insets size came to its own
  // pixel, and the box was a pixel long (WPT's css-sizing/
  // intrinsic-percent-replaced-dynamic-008)
  const along = acrossDefinite(box) ? box.contentWidth : NaN;
  if (!Object.is(MEASURED_ACROSS.get(frame) ?? NaN, along)) {
    frame.intrinsicMaxContent = -1;
    frame.intrinsicMinContent = -1;
  }
  MEASURED_ACROSS.set(frame, along);
  const kept = frame.percentHeightBase;
  frame.percentHeightBase = along;
  try {
    return measuredInlineSize(box, frame, ctx, available);
  } finally {
    frame.percentHeightBase = kept;
  }
}

/** The root's width each frame was last measured with what it holds
 *  taking its percentages of (`frameInlineSize`), NaN for none. */
const MEASURED_ACROSS = new WeakMap<Box, number>();

/** Whether an orthogonal flow's root has a width before its frame is laid
 *  out: one of its own, or what an absolute box's offsets across leave. */
function acrossDefinite(box: Box): boolean {
  const style = box.style;
  if (style.widthKeyword) return false;
  if (style.width !== AUTO) return true;
  return box.outOfFlow && style.left !== AUTO && style.right !== AUTO;
}

/** `frameInlineSize` from what the frame holds: at its widest within the
 *  room, and no narrower than at its narrowest. */
function measuredInlineSize(
  box: Box,
  frame: Box,
  ctx: LayoutContext,
  available: number,
): number {
  // a grid whose columns are a `repeat()` of what fits counts them against
  // the greatest size its root has along them (CSS Grid 1, 7.2.3.2;
  // `repeatsWithin`), which may be another each time
  const most =
    frame.style.grid && frame.style.gridColumns?.repeat
      ? clampHeight(box, Infinity) - box.verticalExtra
      : Infinity;
  if (Number.isFinite(most)) {
    frame.intrinsicMaxContent = frame.intrinsicMinContent = -1;
    GREATEST_ACROSS.set(frame, most + frame.horizontalExtra);
  }
  try {
    return inlineSizeMeasured(box, frame, ctx, available);
  } finally {
    GREATEST_ACROSS.delete(frame);
  }
}

function inlineSizeMeasured(
  box: Box,
  frame: Box,
  ctx: LayoutContext,
  available: number,
): number {
  if (frame.intrinsicMaxContent < 0) {
    frame.intrinsicMaxContent = measureIntrinsicWidth(frame, ctx, Infinity);
  }
  // and its narrowest, for a grid item, whose rows ask for both
  // (`orthogonalRange`) after the frame is laid out, which a measure then
  // would undo
  if (frame.intrinsicMinContent < 0 && box.parent?.style.grid) {
    frame.intrinsicMinContent = measureIntrinsicWidth(
      frame,
      ctx,
      MIN_CONTENT_PROBE,
    );
  }
  // a table's own width, which is no less than its narrowest (CSS 2.1
  // 17.5.2), where it has one
  if (frame.kind === 'table') {
    const own = tableFrameWidth(frame, ctx, available);
    if (own !== null) {
      return clampHeight(box, own + box.verticalExtra) - box.verticalExtra;
    }
  }
  const named = inlineKeyword(box);
  let size = frame.intrinsicMaxContent;
  if (named === 'min-content' || (size > available && !named)) {
    if (frame.intrinsicMinContent < 0) {
      frame.intrinsicMinContent = measureIntrinsicWidth(
        frame,
        ctx,
        MIN_CONTENT_PROBE,
      );
    }
    size = named
      ? frame.intrinsicMinContent
      : Math.max(frame.intrinsicMinContent, available);
  }
  // within its own `min-height` and `max-height`
  return clampHeight(box, size + box.verticalExtra) - box.verticalExtra;
}

/** The size of its content an orthogonal flow's root names for its height,
 *  which its lines run down: `height: min-content`, or that for the
 *  `flex-basis` of an item of a flex box's column (CSS Flexbox 1, 7.2.3);
 *  null for any other, which fits its content into the room. */
function inlineKeyword(box: Box): 'min-content' | 'max-content' | null {
  const column =
    !box.outOfFlow &&
    box.parent?.kind === 'flex' &&
    !box.parent.style.grid &&
    !box.parent.style.flexDirection.startsWith('row');
  const named =
    (column ? box.style.flexBasisKeyword : null) ?? box.style.heightKeyword;
  return named === 'min-content' || named === 'max-content' ? named : null;
}

/** The border-box width a vertical table's frame is laid out at where the
 *  table has a width of its own (`makeFrame`): that width, within its own
 *  limits, and no less than its narrowest; null where it is `auto`. */
function tableFrameWidth(
  frame: Box,
  ctx: LayoutContext,
  available: number,
): number | null {
  const style = frame.style;
  if (style.width === AUTO || cyclicWidth(style, available)) return null;
  resolveEdges(frame, available);
  const specified = Math.max(0, resolve(style.width, available, 0));
  const borderBox =
    style.boxSizing === 'border-box'
      ? Math.max(specified, frame.setExtraX)
      : specified + frame.setExtraX;
  if (frame.intrinsicMinContent < 0) {
    frame.intrinsicMinContent = measureIntrinsicWidth(
      frame,
      ctx,
      MIN_CONTENT_PROBE,
    );
  }
  return Math.max(
    clampWidth(frame, borderBox, available, ctx),
    frame.intrinsicMinContent,
  );
}

/** The content height of the nearest scroll container above a box, where
 *  it has one of its own or a greatest one; NaN where there is none, or
 *  its height is its content's. */
function scrollportHeightAbove(box: Box): number {
  for (let at = box.parent; at; at = at.parent) {
    if (!at.el || !scrolls(at.style)) continue;
    const own = percentBaseInside(at);
    if (Number.isFinite(own)) return own;
    return maxContentHeightOf(at);
  }
  return NaN;
}

/** The most a block's content box may be tall, where its `max-height`
 *  says so definitely: a length, or a percentage of a height it has to be
 *  one of; NaN where it says nothing definite. An anonymous block is no
 *  containing block, and hands on its parent's. */
/** Whether a frame's inline axis runs across the page: the frame of a
 *  horizontal box in a vertical flow's frame, whose turn takes back the one
 *  around it, where every other frame's runs down the page. */
function frameRunsAcross(frame: Box): boolean {
  const own = turnsUp(frameTurn(frame)) ? 3 : 1;
  return (quarterTurnsOf(frame) + own) % 2 === 0;
}

function maxContentHeightOf(box: Box | null): number {
  while (box && !box.el && !box.pseudo && box.parent) box = box.parent;
  if (!box || box.style.maxHeight === 'none' || box.style.maxHeightKeyword) {
    return NaN;
  }
  let max = resolveOrNull(box.style.maxHeight, box.percentHeightBase);
  if (max === null || !Number.isFinite(max)) return NaN;
  // and its least height wins over it, as it does for any height
  // (CSS 2.1 10.7)
  const least = box.style.minHeightKeyword
    ? null
    : resolveOrNull(box.style.minHeight, box.percentHeightBase);
  if (least !== null && Number.isFinite(least)) max = Math.max(max, least);
  return box.style.boxSizing === 'border-box'
    ? Math.max(0, max - box.verticalExtra)
    : Math.max(0, max + box.setExtraY - box.verticalExtra);
}

/** Move a line and what is on it down by `dy`, as `translate` moves a
 *  block's lines. */
function moveLine(line: LineBox, dy: number): void {
  if (!dy) return;
  line.y += dy;
  for (const text of line.texts) text.drawY += dy;
  for (const placed of line.atomics) {
    placed.y += dy;
    translate(placed.box, 0, dy);
  }
}

/**
 * A multicol container's content about the boxes that span its columns
 * (`column-span: all`, CSS Multi-column 1, 6): what comes before one is set
 * in columns of its own, balanced, the spanner under them across the whole
 * container, and what comes after in columns under that. A spanner is a
 * formatting context of its own and its margins collapse with no column
 * content's, only with the spanner's next to it. Answers the content's
 * height.
 */
function layoutRows(
  box: Box,
  ctx: LayoutContext,
  columns: Columns,
  contentWidth: number,
  borderBoxWidth: number,
  split: SpannedRows,
): number {
  const limit = columnLimit(box);
  const top = box.contentY;
  const trim = marginTrimOf(box.style.passive);
  let y = top;
  /** The bottom margin of the spanner just before, which the next thing
   *  comes under: all of it, or what the next spanner's does not cover. */
  let margin: number | null = null;
  const { spanners, slices } = split;
  /** Each box a spanner is in: what it holds, its edges as they are, and
   *  the pieces each row of columns made of it. */
  const broken = new Map<
    Box,
    {
      children: Box[];
      edges: [number, number, number, number, number, number];
      pieces: CutPiece[];
      first: number;
      last: number;
      strip: { x: number; y: number; width: number; bottom: number } | null;
      /** How much of its height the rows before took (`ROW_HEIGHT`). */
      consumed: number;
    }
  >();
  for (const [b, slice] of slices) {
    if (b === box) continue;
    broken.set(b, {
      children: b.children,
      edges: [0, 0, 0, 0, 0, 0],
      pieces: [],
      first: slice.first,
      last: slice.last,
      strip: null,
      consumed: 0,
    });
  }
  const all = box.children;
  // A box a spanner is in is laid out once a row in this pass, holding
  // other children each time, so nothing in it may be kept from the row
  // before (`reuseLaid`): the flow asks `inMulticol` only once something
  // has said there are columns, and in a document's first layout nothing
  // had, where no row before this one broke anything. The content after
  // the last spanner was the row before's, empty, and was never laid out.
  columned.any = true;
  /** What is out of the flow in a box a spanner breaks, and where the
   *  strip had that box in the row it is in. */
  const rowStatics: [Box, Box, number][] = [];
  /** Where the next row's content starts down the strip, and the columns
   *  of all the rows (`joinedGeometry`). */
  let from = top;
  const joined = joinedGeometry(box);
  /** Where each row and each spanner starts and ends, from the box's top. */
  const parts: [number, number][] = [];
  // the rows the columns wrap into, which a spanner keeps to as well
  const grid = rowGridOf(box, limit);
  /** Whether a row between two spanners holds only boxes both are in, which
   *  start before it and end after it, with nothing of theirs in it: there
   *  is no row there, and the spanners' margins adjoin (WPT's css-multicol/
   *  multicol-span-all-margin-003). */
  const passes = (held: Box[], r: number): boolean =>
    held.every((b) => {
      const piece = broken.get(b);
      return piece
        ? r > piece.first &&
            r < piece.last &&
            passes(slices.get(b)!.rows[r] ?? [], r)
        : b.kind === 'text' || b.kind === 'break';
    });
  try {
    for (let r = 0; r <= spanners.length; r += 1) {
      const held = slices.get(box)!.rows[r] ?? [];
      const none = held.length > 0 && passes(held, r);
      const row = none ? [] : held;
      for (const [b, piece] of broken) {
        if (r < piece.first || r > piece.last) continue;
        b.children = slices.get(b)!.rows[r] ?? [];
        CUT_EDGES.set(b, { top: r > piece.first, bottom: r < piece.last });
        ROW_HEIGHT.set(b, {
          consumed: piece.consumed,
          last: r === piece.last,
        });
      }
      if (row.length) {
        const set = row.some(
          (in_) =>
            in_.kind !== 'text' && in_.kind !== 'break' && !in_.outOfFlow,
        );
        if (set && margin !== null) {
          y += margin;
          margin = null;
        }
        // a forced break after the spanner before, in another's columns, is
        // a break of those: the row starts the next (WPT's css-multicol/
        // spanner-fragmentation-012)
        const around = columnsAround.current;
        if (
          set &&
          r > 0 &&
          around &&
          around.height >= 1 &&
          forcedBreak(spanners[r - 1].style.passive['break-after'])
        ) {
          const k = Math.floor((y - around.base + 0.01) / around.height);
          const head = around.base + k * around.height;
          if (y > head + 0.01) y = head + around.height;
        }
        // the row's content as a strip a column wide, and then in columns,
        // no taller than the container has left
        box.children = row;
        box.width = columns.width + box.horizontalExtra;
        const floats = new FloatContext(
          box.contentX,
          box.contentX + columns.width,
        );
        // down a strip that goes on from the row before's, which the row's
        // columns are cut from and set at `y`
        const flow = layoutChildren(box, ctx, floats, from, columns.width);
        // what is out of the flow in a box a spanner breaks stands from
        // where the strip has that box in this row, which is not where it
        // has it in its first, whose top the whole box is taken from
        // (`setStripPlace`): here, before the columns move it
        for (const [b, piece] of broken) {
          if (r < piece.first || r > piece.last) continue;
          // its content's: the edges this row gave it are no part of the
          // height of its own the rows share (WPT's css-multicol/
          // multicol-span-all-children-height-006: a top border counted
          // here took its bottom border off the last row)
          piece.consumed += Math.max(0, b.height - b.verticalExtra);
          for (const child of b.children) {
            if (child.outOfFlow && child.staticPosition?.from === b) {
              rowStatics.push([child, b, b.y]);
            }
          }
        }
        box.width = borderBoxWidth;
        // a row before a spanner that holds the top margin of a box the
        // spanner breaks and nothing else is no height: the margin is at a
        // break's far side (WPT's css-multicol/
        // multicol-span-all-margin-nested-002)
        const bare =
          r < spanners.length &&
          row.every(
            (in_) =>
              in_.kind === 'text' ||
              (broken.has(in_) && in_.height === 0 && !in_.children.length),
          );
        const strip = bare
          ? 0
          : Math.max(
              flow.height,
              floats.bottom === -Infinity ? 0 : floats.bottom - from,
            );
        const rowTop = y;
        y += layoutColumns(
          box,
          columns,
          strip,
          // a row the container has no height left for has columns a pixel
          // tall, as Blink makes them (CSS Fragmentation 3, 4.4; WPT's
          // css-multicol/multicol-span-all-children-height-003)
          Math.max(Number.isFinite(limit) ? 1 : 0, limit - (y - top)),
          y,
          r < spanners.length,
          { from, into: joined, grid },
        );
        if (y > rowTop) parts.push([rowTop - box.y, y - box.y]);
        from += strip;
        for (const [b, piece] of broken) {
          if (r >= piece.first && r <= piece.last) noteLastRow(b, joined);
        }
      }
      for (const [b, piece] of broken) {
        if (none || r < piece.first || r > piece.last) continue;
        notePiece(b, piece, r);
      }
      const child = spanners[r];
      if (!child) break;
      resolveEdges(child, contentWidth);
      // a spanner at the container's start, nothing set before it, has its
      // top margin trimmed where the container trims its start (CSS Box 4,
      // 3.3)
      if (trim & 1 && margin === null && y === top) child.marginTop = 0;
      y +=
        margin === null
          ? child.marginTop
          : // adjoining margins come to the most positive of them less the
            // most negative (CSS 2.1, 8.3.1): a spanner pulled up by a
            // negative bottom margin before it (WPT's css-multicol/
            // spanner-fragmentation-007)
            Math.max(0, margin, child.marginTop) +
            Math.min(0, margin, child.marginTop);
      // in another's columns, a forced break before a spanner, or after
      // the one before it, is a break of those columns: the spanner starts
      // the next (CSS Fragmentation 3, 3.1.1; WPT's css-multicol/
      // spanner-fragmentation-010)
      const around = columnsAround.current;
      // — but not one first in the container, whose break the container
      // took for its own (`startsWithForcedBreak`)
      if (
        around &&
        around.height >= 1 &&
        (r > 0 || (slices.get(box)!.rows[0]?.length ?? 0) > 0) &&
        (forcedBreak(child.style.passive['break-before']) ||
          (r > 0 && forcedBreak(spanners[r - 1].style.passive['break-after'])))
      ) {
        const k = Math.floor((y - around.base + 0.01) / around.height);
        const head = around.base + k * around.height;
        if (y > head + 0.01) y = head + around.height;
      }
      layoutBlockLevel(
        child,
        ctx,
        new FloatContext(box.contentX, box.contentX + contentWidth),
        box.contentX,
        y,
        contentWidth,
      );
      // in rows of columns, a spanner in a gap goes to the next row, and
      // so does one that does not fit in what is left of its row: one at a
      // row's top stays there however tall (WPT's column-height-018)
      let below = grid ? spannerRow(grid, y, child.height) : null;
      // and where the columns about the container have no room left for that
      // row, to the top of the next of them, which the rows start again from
      // (WPT's css-multicol/column-height-029)
      if (grid && below !== null && around && around.height >= 1) {
        const k = Math.floor((y - around.base + 0.01) / around.height);
        const foot = around.base + (k + 1) * around.height;
        if (below < foot && below + grid.height > foot + 0.01) {
          below = grid.base = foot;
        }
      }
      if (below !== null) {
        y = below;
        layoutBlockLevel(
          child,
          ctx,
          new FloatContext(box.contentX, box.contentX + contentWidth),
          box.contentX,
          y,
          contentWidth,
        );
      }
      y = child.y + child.height;
      if (child.height > 0) parts.push([child.y - box.y, y - box.y]);
      margin = child.marginBottom;
    }
  } finally {
    box.children = all;
    box.width = borderBoxWidth;
    for (const [b, piece] of broken) {
      b.children = piece.children;
      CUT_EDGES.delete(b);
      ROW_HEIGHT.delete(b);
    }
  }
  // each box a spanner broke: as one rect around its pieces, as a box a
  // column break falls inside is, with its edges as its first and its last
  // pieces have them
  for (const [b, piece] of broken) {
    const [mt, bt, pt, mb, bb, pb] = piece.edges;
    b.marginTop = mt;
    b.borderTop = bt;
    b.padTop = pt;
    b.marginBottom = mb;
    b.borderBottom = bb;
    b.padBottom = pb;
    // what a piece has cut away, which the whole box it paints a part of
    // has beyond it
    const pieces: ColumnPiece[] = [];
    for (const { piece: p, above, below } of piece.pieces) {
      if (!(p.width > 0 || p.height > 0)) continue;
      const lift = above ? bt + pt : 0;
      pieces.push({
        ...p,
        wholeY: p.wholeY - lift,
        wholeHeight: p.wholeHeight + lift + (below ? bb + pb : 0),
      });
    }
    if (!pieces.length) continue;
    let x1 = Infinity;
    let y1 = Infinity;
    let x2 = -Infinity;
    let y2 = -Infinity;
    for (const p of pieces) {
      x1 = Math.min(x1, p.x);
      y1 = Math.min(y1, p.y);
      x2 = Math.max(x2, p.x + p.width);
      y2 = Math.max(y2, p.y + p.height);
    }
    b.x = x1;
    b.y = y1;
    b.width = x2 - x1;
    b.height = y2 - y1;
    // and where the strip had it, all its rows one after another, for what
    // is positioned in it (`stripOf`)
    const strip = piece.strip;
    if (strip) {
      setStripPlace(
        b,
        joined,
        x1 - strip.x,
        y1 - strip.y,
        strip.width,
        strip.bottom - strip.y,
      );
    }
    COLUMN_PIECES.set(b, pieces);
  }
  for (const [child, b, at] of rowStatics) {
    const first = stripOf(b)?.y;
    if (first !== undefined) restateStripStatic(child, at - first);
  }
  // and one at its end, nothing set after it, its bottom margin
  if (trim & 2 && margin !== null) {
    spanners[spanners.length - 1].marginBottom = 0;
    margin = 0;
  }
  // in another's columns, cut where they end (`cutRowsNested`)
  cutRowsNested(box, spanners, limit, y);
  // or, an item, broken between them (`ITEM_ROWS`)
  noteItemRows(box, grid ? null : parts, limit);
  return y + (margin ?? 0) - top;
}

/** A piece of a box a spanner is in, and whether its top and its bottom
 *  edges were cut away from it. */
interface CutPiece {
  piece: ColumnPiece;
  above: boolean;
  below: boolean;
}

/** A box a spanner breaks: what its pieces paint as the box (`layoutRows`).
 *  Its top edges in its first row of columns and its bottom ones in its
 *  last, as `box-decoration-break: slice` has them (CSS Fragmentation 3). */
const CUT_EDGES = new WeakMap<Box, { top: boolean; bottom: boolean }>();

/**
 * A box a spanner breaks that has a height of its own, laid out a row of
 * columns at a time (`layoutRows`): what of that height the rows before
 * took, and whether this is its last. Each row's part is as tall as what
 * it holds there, as far as the height leaves, and the last takes what is
 * left of it, as Blink consumes a fragmented box's block size (CSS
 * Fragmentation 3, 5.2): the whole height in every row made each row's
 * columns as tall as all of it (WPT's css-multicol/
 * multicol-span-all-children-height-004a).
 */
const ROW_HEIGHT = new WeakMap<Box, { consumed: number; last: boolean }>();

/** What a row of columns made of a box a spanner is in: its pieces in that
 *  row — the ones a column break made of it, or the box — and its edges as
 *  the row it is first or last in has them. */
function notePiece(
  b: Box,
  piece: {
    edges: [number, number, number, number, number, number];
    pieces: CutPiece[];
    first: number;
    last: number;
    strip: { x: number; y: number; width: number; bottom: number } | null;
  },
  r: number,
): void {
  const strip = stripOf(b);
  if (strip) {
    if (!piece.strip) {
      piece.strip = {
        x: strip.x,
        y: strip.y,
        width: strip.width,
        bottom: strip.y + strip.height,
      };
    } else piece.strip.bottom = strip.y + strip.height;
  }
  if (r === piece.first) {
    piece.edges[0] = b.marginTop;
    piece.edges[1] = b.borderTop;
    piece.edges[2] = b.padTop;
  }
  if (r === piece.last) {
    piece.edges[3] = b.marginBottom;
    piece.edges[4] = b.borderBottom;
    piece.edges[5] = b.padBottom;
  }
  const above = r > piece.first;
  const below = r < piece.last;
  const made = COLUMN_PIECES.get(b) ?? [
    {
      x: b.x,
      y: b.y,
      width: b.width,
      height: b.height,
      wholeY: b.y,
      wholeHeight: b.height,
    },
  ];
  for (const p of made) piece.pieces.push({ piece: p, above, below });
}

/** The tallest a multicol container's columns may be: its own height where
 *  it has one, and its `max-height`; no limit where it has neither. */
/** How tall a multicol container's columns are before its content is set
 *  in them, where that is known: rows of `column-height`, or of its own
 *  height where its columns wrap or are filled in turn; null where they
 *  are balanced, whose height comes of the content (`columnsAround`). */
function columnsHeightOf(
  box: Box,
): { box: Box; base: number; height: number } | null {
  // the height a container balanced about one in it is tried at
  const tried = columnsTried.current;
  if (tried?.box === box) {
    if (!(tried.height >= 1)) return null;
    return { box, base: box.contentY, height: tried.height };
  }
  const limit = columnLimit(box);
  const grid = rowGridOf(box, limit);
  let height = grid ? grid.height : NaN;
  if (!grid) {
    if (box.style.columnHeight !== null) height = box.style.columnHeight;
    else if (box.style.columnFill === 'auto') height = limit;
  }
  // with none of its own, one the columns about it cut at their tops has
  // columns as tall as those, which what it holds is cut by in turn (WPT's
  // css-break/out-of-flow-in-multicolumn-081)
  const about = columnsAround.current;
  if (
    !grid &&
    !Number.isFinite(height) &&
    box.style.columnFill === 'auto' &&
    about &&
    cutAbout(box, about.box)
  ) {
    const past = (box.contentY - about.base) / about.height;
    if (Math.abs(past - Math.round(past)) * about.height <= 0.01) {
      height = about.height;
    }
  }
  if (!(Number.isFinite(height) && height >= 1)) return null;
  return { box, base: box.contentY, height };
}

function columnLimit(box: Box): number {
  // a table cell's height is the least it is, and its `max-height` nothing
  // (CSS 2.1, 17.5.3 and 10.7): its columns are as tall as what they hold,
  // as every engine has them (WPT's css-multicol/table/multicol-table-cell-
  // height-002, whose cell of no height had a hundred columns of a pixel)
  if (box.kind === 'table-cell') return Infinity;
  // a flex or grid item stretched to a height it is given has columns that
  // tall, as one of a height of its own has (CSS Flexbox 9.8, definite
  // after stretching; WPT's css-multicol/multicol-fill-balance-029)
  if (specifiedHeight(box) === null) {
    const given = heightGiven(box);
    if (given !== null) return Math.max(0, given - box.verticalExtra);
    // nor does size containment, which makes the box as tall as nothing,
    // make its columns so: they are balanced and overflow it, as Blink sets
    // them, where columns of no height ran on across the page (WPT's
    // contain-size-multicol-002)
    if (heightContained(box)) {
      return Math.max(0, clampHeight(box, Infinity) - box.verticalExtra);
    }
  }
  const height = box.height;
  finishHeight(box, specifiedHeight(box) === null ? Infinity : 0);
  const limit = box.height - box.verticalExtra;
  box.height = height;
  return Math.max(0, limit);
}

/**
 * The room a list item's marker takes about its first line's baseline,
 * handed to the box that line is in: an image's height above it, its
 * bottom on the baseline as an inline image's is, and a marker in a face
 * of its own — a `::marker` rule's — its face at its line height. CSS 2.1
 * (12.5.1) leaves where an outside marker goes to the user agent; Blink
 * and Gecko both set it on the item's first line and make the line as tall
 * as it, and design 032's bullets, images taller than its 10px text, set
 * every item's first line lower than ours did.
 */
const MARKER_ROOM = new WeakMap<Box, InlineDecoration>();

function markerRoom(
  box: Box,
  marker: Marker,
  fonts: FontsLike,
): InlineDecoration | null {
  if (marker.image) {
    return marker.image.height > 0
      ? { ascent: marker.image.height, descent: 0 }
      : null;
  }
  return marker.style && marker.style !== box.style
    ? strutOf(fonts, marker.style)
    : null;
}

/**
 * How far an outside marker reaches above the baseline it sits on. The
 * marker is a line of its own face, the item's or a `::marker` rule's, so a
 * bullet or a number reaches its face's ascent on that line, and an image,
 * set on the line bottom on the baseline, the higher of that and its own
 * height. Where the item's first line is in a block inside it — a link set
 * `display: block`, a paragraph — and the block's first baseline is nearer
 * its top than that, the block goes lower by the difference, and its line
 * stays the height it was: CSS 2.1 (12.5.1) leaves this to the user agent,
 * and Blink aligns the marker's baseline with the block's and pushes the
 * block down (`UnpositionedListMarker::AddToBox`). Its first line grew
 * instead, and design 196's links, under 18px bullets, were 21px tall where
 * Chrome has them 14px, 7px lower. On the item's own line the two come to
 * the same: the line grows by what the push would have moved it.
 */
const MARKER_ASCENT = new WeakMap<Box, number>();

function markerAscent(box: Box, marker: Marker, fonts: FontsLike): number {
  const ascent = strutOf(fonts, marker.style ?? box.style).ascent;
  return marker.image ? Math.max(marker.image.height, ascent) : ascent;
}

/** How high an outside marker reaches above a trimmed line's baseline: its
 *  face's ascent, with none of the half-leading its line height gives it,
 *  or its image's height. */
function trimmedMarkerAscent(
  box: Box,
  marker: Marker,
  fonts: FontsLike,
): number {
  const ascent = faceExtentOf(fonts, marker.style ?? box.style).ascent;
  return marker.image ? Math.max(marker.image.height, ascent) : ascent;
}

/** The first line box anywhere under a box, in layout order. */
/**
 * `text-box-trim` (CSS Inline 3, 5.1): a block container's first formatted
 * line trimmed at its top to its root inline box's over edge, and its last
 * at its bottom to the under edge, as `text-box-edge` names them — the half
 * leading, and the face's room above a capital or an x, or below the
 * baseline. The content moves up by what the top loses, and the box and
 * the blocks between it and the line come out shorter by what each side
 * loses. Answers the box's content height, trimmed. A side with border or
 * padding between the box and its line, or a box that is no block
 * container on the way, a flex box or a table, keeps it.
 */
function trimTextBox(box: Box, height: number, fonts: FontsLike): number {
  const trim = box.style.textBoxTrim;
  if (trim !== 'trim-end') {
    const found = edgeLine(box, false);
    if (found && !START_TRIMMED.has(found.line)) {
      const { line, holder, path } = found;
      // in the font `::first-line` gives the line, where it gives one
      const style = firstLineOf(holder) ?? holder.style;
      // what a raised letter is over the line by is trimmed with it (WPT's
      // text-box-trim-initial-letter-start-001)
      const by =
        roomPast(fonts, line, style, !startsUnder(holder)) +
        (RAISED.get(holder) ?? 0);
      START_TRIMMED.set(line, by);
      if (by) {
        moveContent(box, -by);
        for (const between of path) {
          between.y += by;
          between.height -= by;
        }
        height -= by;
      }
    }
  }
  if (trim !== 'trim-start') {
    const found = edgeLine(box, true);
    if (found && !END_TRIMMED.has(found.line)) {
      const { line, holder, path } = found;
      const by = roomPast(fonts, line, holder.style, startsUnder(holder));
      END_TRIMMED.set(line, by);
      if (by) {
        // what floats after the line was put at its foot, which is higher now
        const foot = line.y + line.height;
        for (const float of holder.children) {
          if (
            float.isFloat &&
            Math.abs(float.y - float.marginTop - foot) < 1e-6
          ) {
            moveTo(float, float.x, float.y - by);
          }
        }
        for (const between of path) between.height -= by;
        height -= by;
        // a `<br>` that clears the floats after the line still clears
        // them: the box ends no higher than the floats it cleared, where
        // that is less than the trim took (WPT's
        // text-box-trim-float-clear-br-003)
        for (const after of found.breaks) {
          const floor = CLEAR_FLOOR.get(after);
          if (floor === undefined) continue;
          after.y = Math.max(after.y - by, floor);
          height = Math.max(height, after.y + after.height - box.contentY);
        }
      }
    }
  }
  return height;
}

/**
 * What `text-box-trim` takes off a line at a column's top, `end` false, or
 * at its foot (`trimmedColumns` in the multicol layout): the half leading
 * and the face's room past the edge `text-box-edge` names, as
 * `trimTextBox` takes them off a box's first and last lines. Nothing where
 * a box in the line's block trimmed that side of it already, the innermost
 * trim winning (CSS Inline 3, 5.1).
 */
export function columnLineTrim(
  fonts: FontsLike,
  line: LineBox,
  block: Box,
  end: boolean,
): number {
  if ((end ? END_TRIMMED : START_TRIMMED).has(line)) return 0;
  return roomPast(fonts, line, block.style, end === startsUnder(block));
}

/** The room a line has past the edge `text-box-edge` names, on its over side
 *  or its under one. */
function roomPast(
  fonts: FontsLike,
  line: LineBox,
  style: ComputedStyle,
  over: boolean,
): number {
  // at the size `text-fit` set the line in
  const f = FIT_FACTORS.get(line) ?? 1;
  const metric = edgeMetric(fonts, fittedStyle(style, f), over);
  return over ? line.baseline - metric : line.height - line.baseline - metric;
}

/** Whether a block's lines stack from their under side: in `vertical-lr`,
 *  whose lines have their over side at the right as `vertical-rl`'s do and
 *  go on to the right from there (CSS Writing Modes 4, 6.3). Its frame lays
 *  them out top to bottom as any and is put back across after
 *  (`reflectFrame`), each line whole. */
function startsUnder(block: Box): boolean {
  return (
    framed.any && block.style.writingMode === 'vertical-lr' && inFrame(block)
  );
}

/** A block container's first formatted line, which its `text-box-trim`
 *  trims (`edgeLine`), or null where it has none. */
export function firstFormattedLine(box: Box): LineBox | null {
  return edgeLine(box, false)?.line ?? null;
}

/** The floats' foot that a `<br>` clearing them was put below
 *  (`clearingBreak`), where it was: what a trim of the line before it
 *  leaves the box no higher than. */
const CLEAR_FLOOR = new WeakMap<Box, number>();

/** A `<br>` that clears the floats, which is an empty block of its own
 *  (`clear` in the box builder) and no line: passed over for the last
 *  line before it. */
function clearingBreak(box: Box): boolean {
  return (
    box.kind === 'block' &&
    !box.children.length &&
    !!box.el &&
    tagOf(box.el) === 'br'
  );
}

/** The box beside another in the flow of the box they are in, before it or
 *  after it. */
function besideInFlow(box: Box, step: 1 | -1): Box | null {
  const siblings = box.parent?.children ?? [];
  for (let i = siblings.indexOf(box) + step; siblings[i]; i += step) {
    if (!siblings[i].outOfFlow && !siblings[i].isFloat) return siblings[i];
  }
  return null;
}

/** Whether what is after a block of lines is the `<br>` that ended its last
 *  and cleared the floats, a block of its own here and none of a browser's. */
function clearedAfter(box: Box): boolean {
  const after = box.el ? null : besideInFlow(box, 1);
  return after !== null && clearingBreak(after);
}

/** How tall a `<br>` that clears the floats is for an annotation that hangs
 *  past the line it ended: by what the clearance has not made room for, nor
 *  the padding below it where nothing else is (WPT's css-ruby/
 *  br-clear-all-001 and -002). */
function pastBreak(box: Box, fonts: FontsLike): number {
  const before = besideInFlow(box, -1);
  const line = before && !before.el ? before.lines?.at(-1) : undefined;
  const past = line && pastLine(line, before!, fonts)?.end;
  if (!line || !past) return 0;
  const held = besideInFlow(box, 1) ? 0 : box.parent!.padBottom;
  return Math.max(0, line.y + line.height + past - held - box.contentY);
}

/**
 * A block container's first formatted line, or its last, and the box that
 * holds it with the blocks between: its own lines, or those of its first
 * in-flow child, or its last, that is a block container with nothing
 * holding the side apart — no border or padding there, and an `auto`
 * height. A first child that holds no line, an empty block or an inline
 * box with edges and no text, is where the line would be, and there is
 * none (CSS Inline 3, 5.1, after CSS 2.1's first formatted line); the
 * anonymous block the fix-up wraps white space between blocks in is no
 * box a browser makes, and is passed over.
 */
function edgeLine(
  box: Box,
  end: boolean,
): { line: LineBox; holder: Box; path: Box[]; breaks: Box[] } | null {
  const path: Box[] = [];
  /** The clearing breaks after the last line, in the box itself. */
  const breaks: Box[] = [];
  for (let at = box; ;) {
    if (at.lines?.length) {
      const line = end ? at.lines[at.lines.length - 1] : at.lines[0];
      return { line, holder: at, path, breaks };
    }
    let next: Box | null = null;
    const children = at.children;
    for (let i = 0; i < children.length; i += 1) {
      const child = children[end ? children.length - 1 - i : i];
      if (child.outOfFlow || child.isFloat || whiteSpaceAlone(child)) continue;
      // the last line is the last a clamp leaves
      if (end && CLAMPED.has(child)) continue;
      if (end && at === box && clearingBreak(child)) {
        breaks.push(child);
        continue;
      }
      next = child;
      break;
    }
    if (
      !next ||
      next.kind !== 'block' ||
      (end ? endEdge(next) : startEdge(next)) !== 0 ||
      specifiedHeight(next) !== null ||
      next.style.minHeight !== AUTO
    ) {
      return null;
    }
    path.push(next);
    at = next;
  }
}

/** An anonymous block of white space that collapses away alone, and of
 *  inline boxes that make no line of it either (`phantom`) — the pieces an
 *  inline box broken around a block leaves either side of it. */
function whiteSpaceAlone(box: Box): boolean {
  return (
    box.el === null &&
    box.kind === 'block' &&
    !box.lines?.length &&
    box.children.every((child) =>
      child.kind === 'text' ? makesNoLine(child) : phantom(child) === 1,
    )
  );
}

export function firstLineIn(box: Box): LineBox | null {
  if (box.lines?.length) return box.lines[0];
  for (const child of box.children) {
    if (child.outOfFlow || child.isFloat) continue;
    const found = firstLineIn(child);
    if (found) return found;
  }
  return null;
}

/**
 * A list item's marker.
 *
 * `outside` — the default, and what `<ul>`'s padding leaves room for — sits
 * in the padding to the left of the content, right-aligned against it so a
 * list numbered past 9 stays lined up. `inside` sits at the content edge and
 * the text does not reserve room for it, which is what the keyword means.
 *
 * The marker is laid out here rather than being a box because it is not
 * content: it must not join the selection, or copying a list would paste a
 * bullet before every line.
 */
const MARKER_GAPS = new WeakMap<FontsLike, Map<string, number>>();

/**
 * The gap after a marker, a space's width in its face: kept per face and
 * fonts, since a list is a column of markers set alike, and laying the
 * space out for each of them was most of what a long document's markers
 * cost.
 */
function markerGap(fonts: FontsLike, face: Omit<TextRun, 'text'>): number {
  let gaps = MARKER_GAPS.get(fonts);
  if (!gaps) MARKER_GAPS.set(fonts, (gaps = new Map()));
  const key = `${face.family}\u0001${face.size}\u0001${String(face.weight ?? '')}\u0001${String(face.style ?? '')}`;
  let gap = gaps.get(key);
  if (gap === undefined) {
    gap = fonts.layout([{ text: '\u00a0', ...face }], face, {}).width;
    gaps.set(key, gap);
  }
  return gap;
}

function layoutMarker(
  box: Box,
  marker: Marker,
  ctx: LayoutContext,
  /** The floats beside the item, whose line its marker is set before. */
  floats: FloatContext | null = null,
  /** How many of them count: where the item has no line of its own, those
   *  placed before what it holds, its own floats left out, as Chrome sets
   *  the marker of a list item holding a float alone (WPT's
   *  display-flow-root-list-item-001). */
  counted = Infinity,
): void {
  const fonts = ctx.fonts;
  if (!fonts) return;
  const style = box.style;
  if (marker.image) {
    // an image: its bottom on the first line's baseline, as an inline
    // image's is, and its own gap before the content (`MARKER_IMAGE_GAP`)
    const first = firstLineIn(box);
    marker.y = first
      ? first.y + first.baseline - marker.image.height
      : box.contentY;
    const { gap } = marker.image;
    // at the start of the line, which is its right in a right-to-left item
    marker.x =
      (style.direction === 'rtl'
        ? box.x + box.width + gap
        : box.x - gap - marker.image.width) +
      markerPastFloats(box, first, marker.image.height, floats, counted);
    return;
  }
  // in its own style where a `::marker` rule gives it one — the colour and
  // the face a bullet or a number is set in — and the item's where not
  const set = marker.style ?? style;
  const face = {
    family: set.fontFamily,
    size: set.textSize,
    // its glyphs' fill, as the runs of a line are filled
    color:
      set.textFillColor === null
        ? set.color
        : inkColor(set.textFillColor, set.color),
    // and its weight and slant, which a marker inherits from its item
    // where no rule says otherwise: taken only from a rule of its own, a
    // bold item's number was set regular (WPT's css-pseudo/marker-inherit-
    // values)
    weight: set.fontWeight,
    style:
      set.fontStyle === 'normal' ? ('normal' as const) : ('italic' as const),
  };
  // set in a line of the item's own height, so that where the item has no
  // line of its own the marker stands where its first would have been
  // in the item's direction, which puts a number's full stop on its left
  // in a right-to-left list, as the bidi algorithm has it
  // shaped with its features, its digits as wide as one another where no
  // rule of its own says how they are set (`MARKER_NUMERIC`)
  const features = featuresOf(set, marker.style ? undefined : MARKER_NUMERIC);
  // with its emphasis marks, which an outside one draws itself, as it is
  // no part of a line (WPT's css-pseudo/marker-content-024)
  const outside = style.listStylePosition !== 'inside';
  const emphasis = outside ? emphasisOf(set) : null;
  const plain = {
    text: marker.text,
    ...face,
    ...(features ? { features } : {}),
    ...(emphasis ? { emphasis } : {}),
  };
  // combined, in a vertical item, into one upright cell its spaces are in,
  // which ends at the content's edge (CSS Writing Modes 4, 9.1)
  const combined =
    style.listStylePosition !== 'inside' &&
    set.textCombineUpright === 'all' &&
    (style.writingMode === 'vertical-rl' ||
      style.writingMode === 'vertical-lr') &&
    marker.text !== '';
  // the space a number or a bullet is set apart by is in the composition,
  // as its suffix's is in a browser's, and held there, as an outside
  // marker's spaces are `pre` in Blink whatever its style says: a space a
  // line ends in is no part of its width
  const run = combined
    ? combinedMarkerRun(
        {
          ...plain,
          text: (marker.flush ? marker.text : `${marker.text} `).replace(
            / /g,
            '\u00a0',
          ),
        },
        box,
        fonts,
        set,
      )
    : plain;
  // its letters and words spaced as its text is, but for a symbol's
  const spacing =
    symbolMarker(style, marker.style) || combined
      ? { letter: 0, word: 0 }
      : { letter: set.letterSpacing, word: set.wordSpacing };
  const layout = fonts.layout(
    combined
      ? [run]
      : spacedMarker(tabbedMarker(run, set, fonts, face), spacing),
    face,
    {
      lineHeight: lineHeightMultiplier(fonts, style),
      direction: style.direction,
    },
  );
  marker.layout = layout;
  marker.marks = emphasis
    ? withCentralLines(style, () => marksOf(fonts, layout, 0))
    : null;
  // a space between it and the content — the one its style's suffix ends
  // in, or its own text's — in its own face: a line measures without the
  // spaces it ends in, and with a no-break space, which `content: "1.\a0"`
  // writes and which was a second gap on top of its own
  const trailing = combined
    ? 0
    : marker.flush
      ? (/[ \t\n\r\f]*$/.exec(marker.text)?.[0].length ?? 0)
      : 1;
  const gap = trailing
    ? trailing * (markerGap(fonts, face) + spacing.letter + spacing.word)
    : 0;
  // The marker sits on the first line of the item's *content*, which is not
  // always the item's own: an `<li>` holding a paragraph, or one holding text
  // and a nested list, has its inline content in an anonymous block. Looking
  // only at `box.lines` puts the marker of every such item at the content
  // top, which reads as a missing bullet rather than a misplaced one. An
  // empty item is still a list item, and its marker a line at its top.
  const first = firstLineIn(box);
  const own = layout.lines[0];
  marker.y = first
    ? first.y + first.baseline - (own ? own.baseline : style.fontSize)
    : box.contentY;
  // an outside one off the item's border box, at its start, whatever
  // padding, border or `text-indent` the content is set in by, as Chrome
  // places it (WPT's CSS2 text-indent-applies-to-003, whose reference sets
  // the content in by a padding where the test indents it)
  // a combined one is as long as its cell, the spaces it ends in among
  // it, which a line measures without
  const along = combined
    ? (uprightCells(layout)?.[0]?.[0]?.width ?? layout.width)
    : layout.width;
  marker.x =
    style.listStylePosition === 'inside'
      ? box.contentX
      : style.direction === 'rtl'
        ? box.x + box.width + gap
        : box.x - gap - along;
  if (style.listStylePosition !== 'inside' && !combined) {
    marker.x += markerPastFloats(
      box,
      first,
      own?.height ?? style.fontSize,
      floats,
      counted,
    );
  }
}

/** An outside marker's runs with its `letter-spacing` after each character
 *  and its `word-spacing` after each space, as a line's text has them. */
function spacedMarker(
  runs: TextRun[],
  spacing: { letter: number; word: number },
): TextRun[] {
  if (!spacing.letter && !spacing.word) return runs;
  const out: TextRun[] = [];
  for (const run of runs) {
    for (const text of run.text.match(/ +|[^ ]+/g) ?? []) {
      const more = spacing.letter + (text[0] === ' ' ? spacing.word : 0);
      out.push({
        ...run,
        text,
        letterSpacing: (run.letterSpacing ?? 0) + more,
      });
    }
  }
  return out;
}

/**
 * An outside marker's run with each tab in it a space spaced out to the next
 * stop of its `tab-size`, as a line sets its tabs (`setTabs` in inline.ts),
 * since no engine draws a tab: a marker's white space is `pre`, and its tabs
 * were drawn as missing glyphs (WPT's css-pseudo/marker-tab-size). From the
 * marker's start, which is its line's.
 */
function tabbedMarker(
  run: TextRun,
  set: ComputedStyle,
  fonts: FontsLike,
  face: Omit<TextRun, 'text'>,
): TextRun[] {
  const text = run.text;
  if (!text.includes('\t')) return [run];
  const font = fontOf(set);
  const space =
    advanceOf(fonts, font, ' ') + set.letterSpacing + set.wordSpacing;
  const every = set.tabSizeIsLength ? set.tabSize : set.tabSize * space;
  const half = advanceOf(fonts, font, '0') / 2;
  const runs: TextRun[] = [];
  let x = 0;
  const pieces = text.split('\t');
  pieces.forEach((piece, i) => {
    if (piece) {
      runs.push({ ...run, text: piece });
      x += fonts.layout([{ ...run, text: piece }], face, {}).width;
    }
    if (i === pieces.length - 1) return;
    // the next stop, or the one after where it is less than half a `0` on
    let stop = every > 0 ? Math.ceil(x / every) * every : x + space;
    if (every > 0 && stop - x < half) stop += every;
    runs.push({
      ...run,
      text: ' ',
      letterSpacing: (run.letterSpacing ?? 0) + Math.max(0, stop - x - space),
    });
    x = Math.max(stop, x + space);
  });
  return runs;
}

/**
 * How far an outside marker moves for the floats beside its item's first
 * line, an empty item's as much as one with text: the line box starts past
 * a float, and the marker is outside the line box (CSS 2.1 12.5.1), as
 * Chrome sets it. Toward the content's end, which is the left of a
 * right-to-left item.
 */
function markerPastFloats(
  box: Box,
  first: LineBox | null,
  /** How tall the marker's line is where the item has none. */
  tall: number,
  floats: FloatContext | null,
  /** How many of the floats, in the order they were placed, count. */
  counted = Infinity,
): number {
  if (!floats) return 0;
  const top = first ? first.y : box.contentY;
  const right = box.contentX + box.contentWidth;
  const band = floats.bandAt(
    top,
    first ? first.height : tall,
    box.contentX,
    right,
    false,
    false,
    counted,
  );
  return box.style.direction === 'rtl'
    ? band.right - right
    : band.left - box.contentX;
}

/**
 * The height a percentage `height` inside a box resolves against: its own
 * content height, where that is set rather than grown from its content —
 * a length, or a percentage that itself resolved (CSS 2.1 10.5). NaN, and
 * so `auto`, where it is not. An anonymous box is no containing block for
 * this (9.2.1.1) and hands on its parent's.
 *
 * The root element's is the viewport's height, so `html, body { height:
 * 100% }` — which mail sets as often as not — is a window tall, as in a
 * browser; the document is as tall as what overflows it, so a message
 * longer than the window is not cut off (`layoutDocument`).
 */
/** Whether the tree laid out is a quirks-mode document's (`BoxTree.quirks`). */
export const quirkHeights = { any: false };

/**
 * The percentage height calculation quirk (Quirks Mode Standard 3.5): in a
 * quirks-mode document a percentage height whose containing block's height
 * is `auto` resolves against that block's own containing block, through
 * every such block container that is not absolutely positioned nor a table
 * cell — so a `height: 100%` in an `auto` `<div>` under a float 100px tall
 * is 100px, and under the `<body>` the viewport. Anything else gives none.
 *
 * The walk that reaches a table cell is handed a value of the UA's (3.5,
 * step 2), which every engine takes as none: so an `auto` block in a cell
 * gives none either, however tall the cell (WPT's css-tables/percentages-
 * grandchildren-quirks-mode-001, whose red `height: 100%` filled the cell).
 */
function quirkBase(box: Box): number {
  const style = box.style;
  if (
    box.kind !== 'block' ||
    style.height !== AUTO ||
    style.position === 'absolute' ||
    style.position === 'fixed' ||
    style.display === 'table-cell' ||
    box.parent?.style.display === 'table-cell'
  ) {
    return NaN;
  }
  return QUIRK_BASE.get(box) ?? box.percentHeightBase;
}

/**
 * The quirk's base a box hands what it holds (`quirkBase`), which a layout
 * of it reads as much as its percentage base: NaN outside a quirks-mode
 * document. A layout kept by its percentage base alone (`Laid`, `Stand`,
 * `LAID_OWN`, a flex item's `Natural`, a grid item's `ItemLaid`) was kept
 * across a change of this one, which comes with none of that where the
 * box's own is NaN both times: an `auto` block in a stretched flex item
 * was laid out before the item's height was definite and kept after, and
 * a `height: 100%` box in it stayed at its `min-height` (WPT's css-flexbox/
 * percentage-size-quirks-002).
 */
export function handedQuirk(box: Box): number {
  return quirkHeights.any ? quirkBase(box) : NaN;
}

/**
 * The border-box height a quirks-mode document's root element and its body
 * are at least (Quirks Mode Standard 3.6 and 3.7): the root element the
 * viewport's height less its margins, and the body the root element's
 * content height less its own margins — where each is in the flow, `auto`
 * tall and horizontal, and the body the root element's child. Definite, so
 * a percentage or a `stretch` in the body is of it: `height: 100%` there is
 * the viewport's height less the body's margins, as in every engine. Null
 * for any other box.
 *
 * A flex or grid container is block-level as a block is, and fills as one
 * (WPT's flexbox_quirks_body). A height an `aspect-ratio` makes of the
 * width, or a `calc-size()`, is no `auto` one, and fills nothing, as in
 * every engine (aspect-ratio/quirks-mode-001, calc-size-no-body-height-
 * quirk-001): a body 100px square came to the viewport's height.
 */
function quirkFill(box: Box): number | null {
  const style = box.style;
  const el = box.el;
  if (
    el === null ||
    (box.kind !== 'block' && box.kind !== 'flex') ||
    box.isFloat ||
    isInlineLevel(box) ||
    style.height !== AUTO ||
    style.heightKeyword !== null ||
    style.heightSize !== null ||
    boxRatio(box) !== null ||
    style.position === 'absolute' ||
    style.position === 'fixed' ||
    style.writingMode !== 'horizontal-tb'
  ) {
    return null;
  }
  const parent = box.parent;
  if (parent === null) return null;
  if (isRootElement(el)) {
    if (parent.parent !== null) return null;
    const viewport = box.percentHeightBase;
    if (!Number.isFinite(viewport)) return null;
    return Math.max(0, viewport - box.marginTop - box.marginBottom);
  }
  if (tagOf(el) !== 'body' || !parent.el || !isRootElement(parent.el)) {
    return null;
  }
  const inside = percentBaseInside(parent);
  if (!Number.isFinite(inside)) return null;
  return Math.max(0, inside - box.marginTop - box.marginBottom);
}

/** What the quirk would hand a box whose `height` is a percentage, where
 *  its containing block's height is `auto` (`quirkBase`): kept apart from
 *  `percentHeightBase`, since only such a box takes it — its children
 *  through it, and its `min-height` through it — and a box whose height is
 *  no percentage has no containing block of the quirk's (WPT's
 *  quirks/percentage-height-quirk-min-height-002). */
const QUIRK_BASE = new WeakMap<Box, number>();

export function percentBaseInside(box: Box): number {
  if (box === unsized) return NaN;
  const flexed = FLEXED_HEIGHT.get(box);
  if (flexed !== undefined) return flexed;
  const inset = INSET_HEIGHT.get(box);
  if (inset !== undefined) return inset;
  if (!box.el && !box.pseudo) return box.percentHeightBase;
  const resolved = specifiedHeight(box);
  if (resolved === null) {
    // the height a quirks-mode document's root element or body fills is
    // definite, as a browser takes it (`quirkFill`)
    const fill = quirkHeights.any ? quirkFill(box) : null;
    if (fill !== null) return Math.max(0, fill - box.verticalExtra);
    // a height `aspect-ratio` gives from a width is as definite as the width
    const ratio = ratioHeight(box);
    if (ratio === null) return NaN;
    return Math.max(
      0,
      clampHeight(box, ratio + box.verticalExtra) - box.verticalExtra,
    );
  }
  const set = Math.max(0, resolved);
  const borderBox =
    box.style.boxSizing === 'border-box'
      ? Math.max(set, box.setExtraY)
      : set + box.setExtraY;
  return Math.max(0, clampHeight(box, borderBox) - box.verticalExtra);
}

/**
 * The content height an absolute box's offsets leave it, where both down
 * are set and its height is `auto`: definite, as a height of its own is
 * (CSS Position 3, 4.1; CSS Sizing 3, 3.1), so a percentage in it resolves
 * against it — a canvas `height: 100%` in it is as tall as it and as wide
 * as its ratio makes that, and the box shrinks to fit that width (WPT's
 * css-sizing/intrinsic-percent-replaced-007). Set as the box is placed,
 * before its width is measured.
 */
const INSET_HEIGHT = new WeakMap<Box, number>();

/** Whether anything in a box takes a percentage of a height, or `stretch`s
 *  to it: what a height a flex or grid layout makes definite changes. Kept
 *  for the tree's life. */
export function percentHeightsIn(box: Box): boolean {
  let found = PERCENT_HEIGHTS.get(box);
  if (found === undefined) {
    found = false;
    // a column's basis is a height too
    const column =
      box.kind === 'flex' &&
      !box.style.grid &&
      box.style.flexDirection.startsWith('column');
    for (const child of box.children) {
      const style = child.style;
      if (
        isPct(style.height) ||
        isPct(style.minHeight) ||
        (style.maxHeight !== 'none' && isPct(style.maxHeight)) ||
        // `stretch` is what is left of that height (CSS Sizing 4, 6.1)
        style.heightKeyword === 'stretch' ||
        style.minHeightKeyword === 'stretch' ||
        style.maxHeightKeyword === 'stretch' ||
        (column && style.flexBasis !== 'content' && isPct(style.flexBasis)) ||
        percentHeightsIn(child)
      ) {
        found = true;
        break;
      }
    }
    PERCENT_HEIGHTS.set(box, found);
  }
  return found;
}

const PERCENT_HEIGHTS = new WeakMap<Box, boolean>();

/** Whether a box is moved by a percentage of its containing block's height:
 *  a relative or a sticky one's `top` or `bottom`. */
export function percentInset(box: Box): boolean {
  const { position, top, bottom } = box.style;
  return (
    (position === 'relative' || position === 'sticky') &&
    (isPct(top) || isPct(bottom))
  );
}

/** Whether anything in a box takes a percentage of a height or is moved by
 *  one: what is laid out again in a height that is made definite. */
export function takesPercentHeights(box: Box): boolean {
  return percentHeightsIn(box) || percentInsetsIn(box);
}

function percentInsetsIn(box: Box): boolean {
  let found = PERCENT_INSETS.get(box);
  if (found === undefined) {
    found = box.children.some((at) => percentInset(at) || percentInsetsIn(at));
    PERCENT_INSETS.set(box, found);
  }
  return found;
}

const PERCENT_INSETS = new WeakMap<Box, boolean>();

/**
 * A box's own height, where it has one, as `box-sizing` measures it: a
 * length, a percentage of a height that resolves, or `stretch`'s, and else
 * none, which is `auto`.
 */
function specifiedHeight(box: Box): number | null {
  const style = box.style;
  if (style.heightKeyword === 'stretch') {
    const outer = stretchHeight(box);
    if (outer === null) return null;
    return style.boxSizing === 'border-box'
      ? outer
      : Math.max(0, outer - box.setExtraY);
  }
  if (quirkHeights.any && box.kind === 'table-cell') {
    const quirk = quirkCellHeight(box);
    if (quirk !== null) return quirk;
  }
  return resolveOrNull(style.height, box.percentHeightBase);
}

/** The table cell height box sizing quirk (Quirks Mode Standard 3): a cell's
 *  length `height` is its border box's in a quirks-mode document, whatever
 *  its `box-sizing`, as pages and mail written without a doctype have it.
 *  So a content box's is that less its padding and border; null for a cell
 *  the quirk changes nothing of. */
function quirkCellHeight(box: Box): number | null {
  const { height, boxSizing } = box.style;
  if (typeof height !== 'number' || boxSizing === 'border-box') return null;
  return Math.max(0, height - box.setExtraY);
}

/** Where an absolutely positioned box's `stretch` height starts in its
 *  containing block: its `top`, or its static position where it has
 *  neither offset (`layoutPositioned`). */
const STRETCH_TOP = new WeakMap<Box, number>();

/**
 * A replaced box's `stretch` sizes, which `sizeReplaced` knows nothing of:
 * the width it was given for one across, the height its offsets leave for
 * one down, and through its ratio, the other where that is `auto`.
 */
function stretchReplaced(
  box: Box,
  across: number | null,
  containingWidth: number,
  /** The border-box height an explicit `align-self: stretch` fills. */
  filled: number | null = null,
): void {
  const style = box.style;
  const down = style.heightKeyword === 'stretch' ? stretchHeight(box) : filled;
  if (across === null && down === null) return;
  if (across !== null) box.width = across;
  if (down !== null) box.height = clampHeight(box, down);
  if (across !== null && down === null && style.height === AUTO) {
    const tall = heightThroughRatio(box, across);
    if (tall !== null) box.height = clampHeight(box, tall);
  } else if (down !== null && across === null && style.width === AUTO) {
    const wide = widthThroughRatio(box, box.height);
    if (wide !== null) box.width = clampWidth(box, wide, containingWidth);
  }
}

/**
 * The border-box height `stretch` makes of a box (CSS Sizing 3, 4.2): what
 * its margins leave of the height its percentages are of, where that is
 * definite, and else none. A margin of an in-flow block that its parent's
 * border or padding does not part from the parent's edge, in a parent that
 * is no formatting context of its own, counts as none, as the margin would
 * collapse with the parent's.
 */
export function stretchHeight(box: Box): number | null {
  // a row's flex item, of the line it is on once that is sized
  // (`stretchLimitsOnLines`)
  const line = LINE_HEIGHT.get(box);
  if (line !== undefined) {
    return Math.max(box.verticalExtra, line - box.marginTop - box.marginBottom);
  }
  const base = box.percentHeightBase;
  if (!Number.isFinite(base)) return null;
  const style = box.style;
  if (style.position === 'absolute' || style.position === 'fixed') {
    // what its offsets leave of its containing block, an `auto` one none
    // — or its static position, where both are (`layoutPositioned`)
    const top = STRETCH_TOP.get(box) ?? resolveOrNull(style.top, base) ?? 0;
    const bottom = resolveOrNull(style.bottom, base) ?? 0;
    return Math.max(
      box.verticalExtra,
      base - top - bottom - box.marginTop - box.marginBottom,
    );
  }
  const parent = box.parent;
  const inFlow =
    parent !== null &&
    !box.outOfFlow &&
    !box.isFloat &&
    box.kind !== 'replaced' &&
    !isInlineLevel(box) &&
    !establishesBFC(parent);
  const top = inFlow && startEdge(parent) === 0 ? 0 : box.marginTop;
  const bottom = inFlow && endEdge(parent) === 0 ? 0 : box.marginBottom;
  return Math.max(box.verticalExtra, base - top - bottom);
}

/**
 * The content height a flex or grid layout made definite for an item — a
 * stretched item's, a flexed one's in a container of a definite height (CSS
 * Flexbox 9.8), a grid item's stretched down its area (CSS Grid 1, 11.1) —
 * which what is in it takes its percentages of, and which an item that is
 * a flex or grid container itself lays its own items out in, and a table
 * shares out among its rows. Set by `flex.ts` and `css-grid.ts` for the
 * item's own layout alone, and by `layoutPositioned` for an absolute box's
 * between two offsets.
 */
/** How far below its top border edge the margins end that collapse
 *  through an empty child of a scroll container (CSS 2.1, 8.3.1), those
 *  before it with them: what its margin box reaches in the container's
 *  in-flow bounds, as Blink counts it (`reachOf`, its block-end margin the
 *  margin strut after it; css-overflow/scrollable-overflow-self-collapsing).
 *  The box sits past the margins before it, and its own margins would have
 *  reached past where those collapsed with them end. */
export const COLLAPSED_END = new WeakMap<Box, number>();

export const FLEXED_HEIGHT = new WeakMap<Box, number>();

/**
 * The content height a flex layout gave an item without making it definite:
 * flexed along a column that has no height of its own, which 9.8 leaves
 * indefinite. An item that is a flex or grid container lays its own items
 * out in it all the same — it is its used size (9.7) — as a table shares
 * it among its rows, and nothing in it takes a percentage of it. Set by
 * `flex.ts` for the item's own layout alone.
 */
export const USED_HEIGHT = new WeakMap<Box, number>();

/**
 * A table a grid or a flex layout gives its width, whose `auto` width is
 * then the one it is laid out at. `normal` stretches any grid item but a
 * replaced one across its area (CSS Grid 1, 6.2), and a flex item across a
 * column's line (CSS Flexbox 9.4, step 11), a table among them; and a flex
 * item along a row is the size the line flexed it to (9.7) — where in a
 * block's flow a table's `auto` width is its columns' (CSS 2.1 17.5.2;
 * Blink leaves tables out of the boxes a block stretches, `space_utils.cc`,
 * and stretches them in a grid, `grid_item.cc`, and a flex box). Set by
 * `css-grid.ts` and `flex.ts` for the item's own layout alone, and never
 * while its widths are measured.
 */
export const STRETCHED_ACROSS = new WeakSet<Box>();

/** The height of the line a row's flex item is on, where its `min-height`
 *  or `max-height` is `stretch`, which its own layout stretches to
 *  (`stretchHeight`): set by the flex layout once the line is sized. */
export const LINE_HEIGHT = new WeakMap<Box, number>();

/** The width of the line of a column that wraps, which a flex item's
 *  `min-width` or `max-width` of `stretch` is of: `flex.ts` sets it once
 *  the lines are sized (`stretchWidthsOnLines`), for the item's layout. */
export const LINE_WIDTH = new WeakMap<Box, number>();

/**
 * Hand a box's children the height their percentages resolve against —
 * through inline boxes, which are no containing block, to the inline-block
 * or image in them. Nearly every box has none to give, and its children
 * hold NaN until it has, so it visits them only when there is a height, or
 * was one on the last pass: visiting every child of every block on every
 * pass cost more than laying out a table.
 */
function givePercentBase(box: Box, base: number): void {
  // a cell of a table with a height of its own hands the scroll containers
  // it holds that take a percentage of its height, while that height is not
  // known, a base of nothing: they are as tall as their least height, as
  // Blink sizes them (`IsRestrictedBlockSizeTableCellChild`, CSS Tables 3,
  // row layout), where taken as `auto` such a list was as tall as all it
  // scrolls and its row with it (WPT's percentage-sizing-of-table-cell-007)
  if (
    box.kind === 'table-cell' &&
    Number.isNaN(base) &&
    restrictedCell(box) &&
    box.children.some(sizedToLeast)
  ) {
    box.gavePercentBase = true;
    for (const child of box.children) {
      child.percentHeightBase = sizedToLeast(child) ? 0 : NaN;
      if (child.kind === 'inline') handPercentBase(child, NaN);
    }
    return;
  }
  if (quirkHeights.any) {
    const quirk = Number.isNaN(base) ? quirkBase(box) : base;
    if (!Number.isNaN(quirk) || box.gavePercentBase) {
      box.gavePercentBase = !Number.isNaN(quirk);
      handQuirkBase(box, base, quirk);
      return;
    }
  }
  const given = !Number.isNaN(base);
  if (!given && !box.gavePercentBase) return;
  box.gavePercentBase = given;
  handPercentBase(box, base);
}

/** `handPercentBase` in a quirks-mode document: the quirk's base for each
 *  child, and its percentage base too where its height is a percentage
 *  and its containing block gave none (`quirkBase`). */
function handQuirkBase(box: Box, base: number, quirk: number): void {
  for (const child of box.children) {
    QUIRK_BASE.set(child, quirk);
    child.percentHeightBase =
      Number.isNaN(base) && isPct(child.style.height) ? quirk : base;
    if (child.kind === 'inline') handQuirkBase(child, base, quirk);
  }
}

/** Whether a cell is in a table with a height of its own, of any kind but
 *  `auto`, which Blink calls a restricted block size
 *  (`is_table_block_size_specified`). */
function restrictedCell(cell: Box): boolean {
  for (let at = cell.parent; at; at = at.parent) {
    if (at.kind === 'table') {
      return at.style.height !== AUTO || at.style.heightKeyword !== null;
    }
    if (at.kind !== 'table-row' && at.kind !== 'table-row-group') return false;
  }
  return false;
}

/** Whether a child of such a cell is sized to its least height while the
 *  cell's is not known: an element's block container that scrolls down and
 *  takes a percentage of the cell's height (`givePercentBase`). */
function sizedToLeast(child: Box): boolean {
  if (child.el === null || (child.kind !== 'block' && child.kind !== 'flex')) {
    return false;
  }
  const style = child.style;
  return (
    isPct(style.height) &&
    style.writingMode === 'horizontal-tb' &&
    (style.overflowY === 'auto' || style.overflowY === 'scroll')
  );
}

function handPercentBase(box: Box, base: number): void {
  for (const child of box.children) {
    // a caption is around the table, whose height is none of its
    // containing block's (csswg-drafts#4676)
    child.percentHeightBase = child.kind === 'table-caption' ? NaN : base;
    if (child.kind === 'inline') handPercentBase(child, base);
  }
}

/**
 * The content height `aspect-ratio` gives a box whose height is `auto`, from
 * its width (CSS Sizing 4, 5.1): the ratio is of the box its `box-sizing`
 * names, which is the border box in everything Tailwind writes. Null where
 * it has none, or a height of its own; a replaced box is sized apart.
 */
export function ratioHeight(box: Box): number | null {
  const ratio = boxRatio(box);
  if (!ratio) return null;
  if (resolveOrNull(box.style.height, box.percentHeightBase) !== null) {
    return null;
  }
  return ratio.border
    ? Math.max(0, box.width / ratio.ratio - box.verticalExtra)
    : Math.max(
        0,
        (box.width - box.setExtraX) / ratio.ratio +
          box.setExtraY -
          box.verticalExtra,
      );
}

/**
 * A box's `aspect-ratio` where it is not replaced, and whether it is of its
 * border box — a ratio written alone under `box-sizing: border-box` — or
 * of its content box, as one written `auto` with it is whatever the
 * `box-sizing` (CSS Sizing 4, 5.1).
 */
export function boxRatio(box: Box): { ratio: number; border: boolean } | null {
  const aspect = box.style.aspectRatio;
  if (!aspect || box.kind === 'replaced' || !(aspect.ratio > 0)) return null;
  return {
    ratio: aspect.ratio,
    border: box.style.boxSizing === 'border-box' && !aspect.auto,
  };
}

/** A border-box height through a box's ratio into its border-box width,
 *  or null where the box has no ratio of its own. */
export function widthFromHeight(box: Box, height: number): number | null {
  const ratio = boxRatio(box);
  return ratio ? acrossRatio(box, ratio, height) : null;
}

/** A replaced element's ratio: its `aspect-ratio`, unless that says `auto`
 *  and it has one of its own, as `sizeReplaced` takes it. */
export function replacedRatio(box: Box): number {
  const own = ownIntrinsic(box);
  const aspect = box.style.aspectRatio;
  const natural = own ? own.ratio : 0;
  return aspect && !(aspect.auto && natural > 0) ? aspect.ratio : natural;
}

/**
 * A replaced element's own size and ratio, as layout is to read them: its
 * content's, or under size containment none but the size
 * `contain-intrinsic-size` gives it (CSS Containment 2, 3.2) — which is how
 * HTML lays out an image whose `sizes` is `auto`, so that the candidate its
 * width picks cannot change that width. Every reader in layout goes
 * through this, the flex item's least size and basis among them.
 */
export function ownIntrinsic(box: Box): Intrinsic | null {
  if (!contained(box, CONTAIN_SIZE)) {
    const own = box.intrinsic;
    const viewed =
      !own || !box.style.objectViewBox ? own : viewedIntrinsic(box, own);
    // in a frame of a writing mode its width is down the frame and its
    // height across it, as what is laid out there is turned a quarter, and
    // in a frame turned back in one it is as it was
    // — an image's, a frame's and a drawing's, which are of the page; a
    // control's is the size it takes in its own flow, set as it runs
    const turned =
      viewed &&
      framed.any &&
      TURNED_KINDS.has(box.replaced) &&
      quarterTurnsOf(box) % 2 === 1
        ? turnedIntrinsic(viewed)
        : viewed;
    return turned && contained(box, CONTAIN_INLINE_SIZE)
      ? inlineContained(box, turned)
      : turned;
  }
  // a drop-down's arrow and line are its own and not its content's: what it
  // measures with no options in it (`measureControl`)
  const kept = box.replaced === 'select' ? box.intrinsic : null;
  return {
    width: intrinsicContained(box, 'width') ?? kept?.width ?? 0,
    height: intrinsicContained(box, 'height') ?? kept?.height ?? 0,
    ratio: 0,
    missing: 0,
  };
}

/**
 * A replaced element's own size under inline-size containment (CSS
 * Containment 2, 3.2): its size along its inline axis is as though it had
 * no content — its `contain-intrinsic-size` there, or nothing — and along
 * its block axis its own, with no ratio between them, as Blink, Gecko and
 * WebKit size a `<video>` 0 by 150. The inline axis is across what is laid
 * out, in a frame of a vertical writing mode too, whose layout is turned;
 * one vertical in a horizontal flow has it down.
 */
function inlineContained(box: Box, own: Intrinsic): Intrinsic {
  const style = box.style;
  const across =
    style.writingMode === 'horizontal-tb' ||
    (framed.any && quarterTurnsOf(box) % 2 === 1);
  return across
    ? {
        ...own,
        width: intrinsicContained(box, 'width') ?? 0,
        ratio: 0,
        missing: own.missing & ~1,
      }
    : {
        ...own,
        height: intrinsicContained(box, 'height') ?? 0,
        ratio: 0,
        missing: own.missing & ~2,
      };
}

/** The replaced elements whose natural size is turned in a frame. */
const TURNED_KINDS: ReadonlySet<Box['replaced']> = new Set([
  'image',
  'frame',
  'svg',
]);

/** A replaced element's own size as a frame of a writing mode has it, turned
 *  a quarter: its width and its height, and what it lacks of them, swapped,
 *  and its ratio the other way up. */
function turnedIntrinsic(own: Intrinsic): Intrinsic {
  return {
    width: own.height,
    height: own.width,
    missing: ((own.missing & 1) << 1) | ((own.missing & 2) >> 1),
    ratio: own.ratio ? 1 / own.ratio : 0,
  };
}

/**
 * Where a replaced element's `object-view-box` is in its content (CSS
 * Images 5, 6.6), in the device pixels of its natural size, or null where
 * it has none to stand for: no view box, one of no area, content with no
 * natural size to resolve it in — an SVG with no width or height — or a
 * frame, whose 300 by 150 is a default and no size of its content's.
 */
export function viewBoxOf(
  box: Box,
): { x: number; y: number; width: number; height: number } | null {
  const view = box.style.objectViewBox;
  const own = box.intrinsic;
  if (!view || !own || own.missing || !(own.width > 0 && own.height > 0)) {
    return null;
  }
  if (box.replaced !== 'image' && !(box.replaced === 'frame' && own.ratio)) {
    return null;
  }
  return viewBoxIn(view, own.width, own.height);
}

/** The natural size a view box gives: its own, and its ratio (`viewBoxOf`),
 *  kept by the box while its content's size and its view box stand. */
const VIEWED = new WeakMap<
  Box,
  { from: Intrinsic; view: ObjectViewBox; out: Intrinsic }
>();

function viewedIntrinsic(box: Box, own: Intrinsic): Intrinsic {
  const view = box.style.objectViewBox!;
  const kept = VIEWED.get(box);
  if (kept && kept.from === own && kept.view === view) return kept.out;
  const at = viewBoxOf(box);
  const out = at
    ? {
        width: at.width,
        height: at.height,
        missing: 0,
        ratio: at.width / at.height,
      }
    : own;
  VIEWED.set(box, { from: own, view, out });
  return out;
}

/** A border-box height through any box's ratio into its border-box width
 *  — a replaced element's is of its content box — or null where it has
 *  none. */
export function widthThroughRatio(box: Box, height: number): number | null {
  if (box.kind !== 'replaced') return widthFromHeight(box, height);
  const ratio = replacedRatio(box);
  return ratio > 0
    ? Math.max(0, height - box.verticalExtra) * ratio + box.horizontalExtra
    : null;
}

/** A border-box width through any box's ratio into its border-box height,
 *  or null where it has none. */
export function heightThroughRatio(box: Box, width: number): number | null {
  if (box.kind !== 'replaced') return heightFromWidth(box, width);
  const ratio = replacedRatio(box);
  return ratio > 0
    ? Math.max(0, width - box.horizontalExtra) / ratio + box.verticalExtra
    : null;
}

/** A border-box width through a box's ratio into its border-box height,
 *  or null where the box has no ratio of its own. */
export function heightFromWidth(box: Box, width: number): number | null {
  const ratio = boxRatio(box);
  if (!ratio) return null;
  return ratio.border
    ? width / ratio.ratio
    : Math.max(0, width - box.setExtraX) / ratio.ratio + box.setExtraY;
}

/** A border-box height through a box's ratio into its border-box width. */
function acrossRatio(
  box: Box,
  ratio: { ratio: number; border: boolean },
  height: number,
): number {
  return ratio.border
    ? height * ratio.ratio
    : Math.max(0, height - box.setExtraY) * ratio.ratio + box.setExtraX;
}

/**
 * The border-box width `aspect-ratio` gives a box whose width is `auto`
 * from a height of its own, within its least and greatest heights (CSS
 * Sizing 4, 5.1): a block is that wide, not as wide as its room — and so
 * is one whose width is its content's, `min-content` or `fit-content`, as
 * its content is that height through its ratio (5.3). Null where it has
 * no ratio, no height or a length for a width.
 */
export function ratioWidth(
  box: Box,
  /** Whether a width of its own is one that no size can be taken from, as a
   *  percentage of nothing is. */
  noWidth = box.style.width === AUTO,
): number | null {
  const ratio = boxRatio(box);
  const style = box.style;
  if (!ratio || !noWidth) return null;
  // a length, a percentage that resolves, or `stretch`'s
  const set = specifiedHeight(box);
  if (set === null) return null;
  const outer = clampHeight(
    box,
    style.boxSizing === 'border-box'
      ? Math.max(set, box.setExtraY)
      : set + box.setExtraY,
  );
  return acrossRatio(box, ratio, outer);
}

/**
 * The border-box width a box's ratio makes of a height it has, where nothing
 * else says how wide it is: one of its own, or one what holds it gives it
 * (`heightGiven`), which is as good as one of its own (CSS Sizing 4, 5.1). A
 * replaced box's comes through its natural ratio. Null where it has neither
 * a ratio nor a height.
 */
function widthOfItsHeight(box: Box): number | null {
  if (box.kind === 'replaced') {
    const given = heightGiven(box);
    const width = given === null ? null : widthThroughRatio(box, given);
    return width === null
      ? null
      : width - box.horizontalExtra + extraInNoRoom(box);
  }
  if (!boxRatio(box)) return null;
  const given = heightGiven(box);
  return given === null ? ratioWidth(box, true) : widthThroughRatio(box, given);
}

/**
 * The border-box height what holds a box gives it, where that is known while
 * the box's width is being found, and null where it is not: a grid's rows
 * (`percentHeightBase`, once they are sized), or a row of a flex box that
 * stretches it down a height of its own (CSS Flexbox 9.8), which a height it
 * is given makes it have in turn, down any number of them. Down a column, or
 * a row that wraps, no height says what one item is given.
 */
export function heightGiven(box: Box): number | null {
  const parent = box.parent;
  if (parent === null) return null;
  if (parent.style.grid) return heightInArea(box, box.percentHeightBase, true);
  if (!flexItems(parent) || !oneLineRow(parent.style)) return null;
  const room = heightInside(parent);
  return Number.isFinite(room) ? heightInArea(box, room, true) : null;
}

/** The height a box holds what it holds in, where something says one. */
function heightInside(box: Box): number {
  if (FLEXED_HEIGHT.has(box)) return FLEXED_HEIGHT.get(box)!;
  const given = heightGiven(box);
  return given === null
    ? percentBaseInside(box)
    : Math.max(0, given - box.verticalExtra);
}

/**
 * An item's border-box height in a height it may stretch down, before it is
 * laid out: a height of its own, a percentage of `room` where that has a
 * size, or `room` where `stretch` stretches it down it, its own `align-self`
 * or its grid's or flex box's `align-items`. Null where it has none, which is
 * where its height is its content's.
 *
 * `normal` is `stretch` to a grid item with no natural size, and to one with
 * a ratio where its width is not stretched as well: it cannot be both, and a
 * box asked how wide it comes is stretched down its area, whatever it is
 * then drawn at. So `normalStretches` is the caller's to say.
 */
export function heightInArea(
  box: Box,
  room: number,
  normalStretches: boolean,
): number | null {
  const style = box.style;
  // a least or a greatest height of the content's is what is replaced's
  // own height, which it has before it is laid out: left out, a canvas
  // `height: 0; min-height: max-content` in a grid was no height, and its
  // ratio made it no width (WPT's css-sizing/
  // keyword-sizes-for-intrinsic-contributions-002)
  const content = box.kind === 'replaced' ? ownContentHeight(box) : NaN;
  const own = resolveOrNull(style.height, room);
  if (own !== null && Number.isFinite(own)) {
    return clampHeight(
      box,
      style.boxSizing === 'border-box'
        ? Math.max(own, box.setExtraY)
        : own + box.setExtraY,
      content,
    );
  }
  if (stretchedDown(box, normalStretches) && Number.isFinite(room)) {
    const left = room - box.marginTop - box.marginBottom;
    const height = Math.max(left, box.verticalExtra);
    const sized = style.heightSize;
    return clampHeight(
      box,
      sized
        ? sizedBy(sized, height, box.setExtraY, style.boxSizing, room)
        : height,
      content,
    );
  }
  return null;
}

/** What is replaced's own height as a border box, where it has one: its
 *  content's, which a keyword of it is. NaN where it has none. */
function ownContentHeight(box: Box): number {
  const own = ownIntrinsic(box);
  return own && !(own.missing & 2) ? own.height + box.verticalExtra : NaN;
}

/** Whether an item stretches down what holds it (`heightInArea`): by its
 *  alignment, or a height of `stretch`, which needs none. */
function stretchedDown(box: Box, normalStretches: boolean): boolean {
  const style = box.style;
  if (style.marginTop === AUTO || style.marginBottom === AUTO) return false;
  if (style.heightKeyword === 'stretch') return true;
  // and no alignment stretches an item down the lanes it stacks in (CSS Grid
  // 3, 6.4)
  const around = box.parent?.style;
  if (around?.gridLanes && !lanesAreRows(around)) return false;
  const align =
    style.alignSelf === AUTO ? box.parent?.style.alignItems : style.alignSelf;
  return (
    style.height === AUTO &&
    !style.heightKeyword &&
    (align === 'stretch' ||
      (align === 'normal' && normalStretches && box.kind !== 'replaced'))
  );
}

/** Whether a box's own height, least or greatest, is a percentage. */
export function percentOwn(box: Box): boolean {
  const style = box.style;
  return (
    isPct(style.height) ||
    isPct(style.minHeight) ||
    (style.maxHeight !== 'none' && isPct(style.maxHeight))
  );
}

/**
 * Whether a box's width can turn on a height it is given: it has a ratio, or
 * a row of a flex box or a grid stretches something that has one down it, or
 * a percentage of it reaches one. Kept for the tree's life, as
 * `percentHeightsIn` is. This is what keeps the question from every box that
 * has no ratio anywhere in it, and from an image of a height of its own.
 */
export function takesHeight(box: Box): boolean {
  const style = box.style;
  if (
    (typeof style.width !== 'number' ||
      style.minWidthKeyword !== null ||
      style.maxWidthKeyword !== null) &&
    (box.kind === 'replaced' ? replacedRatio(box) > 0 : boxRatio(box))
  ) {
    return true;
  }
  return handsHeightOn(box);
}

/**
 * Whether a height given to a box moves an item in it, for a stretch that may
 * leave the box as tall as it was: a row of a flex box is laid out again to
 * see where its items stretch to, which most of the time is where they are, so
 * that is worked out first, down any row inside it. A grid as tall as it was
 * has its rows, and has asked them already. Laid out to see, each level of a
 * nesting laid out what it held twice.
 */
export function itemsTakeHeight(
  box: Box,
  height: number,
  ctx: LayoutContext,
): boolean {
  if (!handsHeightOn(box) || !flexItems(box)) return false;
  FLEXED_HEIGHT.set(box, Math.max(0, height - box.verticalExtra));
  try {
    for (const child of box.children) {
      if (child.kind === 'text' || child.kind === 'break') continue;
      if (!takesHeight(child)) continue;
      if (handsHeightOn(child)) {
        const given = heightGiven(child);
        if (given === null) continue;
        const wide = widestOf(child, ctx);
        if (Math.abs(wide - child.width) > 0.01) return true;
        if (itemsTakeHeight(child, given, ctx)) return true;
        continue;
      }
      const width = widthOfItsHeight(child);
      if (width !== null && Math.abs(width - child.width) > 0.01) return true;
    }
    return false;
  } finally {
    FLEXED_HEIGHT.delete(box);
  }
}

/** Whether something in a box takes a height it is given (`takesHeight`),
 *  which only that box's content can be asked for. */
function handsHeightOn(box: Box): boolean {
  let found = TAKES_HEIGHT.get(box);
  if (found === undefined) {
    // the root of an orthogonal flow is as wide as its frame comes to at
    // the inline size its height gives it, which a shorter one wraps into
    // more lines across: its width turns on its height (CSS Writing Modes
    // 4, 7.3; WPT's css-flexbox/dynamic-orthogonal-flex-item)
    // Only along a flex box's row: a grid sizes such an item's tracks its
    // own way, and taken as a height's at each level, a dozen grids around
    // one laid it out three times as often
    found =
      framed.any &&
      FRAMES.has(box) &&
      !!box.parent &&
      flexItems(box.parent) &&
      !box.parent.style.grid;
    if (!found && box.kind !== 'replaced') {
      const handsOn =
        box.style.grid || (flexItems(box) && oneLineRow(box.style));
      for (const child of box.children) {
        if (child.kind === 'text' || child.kind === 'break') continue;
        if (
          ((handsOn && stretchedDown(child, true)) || percentOwn(child)) &&
          takesHeight(child)
        ) {
          found = true;
          break;
        }
      }
    }
    TAKES_HEIGHT.set(box, found);
  }
  return found;
}

const TAKES_HEIGHT = new WeakMap<Box, boolean>();

/** Whether something in a box takes a percentage of its height, or is an
 *  orthogonal flow stretched down it, and a width from that, which a height
 *  of the box's own that moves changes the content's width by. */
function handsPercentOn(box: Box): boolean {
  let found = HANDS_PERCENT.get(box);
  if (found === undefined) {
    found = false;
    if (box.kind !== 'replaced') {
      // or an orthogonal item a row of it stretches down its height, which
      // moves with it as a percentage of it does, and whose lines wrap in it
      // (WPT's css-flexbox/dynamic-orthogonal-flex-item). Not an item with a
      // ratio: what it is stretched to is worked out with the row, and taken
      // as a measure moved a generated row's widths off Chromium's
      const handsOn =
        box.style.grid || (flexItems(box) && oneLineRow(box.style));
      for (const child of box.children) {
        if (child.kind === 'text' || child.kind === 'break') continue;
        const down =
          percentOwn(child) ||
          (handsOn &&
            framed.any &&
            FRAMES.has(child) &&
            stretchedDown(child, true));
        if (down && takesHeight(child)) {
          found = true;
          break;
        }
      }
    }
    HANDS_PERCENT.set(box, found);
  }
  return found;
}

const HANDS_PERCENT = new WeakMap<Box, boolean>();

/** What a box's content comes to at its widest at a height what holds it
 *  gives it, where something in it takes one, and else null. */
export function widestAtHeight(box: Box, ctx: LayoutContext): number | null {
  return handsHeightOn(box) && heightGiven(box) !== null
    ? widestOf(box, ctx)
    : null;
}

/** The same at its narrowest: what a flex item's automatic minimum is of,
 *  along a row that gives it a height. */
export function narrowestAtHeight(box: Box, ctx: LayoutContext): number | null {
  return handsHeightOn(box) && heightGiven(box) !== null
    ? narrowestOf(box, ctx)
    : null;
}

/**
 * A box measured as though it were `height` tall, its border box: what is in
 * it stretches down that, and takes its percentages of it. Kept by the height,
 * since each layout of its grid asks and rows seldom move: asked anew, an item
 * would be laid out twice in each, and none of it kept.
 */
function atHeight(
  box: Box,
  ctx: LayoutContext,
  height: number,
  available: number,
  apart: boolean,
): number {
  let kept = AT_HEIGHT.get(box);
  if (kept?.height !== height) {
    kept = { height, widest: -1, narrowest: -1 };
    AT_HEIGHT.set(box, kept);
  }
  const part = available === Infinity ? 'widest' : 'narrowest';
  if (kept[part] < 0) {
    FLEXED_HEIGHT.set(box, Math.max(0, height - box.verticalExtra));
    try {
      kept[part] = measureIntrinsicWidth(box, ctx, available, true);
    } finally {
      FLEXED_HEIGHT.delete(box);
    }
    if (!apart) forgetAround(box);
  }
  return kept[part];
}

const AT_HEIGHT = new WeakMap<
  Box,
  { height: number; widest: number; narrowest: number }
>();

/**
 * A `calc-size()` of `auto` as a least size, which on a box with a ratio is
 * worked out from its automatic minimum (CSS Values 5, 9; CSS Sizing 4, 5.2):
 * null where the least size is none of it.
 */
function autoLeast(
  keyword: ContentSize | null,
  sized: SizeOf | null,
): SizeOf | null {
  return !keyword && sized && (sized.calc || sized.size !== 0) ? sized : null;
}

/**
 * A width its ratio gave a box, no narrower than its content at its
 * narrowest where its least width is `auto` and it shows what overflows
 * it — the automatic minimum of a box with a ratio (5.2) — though no
 * wider for that than its greatest width.
 */
function ratioMinimum(
  box: Box,
  width: number,
  containingWidth: number,
  ctx?: LayoutContext,
): number {
  const style = box.style;
  const sized = autoLeast(style.minWidthKeyword, style.minWidthSize);
  if (
    !ctx ||
    (style.minWidth !== AUTO && !sized) ||
    style.minWidthKeyword ||
    scrollsAlong(style, 'x')
  ) {
    return width;
  }
  if (box.intrinsicMinContent < 0) {
    const saved = box.lines;
    box.intrinsicMinContent = measureIntrinsicWidth(
      box,
      ctx,
      MIN_CONTENT_PROBE,
    );
    box.lines = saved;
    resolveEdges(box, containingWidth);
  }
  const max =
    style.maxWidth === 'none'
      ? Infinity
      : (resolveOrNull(style.maxWidth, containingWidth) ?? Infinity) +
        (style.boxSizing === 'border-box' ? 0 : box.setExtraX);
  const least = Math.min(box.intrinsicMinContent, max);
  return Math.max(
    width,
    sized
      ? sizedBy(sized, least, box.setExtraX, style.boxSizing, containingWidth)
      : least,
  );
}

/** A table cell's height as its content came to, border box, apart from a
 *  height it sets: what `vertical-align` moves in the cell (`table.ts`). */
export const CELL_CONTENT = new WeakMap<Box, number>();

/**
 * An editing host with nothing in its flow is a line tall, its strut's, as
 * Blink and Gecko give one a line for its caret (`HasLineIfEmpty`; WPT's
 * css-ui/caret-shape-underscore-empty-001, where an empty `contenteditable`
 * of a width and a background was no height and drew nothing).
 */
function emptyHostLine(
  box: Box,
  height: number,
  fonts: FontsLike | null,
): number {
  if (height !== 0 || !fonts) return height;
  // a flex box or a grid as much as a block, and the frame of a vertical one
  const el = box.el ?? (FRAME_ROOTS.has(box) ? box.parent?.el : null);
  if (!el || (box.kind !== 'block' && box.kind !== 'flex')) return height;
  if (contained(box, CONTAIN_SIZE)) return height;
  for (const child of box.children) {
    if (!emptyInline(child)) return height;
  }
  if (!editingHost(el)) return height;
  const strut = strutOf(fonts, box.style);
  return strut.ascent + strut.descent;
}

/** Whether a box is nothing on a line: out of the flow, or an inline box
 *  with nothing else in it, as a `::before` of no content is. */
function emptyInline(box: Box): boolean {
  if (box.outOfFlow || box.isFloat) return true;
  return box.kind === 'inline' && box.children.every(emptyInline);
}

/** Whether `contenteditable` makes an element editable, and not its
 *  parent: an editing host (HTML 6.8.1). */
function editingHost(el: Element): boolean {
  const editable = (at: Element): boolean | null => {
    const v = at.attribs?.contenteditable;
    if (v === undefined) return null;
    const value = v.trim().toLowerCase();
    if (value === '' || value === 'true' || value === 'plaintext-only') {
      return true;
    }
    return value === 'false' ? false : null;
  };
  if (editable(el) !== true) return false;
  for (let at = el.parent; at && 'attribs' in at; at = at.parent) {
    const v = editable(at as Element);
    if (v !== null) return !v;
  }
  return true;
}

export function finishHeight(box: Box, contentHeight: number): void {
  // as though it held nothing, under size containment: but a grid's rows,
  // which are there with nothing in them (`emptyGrid`)
  if (heightContained(box)) {
    contentHeight =
      intrinsicContained(box, 'height') ??
      (box.style.grid ? GRID_TRACKS.get(box)?.empty?.height : undefined) ??
      0;
  }
  if (box.kind === 'table-cell') {
    CELL_CONTENT.set(box, contentHeight + box.verticalExtra);
  }
  // A table a flex or grid layout gave a height is as tall as that, or as
  // its rows where they need more, which `layoutTable` has shared it out
  // among — whatever height it has of its own, which the flex layout
  // started from (`layoutTable`)
  if (box.kind === 'table' && Number.isFinite(givenHeight(box))) {
    box.height = contentHeight + box.verticalExtra;
    return;
  }
  const set = specifiedHeight(box);
  // at least zero: a `calc()` may come to less
  const specified = set === null ? null : Math.max(0, set);
  const extra = box.verticalExtra;
  // the height an intrinsic limit is, as a border box
  let content = contentHeight + extra;
  if (specified !== null && box.kind === 'table') {
    // A table's height is a least one, which `layoutTable` has shared out
    // to its rows: one set shorter than they are leaves them their height
    // (CSS 2.1 17.5.3). Taken as the table's, it ended its background
    // over its rows, and a float after it went up beside them.
    const outer =
      box.style.boxSizing === 'border-box'
        ? specified
        : specified + box.setExtraY;
    box.height = Math.max(clampHeight(box, outer, content), content);
    // less what its rows taken out were given of it
    const gone = COLLAPSED_HEIGHT.get(box);
    if (gone) box.height = Math.max(content, box.height - gone);
    return;
  }
  if (specified === null && box.style.aspectRatio) {
    const ratio = ratioHeight(box);
    if (ratio !== null) {
      // the ratio's height, grown to what the box holds unless it clips it
      // or has a least height of its own (5.2: the automatic minimum of a
      // box with a ratio is its content, and `min-height: 0` is none)
      const { style } = box;
      const sizedLeast = autoLeast(style.minHeightKeyword, style.minHeightSize);
      const automatic =
        (style.minHeight === AUTO || sizedLeast !== null) &&
        style.minHeightKeyword === null &&
        !scrollsAlong(style, 'y');
      const least =
        automatic && sizedLeast
          ? sizedBy(
              sizedLeast,
              contentHeight + extra,
              box.setExtraY,
              style.boxSizing,
              box.percentHeightBase,
            ) - extra
          : contentHeight;
      contentHeight = automatic ? Math.max(ratio, least) : ratio;
      // and a keyword for a limit is the height the ratio makes of the
      // width, where only the automatic minimum is the content's (CSS
      // Sizing 4, 5.1, w3c/csswg-drafts#5032)
      content = ratio + extra;
    }
  }
  const height = specified ?? contentHeight;
  const borderBox =
    box.style.boxSizing === 'border-box' && specified !== null
      ? Math.max(height, box.setExtraY)
      : height + (specified !== null ? box.setExtraY : extra);
  // a `calc-size()` of that height, its content's or `stretch`'s (CSS
  // Values 5, 9)
  const sized = box.style.height === AUTO ? box.style.heightSize : null;
  const clamped = clampHeight(
    box,
    sized
      ? sizedBy(
          sized,
          borderBox,
          box.setExtraY,
          box.style.boxSizing,
          box.percentHeightBase,
        )
      : borderBox,
    content,
  );
  // a table is no shorter than its rows, whatever its greatest height
  // says, as it is no shorter than them for a height of its own (CSS
  // Tables 3, "computing the table height"): `max-height: 0` ended a
  // table's box at its padding, over its rows
  box.height = box.kind === 'table' ? Math.max(clamped, content) : clamped;
  // the root element fills the viewport and the body the root element in a
  // quirks-mode document (`quirkFill`)
  if (specified === null && quirkHeights.any) {
    let fill = quirkFill(box);
    // the body from where its margin put it, which one of what it holds may
    // have collapsed with, as Blink fills it (`CalculateQuirkyBodyMargin
    // BlockSum`): from its own margin alone, a first paragraph's larger one
    // made the document that much taller than its window
    if (fill !== null && !isRootElement(box.el!)) {
      const down = box.y - box.parent!.contentY;
      if (Number.isFinite(down))
        fill = Math.max(0, fill + box.marginTop - down);
    }
    if (fill !== null) box.height = Math.max(box.height, fill);
  }
  // in a row of columns a spanner ends, its part of that height
  const row = specified !== null && columned.any ? ROW_HEIGHT.get(box) : null;
  if (row) {
    const left = Math.max(0, box.height - row.consumed);
    box.height = row.last ? left : Math.min(content, left);
  }
}

/** The flex or grid box laid out as though it had no height of its own,
 *  to find its content's (`layoutFlexHeld`). */
let unsized: Box | null = null;

/** Whether a flex or grid box has a height of its own that a least or a
 *  greatest height of its content's holds, which no other layout has made
 *  definite for it. */
function heldByItsContent(box: Box): boolean {
  return (
    limitedByContent(box.style) &&
    specifiedHeight(box) !== null &&
    !FLEXED_HEIGHT.has(box) &&
    !USED_HEIGHT.has(box) &&
    !INSET_HEIGHT.has(box)
  );
}

/**
 * A flex or grid box whose own height a least or a greatest height of its
 * content's holds — `height: 200px; max-height: max-content` — laid out
 * twice: once as though it had no height, which is its content's height
 * (CSS Sizing 3, 5.2), and then at the height the limit leaves of its own,
 * which its items are placed and stretched in. Laid out once at its own
 * height, its items filled that, and the content's height a limit read was
 * that height again (WPT's flex-container-max-content-002.tentative, where
 * a box 200px tall held to its content stayed 210 where it is 45).
 */
function layoutFlexHeld(
  box: Box,
  ctx: LayoutContext,
  contentWidth: number,
): void {
  unsized = box;
  let content: number;
  try {
    givePercentBase(box, NaN);
    content = layoutFlex(box, ctx, contentWidth);
  } finally {
    unsized = null;
  }
  finishHeight(box, content);
  const held = Math.max(0, box.height - box.verticalExtra);
  FLEXED_HEIGHT.set(box, held);
  try {
    givePercentBase(box, held);
    layoutFlex(box, ctx, contentWidth);
  } finally {
    FLEXED_HEIGHT.delete(box);
  }
  finishHeight(box, content);
}

/** Whether a least or a greatest height is the content's: a keyword of
 *  it, `stretch` aside, which is the containing block's. */
function limitedByContent(style: ComputedStyle): boolean {
  return (
    (style.minHeightKeyword !== null && style.minHeightKeyword !== 'stretch') ||
    (style.maxHeightKeyword !== null && style.maxHeightKeyword !== 'stretch')
  );
}

/**
 * `height` within `min-height` and `max-height`, the minimum winning.
 * `content` is the box's content's height as a border box, which an
 * intrinsic limit is, and such a limit is none for a caller that does not
 * have it yet.
 */
export function clampHeight(box: Box, height: number, content = NaN): number {
  const style = box.style;
  let out = height;
  const base = box.percentHeightBase;
  const most = heightLimit(
    box,
    style.maxHeightKeyword,
    style.maxHeight === 'none' ? style.maxHeightSize : null,
    content,
  );
  if (most !== null) out = Math.min(out, most);
  // a percentage of a height nothing sets is zero for a minimum (CSS 2.1
  // 10.7), which leaves a `calc()` its pixels
  const min =
    style.minHeight === AUTO
      ? 0
      : resolve(style.minHeight, Number.isFinite(base) ? base : 0);
  const max =
    style.maxHeight === 'none' ? null : resolveOrNull(style.maxHeight, base);
  const extra = style.boxSizing === 'border-box' ? 0 : box.setExtraY;
  if (max !== null) out = Math.min(out, max + extra);
  if (min !== null) out = Math.max(out, min + extra);
  const least = heightLimit(
    box,
    style.minHeightKeyword,
    style.minHeight === AUTO ? style.minHeightSize : null,
    content,
  );
  if (least !== null) out = Math.max(out, least);
  // no shorter than its padding and borders, as `clampWidth` is no
  // narrower
  return Math.max(box.verticalExtra, out);
}

/** A `min-height` or a `max-height` that is no length, as a border box: a
 *  keyword's height, `stretch`'s where it has one, or a `calc-size()` of
 *  either, or of nothing where it has no keyword. Null where it is none. */
function heightLimit(
  box: Box,
  keyword: ContentSize | null,
  sized: SizeOf | null,
  content: number,
): number | null {
  if (!keyword && !sized) return null;
  const height =
    keyword === 'stretch' ? stretchHeight(box) : keyword ? content : 0;
  if (height === null || Number.isNaN(height)) return null;
  if (!sized) return height;
  return sizedBy(
    sized,
    height,
    box.setExtraY,
    box.style.boxSizing,
    box.percentHeightBase,
  );
}

/** Place a block-level box horizontally, honouring `margin: auto`. */
/** What `placeBlock` left for a block's `auto` margins, less than none
 *  where the box is too wide. No box keeps it in `marginLeft` and
 *  `marginRight`, which the flow reads as what is written; only
 *  `usedMargins` asks. */
const AUTO_ROOM = new WeakMap<Box, number>();

/** How far the floats beside a block with `auto` margins reach into its
 *  containing block from each side, left first, where they do: such a margin
 *  comes to all there is between the block and its containing block's edge,
 *  floats and all (csswg-drafts#9174; WPT's auto-margins-used-values-with-
 *  floats). Only `usedMargins` asks. */
const AUTO_BESIDE = new WeakMap<Box, [number, number]>();

/** What a flex item's `auto` margins came to, top first, each side's where
 *  it is one (`noteAutoMargins`): Yoga shares the room out and says nothing
 *  of it. Only `usedMargins` asks. */
export const FLEX_ROOM = new WeakMap<Box, [number, number, number, number]>();

function placeBlock(
  box: Box,
  contentLeft: number,
  y: number,
  containingWidth: number,
  /** Whether the containing block is right-to-left: its parent's, but for
   *  the root box, which has none (`layoutDocument`). */
  rtl = box.parent?.style.direction === 'rtl' || rootFromRight(box),
): void {
  const style = box.style;
  const leftAuto = style.marginLeft === AUTO;
  const rightAuto = style.marginRight === AUTO;
  const slack = containingWidth - box.width - box.marginLeft - box.marginRight;
  // what the width and the margins do not add up to goes to the margin at
  // the end: the right one, or in a right-to-left containing block the
  // left one, and a box too wide overflows there (CSS 2.1 10.3.3)
  // an alignment around it places a box its margins do not (HTML's
  // `<center>` and `align`)
  const aligned = leftAuto || rightAuto ? null : box.parent?.style.alignBlocks;
  let left = contentLeft + box.marginLeft;
  // In the unbounded room a shrink-to-fit probe lays a box out in, there is
  // no slack to share: half of an infinite one put an auto-margined box at
  // x = Infinity, and the pass after moved it from there by a finite amount
  // — NaN, which went up every ink bound above it and left a whole article
  // unpainted.
  if (!Number.isFinite(slack)) {
    box.x = left;
    box.y = y;
    return;
  }
  if (leftAuto || rightAuto) {
    AUTO_ROOM.set(box, slack);
    AUTO_BESIDE.delete(box);
  }
  // aligned by its `justify-self` where no margin is `auto`, which takes it
  // over (CSS Box Alignment 3, 6.1)
  const justified = leftAuto || rightAuto ? null : blockJustify(box);
  if (slack > 0) {
    if (leftAuto && rightAuto) left = contentLeft + slack / 2 + box.marginLeft;
    else if (justified !== null) {
      left += (rtl ? 1 - justified : justified) * slack;
    } else if (aligned) {
      if (aligned === 'center') left += slack / 2;
      else if (aligned === 'right') left += slack;
    } else if (leftAuto || (rtl && !rightAuto)) {
      left = contentLeft + slack + box.marginLeft;
    }
  } else if (
    justified !== null &&
    // past the start only where it says so (CSS Box Alignment 3, 4.4)
    (box.style.justifySelfText === 'auto'
      ? box.parent!.style.justifyItemsText
      : box.style.justifySelfText
    )?.startsWith('unsafe ')
  ) {
    left += (rtl ? 1 - justified : justified) * slack;
  } else if (rtl) {
    left = contentLeft + slack + box.marginLeft;
  }
  box.x = left;
  box.y = y;
}

/** The border-box width of an in-flow block-level box: the room its
 *  margins leave, a length, or an intrinsic size where `ctx` is there to
 *  measure it with. */
function blockWidth(
  box: Box,
  containingWidth: number,
  percentBase = containingWidth,
  ctx?: LayoutContext,
): number {
  const style = box.style;
  const available = containingWidth - box.marginLeft - box.marginRight;
  if (style.width === AUTO || cyclicWidth(style, percentBase)) {
    // a width its height gives it through its ratio
    const fromRatio = ratioWidth(box);
    if (fromRatio !== null) {
      const width = sizedWidth(box, fromRatio, percentBase);
      const clamped = clampWidth(box, width, percentBase, ctx);
      return ratioMinimum(box, clamped, percentBase, ctx);
    }
    const room = Math.max(0, available);
    const keyword =
      style.widthKeyword ?? (fitsContent(box) ? 'fit-content' : null);
    let width =
      keyword && ctx
        ? contentSizedWidth(box, ctx, keyword, room, percentBase)
        : ctx &&
            framed.any &&
            FRAMES.has(box) &&
            box.style.justifySelfText !== 'stretch' &&
            (!principal(box) || rootFromRight(box))
          ? framedWidth(box, FRAMES.get(box)!, ctx)
          : room;
    return clampWidth(
      box,
      transferredWidth(box, sizedWidth(box, width, percentBase)),
      percentBase,
      ctx,
      containingWidth,
    );
  }
  // at least zero: a `calc()` may come to less
  const specified = Math.max(0, resolve(style.width, percentBase, 0));
  const borderBox =
    style.boxSizing === 'border-box'
      ? Math.max(specified, box.setExtraX)
      : specified + box.setExtraX;
  return clampWidth(box, borderBox, percentBase, ctx, containingWidth);
}

/**
 * A border-box size a `calc-size()` makes of the one its keyword gives a
 * box, `border` that size as a border box (CSS Values 5, 9): `size` of it,
 * as the property measures it — its content box but under `box-sizing:
 * border-box` — with `plus` added, a percentage of `base`, and none of it
 * less than nothing.
 */
export function sizedBy(
  sized: SizeOf,
  border: number,
  extra: number,
  boxSizing: ComputedStyle['boxSizing'],
  base: number,
): number {
  const content = boxSizing !== 'border-box';
  const basis = content ? Math.max(0, border - extra) : border;
  const of = Number.isFinite(base) ? base : 0;
  const value = Math.max(
    0,
    sized.calc
      ? resolve(sizeAt(sized, basis), of)
      : sized.size * basis + resolve(sized.plus, of),
  );
  return content ? value + extra : Math.max(value, extra);
}

/** The border-box width a box's `width` makes of the one `auto` or its
 *  keyword gives it, where that is a `calc-size()` (CSS Values 5, 9). */
export function sizedWidth(box: Box, width: number, base: number): number {
  const { style } = box;
  if (!style.widthSize || style.width !== AUTO) return width;
  return sizedBy(style.widthSize, width, box.setExtraX, style.boxSizing, base);
}

/**
 * Whether a block-level box's `width: auto` is `fit-content` and not the
 * room its margins leave: a `<button>`'s, of which HTML's rendering section
 * says "If the computed value of 'inline-size' is 'auto', then the used
 * value is the fit-content inline size" (button layout, 15.5.3) — whatever
 * it is laid out as inside, a block, a flex box or a grid, as Blink leaves
 * it out of the boxes whose `auto` stretches
 * (`ShouldBlockContainerChildStretchAutoInlineSize`). Set `display: block`
 * to stand on a line of its own, a button was as wide as the line, where it
 * is as wide as its label. Not one a flex box, a grid or a pair of offsets
 * sizes, which stretch it still.
 *
 * Asked of every block: most are told from a button by the length of their
 * name.
 */
function fitsContent(box: Box): boolean {
  if (blockJustify(box) !== null) return true;
  if (box.el === null) return false;
  const n = box.el.name.length;
  // and a list box, a `<select>` that shows rows, which is as wide as its
  // options at any display, as a drop-down, a replaced box, is (WPT's
  // grid-lanes-contain-intrinsic-size-009). A customizable one is a box
  // like any, and fills its line (customizable-select-listbox-appearance-grid)
  if (n === 6 && box.el.name === 'select' && !box.pseudo) {
    return !BASE_SELECTS.has(box.el);
  }
  return (n === 6 || n === 5) && isButton(box);
}

/**
 * How far along the room its margins leave a block-level box in a block's
 * flow is set by its `justify-self`, or its parent's `justify-items`
 * through `auto` (CSS Box Alignment 3, 6.1), from the containing block's
 * inline start: null for `normal`, `stretch` and `legacy`, which leave it
 * filling the line as CSS 2.1 has it, and otherwise a fraction, the box
 * shrinking to fit. A baseline falls back to the start and a last baseline
 * to the end (4.2); `left` and `right` are the page's sides, and
 * `self-start` and `self-end` the box's own. Not for a box whose parent is
 * no block container: a flex or grid item is aligned by its own layout.
 */
function blockJustify(box: Box): number | null {
  const parent = box.parent;
  if (!parent || box.outOfFlow || box.isFloat) return null;
  if (parent.kind !== 'block' || parent.style.grid) return null;
  const mode = parent.style.writingMode;
  // a vertical flow is laid out in its frame, whose inline axis is this
  // one; a vertical block with no frame around it is laid out level
  const upright = mode !== 'horizontal-tb';
  if (upright !== (framed.any && inFrame(box))) return null;
  const own = box.style.justifySelfText ?? 'auto';
  const text = (own === 'auto' ? parent.style.justifyItemsText : own) ?? '';
  if (text === 'normal' || text === 'legacy' || text === '') return null;
  // the parent whose `justify-items` an `auto` takes is the parent box of
  // the box's own element (CSS Box Alignment 3, csswg-drafts#11461 and
  // #11462): an anonymous block takes none, and nor does a block in an
  // inline element, whose parent box is the block the inline is in
  if (own === 'auto') {
    const el = box.pseudo ? GENERATED_FROM.get(box) : box.el;
    if (!el || !parent.el) return null;
    if ((box.pseudo ? el : flatParentOf(el)) !== parent.el) return null;
  }
  return justifyFraction(box, parent, text);
}

/** How far along a block's line a `justify-self` sets a box, from the line's
 *  start: null for a value that is no place in it. */
function justifyFraction(box: Box, parent: Box, text: string): number | null {
  const mode = parent.style.writingMode;
  const word = text
    .replace(/^legacy(?:\s+|$)/, '')
    .replace(/\s+legacy$/, '')
    .replace(/^(?:safe|unsafe) /, '');
  const rtl = parent.style.direction === 'rtl';
  switch (word) {
    case 'start':
    case 'flex-start':
    case 'baseline':
    case 'first baseline':
      return 0;
    case 'end':
    case 'flex-end':
    case 'last baseline':
      return 1;
    case 'center':
    // with no anchor, as `center` (CSS Anchor Positioning 1, 4.1)
    case 'anchor-center':
      return 0.5;
    // the line's sides: the top of a vertical flow's is its left
    case 'left':
      return rtl ? 1 : 0;
    case 'right':
      return rtl ? 0 : 1;
    case 'self-start':
    case 'self-end':
      return (word === 'self-end') !== (selfStartsHigh(box, mode) !== rtl)
        ? 1
        : 0;
    default:
      return null;
  }
}

/** Whether a box's own start along the inline axis of a parent of writing
 *  mode `mode` is that axis's far end, as an `ltr` one has it: its inline
 *  start where the two run the same way, and its block start across. */
function selfStartsHigh(box: Box, mode: string): boolean {
  const own = box.style.writingMode;
  const across = (own === 'horizontal-tb') !== (mode === 'horizontal-tb');
  if (!across) {
    return (
      (box.style.direction === 'rtl') !==
      ((own === 'sideways-lr') !== (mode === 'sideways-lr'))
    );
  }
  return own === 'horizontal-tb' ? mode === 'sideways-lr' : own.endsWith('rl');
}

/**
 * Whether a box's `width` is a percentage of a width that is not there to
 * take it of: its containing block's, while that is being found from what
 * it holds — a float's, an inline-block's, a flex item's or a table cell's
 * content measured at its widest. The percentage is cyclic, and the box is
 * measured as though its width were `auto` (CSS Sizing 3, 5.2.1); it is a
 * share of the width that comes to once there is one.
 *
 * Taken as a share of nothing, the box was no width at all, and its content
 * wrapped at every word in it: a float around a `width: 100%` block was as
 * wide as the block's longest word, and one around a `width: 100%` flex box
 * of a label that clips — the branch button of a GitHub repository — as
 * wide as nothing, its label gone.
 */
export function cyclicWidth(style: ComputedStyle, base: number): boolean {
  return isPct(style.width) && !Number.isFinite(base);
}

/**
 * A width a box with a ratio and no height of its own works out for itself
 * within the least and greatest widths its least and greatest heights make
 * through its ratio (CSS Sizing 4, 5.2) — those of its own winning where
 * the two disagree, as `clampWidth` after this makes them. A block the
 * room would stretch is no wider than its greatest height lets it be. A
 * width a flex box or a grid gives an item is not, which is theirs.
 */
export function transferredWidth(box: Box, width: number): number {
  const style = box.style;
  const ratio = boxRatio(box);
  if (!ratio || resolveOrNull(style.height, box.percentHeightBase) !== null) {
    return width;
  }
  const heightOf = (len: Len) => {
    const px = resolveOrNull(len, box.percentHeightBase);
    if (px === null || !Number.isFinite(px)) return null;
    return style.boxSizing === 'border-box'
      ? Math.max(px, box.setExtraY)
      : px + box.setExtraY;
  };
  const maxH = style.maxHeight === 'none' ? null : heightOf(style.maxHeight);
  const minH = style.minHeight === AUTO ? null : heightOf(style.minHeight);
  let out = width;
  if (maxH !== null) out = Math.min(out, acrossRatio(box, ratio, maxH));
  if (minH !== null) out = Math.max(out, acrossRatio(box, ratio, minH));
  // and a ratio of its border box is of a height no less than its edges
  return ratio.border ? Math.max(out, box.verticalExtra * ratio.ratio) : out;
}

/**
 * A border-box height within what a box's ratio makes of its least and
 * greatest widths: how a flex item's content size suggestion down a
 * column is held (CSS Flexbox 4.5). Unchanged where it has no ratio.
 */
export function transferredHeight(
  box: Box,
  height: number,
  containingWidth: number,
): number {
  const ratio = boxRatio(box);
  if (!ratio) return height;
  const style = box.style;
  const extra = style.boxSizing === 'border-box' ? 0 : box.setExtraX;
  const down = (width: number) => heightFromWidth(box, width + extra)!;
  let out = height;
  if (style.maxWidth !== 'none') {
    const most = resolveOrNull(style.maxWidth, containingWidth);
    if (most !== null) out = Math.min(out, down(most));
  }
  const least =
    style.minWidth === AUTO
      ? null
      : resolveOrNull(style.minWidth, containingWidth);
  if (least !== null && least > 0) out = Math.max(out, down(least));
  return out;
}

/** What an absolutely positioned box's insets leave of its containing
 *  block's width, or its static position where it has neither, which its
 *  `stretch` limits fill (`positionedIn`). */
const STRETCH_ROOM = new WeakMap<Box, number>();

function positionedRoom(box: Box): number | undefined {
  const position = box.style.position;
  return position === 'absolute' || position === 'fixed'
    ? STRETCH_ROOM.get(box)
    : undefined;
}

/** A width within `min-width` and `max-width` — the minimum winning — the
 *  intrinsic ones among them where `ctx` is there to measure them. */
export function clampWidth(
  box: Box,
  width: number,
  containingWidth: number,
  ctx?: LayoutContext,
  /** The room a `stretch` limit fills, where it is less than the
   *  containing block beside floats. */
  room = containingWidth,
): number {
  const style = box.style;
  const extra = style.boxSizing === 'border-box' ? 0 : box.setExtraX;
  let out = width;
  const max =
    style.maxWidth === 'none'
      ? null
      : resolveOrNull(style.maxWidth, containingWidth);
  if (max !== null) out = Math.min(out, max + extra);
  if (style.maxWidthKeyword && ctx) {
    out = Math.min(
      out,
      keywordWidth(
        box,
        ctx,
        style.maxWidthKeyword,
        style.maxWidthSize,
        // one of a percentage of no width, as its container's narrowest is
        // measured, holds the box to its content's widest
        !containingWidth &&
          typeof style.maxWidthKeyword === 'object' &&
          isPct(style.maxWidthKeyword.fit)
          ? Infinity
          : containingWidth,
        room,
      ),
    );
  }
  // `auto` is 0 but for a flex item, which `flex.ts` answers
  const min =
    style.minWidth === AUTO
      ? 0
      : resolveOrNull(style.minWidth, containingWidth);
  if (min !== null) out = Math.max(out, min + extra);
  if (style.minWidthKeyword && ctx) {
    out = Math.max(
      out,
      keywordWidth(
        box,
        ctx,
        // one of a percentage of no width known is its content's narrowest
        typeof style.minWidthKeyword === 'object' &&
          isPct(style.minWidthKeyword.fit) &&
          !Number.isFinite(containingWidth)
          ? 'min-content'
          : style.minWidthKeyword,
        style.minWidthSize,
        containingWidth,
        room,
      ),
    );
  }
  // and no narrower than its padding and borders: a `border-box` length
  // less than them leaves its content box none wide, and not less (CSS
  // Sizing 3, 3.3)
  return Math.max(box.horizontalExtra, out);
}

/** An intrinsic `min-width` or `max-width` in the room a box's margins
 *  leave it, or a `calc-size()` of one. Apart from `clampWidth`, which
 *  every block is sized through, so that it makes nothing for the ones
 *  that have none. */
function keywordWidth(
  box: Box,
  ctx: LayoutContext,
  keyword: ContentSize,
  sized: SizeOf | null,
  containingWidth: number,
  stretchRoom = containingWidth,
): number {
  // an absolutely positioned box's is what its insets leave of its
  // containing block (`STRETCH_ROOM`)
  const of =
    keyword === 'stretch'
      ? (positionedRoom(box) ?? LINE_WIDTH.get(box) ?? stretchRoom)
      : containingWidth;
  const room = Math.max(0, of - box.marginLeft - box.marginRight);
  const width = contentSizedWidth(box, ctx, keyword, room, containingWidth);
  if (!sized) return width;
  return sizedBy(
    sized,
    width,
    box.setExtraX,
    box.style.boxSizing,
    containingWidth,
  );
}

/**
 * A box's border-box width from an intrinsic size (CSS Sizing 3, 3.1): its
 * max-content width, its min-content width, or `fit-content` — the
 * max-content width where `available` holds it, and `available` where it
 * does not, but never less than the min-content width. Each is measured
 * once a box, as a table cell's are, and by laying the box out on its own,
 * which resolves its edges against nothing: they are resolved again
 * against `percentBase`, as its caller had them.
 */
export function contentSizedWidth(
  box: Box,
  ctx: LayoutContext,
  size: ContentSize,
  available: number,
  percentBase: number,
): number {
  // `stretch` is the room, whatever the content (CSS Sizing 4)
  if (size === 'stretch') return Math.max(0, available);
  // a height it has through a ratio is its content's width at any size
  const fromRatio = widthOfItsHeight(box);
  if (fromRatio !== null) return fromRatio;
  // what is replaced has one size of its content, whatever width it has of
  // its own: laid out to find it, `width: 40px; max-width: min-content` was
  // as wide as its width
  if (box.kind === 'replaced') {
    const own = ownIntrinsic(box);
    if (own && !(own.missing & 1)) {
      resolveEdges(box, Number.isFinite(percentBase) ? percentBase : 0);
      return own.width + box.horizontalExtra;
    }
  }
  // and one it is given is its content's alone (`widestOf`)
  const hands = handsHeightOn(box);
  const given = hands && heightGiven(box) !== null;
  // and one whose content takes its percentages of a height of its own is
  // measured again where that height has moved since: kept, a fieldset
  // `width: min-content; height: 100%` around an image `height: 100%` stayed
  // as wide as the image's own size once its container had a height (WPT's
  // css-sizing/fieldset-intrinsic-size-percent). Only a percentage: a row
  // that stretches an item with a ratio down its line is measured before
  // the line is sized, as Chromium measures it, and measured again after,
  // a `min-width: max-content` row around such an item came to its ratio's
  // width of the line's height (the min-content fixture's c414)
  if (hands && !given) measuredAtItsBase(box);
  // A height of its own less a percentage of its padding is the room its
  // content's percentage heights are of, so that padding is of what it is
  // of while the content is measured, and what it adds across is taken
  // off after: measured against nothing, `height: 100%; padding-top:
  // 100%` around a canvas `height: 100%` gave the canvas the whole height,
  // and the box its ratio's width of it. Not kept on the box, since it is
  // of `percentBase`.
  const edges = edgesOfContent(box, percentBase);
  // and so is a `repeat()` of what fits in a percentage greatest width
  const most = repeatsWithin(box, percentBase);
  // and a column that wraps, in a row that stretches it, has the lines that
  // height makes them, which the row's next one may not (WPT's css-flexbox/
  // intrinsic-size/col-wrap-009)
  const tall =
    flexItems(box) && wrapsDown(box.style) && box.style.height === AUTO
      ? heightGiven(box)
      : null;
  const apart = edges !== undefined || most !== null || tall !== null;
  const measure = (at: number): number => {
    if (most !== null) GREATEST_ACROSS.set(box, most);
    const flexed = FLEXED_HEIGHT.get(box);
    if (tall !== null) {
      FLEXED_HEIGHT.set(box, Math.max(0, tall - box.verticalExtra));
    }
    let measured: number;
    try {
      measured = measureIntrinsicWidth(box, ctx, at, true, edges);
    } finally {
      GREATEST_ACROSS.delete(box);
      if (flexed !== undefined) FLEXED_HEIGHT.set(box, flexed);
      else if (tall !== null) FLEXED_HEIGHT.delete(box);
    }
    if (edges === undefined) return measured;
    const across = box.horizontalExtra;
    resolveEdges(box, 0);
    return measured - across + box.horizontalExtra;
  };
  // the content's sizes, whatever width the box has of its own: a
  // `min-width: max-content` beside a `width` is its content's widest,
  // and a probe of the box at no width answered the probe's width
  const widest = given
    ? widestOf(box, ctx)
    : apart
      ? measure(Infinity)
      : box.intrinsicMaxContent >= 0
        ? box.intrinsicMaxContent
        : (box.intrinsicMaxContent = measureIntrinsicWidth(
            box,
            ctx,
            Infinity,
            true,
          ));
  let narrowest = box.intrinsicMinContent;
  if (size !== 'max-content') {
    if (given) narrowest = narrowestOf(box, ctx);
    else if (apart) narrowest = measure(MIN_CONTENT_PROBE);
    else if (narrowest < 0) {
      narrowest = box.intrinsicMinContent = measureIntrinsicWidth(
        box,
        ctx,
        MIN_CONTENT_PROBE,
        true,
      );
    }
  }
  // The probes resolved a percentage of the box's padding or border
  // against nothing, which is how the sizes are kept, whatever the width
  // around the box: what one comes to against `percentBase` goes on top.
  // Left out, `width: max-content; padding-left: 10%` was as wide as its
  // content, the padding inside it.
  resolveEdges(box, 0);
  const bare = box.horizontalExtra;
  resolveEdges(box, Number.isFinite(percentBase) ? percentBase : 0);
  const extra = box.horizontalExtra - bare;
  const max = widest + extra;
  if (size === 'max-content') return max;
  const min = narrowest + extra;
  if (size === 'min-content') return min;
  return Math.min(
    max,
    Math.max(min, fitRoom(box, size, available, percentBase)),
  );
}

/** A grid's greatest width where that is a percentage, its border box's or
 *  its content's as `box-sizing` has it, while its content's width is
 *  measured for a containing block that has one (`contentSizedWidth`). */
export const GREATEST_ACROSS = new WeakMap<Box, number>();

/**
 * What a percentage `max-width` comes to of the width around a grid whose
 * columns are a `repeat()` of what fits, which counts them against it where
 * the grid has no width of its own (CSS Grid 1, 7.2.3.2): `width:
 * min-content; max-width: 50%` of 600px has three columns of 100px, and had
 * one (WPT's grid-auto-repeat-max-size-002). Null for any other box, whose
 * content is as wide whatever is around it.
 */
function repeatsWithin(box: Box, percentBase: number): number | null {
  const { grid, gridColumns, maxWidth } = box.style;
  if (!grid || !gridColumns?.repeat) return null;
  if (maxWidth === 'none' || !isPct(maxWidth)) return null;
  if (!Number.isFinite(percentBase)) return null;
  return resolveOrNull(maxWidth, percentBase);
}

/** The height a box's content took its percentages of when its intrinsic
 *  sizes were last measured (`contentSizedWidth`), NaN for none. */
const MEASURED_BASE = new WeakMap<Box, number>();

/**
 * Forget the widths a box's content was measured to where what it holds
 * takes a percentage of a height of its own and that height has moved since
 * they were measured (`MEASURED_BASE`): `contentSizedWidth`'s keyword widths
 * and the shrink-to-fit width (`PREFERRED`) alike. Kept, a float `height:
 * 100%` around an image `height: 100%` stayed as wide as the image's ratio
 * made it of its container's height before a script halved it (WPT's
 * css-sizing aspect-ratio-affects-container-width-when-height-changes).
 */
function measuredAtItsBase(box: Box): void {
  if (!handsPercentOn(box)) return;
  const base = percentBaseInside(box);
  if (Object.is(MEASURED_BASE.get(box) ?? NaN, base)) return;
  box.intrinsicMaxContent = -1;
  box.intrinsicMinContent = -1;
  PREFERRED.delete(box);
  MEASURED_BASE.set(box, base);
}

/** What a box's padding and borders are a percentage of while its content
 *  is measured, where its content's percentage heights read them: a height
 *  of its own, and a percentage of padding or border down it. Undefined
 *  for every other box, whose edges are of nothing as it is measured. */
function edgesOfContent(box: Box, percentBase: number): number | undefined {
  const style = box.style;
  if (!Number.isFinite(percentBase) || style.height === AUTO) return undefined;
  return isPct(style.paddingTop) || isPct(style.paddingBottom)
    ? percentBase
    : undefined;
}

/** The room `fit-content` fits a box's content in: what its margins leave,
 *  or what they leave of `fit-content()`'s argument (CSS Sizing 4, 6.1), of
 *  `percentBase` where it is a percentage — an indefinite one leaving the
 *  content its widest. */
function fitRoom(
  box: Box,
  size: ContentSize,
  available: number,
  percentBase: number,
): number {
  if (typeof size !== 'object') return available;
  if (!Number.isFinite(percentBase) && isPct(size.fit)) return Infinity;
  const fit = resolve(size.fit, percentBase, 0);
  return Math.max(box.setExtraX, fit - box.marginLeft - box.marginRight);
}

/**
 * Shrink-to-fit: the width a float, an inline-block or a positioned box with
 * `width: auto` takes.
 *
 * CSS says `min(max(preferred-minimum, available), preferred)`, where the two
 * preferred widths are the max-content and min-content sizes. This computes
 * the max-content size by laying the box out unconstrained and skips the
 * min-content one, which costs a second full pass and only changes the answer
 * when a single unbreakable word is wider than the space — where the box
 * overflows either way. The measured pass is thrown away; the caller lays the
 * box out again at the width this returns.
 */
function shrinkToFitWidth(
  box: Box,
  ctx: LayoutContext,
  available: number,
  /** How far into the containing block the box's room starts: an
   *  absolute box's offset, or its static position. */
  offset = 0,
): number {
  const style = box.style;
  if (style.width !== AUTO && !cyclicWidth(style, available)) {
    const specified = Math.max(0, resolve(style.width, available, 0));
    const borderBox =
      style.boxSizing === 'border-box'
        ? Math.max(specified, box.setExtraX)
        : specified + box.setExtraX;
    return clampWidth(box, borderBox, available, ctx);
  }
  // `stretch` fills the room its margins leave, as a block's `auto` does
  if (style.widthKeyword === 'stretch') {
    const room = available - offset - box.marginLeft - box.marginRight;
    const width = sizedWidth(box, Math.max(0, room), available);
    return clampWidth(box, width, available, ctx);
  }
  // a width its height gives it through its ratio, as a block's
  const fromRatio = ratioWidth(box);
  if (fromRatio !== null) {
    const width = sizedWidth(box, fromRatio, available);
    const clamped = clampWidth(box, width, available, ctx);
    return ratioMinimum(box, clamped, available, ctx);
  }
  // `fit-content` is what shrink-to-fit is; the other two are not bounded
  // by the room, or not by the longest line, and `fit-content()` by a room
  // of its own
  const keyword = style.widthKeyword;
  if (keyword !== null && keyword !== 'fit-content') {
    const width = sizedWidth(
      box,
      contentSizedWidth(box, ctx, keyword, available, available),
      available,
    );
    return clampWidth(box, transferredWidth(box, width), available, ctx);
  }
  const probe = new FloatContext(0, Infinity);
  const saved = box.lines;
  // Its content's width with no limit on it is the same at every width, so
  // it is probed once in the box's life, as a cell's is. Probed every time
  // it was asked, a float in a float was probed as often as there were
  // floats around it, and each probe laid out all of the floats inside. Not
  // at every height, where what it holds takes a percentage of one
  if (handsHeightOn(box) && heightGiven(box) === null) measuredAtItsBase(box);
  let content = PREFERRED.get(box);
  let probed = false;
  if (content === undefined) {
    probeWhole(box, ctx, probe);
    content = intrinsicWidth(box, undefined, undefined, ctx);
    PREFERRED.set(box, content);
    probed = true;
  }
  const preferred = content + box.horizontalExtra;
  // the room is the containing block's, less the box's margins and where
  // it starts (CSS 2.1 10.3.5, 10.3.7, 10.3.9): a float with side margins
  // was as wide as its containing block, and stood out of it by them. An
  // absolute table's is no more than its containing block's, where a
  // negative offset or a static position before the block's start would
  // give it more, as Chromium sizes one (WPT's css-tables/absolute-tables-008
  // to -011, which WebKit passes but for the last)
  const start = box.kind === 'table' ? Math.max(0, offset) : offset;
  const room = Math.max(
    0,
    available - start - box.marginLeft - box.marginRight,
  );
  let width = Math.max(preferred, 0);
  if (
    width > room &&
    box.intrinsicMinContent < 0 &&
    ctx.fonts !== null &&
    !probed
  ) {
    // the words the floor is read from are the probe's
    probeWhole(box, ctx, probe);
  }
  // and where its content does not fit the room, its longest word is the
  // least it comes to: `min(max(min-content, room), max-content)`. That
  // matters only for a word wider than the room, which the widest word
  // between spaces bounds, from the probe just laid out; only past the
  // room is the min-content width measured — a second probe, at a width
  // every line breaks at — and it is kept on the box, as a cell's is
  const fonts = ctx.fonts;
  const floored =
    width > room &&
    box.intrinsicMinContent < 0 &&
    fonts !== null &&
    wordBound(box, fonts, false) + box.horizontalExtra > room &&
    wordBound(box, fonts, true) + box.horizontalExtra > room;
  box.lines = saved;
  if (floored) {
    box.intrinsicMinContent = measureIntrinsicWidth(
      box,
      ctx,
      MIN_CONTENT_PROBE,
    );
    box.lines = saved;
    // the probe resolved the box's edges against the width it was given
    resolveEdges(box, available);
  }
  if (width > room)
    width = Math.min(width, Math.max(box.intrinsicMinContent, room));
  width = sizedWidth(box, width, available);
  return clampWidth(box, transferredWidth(box, width), available, ctx);
}

/** A shrink-to-fit box's content width at no width limit, the once
 *  (`shrinkToFitWidth`); a box's lifetime is the cache's, as for
 *  `Box.intrinsicMaxContent`. */
const PREFERRED = new WeakMap<Box, number>();

/**
 * Forget what a box's layouts keep for its life of how big it is — the
 * widths it is measured to (`intrinsicMinContent`, `intrinsicMaxContent`,
 * `PREFERRED`, a flex item's `MAX_CONTENT`), whether what it holds takes a
 * percentage of a height (`PERCENT_HEIGHTS`), and the place its flow keeps
 * it at (`FLOW_PLACE`) — and the same of every box it is in, which take it
 * in: a box restyled in place to other lengths, laid out again from them
 * (`_restyleInPlace`'s `lengths`). Each is worked out again where it is
 * next asked for.
 */
export function forgetSizes(box: Box): void {
  for (let at: Box | null = box; at; at = at.parent) forgetOne(at);
}

/** The boxes whose sizes for their life read their containing block's
 *  width (`leastWidthInside`): a grid's `repeat()` counted to fill a
 *  percentage `min-width`, or its height, where a ratio makes a width of a
 *  percentage `min-height` (`leastHeight`). They are forgotten with the box
 *  they are in. */
export const READS_CONTAINING_WIDTH = new WeakSet<Box>();
let readsContainingAny = false;

export function noteReadsContainingWidth(box: Box): void {
  readsContainingAny = true;
  READS_CONTAINING_WIDTH.add(box);
}

function forgetOne(at: Box): void {
  if (readsContainingAny) {
    for (const child of at.children) {
      if (READS_CONTAINING_WIDTH.has(child)) forgetOne(child);
    }
  }
  at.intrinsicMinContent = -1;
  at.intrinsicMaxContent = -1;
  PREFERRED.delete(at);
  PERCENT_HEIGHTS.delete(at);
  PERCENT_INSETS.delete(at);
  TAKES_HEIGHT.delete(at);
  HANDS_PERCENT.delete(at);
  AT_HEIGHT.delete(at);
  FLOW_PLACE.delete(at);
  LAID.delete(at);
  STANDS.delete(at);
  if (stoodAny) STOOD.delete(at);
  forgetMaxContent(at);
  forgetGridItem(at);
}

/**
 * `forgetSizes` of a box that took other lengths in place, and that no layout
 * has reached it since, as none has one just built, nor the block its lines
 * are on where it is inline: `exactMinContent` adds up a box's last layout, its
 * lines and its edges, which are of the lengths it had. A flex item's automatic
 * minimum came to the word and the padding of the width before.
 */
export function forgetLayout(box: Box): void {
  forgetSizes(box);
  for (let at: Box | null = box; at; at = at.parent) {
    at.layoutSerial = 0;
    if (at.kind !== 'inline') break;
  }
}

/**
 * `forgetSizes` of all a box holds as well, and of the boxes around it up
 * to one a call before it reached, whose own way up was gone over then:
 * for a run of blocks set again, whose text may be in an inline-block's or
 * a table's cell (`HtmlViewNode._takeFaces`), where one call for each would
 * go over the document's root as many times. As in `forgetLayout`, no layout
 * has reached what it holds since: its lines are in the face before.
 */
export function forgetSizesIn(box: Box, up: Set<Box>): void {
  box.layoutSerial = 0;
  const stack: Box[] = [...box.children];
  while (stack.length) {
    const at = stack.pop()!;
    forgetOne(at);
    at.layoutSerial = 0;
    for (const child of at.children) stack.push(child);
  }
  for (let at: Box | null = box; at && !up.has(at); at = at.parent) {
    up.add(at);
    forgetOne(at);
  }
}

/**
 * A box's min-content width as its words give it, laid out at no width
 * limit, and null where they may not: blocks and plain text that breaks
 * only at its spaces (`spaceBreaksOnly`) are as narrow as their widest
 * word (`widestWord`) with the edges of the blocks between, which is what
 * the probe finds (`MIN_CONTENT_PROBE`) — for a fifteenth of the cost on
 * ntk, which searches every word of that probe for a place to cut it, as
 * none fits in no width at all. Anything else
 * is left to the probe: another kind of break, an inline box's edges, a
 * box on a line, a float, a table or a flex box, text that does not wrap
 * or is indented, a block with widths of its own.
 */
export function exactMinContent(
  box: Box,
  fonts: FontsLike,
  /** Whether what a layout that stops set aside may be missing from it,
   *  which a walk down `children` would take for nothing. */
  stopped = false,
  /** Whether it is the box's content that is asked about, which a width of
   *  its own has no say in. */
  content = false,
): number | null {
  // a grid's is its columns', and a replaced element has no words: read as
  // its widest word, a row of two in a flex column's item was as narrow as
  // the wider of them
  if (
    box.kind !== 'block' &&
    box.kind !== 'table-cell' &&
    box.kind !== 'flex'
  ) {
    return null;
  }
  if (!answersExactly || (box.kind === 'flex' && stopped)) return null;
  if (
    !lengthEdges(box.style) ||
    (!content && hasWidths(box.style, noWidthInNoRoom))
  ) {
    return null;
  }
  // an orthogonal flow is as wide as its block size, which no word says
  if (framed.any && FRAMES.has(box)) return null;
  const inner = exactInner(box, fonts);
  if (inner === null) return null;
  // a multicol container's is its columns', and no narrower than a box that
  // spans them, which is measured apart
  if (isMulticol(box)) {
    if (spannedRows(box)) return null;
    minContentsAnswered += 1;
    return columnsWide(box, inner, true) + box.horizontalExtra;
  }
  minContentsAnswered += 1;
  return inner + box.horizontalExtra;
}

/** Whether `exactMinContent` answers: a test holds what it answers to what
 *  a probe lays out to find. */
let answersExactly = true;
export function answerMinContentExactly(answer: boolean): void {
  answersExactly = answer;
}

/** How many boxes `exactMinContent` has answered for, for a test to say
 *  that some were. */
let minContentsAnswered = 0;
export function minContentsExact(): number {
  return minContentsAnswered;
}

/** `exactMinContent` inside a box's edges, of a box some layout has laid
 *  out, whose lines say its words: an item a flex box asks about first has
 *  none, and read as nothing it was held to no width at all. */
function exactInner(box: Box, fonts: FontsLike): number | null {
  // under size containment, as though it held nothing: what its
  // `contain-intrinsic-size` gives it, or none, as `intrinsicWidth` has it,
  // but for a grid's tracks and a multicol container's columns, which are
  // there with nothing in them. CodeMirror's layers are `contain: size`
  // boxes in its scroller's row, and refused, they had the scroller probed
  // at no width, which laid every line of the editor out a character a line
  if (widthContained(box)) {
    if (box.style.grid || box.style.columns !== 0) return null;
    return intrinsicContained(box, 'width') ?? 0;
  }
  if (box.layoutSerial === 0) return null;
  if (box.kind === 'flex') return exactItems(box, fonts);
  return box.kind === 'block' || box.kind === 'table-cell'
    ? exactWords(box, fonts)
    : null;
}

/**
 * A flex box's min-content width as its items' give it (CSS Flexbox 9.9.1),
 * which `intrinsicWidth` reads the same way from a probe: side by side and
 * the gaps between them along a line that does not wrap, and the widest of
 * them along one that does, where each may be a line of its own, and down a
 * column. Null for a grid, whose tracks are not its items.
 */
function exactItems(box: Box, fonts: FontsLike): number | null {
  const style = box.style;
  if (style.grid) return null;
  const along = oneLineRow(style);
  let widest = 0;
  let total = 0;
  let items = 0;
  for (const child of box.children) {
    if (child.kind === 'text' || child.kind === 'break') continue;
    if (child.outOfFlow) continue;
    const contribution = exactContribution(child, fonts, along);
    if (contribution === null) return null;
    if (along) {
      total += contribution;
      items += 1;
    } else widest = Math.max(widest, contribution);
  }
  if (items) {
    widest = Math.max(
      widest,
      total + gapOf(style.columnGap, NaN) * (items - 1),
    );
  }
  return widest;
}

/** Whether a flex box lays its items along one line of a row, which is
 *  where an item's flex basis has a say in how narrow the line comes. */
function oneLineRow(style: ComputedStyle): boolean {
  return style.flexDirection.startsWith('row') && style.flexWrap === 'nowrap';
}

/**
 * What a box gives what holds it at its narrowest, from what its words and
 * edges come to (`itemAtNarrowest`); null for what has to be laid out to be
 * found: an edge a percentage of the room, a table, or a width that is a
 * size of its content, which a layout works out.
 */
function exactContribution(
  child: Box,
  fonts: FontsLike,
  along: boolean,
): number | null {
  const style = child.style;
  if (
    child.kind === 'table' ||
    child.kind === 'table-cell' ||
    (child.layoutSerial === 0 && child.kind !== 'replaced') ||
    !lengthEdges(style) ||
    style.widthKeyword !== null ||
    style.widthSize !== null ||
    style.minWidthKeyword !== null ||
    style.minWidthSize !== null ||
    style.maxWidthKeyword !== null ||
    style.aspectRatio !== null ||
    style.lineClamp !== null ||
    style.columns !== 0 ||
    style.visibility === 'collapse' ||
    (child.kind === 'replaced' && widthContained(child)) ||
    (framed.any && FRAMES.has(child))
  ) {
    return null;
  }
  return itemAtNarrowest(child, along, null, () => {
    if (child.kind === 'replaced') return replacedMinimum(child, 0);
    const inner = exactInner(child, fonts);
    return inner === null ? null : inner + child.horizontalExtra;
  });
}

/**
 * What an item gives its flex box's min-content width, its margins in it,
 * which is Chromium's reading of CSS Flexbox 9.9.1. Its width, or its
 * content at its narrowest (`least`) where it has none: a percentage is of
 * nothing here, and `calc(50% + 4px)` as much as `100%` is no width at all
 * (CSS Sizing 3, 5.2.1). All within its least and greatest widths, of which
 * a percentage is of nothing as well, which leaves a greatest one none.
 *
 * Along a line that does not wrap, a flex basis of a length has its say
 * before those limits: an item that may not grow is no wider than it and
 * one that may not shrink no narrower. Not one its content sizes, where
 * `flex: none` gives what `flex: 1` does, nor a percentage, which is of
 * nothing either. And an item's automatic minimum holds it there, as it
 * holds it in a layout (4.5): under `flex: 0 0 10px` it is no narrower than
 * its content, or its width where that is less, unless it scrolls.
 *
 * Along a line that wraps a basis has no say, whatever 9.9.1 has it do: an
 * item is as wide as it is, on a line of its own or not.
 */
function itemAtNarrowest(
  child: Box,
  along: boolean,
  ctx: LayoutContext | null,
  content: () => number | null,
): number | null {
  return itemAt(child, along, ctx, content, null);
}

/**
 * What an item gives its flex box's max-content width, by the rule that
 * gives its min-content width (`itemAtNarrowest`) with its content at its
 * widest in place of its narrowest, and nothing of a flex fraction: `flex:
 * 2 1 40px` beside `flex: 1 1 40px` comes to their contents side by side,
 * whatever 9.9.1 has them do. Its automatic minimum is its content at its
 * narrowest all the same. And along a row a basis has its say whether the
 * row wraps or not, since all its items are on one line at its widest.
 */
function itemAtWidest(child: Box, along: boolean, ctx: LayoutContext): number {
  return itemAt(
    child,
    along,
    ctx,
    () => narrowestOf(child, ctx),
    () => widestOf(child, ctx),
  )!;
}

/**
 * What an item gives a track of its grid at its narrowest and its widest, and
 * nothing of a basis: a grid item's contribution is what a flex box's item's
 * is along a line that wraps (`itemAtNarrowest`), which is one function in
 * Chromium, and a width or a limit a percentage of its area is of nothing
 * while its tracks are being found (CSS Sizing 3, 5.2.1).
 */
export function trackContributions(
  child: Box,
  ctx: LayoutContext,
): [number, number] {
  // the widest first: it lays out what it has to, and a layout's words save
  // the narrowest one
  const least = (): number => narrowestOf(child, ctx, true);
  const widest = itemAt(child, false, ctx, least, () =>
    widestOf(child, ctx, true),
  )!;
  return [itemAtNarrowest(child, false, ctx, least)!, widest];
}

/** An item's margins across as what it contributes takes them (`itemAt`): a
 *  percentage is of nothing, whatever its last layout made of it, and `auto`
 *  is none. */
export function marginsInNoRoom(child: Box): number {
  return edge(child.style.marginLeft, 0) + edge(child.style.marginRight, 0);
}

/**
 * The least width of an item's own, border box, of which a percentage is of
 * nothing, as what it contributes takes it (`itemAt`): for a grid, which has
 * no use for it there, its minimum contribution where it has one.
 */
export function ownLeastWidth(child: Box, ctx: LayoutContext): number {
  if (child.style.aspectRatio === null) return leastOfItsOwn(child, ctx);
  const edges = lentEdges(child);
  try {
    return leastOfItsOwn(child, ctx);
  } finally {
    edges();
  }
}

function leastOfItsOwn(child: Box, ctx: LayoutContext): number {
  const style = child.style;
  const edges = extraInNoRoom(child);
  const set = edges - child.horizontalExtra + child.setExtraX;
  const extra = style.boxSizing === 'border-box' ? 0 : set;
  let least = Math.max(
    edges,
    style.minWidth === AUTO ? 0 : resolve(style.minWidth, 0) + extra,
  );
  const size = style.minWidthKeyword;
  // a control a percentage width compresses has no content size at all
  // (CSS Sizing 3, 5.2.2), as its layout takes it (`sizeReplaced`): a range
  // `width: 50%; min-width: min-content` in a grid's `minmax(auto, 30px)`
  // column held it 135 wide, where every engine has the column 30 (WPT's
  // css-sizing range-percent-intrinsic-size-1)
  const squeezed = noContentSize(child);
  if (size !== null && size !== 'stretch' && !squeezed) {
    const width = contentSizedWidth(child, ctx, size, 0, 0);
    const through = transferredWidth(child, width);
    const sized = style.minWidthSize;
    least = Math.max(
      least,
      sized ? sizedBy(sized, through, set, style.boxSizing, NaN) : through,
    );
  }
  return least;
}

/**
 * What an item gives its flex box, by the rule `itemAtNarrowest` and
 * `itemAtWidest` set out: a size, which a basis then has its say over, within
 * its limits. What a basis says is the size the item's line starts it at,
 * which is no less than its automatic minimum, and that only a basis under
 * what the item comes to can reach, or one over what a percentage squeezed
 * away. Where nothing can reach it, it is not asked for: at its widest it is
 * the one question here that asks for an item's narrowest.
 */
function itemAt(
  child: Box,
  along: boolean,
  ctx: LayoutContext | null,
  /** Its content at its narrowest. */
  content: () => number | null,
  /** Its content at its widest, where that is what is asked about. */
  widest: (() => number) | null,
): number | null {
  if (child.style.aspectRatio === null) {
    return itemWithin(child, along, ctx, content, widest);
  }
  // a ratio is read with the edges the box is measured with, which are not
  // those of the layout a walk may be the end of
  const edges = lentEdges(child);
  try {
    return itemWithin(child, along, ctx, content, widest);
  } finally {
    edges();
  }
}

/** A box's edges of nothing, as it is measured, and what puts them back. */
export function lentEdges(box: Box): () => void {
  const { padTop, padRight, padBottom, padLeft } = box;
  const { marginTop, marginRight, marginBottom, marginLeft } = box;
  resolveEdges(box, 0);
  return () => {
    box.padTop = padTop;
    box.padRight = padRight;
    box.padBottom = padBottom;
    box.padLeft = padLeft;
    box.marginTop = marginTop;
    box.marginRight = marginRight;
    box.marginBottom = marginBottom;
    box.marginLeft = marginLeft;
  };
}

/**
 * Whether a percentage of nothing compresses what is replaced, as what it
 * contributes takes it (CSS Sizing 3, 5.2.1 and 5.2.2): a percentage width
 * or greatest width does an image, and only a width does a control, which
 * keeps its size under `max-width: 50%`. Chrome, Firefox and Safari make a
 * range `max-width: 50%` the 129 it is wide in a box it makes as wide, where
 * it was nothing in a box as narrow as its margins (WPT's css-sizing
 * range-percent-intrinsic-size-1).
 */
function compressedBy(child: Box): boolean {
  if (child.kind !== 'replaced') return false;
  const style = child.style;
  if (typeof style.width === 'object') return true;
  return typeof style.maxWidth === 'object' && !COMPRESSED.has(child.replaced);
}

/** Whether a control a percentage width compresses (`compressedBy`), which
 *  then has no content size, as `sizeReplaced` has a least width of one. */
export function noContentSize(child: Box): boolean {
  return (
    child.kind === 'replaced' &&
    COMPRESSED.has(child.replaced) &&
    typeof child.style.width === 'object'
  );
}

function itemWithin(
  child: Box,
  along: boolean,
  ctx: LayoutContext | null,
  content: () => number | null,
  widest: (() => number) | null,
): number | null {
  const style = child.style;
  // the content, the once: asked for twice at every level, a deep document
  // would ask 2^depth times
  let known: number | null | undefined;
  const least = (): number | null =>
    known === undefined ? (known = content()) : known;
  const edges = extraInNoRoom(child);
  const set = edges - child.horizontalExtra + child.setExtraX;
  const extra = style.boxSizing === 'border-box' ? 0 : set;
  // what is replaced may be as narrow as a percentage of nothing lets it be
  // (CSS Sizing 3, 5.2.2), and then its content has no size at all, whatever
  // asks for one: only a least width of a length holds it
  const compressed = !widest && compressedBy(child);
  const ofContent = (
    size: ContentSize | null,
    sized: SizeOf | null,
    squeezed = compressed,
    limit: 'least' | 'most' | null = null,
  ): number | null => {
    if (size === null || size === 'stretch' || ctx === null) return null;
    if (squeezed) return edges;
    // and one of a percentage, which waits for the width being found, is
    // the content's: its narrowest for a least width, its widest for a
    // greatest one, and for a width as it is asked
    if (typeof size === 'object' && isPct(size.fit)) {
      const most = limit ? limit === 'most' : widest;
      size = most ? 'max-content' : 'min-content';
    }
    // `fit-content` at its widest has all the room it wants, and needs
    // only the one size of its content
    const width = widest
      ? contentSizedWidth(
          child,
          ctx,
          size === 'fit-content' ? 'max-content' : size,
          Infinity,
          0,
        )
      : contentSizedWidth(child, ctx, size, 0, 0);
    forgetAround(child);
    const through = transferredWidth(child, width);
    return sized ? sizedBy(sized, through, set, style.boxSizing, NaN) : through;
  };
  // what its ratio makes of a height it has is its size too, as the size of
  // its content, and no narrower than its content for that, unless it may be
  // (`ratioMinimum`)
  const own = typeof style.width === 'number';
  const through = own ? null : widthOfItsHeight(child);
  const specified =
    ofContent(style.widthKeyword, style.widthSize) ??
    (own ? Math.max((style.width as number) + extra, edges) : null);
  const stated = specified ?? through;
  // a height it has is within its limits, which its ratio has no more to say
  // of; with none, they are what its ratio makes of them
  const transferred = (width: number): number =>
    through === null ? transferredWidth(child, width) : width;
  const most = Math.min(
    typeof style.maxWidth === 'number' ? style.maxWidth + extra : Infinity,
    ofContent(style.maxWidthKeyword, style.maxWidthSize, false, 'most') ??
      Infinity,
  );
  const basis = along ? lengthBasis(style) : null;
  const base = basis === null ? NaN : Math.max(basis + extra, edges);
  // what may neither grow nor shrink is its basis, and no content says more
  const fixed = basis !== null && !style.flexGrow && !style.flexShrink;
  let size = stated ?? (fixed ? Infinity : widest ? widest() : least());
  if (size === null) return null;
  // what a `calc-size()` of `auto` makes of its content: of a replaced box's
  // natural width, as one read from its layout has it in it (`sizeReplaced`)
  if (stated === null && !fixed && style.widthSize) {
    if (child.kind !== 'replaced') size = sizedWidth(child, size, NaN);
    else if (ctx) {
      const natural = ownIntrinsic(child);
      if (natural && !(natural.missing & 1)) {
        size = sizedWidth(
          child,
          contentSizedWidth(child, ctx, 'max-content', Infinity, 0),
          NaN,
        );
      }
    }
  }
  // which is before a basis has its say, as what a ratio makes of its least
  // and greatest heights is
  size = compressed ? edges : own ? size : transferred(size);
  const held = heldAtItsContent(style);
  const sizedLeast = autoLeast(style.minWidthKeyword, style.minWidthSize);
  if (
    through !== null &&
    (held || (sizedLeast && !scrollsAlong(style, 'x'))) &&
    child.kind !== 'replaced'
  ) {
    const narrowest = least();
    if (narrowest === null) return null;
    size = Math.max(
      size,
      sizedLeast
        ? sizedBy(sizedLeast, narrowest, child.setExtraX, style.boxSizing, NaN)
        : narrowest,
    );
  }
  const before = size;
  if (basis !== null) {
    let start = base;
    const squeezed = !style.flexShrink && compressed && base > size;
    if (held && ((!style.flexGrow && base < size) || squeezed)) {
      // what is known to be no wider than its basis at its narrowest has no
      // say here, and at its widest that leaves it unasked
      const narrowest =
        child.kind === 'replaced'
          ? replacedLeast(child, Infinity)
          : widest && ctx?.fonts && narrowerThan(child, base, ctx.fonts)
            ? base
            : least();
      if (narrowest === null) return null;
      start = Math.max(
        base,
        Math.min(
          transferred(Math.max(narrowest, through ?? 0)),
          specified ?? Infinity,
          most,
        ),
      );
    } else if (squeezed) {
      start = Math.max(
        base,
        ofContent(style.minWidthKeyword, style.minWidthSize, false, 'least') ??
          0,
      );
    }
    if (!style.flexGrow) size = Math.min(size, start);
    if (!style.flexShrink) size = Math.max(size, start);
  }
  const table =
    child.kind === 'table' &&
    (!widest || size < before || stated !== null || most < size);
  size = Math.min(size, most);
  let floor = Math.max(
    edges,
    style.minWidth === AUTO ? 0 : resolve(style.minWidth, 0) + extra,
    // — but for its widest, which a percentage takes nothing of (WPT's
    // css-sizing/replaced-percent-min-width-max-content), a control's aside
    ofContent(
      style.minWidthKeyword,
      style.minWidthSize,
      compressed &&
        !(
          style.minWidthKeyword === 'max-content' &&
          !COMPRESSED.has(child.replaced)
        ),
      'least',
    ) ?? 0,
  );
  if (table) {
    const narrowest = least();
    if (narrowest === null) return null;
    floor = Math.max(floor, narrowest);
  }
  return Math.max(size, floor) + marginsInNoRoom(child);
}

/**
 * Whether a laid-out box is no wider than a width at its narrowest, as what
 * its lines hold says with no layout of it (`wordBound`, an upper bound of
 * that): laid out at no width, an item with a basis under its content was a
 * layout more of it and all it holds for an answer that changed nothing.
 */
function narrowerThan(box: Box, width: number, fonts: FontsLike): boolean {
  if (box.layoutSerial === 0) return false;
  const edges = extraInNoRoom(box);
  return (
    wordBound(box, fonts, false, true) + edges <= width ||
    wordBound(box, fonts, true, true) + edges <= width
  );
}

/** Whether an item has an automatic minimum along a row (CSS Flexbox 4.5). */
function heldAtItsContent(style: ComputedStyle): boolean {
  return (
    style.minWidth === AUTO &&
    style.minWidthKeyword === null &&
    !scrollsAlong(style, 'x')
  );
}

/** A flex basis that is a length, or the width of its own a basis of `auto`
 *  takes: not `content`, which its content answers, nor a percentage, even of
 *  a length added to it. */
function lengthBasis(style: ComputedStyle): number | null {
  const basis = style.flexBasis === AUTO ? style.width : style.flexBasis;
  return typeof basis === 'number' ? basis : null;
}

/** What the percentages in a box's padding come to across it, its edges
 *  resolved: what a width of its content's, measured with them of nothing,
 *  is short of its border box by. */
export function percentPadding(box: Box): number {
  const { paddingLeft, paddingRight } = box.style;
  let out = 0;
  if (isPct(paddingLeft)) {
    out += box.padLeft - Math.max(0, resolve(paddingLeft, 0));
  }
  if (isPct(paddingRight)) {
    out += box.padRight - Math.max(0, resolve(paddingRight, 0));
  }
  return out;
}

/** A box's padding and borders across where there is no room, of which a
 *  percentage is nothing: what it is measured with, whatever it was last
 *  laid out in (`contentSizedWidth`). */
function extraInNoRoom(box: Box): number {
  const style = box.style;
  if (
    typeof style.paddingLeft === 'number' &&
    typeof style.paddingRight === 'number'
  ) {
    return box.horizontalExtra;
  }
  return (
    Math.max(0, edge(style.paddingLeft, 0)) +
    Math.max(0, edge(style.paddingRight, 0)) +
    box.borderLeft +
    box.borderRight
  );
}

/**
 * What a box's content comes to at its narrowest, its border box's, for a
 * walk of a min-content probe, which what the probe made of the box may not
 * say: a flex item that may not shrink was laid out at its widest, one that
 * grows at its share, and anything at all across a box with a least width
 * of its own at that width.
 *
 * So a flex box is asked of its items, with no layout of it, and a box laid
 * out at no width is read as it was. Only what has lines of its own and was
 * laid out wider is asked of its words, or laid out at no width: at each
 * level of a document, the arithmetic would walk what it holds again.
 * Kept for a flex item's life, as a layout's own asking is (`minContentOf`
 * in `flex.ts`).
 */
export function narrowestOf(
  child: Box,
  ctx: LayoutContext,
  /** Whether a layout around it comes after it anyway (`forgetAround`). */
  apart = false,
): number {
  if (child.kind === 'replaced') return replacedLeast(child, 0);
  // what a height it is given makes of what it holds is that height's alone
  const given = handsHeightOn(child) ? heightGiven(child) : null;
  if (given === null && child.intrinsicMinContent >= 0) {
    return child.intrinsicMinContent;
  }
  let width: number;
  if (
    (flexItems(child) && child.layoutSerial !== 0) ||
    (given === null && laidInNoRoom(child))
  ) {
    width = intrinsicWidth(child, undefined, ctx) + extraInNoRoom(child);
  } else {
    const exact =
      ctx.fonts && given === null
        ? exactMinContent(child, ctx.fonts, ctx.stopping, true)
        : null;
    if (exact !== null) width = exact;
    else if (given !== null) {
      width = atHeight(child, ctx, given, MIN_CONTENT_PROBE, apart);
    } else {
      width = measureIntrinsicWidth(child, ctx, MIN_CONTENT_PROBE, true);
      if (!apart) forgetAround(child);
    }
  }
  const parent = child.parent;
  // an upper bound is kept by nothing (`boundingWords`)
  if (
    given === null &&
    !wordsBounded &&
    parent !== null &&
    (flexItems(parent) || parent.style.grid)
  ) {
    child.intrinsicMinContent = width;
  }
  return width;
}

/**
 * What a flex item's content comes to at its widest, its border box's, for a
 * walk of a max-content probe, which what the layout before it made of the
 * item may not say: one with a basis of a length was laid out at that.
 *
 * Its flex box's layout at no width limit has most of them already, where
 * it measured an item whose basis is its content (`MAX_CONTENT`). One that
 * is a flex box itself is asked of its items, with no layout of it, but for
 * a column that wraps, whose lines a layout says. Only the rest is laid out
 * to find, and kept for the item's life, as its narrowest is.
 */
function widestOf(
  child: Box,
  ctx: LayoutContext,
  /** Whether a layout around it comes after it anyway (`forgetAround`). */
  apart = false,
): number {
  if (child.kind === 'replaced') {
    // not kept: its image, loading, may change it. Sized and put back as it
    // was, so that nothing around it is laid out again for it
    const { x, y, width, height } = child;
    const edges = lentEdges(child);
    layoutSubtree(child, ctx, Infinity);
    const widest = child.width;
    edges();
    child.x = x;
    child.y = y;
    child.width = width;
    child.height = height;
    return widest;
  }
  // what a height it is given makes of what it holds is that height's alone
  const given = handsHeightOn(child) ? heightGiven(child) : null;
  if (given === null && child.intrinsicMaxContent >= 0) {
    return child.intrinsicMaxContent;
  }
  const measured = given === null ? measuredMaxContent(child) : undefined;
  let width: number;
  if (measured !== undefined) width = measured + extraInNoRoom(child);
  else if (
    flexItems(child) &&
    !wrapsDown(child.style) &&
    child.layoutSerial !== 0
  ) {
    width =
      intrinsicWidth(child, undefined, undefined, ctx) + extraInNoRoom(child);
  } else if (given !== null) {
    width = atHeight(child, ctx, given, Infinity, apart);
  } else {
    width = measureIntrinsicWidth(child, ctx, Infinity, true);
    if (!apart) forgetAround(child);
  }
  if (given === null) child.intrinsicMaxContent = width;
  return width;
}

/**
 * What a box a walk at its widest reads comes to, its border box's: one in a
 * flow, or an item down a column, laid out with no limit on its width. An
 * item is as its column measured it, since what it holds was laid out at that
 * less a percentage of it. And a box at its greatest width, or what a
 * `calc-size()` made of none, may have wrapped, which what it drew does not say
 * (`softWrapped`).
 */
function widestAsLaid(
  child: Box,
  /** Its width as a walk reads it (`Stand.boxWidth`). */
  width: number,
  stood: Stand | undefined,
  seen: { cut: boolean } | undefined,
  ctx: LayoutContext,
  item: boolean,
): number {
  if (child.kind === 'replaced') {
    return item ? widestOf(child, ctx) : child.width;
  }
  // a float shrank to fit its content at its widest, which what it holds was
  // then laid out inside, a percentage of it and all
  if (child.isFloat && Number.isFinite(width)) return width;
  const measured = item ? measuredMaxContent(child) : undefined;
  if (measured !== undefined) return measured + extraInNoRoom(child);
  if (seen && stood?.cut) seen.cut = true;
  const drew =
    (stood?.inner ?? intrinsicWidth(child, seen, undefined, ctx)) +
    extraInNoRoom(child);
  const style = child.style;
  const limited =
    (style.maxWidth !== 'none' ||
      style.maxWidthKeyword !== null ||
      style.widthSize !== null) &&
    Number.isFinite(width) &&
    (!flexItems(child) || wrapsDown(style));
  // a grid's tracks stretch into the limit, which says nothing of its items,
  // and what stood read widths its layout gave, in a limit that made them
  if (!limited || (drew >= width && !style.grid && stood === undefined)) {
    return drew;
  }
  // a block that stood is where the last layout put it, in other lines
  const laid = stood === undefined || stood.serial === child.layoutSerial;
  return laid && softWrapped(child) ? width : widestOf(child, ctx);
}

/**
 * Whether a box laid out at a width wrapped a line, which says its content is
 * wider than that, with no more layout of it: a long article at its
 * `max-width` is that wide, however wide its text would come to. Its own lines
 * of text that wraps where no break is forced, and those of a block in it as
 * wide as it is.
 */
function softWrapped(box: Box): boolean {
  if (box.kind !== 'block') return false;
  const lines = box.lines;
  if (lines && lines.length > 1) {
    return box.style.whiteSpace === 'normal' && !forcesBreak(box);
  }
  for (const child of box.children) {
    if (child.kind !== 'block' || child.outOfFlow || child.isFloat) continue;
    if (child.style.width === AUTO && softWrapped(child)) return true;
  }
  return false;
}

/** Whether a `break-before` or `break-after` value forces a break in
 *  columns (CSS Fragmentation 3, 3.1). */
function forcedBreak(value: string | undefined): boolean {
  return (
    value !== undefined &&
    value !== 'auto' &&
    value !== 'avoid' &&
    !value.startsWith('avoid-')
  );
}

/** Whether an inline formatting context holds a forced line break. */
function forcesBreak(box: Box): boolean {
  for (const child of box.children) {
    if (child.kind === 'break') return true;
    if (child.kind === 'inline' && forcesBreak(child)) return true;
  }
  return false;
}

/** What is replaced comes to at its least (`replacedMinimum`), with the
 *  edges it is measured with, whatever room it was last laid out in. */
function replacedLeast(child: Box, room: number): number {
  const least = replacedMinimum(child, room);
  return least === null
    ? child.width
    : least - child.horizontalExtra + extraInNoRoom(child);
}

/** Whether a flex box is a column that wraps. */
function wrapsDown(style: ComputedStyle): boolean {
  return !style.flexDirection.startsWith('row') && style.flexWrap !== 'nowrap';
}

/** Whether a box was laid out as narrow as it comes, and can be read as it
 *  stands: at no width, or a table with no room, which is as wide as its
 *  columns there. Laid out again, a table in a table's cell was laid out once
 *  more at every level. */
function laidInNoRoom(box: Box): boolean {
  if (box.layoutSerial === 0) return false;
  if (box.width <= extraInNoRoom(box)) return true;
  const parent = box.parent;
  if (box.kind !== 'table' || box.style.width !== AUTO || !parent) return false;
  // a flex box and a grid lay an item out at widths of their own, whatever
  // theirs is: a grid with no layout yet had asked its table for its widest,
  // which was read as its narrowest
  const display = parent.style.display;
  return (
    display !== 'flex' &&
    display !== 'inline-flex' &&
    parent.width <= extraInNoRoom(parent)
  );
}

/** Whether a box's items say how wide it is: a flex box's, and not those of
 *  one its containment or its frame answers for instead, or of a grid, which
 *  has that `display` and is as wide as its tracks: tracks are of the last
 *  layout, and one a probe's block stood for was the probe's at no limit. */
function flexItems(box: Box): boolean {
  const display = box.style.display;
  return (
    (display === 'flex' || display === 'inline-flex') &&
    !box.style.grid &&
    !widthContained(box) &&
    !(framed.any && FRAMES.has(box))
  );
}

/**
 * Note that a box in what a probe walks was laid out by the walk: the layout
 * after the probe keeps what around it has not moved (`Laid`, `Natural`,
 * `ItemLaid`, each by `Box.layoutSerial`), which would leave this one as the
 * walk left it, at no width.
 */
function forgetAround(box: Box): void {
  for (let at = box.parent; at; at = at.parent) {
    at.layoutSerial = ++layoutSerial;
  }
}

/** Whether a box's edges across are lengths, or an `auto` margin, which is
 *  none where there is no room: not a percentage of the room. */
function lengthEdges(style: ComputedStyle): boolean {
  return (
    typeof style.paddingLeft === 'number' &&
    typeof style.paddingRight === 'number' &&
    (typeof style.marginLeft === 'number' || style.marginLeft === AUTO) &&
    (typeof style.marginRight === 'number' || style.marginRight === AUTO)
  );
}

/** Whether a width comes to nothing in no room, as `width: 100%` and
 *  `calc(100% - 57px)` do: no width at all to a min-content probe (CSS Sizing
 *  3, 5.2.1), where one a length is added to is that length. */
function noWidthInNoRoom(width: ComputedStyle['width']): boolean {
  return width === AUTO || (typeof width === 'object' && !(width.px! > 0));
}

/** Whether a style sets its box's width, or its least or greatest width,
 *  but for a width `none` says is none. */
function hasWidths(
  style: ComputedStyle,
  none: (width: ComputedStyle['width']) => boolean,
): boolean {
  return (
    !none(style.width) ||
    style.widthKeyword !== null ||
    style.widthSize !== null ||
    (style.minWidth !== 0 && style.minWidth !== AUTO) ||
    style.minWidthKeyword !== null ||
    style.minWidthSize !== null ||
    style.maxWidth !== 'none' ||
    style.maxWidthKeyword !== null
  );
}

function exactWords(box: Box, fonts: FontsLike): number | null {
  const style = box.style;
  // a line that does not wrap is one word, as wide as the line
  const whole = style.whiteSpace === 'nowrap';
  // `pre-wrap` keeps its spaces and hangs them where a line ends (CSS Text
  // 3, 4.1.3), so its narrowest is its widest word as `normal`'s is: a tab
  // or a line feed is no space to `spaceBreaksOnly`, which refuses them.
  // Probed, a long ProseMirror document at its least width was a line a
  // word, laid out a line at a time — tens of thousands of layouts, which
  // held Speedometer's TipTap task past its time on a Mac
  if (
    (style.whiteSpace !== 'normal' &&
      style.whiteSpace !== 'pre-wrap' &&
      !whole) ||
    style.textIndent !== 0
  ) {
    return null;
  }
  // `break-spaces` keeps its spaces where a line ends and breaks after each,
  // and its lines have them as no-break spaces (`layoutBreakSpaces`), which
  // read as one word to `widestWord`: a table's cell read so was as wide as
  // its whole text (WPT's ws-break-spaces-applies-to-006). Their text as
  // written is kept beside them, which `widestPiece` reads. Refused, the
  // block was probed a word a line: Speedometer's TipTap, a book in a flex
  // item's `break-spaces`, never finished a step
  const spaces = style.breakSpaces;
  let widest = 0;
  if (box.lines) {
    let last: object | null = null;
    const pieces: TextRun[] = [];
    let at = 0;
    for (const line of box.lines) {
      if (whole) {
        // what is on it stays on it, as wide as it is laid out where that
        // is as narrow as it comes
        for (const { box: atomic } of line.atomics) {
          const least = exactContribution(atomic, fonts, false);
          const laid = atomic.width + atomic.marginLeft + atomic.marginRight;
          if (least === null || Math.abs(least - laid) > 0.01) return null;
        }
        const uncut = uncutLine(line, fonts, true);
        if (uncut === null) return null;
        widest = Math.max(widest, uncut);
        continue;
      }
      if (line.atomics.length) return null;
      // asked only whether it is wider than the item it is in
      // (`boundingWords`), a line that holds all its words within the box
      // says none of them is wider than it is, and no word is laid out
      // a line that goes on with a word `break-word` cut holds no word of
      // it whole, and each of `break-spaces`' lines is a layout of its own,
      // which says nothing of where the word started
      if (
        wordsBounded &&
        lineHoldsItsWords(box, line, at) &&
        !(spaces && at > 0 && cutMidWord(box, at - 1))
      ) {
        widest = Math.max(widest, line.width);
        at += 1;
        // it ends where a word does, so what follows is no part of it
        if (spaces && pieces.length) pieces.push(breakRun(pieces));
        continue;
      }
      at += 1;
      const anywhere = breaksBetweenLetters(style);
      if (
        !line.edges?.length &&
        (anywhere === 'anywhere' ||
          (!spaces && line.texts.every((text) => spaceBreaksOnly(text.layout))))
      ) {
        for (const text of line.texts) {
          if (text.layout === last) continue;
          last = text.layout;
          widest = Math.max(
            widest,
            widestWord(fonts, text.layout, true, anywhere),
          );
        }
        continue;
      }
      // Its words otherwise, read off the line's own text where UAX #14
      // alone says where it breaks: inline boxes with no room of their own
      // run through it, and a word may run through one — `ab<b>cd</b>` is
      // one word (CSS Text 3, 5.1) — so the line is one text, and a line
      // ends where its words do. `break-all`, `keep-all` and `line-break`
      // move where it breaks.
      if (
        anywhere ||
        style.wordBreak !== 'normal' ||
        style.lineBreak !== 'auto'
      ) {
        return null;
      }
      for (const edge of line.edges ?? []) if (edge.width !== 0) return null;
      let hung = false;
      for (const text of line.texts) {
        const runs = lineRuns(text.layout, text.layoutLine);
        if (!runs) return null;
        hung ||= spaces && runs.some(hangsSpaces);
        pieces.push(...runs);
      }
      // a `break-spaces` block's lines are one text, cut where it wrapped,
      // a word broken between two of them read whole again. Where an inline
      // box had them laid out as `pre-wrap`'s are, their spaces hung, a
      // probe lays them out so too, and they are read so, each ending where
      // a word does
      if (pieces.length && (!spaces || (hung && !cutMidWord(box, at - 1)))) {
        pieces.push(breakRun(pieces));
      }
    }
    if (pieces.length) {
      const piece = widestPiece(fonts, spaces ? joinedRuns(pieces) : pieces);
      if (piece === null) return null;
      widest = Math.max(widest, piece);
    }
  }
  for (const child of box.children) {
    if (child.kind === 'text' || child.kind === 'break') continue;
    if (child.kind === 'inline') {
      if (!plainInline(child, style.whiteSpace)) return null;
      continue;
    }
    if (child.isFloat) return null;
    if (child.outOfFlow) continue;
    const contribution = exactContribution(child, fonts, false);
    if (contribution === null) return null;
    widest = Math.max(widest, contribution);
  }
  return widest;
}

/** A forced break in the style of the last of some runs. */
function breakRun(runs: readonly TextRun[]): TextRun {
  const last = runs[runs.length - 1];
  return (last as DocumentRun).asWritten === undefined
    ? { ...last, text: '\n' }
    : ({ ...last, text: '\n', asWritten: undefined } as DocumentRun);
}

/** Runs a wrap cut apart, joined again where they are one run's but for
 *  their text: laid out as two, each is rounded up to a 64th on its own, and
 *  a word cut across two lines measured a 64th wider than a probe finds it. */
function joinedRuns(runs: readonly TextRun[]): TextRun[] {
  const out: TextRun[] = [];
  for (const run of runs) {
    const last = out[out.length - 1];
    if (!last || !runsAlike(last, run)) {
      out.push(run);
      continue;
    }
    const a = (last as DocumentRun).asWritten;
    const b = (run as DocumentRun).asWritten;
    out[out.length - 1] = {
      ...last,
      text: last.text + run.text,
      asWritten:
        a === undefined && b === undefined
          ? undefined
          : (a ?? last.text) + (b ?? run.text),
    } as DocumentRun;
  }
  return out;
}

/** Whether two runs differ in their text alone. */
function runsAlike(a: TextRun, b: TextRun): boolean {
  const x = a as unknown as Record<string, unknown>;
  const y = b as unknown as Record<string, unknown>;
  for (const key in { ...x, ...y }) {
    if (key !== 'text' && key !== 'asWritten' && x[key] !== y[key]) {
      return false;
    }
  }
  return true;
}

/** Whether a run of a `break-spaces` block's line holds a space or a tab the
 *  engine was handed as one, which it hangs. */
function hangsSpaces(run: TextRun): boolean {
  return (run as DocumentRun).asWritten === undefined && /[ \t]/.test(run.text);
}

/** Whether `exactWords` is asked only whether a box's content is wider
 *  than the item it is in (`boundingWords`): a line that holds its words
 *  then answers with its own width, which no word on it is wider than. */
let wordsBounded = false;

/**
 * `fn` with each line that holds all its words within its box answering
 * for them with its width (`lineHoldsItsWords`): an upper bound of the
 * box's min-content width, which says only that it is no wider. A flex item's automatic minimum asks only whether
 * its content at its narrowest is wider than it is (`autoMinimums`), and
 * a long ProseMirror document laid every paragraph out again a word a
 * line, after laying it out to fit, at each of TipTap's Speedometer steps.
 */
export function boundingWords<T>(fn: () => T): T {
  const was = wordsBounded;
  wordsBounded = true;
  try {
    return fn();
  } finally {
    wordsBounded = was;
  }
}

/**
 * Whether a line of a box holds every word on it within the box's content
 * box: it is no wider, and was cut neither by `text-overflow` nor in the
 * middle of a word, as `overflow-wrap: break-word` cuts one no line holds
 * (CSS Text 3, 5.5), which leaves the line narrow and the word as wide.
 * Where a word may be cut so, a line that ends with no white space on
 * either side of where it ends is taken for one cut, a hyphen's included.
 */
function lineHoldsItsWords(box: Box, line: LineBox, index: number): boolean {
  if (!(line.width <= box.contentWidth + 0.01)) return false;
  if (CUT_LINES.has(line) || line.texts.some((t) => cutByEngine(t.layout))) {
    return false;
  }
  return !cutMidWord(box, index);
}

/**
 * Whether `overflow-wrap: break-word` may have cut the word a box's line
 * ends in, to hold what no line held whole (CSS Text 3, 5.5): the line ends
 * with no white space on either side of where it ends. Such a cut is no
 * part of the box's min-content width, which keeps the word whole, so the
 * line is narrower than what it holds. Where it cannot tell, it says so.
 */
function cutMidWord(box: Box, index: number): boolean {
  if (box.style.overflowWrap !== 'break-word') return false;
  const next = box.lines![index + 1];
  if (!next) return false;
  const end = lastCharOf(box.lines![index]);
  const start = firstCharOf(next);
  if (end === null || start === null) return true;
  // `break-spaces` breaks after a space and never between a word and the
  // first of them, so a break anywhere else is `break-word`'s
  if (box.style.breakSpaces) return !/\s/.test(end);
  return !(/\s/.test(end) || /\s/.test(start));
}

/** The last character of a line's text, or null where it has none to say. */
function lastCharOf(line: LineBox): string | null {
  const text = line.texts[line.texts.length - 1];
  if (!text) return null;
  const runs = lineRuns(text.layout, text.layoutLine);
  const run = runs?.[runs.length - 1];
  return run?.text ? run.text[run.text.length - 1] : null;
}

/** The first character of a line's text, or null where it has none. */
function firstCharOf(line: LineBox): string | null {
  const text = line.texts[0];
  if (!text) return null;
  const runs = lineRuns(text.layout, text.layoutLine);
  return runs?.[0]?.text ? runs[0].text[0] : null;
}

/** How wide a line is as a min-content width reads it: one cut short by
 *  `text-overflow` as wide as its text, or its widest word where it may
 *  wrap, which the line no longer says (CSS Overflow 3, 5.1: it is ink
 *  alone). Null where nothing here says that. */
function uncutLine(
  line: LineBox,
  fonts: FontsLike,
  whole: boolean,
): number | null {
  if (!CUT_LINES.has(line) && !line.texts.some((t) => cutByEngine(t.layout))) {
    return line.width;
  }
  if (line.texts.length !== 1 || line.atomics.length) return null;
  const layout = line.texts[0].layout;
  const uncut = whole ? uncutWidth(fonts, layout) : widestWord(fonts, layout);
  return uncut === Infinity ? null : uncut;
}

/** Whether an inline box and what is in it wrap as the text around them
 *  does. */
function plainInline(box: Box, whiteSpace: string): boolean {
  if (box.style.whiteSpace !== whiteSpace) return false;
  for (const child of box.children) {
    if (child.kind === 'text' || child.kind === 'break') continue;
    if (child.kind !== 'inline' || !plainInline(child, whiteSpace)) {
      return false;
    }
  }
  return true;
}

/**
 * An upper bound of a laid-out block's min-content width inside its edges:
 * the widest word of its lines (`widestWord`, measured or estimated from
 * its characters), the widest box on them, and the same of each block in
 * it with that block's edges. A table, a flex
 * box and anything else not laid out as blocks and lines is as wide as the
 * probe made it, which is more than it has to be; a box that is itself one
 * has no bound. `any` says it may have been laid out narrower than that, at
 * a width of any layout, where such a box is no bound: a percentage of
 * that width, or a flex box inside it, may be under what it holds at its
 * narrowest, and none is what it answers for them.
 */
function wordBound(
  box: Box,
  fonts: FontsLike,
  measured: boolean,
  any = false,
): number {
  if (box.kind !== 'block') return Infinity;
  if (framed.any && FRAMES.has(box)) return Infinity;
  let widest = 0;
  // a line that does not wrap is one word: a `nowrap` tooltip in a narrow
  // containing block was cut to its width, the rest of the line out of it
  const unbroken =
    box.style.whiteSpace === 'nowrap' || box.style.whiteSpace === 'pre';
  if (box.lines) {
    let last: object | null = null;
    for (const line of box.lines) {
      if (unbroken) widest = Math.max(widest, line.width);
      // a word across inline boxes' edges is in two fragments of text, and
      // as wide as its parts in both and the edges between: bound by the
      // widest word of each, a float in a narrow room took a letter of a
      // word of letters in bordered spans for its least width, and was cut
      // to the room (`joinsBefore`)
      let chain = 0;
      for (const text of line.texts) {
        const joins = joinsBefore(text);
        if (joins === undefined && text.layout === last) continue;
        last = text.layout;
        const own = widestWord(
          fonts,
          text.layout,
          measured,
          breaksBetweenLetters(box.style),
        );
        chain = joins === undefined ? own : chain + joins + own;
        widest = Math.max(widest, chain);
      }
      for (const placed of line.atomics) {
        const b = placed.box;
        if (any && typeof b.style.width === 'object') return Infinity;
        widest = Math.max(widest, b.width + b.marginLeft + b.marginRight);
      }
    }
  }
  for (const child of box.children) {
    if (child.outOfFlow) continue;
    if (
      child.kind !== 'block' &&
      child.kind !== 'flex' &&
      child.kind !== 'table' &&
      child.kind !== 'replaced'
    )
      continue;
    const edges = child.marginLeft + child.marginRight;
    const style = child.style;
    const flow =
      child.kind === 'block' &&
      (any
        ? !hasWidths(style, (width) => width === AUTO)
        : style.width === AUTO && style.widthKeyword !== 'max-content');
    if (any && !flow && typeof style.width !== 'number') return Infinity;
    const inner = flow
      ? wordBound(child, fonts, measured, any) + child.horizontalExtra
      : child.width;
    widest = Math.max(widest, inner + edges);
  }
  // as many columns of that as a multicol container says it has
  return columnsWide(box, widest, true);
}

/**
 * The widest thing a laid-out box drew — its max-content width.
 *
 * A block child laid out at an unbounded width *has* an unbounded width (a
 * `width: auto` block fills its containing block, and its containing block
 * was `Infinity`), so its own width says nothing and only what it drew does.
 * Skipping the non-finite ones is what stops the probe from answering
 * `Infinity` for every box that contains a paragraph.
 *
 * `seen.cut` is set where a line it measured was cut short by
 * `text-overflow`, in a box with a width to cut it at: the line is wider
 * than it was drawn, and the answer is of what was drawn. So it is for an
 * item a flex box shrank that has no lines to overflow it.
 *
 * `narrowest` says the box was laid out by the min-content probe
 * (`MIN_CONTENT_PROBE`), and the answer is its min-content width: the
 * probe lays a box out at no width, but one with a least width of its own
 * at that, and nothing in the layout tells the two apart. It is the probe's
 * context, since not all of that can be read from what it laid out
 * (`narrowestOf`). `atWidest` says the box was laid out with no limit on its
 * width, and is the context of that: an item of a flex box is as wide as
 * what its own flex basis makes of its content, which the layout does not
 * give it (`widestOf`).
 */
export function intrinsicWidth(
  box: Box,
  seen?: { cut: boolean },
  narrowest?: LayoutContext,
  atWidest?: LayoutContext,
): number {
  // under size containment, as though it held nothing: the size
  // `contain-intrinsic-size` gives it, or none (CSS Containment 2, 3.2) —
  // but a grid's tracks, and a multicol container's columns, which are
  // there with nothing in them
  if (widthContained(box)) {
    return (
      intrinsicContained(box, 'width') ??
      (box.style.grid ? GRID_TRACKS.get(box)?.empty?.width : undefined) ??
      columnsWide(box, 0, Number.isFinite(box.width))
    );
  }
  // a formula wraps nowhere, so it is as wide at its narrowest as at its
  // widest: what its layout came to (`layout/math.ts`)
  if (mathml.any && box !== flowing) {
    const width = MATH_WIDTHS.get(box);
    if (width !== undefined) return width;
  }
  // the root of an orthogonal flow is as wide as its frame came to down
  // its block axis, at its least and its most (CSS Writing Modes 4, 7.3.2),
  // which every layout of it lays out (`layoutFramed`)
  if (framed.any) {
    const frame = FRAMES.get(box);
    if (frame) return Number.isFinite(frame.height) ? frame.height : 0;
  }
  // a table is as wide as its layout made it: its columns, the spacing
  // either side of them and between, and its captions' least (`layoutTable`)
  // — at no width limit its widest, and at none its narrowest. What it
  // holds says less: its rows run from the first column to the last, the
  // spacing either side outside them, and measured by them a table in a
  // flex row, a grid, a float or an `inline-table` came to that much too
  // narrow, and its columns gave it up
  if (box.kind === 'table' && Number.isFinite(box.width)) {
    return Math.max(0, box.width - box.horizontalExtra);
  }
  // a grid laid out at no width limit has its columns at their widest, and
  // is as wide as they are — an item that runs past its column makes it no
  // wider — or, where it has none, as where its items end
  if (box.style.grid) {
    const tracks = GRID_TRACKS.get(box);
    const cols = tracks?.cols;
    if (cols?.length) {
      return Math.max(
        cols[cols.length - 1][1] - cols[0][0],
        tracks!.atNarrowest,
      );
    }
    let right = 0;
    for (const child of box.children) {
      if (child.outOfFlow || child.kind === 'text') continue;
      right = Math.max(
        right,
        child.x - box.contentX + child.width + child.marginRight,
      );
    }
    return right;
  }
  let widest = 0;
  // A row of flex items is as wide as all of them side by side, and gaps
  // between them; any other box is as wide as the widest thing in it. So
  // is a row that wraps, at its narrowest: each of its items may be a line
  // of its own, and it is as wide as the widest of them (CSS Flexbox
  // 9.9.1). Summed, a wrapping row of three 30px items made a
  // `width: min-content` box around it 90 wide, the items side by side,
  // where Chrome has 30, one under another
  const display = box.style.display;
  const row =
    (display === 'flex' || display === 'inline-flex') &&
    box.style.flexDirection.startsWith('row');
  const wraps = row && narrowest && box.style.flexWrap !== 'nowrap';
  const flexAtWidest =
    atWidest !== undefined && (display === 'flex' || display === 'inline-flex');
  // the lines of a column that wraps, each as wide as its widest item
  const across =
    flexAtWidest && wrapsDown(box.style) ? columnLines(box) : undefined;
  const reached = across ? new Map<Box, number>() : null;
  // and a balanced row's widths, whose lines say how wide it is
  const balanced: number[] | null =
    flexAtWidest && row && box.style.flexBalance ? [] : null;
  let total = 0;
  let items = 0;
  const lines = box.lines;
  if (lines) {
    // a float met in a line stands beside what the line holds, at its
    // width, as does a row of them beside no line
    const fonts = narrowest?.fonts;
    const whole = box.style.whiteSpace === 'nowrap';
    let indents: ReturnType<typeof blockIndents> | undefined;
    for (const line of lines) {
      let width = (fonts ? uncutLine(line, fonts, whole) : null) ?? line.width;
      // what is on a line at a percentage gave up width to it with no
      // overflow to show for it, and at its narrowest is no width at all, but
      // its own narrowest, which the line has none of
      for (const { box: atomic } of line.atomics) {
        if (typeof atomic.style.width !== 'object') continue;
        if (seen) seen.cut = true;
        if (!narrowest) continue;
        const least = itemAtNarrowest(atomic, false, narrowest, () =>
          narrowestOf(atomic, narrowest),
        )!;
        const laid = atomic.width + atomic.marginLeft + atomic.marginRight;
        width = whole
          ? width + Math.max(0, least - laid)
          : Math.max(width, least);
      }
      // a negative margin after a box takes back what the line is wide by,
      // and at its widest a box is no less than at its narrowest, which that
      // box makes it (CSS Sizing 3, 5.1; csswg-drafts#12076; WPT's
      // min-content-le-max-content.tentative) — but where the line does not
      // wrap, which is one width at either. What starts the line has its
      // `text-indent` there too, and what wraps to a line of its own only the
      // one `hanging` gives it
      if (!narrowest && !whole && box.style.whiteSpace !== 'pre') {
        for (const [i, { box: atomic, before }] of line.atomics.entries()) {
          indents ??= blockIndents(box, NaN);
          const starts = i === 0 && before === 0;
          const lead = !starts
            ? indents.soft
            : line === lines[0]
              ? indents.first
              : indents.forced;
          const laid =
            atomic.width + atomic.marginLeft + atomic.marginRight + lead;
          if (laid <= width) continue;
          const { width: own } = atomic.style;
          if (
            typeof own === 'number' ||
            (own === AUTO && atomic.kind === 'replaced')
          ) {
            width = laid;
          } else if (atWidest) {
            width = Math.max(
              width,
              itemAtNarrowest(atomic, false, atWidest, () =>
                narrowestOf(atomic, atWidest),
              )! + lead,
            );
          }
        }
      }
      widest = Math.max(
        widest,
        width + (line.indent ?? 0) + (line.floats ?? 0),
      );
    }
    widest = Math.max(widest, box.floatRow);
    // a line that `overflow-wrap: break-word` cut in the middle of a word
    // is narrower than the word, which a flex item's automatic minimum
    // keeps whole: an item shrunk until its label broke a letter apart,
    // blog.google's "Newsletter", drew no wider than it was
    if (seen && !seen.cut && box.style.overflowWrap === 'break-word') {
      for (let i = 0; i < lines.length - 1 && !seen.cut; i += 1) {
        if (cutMidWord(box, i)) seen.cut = true;
      }
    }
    // a line `text-overflow` cut short is wider than this finds it, an
    // anonymous block's by its container's
    if (seen && !seen.cut && overflowStyleOf(box).textOverflow === 'ellipsis') {
      seen.cut = lines.some(
        (line) =>
          CUT_LINES.has(line) ||
          line.texts.some((text) => cutByEngine(text.layout)),
      );
    }
  }
  // Floats among blocks stand side by side too, as many as come together,
  // where each block in flow is a line of its own; one with a formatting
  // context of its own stands beside them (as Blink measures them). Taken
  // for the widest of them, a floated menu's items were one under another.
  // That is at the box's widest, laid out at no width limit; at its
  // narrowest each is as narrow as it can be, and one under another.
  const sideBySide = !Number.isFinite(box.width);
  let left = 0;
  let right = 0;
  /** In a multicol container, the widest box that spans its columns. */
  const spanning = isMulticol(box);
  let spanned = 0;
  for (const child of spanning ? withSpanners(box) : box.children) {
    if (child.kind === 'text' || child.kind === 'break') continue;
    if (child.outOfFlow) continue;
    // one that spans the columns of a container around this box is measured
    // with that container's (`withSpanners`)
    if (!spanning && child.style.columnSpan && isSpanner(child)) continue;
    // what sits in the lines is measured with them, indent and all: an
    // inline-block after a negative `text-indent` ends where its line does
    if (lines && (isInlineLevel(child) || child.isFloat)) continue;
    const style = child.style;
    // a collapsed item is no part of its row's length, nor its gap
    if (row && style.visibility === 'collapse') continue;
    const margins = child.marginLeft + child.marginRight;
    // a block a probe took for what it came to before is where the last
    // layout put it, and is what it came to then (`STOOD`); one a probe
    // laid out was read as it was laid out (`standAfter`)
    const stood =
      (stoodAny && probesOpen > 0 ? STOOD.get(child) : undefined) ??
      standOf(child);
    const width = stood !== undefined ? stood.boxWidth : child.width;
    const own = Number.isFinite(width) ? width + margins : 0;
    // a minimum's percentage is of zero here (CSS Sizing 3 5.2.1), which
    // leaves a `calc()` its pixels
    const min =
      style.minWidth === 0 || style.minWidth === AUTO
        ? 0
        : resolve(style.minWidth, 0) + contentExtra(child);
    let contribution: number;
    // At its narrowest it is what its own narrowest makes it, which no
    // width it was laid out at says.
    if (narrowest && style.visibility !== 'collapse') {
      contribution = itemAtNarrowest(child, row && !wraps, narrowest, () =>
        narrowestOf(child, narrowest),
      )!;
    } else if (atWidest && style.visibility !== 'collapse') {
      // down a column laid out with no limit on its width each is laid out
      // at its widest, as a block in a flow is, and is read as that
      contribution =
        flexAtWidest && (row || !sideBySide)
          ? itemAtWidest(child, row, atWidest)
          : itemAt(
              child,
              false,
              atWidest,
              () =>
                child.kind === 'table' ? width : narrowestOf(child, atWidest),
              () =>
                widestAsLaid(child, width, stood, seen, atWidest, flexAtWidest),
            )!;
      // A width of its own is what a child contributes, whatever its content
      // does past it (CSS Sizing 3 5.1); a percentage one is cyclic here and
      // counts as `auto`, so its content decides.
    } else if (typeof style.width === 'number') {
      contribution = Math.max(own, min + margins);
      // And it is that width where the box was laid out at less. In a row
      // of flex items it was shrunk to fit the width this is measured at,
      // and what an item gives its flex box's own size is its width (CSS
      // Flexbox 9.9.3); under a percentage `max-width` it was cut short,
      // by a percentage of the size being worked out, which is none to
      // what a box contributes (5.2.1). But a replaced box's is of nothing
      // at its least and none at its most: as it was laid out.
      const cyclic = typeof style.maxWidth === 'object';
      if (cyclic ? child.kind !== 'replaced' : row) {
        let stated = style.width + contentExtra(child);
        if (typeof style.maxWidth === 'number') {
          stated = Math.min(stated, style.maxWidth + contentExtra(child));
        }
        stated = Math.max(stated, child.horizontalExtra, min);
        contribution = Math.max(contribution, stated + margins);
      }
    } else {
      let drew: number;
      if (stood !== undefined && narrowest) {
        // read from a walk that was not at its narrowest (`standAfter`)
        drew = narrowestOf(child, narrowest) - extraInNoRoom(child);
      } else if (stood !== undefined) {
        drew = stood.inner;
        if (seen && stood.cut) seen.cut = true;
      } else drew = intrinsicWidth(child, seen, narrowest);
      // and a `calc-size()` of what it drew, a percentage in it of nothing:
      // what is replaced was laid out at what that makes (`sizeReplaced`)
      const border = drew + child.horizontalExtra;
      let inner =
        child.kind === 'replaced' ? border : sizedWidth(child, border, NaN);
      if (typeof style.maxWidth === 'number') {
        inner = Math.min(inner, style.maxWidth + contentExtra(child));
      }
      if (min > inner) inner = min;
      if (style.minWidthKeyword && style.minWidthSize) {
        inner = Math.max(
          inner,
          sizedBy(
            style.minWidthSize,
            drew + child.horizontalExtra,
            child.setExtraX,
            style.boxSizing,
            NaN,
          ),
        );
      }
      contribution = Math.max(inner + margins, own);
    }
    // and an item that gave up width to its flex box with no line to show
    // for it, as what is replaced, a size of its content and a ratio do, may
    // be wider than it was drawn too
    if (
      seen &&
      (display === 'flex' || display === 'inline-flex') &&
      (child.kind === 'replaced' ||
        style.widthKeyword !== null ||
        style.aspectRatio !== null)
    ) {
      seen.cut = true;
    }
    reached?.set(child, contribution);
    if (spanning && spansColumns(child)) {
      // across the columns, and no part of what a column is as wide as
      spanned = Math.max(spanned, contribution);
      continue;
    }
    if (row && !wraps) {
      total += contribution;
      items += 1;
      balanced?.push(contribution);
    } else if (wraps || !sideBySide) widest = Math.max(widest, contribution);
    else if (child.isFloat) {
      const clear = style.clear;
      if (clear !== 'none') {
        widest = Math.max(widest, left + right);
        if (clear !== 'right') left = 0;
        if (clear !== 'left') right = 0;
      }
      if (style.float === 'right') right += contribution;
      else left += contribution;
    } else {
      const beside = establishesBFC(child) ? left + right : 0;
      widest = Math.max(widest, beside + contribution, left + right);
      left = 0;
      right = 0;
    }
  }
  widest = Math.max(widest, left + right);
  if (row && items) {
    const gap = gapOf(box.style.columnGap, NaN);
    if (balanced) {
      widest = Math.max(widest, balancedWidest(box.style, balanced, gap));
    } else widest = Math.max(widest, total + gap * (items - 1));
  }
  if (flexAtWidest && row && box.style.flexWrap !== 'nowrap') {
    widest = Math.max(widest, widestInALine(box, atWidest));
  }
  if (across && reached) {
    let wide = gapOf(box.style.columnGap, NaN) * (across.length - 1);
    for (const line of across) {
      let most = 0;
      for (const item of line) most = Math.max(most, reached.get(item) ?? 0);
      // and as wide as its items lined up by their baselines reach either
      // side of it, as they were laid out (WPT's css-flexbox/
      // intrinsic-size/col-wrap-baseline-001)
      const lined = line.filter((b) => baselineKind(box.style, b.style));
      if (lined.length > 1) {
        most = Math.max(
          most,
          Math.max(...lined.map((b) => b.x + b.width + b.marginRight)) -
            Math.min(...lined.map((b) => b.x - b.marginLeft)),
        );
      }
      wide += most;
    }
    widest = Math.max(widest, wide);
  }
  // and no narrower than a box that spans them
  if (isMulticol(box)) {
    return Math.max(columnsWide(box, widest, !sideBySide), spanned);
  }
  return widest;
}

/** Whether a box is a multicol container: a block container with columns,
 *  a table's cell among them (CSS Multi-column 1, 2; WPT's css-multicol/
 *  table/table-cell-as-multicol). */
export function isMulticol(box: Box): boolean {
  return (
    box.style.columns !== 0 &&
    (box.kind === 'block' || box.kind === 'table-cell')
  );
}

/** How wide a multicol container is whose content is `widest`: as its columns
 *  side by side, each as wide as that or as `column-width` says, and the gaps
 *  between them. Any other box's content. */
function columnsWide(box: Box, widest: number, least = false): number {
  const style = box.style;
  if (!isMulticol(box)) return widest;
  const count = style.columnCount ?? 1;
  const gap = style.columnGapNormal
    ? style.fontSize
    : gapOf(style.columnGap, NaN);
  // `column-width` is how wide a column is, whatever it holds, which may
  // overflow it (WPT's css-multicol/multicol-width-005); and at its narrowest
  // the container is one column, no wider than that: with less room it has
  // fewer of them (multicol-width-004), as Chromium and Firefox have both
  if (least && style.columnWidth !== null) {
    return Math.min(widest, style.columnWidth);
  }
  // — but one that says how many there are as well has each as wide as what
  // it holds where that is wider, as Chromium and WebKit have it (WPT's
  // css-grid/grid-lanes/baseline/column-grid-lanes-container-baseline-003b)
  // — and one that says only how wide they are is at its widest what it
  // holds is on one line, or a column where that is wider (w3c/csswg-drafts
  // #4952; WPT's css-multicol/multicol-shrink-to-fit-wrappable-content)
  const column = Math.max(widest, style.columnWidth ?? 0);
  return column * count + gap * (count - 1);
}

/** What a multicol container's width is measured from: its children, and the
 *  boxes that span its columns from inside them (`isSpanner`). */
function withSpanners(box: Box): Box[] {
  const inside = spannedRows(box)?.spanners.filter((s) => s.parent !== box);
  return inside?.length ? [...box.children, ...inside] : box.children;
}

/**
 * How wide a row that wraps is at its narrowest, the least it is at its
 * widest. Side by side its items may come to less than one comes to on a line
 * of its own, where a basis has no say (`itemAtNarrowest`): beside a basis
 * under its item, or a margin that takes room back. Only those can make it
 * the widest, so nothing is asked of a box with neither.
 */
function widestInALine(box: Box, ctx: LayoutContext): number {
  const short = box.children.some(
    ({ style }) =>
      (!style.flexGrow && typeof style.flexBasis === 'number') ||
      edge(style.marginLeft, 0) < 0 ||
      edge(style.marginRight, 0) < 0,
  );
  if (!short) return 0;
  let widest = 0;
  for (const child of box.children) {
    if (child.kind === 'text' || child.kind === 'break') continue;
    if (child.outOfFlow) continue;
    const contribution = itemAtNarrowest(child, false, ctx, () =>
      narrowestOf(child, ctx),
    )!;
    widest = Math.max(widest, contribution);
  }
  return widest;
}

/** What a box's own width leaves out of its border box: its padding and
 *  border, unless `box-sizing` puts them in. */
function contentExtra(box: Box): number {
  return box.style.boxSizing === 'border-box' ? 0 : box.setExtraX;
}

/**
 * A replaced box's size, from its style and what it has of an intrinsic
 * width, height and ratio (CSS 2.1 10.3.2 and 10.6.2), within its minimum
 * and maximum (10.4, 10.7).
 *
 * An image has all three, a frame and a control their default size and no
 * ratio — so the axis the style does not set keeps its own, and a text field
 * `width: 100%` is not stretched to twice its height. An SVG may have any of
 * them: a height and nothing else is 300 pixels wide, a ratio and nothing
 * else fills its containing block, and nothing at all is 300 by 150 — the
 * default object size, which the builder leaves in `Intrinsic` for an axis
 * its `missing` names.
 *
 * A limit applied to one axis carries to the other through the ratio: an
 * image `max-width: 100%` narrower than itself keeps its proportions, where
 * clamping each axis alone squashed it — the `<img width="600">` of every
 * mail template, in a narrow column.
 */
function sizeReplaced(
  box: Box,
  containingWidth: number,
  /** The room `stretch` fills: the containing block's width, or less of
   *  it beside floats (CSS Sizing 3, 4.2). */
  stretchRoom = containingWidth,
  /** The width a block would fill here, which a ratio with no size takes:
   *  the containing block's, or what an absolute box's insets leave of it
   *  (CSS Position 3, 4.1). */
  blockRoom = containingWidth,
): void {
  const style = box.style;
  const base = box.percentHeightBase;
  // everything below is the content box's; a `border-box` length is not
  const hx = style.boxSizing === 'border-box' ? box.horizontalExtra : 0;
  const vx = style.boxSizing === 'border-box' ? box.verticalExtra : 0;
  // A percentage of its block size compresses nothing (csswg-drafts#12133):
  // across a vertical one, it is no size at all at the narrowest a probe
  // measures, where it would take it to nothing
  const uncompressed =
    probesOpen > 0 &&
    containingWidth === MIN_CONTENT_PROBE &&
    style.writingMode !== 'horizontal-tb';
  // and a control keeps its size under a percentage greatest width
  // (`compressedBy`), so at the narrowest a probe measures it is none
  const keepsItsSize = (len: Len): boolean =>
    isPct(len) &&
    COMPRESSED.has(box.replaced) &&
    probesOpen > 0 &&
    containingWidth === MIN_CONTENT_PROBE;
  const across = (len: Len): number | null => {
    if (uncompressed && isPct(len)) return null;
    const v = resolveOrNull(len, containingWidth);
    return v === null ? null : Math.max(0, v - hx);
  };
  const down = (len: Len): number | null => {
    const v = resolveOrNull(len, base);
    return v === null ? null : Math.max(0, v - vx);
  };
  // `stretch` is what the margins leave of the containing block, as a
  // content box, and of its height where that is definite
  const stretchedHeight =
    style.heightKeyword === 'stretch' ? stretchHeight(box) : null;
  const stretchedWidth = Number.isFinite(stretchRoom)
    ? Math.max(
        0,
        stretchRoom - box.marginLeft - box.marginRight - box.horizontalExtra,
      )
    : null;
  let width =
    style.widthKeyword === 'stretch' && stretchedWidth !== null
      ? stretchedWidth
      : across(style.width);
  let height =
    stretchedHeight !== null
      ? Math.max(0, stretchedHeight - box.verticalExtra)
      : down(style.height);
  // under size containment, as though it had no size or ratio of its own
  // but the one `contain-intrinsic-size` gives it (`ownIntrinsic`)
  const own = ownIntrinsic(box) ?? NO_INTRINSIC;
  const iw = own.missing & 1 ? null : own.width;
  // `aspect-ratio` over its own, unless written `auto` and it has one
  const aspect = style.aspectRatio;
  const pages = aspect !== null && !(aspect.auto && own.ratio > 0);
  const ratio = pages ? aspect.ratio : own.ratio;
  // and its natural height with it, where it has a natural width: the
  // height the page's ratio makes of that (CSS Sizing 4, 5.1), and no
  // longer the one its own ratio did
  const ih =
    own.missing & 2 || (pages && iw !== null && ratio > 0) ? null : own.height;
  // A ratio of the page's is of the box `box-sizing` names (CSS Sizing 4,
  // 5.1): one axis's content size to the other's goes through the border
  // box there. Written with `auto`, it is of the content box, as the
  // replaced element's own is, whichever it is.
  const outer = pages && !aspect.auto && style.boxSizing === 'border-box';
  const ox = outer ? box.horizontalExtra : 0;
  const oy = outer ? box.verticalExtra : 0;
  const widthOf = (h: number): number => Math.max(0, (h + oy) * ratio - ox);
  const heightOf = (w: number): number => Math.max(0, (w + ox) / ratio - oy);
  // the width a block would have here: what a ratio with no size fills, and
  // an `hr`, whose whole appearance is its border across the line
  const room = (): number => {
    const w =
      blockRoom - box.marginLeft - box.marginRight - box.horizontalExtra;
    return Number.isFinite(w) ? Math.max(0, w) : 0;
  };

  // a limit that is its content's: what its ratio makes of the size it has the
  // other way, and else its natural one (CSS Sizing 3, 5.1), narrowest and
  // widest alike
  const heldDown = (height: number | null): number | null =>
    height === null
      ? null
      : Math.max(
          down(style.minHeight) ?? 0,
          Math.min(
            height,
            style.maxHeight === 'none'
              ? Infinity
              : (down(style.maxHeight) ?? Infinity),
          ),
        );
  let tall = heldDown(height);
  const contentWidth = (none: number): number => {
    if (tall !== null && ratio > 0) return widthOf(tall);
    // one of a ratio alone is as wide as its room, which is no limit
    if (iw === null && ih === null && ratio > 0) return none;
    const natural = iw ?? (ih !== null && ratio > 0 ? widthOf(ih) : own.width);
    if (!(ratio > 0)) return natural;
    // and within what its ratio makes of its least and greatest heights,
    // the least winning (CSS Sizing 4, 5.1): a canvas 100px square under
    // `min-height: 200px; max-width: min-content` was held to 100 where
    // it is 200 (WPT's css-sizing/aspect-ratio/
    // replaced-element-intrinsic-contribution-transferred-min-width-001)
    let out = natural;
    const most = style.maxHeight === 'none' ? null : down(style.maxHeight);
    if (most !== null && Number.isFinite(most))
      out = Math.min(out, widthOf(most));
    const least = down(style.minHeight);
    if (least !== null && least > 0) out = Math.max(out, widthOf(least));
    return out;
  };
  const contentHeight = (): number => {
    if (width !== null && ratio > 0) return heightOf(width);
    if (iw === null && ih === null && ratio > 0) return heightOf(room());
    let out = ih ?? (iw !== null && ratio > 0 ? heightOf(iw) : own.height);
    if (!(ratio > 0)) return out;
    // and within its least and greatest widths, as its width is within its
    // heights (WPT's keyword-sizes-on-replaced-element)
    const most = style.maxWidth === 'none' ? null : across(style.maxWidth);
    if (most !== null && Number.isFinite(most))
      out = Math.min(out, heightOf(most));
    const least = across(style.minWidth);
    if (least !== null && least > 0) out = Math.max(out, heightOf(least));
    return out;
  };
  // a `calc-size()` of `auto` or of a keyword is worked out from the size that
  // gives it (CSS Values 5, 9), its height first, which its width may be of
  const sizedDown = (sized: SizeOf, of: number): number =>
    sizedBy(
      sized,
      of + box.verticalExtra,
      box.setExtraY,
      style.boxSizing,
      base,
    ) - box.verticalExtra;
  const sizedAcross = (sized: SizeOf, of: number): number =>
    sizedBy(
      sized,
      of + box.horizontalExtra,
      box.setExtraX,
      style.boxSizing,
      containingWidth,
    ) - box.horizontalExtra;
  if (style.heightSize && style.height === AUTO) {
    height = sizedDown(style.heightSize, height ?? contentHeight());
    tall = heldDown(height);
  }
  if (style.widthSize && style.width === AUTO) {
    width = sizedAcross(style.widthSize, width ?? contentWidth(room()));
  }
  // A control is compressed along its line by a percentage of a size, so it
  // has no narrowest and what fits its room is no more than that (CSS Sizing
  // 3, 5.2.2); and a range has no least size across it, as in Chrome
  const least = (
    keyword: ComputedStyle['minWidthKeyword'],
    size: Len,
    inline: boolean,
    content: number,
    fits: () => number,
  ): number => {
    if (!COMPRESSED.has(box.replaced)) return content;
    if (!inline) return box.replaced === 'range' ? 0 : content;
    if (!isPct(size)) return content;
    if (keyword === 'min-content') return 0;
    return keyword === 'fit-content' ? Math.min(content, fits()) : content;
  };
  const lineAcross = style.writingMode === 'horizontal-tb';
  const minW =
    (style.minWidthKeyword === 'stretch'
      ? stretchedWidth
      : style.minWidthKeyword
        ? least(
            style.minWidthKeyword,
            style.width,
            lineAcross,
            contentWidth(0),
            room,
          )
        : null) ??
    across(style.minWidth) ??
    0;
  // `stretch` down is what the margins leave of a definite height, and none
  // where it is indefinite (CSS Sizing 4, 6.1)
  const stretchedDown = (): number | null => {
    const outer = stretchHeight(box);
    return outer === null ? null : Math.max(0, outer - box.verticalExtra);
  };
  const minH = style.minHeightKeyword
    ? style.minHeightKeyword === 'stretch'
      ? (stretchedDown() ?? 0)
      : least(
          style.minHeightKeyword,
          style.height,
          !lineAcross,
          contentHeight(),
          () => (Number.isFinite(base) ? base : 0),
        )
    : (down(style.minHeight) ?? 0);
  // a maximum below the minimum is the minimum (10.4)
  const maxW = Math.max(
    minW,
    style.maxWidthKeyword === 'stretch' && stretchedWidth !== null
      ? stretchedWidth
      : style.maxWidthKeyword && style.maxWidthKeyword !== 'stretch'
        ? contentWidth(Infinity)
        : style.maxWidth === 'none' || keepsItsSize(style.maxWidth)
          ? Infinity
          : (across(style.maxWidth) ?? Infinity),
  );
  const maxH = Math.max(
    minH,
    style.maxHeightKeyword === 'stretch'
      ? (stretchedDown() ?? Infinity)
      : style.maxHeightKeyword
        ? contentHeight()
        : style.maxHeight === 'none'
          ? Infinity
          : (down(style.maxHeight) ?? Infinity),
  );
  let w: number;
  let h: number;
  if (width === null && height === null && ratio > 0) {
    // both auto, with a ratio: the size it asks for, then the table in 10.4,
    // which moves both axes together
    if (iw !== null) {
      w = iw;
      h = ih ?? heightOf(iw);
    } else if (ih !== null) {
      h = ih;
      w = widthOf(ih);
    } else if (Number.isFinite(containingWidth)) {
      // a ratio and no size: CSS 2.1 leaves it undefined and suggests the
      // width a block would have, which is what browsers do
      w = room();
      h = heightOf(w);
    } else {
      // and where the containing block waits on this box, it has no size
      // to give it but what its least sizes ask for through its ratio, as
      // all three engines have it: an `<svg viewBox>` alone in a box
      // `width: max-content` is 0 by 0, and one `min-height: 30px` in a
      // flex item 60 by 30 at a ratio of 2 (WPT's `svg-intrinsic-size-004`,
      // `replaced-element-transferred-size-flex`), where it took the
      // default object size, 300 wide
      // — but for a width that is a percentage of what waits on it, which
      // comes to `auto` here and to its share once the box has its width:
      // that is the default object width's, as Chromium and WebKit size
      // an `<svg viewBox>` `width: 10%` in a box `width: max-content`, as
      // 300px wide where it is 0 with no width (WPT's svg-intrinsic-size-006)
      w = isPct(style.width)
        ? Math.max(minW, own.width)
        : Math.max(minW, widthOf(minH));
      h = heightOf(w);
    }
    // the boxes the ratio is of, whose sides it scales together (WPT's
    // css-sizing/aspect-ratio/replaced-element-042)
    [w, h] = constrained(
      w + ox,
      h + oy,
      minW + ox,
      maxW + ox,
      minH + oy,
      maxH + oy,
    );
    w = Math.max(0, w - ox);
    h = Math.max(0, h - oy);
  } else {
    // one axis set, or no ratio: the width, clamped, and then the height
    // from the width that was used (10.3.2's "the rules above are applied
    // again" for a limit)
    const usedHeight = height === null ? null : clamp(height, minH, maxH);
    if (width !== null) w = width;
    else if (usedHeight !== null && ratio > 0) w = widthOf(usedHeight);
    else w = own.width;
    w = clamp(w, minW, maxW);
    // A control is an inline block to CSS and no replaced element (HTML's
    // rendering section), so where a ratio of the page's makes its width
    // of its height, its automatic minimum width is its content's, as a
    // block's is (CSS Sizing 4, 5.2): a `<select>` 50px tall at 1/1 is as
    // wide as the option it shows (WPT's select-element-001), and a scroll
    // container has none, a `<textarea>` in every engine
    if (
      width === null &&
      usedHeight !== null &&
      pages &&
      ratio > 0 &&
      iw !== null &&
      style.minWidth === AUTO &&
      !style.minWidthKeyword &&
      isControl(box) &&
      box.replaced !== 'textarea' &&
      !scrolls(style)
    ) {
      w = Math.max(w, Math.min(iw, maxW));
    }
    if (usedHeight !== null) h = usedHeight;
    else if (ratio > 0) h = clamp(heightOf(w), minH, maxH);
    else h = clamp(own.height, minH, maxH);
  }
  box.width = w + box.horizontalExtra;
  box.height = h + box.verticalExtra;
}

/** The controls a percentage of a size compresses (`sizeReplaced`). */
const COMPRESSED: ReadonlySet<string> = new Set([
  'input',
  'textarea',
  'select',
  'button',
  'file',
  'range',
  'color',
]);

/** What a replaced box with nothing to say about its size has: `hr`. */
const NO_INTRINSIC: Intrinsic = { width: 0, height: 0, missing: 0, ratio: 0 };

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}

/**
 * CSS 2.1 10.4's table, for a replaced box sized by its ratio alone: a
 * limit on either axis is met by scaling both, and where the two axes' limits
 * disagree, the one that asks for more change wins.
 */
function constrained(
  w: number,
  h: number,
  minW: number,
  maxW: number,
  minH: number,
  maxH: number,
): [number, number] {
  if (!(w > 0 && h > 0)) return [clamp(w, minW, maxW), clamp(h, minH, maxH)];
  if (w > maxW && h > maxH) {
    return maxW / w <= maxH / h
      ? [maxW, Math.max(minH, (maxW * h) / w)]
      : [Math.max(minW, (maxH * w) / h), maxH];
  }
  if (w < minW && h < minH) {
    return minW / w <= minH / h
      ? [Math.min(maxW, (minH * w) / h), minH]
      : [minW, Math.min(maxH, (minW * h) / w)];
  }
  if (w < minW && h > maxH) return [minW, maxH];
  if (w > maxW && h < minH) return [maxW, minH];
  if (w > maxW) return [maxW, Math.max((maxW * h) / w, minH)];
  if (w < minW) return [minW, Math.min((minW * h) / w, maxH)];
  if (h > maxH) return [Math.max((maxH * w) / h, minW), maxH];
  if (h < minH) return [Math.min((minH * w) / h, maxW), minH];
  return [w, h];
}

/**
 * Place and size a float, and register it with the formatting context.
 *
 * The formatting context holds every float in it, and its band is as wide
 * as its root; a float is placed within its own containing block's content
 * box, which may be narrower (CSS 2.1 9.5.1, rules 1 and 7). Floats placed
 * earlier still push it over wherever they reach into that box. Placed in
 * the formatting context's band, a float in a nested block sat at the
 * root's edge — outside its parent's padding and the body's margin.
 */
function layoutFloat(
  box: Box,
  ctx: LayoutContext,
  floats: FloatContext,
  y: number,
  containingLeft: number,
  containingWidth: number,
): void {
  sizeFloat(box, ctx, containingWidth);
  placeFloat(box, floats, y, containingLeft, containingWidth, ctx);
}

/** Lay a float out at its own width, and answer its outer width. */
function sizeFloat(
  box: Box,
  ctx: LayoutContext,
  containingWidth: number,
): number {
  resolveEdges(box, containingWidth);
  if (box.kind === 'replaced') sizeReplaced(box, containingWidth);
  else layoutOwn(box, ctx, shrinkToFitWidth(box, ctx, containingWidth));
  return box.width + box.marginLeft + box.marginRight;
}

/** Put a float that is laid out as high as it goes from `y`, and to its
 *  side, and note it in the float context. */
function placeFloat(
  box: Box,
  floats: FloatContext,
  y: number,
  containingLeft: number,
  containingWidth: number,
  ctx: LayoutContext,
  /** Whether it may be pushed to the next column (`pushedToNextColumn`). */
  pushes = true,
): void {
  const outerWidth = box.width + box.marginLeft + box.marginRight;
  const initial =
    initialLetters.any &&
    box.pseudo === 'first-letter' &&
    initialLetterOf(box.style) !== null;
  const side = box.style.float === 'right' ? 'right' : 'left';
  const clearance = floats.clearance(box.style.clear, side);
  const from = Math.max(y, clearance === -Infinity ? y : clearance);
  const left = containingLeft;
  const right = containingLeft + containingWidth;
  let top = floats.placeAt(from, outerWidth, side, left, right, initial);
  // a float that does not fit what is left of its column goes to the top
  // of the next, and what comes after it is laid out as though it were not
  // here (CSS Fragmentation 3, 4.3, parallel flows; WPT's css-break/
  // tall-float-pushed-to-next-fragmentainer-*): where the columns are of a
  // height known as the strip is laid out, and the float cannot break
  const pushed = pushes ? pushedToNextColumn(box, top) : null;
  if (pushed !== null) {
    PUSHED_FROM.set(box, top);
    top = floats.placeAt(pushed, outerWidth, side, left, right);
  } else PUSHED_FROM.delete(box);
  // an initial letter is past every float it is beside, not those at its top
  const band = floats.bandAt(
    top,
    initial ? Math.max(1, box.marginTop + box.height) : 1,
    left,
    right,
  );
  const x =
    box.style.float === 'right'
      ? band.right - outerWidth + box.marginLeft
      : band.left + box.marginLeft;
  // A right float in content measured at no width limit stands at an
  // infinite x, where its box is not put: a box at infinity cannot be moved
  // back, so everything in it was laid out again at its next layout — at
  // every level of a nest of such floats, the innermost as many times as
  // there were levels. What a measure reads of it is its width, and the
  // float context keeps where it stands.
  moveTo(
    box,
    Number.isFinite(x) ? x : band.left + box.marginLeft,
    top + box.marginTop,
  );
  floats.add({
    left: x - box.marginLeft,
    right: x - box.marginLeft + outerWidth,
    top,
    bottom: top + box.height + box.marginTop + box.marginBottom,
    side: box.style.float === 'right' ? 'right' : 'left',
    shape: box.style.shapeOutside
      ? floatShapeOf(box, containingWidth, ctx.shapeImages)
      : null,
    initial,
  });
}

/**
 * Where down the strip a float goes that does not fit what is left of the
 * column it would start in (`placeFloat`): the next column's top, or null
 * where it stays. Only in columns of a height known as the strip is laid
 * out (`columnsAround`), and only a float with nothing in it to break
 * between, which the columns otherwise break as a block (`floatBreaks`).
 */
function pushedToNextColumn(box: Box, top: number): number | null {
  const around = columnsAround.current;
  if (!around) return null;
  let inside = false;
  for (let at = box.parent; at; at = at.parent) {
    if (at === around.box) {
      inside = true;
      break;
    }
  }
  if (!inside) return null;
  const lines = box.lines?.length ?? 0;
  const parts = box.children.filter(
    (c) =>
      c.kind !== 'text' &&
      c.kind !== 'break' &&
      c.kind !== 'inline' &&
      c.kind !== 'marker' &&
      !c.outOfFlow &&
      !c.isFloat,
  ).length;
  if (lines > 1 || parts > 1) return null;
  // and one the columns could cut is cut: a float of a height of its own
  // with nothing in it is (WPT's css-break/break-float-dynamic-001)
  if (box.style.breakInside !== 'avoid' && lines === 0) return null;
  const outer = box.height + box.marginTop + box.marginBottom;
  // nor is one with nothing in it taller than a column, which breaks
  // wherever it goes, so it breaks where it is (WPT's css-break/float-007)
  if (lines === 0 && outer > around.height + 0.01) return null;
  const into = (top - around.base) % around.height;
  if (into < 0.01) return null;
  const room = around.height - into;
  if (outer <= room + 0.01) return null;
  return top + room;
}

/** Whether a box is a form control's: a replaced box for what draws it,
 *  a widget, and an inline block for how it is sized. */
function isControl(box: Box): boolean {
  switch (box.replaced) {
    case 'input':
    case 'textarea':
    case 'select':
    case 'button':
    case 'file':
    case 'checkbox':
    case 'radio':
    case 'range':
    // a `<progress>`, a `<meter>` and a colour well too, which HTML's
    // rendering section sizes as inline blocks whatever draws them (WPT's
    // position-absolute-semi-replaced-stretch-other and -input)
    case 'gauge':
    case 'color':
      return true;
    default:
      return false;
  }
}

/** The style of the position option an anchor-positioned box was placed
 *  by, its anchor functions come to lengths: its computed style, as
 *  `getComputedStyle` reads it (CSS Anchor Positioning 1, 6.2: the
 *  position option's styles are the box's; 5.1: an `anchor-size()` is a
 *  length once the box is placed). None where it is the box's own. */
const PLACED_STYLE = new WeakMap<Box, ComputedStyle>();

/** The style a box was placed by (`PLACED_STYLE`), or null where it is its
 *  own. */
export function placedStyleOf(box: Box): ComputedStyle | null {
  return PLACED_STYLE.get(box) ?? null;
}

/** The position option an anchor-positioned box was placed by, by box:
 *  the option's text, as an anchored container query matches it, where it
 *  was one of its `position-try-fallbacks`; none where it was its own. */
export const ANCHOR_FALLBACK = new WeakMap<Box, string>();

/** The writing modes that option was placed in: its containing block's and
 *  the box's own, which a logical `position-area` in the option and in a
 *  query is read against, to compare where on the page each is. */
export const ANCHOR_FALLBACK_AXES = new WeakMap<
  Box,
  { cb: WritingAxes; own: WritingAxes }
>();

/** The cells of the `position-area` an anchored box was placed in, by box,
 *  from the corner of its containing block: the containing block its
 *  insets are of (CSS Anchor Positioning 1, 3.1.1), which a page reads
 *  them against. */
const PLACED_AREA = new WeakMap<Box, CbRect>();

/** The sizes an anchored box was last placed at (`sizesKey`), by box: an
 *  option with other sizes lays it out anew, since what a layout of it
 *  keeps is of the sizes it had. */
const PLACED_SIZES = new WeakMap<Box, string>();

/** What of a style an option may change that its box's layout is of. */
const sizesKey = (style: ComputedStyle): string =>
  [
    style.width,
    style.height,
    style.minWidth,
    style.minHeight,
    style.maxWidth,
    style.maxHeight,
    style.widthSize?.text,
    style.heightSize?.text,
    style.justifySelf,
    style.alignSelf,
  ].join(' ');

/** A box, the style it has, and the style an anchored box around it lent
 *  it (`inheritAnchored`). */
type Lent = [Box, ComputedStyle, ComputedStyle];

/** The boxes an anchored box lent a style to as it was placed, which the
 *  next placement takes back from `PLACED_STYLE`. */
const LENT_TO = new WeakMap<Box, Lent[]>();

/** A size's `calc-size()` beside it, which goes with it (`widthSize`). */
const SIZE_OF_FIELD: Readonly<Partial<Record<string, keyof ComputedStyle>>> = {
  width: 'widthSize',
  height: 'heightSize',
  minWidth: 'minWidthSize',
  maxWidth: 'maxWidthSize',
  minHeight: 'minHeightSize',
  maxHeight: 'maxHeightSize',
};

/**
 * Hand what an anchored box's anchor functions came to (`resolved`) to the
 * boxes in it whose style took one of them with `inherit`
 * (`anchorInherited`): the computed value they inherit is the length the
 * function comes to (CSS Anchor Positioning 1, 2.1), which only its
 * placement knows. Each such box is laid out by a style that has the
 * parent's lengths in those fields, and so is what inherited from it in
 * turn; an anonymous box passes the parent's on. Answers what it lent, by
 * box, for the caller to put back, or null where nothing took one. What the
 * placement it keeps lent is each box's placed style (`PLACED_STYLE`),
 * which its relative offset and `getComputedStyle` read.
 */
function inheritAnchored(box: Box, resolved: ComputedStyle): Lent[] | null {
  let lent: Lent[] | null = null;
  const walk = (parent: Box, from: ComputedStyle): void => {
    for (const child of parent.children) {
      if (!child.el) {
        walk(child, from);
        continue;
      }
      const marks = child.style.anchorInherited;
      if (!marks) continue;
      const own = child.style;
      const copy = { ...own } as Record<string, unknown>;
      let insets = own.anchorInsets;
      let sizes = own.anchorSizes;
      for (const field of marks) {
        copy[field] = from[field];
        const size = SIZE_OF_FIELD[field];
        if (size) copy[size] = from[size];
        if (insets?.[field as InsetSide]) {
          const { [field as InsetSide]: _gone, ...rest } = insets;
          insets = Object.keys(rest).length ? rest : null;
        }
        if (sizes?.[field]) {
          const { [field]: _gone, ...rest } = sizes;
          sizes = Object.keys(rest).length ? rest : null;
        }
      }
      copy.anchorInsets = insets;
      copy.anchorSizes = sizes;
      copy.anchorInherited = null;
      child.style = copy as unknown as ComputedStyle;
      (lent ??= []).push([child, own, child.style]);
      walk(child, child.style);
    }
  };
  walk(box, resolved);
  return lent;
}

/**
 * What placing a box against its default anchor gives it beside its style
 * (`anchoredStyle`): the cells of its `position-area`, which it takes for
 * its containing block, and the alignment `normal` is in them; the
 * anchor's centre, which `anchor-center` centres it on; and which edges of
 * what it is placed in are its anchor's, and move with it.
 */
interface Anchoring {
  /** The `position-area`'s cells, or null where it has none. */
  area: CbRect | null;
  /** How far along the cells' free room `normal` aligns the box, across
   *  and down (CSS Anchor Positioning 1, 4.1): towards the anchor — or null
   *  where the cells are all three tracks of the axis, which is
   *  `anchor-center`. */
  across: number | null;
  down: number | null;
  /** The default anchor's centre, or null where it has none. */
  centre: { x: number; y: number } | null;
  /** The edges of its inset-modified containing block a scroll of its
   *  default anchor moves with the anchor (`Edges`). */
  moving: number;
}

/** The edges of a rectangle, as bits. */
const enum Edges {
  Left = 1,
  Right = 2,
  Top = 4,
  Bottom = 8,
}

/** Where a positioned box was placed in: its inset-modified containing
 *  block (CSS Position 3, 3.5), whether its insets had to give way to leave
 *  it any room at all (3.5.2), which no box fits, and which of its edges
 *  are its default anchor's (`Anchoring.moving`). */
interface Placement extends CbRect {
  corrected: boolean;
  moving: number;
}

/**
 * The position option each anchored element was last placed by: its last
 * successful position option (CSS Anchor Positioning 1, 6.5.1.1), kept by
 * element, and by pseudo-element under it, across layouts and builds.
 * `key` is what it holds for: its `position`, its default anchor and its
 * options, a change of any of which is a fallback-sensitive change
 * (6.5.1).
 */
interface LastPosition {
  key: string;
  option: number;
}
const LAST_POSITIONS = new WeakMap<object, Map<string, LastPosition>>();

/** The options layouts placed boxes by since the last rendering, which
 *  become their last successful ones there (`commitLastPositions`). */
const PENDING_POSITIONS = new Map<
  Map<string, LastPosition>,
  Map<string, LastPosition>
>();

/** A layout placed a box by an option: kept for the next rendering. */
function notePosition(
  map: Map<string, LastPosition>,
  at: string,
  position: LastPosition,
): void {
  let pending = PENDING_POSITIONS.get(map);
  if (!pending) PENDING_POSITIONS.set(map, (pending = new Map()));
  pending.set(at, position);
}

/**
 * Make the options the layouts since the last rendering placed boxes by
 * their last successful position options (CSS Anchor Positioning 1,
 * 6.5.1.1): HTML updates it as it gathers the resize observations, once a
 * rendering, so a layout a script forces between two — `offsetTop` read
 * after a style change — tries what the last rendering had, and what it
 * places a box by is no box's last successful option until a rendering.
 */
export function commitLastPositions(
  /** Whether an element that has one is rendered — has a box — in the
   *  document being rendered, or undefined for another document's. */
  rendered?: (owner: object) => boolean | undefined,
): void {
  for (const [map, pending] of PENDING_POSITIONS) {
    for (const [at, position] of pending) map.set(at, position);
  }
  PENDING_POSITIONS.clear();
  // and an element that stopped being rendered forgets its own, so one
  // shown again is placed by its base style first (6.5.1.1)
  if (!rendered) return;
  for (const owner of POSITIONED) {
    if (rendered(owner) !== false) continue;
    LAST_POSITIONS.delete(owner);
    POSITIONED.delete(owner);
  }
}

/** The elements that have a last position, for a rendering to ask whether
 *  each is still rendered (`commitLastPositions`). */
const POSITIONED = new Set<object>();

/** The options in the order `position-try-order` sorts them (CSS Anchor
 *  Positioning 1, 6.3): by the room each leaves the box on its axis, the
 *  most first, a tie in the order written. */
function sortedOptions(
  count: number,
  room: (index: number) => number,
): number[] {
  // the base style among them, first where it ties (6.2)
  const indexes = Array.from({ length: count + 1 }, (_, i) => i - 1);
  const rooms = new Map(indexes.map((i) => [i, room(i)]));
  return indexes.sort((a, b) => rooms.get(b)! - rooms.get(a)!);
}

/**
 * How much room an option's insets leave a box, along the axis its
 * `position-try-order` names (6.3): the size of its inset-modified
 * containing block there — its containing block, or its area's cells —
 * with `auto` insets nought.
 */
function roomOf(style: ComputedStyle, cb: CbRect, axes: AnchorAxes): number {
  const order = style.positionTryOrder;
  let down: boolean;
  if (order === 'most-width' || order === 'most-height') {
    // the page's axis, which a frame of a vertical flow has turned
    down = (order === 'most-height') !== !!axes.frame;
  } else {
    const block = blockDown(axes, axes.cb);
    down = order === 'most-block-size' ? block : !block;
  }
  const size = down ? cb.height : cb.width;
  const [a, b] = down ? [style.top, style.bottom] : [style.left, style.right];
  return size - (resolveOrNull(a, size) ?? 0) - (resolveOrNull(b, size) ?? 0);
}

/** Where an anchored box's last position is kept: by its element, or by
 *  the element a pseudo-element's box hangs off. */
function lastPositionOf(box: Box): [Map<string, LastPosition>, string] | null {
  const owner = box.el ?? (box.pseudo ? box.parent?.el : null);
  if (!owner) return null;
  let map = LAST_POSITIONS.get(owner);
  if (!map) LAST_POSITIONS.set(owner, (map = new Map()));
  POSITIONED.add(owner);
  return [map, box.el ? '' : (box.pseudo ?? '')];
}

/**
 * An absolutely positioned box, against its containing block — and where
 * it is anchor-positioned (CSS Anchor Positioning 1), against its anchor
 * as well: its `anchor()` insets and `anchor-size()` sizes come to what the
 * anchor's box makes of them, a `position-area` puts it in the cells of the
 * grid the anchor makes of its containing block, and `anchor-center`
 * centres it on the anchor.
 *
 * Where it has `position-try-fallbacks`, it keeps the option it was last
 * placed by — its own, at first — while that fits its inset-modified
 * containing block (6.5.1.1), and is tried with each other option in turn
 * where it does not — its own, a `@position-try` rule's style, tactics, a
 * `position-area` — keeping the first that fits, or the one it had where
 * none does (6.5). The option it took is noted for an anchored container
 * query (`ANCHOR_FALLBACK`).
 *
 * Where its default anchor is in another scroll context — scrolled by a
 * scroll container that does not scroll the box, or by the pane, where the
 * box is fixed to the viewport, or the other way round — it is placed
 * against the anchors that scroll with that one where the scroll has them
 * (3.3), and moved back to where they are with nothing scrolled, which the
 * scroll after the layout moves it on from as it moves them: by
 * `scrollContent` for a scroll container's, and by `followPane` for the
 * pane's. What a scroll asks of it with no layout is noted
 * (`AnchorScroll`).
 */
function layoutPositioned(box: Box, containing: Box, ctx: LayoutContext): void {
  const style = box.style;
  if (
    !style.anchorInsets &&
    !style.anchorSizes &&
    !style.positionArea &&
    !style.positionTryFallbacks &&
    !style.justifyAnchorCenter &&
    !style.alignAnchorCenter
  ) {
    // and where it has transitions, placed again where they have it, as
    // it leaves a position option it was placed by (`PlacedTransition`);
    // told of every box, which a box taking an option later starts from
    const transit = ctx.question ? undefined : ctx.placedTransition;
    if (transit) {
      const moved = transit(box, style, -1, NO_FIELDS);
      if (moved !== style) {
        try {
          box.style = moved;
          positionedIn(box, containing, ctx, null);
          PLACED_STYLE.set(box, moved);
        } finally {
          box.style = style;
        }
        return;
      }
    }
    PLACED_STYLE.delete(box);
    if (ctx.anchorRoot && !ctx.question) {
      ANCHORS_FOUND.get(ctx.anchorRoot)?.delete(box);
    }
    const placed = positionedIn(box, containing, ctx, null);
    // and `no-overflow` hides it where it overflows, anchored or not
    let root = ctx.anchorRoot ?? null;
    if (!root && style.positionVisibility & 2) {
      root = box;
      while (root.parent) root = root.parent;
    }
    if (root && style.positionVisibility & 2) {
      noteVisibility(root, box, !fitsIn(box, placed), false);
    }
    return;
  }
  forgetPaneShift(box);
  // what it anchors to is noted afresh as it is placed
  const anchorRoot = ctx.anchorRoot;
  if (anchorRoot && !ctx.question) {
    let found = ANCHORS_FOUND.get(anchorRoot);
    if (!found) ANCHORS_FOUND.set(anchorRoot, (found = new Map()));
    found.set(box, new Set());
  }
  // what scrolls its default anchor and not it, and how far it has now
  const anchor = defaultAnchorBox(box, style, ctx);
  noteAnchorFound(box, anchor, ctx);
  const cb = positionedContaining(box, containing, ctx);
  const options = style.positionTryFallbacks ?? [];
  const root = ctx.anchorRoot ?? null;
  const axes = anchorAxesOf(box, containing);
  const ownContext =
    anchor &&
    scrollContextOf(anchor, box, (b) => drawnAtViewport(b) && !!ctx.viewport);
  // or, where its anchor is in the same one as it, and that anchor, or a
  // box it is in, was placed in another and moved back to where its own
  // anchor is with nothing scrolled, that one's: the chain's (3.3)
  const lead =
    !ownContext && anchor && root ? chainLeadOf(root, anchor, box) : null;
  const context = ownContext
    ? {
        ...ownContext,
        maps: ownContext.scrollers.map((s) => scrollMapOf(s, box)),
        paneMap: ownContext.pane ? paneMapOf(box) : null,
      }
    : lead;
  const [sx, sy] = context
    ? displacementOf(context, ctx.viewport ?? null, (s) =>
        ctx.scrollOf ? ctx.scrollOf(s) : { x: 0, y: 0 },
      )
    : [0, 0];
  // the option it was placed by last, where it is the same box it was
  const kept = options.length ? lastPositionOf(box) : null;
  const key = `${style.position} ${style.positionAnchor} ${options
    .map((o) => o.text)
    .join(',')} ${style.positionTryRules}`;
  const last = kept?.[0].get(kept[1]);
  let start =
    last?.key === key && last.option < options.length ? last.option : -1;
  // the style each option made of the box's, its tactics applied, and
  // with its anchor functions come to lengths
  const triedStyles = new Map<number, ComputedStyle>();
  const resolvedStyles = new Map<number, ComputedStyle>();
  const lentStyles = new Map<number, Lent[] | null>();
  const triedStyle = (index: number): ComputedStyle | null => {
    const known = triedStyles.get(index);
    if (known) return known;
    const option = index < 0 ? null : options[index];
    let tried = style;
    if (option?.name != null) {
      const named = style.positionTryStyles?.[index];
      // an option naming no rule there is is none
      if (!named) return null;
      tried = named;
    }
    tried = triedWith(
      tried,
      option?.tactics ?? NO_TACTICS,
      option?.area ?? null,
      axes,
    );
    triedStyles.set(index, tried);
    return tried;
  };
  // what the last placement was against, which a transition places the
  // box against again
  let lastAnchoring: Anchoring | null = null;
  const place = (index: number): Placement | null => {
    const tried = triedStyle(index);
    if (!tried) return null;
    ctx.anchorShift = anchor && context ? { anchor, x: sx, y: sy } : null;
    let lent: Lent[] | null = null;
    try {
      const { resolved, anchoring } = anchoredStyle(box, tried, cb, ctx, axes);
      resolvedStyles.set(index, resolved);
      lastAnchoring = anchoring;
      box.style = resolved;
      // what a layout of it kept is of the sizes it was laid out at, which
      // another option may change
      const sizes = sizesKey(resolved);
      if (PLACED_SIZES.get(box) !== sizes) {
        if (PLACED_SIZES.has(box)) {
          box.layoutSerial = 0;
          forgetOne(box);
        }
        PLACED_SIZES.set(box, sizes);
      }
      lent = inheritAnchored(box, resolved);
      lentStyles.set(index, lent);
      return positionedIn(box, containing, ctx, anchoring);
    } finally {
      box.style = style;
      if (lent) for (const [b, own] of lent) b.style = own;
      ctx.anchorShift = null;
    }
  };
  let chosen = start;
  let placed = place(start);
  if (!placed && start >= 0) {
    start = chosen = -1;
    placed = place(-1);
  }
  // under a `position-try-order`, the base style is sorted with the
  // options, and only the last successful one is kept before them (6.2)
  const ordered = style.positionTryOrder !== 'normal' && options.length > 0;
  const keep = !ordered || last?.key === key;
  if (options.length && !(keep && placed && fitsIn(box, placed))) {
    // each option it is not placed by, its own first (6.5), and the others
    // in the order `position-try-order` sorts them
    let found = false;
    const order = !ordered
      ? [-1, ...options.map((_, i) => i)]
      : sortedOptions(options.length, (i) => {
          const tried = triedStyle(i);
          if (!tried) return -Infinity;
          ctx.anchorShift = anchor && context ? { anchor, x: sx, y: sy } : null;
          try {
            const { resolved, anchoring } = anchoredStyle(
              box,
              tried,
              cb,
              ctx,
              axes,
            );
            return roomOf(resolved, anchoring?.area ?? cb, axes);
          } finally {
            ctx.anchorShift = null;
          }
        });
    for (const i of order) {
      if (keep && i === start) continue;
      const tried = place(i);
      if (tried && fitsIn(box, tried)) {
        chosen = i;
        placed = tried;
        found = true;
        break;
      }
    }
    // and where none does, the one it had
    if (!found) placed = place(start);
  }
  if (chosen >= 0) {
    ANCHOR_FALLBACK.set(box, options[chosen].text);
    ANCHOR_FALLBACK_AXES.set(box, { cb: axes.cb, own: axes.own });
  } else ANCHOR_FALLBACK.delete(box);
  let own = resolvedStyles.get(chosen);
  // and where it is, what its transitions make of the values that took
  // it there: placed again at those, where one is under way
  const transit = ctx.question ? undefined : ctx.placedTransition;
  if (transit && own) {
    const moved = transit(box, own, chosen, anchoredFields(triedStyle(chosen)));
    if (moved !== own) {
      ctx.anchorShift = anchor && context ? { anchor, x: sx, y: sy } : null;
      try {
        box.style = moved;
        // laid out a moment ago at the values it ran from, which nothing
        // a layout keeps of it says changed
        box.layoutSerial = 0;
        forgetOne(box);
        placed = positionedIn(box, containing, ctx, lastAnchoring) ?? placed;
      } finally {
        box.style = style;
        ctx.anchorShift = null;
      }
      own = moved;
    }
  }
  if (own && own !== style) PLACED_STYLE.set(box, own);
  else PLACED_STYLE.delete(box);
  // the cells of its `position-area` it was placed in, from its containing
  // block's corner, which its insets are read against
  const area = (lastAnchoring as Anchoring | null)?.area;
  if (area) {
    PLACED_AREA.set(box, {
      x: area.x - cb.x,
      y: area.y - cb.y,
      width: area.width,
      height: area.height,
    });
  } else PLACED_AREA.delete(box);
  for (const [b] of LENT_TO.get(box) ?? []) PLACED_STYLE.delete(b);
  const lent = lentStyles.get(chosen);
  if (lent) {
    for (const [b, , as] of lent) PLACED_STYLE.set(b, as);
    LENT_TO.set(box, lent);
  } else LENT_TO.delete(box);
  if (kept && !ctx.question)
    notePosition(kept[0], kept[1], { key, option: chosen });
  // whether `position-visibility` may hide it, and whether it overflows
  // where it ends up (5.4)
  if (root && style.positionVisibility & 7) {
    noteVisibility(
      root,
      box,
      !(placed && fitsIn(box, placed)),
      !anchor && refersToDefaultAnchor(style),
    );
  }
  if (!context || !root || !placed) return;
  // moved to where its anchor is with nothing scrolled, on the axes it
  // follows its anchor on — which the last placement noted
  const followed = defaultAnchorOf(root, box) ?? { x: false, y: false };
  const on = lead
    ? { x: followed.x && lead.x, y: followed.y && lead.y }
    : followed;
  const mx = box.x - box.marginLeft;
  const my = box.y - box.marginTop;
  noteAnchorScroll(root, box, {
    scrollers: context.scrollers,
    maps: context.maps,
    pane: context.pane,
    paneMap: 'paneMap' in context ? context.paneMap : null,
    x: on.x,
    y: on.y,
    rx: sx,
    ry: sy,
    room: {
      x: placed.x - mx,
      y: placed.y - my,
      width: placed.width,
      height: placed.height,
    },
    fixedEdges: ~placed.moving & 15,
    width: box.width + box.marginLeft + box.marginRight,
    height: box.height + box.marginTop + box.marginBottom,
    corrected: placed.corrected,
    overMoving: overMovingEdge(placed, mx, my, box),
    refits: options.length > 0,
    dx: null,
    dy: null,
  });
  const dx = on.x ? sx : 0;
  const dy = on.y ? sy : 0;
  if (dx || dy) translate(box, dx, dy, () => false);
}

/** Whether a box's margin box, laid out at `mx, my`, is over an edge of
 *  its inset-modified containing block that moves with its anchor
 *  (`placed.moving`): left 1, right 2, top 4, bottom 8. */
function overMovingEdge(
  placed: {
    x: number;
    y: number;
    width: number;
    height: number;
    moving: number;
  },
  mx: number,
  my: number,
  box: Box,
): boolean {
  const m = placed.moving & 15;
  if (!m) return false;
  const w = box.width + box.marginLeft + box.marginRight;
  const h = box.height + box.marginTop + box.marginBottom;
  return (
    (!!(m & 1) && mx < placed.x - 0.5) ||
    (!!(m & 2) && mx + w > placed.x + placed.width + 0.5) ||
    (!!(m & 4) && my < placed.y - 0.5) ||
    (!!(m & 8) && my + h > placed.y + placed.height + 0.5)
  );
}

/**
 * What a move of one device pixel inside `scroller` does on the page `box`
 * is placed in: carried out through the transforms between, `scroller`'s
 * own among them, as a linear map `[a, b, c, d]` (across goes to `a, b`,
 * down to `c, d`). A scroll of a container moves what it holds so, and a
 * sticky box moves in its parent so. Null where it is no more than the
 * move itself: a `scale(2)` scroller scrolled 150 moves what it holds 300
 * on the page, and an anchor with it (CSS Anchor Positioning 1, 3.3).
 */
function scrollMapOf(scroller: Box, box: Box): ScrollMap | null {
  const at = (x: number, y: number) =>
    movedAnchorRect(
      { x: scroller.x + x, y: scroller.y + y, width: 0, height: 0 },
      scroller,
      box,
    );
  const o = at(0, 0);
  const ax = at(1, 0);
  const dn = at(0, 1);
  const map = [ax.x - o.x, ax.y - o.y, dn.x - o.x, dn.y - o.y] as const;
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
  return near(map[0], 1) &&
    near(map[1], 0) &&
    near(map[2], 0) &&
    near(map[3], 1)
    ? null
    : map;
}

/** How the pane's scroll, in the page's axes, moves a box's anchor in the
 *  axes the box is laid out in: those of the frame of a vertical writing
 *  mode it is in, turned (`frameRectOf`); null in the page's own. */
function paneMapOf(box: Box): ScrollMap | null {
  const frame = framed.any ? frameOf(box) : null;
  if (!frame) return null;
  const at = (x: number, y: number) =>
    offPage(box, { x, y, width: 0, height: 0 });
  const o = at(0, 0);
  const ax = at(1, 0);
  const dn = at(0, 1);
  return [ax.x - o.x, ax.y - o.y, dn.x - o.x, dn.y - o.y];
}

/** The anchored box placed in another scroll context than its default
 *  anchor's (`AnchorScroll`) that `anchor` is, or is in, and `box` is not:
 *  the lead of a chain `box` is anchored at the end of, whose scrolls it
 *  follows on the axes that one does. */
function chainLeadOf(
  root: Box,
  anchor: Box,
  box: Box,
): {
  scrollers: readonly Box[];
  maps?: readonly (ScrollMap | null)[];
  pane: number;
  x: boolean;
  y: boolean;
} | null {
  const scrolls = anchorScrollsOf(root);
  if (!scrolls.size) return null;
  for (let at: Box | null = anchor; at; at = at.parent) {
    const state = scrolls.get(at);
    if (!state) continue;
    for (let b: Box | null = box; b; b = b.parent) if (b === at) return null;
    return state;
  }
  return null;
}

/**
 * Whether a style refers to its box's default anchor (CSS Anchor
 * Positioning 1, 5.4, for `anchor-valid`): an `anchor()` or an
 * `anchor-size()` that names no anchor, a `position-area` or
 * `anchor-center`. One that names an anchor refers to that one.
 */
function refersToDefaultAnchor(style: ComputedStyle): boolean {
  if (style.positionArea) return true;
  if (style.justifyAnchorCenter || style.alignAnchorCenter) return true;
  const unnamed = (v: AnchorInset | AnchorSize | undefined): boolean =>
    !!v &&
    ('calls' in v
      ? v.calls.some((c) => c.name === null)
      : (v as { name: string | null }).name === null);
  return (
    Object.values(style.anchorInsets ?? {}).some(unnamed) ||
    Object.values(style.anchorSizes ?? {}).some(unnamed)
  );
}

/** The fields of a style an `anchor()` or an `anchor-size()` gives a value:
 *  what a transition of its placed values runs on (`PlacedTransition`). */
function anchoredFields(style: ComputedStyle | null): ReadonlySet<string> {
  if (!style || (!style.anchorInsets && !style.anchorSizes)) return NO_FIELDS;
  return new Set([
    ...Object.keys(style.anchorInsets ?? {}),
    ...Object.keys(style.anchorSizes ?? {}),
  ]);
}

const NO_FIELDS: ReadonlySet<string> = new Set();

/** Whether a box's margin box is inside the rectangle it was placed in, to
 *  within half a pixel. */
function fitsIn(box: Box, at: Placement): boolean {
  return (
    !at.corrected &&
    box.x - box.marginLeft >= at.x - 0.5 &&
    box.y - box.marginTop >= at.y - 0.5 &&
    box.x + box.width + box.marginRight <= at.x + at.width + 0.5 &&
    box.y + box.height + box.marginBottom <= at.y + at.height + 0.5
  );
}

/**
 * A style with its anchor functions worked out for a containing block:
 * each `anchor()` inset as the distance from the containing block's edge
 * to the anchor's — or the cells' edge, where it has a `position-area` —
 * and each `anchor-size()` as the anchor's size, alone or in a math
 * function, or the fallback each holds already where there is no anchor;
 * and what else its default anchor makes of it (`Anchoring`).
 */
function anchoredStyle(
  box: Box,
  style: ComputedStyle,
  cb: CbRect,
  ctx: LayoutContext,
  axes: AnchorAxes,
): { resolved: ComputedStyle; anchoring: Anchoring | null } {
  let resolved = style;
  const own = (): ComputedStyle =>
    resolved === style ? (resolved = { ...style }) : resolved;
  // which end of each of its axes the logical sides start at
  const startLow = [
    startsLow(axes, false, axes.cb),
    startsLow(axes, true, axes.cb),
  ];
  const selfLow = [
    startsLow(axes, false, axes.own),
    startsLow(axes, true, axes.own),
  ];
  const defaultAnchor = defaultAnchorBox(box, style, ctx);
  const anchor = defaultAnchor && anchorRect(defaultAnchor, box, ctx);
  // the edges a scroll of the default anchor moves with it
  let moving = 0;
  // the cells of its `position-area` (3.1.1): between lines at the
  // containing block's edges, or the anchor's where it reaches past them,
  // and at the anchor's
  let area: CbRect | null = null;
  let alongX: number | null = null;
  let alongY: number | null = null;
  // its tracks those of its layout (`triedWith`)
  const positionArea = style.positionArea;
  if (positionArea && anchor) {
    const { cols, rows } = positionArea;
    const xs = areaLines(cb.x, cb.width, anchor.x, anchor.width);
    const ys = areaLines(cb.y, cb.height, anchor.y, anchor.height);
    area = {
      x: xs[cols[0]],
      y: ys[rows[0]],
      width: Math.max(0, xs[cols[1] + 1] - xs[cols[0]]),
      height: Math.max(0, ys[rows[1] + 1] - ys[rows[0]]),
    };
    const all = ([s, e]: readonly [number, number]) => s === 0 && e === 2;
    alongX = all(cols) ? null : areaAlignment(cols);
    alongY = all(rows) ? null : areaAlignment(rows);
    // the lines at the anchor's edges
    if (cols[0] > 0) moving |= Edges.Left;
    if (cols[1] < 2) moving |= Edges.Right;
    if (rows[0] > 0) moving |= Edges.Top;
    if (rows[1] < 2) moving |= Edges.Bottom;
  }
  // which are the containing block its insets are against
  const against = area ?? cb;
  // the size of the anchor an `anchor-size()` names, or null
  const sizeOfAnchor = (ref: AnchorSizeRef): number | null => {
    const at = referencedAnchor(box, style, ref.name, ctx);
    if (!at) return null;
    const of = anchorRect(at, box, ctx);
    return laidDimension(axes, ref.size) === 'width' ? of.width : of.height;
  };
  const insets = style.anchorInsets;
  if (insets) {
    for (const side of ['top', 'right', 'bottom', 'left'] as const) {
      const inset = insets[side];
      if (!inset) continue;
      const across = side === 'left' || side === 'right';
      let scrolled = false;
      const resolve = (ref: AnchorRef | AnchorSizeRef): number | null => {
        // an `anchor-size()` in an `anchor()`'s fallback, the anchor's size
        if (!('side' in ref)) return sizeOfAnchor(ref);
        // a side of the other axis is no `anchor()` of this inset's, which
        // is its fallback (CSS Anchor Positioning 1, 3.2.1)
        if (typeof ref.side === 'string' && OTHER_AXIS[side].has(ref.side)) {
          return null;
        }
        const at = referencedAnchor(box, style, ref.name, ctx);
        if (!at) return null;
        const of = anchorRect(at, box, ctx);
        if (
          defaultAnchor &&
          sameScrollContext(at, defaultAnchor, across ? 'x' : 'y')
        ) {
          scrolled = true;
        }
        return anchorInset(
          side,
          ref.side,
          across ? of.x : of.y,
          across ? of.width : of.height,
          across ? against.x : against.y,
          across ? against.width : against.height,
          startLow[across ? 0 : 1],
          selfLow[across ? 0 : 1],
        );
      };
      const values = anchorCalls(inset).map(resolve);
      if (isAnchorMath(inset)) {
        own()[side] = anchorMathValue(inset, values, resolve) ?? AUTO;
      } else if (values[0] !== null) own()[side] = values[0];
      else if (inset.nested) {
        // a fallback with calls of its own, which may find their anchors
        own()[side] = nestedValue(inset.nested, resolve) ?? AUTO;
      }
      if (scrolled) moving |= EDGE_OF[side];
    }
  }
  const sizes = style.anchorSizes;
  if (sizes) {
    for (const [prop, size] of Object.entries(sizes) as [
      AnchorSizeField,
      AnchorSize,
    ][]) {
      if (!size) continue;
      // an `anchor()` in an `anchor-size()`'s fallback has no side of this
      // property's to read, and comes to its own fallback
      const resolve = (ref: AnchorRef | AnchorSizeRef): number | null =>
        'size' in ref ? sizeOfAnchor(ref) : null;
      const values = anchorCalls(size).map(resolve);
      const set = own() as unknown as Record<string, unknown>;
      if (isAnchorMath(size)) {
        // a length like any other, which `box-sizing` says the box of
        set[prop] =
          anchorMathValue(size, values, resolve) ?? ANCHOR_SIZE_UNSET[prop];
        continue;
      }
      if (values[0] === null && size.nested) {
        set[prop] =
          nestedValue(size.nested, resolve) ?? ANCHOR_SIZE_UNSET[prop];
        continue;
      }
      const value = values[0];
      if (value === null) continue;
      // a least or a greatest size, an inset or a margin the length
      if (prop !== 'width' && prop !== 'height') {
        set[prop] = value;
        continue;
      }
      // the anchor's border box, which a box sized to it takes as its own
      // border box
      const extra = prop === 'width' ? box.setExtraX : box.setExtraY;
      own()[prop] =
        style.boxSizing === 'border-box' ? value : Math.max(0, value - extra);
    }
  }
  // its default anchor, which a scroll moves it with (3.3) on each axis
  // it is placed against an anchor scrolled with it on: an edge of what it
  // is placed in that is the anchor's, or centred on it. An axis whose
  // tracks its `position-area` takes all of has no edge of the anchor's,
  // and follows it only where it is centred on it, as `normal` has it there
  // (WPT's scroll-to-anchored-fixed-004 and -006)
  if (defaultAnchor && ctx.anchorRoot) {
    noteDefaultAnchor(
      ctx.anchorRoot,
      box,
      defaultAnchor,
      style.justifyAnchorCenter ||
        !!(moving & (Edges.Left | Edges.Right)) ||
        (!!area && alongX === null && centresInArea(resolved, false)),
      style.alignAnchorCenter ||
        !!(moving & (Edges.Top | Edges.Bottom)) ||
        (!!area && alongY === null && centresInArea(resolved, true)),
    );
  }
  const centre = anchor
    ? { x: anchor.x + anchor.width / 2, y: anchor.y + anchor.height / 2 }
    : null;
  return {
    resolved,
    anchoring:
      area || centre || moving
        ? { area, across: alongX, down: alongY, centre, moving }
        : null,
  };
}

/** Whether a box in a `position-area` that takes all three tracks of an
 *  axis is centred on its anchor along it: `normal` alignment, with both
 *  its insets there or neither (`selfAligned`). */
function centresInArea(style: ComputedStyle, down: boolean): boolean {
  const text = down ? style.alignSelfText : style.justifySelfText;
  if (text !== 'normal' && text !== 'auto') return false;
  return down
    ? (style.top === AUTO) === (style.bottom === AUTO)
    : (style.left === AUTO) === (style.right === AUTO);
}

const EDGE_OF: Record<InsetSide, number> = {
  left: Edges.Left,
  right: Edges.Right,
  top: Edges.Top,
  bottom: Edges.Bottom,
};

/**
 * The rectangle of an anchor `box` found (`referencedAnchor`), in document
 * coordinates — an inline box by the rectangle around its fragments.
 */
function anchorRect(anchor: Box, box: Box, ctx: LayoutContext): CbRect {
  const pieces =
    anchor.kind === 'inline' && anchor.cut ? CUT_PIECES.get(anchor) : undefined;
  const placed =
    !pieces && anchor.kind === 'inline' && columned.any
      ? columnedInlineRect(anchor, box, ctx)
      : null;
  const rect =
    placed ??
    (pieces
      ? brokenInlineRect(anchor, pieces, box, ctx)
      : anchor.kind === 'inline'
        ? inlineContainingBlock(anchor, box, ctx)
        : {
            x: anchor.x,
            y: anchor.y,
            width: anchor.width,
            height: anchor.height,
          });
  // a box laid out in the strip of columns its anchor is in too sees the
  // anchor unfragmented, where the strip had it (CSS Anchor Positioning
  // 1, 2); one outside them, the rectangle around its pieces
  const containing =
    columnsSet.any && anchor.kind !== 'inline' ? containingBlockFor(box) : null;
  const strip = containing ? inColumns(box, containing) : null;
  const anchorStrip = strip ? stripOf(anchor) : null;
  if (anchorStrip && sameColumns(anchorStrip.geometry, strip!.geometry)) {
    rect.x = anchorStrip.x;
    rect.y = acrossBreaks(anchorStrip.y, anchorStrip.geometry, strip!.geometry);
    rect.width = anchorStrip.width;
    rect.height = heldStrip(anchor, anchorStrip).height;
  }
  const moved = movedAnchorRect(rect, anchor, box);
  if (ctx.anchorRoot) {
    noteAnchorRead(ctx.anchorRoot, anchor, containingBlockFor(box));
  }
  // and where the box's anchor references are taken at a displacement of
  // its default anchor, one scrolled with that seen moved back by it
  const shift = ctx.anchorShift;
  const backX =
    shift && sameScrollContext(anchor, shift.anchor, 'x') ? shift.x : 0;
  const backY =
    shift && sameScrollContext(anchor, shift.anchor, 'y') ? shift.y : 0;
  // in the box's axes, which the shift is in, through any frame the
  // anchor is turned in
  const seen = framed.any ? inFrameOf(moved, anchor, box) : moved;
  return { ...seen, x: seen.x - backX, y: seen.y - backY };
}

/**
 * A rectangle laid out where `from` is, in the axes `box` is laid out in:
 * the page's, through the turn of the frame of a vertical writing mode
 * `from` is in, and into the frame `box` is in (`layout/writing.ts`). Two
 * boxes in one frame are in its axes both.
 */
function inFrameOf(rect: CbRect, from: Box, box: Box): CbRect {
  if (frameOf(from) === frameOf(box)) return rect;
  // through every frame around each, a frame in a frame among them
  return offPage(box, onPage(from, rect));
}

/**
 * The axes an anchored box is laid out in, as the page has them: the frame
 * of a vertical writing mode it is in, turned (`layout/writing.ts`), or the
 * page's own; and the writing modes the logical keywords it is placed by
 * read — its containing block's (CSS Anchor Positioning 1, 3.2), and its
 * own for the `self-` ones.
 */
interface AnchorAxes {
  frame: Box | null;
  /** The frame's writing mode, which says which way it is turned. */
  mode: WritingMode;
  cb: WritingAxes;
  own: WritingAxes;
}

function anchorAxesOf(box: Box, containing: Box): AnchorAxes {
  const nearest = framed.any ? frameOf(box) : null;
  // as the frames around it turn it on the page, which a frame that turns
  // back what the one around it turned does not
  const turns = nearest ? quarterTurnsOf(box) : 0;
  const frame = turns ? nearest : null;
  // the initial containing block and the viewport are in the principal
  // writing mode (CSS Writing Modes 4, 8): a picker in a vertical page went
  // below its button, where its block end is beside it
  const around = containing.parent
    ? containing.style
    : principalStyle(containing);
  return {
    frame,
    mode: !frame
      ? 'horizontal-tb'
      : !frameOf(frame)
        ? frameTurn(frame)
        : turns === 1
          ? 'vertical-rl'
          : 'sideways-lr',
    cb: {
      mode: around.writingMode,
      rtl: around.direction === 'rtl',
    },
    own: {
      mode: box.style.writingMode,
      rtl: box.style.direction === 'rtl',
    },
  };
}

/** The side of a box's layout a side of the page is. */
function laidSide(axes: AnchorAxes, side: PhysicalSide): PhysicalSide {
  return axes.frame ? frameSideOf(side, axes.mode) : side;
}

/** The page's axis one of a box's layout's is — down where `down`. */
function pageAxisOf(axes: AnchorAxes, down: boolean): 'x' | 'y' {
  return down !== !!axes.frame ? 'y' : 'x';
}

/** Whether a writing mode starts an axis of a box's layout — down where
 *  `down` — at its top or its left, which its logical keywords read from. */
function startsLow(
  axes: AnchorAxes,
  down: boolean,
  writing: WritingAxes,
): boolean {
  const pageAxis = pageAxisOf(axes, down);
  const side = laidSide(axes, startOf(pageAxis, writing.mode, writing.rtl));
  return side === 'top' || side === 'left';
}

/** Whether a writing mode's block axis is down a box's layout. */
function blockDown(axes: AnchorAxes, writing: WritingAxes): boolean {
  const pageBlock = writing.mode === 'horizontal-tb' ? 'y' : 'x';
  return pageAxisOf(axes, true) === pageBlock;
}

/** The size of a box's layout an `anchor-size()` reads: a physical one as
 *  it is, the frame having turned it (`framedStyle`), and a logical one
 *  along the axis its writing mode has it on. */
function laidDimension(
  axes: AnchorAxes,
  size: AnchorSizeKind,
): 'width' | 'height' {
  if (size === 'width' || size === 'height') return size;
  const writing = size.startsWith('self-') ? axes.own : axes.cb;
  const block = blockDown(axes, writing);
  const down = size.endsWith('block') ? block : !block;
  return down ? 'height' : 'width';
}

/** A `position-area` as the tracks of a box's layout (`areaTracks`), the
 *  frame's of a vertical writing mode turned from the page's. */
function laidArea(area: PositionArea, axes: AnchorAxes): PositionArea {
  const { cols, rows } = areaTracks(area, axes.cb, axes.own);
  if (!axes.frame) return { cols, rows, logicalCols: false, text: area.text };
  // each of the frame's axes is one of the page's, from the side the
  // frame's start of it is drawn at
  const from = (side: PhysicalSide): [number, number] => {
    const page = pageSideOf(side, axes.mode);
    const t = page === 'left' || page === 'right' ? cols : rows;
    return page === 'left' || page === 'top' ? t : [2 - t[1], 2 - t[0]];
  };
  return {
    cols: from('left'),
    rows: from('top'),
    logicalCols: false,
    text: area.text,
  };
}

const NO_TACTICS: readonly TryTactic[] = [];

/** The physical sides an inset's `anchor()` may not read: the other
 *  axis's. */
const ACROSS = new Set(['left', 'right']);
const DOWN = new Set(['top', 'bottom']);
const OTHER_AXIS: Record<InsetSide, ReadonlySet<string>> = {
  top: ACROSS,
  bottom: ACROSS,
  left: DOWN,
  right: DOWN,
};

/** Whether one scroll moves two anchors alike along `axis`: in the same
 *  scroll container for that axis, and fixed to the viewport both or
 *  neither. */
function sameScrollContext(a: Box, b: Box, axis: 'x' | 'y'): boolean {
  if (a === b) return true;
  return (
    nearestScrollerOf(a, axis) === nearestScrollerOf(b, axis) &&
    drawnAtViewport(a) === drawnAtViewport(b)
  );
}

/**
 * Where what moves an anchor after the flow and does not move the box
 * placed against it has the anchor (CSS Anchor Positioning 1, 2: its
 * position "includes transforms", by its bounding rectangle): the
 * transforms and the relative offsets of the anchor and the boxes around
 * it below the box's containing block, applied from the anchor out, as
 * `applyRelativeOffsets` applies them after the box is laid out. Those of
 * the containing block and what is around it move the two alike, and a
 * relative or transformed box between them is the containing block of what
 * is absolute in it, and moves nothing fixed (`escapes`). An anchor
 * `position: relative; top: 100px` was where the flow had it, and one
 * `scale(2)` its size before the scale.
 */
function movedAnchorRect(rect: CbRect, anchor: Box, box: Box): CbRect {
  const containing = containingBlockFor(box);
  // its corners, carried out through each box with a transform, which
  // flattens what it holds into its plane (no `preserve-3d` here)
  let corners: [number, number][] | null = null;
  let dx = 0;
  let dy = 0;
  for (let b: Box | null = anchor; b && b !== containing; b = b.parent) {
    // the frame of a vertical writing mode is turned by `inFrameOf`, and
    // what is around it is in the page's axes, not the frame's
    if (framed.any && FRAME_ROOTS.has(b)) break;
    const style = b.style;
    const pieces =
      b === anchor && columnsSet.any ? COLUMN_PIECES.get(anchor) : undefined;
    if (
      pieces &&
      transformed(style) &&
      b.kind !== 'inline' &&
      b.kind !== 'text'
    ) {
      // an anchor the columns broke is transformed a piece at a time, each
      // about its own origin, as each piece is drawn: the rectangle around
      // what that makes of them
      let lo: [number, number] = [Infinity, Infinity];
      let hi: [number, number] = [-Infinity, -Infinity];
      for (const piece of pieces) {
        const p = transformProjection(b, piece);
        for (const [x, y] of rectCorners(piece)) {
          const [px, py] = project(p, x, y) ?? [x, y];
          lo = [Math.min(lo[0], px), Math.min(lo[1], py)];
          hi = [Math.max(hi[0], px), Math.max(hi[1], py)];
        }
      }
      corners = rectCorners({
        x: lo[0],
        y: lo[1],
        width: hi[0] - lo[0],
        height: hi[1] - lo[1],
      });
    } else if (transformed(style) && b.kind !== 'inline' && b.kind !== 'text') {
      // the whole of it, its translation too, about its origin where the
      // flow has the box, seen in the perspective around it
      const p = transformProjection(b, b);
      corners = (corners ?? rectCorners(rect)).map(
        ([x, y]) => project(p, x + dx, y + dy) ?? [x + dx, y + dy],
      );
      dx = dy = 0;
    }
    if (style.position === 'relative') {
      const [x, y] = relativeOffset(b);
      dx += x;
      dy += y;
    }
  }
  if (!corners) return { ...rect, x: rect.x + dx, y: rect.y + dy };
  const xs = corners.map((c) => c[0] + dx);
  const ys = corners.map((c) => c[1] + dy);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** A rectangle's four corners. */
function rectCorners(r: CbRect): [number, number][] {
  return [
    [r.x, r.y],
    [r.x + r.width, r.y],
    [r.x, r.y + r.height],
    [r.x + r.width, r.y + r.height],
  ];
}

/** The projection a box's transform draws `at` through — the box, or a
 *  piece of it the columns cut — about its origin there, its translation
 *  too, seen in the perspective around the box (`movedAnchorRect`). */
function transformProjection(b: Box, at: CbRect) {
  const style = b.style;
  const origin = style.transformOrigin;
  const f = transformFrame(b, at.width, at.height);
  const ox = at.x + f.x + resolve(origin[0], f.w, 0);
  const oy = at.y + f.y + resolve(origin[1], f.h, 0);
  const oz = style.transformOriginZ;
  const m =
    matrix4Of(style, f.w, f.h, offsetMatrixOf(b)) ??
    lift(matrixOf(style, f.w, f.h, offsetMatrixOf(b)));
  let placed = multiply4(
    translate4(ox, oy, oz),
    multiply4(m, translate4(-ox, -oy, -oz)),
  );
  const seen = perspectiveAround(b);
  if (seen) placed = multiply4(seen, placed);
  return projectionOf(placed);
}

/**
 * The box an anchor reference of `style` finds for `box`: the anchor a name
 * it gives finds, in the tree its anchor functions were written in, and
 * where it gives none, the box's default anchor (`defaultAnchorBox`).
 */
function referencedAnchor(
  box: Box,
  style: ComputedStyle,
  name: string | null,
  ctx: LayoutContext,
): Box | null {
  const found =
    name === null
      ? defaultAnchorBox(box, style, ctx)
      : anchorBoxFor(box, name, ctx, style.anchorFunctionsTree);
  noteAnchorFound(box, found, ctx);
  return found;
}

/**
 * The elements each anchored box's last placement found anchors in, any
 * position option it tried among them, by the root of the tree it was laid
 * out in: a `content-visibility: auto` element that holds one of them stays
 * relevant to the user while the box is outside it (`_relevantToUser`), or
 * skipping it would take the anchor away from the box, as Blink keeps it
 * (WPT's content-visibility-anchor-positioning-004 to -007).
 */
const ANCHORS_FOUND = new WeakMap<Box, Map<Box, Set<Element>>>();

/** What `ANCHORS_FOUND` has for a tree, by its root box. */
export function anchorsFoundIn(
  root: Box,
): Map<Box, ReadonlySet<Element>> | undefined {
  return ANCHORS_FOUND.get(root);
}

function noteAnchorFound(
  box: Box,
  found: Box | null,
  ctx: LayoutContext,
): void {
  const el = found?.el;
  const root = ctx.anchorRoot;
  if (!el || !root || ctx.question) return;
  ANCHORS_FOUND.get(root)?.get(box)?.add(el);
}

/**
 * A box's default anchor (CSS Anchor Positioning 1, `position-anchor`): the
 * anchor its `position-anchor` names, in the tree that name was written in,
 * or its implicit anchor element for `auto`, and for `normal` where it is
 * in a `position-area` (`anchorsImplicitly`); none for `none`.
 */
function defaultAnchorBox(
  box: Box,
  style: ComputedStyle,
  ctx: LayoutContext,
): Box | null {
  const name = style.positionAnchor;
  if (name !== null) {
    return anchorBoxFor(box, name, ctx, style.positionAnchorTree);
  }
  if (style.positionAnchorText === 'match-parent') {
    return parentsAnchorBox(box, ctx);
  }
  return anchorsImplicitly(style) ? implicitAnchorBox(box, ctx) : null;
}

/**
 * `position-anchor: match-parent`'s default anchor (CSS Anchor Positioning
 * 1, 2.4): the parent element's — a pseudo-element's, its originating
 * element's — where it is an acceptable anchor for this box too.
 */
function parentsAnchorBox(box: Box, ctx: LayoutContext): Box | null {
  const el = box.pseudo ? GENERATED_FROM.get(box) : box.el;
  const parent = box.pseudo ? el : el && flatParentOf(el);
  if (!parent || !indexAnchors(ctx)) return null;
  const from = ctx.elementBoxes!.get(parent);
  // `position-anchor` applies to an absolutely positioned box alone, and
  // a parent of any other kind has no default anchor to match
  const position = from?.style.position;
  if (!from || (position !== 'absolute' && position !== 'fixed')) return null;
  const anchor = defaultAnchorBox(from, from.style, ctx);
  if (!anchor || anchor === box || holds(box, anchor)) return null;
  return acceptableAnchor(anchor, box, ctx.anchorOrder!) ? anchor : null;
}

/**
 * The box of a box's implicit anchor element (CSS Anchor Positioning 1,
 * 2.2), where it is an acceptable anchor: a pseudo-element's originating
 * element's, and a popover's the element that showed it (HTML 6.12,
 * `implicitAnchorOf`) — its `popovertarget` button, or `showPopover()`'s
 * `source`. A name has nothing to do with it, so no tree scopes it and no
 * `anchor-scope` keeps it away.
 */
function implicitAnchorBox(box: Box, ctx: LayoutContext): Box | null {
  const el = box.pseudo ? GENERATED_FROM.get(box) : box.el;
  const of = box.pseudo ? el : el && implicitAnchorOf(el);
  if (!of || !indexAnchors(ctx)) return null;
  const anchor = ctx.elementBoxes!.get(of);
  if (!anchor || holds(box, anchor)) return null;
  return acceptableAnchor(anchor, box, ctx.anchorOrder!) ? anchor : null;
}

/**
 * The box an anchor name finds for `box` (`referencedAnchor`): the last in
 * the document's order with the name that is not `box` or inside it, and
 * is an acceptable anchor (CSS Anchor Positioning 1, 2.2 and 2.3). Null
 * where there is none.
 */
function anchorBoxFor(
  box: Box,
  name: string,
  ctx: LayoutContext,
  /** The tree the reference was written in (`ComputedStyle.anchorNamesTree`
   *  and its kin): a name of another tree is not the one it means. */
  tree: object | null,
): Box | null {
  if (!indexAnchors(ctx)) return null;
  const list = ctx.anchors?.get(name);
  if (!list) return null;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const anchor = list[i];
    if (holds(box, anchor)) continue;
    // a tree-scoped name, matched strictly (CSS Shadow 1, 3.5): a shadow
    // tree's `--a` is not the page's
    if (anchor.style.anchorNamesTree !== tree) continue;
    if (scopedAway(anchor, box, name, ctx.elementStyles)) continue;
    if (!acceptableAnchor(anchor, box, ctx.anchorOrder!)) continue;
    return anchor;
  }
  return null;
}

/**
 * The anchors of the tree a layout is under, found the first time a
 * positioned box asks: the boxes each name is on, each box's place in the
 * tree's order, and each element's own box. False where the tree has none.
 */
function indexAnchors(ctx: LayoutContext): boolean {
  if (!ctx.anchorRoot) return false;
  if (ctx.anchors !== undefined) return true;
  // what the last layout noted of default anchors is of its boxes
  clearDefaultAnchors(ctx.anchorRoot);
  const found = new Map<string, Box[]>();
  // an element's first box with its names, which is its own: the boxes
  // inside it that carry its style — a button's label, an anonymous block
  // — are not the anchor; and a `::before`'s, an `::after`'s or a scroll
  // control's, which is one too (CSS Anchor Positioning 1, 2.1)
  const seen = new Set<object>();
  // and the first of all, what the element is as an implicit anchor
  const elements = new Map<Element, Box>();
  const order = new Map<Box, number>();
  const stack: Box[] = [ctx.anchorRoot];
  while (stack.length) {
    const at = stack.pop()!;
    order.set(at, order.size);
    if (at.pseudo === null && at.el && !elements.has(at.el)) {
      elements.set(at.el, at);
    }
    const names = at.style.anchorNames;
    const own =
      at.pseudo === null
        ? !!at.el && !seen.has(at.el)
        : (at.pseudo === 'before' ||
            at.pseudo === 'after' ||
            at.pseudo.startsWith('scroll-')) &&
          at.parent?.pseudo !== at.pseudo;
    if (names && own) {
      if (at.el) seen.add(at.el);
      for (const n of names) {
        let list = found.get(n);
        if (!list) found.set(n, (list = []));
        list.push(at);
      }
    }
    for (let i = at.children.length - 1; i >= 0; i -= 1) {
      stack.push(at.children[i]);
    }
  }
  ctx.anchors = found;
  ctx.anchorOrder = order;
  ctx.elementBoxes = elements;
  return true;
}

/**
 * Whether `anchor-scope` keeps an anchor's name from a box (CSS Anchor
 * Positioning 1, 2.4): the nearest element around the anchor, itself
 * included, that scopes the name — by naming it, or by `all` — has the box
 * outside it; or an element around the box that scopes it has the anchor
 * outside it, since a scope limits what is in it to the anchors in it as
 * well. A scope reaches only the names of its own tree, as a strictly
 * matched tree-scoped name does (CSS Shadow 1, 3.5): `anchor-scope` set
 * through `::part()` scopes the page's names inside the part, and one a
 * shadow tree sets on its host none of the page's. An element's own box is
 * the one asked, and not the boxes inside it that carry its style.
 */
function scopedAway(
  anchor: Box,
  box: Box,
  name: string,
  styles?: ReadonlyMap<Element, { style: ComputedStyle }>,
): boolean {
  const tree = anchor.style.anchorNamesTree;
  // an element of `display: contents` scopes what it holds as any does,
  // though it has no box to say so: by its elements
  if (styles && contentsScopedAway(anchor, box, name, tree, styles)) {
    return true;
  }
  const scopes = (at: Box): boolean => {
    const scope = at.style.anchorScope;
    if (scope === 'none' || at.style.anchorScopeTree !== tree) return false;
    const own =
      at.pseudo === null
        ? !!at.el && at.parent?.el !== at.el
        : at.pseudo === 'before' || at.pseudo === 'after';
    return own && (scope === 'all' || scope.split(', ').includes(name));
  };
  const holds = (at: Box, b: Box): boolean => {
    for (let c: Box | null = b; c; c = c.parent) if (c === at) return true;
    return false;
  };
  for (let at: Box | null = anchor; at; at = at.parent) {
    if (scopes(at)) return !holds(at, box);
  }
  for (let at = box.parent; at; at = at.parent) {
    if (scopes(at) && !holds(at, anchor)) return true;
  }
  return false;
}

/** `scopedAway` for the scopes `display: contents` elements set: one
 *  around the anchor's element and not the box's keeps the name in. */
function contentsScopedAway(
  anchor: Box,
  box: Box,
  name: string,
  tree: unknown,
  styles: ReadonlyMap<Element, { style: ComputedStyle }>,
): boolean {
  const elementOf = (b: Box): Element | null =>
    (b.pseudo ? (GENERATED_FROM.get(b) ?? null) : b.el) ?? null;
  const from = elementOf(anchor);
  const to = elementOf(box);
  if (!from || !to) return false;
  const around = (el: Element, of: Element): boolean => {
    for (let at: Element | null = of; at; at = flatParentOf(at)) {
      if (at === el) return true;
    }
    return false;
  };
  for (let at = flatParentOf(from); at; at = flatParentOf(at)) {
    const style = styles.get(at)?.style;
    if (!style || style.display !== 'contents') continue;
    const scope = style.anchorScope;
    if (scope === 'none' || style.anchorScopeTree !== tree) continue;
    if (scope !== 'all' && !scope.split(', ').includes(name)) continue;
    if (!around(at, to)) return true;
  }
  return false;
}

/** The scroll container a box is scrolled in along `axis`: the nearest
 *  around it that scrolls along it, or null for the viewport. One whose
 *  `overflow` was written `clip` on that axis, beside one that scrolls on
 *  the other, is a scroll container on the other alone (`scrollsAlong`). */
function nearestScrollerOf(box: Box, axis: 'x' | 'y'): Box | null {
  for (let at = box.parent; at; at = at.parent) {
    if (isScroller(at) && scrollsAlong(at.style, axis)) return at;
  }
  return null;
}

/**
 * Whether an anchor is laid out before the box it would anchor, as CSS
 * Anchor Positioning 1, 2.3 has an acceptable anchor element: no later in
 * the top layer than the box (`topLayerRank`); inside the box's containing
 * block, or the box's containing block is the initial one; and where the
 * two share a containing block, the anchor not absolutely positioned or
 * before the box in the tree, and otherwise the last containing block on
 * the anchor's chain before the box's the same.
 */
function acceptableAnchor(
  anchor: Box,
  box: Box,
  order: Map<Box, number>,
): boolean {
  if (topLayerRank(anchor) > topLayerRank(box)) return false;
  const positioned = (b: Box) =>
    b.style.position === 'absolute' || b.style.position === 'fixed';
  const cbOf = (b: Box): Box | null =>
    positioned(b) ? containingBlockOf(b) : containingParent(b);
  const cb = cbOf(box);
  const initial = cb === null || cb.parent === null;
  if (!initial) {
    let within = false;
    // up its containing blocks, which pass a spanner's boxes by
    for (let at = containingParent(anchor); at; at = containingParent(at)) {
      if (at === cb) {
        within = true;
        break;
      }
    }
    // an inline containing block is split around a block in it, which is
    // the inline's element's as much as its box's: what the element holds
    if (!within && cb.kind === 'inline' && cb.el && anchor.el) {
      for (let at = flatParentOf(anchor.el); at; at = flatParentOf(at)) {
        if (at === cb.el) {
          within = true;
          break;
        }
      }
    }
    if (!within) return false;
  }
  // the last box on the anchor's chain of containing blocks before the
  // box's own
  let last = anchor;
  for (let at = cbOf(anchor); at && at !== cb; at = cbOf(at)) last = at;
  if (!positioned(last)) return true;
  return (order.get(last) ?? 0) < (order.get(box) ?? 0);
}

/**
 * Where a box is laid out among the top layer's (CSS Position 4, 3.1): 0
 * for one in none, and after it each element's box in the order it went
 * into the layer, its `::backdrop`'s first — what is in the top layer
 * being laid out after everything that is not, as it is painted over it.
 * A modal dialog anchored in the page is no anchor of a box below it.
 */
function topLayerRank(box: Box): number {
  for (let at: Box | null = box; at; at = at.parent) {
    if (!at.topLayer) continue;
    const el = at.el ?? at.parent?.el;
    if (!el) return 1;
    return 2 + 2 * topLayerOrder(el) + (at.pseudo === 'backdrop' ? 0 : 1);
  }
  return 0;
}

/**
 * A style tried again by tactics (CSS Anchor Positioning 1, 4.1), and in a
 * `position-area` that replaces its own where `area` is one: `flip-block`
 * mirrors it down — its top inset and margin swapped for its bottom ones,
 * an `anchor()` reading the other side, its area's rows the other way
 * round — `flip-inline` across, and `flip-start` about the diagonal from
 * its start, its insets, margins, sizes and area swapped between the axes.
 */
function triedWith(
  style: ComputedStyle,
  tactics: readonly TryTactic[],
  area: PositionArea | null,
  axes: AnchorAxes,
): ComputedStyle {
  const placed = area ?? style.positionArea;
  if (!tactics.length && !placed) return style;
  const out: ComputedStyle = { ...style };
  // the area as the tracks of the box's layout, which a tactic flips
  if (placed) out.positionArea = laidArea(placed, axes);
  // the axes of the containing block's writing mode, and the page's, as
  // the box's layout has them (4.1)
  const block = blockDown(axes, axes.cb);
  const x = pageAxisOf(axes, true) === 'x';
  for (const tactic of tactics) {
    if (tactic === 'flip-start') flipStart(out, axes);
    else {
      flipAxis(
        out,
        tactic === 'flip-block'
          ? block
          : tactic === 'flip-inline'
            ? !block
            : tactic === 'flip-x'
              ? x
              : !x,
      );
    }
  }
  return out;
}

/** The side an `anchor()`'s side is on mirrored along an axis. */
function mirroredSide(side: AnchorSide, down: boolean): AnchorSide {
  if (typeof side === 'number') return 1 - side;
  const pairs: Record<string, AnchorSide> = down
    ? { top: 'bottom', bottom: 'top' }
    : { left: 'right', right: 'left' };
  const flipped = pairs[side];
  if (flipped) return flipped;
  if (side === 'inside' || side === 'outside' || side === 'center') {
    return side;
  }
  // `start` and `end`, which an axis flipped turns about
  return side === 'start'
    ? 'end'
    : side === 'end'
      ? 'start'
      : side === 'self-start'
        ? 'self-end'
        : 'self-start';
}

/** A self-alignment's position mirrored along its axis. */
const FLIPPED_SELF: Partial<
  Record<
    ComputedStyle['alignSelf'],
    ComputedStyle['alignSelf'] & ComputedStyle['justifySelf']
  >
> = {
  'flex-start': 'flex-end',
  'flex-end': 'flex-start',
};

/** A self-alignment's other end, as a page reads it. */
const FLIPPED_TEXT: Readonly<Record<string, string>> = {
  start: 'end',
  end: 'start',
  'self-start': 'self-end',
  'self-end': 'self-start',
  'flex-start': 'flex-end',
  'flex-end': 'flex-start',
  left: 'right',
  right: 'left',
};

/** `text`, a self-alignment, its last word replaced from `words`. */
function selfWordIn(
  text: string,
  words: Readonly<Record<string, string>>,
): string {
  const at = text.lastIndexOf(' ') + 1;
  const word = words[text.slice(at)];
  return word === undefined ? text : text.slice(0, at) + word;
}

function flippedSelfText(text: string): string {
  return selfWordIn(text, FLIPPED_TEXT);
}

function flipAxis(style: ComputedStyle, down: boolean): void {
  const [a, b] = down
    ? (['top', 'bottom'] as const)
    : (['left', 'right'] as const);
  const [ma, mb] = down
    ? (['marginTop', 'marginBottom'] as const)
    : (['marginLeft', 'marginRight'] as const);
  [style[a], style[b]] = [style[b], style[a]];
  [style[ma], style[mb]] = [style[mb], style[ma]];
  // its self-alignment the other way along the axis (4.1): a box aligned
  // to the start is aligned to the end
  if (down) {
    style.alignSelf = FLIPPED_SELF[style.alignSelf] ?? style.alignSelf;
    style.alignSelfText = flippedSelfText(style.alignSelfText);
  } else {
    style.justifySelf = FLIPPED_SELF[style.justifySelf] ?? style.justifySelf;
    style.justifySelfText = flippedSelfText(style.justifySelfText);
  }
  if (style.anchorSizes) {
    style.anchorSizes = movedSizes(style.anchorSizes, {
      [a]: b,
      [b]: a,
      [ma]: mb,
      [mb]: ma,
    });
  }
  const insets = style.anchorInsets;
  if (insets) {
    const out: Partial<Record<InsetSide, AnchorInset>> = { ...insets };
    delete out[a];
    delete out[b];
    const ia = insets[a];
    const ib = insets[b];
    const mirrored = (inset: AnchorInset) =>
      mapAnchorCalls(inset, (ref) => ({
        ...ref,
        side: mirroredSide(ref.side, down),
      }));
    if (ia) out[b] = mirrored(ia);
    if (ib) out[a] = mirrored(ib);
    style.anchorInsets = out;
  }
  const area = style.positionArea;
  if (area) {
    const flip = ([s, e]: readonly [number, number]): [number, number] => [
      2 - e,
      2 - s,
    ];
    style.positionArea = down
      ? { ...area, rows: flip(area.rows) }
      : { ...area, cols: flip(area.cols) };
  }
}

/**
 * `flip-start` (CSS Anchor Positioning 1, 4.1): the box mirrored about the
 * diagonal from the start corner of its containing block's writing mode —
 * each side swapped with the side the diagonal takes it to, in the axes the
 * box is laid out in, and its sizes, its `anchor-size()`s' axes, its
 * area's tracks and its self-alignment with them.
 */
function flipStart(style: ComputedStyle, axes: AnchorAxes): void {
  // the start sides of the two axes, which the diagonal swaps, and their
  // ends with them
  const blockStart = startSide(axes, blockDown(axes, axes.cb));
  const inlineStart = startSide(axes, !blockDown(axes, axes.cb));
  const swap: Record<PhysicalSide, PhysicalSide> = {
    [blockStart]: inlineStart,
    [inlineStart]: blockStart,
    [OPPOSITE[blockStart]]: OPPOSITE[inlineStart],
    [OPPOSITE[inlineStart]]: OPPOSITE[blockStart],
  } as Record<PhysicalSide, PhysicalSide>;
  const from = { ...style };
  for (const side of SIDES) {
    const to = swap[side];
    style[to] = from[side];
    style[MARGIN_OF[to]] = from[MARGIN_OF[side]];
  }
  [style.width, style.height] = [style.height, style.width];
  [style.minWidth, style.minHeight] = [style.minHeight, style.minWidth];
  [style.maxWidth, style.maxHeight] = [style.maxHeight, style.maxWidth];
  [style.justifySelf, style.alignSelf] = [
    alignSelfAs(style.alignSelf),
    justifySelfAs(style.justifySelf),
  ];
  // `left` and `right` go to the side of the block axis the diagonal takes
  // them to: the box's own start there, or its end
  const ownDown = blockDown(axes, axes.own);
  const ownStart = ownDown
    ? startsLow(axes, true, axes.own)
      ? 'top'
      : 'bottom'
    : startsLow(axes, false, axes.own)
      ? 'left'
      : 'right';
  const sideAsSelf: Record<string, string> = {
    left: swap.left === ownStart ? 'self-start' : 'self-end',
    right: swap.right === ownStart ? 'self-start' : 'self-end',
  };
  const physical = /(?:^|\s)(left|right)$/.exec(style.justifySelfText)?.[1];
  [style.justifySelfText, style.alignSelfText] = [
    style.alignSelfText,
    selfWordIn(style.justifySelfText, sideAsSelf),
  ];
  // and the field the layout reads, which held the word as a start or an
  // end of the inline axis, is the end of the block axis where it goes there
  if (physical) {
    style.alignSelf =
      sideAsSelf[physical] === 'self-end' ? 'flex-end' : 'flex-start';
  }
  [style.justifyAnchorCenter, style.alignAnchorCenter] = [
    style.alignAnchorCenter,
    style.justifyAnchorCenter,
  ];
  const insets = style.anchorInsets;
  if (insets) {
    const out: Partial<Record<InsetSide, AnchorInset>> = {};
    for (const [side, inset] of Object.entries(insets) as [
      InsetSide,
      AnchorInset,
    ][]) {
      out[swap[side]] = mapAnchorCalls(inset, (ref) =>
        typeof ref.side === 'string' && ref.side in swap
          ? { ...ref, side: swap[ref.side as PhysicalSide] }
          : ref,
      );
    }
    style.anchorInsets = out;
  }
  const sizes = style.anchorSizes;
  if (sizes) {
    const to: Partial<Record<AnchorSizeField, AnchorSizeField>> = {
      width: 'height',
      height: 'width',
      minWidth: 'minHeight',
      minHeight: 'minWidth',
      maxWidth: 'maxHeight',
      maxHeight: 'maxWidth',
    };
    for (const side of SIDES) {
      to[side] = swap[side];
      to[MARGIN_OF[side]] = MARGIN_OF[swap[side]];
    }
    style.anchorSizes = movedSizes(sizes, to, (ref) => ({
      ...ref,
      size: OTHER_SIZE[ref.size],
    }));
  }
  const area = style.positionArea;
  if (area) {
    // a track's index runs from the top or the left: the tracks down go
    // across from the side the top goes to, and the other way round
    const moved = (
      tracks: readonly [number, number],
      side: PhysicalSide,
    ): [number, number] =>
      side === 'top' || side === 'left'
        ? [tracks[0], tracks[1]]
        : [2 - tracks[1], 2 - tracks[0]];
    style.positionArea = {
      cols: moved(area.rows, swap.top),
      rows: moved(area.cols, swap.left),
      logicalCols: false,
    };
  }
}

/** A style's `anchor-size()`s each under the field `to` moves it to, or
 *  its own, with each call made another by `call`. */
function movedSizes(
  sizes: Readonly<Partial<Record<AnchorSizeField, AnchorSize>>>,
  to: Partial<Record<AnchorSizeField, AnchorSizeField>>,
  call?: (ref: AnchorSizeRef) => AnchorSizeRef,
): Partial<Record<AnchorSizeField, AnchorSize>> {
  const out: Partial<Record<AnchorSizeField, AnchorSize>> = {};
  for (const [field, size] of Object.entries(sizes) as [
    AnchorSizeField,
    AnchorSize,
  ][]) {
    out[to[field] ?? field] = call ? mapAnchorCalls(size, call) : size;
  }
  return out;
}

/** The side of a box's layout a writing mode starts one of its axes at. */
function startSide(axes: AnchorAxes, down: boolean): PhysicalSide {
  const low = startsLow(axes, down, axes.cb);
  return down ? (low ? 'top' : 'bottom') : low ? 'left' : 'right';
}

const SIDES: readonly PhysicalSide[] = ['top', 'right', 'bottom', 'left'];

const OPPOSITE: Record<PhysicalSide, PhysicalSide> = {
  top: 'bottom',
  bottom: 'top',
  left: 'right',
  right: 'left',
};

const MARGIN_OF = {
  top: 'marginTop',
  right: 'marginRight',
  bottom: 'marginBottom',
  left: 'marginLeft',
} as const;

const OTHER_SIZE: Record<AnchorSizeKind, AnchorSizeKind> = {
  width: 'height',
  height: 'width',
  inline: 'block',
  block: 'inline',
  'self-inline': 'self-block',
  'self-block': 'self-inline',
};

/** An `align-self` as a `justify-self` (`flip-start`): the two take the
 *  same positions, and `baseline` only down. */
function alignSelfAs(
  value: ComputedStyle['alignSelf'],
): ComputedStyle['justifySelf'] {
  return value === 'baseline' ? 'normal' : value;
}

function justifySelfAs(
  value: ComputedStyle['justifySelf'],
): ComputedStyle['alignSelf'] {
  return value;
}

/**
 * An absolutely positioned box, against its containing block: a box's
 * padding box, or an inline box's fragments (`inlineContainingBlock`) —
 * or the cells of a `position-area` (`Anchoring`). An axis with neither
 * offset takes the static position, where the box would have been in flow
 * (`placeStatic`, and `staticPositions` in a line); one its self-alignment
 * aligns is aligned in its inset-modified containing block
 * (`selfAligned`). Answers that rectangle, which says whether it fits.
 */
/**
 * Where the strip of a multicol container's columns had a box's containing
 * block, where both are inside the columns: an absolutely positioned box,
 * or a fixed one a transformed box is the containing block of, whose
 * containing block is in them is laid out in the strip, as though
 * nothing were fragmented, and cut into the columns after
 * (`cutIntoColumns`). Null for any other.
 */
function inColumns(box: Box, containing: Box): ReturnType<typeof stripOf> {
  if (!columnsSet.any) return null;
  // a fixed box's containing block is in the columns only where a box
  // with a transform makes it one, which `stripOf` finds of no other
  const position = box.style.position;
  if ((position !== 'absolute' && position !== 'fixed') || !containing.parent) {
    return null;
  }
  // an inline box's rectangle is its fragments' where the strip had them
  // (`inlineContainingBlock`), and only the columns are wanted of it, to
  // cut the box into (WPT's css-break/out-of-flow-in-multicolumn-048)
  const strip = stripOf(containing);
  if (!strip) return null;
  // and a containing block that is itself positioned against something
  // outside the columns is in none of them, wherever it stands in the box
  // tree: the columns moved it to its static position, and it was laid out
  // against the multicol container after (WPT's anchor-position-inline-004,
  // whose `::before` boxes went into the strip with it)
  for (
    let at: Box | null = containing;
    at && at !== strip.geometry.container;
    at = at.parent
  ) {
    const p = at.style.position;
    if (at.kind === 'inline' || (p !== 'absolute' && p !== 'fixed')) continue;
    const holder = containingBlockFor(at);
    const outer = holder ? inColumns(at, holder) : null;
    return outer && sameColumns(outer.geometry, strip.geometry)
      ? heldStrip(containing, strip)
      : null;
  }
  return heldStrip(containing, strip);
}

/**
 * Whether a box positioned in a block of a multicol container's columns, in
 * a `vertical-lr` flow, is placed against where the block is in the strip
 * the other way round from it. The flow is laid out as `vertical-rl`'s is
 * and put back across, a column at a time (`reflectFrame`): the strip runs
 * from its first column's top, where the frame a box is placed in after that
 * starts a block at its bottom. Placed so in the strip, a box at the start
 * of a block of four columns was in the last of them.
 */
function stripMirrored(
  box: Box,
  containing: Box,
  strip: NonNullable<ReturnType<typeof stripOf>>,
): boolean {
  return (
    framed.any &&
    ROWS_MIRRORED.has(strip.geometry.container) &&
    placedAfterReflection(box, containing)
  );
}

/** What such a box is the other way round about: the block it is positioned
 *  against where the strip has it, or an inline box's lines there, from its
 *  first to its last (WPT's css-position/multicol/vlr-ltr-ltr-in-
 *  multicols). */
function mirroredAbout(
  box: Box,
  containing: Box,
  strip: NonNullable<ReturnType<typeof stripOf>>,
  ctx: LayoutContext,
): { y: number; height: number } {
  return containing.kind === 'inline'
    ? inlineContainingBlock(containing, box, ctx)
    : strip;
}

/** Put a positioned box cut into the columns of a flow that was put back
 *  across them (`stripMirrored`) back across them itself, a piece of it in
 *  each, and what it holds across it. */
function acrossColumns(box: Box, geometry: ColumnGeometry): void {
  const { container } = geometry;
  const around = 2 * container.contentY + ROWS_MIRRORED.get(container)!;
  const restate = noteStrips(box, geometry);
  const pieces = columned.any ? COLUMN_PIECES.get(box) : undefined;
  const was = pieces?.map((p) => [p.y, p.wholeY]);
  translate(box, 0, around - 2 * box.y - box.height);
  pieces?.forEach((p, i) => {
    p.y = around - was![i][0] - p.height;
    p.wholeY = around - was![i][1] - p.wholeHeight;
  });
  reflectFrame(box, box.contentHeight, translate, moveLine, establishesBFC);
  restate();
}

/** Put what a frame holds back across it (`reflectFrame`), its boxes where
 *  the strips of the columns they are in had them. */
function putFrameAcross(frame: Box, room: number, leftToRight = true): void {
  const restate = columnsSet.any ? noteStrips(frame) : null;
  reflectFrame(frame, room, translate, moveLine, establishesBFC, leftToRight);
  restate?.();
}

/** A box's padding box where the strip of the columns it is in had its
 *  border box (`stripOf`). */
function stripPadding(
  containing: Box,
  strip: { x: number; y: number; width: number; height: number },
): CbRect {
  return {
    x: strip.x + containing.borderLeft,
    y: strip.y + containing.captionTop + containing.borderTop,
    width: Math.max(
      0,
      strip.width - containing.borderLeft - containing.borderRight,
    ),
    height: Math.max(
      0,
      strip.height -
        containing.captionTop -
        containing.captionBottom -
        containing.borderTop -
        containing.borderBottom,
    ),
  };
}

/**
 * The rectangle a positioned box is placed in: an inline box's, its grid
 * area in a grid (CSS Grid 1, 9.1), whether the box is the grid's child or
 * deeper in it, or the padding box of what contains it — and that box's
 * scrollable containing block where it is a scroll container and the box
 * has a default anchor, so that all it scrolls is room to place the box in
 * (CSS Anchor Positioning 1, 2.4; CSS Position 4, 2.1).
 */
function positionedContaining(
  box: Box,
  containing: Box,
  ctx: LayoutContext,
  /** Whether a grid's area is the box's, as it is; false for its original
   *  containing block, the grid's own (CSS Position 3, 2.1.1). */
  grid = true,
): CbRect {
  if (containing.kind === 'inline') {
    return inlineContainingBlock(containing, box, ctx);
  }
  // inside a multicol container's columns, where the strip had it: the
  // box is laid out there and cut into the columns after (CSS
  // Fragmentation 3; CSS Anchor Positioning 1, 2)
  const strip = inColumns(box, containing);
  if (strip) {
    return (
      (grid ? gridArea(box, containing, ctx) : null) ??
      stripPadding(containing, strip)
    );
  }
  // around the root of an orthogonal flow, where that contains nothing
  const root = heldByTurn(box, containing);
  const outer = root && containingBlockFor(root);
  if (outer) {
    return frameRectOf(
      containing,
      positionedContaining(root, outer, ctx, false),
      frameTurn(containing),
    );
  }
  const local =
    (grid ? gridArea(box, containing, ctx) : null) ??
    viewportInRootFrame(box, containing, ctx) ??
    roundLegend(box, containing) ??
    containingRect(containing, ctx);
  return isScroller(containing) && defaultAnchorBox(box, box.style, ctx)
    ? scrollableRect(containing, local)
    : local;
}

function positionedIn(
  box: Box,
  containing: Box,
  ctx: LayoutContext,
  anchoring: Anchoring | null,
): Placement {
  // a grid's is the box's grid area (CSS Grid 1, 9.1), whether the box is
  // the grid's child or deeper in it
  // the containing block as it is before a `position-area` takes its cells
  // of it, which a box too big for them is held in as far as it can be
  const whole = positionedContaining(box, containing, ctx);
  const area =
    containing.kind === 'inline' ? null : gridArea(box, containing, ctx);
  // what `getComputedStyle` reads its insets against, from the grid's
  // padding box, which the grid's own place may move after (`placedIn`)
  if (area) {
    const strip = inColumns(box, containing);
    const pad = strip
      ? stripPadding(containing, strip)
      : containingRect(containing, ctx);
    GRID_AREA_IN.set(box, {
      x: area.x - pad.x,
      y: area.y - pad.y,
      width: area.width,
      height: area.height,
    });
  } else GRID_AREA_IN.delete(box);
  // and a box in a `position-area` is in the area's cells
  const placed = anchoring?.area ?? null;
  // which one too big for them shifts to stay inside of where it can: its
  // original containing block, the one before grid placement made it a
  // grid area (CSS Anchor Positioning 1, 4.1; CSS Position 3, 2.1.1)
  const holder =
    placed && area ? positionedContaining(box, containing, ctx, false) : whole;
  const { x: cbX, y: cbY, width: cbWidth, height: cbHeight } = placed ?? whole;
  resolveEdges(box, cbWidth);
  box.percentHeightBase = cbHeight;

  const style = box.style;
  let left = resolveOrNull(style.left, cbWidth);
  let right = resolveOrNull(style.right, cbWidth);
  let top = resolveOrNull(style.top, cbHeight);
  let bottom = resolveOrNull(style.bottom, cbHeight);
  // a box laid out in a `vertical-lr` frame after the frame was put back
  // across: its block axis starts at the far end of the frame's
  const reversedDown = placedAfterReflection(box, containing);
  // an axis its self-alignment places it on (CSS Position 3, 4.3): sized
  // and placed in the rectangle its insets leave, an `auto` inset nought
  const alignX = selfAligned(
    box,
    false,
    cbX,
    cbWidth,
    left,
    right,
    anchoring,
    containing.style.direction === 'rtl',
    containing.style,
  );
  const alignY = selfAligned(
    box,
    true,
    cbY,
    cbHeight,
    top,
    bottom,
    anchoring,
    reversedDown,
    containing.style,
  );
  if (alignX) {
    left = alignX.startInset;
    right = alignX.endInset;
  }
  if (alignY) {
    top = alignY.startInset;
    bottom = alignY.endInset;
  }
  // insets that go past each other leave an inset-modified containing
  // block of no size, at its start: the end's gives way, as `selfAligned`
  // has it (CSS Position 3, 4.1). Read as they were, `inset: 12px` in a box
  // 20px tall left -4px for `auto` margins to centre a box in, two pixels
  // above where every engine centres it in none, and `margin: -10px` made a
  // box 4px wide where it is 20 (WPT's
  // position-absolute-with-negative-sized-imcb)
  if (!alignX && left !== null && right !== null) {
    const over = cbWidth - left - right;
    if (over < 0) {
      if (containing.style.direction === 'rtl') left += over;
      else right += over;
    }
  }
  if (!alignY && top !== null && bottom !== null) {
    const over = cbHeight - top - bottom;
    if (over < 0) {
      if (reversedDown) top += over;
      else bottom += over;
    }
  }
  // what both offsets down and the margins leave of the containing block,
  // and NaN where it has no pair of them, or is aligned in what they leave
  // A table is not stretched by its insets where its alignment is
  // `normal`: its automatic size is its content's on both axes (CSS
  // Position 3, 4.1: a table's is `fit-content`), and `auto` margins
  // centre it in what they leave, as all three engines have it (WPT's
  // position-absolute-fit-content-auto-margin); `stretch` says otherwise,
  // which `selfAligned` leaves to this path (WPT's
  // css-align/abspos/table-align-self-stretch)
  // an orthogonal table's root is a block, its frame the table (`makeFrame`)
  const table =
    box.kind === 'table' || (framed.any && FRAMES.get(box)?.kind === 'table');
  const fits = table;
  const fitsDown =
    fits && (style.alignSelf !== 'stretch' || style.alignSelfText === 'normal');
  const fitsAcross = fits && style.justifySelf !== 'stretch';
  const between =
    top !== null && bottom !== null && (alignY ? alignY.stretch : !fitsDown)
      ? Math.max(0, cbHeight - top - bottom - box.marginTop - box.marginBottom)
      : NaN;
  // and what a `calc-size()` of `auto` or `stretch` makes of that
  const fill =
    style.heightSize && style.height === AUTO && !Number.isNaN(between)
      ? sizedBy(
          style.heightSize,
          between,
          box.setExtraY,
          style.boxSizing,
          cbHeight,
        )
      : between;

  // with neither offset on an axis, the box is where the flow would have
  // put it (CSS 2.1 10.3.7, 10.6.4): against its start edge, which is the
  // right one in a right-to-left flow. A grid's own child is aligned in its
  // grid area instead, where that is its containing block; a box deeper in
  // the grid is where its own flow put it.
  const inArea =
    !placed &&
    area !== null &&
    box.staticPosition?.inside !== undefined &&
    box.staticPosition.from === containing;
  // one in the top layer is at the start of its containing block, which
  // is no box's in the flow it was in (CSS Position 4, 3.1), and one in a
  // `position-area` is aligned in it
  const flowAt = placed || inArea || box.topLayer ? null : box.staticPosition;
  // inside a multicol container's columns, where the strip had it, which
  // the box is laid out in before it is cut into them (`inColumns`)
  const strip = flowAt && !flowAt.inside ? inColumns(box, containing) : null;
  const stripAt = strip ? stripStatic(box, strip.geometry) : null;
  // and moved by the relative offsets of the boxes between it and what it
  // is positioned against, which are known now and applied after the
  // columns cut it: a fixed box's static position in a relative box in a
  // transformed one is where the offset puts it, and it is cut there (WPT's
  // css-break/out-of-flow-in-multicolumn-073). Its containing block's own
  // offset moves it with all its containing block holds, after the cut.
  const folded = stripAt ? foldOffsets(box, flowAt!.from, containing) : null;
  // and the other way round in one that reads left to right, which the
  // offsets are not (`stripMirrored`)
  const mirrored = !!stripAt && stripMirrored(box, containing, strip!);
  const about = mirrored ? mirroredAbout(box, containing, strip!, ctx) : null;
  const at =
    flowAt && stripAt
      ? {
          ...flowAt,
          x: stripAt.x + (folded?.[0] ?? 0),
          y: stripAt.y + (folded?.[1] ?? 0) * (mirrored ? -1 : 1),
          right: stripAt.right + (folded?.[0] ?? 0),
          mirror: about
            ? 2 * (about.y - stripAt.fromY) + about.height
            : flowAt.mirror,
          // the box it is from, where the strip had it
          from: Object.assign(Object.create(flowAt.from) as Box, {
            x: stripAt.fromX,
            y: stripAt.fromY,
          }),
        }
      : flowAt;
  // one in the top layer is at the start corner of the initial containing
  // block in its own writing mode (CSS Position 4, 3.1), its block start
  // and its inline start, where a box in the flow is at its line's start
  const corner = !at && box.topLayer ? topLayerCorner(box.style) : null;
  const rtl = corner
    ? corner.right
    : (at?.from ?? containing).style.direction === 'rtl';
  // where the box is as a flex box's or a grid's one item, aligned in it —
  // or in its grid area
  const room = inArea
    ? {
        x: cbX,
        y: cbY,
        width: cbWidth,
        height: cbHeight,
        ...staticAlignment(box, containing, false),
      }
    : at?.inside
      ? {
          ...wholeInsideRect(
            at.from,
            at.inside.box,
            columnsSet.any ? inColumns(box, containing)?.geometry : undefined,
          ),
          ...at.inside,
        }
      : null;
  // and a shrink-to-fit box's room starts at the offset on the side it has
  // one, or at its static position: `left: 50%` leaves it half the width —
  // and one aligned between its insets has what they leave
  const offset = alignX
    ? cbWidth - alignX.size
    : (left ??
      right ??
      (!at
        ? 0
        : rtl
          ? cbX + cbWidth - (at.from.x + at.right)
          : at.from.x + at.x - cbX));
  // aligned about its static position in a block's flow by its own
  // `justify-self` and `align-self`, in a rectangle as wide as the line, or
  // a point of one as tall as it is (CSS Position 3, 4.4)
  const selfAt = at && !at.inside ? staticSelf(box, at.from) : null;
  // one centred about its static position has twice the room there is to
  // the nearer side, and one at its end all there is before it (CSS
  // Position 3, 4.1)
  const along =
    room && left === null && right === null && !alignX
      ? staticRoom(room.x - cbX, room.width, room.across, cbWidth, rtl)
      : at && selfAt?.across && left === null && right === null && !alignX
        ? // and one its own `justify-self` aligns in a block's flow (WPT's
          // css-align/abspos/justify-self-static-position-auto-width)
          staticRoom(
            at.from.x + (at.line !== undefined && rtl ? at.right : at.x) - cbX,
            at.line !== undefined ? 0 : at.right - at.x,
            selfAt.across.along,
            cbWidth,
            rtl,
          )
        : null;
  // and down, which the lines of an orthogonal flow run along
  if (framed.any && FRAMES.has(box)) {
    STATIC_GIVES.delete(box);
    if (room && top === null && bottom === null && !alignY) {
      const gives = staticRoom(
        room.y - cbY,
        room.height,
        room.down,
        cbHeight,
        false,
      );
      if (gives) STATIC_GIVES.set(box, gives);
    }
  }

  // An explicit `stretch` fills what an axis's insets leave, a box with a
  // ratio or a replaced one as any other, which `normal` does not stretch
  // there (CSS Box Alignment 3, 6.1; CSS Position 3, 4.1): `align-self:
  // stretch` on a box `aspect-ratio: 1` is as tall as its insets leave and
  // its ratio's width of that, and on a canvas the same (WPT's
  // css-align/abspos/stretch-intrinsic-size-htb-htb). `selfAligned` leaves
  // `stretch` to this path.
  const stretchedAcross =
    style.justifySelf === 'stretch' &&
    left !== null &&
    right !== null &&
    style.width === AUTO &&
    style.widthKeyword === null;
  const stretchedDown =
    style.alignSelf === 'stretch' &&
    !Number.isNaN(fill) &&
    style.height === AUTO &&
    style.heightKeyword === null;
  // the height its offsets leave it, which what it holds takes percentages
  // of before its width is measured (`INSET_HEIGHT`)
  if (
    style.height === AUTO &&
    !style.heightKeyword &&
    !style.heightSize &&
    Number.isFinite(fill)
  ) {
    INSET_HEIGHT.set(
      box,
      Math.max(0, clampHeight(box, fill) - box.verticalExtra),
    );
  } else INSET_HEIGHT.delete(box);
  // the room a `stretch` width or limit fills: what its insets leave of
  // its containing block, an `auto` one none — or from its static
  // position, where it has neither (CSS Position 3, 4.1)
  const insetRoom =
    cbWidth - (left ?? (right === null ? (along ?? offset) : 0)) - (right ?? 0);
  STRETCH_ROOM.set(box, insetRoom);
  let width: number;
  let stretched = NaN;
  if (style.width !== AUTO) {
    width = blockWidth(box, cbWidth, cbWidth, ctx);
  } else if (style.widthKeyword === 'stretch') {
    // what its offsets and margins leave of its containing block — an
    // `auto` offset leaving all it has, but where both are, the start is
    // its static position (CSS Position 3, 4.1)
    const start = left ?? (right === null ? (along ?? offset) : 0);
    const room =
      cbWidth - start - (right ?? 0) - box.marginLeft - box.marginRight;
    width = clampWidth(
      box,
      sizedWidth(box, Math.max(0, room), cbWidth),
      cbWidth,
      ctx,
    );
  } else if (style.widthKeyword || ratioWidth(box) !== null) {
    // an intrinsic size, which both offsets do not stretch, or a height of
    // its own through its ratio
    // — in what both offsets leave, where there are two
    width = shrinkToFitWidth(
      box,
      ctx,
      cbWidth,
      left !== null && right !== null ? cbWidth - insetRoom : (along ?? offset),
    );
  } else if (
    stretchedDown &&
    !stretchedAcross &&
    box.kind !== 'replaced' &&
    boxRatio(box)
  ) {
    // stretched down and not across, its ratio's width of that height
    width = clampWidth(
      box,
      widthFromHeight(box, clampHeight(box, fill))!,
      cbWidth,
      ctx,
    );
  } else if (alignX ? !alignX.stretch : fitsAcross) {
    // aligned, it is as wide as its content in what its insets leave, which
    // they do not stretch it to (CSS Position 3, 4.1), and so is a table
    width = shrinkToFitWidth(box, ctx, cbWidth, offset);
  } else if (
    boxRatio(box) &&
    (left === null || right === null) &&
    top !== null &&
    bottom !== null &&
    !Number.isNaN(fill)
  ) {
    // the height its offsets leave it through its ratio, where its width
    // has no pair of them to stretch it (CSS Sizing 4, 5.1)
    const tall = clampHeight(box, fill);
    width = ratioMinimum(
      box,
      clampWidth(box, widthFromHeight(box, tall)!, cbWidth, ctx),
      cbWidth,
      ctx,
    );
  } else if (left !== null && right !== null) {
    stretched = Math.max(
      0,
      cbWidth - left - right - box.marginLeft - box.marginRight,
    );
    // within its least and greatest width, which make it a width as one
    // set would, and the margins' rules run again with it (CSS 2.1 10.4) —
    // and those of its height, through a ratio (CSS Sizing 4, 5.1)
    width = clampWidth(
      box,
      transferredWidth(box, sizedWidth(box, stretched, cbWidth)),
      cbWidth,
      ctx,
    );
  } else {
    width = shrinkToFitWidth(box, ctx, cbWidth, along ?? offset);
  }

  // `stretch` down: what its offsets leave, from its static position where
  // it has neither
  if (
    style.heightKeyword === 'stretch' ||
    style.minHeightKeyword === 'stretch' ||
    style.maxHeightKeyword === 'stretch'
  ) {
    STRETCH_TOP.set(
      box,
      top ?? (bottom === null && at ? at.from.y + at.y - cbY : 0),
    );
  }
  // A form control is an inline block to CSS and no replaced element,
  // whatever draws it (HTML's rendering section): with both offsets and no
  // size of its own it fills what they leave, as any box does, where an
  // image keeps its own (10.3.8, 10.6.5). A page lays an invisible
  // `<select>` over a picker it draws, `position: absolute; inset: 0`, to
  // take the press, and it has to cover it.
  const control = isControl(box);
  // Both offsets and no height: the box fills what they leave, its `auto`
  // margins nothing (10.6.4, rule 5) — but a box with a ratio has its
  // height from its width, and a table is as tall as its rows, as it is as
  // wide as its columns between two offsets: `normal` stretches neither
  // (Blink: "Replaced/tables don't stretch in abspos",
  // `out_of_flow_layout_part.cc`), and a table taken to the height its
  // offsets leave was that tall around rows that were not. Nor does a
  // height of its content's, `fit-content` and its kin, which a modal
  // dialog is between `inset-block: 0`, centred in the viewport by its
  // `auto` margins
  // the height its content comes to, for a limit that is the content's
  let content = NaN;
  const stretches =
    !Number.isNaN(fill) &&
    style.height === AUTO &&
    (style.heightKeyword === null || style.heightKeyword === 'stretch') &&
    (box.kind !== 'replaced' || control) &&
    (!table || !fitsDown) &&
    (!boxRatio(box) || stretchedDown);
  // and a table `justify-self: stretch` between two offsets is as wide as
  // they leave, where it would shrink to its columns
  const across = table && !fitsAcross && left !== null && right !== null;
  if (across) STRETCHED_ACROSS.add(box);
  try {
    if (box.kind === 'replaced') {
      // a ratio with no size fills what its insets leave, as a block would
      // (WPT's position-absolute-replaced-minmax, an `<svg viewBox>` between
      // `left` and `right`)
      sizeReplaced(box, cbWidth, cbWidth, insetRoom);
      stretchReplaced(
        box,
        style.widthKeyword === 'stretch' ||
          stretchedAcross ||
          (control &&
            style.width === AUTO &&
            style.widthKeyword === null &&
            left !== null &&
            right !== null &&
            (!alignX || alignX.stretch))
          ? width
          : null,
        cbWidth,
        stretchedDown ? fill : null,
      );
    } else if (stretches && style.heightKeyword === null) {
      // That height is definite, a stretch-fit size against a containing
      // block, which is always definite to the box (CSS Sizing 3, 2.1), so
      // the box is laid out in it, as a grid item stretched down its area
      // is: what is in it takes its percentages of it, and a grid or a flex
      // box sizes and aligns its content in it (CSS Grid 1, 11.1; CSS
      // Flexbox 9.2) — as `height: stretch` is laid out in it already
      // (`specifiedHeight`). Laid out first and stretched after, `inset: 4px;
      // display: grid; place-content: center` held its icon at the top.
      // A least or a greatest height that is its content's, such as
      // `max-height: fit-content`, is the height it comes to with none, so
      // it is laid out so first, and that height limits the stretch
      if (limitedByContent(style)) {
        layoutOwn(box, ctx, width);
        content = box.height;
      }
      FLEXED_HEIGHT.set(
        box,
        Math.max(0, clampHeight(box, fill, content) - box.verticalExtra),
      );
      try {
        layoutOwn(box, ctx, width);
      } finally {
        FLEXED_HEIGHT.delete(box);
      }
    } else layoutOwn(box, ctx, width);
  } finally {
    if (across) STRETCHED_ACROSS.delete(box);
  }

  const tall = at?.line ?? 0;
  const outerWidth = box.width + box.marginLeft + box.marginRight;
  let x: number;
  if (alignX) {
    x =
      alignedStart(
        alignX,
        box.width + box.marginLeft + box.marginRight,
        holder.x,
        holder.width,
        overflowLimit(box, containing, false, ctx),
      ) + box.marginLeft;
  } else if (
    left !== null &&
    right !== null &&
    (style.width !== AUTO ||
      style.widthKeyword !== null ||
      style.widthSize !== null ||
      box.kind === 'replaced' ||
      width !== stretched)
  ) {
    // Both offsets and a width: what is left over goes to the margins that
    // are `auto`, shared where both are, and where none is, the end offset
    // gives way (10.3.7, 10.3.8).
    const rest = cbWidth - left - right - box.width;
    const autoLeft = style.marginLeft === AUTO;
    const autoRight = style.marginRight === AUTO;
    const endRtl = containing.style.direction === 'rtl';
    if (autoLeft && autoRight) {
      if (rest >= 0) {
        box.marginLeft = rest / 2;
        box.marginRight = rest / 2;
      } else if (endRtl) {
        box.marginRight = 0;
        box.marginLeft = rest;
      } else {
        box.marginLeft = 0;
        box.marginRight = rest;
      }
    } else if (autoLeft) {
      box.marginLeft = rest - box.marginRight;
    } else if (autoRight) {
      box.marginRight = rest - box.marginLeft;
    }
    x =
      endRtl && !autoLeft && !autoRight
        ? cbX + cbWidth - right - box.width - box.marginRight
        : cbX + left + box.marginLeft;
  } else {
    x =
      left !== null
        ? cbX + left + box.marginLeft
        : right !== null
          ? cbX + cbWidth - right - box.width - box.marginRight
          : room
            ? alignedIn(
                room.x,
                room.width,
                room.across,
                box.width + box.marginLeft + box.marginRight,
                rtl,
                room.safeAcross,
                [cbX, cbWidth],
              ) + box.marginLeft
            : selfAt?.across && at
              ? alignedIn(
                  at.from.x + (at.line !== undefined && rtl ? at.right : at.x),
                  at.line !== undefined ? 0 : at.right - at.x,
                  selfAt.across.along,
                  outerWidth,
                  rtl,
                  selfAt.across.safe ? 0 : undefined,
                  [cbX, cbWidth],
                ) + box.marginLeft
              : rtl
                ? (at ? at.from.x + at.right : cbX + cbWidth) -
                  box.width -
                  box.marginRight
                : (at ? at.from.x + at.x : cbX) + box.marginLeft;
  }
  // A `vertical-lr` frame is put back across before a box positioned in it
  // is placed, and the box is placed where it goes and not put back: the
  // margins the frame handed it in the order a box that is put back takes
  // them (`REFLECTED_MARGINS`) are the other way round for it
  if (reversedDown) {
    [box.marginTop, box.marginBottom] = [box.marginBottom, box.marginTop];
  }
  const outerHeight = box.height + box.marginTop + box.marginBottom;
  let y: number;
  if (alignY) {
    if (stretches) {
      box.height = clampHeight(box, fill, content);
      centreButton(box);
    }
    y =
      alignedStart(
        alignY,
        box.height + box.marginTop + box.marginBottom,
        holder.y,
        holder.height,
        overflowLimit(box, containing, true, ctx),
      ) + box.marginTop;
  } else if (top !== null && bottom !== null) {
    // a box that fills what its offsets leave, unless `min-height` or
    // `max-height` moves that, which makes it a height like one set, and
    // the rules run again with it (10.7) — but a table, laid out in that
    // height already, which is no shorter than its rows
    if (stretches && !table) {
      box.height = clampHeight(box, fill, content);
      centreButton(box);
    }
    if (!stretches || box.height !== fill) {
      // and a height: the `auto` margins share the rest, and where none
      // is `auto`, `bottom` gives way (10.6.4, 10.6.5)
      const rest = cbHeight - top - bottom - box.height;
      const autoTop = style.marginTop === AUTO;
      const autoBottom = style.marginBottom === AUTO;
      if (autoTop && autoBottom) {
        box.marginTop = rest / 2;
        box.marginBottom = rest / 2;
      } else if (autoTop) {
        box.marginTop = rest - box.marginBottom;
      } else if (autoBottom) {
        box.marginBottom = rest - box.marginTop;
      }
    }
    // over-constrained, the inset at the containing block's block end gives
    // way (CSS Position 3, 4.1): `bottom` in the frame, but in a frame put
    // back across, where the frame's top is the block end, `top`
    y = reversedDown
      ? cbY + cbHeight - bottom - box.height - box.marginBottom
      : cbY + top + box.marginTop;
  } else {
    y =
      top !== null
        ? cbY + top + box.marginTop
        : bottom !== null
          ? cbY + cbHeight - bottom - box.height - box.marginBottom
          : room
            ? alignedIn(
                room.y,
                room.height,
                room.down,
                box.height + box.marginTop + box.marginBottom,
                false,
                room.safeDown,
                [cbY, cbHeight],
              ) + box.marginTop
            : selfAt?.down.along && at
              ? alignedIn(
                  at.from.y +
                    (at.mirror === undefined ? at.y : at.mirror - at.y - tall),
                  tall,
                  selfAt.down.along,
                  outerHeight,
                  at.mirror !== undefined,
                  selfAt.down.safe ? 0 : undefined,
                  [cbY, cbHeight],
                ) + box.marginTop
              : at?.mirror !== undefined
                ? at.from.y + at.mirror - at.y - box.height - box.marginBottom
                : corner?.bottom
                  ? cbY + cbHeight - box.height - box.marginBottom
                  : (at ? at.from.y + at.y : cbY) + box.marginTop;
  }
  // placed by its static position in a flex box or a grid the columns broke,
  // against a box that is in none of them: in the column its place down the
  // strip is in (WPT's css-break/flexbox/flex-container-fragmentation-010)
  if (
    columned.any &&
    room &&
    at &&
    ((top === null && bottom === null) || (left === null && right === null)) &&
    (COLUMN_PIECES.get(at.from)?.length ?? 0) > 1 &&
    !inColumns(box, containing)
  ) {
    const strip = stripOf(at.from);
    const held = strip && heldStrip(at.from, strip);
    if (held) {
      // the position is the point it is aligned by: one at the end of the
      // room has its foot there
      const point = room.y + room.height * room.down;
      const c = columnIn(held.geometry, point, room.down > 0);
      if (top === null && bottom === null) y += held.geometry.dy(c);
      if (left === null && right === null) x += held.geometry.dx(c);
    }
  }
  moveTo(box, x, y);
  if (containing.kind === 'inline') {
    PLACED_IN_INLINE.set(box, {
      top: box.y - box.marginTop - whole.y,
      left: box.x - box.marginLeft - whole.x,
      width: whole.width,
      height: whole.height,
    });
  }
  // the rectangle its insets leave of its containing block, which it has
  // to fit in to be in no need of another position (CSS Anchor
  // Positioning 1, 6.5)
  const [ix, iw, cx] = alignX
    ? [alignX.start, alignX.size, alignX.corrected]
    : insetSpan(cbX, cbWidth, left, right);
  const [iy, ih, cy] = alignY
    ? [alignY.start, alignY.size, alignY.corrected]
    : insetSpan(cbY, cbHeight, top, bottom);
  return {
    x: ix,
    y: iy,
    width: iw,
    height: ih,
    corrected: cx || cy,
    moving: anchoring?.moving ?? 0,
  };
}

/** One axis of the rectangle a box's insets leave of its containing block,
 *  an `auto` inset nought: its start, its size, and whether the insets
 *  went past each other, which leaves it none. */
function insetSpan(
  start: number,
  size: number,
  a: number | null,
  b: number | null,
): [number, number, boolean] {
  const room = size - (a ?? 0) - (b ?? 0);
  return [start + (a ?? 0), Math.max(0, room), room < 0];
}

/**
 * An axis an absolutely positioned box's self-alignment places it on (CSS
 * Position 3, 4.3): the inset-modified containing block — its insets,
 * `auto` ones nought, having given way where they went past each other
 * (3.5.2) — and where in it the box goes: `along` of its free room from
 * the start, or centred on `centre`.
 */
interface SelfAligned {
  start: number;
  size: number;
  corrected: boolean;
  /** The insets, as offsets size the box. */
  startInset: number;
  endInset: number;
  along: number;
  /** The default anchor's centre, for `anchor-center`. */
  centre: number | null;
  /** Whether an `auto` size fills it. */
  stretch: boolean;
  /** Whether it may overflow as its alignment has it, where the default
   *  would hold it in: `normal` against the one inset it has in a
   *  `position-area` (CSS Anchor Positioning 1, 4.1). */
  unsafe: boolean;
  /** Whether the axis starts at its high end: the inline axis of a
   *  right-to-left containing block, where a box too big for all it can be
   *  in starts (`alignedStart`). */
  rtl: boolean;
}

/**
 * How an absolutely positioned box is aligned on an axis, by `justify-self`
 * across and `align-self` down — or null where it is placed as it always
 * was, by an inset's edge, its `auto` margins or its static position. In a
 * `position-area`'s cells, `normal` aligns it towards the anchor, or
 * centres it on the anchor where the cells are all three tracks of the
 * axis (CSS Anchor Positioning 1, 4.1), and every `auto` inset and margin
 * is nought (3.1); `anchor-center` centres it on its default anchor,
 * making the same of its `auto` insets and margins (4.2), and is `center`
 * where it has none. Elsewhere the box is aligned between two insets that
 * are not `auto`, where neither margin is (CSS Position 3, 4.3): `start`,
 * `end` and `center`; `normal` and `stretch` fill what they leave, as they
 * always did.
 */
function selfAligned(
  box: Box,
  down: boolean,
  cbStart: number,
  cbSize: number,
  start: number | null,
  end: number | null,
  anchoring: Anchoring | null,
  rtl = false,
  /** The containing block's style, whose start `self-start` is measured
   *  against. */
  container: ComputedStyle | null = null,
): SelfAligned | null {
  const style = box.style;
  const text = down ? style.alignSelfText : style.justifySelfText;
  // `normal` said outright is laid out as `stretch` outside a grid
  // (`settleAlign`), and in a `position-area` is none
  const value =
    text === 'normal' ? 'normal' : down ? style.alignSelf : style.justifySelf;
  const anchorCentre = anchoring?.centre
    ? down
      ? anchoring.centre.y
      : anchoring.centre.x
    : null;
  // a baseline is no `normal`: an absolutely positioned box shares one with
  // nothing, and it falls back to the start (CSS Box Alignment 3, 4.2)
  const normal = value === 'auto' || value === 'normal';
  // `left` and `right` are the page's sides, which no direction turns (CSS
  // Box Alignment 3, 4.2): the field holds them as a start and an end
  const word = down
    ? ''
    : style.justifySelfText.replace(/^(?:safe|unsafe) /, '');
  let along =
    value === 'center'
      ? 0.5
      : word === 'left'
        ? 0
        : word === 'right'
          ? 1
          : value === 'flex-end'
            ? rtl
              ? 0
              : 1
            : rtl
              ? 1
              : 0;
  // `self-start` and `self-end` are the box's own sides, which its writing
  // mode or its direction may put at the containing block's end (4.3)
  if (container && selfFlips(text, style, container, down)) {
    along = 1 - along;
  }
  let centre: number | null = null;
  let stretch = false;
  // an overflow position that says so aligns as it says, overflow or not
  let unsafe = text.startsWith('unsafe');
  if (
    (down ? style.alignAnchorCenter : style.justifyAnchorCenter) &&
    anchorCentre !== null
  ) {
    centre = anchorCentre;
  } else if (anchoring?.area) {
    if (value === 'stretch') {
      stretch = true;
      along = rtl ? 1 : 0;
    } else if (normal) {
      if ((start === null) !== (end === null)) {
        // towards the inset it has, as one inset alone places a box
        along = start !== null ? 0 : 1;
        unsafe = true;
      } else {
        const area = down ? anchoring.down : anchoring.across;
        if (area === null) centre = anchorCentre;
        else along = area;
      }
    }
  } else {
    if (normal || value === 'stretch' || start === null || end === null) {
      return null;
    }
    const [ma, mb] = down
      ? [style.marginTop, style.marginBottom]
      : [style.marginLeft, style.marginRight];
    // `auto` margins take the room the box leaves in what its insets do,
    // and its alignment none, but it is still sized as its alignment says,
    // to its content (CSS Position 3, 4.1 and 4.4): `inset: 0; margin:
    // auto; align-self: start` centres a box as tall as its content, where
    // it stretched to the insets (WPT's
    // position-absolute-fit-content-auto-margin)
    if (ma === AUTO || mb === AUTO) {
      along = ma === AUTO && mb === AUTO ? 0.5 : ma === AUTO ? 1 : 0;
    }
  }
  let a = start ?? 0;
  let b = end ?? 0;
  const room = cbSize - a - b;
  // insets that go past each other: the weaker gives way, the `auto` one
  // where one is, and otherwise the end's (CSS Position 3, 3.5.2)
  if (room < 0) {
    if (start === null && end !== null) a += room;
    else if (end === null && start !== null) b += room;
    else if (rtl) a += room;
    else b += room;
  }
  return {
    start: cbStart + a,
    size: Math.max(0, room),
    corrected: room < 0,
    startInset: a,
    endInset: b,
    along,
    centre,
    stretch,
    unsafe,
    rtl,
  };
}

/**
 * Where a margin box `outer` long starts on an aligned axis (`selfAligned`)
 * of a box whose containing block, before a `position-area` took its cells
 * of it, runs from `cbStart` for `cbSize`. Held inside the inset-modified
 * containing block where it fits, as CSS Box Alignment 3, 4.4.1.2 has the
 * default overflow alignment; where it does not, covering it as far as the
 * rectangle around it and the containing block allows, and at that
 * rectangle's start where it is larger still. Unsafe, where it is aligned
 * as it says.
 */
function alignedStart(
  a: SelfAligned,
  outer: number,
  cbStart: number,
  cbSize: number,
  /** How much further the overflow limit rect reaches (`overflowLimit`):
   *  `-Infinity` on both for no start, `Infinity` for no end. */
  further: { lo: number; hi: number } | null = null,
): number {
  const free = a.size - outer;
  const want =
    a.centre !== null ? a.centre - outer / 2 : a.start + a.along * free;
  if (a.unsafe) return want;
  const within = (v: number, lo: number, hi: number) =>
    Math.min(Math.max(v, lo), hi);
  if (free >= 0) return within(want, a.start, a.start + free);
  let lo = Math.min(a.start, cbStart);
  let hi = Math.max(a.start + a.size, cbStart + cbSize);
  if (further) {
    lo = further.lo === Infinity ? lo : Math.min(lo, further.lo);
    hi = further.hi === -Infinity ? hi : Math.max(hi, further.hi);
  }
  // larger than that rectangle: at its start, which is its right where the
  // inline axis runs from the right (CSS Box Alignment 3, 4.4.1.2)
  if (outer > hi - lo) return a.rtl ? hi - outer : lo;
  return within(
    want,
    Math.max(lo, a.start + a.size - outer),
    Math.min(a.start, hi - outer),
  );
}

/**
 * How far the overflow limit rect of a positioned box reaches past the
 * rectangle around its inset-modified containing block and its containing
 * block (CSS Box Alignment 3, 4.4.1.2), on one axis: the start and the end
 * it reaches, or null where no further. An absolutely positioned box in a
 * scroll container's, or the document's, can be scrolled to past it on the
 * side the scroll reaches, without end, and not before the scroll origin;
 * a fixed box whose default anchor the pane scrolls can be scrolled into
 * view anywhere in the document's scrollable overflow area, which is the
 * initial containing block and the root's margin box (CSS Position 4,
 * 2.1), where the scroll has them.
 */
function overflowLimit(
  box: Box,
  containing: Box,
  down: boolean,
  ctx: LayoutContext,
): { lo: number; hi: number } | null {
  if (containing.kind === 'inline') return null;
  const position = box.style.position;
  if (position === 'absolute') {
    // a vertical container's frame, which is what places the box, is no
    // scroller itself: its root is, whose start is on the page and turned
    // into the frame's axes here (WPT's default-overflow-with-scroll)
    const root = framed.any ? FRAME_ROOTS.get(containing) : undefined;
    const port = root ?? containing;
    if (port.parent && !isScroller(port)) return null;
    let [fromRight, fromBottom] = endOrigins(port);
    if (root) {
      [fromRight, fromBottom] = turnsUp(frameTurn(containing))
        ? [!fromBottom, fromRight]
        : [fromBottom, !fromRight];
    }
    return (down ? fromBottom : fromRight)
      ? { lo: -Infinity, hi: -Infinity }
      : { lo: Infinity, hi: Infinity };
  }
  if (position !== 'fixed' || containing.parent) return null;
  const anchor = defaultAnchorBox(box, box.style, ctx);
  if (!anchor || drawnAtViewport(anchor)) return null;
  // where the scroll has the document, which the box is placed against
  const shift = ctx.anchorShift;
  const by = shift ? (down ? shift.y : shift.x) : 0;
  const icb = down ? ctx.viewportHeight : ctx.viewportWidth;
  // the root element's box, which the root box holds where the document
  // has one, and stands for where it is a fragment
  const html =
    containing.children.find(
      (c) => c.el && c.kind !== 'text' && !c.outOfFlow,
    ) ?? containing;
  const start = down
    ? html.y - Math.max(0, html.marginTop)
    : html.x - Math.max(0, html.marginLeft);
  const end = down
    ? html.y + html.height + Math.max(0, html.marginBottom)
    : html.x + html.width + Math.max(0, html.marginRight);
  return { lo: Math.min(0, start) - by, hi: Math.max(icb, end) - by };
}

/** A box's content box or its padding box, as its layout left them. */
function insideRect(
  box: Box,
  which: 'content' | 'padding',
): { x: number; y: number; width: number; height: number } {
  if (which === 'content') {
    return {
      x: box.contentX,
      y: box.contentY,
      width: box.contentWidth,
      height: Math.max(0, box.height - box.verticalExtra),
    };
  }
  return {
    x: box.x + box.borderLeft,
    y: box.y + box.borderTop,
    width: Math.max(0, box.width - box.borderLeft - box.borderRight),
    height: Math.max(0, box.height - box.borderTop - box.borderBottom),
  };
}

/** A box's content or padding box as the strip had it, where the columns
 *  cut it: as tall as all of it, as what is positioned in it is aligned
 *  (WPT's css-break/flexbox/single-line-row-flex-fragmentation-028),
 *  where the cut left the rect around its pieces. */
function wholeInsideRect(
  box: Box,
  which: 'content' | 'padding',
  /** The columns what is positioned in it is laid out down the strip of
   *  (`inColumns`). */
  into?: ColumnGeometry,
): { x: number; y: number; width: number; height: number } {
  const rect = insideRect(box, which);
  const pieces = columned.any ? COLUMN_PIECES.get(box) : undefined;
  if (!pieces || pieces.length < 2) return rect;
  // where the strip had it: what is out of the flow is laid out in the
  // strip, and the box's own rect is around its pieces in the columns (WPT's
  // css-break/flexbox/single-line-row-flex-fragmentation-033, a box
  // aligned to the end of a flex container a column after its start)
  const strip = stripOf(box);
  if (strip) {
    const held = heldStrip(box, strip);
    const y = into ? acrossBreaks(held.y, held.geometry, into) : held.y;
    rect.y += y - box.y;
    rect.height += held.height - box.height;
  } else rect.height += pieces[0].wholeHeight - box.height;
  return rect;
}

/**
 * Where a margin box of a size starts in a room, `along` of the free room
 * before it from the room's start — its right end where `rtl`. A `safe` one
 * (`safe`, how far along its start side is) is aligned in its inset-modified
 * containing block, which its static position makes of `limit`, its
 * containing block: from the room's start edge on for one at it, up to the
 * end edge for one at that, and as far either side of the centre as the
 * nearer edge for one centred (CSS Position 3, 4.1). Where that has no room
 * for it, it is at its start (WPT's css-flexbox/abspos/
 * flex-abspos-align-self-safe-outer-cb-001).
 */
function alignedIn(
  start: number,
  size: number,
  along: number,
  outer: number,
  rtl: boolean,
  safe: number | undefined,
  limit: readonly [number, number],
): number {
  const fraction = rtl ? 1 - along : along;
  const want = start + fraction * (size - outer);
  if (safe === undefined) return want;
  const point = start + fraction * size;
  const end = limit[0] + limit[1];
  let lo = limit[0];
  let hi = point;
  if (fraction === 0) {
    lo = point;
    hi = end;
  } else if (fraction < 1) {
    const reach = Math.max(0, Math.min(point - limit[0], end - point));
    lo = point - reach;
    hi = point + reach;
  }
  if (outer <= hi - lo) return want;
  return (rtl ? 1 - safe : safe) ? hi - outer : lo;
}

/**
 * The grid area a box positioned in a grid takes for its containing block
 * (CSS Grid 1, 9.1): between the lines its placement names, where the grid
 * has them, and the grid's padding edge where a line is `auto`, is no line
 * of the grid, or is only a `span`. Null for a box whose containing block
 * is no grid.
 */
/** Whether a box contains a positioned box in it only by the turn its
 *  frame is: a grid laid out in the frame its vertical writing mode makes,
 *  whose root, the block around the frame, would not contain the box. */
function byTurnAlone(containing: Box, box: Box): boolean {
  const root = containing.parent;
  if (!root || FRAMES.get(root) !== containing) return false;
  return !containsOutOfFlow(root, box.style.position === 'fixed');
}

function gridArea(
  box: Box,
  containing: Box,
  ctx: LayoutContext,
): CbRect | null {
  const tracks = GRID_TRACKS.get(containing);
  if (!tracks) return null;
  // A vertical grid is laid out in a frame its writing mode turns, and the
  // turn makes the frame what contains a positioned box in it. The grid's
  // own style does not, so the box is no grid's, and goes where it would be
  // as the grid's one item, its static position (CSS Grid 1, 9.1, 9.2): it
  // was placed in its `grid-area` (WPT's grid-abspos-staticpos-*-vertWM)
  if (framed.any && byTurnAlone(containing, box)) return null;
  const style = box.style;
  // in a multicol container's columns, the tracks where the strip had them,
  // each line where the breaks before it moved it (`inColumns`)
  const strip = inColumns(box, containing);
  const whole = strip && stripOf(containing);
  const pad = strip
    ? stripPadding(containing, strip)
    : containingRect(containing, ctx);
  const originX = containing.contentX + (whole ? whole.x - containing.x : 0);
  const originY = containing.contentY + (whole ? whole.y - containing.y : 0);
  // columns that run right to left are from the grid's right, their lines
  // and its padding edges read from there
  const mirror = tracks.mirror;
  const [x, width] = areaSpan(
    style.gridColumnStart,
    style.gridColumnEnd,
    mirror === undefined
      ? tracks.cols
      : tracks.cols.map(([a, b]) => [mirror - b, mirror - a]),
    tracks.colLines,
    originX,
    pad.x,
    pad.width,
    mirror !== undefined,
    tracks.subgridded?.cols,
    mirror ?? 0,
  );
  // and rows put back across a `vertical-lr` frame from its bottom
  const down = framed.any ? ROWS_MIRRORED.get(containing) : undefined;
  const [y, height] = areaSpan(
    style.gridRowStart,
    style.gridRowEnd,
    down !== undefined
      ? tracks.rows.map(([a, b]) => [down - b, down - a])
      : strip && whole && strip.geometry !== whole.geometry
        ? tracks.rows.map(([a, b]) => [
            acrossBreaks(originY + a, whole.geometry, strip.geometry) - originY,
            acrossBreaks(originY + b, whole.geometry, strip.geometry, true) -
              originY,
          ])
        : tracks.rows,
    tracks.rowLines,
    originY,
    pad.y,
    pad.height,
    down !== undefined,
    tracks.subgridded?.rows,
    down ?? 0,
  );
  return { x, y, width, height };
}

/** One axis of a grid area: its start and its size in document
 *  coordinates. A line is a track's start where it starts one and a
 *  track's end where it ends one, so a gap is in neither; a line by name
 *  is the one the placement would take. Where the tracks run from the
 *  right (`rtl`), a track's start is its right, and so is the padding
 *  edge an `auto` start takes. */
function areaSpan(
  start: GridLine,
  end: GridLine,
  tracks: readonly [number, number][],
  lines: GridLines,
  origin: number,
  edge: number,
  size: number,
  rtl = false,
  /** Whether the axis is a subgrid's, which has no lines past its ends: a
   *  line past one is that end, where a grid's is `auto` (CSS Grid 2, 9). */
  clamp = false,
  /** Where the one line of an axis with no tracks is, from `origin`: the
   *  start of the content box, its right where the tracks are mirrored. */
  bare = 0,
): [number, number] {
  const count = tracks.length;
  // the line a placement names, null for auto and a span: one the grid has
  // not is past its ends, where a name it has not is too (CSS Grid 1, 8.3)
  const at = (line: GridLine, side: 'start' | 'end'): number | null =>
    lineOf(lines, line, side);
  const spanOf = (line: GridLine) => (line && 'span' in line ? line : null);
  let from = at(start, 'start');
  let to = at(end, 'end');
  const has = (index: number | null) =>
    index !== null && index >= 0 && index <= count;
  const startSpan = spanOf(start);
  const endSpan = spanOf(end);
  if (from === null && to !== null && has(to) && startSpan) {
    from =
      startSpan.name !== undefined
        ? spanToName(lines, startSpan.name, startSpan.span, to, false)
        : to - startSpan.span;
  }
  if (to === null && from !== null && has(from) && endSpan) {
    to =
      endSpan.name !== undefined
        ? spanToName(lines, endSpan.name, endSpan.span, from, true)
        : from + endSpan.span;
  }
  // two lines the wrong way round are swapped first, and a line the grid
  // has not is then `auto`, its padding edge (9.1): `foo / 1` with no line
  // called `foo` runs from line 1 to the grid's end
  if (from !== null && to !== null && to < from) [from, to] = [to, from];
  // and an end line that is its start is dropped, as in a grid item's
  // placement (8.3.1), the area one track along: `grid-area: 1 / 1 / 1 / 1`
  // is the first cell, as Chromium has it, where it was the grid's padding
  // box (WPT's grid-items-percentage-paddings-015)
  else if (from !== null && to === from) to = from + 1;
  // a subgrid's lines past its ends are its ends (WPT's
  // subgrid/line-names-008: `a-end -1` of an area wider than the subgrid)
  if (clamp && count > 0) {
    if (from !== null) from = Math.min(count, Math.max(0, from));
    if (to !== null) to = Math.min(count, Math.max(0, to));
  }
  if (!has(from)) from = null;
  if (!has(to)) to = null;
  const startOf = (t: number) => (rtl ? tracks[t][1] : tracks[t][0]);
  const endOf = (t: number) => (rtl ? tracks[t][0] : tracks[t][1]);
  // an axis with no tracks has its one line all the same, at the start of
  // its content box (9.1): `grid-area: 1 / 1 / auto / auto` in a grid with
  // no items runs from its padding to its far padding edge, and `auto /
  // auto / 1 / 1` across its padding, where both filled its padding box
  // (WPT's abspos/positioned-grid-items-022)
  const lineAt = (line: number, start: boolean) =>
    count === 0
      ? bare
      : start
        ? line < count
          ? startOf(line)
          : endOf(line - 1)
        : line >= 1
          ? endOf(line - 1)
          : startOf(0);
  const a =
    from === null ? (rtl ? edge + size : edge) : origin + lineAt(from, true);
  const b =
    to === null ? (rtl ? edge : edge + size) : origin + lineAt(to, false);
  return rtl ? [b, Math.max(0, a - b)] : [a, Math.max(0, b - a)];
}

/** A containing block's rectangle, in document coordinates. */
interface CbRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The containing block a fieldset gives a box in its rendered legend: the
 *  padding box inside its own border, which the room the legend takes
 *  (`LegendPlace.room`) is in. Null for any other box. */
function roundLegend(box: Box, containing: Box): CbRect | null {
  const place = legendsPlaced.any ? LEGEND_PLACE.get(containing) : undefined;
  if (!place || place.flipped) return null;
  let at: Box | null = box.parent;
  while (at && at !== containing && at !== place.legend) at = at.parent;
  if (at !== place.legend) return null;
  const { x, y, width, height, borderLeft, borderRight, borderBottom } =
    containing;
  return {
    x: x + borderLeft,
    y: y + place.border,
    width: Math.max(0, width - borderLeft - borderRight),
    height: Math.max(0, height - place.border - borderBottom),
  };
}

/**
 * The containing block a box that lays itself out gives: its padding box
 * (CSS 2.1 10.1), not its content box — `left: 0` in a padded box is at
 * its padding edge — and with nothing positioned around it the initial
 * one, as tall as the viewport rather than as the document, which a fixed
 * box's is too.
 */
function containingRect(containing: Box, ctx: LayoutContext): CbRect {
  // a layout that reads the viewport's height lays out differently in
  // another (`LayoutResult.readsViewportHeight`)
  if (!containing.parent) ctx.readViewportHeight = true;
  return paddingRectOf(containing, ctx.viewportWidth, ctx.viewportHeight);
}

/**
 * Whether a frame is the root element's, which nothing positions: one that
 * stands for the initial containing block, turned by the document's writing
 * mode and by no transform (`paddingRectOf`).
 */
function rootElementFrame(frame: Box): boolean {
  const root = FRAME_ROOTS.get(frame);
  return (
    !!root &&
    root.parent?.parent === null &&
    root.style.position === 'static' &&
    !containsOutOfFlow(root, true)
  );
}

/** Per tree, whether a layout placed a fixed box in the root element's
 *  frame against where the pane had the viewport (`viewportInRootFrame`),
 *  which a scroll of the pane moves. */
const PLACED_AT_SCROLL = new WeakSet<BoxTree>();

/** Whether a tree's layout placed a fixed box against the viewport as the
 *  pane had it scrolled (`viewportInRootFrame`): a scroll of the pane owes
 *  it a layout. */
export function placedAtScroll(tree: BoxTree): boolean {
  return PLACED_AT_SCROLL.has(tree);
}

/**
 * A fixed box's containing block where the frame of a root element in a
 * vertical writing mode holds it: the viewport, as the pane has it now,
 * turned into the frame's axes (CSS 2.1 9.6.1). Such a box is drawn with
 * the frame, which the pane scrolls, and not at the viewport, so it is
 * placed where the viewport is at the scroll of its layout, and a scroll
 * lays the document out again (`placedAtScroll`), which is where it
 * follows its anchor and takes its position options. Null for any other
 * box, and where the layout is told no viewport yet.
 */
function viewportInRootFrame(
  box: Box,
  containing: Box,
  ctx: LayoutContext,
): CbRect | null {
  if (!framed.any || box.style.position !== 'fixed') return null;
  // a tree with no anchors is told no viewport (`setViewport`), and its
  // fixed boxes are where the frame draws them
  if (ctx.viewport === undefined || !rootElementFrame(containing)) {
    return null;
  }
  // and where it is told none yet, the initial containing block, which the
  // pane's first word on it lays out again
  ctx.atScroll = true;
  const viewport = ctx.viewport;
  if (!viewport) return null;
  ctx.readViewportHeight = true;
  return frameRectOf(
    containing,
    {
      x: viewport.x,
      y: viewport.y,
      width: ctx.viewportWidth,
      height: ctx.viewportHeight,
    },
    frameTurn(containing),
  );
}

/** A box's padding box, where the boxes it positions are placed: the root
 *  box's is the initial containing block, the viewport at the document's
 *  top (CSS 2.1 10.1), not the box of the element the root box stands in
 *  for, inside its margins and its border (`layoutDocument`). */
/**
 * Where a video's cues sit down it (WebVTT 7.2, steps 9 to 12, for
 * horizontal cues), once each is laid out at its percentages: one whose
 * lines snap stands on the line its `line` names — from the bottom where it
 * is negative, `auto` its track's — in steps of its first line's height,
 * and moves a step at a time, the way it was going and then the other,
 * until it overlaps no cue placed before it and is inside the video; one
 * whose lines do not snap stands at its percentage by its line alignment,
 * and is moved inside the video.
 */
function layoutCues(video: Box, ctx: LayoutContext): void {
  const placed: Box[] = [];
  // where each cue shown before was put, from the video's top: one still
  // shown keeps its place (WebVTT 7.1, "rules for updating the display",
  // a cue's boxes reused), and a cue that went is forgotten
  const before = video.el ? CUE_PLACES.get(video.el) : undefined;
  const now = new Map<string, number>();
  // a place is kept for the cue as it was, in the video as it was: a
  // script that moves a cue, or a video of another size, places it anew
  const keyOf = (cue: ShownCue): string =>
    `${cb.width}x${cb.height} ${cue.id} ${cue.line} ${cue.lineAlign} ${cue.snap} ${cue.position} ${cue.positionAlign} ${cue.size} ${cue.align} ${cue.vertical}`;
  const cb = paddingRectOf(video, ctx.viewportWidth, ctx.viewportHeight);
  const top = cb.y;
  const bottom = cb.y + cb.height;
  const overlaps = (y: number, box: Box): boolean =>
    placed.some(
      (other) =>
        y < other.y + other.height &&
        other.y < y + box.height &&
        box.x < other.x + other.width &&
        other.x < box.x + box.width,
    );
  const inside = (y: number, box: Box): boolean =>
    y >= top - 0.5 && y + box.height <= bottom + 0.5;
  for (const box of video.children) {
    const shown = CUE_BOXES.get(box);
    if (!shown) continue;
    const { cue } = shown;
    if (cue.vertical) {
      placeVerticalCue(box, shown, cb, placed);
      continue;
    }
    let y: number;
    let hidden = false;
    // and of the height it was, which a face arriving moves
    const key = `${keyOf(cue)} ${Math.round(box.height * 64)}`;
    const kept = before?.get(key);
    if (kept !== undefined) {
      y = top + kept;
    } else if (shown.y === null) {
      const step = box.lines?.[0]?.height || box.height || 1;
      const line = cue.line ?? cue.autoLine;
      const up = line < 0;
      const start = up
        ? bottom + (line + 1) * step - box.height
        : top + line * step;
      y = start;
      let direction = up ? -step : step;
      let switched = false;
      for (let tries = 0; tries < 10000; tries += 1) {
        if (inside(y, box) && !overlaps(y, box)) break;
        const next = y + direction;
        const out =
          direction < 0 ? next < top - 0.5 : next + box.height > bottom + 0.5;
        if (!out) {
          y = next;
          continue;
        }
        // out of the video the way it was going: the other way from where
        // it started, once, and a cue that fits neither way is not shown
        if (switched) {
          hidden = true;
          break;
        }
        switched = true;
        direction = -direction;
        y = start;
      }
    } else {
      const at = top + ((shown.y ?? 100) / 100) * cb.height;
      y =
        cue.lineAlign === 'center'
          ? at - box.height / 2
          : cue.lineAlign === 'end'
            ? at - box.height
            : at;
      y = Math.max(top, Math.min(y, bottom - box.height));
      // and where it overlaps a cue placed before it, the nearest place
      // inside the video it overlaps none at: just above or below one
      if (overlaps(y, box)) {
        let best: number | null = null;
        for (const other of placed) {
          for (const at of [other.y - box.height, other.y + other.height]) {
            if (!inside(at, box) || overlaps(at, box)) continue;
            if (best === null || Math.abs(at - y) < Math.abs(best - y)) {
              best = at;
            }
          }
        }
        if (best !== null) y = best;
      }
    }
    if (hidden) {
      // with no lines to draw, which is all a cue draws, until the next
      // layout lays it out again
      box.lines = [];
      box.height = 0;
      continue;
    }
    translate(box, 0, y - box.y);
    placed.push(box);
    now.set(key, y - top);
  }
  if (video.el) CUE_PLACES.set(video.el, now);
}

/**
 * A vertical cue across the video (WebVTT 7.2): its lines are columns, a
 * step its first line's height in its frame. `rl` grows left, a line of 0
 * at the right and a negative one counted from the left, the `auto` line
 * last; `lr` the other way. It steps away from the cues placed before it
 * as a horizontal one does, and one that fits neither way is not shown.
 */
function placeVerticalCue(
  box: Box,
  shown: { cue: ShownCue; y: number | null },
  cb: CbRect,
  placed: Box[],
): void {
  const { cue } = shown;
  const left = cb.x;
  const right = cb.x + cb.width;
  const overlaps = (x: number): boolean =>
    placed.some(
      (other) =>
        x < other.x + other.width &&
        other.x < x + box.width &&
        box.y < other.y + other.height &&
        other.y < box.y + box.height,
    );
  const inside = (x: number): boolean =>
    x >= left - 0.5 && x + box.width <= right + 0.5;
  let x: number;
  if (shown.y === null) {
    const frame = box.children[0];
    const step = frame?.lines?.[0]?.height || box.width || 1;
    const line = cue.line ?? cue.autoLine;
    const rl = cue.vertical === 'rl';
    const fromRight = rl ? line >= 0 : line < 0;
    const start = fromRight
      ? right - (line >= 0 ? line : -line - 1) * step - box.width
      : left + (line >= 0 ? line : -line - 1) * step;
    x = start;
    // away from the side it is counted from
    let direction = fromRight ? -step : step;
    let switched = false;
    for (let tries = 0; tries < 10000; tries += 1) {
      if (inside(x) && !overlaps(x)) break;
      const next = x + direction;
      const out =
        direction < 0 ? next < left - 0.5 : next + box.width > right + 0.5;
      if (!out) {
        x = next;
        continue;
      }
      if (switched) {
        box.lines = [];
        box.width = 0;
        return;
      }
      switched = true;
      direction = -direction;
      x = start;
    }
  } else {
    const at = left + (shown.y / 100) * cb.width;
    x =
      cue.lineAlign === 'center'
        ? at - box.width / 2
        : cue.lineAlign === 'end'
          ? at - box.width
          : at;
    x = Math.max(left, Math.min(x, right - box.width));
  }
  translate(box, x - box.x, 0);
  placed.push(box);
}

/** Where a video's cues were put, by the video and each cue's number
 *  (`layoutCues`). */
const CUE_PLACES = new WeakMap<Element, Map<string, number>>();

function paddingRectOf(
  containing: Box,
  viewportWidth: number,
  viewportHeight: number,
  /** Whether the tree may hold a frame, which a layout knows already. */
  turned = framed.any,
): CbRect {
  if (!containing.parent) {
    return { x: 0, y: 0, width: viewportWidth, height: viewportHeight };
  }
  // a frame's, which its turn makes the containing block of what it
  // holds, is its root's padding box as the frame lays it out: the frame
  // itself is only as tall as what is in it, which the page has as wide
  const root = turned ? FRAME_ROOTS.get(containing) : undefined;
  if (root) {
    // — but the root element's, which nothing positions, stands for the
    // initial containing block, which the document's writing mode turns
    // and no transform makes: a `vertical-rl` page's fixed and absolute
    // boxes are placed in the viewport, as in a browser
    const initial = rootElementFrame(containing);
    return frameRectOf(
      containing,
      paddingRectOf(
        initial ? root.parent! : root,
        viewportWidth,
        viewportHeight,
        false,
      ),
      frameTurn(containing),
    );
  }
  return {
    x: containing.x + containing.borderLeft,
    y: containing.y + containing.captionTop + containing.borderTop,
    width: Math.max(
      0,
      containing.width - containing.borderLeft - containing.borderRight,
    ),
    height: Math.max(
      0,
      containing.height -
        containing.captionTop -
        containing.captionBottom -
        containing.borderTop -
        containing.borderBottom,
    ),
  };
}

/**
 * The containing block a `position: relative` inline box gives (CSS 2.1
 * 10.1, item 4): from the padding edge its first fragment starts at to the
 * one its last ends at, over the top of the first and the bottom of the
 * last. The box lays nothing out of its own — its fragments are on its
 * block's lines — so read as a box that does, it was a rectangle of no size
 * at the page's corner, and a tooltip under a positioned link came up
 * there. A box with nothing of its own on a line stands where the box inside
 * it would have been in flow: as high as a fragment there, with no width,
 * and of no size at all where that is on no line.
 */
/**
 * An inline anchor broken around blocks: the rectangle around all of it,
 * each piece's fragments and the blocks it was broken around, as Chrome and
 * Firefox take it (CSS Anchor Positioning 1, 2: the bounding rectangle of
 * its fragments). Its first piece alone was a line's worth of it.
 */
function brokenInlineRect(
  anchor: Box,
  pieces: Box[],
  box: Box,
  ctx: LayoutContext,
): CbRect {
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  const take = (x: number, y: number, right: number, bottom: number): void => {
    x1 = Math.min(x1, x);
    y1 = Math.min(y1, y);
    x2 = Math.max(x2, right);
    y2 = Math.max(y2, bottom);
  };
  for (const piece of [anchor, ...pieces]) {
    let block = piece.parent;
    while (block && block.kind === 'inline') block = block.parent;
    const face = ctx.fonts ? faceExtentOf(ctx.fonts, piece.style) : null;
    for (const line of block?.lines ?? []) {
      const span = spanOn(line, piece);
      if (!span) continue;
      const [top, bottom] = fragmentRow(line, piece, face, false);
      take(span[0], top, span[1], bottom);
    }
  }
  // each block as the anonymous block around it has it, across the line
  // of the block it is in (CSS 2.1 9.2.1.1)
  for (const block of CUT_BLOCKS.get(anchor) ?? []) {
    const p = block.parent;
    const left = p ? p.x + p.borderLeft + p.padLeft : block.x;
    const right = p ? p.x + p.width - p.borderRight - p.padRight : block.x;
    take(
      Math.min(left, block.x),
      block.y,
      Math.max(right, block.x + block.width),
      block.y + block.height,
    );
  }
  if (x2 < x1) return inlineContainingBlock(anchor, box, ctx);
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

/**
 * The rectangle of an inline anchor in a multicol container's columns, as
 * a box laid out outside those columns sees it: around its fragments where
 * the columns put them (CSS Anchor Positioning 1, 2: the anchor's border
 * boxes after fragmentation, united). Null where the box is laid out in the
 * same strip, which sees the anchor unfragmented (`inlineContainingBlock`),
 * or where the anchor is in no columns (WPT's anchor-position-inline-004).
 */
function columnedInlineRect(
  anchor: Box,
  box: Box,
  ctx: LayoutContext,
): CbRect | null {
  const anchorStrip = stripOf(anchor);
  if (!anchorStrip) return null;
  const holder = containingBlockFor(box);
  const boxStrip = holder ? inColumns(box, holder) : null;
  if (boxStrip && sameColumns(boxStrip.geometry, anchorStrip.geometry)) {
    return null;
  }
  let block = anchor.parent;
  while (block && block.kind === 'inline') block = block.parent;
  const face = ctx.fonts ? faceExtentOf(ctx.fonts, anchor.style) : null;
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const line of block?.lines ?? []) {
    const span = spanOn(line, anchor);
    if (!span) continue;
    const [top, bottom] = fragmentRow(line, anchor, face, false);
    x1 = Math.min(x1, span[0]);
    y1 = Math.min(y1, top);
    x2 = Math.max(x2, span[1]);
    y2 = Math.max(y2, bottom);
  }
  if (x2 < x1) return null;
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

/** Whether a forced break comes right before an inline box: a `<br>`, or
 *  a newline its text keeps, in what is before it in its block. Such a box
 *  starts on the line after the break, and has no fragment on the line
 *  before. */
function brokenBefore(inline: Box): boolean {
  for (let at: Box = inline; at.parent; at = at.parent) {
    const siblings = at.parent.children;
    const i = siblings.indexOf(at);
    for (let j = i - 1; j >= 0; j -= 1) {
      const before = siblings[j];
      if (before.outOfFlow) continue;
      if (before.kind === 'break') return true;
      if (before.kind !== 'text') return false;
      const text = before.text ?? '';
      if (!text) continue;
      return before.style.whiteSpace !== 'normal' &&
        before.style.whiteSpace !== 'nowrap'
        ? text.endsWith('\n')
        : false;
    }
    if (at.parent.kind !== 'inline') return false;
  }
  return false;
}

/** Whether what an inline box holds starts with a box out of the flow,
 *  white space aside. */
function startsOutOfFlow(inline: Box): boolean {
  for (const child of inline.children) {
    if (child.kind === 'text' && !/\S/.test(child.text ?? '')) continue;
    return child.outOfFlow;
  }
  return false;
}

/** How far columns moved a line of `block` from where the strip had it: by
 *  itself, where they cut the block, or with the block, which they moved
 *  whole to a later column and noted no line of. */
function columnShiftOf(
  line: LineBox,
  block: Box,
): { dx: number; dy: number } | undefined {
  const own = stripShiftOf(line);
  if (own) return own;
  const strip = stripOf(block);
  return strip ? { dx: block.x - strip.x, dy: block.y - strip.y } : undefined;
}

function inlineContainingBlock(
  inline: Box,
  box: Box,
  ctx: LayoutContext,
): CbRect {
  // an inline box broken around blocks is one box in pieces, each in a
  // block of its own: from its first piece's first fragment to its last
  // piece's last (`brokenContainingBlock`)
  const head = inline.cut & 1 ? (CUT_HEAD.get(inline) ?? inline) : inline;
  const rest = CUT_PIECES.get(head);
  if (rest?.length) return brokenContainingBlock(head, rest, ctx);
  let block = inline.parent;
  while (block && block.kind === 'inline') block = block.parent;
  const face = ctx.fonts ? faceExtentOf(ctx.fonts, inline.style) : null;
  let first: CbRect | null = null;
  let last: CbRect | null = null;
  // the line the first fragment is on
  let firstLine: LineBox | null = null;
  for (const line of block?.lines ?? []) {
    const span = spanOn(line, inline);
    if (!span) continue;
    firstLine ??= line;
    const [top, bottom] = fragmentRow(line, inline, face, false);
    // where the strip had the line, where columns moved it: what is
    // positioned in the inline box is laid out against the strip, and cut
    // into the columns after (CSS Position 3, 4.2; WPT's
    // css-break/out-of-flow-in-multicolumn-048)
    const moved = columned.any ? columnShiftOf(line, block!) : undefined;
    const rect = {
      x: span[0] - (moved?.dx ?? 0),
      y: top - (moved?.dy ?? 0),
      width: span[1] - span[0],
      height: bottom - top,
    };
    first ??= rect;
    last = rect;
  }
  // a first fragment that holds only a box out of the flow — the inline box
  // starting at a line's end with one, its text all on the lines after — is
  // no less its first: the caret where it starts, at most the line's end,
  // as Blink keeps one (CSS 2.1 10.1, item 4; WPT's css-break/out-of-flow-
  // in-multicolumn-057, and -050, whose box starts with text, has none)
  // — not where a forced break ends the line before, which a `<br>` or a
  // kept newline does (WPT's line-clamp-with-abspos-016's reference)
  if (
    first &&
    block?.lines &&
    startsOutOfFlow(inline) &&
    !brokenBefore(inline)
  ) {
    const start = inline.subtreeTextStart;
    const at = block.lines.findIndex(
      (l) => l.textStart <= start && start <= l.textEnd,
    );
    // only a line before the one the first fragment is on
    const line =
      at >= 0 && at < block.lines.indexOf(firstLine!) ? block.lines[at] : null;
    const moved = line && columned.any ? columnShiftOf(line, block) : undefined;
    if (line) {
      const x = Math.min(caretX(line, start, false), line.x + line.width);
      const [top, bottom] = fragmentRow(line, inline, face, false);
      first = {
        x: x - (moved?.dx ?? 0),
        y: top - (moved?.dy ?? 0),
        width: 0,
        height: bottom - top,
      };
    }
  }
  if (!first || !last) {
    const at = box.staticPosition;
    // in the strip, where columns moved the line and what it is from
    const strip = columned.any ? stripStatic(box) : null;
    const x = strip ? strip.fromX + strip.x : at ? at.from.x + at.x : 0;
    const y = strip ? strip.fromY + strip.y : at ? at.from.y + at.y : 0;
    const dyOf = (l: LineBox) =>
      columned.any ? (columnShiftOf(l, block!)?.dy ?? 0) : 0;
    const line = block?.lines?.find(
      (l) => l.y - dyOf(l) <= y && y < l.y - dyOf(l) + l.height,
    );
    if (!line) return { x, y, width: 0, height: 0 };
    const [top, bottom] = fragmentRow(line, inline, face, false);
    return { x, y: top - dyOf(line), width: 0, height: bottom - top };
  }
  const rtl = inline.style.direction === 'rtl';
  const start = rtl ? first.x + first.width : first.x;
  const end = rtl ? last.x : last.x + last.width;
  let x = Math.min(start, end);
  let width = Math.abs(end - start);
  if (rtl ? end > start : end < start) {
    // the last fragment ends before the first begins, which CSS 2.1 leaves
    // undefined: both, then, as a browser takes them
    x = Math.min(first.x, last.x);
    width = Math.max(first.x + first.width, last.x + last.width) - x;
  }
  return { x, width, ...acrossLines(first, last) };
}

/**
 * How far down its block's lines an inline containing block reaches: from
 * the top of its first fragment to the bottom of its last — or the other
 * way up in a `vertical-lr` frame, whose lines were put back across the page
 * in the frame's other direction (`reflectFrame`), so that its first line is
 * the lowest. Read as running down there too, a box across two lines was a
 * line of nothing between them (WPT's css-position/
 * position-absolute-in-inline-vertical-lr).
 */
function acrossLines(
  first: CbRect,
  last: CbRect,
): { y: number; height: number } {
  const [top, bottom] =
    last.y < first.y && last.y + last.height < first.y + first.height
      ? [last, first]
      : [first, last];
  return {
    y: top.y,
    height: Math.max(0, bottom.y + bottom.height - top.y),
  };
}

/**
 * The containing block an inline box broken around blocks makes (CSS 2.1
 * 10.1, item 4): from where its first piece starts to where its last ends,
 * in the strip where columns cut them (`inlineContainingBlock`). A piece
 * with no fragment on any line — one that holds nothing before the block
 * that broke it — starts where its block's content does, as Blink keeps an
 * empty first fragment there (WPT's css-break/
 * out-of-flow-in-multicolumn-086).
 */
function brokenContainingBlock(
  inline: Box,
  rest: Box[],
  ctx: LayoutContext,
): CbRect {
  const face = ctx.fonts ? faceExtentOf(ctx.fonts, inline.style) : null;
  const fragments = (piece: Box): CbRect[] => {
    let block = piece.parent;
    while (block && block.kind === 'inline') block = block.parent;
    const out: CbRect[] = [];
    for (const line of block?.lines ?? []) {
      // nor is one on a phantom line, which an empty piece has where its box
      // is laid out apart (`laidApart`): measured by its font, it started an
      // ascent above the line (WPT's out-of-flow-in-multicolumn-089)
      if (!line.height && phantom(piece)) continue;
      const span = spanOn(line, piece);
      if (!span) continue;
      const [top, bottom] = fragmentRow(line, piece, face, false);
      const moved = columned.any ? columnShiftOf(line, block!) : undefined;
      out.push({
        x: span[0] - (moved?.dx ?? 0),
        y: top - (moved?.dy ?? 0),
        width: span[1] - span[0],
        height: bottom - top,
      });
    }
    if (out.length || !block) return out;
    // where the strip had the block, where columns moved it
    const strip = columned.any ? stripOf(block) : null;
    out.push({
      x: (strip?.x ?? block.x) + block.borderLeft + block.padLeft,
      y: (strip?.y ?? block.y) + block.borderTop + block.padTop,
      width: 0,
      height: 0,
    });
    return out;
  };
  const first = fragments(inline)[0];
  const ends = fragments(rest[rest.length - 1]);
  const last = ends[ends.length - 1];
  const rtl = inline.style.direction === 'rtl';
  const start = rtl ? first.x + first.width : first.x;
  const end = rtl ? last.x : last.x + last.width;
  let x = Math.min(start, end);
  let width = Math.abs(end - start);
  if (rtl ? end > start : end < start) {
    x = Math.min(first.x, last.x);
    width = Math.max(first.x + first.width, last.x + last.width) - x;
  }
  return { x, width, ...acrossLines(first, last) };
}

/** How far an inline box's padding box reaches across a line, left and
 *  right; null where nothing of it is on the line. */
function spanOn(
  line: LineBox,
  inline: Box,
  /** To its border edges, where it starts or ends here, rather than its
   *  padding edges. */
  border = false,
): [number, number] | null {
  const shifted = SHIFTED_LINES.has(line);
  let left = Infinity;
  let right = -Infinity;
  for (const text of line.texts) {
    const natural = text.layout.lines[text.layoutLine];
    const boxAt = text.spans.boxAt;
    if (!natural || !boxAt) continue;
    // where the line has it, not where an offset of a box in it moved it
    const shift = shifted ? TEXT_SHIFTS.get(text) : undefined;
    const x = text.drawX - (shift?.x ?? 0) + natural.x;
    for (const run of natural.runs) {
      const owner = boxAt.call(text.spans, run.start);
      if (!owner || !holds(inline, owner)) continue;
      // within the line: a space a line ends on hangs past it
      const from = Math.max(x, x + run.x);
      const to = Math.min(x + natural.width, x + run.x + run.width);
      if (to <= from) continue;
      left = Math.min(left, from);
      right = Math.max(right, to);
    }
  }
  for (const placed of line.atomics) {
    if (!holds(inline, placed.box)) continue;
    left = Math.min(left, placed.x - placed.box.marginLeft);
    right = Math.max(
      right,
      placed.x + placed.box.width + placed.box.marginRight,
    );
  }
  for (const edge of line.edges ?? []) {
    if (edge.box !== inline) {
      if (!holds(inline, edge.box)) continue;
      left = Math.min(left, edge.x);
      right = Math.max(right, edge.x + edge.width);
      continue;
    }
    // its own: the padding edge, inside the margin and the border
    const onLeft =
      (edge.side === 'start') !== (inline.style.direction === 'rtl');
    if (onLeft) {
      const at = edge.x + inline.marginLeft + (border ? 0 : inline.borderLeft);
      left = Math.min(left, at);
      right = Math.max(right, at);
    } else {
      const at =
        edge.x +
        edge.width -
        inline.marginRight -
        (border ? 0 : inline.borderRight);
      left = Math.min(left, at);
      right = Math.max(right, at);
    }
  }
  return left <= right ? [left, right] : null;
}

/**
 * How far up and down a line an inline box's fragment reaches: its face
 * about its own baseline, which `vertical-align` may raise off the line's,
 * and its padding, and its border where `border` says so. The whole line
 * where there is no face to ask.
 */
function fragmentRow(
  line: LineBox,
  inline: Box,
  face: InlineDecoration | null,
  border: boolean,
): [number, number] {
  if (!face) return [line.y, line.y + line.height];
  const baseline =
    line.y +
    line.baseline -
    (LINE_BOX_RAISES.get(line)?.get(inline) ?? BOX_RAISES.get(inline) ?? 0);
  return [
    baseline - face.ascent - inline.padTop - (border ? inline.borderTop : 0),
    baseline +
      face.descent +
      inline.padBottom +
      (border ? inline.borderBottom : 0),
  ];
}

/**
 * Lay out the floats in a block's inline content and give its positioned
 * boxes their static positions — at any depth of inline box, which lays
 * nothing out of its own: a float or an absolute box inside a `<span>` is
 * the paragraph's as much as one beside it. Met only among the block's own
 * children, one in an inline box was never laid out at all, and stood at
 * the page's corner with no size.
 */
/** Give the absolute boxes in a block's inline content their static
 *  position, and answer whether the content holds a float. */
function placeOutOfLine(
  parent: Box,
  block: Box,
  ctx: LayoutContext,
  contentTop: number,
  contentWidth: number,
  contentLeft: number,
): boolean {
  let floated = false;
  for (const child of parent.children) {
    if (child.outOfFlow) {
      placeStatic(child, block, contentLeft, contentWidth, contentTop);
      ctx.positioned.push({
        box: child,
        containing: containingBlockFor(child) ?? block,
      });
    } else if (child.isFloat) {
      floated = true;
    } else if (child.kind === 'inline' && ctx.nestedOutOfLine) {
      const inner = placeOutOfLine(
        child,
        block,
        ctx,
        contentTop,
        contentWidth,
        contentLeft,
      );
      floated ||= inner;
    }
  }
  return floated;
}

/** Where an out-of-flow box would have gone in its parent's flow: its
 *  margin edge's, at either side, kept from the parent's corner, which may
 *  yet move. */
function placeStatic(
  box: Box,
  parent: Box,
  x: number,
  width: number,
  y: number,
): void {
  box.staticPosition = {
    from: parent,
    x: x - parent.x,
    right: x + width - parent.x,
    y: y - parent.y,
  };
  // and where columns had it before they moved it, which is this layout's
  // to say again, or no one's
  if (columned.any) forgetStripStatic(box);
}

/**
 * An absolutely positioned child of a flex box or a grid, laid out once the
 * flow is: against its own containing block, which the box is only where
 * it is positioned, from where it is as the box's one item — at the start
 * of a flex box's content box (CSS Flexbox 4.1), and of a grid's (CSS Grid
 * 2, 10.1: as the sole item of an area whose edges are the grid's content
 * edges, where Grid 1 had its padding edges). Pushed against the box whatever it was, one in a
 * static flex box was placed from the box's corner, and `fixed` one from
 * a grid.
 */
export function positionOutOfFlow(
  child: Box,
  container: Box,
  ctx: LayoutContext,
  flex: boolean,
): void {
  placeStatic(
    child,
    container,
    container.contentX,
    container.contentWidth,
    container.contentY,
  );
  child.staticPosition!.inside = {
    box: 'content',
    ...staticAlignment(child, container, flex),
  };
  ctx.positioned.push({
    box: child,
    containing: containingBlockFor(child) ?? container,
  });
}

/**
 * How much of its containing block a box aligned in its static position
 * rectangle gives up across, null where it is at the rectangle's start: one
 * in the middle has twice as far as the nearer side is, and one at the end
 * the room before it (CSS Position 3, 4.1). `from` is the rectangle's left
 * from the containing block's.
 */
function staticRoom(
  from: number,
  width: number,
  across: number,
  available: number,
  rtl: boolean,
): number | null {
  if (!across || !Number.isFinite(available)) return null;
  const at = from + width * (rtl ? 1 - across : across);
  const room =
    across === 0.5
      ? 2 * Math.min(at, available - at)
      : rtl
        ? available - at
        : at;
  return available - Math.max(0, Math.min(room, available));
}

/** What an orthogonal flow's root with a static position down the page
 *  gives up of its containing block's height (`staticRoom`), which its
 *  frame's lines have no room in (`frameInlineSize`). */
const STATIC_GIVES = new WeakMap<Box, number>();

/** Where a static position's one item is in its free room (`room` in
 *  `Box.staticPosition`): each axis a fraction, and where it is set instead
 *  where it overflows the room, by a `safe` alignment. */
interface StaticAlignment {
  across: number;
  down: number;
  safeAcross?: number;
  safeDown?: number;
}

/** How far along its static position rectangle in a block's flow a box is
 *  set across, by its own `justify-self` or its parent's `justify-items`,
 *  null where neither says, and down, by its own `align-self` alone; and
 *  whether each is `safe`, which holds it at the start where it overflows
 *  the rectangle. */
function staticSelf(
  box: Box,
  from: Box,
): {
  across: { along: number; safe: boolean } | null;
  down: { along: number; safe: boolean };
} | null {
  let justify = box.style.justifySelfText ?? 'auto';
  const align = box.style.alignSelfText ?? 'auto';
  // the parent whose `justify-items` it is is its element's (`blockJustify`)
  if (
    justify === 'auto' &&
    box.el &&
    !box.pseudo &&
    flatParentOf(box.el) === from.el
  ) {
    justify = from.style.justifyItemsText ?? 'auto';
  }
  const says = !/^(?:auto|normal|legacy)$/.test(justify);
  if (!says && align === 'auto') return null;
  const along = says ? justifyFraction(box, from, justify) : null;
  let down = 0;
  if (/^(?:(?:un)?safe )?(?:flex-|self-)?end$|^last baseline$/.test(align)) {
    down = 1;
  } else if (/^(?:(?:un)?safe )?center$|^anchor-center$/.test(align)) {
    down = 0.5;
  }
  if (selfFlips(align, box.style, from.style, true)) down = 1 - down;
  return {
    across:
      along === null ? null : { along, safe: justify.startsWith('safe ') },
    down: { along: down, safe: align.startsWith('safe ') },
  };
}

/** How far along its free room a flex box's or a grid's one item is set:
 *  0 at the start, ½ in the middle, 1 at the end, across (from the inline
 *  start) and down. A flex box's main axis by `justify-content`, and the
 *  cross by `align-self`; a grid's by `justify-self` and `align-self`,
 *  each falling back to the container's `-items`. */
function staticAlignment(
  child: Box,
  container: Box,
  flex: boolean,
): StaticAlignment {
  const own = child.style;
  const style = container.style;
  const factor = (align: string): number =>
    align === 'flex-end' ? 1 : align === 'center' ? 0.5 : 0;
  const cross = factor(
    own.alignSelf === AUTO ? style.alignItems : own.alignSelf,
  );
  if (!flex) {
    // a baseline the cascade keeps no keyword for falls back to the start,
    // and a last baseline to the end (CSS Box Alignment 3, 4.2): an
    // absolutely positioned box shares a baseline with nothing (9.1)
    const text =
      own.justifySelfText === 'auto' || !own.justifySelfText
        ? style.justifyItemsText
        : own.justifySelfText;
    const justify = text?.endsWith('baseline')
      ? text.startsWith('last')
        ? 'flex-end'
        : 'flex-start'
      : own.justifySelf === 'auto'
        ? style.justifyItems
        : own.justifySelf;
    let across = factor(justify);
    // `left` and `right` are the page's sides, which no direction turns (CSS
    // Box Alignment 3, 4.2): the keyword holds them as a start and an end,
    // and the room is read from its right where the grid runs right to left
    const side = /(?:^|\s)(left|right)$/.exec(text ?? '')?.[1];
    // — on the page, where no frame turned the inline axis
    if (side && !(framed.any && inFrame(child))) {
      const rtl = style.direction === 'rtl';
      across = (side === 'right') !== rtl ? 1 : 0;
    }
    let down = cross;
    // `self-start` and `self-end` are the item's own sides, which its
    // direction or its writing mode may put at the grid's end (4.3)
    if (selfFlips(text, child.style, style, false)) across = 1 - across;
    const downText =
      own.alignSelf === AUTO ? style.alignItemsText : own.alignSelfText;
    if (selfFlips(downText, child.style, style, true)) down = 1 - down;
    // and grid lanes turn it round with themselves (CSS Grid 3, 8): to the
    // far edge of the stacking axis where they fill from there, and of the
    // grid axis where the lanes are filled from the last
    if (style.gridLanes) {
      const direction = style.gridLanesDirection;
      const rows =
        direction.startsWith('row') ||
        (direction === 'normal' &&
          style.gridColumns === null &&
          style.gridRows !== null);
      const fill = direction.includes('fill-reverse');
      const track = direction.includes('track-reverse');
      if (rows ? fill : track) across = 1 - across;
      if (rows ? track : fill) down = 1 - down;
    }
    // and its start down is its far edge where a `vertical-lr` frame put
    // its rows back across (`ROWS_MIRRORED`)
    const mirrored = framed.any && ROWS_MIRRORED.has(container);
    if (mirrored) down = 1 - down;
    const out: StaticAlignment = { across, down };
    if (text.startsWith('safe ')) out.safeAcross = 0;
    if (downText.startsWith('safe ')) out.safeDown = mirrored ? 1 : 0;
    return out;
  }
  // a vertical flex box is its frame, laid out in the frame's axes, where
  // the fractions are the page's (`flexStaticAlignment`)
  // — and so is one in the flow of a vertical box, which makes no frame of
  // its own: it is laid out in the frame around it
  let turn: WritingMode | null = null;
  if (framed.any) {
    if (FRAME_ROOTS.has(container)) turn = frameTurn(container);
    else {
      const turns = quarterTurnsOf(container);
      if (turns & 1) turn = turns === 1 ? 'vertical-rl' : 'sideways-lr';
    }
  }
  return flexStaticAlignment(own, style, turn);
}

/** A writing mode's axis on the page: whether it runs down, and whether
 *  it starts at the far end, the right or the bottom. */
function pageAxis(
  style: ComputedStyle,
  inline: boolean,
): { down: boolean; high: boolean } {
  const mode = style.writingMode;
  const rtl = style.direction === 'rtl';
  if (mode === 'horizontal-tb') {
    return inline ? { down: false, high: rtl } : { down: true, high: false };
  }
  if (inline) return { down: true, high: mode === 'sideways-lr' ? !rtl : rtl };
  return {
    down: false,
    high: mode === 'vertical-rl' || mode === 'sideways-rl',
  };
}

/**
 * Where a flex box's absolutely positioned child is, as though it were its
 * one item (CSS Flexbox 1, 4.1): along the main axis by `justify-content`,
 * and across by its `align-self`, each a fraction of the free room from the
 * page's left and its top, turned to the inline start across, from which
 * the caller reads it. `flex-start` and `flex-end` are the flex lines'
 * sides, which `-reverse` and `wrap-reverse` turn, and `start` and `end`
 * the writing mode's, which they do not; `left` and `right` are the line's
 * left and right across the page, its top and its bottom along a row that
 * runs down (but in `sideways-lr`), and the start along a column that does; `space-between`
 * falls back to `flex-start`, `space-around` and `space-evenly` to
 * `center`, and a baseline to `start` and a last one to `end`, whichever
 * way the lines wrap (CSS Box Alignment 3, 4.2 and 5.1). Those are Chromium's, and Firefox's
 * and WebKit's.
 */
function flexStaticAlignment(
  own: ComputedStyle,
  style: ComputedStyle,
  /** The turn of the frame the flex box is, whose axes the caller reads
   *  the fractions in: across the frame is down the page, and down it
   *  across the page, from its right where it turns clockwise. */
  turn: WritingMode | null = null,
): StaticAlignment {
  const row = style.flexDirection.startsWith('row');
  const main = pageAxis(style, row);
  const cross = pageAxis(style, !row);
  // where each axis's flex start is: its writing mode's start, turned
  const mainFlexHigh = style.flexDirection.endsWith('-reverse')
    ? !main.high
    : main.high;
  const crossFlexHigh =
    style.flexWrap === 'wrap-reverse' ? !cross.high : cross.high;
  // `flow-start` and `flow-end` are `flex-start` and `flex-end` here
  const word = (text: string | undefined) =>
    (text ?? 'normal')
      .replace(/^(?:safe|unsafe) /, '')
      .replace(/^flow-(start|end)$/, 'flex-$1');
  // a fraction from the axis's low end, by the side a keyword names
  const from = (
    at: 'flex-start' | 'flex-end' | 'start' | 'end' | 'center' | 'low' | 'high',
    axis: { high: boolean },
    flexHigh: boolean,
  ): number => {
    switch (at) {
      case 'center':
        return 0.5;
      case 'low':
        return 0;
      case 'high':
        return 1;
      case 'flex-start':
        return flexHigh ? 1 : 0;
      case 'flex-end':
        return flexHigh ? 0 : 1;
      case 'start':
        return axis.high ? 1 : 0;
      case 'end':
        return axis.high ? 0 : 1;
    }
  };
  const justify = word(style.justifyContentText);
  const mainAt =
    justify === 'flex-end'
      ? 'flex-end'
      : justify === 'end'
        ? 'end'
        : justify === 'start'
          ? 'start'
          : justify === 'center' ||
              justify === 'space-around' ||
              justify === 'space-evenly'
            ? 'center'
            : justify === 'left' || justify === 'right'
              ? main.down && !row
                ? 'start'
                : (justify === 'left') !==
                    (main.down && style.writingMode === 'sideways-lr')
                  ? 'low'
                  : 'high'
              : 'flex-start';
  const alignText =
    own.alignSelfText === 'auto' || !own.alignSelfText
      ? style.alignItemsText
      : own.alignSelfText;
  const align = word(alignText);
  const crossAt =
    align === 'flex-end'
      ? 'flex-end'
      : align === 'end' || align === 'last baseline'
        ? 'end'
        : align === 'start' ||
            align === 'baseline' ||
            align === 'first baseline'
          ? 'start'
          : align === 'center'
            ? 'center'
            : align === 'self-start' || align === 'self-end'
              ? (ownStartSide(own, cross.down) === 'high') ===
                (align === 'self-start')
                ? 'high'
                : 'low'
              : 'flex-start';
  const mainFrom = from(mainAt, main, mainFlexHigh);
  const crossFrom = from(crossAt, cross, crossFlexHigh);
  // and a `safe` one at the axis's start where it would overflow (CSS Box
  // Alignment 3, 4.4)
  const mainSafe = style.justifyContentText?.startsWith('safe ')
    ? from('start', main, mainFlexHigh)
    : undefined;
  const crossSafe = alignText?.startsWith('safe ')
    ? from('start', cross, crossFlexHigh)
    : undefined;
  // read from the inline start across, which is the right in a
  // right-to-left box
  const rtl = style.direction === 'rtl';
  const fromStart = (v: number | undefined) =>
    v === undefined || !rtl ? v : 1 - v;
  // the page's fractions, from its left and its top
  let pageX = main.down ? crossFrom : mainFrom;
  let pageY = main.down ? mainFrom : crossFrom;
  let safePageX = main.down ? crossSafe : mainSafe;
  let safePageY = main.down ? mainSafe : crossSafe;
  if (turn) {
    // into a frame's: across it is down the page, upwards where it turns
    // up, and down it is across the page, from its right where it turns
    // clockwise
    const up = turnsUp(turn);
    const flip = (v: number | undefined) => (v === undefined ? v : 1 - v);
    [pageX, pageY] = [up ? 1 - pageY : pageY, up ? pageX : 1 - pageX];
    [safePageX, safePageY] = [
      up ? flip(safePageY) : safePageY,
      up ? safePageX : flip(safePageX),
    ];
  }
  const out: StaticAlignment = {
    across: fromStart(pageX)!,
    down: pageY,
  };
  const safeX = fromStart(safePageX);
  const safeY = safePageY;
  if (safeX !== undefined) out.safeAcross = safeX;
  if (safeY !== undefined) out.safeDown = safeY;
  return out;
}

/** Whether a box positioned in a containing block is placed in a frame
 *  that was put back across (`reflectFrame`) before it was: a `vertical-lr`
 *  flow's, which the box itself is not put back across in. */
function placedAfterReflection(box: Box, containing: Box): boolean {
  if (!framed.any) return false;
  const frame = frameOf(box);
  if (!frame || !reflects(frameTurn(frame))) return false;
  return containing === frame || frameOf(containing) === frame;
}

/** The page side an item's own start is on, across (`down` false) or down:
 *  its inline start where its inline axis runs that way, else its block
 *  start. */
function ownStartSide(style: ComputedStyle, down: boolean): 'low' | 'high' {
  const mode = style.writingMode;
  const rtl = style.direction === 'rtl';
  if (mode === 'horizontal-tb') return down || !rtl ? 'low' : 'high';
  if (down) {
    // the inline axis runs down, from the bottom in `sideways-lr`
    const up = mode === 'sideways-lr';
    return up !== rtl ? 'high' : 'low';
  }
  return mode === 'vertical-rl' || mode === 'sideways-rl' ? 'high' : 'low';
}

/** Whether `self-start` or `self-end` in an alignment's text is the other
 *  end of the room from the container's start: where the item's own start
 *  is on the other side of the page from the container's. */
export function selfFlips(
  text: string | undefined,
  own: ComputedStyle,
  container: ComputedStyle,
  down: boolean,
): boolean {
  if (!text || !/(?:^|\s)self-(?:start|end)$/.test(text)) return false;
  // the page's axis it is, which a vertical container turns
  const pageDown = container.writingMode === 'horizontal-tb' ? down : !down;
  return ownStartSide(own, pageDown) !== ownStartSide(container, pageDown);
}

/** The physical start corner of a box in the top layer with no insets, in
 *  its writing mode and direction: its block start across the page in a
 *  vertical one (the right in `vertical-rl` and `sideways-rl`), its inline
 *  start down it (the bottom where the inline axis runs up: right to left,
 *  or `sideways-lr` left to right), and in a horizontal one its inline
 *  start across and its top. */
function topLayerCorner(style: ComputedStyle): {
  right: boolean;
  bottom: boolean;
} {
  const rtl = style.direction === 'rtl';
  switch (style.writingMode) {
    case 'vertical-rl':
    case 'sideways-rl':
      return { right: true, bottom: rtl };
    case 'vertical-lr':
      return { right: false, bottom: rtl };
    case 'sideways-lr':
      return { right: false, bottom: !rtl };
    default:
      return { right: rtl, bottom: false };
  }
}

/** The nearest positioned ancestor, or null for the initial containing
 *  block. Walks the box tree rather than the DOM, so an anonymous box in
 *  between is transparent — which is what the spec means by "the nearest
 *  positioned ancestor". A box in the top layer has the root's, the
 *  viewport or the initial containing block, whatever is around it. */
function containingBlockFor(box: Box): Box | null {
  const fixed = box.style.position === 'fixed';
  let node = box.parent;
  if (box.topLayer) {
    while (node?.parent) node = node.parent;
    return node;
  }
  while (node) {
    if (containsOutOfFlow(node, fixed) || node.parent === null) return node;
    // nothing around a box in the top layer is one, as paint has it
    // (`containingBlockOf`): a fixed box in a modal dialog is placed against
    // the viewport, whatever transform or containment the dialog is in
    if (node.topLayer) {
      while (node.parent) node = node.parent;
      return node;
    }
    node = containingParent(node);
  }
  return null;
}

/**
 * The root of the orthogonal flow whose frame holds an absolute box, where
 * it is the frame's turn alone that does: a turn is a transform, and a
 * writing mode makes no containing block, so one no positioned box is around
 * in the flow is placed against what is around its root (CSS 2.1 10.1). The
 * box is still the frame's to draw and to clip. Null for any other box, and
 * in the root element's frame, which stands for the initial containing block
 * (`rootElementFrame`).
 */
function heldByTurn(box: Box, containing: Box): Box | null {
  if (!framed.any || box.style.position === 'fixed' || box.topLayer) {
    return null;
  }
  const root = FRAME_ROOTS.get(containing);
  if (!root || rootElementFrame(containing) || containsOutOfFlow(root, false)) {
    return null;
  }
  return root;
}

/** The box an absolute box is placed against (`positionedContaining`),
 *  which a frame it is held by for its turn alone is not (`heldByTurn`). */
function placedAround(box: Box): Box | null {
  let containing = containingBlockFor(box);
  for (let at = box; containing;) {
    const root = heldByTurn(at, containing);
    if (!root) break;
    at = root;
    containing = containingBlockFor(root);
  }
  return containing;
}

/**
 * Whether a box is the containing block of the boxes in it positioned out
 * of the flow: of the fixed ones (`fixed`), or of the absolute ones. A
 * fixed box's is the viewport, whatever is positioned around it — but a
 * transformed box is one for it too, and one with layout or paint
 * containment (CSS Containment 2, 3.3), and one a filter or `will-change`
 * makes one (`holdsOutOfFlow`). The initial containing block aside, which
 * is no box's.
 */
export function containsOutOfFlow(box: Box, fixed: boolean): boolean {
  return (
    (!fixed && box.style.position !== 'static') ||
    // a transform and a perspective apply to no inline box, which is not
    // transformable (CSS Transforms 1, 3; WPT's filter-cb-abspos-inline-003)
    (box.kind !== 'inline' && transformed(box.style)) ||
    contained(box, CONTAIN_LAYOUT | CONTAIN_PAINT) ||
    holdsOutOfFlow(box, fixed) ||
    holds3d(box)
  );
}

/** Whether a box holds what is out of the flow in it for a 3D rendering
 *  context: `transform-style: preserve-3d` (CSS Transforms 2, 4), and a box
 *  that hides its back in a context, which the context sorts (2, 7). */
function holds3d(box: Box): boolean {
  const style = box.style;
  if (box.kind === 'inline') return false;
  if (style.passive['transform-style'] === 'preserve-3d') return true;
  return style.backfaceVisibility === 'hidden' && threeDParent(box) !== null;
}

/** The size containments that hold a box's width: `size` and
 *  `inline-size`. */
const CONTAIN_WIDTH = CONTAIN_SIZE | CONTAIN_INLINE_SIZE;

/** Whether a box's inline size is the height it is laid out at: an
 *  orthogonal flow's root, which its parent lays out across its lines
 *  (CSS Writing Modes 4, 7.3), whose `inline-size` containment holds its
 *  height and not its width (CSS Containment 3, 3.2). */
const inlineDown = (box: Box): boolean => framed.any && FRAMES.has(box);

/** Whether size containment holds a box's width: `size`, and `inline-size`
 *  where its inline axis is across. */
export function widthContained(box: Box): boolean {
  return (
    contained(box, CONTAIN_SIZE) ||
    (!inlineDown(box) && contained(box, CONTAIN_INLINE_SIZE))
  );
}

/** Whether size containment holds a box's height: `size`, and
 *  `inline-size` where its inline axis is down (`inlineDown`). */
export function heightContained(box: Box): boolean {
  return (
    contained(box, CONTAIN_SIZE) ||
    (inlineDown(box) && contained(box, CONTAIN_INLINE_SIZE))
  );
}

/** The content width a box's size containment gives it — its
 *  `contain-intrinsic-inline-size`, or none — or null where its width is
 *  not contained: what a MathML box is laid out as, whatever it holds. */
export function containedWidth(box: Box): number | null {
  if (!widthContained(box)) return null;
  return intrinsicContained(box, 'width') ?? 0;
}

/**
 * The length a box's `contain-intrinsic-size` gives it along one of its
 * layout's axes, under size containment: its last remembered size that
 * way where the style says `auto` there, the box skips its contents and
 * the element has one, and the length, or null for `none`, where not (CSS
 * Sizing 4, 5.4; `remembered.ts`). A box under `contain: size` alone is its
 * length, `auto` or not, as Blink has it (WPT's `auto-012`). An axis the
 * style says no `auto` for forgets what its element remembered that way,
 * as it is read: Blink drops it as the style comes to the box, and a page
 * that takes `auto` off and puts it back in one task finds nothing
 * remembered.
 */
export function intrinsicContained(
  box: Box,
  axis: 'width' | 'height',
): number | null {
  const style = box.style;
  const length =
    axis === 'width'
      ? style.containIntrinsicWidth
      : style.containIntrinsicHeight;
  const el = box.pseudo ? null : box.el;
  if (!el || !REMEMBERED.has(el)) return length;
  const auto =
    axis === 'width'
      ? style.containIntrinsicAutoWidth
      : style.containIntrinsicAutoHeight;
  const logical =
    (axis === 'width') === widthIsInline(box) ? 'inline' : 'block';
  if (!auto) {
    forget(el, logical);
    return length;
  }
  if (!skipsItsContents(box)) return length;
  return REMEMBERED.get(el)?.[logical] ?? length;
}

/** Whether `content-visibility` skips what a box holds, which is when its
 *  last remembered size stands for its `contain-intrinsic-size`. */
export function skipsItsContents(box: Box): boolean {
  return box.style.skipsContents && containmentApplies(box, CONTAIN_SIZE);
}

/** Whether a box's layout width is along its element's lines: its writing
 *  mode against the quarter turns the frames around it lay it out in, so
 *  that the root of a vertical flow, laid out in the page's axes, has its
 *  inline size down, and a box inside that flow's frame across. */
function widthIsInline(box: Box): boolean {
  const vertical = box.style.writingMode !== 'horizontal-tb';
  const turned = framed.any && quarterTurnsOf(box) % 2 === 1;
  return vertical === turned;
}

/**
 * Takes the size `box` comes to as its element's last remembered size, in
 * each axis its style says `contain-intrinsic-size: auto` for, and forgets
 * it in each it does not: its content box, inline and block, from a box
 * size containment can apply to. Not while `content-visibility` skips its
 * contents, whose size is the one remembered; under `contain: size` alone
 * it is (WPT's `auto-011`). The resize step's
 * (`HtmlViewNode.rememberSizes`).
 */
export function rememberSize(box: Box): void {
  const el = box.pseudo ? null : box.el;
  if (!el) return;
  const style = box.style;
  const inline = widthIsInline(box);
  const autoInline = inline
    ? style.containIntrinsicAutoWidth
    : style.containIntrinsicAutoHeight;
  const autoBlock = inline
    ? style.containIntrinsicAutoHeight
    : style.containIntrinsicAutoWidth;
  if (!autoInline) forget(el, 'inline');
  if (!autoBlock) forget(el, 'block');
  if (!autoInline && !autoBlock) return;
  if (!containmentApplies(box, CONTAIN_SIZE) || skipsItsContents(box)) return;
  // a box columns took apart is the size it was laid out at, all its
  // fragments' (csswg-drafts#7598, WPT's contain-intrinsic-size/auto-010),
  // and not the rect that takes its pieces in, columns and gaps across
  const whole = columned.any && COLUMN_PIECES.has(box) ? stripOf(box) : null;
  const width = Math.max(0, (whole ?? box).width - box.horizontalExtra);
  const height = Math.max(0, (whole ?? box).height - box.verticalExtra);
  remember(el, {
    inline: autoInline ? (inline ? width : height) : undefined,
    block: autoBlock ? (inline ? height : width) : undefined,
  });
}

export { containmentApplies };

/**
 * Whether a box has any of the containments `bits` names, as they apply
 * to it (CSS Containment 2, 3): none to an inline box that is no atomic
 * one, and none to a table's inner parts but a cell — nor size
 * containment to a table or a cell.
 */
export function contained(box: Box, bits: number): boolean {
  const set = box.style.contain & bits;
  return set !== 0 && containmentApplies(box, set);
}

/**
 * Whether a filter, or what `will-change` names, makes a box the containing
 * block of the fixed boxes in it (`fixed`), or of the absolute ones. A
 * filter makes any box one of both, an inline box as well (Filter Effects
 * 1, 2), and so does a backdrop filter (Filter Effects 2, 2). A name in `will-change` makes a box what a value of its property
 * would, on the boxes the property applies to (CSS Will Change 1, 2;
 * `WILL_CHANGES`) — a filter on any box, a transform on a box that is not
 * inline, containment where it applies, and `position`, every value of
 * which but `static` holds absolute boxes and none fixed ones.
 */
export function holdsOutOfFlow(box: Box, fixed: boolean): boolean {
  // a scroll container's marker group holds its markers, positioned or
  // fixed (CSS Overflow 5, 3.1; WPT's scroll-marker-group-017 and -018)
  if (box.pseudo === 'scroll-marker-group') return true;
  const bits = box.style.willChange;
  // a backdrop filter as a filter does (Filter Effects 2, 2), and either
  // named in `will-change`: but not on the root element, whose fixed boxes
  // stay fixed to the viewport and whose absolute ones are placed in the
  // initial containing block (Filter Effects 1, 2)
  if (
    (box.style.filter !== null ||
      box.style.backdropFilter !== null ||
      bits & WILL_HOLD_FIXED) &&
    !rootElementBox(box)
  ) {
    return true;
  }
  if (!bits) return false;
  if (bits & WILL_HOLD_FIXED_BOX && box.kind !== 'inline') return true;
  if (
    bits & WILL_CONTAIN &&
    containmentApplies(box, CONTAIN_LAYOUT | CONTAIN_PAINT)
  ) {
    return true;
  }
  return !fixed && !!(bits & WILL_HOLD_ABSOLUTE);
}

/** Whether a box is the root element's own, at the top of the tree. */
function rootElementBox(box: Box): boolean {
  const el = box.el;
  return (
    el !== null &&
    !box.pseudo &&
    (box.parent === null || box.parent.parent === null) &&
    isRootElement(el)
  );
}

/** Move a box and everything under it, keeping the subtree's shape. */
export function moveTo(box: Box, x: number, y: number): void {
  // A position only a probe of an unbounded width comes to — a column after
  // an infinitely wide one — is no place to move a box to: it stays where
  // it is, since the probe only wants its size, and the pass after moves it
  // from somewhere finite (see `placeBlock`).
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  translate(box, x - box.x, y - box.y);
}

/**
 * Move what a box holds down, and not the box: a table cell's content
 * sits where its `vertical-align` puts it, in a box that fills the row, and
 * a button's in the middle of its own (`centreButton`).
 *
 * The static positions the box gave the absolutely positioned boxes in its
 * flow go down with the content: each is where its box "would have been in
 * the normal flow" (CSS 2.1 10.6.4), and the flow is what moved. They are
 * kept from the box's own corner, which stays, so that moving the boxes
 * alone left them behind: a badge with no offsets in a `vertical-align:
 * middle` cell stood at the cell's top, over an icon 22px further down.
 *
 * It adds to where the content stands, so it is asked for once for each
 * layout of the box, which puts the content and the static positions back
 * at the top. A table lays a cell out and moves its content in one pass
 * over its cells, however many times a pass lays the table out, and one
 * whose layout is kept (`kept`) is moved whole, the cell with it; a button
 * counts how far down its content stands (`centreButton`).
 */
export function moveContent(box: Box, dy: number): void {
  if (!dy) return;
  translate(box, 0, dy);
  box.y -= dy;
  moveStatics(box, box, dy);
}

/** Whether a box is a `<button>`'s own, laid out as a block container: the
 *  one HTML's button layout sets an anonymous button content box in, as it
 *  does an input button's the page drew. Not the text in it, whose element
 *  is the button too; not a button that is a flex box or a grid, which has
 *  no such box. */
function isButtonBlock(box: Box): boolean {
  return (
    box.kind === 'block' &&
    box.el !== null &&
    (box.el.name === 'button' || isInputButton(box.el))
  );
}

/** How tall a `<button>`'s content came to, and how far down its content
 *  box it stands for being centred in it (`centreButton`). */
const BUTTON_CONTENT = new WeakMap<Box, { height: number; down: number }>();

/**
 * Centre a `<button>`'s content down its content box, where the box is the
 * taller: a button's content is in an anonymous box of its own that is
 * "centered vertically" where it "does not overflow in the vertical axis"
 * (HTML 15.5.5, button layout), and is at the top where it does. Blink
 * moves a button's children down by half the room left, clamped at none
 * (`AlignBlockContent`); set at the top as any block's is, the two lines of
 * a 60px sidebar picker on nextjs.org sat 4px high in it.
 *
 * Asked for when the button is laid out, and again wherever its height is
 * given to it afterwards — a flex or a grid item stretched to its line, or
 * put back to the height it was measured at, and an absolute box between
 * two offsets: the content moves by the difference from where it was last
 * put. A button that is a flex box or a grid has no such box, and its
 * content is where its own alignment puts it.
 */
export function centreButton(box: Box): void {
  // a block container its `align-content` aligns the same way, by that
  const aligned = isButtonBlock(box)
    ? { along: 0.5, unsafe: false }
    : contentAlignment(box);
  if (!aligned) return;
  const content = BUTTON_CONTENT.get(box);
  if (content === undefined) return;
  const room = (box.contentHeight - content.height) * aligned.along;
  const down = aligned.unsafe ? room : Math.max(0, room);
  const by = down - content.down;
  if (by === 0 || !Number.isFinite(by)) return;
  content.down = down;
  contentAligned.any = true;
  // and the static positions kept from its corner with it: a menu under a
  // button's label opens under the label, where the label went
  moveContent(box, by);
}

/** Whether a box has had its content moved down it (`centreButton`): until
 *  one has, no columns look for one. */
const contentAligned = { any: false };

/**
 * The content of the boxes in columns `height` tall that are taller than one
 * put back at their starts: a box the columns break has its content where
 * its flow puts it, as browsers have it, where moved down for its
 * `align-content` it was cut by its columns from there on (CSS Box
 * Alignment 3, 5.1.1 leaves it open; WPT's align-content-block-break-*).
 * Whether any was.
 */
export function unalignBroken(box: Box, height: number): boolean {
  if (!contentAligned.any) return false;
  let any = false;
  for (const child of box.children) {
    if (child.outOfFlow) continue;
    const content = BUTTON_CONTENT.get(child);
    if (content?.down && child.height > height && !isButtonBlock(child)) {
      moveContent(child, -content.down);
      content.down = 0;
      any = true;
    }
    if (unalignBroken(child, height)) any = true;
  }
  return any;
}

/** Move the static positions a block gave the absolutely positioned boxes
 *  in its flow, at any depth of inline box, which are kept from its own
 *  corner and not from its content's (`moveContent`). One from a box
 *  inside it is kept from that box's corner, which moved with the rest. */
function moveStatics(parent: Box, block: Box, dy: number): void {
  for (const child of parent.children) {
    if (child.outOfFlow) {
      if (child.staticPosition?.from === block) child.staticPosition.y += dy;
    } else if (child.kind === 'inline') moveStatics(child, block, dy);
  }
}

/** Move a box and all it holds, its lines and their text with it — but for
 *  the boxes `stays` names, and what they hold: what a scroll container
 *  scrolls is what it is the containing block of (`scroll.ts`). */
export function translate(
  box: Box,
  dx: number,
  dy: number,
  stays?: (box: Box) => boolean,
): void {
  if (!dx && !dy) return;
  boxMoves += 1;
  box.x += dx;
  box.y += dy;
  // a list item's marker is placed in the same coordinates as its lines
  if (box.marker) {
    box.marker.x += dx;
    box.marker.y += dy;
  }
  // where its columns are, for what is cut into them after the flow
  if (dy && columnsSet.any) moveColumns(box, dy);
  // the pieces columns broke it in, which are kept beside it
  if (columned.any) {
    const pieces = COLUMN_PIECES.get(box);
    if (pieces) {
      for (const piece of pieces) {
        piece.x += dx;
        piece.y += dy;
        piece.wholeY += dy;
      }
    }
  }
  if (box.lines) {
    for (const line of box.lines) {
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
  for (const child of box.children) {
    if (!stays?.(child)) translate(child, dx, dy, stays);
  }
}

/** Resolve the margin, border and padding edges against a containing width.
 *  Percentages on *every* one of them are of the containing block's width,
 *  vertical padding included — which surprises everyone once. */
export function resolveEdges(box: Box, containingWidth: number): void {
  const style = box.style;
  box.borderTop =
    style.borderTopStyle === 'none' || style.borderTopStyle === 'hidden'
      ? 0
      : style.borderTopWidth;
  box.borderRight =
    style.borderRightStyle === 'none' || style.borderRightStyle === 'hidden'
      ? 0
      : style.borderRightWidth;
  box.borderBottom =
    style.borderBottomStyle === 'none' || style.borderBottomStyle === 'hidden'
      ? 0
      : style.borderBottomWidth;
  box.borderLeft =
    style.borderLeftStyle === 'none' || style.borderLeftStyle === 'hidden'
      ? 0
      : style.borderLeftWidth;
  // at least zero: a `calc()` may come to less
  box.padTop = Math.max(0, edge(style.paddingTop, containingWidth));
  box.padRight = Math.max(0, edge(style.paddingRight, containingWidth));
  box.padBottom = Math.max(0, edge(style.paddingBottom, containingWidth));
  box.padLeft = Math.max(0, edge(style.paddingLeft, containingWidth));
  box.marginTop = edge(style.marginTop, containingWidth);
  box.marginRight = edge(style.marginRight, containingWidth);
  box.marginBottom = edge(style.marginBottom, containingWidth);
  box.marginLeft = edge(style.marginLeft, containingWidth);
  box.bottomStrut = null;
  // a fieldset's block-start border takes the room its legend's last
  // layout made it (`placeLegend`), which a layout kept from that one keeps
  if (legendsPlaced.any) {
    const place = LEGEND_PLACE.get(box);
    if (place?.flipped) {
      if (place.room > box.borderBottom) box.borderBottom = place.room;
    } else if (place && place.room > box.borderTop) {
      box.borderTop = place.room;
    }
  }
  // a piece of a box a spanner breaks (`layoutRows`): its top edges in its
  // first row of columns and its bottom ones in its last (CSS
  // Fragmentation 3, `box-decoration-break: slice`)
  const cut = columned.any ? CUT_EDGES.get(box) : undefined;
  if (cut) {
    if (cut.top) box.marginTop = box.borderTop = box.padTop = 0;
    if (cut.bottom) box.marginBottom = box.borderBottom = box.padBottom = 0;
  }
  // A table's parts but its caption have no margins, and its rows and row
  // groups no padding either (CSS 2.1 8.3, 8.4): a cell set `margin: 50px`
  // left a gap in its table that no browser draws. The values stay theirs,
  // for a cell to inherit (`padding: inherit`); they only do nothing here.
  if (
    box.kind === 'table-cell' ||
    box.kind === 'table-row' ||
    box.kind === 'table-row-group'
  ) {
    box.marginTop = 0;
    box.marginRight = 0;
    box.marginBottom = 0;
    box.marginLeft = 0;
    if (box.kind !== 'table-cell') {
      box.padTop = 0;
      box.padRight = 0;
      box.padBottom = 0;
      box.padLeft = 0;
    }
  }
  if (box.kind === 'table' || box.kind === 'table-cell') collapseEdges(box);
  if (stretches.any && ownStretch(box)) {
    const inner = box.style.boxSizing !== 'border-box';
    resolveStretch(
      box.style,
      box.marginLeft + box.marginRight + (inner ? box.horizontalExtra : 0),
      box.marginTop + box.marginBottom + (inner ? box.verticalExtra : 0),
    );
  }
  // and the room classic scrollbars take, inside its border (`gutters.ts`)
  if (gutters.bars !== null) takeGutter(box);
}

function edge(len: Len, containingWidth: number): number {
  if (len === AUTO) return 0;
  return resolve(len, containingWidth, 0);
}

/** Whether every in-flow child is inline-level, which is what makes this box
 *  an inline formatting context rather than a block one. */
function establishesInlineContext(box: Box): boolean {
  if (box.kind === 'table' || box.kind === 'flex') return false;
  let sawInline = false;
  for (const child of box.children) {
    if (child.outOfFlow || child.isFloat) continue;
    switch (child.kind) {
      case 'text':
      case 'inline':
      case 'break':
        sawInline = true;
        break;
      default:
        if (isInlineLevel(child)) sawInline = true;
        else return false;
        break;
    }
  }
  return sawInline;
}

export function isInlineLevel(box: Box): boolean {
  const d = box.style.display;
  return (
    d === 'inline' ||
    d === 'inline-block' ||
    d === 'inline-flex' ||
    d === 'inline-table' ||
    // an image told to be a table's part is inline (CSS Display 3, 2.4)
    (box.kind === 'replaced' && d.startsWith('table-'))
  );
}

/** Whether a box establishes a block formatting context — contains its own
 *  floats, and does not collapse margins through its edges. */
export function establishesBFC(box: Box): boolean {
  const style = box.style;
  if (scrolls(style)) return true;
  // but for an `inline list-item`, an inline box (`isItemStyle`)
  if (style.flowRoot && style.display !== 'inline') return true;
  // the root of a flow in another writing mode (CSS Writing Modes 4, 3.1),
  // and its frame, which is what is inside it: a margin of the flow's that
  // reached the frame's edge hung out of it, past the root's padding, and
  // the root came to a margin less than its blocks
  if (framed.any && (FRAMES.has(box) || FRAME_ROOTS.has(box))) return true;
  // and so is one in another vertical mode, which is no orthogonal flow:
  // a `sideways-lr` block in a `vertical-lr` one goes beside a float in it
  // (WPT's slr-alongside-vlr-floats)
  if (
    framed.any &&
    box.parent !== null &&
    box.kind === 'block' &&
    style.writingMode !== box.parent.style.writingMode
  ) {
    return true;
  }
  // layout and paint containment make an independent formatting context,
  // and so does being a size container (CSS Conditional 5, 3.1), where
  // its containment applies
  if (contained(box, CONTAIN_LAYOUT | CONTAIN_PAINT)) return true;
  if (
    style.containerType !== 'normal' &&
    containmentApplies(box, CONTAIN_WIDTH)
  ) {
    return true;
  }
  // `continue: collapse` makes a block container a formatting context of
  // its own (CSS Overflow 4, 5.3)
  if (style.lineClamp !== null) return true;
  if (style.float !== 'none') return true;
  if (style.position === 'absolute' || style.position === 'fixed') return true;
  // a multicol container (CSS Multi-column 1, 2), and a box that spans
  // one's columns (6)
  if (style.columns && box.kind === 'block') return true;
  if (style.columnSpan && isSpanner(box)) return true;
  if (
    style.display === 'inline-block' ||
    style.display === 'flex' ||
    style.display === 'inline-flex'
  ) {
    return true;
  }
  if (
    box.kind === 'table-cell' ||
    box.kind === 'table-caption' ||
    box.kind === 'table'
  ) {
    return true;
  }
  // a flex item, and a grid's: each an independent formatting context, which
  // the margins of what it holds stay inside (CSS Flexbox 1, 4; CSS Grid 1,
  // 6.1)
  if (box.parent?.kind === 'flex' && !box.outOfFlow) return true;
  // The root element establishes the document's formatting context. Here it
  // is a box below the synthetic initial containing block, so it is named:
  // without it, <html>'s own margin collapsed with <body>'s first block's.
  if (box.el && isRootElement(box.el)) return true;
  // a button's content is in a formatting context of its own, the
  // anonymous button content box's (HTML 15.5.5), whatever its `display`
  if (isButtonBlock(box)) return true;
  // and a fieldset is one, and so is its rendered legend (HTML 15.3.13)
  if (isFieldset(box)) return true;
  if (legendsPlaced.any && RENDERED_LEGENDS.has(box)) return true;
  // and so is a block container's that `align-content` aligns (CSS Box
  // Alignment 3, 5.1)
  if (contentAlignment(box)) return true;
  // and the initial containing block, the root box — but not where it
  // stands in for a fragment's body, which is a block in the `<html>`
  // implied around it (`layoutDocument`)
  return box.parent === null && !STANDS_FOR_BODY.has(box);
}

/** Each box of a tree by where its layout ends, in a walk of it: what is
 *  in a box ends before it, and a box before another in the tree ends
 *  before it where neither holds the other. */
function finishOrder(root: Box): Map<Box, number> {
  const order = new Map<Box, number>();
  const stack: [Box, number][] = [[root, 0]];
  while (stack.length) {
    const top = stack[stack.length - 1];
    const [box, next] = top;
    if (next < box.children.length) {
      top[1] = next + 1;
      stack.push([box.children[next], 0]);
    } else {
      order.set(box, order.size);
      stack.pop();
    }
  }
  return order;
}

/** Sort the positioned boxes from `from` to `to` by where the layouts of
 *  their containing blocks end (`finishOrder`), keeping the order they
 *  were found in for one containing block. */
function inFinishOrder(
  list: { box: Box; containing: Box }[],
  from: number,
  finish: Map<Box, number>,
  to = list.length,
): void {
  if (to - from < 2) return;
  const part = list.slice(from, to);
  part.sort(
    (a, b) =>
      (finish.get(a.containing) ?? finish.size) -
      (finish.get(b.containing) ?? finish.size),
  );
  for (let i = 0; i < part.length; i += 1) list[from + i] = part[i];
}

/** The root boxes that stand in for a fragment's `<body>` (`BoxTree.impliedHtml`):
 *  blocks in the formatting context of the `<html>` around them, which has no
 *  box, rather than its root. Marked as each is laid out. */
const STANDS_FOR_BODY = new WeakSet<Box>();

/** What a box's `position: relative` offset moves it by, applied after
 *  layout so it does not affect anything else's position — which is the
 *  whole of what makes it *relative* — and its translation with it, and
 *  where `position: sticky` puts one at rest (`stickyOffset`). Given
 *  `moved`, only down the boxes in it (`Blockers.moved`). */
export function applyRelativeOffsets(
  box: Box,
  viewportWidth: number,
  viewportHeight: number,
  fonts: FontsLike | null,
  moved?: ReadonlySet<Box>,
): void {
  for (const child of box.children) {
    if (moved && !moved.has(child)) continue;
    applyRelativeOffsets(child, viewportWidth, viewportHeight, fonts, moved);
  }
  // a text or a break carries its element's style, and moves with it
  if (box.kind === 'text' || box.kind === 'break') return;
  const style = box.style;
  if (transformed(style) && box.kind !== 'inline') {
    // a motion path places the box from where layout put it, which is
    // all of its transforms' to move it from (`css/motion.ts`)
    if (style.motion) placeOnPath(box, viewportWidth, viewportHeight);
    else setOffsetMatrix(box, null);
    // a transform moves the box it is on, and an inline box is none —
    // and what it holds but for what is in the top layer, which nothing
    // around it moves
    const [dx, dy] = translationOf(box);
    if (dx || dy) {
      translate(box, dx, dy, inTopLayer);
      movedOffLine(box);
    }
  }
  if (style.position !== 'relative' && style.position !== 'sticky') return;
  const sticky = style.position === 'sticky';
  if (box.kind === 'inline') {
    // a sticky box's first piece places them all, and has moved this one
    if (sticky && box.cut & 1) return;
    // the lines under it are where no offset of it has them
    INLINE_OFFSETS.delete(box);
    if (sticky) setStickyRect(box, fonts);
  }
  const [dx, dy] = sticky
    ? stickyOffset(box, viewportWidth, viewportHeight)
    : relativeOffset(box);
  if (sticky) noteStuck(box, dx, dy);
  if (!(dx || dy)) return;
  if (sticky) {
    moveSticky(box, dx, dy);
    return;
  }
  offsetBox(box, dx, dy, false);
  if (box.kind !== 'inline') {
    movedOffLine(box);
    return;
  }
  offsetInline(box, dx, dy);
  // the blocks it was broken around move with it (9.2.1.1)
  const blocks = box.cut ? CUT_BLOCKS.get(box) : undefined;
  if (blocks) for (const block of blocks) offsetBox(block, dx, dy, false);
}

/** Note how far stickiness moved a box from where the flow has it, and an
 *  inline box broken around blocks all its pieces. */
function noteStuck(box: Box, dx: number, dy: number): void {
  const at: [number, number] = [dx, dy];
  STUCK.set(box, at);
  if (box.cut) {
    for (const piece of CUT_PIECES.get(box) ?? []) STUCK.set(piece, at);
  }
}

/** Move a sticky box and all that goes with it: a box and what it holds, or
 *  an inline box's text on its lines, and what it was broken around, its
 *  pieces and its blocks alike, as one (9.2.1.1). */
function moveSticky(box: Box, dx: number, dy: number): void {
  offsetBox(box, dx, dy, true);
  followSticky(box, dx, dy);
  if (box.kind !== 'inline') {
    movedOffLine(box);
    return;
  }
  offsetInline(box, dx, dy);
  if (!box.cut) return;
  for (const piece of CUT_PIECES.get(box) ?? []) {
    offsetBox(piece, dx, dy, true);
    offsetInline(piece, dx, dy);
  }
  for (const block of CUT_BLOCKS.get(box) ?? []) {
    offsetBox(block, dx, dy, true);
  }
}

/** Whether a box is in the top layer, which no box around it moves. */
const inTopLayer = (box: Box): boolean => box.topLayer;

/**
 * Move what a relative or a sticky offset moves: a box and all it holds,
 * but for a box fixed to something outside it — the viewport, or a
 * transformed box it is in — which is positioned against that and not
 * against what holds it. A relative offset moves such a box only along an
 * axis it has no inset on, where it is at its static position, and a
 * sticky one along neither, as Chrome has both. Moved with the header it
 * is in as the header stuck, and to the viewport as well, docs.github.com's
 * search dialog went down the window as the page went up. Only a fixed box
 * is asked about: an absolute box in a relative or a sticky one is
 * positioned against it, and in a block that broke an inline box in pieces
 * (`CUT_BLOCKS`) stands outside the box in the tree but not in the flow.
 * And a box in the top layer, which is at no place in the flow of what
 * holds it, and is moved by no offset of its (CSS Position 4, 3.1).
 */
/**
 * The relative offsets between a box out of the flow in columns and its
 * containing block, from the box its static position is from up, which
 * its static position is moved by before the columns cut it
 * (`layoutPositioned`): Blink places it in the strip where the offsets put
 * it, and only the containing block's own offset, and those around that,
 * after the cut. Each box that offset it is noted, which then moves it no
 * more (`offsetBox`). Null where none does.
 */
function foldOffsets(
  box: Box,
  from: Box,
  containing: Box,
): [number, number] | null {
  FOLDED.delete(box);
  let dx = 0;
  let dy = 0;
  let by: Set<Box> | null = null;
  for (let at: Box | null = from; at !== containing; at = at.parent) {
    if (!at) return null;
    if (at.style.position !== 'relative' || at.kind === 'inline') continue;
    const [x, y] = relativeOffset(at);
    if (!x && !y) continue;
    dx += x;
    dy += y;
    (by ??= new Set()).add(at);
  }
  if (!by) return null;
  FOLDED.set(box, by);
  return [dx, dy];
}

/** The relative boxes a box out of the flow in columns took the offsets
 *  of into its static position before it was cut (`foldOffsets`), which
 *  move it no more. */
const FOLDED = new WeakMap<Box, Set<Box>>();

function offsetBox(box: Box, dx: number, dy: number, sticky: boolean): void {
  const fixed: Box[] = [];
  translate(box, dx, dy, (child) => {
    if (child.topLayer) return true;
    if (child.style.position !== 'fixed') return false;
    if (!positionedOutside(child, box)) return false;
    fixed.push(child);
    return true;
  });
  if (sticky) return;
  for (const child of fixed) {
    // where its static position took this offset in already, before the
    // columns cut it
    if (FOLDED.get(child)?.has(box)) continue;
    const style = child.style;
    const sx = style.left === AUTO && style.right === AUTO ? dx : 0;
    const sy = style.top === AUTO && style.bottom === AUTO ? dy : 0;
    if (sx || sy) offsetBox(child, sx, sy, false);
  }
}

// what makes a box a containing block and a layer, as a positioned box is,
// is asked here by the layouts beside this one
export { transformed };

/** How far a box's transform moves it — `translate`, and the translation
 *  its `transform` comes to with its turns and scales: a percentage is of
 *  its reference box (`transformFrame`; CSS Transforms 1, 7). The rest of
 *  the transform is paint's (`placedMatrix`). */
export function translationOf(box: Box, style = box.style): [number, number] {
  if (!transformed(style)) return [0, 0];
  const f = transformFrame(box);
  const m = matrixOf(style, f.w, f.h, offsetMatrixOf(box));
  return [m[4], m[5]];
}

/**
 * The reference box of a box's transform, from its border box's corner (CSS
 * Transforms 1, 4, `transform-box`): its content box for `content-box`, and
 * for `fill-box`, which is `content-box` for a box with a CSS layout box;
 * its border box for the rest, `stroke-box` and `view-box` being
 * `border-box` there. What a transform's percentages, `transform-origin`
 * among them, are of. `w` and `h` are the border box's, a fragment's where
 * columns cut the box.
 */
export function transformFrame(
  box: Box,
  w = box.width,
  h = box.height,
): { x: number; y: number; w: number; h: number } {
  const which = box.style.passive['transform-box'];
  if (which !== 'content-box' && which !== 'fill-box') {
    return { x: 0, y: 0, w, h };
  }
  const x = box.borderLeft + box.padLeft;
  const y = box.borderTop + box.padTop;
  return {
    x,
    y,
    w: Math.max(0, w - x - box.borderRight - box.padRight),
    h: Math.max(0, h - y - box.borderBottom - box.padBottom),
  };
}

/**
 * Work out a box's offset transform (`offsetMatrix`) where layout has put
 * it, its relative offset with it, and keep it by the box: its paths are
 * laid down in its containing block's reference box, the initial
 * containing block's for one with no box (CSS Motion Path 1, 2.1), moved
 * into the box's own coordinates.
 */
/** Device pixels per CSS pixel, of the layout that is placing boxes on
 *  their paths, which a `url()`'s user units are. */
let motionScale = 1;

function placeOnPath(
  box: Box,
  viewportWidth: number,
  viewportHeight: number,
): void {
  const style = box.style;
  const motion = style.motion!;
  let bx = box.x;
  let by = box.y;
  if (style.position === 'relative') {
    const [dx, dy] = relativeOffset(box);
    bx += dx;
    by += dy;
  }
  const outOfFlow = style.position === 'absolute' || style.position === 'fixed';
  let cb: Box | null = null;
  if (outOfFlow) cb = containingBlockFor(box);
  else {
    for (let at = box.parent; at; at = at.parent) {
      if (at.kind !== 'inline' && at.kind !== 'text') {
        cb = at;
        break;
      }
    }
  }
  let ref: { x: number; y: number; w: number; h: number };
  // `containingBlockFor` answers the root's box for the initial containing
  // block, which is the viewport's size at the document's corner
  if (
    !cb ||
    (outOfFlow &&
      !cb.parent &&
      !containsOutOfFlow(cb, style.position === 'fixed'))
  ) {
    ref = { x: 0, y: 0, w: viewportWidth, h: viewportHeight };
  } else {
    ref = { x: cb.x, y: cb.y, w: cb.width, h: cb.height };
    const inset = (t: number, r: number, b: number, l: number) => {
      ref = { x: ref.x + l, y: ref.y + t, w: ref.w - l - r, h: ref.h - t - b };
    };
    if (motion.box === 'padding-box' || motion.box === 'content-box') {
      inset(cb.borderTop, cb.borderRight, cb.borderBottom, cb.borderLeft);
    }
    if (motion.box === 'content-box') {
      inset(cb.padTop, cb.padRight, cb.padBottom, cb.padLeft);
    }
    if (motion.box === 'margin-box') {
      inset(-cb.marginTop, -cb.marginRight, -cb.marginBottom, -cb.marginLeft);
    }
  }
  const cbStyle = cb?.style;
  const refRect = { x: ref.x - bx, y: ref.y - by, w: ref.w, h: ref.h };
  setOffsetMatrix(
    box,
    offsetMatrix(motion, {
      width: box.width,
      height: box.height,
      origin: [
        resolve(style.transformOrigin[0], box.width, 0),
        resolve(style.transformOrigin[1], box.height, 0),
      ],
      ref: refRect,
      radii: cbStyle?.borderRadius ?? [0, 0, 0, 0],
      radiiY: cbStyle?.borderRadiusY ?? null,
      ...(cbStyle && cbStyle.cornerShape !== ROUND_CORNERS
        ? { shape: cbStyle.cornerShape }
        : null),
      scale: motionScale,
      url: (id) => {
        const el = box.el && elementById(box.el, id);
        return el ? svgShapeSubpaths(el, refRect, motionScale) : null;
      },
    }),
  );
}

/**
 * The matrix a box is painted through, in the document's coordinates: what
 * its transform does besides move it — a turn, a scale, a skew — about its
 * `transform-origin`, where layout has put it (`applyRelativeOffsets`). Null
 * for a box that only moves across and down, which is every box but a
 * few, and for an inline box, which no transform applies to (CSS
 * Transforms 1, 2: a transformable element is no inline box). A transform
 * out of the plane — a move toward the viewer among it — comes to what the
 * box's plane does through it, seen in its containing block's
 * `perspective` (`projectedMatrix`).
 */
export function placedMatrix(box: Box): Placed | null {
  const style = box.style;
  if (threeDParent(box)) {
    const within = placedIn3d(box);
    if (within !== undefined) return within;
  }
  if (!drawnThrough(style)) return null;
  if (box.kind === 'inline' || box.kind === 'text' || box.kind === 'break') {
    return null;
  }
  const solid = outOfPlane(style);
  const linear = solid ? null : linearOf(style, offsetMatrixOf(box));
  if (!solid && !linear) return null;
  const origin = style.transformOrigin;
  const f = transformFrame(box);
  const ox = box.x + f.x + resolve(origin[0], f.w, 0);
  const oy = box.y + f.y + resolve(origin[1], f.h, 0);
  return linear ? about(linear, ox, oy) : projectedMatrix(box, ox, oy);
}

/**
 * `placedMatrix` for one fragment of a box columns broke: about the
 * `transform-origin` resolved against that fragment's border box, as each
 * fragment is transformed on its own (CSS Fragmentation 3, 4.1; CSS
 * Transforms 1, 3: the transform of a fragmented box applies to each of its
 * fragments). Null where the box has no matrix in the plane, which is drawn
 * whole as it was.
 */
export function fragmentMatrix(
  box: Box,
  piece: { x: number; y: number; width: number; height: number },
): Matrix | null {
  const style = box.style;
  if (!drawnThrough(style) || outOfPlane(style)) return null;
  const linear = linearOf(style, offsetMatrixOf(box));
  if (!linear) return null;
  const origin = style.transformOrigin;
  const f = transformFrame(box, piece.width, piece.height);
  return about(
    linear,
    piece.x + f.x + resolve(origin[0], f.w, 0),
    piece.y + f.y + resolve(origin[1], f.h, 0),
  );
}

/** A matrix that flattens the plane to nothing, which draws nothing and is
 *  under no point. */
const NOWHERE: Placed = [0, 0, 0, 0, 0, 0];

/**
 * `placedMatrix` for a transform out of the plane (CSS Transforms 2, 6): its
 * 4×4 less the translation layout moved the box by, about the origin where
 * layout put it — the depth of `transform-origin` with it — and in the
 * perspective of the box it is laid out in where that has one
 * (`perspectiveFor`), from that box's `perspective-origin`. What the box's
 * plane comes to through that is a projection, which is a matrix of the
 * plane where all of it is as far from the viewer as any of it — no
 * perspective, or none it is turned in — and draws the side that goes away
 * smaller where it is not. A box wholly behind the viewer is nowhere, and
 * so is one turned to face away from it under `backface-visibility:
 * hidden` — by its own transform and the perspective, since what a box
 * holds is flattened into its plane (`transform-style: flat`) — and one whose
 * transform has no inverse, flat in depth though its plane is whole
 * (`scale3d(2, 2, 0)`; CSS Transforms 1, 2).
 */
function projectedMatrix(box: Box, ox: number, oy: number): Placed | null {
  const local = localMatrix4(box, ox, oy);
  if (!local) return NOWHERE;
  const seen = perspectiveAround(box);
  return placedThrough(box, seen ? multiply4(seen, local) : local);
}

/** A box's transform as a 4×4 in the document's coordinates, about its
 *  origin where layout put it, less the translation layout moved it by
 *  (`projectedMatrix`); null where it has no inverse, which draws nothing. */
function localMatrix4(box: Box, ox: number, oy: number): Mat4 | null {
  const style = box.style;
  const f = transformFrame(box);
  // a transform of the plane has no 4×4 of its own, and is lifted into one
  const m =
    matrix4Of(style, f.w, f.h, offsetMatrixOf(box)) ??
    lift(matrixOf(style, f.w, f.h, offsetMatrixOf(box)));
  if (Math.abs(determinant4(m)) < 1e-20) return null;
  const [tx, ty] = translation4(m);
  const oz = style.transformOriginZ;
  return multiply4(
    translate4(ox, oy, oz),
    multiply4(multiply4(translate4(-tx, -ty, 0), m), translate4(-ox, -oy, -oz)),
  );
}

/** What a box's plane comes to through `placed`, a 4×4 in the document's
 *  coordinates that it is seen through, as `placedMatrix` answers it. */
function placedThrough(box: Box, placed: Mat4, backface = true): Placed | null {
  const style = box.style;
  if (backface && style.backfaceVisibility === 'hidden' && facesAway(placed)) {
    // what a box that preserves 3D holds is in its context, each with a
    // back of its own: only the box's own painting is turned away, as
    // Chrome has it (WPT's css-transforms
    // composited-under-rotateY-180deg-preserve-3d)
    if (!preserves3d(box)) return NOWHERE;
    BACK_SHOWN.add(box);
  } else if (backface) BACK_SHOWN.delete(box);
  const p = projectionOf(placed);
  // the furthest any corner of the box is: none in front of the viewer, and
  // nothing of it is seen
  let most = -Infinity;
  for (const [x, y] of [
    [box.x, box.y],
    [box.x + box.width, box.y],
    [box.x, box.y + box.height],
    [box.x + box.width, box.y + box.height],
  ]) {
    most = Math.max(most, p[6] * x + p[7] * y + p[8]);
  }
  if (!(most > 0)) return NOWHERE;
  if (!projectionIsAffine(p)) {
    return p.map((v) => v / most) as unknown as Projection;
  }
  const a = affineOf(p);
  const near = (u: number, v: number) => Math.abs(u - v) < 1e-9;
  return near(a[0], 1) &&
    near(a[1], 0) &&
    near(a[2], 0) &&
    near(a[3], 1) &&
    near(a[4], 0) &&
    near(a[5], 0)
    ? null
    : a;
}

// --- 3D rendering contexts (CSS Transforms 2, 4 and 5) -----------------------

/**
 * Whether a box's `transform-style: preserve-3d` holds as used, which makes
 * what it holds share its 3D rendering context rather than be flattened
 * into its plane (CSS Transforms 2, 4): not where a grouping property needs
 * it drawn as a group — an opacity, a filter, a clip, a mask, an isolation,
 * a blend mode, an overflow that clips, a view transition's name, which
 * captures it as one image (CSS View Transitions 1, 3.5), and a live
 * transition's capture of it as its new state, whatever its name has come
 * to since (`capturedAsNew`), but on the root element, which the user agent
 * names — which flattens it, and not on an
 * inline box, which no transform applies to.
 */
export function preserves3d(box: Box): boolean {
  const style = box.style;
  if (style.passive['transform-style'] !== 'preserve-3d') return false;
  if (box.kind === 'inline' || box.kind === 'text' || box.kind === 'break') {
    return false;
  }
  return !(
    ((style.viewTransitionName !== 'none' || capturedAsNew(box.el)) &&
      !(box.el && isRootElement(box.el))) ||
    style.opacity < 1 ||
    style.filter !== null ||
    style.backdropFilter !== null ||
    style.clipPath !== null ||
    style.clip !== null ||
    masked(style) ||
    style.isolation === 'isolate' ||
    style.mixBlendMode !== 'normal' ||
    (style.overflowX !== 'visible' && style.overflowX !== 'clip') ||
    (style.overflowY !== 'visible' && style.overflowY !== 'clip')
  );
}

/**
 * The box a box shares a 3D rendering context through: its parent in the
 * flat tree where that preserves 3D (`preserves3d`), and the box is one
 * that context sorts on its own — one drawn through a transform, one
 * that preserves 3D itself and hands the context on, or one that hides its
 * back, which its accumulated transform may turn away (CSS Transforms 2, 7). Null for the rest,
 * which are drawn in their parent's plane. What the context's root paints
 * apart from where it stands and sorts by depth (`threeDItems` in
 * `paint.ts`).
 */
export function threeDParent(box: Box): Box | null {
  if (box.topLayer) return null;
  if (box.kind === 'inline' || box.kind === 'text' || box.kind === 'break') {
    return null;
  }
  const style = box.style;
  if (
    !drawnThrough(style) &&
    style.passive['transform-style'] !== 'preserve-3d' &&
    style.backfaceVisibility !== 'hidden'
  ) {
    return null;
  }
  const parent = parentBox(box);
  return parent && preserves3d(parent) ? parent : null;
}

/** Whether a box is the root of a 3D rendering context: one that preserves
 *  3D and is in no other's. */
export function threeDRoot(box: Box): boolean {
  return preserves3d(box) && !threeDParent(box);
}

/**
 * A box's transform accumulated through its 3D rendering context (CSS
 * Transforms 2, 5, "accumulated 3D transformation matrix"), a 4×4 in the
 * document's coordinates as the root's parent draws them, without the
 * perspective the root is seen in: each box's own about its origin, and
 * between each and the box it is in, that box's `perspective`.
 */
export function accumulated4(box: Box): Mat4 {
  const own = ownMatrix4(box);
  const parent = threeDParent(box);
  if (!parent) return own;
  const above = accumulated4(parent);
  const pers = parent.style.perspective !== null ? perspectiveOf(parent) : null;
  return multiply4(pers ? multiply4(above, pers) : above, own);
}

/** A box's own transform about its origin (`localMatrix4`), the identity
 *  where it has none, and one that flattens everything where it has no
 *  inverse. */
function ownMatrix4(box: Box): Mat4 {
  if (!drawnThrough(box.style)) return IDENTITY_4;
  const origin = box.style.transformOrigin;
  const f = transformFrame(box);
  const ox = box.x + f.x + resolve(origin[0], f.w, 0);
  const oy = box.y + f.y + resolve(origin[1], f.h, 0);
  return localMatrix4(box, ox, oy) ?? FLAT_4;
}

const IDENTITY_4: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const FLAT_4: Mat4 = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1];

/** A box's `perspective` about its `perspective-origin`, as a 4×4. */
function perspectiveOf(holder: Box): Mat4 {
  const at = holder.style.perspectiveOrigin;
  const px = holder.x + resolve(at[0], holder.width, 0);
  const py = holder.y + resolve(at[1], holder.height, 0);
  return multiply4(
    multiply4(translate4(px, py, 0), perspective4(holder.style.perspective!)),
    translate4(-px, -py, 0),
  );
}

/** The root of the 3D rendering context a box is in, sorted by. */
export function threeDRootOf(box: Box): Box {
  let at = box;
  for (let up = threeDParent(at); up; up = threeDParent(at)) at = up;
  return at;
}

/**
 * The matrix a box of a 3D rendering context is painted through as its
 * root's parent draws: its accumulated transform, seen in the perspective
 * the root is seen in (`placedThrough`). What the root's sorted pass draws
 * it with, rather than through the box it is in.
 */
export function placed3d(box: Box, backface = true): Placed | null {
  const root = threeDRootOf(box);
  const seen = perspectiveAround(root);
  const acc = accumulated4(box);
  if (Math.abs(determinant4(acc)) < 1e-20 && acc !== IDENTITY_4) {
    return NOWHERE;
  }
  return placedThrough(box, seen ? multiply4(seen, acc) : acc, backface);
}

/** A box's accumulated transform seen in the perspective its context's root
 *  is seen in, before anything is flattened: where each point of it is
 *  drawn, and how near the viewer. */
export function drawn4(box: Box): Mat4 {
  const seen = perspectiveAround(threeDRootOf(box));
  const acc = accumulated4(box);
  return seen ? multiply4(seen, acc) : acc;
}

/** The boxes that preserve 3D and were last placed showing the back they
 *  hide (`placedThrough`): what they hold is drawn, and nothing of their
 *  own (`ownBackShown`). */
const BACK_SHOWN = new WeakSet<Box>();

/** Whether a box that preserves 3D shows the back it hides as it was last
 *  placed, which paint draws nothing of its own for. */
export function ownBackShown(box: Box): boolean {
  return BACK_SHOWN.has(box);
}

/** Whether a box a 3D rendering context sorts shows the back its
 *  `backface-visibility` hides, through its accumulated transform as its
 *  root is seen: nothing of it is drawn (`placedThrough`), nor under a
 *  pointer. */
export function backHidden(box: Box): boolean {
  if (box.style.backfaceVisibility !== 'hidden' || !threeDParent(box)) {
    return false;
  }
  const seen = perspectiveAround(threeDRootOf(box));
  const acc = accumulated4(box);
  return facesAway(seen ? multiply4(seen, acc) : acc);
}

/** How far a box of a 3D rendering context is toward the viewer, at its
 *  centre, through its accumulated transform: what the context's root sorts
 *  what it holds by, the furthest painted first. */
export function depth3d(box: Box): number {
  const m = accumulated4(box);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const z = m[2] * x + m[6] * y + m[14];
  const w = m[3] * x + m[7] * y + m[15];
  return w ? z / w : z;
}

/** A 3×3 projection, or a matrix of the plane, as the 3×3 it is. */
function asProjection(m: Placed): Projection {
  return m.length === 9
    ? (m as Projection)
    : [m[0], m[2], m[4], m[1], m[3], m[5], 0, 0, 1];
}

/**
 * `placedMatrix` for a box a 3D rendering context sorts (`threeDParent`):
 * what takes it from its own plane into the plane of the box it is in,
 * through where both are drawn — the inverse of where the parent is drawn
 * after where the box is (`placed3d`) — so that what walks up through the
 * boxes it is in, its bounds and a hit test, finds it where the context
 * draws it. Where the parent is drawn edge on and has no inverse, its own
 * flattened transform.
 */
function placedIn3d(box: Box): Placed | null | undefined {
  const parent = threeDParent(box)!;
  // with backs that are hidden, whose hiding is the paint's (`paint3d`)
  const mine = placed3d(box, false);
  const theirs = placed3d(parent, false);
  const a = asProjection(mine ?? [1, 0, 0, 1, 0, 0]);
  const b = asProjection(theirs ?? [1, 0, 0, 1, 0, 0]);
  const back = invert3(b);
  if (!back) return undefined;
  const r = multiply3(back, a);
  if (Math.abs(r[6]) < 1e-12 && Math.abs(r[7]) < 1e-12 && r[8] !== 0) {
    const w = r[8];
    const out: Matrix = [
      r[0] / w,
      r[3] / w,
      r[1] / w,
      r[4] / w,
      r[2] / w,
      r[5] / w,
    ];
    const near = (u: number, v: number) => Math.abs(u - v) < 1e-9;
    return near(out[0], 1) &&
      near(out[1], 0) &&
      near(out[2], 0) &&
      near(out[3], 1) &&
      near(out[4], 0) &&
      near(out[5], 0)
      ? null
      : out;
  }
  return r;
}

function multiply3(a: Projection, b: Projection): Projection {
  const out = new Array<number>(9);
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < 3; c += 1) {
      out[r * 3 + c] =
        a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
    }
  }
  return out as unknown as Projection;
}

function invert3(m: Projection): Projection | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!(Math.abs(det) > 1e-12)) return null;
  return [
    A / det,
    -(b * i - c * h) / det,
    (b * f - c * e) / det,
    B / det,
    (a * i - c * g) / det,
    -(a * f - c * d) / det,
    C / det,
    -(a * h - b * g) / det,
    (a * e - b * d) / det,
  ] as unknown as Projection;
}

/**
 * The perspective a box's transform is seen in (`perspectiveFor`), as a
 * 4×4 in the document's coordinates: that box's `perspective`, from its
 * `perspective-origin` where layout put it. Null where there is none. What
 * the document draws a box out of the plane through (`projectedMatrix`),
 * and what a layer that carries one is turned through
 * (`src/html/sprites.ts`).
 */
export function perspectiveAround(box: Box): Mat4 | null {
  const holder = perspectiveFor(box);
  if (!holder) return null;
  const at = holder.style.perspectiveOrigin;
  const px = holder.x + resolve(at[0], holder.width, 0);
  const py = holder.y + resolve(at[1], holder.height, 0);
  return multiply4(
    multiply4(translate4(px, py, 0), perspective4(holder.style.perspective!)),
    translate4(-px, -py, 0),
  );
}

/**
 * The box whose `perspective` a box's transform is seen in: the one of the
 * element it is a child of (CSS Transforms 2, 6), in the flat tree, with
 * what is `display: contents` between them passed over and wherever the box
 * is positioned — as every browser has it, a grandchild seen flat in the
 * plane of what is between, but for what is between with a `transform-style`
 * of `preserve-3d` as used (`preserves3d`), which hands on the perspective
 * it is in: a grouping property flattens it, and what it holds is then seen
 * in its plane, where it has no perspective of its own. Not one with a
 * transform of its own, which is drawn flat here. No inline box's, which is
 * not transformable and has no rectangle to be seen from. Null where there
 * is none.
 */
function perspectiveFor(box: Box): Box | null {
  for (let at = parentBox(box); at; at = parentBox(at)) {
    const style = at.style;
    if (at.kind === 'inline') return null;
    if (style.perspective !== null) return at;
    if (
      style.transform !== null ||
      style.translate !== null ||
      style.rotate !== null ||
      style.scale !== null ||
      !preserves3d(at)
    ) {
      return null;
    }
  }
  return null;
}

/** The box of the element a box is a child of in the flat tree, with what
 *  is `display: contents` passed over: past the anonymous boxes around it,
 *  and the inline box around a block it was broken around. Null in the top
 *  layer, where nothing around a box is its parent, and in the frame of a
 *  writing mode, whose coordinates its root's are not. */
function parentBox(box: Box): Box | null {
  if (box.topLayer) return null;
  for (let at = box; ;) {
    const up = BROKEN_BY.get(at) ?? at.parent;
    if (!up || up.el || up.pseudo) return up;
    if (up.style.transform !== null) return null;
    at = up;
  }
}

/**
 * Move a laid-out box, and everything in it, by how far its translation
 * changed when its style went from `was` to the one it has — what
 * `applyRelativeOffsets` moves it by now, less what it moved it by then.
 * For a style changed in place, where nothing else moves (a `transform` is
 * what makes that true). Not for an inline box, whose text is what moves.
 */
export function retranslate(box: Box, was: ComputedStyle): void {
  const [x0, y0] = translationOf(box, was);
  const [x1, y1] = translationOf(box);
  if (x1 === x0 && y1 === y0) return;
  translate(box, x1 - x0, y1 - y0);
  movedOffLine(box);
}

/** How far `position: relative` moves a box. */
/**
 * The width a box's content is laid out in: its content box's, or, where
 * columns broke it, one piece's. A broken box's rect is the one around all
 * its pieces, side by side across the columns, and a percentage of what it
 * holds is of the column it was laid out a column wide in.
 */
function layoutContentWidth(box: Box): number {
  const piece = columned.any ? COLUMN_PIECES.get(box)?.[0] : undefined;
  if (!piece) return box.contentWidth;
  return Math.max(
    0,
    piece.width - box.borderLeft - box.borderRight - box.padLeft - box.padRight,
  );
}

export function relativeOffset(box: Box): [number, number] {
  // an inset it inherited from a box an anchor placed is what that came to
  const style = PLACED_STYLE.get(box) ?? box.style;
  const parentWidth = relativeWidthBase(box);
  const left = resolveOrNull(style.left, parentWidth);
  const right = resolveOrNull(style.right, parentWidth);
  // a percentage down is of a height the containing block sets, as a
  // percentage height is, and `auto` where its content decides it
  const down = relativeHeightBase(box);
  const top = resolveOrNull(style.top, down);
  const bottom = resolveOrNull(style.bottom, down);
  // both set is over-constrained, and the containing block's direction
  // says which wins: `left` left to right, `right` right to left (9.4.3)
  const rtl = box.parent?.style.direction === 'rtl';
  const dx = right !== null && (left === null || rtl) ? -right : (left ?? 0);
  // and down a frame put back across (`reflectFrame`), a `vertical-lr`
  // flow's, the page's `left`, which starts its block axis, is the frame's
  // bottom: there it is the bottom that wins (CSS Position 3, 3.4: WPT's
  // css-writing-modes/overconstrained-rel-pos-ltr-left-right-vlr-005)
  const fromBottom =
    bottom !== null && (top === null || (framed.any && putBackAcross(box)));
  const dy = fromBottom ? -bottom : (top ?? 0);
  return [dx, dy];
}

/**
 * What a relative box's percentages across are of: its containing block's
 * width, which a grid item's is its grid area's (CSS Grid 1, 6.2), and for
 * any other box the content box of the box it is in. Taken of the grid's,
 * `left: 5%` on an item of a 200px column of a 600px grid moved it 30px,
 * where it moves 10.
 */
export function relativeWidthBase(box: Box): number {
  let parent = box.parent;
  // an inline box is no containing block of what is in it (CSS 2.1 10.1)
  while (parent?.kind === 'inline') parent = parent.parent;
  if (!parent) return 0;
  if (parent.style.grid || parent.style.gridLanes) {
    const area = GRID_AREA_WIDTH.get(box);
    if (area !== undefined) return area;
  }
  return layoutContentWidth(parent);
}

/**
 * What a relative box's percentages down are of: the height its containing
 * block sets. A table row's is its row group's own height, which a group
 * taller for its rows does not change, as Chromium and Gecko have it (WPT's
 * position-relative-011): a layout gives a row no height to take
 * percentages of, where a row group has its table's.
 */
function relativeHeightBase(box: Box): number {
  const group = box.kind === 'table-row' ? box.parent : null;
  if (group?.kind === 'table-row-group') {
    return resolveOrNull(group.style.height, group.percentHeightBase) ?? NaN;
  }
  // and a cell's is the row's own, whatever its cells made of it (WPT's
  // position-relative-013)
  const row = box.kind === 'table-cell' ? box.parent : null;
  if (row?.kind === 'table-row') {
    return resolveOrNull(row.style.height, row.percentHeightBase) ?? NaN;
  }
  return box.percentHeightBase;
}

/** An inset as `getComputedStyle` answers it: a length in device pixels,
 *  `auto`, or null where the computed value is the answer. */
export type ResolvedInset = number | 'auto' | null;

/**
 * The insets `getComputedStyle` answers for a positioned box: the used
 * values (CSSOM 9, "resolved value"), top, right, bottom and left. A
 * relative box's are its offsets, each side its own where it is set and
 * the negation of the side opposite where it is `auto`; a sticky box's
 * keep `auto`, and a percentage resolves. An absolute or a fixed box's are
 * where layout put its margin box in its containing block's padding box —
 * an `anchor()`, a `position-area` and a fallback included — but on an
 * axis both of whose insets are lengths, which may be over-constrained and
 * are then their computed values, a percentage resolved. Null for a box
 * that is not positioned, or that no layout has placed.
 */
export function resolvedInsets(
  box: Box,
  viewportWidth: number,
  viewportHeight: number,
): ResolvedInset[] | null {
  const style = box.style;
  const { position } = style;
  if (position === 'static') return null;
  const sides = [style.top, style.right, style.bottom, style.left];
  if (position === 'relative' || position === 'sticky') {
    // an inset it inherited from a box an anchor placed is what that came to
    const lent = PLACED_STYLE.get(box);
    if (lent) {
      sides[0] = lent.top;
      sides[1] = lent.right;
      sides[2] = lent.bottom;
      sides[3] = lent.left;
    }
    const across = relativeWidthBase(box);
    const set = sides.map((len, i) =>
      resolveOrNull(len, i % 2 ? across : relativeHeightBase(box)),
    );
    if (position === 'sticky') {
      // a sticky box's percentages are of its scroll container's content
      // box (CSS Position 3, 3.4, as WPT's getComputedStyle-insets-sticky
      // tests have them), and of its containing block where no box around
      // it scrolls
      const [ownWidth, ownHeight] = stickyPercentBase(box);
      const portWidth = ownWidth ?? across;
      const portHeight = ownHeight ?? box.percentHeightBase;
      return sides.map((len, i) =>
        len === AUTO
          ? 'auto'
          : resolveOrNull(len, i % 2 ? portWidth : portHeight),
      );
    }
    return set.map((v, i) => {
      if (v !== null) return v;
      // a percentage of an indefinite height is the computed value
      if (sides[i] !== AUTO) return null;
      const opposite = set[(i + 2) % 4];
      return opposite === null ? 0 : -opposite;
    });
  }
  const containing = containingBlockFor(box);
  const placed =
    containing && placedIn(box, containing, viewportWidth, viewportHeight);
  if (!placed) return null;
  // against the cells of its `position-area`, where it was placed in some
  const area = PLACED_AREA.get(box);
  const top = placed.top - (area?.y ?? 0);
  const left = placed.left - (area?.x ?? 0);
  const width = area?.width ?? placed.width;
  const height = area?.height ?? placed.height;
  const ownWidth = placed.own?.width ?? box.width;
  const ownHeight = placed.own?.height ?? box.height;
  const used = [
    top,
    width - left - box.marginLeft - ownWidth - box.marginRight,
    height - top - box.marginTop - ownHeight - box.marginBottom,
    left,
  ];
  // with a default anchor, an `auto` inset of an axis a `position-area`
  // or `anchor-center` places the box on is nought (CSS Anchor
  // Positioning 1, 3.1 and 4.2), which is what a page reads of it
  let root = box;
  while (root.parent) root = root.parent;
  const anchoredBy = defaultAnchorOf(root, box);
  const placedStyle = PLACED_STYLE.get(box) ?? style;
  // and where both sides of an axis are lengths, as the option it was
  // placed by has them (6.2)
  if (placedStyle !== style) {
    sides[0] = placedStyle.top;
    sides[1] = placedStyle.right;
    sides[2] = placedStyle.bottom;
    sides[3] = placedStyle.left;
  }
  const nought = (i: number): boolean =>
    !!anchoredBy &&
    sides[i] === AUTO &&
    (!!placedStyle.positionArea ||
      (i % 2
        ? placedStyle.justifyAnchorCenter
        : placedStyle.alignAnchorCenter));
  const anchored = placedStyle.anchorInsets;
  const lengths = (i: number): boolean =>
    sides[i] !== AUTO &&
    !anchored?.[INSET_SIDES[i]] &&
    sides[i + 2] !== AUTO &&
    !anchored?.[INSET_SIDES[i + 2]];
  return used.map((v, i) => {
    if (nought(i)) return 0;
    const axis = i % 2;
    if (!lengths(axis)) return v;
    return resolveOrNull(sides[i], axis ? width : height) ?? v;
  });
}

/** The width and the height a sticky box's percentage insets are of, in
 *  the axes it is laid out in: the content box of the nearest box that
 *  scrolls on each, or null where that is the viewport (`stickyOffset`'s
 *  scrollport). */
function stickyPercentBase(box: Box): [number | null, number | null] {
  const along = (across: boolean): number | null => {
    for (let port = box.parent; port; port = port.parent) {
      if (!scrolls(port.style)) continue;
      // in the axes the box is laid out in, which a frame between the two
      // turns a quarter
      const turned = (quarterTurnsOf(box) - quarterTurnsOf(port) + 4) % 2 === 1;
      const ownAcross = across !== turned;
      // one clipped on the axis is no scroll container there
      if (!scrollsAlong(port.style, ownAcross ? 'x' : 'y')) continue;
      const el = port.el;
      if (!el || tagOf(el) === 'body' || isRootElement(el)) return null;
      return ownAcross ? port.contentWidth : port.contentHeight;
    }
    return null;
  };
  return [along(true), along(false)];
}

/** Where an absolute box's margin box is in its containing block, and how
 *  large that is. */
interface PlacedRect {
  top: number;
  left: number;
  width: number;
  height: number;
  /** The box's own size, where it is not its rect's: one cut into columns
   *  is as large as all its pieces (`cutIntoColumns`). */
  own?: { width: number; height: number };
}

/** What `positionedIn` placed a box against where that is an inline box: no
 *  box keeps an inline box's rectangle, and its lines stay where they are as
 *  an offset moves the box. What moves the two after this moves them
 *  together. Only `placedIn` asks. */
const PLACED_IN_INLINE = new WeakMap<Box, PlacedRect>();

/** Where layout placed a box in its containing block, for
 *  `resolvedInsets`. Undefined where no layout has placed it. */
function placedIn(
  box: Box,
  containing: Box,
  viewportWidth: number,
  viewportHeight: number,
): PlacedRect | undefined {
  if (containing.kind === 'inline') return PLACED_IN_INLINE.get(box);
  // laid out in the strip of the columns it is in, and cut into them after
  // (`inColumns`): where the strip had the two
  const strip = inColumns(box, containing);
  const own = strip ? stripOf(box) : null;
  if (strip && own) {
    const pad = stripPadding(containing, strip);
    const area = GRID_AREA_IN.get(box);
    const cb = area
      ? {
          x: pad.x + area.x,
          y: pad.y + area.y,
          width: area.width,
          height: area.height,
        }
      : pad;
    const y = stripMirrored(box, containing, strip)
      ? 2 * strip.y + strip.height - own.y - own.height
      : own.y;
    return {
      top: y - box.marginTop - cb.y,
      left: own.x - box.marginLeft - cb.x,
      width: cb.width,
      height: cb.height,
      own: { width: own.width, height: own.height },
    };
  }
  const pad = paddingRectOf(containing, viewportWidth, viewportHeight, true);
  // a grid's area, where it was placed in one (WPT's
  // css/cssom/getComputedStyle-insets-grid)
  const area = GRID_AREA_IN.get(box);
  const cb = area
    ? {
        x: pad.x + area.x,
        y: pad.y + area.y,
        width: area.width,
        height: area.height,
      }
    : pad;
  // where layout placed them, before a scroll moved either: a scroll
  // moves a box back by its offset, which is added back
  const [bx, by] = scrolledBy(box);
  const [cx, cy] = containing.parent ? scrolledBy(containing) : [0, 0];
  return {
    top: box.y + by - box.marginTop - (cb.y + cy),
    left: box.x + bx - box.marginLeft - (cb.x + cx),
    width: cb.width,
    height: cb.height,
  };
}

const INSET_SIDES = ['top', 'right', 'bottom', 'left'] as const;

/** The grid area a box positioned in a grid was placed in, from the grid's
 *  padding box (`positionedIn`): its containing block (CSS Grid 1, 9.1),
 *  which `resolvedInsets` reads its insets against. */
const GRID_AREA_IN = new WeakMap<Box, CbRect>();

/**
 * The margins layout gave a box, top first, as `getComputedStyle` answers
 * them: each resolved against what the box was laid out in, which is its
 * containing block and not its parent, or a track of a grid (`resolveEdges`).
 * The ones a box does not hold are worked out here: the `auto` margins of a
 * block in the flow (`AUTO_ROOM`) and of a flex item (`FLEX_ROOM`), and a
 * bottom margin something the box holds hangs from, which `marginBottom`
 * carries for the next sibling to collapse with, and which only a block in a
 * flow has.
 */
export function usedMargins(box: Box): [number, number, number, number] {
  const used = untrimmedMargins(box);
  if (used[0] && marginTrimmed(box, 0)) used[0] = 0;
  if (used[2] && marginTrimmed(box, 2)) used[2] = 0;
  return used;
}

/** Whether a margin of a box, by its side from the top round, is one a box
 *  around it trims away (`trimmedAt`). */
export function marginTrimmed(box: Box, side: number): boolean {
  if (!marginsTrimmed.any || framed.any) return false;
  return side === 0 ? trimmedAt(box, 1) : side === 2 && trimmedAt(box, 2);
}

/** Whether a layout has trimmed a margin (`margin-trim`): until one has, no
 *  read of a margin looks for the box that trimmed it. */
const marginsTrimmed = { any: false };

/**
 * Whether a block's top margin (1) or its bottom one (2) is trimmed: it
 * reaches that edge of a box that trims it, past the empty blocks beside it,
 * and through each box around it that nothing parts it from the edge of (CSS
 * Box 4, 3.3). A trimmed margin's used value is zero, which a page reads.
 * The layout drops the margins that hang at the edge and says nothing of
 * whose they were, so it is worked out where a page asks.
 */
function trimmedAt(box: Box, side: 1 | 2): boolean {
  for (let at = box, up = at.parent; up; at = up, up = at.parent) {
    if (at.outOfFlow || at.isFloat || isInlineLevel(at)) return false;
    if (up.kind !== 'block' || flexItems(up)) return false;
    const { children } = up;
    const step = side === 1 ? -1 : 1;
    for (let i = children.indexOf(at) + step; children[i]; i += step) {
      const beside = children[i];
      if (beside.outOfFlow || beside.isFloat) continue;
      if (beside.kind === 'text' || !collapsesThrough(beside)) return false;
    }
    if (marginTrimOf(up.style.passive) & side) return true;
    if (establishesBFC(up)) return false;
    // parted by a border, padding, or a height that is not the content's
    if (side === 1) {
      if (up.contentY !== up.y || at.y !== up.y) return false;
    } else if (
      up.borderBottom ||
      up.padBottom ||
      specifiedHeight(up) !== null ||
      Math.abs(at.y + at.height - up.y - up.height) > 0.01
    ) {
      return false;
    }
  }
  return false;
}

function untrimmedMargins(box: Box): [number, number, number, number] {
  const style = box.style;
  const bottom =
    box.bottomStrut && box.parent
      ? resolve(style.marginBottom, box.parent.contentWidth)
      : box.marginBottom;
  const flexed = FLEX_ROOM.get(box);
  if (flexed) {
    return [
      style.marginTop === AUTO ? flexed[0] : box.marginTop,
      style.marginRight === AUTO ? flexed[1] : box.marginRight,
      style.marginBottom === AUTO ? flexed[2] : bottom,
      style.marginLeft === AUTO ? flexed[3] : box.marginLeft,
    ];
  }
  const room = AUTO_ROOM.get(box);
  if (room === undefined) {
    return [box.marginTop, box.marginRight, bottom, box.marginLeft];
  }
  const leftAuto = style.marginLeft === AUTO;
  const rightAuto = style.marginRight === AUTO;
  const rtl = box.parent?.style.direction === 'rtl';
  // shared where there is room, and a box too wide overflows its end, which
  // is the margin there to take up
  const share = (end: boolean) =>
    room >= 0 ? (leftAuto && rightAuto ? room / 2 : room) : end ? room : 0;
  const [leftFloats, rightFloats] =
    (room >= 0 ? AUTO_BESIDE.get(box) : null) ?? NO_FLOATS_BESIDE;
  return [
    box.marginTop,
    rightAuto ? share(!rtl) + rightFloats : box.marginRight,
    bottom,
    leftAuto ? share(rtl) + leftFloats : box.marginLeft,
  ];
}

const NO_FLOATS_BESIDE: readonly [number, number] = [0, 0];

/**
 * Where `position: sticky` puts a box at rest (CSS Positioned Layout 3,
 * 3.4): moved only as far as keeps its border box inside the sticky view
 * rectangle — its nearest scroll container's scrollport, scrolled to its
 * start, less its insets — and no further than keeps its margin box in its
 * containing block, `top` winning over `bottom` and the start side over the
 * end. Nothing here scrolls a box the document holds, so for one of those
 * this is where the box stays until `restickAll` places it again. Against
 * the viewport only its `top` and its start side are kept, which put a box
 * where a browser starts it, scrolled to the top: the element places it
 * again where the pane around it is scrolled to (`restickToViewport`), and
 * where nothing scrolls the element, this is where it stays. Taken as
 * `relative`, a box stood its `top` below where a browser starts it:
 * Wikipedia's contents, 24px low.
 */
/**
 * The scroll container a sticky box keeps to, or a box an out-of-flow box
 * that holds one is scrolled by: the nearest box that scrolls around it in
 * its containing block chain, null for the viewport. One an out-of-flow box
 * between them is placed against something outside of does not move it, so
 * a sticky box in an absolute box that escapes a scroll container keeps to
 * the viewport (CSS Position 3, 3.4; csswg-drafts#3185, WPT's
 * position-sticky-escape-scroller-004).
 */
function stickyPortOf(box: Box, axis?: 'x' | 'y'): Box | null {
  /** The containing block an out-of-flow box below is placed against: what
   *  is between them is in no chain of the box's. */
  let skip: Box | null | undefined;
  let below = box;
  for (let at = box.parent; at; below = at, at = at.parent) {
    if (below.outOfFlow && skip === undefined) skip = containingBlockFor(below);
    if (skip !== undefined) {
      if (at !== skip) continue;
      skip = undefined;
    }
    // a single-axis scroll container scrolls nothing on the axis it clips
    // (CSS Overflow 4, 3.1): a box in it sticks to the one outside it there
    if (scrolls(at.style) && (!axis || scrollsAlong(at.style, axis))) {
      return at;
    }
  }
  return null;
}

/** The axes a scroll container scrolls on, as `placeSticky` takes them: 1
 *  across, 2 down, both but for a single-axis scroll container's. */
function axesOf(box: Box): number {
  return (
    (scrollsAlong(box.style, 'x') ? 1 : 0) |
    (scrollsAlong(box.style, 'y') ? 2 : 0)
  );
}

function stickyOffset(
  box: Box,
  viewportWidth: number,
  viewportHeight: number,
): [number, number] {
  const style = box.style;
  // the scroll container a sticky box keeps to: the nearest box that
  // scrolls in its containing block chain (`stickyPortOf`), or the
  // viewport, whose are the root's and the body's overflow
  // on each axis: a single-axis scroll container keeps it on one alone
  const portX = stickyPortOf(box, 'x');
  const portY = stickyPortOf(box, 'y');
  const within = (port: Box | null): port is Box =>
    !!port?.el && tagOf(port.el) !== 'body' && !isRootElement(port.el);
  const insideX = within(portX);
  const insideY = within(portY);
  const cb = stickyContainer(box);
  const size = stickySizeOf(box);
  if (!cb || !size) return [0, 0];
  // its own transform has moved it, and none around it has yet: this pass
  // comes up from the leaves (`movedByTransforms`)
  const [tx, ty] = movedByTransforms(box, box.parent);
  // in a vertical flow's frame, whose axes are not its scrollport's: what
  // places it again after every layout reads one in the other's
  // (`portInFrame`)
  if (
    framed.any &&
    [insideX ? portX : null, insideY ? portY : null].some(
      (port) => frameOf(box) !== (port ? frameOf(port) : null),
    )
  ) {
    return [0, 0];
  }
  // the scrollport, at its start: a scroll container's padding box, or
  // the viewport, which the document's top is at
  const px = insideX ? portX.x + portX.borderLeft : 0;
  const py = insideY ? portY.y + portY.borderTop : 0;
  const pw = insideX
    ? portX.width - portX.borderLeft - portX.borderRight
    : viewportWidth;
  const ph = insideY
    ? portY.height - portY.borderTop - portY.borderBottom
    : viewportHeight;
  const dx = stuck(
    box.x - tx,
    size.width,
    box.marginLeft,
    box.marginRight,
    cb.contentX,
    cb.contentWidth,
    px,
    pw,
    resolveOrNull(style.left, pw),
    insideX ? resolveOrNull(style.right, pw) : null,
    // `left` wins where both hold, or `right` in a right-to-left block
    cb.style.direction !== 'rtl',
  );
  const dy = stuck(
    box.y - ty,
    size.height,
    ownMarginTop(box, cb),
    ownMarginBottom(box, cb),
    cb.contentY,
    cb.contentHeight,
    py,
    ph,
    resolveOrNull(style.top, ph),
    insideY ? resolveOrNull(style.bottom, ph) : null,
    true,
  );
  return [dx, dy];
}

/**
 * How far the transforms of a box and of the boxes around it have moved it
 * (`applyRelativeOffsets`), up to `stop` and not `stop`'s. Stickiness is
 * layout's and a transform moves what layout placed, so a sticky box is
 * measured from where it would be with none, as all three engines measure
 * it, and its transform is added to where it sticks. Measured from where the
 * transform had it, stickiness took the transform back: a header stuck to
 * the top with `translateY(-100%)` to hide it stayed in view, and one moved
 * in place went by the difference and stuck by what it stuck by before, so
 * it came to rest somewhere no layout would put it.
 */
function movedByTransforms(box: Box, stop: Box | null): [number, number] {
  let x = 0;
  let y = 0;
  for (let at: Box | null = box; at && at !== stop; at = at.parent) {
    if (at.kind !== 'inline' && transformed(at.style)) {
      const [dx, dy] = translationOf(at);
      x += dx;
      y += dy;
    }
  }
  return [x, y];
}

/**
 * The containing block a sticky box keeps inside: the nearest block around
 * it, past the inline boxes between and an anonymous block the fix-up put
 * it in, which no page wrote, as Chrome and WebKit have it. In one, a span
 * beside a block had a line's height to move in. A frame is an anonymous
 * block too, and is where it is laid out: past it is another's axes. A
 * table's cell, and its row, keep inside the table, past the rows and the
 * groups between, as all three engines have them: a cell in a row kept to
 * the row had no room to move in.
 */
function stickyContainer(box: Box): Box | null {
  let cb = box.parent;
  while (
    cb &&
    (cb.kind === 'inline' ||
      cb.kind === 'table-row' ||
      cb.kind === 'table-row-group' ||
      (cb.parent &&
        !cb.el &&
        !cb.pseudo &&
        !(framed.any && FRAME_ROOTS.has(cb))))
  ) {
    cb = cb.parent;
  }
  return cb;
}

/**
 * Set a sticky inline box's rect from its lines, where the flow has it. No
 * layout sets an inline box's rect, and every move adds up on it (`translate`),
 * so it said nothing of where the box is, and how far a box stuck turned on
 * how many layouts had run. It is as paint and `elementRect` find the box,
 * and as Chrome and WebKit take it: around its own fragments' border boxes,
 * so a line taller than its face or an image hanging off it reach past it,
 * with what it was broken around in it. A relative offset of a box inside it
 * is no part of it. Its place is the box's `x` and `y`, and from here it
 * moves as a block's does: with the lines under it, and by what `STUCK` says,
 * which `placeSticky` reads it back by. Its size is kept beside it
 * (`STICKY_SIZES`), since a box with one paints as a rectangle.
 */
function setStickyRect(box: Box, fonts: FontsLike | null): void {
  const pieces = box.cut ? CUT_PIECES.get(box) : undefined;
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  const take = (x: number, y: number, right: number, bottom: number): void => {
    x1 = Math.min(x1, x);
    y1 = Math.min(y1, y);
    x2 = Math.max(x2, right);
    y2 = Math.max(y2, bottom);
  };
  for (const piece of pieces ? [box, ...pieces] : [box]) {
    INLINE_OFFSETS.delete(piece);
    // a piece that makes no line of its own, the rest of the box before or
    // after a block it was broken around, has no fragment there, as Chrome
    // and WebKit have it and `elementRect` takes it: counted at its face,
    // the empty line before the block put the box's top a face's ascent
    // above the block, and it stuck that much further down (WPT's
    // position-sticky-block-in-sticky-inline)
    if (pieces && phantom(piece) !== 0) continue;
    let block = piece.parent;
    while (block && block.kind === 'inline') block = block.parent;
    const face = fonts ? faceExtentOf(fonts, piece.style) : null;
    for (const line of block?.lines ?? []) {
      const span = spanOn(line, piece, true);
      if (!span) continue;
      const [top, bottom] = fragmentRow(line, piece, face, true);
      take(span[0], top, span[1], bottom);
    }
  }
  if (pieces) {
    for (const block of CUT_BLOCKS.get(box) ?? []) {
      take(block.x, block.y, block.x + block.width, block.y + block.height);
    }
  }
  if (x2 < x1) {
    STICKY_SIZES.delete(box);
    return;
  }
  box.x = x1;
  box.y = y1;
  STICKY_SIZES.set(box, { width: x2 - x1, height: y2 - y1 });
}

/** How large a sticky box's rect is: none for an inline box with nothing on
 *  its lines, which has no fragment to hold and draws nothing. */
function stickySizeOf(box: Box): { width: number; height: number } | undefined {
  return box.kind === 'inline' ? STICKY_SIZES.get(box) : box;
}

/** A sticky box's top margin, which keeps it inside its containing block
 *  as its bottom one does: an inline box's takes no room on its line, and no
 *  layout resolves it, and it counts here all the same in Chrome and WebKit. */
function ownMarginTop(box: Box, cb: Box): number {
  return box.kind === 'inline'
    ? edge(box.style.marginTop, cb.contentWidth)
    : box.marginTop;
}

/**
 * A sticky box's own bottom margin, which every engine keeps it inside its
 * containing block by: not the margin a last child takes through its foot
 * (`bottomStrut`), which the box carries for its next sibling to collapse
 * with, and an inline box's, which no layout resolves (`ownMarginTop`).
 * github.blog's contents list ends on an item with a 64px bottom margin,
 * and held by it the list stopped 64px above the end of its sidebar.
 */
function ownMarginBottom(box: Box, cb: Box): number {
  return box.bottomStrut || box.kind === 'inline'
    ? edge(box.style.marginBottom, cb.contentWidth)
    : box.marginBottom;
}

/**
 * How far a sticky box moves along one axis: toward the end until its
 * start edge is `start` inside the scrollport's, or toward the start until
 * its end edge is `end` inside the scrollport's, each no further than its
 * margin box stays in its containing block — and where both would move
 * it, `startWins` says which does.
 */
function stuck(
  at: number,
  size: number,
  marginStart: number,
  marginEnd: number,
  cbAt: number,
  cbSize: number,
  portAt: number,
  portSize: number,
  start: number | null,
  end: number | null,
  startWins: boolean,
): number {
  // where both insets leave the sticky view rectangle shorter than the box,
  // the end one gives way until it is as long as the box (CSS Position 3,
  // 3.4): a box taller than what `top` and `bottom` leave still moves
  // — the end in its containing block's direction, which across a
  // right-to-left one is the left (`startWins` false there)
  if (
    start !== null &&
    end !== null &&
    Number.isFinite(start) &&
    Number.isFinite(end) &&
    portSize - start - end < size
  ) {
    if (startWins) end = portSize - start - size;
    else start = portSize - end - size;
  }
  let byStart = 0;
  if (start !== null && Number.isFinite(start) && at < portAt + start) {
    const room = cbAt + cbSize - (at + size + marginEnd);
    byStart = Math.max(0, Math.min(portAt + start - at, room));
  }
  let byEnd = 0;
  if (end !== null && Number.isFinite(end)) {
    const over = at + size - (portAt + portSize - end);
    const room = at - marginStart - cbAt;
    if (over > 0) byEnd = -Math.max(0, Math.min(over, room));
  }
  return startWins ? byStart || byEnd : byEnd || byStart;
}

/**
 * Place the sticky boxes a scroll container keeps again, where it is
 * scrolled to (CSS Positioned Layout 3, 3.4): each one whose nearest scroll
 * container it is. Answers whether one moved. A scroll moves the content,
 * sticky boxes with it (`scroll.ts`), and this moves them back as far as
 * their insets say: a header stuck to the top of a scrolling list stays at
 * its top until its containing block leaves.
 */
export function restickWithin(scroller: Box): boolean {
  let moved = false;
  const visit = (box: Box, axes: number): void => {
    for (const child of box.children) {
      if (child.style.position === 'sticky' && stickyBox(child)) {
        if (restick(child, scroller, axes)) moved = true;
      }
      // a scroll container inside keeps its own, on the axes it scrolls on,
      // and what is placed against something outside this one is no sticky
      // box's of it (`stickyPortOf`)
      let inner = axes;
      if (isScroller(child)) inner &= ~axesOf(child);
      if (!inner) continue;
      if (child.outOfFlow && escapesScroller(child, scroller)) continue;
      visit(child, inner);
    }
  };
  const axes = axesOf(scroller);
  if (axes) visit(scroller, axes);
  return moved;
}

/** `restickWithin` for every scroll container in a tree: after a layout,
 *  which placed each sticky box as though its container were scrolled to
 *  its start. Answers the sticky boxes the viewport keeps, in tree order,
 *  an outer one ahead of one in it — but for one in a box fixed to the
 *  viewport, which no scroll of it moves: that one is placed here against
 *  the viewport as it is at rest, which is where it stays (`fixedPort`),
 *  as Chromium places it (crbug.com/1019142). Given `moved`, only down the
 *  boxes in it (`Blockers.moved`), where every sticky box is. */
function restickAll(
  root: Box,
  moved?: ReadonlySet<Box>,
  /** The viewport, in the coordinates a box fixed to it is laid out in. */
  fixedPort?: { x: number; y: number; width: number; height: number },
): Box[] | null {
  let viewport: Box[] | null = null;
  // the port on each axis: a single-axis scroll container is one on the
  // axis it scrolls on alone (CSS Overflow 4, 3.1)
  const visit = (
    box: Box,
    portX: Box | null,
    portY: Box | null,
    fixed: boolean,
  ): void => {
    for (const child of box.children) {
      if (moved && !moved.has(child)) continue;
      if (child.style.position === 'sticky' && stickyBox(child)) {
        if (portX === portY) {
          VIEWPORT_AXES.delete(child);
          if (portX) restick(child, portX);
          else if (!fixed) (viewport ??= []).push(child);
          else if (fixedPort) restickToViewport([child], fixedPort);
        } else {
          if (portX) restick(child, portX, 1);
          if (portY) restick(child, portY, 2);
          if (portX && portY) {
            // a scroll container on each axis, and none left to the viewport
            VIEWPORT_AXES.delete(child);
          } else {
            VIEWPORT_AXES.set(child, portX ? 2 : 1);
            if (!fixed) (viewport ??= []).push(child);
            else if (fixedPort) restickToViewport([child], fixedPort);
          }
        }
      }
      // an out-of-flow box placed against something outside the port is
      // scrolled by the scroll container of its own chain (`stickyPortOf`)
      const next = (port: Box | null, axis: 'x' | 'y'): Box | null => {
        if (isScroller(child))
          return scrollsAlong(child.style, axis) ? child : port;
        if (port !== null && child.outOfFlow && escapesScroller(child, port)) {
          return scrollerOrViewport(stickyPortOf(child, axis));
        }
        return port;
      };
      const nx = next(portX, 'x');
      const ny = next(portY, 'y');
      visit(
        child,
        nx,
        ny,
        fixed || ((nx === null || ny === null) && fixedToViewport(child)),
      );
    }
  };
  visit(root, null, null, false);
  return viewport;
}

/** The axes the viewport keeps a sticky box on, where a single-axis scroll
 *  container keeps it on the other (`restickAll`): 1 across, 2 down. Absent
 *  where the viewport keeps it on both. */
const VIEWPORT_AXES = new WeakMap<Box, number>();

/** Whether an out-of-flow box is placed against something outside a box,
 *  which a scroll of that box then does not move. */
function escapesScroller(box: Box, scroller: Box): boolean {
  for (let at = containingBlockFor(box); at; at = at.parent) {
    if (at === scroller) return false;
  }
  return true;
}

/** A scroll container as `restickAll` keeps one: null for the viewport,
 *  whose are the root's and the body's. */
function scrollerOrViewport(box: Box | null): Box | null {
  return box && isScroller(box) ? box : null;
}

/** Whether a box whose style is sticky is one a scroll places again: not a
 *  text or a break, which carries its element's style and is no box of its
 *  own — taken for one, a sticky element's text was placed at where its
 *  rect had drifted to, and the ink of every box around it grown to reach
 *  it — nor an inline box with no rect, or a piece of one its first piece
 *  moves. */
function stickyBox(box: Box): boolean {
  if (box.kind === 'text' || box.kind === 'break') return false;
  return !(box.cut & 1) && stickySizeOf(box) !== undefined;
}

/** The sticky boxes each tree's viewport keeps (`restickAll`): placed at
 *  rest by the layout (`stickyOffset`), and again by the element where the
 *  pane around it is scrolled to (`restickToViewport`). */
export const VIEWPORT_STICKY = new WeakMap<object, readonly Box[]>();

const HELD_SETS = new WeakMap<readonly Box[], ReadonlySet<Box>>();

/** The sticky boxes a tree's viewport keeps, as a set. */
export function heldSet(tree: object): ReadonlySet<Box> | null {
  const held = VIEWPORT_STICKY.get(tree);
  if (!held?.length) return null;
  let set = HELD_SETS.get(held);
  if (!set) HELD_SETS.set(held, (set = new Set(held)));
  return set;
}

/**
 * How far the sticky boxes the viewport keeps have moved a box from where
 * the flow has it, in device pixels: what a scroll of the pane around the
 * element moves it by, and lays nothing out. Zero for a box in one that
 * only scrolls with the text; null for a box in none, and for one that
 * goes with none of them (`offsetBox`): in the top layer, or fixed to
 * something outside them. `scaleAround` says how large a sticky box's
 * offset is drawn, for what is placed where the box is drawn rather than
 * where it was laid out (`scaleAround` in `paint.ts`).
 */
export function heldShift(
  tree: object,
  box: Box,
  scaleAround?: (sticky: Box) => number,
): { x: number; y: number } | null {
  const kept = heldSet(tree);
  if (!kept) return null;
  let shift: { x: number; y: number } | null = null;
  let fixed: Box | null = null;
  for (let at: Box | null = box; at && !at.topLayer; at = at.parent) {
    if (kept.has(at) && !(fixed && positionedOutside(fixed, at))) {
      const stuck = STUCK.get(at);
      shift ??= { x: 0, y: 0 };
      if (stuck) {
        // on the axes the viewport keeps it on: a single-axis scroll
        // container keeps it on the other, whose scroll moves it there
        const axes = VIEWPORT_AXES.get(at) ?? 3;
        const k = scaleAround?.(at) ?? 1;
        if (axes & 1) shift.x += k * stuck[0];
        if (axes & 2) shift.y += k * stuck[1];
      }
    }
    if (at.style.position === 'fixed') fixed = at;
  }
  return shift;
}

/** The trees whose next layout answers a question about their size —
 *  core's content floors, at a fraction of the width they are drawn at —
 *  which keeps no anchored box's last position option (`LAST_POSITIONS`):
 *  no frame draws it there. */
const QUESTIONS = new WeakSet<BoxTree>();

/** Say whether a tree's next layout answers a question about its size. */
export function layoutAsks(tree: BoxTree, asks: boolean): void {
  if (asks) QUESTIONS.add(tree);
  else QUESTIONS.delete(tree);
}

/**
 * Place the sticky boxes the viewport keeps (`VIEWPORT_STICKY`) against
 * its scrollport where the pane around the element has scrolled the
 * document to — `port`, in the document's coordinates — as `restick`
 * places one against a scroll container in the document. A layout placed
 * them as though the document were at its top, and the pane's scroll moves
 * no box, so without this a contents list `top: 80px` scrolled away with
 * the article beside it, where a browser keeps it below the page's header.
 * Both insets of an axis hold here, as they do in a scroll container: the
 * scroll is known, so a `bottom: 0` keeps a footer at the foot of what is
 * seen, and goes with its containing block. Answers the boxes that moved.
 */
export function restickToViewport(
  boxes: readonly Box[],
  port: { x: number; y: number; width: number; height: number },
): Box[] | null {
  let moved: Box[] | null = null;
  for (const box of boxes) {
    const cb = stickyContainer(box);
    if (!cb) continue;
    const { view, axes } = portInFrame(
      box,
      null,
      port,
      VIEWPORT_AXES.get(box) ?? 3,
    );
    const at = placeSticky(
      box,
      cb,
      null,
      view.x,
      view.y,
      view.width,
      view.height,
      cb.contentX,
      cb.contentY,
      cb.contentWidth,
      cb.contentHeight,
      axes,
    );
    if (at) (moved ??= []).push(box);
  }
  return moved;
}

/** A sticky box placed again against the scrollport of its scroll
 *  container, as `stickyOffset` places it, where the container is
 *  scrolled to; whether it moved. */
function restick(box: Box, port: Box, axes = 3): boolean {
  const cb = stickyContainer(box);
  if (!cb) return false;
  let within: CbRect = {
    x: cb.contentX,
    y: cb.contentY,
    width: cb.contentWidth,
    height: cb.contentHeight,
  };
  // the containing block where it is the scroll container is all it
  // scrolls, from where the scroll has its start; and so where the box is
  // straight in the frame of one in a vertical writing mode, which stands
  // for it
  if (
    cb === port ||
    (framed.any && FRAME_ROOTS.has(cb) && cb.parent === port)
  ) {
    const state = scrollStateOf(port);
    within = {
      x: port.contentX - state.x,
      y: port.contentY - state.y,
      width: Math.max(
        port.contentWidth,
        state.width - port.padLeft - port.padRight,
      ),
      height: Math.max(
        port.contentHeight,
        state.height - port.padTop - port.padBottom,
      ),
    };
    if (cb !== port) within = inFrameOf(within, port, box);
  }
  // the scrollport less the container's padding (CSS Position 3, 3.4,
  // "sticky view rectangle"): a header stuck to `top: 0` in a list with
  // padding stands below the padding
  const { view, axes: own } = portInFrame(
    box,
    port,
    {
      x: port.x + port.borderLeft + port.padLeft,
      y: port.y + port.borderTop + port.padTop,
      width:
        port.width -
        port.borderLeft -
        port.borderRight -
        port.padLeft -
        port.padRight,
      height:
        port.height -
        port.borderTop -
        port.borderBottom -
        port.padTop -
        port.padBottom,
    },
    axes,
  );
  return placeSticky(
    box,
    cb,
    port,
    view.x,
    view.y,
    view.width,
    view.height,
    within.x,
    within.y,
    within.width,
    within.height,
    own,
  );
}

/**
 * A scrollport in the axes a sticky box is laid out in, with the axes it
 * holds the box on: those of the frame of a vertical writing mode the box is
 * in and the scroll container, or the viewport (`port` null), is not, which
 * is where the box's own insets are turned to (`framedStyle`). Read as they
 * stood, a box `top: 50px` in a `vertical-rl` scroller was held 50px from
 * its right (WPT's position-sticky-writing-modes).
 */
function portInFrame(
  box: Box,
  port: Box | null,
  view: CbRect,
  axes: number,
): { view: CbRect; axes: number } {
  if (!framed.any || frameOf(box) === (port ? frameOf(port) : null)) {
    return { view, axes };
  }
  const turned = (quarterTurnsOf(box) - (port ? quarterTurnsOf(port) : 0)) & 1;
  return {
    view: offPage(box, port ? onPage(port, view) : view),
    axes: turned ? ((axes & 1) << 1) | (axes >> 1) : axes,
  };
}

/** A sticky box placed against a scrollport (`px`…`ph`) within its
 *  containing block (`cbx`…`cbh`), from where the flow has it: that far
 *  less from where it is now (`STUCK`), and less what transforms moved
 *  (`movedByTransforms`) — those that moved it alone, and those that moved
 *  its containing block with it but not the scrollport of `scroller`, or of
 *  the viewport for none. Whether it moved. */
function placeSticky(
  box: Box,
  cb: Box,
  scroller: Box | null,
  px: number,
  py: number,
  pw: number,
  ph: number,
  cbx: number,
  cby: number,
  cbw: number,
  cbh: number,
  /** The axes it is placed on, 1 across and 2 down: where a single-axis
   *  scroll container keeps it on one, the other is left as it is. */
  axes = 3,
): boolean {
  const size = stickySizeOf(box);
  if (!size) return false;
  const was = STUCK.get(box) ?? [0, 0];
  const style = box.style;
  const [ownX, ownY] = movedByTransforms(box, cb);
  // no further than the frame it is in, past which the axes are another's
  const frame = framed.any ? frameOf(box) : null;
  const [withX, withY] = movedByTransforms(
    cb,
    frame && !(scroller && frameOf(scroller) === frame) ? frame : scroller,
  );
  const dx = !(axes & 1)
    ? was[0]
    : stuck(
        box.x - was[0] - ownX - withX,
        size.width,
        box.marginLeft,
        box.marginRight,
        cbx - withX,
        cbw,
        px,
        pw,
        resolveOrNull(style.left, pw),
        resolveOrNull(style.right, pw),
        cb.style.direction !== 'rtl',
      );
  const dy = !(axes & 2)
    ? was[1]
    : stuck(
        box.y - was[1] - ownY - withY,
        size.height,
        ownMarginTop(box, cb),
        ownMarginBottom(box, cb),
        cby - withY,
        cbh,
        py,
        ph,
        resolveOrNull(style.top, ph),
        resolveOrNull(style.bottom, ph),
        // a `vertical-lr` flow's block start is its frame's bottom
        !putBackAcross(box),
      );
  const mx = dx - was[0];
  const my = dy - was[1];
  noteStuck(box, dx, dy);
  if (!mx && !my) return false;
  moveSticky(box, mx, my);
  return true;
}

/** Move what is anchored to a sticky box, or to something in it, as far
 *  as its stickiness moved it, on the axes each follows its anchor on
 *  (`anchoredWith`): a box anchored below a header stuck to the top of a
 *  list stays below it. */
function followSticky(box: Box, dx: number, dy: number): void {
  if (box.kind === 'inline') return;
  for (const { box: anchored, x, y } of anchoredWith(box)) {
    // as far as the transforms between carry the move on its page
    const map = box.parent ? scrollMapOf(box.parent, anchored) : null;
    const mx = map ? map[0] * dx + map[2] * dy : dx;
    const my = map ? map[1] * dx + map[3] * dy : dy;
    if (!(x && mx) && !(y && my)) continue;
    translate(anchored, x ? mx : 0, y ? my : 0, () => false);
    movedOffLine(anchored);
  }
}

/**
 * Move an inline box's text where `position: relative` or `sticky` puts the
 * box. Its text is on its block's lines, laid out apart from the text
 * around it (`collect`), and those fragments are what move; the lines stay
 * where they are (CSS 2.1 9.4.3). A box inside it has moved its own
 * already, so a text in both moves by the two together. Moves add up, as
 * they do on the text, since a scroll moves a sticky box from where it was
 * held: `applyRelativeOffsets` starts them from nothing.
 */
function offsetInline(box: Box, dx: number, dy: number): void {
  let block = box.parent;
  while (block && block.kind === 'inline') block = block.parent;
  const lines = block?.lines;
  if (!lines) return;
  const moved = INLINE_OFFSETS.get(box);
  INLINE_OFFSETS.set(box, {
    x: (moved?.x ?? 0) + dx,
    y: (moved?.y ?? 0) + dy,
  });
  for (const line of lines) {
    // a line the box is on with no text of its own on it, its edges alone:
    // an empty box with padding or a border is drawn where it went, and
    // the line says so as one with moved text does (`SHIFTED_LINES`)
    if (line.edges?.some((edge) => holds(box, edge.box))) {
      markMovedOff(lines, line);
      if (holdsMoved(line)) SHIFTED_LINES.add(line);
      else SHIFTED_LINES.delete(line);
    }
    for (const text of line.texts) {
      const owner = text.spans.boxAt?.(text.layoutStart);
      if (!owner || !holds(box, owner)) continue;
      text.drawX += dx;
      text.drawY += dy;
      const was = TEXT_SHIFTS.get(text);
      const x = (was?.x ?? 0) + dx;
      const y = (was?.y ?? 0) + dy;
      markMovedOff(lines, line);
      if (Math.abs(x) >= HOME_WITHIN || Math.abs(y) >= HOME_WITHIN) {
        TEXT_SHIFTS.set(text, { x, y });
        SHIFTED_LINES.add(line);
        continue;
      }
      // where its line has it again, as a sticky box let go comes home: a
      // line among the moved ones has all its text's ink read
      TEXT_SHIFTS.delete(text);
      if (!holdsMoved(line)) SHIFTED_LINES.delete(line);
    }
  }
}

/** How far a text may be from where its line has it and be there: moves
 *  there and back add up to no more than this in floating point. */
const HOME_WITHIN = 1e-6;

/** Whether anything on a line is off it (`SHIFTED_LINES`): moved by a box
 *  around it, or raised by `vertical-align`. */
function holdsMoved(line: LineBox): boolean {
  if (LINE_BOX_RAISES.has(line)) return true;
  if (line.texts.some((t) => TEXT_SHIFTS.has(t) || TEXT_RAISES.has(t))) {
    return true;
  }
  // or an inline box with nothing but its edges on the line
  return line.edges?.some((edge) => inlineMoved(edge.box)) ?? false;
}

/** Whether an inline box, or one around it, is away from where its line
 *  has it (`INLINE_OFFSETS`). */
function inlineMoved(box: Box): boolean {
  for (let at: Box | null = box; at?.kind === 'inline'; at = at.parent) {
    const offset = INLINE_OFFSETS.get(at);
    if (!offset) continue;
    if (
      Math.abs(offset.x) >= HOME_WITHIN ||
      Math.abs(offset.y) >= HOME_WITHIN
    ) {
      return true;
    }
  }
  return false;
}

/** Mark the line an inline-block or an image a box moved off was placed
 *  on, where it was on one: the line stays, and the box is drawn where it
 *  went (`MOVED_OFF_LINES`). */
function movedOffLine(box: Box): void {
  let block = box.parent;
  while (block && block.kind === 'inline') block = block.parent;
  const lines = block?.lines;
  if (!lines) return;
  for (const line of lines) {
    for (const placed of line.atomics) {
      if (placed.box !== box) continue;
      markMovedOff(lines, line);
      return;
    }
  }
}

function markMovedOff(lines: LineBox[], line: LineBox): void {
  const moved = MOVED_OFF_LINES.get(lines);
  if (moved) moved.add(line);
  else MOVED_OFF_LINES.set(lines, new Set([line]));
}

/** Whether `inner` is `outer` or inside it. */
function holds(outer: Box, inner: Box): boolean {
  for (let at: Box | null = inner; at; at = at.parent) {
    if (at === outer) return true;
  }
  return false;
}
