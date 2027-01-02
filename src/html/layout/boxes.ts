// The box tree: what the DOM and the cascade become before layout runs.
//
// This is the phase that pays for itself twice. Building it is where the
// cascade is driven, where whitespace is collapsed, where anonymous boxes
// are generated and where every element's text is given its slice of the
// document-wide index the selection uses — all of which depend on the DOM
// and the stylesheets and **none of which depend on the width**. So a
// resize re-runs layout over this tree and skips all of it, and a repaint
// skips layout too. Three phases, three invalidation reasons:
//
//   DOM or CSS changed  → rebuild boxes, lay out, paint
//   width changed       → lay out, paint
//   damage only         → paint
//
// The document text is assembled here rather than by a later walk, for the
// reason richtext's node gives for answering from what it draws: an index
// built by a second traversal can disagree with the boxes, and a selection
// that disagrees with the glyphs is worse than no selection.
import type { PlacedMark } from './inline.js';
import { initialLetterOf } from '../css/initial-letter.js';
import { frameSizingIntrinsic } from '../frame-sizing.js';
import { VISITED_PAINT, visitedSeen } from '../css/visited.js';
import { columnElement, stylingColumn } from '../scroll-marker-state.js';
import type { ChildNode, ParentNode, Text } from 'domhandler';
import { Document, Element } from 'domhandler';

import type { TextRun } from '../../richtext/index.js';
import {
  attr,
  childrenOf,
  flatChildrenOf,
  flatParentOf,
  imageUrlOf,
  isElement,
  isForeign,
  isCheckable,
  isDropDown,
  baseSelectOf,
  isBaseDropDown,
  BASE_SELECTS,
  isPickerOpen,
  isInputButton,
  isText,
  inImpliedHead,
  NON_RENDERED,
  ShadowRoot,
  shadowRootOf,
  tagOf,
  treeGeneration,
  isRootElement,
  isXmlDocument,
  isMathMLElement,
  isLimitedQuirksDocument,
  isQuirksDocument,
  placeholderSize,
  mediaCues,
  isDrawable,
  drawableCanvasOf,
  isDrawableCanvas,
  showsMediaControls,
} from '../dom.js';
import { XML_DOCUMENTS } from '../dom.js';
import { noteFocusGroupTable } from '../focusgroup.js';
import type { CueNode, ShownCue } from '../dom.js';
import { MATH_ROLES, holdsMathBoxes, mathRoleOfTag } from './math-boxes.js';
import {
  isMultiple,
  optionLabel,
  optionShown,
  selectOf,
  selectedOptions,
} from '../form.js';
import {
  SCROLL_BUTTONS,
  ShapeCopies,
  VIEWPORT_AUTO,
  languageOf,
  metaColorScheme,
  highlightVars,
  overflowGivenToViewport,
} from '../css/cascade.js';
import { outOfPlane, transformed } from '../css/transform.js';
import {
  expandedSeparator,
  expandSeparators,
  fullSizeKana,
  fullWidth,
  lowerIn,
  mathAuto,
  tailoredLanguage,
  transformParts,
  upperIn,
} from '../css/text-transform.js';
import { renderedLegend } from './fieldset.js';
import { FRAMES, frameOf, holdsTurnBack, makeFrame } from './writing.js';
import { GUTTERS, gutters } from './gutters.js';
import type { ClassicBars } from './gutters.js';
import type {
  Cascade,
  FirstLetterRules,
  KeptStyles,
  NestedPseudo,
  SelectionStyle,
  ViewportOverflow,
} from '../css/cascade.js';
import type { CollapsedTable } from './collapse.js';
import { quoteAt } from '../css/content.js';
import type { CounterStyles } from '../css/counter-styles.js';
import type { ContentItem } from '../css/content.js';
import type { DrawingUnits, ShapeStyles } from '../css/shapes.js';
import {
  CONTAIN_INLINE_SIZE,
  CONTAIN_SIZE,
  CONTAIN_LAYOUT,
  CONTAIN_PAINT,
  CONTAIN_STYLE,
  FIRST_LINE_INHERITED,
  MARKER_NUMERIC,
  NO_MASK,
  WILL_STACK,
  blockify,
  holdsItems,
  copyStyle,
  densityOf,
  firstLineParent,
  inherit,
  isItemStyle,
  listGradientOf,
  marksInside,
  masked,
  onBaseline,
  urlOf,
  verticalMode,
  selectsNone,
} from '../css/style.js';
import { AUTO, isTransparent } from '../css/values.js';
import { copyComputedStyle } from '../css/style.js';
import { stretches, stretchesByBox } from '../css/stretch.js';
import { passiveValue } from '../css/passive-properties.js';
import { focusableElement } from '../focus.js';
import {
  atDensity,
  concreteSize,
  drawsForeignObjects,
  inlineDrawing,
  svgIntrinsics,
} from '../svg.js';
import type { IntrinsicSize } from '../svg.js';
import type {
  BoxShadow,
  ComputedStyle,
  Gradient,
  GradientImage,
  RubyKind,
} from '../css/style.js';
import { transitionsHold } from '../css/timeline.js';
import type { FilterFunction } from '../css/filter.js';
import type { GridLines } from './grid-lines.js';

export type BoxKind =
  | 'block'
  | 'inline'
  | 'text'
  | 'replaced'
  | 'flex'
  | 'table'
  | 'table-row-group'
  | 'table-row'
  | 'table-cell'
  | 'table-caption'
  | 'marker'
  | 'break';

// What only a few boxes carry lives beside the box rather than in it: a box
// is made for every element and every run of text, and each field on it is
// memory every walk over the tree goes through — fifteen fields more, never
// read, made a document's first paint 6% slower.

/** A list item's marker: its text, a bullet or the item's number, and
 *  where it was laid out. */
export interface Marker {
  text: string;
  layout: TextLayoutLike | null;
  x: number;
  y: number;
  /** Its own style where a `::marker` rule gives it one; the item's where
   *  none does. */
  style: ComputedStyle | null;
  /** The emphasis marks over or under an outside one's characters, from
   *  its layout's origin (`marksOf`), where its style has them. */
  marks?: PlacedMark[] | null;
  /** The image it is, `list-style-image`'s, where that has arrived, at its
   *  size in device pixels — its own, or the one a marker image with none
   *  is given (`Builder._markerImageSize`); its text is then not drawn.
   *  `gap` is the room between it and the content, in device pixels
   *  (`MARKER_IMAGE_GAP`). */
  image?: {
    url: string;
    width: number;
    height: number;
    gap: number;
    /** A gradient `list-style-image` names, drawn across the image's
     *  square in place of a url's pixels. */
    gradient?: Gradient;
  };
  /** Its text is its own — a string `list-style-type`, a `::marker`'s
   *  `content` — and ends at the content's edge, with no gap a number
   *  or a bullet is set apart by. */
  flush?: true;
}

/**
 * The room between a list marker's image and the item's content, in CSS
 * pixels: between the image and the content's edge outside the item, and
 * after the image inside it. CSS 2.1 (12.5.1) leaves where a marker goes
 * to the user agent, and this is Blink's `kCMarkerPaddingPx`
 * (`ListMarker::InlineMarginsForOutside` and `…ForInside`), which WebKit
 * has too. Outside, ours was the gap a bullet has, 0.4em — 16 pixels at
 * 40px text where Chrome has 7 — and inside the space a marker's text ends
 * in, a space's width. Blink writes it into the marker's margins unzoomed,
 * so at a device scale of 2 Chrome's is 7 device pixels; here it is 7 CSS
 * pixels at any scale, so that a page at 2x is the page at 1x doubled.
 */
const MARKER_IMAGE_GAP = 7;

/** An out-of-flow box's static position, as an offset from the box whose
 *  flow it was taken from, which may yet move. */
export interface StaticPosition {
  from: Box;
  x: number;
  right: number;
  y: number;
  /**
   * Where `vertical-lr` put its parent's flow back across (`reflectFrame`):
   * the parent's content top and bottom added, less twice its corner, so
   * that the box, laid out after, goes where its static position is
   * mirrored, by its own block size, as the in-flow boxes beside it were.
   */
  mirror?: number;
  /** For a place in a line, how tall the line is: its rectangle is a point
   *  across and the line down, where a block's is as wide as its line and
   *  of no height (CSS Position 3, 4.4). */
  line?: number;
  /**
   * For a flex box's or a grid's child, the box it is where it would be as
   * the one item in — `from`'s content box or its padding box, whose size
   * is read once its layout is done — and how far along the free room in
   * it its alignment puts it, from the start across and from the top down.
   */
  inside?: {
    box: 'content' | 'padding';
    across: number;
    down: number;
    /** Where it is set instead where it overflows the room, by a `safe`
     *  alignment: the start of the axis (CSS Box Alignment 3, 4.4). */
    safeAcross?: number;
    safeDown?: number;
  };
}

/** The ascent and descent of a decorated inline box's own face. */
export interface InlineDecoration {
  ascent: number;
  descent: number;
}

/**
 * A set of adjoining margins as CSS 2.1 8.3.1 collapses them: the largest
 * positive and the most negative, whose sum is the margin. Kept apart as
 * margins join, because summing at each join is not associative once the
 * signs mix: 2, -4 and 14 collapse to 10, and taken two at a time to 12,
 * and to 8 with a -4 after.
 */
export interface MarginStrut {
  pos: number;
  neg: number;
}

/** A laid-out line inside an inline formatting context. */
export interface LineBox {
  /** Content-box relative, resolved to document coordinates at paint. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** From the line's top — where a text engine's own lines carry theirs
   *  from the top of the layout. */
  baseline: number;
  /**
   * The text on this line, as one or more fragments.
   *
   * More than one whenever an atomic splits the text — `a <img> b` is two
   * fragments of two different `TextLayout`s on one line — which is why this
   * is a list rather than the single layout the common case would suggest.
   */
  texts: LineText[];
  /** Where this line's text sits in the document index, in **code units**. */
  textStart: number;
  textEnd: number;
  /** Atomic items sitting on this line — images, inline-blocks, controls. */
  atomics: AtomicPlacement[];
  /** The inline boxes that open or close on this line, where their own
   *  margin, border and padding sit. */
  edges?: EdgePlacement[];
  /** A `::first-line` style with a background, painted behind the line's
   *  content over its face's height, as an inline box's is. */
  background?: { style: ComputedStyle } & InlineDecoration;
  /** A right-to-left line's `text-indent`, at its right, which `width` leaves
   *  out and a left-to-right line's has in it. */
  indent?: number;
  /** How wide the floats placed at this line's top are, side by side: what
   *  stands beside its content, and so what its content is measured with
   *  where a box is as wide as its content (`intrinsicWidth`). */
  floats?: number;
}

/**
 * One `TextLayout` line, placed on a line box.
 *
 * `drawX`/`drawY` are where the **layout's origin** sits in document
 * coordinates — not where this line sits — because ntk draws a layout, not a
 * line: `layout.draw(ctx, drawX, drawY)` emits every line it holds in one
 * glyph batch, which is exactly the batching that makes a paragraph one
 * composite instead of one per line. So the whole-paragraph case gives every
 * one of its lines the same `drawX`/`drawY` and paint draws it once; the
 * fragment case (text broken around an inline image) gives each fragment a
 * layout holding one line, and each is drawn where it was placed.
 */
export interface LineText {
  layout: TextLayoutLike;
  /** Which of `layout.lines` this fragment is. */
  layoutLine: number;
  /** Where the layout's origin lands, in document coordinates. */
  drawX: number;
  drawY: number;
  /** Document index of this fragment's first and last character, in code
   *  units. */
  textStart: number;
  textEnd: number;
  /** Code-unit offset within the layout's own text that `textStart` maps to,
   *  so a document index can be turned into a caret index in this layout. */
  layoutStart: number;
  /** Where in the layout's text an inline box's edge was laid out as a
   *  spacer: a unit of the layout that is no text of the document's
   *  (`documentOffsetOf`, `layoutOffsetOf`). */
  gaps?: number[];
  /**
   * The spaces `pre-wrap` keeps that this fragment's line ends on, which an
   * engine strips from a line's end as though CSS removed them there: each
   * one's offset in the layout's text and where it is, from the layout's
   * origin, beside the line's end in logical order (`hangPreserved`). They
   * are their inline box's, whose background and border cover them, and
   * the ones before a forced break that fit take room on the line.
   */
  hung?: { at: number; x: number; width: number }[];
  /**
   * How far the line goes on past this text for the collapsible spaces it
   * ends on, which its engine, laying out a piece of a line as a line,
   * stripped: the room they take where more follows them on the line, and
   * none where the line ends on them, since CSS removes them there (CSS
   * Text 3, 4.1.2). They are the text's, in the elements they are in, and
   * `trailRun` is the run they are the end of: whose underline, line
   * through and highlight go on under them. `trailAt` is where the last of
   * them is in the text the layout was made of, which says whose box they
   * are in where they are a run of their own: the engine, stripping them,
   * leaves no run for it.
   */
  trail?: number;
  trailRun?: TextRun;
  trailAt?: number;
  /** What of the text is drawn, from its left to its right, from the
   *  left of its line of the layout (`drawX` and the line's `x`), where `text-overflow` cut a line that turns where it is
   *  drawn (`visualCut`): the rest of its layout is hidden. */
  shown?: [number, number];
  /** Any offset in the layout's own text as a document index — how a run
   *  under the pointer finds the element whose text it is. Per pass: the
   *  layout may be one an earlier pass made (`TextLayoutCache`), and the
   *  document index is this parse's. */
  spans: {
    documentAt(offset: number): number;
    /** The text box an offset's text is, where the layout knows. */
    boxAt?(offset: number): Box | null;
    /** Every document index it answers moved by `by`: a block a layout
     *  keeps, whose text a build of subtrees before it moved
     *  (`shiftLines`). Once in a `pass`, which lines that share it ask of
     *  it each. */
    shiftDocument?(by: number, pass: number): void;
  };
}

export interface AtomicPlacement {
  box: Box;
  x: number;
  y: number;
  /** How far its `vertical-align` raises its baseline above its parent's,
   *  worked out as it joined the line; absent for none, and for `top` and
   *  `bottom`, which the line box's edges place instead. */
  raise?: number;
  /** How many of its line's texts are before it in the document — its
   *  place among them, which paint and the hit test order it by (CSS 2.1
   *  Appendix E, 7.2.1): `line.texts` and `line.atomics` are each in the
   *  document's order, and apart. */
  before: number;
}

/**
 * Where an inline box's own margin, border and padding on one side sit on a
 * line: CSS 2.1 puts the start side's before the box's first fragment and the
 * end side's after its last, taking room on those lines (10.3.1). `x` is the
 * edge's outer side, margin included, and `width` all three.
 */
export interface EdgePlacement {
  box: Box;
  side: 'start' | 'end';
  x: number;
  width: number;
}

/** The slice of ntk's `TextLayout` this renderer reads. Structural for the
 *  reason every other element here types ntk structurally: ntk ships no
 *  declarations and this says what it needs and nothing more. */
export interface TextLayoutLike {
  width: number;
  height: number;
  lines: {
    x: number;
    y: number;
    height: number;
    baseline: number;
    width: number;
    /** Its width with the white space it ends on kept, in the item it
     *  ends: how far it moves the pen where text goes on after it on the
     *  same line. ntk's, from 8.17.0; an engine without it leaves it out. */
    advance?: number;
    ascent: number;
    descent: number;
    start: number;
    end: number;
    runs: {
      x: number;
      width: number;
      start: number;
      end: number;
      /** The span as handed in — a richtext `TextRun`, which is how the
       *  decoration a `<span>` carried reaches the paint pass on the same
       *  object the glyphs did. Optional, with `run`, for the reason
       *  `src/richtext/runs.ts` gives: react-x11's Cocoa engine hands back
       *  a run's geometry and nothing else. */
      span?: TextRun;
      run?: {
        font: { metrics(size: number): { ascent: number; descent: number } };
        size: number;
        direction?: 'ltr' | 'rtl';
      };
    }[];
  }[];
  draw(ctx: unknown, x?: number, y?: number): void;
  caretPosition(index: number): {
    x: number;
    y: number;
    height: number;
    line: number;
  };
  indexAt(x: number, y: number): number;
  /** Whether `maxLines` dropped content — the slow inline path's "did this
   *  segment wrap" question, answered without laying the tail out. */
  truncated?: boolean;
}

/** How many boxes have been made, for a test to count what a build builds
 *  again. */
let boxesMadeCount = 0;
export function boxesMade(): number {
  return boxesMadeCount;
}

/**
 * One box. Fields are assigned rather than passed so the shape stays
 * monomorphic — every box has every field, which is what keeps the property
 * access in the layout and paint loops a fixed offset rather than a
 * megamorphic lookup.
 */
/** The styles made for one box, whose `stretch()`s are set by its edges. */
const STRETCHED = new WeakSet<ComputedStyle>();

/** Give a box a style of its own where its `stretch()`s turn on edges that
 *  are percentages (`css/stretch.ts`): whether it has one. */
export function ownStretch(box: Box): boolean {
  if (STRETCHED.has(box.style)) return true;
  if (!stretchesByBox(box.style)) return false;
  box.style = copyComputedStyle(box.style);
  STRETCHED.add(box.style);
  return true;
}

export class Box {
  kind: BoxKind;
  el: Element | null;
  style: ComputedStyle;
  parent: Box | null = null;
  children: Box[] = [];
  /** What a build of subtrees last marked the box with (`boxMarks`):
   *  built by it, or moved by it in the document's text. */
  mark = 0;

  /** Border-box, in document coordinates, after layout. */
  x = 0;
  y = 0;
  width = 0;
  height = 0;

  /** For an inline box broken around a block in it (CSS 2.1 9.2.1.1), the
   *  sides it goes on from, which have no edge: 1 its start, 2 its end. */
  cut = 0;

  /** Resolved edges — border + padding, per side. */
  borderTop = 0;
  borderRight = 0;
  borderBottom = 0;
  borderLeft = 0;
  padTop = 0;
  padRight = 0;
  padBottom = 0;
  padLeft = 0;
  marginTop = 0;
  marginRight = 0;
  marginBottom = 0;
  marginLeft = 0;
  /** The margin that came out through the box's bottom edge from its last
   *  children, collapsed with its own bottom margin, which is their sum:
   *  kept as a strut for the next sibling's to collapse with. Null where
   *  none came out, which is most boxes. Set by the block layout. */
  bottomStrut: MarginStrut | null = null;
  /** An inline box with a background, a border or a shadow to paint behind
   *  its fragments: the ascent and descent of its own face, the height CSS
   *  paints them over (10.6.1). Set by the inline layout. */
  decoration: InlineDecoration | null = null;
  /** What a percentage `height` resolves against: an absolutely positioned
   *  box's containing block's height, which is known before the box is laid
   *  out (CSS 2.1 10.5). NaN everywhere else, where that height depends on
   *  the content and a percentage is `auto`. */
  percentHeightBase = NaN;
  /** Whether this box last handed its children a percentage base that
   *  was a number: until it does, they hold NaN already, and the next
   *  pass need not visit them to say so again. */
  gavePercentBase = false;
  /** Whether this box's top margin collapsed through its parent's top edge
   *  and was spent placing the parent (CSS 2.1 8.3.1): its own layout puts
   *  it at the parent's content top, and applies no margin again. `2` when
   *  the box is empty and its bottom margin went the same way, so the next
   *  sibling's may have too; `3` for a new formatting context the margin
   *  stopped above, separated from the floats it carries, which sits where
   *  the margins before it end and applies none of its own. Set by the walk
   *  that places the parent, each pass, and read only while every sibling
   *  before it was a `2`. */
  topAbsorbed: 0 | 1 | 2 | 3 = 0;

  /** Text, for a `text` box: already whitespace-processed and transformed. */
  text = '';
  /** This box's slice of the document text index. */
  textStart = 0;
  textEnd = 0;

  /** Lines, for a box that established an inline formatting context. */
  lines: LineBox[] | null = null;
  /** The widest row of floats its lines placed beside none of them, side
   *  by side: what the box is measured with, as a line's floats are
   *  (`LineBox.floats`). */
  floatRow = 0;

  /** A replaced box's intrinsic size and ratio; null on every other box,
   *  which is nearly all of them, so it is one field rather than four. */
  intrinsic: Intrinsic | null = null;
  /**
   * Cached min-/max-content widths, for a table cell and for a box an
   * intrinsic size (`width: fit-content`) sizes. -1 until measured.
   *
   * Intrinsic widths are width-independent by definition, so measuring them
   * per layout pass was this engine breaking its own phase rule — a resize
   * re-probed every cell twice and cost as much as the first layout. The
   * cache lives on the box because the box's lifetime is exactly the
   * invalidation rule: any DOM or style change rebuilds the tree, and a new
   * box starts unmeasured.
   */
  intrinsicMinContent = -1;
  intrinsicMaxContent = -1;
  /** Which layout of the pass this box last had, counted across all boxes:
   *  what tells a layout kept for reuse (`layoutOwn`) from one a probe has
   *  laid over since. */
  layoutSerial = 0;
  /** The compare of builds this box was last copied into
   *  (`ComparedBoxes.stamp`, in the element view), and its row there: a
   *  row is the box's only where the stamp is the compare's. */
  compareStamp = 0;
  compareRow = 0;
  /** How far the walk of the compare that is `compareStamp` got with it:
   *  1 seen, 2 seen and walked into. */
  compareVisit = 0;
  /** What a replaced box is: the resource seam and the control host both
   *  key on this rather than re-reading the tag. */
  replaced: ReplacedKind = 'none';

  /** The marker of a `list-item`, if it generated one. The marker is not a
   *  box: it is not in the flow, nothing can select it (CSS spells that
   *  `::marker`, and no author styles it here), and giving it one would put
   *  a bullet in every copied list. */
  marker: Marker | null = null;
  /** Which of an element's pseudo-elements this box is. Its `el` is null —
   *  it is no element — and its text box's is the element it hangs off, so
   *  a click on a link's generated text or first letter is a click on the
   *  link. A `::backdrop`'s is the sibling before its element's box, and
   *  holds nothing. */
  pseudo:
    | 'before'
    | 'after'
    | 'first-letter'
    | 'backdrop'
    | 'scroll-marker'
    | 'scroll-marker-group'
    | 'scroll-button'
    // a column of a multicol container, which is in no tree
    | 'column'
    | 'details-content'
    | 'default-summary'
    | 'view-transition'
    | 'checkmark'
    | 'picker-icon'
    | 'picker'
    | NestedPseudo
    | null = null;

  /**
   * The bounds of everything this box and its descendants draw, in document
   * coordinates — **ink** bounds, not the border box, because `overflow:
   * visible` lets a child draw outside its parent and a box-rect test would
   * then cull something still on screen. Filled by `computePaintBounds`
   * after layout; the paint pass culls against it.
   */
  boundsX = 0;
  boundsY = 0;
  boundsWidth = 0;
  boundsHeight = 0;

  /**
   * The viewport query over a wide child list, built by `computePaintBounds`
   * past a size threshold: the paintable in-flow children sorted by ink top,
   * with each entry's document-order position and a running maximum of ink
   * bottoms. What it buys is the promise this component makes about tall
   * documents — the cost of a paint is the viewport's, not the document's —
   * because without it every expose walked all N children of a flat
   * document to reject N−20 of them.
   */
  paintIndex: {
    boxes: Box[];
    order: number[];
    prefixBottom: number[];
  } | null = null;
  /** Out-of-flow children in paint order (z-index, then document order),
   *  precomputed so a paint does not filter and sort per box per frame. */
  positionedPaint: Box[] | null = null;
  /** Whether a positioned box is somewhere under this one: what the pass
   *  that gives each stacking context its positioned boxes walks, so that
   *  a subtree with none is not walked at all (`stackLayers`). */
  holdsLayers = false;
  /** The tallest line box under this box — the slack a binary search over
   *  the y-sorted lines needs, since a line's bottom is not monotone. */
  maxLineHeight = 0;

  /**
   * The document range this box's *subtree* covers, in code units. `[0, 0)`
   * for a subtree with no text. Assigned once per build; the selection
   * walks prune on it, which is what keeps "which pixels does this range
   * cover" from touching the ninety-nine paragraphs a selection is not in.
   */
  subtreeTextStart = 0;
  subtreeTextEnd = 0;

  /** Set on a box whose `position` takes it out of flow, so the block pass
   *  can skip it and the positioned pass can find it. */
  outOfFlow = false;
  /** Set on a float, for the same reason. */
  isFloat = false;
  /** Set on a box drawn in its document's top layer (CSS Position 4, 3.1):
   *  an element's whose style says so (`overlay`), and its `::backdrop`'s.
   *  Out of the flow, and nothing around it reaches it — no clip, matrix,
   *  opacity or filter, and no containing block but the viewport's or the
   *  initial one — and painted over everything else, in the order its
   *  element went into the layer (`topLayerBoxes` in `paint.ts`). */
  topLayer = false;
  /** Where an out-of-flow box would have been in the flow it was taken
   *  from — its static position (CSS 2.1 10.3.7, 10.6.4). */
  staticPosition: StaticPosition | null = null;

  /** A table's captions, above and below it: they are in the box's height,
   *  and outside the table's own border and background (CSS 2.1 17.4). */
  captionTop = 0;
  captionBottom = 0;
  /** A table whose borders collapse: the border each segment of its grid
   *  carries, resolved once per build (`collapseTable`). */
  collapsed: CollapsedTable | null = null;
  /** Set on a table whose borders collapse, and on its cells: their border
   *  widths are the halves the collapsing model leaves them, and the table
   *  paints the borders rather than the boxes. */
  bordersCollapsed = false;

  constructor(kind: BoxKind, el: Element | null, style: ComputedStyle) {
    boxesMadeCount += 1;
    this.kind = kind;
    this.el = el;
    // a visited link's colours, which paint alone reads (`css/visited.ts`):
    // the element's style stays the unvisited one, so what a page reads of
    // it is too, and a restyle in place finds this no element's and builds
    this.style = visitedSeen.any ? (VISITED_PAINT.get(style) ?? style) : style;
    if (stretches.any) ownStretch(this);
  }

  append(child: Box): void {
    child.parent = this;
    this.children.push(child);
  }

  /** Content-box left edge, in document coordinates. */
  get contentX(): number {
    return this.x + this.borderLeft + this.padLeft;
  }
  get contentY(): number {
    return this.y + this.borderTop + this.padTop;
  }
  get contentWidth(): number {
    return Math.max(
      0,
      this.width -
        this.borderLeft -
        this.borderRight -
        this.padLeft -
        this.padRight,
    );
  }
  get contentHeight(): number {
    return Math.max(
      0,
      this.height -
        this.borderTop -
        this.borderBottom -
        this.padTop -
        this.padBottom,
    );
  }
  /** Border + padding across, which is what a `border-box` width already
   *  contains and a `content-box` width does not. */
  get horizontalExtra(): number {
    return this.borderLeft + this.borderRight + this.padLeft + this.padRight;
  }
  get verticalExtra(): number {
    return this.borderTop + this.borderBottom + this.padTop + this.padBottom;
  }
  /** What a `content-box` width of the box's own has around it: its border
   *  and its padding, and none of the room its scrollbars take, which comes
   *  out of the content (CSS Overflow 3, 3.2; `gutters.ts`). */
  get setExtraX(): number {
    const gutter = gutters.any ? GUTTERS.get(this) : undefined;
    return gutter
      ? this.horizontalExtra - gutter.left - gutter.right
      : this.horizontalExtra;
  }
  get setExtraY(): number {
    const gutter = gutters.any ? GUTTERS.get(this) : undefined;
    return gutter
      ? this.verticalExtra - gutter.top - gutter.bottom
      : this.verticalExtra;
  }
}

export type ReplacedKind =
  | 'none'
  | 'image'
  | 'input'
  | 'textarea'
  | 'select'
  | 'button'
  /** An `<input type=file>`: its button and what it holds. */
  | 'file'
  | 'checkbox'
  | 'radio'
  /** An `<input type=range>`: a track and a thumb, and no text. */
  | 'range'
  /** A `<meter>` or a `<progress>`: a bar, and none of its content. */
  | 'gauge'
  /** An `<input type=color>`: a well with its colour in it, which the
   *  document draws whether or not the page styles it. */
  | 'color'
  /** An `<audio controls>`: its bar, which the document draws. */
  | 'audio'
  /** An `<iframe>`, `<video>`, `<embed>` or `<canvas>`: what it would
   *  show is never loaded or drawn, so it is a box of its size with nothing
   *  in it. */
  | 'frame'
  /** An inline `<svg>`: a drawing, sized by what it says of its size. */
  | 'svg';

/**
 * Where a control sits on the line, as Chrome sets it: a field, a select
 * or an input button on the baseline of the text it shows, its line in its
 * face centred in its content box — that face's ascent and descent — and a
 * checkbox, a radio button or a range on its border box's bottom, its
 * bottom margin under the line. A `<textarea>` is none of these, and sits
 * on its bottom margin edge as a box that scrolls does, but where
 * `baseline-source` names its first line (`line`, that line's height).
 */
export const CONTROL_BASELINES = new WeakMap<
  Box,
  (InlineDecoration & { line?: number }) | 'border'
>();

function controlBaseline(
  el: Element,
  kind: ReplacedKind,
  style: ComputedStyle,
  options: BuildOptions,
): (InlineDecoration & { line?: number }) | 'border' | null {
  if (kind === 'checkbox' || kind === 'radio' || kind === 'range') {
    return 'border';
  }
  const first =
    kind === 'textarea' &&
    passiveValue(style.passive, 'baseline-source') === 'first';
  if (
    !first &&
    kind !== 'input' &&
    kind !== 'select' &&
    kind !== 'button' &&
    kind !== 'file'
  ) {
    return null;
  }
  // a list box shows rows, and sits on its bottom edge
  if (kind === 'select' && Number(attr(el, 'size') ?? 1) > 1) return null;
  const face = options.faceExtent?.(style) ?? {
    ascent: style.fontSize * 0.8,
    descent: style.fontSize * 0.2,
  };
  if (!first) return face;
  const line = options.lineHeight?.(style) ?? face.ascent + face.descent;
  return { ...face, line };
}

/** A replaced box's intrinsic dimensions, in device pixels. */
export interface Intrinsic {
  /** Its size — or, on an axis `missing` names, the default object size of
   *  300 by 150 CSS pixels that CSS falls back to there (CSS 2.1 10.3.2,
   *  10.6.2). */
  width: number;
  height: number;
  /** The dimensions it lacks: 1 its width, 2 its height. Only an SVG can. */
  missing: number;
  /** Its ratio, width over height, or 0 where it has none: an image's, or
   *  an SVG's from its size or its `viewBox`. */
  ratio: number;
}

/** The `::first-line` style of each block container a rule gives one to,
 *  kept beside the boxes: few documents have any (`BoxTree.firstLine`). */
export const FIRST_LINE = new WeakMap<Box, ComputedStyle>();

/**
 * A box's style on the first line of the block it is in, given its
 * parent's style there (CSS Pseudo 4, 2.1.2): an element's own rules over
 * what it inherits on the line, which takes the properties `::first-line`
 * applies to from `parent` and the rest from its parent's own style.
 */
export type FirstLineStyler = (
  box: Box,
  parent: ComputedStyle,
) => ComputedStyle;

/** The `::selection` of the element a box's text is in, or null for the
 *  palette's highlight (`Cascade.selectionStyle`). */
export type SelectionStyler = (box: Box | null) => SelectionStyle | null;

/** The url of an image generated content put in a pseudo-element: it has
 *  no element of its own to name it (`imageUrlOf`). */
export const CONTENT_IMAGES = new WeakMap<Box, string>();

/** The gradient a replaced box's `content` replaces its element with
 *  (`replacingImage`), which the paint draws in its content box: an image
 *  of no size of its own, so the box is the default object size where its
 *  style gives it none. */
export const CONTENT_GRADIENTS = new WeakMap<Box, GradientImage>();

/** How far `position: relative` moved an inline box (`offsetInline`), how
 *  far each text on a line moved with the boxes it is in, and the lines
 *  holding one: beside the boxes and the lines, since few documents move an
 *  inline box. A moved text's `drawX` and `drawY` are where it is drawn;
 *  its box's decorations are worked out from where it was, and moved by
 *  their own box's offset. */
export const INLINE_OFFSETS = new WeakMap<Box, { x: number; y: number }>();
export const TEXT_SHIFTS = new WeakMap<LineText, { x: number; y: number }>();
export const SHIFTED_LINES = new WeakSet<LineBox>();

/** Of a block's lines, by the array they are, those `position: relative`
 *  or a translation moved something off — a text in a moved inline box, or
 *  an inline-block or an image on it — which is drawn where it went while
 *  the line stays where it was: what the paint's cull of a block's lines
 *  has to look at past the lines the damage meets (`paintLines`). By the
 *  array, so that a layout that makes new lines leaves none of the old. */
export const MOVED_OFF_LINES = new WeakMap<LineBox[], Set<LineBox>>();

/** How far `vertical-align` raised a text above its line's baseline, and an
 *  inline box's own baseline, where it did: beside the lines and the boxes
 *  for the reason the offsets above are. A line holding a raised text is
 *  among `SHIFTED_LINES` too, as its text is off the line's baseline. */
export const TEXT_RAISES = new WeakMap<LineText, number>();

/** The blocks some of whose text casts a shadow (`text-shadow`), and each
 *  list of shadows it casts: the paint pass looks for them in these blocks
 *  and in no other, and their ink reaches as far past the text as the
 *  shadows fall (`computePaintBounds`). */
export const SHADOWED_TEXT = new WeakMap<Box, readonly BoxShadow[][]>();
/** The blocks some of whose text is stroked (`-webkit-text-stroke`), and the
 *  widest pen it is with, half of which is past the glyphs. */
export const STROKED_TEXT = new WeakMap<Box, number>();
export const BOX_RAISES = new WeakMap<Box, number>();

/** And the raise, on one line, of each inline box a `top` or `bottom` box
 *  holds, the box itself among them: that box's baseline is where the
 *  line's edge puts it, which is a different height on every line, so its
 *  background, drawn from its baseline, is put there by line. */
export const LINE_BOX_RAISES = new WeakMap<LineBox, Map<Box, number>>();

/** The face of an inline box with padding above or below its text and
 *  nothing to paint behind it, which has no `decoration`: its fragments
 *  still reach past its lines by the padding, and count in the scrollable
 *  overflow of the block they are in (`computePaintBounds`). */
export const PADDED_FACES = new WeakMap<Box, InlineDecoration>();

/** What `text-fit` scaled a line's text by (`fitLines` in inline.ts),
 *  where it scaled it: what an inline box's fragment on the line measures
 *  its face by (`fittedOn`). */
export const FIT_FACTORS = new WeakMap<LineBox, number>();

/** The table cells wholly in columns `visibility: collapse` took out of
 *  their table (CSS 2.1 17.5.5), which the paint pass leaves out: a cell is
 *  no descendant of its column and inherits nothing from it, so its own
 *  style still says `visible`. */
export const COLLAPSED_CELLS = new WeakSet<Box>();

/** The boxes of `<object>`s and `<embed>`s that show a drawing as a document:
 *  frames that `object-fit` fits at the drawing's own size (`framedDrawingRect`),
 *  where an `<iframe>`'s document has none to be fitted at. */
export const DRAWING_FRAMES = new WeakSet<Box>();
/** And the cells spanning into a column or a row taken out: laid out as
 *  they would have been, placed over what is left of their span, and
 *  clipped to it. */
export const CLIPPED_CELLS = new WeakSet<Box>();

/** The `nowrap` texts whose last space a line may break after: one after it
 *  that wraps collapsed into it, and a line may break where that was, as
 *  its own white space says (CSS Text 3, 4.1.1 and 5.1). The space is held
 *  out of what keeps the text together (`holdNoWrap`), so the engine breaks
 *  after it and hangs it where a line ends on it. */
export const BREAKS_AT_END = new WeakSet<Box>();

/** The boxes after a line-clamp container's clamp point (CSS Overflow 4,
 *  5.3.1): invisible, with all they hold, and no taller than nothing to
 *  the blocks around them. Marked by the layout of the flow they are in,
 *  which leaves them where the last layout put them, and passed over by
 *  paint and the paint bounds. Written through `clampBox` and `unclampBox`. */
export const CLAMPED = new WeakSet<Box>();

/** What a box past a clamp point holds that is positioned against
 *  something outside it, and so is not hidden with it (CSS Overflow 4,
 *  5.3.1: an absolutely positioned box is hidden only where its containing
 *  block is): set by the layout that marks the box `CLAMPED`, and read by
 *  the walks that pass over what a `CLAMPED` box holds. */
export const CLAMP_ESCAPES = new WeakMap<Box, Box[]>();

/** The line-clamp containers, which clip their floats at their content
 *  box's foot rather than holding them, whether or not a clamp point fell
 *  in them (CSS Overflow 4, 5.3.1): set as each is laid out. */
export const CLAMP_CUT = new WeakSet<Box>();

/** Whether a clamp hides a box: it is past a clamp point, or in one that is
 *  and in nothing that escapes it. */
export function pastClamp(box: Box): boolean {
  const path = new Set<Box>();
  for (let at: Box | null = box; at; at = at.parent) {
    if (
      CLAMPED.has(at) &&
      !CLAMP_ESCAPES.get(at)?.some((escaped) => path.has(escaped))
    ) {
      return true;
    }
    path.add(at);
  }
  return false;
}

/** The nearest line-clamp container around a float, which cuts it
 *  (`CLAMP_CUT`), or null. */
export function clampCutAround(float: Box): Box | null {
  for (let at = float.parent; at; at = at.parent) {
    if (at.style.lineClamp !== null) return CLAMP_CUT.has(at) ? at : null;
  }
  return null;
}

/**
 * How many times a box went into `CLAMPED` or came out of it, or went into
 * `CLIPPED_CELLS`: what a layout marks that the order of the layers reads
 * (`gatherLayers`, `clipsFor`), which a layout that leaves this as it found
 * it leaves as it was (`stackAfterLayout`).
 */
export const layerMarks = { moved: 0 };

export function clampBox(box: Box): void {
  if (CLAMPED.has(box)) return;
  CLAMPED.add(box);
  layerMarks.moved += 1;
}

export function unclampBox(box: Box): void {
  if (CLAMPED.delete(box)) layerMarks.moved += 1;
}

export function clipCell(box: Box): void {
  if (CLIPPED_CELLS.has(box)) return;
  CLIPPED_CELLS.add(box);
  layerMarks.moved += 1;
}

/** A grid's tracks as its layout left them, each column's and each row's
 *  start and end from the content box's corner, with the lines of each
 *  axis by number and by name: what an absolutely positioned box's grid
 *  area is found in (CSS Grid 1, 9.1). And the first of its items in
 *  row-major order, where they were placed and not where they were
 *  written, which the grid's own baseline is taken from (10.6): null for a
 *  grid with no item. */
export interface GridTracks {
  cols: [number, number][];
  rows: [number, number][];
  colLines: GridLines;
  rowLines: GridLines;
  first: Box | null;
  /** And the last, which its last baseline is taken from: the last item in
   *  row-major order, or one in its last row aligned by a baseline. */
  last?: Box | null;
  /** For grid lanes, the first item placed in each lane: the container's
   *  baseline is the highest of theirs (CSS Grid 3, 6.5). */
  firsts?: Box[];
  /** And the last in each, the lowest of whose last baselines is its
   *  own. */
  lasts?: Box[];
  /** How wide a grid with no limit on its width is at its narrowest, where
   *  that may be wider than these tracks (`layoutGrid`); else none. */
  atNarrowest: number;
  /** The tracks that stay — `cols` and `rows` without those an `auto-fit`
   *  collapsed — and each item's area in them, as its first column, how
   *  many, its first row and how many: what a gap's rules are drawn along
   *  and broken by (CSS Gap Decorations 1). */
  /** For a grid whose columns run right to left (`direction: rtl`), the
   *  width they are mirrored in: `cols`, and `lanes.cols`, are from the
   *  grid's start edge, its content box's right, and a column at `[a, b]`
   *  is drawn from `mirror - b` to `mirror - a` from its left; none for
   *  one that runs left to right. */
  mirror?: number;
  /** For a subgrid, the axes it takes from its parent, which have no lines
   *  past their ends: a line an absolutely positioned box names past one is
   *  that end (CSS Grid 2, 9). */
  subgridded?: { cols: boolean; rows: boolean };
  /** Under size containment, the content size the grid comes to as though
   *  it held no items (CSS Containment 2, 3.2): its tracks sized with
   *  nothing in them, and the gaps between, where its
   *  `contain-intrinsic-size` gives it none (`intrinsicWidth`,
   *  `finishHeight`). */
  empty?: { width: number; height: number };
  lanes: {
    cols: [number, number][];
    rows: [number, number][];
    areas: [number, number, number, number][];
    /** Whether each row's greatest size is a length, which a break in it
     *  makes no taller. */
    heldRows?: boolean[];
    /** The item each area is, which `grid-rows` and `grid-columns` read in
     *  the order their areas are (`inReadingOrder`). */
    items: Box[];
    /** In a grid lanes container, where the placement put each item down
     *  its lanes, as the start and end of its area there, its hole after it
     *  taken in, from the fill start; and how those places are drawn: the
     *  stacking gap, `range` they are mirrored in where the lanes fill from
     *  their far edge (`reverse`), the alignment `shift` after that, and
     *  the width the result is mirrored in where the stacking axis runs
     *  right to left. What a gap's rules are drawn by (CSS Gap Decorations
     *  1, 3.1.1). */
    stack?: {
      areas: [number, number][];
      gap: number;
      range: number;
      reverse: boolean;
      shift: number;
      mirror?: number;
      /** Each item's border box down its lanes as they are seen, where it
       *  starts and how long it is, in one piece whatever columns broke. */
      seen: [number, number][];
      /** Whether the lanes are its rows. */
      rows: boolean;
    };
  };
}
export const GRID_TRACKS = new WeakMap<Box, GridTracks>();

/** A line of a flex box that draws rules in its gaps: its items, in the
 *  order they are laid out; how far each one's margin box starts from the
 *  line's start across it, which an alignment there leaves room before; and
 *  how large the line is across. */
export interface FlexLine {
  items: Box[];
  leads: number[];
  size: number;
}

/** The lines of a flex box whose gaps draw rules, in the order they are
 *  laid out, for those rules (CSS Gap Decorations 1, 3.1): what is on a
 *  line says nothing of how large `align-content` made it. */
export const FLEX_LINES = new WeakMap<Box, FlexLine[]>();

/** The width of the area a grid item, or an item of grid lanes, was last
 *  laid out in: its containing block's (CSS Grid 1, 6.2), which its
 *  relative offsets' percentages across are of (`relativeWidthBase`). */
export const GRID_AREA_WIDTH = new WeakMap<Box, number>();

/** A multicol container's rows of column boxes as its layout left them
 *  (CSS Multi-column 1, 3): one row, or one between each two boxes that
 *  span the columns, each its top and height from the content box's top
 *  and the left of each column that holds something from its left, with
 *  their width — where the rules between them are drawn. */
export interface ColumnRow {
  top: number;
  height: number;
  lefts: number[];
  width: number;
  /** Every column of the row, those that hold nothing as well, which
   *  `rule-visibility-items: all` draws rules between: how many, the left
   *  of the first, and how far each is from the one before. Not a list of
   *  them: a page asks for any number of columns. */
  every: { count: number; left: number; step: number };
  /** The rows of columns `column-wrap` made together share this, which
   *  the row gaps between them are of, and a row rule is drawn in. */
  wrap?: object;
  /** How many of those there are, from the start of the line: balanced
   *  columns are as many as hold something, which `every` may count past,
   *  and a container whose columns are filled has all it asks for. */
  exists?: number;
  /** Whether it is the rest of the row before, which a column about the
   *  container ended in the middle of: no gap is between the two. */
  goesOn?: boolean;
}
export const COLUMN_BOXES = new WeakMap<Box, ColumnRow[]>();

/** A flex or grid box's children in the order it lays them out and paints
 *  them, `order` first and the document's after it (CSS Flexbox 5.4, CSS
 *  Grid 1 6.3), where `order` moves any: an absolutely positioned child's
 *  is 0. */
export const PAINT_ORDER = new WeakMap<Box, Box[]>();

/**
 * Put a flex or grid box's items in order-modified document order — by
 * `order`, and in the document's where two have the same (CSS Flexbox 5.4)
 * — which flex lays them out in and grid places them in (CSS Grid 1, 7.7
 * and 8.5), and keep its children in it for paint and the hit test, as a
 * flex item and a grid item are painted (CSS Flexbox 5.4, CSS Grid 1
 * 6.5).
 */
export function inOrder(box: Box, items: Box[]): void {
  if (items.every((item) => item.style.order === 0)) {
    PAINT_ORDER.delete(box);
    return;
  }
  items.sort((a, b) => a.style.order - b.style.order);
  keepPaintOrder(box);
}

/** A box's children in `order`, kept for paint and the hit test. */
function keepPaintOrder(box: Box): void {
  PAINT_ORDER.set(
    box,
    [...box.children].sort((a, b) => orderOf(a) - orderOf(b)),
  );
}

/** A child's `order`, which an absolutely positioned one takes as 0 when
 *  it is painted among the items. */
function orderOf(box: Box): number {
  return box.outOfFlow || box.kind === 'text' ? 0 : box.style.order;
}

/** The blocks that broke an inline box in pieces, under its first piece
 *  (`breakAround`): a relative offset of the box moves them too (CSS 2.1
 *  9.2.1.1), though they stand outside it, and its rect takes them in, as
 *  a browser's does (`elementRect`). */
export const CUT_BLOCKS = new WeakMap<Box, Box[]>();

/** The inline box each of those blocks broke, the nearest one around it,
 *  by its first piece (`breakAround`): in the tree the block stands beside
 *  the box, but it is in it, and the box is in the chain of its containing
 *  blocks (`containingParent`). */
export const BROKEN_BY = new WeakMap<Box, Box>();

/** The pieces after the first of an inline box broken around blocks, under
 *  the first (`breakAround`): a sticky one moves as one box, by what all of
 *  it comes to (`applyRelativeOffsets`), and its first piece moves the rest. */
export const CUT_PIECES = new WeakMap<Box, Box[]>();

/** The first piece of the box each later piece is of (`breakAround`): what
 *  is positioned in a later piece is in all of the box, whose containing
 *  block runs from its first piece to its last (`inlineContainingBlock`). */
export const CUT_HEAD = new WeakMap<Box, Box>();

/** How large a sticky inline box's rect is (`setStickyRect`), beside it: a
 *  box of any size paints as a rectangle, and one here was filled with its
 *  background over its text. Its `x` and `y` are where the rect stands, and
 *  no box but a sticky inline one with a fragment has an entry. */
export const STICKY_SIZES = new WeakMap<
  Box,
  { width: number; height: number }
>();

/** Where a block that clearance moved below the floats would have stood
 *  without it, its border edge's top (CSS 2.1 9.5.2): a browser's
 *  fragment of an inline box around such a block starts there, and takes
 *  the clearance in (`elementRect`). Only the blocks that had clearance. */
export const CLEARED_FROM = new WeakMap<Box, number>();

/** Where a float the columns pushed to the next column's top would have
 *  started without the push, its margin box's top (`pushedToNextColumn`):
 *  the room between is the strip's to break in, and no part of what the
 *  float is in starts with it. Only the floats so pushed. */
export const PUSHED_FROM = new WeakMap<Box, number>();

/**
 * One piece of a block that a column break falls inside (CSS Multi-column
 * 1): its border box in one column, as far as the box goes in it, and where
 * the whole box would stand there — the box its background and its borders
 * are drawn as, cut to the piece (`box-decoration-break: slice`).
 */
export interface ColumnPiece {
  x: number;
  y: number;
  width: number;
  height: number;
  /** The top of the whole box, in this column, and its height. */
  wholeY: number;
  wholeHeight: number;
  /** Whether it is a whole box of its own, its edges cloned at the breaks
   *  it is cut at (`box-decoration-break: clone`). */
  cloned?: boolean;
  /** For such a piece, how far down its content stands from where it would
   *  in a piece that clones nothing: its top is the piece's own, and not
   *  the whole box's. What the box holds is placed by the whole box's. */
  unclone?: number;
}

/** The pieces of each block a column break falls inside, in the order of
 *  the columns. The block's own rect is what takes them all in, as a
 *  browser's bounding rect of it is. */
export const COLUMN_PIECES = new WeakMap<Box, ColumnPiece[]>();

/** What `text-box-trim` took off a line's end where it is the last of the
 *  box it trims (`trimTextBox`): room past the box the line still reaches
 *  into, and no overflow of a scroll container's. */
export const END_TRIMMED = new WeakMap<LineBox, number>();

/** And what it took off a line's start where it is the first of the box it
 *  trims: a box trims a line no box in it trimmed already, on either side,
 *  since the innermost trim wins (CSS Inline 3, 5.1). */
export const START_TRIMMED = new WeakMap<LineBox, number>();

/** The lines of a box that columns took apart: they are not one under
 *  another, and a search that counts on their tops rising reads them all
 *  instead. */
export const COLUMN_LINES = new WeakSet<LineBox[]>();

/**
 * The rows of a text's layout that are in the text's own column, from the
 * layout's origin, where the layout's lines went to more than one: a layout
 * is drawn whole, so it is drawn once for each column, there, and clipped
 * to the rows that are that column's. One object for all the texts of a
 * layout in a column, which is what tells a draw of it from another.
 */
export const COLUMN_ROWS = new WeakMap<
  LineText,
  { top: number; bottom: number }
>();

/** Whether any layout has broken a box between columns: what the walks
 *  that would ask the three maps above of every box ask first. */
export const columned = { any: false };

/** What the document's rules give the elements inside an inline `<svg>`
 *  (`Cascade.shapeStyles`), null where they give none. */
export type ShapeStyler = (box: Box) => ShapeStyles | null;

/** A `<mask>`'s `mask-type` as the document's rules give it, which
 *  `maskDrawing` composites it by; null where they give it none. */
export type MaskTyper = ((mask: Element) => 'alpha' | 'luminance' | null) & {
  /** And what they give the mask and all it holds: the styles of the
   *  drawing it is in, which its drawing for a mask layer is drawn with
   *  (`maskDrawing`). */
  shapes?: (mask: Element) => ShapeStyles | null;
  /** Lets go of what was answered for a drawing whose text is set in a
   *  family the document names, as a face arrives; whether there was any. */
  forgetFamilies?: () => boolean;
};

/** What `BoxTree.shapeStyler` answered for each drawing's box it has been
 *  asked of, which are the ones painted: a box restyled where it is has
 *  its answer put here again (`HtmlViewNode._hoverInPlace`). */
export const SHAPE_STYLES = new WeakMap<Box, ShapeStyles | null>();

/** The content box a drawing's shapes were placed in, where one is placed
 *  by the viewport it makes (`ShapeAnimations.readsViewport`): in another,
 *  they are asked for again. */
const SHAPES_PLACED_IN = new WeakMap<Box, readonly [number, number]>();

/** The device pixels a user unit of an inline drawing's is, by its box: the
 *  document's scale and the box's zoom, as it was built. What it paints
 *  past its box is worked out from it (`SvgDrawing.reach`). */
export const DRAWING_SCALE = new WeakMap<Box, number>();

/** The element that stands for a customizable select's picker where a
 *  scroll container is known by its element (`scrollElementOf`), by the
 *  picker's box, and by its select, which it is kept for. Nothing of a
 *  page's ever sees one. */
export const PICKER_SCROLLS = new WeakMap<Box, Element>();
const PICKER_ELEMENTS = new WeakMap<Element, Element>();

/** The pseudo-elements whose box may be a scroll container, as an element's
 *  may (CSS Overflow 3, 3.1): generated content, and a scroll marker group,
 *  which follows its active marker. */
const SCROLLING_PSEUDOS = new Set<Box['pseudo']>([
  'before',
  'after',
  'scroll-marker-group',
]);

/** Whether a box is a pseudo-element's that may scroll. */
export function pseudoScrolls(box: Box): boolean {
  if (!SCROLLING_PSEUDOS.has(box.pseudo) || !GENERATED_FROM.has(box)) {
    return false;
  }
  pseudoScrollers.any = true;
  return true;
}

/** What a scrolling pseudo-element's offset is kept by: one stand-in an
 *  element and a pseudo-element, as a picker has (`PICKER_SCROLLS`), and
 *  whose it is. `any` is whether any box was found to scroll so. */
const PSEUDO_ELEMENTS = new WeakMap<Element, Map<string, Element>>();
const PSEUDO_OF = new WeakMap<Element, { of: Element; pseudo: string }>();
export const pseudoScrollers = { any: false };
export function pseudoScrollElement(box: Box): Element {
  const of = GENERATED_FROM.get(box)!;
  const pseudo = box.pseudo!;
  let kept = PSEUDO_ELEMENTS.get(of);
  if (!kept) PSEUDO_ELEMENTS.set(of, (kept = new Map()));
  let el = kept.get(pseudo);
  if (!el) {
    el = new Element(`-rx-${pseudo}`, {});
    el.parent = of;
    kept.set(pseudo, el);
    PSEUDO_OF.set(el, { of, pseudo });
  }
  return el;
}

/** Whose scrolling pseudo-element a stand-in is for, or null for what is no
 *  stand-in. */
export function pseudoScrollOf(
  el: Element,
): { of: Element; pseudo: string } | null {
  return pseudoScrollers.any ? (PSEUDO_OF.get(el) ?? null) : null;
}
/** The customizable selects whose picker the last build drew in the top
 *  layer. */
const PICKERS_ON_TOP = new WeakSet<Element>();

/** The element a pseudo-element's box is generated from, which has no
 *  element of its own (`Box.pseudo`): whose the images its styles name are,
 *  when the host is asked for them. */
export const GENERATED_FROM = new WeakMap<Box, Element>();

/** Each `::scroll-button()`'s box, by its logical direction: what a press
 *  on it scrolls its element by a page in (`activateScrollControlAt`). */
export const SCROLL_BUTTON_OF = new WeakMap<Box, string>();

/**
 * A scroll container's `::scroll-marker-group`, by the scroller's box
 * (`_scrollMarkers`). The group is the scroller's sibling and holds a marker
 * of each element in the scroller, so a build of something in the scroller
 * leaves it as it was: such a build is widened to the scroller
 * (`insideMarkerScroller`), whose build makes the group again.
 */
const MARKER_GROUPS = new WeakMap<Box, Box>();
/** The boxes that have a box of their element's beside them: its
 *  `::scroll-button()`s or its `::scroll-marker-group`, which a build of the
 *  element alone would leave where they are (`canRebuild`). */
const HAS_BESIDE = new WeakSet<Box>();
/** The column a `::column::scroll-marker`'s box is of, by its stand-in
 *  (`columnElement`): everything else has it for its container's. */
const COLUMN_MARKERS = new WeakMap<Box, Element>();
/** The multicol containers whose columns have markers, each with the scroll
 *  container whose group holds them, as the last build found them. */
export const COLUMN_MARKED = new WeakMap<Element, Element>();
/** How many columns the last layout of each of them came to, which is how
 *  many markers a build makes: none before there is one. */
export const COLUMN_COUNTS = new WeakMap<Element, number>();

/** The element a `::scroll-marker`'s box is the marker of, a column's being
 *  its column's stand-in. */
export function markerOrigin(marker: Box): Element | undefined {
  return COLUMN_MARKERS.get(marker) ?? GENERATED_FROM.get(marker);
}

/** Whether any build has made a `::scroll-marker-group`, which nearly no
 *  document has: what keeps `insideMarkerScroller` from walking up. */
let markerGroupsMade = false;

/** Whether a tree may hold a scroll control, a `::scroll-button()` or a
 *  `::scroll-marker`, which a page with none asks before a hit test. */
export function mayHoldScrollControls(tree: BoxTree): boolean {
  return markerGroupsMade || !!tree.scrollButtons;
}

/**
 * The `::scroll-marker-group`s of a tree, each with the elements whose
 * `::scroll-marker` it holds, in its order: the groups of a carousel whose
 * active marker the element view works out (`noteScrollMarkers`). None
 * where no build has made one.
 */
export function scrollMarkerGroupsIn(root: Box): Element[][] {
  return scrollMarkerGroupBoxes(root).map((g) =>
    g.markers.map((m) => markerOrigin(m)!),
  );
}

/** A `::scroll-marker-group`'s box, the scroll container it is of, and the
 *  boxes of the markers in it that have an element. */
export interface MarkerGroupBoxes {
  scroller: Element;
  group: Box;
  markers: Box[];
}

/** The `::scroll-marker-group`s of a tree as boxes (`scrollMarkerGroupsIn`),
 *  each with a marker at least. */
export function scrollMarkerGroupBoxes(root: Box): MarkerGroupBoxes[] {
  if (!markerGroupsMade) return [];
  const out: MarkerGroupBoxes[] = [];
  const walk = (box: Box): void => {
    for (const child of box.children) {
      if (child.pseudo === 'scroll-marker-group') {
        const scroller = GENERATED_FROM.get(child);
        // in its frame where it is a vertical flow's (`makeFrame`)
        const within = FRAMES.get(child) ?? child;
        const markers = within.children.filter(
          (m) => m.pseudo === 'scroll-marker' && GENERATED_FROM.has(m),
        );
        if (scroller && markers.length) {
          out.push({ scroller, group: child, markers });
        }
      } else walk(child);
    }
  };
  walk(root);
  return out;
}

/** Which side of its box a scroll container's `::scroll-marker-group` goes
 *  on (CSS Overflow 5, 3.1), or null for an element that has none: one that
 *  asks for none, or whose overflow is `visible`. */
export function markerGroupSide(
  el: Element,
  style: ComputedStyle,
): 'before' | 'after' | null {
  const side = style.passive['scroll-marker-group']?.split(' ')[0];
  if (side !== 'before' && side !== 'after') return null;
  // the root element's is the viewport's, which always scrolls
  if (isRootElement(el)) return side;
  if (style.overflowX === 'visible' && style.overflowY === 'visible') {
    return null;
  }
  return side;
}

/** Whether a box of a style is the containing block of the fixed boxes in
 *  it, or of the absolute ones (`containsOutOfFlow`, which asks a box). */
function placesInIt(style: ComputedStyle, fixed: boolean): boolean {
  return (
    (!fixed && style.position !== 'static') ||
    (style.display !== 'inline' && transformed(style)) ||
    (style.contain & (CONTAIN_LAYOUT | CONTAIN_PAINT)) !== 0 ||
    style.filter !== null ||
    style.backdropFilter !== null
  );
}

/** Whether `el` is in a scroll container that has a `::scroll-marker-group`
 *  (`MARKER_GROUPS`), as a build of it would leave the group's markers as
 *  they were. */
function insideMarkerScroller(
  el: Element,
  firstBoxes: ReadonlyMap<Element, Box>,
): boolean {
  if (!markerGroupsMade) return false;
  for (let at = flatParentOf(el); at; at = flatParentOf(at)) {
    const box = firstBoxes.get(at);
    if (box && MARKER_GROUPS.has(box)) return true;
  }
  return false;
}

/** The elements a build has given a `::before` or an `::after`, whatever
 *  anonymous box the fix-up put it in, or a `display: contents` left it
 *  with no box of its element's to be found under. */
export const GENERATED_ON = new WeakSet<Element>();

/** A `::before`'s or an `::after`'s own style where it is `display:
 *  contents`, by the box its content is in (`contentsStyle`), whose own
 *  style is the inherited half of this one. */
const UNBOXED = new WeakMap<Box, ComputedStyle>();

/** The style of the pseudo-element a box was generated for, which is what
 *  runs its animations and starts its transitions: the box's own, but where
 *  that is less than the pseudo-element's (`UNBOXED`). */
export function generatedStyle(box: Box | null): ComputedStyle | null {
  return box && (UNBOXED.get(box) ?? box.style);
}

/** What came before a block among its parent's children (`ranBefore`). */
const RAN_INLINE = 1;
const RAN_OUT = 2;

/**
 * For a box whose children the fix-up wrapped (`fixUpOwn`), where it holds
 * blocks and inline-level content both: the first block in the flow among
 * them with inline-level content before it, as they were built — white
 * space the wrap then dropped among it — and the first with a float or a
 * box out of the flow before it, which is wrapped where anything is. What a
 * tail after a block is fixed up as coming after (`ranBefore`); each holds
 * for every block after it, since what came before only grows. A box the
 * fix-up did not wrap has no entry, and its children are as they were
 * built, none of them inline-level where one is a block. Noted in the
 * wrap's own loop, and not on every box or in the loop every box's
 * children go through: two fields more on a box were a fiftieth of a
 * document's first paint. Noted in every build, a stream's chunk's or
 * not: a script's child put in or taken out builds a tail too
 * (`ChangeScope.ends`), and where a build of a document handed over whole
 * had noted nothing, Apple's pages, which put their dialogs at the end of
 * a `<body>` with a wrap in it, built the whole page for each.
 */
const RAN_FROM = new WeakMap<Box, RanFrom>();

/** One read of a counter, `counters()`'s of all its instances, or of the
 *  depth of the quotes open (`QUOTE_DEPTH`): what is in scope, in the order
 *  a build read it. */
interface CounterRead {
  name: string;
  value: number | number[];
}

/** No counter's name: a read of the depth of the quotes open. */
const QUOTE_DEPTH = '"';

/** No counter's name: what is read of all there is around a subtree, which
 *  no element around it makes (`CounterScopes.outside`). */
const EVERYWHERE = '';

/** What each box read of the counters and the quotes around it as it was
 *  built, which a build of a subtree that counts as this one did reads
 *  again where it cannot work it out (`CounterScopes.detach`). A list item
 *  numbers from what is before it, which nothing a build of it apart knows,
 *  and its number is what its last build found. */
const COUNTER_READS = new WeakMap<Box, CounterRead[]>();

interface RanFrom {
  inline: Box | null;
  out: Box | null;
}

/** What the fix-up saw before `block` among `holder`'s children, as
 *  `RAN_INLINE` and `RAN_OUT`; -1 where `block`, or a box `RAN_FROM` names,
 *  is no longer among them. */
function ranBefore(block: Box, holder: Box): number {
  const kids = holder.children;
  const at = kids.indexOf(block);
  if (at < 0) return -1;
  const from = RAN_FROM.get(holder);
  if (!from) {
    for (let i = 0; i < at; i += 1) {
      const kid = kids[i];
      if (kid.outOfFlow || kid.isFloat) return RAN_OUT;
    }
    return 0;
  }
  let bits = 0;
  for (const [first, bit] of [
    [from.inline, RAN_INLINE],
    [from.out, RAN_OUT],
  ] as const) {
    if (!first) continue;
    const index = kids.indexOf(first);
    if (index < 0) return -1;
    if (index <= at) bits |= bit;
  }
  return bits;
}

/**
 * Where the document's text had got to once the builder had built `box`'s
 * element and ended its line (`_endLine`): what a tail after a block starts
 * from, and where the text of all a holder holds ends (`tailRoot`). The end
 * of the last text the tree's ranges say is at or before the end of the box
 * (`assignSubtreeRanges`, `textBefore`), and past it what the fix-up took
 * out of the box right there — a grid's white space, a run's start under
 * `white-space: pre` — which is the document's text where the builder
 * pushed it, and in no box's range: a dropped text keeps its parent, and
 * the list of text boxes keeps it (`subtreeRoot` reads it so too). -1 where
 * such a text is not the box's and it holds none of its own, which says
 * nothing of whether the text is before it or after. Worked out, where a
 * tail needs it, and not noted as each box is built: on every box, two
 * fields more were a fiftieth of a document's first paint, and in a map a
 * fiftieth of every build of it.
 */
function textAfterBox(box: Box, textBoxes: readonly Box[]): number {
  const own = box.subtreeTextEnd > box.subtreeTextStart;
  let end = own ? box.subtreeTextEnd : textBefore(box);
  if (end === null) return -1;
  for (let k = textBoxAt(textBoxes, end); k < textBoxes.length; k += 1) {
    const next = textBoxes[k];
    if (next.textStart !== end) break;
    if (next.textEnd === next.textStart) continue;
    // the next text the tree holds comes after the box
    if (inTree(next)) break;
    let held = false;
    for (let at = next.parent; at && !held; at = at.parent) held = at === box;
    if (!held) return own ? end : -1;
    end = next.textEnd;
  }
  return end;
}

/**
 * What a view transition's tree is built from (CSS View Transitions 1,
 * 3.4): the style of its root, and for each name a group, an image pair
 * and an old and a new image — an image's style and the size of the
 * element it shows, its natural size; null for one the transition has
 * not got, or that is not displayed.
 */
export interface TransitionTree {
  style: ComputedStyle;
  groups: {
    name: string;
    /** The name whose group-children this group is in, or null for the
     *  tree's root (CSS View Transitions 2, 3.3). Its container comes
     *  before it. */
    parent: string | null;
    /** Its `::view-transition-group-children()`, where a group nests in
     *  it. */
    children: ComputedStyle | null;
    group: ComputedStyle;
    pair: ComputedStyle;
    old: TransitionImageBox | null;
    new: TransitionImageBox | null;
  }[];
}

export interface TransitionImageBox {
  style: ComputedStyle;
  width: number;
  height: number;
  /** Where what it shows was drawn, from its corner, which is past its box
   *  where its element's ink was. */
  ink: { x: number; y: number; width: number; height: number } | null;
}

/** Each box of a view transition's tree, by the pseudo-element it is as
 *  its styles are keyed: `view-transition`, `view-transition-group(a)`… */
export const TRANSITION_KEYS = new WeakMap<Box, string>();
/** The `::view-transition` box of a transition started on an element, by
 *  the element's box, which may hold it in an anonymous block. */
export const SCOPE_TREES = new WeakMap<Box, Box>();

/** The style a box of a view transition's tree has, where the box is laid
 *  out by another: `::view-transition`, against the snapshot containing
 *  block (absolute, static or relative), which is the viewport's, and so
 *  laid out fixed — the author's `position` stays here for
 *  `getComputedStyle`. */
export const TRANSITION_STYLES = new WeakMap<Box, ComputedStyle>();

/** The box of a view transition's old or new image, by what it shows. */
export const TRANSITION_IMAGES = new WeakMap<
  Box,
  {
    name: string;
    which: 'old' | 'new';
    scope: Element;
    ink: TransitionImageBox['ink'];
  }
>();

/** The blocks that broke an inline box under full opacity in pieces, and
 *  the opacity they take from it — from each such inline box around them,
 *  multiplied. They stand outside it (CSS 2.1 9.2.1.1) and are still its
 *  content, which its opacity fades as a group: a green square in a
 *  `<span style="opacity: .5">` was drawn at full strength. */
export const FADED_BLOCKS = new WeakMap<Box, number>();

/**
 * How much the inline boxes from `box` out to their block fade what is in
 * them, their opacities multiplied: 1 where none is under full opacity, as
 * nearly none is. What an inline box holds is drawn on its block's lines —
 * its text, its background and borders, the inline-blocks and images on
 * them — and not in its own paint, which no group of its could hold, so
 * each of those is drawn faded by the boxes around it. In the styles
 * `styles` has for the boxes it names: a restyle's, before it is made.
 */
export function inlineFade(
  box: Box | null,
  styles?: ReadonlyMap<Box, ComputedStyle>,
): number {
  // one faded as a group, on its own, holds what is in it at full strength,
  // and is in no box that is faded
  if (box?.kind !== 'inline' || groupFades(box, styles)) return 1;
  // the outermost first, as the layout multiplies them going in
  // (`collect`): a product taken in another order may differ in its last
  // bit, and the colour rounded from it with it, which a run's colour is
  // compared by
  return (
    inlineFade(box.parent, styles) * (styles?.get(box) ?? box.style).opacity
  );
}

/** How much the inline boxes around a run of text fade it (`inlineFade`),
 *  where `box` is whose the run is: the ones a text box is in, or a bidi
 *  control's own, which an inline box's text is wrapped in — and none for
 *  a block's, which is no inline box's content but its own. */
export function textFade(
  box: Box,
  styles?: ReadonlyMap<Box, ComputedStyle>,
): number {
  return inlineFade(
    box.kind === 'text' || box.kind === 'break' ? box.parent : box,
    styles,
  );
}

/** What the builder produced, plus the document-wide text it indexed. */
/** The first box of each element that is a size container, in a tree as
 *  it was built. */
export function containerBoxes(
  root: Box,
  /** What a drag's layout set aside, which is the tree's for as long as it
   *  lives and in no walk down `children` (`asideOf`). */
  aside: ReadonlyMap<Box, Box[]> | null = null,
  /** The HTML its drawings hold, whose boxes are in trees of their own. */
  foreign: BoxTree['foreign'] = undefined,
): Map<Element, Box> {
  const out = new Map<Element, Box>();
  const stack: Box[] = [root];
  if (foreign) for (const { tree } of foreign.values()) stack.push(tree.root);
  while (stack.length) {
    const box = stack.pop()!;
    if (
      box.el &&
      (box.style.containerType !== 'normal' ||
        box.style.scrollStateContainer ||
        box.style.anchoredContainer) &&
      box.pseudo === null &&
      !out.has(box.el)
    ) {
      out.set(box.el, box);
    }
    const children = aside?.get(box) ?? box.children;
    for (let i = children.length - 1; i >= 0; i -= 1) {
      stack.push(children[i]);
    }
  }
  return out;
}

/** A text node of the document, and the code units of the document's text
 *  it came to: `[start, end)`. */
export interface TextSource {
  node: Text;
  start: number;
  end: number;
}

export interface BoxTree {
  root: Box;
  /** The document's text as it will be drawn, which is what `textContent()`
   *  answers and what a copy puts on the clipboard. */
  text: string;
  /** Text boxes in document order — the selection binary-searches this. */
  textBoxes: Box[];
  /** Each of the document's text nodes that came to text, in document
   *  order, with the code units of the document text it came to: what a
   *  point in the DOM is found in the text by, and a place in the text in
   *  the DOM (`dom-text.ts`) — a page's selection and its ranges' rects. */
  textNodes?: TextSource[];
  /** The text no selection takes, where `user-select` is `none` — generated
   *  content's, unless a rule says otherwise: sorted, disjoint `[start,
   *  end)` pairs of code units, flat. Empty in most documents. */
  unselectable: readonly number[];
  /** The styles text is set in, each once: the faces a host warms before
   *  laying the text out, found here rather than by walking `textBoxes`
   *  again after every build. */
  textStyles: Set<ComputedStyle>;
  /** Each element the build gave a style, with it and whether its parent
   *  was a flex container: what a pointer move restyles an element from
   *  where it did not change the rest (`HtmlViewNode._hoverInPlace`). */
  styles: Map<Element, StyleEntry>;
  /** Each size container's box (`container-type`), where some style read
   *  one's size: what a layout measures the containers by
   *  (`HtmlViewNode._containersMoved`), and a read between layouts
   *  (`_laidOutSize`). Taken as the tree is built, or as a read first asks
   *  of a tree built before one did, down what a layout set aside from the
   *  root's walk. */
  containers?: Map<Element, Box>;
  /** Every replaced box that needs a real widget, in document order. */
  controls: Box[];
  /** Every `<video>`'s box, in document order: what a player may be
   *  mounted over (`media.ts`). */
  media: Box[];
  /** Every `<audio>`'s box that shows its controls, in document order, for
   *  their bar (`audioBarsOf`). */
  audio: Box[];
  /** Every `<iframe>`'s, `<canvas>`'s and `<embed>`'s box, in document
   *  order: what a host may mount its own content over (`renderEmbedded`,
   *  `media.ts`). */
  embedded: Box[];
  /** Every box carrying an `href`, for click and hover. */
  links: Box[];
  /** Every box of an element whose markup makes it focusable — a link, a
   *  control, a summary, a `tabindex` — in document order, controls
   *  included: the order Tab goes through it in (`focus.ts`). */
  /** And the box of each inline drawing, which may hold some of its own
   *  (`drawnFocusables`). */
  focusables: Box[];
  /** The style of an anonymous box under a parent's (`anonymousStyles`):
   *  the one the fix-up gave each it made, and what such a box takes when
   *  its parent's style changes where it is (`HtmlViewNode._hoverInPlace`). */
  anonymous: AnonymousStyle;
  /** Every box with a `background-image`, a border image or a mask image,
   *  an element's or a pseudo-element's, for the host to be asked for: a
   *  document has a handful, and finding them was a walk over every box
   *  after every build. */
  backgrounds: Box[];
  /** Every image generated content names, the element whose
   *  pseudo-element names it, for the host to be asked for, and whether its
   *  size was known when the box was built. */
  contentImages: ContentImage[];
  /** Every `<img>` box built before its image's size was known — at the
   *  size its element's attributes say, or the image it showed before —
   *  and what an image arriving is checked against, since one that sizes
   *  nothing anew changes no box (`HtmlViewNode._imageArrived`). One its
   *  header sized while its pixels decode waits for none. */
  awaiting: Box[];
  /** Every image's box, in document order, laid out or set aside: what an
   *  image that shows another source takes its size into
   *  (`HtmlViewNode._showInPlace`). */
  images: Box[];
  /** Every element whose box is another kind once its image is in — an
   *  `<object>`, an `<embed>`, a `<video>`'s poster, an image button —
   *  built before it was. */
  awaitingKind: Element[];
  /** Whether any box is relatively positioned: where none is, layout skips
   *  the walk that moves them. */
  relative: boolean;
  /** Whether any box is turned out of the plane (`outOfPlane`): where none
   *  is, no layer is offered for one (`HtmlViewNode.sprites`), and nothing
   *  looks. A restyle in place that turns one sets it too. */
  tilted: boolean;
  /** Whether any box is the root of a flow in a vertical writing mode,
   *  turned on its side in a frame of its own (`layout/writing.ts`): where
   *  none is, nothing in the layout or the paint asks a box whether it is
   *  one. */
  vertical: boolean;
  /** Whether the document is in quirks mode, whose percentage heights
   *  resolve through the blocks of `auto` height around them (Quirks Mode
   *  Standard 3.5, `quirkHeights`). Absent for any other tree. */
  quirks?: boolean;
  /** Whether the document is in quirks or limited-quirks mode, whose lines
   *  take the line height calculation quirk (Quirks Mode Standard 3.3,
   *  `quirkLines`). Absent for any other tree. */
  lineQuirks?: boolean;
  /** Whether any box has a `reading-flow`: where none has, Tab goes in the
   *  document's order and nothing asks the boxes (`inReadingOrder`). */
  readingFlow: boolean;
  /** Whether any inline box is positioned: where none is, no block was
   *  broken around one, and the paint asks no block whether it is painted
   *  in such a box's layer (`brokenZIndex`, paint.ts). A box a restyle in
   *  place gives a `z-index` stays positioned, so the flag covers it. */
  positionedInline: boolean;
  /** Whether a box of it is a `::scroll-button()`, which the element view
   *  works the state of out after each layout (`_noteScrollButtons`): the
   *  UA's sheet styles one in every document, and a walk of the tree after
   *  every layout found none in nearly all of them. */
  scrollButtons?: boolean;
  /** Whether any box has an `anchor-name`: where none has, no positioned
   *  box looks for an anchor (`layoutPositioned`). */
  anchors: boolean;
  /** Whether any positioned box has a negative `z-index`: where none has,
   *  paint has no layer below the flow to find. */
  negative: boolean;
  /** Whether any box has a `text-box-trim` (`trimTextBox`): what such a
   *  box holds is moved and cut down after its own layout, so a face that
   *  arrives is taken into the tree whole, never a block at a time. */
  trims: boolean;
  /** Whether any block has a `::first-line` style (`FIRST_LINE`): where
   *  none has, layout looks for none. */
  firstLine: boolean;
  /** Each box's style on a first line (`FirstLineStyler`), where any
   *  block has a `::first-line`. */
  firstLineStyler: FirstLineStyler | null;
  /** Each box's `::selection` (`SelectionStyler`), where any rule styles
   *  one: worked out as a selection is first painted over it, not as the
   *  tree is built, since most builds are never selected in. */
  selectionStyler: SelectionStyler | null;
  /** Each custom highlight's `::highlight()` styler, by its name, as
   *  `selectionStyler` is the selection's: null where no rule styles any
   *  (`Cascade.highlightStyle`). */
  highlightStyler: ((name: string) => SelectionStyler) | null;
  /** What the rules give the elements in each inline `<svg>`
   *  (`ShapeStyler`), which have no boxes and no styles, and what the
   *  `var()`s in their attributes come to: worked out as a drawing is
   *  first painted, since a page of icons shows few of them at once. */
  shapeStyler: ShapeStyler | null;
  /** What the drawings of this build share in `Cascade.shapeStyles`: the
   *  document's elements by their ids, indexed when first asked, where a
   *  `<use>` finds the icon a sprite has for it; and what the rules matched
   *  in each copy a `<use>` makes. Null where `shapeStyler` is. */
  shapeCopies: ShapeCopies | null;
  /** Whether a point of the document is in what a `<clipPath>` shows of a
   *  box, for one the box is cut by as a drawing (`drawnClipOf`): the
   *  element's to say, whose drawings' geometry it is. */
  inClip?: (clip: Element, box: Box, x: number, y: number) => boolean;
  /** A `<mask>`'s `mask-type` from the rules (`MaskTyper`), worked out
   *  from its drawing's `Cascade.shapeStyles` as a mask layer is drawn. */
  maskType: MaskTyper | null;
  /** What a `rem` and a `vw` in a drawing's geometry are of, as the
   *  document has them when it is painted (`Cascade.drawingUnits`). */
  drawingUnits: () => DrawingUnits;
  /** The HTML each inline `<svg>`'s `<foreignObject>`s hold, by the
   *  object (`ForeignObject`): absent where the document has none, which
   *  is what every walk over them asks first. */
  foreign?: Map<Element, ForeignObject>;
  /** Whether a float or an out-of-flow box sits in an inline box: where
   *  none does, layout looks for them among a block's own children and
   *  goes through no inline box to find them. */
  nestedOutOfLine: boolean;
  /** Whether `position: relative` moves an inline box or `vertical-align`
   *  raises one: where none does, no text is off its line's baseline, and
   *  the bounds walk looks for none. */
  movedInline: boolean;
  /** Whether any box paints its background through its text
   *  (`background-clip: text`): where none does, no paragraph looks. */
  clipText: boolean;
  /** Whether any box is laid out by MathML's layout (`MATH_ROLES`): where
   *  none is, no layout asks a box for its role (`mathml.any`). */
  mathml?: boolean;
  /** Whether a counter counts down from what its scope adds up to
   *  (`reversed()`), which every item before the scope's end reads: where
   *  one does, no subtree is built apart that counts (`buildSubtrees`). */
  reversed?: boolean;
  /** The style of the `<html>` a document with neither an `<html>` nor a
   *  `<body>` implies around the body the root box stands in for
   *  (`Cascade.rootStyle`), whose background is the canvas's; null where
   *  the document has either. */
  impliedHtml: ComputedStyle | null;
  /** Whether the root box stands in for the `<html>` a document with a
   *  `<body>` and no `<html>` implies around it (`Cascade.rootStyle`): it
   *  is the root element then, as well as the initial containing block. */
  impliedRoot: boolean;
  /** The scheme the palette is, which the element the document is drawn
   *  in is of: where the root element's is the other, the canvas is that
   *  scheme's and opaque (`paintDocument`). */
  paletteScheme: 'light' | 'dark';
  /** The `overflow` the root element, or the `<body>`, gave the viewport
   *  (`propagateOverflow`): what the host that scrolls the document is
   *  told it asks of it. */
  viewportOverflow: ViewportOverflow;
  /** The document's scrollbars, where they are classic and take room
   *  (`gutters.ts`), which the element sets before a layout. */
  classicBars?: ClassicBars | null;
}

/**
 * The HTML a `<foreignObject>` in an inline `<svg>` holds (SVG 2, 23.2): a
 * tree of boxes of its own, the object its root and its initial containing
 * block, styled by the document's cascade from the drawing's elements down,
 * laid out as a document is at the object's size (`layoutDocument`) and
 * painted by the drawing where it reaches the object in its order, in the
 * object's user space (`ForeignPainter`). Out of the document's tree: no
 * walk of the document's boxes reaches it, and its text is no part of the
 * document's.
 */
export interface ForeignObject {
  /** The drawing's box, which the object's user units are of. */
  svg: Box;
  el: Element;
  tree: BoxTree;
  /** Whether what it holds is cut to its rectangle: the UA sheet's
   *  `overflow: hidden`, unless a rule says `visible`. */
  clips: boolean;
  /** Device pixels a user unit was last laid out at, and its size in
   *  device pixels then; 0 by 0 where it is none, or not laid out yet. */
  scale: number;
  width: number;
  height: number;
}

export interface BuildOptions {
  cascade: Cascade;
  /** Whether a `<canvas>` shows its fallback content, an inline box as any
   *  element's, since nothing may ever draw in it: a document whose sandbox
   *  takes its scripts away (HTML 4.12.5, "the element instead represents
   *  its fallback content"). */
  canvasFallback?: boolean;
  /** Whether a `<canvas content="drawable">` lays its children out for a
   *  script to draw into it (`CANVAS_AREAS`). */
  canvasContent?: boolean;
  /** A view transition's tree, where one is under way: what hangs off the
   *  root element in the top layer (`TransitionTree`). */
  transition?:
    ((root: Element, rootStyle: ComputedStyle) => TransitionTree | null) | null;
  /** The elements a view transition was started on whose trees are drawn
   *  (CSS View Transitions 2, 2.2): each hangs its `::view-transition` in
   *  its own box, as the root hangs the document's in the top layer. */
  transitionScopes?: ReadonlySet<Element> | null;
  /** The styles of the tree this one replaces, where only some elements'
   *  can have changed since (`Cascade.beginSharing`). */
  kept?: KeptStyles | null;
  /** Device pixels per CSS pixel. An image's pixels and a `width="600"`
   *  attribute are CSS pixels; every box is device, so both are multiplied
   *  on the way in. Default 1. */
  scale?: number;
  /** Intrinsic size for an image the host has already loaded, in the
   *  image's own pixels — or whose header has said it, while its pixels
   *  decode. `null` when neither: the box takes the attribute size, or a
   *  placeholder. `style` is the element's, as it is being built: an
   *  image is as its file stores it under `image-orientation: none`. */
  imageSize(el: Element, style?: ComputedStyle): IntrinsicSize | null;
  /** Whether an `<img>`'s image could not be had: its request failed, and
   *  nothing it shows will come. */
  imageBroken?(el: Element): boolean;
  /** Whether what an `<object>` or an `<embed>` names is a document, which
   *  it shows as a frame, rather than its fallback content. */
  holdsDocument?(el: Element): boolean;
  /** Whether an `<object>` or an `<embed>` shows its document as it stands,
   *  in a view of its own over its box, where it is a drawing that an image
   *  could otherwise show (`DomHost.framed`). */
  framed?(el: Element): boolean;
  /** Whether a drawing that is the document's root fills the viewport
   *  whatever size it says it is: one shown in an `<object>` or an
   *  `<embed>`, which takes that size for its own box. */
  rootFills?: boolean;
  /** Whether the size an element's box takes is still to come, whatever
   *  it shows meanwhile — the one it chose before, where that is in: the
   *  box it is built with waits for it (`BoxTree.awaiting`). Not whether
   *  its pixels are: `imageSize` may answer from an image's header while
   *  they decode, and such a box waits for nothing. */
  sizePending?(el: Element): boolean;
  /** The same for an image named by url — generated content's, in the
   *  style it is drawn in. */
  urlSize?(url: string, style?: ComputedStyle): IntrinsicSize | null;
  /** How far a style's first face reaches above its baseline, in device
   *  pixels: what a list marker's image with no size of its own is sized
   *  by (`_markerImageSize`). Where it is not known, 0.8em. */
  faceAscent?(style: ComputedStyle): number | undefined;
  /** How far a style's first face reaches above and below its baseline,
   *  in device pixels: where a control sets its text, which is where its
   *  baseline is (`CONTROL_BASELINES`). */
  faceExtent?(style: ComputedStyle): InlineDecoration | undefined;
  /** How tall a line of a style's text is, in device pixels: where a text
   *  area's first line is, whose baseline it may sit on. */
  lineHeight?(style: ComputedStyle): number | undefined;
  /** The size a real widget wants, so the box in the flow is the size the
   *  control will be drawn at. */
  controlSize(
    el: Element,
    kind: ReplacedKind,
    style: ComputedStyle,
  ): {
    width: number;
    height: number;
  };
}

/** The style of a list item's `::marker` a rule leaves with nothing to
 *  draw, `content: ""` say, by the item's box: there, and no marker of the
 *  box's (`Box.marker`). */
export const UNDRAWN_MARKERS = new WeakMap<Box, ComputedStyle>();

/** A style with `content-visibility: hidden`'s skipping and the size
 *  containment it brings taken off, for what a page measures in what it
 *  skips (`Builder.runSkipped`). */
function unskipped(style: ComputedStyle): ComputedStyle {
  const used = copyStyle(style);
  used.contentVisibility = 'visible';
  used.skipsContents = false;
  used.contain &= ~(CONTAIN_SIZE & used.containFromVisibility);
  used.containFromVisibility &= ~CONTAIN_SIZE;
  return used;
}

/** Build the tree of what a `content-visibility: hidden` box holds
 *  (`Builder.runSkipped`). */
export function buildSkipped(
  el: Element,
  style: ComputedStyle,
  parentStyle: ComputedStyle,
  width: number,
  height: number,
  options: BuildOptions,
): BoxTree {
  return new Builder(options).runSkipped(el, style, parentStyle, width, height);
}

/** Build the box tree for a document. */
export function buildBoxes(
  root: Element | { children: unknown },
  options: BuildOptions,
): BoxTree {
  const builder = new Builder(options);
  return builder.run(root as Element);
}

/** An image generated content or a marker names (`BoxTree.contentImages`):
 *  the box that shows it, where one is made for it. */
export interface ContentImage {
  url: string;
  element: Element;
  sized: boolean;
  box?: Box;
}

/** What a build of one subtree made (`Builder.runSubtree`, `runTail`): its
 *  boxes, its text numbered from 0, and its part of each of the tree's
 *  lists. */
interface SubtreeBuild {
  /** The root's box, or the boxes of what a tail holds, in order. */
  boxes: Box[];
  /** For a tail, the first of its blocks that what came before makes each
   *  of `RAN_FROM`'s, before it or in it, and whether it holds inline-level
   *  content, which wraps what its holder holds. */
  ranFrom?: RanFrom & { wraps: boolean };
  text: string;
  textBoxes: Box[];
  unselectable: number[];
  textNodes: TextSource[];
  textStyles: Set<ComputedStyle>;
  styles: Map<Element, StyleEntry>;
  controls: Box[];
  media: Box[];
  audio: Box[];
  embedded: Box[];
  links: Box[];
  focusables: Box[];
  backgrounds: Box[];
  contentImages: ContentImage[];
  awaiting: Box[];
  images: Box[];
  awaitingKind: Element[];
  /** How many list items it counted, none of whose markers is a number. */
  listItems: number;
  /** Whether it did anything else to a counter, or read one, or a quote's
   *  depth (`Builder._counts`). */
  counts: boolean;
  /** Whether a counter counts down in it (`BoxTree.reversed`). */
  reversed: boolean;
  /** What it read of what is around it, which stands only where it counts
   *  as the run it replaces did (`CounterScopes.outside`). */
  outside: ReadonlySet<string>;
  flags: Pick<
    BoxTree,
    | 'relative'
    | 'tilted'
    | 'readingFlow'
    | 'positionedInline'
    | 'scrollButtons'
    | 'anchors'
    | 'negative'
    | 'trims'
    | 'nestedOutOfLine'
    | 'movedInline'
    | 'clipText'
    | 'mathml'
  >;
}

/**
 * One root of a subtree build, before it is built: an element whose boxes
 * are built again (`subtreeRoot`), or the end of what an element — or the
 * document — holds, from a child on (`tailRoot`); the run of its parent's
 * children its old boxes are; and the part of the document's text they
 * had.
 */
/**
 * An element's style in a tree, and its place in the tree's order: `order`
 * is a number that grows in the order a build styles elements, which is
 * the document's flat order, and `end` the `order` of the last element
 * styled inside it, so what an element holds is every entry from its
 * `order` to its `end`. A whole build numbers them from 0; a build of
 * subtrees numbers what it makes between the numbers of what it replaced
 * and what follows (`buildSubtrees`), which is how it finds what a
 * subtree held in each of the tree's lists without a walk of the document.
 * An entry made anywhere else has none, and is asked about by a walk.
 */
export interface StyleEntry {
  style: ComputedStyle;
  inFlex: boolean;
  order?: number;
  end?: number;
}

interface SubtreeRoot {
  /** The root's element, or the element whose children a tail is of: null
   *  for the document's own. */
  el: Element | null;
  /** For a tail: what holds it, the first of its children it builds, and
   *  those children. */
  tail: {
    node: ParentNode;
    from: number;
    nodes: Set<ChildNode>;
    /** What came before it among its holder's children (`ranBefore`),
     *  and whether that is wrapped where it is floats and boxes out of the
     *  flow alone. */
    ran: number;
    wrapped: boolean;
  } | null;
  /** The first node of the document it builds, in the document's order. */
  first: ChildNode;
  /** The root's old box, or the box of what holds a tail, which stays. */
  box: Box;
  /** The box whose children the new boxes go in, and the run of them the
   *  old ones are. */
  parent: Box;
  index: number;
  count: number;
  depth: number;
  start: number;
  end: number;
  /** Every box of the old subtree, for the lists to drop theirs. */
  boxes: Set<Box>;
  /** How many list items it held, none numbered (`counts`). */
  listItems: number;
  /** Whether a box of it changed a counter or read one, or a quote, beyond
   *  those list items (`counts`). */
  counts: boolean;
  /** What its boxes read, in their order (`COUNTER_READS`). */
  reads: CounterRead[];
}

/** What a change reaches, as a subtree build takes it (`buildSubtrees`). */
export interface SubtreeRoots {
  /** The elements whose subtrees are built again, none in another. */
  roots: Element[];
  /** The ends of what elements hold, or the document, built again from a
   *  child on — the one after a block-level box of their own that stays,
   *  whose line it ended (`tailRoot`) — none in a root or another tail. */
  tails: { node: ParentNode; from: number }[];
  /** Elements with no box, new or `display: none` before, styled where
   *  they are: a build of only these finds them `display: none` again, or
   *  is no subtree build. */
  hidden: Element[];
  /** Elements out of the document, whose styles go. */
  gone: Element[];
  /** Where roots or tails came out as no subtree of their own, the
   *  elements a build around them would start from — a root's parent, a
   *  tail's holder — set by `buildSubtrees` as it gives up: a caption a
   *  class makes absolute is a box its parent's flow places otherwise
   *  (`HtmlViewNode._subtreeBuild`). All of them, so that a gallery whose
   *  every caption moved is built again once from around them. */
  wider?: Element[];
  /** Of those, each root's parent with the child that came out so: the end
   *  of the parent from it is enough, where it can be built. */
  widerEnds?: [Element, Element][];
  /** Whether all that changed is what a stream's chunks put in, which
   *  moves and takes away nothing (`HtmlViewNode._buildParsed`). */
  appendOnly?: boolean;
}

/**
 * The tree `tree` becomes where only the subtrees of `roots` and the ends of
 * what `tails` hold can differ: the boxes of each built again
 * (`Builder.runSubtree`, `runTail`) and put where its old boxes were, and
 * every other box the tree's own, kept with all that its layouts learnt —
 * with the document's text, every box's place in it and the tree's lists
 * made to say what a build of the whole document says. A new `BoxTree`, so
 * that what is kept by the tree is not kept for it, with the new boxes
 * beside, and the box of what holds each tail: their ancestors are the
 * caller's to make forget their sizes (`forgetSizes`). Null where a root's
 * subtree cannot be built apart from what is around it
 * (`prd-subtree-build.md`), and the whole document is to be built.
 */
export function buildSubtrees(
  tree: BoxTree,
  document: { children: unknown },
  found: SubtreeRoots,
  options: BuildOptions,
  firstBoxes: ReadonlyMap<Element, Box>,
): SubtreesBuilt | null {
  const { roots, tails, hidden, gone } = found;
  const cascade = options.cascade;
  // A `::first-line` rule somewhere in the sheets is no reason: where the
  // tree has a first line's style, or a root builds one (`_apart`), the
  // build gives up, and a page whose framework sheet has one rule of the
  // kind built the whole document at every change (tailwindcss.com's code
  // demos, a keystroke at a time).
  if (tree.foreign || tree.firstLine || options.transition) {
    return null;
  }
  const olds: SubtreeRoot[] = [];
  for (const el of roots) {
    const old = subtreeRoot(el, firstBoxes);
    if (!old) return null;
    olds.push(old);
  }
  holdDroppedText(olds, tree.textBoxes);
  for (const old of olds) {
    if (old.end >= old.start) continue;
    const at = textBefore(old.box);
    if (at === null) return null;
    old.start = old.end = pastDropped(
      at,
      old.el!,
      tree.textBoxes,
      tree.textNodes ?? [],
    );
  }
  for (const { node, from } of tails) {
    const old = tailRoot(node, from, tree, document, firstBoxes);
    if (!old) return null;
    olds.push(old);
  }
  // a frame is made as a build of the whole ends, and what is in one takes
  // its sides from it (`makeFrame`): what is around one is built as any box
  if (tree.vertical) {
    for (const old of olds) {
      if (frameOf(old.box)) return null;
    }
  }
  // a root a block around looks for a first letter in, or a tail of one
  if (cascade.hasFirstLetter) {
    for (const old of olds) {
      const from = old.tail ? old.el : old.el && flatParentOf(old.el);
      if (lookedForLetter(from, tree, cascade)) return null;
    }
  }
  // in the document's order, which their text is in: two at one place are
  // in the order of their nodes, the one with no text first
  olds.sort(
    (a, b) =>
      a.start - b.start ||
      (a.first === b.first ? 0 : precedes(a.first, b.first) ? -1 : 1),
  );
  for (let i = 1; i < olds.length; i += 1) {
    if (olds[i].start < olds[i - 1].end) return null;
  }
  // and none in another's boxes
  const ofRoot = new Map<Box, SubtreeRoot>();
  for (const o of olds) for (const box of o.boxes) ofRoot.set(box, o);
  for (const o of olds) {
    const inBox = ofRoot.get(o.box);
    const inParent = ofRoot.get(o.parent);
    if ((inBox && inBox !== o) || (inParent && inParent !== o)) return null;
  }
  const copies = new ShapeCopies(idIndex(document as Element));
  if (!olds.length && !hidden.length) {
    // nothing drawn changed: the tree as it is, its stylers over the
    // cascade the build is for, which sheets that added rules made again —
    // and the styles of what went with none
    const styles = gone.length ? new Map(tree.styles) : tree.styles;
    for (const el of gone) styles.delete(el);
    const stylers = new Builder(options, copies).stylersFor(
      styles,
      false,
      copies,
    );
    return {
      tree: { ...tree, ...stylers, styles },
      made: [],
      replaced: [],
      parents: [],
      added: [],
    };
  }
  const built: SubtreeBuild[] = [];
  const fresh = new Map<Element, { style: ComputedStyle; inFlex: boolean }>();
  /** The boxless elements' styles (`SubtreeRoots.hidden`). */
  const unboxed = new Map<Element, { style: ComputedStyle; inFlex: boolean }>();
  /** The first root that counts, or whose list items are another number,
   *  from which nothing kept may read a counter (`boxesAfter`). */
  let counting: SubtreeRoot | null = null;
  /** The names what counts otherwise changes, or changed. */
  const touched = new Set<string>();
  /** Nothing short of the whole document, whatever an earlier root asked
   *  for: no try after this could do it. */
  const whole = (): null => {
    found.wider = undefined;
    found.widerEnds = undefined;
    return null;
  };
  const outer = cascade.stylesOf;
  cascade.stylesOf = (el) => fresh.get(el)?.style ?? tree.styles.get(el)?.style;
  /** What is built around `kid` next: its parent's end from it, where no
   *  element around it can be built apart (`wider`, `widerEnds`). */
  const widen = (parent: Element, kid: Element): void => {
    (found.wider ??= []).push(parent);
    (found.widerEnds ??= []).push([parent, kid]);
  };
  cascade.beginSharing(options.kept ?? null);
  try {
    for (const el of hidden) {
      const tag = tagOf(el);
      // what a build does not style
      if (NON_RENDERED.has(tag) || inImpliedHead(el, tag)) continue;
      if (!inLightTree(el)) return null;
      const up = flatParentOf(el);
      const parentStyle = up && tree.styles.get(up)?.style;
      if (!parentStyle) return null;
      const inFlex =
        parentStyle.display === 'flex' || parentStyle.display === 'inline-flex';
      const { style } = cascade.sharedStyleFor(
        el,
        parentStyle,
        cascade.freshShareKey(),
        inFlex,
      );
      // drawn after all: its boxes are its parent's to build. A menu or a
      // dialog shown built the whole document
      if (style.display !== 'none') {
        widen(up, el);
        continue;
      }
      unboxed.set(el, { style, inFlex });
      fresh.set(el, { style, inFlex });
    }
    for (const old of olds) {
      let made: SubtreeBuild | null;
      const reads = old.reads;
      const builder = new Builder(options, copies);
      if (old.tail) {
        made = builder.runTail(
          old.el,
          old.tail.node,
          old.box,
          old.tail.from,
          old.depth,
          tree.anonymous,
          old.tail.ran,
          old.tail.wrapped,
          reads,
          touched,
        );
      } else {
        const parentStyle = tree.styles.get(old.parent.el!)?.style;
        if (!parentStyle) return null;
        made = builder.runSubtree(
          old.el!,
          old.parent,
          parentStyle,
          old.depth,
          tree.anonymous,
          reads,
          touched,
          old.box.outOfFlow,
        );
      }
      // As many list items as it had, numbering nothing, and nothing else
      // done to a counter or a quote, before or after: what follows it
      // counts as it did, and what it read of what is around it is what the
      // run it replaces read. Or else nothing kept after it reads a counter
      // or a quote (`readsCounter`) — a stream's tail, at the document's
      // end, adding a list — with none counting down in the document.
      const run = old.parent.children.slice(old.index, old.index + old.count);
      const otherwise =
        !!made &&
        (old.counts || made.counts || made.listItems !== old.listItems) &&
        countedBy(run) !== countedBy(made.boxes);
      if (otherwise && (tree.reversed || made!.reversed)) return whole();
      // What it read and could not answer, which only a build from where
      // that is made can: the tail of what holds it reads the same. Nothing
      // can where nothing makes it, and four tries over the document's
      // lists cost more than the build they ended in.
      let unread = made ? null : builder.unread();
      if (otherwise && made!.outside.size) {
        unread = made!.outside;
        made = null;
      }
      if (unread) {
        for (const name of unread) {
          const maker =
            name === EVERYWHERE
              ? null
              : makerAround(old.parent, name, firstBoxes);
          if (!maker) return whole();
          (found.wider ??= []).push(maker);
        }
        continue;
      }
      if (!made) {
        const wider = old.tail ? old.el : old.el && flatParentOf(old.el);
        if (!wider) {
          found.wider = undefined;
          return null;
        }
        if (old.tail) (found.wider ??= []).push(wider);
        else widen(wider, old.el!);
        continue;
      }
      if (made.outside.size) answeredBuilds += 1;
      if (otherwise) {
        counting ??= old;
        countedNames(run, touched);
        countedNames(made.boxes, touched);
      }
      // A float or a box out of the flow that pushed text holds the space
      // before it from the end of the line it is on (`after`'s `held`),
      // and one that pushed none leaves it to be taken back: where what is
      // built in one comes to text, or to none, from the other, the space
      // outside it is another.
      if (old.end > old.start !== made.text.length > 0) {
        for (let at: Box | null = old.parent; at; at = at.parent) {
          if (LEGENDS_IN_TEXT.has(at)) return null;
          if ((at.outOfFlow || at.isFloat) && mayFollowSpace(at)) return null;
        }
      }
      for (const [el, entry] of made.styles) fresh.set(el, entry);
      built.push(made);
    }
  } finally {
    cascade.endSharing();
    cascade.stylesOf = outer;
  }
  if (found.wider) return null;
  if (counting && readsCounters(tree)) {
    // where a counter a box after them reads is made: before the roots,
    // or in what they are in, it counts what they hold
    const around = new Set<Box>();
    for (const o of olds) {
      for (let at: Box | null = o.parent; at; at = at.parent) around.add(at);
    }
    // and the elements they are in: an inline one broken round a root has
    // pieces beside it and none around it, and what the piece after the
    // root resets was reset before it
    const over = new Set<Element>();
    for (const o of olds) {
      let el = o.tail ? o.el : flatParentOf(o.el!);
      for (; el && !over.has(el); el = flatParentOf(el)) over.add(el);
    }
    const before = (box: Box): boolean =>
      around.has(box) ||
      (!!box.el && over.has(box.el)) ||
      olds.some((o) => o.boxes.has(box));
    const reader = boxesAfter(
      counting,
      olds,
      (box) => readsCounter(box) && countsAcross(box, before, touched) !== null,
    );
    if (reader) {
      // it reads another number, which a build from what makes it can write
      const name = countsAcross(reader, before, touched);
      const maker =
        name === EVERYWHERE ? null : makerAround(reader, name!, firstBoxes);
      if (maker) found.wider = [maker];
      return null;
    }
  }
  // A stream's chunk at the document's end: what it builds replaces all
  // there is after the first thing it touched, but the boxes around it, so
  // every list, the text and the styles end with what it builds, and what
  // is kept before it stays where it is in each. Where it only put nodes in,
  // nothing kept is gone or moved, and each is spliced at its end.
  const atEnd =
    !!found.appendOnly &&
    !gone.length &&
    !hidden.length &&
    olds.length > 0 &&
    !boxesAfter(olds[0], olds, () => true);
  if (atEnd) endBuilds += 1;
  // each new boxless element's style goes before the style of the element
  // after it in the document's order, as a build sets them
  const goneSet = new Set(gone);
  const styledAt = new Map<Element, Element[]>();
  const last: Element[] = [];
  for (const el of unboxed.keys()) {
    if (tree.styles.has(el)) continue;
    const next = styledAfter(el, (at) => tree.styles.has(at));
    if (!next) last.push(el);
    else {
      const at = styledAt.get(next);
      if (at) at.push(el);
      else styledAt.set(next, [el]);
    }
  }
  const placeUnboxed = (
    styles: Map<Element, { style: ComputedStyle; inFlex: boolean }>,
    el: Element | null,
  ): void => {
    for (const at of (el ? styledAt.get(el) : last) ?? []) {
      styles.set(at, unboxed.get(at)!);
    }
  };
  if (!olds.length) {
    // only boxless elements: their styles, and the tree as it is
    const styles = new Map<
      Element,
      { style: ComputedStyle; inFlex: boolean }
    >();
    for (const [el, entry] of tree.styles) {
      placeUnboxed(styles, el);
      if (goneSet.has(el)) continue;
      styles.set(el, unboxed.get(el) ?? entry);
    }
    placeUnboxed(styles, null);
    const stylers = new Builder(options, copies).stylersFor(
      styles,
      false,
      copies,
    );
    cascade.stylesOf = (el) => styles.get(el)?.style;
    return {
      tree: { ...tree, ...stylers, styles },
      made: [],
      replaced: [],
      parents: [],
      added: [],
    };
  }

  // the styles, in the order a build sets them, which is the tree's: a
  // root's where its element's was, and a tail's before the first style
  // of what it held, or else of what comes after what holds it — that
  // alone where a script's change is built, whose tail may hold what it
  // moved there from before, styled where it was (`placed`)
  const tailStyles: {
    at: number;
    els: Set<Element>;
    placed: ReadonlySet<Element>;
    next: Element | null;
  }[] = [];
  olds.forEach((o, i) => {
    if (!o.tail || atEnd) return;
    const els = new Set<Element>();
    for (const node of o.tail.nodes) {
      if (!isElement(node)) continue;
      const stack: Element[] = [node];
      while (stack.length) {
        const at = stack.pop()!;
        if (tree.styles.has(at)) els.add(at);
        for (const child of at.children)
          if (isElement(child)) stack.push(child);
      }
    }
    const next = o.el
      ? styledAfter(o.el, (at) => tree.styles.has(at) && !els.has(at))
      : null;
    tailStyles.push({
      at: i,
      els,
      placed: found.appendOnly ? els : new Set(),
      next,
    });
  });
  // where a boxless element's style goes there too, which of the two is
  // first is more than can be said here
  for (const { next } of tailStyles) {
    if (next ? styledAt.has(next) : last.length) return null;
  }

  // Where each root's old subtree is in the tree's order (`StyleEntry`):
  // the run of every list a root held, from its element's `order` to its
  // `end`, and the place the new subtree is numbered in, up to the `order`
  // of what follows. What a script took out of the document or moved
  // elsewhere was held by a seed, which a root holds, so it is in a run
  // too, and what is outside every run stays where it is: no entry of any
  // list is asked where its element is, which was a walk of the document a
  // build (`goneElement`). A tail's run is its holder's end, past the
  // element before it. Not at the document's end, which keeps what is
  // before the first root anyway, nor where an entry has no number, made
  // outside a build.
  const labels = atEnd ? null : orderRuns(olds, tree.styles, built, goneSet);
  if (!labels) numberAtEnd(tree.styles, built, atEnd);

  // the boxes around each root and tail, before they hold the new boxes:
  // where the line of one of them ends is past it
  const around = olds.map((o) => {
    const up = new Set<Box>();
    for (let at: Box | null = o.parent; at; at = at.parent) up.add(at);
    return up;
  });

  // the new boxes where the old were: a root's in its old box's place, a
  // tail's for the run that ends its parent's children
  for (let i = 0; i < olds.length; i += 1) {
    const { parent, index, count, boxes, tail, box: was } = olds[i];
    for (let k = index; k < index + count; k += 1) {
      const old = parent.children[k];
      if (boxes.has(old)) old.parent = null;
    }
    parent.children.splice(index, count, ...built[i].boxes);
    for (const box of built[i].boxes) box.parent = parent;
    // and the order a flex box or a grid paints them in holds the new ones:
    // a layout of boxes out of the flow alone (`layoutApart`) lays it out
    // no more, and the layers it gathers then are what that order lists
    if (PAINT_ORDER.has(parent)) keepPaintOrder(parent);
    // what came before the blocks of the parent's is as it was: a root's
    // box stands where its old one did, and a tail's first blocks are the
    // first kept before it, or its own
    const from = RAN_FROM.get(parent);
    if (!tail) {
      if (from?.inline === was) from.inline = built[i].boxes[0];
      if (from?.out === was) from.out = built[i].boxes[0];
    } else if (from || built[i].ranFrom?.wraps) {
      // one the tail wraps had no float or box out of the flow before it,
      // which a whole build would wrap then (`runTail`'s `wrapped`)
      const kept = (first: Box | null | undefined): Box | null =>
        first && !boxes.has(first) ? first : null;
      RAN_FROM.set(parent, {
        inline: kept(from?.inline) ?? built[i].ranFrom?.inline ?? null,
        out: kept(from?.out) ?? built[i].ranFrom?.out ?? null,
      });
    }
  }

  // The text: each root's old part of it given the new subtree's, and every
  // place in it after moved by as much.
  const bases: number[] = [];
  const deltas: number[] = [];
  let shift = 0;
  let text = '';
  let from = 0;
  for (let i = 0; i < olds.length; i += 1) {
    text += tree.text.slice(from, olds[i].start) + built[i].text;
    from = olds[i].end;
    bases.push(olds[i].start + shift);
    deltas.push(built[i].text.length - (olds[i].end - olds[i].start));
    shift += deltas[i];
  }
  text += tree.text.slice(from);
  const moved = (at: number): number => {
    let by = 0;
    for (let i = 0; i < olds.length && at >= olds[i].end; i += 1) {
      by += deltas[i];
    }
    return at + by;
  };
  // The text boxes, the document's text is in, by where they start — the
  // ones the fix-up took out of the tree as well (whitespace a flex box
  // holds), whose text is still the document's, as a build leaves them.
  const inside = (at: number): boolean =>
    olds.some((o) => at >= o.start && at < o.end);
  const keptText = atEnd
    ? null
    : tree.textBoxes.filter((box) => !inside(box.textStart));
  // what was built and what was shifted, marked on the boxes (`Box.mark`):
  // two sets that took every box of the document at every build
  const madeMark = ++boxMarks;
  const shiftMark = ++boxMarks;
  const isMade = (at: Box): boolean => at.mark === madeMark;
  built.forEach(({ boxes, textBoxes }, i) => {
    const base = bases[i];
    const stack = [...boxes, ...textBoxes];
    while (stack.length) {
      const at = stack.pop()!;
      if (isMade(at)) continue;
      at.mark = madeMark;
      if (at.textEnd > at.textStart) {
        at.textStart += base;
        at.textEnd += base;
      }
      for (const child of at.children) stack.push(child);
    }
  });
  const pass = ++shiftPasses;
  const shiftBox = (at: Box): void => {
    if (at.mark === madeMark || at.mark === shiftMark) return;
    at.mark = shiftMark;
    if (at.textEnd > at.textStart && at.textStart >= olds[0].end) {
      const by = moved(at.textStart) - at.textStart;
      at.textStart += by;
      at.textEnd += by;
    }
    // and the lines a layout laid it out in, which one that keeps it keeps
    // with it: all of them before every root and tail, or after
    const lines = at.lines;
    const first = lines && firstPlaced(lines);
    if (first && first.textStart >= olds[0].start) {
      const by = movedFor(first.textStart, at, first.textEnd > first.textStart);
      if (by) shiftLines(lines!, by, pass);
    }
  };
  // How far a place in the text that a kept box has moves: past each root
  // or tail before it or in it. At one's end, it is past one with text, and
  // past one with none where the box holds the one or comes after it, or
  // what starts there is text (`starts`), which leaves one with none no
  // room but before it: an anonymous block has no element to say so.
  const movedFor = (at: number, box: Box, starts: boolean): number => {
    let by = 0;
    for (let i = 0; i < olds.length; i += 1) {
      const o = olds[i];
      if (
        at > o.end ||
        (at === o.end &&
          (o.start < o.end ||
            starts ||
            around[i].has(box) ||
            (!!box.el && precedes(o.first, box.el))))
      ) {
        by += deltas[i];
      }
    }
    return by;
  };
  // at the document's end, what is kept after the first is what holds them,
  // and what the fix-up dropped from those
  const ups = atEnd ? new Set<Box>() : null;
  if (ups) {
    for (const up of around) for (const at of up) ups.add(at);
    for (const at of ups) shiftBox(at);
    const boxes = tree.textBoxes;
    for (let k = textBoxAt(boxes, olds[0].start); k < boxes.length; k += 1) {
      if (!inside(boxes[k].textStart)) shiftBox(boxes[k]);
    }
    for (const b of built) for (const box of b.boxes) assignSubtreeRanges(box);
    // and the ranges around them, from the innermost out
    const depth = (box: Box): number => {
      let n = 0;
      for (let at = box.parent; at; at = at.parent) n += 1;
      return n;
    };
    for (const box of [...ups].sort((a, b) => depth(b) - depth(a))) {
      rangeOfChildren(box);
    }
  } else {
    for (const box of keptText!) shiftBox(box);
    const stack = [tree.root];
    while (stack.length) {
      const at = stack.pop()!;
      if (isMade(at)) continue;
      shiftBox(at);
      for (const child of at.children) stack.push(child);
    }
    assignSubtreeRanges(tree.root);
  }

  // each list: its old run for a root's subtree given the new subtree's
  const dropped = (box: Box): boolean => olds.some((o) => o.boxes.has(box));
  const relist = <T>(
    list: readonly T[],
    parts: (build: SubtreeBuild) => readonly T[],
    elementOf: (entry: T) => Element | null,
    gone: (entry: T) => boolean,
  ): T[] => {
    const out: T[] = [];
    let next = 0;
    for (const entry of list) {
      if (gone(entry)) continue;
      const el = elementOf(entry);
      while (
        next < olds.length &&
        el &&
        !(labels
          ? labels.before(el, entry, next)
          : beforeRoot(el, entry, olds[next]))
      ) {
        out.push(...parts(built[next]));
        next += 1;
      }
      out.push(entry);
    }
    while (next < olds.length) out.push(...parts(built[next++]));
    return out;
  };
  // under an element of `display: none`, as the styles are now, or in what
  // no build styles: a `<template>` has no style to say so
  const noneHere = (at: Element): boolean =>
    NON_RENDERED.has(tagOf(at)) ||
    (fresh.get(at)?.style ?? tree.styles.get(at)?.style)?.display === 'none';
  // in what a root or a tail builds (`insideRoot`), a root's answer kept
  // for the elements under it
  const plainRoots = new Set<Element>();
  for (const o of olds) if (!o.tail) plainRoots.add(o.el!);
  const tailRoots = olds.filter((o) => o.tail);
  // at or under what a host holds and no slot takes, which no build reaches
  const unslotted = (at: Element): boolean =>
    !flatParentOf(at) && !!at.parent && isElement(at.parent);
  // What is at or above an element in the flat tree, all three asked in
  // one walk and kept for the element: an element under `display: none`
  // (`UNDRAWN_ABOVE`), a root (`ROOT_ABOVE`), and what no slot takes
  // (`UNSLOTTED_ABOVE`). Each kept apart, each list's every entry filled
  // a map of its own with the document's every element.
  const aboveKnown = new Map<Element, number>();
  const above = (el: Element): number => {
    const path: Element[] = [];
    let bits = 0;
    for (let at: Element | null = el; at; at = flatParentOf(at)) {
      const was = aboveKnown.get(at);
      if (was !== undefined) {
        bits = was;
        break;
      }
      path.push(at);
    }
    for (let i = path.length - 1; i >= 0; i -= 1) {
      const at = path[i];
      if (noneHere(at)) bits |= UNDRAWN_ABOVE;
      if (plainRoots.has(at)) bits |= ROOT_ABOVE;
      if (unslotted(at)) bits |= UNSLOTTED_ABOVE;
      aboveKnown.set(at, bits);
    }
    return bits;
  };
  const undrawn = (el: Element): boolean => (above(el) & UNDRAWN_ABOVE) !== 0;
  const insideAny = (node: ChildNode): boolean => {
    const holder = isElement(node) ? node : node.parent;
    if (
      plainRoots.size &&
      holder &&
      isElement(holder) &&
      (above(holder as Element) & ROOT_ABOVE) !== 0
    ) {
      return true;
    }
    return tailRoots.some((o) => insideRoot(node, o));
  };
  const outOfFlat = (el: Element): boolean =>
    (above(el) & UNSLOTTED_ABOVE) !== 0;
  // in a document, each element asked once: a walk to the top for each
  // entry of each list was a walk of the document's depth an element
  const connectedKnown = new Map<object, boolean>();
  const isConnected = (el: Element): boolean => {
    const path: object[] = [];
    let at: { parent: unknown } = el;
    let answer: boolean | undefined;
    for (;;) {
      const was = connectedKnown.get(at);
      if (was !== undefined) {
        answer = was;
        break;
      }
      path.push(at);
      if (!at.parent) break;
      at = at.parent as { parent: unknown };
    }
    if (answer === undefined) {
      answer =
        at instanceof ShadowRoot
          ? isConnected(at.host)
          : (at as { type?: string }).type === 'root';
    }
    for (const node of path) connectedKnown.set(node, answer);
    return answer;
  };
  const goneElement = (el: Element): boolean =>
    goneSet.has(el) || !isConnected(el) || insideAny(el) || outOfFlat(el);
  // and from a list, one no box is made for now: what a script moved out of
  // a root to under an element of `display: none`
  const goneEntryWalked = (el: Element): boolean =>
    goneElement(el) || undrawn(el);
  // by its place in the tree's order where it has one (`orderRuns`): in a
  // root's old run, or in what a gone seed held
  const placed = (el: Element): number | undefined =>
    labels ? tree.styles.get(el)?.order : undefined;
  const goneEntry = (el: Element): boolean => {
    const at = placed(el);
    return at === undefined ? goneEntryWalked(el) : labels!.inRun(at);
  };
  // by its box, and by its element: a list holds the box an element made
  // before the fix-up broke it around a block, which is in no tree
  const elementOfBox = (box: Box): Element | null =>
    box.el ?? GENERATED_FROM.get(box) ?? null;
  const inRange = (el: Element): boolean => insideAny(el);
  // at the document's end: each list's entries of what was rebuilt end it,
  // and the new ones end it now
  const atEndOf = <T>(
    list: readonly T[],
    parts: (build: SubtreeBuild) => readonly T[],
    replaced: (entry: T) => boolean,
  ): T[] => {
    let n = list.length;
    while (n > 0 && replaced(list[n - 1])) n -= 1;
    const out = list.slice(0, n);
    for (const b of built) for (const entry of parts(b)) out.push(entry);
    return out;
  };
  const boxList = (
    list: readonly Box[],
    parts: (build: SubtreeBuild) => readonly Box[],
  ): Box[] =>
    atEnd
      ? atEndOf(list, parts, (box) => {
          if (dropped(box)) return true;
          const el = elementOfBox(box);
          return !!el && inRange(el);
        })
      : relist(list, parts, elementOfBox, (box) => {
          if (dropped(box)) return true;
          const el = elementOfBox(box);
          return !!el && goneEntry(el);
        });
  const elementList = <T>(
    list: readonly T[],
    parts: (build: SubtreeBuild) => readonly T[],
    elementOf: (entry: T) => Element,
  ): T[] =>
    atEnd
      ? atEndOf(list, parts, (entry) => inRange(elementOf(entry)))
      : relist(list, parts, elementOf, (entry) => goneEntry(elementOf(entry)));

  let textBoxes: Box[];
  if (keptText) {
    textBoxes = [...keptText, ...built.flatMap((b) => b.textBoxes)].sort(
      (a, b) => a.textStart - b.textStart,
    );
  } else {
    const at = textBoxAt(tree.textBoxes, olds[0].start);
    textBoxes = tree.textBoxes.slice(0, at);
    const rest = tree.textBoxes
      .slice(at)
      .filter((box) => !inside(box.textStart));
    for (const b of built) rest.push(...b.textBoxes);
    rest.sort((a, b) => a.textStart - b.textStart);
    for (const box of rest) textBoxes.push(box);
  }

  // at the document's end, the text nodes before the first are as they
  // were, where none moved
  const sources = tree.textNodes ?? [];
  const firstSource = atEnd ? textNodeAt(sources, olds[0].start) : 0;
  const keptNodes: TextSource[] = sources.slice(0, firstSource);
  for (let k = firstSource; k < sources.length; k += 1) {
    const source = sources[k];
    // by where it starts, and where it is: one whose line took back the
    // space it ended on ends a unit past its text, and one whose line took
    // back all it had starts at its subtree's end
    const node = source.node as unknown as ChildNode;
    const holder = node.parent as Element | null;
    const at = holder && isElement(holder) ? placed(holder) : undefined;
    if (
      !holder ||
      (at === undefined
        ? !isConnected(node as unknown as Element) ||
          insideAny(node) ||
          (isElement(holder) && outOfFlat(holder))
        : labels!.inRun(at)) ||
      olds.some(
        (o) =>
          // a tail builds its holder's own text from its first child on,
          // wherever that starts: white space the fix-up dropped after the
          // last block, its space taken back, starts where the tail ends
          o.tail?.nodes.has(source.node) ||
          // one moved out of a root to where nothing draws it, at its end
          // too where the root's line took back all it had — but not one
          // before it, drawn, whose space the root's line took back
          (source.start >= o.start &&
            source.start <= o.end &&
            ((isElement(holder) && undrawn(holder)) ||
              (source.start < o.end && !precedes(source.node, o.first)))),
      )
    ) {
      continue;
    }
    // past each root before it — and at a root's end, one whose line took
    // back all it had is before it or after it as its node is
    let by = 0;
    olds.forEach((o, i) => {
      if (
        source.start > o.end ||
        (source.start === o.end && !precedes(source.node, o.first))
      ) {
        by += deltas[i];
      }
    });
    keptNodes.push({
      ...source,
      start: source.start + by,
      end: source.end + by,
    });
  }
  // each root's where its text is, and at the same place where it is in
  // the document: a text whose line took back all it had starts where the
  // next does
  const textNodes: TextSource[] = [];
  let nextRoot = 0;
  const flush = (): void => {
    for (const source of built[nextRoot].textNodes) {
      textNodes.push({
        ...source,
        start: source.start + bases[nextRoot],
        end: source.end + bases[nextRoot],
      });
    }
    nextRoot += 1;
  };
  for (const source of keptNodes) {
    while (
      nextRoot < olds.length &&
      (source.start > bases[nextRoot] ||
        (source.start === bases[nextRoot] &&
          !precedes(source.node, olds[nextRoot].first)))
    ) {
      flush();
    }
    textNodes.push(source);
  }
  while (nextRoot < olds.length) flush();

  const pairs: [number, number][] = [];
  const old = tree.unselectable;
  for (let i = 0; i < old.length; i += 2) {
    let pieces: [number, number][] = [[old[i], old[i + 1]]];
    for (const o of olds) {
      pieces = pieces.flatMap(([a, b]): [number, number][] =>
        b <= o.start || a >= o.end
          ? [[a, b]]
          : [
              ...(a < o.start ? [[a, o.start] as [number, number]] : []),
              ...(b > o.end ? [[o.end, b] as [number, number]] : []),
            ],
      );
    }
    for (const [a, b] of pieces) {
      const by = moved(a) - a;
      pairs.push([a + by, b + by]);
    }
  }
  built.forEach((b, i) => {
    for (let j = 0; j < b.unselectable.length; j += 2) {
      pairs.push([
        b.unselectable[j] + bases[i],
        b.unselectable[j + 1] + bases[i],
      ]);
    }
  });
  pairs.sort((a, b) => a[0] - b[0]);
  const unselectable: number[] = [];
  for (const [a, b] of pairs) {
    if (b <= a) continue;
    const n = unselectable.length;
    if (n && unselectable[n - 1] >= a) {
      unselectable[n - 1] = Math.max(unselectable[n - 1], b);
    } else unselectable.push(a, b);
  }

  // the styles, in the order a build sets them, which is the tree's
  const styles = atEnd ? new Map(tree.styles) : new Map<Element, StyleEntry>();
  if (atEnd) {
    // what each held, which ends the document: the old with what came, by
    // the document as it is; and what each built, after it
    for (const o of olds) {
      for (const node of o.tail ? o.tail.nodes : [o.el!]) {
        if (!isElement(node)) continue;
        const stack: Element[] = [node];
        while (stack.length) {
          const at = stack.pop()!;
          styles.delete(at);
          for (const child of at.children) {
            if (isElement(child)) stack.push(child);
          }
          for (const child of shadowRootOf(at)?.children ?? []) {
            if (isElement(child)) stack.push(child);
          }
        }
      }
    }
    for (const b of built) for (const [k, v] of b.styles) styles.set(k, v);
  }
  let nextTail = 0;
  const tailHere = (el: Element | null): void => {
    while (
      nextTail < tailStyles.length &&
      (el === null ||
        tailStyles[nextTail].placed.has(el) ||
        tailStyles[nextTail].next === el)
    ) {
      for (const [k, v] of built[tailStyles[nextTail].at].styles) {
        styles.set(k, v);
      }
      nextTail += 1;
    }
  };
  const rootAt = new Map<Element, number>();
  olds.forEach((o, i) => {
    if (!o.tail && !rootAt.has(o.el!)) rootAt.set(o.el!, i);
  });
  for (const [el, entry] of atEnd ? [] : tree.styles) {
    placeUnboxed(styles, el);
    tailHere(el);
    const at = rootAt.get(el) ?? -1;
    if (at >= 0) {
      for (const [k, v] of built[at].styles) styles.set(k, v);
      continue;
    }
    const boxless = unboxed.get(el);
    if (boxless) {
      styles.set(el, { ...boxless, order: entry.order, end: entry.end });
      continue;
    }
    if (
      fresh.has(el) ||
      (labels && entry.order !== undefined
        ? labels.inRun(entry.order)
        : goneElement(el))
    ) {
      continue;
    }
    styles.set(el, entry);
  }
  if (!atEnd) {
    tailHere(null);
    placeUnboxed(styles, null);
  }
  // and none under an element of `display: none`, which a build styles and
  // goes no further into: one a script moved out of a root, into one — at
  // the document's end, of what was built, where nothing kept moved
  const restyled =
    atEnd || labels
      ? [...built.flatMap((b) => [...b.styles.keys()]), ...unboxed.keys()]
      : null;
  const hiddenKnown = new Map<Element, boolean>();
  const hidesHere = (at: Element): boolean =>
    styles.get(at)?.style.display === 'none';
  for (const el of restyled ?? styles.keys()) {
    if (atOrAbove(flatParentOf(el), hidesHere, hiddenKnown)) styles.delete(el);
  }
  cascade.stylesOf = (el) => styles.get(el)?.style;

  const textStyles = new Set(tree.textStyles);
  for (const b of built)
    for (const style of b.textStyles) textStyles.add(style);
  const flag = (name: keyof SubtreeBuild['flags']): boolean =>
    tree[name] || built.some((b) => b.flags[name]);
  const stylers = new Builder(options, copies).stylersFor(
    styles,
    false,
    copies,
  );
  const next: BoxTree = {
    ...tree,
    ...(tree.containers && {
      containers: containerBoxes(tree.root, null, tree.foreign),
    }),
    ...stylers,
    text,
    textBoxes,
    textNodes,
    unselectable,
    textStyles,
    styles,
    controls: boxList(tree.controls, (b) => b.controls),
    media: boxList(tree.media, (b) => b.media),
    audio: boxList(tree.audio, (b) => b.audio),
    embedded: boxList(tree.embedded, (b) => b.embedded),
    links: boxList(tree.links, (b) => b.links),
    focusables: boxList(tree.focusables, (b) => b.focusables),
    backgrounds: boxList(tree.backgrounds, (b) => b.backgrounds),
    awaiting: boxList(tree.awaiting, (b) => b.awaiting),
    images: boxList(tree.images, (b) => b.images),
    // A tail builds its holder's `::after` again, and an entry goes by the
    // element it stands for, which stays: left in, one unsized was news at
    // every arrival after it (`HtmlViewNode._arrivedKinds`).
    contentImages: elementList(
      tree.contentImages.filter((entry) => !entry.box || !dropped(entry.box)),
      (b) => b.contentImages,
      (entry) => entry.element,
    ),
    awaitingKind: elementList(
      tree.awaitingKind,
      (b) => b.awaitingKind,
      (el) => el,
    ),
    relative: flag('relative'),
    tilted: flag('tilted'),
    readingFlow: flag('readingFlow'),
    positionedInline: flag('positionedInline'),
    scrollButtons: flag('scrollButtons'),
    anchors: flag('anchors'),
    negative: flag('negative'),
    trims: flag('trims'),
    nestedOutOfLine: flag('nestedOutOfLine'),
    movedInline: flag('movedInline'),
    clipText: flag('clipText'),
    mathml: flag('mathml'),
    reversed: !!tree.reversed || built.some((b) => b.reversed),
  };
  // whether any box reads a counter, carried by what was built
  if (COUNTER_READERS.get(tree) === false) {
    COUNTER_READERS.set(
      next,
      built.some((b) => b.boxes.some((box) => holdsReader(box))),
    );
  }
  // what layout forgets the sizes of: each new box, and what holds a tail,
  // whose content is another
  const forget: Box[] = [];
  olds.forEach((o, i) => {
    if (o.tail) forget.push(o.box);
    forget.push(...built[i].boxes);
  });
  return {
    tree: next,
    made: forget,
    replaced: olds.map((o) => o.boxes),
    parents: olds.map((o) => o.parent),
    added: built.flatMap((b) => b.boxes),
  };
}

/** How many subtree builds were spliced at the document's end (`atEnd`),
 *  for a test to say that some were. */
let endBuilds = 0;
export function buildsAtEnd(): number {
  return endBuilds;
}

/** How many subtrees have read what the run they replaced read, for the
 *  fuzz to hold itself to having tried it. */
let answeredBuilds = 0;
export function buildsAnswered(): number {
  return answeredBuilds;
}

/** What `buildSubtrees` made: the tree, the boxes whose sizes and those of
 *  what holds them are to be forgotten (`forgetSizes`), each root's and
 *  tail's old boxes and the box that held them, and the new boxes at the
 *  top of each, in the document's order. */
export interface SubtreesBuilt {
  tree: BoxTree;
  made: Box[];
  replaced: ReadonlySet<Box>[];
  parents: Box[];
  added: Box[];
}

/** A kept block's lines moved by `by` in the document's text, and the
 *  texts on them, and what maps their layouts' text to the document's,
 *  each once in the build of subtrees `pass` is (`SpanMap.shiftDocument`). */
function shiftLines(lines: readonly LineBox[], by: number, pass: number): void {
  for (const line of lines) {
    if (line.textEnd === 0) continue;
    line.textStart += by;
    line.textEnd += by;
    for (const text of line.texts) {
      text.textStart += by;
      text.textEnd += by;
      text.spans.shiftDocument?.(by, pass);
    }
  }
}

/** The first of a block's lines at a place in the document's text. A line
 *  with no text on it, an image alone, says 0 for it, which is no place: read
 *  as one, it took a paragraph that opens with an image for one before every
 *  root, and the lines after it kept the places they had. */
function firstPlaced(lines: readonly LineBox[]): LineBox | undefined {
  for (const line of lines) if (line.textEnd > 0) return line;
  return undefined;
}

/** Every build of subtrees counted, for `shiftLines`: a set of the span
 *  maps one moved was one entry more for every block kept after a change,
 *  at every build a page's scripts made. */
let shiftPasses = 0;

/** The marks a build of subtrees sets on boxes (`Box.mark`), one new pair
 *  a build. */
let boxMarks = 0;

/** A box's range in the document's text from its own text and its
 *  children's ranges, which are theirs already (`assignSubtreeRanges`). */
function rangeOfChildren(box: Box): void {
  let start = box.textEnd > box.textStart ? box.textStart : Infinity;
  let end = box.textEnd > box.textStart ? box.textEnd : -Infinity;
  for (const child of box.children) {
    if (child.subtreeTextEnd > child.subtreeTextStart) {
      start = Math.min(start, child.subtreeTextStart);
      end = Math.max(end, child.subtreeTextEnd);
    }
  }
  if (end <= start) {
    box.subtreeTextStart = 0;
    box.subtreeTextEnd = 0;
  } else {
    box.subtreeTextStart = start;
    box.subtreeTextEnd = end;
  }
}

/** The first of text boxes, in the order of the text, that starts at `at`
 *  or past it. */
function textBoxAt(boxes: readonly Box[], at: number): number {
  let lo = 0;
  let hi = boxes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (boxes[mid].textStart < at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The same of the text's nodes (`TextSource`). */
function textNodeAt(sources: readonly TextSource[], at: number): number {
  let lo = 0;
  let hi = sources.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sources[mid].start < at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Whether `test` holds of `el` or of an element above it in the flat tree,
 * every answer found on the way kept in `known` for the walks after it: a
 * subtree build asks it of each entry of each list it splices, and a walk
 * to the top of the document for each was most of the build of a sparkle
 * in a long article.
 */
/** The bits of what is at or above an element (`buildSubtrees`). */
const UNDRAWN_ABOVE = 1;
const ROOT_ABOVE = 2;
const UNSLOTTED_ABOVE = 4;

function atOrAbove(
  el: Element | null,
  test: (at: Element) => boolean,
  known: Map<Element, boolean>,
): boolean {
  const path: Element[] = [];
  let answer = false;
  for (let at = el; at; at = flatParentOf(at)) {
    const was = known.get(at);
    if (was !== undefined) {
      answer = was;
      break;
    }
    path.push(at);
    if (test(at)) {
      answer = true;
      break;
    }
  }
  for (const at of path) known.set(at, answer);
  return answer;
}

/** Whether `node` is in what a root or a tail builds: the root's element
 *  or in it, or one of a tail's nodes or in one. */
function insideRoot(node: ChildNode, o: SubtreeRoot): boolean {
  const tail = o.tail;
  if (!tail) {
    const holder = isElement(node) ? node : (node.parent as Element | null);
    return !!holder && isElement(holder) && within(holder, o.el!);
  }
  // through a shadow tree's host, as `connected` goes: a tail that builds a
  // host builds what its tree holds
  let at: { parent: unknown } = node;
  for (;;) {
    while (at.parent && at.parent !== tail.node) {
      at = at.parent as { parent: unknown };
    }
    if (at.parent === tail.node) return tail.nodes.has(at as ChildNode);
    if (!(at instanceof ShadowRoot)) return false;
    at = at.host;
  }
}

/** Whether a list's entry for a box of `el` comes before what a build of a
 *  root or a tail adds to the list (`before`): a tail's holder's own
 *  entries do, but for its `::after`, which the tail builds. */
/** The fewest a number may move by, as a share of its size, before what a
 *  build of subtrees numbers between two others is too close to tell
 *  apart (`orderRuns`). */
const ORDER_PRECISION = 2 ** -40;

/** A build of subtrees' runs in the tree's order (`StyleEntry`). */
interface OrderRuns {
  /** Whether a place is in a root's old subtree, or in what a gone seed
   *  held. */
  inRun(order: number): boolean;
  /** Whether an entry of a list, whose element is in no run, comes before
   *  root `i`'s new entries: an element before the root's, or one around
   *  it, but for its `::after`. Asked by a walk where its element has no
   *  number (`beforeRoot`). */
  before(el: Element, entry: unknown, i: number): boolean;
}

/**
 * Where each root's old subtree is in the tree's order, from its element's
 * `order` to its `end`, or a tail's past the element before it to the end
 * of what holds it, and where what follows starts; and what each built,
 * numbered there, with what is around it made to hold the new numbers.
 * Null where a root or a tail has no number, or what it builds would be
 * numbered too finely to tell apart (`ORDER_PRECISION`): that build goes
 * by the walks, and leaves what it built with no number. The places of
 * what a gone seed held are runs too, where they have numbers. One pass of
 * the numbers alone, where finding each entry's element in the document
 * was a walk.
 */
function orderRuns(
  olds: readonly SubtreeRoot[],
  styles: ReadonlyMap<Element, StyleEntry>,
  built: readonly SubtreeBuild[],
  gone: ReadonlySet<Element>,
): OrderRuns | null {
  // each root's run from its element's number to its end; a tail's past
  // the end of the element before it, to the end of what holds it — the
  // document's end for the document's own children
  const los: number[] = [];
  const ends: number[] = [];
  const open: boolean[] = [];
  /** The number of what holds a tail, and its end: what is around it. */
  const holders: [number, number][] = [];
  for (const o of olds) {
    if (o.tail) {
      const before = o.tail.node.children[o.tail.from - 1];
      const prev = isElement(before) ? styles.get(before) : undefined;
      if (prev?.end === undefined) return null;
      let holder: [number, number] = [-Infinity, Infinity];
      if (o.el) {
        const at = styles.get(o.el);
        if (at?.order === undefined || at.end === undefined) return null;
        holder = [at.order, at.end];
      }
      los.push(prev.end);
      ends.push(holder[1]);
      open.push(true);
      holders.push(holder);
      continue;
    }
    if (!o.el) return null;
    const entry = styles.get(o.el);
    if (entry?.order === undefined || entry.end === undefined) return null;
    los.push(entry.order);
    ends.push(entry.end);
    open.push(false);
    holders.push([entry.order, entry.end]);
  }
  const runs: [number, number, boolean][] = olds.map((_, i) => [
    los[i],
    ends[i],
    open[i],
  ]);
  for (const el of gone) {
    const entry = styles.get(el);
    if (entry?.order !== undefined && entry.end !== undefined) {
      runs.push([entry.order, entry.end, false]);
    }
  }
  // what follows each old subtree: the least number past its end
  const his = ends.map(() => Infinity);
  for (const entry of styles.values()) {
    const at = entry.order;
    if (at === undefined) continue;
    for (let i = 0; i < ends.length; i += 1) {
      if (at > ends[i] && at < his[i]) his[i] = at;
    }
  }
  // and where the new entries go: a root's from its element's number, a
  // tail's past its start
  const steps: number[] = [];
  for (let i = 0; i < olds.length; i += 1) {
    const count = Math.max(1, built[i].styles.size) + (open[i] ? 1 : 0);
    const hi = Number.isFinite(his[i])
      ? his[i]
      : (Number.isFinite(ends[i]) ? ends[i] : los[i]) + count + 1;
    const step = (hi - los[i]) / count;
    if (!(step > Math.max(1, Math.abs(los[i])) * ORDER_PRECISION)) return null;
    steps.push(step);
  }
  // numbered now, and what is around each made to hold what it numbered
  for (let i = 0; i < olds.length; i += 1) {
    const base = los[i] + (open[i] ? steps[i] : 0);
    let last = -Infinity;
    for (const entry of built[i].styles.values()) {
      if (entry.order === undefined || entry.end === undefined) continue;
      entry.order = base + entry.order * steps[i];
      entry.end = base + entry.end * steps[i];
      if (entry.end > last) last = entry.end;
    }
    const o = olds[i];
    for (
      let at: Element | null = o.tail ? o.el : o.el && flatParentOf(o.el);
      at;
      at = flatParentOf(at)
    ) {
      const entry = styles.get(at);
      if (entry?.end === undefined) break;
      if (entry.end < last) entry.end = last;
    }
  }
  const inRun = (at: number): boolean => {
    for (const [lo, end, after] of runs) {
      if ((after ? at > lo : at >= lo) && at <= end) return true;
    }
    return false;
  };
  return {
    inRun,
    before(el, entry, i) {
      const at = styles.get(el);
      if (at?.order === undefined || at.end === undefined) {
        return beforeRoot(el, entry, olds[i]);
      }
      // what is around the root, or what holds the tail and is around it:
      // before it, but for its `::after`
      const [order, end] = holders[i];
      const around = open[i]
        ? at.order <= order && at.end >= end
        : at.order < order && at.end >= order;
      if (around) {
        const box = entry instanceof Box ? entry : null;
        return box?.pseudo !== 'after';
      }
      return open[i] ? at.order <= los[i] : at.order < los[i];
    },
  };
}

/** A build's new entries numbered after every number of the tree's, where
 *  they end the document (`buildSubtrees`' `atEnd`), or numbered not at
 *  all, where nothing says where they go. */
function numberAtEnd(
  styles: ReadonlyMap<Element, StyleEntry>,
  built: readonly SubtreeBuild[],
  numbered: boolean,
): void {
  let next = -Infinity;
  if (numbered) {
    for (const entry of styles.values()) {
      if (entry.end !== undefined && entry.end > next) next = entry.end;
    }
    next = Number.isFinite(next) ? next + 1 : 0;
  }
  for (const b of built) {
    let size = 0;
    for (const entry of b.styles.values()) {
      if (entry.order === undefined || entry.end === undefined || !numbered) {
        entry.order = entry.end = undefined;
        continue;
      }
      entry.order += next;
      entry.end += next;
      size = Math.max(size, entry.end - next + 1);
    }
    next += size;
  }
}

function beforeRoot(el: Element, entry: unknown, o: SubtreeRoot): boolean {
  if (!o.tail) return before(el, entry, o.el!);
  if (insideRoot(el, o)) return false;
  if (o.el && (el === o.el || within(o.el, el))) {
    const box = entry instanceof Box ? entry : null;
    return box?.pseudo !== 'after';
  }
  return precedes(el, o.first);
}

/**
 * Whether a box kept after `from` in the document's order — none of the
 * roots' and tails' — is one `test` says: one that reads a counter, or a
 * quote's depth (`readsCounter`), which the new boxes' builds read none of
 * they did not make (`CounterScopes`), and which a root that counts
 * otherwise than it did would make another number; or any at all. A
 * stream's tail is at the document's end, with nothing after it.
 */
function boxesAfter(
  from: SubtreeRoot,
  olds: readonly SubtreeRoot[],
  test: (box: Box) => boolean,
): Box | null {
  const replaced = (box: Box): boolean => olds.some((o) => o.boxes.has(box));
  const reads = (root: Box): Box | null => {
    const stack = [root];
    while (stack.length) {
      const box = stack.pop()!;
      if (replaced(box)) continue;
      if (test(box)) return box;
      for (const child of box.children) stack.push(child);
    }
    return null;
  };
  // after its run in its parent, then after each box around it in theirs
  let at = from.parent;
  for (let k = from.index + from.count; k < at.children.length; k += 1) {
    const found = reads(at.children[k]);
    if (found) return found;
  }
  for (; at.parent; at = at.parent) {
    const siblings = at.parent.children;
    for (let k = siblings.indexOf(at) + 1; k < siblings.length; k += 1) {
      const found = reads(siblings[k]);
      if (found) return found;
    }
  }
  return null;
}

/** Whether any box of a tree reads a counter or a quote's depth
 *  (`readsCounter`), kept by the tree and carried to the next a build of
 *  subtrees makes by what it built (`buildSubtrees`). A list that gains or
 *  loses items asks what after it reads one, which was a walk of all of the
 *  document after it at every toggle of a menu, on a page with no numbered
 *  list at all. A restyle in place changes no `content` or marker. */
const COUNTER_READERS = new WeakMap<BoxTree, boolean>();

function readsCounters(tree: BoxTree): boolean {
  let known = COUNTER_READERS.get(tree);
  if (known === undefined) {
    known = holdsReader(tree.root);
    COUNTER_READERS.set(tree, known);
  }
  return known;
}

/** Whether `root` or any box in it reads a counter. */
function holdsReader(root: Box): boolean {
  const stack = [root];
  while (stack.length) {
    const box = stack.pop()!;
    if (readsCounter(box)) return true;
    for (const child of box.children) stack.push(child);
  }
  return false;
}

/** Whether a box is a list item's own: what an item holds as text carries
 *  its style and its element, and is no item. */
function isListItem(box: Box): boolean {
  return (
    isItemStyle(box.style) &&
    (box.el !== null || !!box.pseudo) &&
    box.kind !== 'text'
  );
}

/** Whether a box reads a counter or a quote's depth: a numbered marker, a
 *  `::marker` or a pseudo-element whose content has one. */
function readsCounter(box: Box): boolean {
  const style = box.style;
  if (isListItem(box) && numberedMarker(style)) return true;
  const marker = box.marker?.style?.content;
  if (Array.isArray(marker) && contentReads(marker as ContentItem[])) {
    return true;
  }
  return (
    !!box.pseudo &&
    Array.isArray(style.content) &&
    contentReads(style.content as ContentItem[])
  );
}

/**
 * What a box after roots built again reads of a counter that can be what
 * they counted (`readsCounter`, `buildSubtrees`), of the names they touched
 * (`touched`): a quote's depth, or every instance of a
 * name in `counters()`, which are `EVERYWHERE`; or a counter whose instance
 * — made by the nearest reset of its name on the box, on a box before it
 * among its siblings, or on a box around it and those before it (CSS
 * Lists 3, 4.4) — is made by a box `before` says is a root's or holds one,
 * or before such a box. Null for none. One made after the roots counts from
 * there, whatever they did: Apple's footnotes are an `<ol>`, which makes its
 * own `list-item`, and every section built again before them was a build of
 * the whole page. And a name they did not touch reads as it did: Wikipedia's
 * menus gain a `<ul>` as they load, above citations that read a quote.
 */
function countsAcross(
  box: Box,
  before: (box: Box) => boolean,
  touched: ReadonlySet<string>,
): string | null {
  for (const { name, every } of countersOf(box)) {
    if (!touched.has(name)) continue;
    if (every) return EVERYWHERE;
    for (let at: Box | null = box; ; at = at.parent) {
      if (!at || before(at)) return name;
      if (resets(at, name)) break;
      const siblings = at.parent?.children ?? [];
      let made = false;
      for (let k = siblings.indexOf(at) - 1; k >= 0 && !made; k -= 1) {
        if (before(siblings[k])) return name;
        made = resets(siblings[k], name);
      }
      if (made) break;
    }
  }
  return null;
}

/** The names of the counters a box reads (`readsCounter`), and whether it
 *  reads every instance of the name in scope: a quote's depth is the name
 *  `QUOTE_DEPTH`, all of whose opens and closes it counts. */
function countersOf(box: Box): { name: string; every: boolean }[] {
  const names: { name: string; every: boolean }[] = [];
  const style = box.style;
  if (isListItem(box) && numberedMarker(style)) {
    names.push({ name: 'list-item', every: false });
  }
  for (const content of [
    box.marker?.style?.content,
    box.pseudo ? style.content : null,
  ]) {
    if (!Array.isArray(content)) continue;
    for (const item of content as ContentItem[]) {
      if (item.kind === 'counter')
        names.push({ name: item.name, every: false });
      else if (item.kind === 'counters') {
        names.push({ name: item.name, every: true });
      } else if (
        item.kind !== 'string' &&
        item.kind !== 'url' &&
        item.kind !== 'attr'
      ) {
        names.push({ name: QUOTE_DEPTH, every: true });
      }
    }
  }
  return names;
}

/** Every name a run of boxes changes (`countedBy`), into `names`: a quote's
 *  depth among them, which is read wherever it changes. */
function countedNames(run: readonly Box[], names: Set<string>): void {
  const stack = [...run];
  while (stack.length) {
    const box = stack.pop()!;
    const style = box.style;
    if (isListItem(box)) names.add('list-item');
    const marker = MARKER_COUNTS.get(box);
    for (const list of [
      style.counterReset,
      style.counterIncrement,
      style.counterSet,
      marker?.counterReset,
      marker?.counterIncrement,
      marker?.counterSet,
    ]) {
      for (const change of list ?? []) names.add(change.name);
    }
    if (COUNTER_READS.get(box)?.some((read) => read.name === QUOTE_DEPTH)) {
      names.add(QUOTE_DEPTH);
    }
    for (const child of box.children) stack.push(child);
  }
}

/**
 * The element a build apart has to start from to make the counter `name`
 * for itself: the nearest box around `box`, or `box`, that resets it — and
 * reads it from inside the element that made it, which is all it can answer
 * for (`CounterScopes._answers`) — or the nearest element around that a
 * build can start from (`canRebuild`). Null where none does, the counter
 * being the document's, a sibling's or made where it is first used: no
 * build of less than the whole document can say what such a counter reaches.
 */
function makerAround(
  box: Box,
  name: string,
  firstBoxes: ReadonlyMap<Element, Box>,
): Element | null {
  for (let at: Box | null = box; at; at = at.parent) {
    if (!resets(at, name)) continue;
    for (let el = at.el; el; el = flatParentOf(el)) {
      if (canRebuild(el, firstBoxes) && inLightTree(el)) return el;
    }
    return null;
  }
  return null;
}

/** Whether a box makes a counter of `name` (`counter-reset`). */
function resets(box: Box, name: string): boolean {
  return !!box.style.counterReset?.some((c) => c.name === name);
}

/** Whether generated content has a counter or a quote in it. */
function contentReads(items: readonly ContentItem[]): boolean {
  for (const item of items) {
    if (item.kind !== 'string' && item.kind !== 'url' && item.kind !== 'attr') {
      return true;
    }
  }
  return false;
}

/**
 * `el`'s old box, as the root of a subtree build: its only box, a block
 * or a flex box in the flow, the child of its parent element's block or
 * flex box, its subtree hosting no shadow tree and with no box in the top
 * layer, and where in the document's text its subtree's is — from what the
 * boxes before it in its ancestors hold, where it holds none. Null where
 * any of that is not so.
 */
function subtreeRoot(
  el: Element,
  firstBoxes: ReadonlyMap<Element, Box>,
): SubtreeRoot | null {
  if (!canRebuild(el, firstBoxes) || !inLightTree(el)) return null;
  const box = firstBoxes.get(el)!;
  const parent = box.parent!;
  const index = parent.children.indexOf(box);
  if (index < 0) return null;
  let depth = 0;
  for (let at: Box | null = parent; at?.parent; at = at.parent) depth += 1;
  if (depth > MAX_DEPTH - 64) return null;
  const found = oldBoxes([box]);
  if (!found) return null;
  let start = Infinity;
  let end = -Infinity;
  if (box.subtreeTextEnd > box.subtreeTextStart) {
    start = box.subtreeTextStart;
    end = box.subtreeTextEnd;
  }
  return {
    el,
    tail: null,
    first: el,
    box,
    parent,
    index,
    count: 1,
    depth,
    start,
    end,
    boxes: found.boxes,
    listItems: found.listItems,
    counts: found.counts,
    reads: found.reads,
  };
}

/**
 * The text of what the fix-up took out of each root, white space between its
 * blocks, into where its text starts and ends: it is the document's text
 * where the builder pushed it, its parent says where, and no walk of the
 * root's boxes finds it. Once over the document's text for all the roots,
 * each box asked once for the root it is in: asked for each root, a sheet
 * that styled 749 of Wikipedia's headings took 1.5 seconds to find them.
 */
function holdDroppedText(
  olds: readonly SubtreeRoot[],
  textBoxes: readonly Box[],
): void {
  // A root with text has its text in one run of the text boxes, which are
  // in the order of the text, so what the fix-up dropped from it is next to
  // that run, either side of it: found from there, a toggle of a menu asked
  // every text box of the document whose root it was in.
  if (olds.every((o) => o.end > o.start)) {
    for (const o of olds) {
      const under = (box: Box): boolean => {
        for (let at = box.parent; at; at = at.parent) {
          if (at === o.box) return true;
        }
        return false;
      };
      const held = (box: Box): void => {
        if (o.boxes.has(box)) return;
        o.start = Math.min(o.start, box.textStart);
        o.end = Math.max(o.end, box.textEnd);
      };
      const from = textBoxAt(textBoxes, o.start);
      for (let k = from - 1; k >= 0 && under(textBoxes[k]); k -= 1) {
        held(textBoxes[k]);
      }
      let k = from;
      for (; k < textBoxes.length && textBoxes[k].textStart < o.end; k += 1) {
        if (under(textBoxes[k])) held(textBoxes[k]);
      }
      for (; k < textBoxes.length && under(textBoxes[k]); k += 1) {
        held(textBoxes[k]);
      }
    }
    return;
  }
  const rootOf = new Map<Box, SubtreeRoot | null>();
  for (const old of olds) rootOf.set(old.box, old);
  const above: Box[] = [];
  for (const text of textBoxes) {
    let root: SubtreeRoot | null | undefined;
    for (let at = text.parent; at; at = at.parent) {
      root = rootOf.get(at);
      if (root !== undefined) break;
      above.push(at);
    }
    while (above.length) rootOf.set(above.pop()!, root ?? null);
    if (!root || root.boxes.has(text)) continue;
    root.start = Math.min(root.start, text.textStart);
    root.end = Math.max(root.end, text.textEnd);
  }
}

/** Every box of a run of old boxes and what they hold, with how many list
 *  items they hold that number nothing, whether any other changes a counter
 *  or reads one, or a quote (`counts`), and what they read, in their order
 *  (`COUNTER_READS`): null where one is in the top layer, which no build
 *  apart takes apart. */
function oldBoxes(run: readonly Box[]): {
  boxes: Set<Box>;
  listItems: number;
  counts: boolean;
  reads: CounterRead[];
} | null {
  const boxes = new Set<Box>();
  const reads: CounterRead[] = [];
  let listItems = 0;
  let counted = false;
  const stack = [...run].reverse();
  while (stack.length) {
    const at = stack.pop()!;
    boxes.add(at);
    if (at.topLayer) return null;
    if (isListItem(at)) listItems += 1;
    const read = COUNTER_READS.get(at);
    if (read) reads.push(...read);
    if (read || counts(at)) counted = true;
    for (let i = at.children.length - 1; i >= 0; i -= 1) {
      stack.push(at.children[i]);
    }
  }
  return { boxes, listItems, counts: counted, reads };
}

/**
 * The end of what `node` holds — an element, or the document — from its
 * child at `from` on, as the root of a subtree build (`Builder.runTail`):
 * where the child before is a block-level box of the holder's own in the
 * flow, which stays, and whose line it ended, so that what comes after it
 * starts where the builder starts a build of its own — its white space,
 * the word it is in and the holder's anonymous blocks as a block leaves
 * them. The holder's box stays as it is: a block container in the
 * document's own tree, hosting no shadow tree and with nothing it holds
 * moved elsewhere (`TAILS_REFUSED`). Its old boxes are the run of the
 * holder box's children after the box before, its `::after` with them, and
 * its text from where that box's line ended (`textAfterBox`) to where the
 * holder's did. Null where any of that is not so.
 */
function tailRoot(
  node: ParentNode,
  from: number,
  tree: BoxTree,
  document: { children: unknown },
  firstBoxes: ReadonlyMap<Element, Box>,
): SubtreeRoot | null {
  const kids = node.children;
  if (from <= 0 || from >= kids.length) return null;
  const holder = isElement(node) ? node : null;
  let box: Box | undefined;
  if (holder) {
    box = firstBoxes.get(holder);
    if (
      !box ||
      box.el !== holder ||
      box.pseudo ||
      !inLightTree(holder) ||
      holdsShadow(holder) ||
      flatChildrenOf(holder) !== holder.children ||
      TAILS_REFUSED.has(tagOf(holder)) ||
      // a tail of a scroller, or of what is in one, leaves its marker
      // group as it was
      MARKER_GROUPS.has(box) ||
      insideMarkerScroller(holder, firstBoxes)
    ) {
      return null;
    }
  } else {
    // the document's own children, which the root box holds
    if (node !== document) return null;
    box = tree.root;
  }
  // a block's, or a flex or grid box's, whose children are each an item of
  // their own, with nothing before one that its fix-up carries to it
  const items = box.kind === 'flex';
  if ((box.kind !== 'block' && !items) || box.style.skipsContents) {
    return null;
  }
  const before = kids[from - 1];
  const after = isElement(before) ? firstBoxes.get(before) : undefined;
  if (!after || !endsLine(after, before as Element, box)) return null;
  let index = box.children.indexOf(after);
  if (index < 0) return null;
  // and the boxes it makes beside itself, its `::scroll-button()`s and a
  // `::scroll-marker-group` placed after it, which are the element's and
  // no part of the tail: built from the next node on, the tail makes none
  // of them again, and a script's read in the middle of the parse left a
  // carousel with no markers
  while (
    index + 1 < box.children.length &&
    GENERATED_FROM.get(box.children[index + 1]) === before &&
    (box.children[index + 1].pseudo === 'scroll-button' ||
      box.children[index + 1].pseudo === 'scroll-marker-group')
  ) {
    index += 1;
  }
  const ran = items ? 0 : ranBefore(after, box);
  if (ran < 0) return null;
  // where only floats and boxes out of the flow came before, whether they
  // are wrapped, which a whole build wraps as the tail has it
  let wrapped = false;
  if (!(ran & RAN_INLINE) && ran & RAN_OUT) {
    for (let k = index - 1; k >= 0; k -= 1) {
      const at = box.children[k];
      if (!at.el && !at.pseudo && at.kind === 'block') {
        wrapped = true;
        break;
      }
      if (at.outOfFlow || at.isFloat) break;
    }
  }
  const start = textAfterBox(after, tree.textBoxes);
  const end = holder ? textAfterBox(box, tree.textBoxes) : tree.text.length;
  if (start < 0 || end < start) return null;
  let depth = 0;
  for (let at: Box | null = box; at?.parent; at = at.parent) depth += 1;
  if (depth > MAX_DEPTH - 64) return null;
  const run = box.children.slice(index + 1);
  const found = oldBoxes(run);
  if (!found) return null;
  return {
    el: holder,
    tail: { node, from, nodes: new Set(kids.slice(from)), ran, wrapped },
    first: kids[from],
    box,
    parent: box,
    index: index + 1,
    count: run.length,
    depth,
    start,
    end,
    boxes: found.boxes,
    listItems: found.listItems,
    counts: found.counts,
    reads: found.reads,
  };
}

/** Whether `el`'s box can be what a tail of `holder`'s box follows
 *  (`tailRoot`): its element's only box, a block-level box of the holder's
 *  own — a block, a flex box, a table — in the flow, which ends the line
 *  before what follows it. */
function endsLine(box: Box, el: Element, holder: Box): boolean {
  return (
    box.el === el &&
    !box.pseudo &&
    box.parent === holder &&
    (box.kind === 'block' || box.kind === 'flex' || box.kind === 'table') &&
    isBlockLevel(box) &&
    !box.outOfFlow &&
    !box.isFloat &&
    !box.topLayer &&
    box.style.overlay !== 'auto' &&
    // a break that clears the floats is a block that ended no line
    // (`_elementIn`), and every other the builder made ended one
    tagOf(el) !== 'br'
  );
}

/**
 * Where a tail of what `node` holds starts, for a change that touched its
 * children from `touched` on (`HtmlViewNode._subtreeRoots`): after the last
 * of its children before that whose box ends the line in the holder's box
 * (`endsLine`) — what comes between is built again with what changed. -1
 * where there is none, or the holder's box holds no block (`tailRoot`
 * says the rest).
 */
export function tailFrom(
  node: ParentNode,
  touched: ChildNode,
  firstBoxes: ReadonlyMap<Element, Box>,
  tree: BoxTree,
): number {
  const holder = isElement(node) ? firstBoxes.get(node) : tree.root;
  if (!holder || (holder.kind !== 'block' && holder.kind !== 'flex')) {
    return -1;
  }
  const kids = node.children;
  for (let i = kids.lastIndexOf(touched) - 1; i >= 0; i -= 1) {
    const kid = kids[i];
    if (!isElement(kid)) continue;
    const box = firstBoxes.get(kid);
    if (box && endsLine(box, kid, holder)) return i + 1;
  }
  return -1;
}

/** The elements whose children no tail is built of: what holds them is
 *  laid out or drawn otherwise than its children are in a block — a
 *  `<details>`'s content in a `::details-content`, a fieldset's legend on
 *  its border, a control's. The root element's are built as a block's
 *  are: Apple's scripts put a probe of the viewport after the `<body>` at
 *  every step of a drag, and take it out, and each built the document. */
const TAILS_REFUSED = new Set([
  'details',
  'summary',
  'fieldset',
  'legend',
  'button',
  'select',
  'option',
  'optgroup',
  'textarea',
  'datalist',
]);

/**
 * Where a root with no text of its own starts in the document's text, from
 * `at`, where the text of the tree's boxes before it ends: past the text of
 * what the fix-up took out of the tree right there, whitespace a block
 * holds, where its text node is before the root — which the builder pushed
 * before the root's, and no box's range in the tree says.
 */
function pastDropped(
  at: number,
  root: Element,
  textBoxes: readonly Box[],
  textNodes: readonly TextSource[],
): number {
  for (;;) {
    const next = textBoxes.find((box) => box.textStart === at);
    if (!next || inTree(next)) return at;
    const source = textNodes.find((node) => node.start <= at && at < node.end);
    if (!source || !precedes(source.node, root)) {
      return at;
    }
    at = next.textEnd;
  }
}

/** Whether a box is in its tree: each box above it holds the one below. */
function inTree(box: Box): boolean {
  let at = box;
  for (; at.parent; at = at.parent) {
    if (!at.parent.children.includes(at)) return false;
  }
  return true;
}

/**
 * Whether `el`'s box can be the root of a subtree build, by what the box
 * is: its element's only box, a block or a flex box in the flow, the child
 * of its parent element's block or flex box, and no `<html>` or `<body>`,
 * whose styles the root box's and the viewport's are read from. What its
 * subtree holds is asked as it is built (`buildSubtrees`).
 */
export function canRebuild(
  el: Element,
  firstBoxes: ReadonlyMap<Element, Box>,
): boolean {
  const box = firstBoxes.get(el);
  const parent = box?.parent;
  const up = flatParentOf(el);
  if (!box || !parent || !up || parent.el !== up || parent.pseudo) return false;
  if (box.el !== el || box.pseudo) return false;
  if (box.kind !== 'block' && box.kind !== 'flex') return false;
  // and block-level: an inline-block is in the line around it, whose word
  // a `capitalize` carries into it
  if (!isBlockLevel(box)) return false;
  if (box.isFloat || box.topLayer) return false;
  if (box.outOfFlow && !placedApart(box, parent)) return false;
  if (box.style.overlay === 'auto') return false;
  if (parent.kind !== 'block' && parent.kind !== 'flex') return false;
  if (insideMarkerScroller(el, firstBoxes)) return false;
  // what it made beside itself goes with what is around it: a carousel whose
  // class gave it its buttons kept them once the class was gone
  if (HAS_BESIDE.has(box)) return false;
  // the line around a legend in the middle of one is its fieldset's
  if (LEGENDS_IN_TEXT.has(box)) return false;
  const tag = tagOf(el);
  return tag !== 'html' && tag !== 'body';
}

/**
 * Whether a box out of the flow is a root a build can make apart from its
 * siblings, as an in-flow block is (`canRebuild`): one positioned absolutely
 * or fixed, in a block of an element's that lays out no lines, beside no
 * anonymous box — so that no run of inline content is around it, which
 * would hold a space before it from its line's end (`after`'s `held`), or
 * wrap it with what it is beside (`fixUp`), and what it holds starts and
 * ends a block's line of its own. NewsSite's dropdown, and the bars of the
 * arrow beside it, made every build of them a build of the label they are in,
 * and the layout after it laid out each flex row of the navigation bar.
 */
function placedApart(box: Box, parent: Box): boolean {
  const position = box.style.position;
  if (position !== 'absolute' && position !== 'fixed') return false;
  if (!parent.el || parent.pseudo || parent.lines?.length) return false;
  for (const kid of parent.children) {
    if (!kid.el || (!kid.outOfFlow && !isBlockLevel(kid))) return false;
  }
  return true;
}

/**
 * Whether an element is in the document's own tree and where its parent
 * is in the flat tree too, as each element around it is: in no shadow tree,
 * and assigned to no slot. A subtree of such an element is a run of the
 * document's order, and its text one of the document's text, and a build
 * of it finds the boxes and the entries it replaces by where their
 * elements are in it (`within`, `before`).
 */
export function inLightTree(el: Element): boolean {
  for (let at: Element = el; ;) {
    const parent = at.parent;
    if (!parent || parent instanceof ShadowRoot) return false;
    if (!isElement(parent)) return true;
    if (flatParentOf(at) !== parent) return false;
    at = parent;
  }
}

/** Whether a box's element hosts a shadow tree, or is at the top of one:
 *  what a subtree build of the document's own tree cannot take apart, since
 *  what such a tree holds is no run of the document's order. */
function holdsShadow(el: Element): boolean {
  return shadowRootOf(el) !== null || el.parent instanceof ShadowRoot;
}

/**
 * Whether a float or a box out of the flow can come after a space on a line
 * (`after`'s `held`): there is inline content before it, or an anonymous
 * box that may hold some, in what holds it. After a block, or first in a
 * block, no line has started: Apple's menu counts its search results in an
 * empty absolute box, and each count laid out the whole document.
 */
function mayFollowSpace(box: Box): boolean {
  for (let at = box; ;) {
    const parent = at.parent;
    if (!parent) return false;
    const kids = parent.children;
    for (let i = kids.indexOf(at) - 1; i >= 0; i -= 1) {
      const kid = kids[i];
      if (kid.outOfFlow || kid.isFloat) continue;
      return !kid.el || !isBlockLevel(kid);
    }
    if (parent.kind !== 'inline') return false;
    at = parent;
  }
}

/**
 * What a run of boxes does to the counters and the quotes around it, in
 * their order, and how those of its boxes that do are nested — a counter a
 * box resets reaches what it holds, or what is around it, and a box beside
 * it reads otherwise: two runs alike leave what comes after them to count
 * from where it did, whatever else they hold. Wikipedia's articles number
 * their references, and a change to a section that holds a list built the
 * whole document for what that list could have done to them. And what they
 * read: alike but for that, a caption the fix-up moved was read in another
 * order than its boxes have.
 */
function countedBy(run: readonly Box[]): string {
  const counted: unknown[] = [];
  const stack = [...run].reverse().map((box) => ({ box, depth: 0 }));
  /** The depth of the deepest box around this one and the last that
   *  counted, the shape of what holds them. */
  let around = 0;
  while (stack.length) {
    const { box, depth } = stack.pop()!;
    const style = box.style;
    const item = isListItem(box);
    around = Math.min(around, depth - 1);
    const reads = COUNTER_READS.get(box);
    const marker = MARKER_COUNTS.get(box);
    if (item || counts(box)) {
      counted.push([
        depth,
        around,
        item,
        box.topLayer,
        style.counterReset,
        style.counterIncrement,
        style.counterSet,
        box.el ? attr(box.el, 'value') : null,
        box.pseudo ? style.content : null,
        reads ?? null,
        (style.contain & CONTAIN_STYLE) !== 0,
        marker && [
          marker.counterReset,
          marker.counterIncrement,
          marker.counterSet,
        ],
      ]);
      around = depth;
    }
    for (let i = box.children.length - 1; i >= 0; i -= 1) {
      stack.push({ box: box.children[i], depth: depth + 1 });
    }
  }
  return JSON.stringify(counted);
}

/** Whether a style changes a counter. */
function countsAny(style: ComputedStyle): boolean {
  return !!(style.counterReset || style.counterIncrement || style.counterSet);
}

/** The style of a list item's `::marker` where it changes a counter, by the
 *  item's box: the marker is no box in the tree, and its item counts for it
 *  (`countedBy`, `countedNames`, `counts`). */
const MARKER_COUNTS = new WeakMap<Box, ComputedStyle>();

/** Whether a box changes or reads a counter, or a quote, keeps what it holds
 *  from changing one, or is in the top layer: what a subtree holding it
 *  cannot be built apart for. */
function counts(box: Box): boolean {
  // a text carries its element's style, and its element counts for it
  if (box.kind === 'text') return false;
  const style = box.style;
  if (box.topLayer || MARKER_COUNTS.has(box)) return true;
  if (
    style.counterReset ||
    style.counterIncrement ||
    style.counterSet ||
    style.contain & CONTAIN_STYLE ||
    (isListItem(box) && numberedMarker(style))
  ) {
    return true;
  }
  if (box.pseudo && Array.isArray(style.content)) {
    for (const item of style.content as ContentItem[]) {
      if (
        item.kind !== 'string' &&
        item.kind !== 'url' &&
        item.kind !== 'attr'
      ) {
        return true;
      }
    }
  }
  return false;
}

/** Where in the document's text a box that holds none would start: after
 *  the last text of what comes before it among its ancestors' children,
 *  which is the document's order but in a table, whose captions the
 *  fix-up moves (`fixUpTable`) — null there. */
function textBefore(box: Box): number | null {
  for (let at = box; at.parent; at = at.parent) {
    const parent = at.parent;
    if (parent.kind === 'table') return null;
    const siblings = parent.children;
    for (let i = siblings.indexOf(at) - 1; i >= 0; i -= 1) {
      const sib = siblings[i];
      if (sib.subtreeTextEnd > sib.subtreeTextStart) return sib.subtreeTextEnd;
    }
    if (parent.textEnd > parent.textStart) return parent.textEnd;
  }
  return 0;
}

/** Whether `el` is `root` or in it, in the flat tree a build walks. */
function within(el: Element, root: Element): boolean {
  for (let at: Element | null = el; at; at = flatParentOf(at)) {
    if (at === root) return true;
  }
  return false;
}

/** The first element after `el` in the document's order, and not in it,
 *  that `has` holds: whose style a build sets after `el`'s. */
function styledAfter(
  el: Element,
  has: (el: Element) => boolean,
): Element | null {
  for (let at: ChildNode = el; ;) {
    for (let next = at.next; next; next = next.next) {
      const found = firstStyled(next, has);
      if (found) return found;
    }
    const parent: ChildNode | null = at.parent as ChildNode | null;
    if (!parent || !isElement(parent)) return null;
    at = parent;
  }
}

/** The first element in `node`, `node` first, that `has` holds. */
function firstStyled(
  node: ChildNode,
  has: (el: Element) => boolean,
): Element | null {
  if (!isElement(node)) return null;
  if (has(node)) return node;
  for (const child of node.children) {
    const found = firstStyled(child, has);
    if (found) return found;
  }
  return null;
}

/** Whether `el` is still in a document, through the host of each shadow
 *  tree it is in, whose root is a document of its own. */
export function connected(el: Element): boolean {
  let at: { parent: unknown } = el;
  for (;;) {
    while (at.parent) at = at.parent as { parent: unknown };
    if (!(at instanceof ShadowRoot)) break;
    at = at.host;
  }
  return (at as { type?: string }).type === 'root';
}

/** Whether a list's entry for a box of `el` comes before what a build of
 *  `root`'s subtree adds to the list: an element before it in the
 *  document, or one around it, but for its `::after`. */
function before(el: Element, entry: unknown, root: Element): boolean {
  if (el === root || within(el, root)) return false;
  if (within(root, el)) {
    const box = entry instanceof Box ? entry : null;
    return box?.pseudo !== 'after';
  }
  return precedes(el, root);
}

/**
 * Whether `a` comes before `b` in the document, neither in the other: by
 * their places in the parent their chains last share. Not domutils'
 * `compareDocumentPosition`, which starts a node with no children from its
 * parent, and took a text after an element beside it for one before it.
 */
function precedes(a: { parent: unknown }, b: { parent: unknown }): boolean {
  const chain = (node: { parent: unknown }): unknown[] => {
    const out: unknown[] = [];
    for (let at: { parent: unknown } | null = node; at;) {
      out.unshift(at);
      at = at.parent as { parent: unknown } | null;
    }
    return out;
  };
  const up = chain(a);
  const down = chain(b);
  let i = 0;
  while (i < up.length && i < down.length && up[i] === down[i]) i += 1;
  // in two trees: by their places in the flat tree, which the build walks
  if (i === 0) return flatPrecedes(a as ChildNode, b as ChildNode);
  // one in the other
  if (i === up.length || i === down.length) return false;
  const siblings = (up[i - 1] as { children: unknown[] }).children;
  return siblings.indexOf(up[i]) < siblings.indexOf(down[i]);
}

/** `precedes` in the flat tree, for a node in a shadow tree and one
 *  outside it: by their places in the flat parent their chains last share
 *  (`flatChildrenOf`). False where they share none. */
function flatPrecedes(a: ChildNode, b: ChildNode): boolean {
  const chain = (node: ChildNode): ChildNode[] => {
    const out: ChildNode[] = [];
    for (let at: ChildNode | null = node; at; at = flatParentOf(at)) {
      out.unshift(at);
    }
    return out;
  };
  const up = chain(a);
  const down = chain(b);
  let i = 0;
  while (i < up.length && i < down.length && up[i] === down[i]) i += 1;
  if (i === 0 || i === up.length || i === down.length) return false;
  const siblings = flatChildrenOf(up[i - 1] as Element);
  return siblings.indexOf(up[i]) < siblings.indexOf(down[i]);
}

/** A document's first element with an id: one walk of it, the first time
 *  an id is asked for after the tree moved (`ShapeCopies`). Moved by what no
 *  drawing has read yet too, so it is the index's to notice: told of every
 *  change, a walk of what each put in would be every refresh's. */
export function idIndex(root: Element): (id: string) => Element | null {
  let index: Map<string, Element> | null = null;
  let at = -1;
  return (id) => {
    const now = treeGeneration();
    if (!index || at !== now) {
      at = now;
      index = new Map();
      const stack: ChildNode[] = [...root.children].reverse();
      for (let node = stack.pop(); node; node = stack.pop()) {
        if (!isElement(node)) continue;
        const own = node.attribs.id;
        if (own && !index.has(own)) index.set(own, node);
        const children = node.children;
        for (let i = children.length - 1; i >= 0; i -= 1) {
          stack.push(children[i]);
        }
      }
    }
    return index.get(id) ?? null;
  };
}

/**
 * How deep the box tree may go. Everything downstream of the builder — the
 * fix-up pass, layout, paint, the accessor walks — recurses on box depth, so
 * this is the one bound that keeps a degenerately nested document (fuzzer
 * output, a runaway template) from a stack overflow five phases later.
 * Blink's parser flattens at 512 for the same reason; content past the cap
 * is dropped, which beats the alternative of crashing the application.
 *
 * The parser keeps a document to 256 elements (`dom.ts`), so what reaches
 * this is the anonymous boxes a table builds round them, which the builder
 * counts as it goes (`wrappersAround`), since the fix-up makes them after
 * it. Counted as elements, a `display: table-cell` box in another was one
 * level where it is four boxes — a table, a row group, a row and the cell
 * — and every pass pays for a box: painting one takes some 800 bytes of
 * the stack. Two hundred and fifty cells deep, a thousand boxes, layout
 * and paint each ran out of the 984 KB V8 gives the main thread, and the
 * document came out blank. 512 boxes paint in under half of it, and are a
 * cell in a cell 128 deep.
 */
const MAX_DEPTH = 512;

/** The writing mode a box's content is laid out in: its own, but for a
 *  table's rows and row groups, to which `writing-mode` does not apply and
 *  whose cells are in the table's (CSS Writing Modes 4, 3.1), and for a
 *  subgrid, which is laid out in its grid's axes and has no frame of its
 *  own (`subgridsIn`), whose items are in its grid's. */
function flowModeAround(box: Box): ComputedStyle['writingMode'] {
  let at: Box | null = box;
  while (
    at &&
    (at.kind === 'table-row' ||
      at.kind === 'table-row-group' ||
      (at.parent && subgridsIn(at.style, at.parent)))
  ) {
    at = at.parent;
  }
  return (at ?? box).style.writingMode;
}

/** Whether a box of this style in `into` subgrids it on an axis: a grid
 *  with `subgrid` in a grid, which takes its tracks from it whatever its
 *  writing mode, and is laid out in its axes, never in a frame of its own
 *  (`makeFrame`). */
function subgridsIn(style: ComputedStyle, into: Box): boolean {
  return (
    style.grid &&
    !!(style.gridColumns?.subgrid || style.gridRows?.subgrid) &&
    into.kind === 'flex' &&
    into.style.grid
  );
}

function vertical(mode: ComputedStyle['writingMode']): boolean {
  return mode !== 'horizontal-tb';
}

/** Which way along the page an axis of a writing mode runs: `x` or `y`,
 *  and whether towards its far end. */
function axisOn(
  style: ComputedStyle,
  inline: boolean,
): { x: boolean; up: boolean } {
  const mode = style.writingMode;
  const rtl = style.direction === 'rtl';
  if (mode === 'horizontal-tb') {
    return inline ? { x: true, up: rtl } : { x: false, up: false };
  }
  if (inline) return { x: false, up: rtl !== (mode === 'sideways-lr') };
  return { x: true, up: mode !== 'vertical-lr' && mode !== 'sideways-lr' };
}

/**
 * A subgrid whose writing mode is orthogonal to its grid's (CSS Grid 2, 9)
 * is laid out in its grid's axes, as any subgrid is, and has no frame of
 * its own (`subgridsIn`). So what is logical about it is turned onto those
 * axes, as a frame's root has its sides turned (`framedStyle`): its
 * columns are its grid's rows and its rows its grid's columns, and with
 * them its implicit tracks, its gaps, its areas, its flow, its alignments,
 * and its items' places and alignments. Its own columns run whichever way
 * its rows do across the frame it is laid out in, which its `direction`
 * says; where its columns run up that frame, its content is put back
 * across after its layout (`ROWS_UP`). Both are the frame's to say and not
 * its grid's, which may run up it itself: a `vertical-lr` grid, whose rows
 * are put back across (`reflectFrame`), or a subgrid of this kind.
 */
function transposeSubgrid(
  box: Box,
  /** The writing mode of the frame it is laid out in. */
  frame: ComputedStyle['writingMode'],
): void {
  const own = box.style;
  const across = axisOn(own, false);
  const down = axisOn(own, true);
  const rtl = own.direction === 'rtl';
  const out = copyStyle(own);
  // `left` and `right` are its own line's, which its columns run along (CSS
  // Box Alignment 3, 4.1): said as a start and an end before the turn, whose
  // layout reads them against the `direction` it is given here (WPT's
  // css-grid/grid-lanes/subgrid/grid-lanes-subgridded-to-grid/alignment/
  // alignment-left-right-writing-modes)
  if (rtl) {
    out.justifyItems = lineSided(out.justifyItems, out.justifyItemsText);
    out.justifyContent = lineSided(out.justifyContent, out.justifyContentText);
  }
  swapGridAxes(out);
  out.writingMode = 'horizontal-tb';
  // a frame's left is the page's top, and its bottom the page's left, but
  // for a `sideways-lr` one, where each is the other end
  const other = frame === 'sideways-lr';
  out.direction = across.up !== (!across.x && other) ? 'rtl' : 'ltr';
  TRANSPOSED.add(box);
  if (down.up !== (down.x && !other)) ROWS_UP.add(box);
  else ROWS_UP.delete(box);
  box.style = out;
  for (const child of box.children) {
    const item = copyStyle(child.style);
    if (rtl) {
      item.justifySelf = lineSided(item.justifySelf, item.justifySelfText);
    }
    child.style = swapItemAxes(item);
  }
}

/** The subgrids whose rows run up the frame they are laid out in
 *  (`transposeSubgrid`). */
export const ROWS_UP = new WeakSet<Box>();

/** The subgrids laid out with their axes turned onto their frame's
 *  (`transposeSubgrid`): the tracks their layout has for columns are their
 *  rows. */
export const TRANSPOSED = new WeakSet<Box>();

/** The start or the end an alignment's keyword stands for in a box that runs
 *  right to left, where its text is `left` or `right`. */
function lineSided<T extends string>(keyword: T, text: string): T {
  if (/(^|\s)left$/.test(text)) return 'flex-end' as T;
  if (/(^|\s)right$/.test(text)) return 'flex-start' as T;
  return keyword;
}

const GRID_AXIS_PAIRS = [
  ['gridColumns', 'gridRows'],
  ['gridAutoColumns', 'gridAutoRows'],
  ['gridAutoColumnsWritten', 'gridAutoRowsWritten'],
  ['columnGap', 'rowGap'],
  ['columnGapNormal', 'rowGapNormal'],
  ['justifyContent', 'alignContent'],
  ['justifyContentText', 'alignContentText'],
  ['justifyItems', 'alignItems'],
  ['justifyItemsText', 'alignItemsText'],
  ['columnRule', 'rowRule'],
] as const;

const ITEM_AXIS_PAIRS = [
  ['gridColumnStart', 'gridRowStart'],
  ['gridColumnEnd', 'gridRowEnd'],
  ['justifySelf', 'alignSelf'],
  ['justifySelfText', 'alignSelfText'],
] as const;

function swapPairs(
  style: ComputedStyle,
  pairs: readonly (readonly [string, string])[],
): ComputedStyle {
  const s = style as unknown as Record<string, unknown>;
  for (const [a, b] of pairs) [s[a], s[b]] = [s[b], s[a]];
  return style;
}

function swapGridAxes(style: ComputedStyle): ComputedStyle {
  swapPairs(style, GRID_AXIS_PAIRS);
  // `normal` is kept as itself across the columns and as the `stretch` it is
  // down the rows, which is where it is now (CSS Grid 1, 12.8)
  if ((style.alignContent as string) === 'normal') {
    style.alignContent = 'stretch';
  }
  const flow = style.gridAutoFlow;
  style.gridAutoFlow = (
    flow.startsWith('row')
      ? flow.replace('row', 'column')
      : flow.replace('column', 'row')
  ) as ComputedStyle['gridAutoFlow'];
  const areas = style.gridAreas;
  if (areas) {
    const turned = new Map<
      string,
      { rows: [number, number]; columns: [number, number] }
    >();
    for (const [name, at] of areas.areas) {
      turned.set(name, { rows: at.columns, columns: at.rows });
    }
    style.gridAreas = {
      rows: areas.columns,
      columns: areas.rows,
      areas: turned,
    };
  }
  return style;
}

function swapItemAxes(style: ComputedStyle): ComputedStyle {
  return swapPairs(style, ITEM_AXIS_PAIRS);
}

/** What of a `<foreignObject>`'s own style is the drawing's, and none of
 *  its box's (`foreignRootStyle`): where it is, its size, and what moves,
 *  fades, cuts or filters it, which the drawing does to it as it does to
 *  any of its elements — its `overflow` among them, which cuts what it
 *  holds to its rectangle where the drawing draws it (`ForeignObject`). */
const DRAWING_OWNS = [
  'position',
  'float',
  'transform',
  'translate',
  'rotate',
  'scale',
  'perspective',
  'opacity',
  'filter',
  'backdropFilter',
  'clipPath',
  'clip',
  'mask',
  'mixBlendMode',
  'isolation',
  'zIndex',
  'willChange',
  'overlay',
  'overflowX',
  'overflowY',
  'marginTop',
  'marginRight',
  'marginBottom',
  'marginLeft',
  'width',
  'height',
  'minWidth',
  'maxWidth',
  'minHeight',
  'maxHeight',
  'widthKeyword',
  'minWidthKeyword',
  'maxWidthKeyword',
  'minHeightKeyword',
  'maxHeightKeyword',
  'heightKeyword',
  'widthSize',
  'heightSize',
  'minWidthSize',
  'maxWidthSize',
  'minHeightSize',
  'maxHeightSize',
  'top',
  'right',
  'bottom',
  'left',
] as const satisfies readonly (keyof ComputedStyle)[];

/**
 * The style of the box a `<foreignObject>`'s HTML is laid out in: the
 * object's, a block that is its initial containing block, with what the
 * drawing does to the object (`DRAWING_OWNS`) put back to the initial
 * values — the drawing has done it. Its background, its borders and its
 * padding are its box's, as a browser draws them.
 */
/** The root box of what a `<foreignObject>` holds (`runForeign`), which
 *  stands for the object: what it holds takes its percentages of the
 *  object's height (`layoutDocument`). */
export const FOREIGN_ROOTS = new WeakSet<Box>();

function foreignRootStyle(
  own: ComputedStyle,
  initial: ComputedStyle,
): ComputedStyle {
  const style = copyStyle(own);
  const to = style as unknown as Record<string, unknown>;
  const from = initial as unknown as Record<string, unknown>;
  for (const name of DRAWING_OWNS) to[name] = from[name];
  style.display = 'block';
  return style;
}

/** The sharing key the root box's children share under: one root style per
 *  build, and the shared styles last a build (`Cascade.beginSharing`). */
const ROOT_SHARE_KEY = 0;

class Builder {
  private _options: BuildOptions;
  /** The document text, in the pieces it was pushed in — joined once at the
   *  end, so that taking back a line's last space is not a copy of it. */
  private _chunks: string[] = [];
  private _length = 0;
  private _unselectable: number[] = [];
  private _textBoxes: Box[] = [];
  private _textNodes: TextSource[] = [];
  private _textStyles = new Set<ComputedStyle>();
  private _styles = new Map<Element, StyleEntry>();
  /** The last text box's style: runs of text share their parent's, so
   *  most text boxes repeat it and add nothing to `_textStyles`. */
  private _lastTextStyle: ComputedStyle | null = null;
  private _controls: Box[] = [];
  private _media: Box[] = [];
  private _audio: Box[] = [];
  private _embedded: Box[] = [];
  private _links: Box[] = [];
  private _focusables: Box[] = [];
  private _backgrounds: Box[] = [];
  private _contentImages: ContentImage[] = [];
  private _awaiting: Box[] = [];
  private _images: Box[] = [];
  private _awaitingKind: Element[] = [];
  private _relative = false;
  private _tilted = false;
  /** The boxes in a vertical writing mode whose parents are in a
   *  horizontal one, which a frame is made in once the fix-up has run
   *  (`makeFrame`). */
  private _orthogonal: Box[] = [];
  /** The subgrids whose writing mode is orthogonal to their parent grid's,
   *  laid out in its axes with what is logical about them turned
   *  (`transposeSubgrid`). */
  private _transposed: Box[] = [];
  /** Whether the document built is in quirks mode (`BoxTree.quirks`). */
  private _quirks = false;
  /** And in limited-quirks mode (`BoxTree.lineQuirks`). */
  private _limitedQuirks = false;
  /** Those of `_orthogonal` that are horizontal in a vertical flow's frame,
   *  with that flow's writing mode. */
  private _turnBack = new Map<Box, ComputedStyle['writingMode']>();
  private _readingFlow = false;
  private _positionedInline = false;
  private _scrollButtonsMade = false;
  private _anchors = false;
  private _trims = false;
  private _negative = false;
  private _firstLine = false;
  private _nestedOutOfLine = false;
  private _movedInline = false;
  private _clipText = false;
  private _mathml = false;
  /** The CSS counters in scope, for `counter()` in generated content. */
  private _scopes = new CounterScopes();
  /** Whether anything built changed a counter or read one, or opened or
   *  closed a quote: what a subtree cannot be built apart from what is
   *  around it for (`runSubtree`). */
  private _counts = false;
  /** How many list items counted the `list-item` counter and did nothing
   *  else to a counter, their markers no number (`numberedMarker`): what a
   *  subtree build holds to the count of the subtree it replaces. */
  private _listItems = 0;
  /** How many quotes generated content has opened and not closed. */
  private _quoteDepth = 0;
  /** Whether a counter counts down (`BoxTree.reversed`). */
  private _reversed = false;
  /** Where the inline content being built stands, for collapsing white
   *  space across element boundaries. */
  private _ws: Collapse = 'start';
  /** The white space `white-space-trim: discard-inner` discards at the start
   *  of the box being built, until something else is in it (`Lead`). */
  private _lead: Lead | null = null;
  /** Where the last thing that is no text was put, a break or an atomic
   *  inline's place: no white space before it ends a box. */
  private _solid = 0;
  /** Whether the word the inline content being built is in has had its
   *  first letter, for `text-transform: capitalize`: a word runs on across
   *  element boundaries, as white space collapses across them. */
  private _lettered = false;
  private _depth = 0;
  /** The `::first-letter` whose letter is still to come, for the block
   *  container whose first line has not begun. Null when there is none,
   *  and once anything but a letter begins that line. */
  private _firstLetter: LetterSearch | null = null;
  /** The `<foreignObject>`s built, by the object; null until one is. */
  private _foreign: Map<Element, ForeignObject> | null = null;
  /** What this build's drawings share (`BoxTree.shapeCopies`), the
   *  document's: a drawing in a `<foreignObject>` finds its `<use>`'s
   *  icon among the document's ids. */
  private _copies: ShapeCopies | null = null;
  /** The element `runSkipped` lays out what is skipped in: a shut details'
   *  `::details-content` is laid out unskipped as well (`_detailsContent`). */
  private _unskipped: Element | null = null;

  constructor(options: BuildOptions, copies: ShapeCopies | null = null) {
    this._options = options;
    this._copies = copies;
  }

  run(root: Element): BoxTree {
    const cascade = this._options.cascade;
    // every build has one: a drawing may want its attributes' `var()`s
    // read where no rule reaches it (`Cascade.shapeStyles`), and the index
    // of ids is made only if a `<use>` asks it
    this._copies = new ShapeCopies(idIndex(root));
    cascade.beginSharing(this._options.kept ?? null);
    // the styles of an element's ancestors, which an `@container` rule
    // finds its container among: this build's as it goes, and the tree's
    // once it is the tree's
    const styles = this._styles;
    // and in what its drawings hold, each a tree of its own, which a query
    // asked again after a layout finds its container in
    const foreignStyle = (el: Element): ComputedStyle | undefined => {
      if (!this._foreign) return undefined;
      for (const { tree } of this._foreign.values()) {
        const found = tree.styles.get(el);
        if (found) return found.style;
      }
      return undefined;
    };
    cascade.stylesOf = (el) => styles.get(el)?.style ?? foreignStyle(el);
    cascade.pageColorScheme = metaColorScheme(root);
    // what the HTML parser's documents have, written or implied: an XML
    // document's root element is whatever it says, with nothing around it
    const xml = isXmlDocument(root);
    this._quirks = isQuirksDocument(
      root as unknown as Parameters<typeof isQuirksDocument>[0],
    );
    this._limitedQuirks = isLimitedQuirksDocument(
      root as unknown as Parameters<typeof isQuirksDocument>[0],
    );
    const body = xml || hasBody(root);
    // and a document's, with a doctype, is whatever element it holds: a
    // script may replace its `<html>` with a `<div>`, which has nothing
    // implied around it (WPT's color-scheme-should-apply-to-root)
    const html = xml || hasHtml(root) || holdsDocumentElement(root);
    const { style: rootStyle, html: impliedHtml } = cascade.rootStyle(
      body,
      html,
    );
    const rootBox = new Box('block', null, rootStyle);
    // the root standing in for a `<body>` has its background clipped to
    // the document's text as the body's would be
    if (rootStyle.backgroundClipText) this._clipText = true;
    // a fragment's root stands in for a `<body>`, counters and all
    this._scopes.open();
    this._counterChanges(rootStyle, {
      node: root,
      style: rootStyle,
      key: ROOT_SHARE_KEY,
      parent: null,
    });
    // The DOM's `<html>`/`<body>` are ordinary elements with ordinary styles;
    // the box above them exists only to be the initial containing block, so
    // it carries no margins of its own and cannot collapse with anything.
    this._children(root, rootBox, rootStyle, false, null, ROOT_SHARE_KEY);
    this._endLine();
    // the initial containing block's direction is the root element's (CSS
    // 2.1 10.1), which puts an `<html>` narrower than it at its right end
    if (body && html) {
      const top = rootBox.children.find(
        (b) => b.el && (tagOf(b.el) === 'html' || isRootElement(b.el)),
      );
      if (top) rootStyle.direction = top.style.direction;
    }
    cascade.endSharing();
    return this._finish(rootBox, rootStyle, {
      impliedHtml,
      impliedRoot: body && !html,
      paletteScheme: cascade.look.colorScheme,
      viewportOverflow: viewportOverflowOf(
        root,
        [impliedHtml, rootStyle],
        this._styles,
      ),
    });
  }

  /**
   * The tree of the HTML a `<foreignObject>` holds (`ForeignObject`), its
   * root the object, in `style` — the object's, as the cascade gave it
   * under the drawing's elements around it. Inside the document's build,
   * whose sharing it is styled under: what is in it is matched against the
   * document's rules, as the HTML around the drawing is.
   */
  runForeign(el: Element, style: ComputedStyle): BoxTree {
    const cascade = this._options.cascade;
    const styles = this._styles;
    const outer = cascade.stylesOf;
    // an `@container` rule finds its container among the object's own
    cascade.stylesOf = (at) => styles.get(at)?.style ?? outer?.(at);
    const rootBox = new Box('block', null, style);
    if (style.backgroundClipText) this._clipText = true;
    this._scopes.open();
    try {
      this._children(el, rootBox, style, false, el, cascade.freshShareKey());
      this._endLine();
    } finally {
      cascade.stylesOf = outer;
    }
    FOREIGN_ROOTS.add(rootBox);
    return this._finish(rootBox, style, {
      impliedHtml: null,
      impliedRoot: false,
      // drawn in the scheme of the drawing it is in, and on no canvas of
      // its own: it is transparent, as an `<iframe>`'s document is not
      paletteScheme: style.colorScheme,
      viewportOverflow: VIEWPORT_AUTO,
    });
  }

  /**
   * The tree of what a `content-visibility: hidden` box holds, which the
   * document's build makes no box of (`_element`'s `skips`): `el` built in
   * `style` with the skipping taken off, as the one child of a root block,
   * at the size `width` by `height` its box came to in the document, and
   * with nothing of its own that places it — no margin, inset or float —
   * since its box is where the document's layout put it. Built outside a
   * build of the document, whose cascade it is styled by, as a page's read
   * of what is in the box asks (`HtmlViewNode._skippedBoxOf`).
   */
  runSkipped(
    el: Element,
    style: ComputedStyle,
    parentStyle: ComputedStyle,
    width: number,
    height: number,
  ): BoxTree {
    const cascade = this._options.cascade;
    let top: Element = el;
    while (isElement(top.parent)) top = top.parent;
    this._copies = new ShapeCopies(idIndex(top));
    cascade.beginSharing(null);
    const styles = this._styles;
    const outer = cascade.stylesOf;
    cascade.stylesOf = (at) => styles.get(at)?.style ?? outer?.(at);
    const rootStyle = copyStyle(cascade.initial);
    rootStyle.display = 'block';
    rootStyle.direction = parentStyle.direction;
    const rootBox = new Box('block', null, rootStyle);
    const used = unskipped(style);
    this._unskipped = el;
    if (used.display.startsWith('inline-')) {
      used.display = used.display.slice(7) as ComputedStyle['display'];
    }
    used.float = 'none';
    used.top = used.right = used.bottom = used.left = AUTO;
    used.marginTop = used.marginRight = used.marginBottom = used.marginLeft = 0;
    used.boxSizing = 'border-box';
    used.width = width;
    used.height = height;
    used.minWidth = used.minHeight = AUTO;
    used.maxWidth = used.maxHeight = 'none';
    used.widthKeyword = used.heightKeyword = null;
    used.minWidthKeyword = used.minHeightKeyword = null;
    used.maxWidthKeyword = used.maxHeightKeyword = null;
    used.widthSize = used.heightSize = null;
    used.minWidthSize = used.maxWidthSize = null;
    used.minHeightSize = used.maxHeightSize = null;
    used.aspectRatio = null;
    const key = cascade.freshShareKey();
    this._styles.set(el, { style: used, inFlex: false });
    this._scopes.open();
    try {
      this._elementIn(el, tagOf(el), used, key, rootBox, false, {
        node: el,
        style: used,
        key,
        parent: { style: rootStyle, key: ROOT_SHARE_KEY, inFlex: false },
      });
      this._endLine();
    } finally {
      cascade.stylesOf = outer;
      cascade.endSharing();
    }
    return this._finish(rootBox, rootStyle, {
      impliedHtml: null,
      impliedRoot: false,
      paletteScheme: style.colorScheme,
      viewportOverflow: VIEWPORT_AUTO,
    });
  }

  /**
   * The boxes of one element a change reached, built as a build of the
   * whole document builds them where its box is (`buildSubtrees`): into a
   * box of its parent's kind and style, at the depth its box was at, with
   * the line before it ended and no counter or quote in scope — which is
   * how a block-level box in the flow starts, and how it leaves what comes
   * after it — but what the run it replaces read of them (`reads`). Its
   * text is numbered from 0, for the splice to move to where its old box's
   * was. Null where what it made is not one such box, or reads what neither
   * says, or holds what a build of the whole document finishes across the
   * tree: an orthogonal flow, a `<foreignObject>`.
   */
  runSubtree(
    el: Element,
    parent: Box,
    parentStyle: ComputedStyle,
    depth: number,
    anonymous: AnonymousStyle,
    reads: readonly CounterRead[] | null,
    touched: ReadonlySet<string> | null,
    /** Whether the box it replaces is out of the flow (`placedApart`),
     *  which the new one then has to be as well, or else in it. */
    out = false,
  ): SubtreeBuild | null {
    const cascade = this._options.cascade;
    const holder = new Box(parent.kind, null, parent.style);
    const inFlex =
      parentStyle.display === 'flex' || parentStyle.display === 'inline-flex';
    this._depth = depth;
    this._scopes.detach(reads, touched);
    this._scopes.open();
    // an `@container` rule finds its container among the subtree's styles
    // as this build makes them, and among the tree's above it
    const styles = this._styles;
    const outer = cascade.stylesOf;
    cascade.stylesOf = (at) => styles.get(at)?.style ?? outer?.(at);
    try {
      this._element(el, holder, parentStyle, inFlex, cascade.freshShareKey());
      this._endLine();
    } finally {
      cascade.stylesOf = outer;
    }
    const box = holder.children.length === 1 ? holder.children[0] : null;
    if (
      !box ||
      box.el !== el ||
      (box.kind !== 'block' && box.kind !== 'flex') ||
      !isBlockLevel(box) ||
      box.outOfFlow !== out ||
      (out && !placedApart(box, parent)) ||
      box.isFloat ||
      box.topLayer ||
      !this._apart()
    ) {
      return null;
    }
    box.parent = null;
    fixUp(box, anonymous);
    this._transposeAll();
    if (this._orthogonal.length) return null;
    return this._subtree([box]);
  }

  /**
   * The boxes of what an element holds from its child at `from` on, and
   * its `::after` — or what the document holds, the root box's — built as
   * a build of the whole document builds them there (`buildSubtrees`): into
   * a box of the holder's kind and style, at the depth its children are
   * at, from where the block before them left the builder — its line ended,
   * no word begun (`_endLine`) — and with no counter or quote in scope but
   * what the run it replaces read of them (`reads`), fixed up as what
   * follows a block in the holder's box is (`fixUp`). Its text is numbered
   * from 0, as `runSubtree`'s is. Null as there.
   */
  runTail(
    holder: Element | null,
    node: ParentNode,
    box: Box,
    from: number,
    depth: number,
    anonymous: AnonymousStyle,
    /** What came before among the holder's children (`ranBefore`), and
     *  whether it is wrapped. */
    ran: number,
    wrapped: boolean,
    reads: readonly CounterRead[] | null,
    touched: ReadonlySet<string> | null,
  ): SubtreeBuild | null {
    const cascade = this._options.cascade;
    const style = box.style;
    const into = new Box(box.kind, null, style);
    const inFlex = style.display === 'flex' || style.display === 'inline-flex';
    this._depth = depth;
    this._scopes.detach(reads, touched);
    this._scopes.open();
    const styles = this._styles;
    const outer = cascade.stylesOf;
    cascade.stylesOf = (at) => styles.get(at)?.style ?? outer?.(at);
    // styled under a parent no other element's key stands for, as a
    // subtree's root is
    const key = cascade.freshShareKey();
    try {
      const kids = node.children;
      for (let i = from; i < kids.length; i += 1) {
        const child = kids[i];
        if (isText(child)) {
          const start = this._length;
          this._textNode(child.data, into, style, holder);
          this._textSource(child, start);
          continue;
        }
        if (!isElement(child)) continue;
        this._element(child, into, style, inFlex, key);
      }
      if (holder) this._pseudo(holder, 'after', style, into);
      this._endLine();
    } finally {
      cascade.stylesOf = outer;
    }
    if (!this._apart()) return null;
    // Fixed up after a block, as the holder's children after the one before
    // them are: the runs among them wrapped where the holder holds anything
    // inline, before them or among them — and the floats and boxes out of
    // the flow before them wrapped as they were, or this is no tail.
    let inline = (ran & RAN_INLINE) !== 0;
    let out = (ran & RAN_OUT) !== 0;
    const ranFrom = { inline: null, out: null, wraps: false } as RanFrom & {
      wraps: boolean;
    };
    for (const child of into.children) {
      if (isBlockLevel(child) && !child.outOfFlow && !child.isFloat) {
        if (inline) ranFrom.inline ??= child;
        if (out) ranFrom.out ??= child;
      }
      if (child.outOfFlow || child.isFloat) out = true;
      if (!child.outOfFlow && !isBlockLevel(child)) {
        inline = true;
        ranFrom.wraps = true;
      }
    }
    if (ran & RAN_OUT && !(ran & RAN_INLINE) && inline !== wrapped) return null;
    // a block of the holder's, whose own display may be inline-block
    const before = new Box('block', null, anonymous(style, 'block'));
    before.parent = into;
    into.children.unshift(before);
    // and what is inline before the block, white space a whole build drops
    // where it wraps the rest
    if (ran & RAN_INLINE) {
      const held = new Box('text', null, style);
      held.text = '';
      held.parent = into;
      into.children.unshift(held);
    }
    fixUp(into, anonymous);
    this._transposeAll();
    if (this._orthogonal.length) return null;
    if (into.children[0] !== before) return null;
    into.children.shift();
    const boxes = into.children;
    for (const child of boxes) child.parent = null;
    const built = this._subtree(boxes);
    built.ranFrom = ranFrom;
    return built;
  }

  /** Turn the subgrids orthogonal to their grids onto their grids' axes
   *  (`transposeSubgrid`), once the fix-up has wrapped their text: what it
   *  wrapped is an item in its subgrid's writing mode, orthogonal to the
   *  axes it is laid out in, as its other items are, and has a frame. */
  private _transposeAll(): void {
    for (const box of this._transposed) {
      let root: Box | null = box.parent;
      while (root && !this._orthogonal.includes(root)) root = root.parent;
      transposeSubgrid(box, root?.style.writingMode ?? 'horizontal-tb');
      for (const child of box.children) {
        if (
          !child.el &&
          !child.pseudo &&
          child.kind === 'block' &&
          child.style.writingMode !== 'horizontal-tb' &&
          !this._orthogonal.includes(child)
        ) {
          this._orthogonal.push(child);
        }
      }
    }
    this._transposed = [];
  }

  /** Whether what was just built can be built apart from what is around it
   *  (`runSubtree`, `runTail`): it read no counter it did not make, and
   *  holds nothing a build of the whole finishes across the tree — an
   *  orthogonal flow, a `<foreignObject>`, a first line's style. */
  private _apart(): boolean {
    return (
      !this._scopes.escapedRead &&
      !this._orthogonal.length &&
      !this._foreign &&
      !this._firstLine
    );
  }

  /** Where what was just built read what it could not answer, what that
   *  was (`CounterScopes.outside`). */
  unread(): ReadonlySet<string> | null {
    return this._scopes.escapedRead ? this._scopes.outside : null;
  }

  /** What `runSubtree` or `runTail` made: `boxes` and what was found as
   *  they were built. */
  private _subtree(boxes: Box[]): SubtreeBuild {
    return {
      boxes,
      text: this._chunks.join(''),
      textBoxes: this._textBoxes,
      unselectable: this._unselectable,
      textNodes: this._textNodes,
      textStyles: this._textStyles,
      styles: this._styles,
      controls: this._controls,
      media: this._media,
      audio: this._audio,
      embedded: this._embedded,
      links: this._links,
      focusables: this._focusables,
      backgrounds: this._backgrounds,
      contentImages: this._contentImages,
      awaiting: this._awaiting,
      images: this._images,
      awaitingKind: this._awaitingKind,
      listItems: this._listItems,
      counts: this._counts,
      reversed: this._reversed,
      outside: this._scopes.outside,
      flags: {
        relative: this._relative,
        tilted: this._tilted,
        readingFlow: this._readingFlow,
        positionedInline: this._positionedInline,
        scrollButtons: this._scrollButtonsMade,
        anchors: this._anchors,
        negative: this._negative,
        trims: this._trims,
        nestedOutOfLine: this._nestedOutOfLine,
        movedInline: this._movedInline,
        clipText: this._clipText,
        mathml: this._mathml,
      },
    };
  }

  /** The stylers a tree hands its paint, over this build's cascade and
   *  `styles` (`_finish`): made again for a tree a subtree build patched,
   *  whose cascade may be made again for sheets that only added rules. */
  stylersFor(
    styles: Map<Element, { style: ComputedStyle; inFlex: boolean }>,
    firstLine: boolean,
    copies: ShapeCopies,
  ): Pick<
    BoxTree,
    | 'firstLineStyler'
    | 'selectionStyler'
    | 'highlightStyler'
    | 'shapeStyler'
    | 'shapeCopies'
    | 'maskType'
    | 'drawingUnits'
  > {
    const cascade = this._options.cascade;
    this._styles = styles;
    return {
      firstLineStyler: firstLine ? this._firstLineStyler() : null,
      selectionStyler: cascade.hasSelection ? this._selectionStyler() : null,
      highlightStyler: cascade.hasHighlights ? this._highlightStyler() : null,
      shapeStyler: this._shapeStyler(copies),
      shapeCopies: copies,
      maskType: this._maskTyper(copies),
      drawingUnits: () => cascade.drawingUnits(),
    };
  }

  private _finish(
    rootBox: Box,
    rootStyle: ComputedStyle,
    root: Pick<
      BoxTree,
      'impliedHtml' | 'impliedRoot' | 'paletteScheme' | 'viewportOverflow'
    >,
  ): BoxTree {
    const cascade = this._options.cascade;
    const anonymous = anonymousStyles(cascade.initial);
    fixUp(rootBox, anonymous);
    this._transposeAll();
    const later = this._turnBack.size ? new Set(this._turnBack.keys()) : null;
    for (const box of this._orthogonal) {
      makeFrame(
        box,
        anonymous(box.style, 'block'),
        this._turnBack.get(box) ?? null,
        later,
      );
    }
    assignSubtreeRanges(rootBox);
    const copies = this._copies!;
    return {
      ...(cascade.readsContainers && {
        containers: containerBoxes(rootBox, null, this._foreign ?? undefined),
      }),
      ...(this._foreign && { foreign: this._foreign }),
      root: rootBox,
      anonymous,
      text: this._chunks.join(''),
      textBoxes: this._textBoxes,
      textNodes: this._textNodes,
      unselectable: this._unselectable,
      textStyles: this._textStyles,
      styles: this._styles,
      controls: this._controls,
      media: this._media,
      audio: this._audio,
      embedded: this._embedded,
      links: this._links,
      focusables: this._focusables,
      backgrounds: this._backgrounds,
      contentImages: this._contentImages,
      awaiting: this._awaiting,
      images: this._images,
      awaitingKind: this._awaitingKind,
      relative: this._relative || isRelative(rootStyle),
      tilted: this._tilted || outOfPlane(rootStyle),
      vertical: this._orthogonal.length > 0,
      ...(this._quirks && { quirks: true }),
      ...((this._quirks || this._limitedQuirks) && { lineQuirks: true }),
      readingFlow: this._readingFlow || rootStyle.readingFlow !== 'normal',
      positionedInline: this._positionedInline,
      scrollButtons: this._scrollButtonsMade,
      anchors: this._anchors || rootStyle.anchorNames !== null,
      negative: this._negative,
      trims: this._trims,
      firstLine: this._firstLine,
      firstLineStyler: this._firstLine ? this._firstLineStyler() : null,
      selectionStyler: cascade.hasSelection ? this._selectionStyler() : null,
      highlightStyler: cascade.hasHighlights ? this._highlightStyler() : null,
      shapeStyler: this._shapeStyler(copies),
      shapeCopies: copies,
      maskType: this._maskTyper(copies),
      drawingUnits: () => cascade.drawingUnits(),
      nestedOutOfLine: this._nestedOutOfLine,
      movedInline: this._movedInline,
      clipText: this._clipText,
      mathml: this._mathml,
      reversed: this._reversed,
      impliedHtml: root.impliedHtml,
      impliedRoot: root.impliedRoot,
      paletteScheme: root.paletteScheme,
      viewportOverflow: root.viewportOverflow,
    };
  }

  /** `BoxTree.selectionStyler`, over this build's cascade: an element's
   *  over its parent's, each once. A box with no element of its own — text,
   *  an anonymous box — is its nearest element's. */
  private _selectionStyler(): SelectionStyler {
    const cascade = this._options.cascade;
    const styles = this._styles;
    return styledDown(styles, (el, own, parent) =>
      cascade.selectionStyle(el, own, parent),
    );
  }

  /** `BoxTree.highlightStyler`, over this build's cascade: a styler for
   *  each name, made once, each element's over its parent's. */
  private _highlightStyler(): (name: string) => SelectionStyler {
    const cascade = this._options.cascade;
    const styles = this._styles;
    const byName = new Map<string, SelectionStyler>();
    // what each name's styler kept, while what a highlight's style reads
    // stands (`Cascade.highlightGeneration`)
    let generation = cascade.highlightGeneration;
    return (name) => {
      if (generation !== cascade.highlightGeneration) {
        generation = cascade.highlightGeneration;
        byName.clear();
      }
      let styler = byName.get(name);
      if (styler) return styler;
      styler = styledDown(styles, (el, own, parent) =>
        cascade.highlightStyle(el, own, name, parent),
      );
      byName.set(name, styler);
      return styler;
    };
  }

  /** `BoxTree.shapeStyler`, over this build's cascade: each drawing's
   *  once, from its box's style as it is when first asked. */
  private _shapeStyler(copies: ShapeCopies): ShapeStyler {
    const cascade = this._options.cascade;
    return (box) => {
      let shapes = SHAPE_STYLES.get(box);
      const placed = SHAPES_PLACED_IN.get(box);
      const { contentWidth: width, contentHeight: height } = box;
      if (
        shapes === undefined ||
        (placed && (placed[0] !== width || placed[1] !== height))
      ) {
        shapes = box.el ? cascade.shapeStyles(box.el, box.style, copies) : null;
        SHAPE_STYLES.set(box, shapes);
        if (cascade.shapeAnimations?.readsViewport) {
          SHAPES_PLACED_IN.set(box, [width, height]);
        } else if (placed) SHAPES_PLACED_IN.delete(box);
      }
      return shapes;
    };
  }

  /** `BoxTree.maskType`, over this build's cascade: what the rules give
   *  the outermost `<svg>` around a mask, kept by that element. */
  private _maskTyper(copies: ShapeCopies): MaskTyper {
    const cascade = this._options.cascade;
    const styles = this._styles;
    const kept = new Map<Element, ShapeStyles | null>();
    const shapesOf = (mask: Element): ShapeStyles | null => {
      let root: Element | null = null;
      for (
        let at = mask.parent as Element | null;
        at && at.type === 'tag';
        at = at.parent as Element | null
      ) {
        if (tagOf(at) === 'svg') root = at;
      }
      const own = root && styles.get(root);
      if (!root || !own) return null;
      let shapes = kept.get(root);
      if (shapes === undefined) {
        shapes = cascade.shapeStyles(root, own.style, copies);
        kept.set(root, shapes);
      }
      return shapes;
    };
    const typer: MaskTyper = (mask) => {
      const type = shapesOf(mask)?.of.get(mask)?.['mask-type'];
      return type === 'alpha' || type === 'luminance' ? type : null;
    };
    typer.shapes = shapesOf;
    typer.forgetFamilies = () => {
      let any = false;
      for (const [root, shapes] of kept) {
        if (shapes?.key.includes('font-family')) {
          kept.delete(root);
          any = true;
        }
      }
      return any;
    };
    return typer;
  }

  /** `BoxTree.firstLineStyler`, over this build's cascade. */
  private _firstLineStyler(): FirstLineStyler {
    const cascade = this._options.cascade;
    const styles = this._styles;
    return (box, parent) => {
      const up = box.parent?.style ?? box.style;
      const inherits = firstLineParent(up, parent);
      const el = box.kind === 'text' ? null : box.el;
      const own = el ? styles.get(el) : undefined;
      if (el && own && own.style === box.style) {
        return cascade.styleFor(el, inherits, own.inFlex);
      }
      // text, an anonymous box, a pseudo-element's: no rules of its own to
      // be asked again, so what it took from its parent it takes from the
      // parent's style on the line, and what it set it keeps
      const out = copyStyle(box.style);
      const to = out as unknown as Record<string, unknown>;
      const mine = box.style as unknown as Record<string, unknown>;
      const theirs = up as unknown as Record<string, unknown>;
      const line = inherits as unknown as Record<string, unknown>;
      for (const name of FIRST_LINE_INHERITED) {
        if (mine[name] === theirs[name]) to[name] = line[name];
      }
      return out;
    };
  }

  /** Build boxes for a parent's children into `into`: its children in
   *  the flat tree (`flatChildrenOf`) — a host's shadow tree, and in a
   *  slot what is assigned to it — styled from its style, as what is
   *  drawn inherits through the flat tree (CSS Scoping 1, 2.2). */
  private _children(
    node: Element | { children: unknown },
    into: Box,
    parentStyle: ComputedStyle,
    inFlex: boolean,
    owner: Element | null,
    parentKey: number,
  ): void {
    // CSS 2.1 17.2.1: a column group holds columns, and anything else in it
    // is not rendered
    const onlyColumns = parentStyle.display === 'table-column-group';
    // A `<details>` shows its first `<summary>` first, and all else it holds
    // in its `::details-content` after it (HTML 15.3.4), which the UA sheet
    // hides while it is shut (`_detailsContent`).
    const held =
      owner !== null && tagOf(owner) === 'details' ? ([] as ChildNode[]) : null;
    let summarised = false;
    // a MathML element that lays out MathML boxes renders no text and no
    // element of another language among them (Blink's `IsChildAllowed`),
    // and an `<mspace>` nothing it holds
    const role = this._mathml ? MATH_ROLES.get(into) : undefined;
    const mathOnly = holdsMathBoxes(role);
    if (role === 'space') return;
    // a customizable drop-down is its button and its picker
    if (owner === node && owner.name === 'select' && isBaseDropDown(owner)) {
      this._baseDropDown(owner, into, parentStyle, parentKey);
      return;
    }
    // an option of a list box shows its label, its `label` or else its text,
    // as one line whatever elements it holds (HTML 15.5.15) — but in a
    // customizable select, where it shows what it holds, as Chromium's
    // slot for it does, unless it has a `label`
    if (
      owner !== null &&
      tagOf(owner) === 'option' &&
      inSelect(owner) &&
      !(baseSelectOf(owner) && !attr(owner, 'label'))
    ) {
      this._textNode(optionShown(owner), into, parentStyle, owner);
      return;
    }
    // a list box's rows are its options and its optgroups' labels: text
    // it holds, or an optgroup holds, outside an option is no row (HTML
    // 15.5.15; WPT's css-display/select-4-option-optgroup-display-none),
    // but in a customizable select, which shows what it holds
    const rowsOnly = owner !== null && listBoxPart(owner);
    if (owner !== null && owner === node && tagOf(owner) === 'optgroup') {
      this._groupLabel(owner, rowsOnly, into, parentStyle);
    }
    // what a list box holds is in the slot of its user agent's shadow tree,
    // whose style is what an element in it inherits (`selectSlotStyle`)
    const slotted =
      owner === node && owner.name === 'select' && !isForeign(owner)
        ? this._options.cascade.selectSlotStyle(parentStyle)
        : null;
    for (const child of flatChildrenOf(node as Element)) {
      if (mathOnly && (!isElement(child) || !isMathMLElement(child))) {
        continue;
      }
      // nor is an optgroup's `<legend>`, whose text is its label
      if (rowsOnly && (!isElement(child) || tagOf(child) === 'legend')) {
        continue;
      }
      if (held) {
        if (summarised || !isElement(child) || tagOf(child) !== 'summary') {
          held.push(child);
          continue;
        }
        summarised = true;
      }
      if (isText(child)) {
        if (onlyColumns) continue;
        const start = this._length;
        this._textNode(child.data, into, parentStyle, owner);
        // where the line it ends takes back a space it ended on, `end`
        // is a unit past the text, which a lookup clamps
        this._textSource(child, start);
        continue;
      }
      if (!isElement(child)) continue;
      this._element(
        child,
        into,
        slotted ?? parentStyle,
        inFlex,
        parentKey,
        onlyColumns,
      );
    }
    if (held && !summarised) this._defaultSummary(owner!, into, parentStyle);
    if (held?.length) {
      this._detailsContent(owner!, held, into, parentStyle, inFlex);
    }
  }

  /**
   * A `<details>`'s `::details-content` (HTML 15.3.4, CSS Pseudo 4): a box
   * of its own `display` after the summary, holding all the element holds
   * but its summary, and inheriting from it. Shut, the UA sheet gives it
   * `content-visibility: hidden`, which keeps the box and makes none of
   * what is in it (`_element`'s `skips`) — so a page that makes it visible
   * while it shuts, as an accordion animating its height does, still has
   * its content to draw. It is its element's to the pointer and to its
   * images, as a `::before` is (`GENERATED_FROM`).
   */
  private _detailsContent(
    details: Element,
    held: ChildNode[],
    into: Box,
    detailsStyle: ComputedStyle,
    /** Whether what the details holds is a flex or grid box's items. */
    itemsOf: boolean,
  ): void {
    const cascade = this._options.cascade;
    let style = cascade.detailsContentStyleFor(details, detailsStyle);
    // what a page measures in a shut details is laid out for the read, the
    // skipping taken off its content (`runSkipped`)
    if (details === this._unskipped && style.skipsContents) {
      style = unskipped(style);
    }
    if (style.display === 'none') return;
    // `display: contents` makes no box of it, and what it holds is in the
    // flow around it, inheriting from it (CSS Display 3, 2.5): shut as well,
    // since the `content-visibility: hidden` that hides it has no box to
    // apply to, which is what Chromium, Firefox and WebKit draw
    // — the items of the flex box or grid the details is, or is in where it
    // is `display: contents` itself
    if (style.display === 'contents') {
      const key = cascade.freshShareKey();
      const inFlex = itemsOf;
      for (const child of held) {
        if (isText(child)) {
          const start = this._length;
          this._textNode(child.data, into, style, details);
          this._textSource(child, start);
        } else if (isElement(child)) {
          this._element(child, into, style, inFlex, key);
        }
      }
      return;
    }
    if (
      isRelative(style) ||
      style.translate ||
      style.transform ||
      style.motion
    ) {
      this._relative = true;
    }
    if (outOfPlane(style)) this._tilted = true;
    if (isNegative(style)) this._negative = true;
    const box = new Box(boxKindFor(style.display), null, style);
    box.pseudo = 'details-content';
    into.append(box);
    GENERATED_FROM.set(box, details);
    if (namesImages(style)) this._backgrounds.push(box);
    placeInFlow(box, style, into);
    if (into.kind === 'inline' && (box.outOfFlow || box.isFloat)) {
      this._nestedOutOfLine = true;
    }
    const flow = flowOf(style, box);
    const trim = this._openTrim(style, flow, box);
    const around = this._ws;
    const aroundAt = this._length;
    const aroundWord = this._lettered;
    if (flow === 'block') this._endLine();
    if (flow !== 'inline') this._ws = 'start';
    // a block container with a first line of its own (CSS Pseudo 4, 4.2),
    // whose first letter is looked for as an element's is (`_elementBody`)
    const outerLetter = this._firstLetter;
    const skipped = flow === 'out' || flow === 'atomic' || box.kind === 'flex';
    if (skipped) this._firstLetter = null;
    else if (flow === 'block' && outerLetter) giveBack(outerLetter);
    const letters = hasFirstLetter(style.display)
      ? cascade.firstLetterRules(details, 'details-content-first-letter')
      : null;
    const ownLetter = letters ? { rules: letters, punctuation: [] } : null;
    if (ownLetter) this._firstLetter = ownLetter;
    if (box.kind === 'block' && cascade.hasFirstLine) {
      const line = cascade.firstLineStyle(
        details,
        style,
        'details-content-first-line',
      );
      if (line) {
        FIRST_LINE.set(box, line);
        this._firstLine = true;
      }
    }
    const skips = style.skipsContents && containmentApplies(box, CONTAIN_SIZE);
    if (!skips) {
      const inFlex =
        style.display === 'flex' || style.display === 'inline-flex';
      // what is in it is styled under its style, which no element's key
      // stands for
      const key = cascade.freshShareKey();
      this._nested(details, 'details-content-before', box, style);
      for (const child of held) {
        if (isText(child)) {
          const start = this._length;
          this._textNode(child.data, box, style, details);
          this._textSource(child, start);
        } else if (isElement(child)) {
          this._element(child, box, style, inFlex, key);
        }
      }
      this._nested(details, 'details-content-after', box, style);
    }
    this._letterAfter(flow, skipped, outerLetter, ownLetter);
    if (trim) this._trimInner(trim);
    if (flow !== 'inline') this._endLine();
    this._ws = this._after(flow, around, this._length !== aroundAt);
    if (trim) this._closeTrim(trim, flow);
    this._lettered = letteredAfterFlow(flow, this._lettered, aroundWord);
  }

  /**
   * An optgroup's `label`, a row before its options in a list box and in a
   * customizable select's picker (HTML 15.5.15), but where the group has a
   * `<legend>` for one in the second. A drop-down's are its widget's.
   */
  private _groupLabel(
    group: Element,
    listed: boolean,
    into: Box,
    groupStyle: ComputedStyle,
  ): void {
    // its first `<legend>` is its label, ahead of the attribute
    const legend = group.children.find(
      (child) => isElement(child) && tagOf(child) === 'legend',
    ) as Element | undefined;
    // one a list box holds in another element is a row of it as well
    const select = selectOf(group);
    const row =
      listed || (!!select && !isDropDown(select) && !BASE_SELECTS.has(select));
    if (!row) {
      if (!baseSelectOf(group) || legend) return;
    }
    const label =
      row && legend ? optionLabel(legend, true) : attr(group, 'label');
    if (!label?.trim()) return;
    const style = inherit(groupStyle, this._options.cascade.initial);
    style.display = 'block';
    const pad = row
      ? 2 * (this._options.scale ?? 1) * style.effectiveZoom
      : style.fontSize / 2;
    style.paddingLeft = pad;
    style.paddingRight = pad;
    style.whiteSpace = 'nowrap';
    const box = new Box('block', null, style);
    GENERATED_FROM.set(box, group);
    into.append(box);
    this._endLine();
    this._ws = 'start';
    this._textNode(label, box, style, group);
    this._endLine();
    this._ws = 'start';
  }

  /**
   * The summary of a `<details>` with none of its own: "Details" after a
   * disclosure triangle, the user agent's to provide (HTML 4.11.1 and
   * 15.5.4). It is no element's: a press on it is found by its box
   * (`pseudoAtPoint`), and a key at its details, which takes the focus for
   * it (`focusableElement`).
   */
  private _defaultSummary(
    details: Element,
    into: Box,
    detailsStyle: ComputedStyle,
  ): void {
    const style = inherit(detailsStyle, this._options.cascade.initial);
    style.display = 'block';
    const box = new Box('block', null, style);
    box.pseudo = 'default-summary';
    GENERATED_FROM.set(box, details);
    into.append(box);
    this._endLine();
    this._ws = 'start';
    const mark =
      attr(details, 'open') !== undefined
        ? '\u25be'
        : style.direction === 'rtl'
          ? '\u25c2'
          : '\u25b8';
    this._textNode(`${mark} Details`, box, style, details);
    this._endLine();
    this._ws = 'start';
  }

  /** A `::before` or an `::after` in the box of a pseudo-element of `el`'s
   *  (CSS Pseudo 4, 4.2), where a rule gives it a `content`. */
  private _nested(
    el: Element,
    which: NestedPseudo,
    into: Box,
    style: ComputedStyle,
  ): void {
    const own = this._options.cascade.nestedPseudoStyleFor(el, which, style);
    if (own) this._pseudo(el, which, style, into, own);
  }

  private _element(
    el: Element,
    into: Box,
    parentStyle: ComputedStyle,
    inFlex: boolean,
    parentKey: number,
    onlyColumns = false,
  ): void {
    // its place in the build's order, and the place of the last element
    // styled in it (`StyleEntry`)
    const order = this._styles.size;
    this._elementBody(el, into, parentStyle, inFlex, parentKey, onlyColumns);
    const entry = this._styles.get(el);
    if (entry && entry.order === undefined) {
      entry.order = order;
      entry.end = this._styles.size - 1;
    }
  }

  private _elementBody(
    el: Element,
    into: Box,
    parentStyle: ComputedStyle,
    inFlex: boolean,
    parentKey: number,
    onlyColumns: boolean,
  ): void {
    const tag = tagOf(el);
    if (NON_RENDERED.has(tag) || inImpliedHead(el, tag)) return;

    // shared with every element that must compute the same style, which in
    // a long document is most of them (`Cascade.sharedStyleFor`)
    const { style: computed, key } = this._options.cascade.sharedStyleFor(
      el,
      parentStyle,
      parentKey,
      inFlex,
    );
    this._styles.set(el, { style: computed, inFlex });
    if (computed.display === 'none') return;
    // what a script may draw is the containing block of all it holds, a
    // `fixed` box too, as layout containment makes one: the box's, and
    // nothing its computed style says
    let style = computed;
    if (
      this._options.canvasContent &&
      el.attribs.drawable !== undefined &&
      isDrawable(el)
    ) {
      style = copyStyle(computed);
      style.contain |= CONTAIN_LAYOUT;
    }
    // an `<embed>` with neither a `src` nor a `type` represents nothing
    // (HTML 4.8.6), and is drawn as nothing, its box and background
    // included, as every browser draws it (WPT's embed-represent-nothing)
    if (
      tag === 'embed' &&
      !isForeign(el) &&
      el.attribs.src === undefined &&
      el.attribs.type === undefined
    ) {
      return;
    }
    if (onlyColumns && style.display !== 'table-column') return;
    // what an element counts is in scope for it and what it holds, and for
    // what follows it where its parent has no such counter
    // (`CounterScopes`)
    this._scopes.open(style.display === 'contents', tag === 'slot');
    // style containment keeps what the element's subtree does to counters
    // and quotes in it (CSS Containment 2, 3.4)
    const contains =
      (style.contain & CONTAIN_STYLE) !== 0 && style.display !== 'contents';
    const quoteDepth = this._quoteDepth;
    if (contains) {
      this._scopes.contain();
      this._counts = true;
    }
    this._elementIn(el, tag, style, key, into, inFlex, {
      node: el,
      style,
      key,
      parent: { style: parentStyle, key: parentKey, inFlex },
    });
    if (contains) this._quoteDepth = quoteDepth;
    this._scopes.close();
  }

  /**
   * The style the root element's box is laid out in: its own, with the
   * writing mode and direction of the document's principal writing mode,
   * which is its first `<body>`'s where it has one and containment keeps it
   * to neither (CSS Writing Modes 4, 8). That is the used value, as Blink,
   * Gecko and WebKit lay the root out: no orthogonal flow between the root
   * and the body. What the root hands its children is its computed style,
   * so an `html::after` is still written in the root's own writing mode.
   */
  private _principalStyleOf(
    el: Element,
    style: ComputedStyle,
    key: number,
    inFlex: boolean,
  ): ComputedStyle {
    const body = el.children.find(
      (c): c is Element => isElement(c) && tagOf(c) === 'body',
    );
    if (!body || style.contain) return style;
    const own = this._options.cascade.sharedStyleFor(
      body,
      style,
      key,
      inFlex,
    ).style;
    if (
      own.contain ||
      own.display === 'none' ||
      (own.writingMode === style.writingMode &&
        own.direction === style.direction)
    ) {
      return style;
    }
    const used = copyStyle(style);
    used.writingMode = own.writingMode;
    used.direction = own.direction;
    return used;
  }

  private _elementIn(
    el: Element,
    tag: string,
    style: ComputedStyle,
    key: number,
    into: Box,
    inFlex: boolean,
    place: CounterPlace,
  ): void {
    if (style.display === 'contents') {
      // no box of its own (CSS Display 3, 2.5): its `::before`, its
      // children and its `::after` are its parent's, in its style — the
      // items of a flex row still, through a wrapper Tailwind's `contents`
      // takes out — and a replaced element, which has nothing to hand on,
      // is not rendered
      if (tag === 'br' || replacedKind(el, tag) !== 'none') return;
      // with no box it changes no counter (CSS Lists 3, 4.5)
      this._pseudo(el, 'before', style, into);
      this._children(el, into, style, inFlex, el, key);
      this._pseudo(el, 'after', style, into);
      this._scrollButtons(el, style, into, into);
      return;
    }
    if (style.position !== 'static' && style.display === 'inline') {
      this._positionedInline = true;
    }
    if (isRelative(style)) {
      this._relative = true;
      if (style.display === 'inline' && isOffset(style)) {
        this._movedInline = true;
      }
    }
    // a translation is moved by the same pass
    if (style.translate || style.transform || style.motion)
      this._relative = true;
    if (outOfPlane(style)) this._tilted = true;
    if (style.readingFlow !== 'normal') this._readingFlow = true;
    if (style.anchorNames !== null || mayAnchorImplicitly(style)) {
      this._anchors = true;
    }
    if (style.textBoxTrim !== 'none') this._trims = true;
    if (style.backgroundClipText) this._clipText = true;
    if (!onBaseline(style) && style.display === 'inline') {
      this._movedInline = true;
    }
    if (isNegative(style)) this._negative = true;
    // before anything else of the element's, including its `::before`,
    // and for the element whatever box it makes (CSS 2.1 12.4)
    this._counterChanges(style, place);

    // `<wbr>` is a place a line may break (HTML 4.5.29): a zero width space,
    // in its own style, which `word-space-transform` expands where the
    // element's says to
    if (tag === 'wbr') {
      this._textNode('\u200b', into, style, el);
      return;
    }
    // `<br>` is a line break rather than a box, and it is the one element
    // whose *absence* of a box still has to reach the inline layout.
    if (tag === 'br') {
      this._endLine();
      // the first line ends with no letter on it (CSS 2.1 5.12.2)
      this._abandonLetter();
      if (style.clear !== 'none') {
        // a break that clears the floats — `<br clear="all">` after a
        // floated image — puts what follows it below them: an empty block
        // that clears them, which the inline content around it is broken
        // for (`breakInlines`), where a line break went on beside them
        const clearing = copyStyle(style);
        clearing.display = 'block';
        into.append(new Box('block', el, clearing));
        this._ws = 'start';
        return;
      }
      const box = new Box('break', el, style);
      into.append(box);
      this._push('\n', box);
      this._ws = 'start';
      return;
    }

    // what is under an element in the top layer: a box of its own before
    // the element's, as Blink lays one out
    if (style.overlay === 'auto') this._backdrop(el, style, into);

    // an `<object>` is its image once it has one, a frame where what it
    // names is a document, and its content until either; an `<embed>` its
    // image, and a `<video>` its poster, or a frame; an image button its
    // image, and a button saying what it is for until it has one, so it can
    // be pressed either way. A drawing a script can change is a frame
    // whatever an image of it would show, of the size that image has
    const framed =
      (tag === 'object' || tag === 'embed') && !!this._options.framed?.(el);
    const replaced = framed
      ? 'frame'
      : tag === 'object'
        ? this._options.imageSize(el)
          ? 'image'
          : this._options.holdsDocument?.(el)
            ? 'frame'
            : 'none'
        : (tag === 'embed' || tag === 'video') && this._options.imageSize(el)
          ? 'image'
          : isImageButton(el, tag)
            ? this._options.imageSize(el)
              ? 'image'
              : 'button'
            : tag === 'canvas' && this._options.canvasFallback
              ? 'none'
              : replacedKind(el, tag);
    // An `<img>` whose image could not be had and that says what it is
    // (HTML 15.4.2, "images"): a phrasing element of its alt text, as
    // Chromium and Gecko draw one, where it was an empty box of no size
    // (WPT's img-empty-alt-replaced). One with no `alt` is a box an icon's
    // size (`_replaced`), and one of `alt=""` represents nothing.
    // An image button with no image is one too (15.4.2), saying what it is
    // for — its `alt`, or what it is — in its line where its `display` puts
    // it there (WPT's input-image-inline-alt).
    const brokenAlt =
      replaced === 'button' && isImageButton(el, tag)
        ? attr(el, 'alt') || attr(el, 'value') || 'Submit'
        : replaced === 'image' &&
            tag === 'img' &&
            !this._options.imageSize(el) &&
            (this._options.imageBroken?.(el) || namesNoImage(el))
          ? (attr(el, 'alt') ?? null)
          : null;
    // and what a document came to has what it will have: listed, it was
    // news at every image after it
    if (
      replaced !== 'image' &&
      !this._options.holdsDocument?.(el) &&
      !(framed && this._options.imageSize(el)) &&
      (tag === 'object' ||
        tag === 'embed' ||
        tag === 'video' ||
        isImageButton(el, tag)) &&
      imageUrlOf(el)
    ) {
      this._awaitingKind.push(el);
    }
    // An element whose `content` is one image is replaced by it (CSS
    // Content 3, 1): its picture is the image's and what it holds makes no
    // boxes, an `<img>`'s own image as much as a `<div>`'s text. A control,
    // a frame and a drawing keep what they are, as Blink's do, but for an
    // image button, which Blink lays out as the image it shows, and a video,
    // which shows it where its poster was
    const replacing =
      Array.isArray(style.content) &&
      (replaced === 'none' ||
        tag === 'img' ||
        tag === 'video' ||
        isImageButton(el, tag)) &&
      !isMathMLElement(el)
        ? replacingImage(style.content)
        : null;
    if (replacing) {
      this._replaced(el, tag, 'image', style, into, replacing);
      return;
    }
    // A control the page draws is a box like any (`drawnControl`), and not
    // the palette's widget, whose look and size would be the window's.
    const drawn = replaced !== 'none' && drawnControl(el, style);
    const drawnButton = drawn && replaced === 'button';
    if (replaced !== 'none' && !drawn && !brokenAlt) {
      this._replaced(el, tag, replaced, style, into);
      // what a script may draw into a canvas, laid out over it
      if (
        tag === 'canvas' &&
        this._options.canvasContent &&
        isDrawableCanvas(el)
      ) {
        const box = into.children[into.children.length - 1];
        this._canvasContent(el, box, style, key);
      }
      return;
    }

    // in quirks mode one with a width and a height of its own is a box of
    // that size, though it says what it is (HTML 15.4.2), and anywhere else
    // an inline one has neither: they are no inline box's
    const sizedAlt =
      !!brokenAlt &&
      this._quirks &&
      style.display === 'inline' &&
      style.width !== 'auto' &&
      style.height !== 'auto';

    // and a control the document draws is a box of its own size, as an
    // inline one is in every engine
    const sized = sizedAlt || (drawn && style.display === 'inline');
    const kind = boxKindFor(sized ? 'inline-block' : style.display);
    // the box, and the anonymous boxes the fix-up will put round it
    const depth = 1 + wrappersAround(into.kind, kind, style);
    if (this._depth + depth > MAX_DEPTH) return;
    // an image that renders its alt text is no replaced box, and its `width`
    // and `height` attributes give it no ratio (HTML 15.4.3; WPT's
    // img-aspect-ratio-alt-text): its box is its text's
    let own = style;
    // — a ratio its page's own rules give it is its box's as any is (WPT's
    // css-sizing replaced-element-036)
    if (brokenAlt !== null && (style.aspectRatio?.auto || sizedAlt)) {
      own = copyStyle(style);
      if (style.aspectRatio?.auto) own.aspectRatio = null;
      if (sizedAlt) own.display = 'inline-block';
    }
    if (sized && !sizedAlt) {
      own = copyStyle(style);
      own.display = 'inline-block';
    }
    // a drop-down that takes many keeps its native look, which the document
    // draws (`_baseSelect`): under size containment it is as large as its
    // label and its arrow, as the widget of any other is, and not empty
    if (
      style.contain & CONTAIN_SIZE &&
      tag === 'select' &&
      !/^base/.test(style.appearanceText) &&
      BASE_SELECTS.has(el) &&
      isDropDown(el)
    ) {
      own = copyStyle(own);
      own.contain &= ~CONTAIN_SIZE;
    }
    const box = new Box(kind, el, own);
    if (el.attribs.focusgroup !== undefined) {
      noteFocusGroupTable(el, kind === 'table');
    }
    // a MathML element of `display: block math` or `inline math` is laid out
    // by MathML's own algorithm for its tag, and an `<mtd>` lays its
    // children out as an anonymous `<mrow>` in its cell (MathML Core, 3.1)
    if (
      (style.math || (kind === 'table-cell' && tag === 'mtd')) &&
      isMathMLElement(el)
    ) {
      MATH_ROLES.set(box, style.math ? mathRoleOfTag(tag) : 'cell');
      this._mathml = true;
      mathBuilt.any = true;
    }
    // the root element is laid out in the document's principal writing
    // mode, its `<body>`'s where it has one (`principalStyleOf`)
    if (into.parent === null && into.el === null && isRootElement(el)) {
      box.style = this._principalStyleOf(el, style, key, inFlex);
    }
    into.append(box);
    // a column's writing mode does not apply to it (CSS Writing Modes 4,
    // 2.1), and it lays nothing out: it is the root of no flow
    const column =
      style.display === 'table-column' ||
      style.display === 'table-column-group';
    // a block container in a vertical writing mode in a horizontal one:
    // the root of an orthogonal flow (CSS Writing Modes 4, 7.3)
    if (
      !column &&
      box.style.writingMode !== 'horizontal-tb' &&
      (kind === 'table-cell' ||
        kind === 'table-caption' ||
        // and a table, whose frame is the table (`makeFrame`)
        kind === 'table' ||
        (kind === 'block' && !style.grid) ||
        // and a grid, or grid lanes, whose frame is the grid (`makeFrame`),
        // but for a subgrid, whose tracks would be its parent's across
        // writing modes
        (kind === 'flex' && style.grid && !subgridsIn(style, into)) ||
        // and a flex box, whose frame is the flex box as a grid's is
        (kind === 'flex' && !style.grid)) &&
      // or in the top layer, which is in the page's axes whatever flow its
      // element is in (`makeFrame`)
      (style.overlay === 'auto' || flowModeAround(into) === 'horizontal-tb')
    ) {
      this._orthogonal.push(box);
    } else if (
      !column &&
      style.writingMode === 'horizontal-tb' &&
      ((kind === 'block' && !style.grid) ||
        // and a cell, whose content is laid out across the page as a
        // horizontal block's is (CSS Writing Modes 4, 7.3)
        kind === 'table-cell' ||
        // and a table, whose rows run down the page
        kind === 'table' ||
        (kind === 'flex' && style.grid && !subgridsIn(style, into)) ||
        (kind === 'flex' && !style.grid)) &&
      holdsTurnBack(flowModeAround(into), style, into) &&
      this._inOrthogonal(into)
    ) {
      // and a horizontal one, a block, a table or a grid, in such a flow's frame,
      // whose own frame turns back what that one turned (`makeFrame`'s
      // `back`)
      this._turnBack.set(box, flowModeAround(into));
      this._orthogonal.push(box);
    }
    if (
      kind === 'flex' &&
      style.grid &&
      subgridsIn(style, into) &&
      vertical(box.style.writingMode) !== vertical(flowModeAround(into))
    ) {
      this._transposed.push(box);
    }
    if (
      (kind === 'block' || kind === 'table-cell' || kind === 'table-caption') &&
      // a formula has no first line (MathML Core, 2.2.2)
      !style.math &&
      this._options.cascade.hasFirstLine
    ) {
      const firstLine = this._options.cascade.firstLineStyle(el, style);
      if (firstLine) {
        FIRST_LINE.set(box, firstLine);
        this._firstLine = true;
      }
    }
    // a block whose `::first-line` names an image, which is asked for by
    // the block's element (`_requestBackgrounds`)
    const firstLine = this._firstLine ? FIRST_LINE.get(box) : undefined;
    if (namesImages(style) || (firstLine && namesImages(firstLine))) {
      this._backgrounds.push(box);
    }
    placeInFlow(box, style, into);
    if (style.overlay === 'auto') box.topLayer = true;
    if (into.kind === 'inline' && (box.outOfFlow || box.isFloat))
      this._nestedOutOfLine = true;

    if (attr(el, 'href') && (tag === 'a' || tag === 'area'))
      this._links.push(box);
    if (focusableElement(el, tag)) this._focusables.push(box);

    // a column's content is not rendered at all (CSS 2.1 17.2.1)
    if (style.display === 'table-column') return;

    let insideMarker: string | null = null;
    let markerStyle: ComputedStyle | null = null;
    let ownMarker = false;
    let markerImage: {
      url: string;
      size: IntrinsicSize;
      gradient?: Gradient;
    } | null = null;
    let insideImage: NonNullable<Marker['image']> | null = null;
    markerImage = this._listImage(style, el);
    // a gradient, an image of no size of its own, which is ready at once;
    // an outside marker's, since an inside one is an image of the line,
    // which draws a url's pixels and no gradient
    const listGradient =
      isItemStyle(style) && !marksInside(style)
        ? listGradientOf(style.listStyleImage)
        : null;
    if (listGradient) {
      markerImage = {
        url: '',
        size: { width: null, height: null, ratio: 0 },
        gradient: listGradient.gradient,
      };
    }
    if (isItemStyle(style)) {
      markerStyle = this._options.cascade.markerStyle(el, style);
      // a marker counts as a `::before` does, the first thing its item holds
      // (CSS Lists 3, 4.6)
      const counting = markerStyle && countsAny(markerStyle);
      if (counting) {
        MARKER_COUNTS.set(box, markerStyle!);
        this._scopes.open();
        this._counterChanges(markerStyle!, null);
      }
      // the item's number, the `list-item` counter it has just counted
      const written = markerFor(
        style,
        this._listItemValue(style),
        this._options.cascade.counterStylesOf(style.listStyleTypeTree, el),
      );
      let text = written.text;
      let flush = written.flush;
      // a `::marker` with a `content` is set as that, as it is written
      // — its strings and its counters, where one of `none` is no marker,
      // an image's no more than a string's. One that is an image and
      // nothing else is drawn as `list-style-image` is, with no gap after
      // it: it is its content, as a string is (css-pseudo/marker-content-012)
      const content = markerStyle?.content;
      let contentImage = false;
      if (content === 'none') {
        text = '';
        markerImage = null;
      } else if (Array.isArray(content) && markerStyle) {
        const pieces = this._generated(content, markerStyle, el);
        text = pieces.filter((piece) => typeof piece === 'string').join('');
        ownMarker = true;
        flush = true;
        markerImage = null;
        const only = pieces.length === 1 ? pieces[0] : null;
        if (only && typeof only !== 'string' && 'url' in only) {
          const size = this._options.urlSize?.(only.url, markerStyle) ?? null;
          this._contentImages.push({
            url: only.url,
            element: el,
            sized: !!size,
          });
          if (size) {
            markerImage = {
              url: only.url,
              size: atDensity(size, only.density),
            };
            contentImage = true;
          }
        }
      } else if (style.listStyleType.startsWith('"')) {
        ownMarker = true;
        flush = true;
      }
      if (markerImage && (!ownMarker || contentImage)) {
        const [width, height] = this._markerImageSize(
          markerImage.size,
          markerStyle ?? style,
        );
        const gap = contentImage
          ? 0
          : MARKER_IMAGE_GAP * (this._options.scale ?? 1);
        const image = markerImage.gradient
          ? {
              url: markerImage.url,
              width,
              height,
              gap,
              gradient: markerImage.gradient,
            }
          : { url: markerImage.url, width, height, gap };
        if (marksInside(style)) insideImage = image;
        else {
          box.marker = {
            text: '',
            layout: null,
            x: 0,
            y: 0,
            style: markerStyle,
            image,
          };
        }
      } else if (text && marksInside(style)) {
        insideMarker = flush ? text : `${text} `;
      } else if (text) {
        // in its own `text-transform`, which the user agent's sheet makes
        // `none` whatever its item's is: an inside one's is its box's
        // (`_insideMarker`)
        const written = markerStyle
          ? transformText(
              text,
              markerStyle.textTransform,
              false,
              languageOf(el),
            )
          : text;
        box.marker = {
          text: written,
          layout: null,
          x: 0,
          y: 0,
          style: markerStyle,
        };
        if (flush) box.marker.flush = true;
      }
      // one whose `content` is nothing to draw has a style all the same,
      // which its transitions start from
      else if (markerStyle) UNDRAWN_MARKERS.set(box, markerStyle);
      this._noteReads(box);
      if (counting) this._scopes.close();
    }
    const childInFlex =
      style.display === 'flex' || style.display === 'inline-flex';
    if (legendInText(box, into)) LEGENDS_IN_TEXT.add(box);
    const flow = flowOf(style, box);
    const trim = this._openTrim(style, flow, box);
    const around = this._ws;
    const aroundAt = this._length;
    const aroundWord = this._lettered;
    if (flow === 'block') this._endLine();
    if (flow !== 'inline') this._ws = 'start';
    // an annotation is a line of its own, whose white space collapses with
    // none of its base's or of what follows (CSS Ruby 1, 2.5): but a space
    // its base ends in is still before what is after the ruby
    const annotates = flow === 'inline' && isAnnotation(box);
    const spaced = annotates && around === 'space' && endsInSpace(into);
    if (annotates) this._ws = 'start';
    // A first letter is looked for in the first line of a block container,
    // down through its inline content and its first blocks. A float, a
    // positioned box and a flex container are no part of that line, and
    // an atomic inline is something other than a letter at its start
    // (CSS 2.1 5.12.2). A block container with rules of its own takes the
    // search over.
    const outerLetter = this._firstLetter;
    const skipped =
      flow === 'out' || flow === 'atomic' || kind === 'flex' || style.math;
    if (skipped) this._firstLetter = null;
    // a block starts a line, and punctuation before it was on another
    else if (flow === 'block' && outerLetter) giveBack(outerLetter);
    const ownRules =
      hasFirstLetter(style.display) && !style.math
        ? this._options.cascade.firstLetterRules(el)
        : null;
    const ownLetter = ownRules ? { rules: ownRules, punctuation: [] } : null;
    if (ownLetter) this._firstLetter = ownLetter;
    this._depth += depth;
    // `content-visibility: hidden` skips what the element holds, where size
    // containment applies to its box (CSS Containment 2, 4): its contents
    // are not drawn, and take no press, no focus and no part in the text
    // (4.1), so no box is made for any of them — no widget, no stop, no
    // link. Its own background, border and outline are drawn
    // (`paintContent`), and it is laid out as one that holds nothing, which
    // size containment says anyway. `hidden="until-found"` asks for it
    // (HTML 15.3.1), and a menu that keeps every panel it has not opened
    // that way, under a `display: block` of its own, drew all of them.
    const skips = style.skipsContents && containmentApplies(box, CONTAIN_SIZE);
    if (drawnButton) {
      // its label, and none of what an element's content would be: an
      // `<input>` has no `::before` or `::after` and no children. One
      // with no label is a line tall all the same, as Chrome draws it.
      this._textNode(inputButtonLabel(el) || '\u200b', box, style, el);
    } else if (!skips) {
      if (insideImage) {
        // an inline image at the start of the first line, as a generated
        // image is, and the room after it Blink gives it rather than a
        // space: the content's own white space after it is kept, as it is
        // after an image (`MARKER_IMAGE_GAP`)
        const { url, gap } = insideImage;
        const image = this._contentImage(url, box, style, el, insideImage);
        if (style.direction === 'rtl') image.style.marginLeft = gap;
        else image.style.marginRight = gap;
      } else if (insideMarker) {
        // a marker is no part of what a first letter is found in, its
        // item's or a list's around it (CSS Pseudo 4, 2.3): the search
        // goes on after it
        const search = this._firstLetter;
        this._firstLetter = null;
        this._insideMarker(insideMarker, style, markerStyle, box, el);
        this._firstLetter = search;
      }
      // an option of a customizable select shows its `::checkmark` first
      // (CSS UI 4), before its `::before`
      if (
        box.kind !== 'inline' &&
        (el.name === 'option'
          ? baseSelectOf(el)
          : // and a checkbox or a radio button in its base look
            drawn && style.appearanceText === 'base')
      ) {
        const mark = this._options.cascade.checkmarkStyleFor(el, style);
        if (mark) this._pseudo(el, 'checkmark', style, box, mark);
      }
      this._pseudo(el, 'before', style, box);
      if (brokenAlt) this._textNode(brokenAlt, box, style, el);
      // an `<audio>`'s shadow tree has no slot, so nothing it holds is
      // drawn (HTML 15.5.11): its controls, where it shows them, are all
      else if (tag !== 'audio' || isForeign(el)) {
        this._children(el, box, style, childInFlex, el, key);
      }
      this._pseudo(el, 'after', style, box);
      // a customizable drop-down's icon is the last of its button's row
      if (el.name === 'select' && isBaseDropDown(el)) {
        const icon = this._options.cascade.selectPartStyleFor(
          el,
          'picker-icon',
          style,
        );
        if (icon) this._pseudo(el, 'picker-icon', style, box, icon);
      }
      // the root element's are in its box, as nothing is beside it
      const beside = isRootElement(el) ? box : into;
      this._scrollButtons(el, style, box, beside);
      this._scrollMarkers(el, style, box, beside);
      if (
        this._options.transition &&
        ((el.parent &&
          !el.parent.parent &&
          !(el.parent instanceof ShadowRoot)) ||
          this._options.transitionScopes?.has(el))
      ) {
        this._viewTransition(el, box);
      }
    }
    this._depth -= depth;
    this._letterAfter(flow, skipped, outerLetter, ownLetter);
    if (trim) this._trimInner(trim);
    if (flow !== 'inline') this._endLine();
    this._ws = annotates
      ? spaced
        ? 'space'
        : 'content'
      : this._after(flow, around, this._length !== aroundAt);
    if (trim) this._closeTrim(trim, flow);
    this._lettered = letteredAfterFlow(flow, this._lettered, aroundWord);
  }

  private _replaced(
    el: Element,
    tag: string,
    replaced: ReplacedKind,
    style: ComputedStyle,
    into: Box,
    /** The image its `content` replaces it with (`replacingImage`), which
     *  it shows in place of any of its own. */
    content:
      | { url: string; density: number }
      | { gradient: GradientImage }
      | null = null,
  ): void {
    if (
      replaced === 'svg' &&
      this._options.rootFills &&
      into.parent === null &&
      isRootElement(el)
    ) {
      style = copyStyle(style);
      style.width = style.height = { pct: 100 };
      style.minWidth = style.minHeight = 0;
      style.maxWidth = style.maxHeight = 'none';
    }
    // an `<audio>`'s controls are of the browser's own size, which no ratio
    // changes, as Chrome, Firefox and WebKit have it (WPT's
    // replaced-element-035)
    if (tag === 'audio' && style.aspectRatio) {
      style = copyStyle(style);
      style.aspectRatio = null;
    }
    const box = new Box('replaced', el, style);
    box.replaced = replaced;
    into.append(box);
    if (tag === 'video') this._media.push(box);
    else if (box.replaced === 'audio') this._audio.push(box);
    else if (replaced === 'frame') this._embedded.push(box);
    if (replaced === 'svg' || focusableElement(el, tag)) {
      this._focusables.push(box);
    }
    if (namesImages(style)) this._backgrounds.push(box);
    placeInFlow(box, style, into);
    if (style.overlay === 'auto') box.topLayer = true;
    if (into.kind === 'inline' && (box.outOfFlow || box.isFloat))
      this._nestedOutOfLine = true;
    const flow = flowOf(style, box);
    if (flow === 'block') this._endLine();
    this._ws = this._after(flow, this._ws);
    this._lettered = letteredAfterFlow(flow, this._lettered, this._lettered);
    if (flow === 'atomic') this._abandonLetter();
    // the cues a video shows, over it (WebVTT 7.2): boxes it holds, laid out
    // against its content box (`layoutCues` in block.ts)
    if (tag === 'video') {
      const cues = mediaCues(el);
      // — but in what a script may draw: a track's text may be another
      // origin's
      if (cues && !(this._options.canvasContent && drawableCanvasOf(el))) {
        this._cues(el, box, style, cues);
      }
    }

    if (content && 'gradient' in content) {
      // a gradient has no size of its own: the default object size on both
      // axes, which its style's sizes take over (CSS Images 3, 4.3)
      CONTENT_GRADIENTS.set(box, content.gradient);
      const scale = (this._options.scale ?? 1) * style.effectiveZoom;
      box.intrinsic = {
        width: 300 * scale,
        height: 150 * scale,
        missing: 3,
        ratio: 0,
      };
      return;
    }
    if (content) {
      // asked for, and built again as it arrives, as generated content's
      // image is (`contentImages`); one that never comes takes no room, as
      // a generated one does, its size its own once it is here
      CONTENT_IMAGES.set(box, content.url);
      const size = this._options.urlSize?.(content.url, style) ?? null;
      this._contentImages.push({
        url: content.url,
        element: el,
        sized: !!size,
        box,
      });
      if (size) {
        setIntrinsics(
          box,
          atDensity(size, content.density),
          (this._options.scale ?? 1) * style.effectiveZoom,
        );
      } else box.intrinsic = { width: 0, height: 0, missing: 0, ratio: 0 };
      return;
    }
    if (replaced === 'image') {
      // Both sources are CSS pixels — an image pixel is one, and so is an
      // attribute — and the box is device, and zoomed as its lengths are
      // (CSS Viewport 1, 5).
      const scale = (this._options.scale ?? 1) * style.effectiveZoom;
      this._images.push(box);
      const loaded = this._options.imageSize(el, style);
      if (loaded) {
        setIntrinsics(box, loaded, scale);
        if (this._options.sizePending?.(el)) this._awaiting.push(box);
      } else if (
        tag === 'img' &&
        attr(el, 'alt') === undefined &&
        this._options.imageBroken?.(el)
      ) {
        // one that could not be had and says nothing of what it is: a box
        // of the icon a browser draws for it, 16 pixels square as
        // Chromium's, where its attributes give it no size (HTML 15.4.2),
        // and nothing more to wait for
        const sized = this._options.cascade.dimensionSource?.(el) ?? el;
        const given = awaitedIntrinsics(sized, scale);
        box.intrinsic =
          given.width || given.height
            ? given
            : {
                width: BROKEN_ICON * scale,
                height: BROKEN_ICON * scale,
                missing: 0,
                ratio: 1,
              };
      } else {
        // An image that has not arrived still needs a box, or the document
        // reflows under the reader when it does. The attributes are the
        // author telling us the size in advance — those of the `<source>`
        // its `<picture>` chose, where that has any (`dimensionSource`);
        // without them the box is a small placeholder rather than nothing.
        const sized = this._options.cascade.dimensionSource?.(el) ?? el;
        box.intrinsic = awaitedIntrinsics(sized, scale);
        this._awaiting.push(box);
      }
      // The alt text joins the document text, so a document read with the
      // images blocked still copies as prose.
      const alt = attr(el, 'alt');
      if (alt) this._push(alt, box);
      return;
    }

    // sized by the UA sheet as Blink's is, and drawn by the document
    // (`paintColorWell`), which has no widget to put over it
    if (replaced === 'color') return;
    if (replaced === 'svg') {
      const scale = (this._options.scale ?? 1) * style.effectiveZoom;
      setIntrinsics(box, svgIntrinsics(el, null), scale);
      DRAWING_SCALE.set(box, scale);
      // and the HTML its `<foreignObject>`s hold, which most drawings have
      // none of, where `SvgView` hands an object over to be drawn
      const objects = inlineDrawing(el).foreignObjects();
      if (objects.length && drawsForeignObjects()) {
        this._foreignObjects(el, box, style, objects);
      }
      return;
    }
    // an audio's controls are the size of Blink's and WebKit's bar
    if (replaced === 'audio') {
      const scale = (this._options.scale ?? 1) * style.effectiveZoom;
      box.intrinsic = {
        width: 300 * scale,
        height: 54 * scale,
        missing: 0,
        ratio: 0,
      };
      return;
    }
    if (replaced === 'frame') {
      const scale = (this._options.scale ?? 1) * style.effectiveZoom;
      if (tag === 'canvas') {
        // A canvas is the size of its bitmap, which its `width` and
        // `height` attributes give, 300 by 150 where they do not, and
        // keeps its proportions (HTML 4.12.5): no script draws in it, so it
        // is that box with nothing in it. Taken for an element with no box
        // of its own, it took no room, and one set a height kept no width.
        // A placeholder is its `OffscreenCanvas`'s bitmap's size, which its
        // attributes no longer say.
        const shown = placeholderSize(el);
        const width = shown ? shown.width : canvasSize(el, 'width', 300);
        const height = shown ? shown.height : canvasSize(el, 'height', 150);
        box.intrinsic = {
          width: width * scale,
          height: height * scale,
          missing: 0,
          ratio: width > 0 && height > 0 ? width / height : 0,
        };
        return;
      }
      // a drawing has the size it would as an image, a frame or not
      const drawing =
        tag === 'object' || tag === 'embed'
          ? this._options.imageSize(el)
          : null;
      if (drawing) {
        setIntrinsics(box, drawing, scale);
        DRAWING_FRAMES.add(box);
        return;
      }
      // HTML's default object size, in CSS pixels, or for an `<iframe>`
      // the dimension `frame-sizing` takes from its document's own
      // (`frameSizingIntrinsic`); `width` and `height` attributes reach the
      // style as presentational hints and win
      const natural =
        tag === 'iframe'
          ? frameSizingIntrinsic(el, style, scale)
          : { width: 300 * scale, height: 150 * scale };
      box.intrinsic = { ...natural, missing: 0, ratio: 0 };
      return;
    }

    const size = this._options.controlSize(el, replaced, style);
    // a control runs along its own lines — a field, a range, a button —
    // and a frame is laid out across what it draws down the page
    // (`makeFrame`): a vertical one in a horizontal flow is as tall as a
    // horizontal one is wide, as all three engines size it (WPT's
    // css-writing-modes/forms/text-input-block-size)
    const across = verticalMode(style.writingMode) !== this._inOrthogonal(into);
    box.intrinsic = {
      width: across ? size.height : size.width,
      height: across ? size.width : size.height,
      missing: 0,
      ratio: 0,
    };
    this._controls.push(box);
    const baseline = controlBaseline(el, replaced, style, this._options);
    if (baseline) CONTROL_BASELINES.set(box, baseline);
    // A control's value is the widget's, not the document's: putting it in
    // the selection index would make Ctrl+A copy the contents of every text
    // field, which no document viewer does.
  }

  /**
   * The boxes of the cues a video shows (WebVTT 7.2, "obtain a set of CSS
   * boxes"): for each a block positioned in the video's box, `::cue`'s
   * text style with no ground of its own, placed and sized by the cue's
   * settings as percentages of the video where they need no layout, and in
   * it the cue's text as an inline box of `::cue`'s style, its WebVTT Node
   * Objects inline boxes in that. Where its lines snap, its block position
   * is layout's (`layoutCues` in block.ts), from the first line's height.
   * The text is no part of a selection, as in a browser.
   */
  private _cues(
    el: Element,
    video: Box,
    style: ComputedStyle,
    cues: readonly ShownCue[],
  ): void {
    const ws = this._ws;
    const lettered = this._lettered;
    const letter = this._firstLetter;
    this._firstLetter = null;
    // the video's size, as its style gives it, else HTML's 300 by 150
    const scale = (this._options.scale ?? 1) * style.effectiveZoom;
    const size = {
      width: typeof style.width === 'number' ? style.width : 300 * scale,
      height: typeof style.height === 'number' ? style.height : 150 * scale,
    };
    const grounded = (from: ComputedStyle): ComputedStyle => {
      const own = copyStyle(from);
      own.backgroundColor = null;
      own.backgroundColorSource = null;
      own.backgroundImage = null;
      own.backgroundGradient = null;
      own.backgroundImages = null;
      own.backgroundImageText = null;
      own.outlineStyle = 'none';
      return own;
    };
    // each region a cue is shown in, by its number (WebVTT 7.2): a box as
    // wide as its width, as tall as its lines, its region
    // anchor on its viewport anchor, which cuts off what overflows it and
    // holds its cues in its flow from its bottom up, the last at the bottom
    const regions = new Map<number, Box>();
    // and the area they are in, the video's content box, which cuts off a
    // region past the video (WPT's regionanchor_y_50_percent, whose cue is
    // below it): only regions', since a cue in none draws its overflow
    let area: Box | null = null;
    const areaOf = (from: ComputedStyle): Box => {
      if (area) return area;
      const own = grounded(from);
      own.display = 'block';
      own.position = 'absolute';
      own.left = 0;
      own.top = 0;
      own.width = { pct: 100 };
      own.height = { pct: 100 };
      own.overflowX = 'clip';
      own.overflowY = 'clip';
      own.opacity = 1;
      own.visibility = 'visible';
      area = new Box('block', null, own);
      placeInFlow(area, own, video);
      video.append(area);
      CUE_REGIONS.add(area);
      return area;
    };
    const regionOf = (
      region: NonNullable<ShownCue['region']>,
      from: ComputedStyle,
    ): Box => {
      let box = regions.get(region.key);
      if (box) return box;
      const own = grounded(from);
      const width = (region.width / 100) * size.width;
      // a line of a region is Chromium's 5.33vh (`kLineHeight` in its
      // vtt_region.cc), where WebVTT 7.2 has 6vh: the references are drawn
      // in Chrome
      const height = region.lines * 0.0533 * size.height;
      own.display = 'block';
      own.position = 'absolute';
      own.left = (region.vx / 100) * size.width - (region.rx / 100) * width;
      own.top = (region.vy / 100) * size.height - (region.ry / 100) * height;
      own.width = width;
      own.height = height;
      own.overflowX = 'clip';
      own.overflowY = 'clip';
      own.alignContentText = 'unsafe end';
      own.opacity = 1;
      own.visibility = 'visible';
      box = new Box('block', null, own);
      const into = areaOf(from);
      placeInFlow(box, own, into);
      into.append(box);
      regions.set(region.key, box);
      return box;
    };
    for (const cue of cues) {
      const place = cuePlacement(cue);
      // the cue's root, in no namespace, which `::cue(*)`, `::cue(:root)`
      // and `::cue(#id)` of its identifier match, and its objects are in
      const stand = new Element('-rx-cue', cue.ident ? { id: cue.ident } : {});
      stand.namespace = '';
      // a document above it, of XML's, where an element at the top is the
      // root whatever its name (`isRootElement`, which `:root` asks); set
      // in the map alone, since `markXmlDocument` turns XML's paths on for
      // the process
      const doc = new Document([stand]);
      stand.parent = doc;
      XML_DOCUMENTS.set(doc, 'application/xml');
      const cueStyle = this._options.cascade.cueStyleFor(
        el,
        style,
        size,
        stand,
        cue.styles,
      );
      const own = grounded(cueStyle);
      // its outline the cue box's, round all of it, as Chromium draws it
      own.outlineStyle = cueStyle.outlineStyle;
      own.display = 'block';
      own.position = 'absolute';
      own.unicodeBidi = 'plaintext';
      own.overflowWrap = 'break-word';
      own.textWrapStyle = 'balance';
      own.textAlign = cue.align;
      own.userSelect = 'none';
      const vertical =
        cue.vertical === 'rl'
          ? 'vertical-rl'
          : cue.vertical === 'lr'
            ? 'vertical-lr'
            : null;
      let box: Box;
      if (cue.region) {
        // in its region's flow, as wide as it, its lines broken greedily
        // as the references have them
        own.position = 'static';
        own.textWrapStyle = 'auto';
        const region = regionOf(cue.region, cueStyle);
        box = new Box('block', null, own);
        placeInFlow(box, own, region);
        region.append(box);
      } else {
        if (vertical) {
          // a vertical cue (WebVTT 7.2): its position and size are down the
          // video, its lines across it, and it is the root of an orthogonal
          // flow, which `_finish` frames
          own.writingMode = vertical;
          own.top = { pct: place.x };
          own.height = { pct: place.size };
          own.left = place.y === null ? 0 : { pct: place.y };
          own.width = 'auto';
        } else {
          own.left = { pct: place.x };
          own.width = { pct: place.size };
          own.top = place.y === null ? 0 : { pct: place.y };
        }
        box = new Box('block', null, own);
        placeInFlow(box, own, video);
        video.append(box);
        CUE_BOXES.set(box, { cue, y: place.y });
        if (vertical) this._orthogonal.push(box);
      }
      // its opacity is the cue box's, which fades it as one group: on the
      // root inline box too, the text would be faded twice
      const rootStyle =
        cueStyle.opacity === 1 && cueStyle.outlineStyle === 'none'
          ? cueStyle
          : {
              ...copyStyle(cueStyle),
              opacity: 1,
              outlineStyle: 'none' as const,
            };
      const root = new Box('inline', null, rootStyle);
      box.append(root);
      // its ground's images asked for, as any box's are
      if (namesImages(cueStyle)) {
        this._backgrounds.push(root);
        CUE_VIDEOS.set(root, el);
      }
      this._ws = 'start';
      this._cueNodes(el, root, cueStyle, cue.nodes, stand, size, cue.styles);
      this._endLine();
    }
    this._ws = ws;
    this._lettered = lettered;
    this._firstLetter = letter;
  }

  /** What a drawable canvas holds, laid out in a box over its content box
   *  (`CANVAS_AREAS`): the elements it holds, no text of its own, since only
   *  an element is drawn. */
  private _canvasContent(
    el: Element,
    canvas: Box,
    style: ComputedStyle,
    parentKey: number,
  ): void {
    const own = inherit(style, this._options.cascade.initial);
    own.display = 'block';
    own.position = 'absolute';
    // its content box, from the padding box it is positioned against
    own.left = style.paddingLeft;
    own.right = style.paddingRight;
    own.top = style.paddingTop;
    own.bottom = style.paddingBottom;
    own.overflowX = 'clip';
    own.overflowY = 'clip';
    own.opacity = 0;
    const area = new Box('block', null, own);
    placeInFlow(area, own, canvas);
    canvas.append(area);
    CANVAS_AREAS.add(area);
    const ws = this._ws;
    const lettered = this._lettered;
    const letter = this._firstLetter;
    this._firstLetter = null;
    this._ws = 'start';
    for (const child of flatChildrenOf(el)) {
      if (isElement(child)) {
        this._element(child, area, style, false, parentKey, false);
      }
    }
    this._endLine();
    this._ws = ws;
    this._lettered = lettered;
    this._firstLetter = letter;
  }

  /**
   * A cue's WebVTT Node Objects as inline boxes, each of the style its
   * `::cue(selector)` rules give it (`cueNodeStyleFor`), the UA's making an
   * italic object italic and so on, and its text by its white space. An
   * object is matched as an element of its name, its classes, a voice's
   * `voice` and a language's `lang`, in a tree of the cue's own (`parent`).
   */
  private _cueNodes(
    el: Element,
    into: Box,
    style: ComputedStyle,
    nodes: readonly CueNode[],
    parent: Element | null,
    size: { width: number; height: number },
    styles: readonly string[] = [],
  ): void {
    for (const node of nodes) {
      if (node.t !== undefined) {
        this._textNode(node.t, into, style, el);
        continue;
      }
      const attribs: Record<string, string> = {};
      if (node.c?.length) attribs.class = node.c.join(' ');
      if (node.n === 'v') attribs.voice = node.a ?? '';
      if (node.n === 'lang') attribs.lang = node.a ?? '';
      if (node.p === 1) attribs['-rx-past'] = '';
      else if (node.p === 2) attribs['-rx-future'] = '';
      const stand = new Element(node.n ?? 'c', attribs);
      // in no namespace, as a WebVTT Node Object is: `::cue(|b)` matches it
      stand.namespace = '';
      stand.parent = parent;
      if (parent) parent.children.push(stand);
      const own = copyStyle(
        this._options.cascade.cueNodeStyleFor(el, stand, style, size, styles),
      );
      own.display = 'inline';
      // a ruby and its annotation are a ruby's (WebVTT 7.4: `ruby`, `rt`),
      // which the fix-up pairs into columns (`fixUpRuby`), and an
      // annotation is half the size, its lines `normal` and unbroken, as
      // the UA sheet has an `<rt>`, where no `::cue()` rule says otherwise
      if (node.n === 'ruby') {
        own.rubyKind = 'ruby';
        own.flowRoot = false;
      } else if (node.n === 'rt') {
        own.rubyKind = 'ruby-text';
        if (own.fontSize === style.fontSize) {
          own.fontSize = style.fontSize / 2;
          own.textSize = style.textSize / 2;
        }
        if (own.lineHeight === style.lineHeight) own.lineHeight = 'normal';
        own.whiteSpace = 'nowrap';
      }
      const box = new Box('inline', null, own);
      if (node.n === 'ruby') CUE_RUBIES.add(box);
      into.append(box);
      if (namesImages(own)) {
        this._backgrounds.push(box);
        CUE_VIDEOS.set(box, el);
      }
      this._cueNodes(el, box, own, node.k ?? [], stand, size, styles);
    }
  }

  /** Whether what is built in `into` goes in a frame: `_orthogonal` holds
   *  each box that will have one, and what it holds has none yet. */
  private _inOrthogonal(into: Box): boolean {
    if (!this._orthogonal.length) return false;
    for (let at: Box | null = into; at; at = at.parent) {
      if (this._orthogonal.includes(at)) return true;
    }
    return false;
  }

  /**
   * The HTML of a drawing's `<foreignObject>`s, each a tree of its own
   * (`ForeignObject`): styled through the drawing's elements from the
   * root's box down, as a browser inherits into it, and built by a builder
   * of its own, whose text, links and controls are its own. What the
   * document asks of a build for the images in it — the backgrounds, the
   * generated images, the faces its text is set in — is the document's
   * too, and an `<img>` built before its image was in builds the document
   * again when it is, since nothing lays an object out again in place.
   */
  private _foreignObjects(
    svg: Element,
    box: Box,
    svgStyle: ComputedStyle,
    objects: readonly Element[],
  ): void {
    const cascade = this._options.cascade;
    const known = new Map<Element, ComputedStyle>([[svg, svgStyle]]);
    // the parser keeps a document to 256 elements deep (`dom.ts`)
    const styleOf = (el: Element): ComputedStyle => {
      let style = known.get(el);
      if (style) return style;
      const parent = isElement(el.parent) ? styleOf(el.parent) : svgStyle;
      style = cascade.styleFor(el, parent, false);
      known.set(el, style);
      return style;
    };
    for (const el of objects) {
      let hidden = false;
      for (let at = el.parent; isElement(at) && at !== svg; at = at.parent) {
        if (styleOf(at).display === 'none') hidden = true;
      }
      if (hidden) continue;
      const parent = isElement(el.parent) ? styleOf(el.parent) : svgStyle;
      const own = cascade.styleFor(el, parent, false);
      if (own.display === 'none') continue;
      const sub = new Builder(this._options, this._copies);
      sub._depth = this._depth + 1;
      const tree = sub.runForeign(el, foreignRootStyle(own, cascade.initial));
      for (const style of tree.textStyles) this._textStyles.add(style);
      this._backgrounds.push(...tree.backgrounds);
      this._contentImages.push(...tree.contentImages);
      this._awaitingKind.push(...tree.awaitingKind);
      for (const at of tree.awaiting) if (at.el) this._awaitingKind.push(at.el);
      (this._foreign ??= new Map()).set(el, {
        svg: box,
        el,
        tree,
        clips: own.overflowX !== 'visible' || own.overflowY !== 'visible',
        scale: 0,
        width: 0,
        height: 0,
      });
    }
  }

  /**
   * A scroll container's `::scroll-marker-group` (CSS Overflow 5, 3.1), where
   * its `scroll-marker-group` says `before` or `after`: a box of its own,
   * the scroller's sibling before or after it, holding the
   * `::scroll-marker` of each element in the scroller that has one, in the
   * order of the tree, with what its `content` says in it, counted after what
   * the scroller holds. Each is its element's to the pointer and to its
   * images (`GENERATED_FROM`).
   */
  /**
   * An element's `::scroll-button()`s (CSS Overflow 5, 4): a box for each
   * direction a rule gives a `content`, siblings after the element's box —
   * after its `::after`, and before a `::scroll-marker-group` placed after
   * it — in the order block-start, inline-start, inline-end, block-end, as
   * Blink makes them (WPT's css-pseudo/relative-box-order-of-pseudo-
   * elements). Made whether or not the element scrolls, as Blink makes
   * them: what one does when pressed is to come.
   */
  private _scrollButtons(
    el: Element,
    style: ComputedStyle,
    box: Box,
    into: Box,
  ): void {
    const cascade = this._options.cascade;
    for (const which of SCROLL_BUTTONS) {
      const buttonStyle = cascade.scrollButtonStyleFor(el, which, style);
      if (!buttonStyle || buttonStyle.display === 'none') continue;
      // an item of a flex or grid box around it is blockified, as a child's
      // is (WPT's scroll-buttons-layout-parent)
      if (holdsItems(into.style)) blockify(buttonStyle, true);
      this._scopes.open();
      this._counterChanges(buttonStyle, null);
      const button = new Box(
        boxKindFor(buttonStyle.display),
        null,
        buttonStyle,
      );
      button.pseudo = 'scroll-button';
      SCROLL_BUTTON_OF.set(button, which.slice('scroll-button-'.length));
      this._scrollButtonsMade = true;
      HAS_BESIDE.add(box);
      GENERATED_FROM.set(button, el);
      into.append(button);
      placeInFlow(button, buttonStyle, into);
      this._turnControl(button, into);
      this._noteControl(button);
      // what its `content` says, text and images, as a `::before` holds
      // its (`_pseudo`; WPT's scroll-buttons-contents-appearance)
      const pieces = this._generated(
        buttonStyle.content as ContentItem[],
        buttonStyle,
        el,
      );
      this._noteReads(button);
      this._scopes.close();
      this._fill(button, buttonStyle, pieces, el);
    }
  }

  /** A scroll control's box in the writing mode it has from its scroller,
   *  an orthogonal flow's root where what it is put beside runs the other
   *  way, as the scroller's own box is (`_box`). */
  private _turnControl(box: Box, into: Box): void {
    if (
      box.style.writingMode !== 'horizontal-tb' &&
      (box.kind === 'block' || box.kind === 'flex') &&
      flowModeAround(into) === 'horizontal-tb'
    ) {
      this._orthogonal.push(box);
    }
  }

  /** What a tree notes of a scroll control's box, as of an element's: its
   *  images, and whether an offset or a transform moves it after the flow
   *  (WPT's column-scroll-marker-013). */
  private _noteControl(box: Box): void {
    const { style } = box;
    if (namesImages(style)) this._backgrounds.push(box);
    if (isRelative(style) || transformed(style)) this._relative = true;
    if (style.anchorNames !== null) this._anchors = true;
  }

  /** What the `content` of a scroll container's button or marker made, put
   *  in its box: text, gradients and images, as a `::before` holds its. */
  private _fill(
    box: Box,
    style: ComputedStyle,
    pieces: readonly GeneratedPiece[],
    el: Element,
  ): void {
    const flow = flowOf(style, box);
    const around = this._ws;
    const aroundAt = this._length;
    if (flow === 'block') this._endLine();
    if (flow !== 'inline') this._ws = 'start';
    for (const piece of pieces) {
      if (typeof piece === 'string') this._textNode(piece, box, style, el);
      else if ('gradient' in piece) {
        this._contentGradient(piece.gradient, box, style);
      } else {
        this._contentImage(piece.url, box, style, el, undefined, piece.density);
      }
    }
    if (flow !== 'inline') this._endLine();
    this._ws = this._after(flow, around, this._length !== aroundAt);
  }

  private _scrollMarkers(
    el: Element,
    style: ComputedStyle,
    box: Box,
    into: Box,
  ): void {
    const side = markerGroupSide(el, style);
    if (!side) return;
    const cascade = this._options.cascade;
    const groupStyle = cascade.scrollMarkerStyleFor(
      el,
      'scroll-marker-group',
      style,
    );
    if (!groupStyle || groupStyle.display === 'none') return;
    const group = new Box(boxKindFor(groupStyle.display), null, groupStyle);
    group.pseudo = 'scroll-marker-group';
    GENERATED_FROM.set(group, el);
    MARKER_GROUPS.set(box, group);
    HAS_BESIDE.add(box);
    markerGroupsMade = true;
    this._noteControl(group);
    const mark = (
      of: Element,
      given: ComputedStyle | null,
      column: Element | null = null,
    ): void => {
      // an item of a flex or grid group is blockified, as a child's is
      if (given && holdsItems(groupStyle)) blockify(given, true);
      if (!given || given.display === 'none') return;
      // and one that makes no box is its text in the group's lines
      const markerStyle =
        given.display === 'contents'
          ? contentsStyle(given, cascade.initial)
          : given;
      this._scopes.open();
      this._counterChanges(markerStyle, null);
      const marker = new Box(
        boxKindFor(markerStyle.display),
        null,
        markerStyle,
      );
      marker.pseudo = 'scroll-marker';
      GENERATED_FROM.set(marker, of);
      if (column) COLUMN_MARKERS.set(marker, column);
      group.append(marker);
      placeInFlow(marker, markerStyle, group);
      this._noteControl(marker);
      const pieces = this._generated(
        markerStyle.content as ContentItem[],
        markerStyle,
        of,
      );
      this._noteReads(marker);
      this._scopes.close();
      this._fill(marker, markerStyle, pieces, of);
    };
    // and a multicol container's columns', as many as its last layout came
    // to (`COLUMN_COUNTS`), each inheriting from its column
    const columns = (of: Element, own: ComputedStyle): void => {
      if (!cascade.markedColumns || !own.columns) return;
      const column = cascade.columnStyleFor(of, own) ?? own;
      const styleOf = (at: Element | null): ComputedStyle | null =>
        stylingColumn(at, () =>
          cascade.scrollMarkerStyleFor(of, 'column-marker', column),
        );
      if (!styleOf(null)) return;
      COLUMN_MARKED.set(of, el);
      const count = COLUMN_COUNTS.get(of) ?? 0;
      for (let i = 0; i < count; i += 1) {
        const at = columnElement(of, i);
        mark(of, styleOf(at), at);
      }
    };
    // an absolute or a fixed box placed from outside the scroller is not in
    // it, nor is what that holds: whether anything from the scroller down
    // to here holds one of each
    const visit = (at: Element, absolute: boolean, fixed: boolean): void => {
      for (const child of at.children) {
        if (!('attribs' in child)) continue;
        const own = this._styles.get(child as Element)?.style;
        if (!own || own.display === 'none') continue;
        if (own.position === 'absolute' && !absolute) continue;
        if (own.position === 'fixed' && !fixed) continue;
        mark(
          child as Element,
          cascade.scrollMarkerStyleFor(child as Element, 'scroll-marker', own),
        );
        columns(child as Element, own);
        // what is in a scroll container with a group of its own is in that
        // one, the nearest, and not in this one as well
        if (!markerGroupSide(child as Element, own)) {
          visit(
            child as Element,
            absolute || placesInIt(own, false),
            fixed || placesInIt(own, true),
          );
        }
      }
    };
    // the group's text is its own: a space before a marker is no line's of
    // what is around the group
    const flow = flowOf(groupStyle, group);
    const around = this._ws;
    const aroundAt = this._length;
    if (flow === 'block') this._endLine();
    if (flow !== 'inline') this._ws = 'start';
    into.append(group);
    placeInFlow(group, groupStyle, into);
    this._turnControl(group, into);
    const top = isRootElement(el);
    columns(el, style);
    visit(el, top || placesInIt(style, false), top || placesInIt(style, true));
    if (flow !== 'inline') this._endLine();
    this._ws = this._after(flow, around, this._length !== aroundAt);
    if (side === 'before') {
      // the scroller's sibling before it, or the first the root element holds
      into.children.pop();
      into.children.splice(Math.max(0, into.children.indexOf(box)), 0, group);
    }
  }

  /**
   * The `::backdrop` of an element in the top layer (CSS Position 4, 3.2):
   * a box fixed to the viewport, all of it, before the element's box, in
   * the layer with it. It holds nothing — no `content` applies to it — and
   * is its element's to the pointer and to its images (`GENERATED_FROM`).
   */
  private _backdrop(
    el: Element,
    elementStyle: ComputedStyle,
    into: Box,
    /** A customizable select's picker's, whose style it is then given. */
    style: ComputedStyle = this._options.cascade.backdropStyleFor(
      el,
      elementStyle,
    ),
  ): void {
    if (style.display === 'none') return;
    if (style.translate || style.transform || style.motion)
      this._relative = true;
    if (outOfPlane(style)) this._tilted = true;
    const box = new Box(boxKindFor(style.display), null, style);
    box.pseudo = 'backdrop';
    box.outOfFlow = true;
    box.topLayer = true;
    into.append(box);
    GENERATED_FROM.set(box, el);
    if (namesImages(style)) this._backgrounds.push(box);
    if (into.kind === 'inline') this._nestedOutOfLine = true;
  }

  /**
   * A view transition's tree, after all the root element holds (CSS View
   * Transitions 1, 3.4): `::view-transition` in the top layer, over
   * everything, and in it a group for each name, an image pair in that and
   * the old and the new image in the pair — each a box of the style the
   * transition gives it, and each image a replaced box of the size of the
   * element it shows (`TRANSITION_IMAGES`). Each is the root element's to
   * the pointer, as a pseudo-element is its element's (`GENERATED_FROM`).
   */
  private _viewTransition(el: Element, into: Box): void {
    const tree = this._options.transition?.(el, into.style);
    if (!tree || tree.style.display === 'none') return;
    const make = (style: ComputedStyle, parent: Box, key: string): Box => {
      if (style.translate || style.transform || style.motion)
        this._relative = true;
      if (outOfPlane(style)) this._tilted = true;
      const box = new Box(boxKindFor(style.display), null, style);
      box.pseudo = 'view-transition';
      placeInFlow(box, style, parent);
      parent.append(box);
      GENERATED_FROM.set(box, el);
      TRANSITION_KEYS.set(box, key);
      if (namesImages(style)) this._backgrounds.push(box);
      return box;
    };
    // against the snapshot containing block (CSS View Transitions 1, 3.4),
    // the viewport's whatever the scroll: laid out fixed. Absolute is the
    // UA default (`inset: 0`); static and relative still use that block for
    // size and place (`snapshot-containing-block-static`), and
    // `getComputedStyle` still answers the author's position
    // (`TRANSITION_STYLES`).
    // A transition started on an element hangs its tree in the element's
    // box, over its padding box (CSS View Transitions 2, 6), which its
    // layout containment makes the tree's containing block
    const scoped = !!this._options.transitionScopes?.has(el);
    const pos = tree.style.position;
    const againstSnapshot =
      !scoped && (pos === 'absolute' || pos === 'static' || pos === 'relative');
    const laid = againstSnapshot ? copyStyle(tree.style) : null;
    if (laid) laid.position = 'fixed';
    const root = make(laid ?? tree.style, into, 'view-transition');
    if (laid) TRANSITION_STYLES.set(root, tree.style);
    if (scoped) SCOPE_TREES.set(into, root);
    else root.topLayer = true;
    // each group in its container's group-children, which comes after
    // the container's image pair (CSS View Transitions 2, 3.3); none where
    // its container is not drawn
    const holders = new Map<string, Box>();
    for (const g of tree.groups) {
      const into = g.parent === null ? root : holders.get(g.parent);
      if (!into || g.group.display === 'none') continue;
      const group = make(g.group, into, `view-transition-group(${g.name})`);
      if (g.pair.display !== 'none') {
        const pair = make(
          g.pair,
          group,
          `view-transition-image-pair(${g.name})`,
        );
        for (const which of ['old', 'new'] as const) {
          const image = g[which];
          if (!image || image.style.display === 'none') continue;
          const box = new Box('replaced', null, image.style);
          box.pseudo = 'view-transition';
          box.replaced = 'image';
          box.intrinsic = {
            width: image.width,
            height: image.height,
            missing: 0,
            ratio: image.height > 0 ? image.width / image.height : 0,
          };
          placeInFlow(box, image.style, pair);
          pair.append(box);
          GENERATED_FROM.set(box, el);
          TRANSITION_KEYS.set(box, `view-transition-${which}(${g.name})`);
          TRANSITION_IMAGES.set(box, {
            name: g.name,
            which,
            scope: el,
            ink: image.ink,
          });
        }
      }
      if (g.children && g.children.display !== 'none') {
        holders.set(
          g.name,
          make(g.children, group, `view-transition-group-children(${g.name})`),
        );
      }
    }
  }

  /**
   * A customizable drop-down's content (CSS UI 4), as Chromium's shadow
   * tree has it: its first child where that is a `<button>`, which the UA
   * sheet makes `display: contents`, or else the label of its selected
   * option, between its `::before` and its `::after`; its `::picker-icon`; and while its picker is open, its
   * `::picker(select)`, a box in the top layer anchored to it and placed
   * by `position-area`, holding the rest of what it holds. A closed one
   * has no picker, and its options no boxes.
   */
  private _baseDropDown(
    el: Element,
    into: Box,
    style: ComputedStyle,
    key: number,
  ): void {
    const cascade = this._options.cascade;
    const first = el.children.find(isElement) as Element | undefined;
    const button = first && tagOf(first) === 'button' ? first : null;
    if (button) this._element(button, into, style, true, key);
    else {
      const selected = selectedOptions(el);
      this._textNode(
        // one that takes many says how many it has, as Chrome's does
        selected.length !== 1 && isMultiple(el)
          ? `${selected.length} selected`
          : selected.length
            ? optionShown(selected[0])
            : '',
        into,
        style,
        el,
      );
    }
    // shut, it is `display: none` unless the page or a transition says
    // otherwise, and in the flow unless a transition holds its `overlay`
    const picker = cascade.selectPartStyleFor(el, 'picker', style);
    const open = isPickerOpen(el);
    const top =
      open ||
      (!!picker &&
        PICKERS_ON_TOP.has(el) &&
        transitionsHold(picker.transitions, 'overlay'));
    if (!top) PICKERS_ON_TOP.delete(el);
    if (!picker || picker.display === 'none') return;
    if (top) PICKERS_ON_TOP.add(el);
    const box = new Box(boxKindFor(picker.display), null, picker);
    box.pseudo = 'picker';
    box.topLayer = top;
    let scrolls = PICKER_ELEMENTS.get(el);
    if (!scrolls) {
      scrolls = new Element('-rx-picker', {});
      scrolls.parent = el;
      PICKER_ELEMENTS.set(el, scrolls);
    }
    PICKER_SCROLLS.set(box, scrolls);
    GENERATED_FROM.set(box, el);
    const backdrop = top && cascade.pickerBackdropStyleFor(el, picker);
    if (backdrop) this._backdrop(el, picker, into, backdrop);
    into.append(box);
    placeInFlow(box, picker, into);
    this._anchors = true;
    // its first line and letter are its own (CSS Pseudo 4, 4.2), and no part
    // of what is around the select
    const outerLetter = this._firstLetter;
    const letters = hasFirstLetter(picker.display)
      ? cascade.firstLetterRules(el, 'picker-first-letter')
      : null;
    const ownLetter = letters ? { rules: letters, punctuation: [] } : null;
    this._firstLetter = ownLetter;
    if (box.kind === 'block' && cascade.hasFirstLine) {
      const line = cascade.firstLineStyle(el, picker, 'picker-first-line');
      if (line) {
        FIRST_LINE.set(box, line);
        this._firstLine = true;
      }
    }
    this._nested(el, 'picker-before', box, picker);
    for (const child of el.children) {
      if (isText(child)) {
        const start = this._length;
        this._textNode(child.data, box, picker, el);
        this._textSource(child, start);
      } else if (child !== button && isElement(child)) {
        this._element(child, box, picker, false, key);
      }
    }
    this._nested(el, 'picker-after', box, picker);
    this._letterAfter('out', true, outerLetter, ownLetter);
    if (
      box.style.writingMode !== 'horizontal-tb' &&
      (box.kind === 'block' || box.kind === 'flex') &&
      (top || flowModeAround(into) === 'horizontal-tb')
    ) {
      this._orthogonal.push(box);
    }
  }

  /**
   * An element's `::before` or `::after`, when a rule gives it content: a
   * box of its own `display`, holding the text its `content` comes to, which
   * goes through the same white-space processing as the document's text.
   */
  private _pseudo(
    el: Element,
    which: 'before' | 'after' | 'checkmark' | 'picker-icon' | NestedPseudo,
    elementStyle: ComputedStyle,
    into: Box,
    /** Its style, where it is worked out apart (`checkmarkStyleFor`). */
    given?: ComputedStyle,
  ): void {
    const own =
      given ??
      this._options.cascade.pseudoStyleFor(
        el,
        which as 'before' | 'after',
        elementStyle,
      );
    if (!own || own.display === 'none') return;
    const style =
      own.display === 'contents'
        ? contentsStyle(own, this._options.cascade.initial)
        : own;
    if (style.position !== 'static' && style.display === 'inline') {
      this._positionedInline = true;
    }
    if (isRelative(style)) {
      this._relative = true;
      if (style.display === 'inline' && isOffset(style)) {
        this._movedInline = true;
      }
    }
    // a translation is moved by the same pass
    if (style.translate || style.transform || style.motion)
      this._relative = true;
    if (outOfPlane(style)) this._tilted = true;
    // a `::before` or an `::after` is an anchor as its element is, and is
    // anchored to its element as its implicit anchor
    if (style.anchorNames !== null || mayAnchorImplicitly(style)) {
      this._anchors = true;
    }
    if (style.backgroundClipText) this._clipText = true;
    if (!onBaseline(style) && style.display === 'inline') {
      this._movedInline = true;
    }
    if (isNegative(style)) this._negative = true;
    // a column renders no content, and generated content is all it would
    // hold; in a column group it is not a column either (CSS 2.1 17.2.1)
    if (
      style.display === 'table-column' ||
      style.display === 'table-column-group' ||
      elementStyle.display === 'table-column-group'
    ) {
      return;
    }
    // a scope of its own, which what it counts is in where its element has
    // the counter already (`CounterScopes`)
    this._scopes.open();
    this._counterChanges(style, null);
    const box = new Box(boxKindFor(style.display), null, style);
    box.pseudo = which;
    if (style !== own) UNBOXED.set(box, own);
    into.append(box);
    // a block in a vertical writing mode in a horizontal flow is an
    // orthogonal flow's root, a `::before`'s as an element's: the root
    // element's `::after` where its box takes the body's writing mode
    if (
      style.writingMode !== 'horizontal-tb' &&
      box.kind === 'block' &&
      !style.grid &&
      flowModeAround(into) === 'horizontal-tb'
    ) {
      this._orthogonal.push(box);
    }
    // its images are its element's to ask for: a `::after` with no content
    // but a background, which designs hang a picture on, drew nothing
    GENERATED_FROM.set(box, el);
    GENERATED_ON.add(el);
    if (namesImages(style)) this._backgrounds.push(box);
    // a list item it generates has a marker as an element's has, of the
    // `list-item` counter it has just counted (CSS 2.1 12.5): outside it,
    // or at the start of its content
    const written = isItemStyle(style)
      ? markerFor(
          style,
          this._listItemValue(style),
          this._options.cascade.counterStylesOf(style.listStyleTypeTree, el),
        )
      : null;
    let marker = written?.text ?? '';
    let flush = !!written?.flush;
    // its own `::marker`, the `::before::marker` rules', where any reach it
    const markerStyle = written
      ? this._options.cascade.markerStyle(
          el,
          style,
          which === 'before' || which === 'after' ? which : undefined,
        )
      : null;
    // and set as its `content`, as an element's `::marker` is: `none` is no
    // marker, and strings and counters are what it says (WPT's css-lists/
    // nested-marker-styling)
    const markerContent = markerStyle?.content;
    if (markerContent === 'none') marker = '';
    else if (Array.isArray(markerContent) && markerStyle) {
      marker = this._generated(markerContent, markerStyle, el)
        .filter((piece) => typeof piece === 'string')
        .join('');
      flush = true;
    }
    // or its `list-style-image`, as an element's is where that is in
    const image =
      written && !markerContent && !marksInside(style)
        ? this._listImage(style, el)
        : null;
    if (image) {
      const [width, height] = this._markerImageSize(
        image.size,
        markerStyle ?? style,
      );
      const gap = MARKER_IMAGE_GAP * (this._options.scale ?? 1);
      box.marker = {
        text: '',
        layout: null,
        x: 0,
        y: 0,
        style: markerStyle,
        image: { url: image.url, width, height, gap },
      };
      marker = '';
    }
    if (marker && !marksInside(style)) {
      box.marker = {
        text: markerStyle
          ? transformText(
              marker,
              markerStyle.textTransform,
              false,
              languageOf(el),
            )
          : marker,
        layout: null,
        x: 0,
        y: 0,
        style: markerStyle,
      };
      if (flush) box.marker.flush = true;
      marker = '';
    }
    placeInFlow(box, style, into);
    if (into.kind === 'inline' && (box.outOfFlow || box.isFloat))
      this._nestedOutOfLine = true;
    const pieces = this._generated(style.content as ContentItem[], style, el);
    this._noteReads(box);
    this._scopes.close();
    const flow = flowOf(style, box);
    const trim = this._openTrim(style, flow, box);
    const around = this._ws;
    const aroundAt = this._length;
    const aroundWord = this._lettered;
    if (flow === 'block') this._endLine();
    if (flow !== 'inline') this._ws = 'start';
    // the first letter can be generated, and is looked for here as in an
    // element of the same display
    const outerLetter = this._firstLetter;
    const skipped = flow === 'out' || flow === 'atomic';
    if (skipped) this._firstLetter = null;
    else if (flow === 'block' && outerLetter) giveBack(outerLetter);
    if (marker) {
      // in a box of its own at the start of its content, as an element's
      // inside marker is, with what the user agent's sheet gives a marker
      // (`_insideMarker`), and no part of what a first letter is found in
      const search = this._firstLetter;
      this._firstLetter = null;
      const text = flush ? marker : `${marker} `;
      this._insideMarker(text, style, markerStyle, box, el);
      this._firstLetter = search;
    }
    for (const piece of pieces) {
      if (typeof piece === 'string') this._textNode(piece, box, style, el);
      else if ('gradient' in piece) {
        this._contentGradient(piece.gradient, box, style);
      } else {
        this._contentImage(piece.url, box, style, el, undefined, piece.density);
      }
    }
    // a `::checkmark` that is one image is that image (CSS Content 3, 1),
    // and not a line with it on
    if (
      which === 'checkmark' &&
      box.kind === 'block' &&
      pieces.length === 1 &&
      typeof pieces[0] !== 'string'
    ) {
      const image = box.children[box.children.length - 1].style;
      image.display = 'block';
      if (style.width !== 'auto') image.width = { pct: 100 };
      if (style.height !== 'auto') image.height = { pct: 100 };
    }
    this._letterAfter(flow, skipped, outerLetter, null);
    if (trim) this._trimInner(trim);
    if (flow !== 'inline') this._endLine();
    this._ws = this._after(flow, around, this._length !== aroundAt);
    if (trim) this._closeTrim(trim, flow);
    this._lettered = letteredAfterFlow(flow, this._lettered, aroundWord);
  }

  /** A list item's `list-style-image` where it is in, for its marker. */
  private _listImage(
    style: ComputedStyle,
    el: Element,
  ): { url: string; size: IntrinsicSize } | null {
    const url = isItemStyle(style) ? urlOf(style.listStyleImage) : null;
    if (url === null) return null;
    // asked for as generated content's images are, and the tree built
    // again when it arrives; until it has, and where it never does, the
    // item's marker is its `list-style-type`'s. One an `image-set()`
    // chose is its pixels over its density across.
    const size = this._options.urlSize?.(url, style) ?? null;
    this._contentImages.push({ url, element: el, sized: !!size });
    return (
      size && { url, size: atDensity(size, densityOf(style.listStyleImage)) }
    );
  }

  /**
   * An `inside` list marker: an inline box at the start of the item, the
   * marker and a space, which takes its room on the first line as a
   * `::marker` does (CSS Lists 3, 3.1), where a marker set beside the line
   * was drawn over its first letters — every `list-style-position: inside`
   * list, and every `<summary>`. It inherits the item's text style and has
   * none of its box.
   */
  private _insideMarker(
    text: string,
    itemStyle: ComputedStyle,
    markerStyle: ComputedStyle | null,
    into: Box,
    el: Element,
  ): void {
    const style = inherit(
      markerStyle ?? itemStyle,
      this._options.cascade.initial,
    );
    style.display = 'inline';
    // a marker's direction is its own, whatever the text after it, unless
    // its rules say otherwise (the HTML style sheet's `::marker`), and so
    // is its case
    style.unicodeBidi = markerStyle?.unicodeBidi ?? 'isolate';
    style.textTransform = markerStyle?.textTransform ?? 'none';
    // and its digits, as wide as one another
    style.fontVariantNumeric =
      markerStyle?.fontVariantNumeric ?? MARKER_NUMERIC;
    if (symbolMarker(itemStyle, markerStyle)) {
      style.letterSpacing = style.letterSpacingPct = 0;
      style.wordSpacing = style.wordSpacingPct = 0;
      style.letterSpacingFixed = style.wordSpacingFixed = 0;
    }
    const box = new Box('inline', null, style);
    box.pseudo = 'before';
    into.append(box);
    INSIDE_MARKERS.add(box);
    this._textNode(text, box, style, el);
  }

  /**
   * `counter-reset`, then `counter-increment`, then `counter-set`, as CSS
   * Lists 3 orders them (4.2). A list item counts `list-item` besides,
   * unless its `counter-increment` names it: one up, or one down in a list
   * that counts down. `place` is where an element is, for a reversed
   * counter to be counted from; a pseudo-element has none.
   */
  /** The number a list item's marker shows: the `list-item` counter it
   *  has just counted, read only where its marker is a number — a symbol's
   *  reads none, so a build apart need not know it (`CounterScopes`). */
  private _listItemValue(style: ComputedStyle): number {
    return numberedMarker(style) ? this._scopes.value('list-item') : 0;
  }

  /** What was just read, for a build of `box` apart to read again. */
  private _noteReads(box: Box): void {
    const reads = this._scopes.takeReads();
    if (reads) COUNTER_READS.set(box, reads);
  }

  private _counterChanges(
    style: ComputedStyle,
    place: CounterPlace | null,
  ): void {
    const resets = style.counterReset;
    const increments = style.counterIncrement;
    const sets = style.counterSet;
    const listItem = isItemStyle(style);
    if (!resets && !increments && !sets && !listItem) return;
    // a list item that counts and numbers nothing: what follows it is
    // numbered as before wherever as many of them are where it was
    if (!resets && !increments && !sets && !numberedMarker(style)) {
      this._listItems += 1;
    } else this._counts = true;
    if (resets) {
      for (let i = 0; i < resets.length; i += 1) {
        const change = resets[i];
        // a name reset twice is reset by the last
        if (resets.some((c, j) => j > i && c.name === change.name)) continue;
        // a counter that counts down from what its scope adds up to reads
        // all of that scope, and is read by every item before the end of it
        if (change.counted || change.reversed) this._reversed = true;
        const value = change.counted
          ? this._countedStart(change.name, style, place)
          : change.value;
        this._scopes.reset(change.name, value, !!change.reversed);
      }
    }
    let counted = false;
    for (const { name, value } of increments ?? []) {
      this._scopes.increment(name, value);
      if (name === 'list-item') counted = true;
    }
    if (listItem && !counted) {
      this._scopes.increment(
        'list-item',
        this._scopes.reversed('list-item') ? -1 : 1,
      );
    }
    for (const { name, value } of sets ?? []) this._scopes.set(name, value);
  }

  /**
   * Where a reversed counter written with no number starts (CSS Lists 3,
   * 4.4.2): minus what the elements and pseudo-elements in its scope add to
   * it, as far as the first that sets it, and what that sets it to, and as
   * much again as the last of them that counted took away — 1 for a list
   * item. `<ol reversed>`'s items count down to 1, and to an item's
   * `value` before it. The scope is walked ahead of the builder, from the styles it will
   * find shared when it gets there (`Cascade.sharedStyleFor`), and only for
   * such a counter.
   */
  private _countedStart(
    name: string,
    style: ComputedStyle,
    place: CounterPlace | null,
  ): number {
    const cascade = this._options.cascade;
    /** What each element and pseudo-element in the scope does to the
     *  counter, in document order: what it adds, and what it sets it to. */
    const steps: { by: number; set: number | null }[] = [];
    const note = (st: ComputedStyle): void => {
      let by = 0;
      let increments = false;
      for (const change of st.counterIncrement ?? []) {
        if (change.name !== name) continue;
        by += change.value;
        increments = true;
      }
      if (!increments && name === 'list-item' && isItemStyle(st)) {
        by = -1;
        increments = true;
      }
      let set: number | null = null;
      for (const change of st.counterSet ?? []) {
        if (change.name === name) set = change.value;
      }
      if (increments || set !== null) steps.push({ by, set });
    };
    const resets = (st: ComputedStyle): boolean =>
      st.counterReset?.some((change) => change.name === name) ?? false;
    // what comes after a reset of any other name counts on that one, beside
    // it as in it (`CounterScopes.reachesSiblings`)
    const taken = name !== 'list-item';
    /** Notes a pseudo-element, and says whether it resets the counter. */
    const pseudo = (
      el: Element,
      which: 'before' | 'after',
      st: ComputedStyle,
    ): boolean => {
      const own = cascade.pseudoStyleFor(el, which, st);
      // one of `display: contents` has no box to count with (`contentsStyle`)
      if (!own || own.display === 'none' || own.display === 'contents') {
        return false;
      }
      if (resets(own)) return true;
      note(own);
      return false;
    };
    /** The elements from `from` on of a parent, and what is in them: a
     *  reset of the counter in one is a counter of its own, which the rest
     *  of them count on where it is `taken`, and a later sibling's reset at
     *  the scope's own level ends it (`stopAtReset`). Whether the rest of
     *  the parent's counts on another. */
    const walk = (
      children: readonly ChildNode[],
      from: number,
      parentStyle: ComputedStyle,
      parentKey: number,
      inFlex: boolean,
      stopAtReset: boolean,
    ): boolean => {
      for (let i = from; i < children.length; i += 1) {
        const child = children[i];
        if (!isElement(child)) continue;
        const tag = tagOf(child);
        if (NON_RENDERED.has(tag) || inImpliedHead(child, tag)) continue;
        const shared = cascade.sharedStyleFor(
          child,
          parentStyle,
          parentKey,
          inFlex,
        );
        const st = shared.style;
        if (st.display === 'none') continue;
        // with no box, it changes no counter
        if (st.display === 'contents') {
          inside(child, st, shared.key);
          continue;
        }
        if (resets(st)) {
          if (stopAtReset || taken) return true;
          continue;
        }
        note(st);
        // what is in one with style containment counts for itself
        if (!(st.contain & CONTAIN_STYLE)) {
          inside(child, st, shared.key);
        }
      }
      return false;
    };
    const inside = (el: Element, st: ComputedStyle, key: number): void => {
      if (pseudo(el, 'before', st) && taken) return;
      const over = walk(
        flatChildrenOf(el),
        0,
        st,
        key,
        st.display === 'flex' || st.display === 'inline-flex',
        false,
      );
      if (!over) pseudo(el, 'after', st);
    };

    // the element that resets it counts in it too, after the reset
    note(style);
    if (place) {
      const before = steps.length;
      inside(place.node, place.style, place.key);
      // an `<ol reversed>` starts from the items it owns (HTML 4.4.5, the
      // ol's starting value), which are what it holds: a list item after it
      // that its `list-item` reaches counts on it, and not into its start.
      // One that holds nothing that counts has no items to start from, and
      // starts from what counts on it, as any reversed counter does (CSS
      // Lists 3, 4.4.2; WPT's css-lists/li-value-reversed-006d and -006e)
      const owned =
        name === 'list-item' &&
        tagOf(place.node) === 'ol' &&
        steps.length > before;
      const siblings = !owned && this._scopes.reachesSiblings(name);
      const parent = place.parent;
      const node = place.node as Element & { parent?: Element | null };
      if (siblings && parent && node.parent) {
        const children = flatChildrenOf(flatParentOf(node) ?? node.parent);
        walk(
          children,
          children.indexOf(node) + 1,
          parent.style,
          parent.key,
          parent.inFlex,
          true,
        );
      }
    }
    let num = 0;
    let last = 0;
    for (const { by, set } of steps) {
      if (by !== 0) last = -by;
      if (set !== null) {
        num += set;
        break;
      }
      num -= by;
    }
    return num + last;
  }

  /** A counter's value in a style the document can name, as `counter()`
   *  writes it; `none` writes nothing. */
  private _counterText(
    n: number,
    name: string,
    style: ComputedStyle,
    el: Element,
  ): string {
    if (name === 'none') return '';
    return this._options.cascade
      .counterStylesOf(style.contentTree, el)
      .text(n, name, style);
  }

  /** What `content` comes to here, in document order: its text, broken
   *  where it names an image. The quotes it opens and closes count for
   *  everything after it. */
  private _generated(
    items: ContentItem[],
    style: ComputedStyle,
    el: Element,
  ): GeneratedPiece[] {
    const pieces: GeneratedPiece[] = [];
    let text = '';
    // `auto` is for the language around the element, as a quotation in
    // another is set in the marks of the text it is quoted in (CSS Content 3,
    // 2.4.1): its parent's, and further up for `match-parent`. The style is a
    // pseudo-element's, a level under the element's own
    const quoteLang = (up: number): string => {
      let at: Element = el;
      for (let i = 0; i < Math.max(1, up); i += 1) {
        const parent = flatParentOf(at);
        if (!parent) break;
        at = parent;
      }
      return languageOf(at);
    };
    for (const item of items) {
      switch (item.kind) {
        case 'string':
          text += item.text;
          break;
        case 'url':
          if (text) pieces.push(text);
          text = '';
          pieces.push({ url: item.url, density: item.density ?? 1 });
          break;
        case 'gradient':
          if (text) pieces.push(text);
          text = '';
          pieces.push({ gradient: item.image });
          break;
        case 'attr':
          text += attr(el, item.name) ?? '';
          break;
        case 'counter':
          this._counts = true;
          text += this._counterText(
            this._scopes.value(item.name),
            item.style,
            style,
            el,
          );
          break;
        case 'counters':
          this._counts = true;
          text += this._scopes
            .values(item.name)
            .map((v) => this._counterText(v, item.style, style, el))
            .join(item.separator);
          break;
        case 'open-quote':
          this._counts = true;
          // the depth the quotes around it left, which a build apart has not
          this._quoteDepth = this._scopes.quoteDepth(this._quoteDepth);
          text += quoteAt(style.quotes, this._quoteDepth, 0, quoteLang);
          this._quoteDepth += 1;
          break;
        case 'close-quote':
          this._counts = true;
          // the depth the quotes around it left, which a build apart has not
          this._quoteDepth = this._scopes.quoteDepth(this._quoteDepth);
          // a close with nothing open writes nothing and closes nothing
          if (this._quoteDepth > 0) {
            this._quoteDepth -= 1;
            text += quoteAt(style.quotes, this._quoteDepth, 1, quoteLang);
          }
          break;
        case 'no-open-quote':
          this._counts = true;
          // the depth the quotes around it left, which a build apart has not
          this._quoteDepth = this._scopes.quoteDepth(this._quoteDepth);
          this._quoteDepth += 1;
          break;
        case 'no-close-quote':
          this._counts = true;
          // the depth the quotes around it left, which a build apart has not
          this._quoteDepth = this._scopes.quoteDepth(this._quoteDepth);
          if (this._quoteDepth > 0) this._quoteDepth -= 1;
          break;
      }
    }
    if (text) pieces.push(text);
    return pieces;
  }

  /**
   * An image generated content names: an inline replaced box in the
   * pseudo-element, of the style it inherits and no other (CSS 2.1 12.2),
   * the image's size once the host has it and none before. An image that
   * never arrives takes no room, as no image does.
   */
  private _contentImage(
    url: string,
    into: Box,
    style: ComputedStyle,
    owner: Element,
    /** Its size where it is a list marker's, which has one whatever the
     *  image says (`_markerImageSize`). */
    marker?: { width: number; height: number },
    /** Its pixel density, where an `image-set()` chose it: a `2x` image is
     *  half its pixels across. */
    density = 1,
  ): Box {
    const box = new Box('replaced', null, {
      ...inherit(style, this._options.cascade.initial),
      display: 'inline',
    });
    box.replaced = 'image';
    into.append(box);
    CONTENT_IMAGES.set(box, url);
    const size = this._options.urlSize?.(url, style) ?? null;
    this._contentImages.push({ url, element: owner, sized: !!size, box });
    if (marker) {
      const { width, height } = marker;
      const ratio = width > 0 && height > 0 ? width / height : 0;
      box.intrinsic = { width, height, missing: 0, ratio };
    } else if (size) {
      setIntrinsics(
        box,
        atDensity(size, density),
        (this._options.scale ?? 1) * style.effectiveZoom,
      );
    } else box.intrinsic = { width: 0, height: 0, missing: 0, ratio: 0 };
    this._ws = this._after('atomic', this._ws);
    this._lettered = false;
    this._abandonLetter();
    return box;
  }

  /**
   * A gradient in a pseudo-element's `content`: an inline image with no size
   * of its own, so as large as the box it is in, where that has a height to
   * take, and of none where it has not, as Chromium has it (CSS Images 3,
   * 4.3: the default object size).
   */
  private _contentGradient(
    gradient: GradientImage,
    into: Box,
    style: ComputedStyle,
  ): void {
    const box = new Box('replaced', null, {
      ...inherit(style, this._options.cascade.initial),
      display: 'inline',
      width: { pct: 100 },
      height: { pct: 100 },
    });
    box.replaced = 'image';
    into.append(box);
    CONTENT_GRADIENTS.set(box, gradient);
    box.intrinsic = { width: 0, height: 0, missing: 0, ratio: 0 };
    this._ws = this._after('atomic', this._ws);
    this._lettered = false;
    this._abandonLetter();
  }

  /**
   * A list marker image's size, in device pixels: its own where it has one,
   * and where it lacks some — an SVG with only a `viewBox`, or with no size
   * and no ratio — CSS Images' default sizing in a square half its face's
   * ascent across. CSS Lists 3 (3.3) makes the square 1em, which both
   * engines find too large (w3c/csswg-drafts#4207): Blink's is half the
   * ascent, rounded to a whole pixel first
   * (`LayoutListMarkerImage::DefaultSize`), Gecko's 0.4em, and this is
   * Blink's. A `viewBox` alone came to 0 by 0 and drew no marker at all,
   * and inside the item to the 300 by 150 a generated image defaults to.
   */
  private _markerImageSize(
    size: IntrinsicSize,
    style: ComputedStyle,
  ): [number, number] {
    let side = 0;
    // CoreText reads a size of 0 as its default twelve points
    if ((size.width === null || size.height === null) && style.fontSize > 0) {
      const ascent = this._options.faceAscent?.(style) ?? style.fontSize * 0.8;
      side = Math.round(ascent) / 2;
    }
    return concreteSize(size, side, side, this._options.scale ?? 1);
  }

  /** A text node, whitespace-processed per the inherited `white-space`. */
  private _textNode(
    data: string,
    into: Box,
    style: ComputedStyle,
    owner: Element | null,
  ): void {
    const ws = style.whiteSpace;
    // text set at no size draws nothing and takes no room, so it needs no
    // box — and it is no part of the white space around it either — but
    // for what it keeps that moves what follows it whatever its size: a
    // forced break, and a tab, whose stops are the block's (CSS Text 3,
    // 4.1.2). A `<pre>` at `font-size: 0` with its text in spans set at a
    // size of their own is one line a span, which dropped, ran on as one.
    if (!(style.fontSize > 0)) {
      const kept =
        ws === 'pre' || ws === 'pre-wrap'
          ? data.replace(/[^\n\t]+/g, '')
          : ws === 'pre-line'
            ? data.replace(/[^\n]+/g, '')
            : '';
      if (!kept) {
        // What is left is still text, where it is more than white space
        // that collapses: the line it is on is no phantom one, as tall as
        // its strut, and its block has a line and a baseline (CSS 2.1
        // 9.4.2). A character of no width stands for it, which an engine
        // that reads a size of 0 as some size is handed at next to none
        // (`sizedFor` in layout/cache.ts)
        if (!/[^ \t\n\r\f]/.test(data)) return;
        this._ws = 'content';
        this._textBox(NO_SIZE_TEXT, into, style, owner);
        return;
      }
      this._ws = kept.endsWith('\n') ? 'start' : 'content';
      this._textBox(kept, into, style, owner);
      return;
    }
    if (this._lead) {
      data = this._trimLead(data, this._lead, ws === 'pre-line');
      if (!data) return;
    }
    // a word does not run on over the start of a line
    if (this._ws === 'start') this._lettered = false;
    const wsIn = this._ws;
    let text: string;
    if (ws === 'pre' || ws === 'pre-wrap') {
      text = data;
      if (!text) return;
      // preserved spaces do not collapse with the ones after them
      this._ws = endsIn(text);
    } else {
      text =
        ws === 'pre-line'
          ? data.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n')
          : COLLAPSIBLE.test(data)
            ? collapseWhiteSpace(data, owner)
            : data;
      // A space at the start of a line goes, and so does one after another
      // space, across element boundaries (CSS 2.1 16.6.1): `<p>\n  Hi` has
      // no space before the H, and `Hi <b> there</b>` has one between.
      // One after a space in text that does not wrap is gone as well, but a
      // line may still break where it was, as its own white space says
      // (CSS Text 3, 4.1.1 and 5.1), which is after the space there is
      // (`BREAKS_AT_END`). A `nowrap` span's `12345 ` and a space after it
      // broke nowhere (WPT's white-space-wrap-after-nowrap)
      // And a segment break goes after a zero width space, whatever inline
      // boxes start and end between the two (4.1.3): that one ends the text
      // of another node here, where `collapseWhiteSpace` has only this one's
      if (
        text.charCodeAt(0) === 32 &&
        this._ws !== 'content' &&
        (this._ws !== 'zero' || STARTS_IN_BREAK.test(data))
      ) {
        text = text.slice(1);
        if (this._ws === 'space' && ws !== 'nowrap') this._breakAtSpace();
      }
      if (!text) return;
      this._ws =
        text.charCodeAt(text.length - 1) === 32 ? 'space' : endsIn(text);
    }
    // after the white space collapses and before the case changes, so an
    // expanded separator neither collapses nor is left out of `full-width`
    // (CSS Text 4, 2.3)
    if (style.wordSpaceTransform !== 'none') {
      text = expandSeparators(
        text,
        expandedSeparator(style.wordSpaceTransform)!,
      );
    }
    text = transformText(
      text,
      style.textTransform,
      this._lettered,
      style.textTransform === 'none'
        ? ''
        : owner
          ? languageOf(owner)
          : languageIn(into),
    );
    this._lettered = letteredAfter(text, this._lettered);
    const search = this._firstLetter;
    const letter = search
      ? firstLetterIn(text, () =>
          owner ? languageOf(owner) : languageIn(into),
        )
      : null;
    // a break before it puts it on the second line (WPT's css-pseudo/
    // first-letter-with-preceding-new-line)
    const before = search && (letter ? text.slice(0, letter[0]) : text);
    if (search && before!.includes('\n')) {
      this._firstLetter = null;
      giveBack(search);
      this._textBox(text, into, style, owner);
      return;
    }
    if (!search || !letter) {
      const punctuation = search ? PUNCTUATION_ONLY.exec(text) : null;
      if (!search || !punctuation) {
        this._textBox(text, into, style, owner);
        return;
      }
      // punctuation the letter comes after, in a text of its own —
      // `<q>`'s open quote — takes the letter's style, and gives it back
      // if no letter follows on the line
      const start = punctuation[1].length;
      if (start > 0) this._textBox(text.slice(0, start), into, style, owner);
      search.punctuation.push(
        this._letterBox(search, text.slice(start), into, style, owner),
      );
      return;
    }
    // punctuation of a text of its own before it — `<q>`'s open quote, a
    // `<span>"</span>` — is the first letter on its own, and the letter in
    // another text keeps its style, as all three engines draw it
    // (css-pseudo/first-letter-with-quote.html, first-letter-with-span.html)
    this._firstLetter = null;
    if (search.punctuation.length) {
      this._textBox(text, into, style, owner);
      return;
    }
    // The first letter, with the punctuation around it, in a box of its
    // own inside the box it was found in, and so inheriting from that
    // (CSS 2.1 5.12.2): `<p><b>T</b>his` has a bold first letter.
    const [start, end] = letter;
    if (start > 0) this._textBox(text.slice(0, start), into, style, owner);
    const floated = this._letterBox(
      search,
      text.slice(start, end),
      into,
      style,
      owner,
    ).box.isFloat;
    let rest = text.slice(end);
    // a floated letter is no part of the line, so the white space after it
    // is at the line's start as the white space before it was: it goes, and
    // the text it ends is no content (WPT's
    // css-pseudo/first-letter-and-whitespace)
    if (
      floated &&
      start === 0 &&
      wsIn !== 'content' &&
      wsIn !== 'zero' &&
      ws !== 'pre' &&
      ws !== 'pre-wrap'
    ) {
      if (rest.charCodeAt(0) === 32) rest = rest.slice(1);
      if (!rest) this._ws = wsIn;
    }
    if (rest) this._textBox(rest, into, style, owner);
  }

  /** A box of the first letter's style around `text`, in `into`. */
  private _letterBox(
    search: LetterSearch,
    text: string,
    into: Box,
    style: ComputedStyle,
    owner: Element | null,
  ): { box: Box; text: Box; style: ComputedStyle } {
    const cascade = this._options.cascade;
    let letterStyle = cascade.firstLetterStyle(search.rules, style);
    // an initial letter is in no line's text, whose runs take what the
    // block's `::first-line` hands down
    const first = this._firstLine ? FIRST_LINE.get(into) : undefined;
    if (first && initialLetterOf(letterStyle)) {
      letterStyle = cascade.firstLetterStyle(search.rules, first);
    }
    const box = new Box(boxKindFor(letterStyle.display), null, letterStyle);
    box.pseudo = 'first-letter';
    if (owner) {
      GENERATED_FROM.set(box, owner);
      if (namesImages(letterStyle)) this._backgrounds.push(box);
    }
    if (letterStyle.float !== 'none') {
      box.isFloat = true;
      if (into.kind === 'inline') this._nestedOutOfLine = true;
    }
    into.append(box);
    if (letterStyle.textTransform !== style.textTransform) {
      text = transformText(
        text,
        letterStyle.textTransform,
        false,
        languageIn(box),
      );
    }
    return { box, text: this._textBox(text, box, letterStyle, owner), style };
  }

  /**
   * Where the search for a first letter stands after a box. A box that was
   * no part of the line — a float, a positioned box — leaves it where it
   * was, and one that was something other than a letter on it ends it. A
   * block that looked for a letter of its own and found its first line
   * ended its parent's too. Any block in the flow ends the search, one with
   * no line in it as much as one with: the first formatted line is in the
   * first block in the flow or nowhere (CSS Pseudo 4, 2.4), so text after
   * an empty `<div>` is on no first formatted line, as all three engines
   * have it (css-pseudo/first-letter-require-first-formatted-line.html).
   */
  private _letterAfter(
    flow: 'inline' | 'atomic' | 'block' | 'out',
    skipped: boolean,
    outer: LetterSearch | null,
    own: LetterSearch | null,
  ): void {
    const lined = own !== null && this._firstLetter !== own;
    if (own && !lined) this._abandonLetter();
    if (skipped || own) this._firstLetter = skipped || !lined ? outer : null;
    if (lined && !skipped && outer) giveBack(outer);
    if (flow === 'atomic') this._abandonLetter();
    else if (flow === 'block') this._abandonLetter();
  }

  /** The first line ended, or began with something other than a letter:
   *  there is no first letter, and punctuation that took its style gives
   *  it back. */
  private _abandonLetter(): void {
    const search = this._firstLetter;
    this._firstLetter = null;
    if (search) giveBack(search);
  }

  private _textBox(
    text: string,
    into: Box,
    style: ComputedStyle,
    owner: Element | null,
  ): Box {
    // The owning element rides on the text box, and from there onto the
    // `TextRun`: hit testing inside a paragraph has no rectangle to test —
    // an inline box is the runs on its lines — so the run is what has to
    // know whose text it is.
    const box = new Box('text', owner, style);
    box.text = text;
    into.append(box);
    this._push(text, box);
    return box;
  }

  /**
   * A line ends here — a block's inline content is over, or a `<br>` or a
   * block interrupts it — and a collapsible space it ends on goes (CSS 2.1
   * 16.6.1). Content standing on a space means that space was the last
   * thing pushed, so taking it back is a character off the last chunk; a
   * text box it empties goes with it.
   */
  private _endLine(): void {
    if (this._ws === 'held') this._ws = 'start';
    if (this._ws !== 'space') return;
    this._ws = 'start';
    const box = this._textBoxes[this._textBoxes.length - 1];
    if (!box || box.textEnd !== this._length || !box.text.endsWith(' ')) {
      return;
    }
    // a space combined upright is in its cell, which the line does not end
    // in (CSS Writing Modes 4, 9.1.1; WPT's tcy-white-space-processing-003)
    if (combinesUpright(box.style)) return;
    this._takeBack(box, 1);
  }

  /** The last `count` characters of the last text go, and the box with them
   *  where it has no others. */
  private _takeBack(box: Box, count: number): void {
    BREAKS_AT_END.delete(box);
    box.text = box.text.slice(0, -count);
    box.textEnd -= count;
    this._length -= count;
    const ranges = this._unselectable;
    const n = ranges.length;
    if (n && ranges[n - 1] > this._length) {
      ranges[n - 1] = this._length;
      if (ranges[n - 2] >= this._length) ranges.length = n - 2;
    }
    // and a chunk it empties goes as well: a float's lone space leaves the
    // space before the float on the line, and the next line's end takes
    // that one back from the chunk under it, or every place after it in
    // the text is one out
    const last = this._chunks.length - 1;
    const chunk = this._chunks[last].slice(0, -count);
    if (chunk) this._chunks[last] = chunk;
    else this._chunks.pop();
    if (!box.text) {
      this._textBoxes.pop();
      const siblings = box.parent?.children;
      const at = siblings ? siblings.lastIndexOf(box) : -1;
      if (at >= 0) siblings!.splice(at, 1);
    }
  }

  /** Where the inline content stands after a box (`after`), whose place on
   *  a line, or whose lines, end the white space before it. */
  private _after(
    flow: 'inline' | 'atomic' | 'block' | 'out',
    before: Collapse,
    pushed = false,
  ): Collapse {
    if (flow === 'atomic' || flow === 'block') {
      this._solid = this._length;
      this._lead = null;
    }
    return after(flow, this._ws, before, pushed);
  }

  /**
   * `white-space-trim` (CSS Text 4, 4.4) as a box opens, null where there is
   * nothing to do as it closes. `discard-before` takes the collapsible space
   * just before it, through any inline box that starts or ends between the
   * two. It and `discard-after` are an inline box's and an inline block's,
   * and `discard-inner` an inline box's and a block container's.
   */
  private _openTrim(
    style: ComputedStyle,
    flow: 'inline' | 'atomic' | 'block' | 'out',
    box: Box,
  ): Trim | null {
    const outer = this._lead;
    const value =
      box.kind === 'inline' || box.kind === 'block'
        ? style.passive['white-space-trim']
        : undefined;
    // what starts in a box of its own is no start of the one around it
    if (flow !== 'inline') this._lead = null;
    if (value === undefined) {
      return outer && flow === 'out'
        ? { after: false, inner: null, outer }
        : null;
    }
    const inline = flow === 'inline';
    const beside = inline || flow === 'atomic';
    if (beside && value.includes('discard-before')) this._endLine();
    const inner = value.includes('discard-inner')
      ? { block: !inline, at: this._length }
      : null;
    if (inner) this._lead = inner;
    return { after: beside && value.includes('discard-after'), inner, outer };
  }

  /** The white space a box ends in, discarded before its last line ends. */
  private _trimInner(trim: Trim): void {
    const { inner } = trim;
    if (!inner) return;
    const from = Math.max(inner.at, this._solid);
    let run = '';
    for (let i = this._textBoxes.length - 1; i >= 0; i -= 1) {
      const box = this._textBoxes[i];
      if (box.textEnd !== this._length - run.length || box.textStart < from) {
        break;
      }
      const end = TRAILING.exec(box.text)?.[0] ?? '';
      run = end + run;
      if (end.length < box.text.length) break;
    }
    let count = run.length;
    if (inner.block) {
      const at = run.search(/[\n\r]/);
      count = at < 0 ? 0 : count - at;
    }
    if (!count) return;
    while (count > 0) {
      const box = this._textBoxes[this._textBoxes.length - 1];
      const own = Math.min(count, box.text.length);
      this._takeBack(box, own);
      count -= own;
    }
    for (let i = this._textNodes.length - 1; i >= 0; i -= 1) {
      const node = this._textNodes[i];
      if (node.end <= this._length) break;
      if (node.start >= this._length) this._textNodes.pop();
      else this._textNodes[i] = { ...node, end: this._length };
    }
    // what follows is after content, and no space
    if (this._length > inner.at) this._ws = 'content';
  }

  /** A box whose white space is trimmed has closed. */
  private _closeTrim(
    trim: Trim,
    flow: 'inline' | 'atomic' | 'block' | 'out',
  ): void {
    // one that held nothing leaves the start around it where it was
    if (flow === 'out' || (this._lead && this._lead === trim.inner)) {
      this._lead = trim.outer;
    }
    // the white space after it goes, as at the start of a line
    if (trim.after && this._ws !== 'space') this._ws = 'start';
  }

  /** A text at the start of a box whose inner white space is discarded, less
   *  what is. */
  private _trimLead(data: string, lead: Lead, breaks: boolean): string {
    const white = LEADING.exec(data)?.[0] ?? '';
    if (white.length < data.length) this._lead = null;
    if (!lead.block) return data.slice(white.length);
    const last = Math.max(white.lastIndexOf('\n'), white.lastIndexOf('\r'));
    if (last < 0) return data;
    // what was kept in case no segment break came goes as well
    while (this._length > lead.at) {
      const box = this._textBoxes[this._textBoxes.length - 1];
      if (!box || box.textEnd !== this._length) break;
      this._takeBack(box, box.text.length);
    }
    this._ws = 'start';
    const rest = data.slice(last + 1);
    return breaks ? rest.replace(/^[ \t]+/, '') : rest;
  }

  /** A line may break after the space the content ends in, where that is a
   *  `nowrap` text's (`BREAKS_AT_END`). */
  private _breakAtSpace(): void {
    const box = this._textBoxes[this._textBoxes.length - 1];
    if (
      box &&
      box.textEnd === this._length &&
      box.style.whiteSpace === 'nowrap' &&
      // `full-width` has made one an ideographic space
      /[ \u3000]$/.test(box.text)
    ) {
      BREAKS_AT_END.add(box);
    }
  }

  /** Note a text node's slice of the document text, where it came to any. */
  private _textSource(node: Text, start: number): void {
    if (this._length > start) {
      this._textNodes.push({ node, start, end: this._length });
    }
  }

  /** Give a box its slice of the document text index. */
  private _push(text: string, box: Box): void {
    box.textStart = this._length;
    this._chunks.push(text);
    this._length += text.length;
    box.textEnd = this._length;
    if (selectsNone(box.style) && text) {
      const ranges = this._unselectable;
      if (ranges[ranges.length - 1] === box.textStart) {
        ranges[ranges.length - 1] = box.textEnd;
      } else ranges.push(box.textStart, box.textEnd);
    }
    if (box.kind !== 'text') {
      this._solid = this._length;
      this._lead = null;
    } else {
      this._textBoxes.push(box);
      if (box.style !== this._lastTextStyle) {
        this._lastTextStyle = box.style;
        this._textStyles.add(box.style);
      }
    }
  }
}

/**
 * The CSS counters in scope as the builder walks the document (CSS Lists 3,
 * 4.4.1). Every element and pseudo-element opens a level, which closes after
 * what it holds. An element inherits its counters from the sibling before
 * it, and from its parent where there is none, so a `counter-reset` makes an
 * instance that reaches the element's descendants and its later siblings,
 * nested in the parent's where that has one: it belongs to the level the
 * element is on, its parent's, and goes when that closes, and a later
 * sibling's reset takes its place. A list's own `list-item` is the one
 * counter taken from the parent first, as every browser takes it: a list in
 * a list item counts its own items, and the item after it goes on from the
 * one before. `counter()` reads the innermost instance and `counters()` all
 * of them, outermost first. A counter used where none is in scope is reset
 * to 0 there, as though the element had asked.
 */
class CounterScopes {
  /** Per name, its instances, outermost first: the level each goes with,
   *  whether it is the own one of the element that level is, and whether it
   *  counts down. */
  private _instances = new Map<string, CounterInstance[]>();
  /** The names each open level made an instance of, so closing it drops
   *  exactly those: null for a level that made none, which is nearly every
   *  one, so that opening an element allocates nothing. */
  private _made: (string[] | null)[] = [null];
  /** The levels of the open elements with style containment, innermost
   *  last: below one, a counter made further out is not counted on. */
  private _contained: number[] = [];
  /** The levels of the open `display: contents` elements. */
  private _boxless: number[] = [];
  /** The levels of the open `<slot>`s among them, which a reset in one
   *  reaches past (`reset`). */
  private _slots: number[] = [];
  /**
   * A subtree's build, apart from the document around it (`runSubtree`,
   * `runTail`), knows none of the counters in scope where it starts. So it
   * notes where what it does would have met one of them in a build of the
   * whole document: a read of a counter none of its own elements made, or
   * of one whose reach a counter outside could have changed
   * (`CounterInstance.uncertain`) from past the element that made it,
   * which it answers from `reads` — what the run it replaces read, at the
   * same place in the order — where it can, and otherwise cannot be built
   * apart for (`escapedRead`); and a change to one of those
   * (`escapedWrite`), which it can where nothing after it reads a counter
   * (`buildSubtrees`). Null in a build of the whole.
   */
  private _detached: {
    escapedRead: boolean;
    escapedWrite: boolean;
    reads: readonly CounterRead[] | null;
    read: number;
    touched: ReadonlySet<string> | null;
    outside: Set<string>;
  } | null = null;
  /** What was read since a box last took it (`takeReads`). */
  private _unplaced: CounterRead[] | null = null;
  /** Each open level's id, for an instance to say whether the element that
   *  made it is still open (`CounterInstance.owner`). */
  private _ids: number[] = [0];
  private _nextId = 1;

  /** Count apart from the document around (`_detached`), reading from
   *  `reads` what is outside it but for the names in `touched`, which what
   *  was built before this counted otherwise: none where nothing says what
   *  the run this replaces read is what this one would. */
  detach(
    reads: readonly CounterRead[] | null,
    touched: ReadonlySet<string> | null,
  ): void {
    this._detached = {
      escapedRead: false,
      escapedWrite: false,
      reads,
      read: 0,
      touched,
      outside: new Set(),
    };
  }

  get escapedRead(): boolean {
    return this._detached?.escapedRead ?? false;
  }

  get escapedWrite(): boolean {
    return this._detached?.escapedWrite ?? false;
  }

  /** What a build apart read that it could not work out, by name, or
   *  `EVERYWHERE`. What it made stands only where it counts as the run it
   *  replaces did: the same changes in the same order, nested alike
   *  (`countedBy`), start and end with what is outside where that run's did,
   *  so each read in it comes to what that run's did, and each thing after
   *  it counts from where it did. */
  get outside(): ReadonlySet<string> {
    return this._detached?.outside ?? NOTHING_OUTSIDE;
  }

  /** What was read since this was last called, for the box it was for. */
  takeReads(): CounterRead[] | null {
    const reads = this._unplaced;
    this._unplaced = null;
    return reads;
  }

  /** A read of `name`, which `known` says this build can answer: in a build
   *  apart, the one at this place in the run it replaces otherwise. `every`
   *  says it reads all there is around, which no element makes. */
  private _answer<T extends number | number[]>(
    name: string,
    value: T,
    known: boolean,
    every = false,
  ): T {
    const detached = this._detached;
    if (detached) {
      const was = detached.reads?.[detached.read];
      detached.read += 1;
      if (!known) {
        detached.outside.add(every ? EVERYWHERE : name);
        // of the same kind, a `counters()` being no `counter()`: another
        // name is another run (`countedBy`)
        if (
          was &&
          Array.isArray(was.value) === Array.isArray(value) &&
          !detached.touched?.has(name)
        ) {
          value = was.value as T;
        } else detached.escapedRead = true;
      }
    }
    (this._unplaced ??= []).push({ name, value });
    return value;
  }

  /** An element's or a pseudo-element's level; `boxless` where it makes no
   *  box, which a counter used with none in scope is not made in. */
  open(boxless = false, slot = false): void {
    if (boxless) this._boxless.push(this._made.length);
    if (boxless && slot) this._slots.push(this._made.length);
    this._made.push(null);
    if (this._detached) this._ids.push(this._nextId++);
  }

  close(): void {
    const level = this._made.length - 1;
    if (this._detached) this._ids.pop();
    const made = this._made.pop();
    if (made) {
      for (const name of made) {
        const stack = this._instances.get(name);
        if (stack && stack[stack.length - 1]?.level === level) stack.pop();
      }
    }
    const contained = this._contained;
    if (contained[contained.length - 1] === level) contained.pop();
    const boxless = this._boxless;
    if (boxless[boxless.length - 1] === level) boxless.pop();
    const slots = this._slots;
    if (slots[slots.length - 1] === level) slots.pop();
  }

  /** The element whose level is open has style containment. */
  contain(): void {
    this._contained.push(this._made.length - 1);
  }

  /** Whether the parent of the element whose level is open has a counter
   *  of this name: its own, or one from further out — not one a sibling
   *  before the element made. */
  private _parentHas(name: string): boolean {
    const stack = this._instances.get(name);
    if (!stack?.length) return false;
    const parent = this._made.length - 2;
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      const instance = stack[i];
      if (instance.level < parent) return true;
      if (instance.level === parent && instance.own) return true;
    }
    return false;
  }

  /** Whether a reset of `name` here reaches the element's later siblings,
   *  or its descendants alone. */
  reachesSiblings(name: string): boolean {
    if (name !== 'list-item') return true;
    // a list with style containment holds its own numbers, whatever is
    // around it
    if (this._containedHere()) return false;
    return this._made.length < 2 || !this._parentHas(name);
  }

  /** Whether the element whose level is open has style containment. */
  private _containedHere(): boolean {
    const contained = this._contained;
    return contained[contained.length - 1] === this._made.length - 1;
  }

  reset(
    name: string,
    value: number,
    reversed: boolean,
    /** Whether it is used here with none in scope, and no element asked:
     *  made beside what is around it, then, through every `display:
     *  contents` element, as every browser has it. */
    implied = false,
  ): void {
    const own = !this.reachesSiblings(name);
    let level = own ? this._made.length - 1 : this._made.length - 2;
    if (implied && !own) {
      while (level > 0 && this._boxless.includes(level)) level -= 1;
    }
    // a reset in a `<slot>` reaches what follows the slot, as Blink's
    // counters go by the boxes and a slot makes none (WPT's css-lists/
    // counter-slot-order-scoping)
    if (!own) while (level > 0 && this._slots.includes(level)) level -= 1;
    let stack = this._instances.get(name);
    if (!stack) {
      stack = [];
      this._instances.set(name, stack);
    }
    const top = stack[stack.length - 1];
    if (top?.level === level && top.own === own) {
      top.value = value;
      top.reversed = reversed;
      if (this._detached) this._own(top, name, own);
      return;
    }
    const instance: CounterInstance = { level, own, value, reversed };
    if (this._detached) this._own(instance, name, own);
    stack.push(instance);
    (this._made[level] ??= []).push(name);
  }

  /** An instance a reset here makes, or takes over, in a build apart: the
   *  element that made it, and whether a counter outside could have made it
   *  reach this element's descendants alone, where it reaches its later
   *  siblings here (`CounterInstance.uncertain`): a list's own. */
  private _own(instance: CounterInstance, name: string, own: boolean): void {
    const at = this._made.length - 1;
    instance.ownerLevel = at;
    instance.owner = this._ids[at];
    instance.uncertain = !own && name === 'list-item';
    instance.outer = false;
  }

  /** The innermost instance, made here at 0 where there is none. In a build
   *  apart, one made so stands for one outside (`CounterInstance.outer`). */
  private _innermost(name: string): CounterInstance {
    let stack = this._instances.get(name);
    if (!stack?.length) {
      this.reset(name, 0, false, true);
      stack = this._instances.get(name)!;
      if (this._detached) stack[stack.length - 1].outer = true;
    }
    return stack[stack.length - 1];
  }

  /** Whether a build apart answers for `instance` as a build of the whole
   *  document would: one its own elements made, and reached from inside
   *  the element that made it or past one whose reach is certain. */
  private _answers(instance: CounterInstance): boolean {
    if (instance.outer) return false;
    if (!instance.uncertain) return true;
    const at = instance.ownerLevel!;
    return at < this._ids.length && this._ids[at] === instance.owner;
  }

  increment(name: string, by: number): void {
    const instance = this._counted(name);
    const value = instance.value + by;
    // one that would take it past 32 bits leaves it where it was, as in
    // every browser, where CSS Lists 3 (4.2) has it stop at the end of them
    if (value === (value | 0)) instance.value = value;
  }

  set(name: string, value: number): void {
    this._counted(name).value = value;
  }

  /** The instance an increment or a set counts on: the innermost, unless
   *  it was made outside an element with style containment that this is
   *  inside, where a new one is made instead, as though this reset it for
   *  itself and its later siblings — which one outside the element's parent
   *  then does not see (CSS Containment 2, 3.4). */
  private _counted(name: string): CounterInstance {
    const instance = this._innermost(name);
    const detached = this._detached;
    if (detached && !this._answers(instance)) detached.escapedWrite = true;
    if (!this._containedFrom(instance, name)) return instance;
    const parent = this._made.length - 2;
    const fresh = { level: parent, own: false, value: 0, reversed: false };
    this._instances.get(name)!.push(fresh);
    (this._made[parent] ??= []).push(name);
    return fresh;
  }

  /** Whether an instance was made outside an element with style containment
   *  that this is inside, which counts none of it. */
  private _containedFrom(instance: CounterInstance, name: string): boolean {
    // the containment around it: an element's own is around what it holds
    // and not what it counts, and it may be in another's (WPT's
    // counter-scoping-004, items with containment in one)
    const contained = this._contained;
    let at = contained.length - 1;
    while (at >= 0 && contained[at] >= this._made.length - 1) at -= 1;
    if (at < 0) return false;
    const bound = contained[at];
    if (instance.level > bound) return false;
    // what the contained element reset itself is no more in its subtree than
    // what is around it, whether that reaches its siblings or not — but a
    // list's, whose items Chrome and WebKit number from its `start`
    return !(
      instance.level === bound &&
      (!instance.own || name === 'list-item')
    );
  }

  /** Whether the instance an increment counts on (`_counted`) counts down: a
   *  list item takes one from it rather than adding one. One made for it
   *  inside an element with style containment counts up. */
  reversed(name: string): boolean {
    const instance = this._innermost(name);
    // the way a list item counts, which is its write's
    if (this._detached && !this._answers(instance)) {
      this._detached.escapedWrite = true;
    }
    return instance.reversed && !this._containedFrom(instance, name);
  }

  value(name: string): number {
    const instance = this._innermost(name);
    return this._answer(
      name,
      instance.value,
      !this._detached || this._answers(instance),
    );
  }

  values(name: string): number[] {
    this._innermost(name);
    // every instance, outermost first: the outer ones are the document's
    return this._answer(
      name,
      this._instances.get(name)!.map((instance) => instance.value),
      !this._detached,
      true,
    );
  }

  /** The depth of the quotes open, which is `depth` but for a build apart,
   *  which has seen only its own. */
  quoteDepth(depth: number): number {
    return this._answer(QUOTE_DEPTH, depth, !this._detached);
  }
}

interface CounterInstance {
  level: number;
  own: boolean;
  value: number;
  reversed: boolean;
  /** In a build apart (`CounterScopes._detached`): the level and the id of
   *  the element whose reset made it; whether a counter of the name outside
   *  could have made that reset reach the element's descendants alone,
   *  where here it reaches its later siblings too; and whether it stands
   *  for one outside, made where a counter was used with none in scope. */
  ownerLevel?: number;
  owner?: number;
  uncertain?: boolean;
  outer?: boolean;
}

/** What a build of the whole document reads from outside it. */
const NOTHING_OUTSIDE: ReadonlySet<string> = new Set();

/** Where the element whose counters change is: what the walk that counts
 *  a reversed counter's scope starts from (`BoxBuilder._countedStart`). */
interface CounterPlace {
  node: Element;
  style: ComputedStyle;
  key: number;
  /** The element's parent's style and share key, and whether it is a flex
   *  container: what its later siblings' styles are computed from. Null
   *  for the root. */
  parent: { style: ComputedStyle; key: number; inFlex: boolean } | null;
}

/**
 * What the document gives its viewport (`propagateOverflow`): the root
 * element's `overflow`, or the first `<body>`'s where the root's went
 * nowhere — whichever of them the markup has, and else the `<html>` and the
 * `<body>` the cascade implies, whose styles the root box took (`implied`).
 * Only one of them ever gives anything.
 */
function viewportOverflowOf(
  root: Element,
  implied: (ComputedStyle | null)[],
  styles: Map<Element, { style: ComputedStyle }>,
): ViewportOverflow {
  for (const style of implied) {
    const given = overflowGivenToViewport(style);
    if (given) return given;
  }
  for (const child of childrenOf(root)) {
    if (!isElement(child)) continue;
    const tag = tagOf(child);
    if (tag !== 'html' && tag !== 'body' && !isRootElement(child)) continue;
    const given = overflowGivenToViewport(styles.get(child)?.style);
    if (given) return given;
    if (tag !== 'html') continue;
    for (const inner of childrenOf(child)) {
      if (!isElement(inner) || tagOf(inner) !== 'body') continue;
      return overflowGivenToViewport(styles.get(inner)?.style) ?? VIEWPORT_AUTO;
    }
  }
  return VIEWPORT_AUTO;
}

/** Whether the parsed document has a `<body>`. htmlparser2 does not
 *  synthesise one — it parses what it was given — so a fragment has none,
 *  and the root box stands in for it. */
function hasHtml(root: Element | { children: unknown }): boolean {
  for (const child of childrenOf(root as Element)) {
    if (isElement(child) && tagOf(child) === 'html') return true;
  }
  return false;
}

/** Whether a root is a document's, with a doctype, and holds an element:
 *  its document element, whatever its name. A source with no doctype and
 *  no `<html>` is a fragment, which the root stands in a body for
 *  (`HtmlSource.setDocument`). */
function holdsDocumentElement(root: Element | { children: unknown }): boolean {
  let doctype = false;
  let element = false;
  for (const child of childrenOf(root as Element)) {
    if (isElement(child)) element = true;
    else if (
      child.type === 'directive' &&
      (child as { name?: string }).name?.[0] === '!'
    ) {
      doctype = true;
    }
  }
  return doctype && element;
}

function hasBody(root: Element | { children: unknown }): boolean {
  for (const child of childrenOf(root as Element)) {
    if (!isElement(child)) continue;
    const tag = tagOf(child);
    if (tag === 'body') return true;
    if (tag === 'html' && hasBody(child)) return true;
  }
  return false;
}

/** A canvas's bitmap dimension: a non-negative integer, as HTML parses
 *  one, or its default where the attribute is missing or no number. */
function canvasSize(el: Element, name: string, fallback: number): number {
  const raw = attr(el, name);
  const n = raw == null ? NaN : parseInt(raw.trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function numberAttr(el: Element, name: string): number | null {
  const raw = attr(el, name);
  if (!raw) return null;
  const n = parseFloat(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * `text` as `transform` makes it (CSS Text 3, 2.1): its case, tailored for
 * the language it is in where that is one with rules of its own
 * (`tailoredLanguage`), then its width and its kana.
 */
export function transformText(
  text: string,
  transform: ComputedStyle['textTransform'],
  lettered = false,
  /** The text's language, as `lang` gives it. */
  lang = '',
): string {
  if (transform === 'none') return text;
  const parts = transformParts(transform);
  const tailored = parts.kase && lang ? tailoredLanguage(lang) : null;
  let out = text;
  switch (parts.kase) {
    case 'uppercase':
      out = upperIn(out, tailored);
      break;
    case 'lowercase':
      out = lowerIn(out, tailored);
      break;
    case 'capitalize':
      out = capitalize(out, lettered, tailored);
      break;
    case 'math-auto':
      out = mathAuto(out);
      break;
  }
  if (parts.width) out = fullWidth(out);
  if (parts.kana) out = fullSizeKana(out);
  return out;
}

/** The language of what goes in `box`: its element's, or the nearest
 *  element's around an anonymous box. */
function languageIn(box: Box): string {
  for (let at: Box | null = box; at; at = at.parent) {
    if (at.el) return languageOf(at.el);
  }
  return '';
}

/**
 * `text` transformed as `transform` says, where it stands for text laid out
 * already — a first line's, whose `::first-line` transforms it (CSS 2.1
 * 5.12.1): a character at a time where the transform would change its
 * length, which moves every offset after it — `ß` is `SS` in capitals —
 * and that character kept as it is.
 */
export function transformInPlace(
  text: string,
  transform: ComputedStyle['textTransform'],
  lettered = false,
): string {
  const whole = transformText(text, transform, lettered);
  if (whole.length === text.length) return whole;
  let out = '';
  let state = lettered;
  for (const ch of text) {
    const one = transformText(ch, transform, state);
    out += one.length === ch.length ? one : ch;
    state = letteredAfter(ch, state);
  }
  return out;
}

/** A letter or a number: what a word's first typographic letter unit is
 *  (CSS Text 3, 2.1). */
const LETTER_UNIT = /[\p{L}\p{N}]/u;

/**
 * What does not end a word (UAX #29): a combining mark, and the
 * punctuation that joins letters into one — `x.y`, `don't`, `a:b`, and a
 * connector, `foo_bar`, which is `Foo_bar`. Any
 * other character that is not a letter or a number is between words: a
 * space, a no-break space, a hyphen, a bracket.
 */
const IN_WORD =
  /[\p{M}\p{Pc}'.:\u00b7\u0387\u05f4\u2018\u2019\u2024\u2027\ufe13\ufe52\ufe55\uff07\uff0e\uff1a]/u;

/**
 * `text-transform: capitalize` (CSS Text 3, 2.1): the first letter or
 * number of each word in upper case, and nothing else. Punctuation a word
 * starts with is not its first letter — `(p.p.)` is `(P.p.)` — and a word
 * the text continues, `lettered`, has had its own: `<b>fo</b>o` is `Foo`.
 */
function capitalize(
  text: string,
  lettered: boolean,
  /** The language its words are cased for (`tailoredLanguage`): Dutch's
   *  `ij` is one letter at a word's start, `IJsland`, and Turkish's and
   *  Azeri's `i` is `İ`. */
  lang: string | null = null,
): string {
  let out = '';
  let from = 0;
  let at = 0;
  for (const ch of text) {
    if (LETTER_UNIT.test(ch)) {
      if (!lettered) {
        let title = titleCase(ch);
        if ((lang === 'tr' || lang === 'az') && ch === 'i') title = '\u0130';
        if (
          lang === 'nl' &&
          (ch === 'i' || ch === 'I') &&
          (text[at + 1] === 'j' || text[at + 1] === 'J')
        ) {
          out += text.slice(from, at) + 'IJ';
          from = at + 2;
          lettered = true;
          at += ch.length;
          continue;
        }
        if (title !== ch) {
          out += text.slice(from, at) + title;
          from = at + ch.length;
        }
        lettered = true;
      }
    } else if (!IN_WORD.test(ch)) {
      lettered = false;
    }
    at += ch.length;
  }
  return from ? out + text.slice(from) : text;
}

/**
 * A letter in title case (Unicode's SpecialCasing), which is its upper case
 * but for a letter that is two: a digraph is capitalized as its first
 * letter alone — `ǆ` as `ǅ`, where upper case is `Ǆ` — and a Greek vowel
 * with a subscript iota keeps the iota subscript, where upper case writes
 * it out. A letter whose upper case is two letters, as `ß` is `SS`, is the
 * first of them: `Ss`.
 */
function titleCase(ch: string): string {
  const cp = ch.codePointAt(0)!;
  if (cp >= 0x1c4 && cp <= 0x1cc) {
    return String.fromCharCode(0x1c5 + 3 * Math.floor((cp - 0x1c4) / 3));
  }
  if (cp >= 0x1f1 && cp <= 0x1f3) return '\u01f2';
  if (cp >= 0x1f80 && cp <= 0x1faf) return String.fromCharCode(cp | 0x08);
  if (cp === 0x1fb3 || cp === 0x1fc3 || cp === 0x1ff3) {
    return String.fromCharCode(cp + 9);
  }
  if (cp === 0x1fbc || cp === 0x1fcc || cp === 0x1ffc) return ch;
  // Georgian's Mkhedruli is its own title case, where its upper case is
  // Mtavruli (Unicode 11, SpecialCasing)
  if ((cp >= 0x10d0 && cp <= 0x10fa) || (cp >= 0x10fd && cp <= 0x10ff)) {
    return ch;
  }
  const upper = ch.toUpperCase();
  if (upper.length <= ch.length) return upper;
  const first = String.fromCodePoint(upper.codePointAt(0)!);
  return first + upper.slice(first.length).toLowerCase();
}

/**
 * Whether a word is under way after `text`, as `capitalize` reads words: its
 * last letter, number or character between words decides, and a text of
 * nothing but joining punctuation leaves it as it was. Asked of every text,
 * from the end, where it is almost always decided by the last character.
 */
export function letteredAfter(text: string, lettered: boolean): boolean {
  for (let i = text.length - 1; i >= 0; i -= 1) {
    const c = text.charCodeAt(i);
    if (c < 0x80) {
      if (
        (c >= 0x61 && c <= 0x7a) ||
        (c >= 0x41 && c <= 0x5a) ||
        (c >= 0x30 && c <= 0x39)
      ) {
        return true;
      }
      if (c === 0x27 || c === 0x2e || c === 0x3a || c === 0x5f) continue;
      return false;
    }
    // a low surrogate is read with the high one before it
    const start =
      c >= 0xdc00 && c <= 0xdfff && i > 0 && isHighSurrogate(text, i - 1)
        ? i - 1
        : i;
    const ch = text.slice(start, i + 1);
    if (LETTER_UNIT.test(ch)) return true;
    if (!IN_WORD.test(ch)) return false;
    i = start;
  }
  return lettered;
}

function isHighSurrogate(text: string, i: number): boolean {
  const c = text.charCodeAt(i);
  return c >= 0xd800 && c <= 0xdbff;
}

/** Whether a word is under way after a box, as `after` says where white
 *  space stands: an inline box leaves it as its content did, an atomic
 *  inline and a block end it, and a float or a positioned box leaves the
 *  word around it as it was. */
function letteredAfterFlow(
  flow: 'inline' | 'atomic' | 'block' | 'out',
  inside: boolean,
  before: boolean,
): boolean {
  if (flow === 'inline') return inside;
  if (flow === 'out') return before;
  return false;
}

/** Where the inline content being built stands, for white space: at the
 *  start of a line, just after a space that may collapse, or after anything
 *  else. `held` is a space that still collapses the one after it, with a
 *  float's or a positioned box's text pushed after it: it is no longer the
 *  last chunk, so the line's end cannot take it back (`_endLine`). */
type Collapse = 'start' | 'space' | 'held' | 'content' | 'zero';

/** The start of a box whose inner white space is discarded: an inline box's
 *  all goes, and a block container's through the last segment break ahead
 *  of its content. `at` is where the box's text starts, and so where the
 *  white space kept in case no segment break follows it does. */
interface Lead {
  block: boolean;
  at: number;
}

/** What `white-space-trim` discards about a box (CSS Text 4, 4.4), from
 *  `_openTrim` to `_closeTrim`. */
interface Trim {
  after: boolean;
  /** `discard-inner`, or null for a box that has none. */
  inner: Lead | null;
  /** The start being trimmed around it. */
  outer: Lead | null;
}

/** White space `discard-inner` discards: spaces, tabs and segment breaks,
 *  and no other separator. */
const LEADING = /^[ \t\n\r\f]+/;
const TRAILING = /[ \t\n\r\f]+$/;

/** What the content ends in after a text that ends in no space: a line's
 *  start, a zero width space, or any other. */
function endsIn(text: string): Collapse {
  const last = text.charCodeAt(text.length - 1);
  return last === 10 ? 'start' : last === 0x200b ? 'zero' : 'content';
}

/** A text whose first white space holds a segment break. */
const STARTS_IN_BREAK = /^[ \t\f]*[\n\r]/;

/**
 * Where a text's first letter is (CSS Pseudo 4, 2.4): `[start, end]` in
 * code units, from the punctuation before it, white space between, to the
 * punctuation after it, with the collapsible white space the text starts
 * with before `start`; null where the text has no letter before something
 * that ends the search.
 *
 * The letter is a whole grapheme cluster, extended by Unicode 15.1's
 * conjuncts as `Intl.Segmenter` has it — क्ष is one letter, and so is क्र —
 * which no character class can say. Before it, any punctuation and the
 * typographic space between; after it, punctuation but for an open (`Ps`)
 * or a dash (`Pd`), with any typographic space between that is no word
 * separator, and none after the last
 * (css-pseudo/first-letter-trailing-punctuation.html).
 *
 * In Dutch, `ij` or `IJ` at the start is one letter (CSS Pseudo 4, 2.4:
 * "both letters should be considered within the ::first-letter"), by the
 * language the text is in (`language`, asked only where it matters), and
 * never `Ij`, as Firefox and Chrome have it.
 */
function firstLetterIn(
  text: string,
  language: () => string,
): [number, number] | null {
  LETTER_HEAD.lastIndex = 0;
  const head = LETTER_HEAD.exec(text)!;
  const at = head[0].length;
  if (!LETTER_START.test(text.slice(at, at + 2))) return null;
  let cluster = graphemeAt(text, at);
  const pair = cluster === 1 ? text.slice(at, at + 2) : '';
  if (
    (pair === 'ij' || pair === 'IJ') &&
    graphemeAt(text, at + 1) === 1 &&
    /^nl(?:-|$)/i.test(language())
  ) {
    cluster = 2;
  }
  LETTER_TAIL.lastIndex = at + cluster;
  const tail = LETTER_TAIL.exec(text);
  return [head[1].length, at + cluster + (tail ? tail[0].length : 0)];
}

/** The collapsible white space a text starts with, then the punctuation a
 *  letter after it takes, with any typographic space between: `Zs` but for
 *  U+3000. */
const LETTER_HEAD =
  /([ \t\n\r\f\u00a0]*)(?:\p{P}\p{M}*(?:(?!\u3000)\p{Zs})*)*/uy;

/** What a letter starts with: neither white space nor punctuation. A C0
 *  control CSS takes for no white space, U+000B, is a letter unit of its
 *  own, as `first-letter-c0.tentative` has it: `\s` is not CSS's. */
const LETTER_START = /^[^ \t\n\r\f\p{Zs}\p{P}]/u;

/** The punctuation after a letter that is its: not an open or a dash, with
 *  any typographic space before it that is neither U+3000 nor a word
 *  separator (CSS Text 4, 4.1: of `Zs`, U+0020 and U+00A0). */
const LETTER_TAIL =
  /(?:[\u1680\u2000-\u200a\u202f\u205f]*[\p{Pc}\p{Pe}\p{Pi}\p{Pf}\p{Po}]\p{M}*)+/uy;

let graphemes: Intl.Segmenter | null = null;

/** How long the grapheme cluster at `at` is, in code units. */
function graphemeAt(text: string, at: number): number {
  graphemes ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const first = graphemes
    .segment(text.slice(at, at + 32))
    [Symbol.iterator]()
    .next();
  return first.done ? 1 : first.value.segment.length;
}

/** A text that is punctuation and nothing else, but for the white space
 *  before it in the first group, and the typographic space between. */
const PUNCTUATION_ONLY =
  /^([ \t\n\r\f\u00a0]*)\p{P}(?:\p{P}|\p{M}|(?!\u3000)\p{Zs})*$/u;

/** A `::first-letter` looking for its letter. */
interface LetterSearch {
  rules: FirstLetterRules;
  /** Punctuation already in the letter's style, from texts that ended
   *  before the letter came. */
  punctuation: { box: Box; text: Box; style: ComputedStyle }[];
}

/** Put punctuation a search styled back in its own box and style: the
 *  letter it was waiting for is not on its line. */
function giveBack(search: LetterSearch): void {
  for (const { box, text, style } of search.punctuation) {
    const parent = box.parent;
    if (!parent) continue;
    const at = parent.children.indexOf(box);
    if (at < 0) continue;
    parent.children[at] = text;
    text.parent = parent;
    text.style = style;
  }
  search.punctuation.length = 0;
}

/** Whether a box of this display is a block container, which is what can
 *  have a first letter. */
/**
 * Whether a block at or around `from` looks for a first letter in what it
 * holds (`Builder._firstLetter`): one a `::first-letter` rule matches. Only
 * such a block hands the builder a search, and none is carried out past
 * what it holds, so what a subtree build makes below none is what a whole
 * build makes there. One rule of the kind anywhere in a webmail page's
 * sheets — the first letter of the account name in its header — made every
 * change to the page a build of all 12,894 of its elements.
 */
function lookedForLetter(
  from: Element | null,
  tree: BoxTree,
  cascade: Cascade,
): boolean {
  for (let at = from; at; at = flatParentOf(at)) {
    const style = tree.styles.get(at)?.style;
    if (style && hasFirstLetter(style.display) && cascade.firstLetterRules(at))
      return true;
  }
  return false;
}

function hasFirstLetter(display: ComputedStyle['display']): boolean {
  switch (display) {
    case 'block':
    case 'inline-block':
    case 'list-item':
    case 'table-cell':
    case 'table-caption':
      return true;
    default:
      return false;
  }
}

/**
 * Whether a box is out of the flow or a float, as its style and the box it
 * is in have it. `float` does not apply to a flex item or a grid item (CSS
 * Flexbox 1, 4; CSS Grid 2, 6.1), which Chrome lays out as an item like any
 * other and whose `float` it still computes as given.
 */
/** Each cue box a video holds (`_cues`), with the cue it shows and where
 *  its block position is a percentage of the video's, null where its lines
 *  snap and layout places it. */
/** A cue's ruby objects' boxes, which the fix-up pairs as an element's
 *  (`fixUpOwn`), though they are no element's. */
const CUE_RUBIES = new WeakSet<Box>();

/** The video a cue's boxes are drawn over, by each box whose ground names
 *  an image: they are no element's, nor any pseudo-element's, and the view
 *  asks for a box's images by the element it is drawn for
 *  (`_requestBackgrounds`). */
export const CUE_VIDEOS = new WeakMap<Box, Element>();

/** The box over a video the regions its cues are shown in are laid out in
 *  (`_cues`), positioned against it as its cue boxes are. */
export const CUE_REGIONS = new WeakSet<Box>();

/**
 * The box what a drawable canvas holds is laid out in (HTML in canvas), over
 * the canvas's content box and positioned against it as a cue's is. No
 * paint of the document draws it: it is wholly transparent, and clips, so
 * that it is no part of the page's ink, covers nothing and makes the page no
 * larger. A drawable in it is painted alone, by a capture of its box
 * (`paintCapture`), which asks nothing of what is around it.
 */
export const CANVAS_AREAS = new WeakSet<Box>();

export const CUE_BOXES = new WeakMap<
  Box,
  { cue: ShownCue; y: number | null }
>();

/**
 * Where a cue sits across the video and how wide it is, and where down it
 * where its lines do not snap, each a percentage of the video's (WebVTT
 * 7.2, steps 1 to 6, for a horizontal cue): its position, the computed one
 * where it is `auto`, and its size held to the most the position leaves
 * room for, placed by its position alignment.
 */
export function cuePlacement(cue: ShownCue): {
  x: number;
  size: number;
  y: number | null;
} {
  const position =
    cue.position ??
    (cue.align === 'left' ? 0 : cue.align === 'right' ? 100 : 50);
  // its computed position alignment, the base direction left to right
  const align =
    cue.positionAlign !== 'auto'
      ? cue.positionAlign
      : cue.align === 'left' || cue.align === 'start'
        ? 'line-left'
        : cue.align === 'right' || cue.align === 'end'
          ? 'line-right'
          : 'center';
  const most =
    align === 'line-left'
      ? 100 - position
      : align === 'line-right'
        ? position
        : position <= 50
          ? position * 2
          : (100 - position) * 2;
  const size = Math.min(cue.size, most);
  const x =
    align === 'line-left'
      ? position
      : align === 'line-right'
        ? position - size
        : position - size / 2;
  return { x, size, y: cue.snap ? null : (cue.line ?? 100) };
}

function placeInFlow(box: Box, style: ComputedStyle, into: Box): void {
  if (style.position === 'absolute' || style.position === 'fixed') {
    box.outOfFlow = true;
  } else if (
    style.float !== 'none' &&
    into.kind !== 'flex' &&
    // a float in a formula is none, a token's text's included (MathML
    // Core, 2.2.2)
    !(mathBuilt.any && MATH_ROLES.has(into))
  ) {
    box.isFloat = true;
  }
}

/** The rendered legends that came straight after inline content of their
 *  fieldset (`legendInText`). */
const LEGENDS_IN_TEXT = new WeakSet<Box>();

/**
 * Whether a box just put in `into` is a fieldset's rendered legend with
 * inline content straight before it. The legend is laid out in the
 * fieldset's border and what else the fieldset holds in a box of its own
 * (HTML 15.3.13), so the content either side of the legend is one run, which
 * the legend is no more part of than a float is: `X<legend>A</legend>Y` is
 * one line under the legend. Taken for a block of the flow, the legend broke
 * it in two (WPT's fieldset-content-before-legend, and
 * fieldset-generated-content, whose `X` is a `::before`'s).
 */
function legendInText(box: Box, into: Box): boolean {
  if (!box.el || tagOf(box.el) !== 'legend' || !isBlockLevel(box)) return false;
  if (renderedLegend(into) !== box) return false;
  for (let i = into.children.indexOf(box) - 1; i >= 0; i -= 1) {
    const kid = into.children[i];
    if (kid.outOfFlow || kid.isFloat) continue;
    if (collapsesAway(kid, into.kind === 'flex')) continue;
    return !isBlockLevel(kid);
  }
  return false;
}

/**
 * How a box sits in its parent's inline content, for white space. An inline
 * box's content is its parent's own; an atomic inline — an inline-block, an
 * image — is one piece of it; a block ends the line it interrupts and starts
 * another; a float or a positioned box is no part of it at all.
 */
function flowOf(
  style: ComputedStyle,
  box: Box,
): 'inline' | 'atomic' | 'block' | 'out' {
  if (box.outOfFlow || box.isFloat) return 'out';
  if (LEGENDS_IN_TEXT.has(box)) return 'out';
  // an image told to be a table's part is an inline one (`isBlockLevel`)
  if (box.kind === 'replaced' && style.display.startsWith('table-')) {
    return 'atomic';
  }
  switch (style.display) {
    case 'inline':
      return box.kind === 'replaced' ? 'atomic' : 'inline';
    case 'inline-block':
    case 'inline-table':
    case 'inline-flex':
      return 'atomic';
    case 'table-row-group':
    case 'table-header-group':
    case 'table-footer-group':
    case 'table-row':
    case 'table-cell':
    case 'table-caption':
    case 'table-column':
    case 'table-column-group':
      // table parts in an inline box are given an inline table around them
      // (CSS 2.1 17.2.1), which sits in the line as an inline-block does:
      // the white space either side of it is the line's
      return box.parent?.kind === 'inline' ? 'atomic' : 'block';
    default:
      return 'block';
  }
}

/** Where the inline content stands after a box, from where it stood inside
 *  the box and before it. */
function after(
  flow: 'inline' | 'atomic' | 'block' | 'out',
  inside: Collapse,
  before: Collapse,
  pushed = false,
): Collapse {
  switch (flow) {
    case 'inline':
      return inside;
    case 'atomic':
      return 'content';
    case 'out':
      // a box out of the flow is no part of the line's white space, but
      // the text it pushed is after the space: taken back at the line's
      // end, the character off the last chunk was the box's own — a
      // preserved space a float's `white-space: pre` text ends on
      return before === 'space' && pushed ? 'held' : before;
    default:
      return 'start';
  }
}

/**
 * How many anonymous boxes the fix-up will put between a box of `kind` and
 * the box it is appended to, `parent` (`fixUpTable`, `wrapOrphans`,
 * `wrapTableParts`): a table part outside a table is given what it is
 * missing of one, and what is in a table and no part of it is given a
 * cell, a row and a row group. A cell in a block is in a table, a row group
 * and a row of its own, and a block in a row is in a cell. Counted against
 * `MAX_DEPTH`, which bounds the boxes and not the elements.
 */
function wrappersAround(
  parent: BoxKind,
  kind: BoxKind,
  style: ComputedStyle,
): number {
  const column =
    style.display === 'table-column' || style.display === 'table-column-group';
  switch (parent) {
    case 'table':
      if (kind === 'table-row-group' || kind === 'table-caption' || column) {
        return 0;
      }
      return kind === 'table-row' ? 1 : kind === 'table-cell' ? 2 : 3;
    case 'table-row-group':
      return kind === 'table-row' ? 0 : kind === 'table-cell' ? 1 : 2;
    case 'table-row':
      return kind === 'table-cell' ? 0 : 1;
  }
  // a part out of flow is no part (`isTablePart`)
  if (
    style.position === 'absolute' ||
    style.position === 'fixed' ||
    style.float !== 'none'
  ) {
    return 0;
  }
  if (kind === 'table-row-group' || kind === 'table-caption' || column) {
    return 1;
  }
  return kind === 'table-row' ? 2 : kind === 'table-cell' ? 3 : 0;
}

/**
 * What a `::before` or an `::after` of `display: contents` sets its content
 * in: an inline box of the inherited half of its style. Such a pseudo-element
 * has no box of its own (CSS Display 3, 2.5), and nothing of this one can be
 * seen, which is what Blink and WebKit make of one. What is not inherited is
 * what it has no box for: its padding, background, `float` and `position`,
 * and its counters, since an element with no box cannot count (CSS Lists 3,
 * 4.5). What is inherited is what its text is set in, its line height among
 * it. It is a box, and not text handed to what is around it, because it is
 * an item of a flex box or a grid even with no content at all, in all three
 * engines, and because everything that finds generated content finds it by
 * its box (`GENERATED_FROM`, `COUNTER_READS`).
 */
function contentsStyle(
  style: ComputedStyle,
  initial: ComputedStyle,
): ComputedStyle {
  const box = inherit(style, initial);
  box.display = 'inline';
  box.content = style.content;
  return box;
}

function boxKindFor(display: ComputedStyle['display']): BoxKind {
  switch (display) {
    case 'inline':
      return 'inline';
    case 'flex':
    case 'inline-flex':
      return 'flex';
    case 'table':
    case 'inline-table':
      return 'table';
    case 'table-row-group':
    case 'table-header-group':
    case 'table-footer-group':
      return 'table-row-group';
    case 'table-row':
      return 'table-row';
    case 'table-cell':
      return 'table-cell';
    case 'table-caption':
      return 'table-caption';
    case 'table-column':
    case 'table-column-group':
      // A column box paints nothing and lays out nothing; the table reads
      // its style for the column width and skips the box.
      return 'block';
    default:
      // `inline-block` and `list-item` are block *containers* that happen to
      // be inline-level or to carry a marker; both lay out inside like a
      // block, and the difference is what the parent does with them.
      return 'block';
  }
}

/** A replaced box's intrinsic size from what its content says, in CSS
 *  pixels: an axis it does not give takes the default object size. */
function setIntrinsics(box: Box, size: IntrinsicSize, scale: number): void {
  box.intrinsic = intrinsicsOf(size, scale);
}

/** A replaced box's intrinsic size from its image's, which is in CSS
 *  pixels: the default object size on a side it has none of. */
export function intrinsicsOf(
  size: IntrinsicSize,
  scale: number,
): NonNullable<Box['intrinsic']> {
  return {
    width: (size.width ?? 300) * scale,
    height: (size.height ?? 150) * scale,
    missing: (size.width === null ? 1 : 0) | (size.height === null ? 2 : 0),
    ratio: size.ratio,
  };
}

/** An image box's intrinsic size while its image has not arrived: what
 *  the `width` and `height` of `sized` say, its own or the `<source>`'s
 *  its `<picture>` chose (`dimensionSource`), and no size without them. */
/** Whether an `<img>` names no image at all: no `src`, or an empty one,
 *  no `srcset` and no `<picture>` around it. Its request is broken from the
 *  start (HTML 4.8.4.3.4), so one that says what it is is its alt text, as
 *  one whose image failed is (WPT's blocked-by-csp, whose reference is
 *  such an image). */
function namesNoImage(el: Element): boolean {
  return (
    !(attr(el, 'src') ?? '').trim() &&
    attr(el, 'srcset') === undefined &&
    !(el.parent && tagOf(el.parent as Element) === 'picture')
  );
}

/** The side of the icon a broken image with no `alt` is drawn as, in CSS
 *  pixels: Chromium's. */
const BROKEN_ICON = 16;

export function awaitedIntrinsics(
  sized: Element,
  scale: number,
): NonNullable<Box['intrinsic']> {
  const width = numberAttr(sized, 'width') ?? 0;
  const height = numberAttr(sized, 'height') ?? 0;
  return {
    width: width * scale,
    height: height * scale,
    missing: 0,
    ratio: width > 0 && height > 0 ? width / height : 0,
  };
}

/** An `<input type=image>`: a picture that submits its form. */
function isImageButton(el: Element, tag: string): boolean {
  return (
    tag === 'input' && (attr(el, 'type') ?? '').trim().toLowerCase() === 'image'
  );
}

/** Whether an element is a list box, a `<select>` no drop-down, or an
 *  optgroup in one, and not a customizable select's. */
function listBoxPart(el: Element): boolean {
  let select: Element | null = el;
  const tag = tagOf(el);
  if (tag === 'optgroup') {
    const up = el.parent;
    select = up && isElement(up) && tagOf(up) === 'select' ? up : null;
  } else if (tag !== 'select') return false;
  return !!select && !isDropDown(select) && !BASE_SELECTS.has(select);
}

/** Whether an option is one of a `<select>`'s, in it or in an optgroup in
 *  it, where it is a row of a list box. */
function inSelect(option: Element): boolean {
  let up = option.parent;
  if (up && isElement(up) && tagOf(up) === 'optgroup') up = up.parent;
  return !!up && isElement(up) && tagOf(up) === 'select';
}

/** A part of what `content` generates: its text, or an image. */
type GeneratedPiece =
  string | { url: string; density: number } | { gradient: GradientImage };

/** The image an element's `content` replaces it with: one image and
 *  nothing else (CSS Content 3, 1). */
function replacingImage(
  content: ContentItem[],
): { url: string; density: number } | { gradient: GradientImage } | null {
  if (content.length !== 1) return null;
  const only = content[0];
  if (only.kind === 'gradient') return { gradient: only.image };
  return only.kind === 'url'
    ? { url: only.url, density: only.density ?? 1 }
    : null;
}

function replacedKind(el: Element, tag: string): ReplacedKind {
  switch (tag) {
    case 'img':
      return 'image';
    case 'svg':
      // XHTML's `<svg:svg>` too, which `tagOf` names `svg`
      return 'svg';
    case 'iframe':
    case 'video':
    case 'embed':
    case 'canvas':
      return 'frame';
    case 'frame':
      // a frame of a frameset's, which no other element lays out
      return el.parent && tagOf(el.parent as Element) === 'frameset'
        ? 'frame'
        : 'none';
    case 'textarea':
      return 'textarea';
    case 'audio':
      return showsMediaControls(el, 'audio') ? 'audio' : 'none';
    case 'meter':
    case 'progress':
      return 'gauge';
    // a list box is the document's, its options boxes in a box that
    // scrolls (`settleListBox`); a drop-down box is a widget
    // and so is a customizable drop-down, its button and its picker
    // (`_baseDropDown`)
    case 'select':
      return isDropDown(el) && !BASE_SELECTS.has(el) ? 'select' : 'none';
    // A `<button>` is not one: its content is the document's, laid out and
    // drawn like any box's (the UA sheet's `button` rule), where an
    // `<input type=submit>` has only a value to show and is a widget.
    case 'input': {
      const type = (attr(el, 'type') ?? 'text').toLowerCase();
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (type === 'range') return 'range';
      if (type === 'color') return 'color';
      if (type === 'button' || type === 'submit' || type === 'reset')
        return 'button';
      if (type === 'hidden') return 'none';
      if (type === 'file') return 'file';
      return 'input';
    }
    default:
      return 'none';
  }
}

/**
 * The marker a `list-item` draws: its `list-item` counter written in its
 * `list-style-type`, between the style's prefix and suffix, or the string
 * the type is. The counter is the builder's (`CounterScopes`), which is
 * what lets `value` on an `<li>`, `start` and `reversed` on an `<ol>`, a
 * list in a list and an author's own `counter-reset` and `counter-set` all
 * count as a browser counts them. A suffix that ends in a space — `. `, a
 * bullet's — is written without it, and the layout sets the marker off by
 * its own gap; one that does not, `、`, sets the marker against the text.
 */
function markerFor(
  style: ComputedStyle,
  n: number,
  styles: CounterStyles,
): { text: string; flush: boolean } {
  const type = style.listStyleType;
  if (type === 'none') return { text: '', flush: false };
  if (type.startsWith('"')) return { text: type.slice(1), flush: true };
  const { prefix, text, suffix } = styles.marker(n, type, style);
  const spaced = /\s$/.test(suffix);
  return {
    text: prefix + text + (spaced ? suffix.trimEnd() : suffix),
    flush: !spaced,
  };
}

/** The boxes of markers that are in their items' lines. */
export const INSIDE_MARKERS = new WeakSet<Box>();

/**
 * A highlight's styler: an element's look over its parent's, each worked
 * out once, by the style it was worked out from. A restyle in place that
 * moves a custom property the highlight's rules read gives the element
 * another style, and it is worked out again there and below.
 */
function styledDown(
  styles: ReadonlyMap<Element, StyleEntry>,
  make: (
    el: Element,
    own: ComputedStyle,
    parent: SelectionStyle | null,
  ) => SelectionStyle | null,
): SelectionStyler {
  interface Kept {
    own: ComputedStyle | undefined;
    parent: SelectionStyle | null;
    found: SelectionStyle | null;
  }
  const known = new Map<Element, Kept>();
  const of = (el: Element): SelectionStyle | null => {
    const kept = known.get(el);
    if (kept && !highlightVars.seen) return kept.found;
    // the parser keeps a document to 256 elements deep (`dom.ts`)
    const parent = isElement(el.parent) ? of(el.parent) : null;
    const own = styles.get(el)?.style;
    if (kept && kept.own === own && kept.parent === parent) return kept.found;
    const found = own ? make(el, own, parent) : parent;
    known.set(el, { own, parent, found });
    return found;
  };
  return (box) => {
    let at: Box | null = box;
    while (at && !at.el) at = at.parent;
    return at?.el ? of(at.el) : null;
  };
}

/** Whether an item's marker is a symbol, a bullet or a disclosure triangle,
 *  which is no text and takes no spacing (WPT's css-pseudo/marker-letter-
 *  spacing). */
export function symbolMarker(
  style: ComputedStyle,
  marker: ComputedStyle | null,
): boolean {
  return (
    SYMBOL_MARKERS.has(style.listStyleType) && !Array.isArray(marker?.content)
  );
}

/** The marker styles that are one symbol whatever an item's number,
 *  which no `@counter-style` may define again (CSS Counter Styles 3, 3). */
const SYMBOL_MARKERS = new Set([
  'disc',
  'circle',
  'square',
  'disclosure-open',
  'disclosure-closed',
]);

/** Whether a list item's marker shows its number: any but no marker, a
 *  string, and one symbol (`markerFor`) — or a `::marker`'s content, which
 *  reads what it reads where it is generated (`_generated`). */
function numberedMarker(style: ComputedStyle): boolean {
  const type = style.listStyleType;
  return !(type === 'none' || type.startsWith('"') || SYMBOL_MARKERS.has(type));
}

/**
 * Give every box the document range its subtree covers. Runs after `fixUp`,
 * because fix-up reparents children into anonymous boxes and the ranges have
 * to describe the tree the walks will actually traverse. Document order
 * makes each subtree's range contiguous, so min/max over the children is
 * exact rather than an approximation.
 */
function assignSubtreeRanges(box: Box): { start: number; end: number } {
  let start = box.textEnd > box.textStart ? box.textStart : Infinity;
  let end = box.textEnd > box.textStart ? box.textEnd : -Infinity;
  for (const child of box.children) {
    const range = assignSubtreeRanges(child);
    if (range.end > range.start) {
      start = Math.min(start, range.start);
      end = Math.max(end, range.end);
    }
  }
  if (end <= start) {
    box.subtreeTextStart = 0;
    box.subtreeTextEnd = 0;
    return { start: 0, end: 0 };
  }
  box.subtreeTextStart = start;
  box.subtreeTextEnd = end;
  return { start, end };
}

// --- anonymous boxes --------------------------------------------------------

/**
 * The fix-up pass: CSS's anonymous box rules, applied bottom-up.
 *
 * Two of them, and both are the difference between a document that lays out
 * and one that silently drops content:
 *
 *  - **A block container with a mix of block-level and inline-level children
 *    wraps each run of inline children in an anonymous block.** Without it
 *    `<div>text<p>para</p></div>` has to decide whether the div is a block
 *    context or an inline one, and either answer loses something.
 *  - **A table's structure is completed.** Real documents write `<table>`
 *    straight to `<tr>`, and CSS says the missing row group is generated
 *    rather than the rows being dropped.
 */
/** Whether a build has made a MathML box, from then on: what the fix-up
 *  asks before it asks a box for its role. */
const mathBuilt = { any: false };

function fixUp(box: Box, anonymous: AnonymousStyle): void {
  for (const child of box.children) fixUp(child, anonymous);
  fixUpOwn(box, anonymous);
}

/** `fixUp` of a box whose children have had theirs. */
function fixUpOwn(box: Box, anonymous: AnonymousStyle): void {
  if (
    box.style.rubyKind === 'ruby' &&
    (box.el !== null || CUE_RUBIES.has(box))
  ) {
    fixUpRuby(box, anonymous);
  } else if (
    box.kind !== 'text' &&
    box.children.some((child) => isAnnotation(child) || isRubyBase(child))
  ) {
    wrapRubies(box, anonymous);
  }
  if (box.kind === 'table') {
    fixUpTable(box, anonymous);
    return;
  }
  if (box.kind === 'table-row-group') {
    wrapOrphans(box, 'table-row', (k) => k === 'table-row', anonymous);
    return;
  }
  if (box.kind === 'table-row') {
    wrapOrphans(box, 'table-cell', (k) => k === 'table-cell', anonymous);
    return;
  }
  // a column group holds its columns, which are where they belong, and the
  // builder kept nothing else in it
  if (box.style.display === 'table-column-group') return;
  // a MathML element lays each of its children out whole, inline-level or
  // not, and makes no anonymous box around any (`layout/math.ts`): asked
  // only where a build made a MathML box, of which most documents have none
  if (mathBuilt.any && holdsMathBoxes(MATH_ROLES.get(box))) return;

  if (!box.children.length) return;
  wrapTableParts(box, anonymous);
  // An inline box holds no block: a block in one is its block container's,
  // which breaks the inline box around it
  if (box.kind === 'inline') return;
  if (box.kind !== 'flex') breakInlines(box);
  let hasBlockLevel = false;
  let hasInlineLevel = false;
  for (const child of box.children) {
    if (child.outOfFlow) continue;
    if (isBlockLevel(child)) hasBlockLevel = true;
    else hasInlineLevel = true;
  }
  // A flex container has no inline formatting context at all: every run of
  // inline-level content becomes an anonymous flex *item*, whether or not a
  // block-level sibling forced the question. `<div style="display:flex">some
  // text</div>` is the case the mixed-content rule alone drops on the floor —
  // all-inline children, so no wrapping, so the flex pass finds bare text
  // boxes it cannot lay out and renders nothing.
  const wrapAllInline = box.kind === 'flex';
  if (!wrapAllInline && (!hasBlockLevel || !hasInlineLevel)) return;
  if (wrapAllInline && !hasInlineLevel) return;

  const next: Box[] = [];
  let run: Box[] | null = null;
  // what came before the blocks in the flow, for a tail after one
  // (`RAN_FROM`)
  let inline = false;
  let out = false;
  let inlineFrom: Box | null = null;
  let outFrom: Box | null = null;
  for (const child of box.children) {
    // a legend in the middle of a run goes before it, and breaks none
    if (LEGENDS_IN_TEXT.has(child)) {
      next.push(child);
      continue;
    }
    // A float or an absolutely positioned box sits in whichever context it
    // finds itself; it does not force an anonymous block on its own. In a
    // flex container or a grid it is in no item (CSS Flexbox 1, 4.1): the
    // text before it and after it are two, as Chrome makes them, and alone
    // it is none. Wrapped, Primer's accordion trigger — a title, a chevron
    // and an absolute `::after` the size of the item, spaced apart — had
    // three items, and the chevron stood half way along the row.
    if (
      (isBlockLevel(child) && !child.outOfFlow && !child.isFloat) ||
      (wrapAllInline && child.outOfFlow)
    ) {
      if (!child.outOfFlow) {
        if (inline) inlineFrom ??= child;
        if (out) outFrom ??= child;
      }
      if (run) {
        next.push(anonymousOf(box, 'block', run, anonymous));
        run = null;
      }
      next.push(child);
      continue;
    }
    if (child.outOfFlow || child.isFloat) out = true;
    else inline = true;
    // Whitespace between two blocks is not content and must not generate a
    // line box — `<div><p>a</p> <p>b</p></div>` has no blank line in it —
    // where it collapses: kept, it is a line of its own, in a flex box or
    // not (`collapsesAway`)
    if (!run && collapsesAway(child, wrapAllInline)) continue;
    (run ??= []).push(child);
  }
  if (!wrapAllInline) {
    RAN_FROM.set(box, { inline: inlineFrom, out: outFrom });
  }
  if (run) {
    if (run.every((c) => collapsesAway(c, wrapAllInline))) {
      // trailing whitespace after the last block: same rule
    } else {
      next.push(anonymousOf(box, 'block', run, anonymous));
    }
  }
  box.children = next;
}

/**
 * Whether a text beside a block is white space no line holds (CSS Text 3,
 * 4.1.1): white space alone, and of a `white-space` that collapses it — but
 * for a line break under `pre-line`, which is kept. Kept, under `pre`,
 * `pre-wrap` and `break-spaces`, it is a line of its own between two blocks
 * or after the last, as Chromium, Firefox and WebKit all have it: spaces a
 * script appended after a table's cell as text nodes of their own were
 * dropped, where the same spaces in one node with a letter were not
 * (css/CSS2/tables/table-anonymous-objects-214). In a flex box it is no
 * item whatever its `white-space` (CSS Flexbox 1, 4).
 */
function collapsesAway(box: Box, flex: boolean): boolean {
  if (box.kind !== 'text' || !isBlank(box.text)) return false;
  if (flex) return true;
  const ws = box.style.whiteSpace;
  if (ws === 'pre' || ws === 'pre-wrap') return false;
  return !(ws === 'pre-line' && /[\n\r\f]/.test(box.text));
}

/**
 * Break a block container's inline children around the blocks in them
 * (CSS 2.1 9.2.1.1): an inline box with an in-flow block in it — at any
 * depth of inline box — becomes the pieces of it before, between and after
 * its blocks, and the blocks stand beside them as the container's own, for
 * the mixed-content rule to wrap the pieces in anonymous blocks.
 * `<font><p>One</p><p>Two</p></font>` laid its paragraphs side by side as
 * inline-blocks, and a link around a card's blocks set them in a line.
 */
function breakInlines(box: Box): void {
  let next: Box[] | null = null;
  for (let i = 0; i < box.children.length; i += 1) {
    const child = box.children[i];
    if (child.kind === 'inline') {
      const lent: [Box, FilterFunction[]][] = [];
      filterFloats(child, null, lent);
      if (lent.length && !placesOutside(child)) {
        for (const [float, filter] of lent) lendFilter(float, filter);
      }
    }
    const pieces =
      child.kind === 'inline' && holdsBlock(child) ? breakAround(child) : null;
    if (!pieces) {
      next?.push(child);
      continue;
    }
    next ??= box.children.slice(0, i);
    for (const piece of pieces) {
      piece.parent = box;
      next.push(piece);
    }
  }
  if (next) box.children = next;
}

/** Whether an inline box has an in-flow block in it, at any depth of
 *  inline box: asked first, and without making anything, since nearly
 *  every inline box has none. */
function holdsBlock(inline: Box): boolean {
  for (const child of inline.children) {
    if (child.kind === 'inline') {
      if (holdsBlock(child)) return true;
    } else if (isBlockLevel(child) && !child.outOfFlow && !child.isFloat) {
      return true;
    }
  }
  return false;
}

/**
 * An inline box broken around the in-flow blocks in it: its pieces, each a
 * box of its element and style holding the content between two blocks,
 * with the blocks between them; null where it has none, which is nearly
 * every inline box. A piece has no edge on a side a block cut: the start of
 * the first and the end of the last are the box's own.
 */
function breakAround(inline: Box): Box[] | null {
  let out: Box[] | null = null;
  const pieces: Box[] = [];
  let run: Box[] = [];
  const close = (): void => {
    const piece = new Box('inline', inline.el, inline.style);
    piece.pseudo = inline.pseudo;
    for (const child of run) piece.append(child);
    pieces.push(piece);
    (out ??= []).push(piece);
    run = [];
  };
  const blocks: Box[] = [];
  for (const child of inline.children) {
    if (isBlockLevel(child) && !child.outOfFlow && !child.isFloat) {
      close();
      out!.push(child);
      blocks.push(child);
      continue;
    }
    const inner =
      child.kind === 'inline' && holdsBlock(child) ? breakAround(child) : null;
    if (!inner) {
      run.push(child);
      continue;
    }
    for (const piece of inner) {
      if (piece.kind === 'inline') {
        run.push(piece);
      } else {
        close();
        out!.push(piece);
        blocks.push(piece);
      }
    }
  }
  if (!out) return null;
  close();
  for (let i = 0; i < pieces.length; i += 1) {
    pieces[i].cut = (i > 0 ? 1 : 0) | (i < pieces.length - 1 ? 2 : 0);
  }
  CUT_BLOCKS.set(pieces[0], blocks);
  CUT_PIECES.set(pieces[0], pieces.slice(1));
  for (let i = 1; i < pieces.length; i += 1) CUT_HEAD.set(pieces[i], pieces[0]);
  // an inline box inside this one broke them first, and is nearer
  for (const block of blocks) {
    if (!BROKEN_BY.has(block)) BROKEN_BY.set(block, pieces[0]);
  }
  const fade = inline.style.opacity;
  if (fade < 1) {
    for (const block of blocks) {
      FADED_BLOCKS.set(block, (FADED_BLOCKS.get(block) ?? 1) * fade);
    }
  }
  const filter = inline.style.filter;
  if (
    filter !== null &&
    !blocks.some(placesOutside) &&
    !pieces.some(placesOutside)
  ) {
    for (const block of blocks) lendFilter(block, filter);
  }
  // and its mask too, to a block of no mask of its own (CSS Masking 1,
  // 7: a mask applies to all an element draws), as Chromium masks a block
  // in a masked inline box (WPT's mask-image-ib-split)
  const mask = inline.style.mask;
  if (mask !== NO_MASK) {
    for (const block of blocks) {
      if (block.style.mask !== NO_MASK) continue;
      const style = copyStyle(block.style);
      style.mask = mask;
      block.style = style;
    }
  }
  return out;
}

/**
 * A filter on an inline box applies to all it holds (Filter Effects 1, 2),
 * which is drawn on its block's lines but for what stands outside them: a
 * block that broke it (`breakAround`) and a float in it, each painted by
 * its own box. Each is drawn under the filters of the inline boxes around
 * it after its own, innermost first, as a style of its own with the list
 * at its end: in a filtered link, a block was drawn sharp.
 */
function lendFilter(box: Box, filter: FilterFunction[]): void {
  const style = copyStyle(box.style);
  style.filter = box.style.filter ? [...box.style.filter, ...filter] : filter;
  box.style = style;
}

/** The floats an inline box holds, at any depth of inline box, each with
 *  the filters of the inline boxes around it, to be lent them
 *  (`lendFilter`). */
function filterFloats(
  inline: Box,
  around: FilterFunction[] | null,
  lent: [Box, FilterFunction[]][],
): void {
  const own = inline.style.filter;
  const here = own ? (around ? [...own, ...around] : own) : around;
  for (const child of inline.children) {
    if (child.kind === 'inline') filterFloats(child, here, lent);
    else if (here && child.isFloat) lent.push([child, here]);
  }
}

/**
 * Whether a box holds something positioned that a box outside it places:
 * an absolute box with nothing positioned between, or a fixed one, taken
 * for placed outside whatever is between. What an inline box with a filter
 * places is its own layer, painted with it (CSS 2.1 10.1, item 4), and a
 * block or a float lent the filter is a layer of what is around the inline
 * box, painted after it and over what it places: so where the inline box
 * places something, nothing it holds is lent the filter, and all of it is
 * drawn as it was.
 */
function placesOutside(box: Box): boolean {
  const stack: [Box, boolean][] = [[box, false]];
  for (let at = stack.pop(); at; at = stack.pop()) {
    const [holder, positioned] = at;
    for (const child of holder.children) {
      const position = child.style.position;
      if (position === 'fixed') return true;
      if (position === 'absolute' && !positioned) return true;
      stack.push([child, positioned || position !== 'static']);
    }
  }
  return false;
}

/** Whether a style names an image for its box to be drawn with: a
 *  background's, a border's, or a mask's. */
function namesImages(style: ComputedStyle): boolean {
  return (
    !!style.backgroundImage ||
    !!style.backgroundImages ||
    urlOf(style.borderImage.source) !== null ||
    urlOf(style.shapeImage) !== null ||
    style.mask !== NO_MASK ||
    urlOf(style.maskBorder.source) !== null ||
    // what a browser fetches as the style is computed, used or not: a list
    // image on what is no list item, which a list item's marker asks for
    // itself (`_contentImages`)
    (!isItemStyle(style) && urlOf(style.listStyleImage) !== null) ||
    // and a `filter` that names another document's `<filter>`
    !!style.filter?.some((f) => f.fn === 'url' && f.url[0] !== '#')
  );
}

/**
 * The style of an anonymous box inside a parent: what the parent passes on
 * by inheritance, and every other property at its initial value, as CSS 2.1
 * gives anonymous boxes theirs (9.2.1.1, 17.2.1). An anonymous box that took
 * the parent's style itself took its height, its padding and borders, its
 * background, its relative offset and its opacity a second time — the text
 * in `<div style="padding: 20px">text<p>…</p></div>` sat 40px in, and the
 * paragraph after it the height of the div further down. One per parent
 * style, which the cascade already shares between elements.
 */
/** Every style an `AnonymousStyle` made, which a family list changes in
 *  (`HtmlViewNode._takeFaces`): one no box has now is still what the next
 *  box that asks for it is handed. */
const ANONYMOUS_MADE = new WeakMap<AnonymousStyle, Set<ComputedStyle>>();

/** The styles a tree's `anonymous` made. */
export function anonymousMade(
  anonymous: AnonymousStyle,
): ReadonlySet<ComputedStyle> {
  return ANONYMOUS_MADE.get(anonymous) ?? EMPTY_STYLES;
}

const EMPTY_STYLES: ReadonlySet<ComputedStyle> = new Set();

export type AnonymousStyle = (
  parent: ComputedStyle,
  display: ComputedStyle['display'],
) => ComputedStyle;

function anonymousStyles(initial: ComputedStyle): AnonymousStyle {
  const made = new WeakMap<ComputedStyle, Map<string, ComputedStyle>>();
  const all = new Set<ComputedStyle>();
  const anonymous: AnonymousStyle = (parent, display) => {
    let byDisplay = made.get(parent);
    if (!byDisplay) {
      byDisplay = new Map();
      made.set(parent, byDisplay);
    }
    let style = byDisplay.get(display);
    if (!style) {
      // `display` is the one property it does not start from: it is the
      // box the fix-up made, and layout asks the style what a box is
      style = inherit(parent, initial);
      style.display = display;
      // and an anonymous block takes its parent's `unicode-bidi`, which
      // does not inherit: an override or `plaintext` on a block is its
      // inline content's, and what is beside a block child in it is in an
      // anonymous block (CSS Writing Modes 3, 2.4.2), as Blink's anonymous
      // style and Gecko's `::-moz-anonymous-block` take it
      if (display === 'block') style.unicodeBidi = parent.unicodeBidi;
      byDisplay.set(display, style);
      all.add(style);
    }
    return style;
  };
  ANONYMOUS_MADE.set(anonymous, all);
  return anonymous;
}

function isBlockLevel(box: Box): boolean {
  switch (box.kind) {
    case 'block':
    case 'flex':
    case 'table':
    case 'table-row':
    case 'table-row-group':
    case 'table-cell':
    case 'table-caption':
      // An `inline-block` or `inline-flex` is a block *container* with an
      // inline-level outer role, so it belongs to the inline run around it.
      return !isInlineLevelDisplay(box.style.display);
    case 'replaced':
      // an image is inline unless it is told otherwise, and then it is a
      // block: `img { display: block }`, which mail writes to lose the gap
      // under its images, stacks them. A table's part is no display it
      // can take, and one told to be a cell is inline (CSS Display 3,
      // 2.4), which is what a table wraps a cell around.
      return (
        box.style.display !== 'inline' &&
        !isInlineLevelDisplay(box.style.display) &&
        !box.style.display.startsWith('table-')
      );
    default:
      return false;
  }
}

function isInlineLevelDisplay(display: ComputedStyle['display']): boolean {
  return (
    display === 'inline-block' ||
    display === 'inline-flex' ||
    display === 'inline-table'
  );
}

/** Wrap children that are not of `expect` in an anonymous box that is. */
function wrapOrphans(
  box: Box,
  kind: BoxKind,
  accept: (k: BoxKind) => boolean,
  anonymous: AnonymousStyle,
): void {
  let needed = false;
  for (const child of box.children) {
    if (!accept(child.kind) && !isDroppableWhitespace(child)) {
      needed = true;
      break;
    }
  }
  if (!needed) return;
  // White space goes only between two of the parts, or beside one at an
  // end (CSS 2.1 17.2.1, rule 1): beside a child the fix-up wraps, it is
  // that child's run's, so `<span>a</span> <span>b</span>` in a row is one
  // anonymous cell of `a b`, where it was `ab`
  const next: Box[] = [];
  let run: Box[] | null = null;
  let space: Box[] = [];
  for (const child of box.children) {
    if (accept(child.kind)) {
      if (run) {
        run.push(...space);
        next.push(anonymousOf(box, kind, run, anonymous));
        run = null;
      }
      space = [];
      next.push(child);
      continue;
    }
    if (isDroppableWhitespace(child)) {
      space.push(child);
      continue;
    }
    (run ??= []).push(...space, child);
    space = [];
  }
  if (run) {
    run.push(...space);
    next.push(anonymousOf(box, kind, run, anonymous));
  }
  box.children = next;
  // A cell made here is a block container the fix-up has not been to: its
  // children had theirs, as the table's, before it held them. Text beside a
  // block in it goes in an anonymous block as in any other (CSS 2.1
  // 9.2.1.1) — `<span style="display: inline-table">bcd<div>x</div>` laid
  // `bcd` out as nothing, and drew the table as wide as the `x`.
  if (kind === 'table-cell') {
    for (const child of next) {
      if (child.kind === 'table-cell' && !child.el) fixUpOwn(child, anonymous);
    }
  }
}

function anonymousOf(
  parent: Box,
  kind: BoxKind,
  run: Box[],
  anonymous: AnonymousStyle,
  display: ComputedStyle['display'] = kind as ComputedStyle['display'],
): Box {
  const box = new Box(kind, null, anonymous(parent.style, display));
  box.parent = parent;
  for (const child of run) {
    child.parent = box;
    box.children.push(child);
  }
  return box;
}

/** White space alone, which the table fix-up drops between the parts of a
 *  table whether it is kept or not (CSS 2.1 17.2.1, rule 1). Kept, under
 *  `white-space: pre`, it made a cell of the line break before every row. */
function isDroppableWhitespace(box: Box): boolean {
  return box.kind === 'text' && isBlank(box.text);
}

/**
 * Whether a control is drawn by the document, a box like any other, rather
 * than mounted as the palette's widget. An input button is a `<button>` with
 * its label in it (CSS UI 4, 7.2.1), styled or not: a black pill with white
 * text was a framed white button half as wide again, and one left alone was
 * of another ground and another size than the `<button>` beside it. A checkbox or a
 * radio button at `appearance: none` has no look of its own at all, in
 * every engine, and is the page's box, its `::before` and `::after` with
 * it: a design system draws its ticks and its switches so. Pressed, keyed
 * and focused as a drawn button is (`pressableAt`, `activate`, `stops.ts`).
 */
export function drawnControl(el: Element, style: ComputedStyle): boolean {
  if (el.name !== 'input' && tagOf(el) !== 'input') return false;
  if (
    (style.appearance === 'none' || style.appearanceText === 'base') &&
    isCheckable(el)
  ) {
    return true;
  }
  return isInputButton(el);
}

/** The label an input button shows: its `value`, or what a submit or a
 *  reset button says without one (HTML 4.10.5.1.18, 4.10.5.1.20). */
function inputButtonLabel(el: Element): string {
  const value = attr(el, 'value');
  if (value !== undefined) return value;
  const type = (attr(el, 'type') ?? '').trim().toLowerCase();
  return type === 'submit' ? 'Submit' : type === 'reset' ? 'Reset' : '';
}

/** Whether the containments `bits` would apply to a box, were they set
 *  (`contained`): none to an inline box that is no atomic one, and none to
 *  a table's inner parts but a cell — nor size containment to a table or a
 *  cell (CSS Containment 2, 3). A caption is a block container outside the
 *  table's grid, and takes them all. */
export function containmentApplies(box: Box, bits: number): boolean {
  switch (box.kind) {
    case 'block':
    case 'flex':
    case 'replaced':
    case 'table-caption':
      return true;
    case 'table':
    case 'table-cell':
      return !!(bits & ~(CONTAIN_SIZE | CONTAIN_INLINE_SIZE));
    default:
      return false;
  }
}

/**
 * Whether a text is white space alone: CSS's white space, which is the
 * space, the tab and the three line breaks and nothing else (CSS Text 3,
 * 4.1). JavaScript's `\s` and `trim` take in the no-break space and the
 * other Unicode spaces too, so a `<p>&nbsp;</p>` spacer or a
 * `<td>&nbsp;</td>` beside a block was dropped as if it held nothing. Tested
 * rather than trimmed, which copies a paragraph's text to find out.
 */
export function isBlank(text: string): boolean {
  return BLANK.test(text);
}

const BLANK = /^[ \t\n\r\f]*$/;

/**
 * White space collapsed as CSS Text 3, 4.1.1 and 4.1.2 have it: each run of
 * it one space, but for a run that holds a segment break, which goes where
 * a zero width space is beside it, and where the characters either side of
 * it are both full-width, wide or half-width and neither is Hangul — a line
 * break in the source between two Chinese or Japanese characters is no
 * space between them. In Chinese, Japanese and Yi one beside a punctuation
 * mark of those widths goes whatever is on its other side, which sets the
 * two apart itself, as Firefox has it. A character nothing is drawn for, a
 * variation selector, is no character either side. Next to the start or the
 * end of the text the character there is not known, and the run is a space.
 */
function collapseWhiteSpace(data: string, owner: Element | null): string {
  // most text holds nothing that could take a segment break away
  if (!MAY_JOIN.test(data)) return data.replace(/[\t\n\r\f ]+/g, ' ');
  return data.replace(/[\t\n\r\f ]+/g, (run, at: number) => {
    if (!/[\n\r]/.test(run)) return ' ';
    const before = drawnBefore(data, at);
    const after = drawnFrom(data, at + run.length);
    if (before === undefined || after === undefined) return ' ';
    if (before === 0x200b || after === 0x200b) return '';
    const first = removesSegmentBreak(before);
    const last = removesSegmentBreak(after);
    if (first && last) return '';
    return ((first && isPunctuation(before) && !isHangul(after)) ||
      (last && isPunctuation(after) && !isHangul(before))) &&
      owner &&
      EAST_ASIAN_LANGUAGE.test(languageOf(owner))
      ? ''
      : ' ';
  });
}

/** The character before a place in a text, past what draws nothing but a
 *  zero width space; undefined where there is none. */
function drawnBefore(text: string, at: number): number | undefined {
  for (let end = at; end > 0;) {
    const start = end - 1 - (isLowSurrogate(text, end - 1) ? 1 : 0);
    const cp = text.codePointAt(start)!;
    if (cp === 0x200b || !IGNORABLE.test(String.fromCodePoint(cp))) return cp;
    end = start;
  }
  return undefined;
}

/** And the one from it. */
function drawnFrom(text: string, at: number): number | undefined {
  for (let start = at; start < text.length;) {
    const cp = text.codePointAt(start)!;
    const ch = String.fromCodePoint(cp);
    if (cp === 0x200b || !IGNORABLE.test(ch)) return cp;
    start += ch.length;
  }
  return undefined;
}

const IGNORABLE = /\p{Default_Ignorable_Code_Point}/u;
/** A punctuation mark, the full-width tilde, which is written as one, and
 *  the ideographic space. */
const isPunctuation = (cp: number): boolean =>
  /[\p{P}\uff5e\u3000]/u.test(String.fromCodePoint(cp));
const isHangul = (cp: number): boolean => HANGUL.test(String.fromCodePoint(cp));
const EAST_ASIAN_LANGUAGE = /^(?:zh|ja|ii)(?:-|$)/i;

function isLowSurrogate(text: string, at: number): boolean {
  const c = text.charCodeAt(at);
  return c >= 0xdc00 && c <= 0xdfff;
}

/** What is East Asian full-width, wide or half-width (UAX #11), and not
 *  Hangul: either side of a segment break that goes. */
const EAST_ASIAN_WIDE =
  /[\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6\uff61-\uff9f\uffe8-\uffee\u{16fe0}-\u{18aff}\u{1b000}-\u{1b2ff}\u{20000}-\u{3fffd}]/u;
const HANGUL = /\p{sc=Hangul}/u;
/** What a text has to hold for a segment break in it to go: a zero width
 *  space, or anything East Asian, a surrogate pair among it. */
const MAY_JOIN = /[\u200b\u2e80-\uffee\ud800-\udbff]/;

function removesSegmentBreak(cp: number): boolean {
  const ch = String.fromCodePoint(cp);
  return EAST_ASIAN_WIDE.test(ch) && !HANGUL.test(ch);
}

/** What stands for text set at no size (`_textNode`): a word joiner, which
 *  draws nothing and takes no room at any size, and at which no line
 *  breaks, as none broke where the text was left out. */
const NO_SIZE_TEXT = '\u2060';

/** White space that collapsing would change: anything but a lone space.
 *  Most of a document's text has none, and is its own collapsed form. */
const COLLAPSIBLE = /[\t\n\r\f]| {2}/;

function isRelative(style: ComputedStyle): boolean {
  return style.position === 'relative' || style.position === 'sticky';
}

/** Whether a box may be placed against its implicit anchor element, which
 *  no `anchor-name` says is there: a positioned box with an `auto`
 *  `position-anchor` that anchors anything, or a `normal` one in a
 *  `position-area`, its own or an option's. A tree with one is a tree with
 *  anchors (`BoxTree.anchors`). */
function mayAnchorImplicitly(style: ComputedStyle): boolean {
  if (style.positionAnchor !== null) return false;
  if (style.position !== 'absolute' && style.position !== 'fixed') {
    return false;
  }
  const text = style.positionAnchorText;
  if (text === 'normal') {
    return !!(style.positionArea || style.positionTryFallbacks);
  }
  return (
    text === 'auto' &&
    !!(
      style.positionArea ||
      style.anchorInsets ||
      style.anchorSizes ||
      style.positionTryFallbacks ||
      style.justifyAnchorCenter ||
      style.alignAnchorCenter
    )
  );
}

/** Whether `position: relative` moves a box: an inset is set. An inline box
 *  that is moved has its text laid out apart (`collect`), so one whose
 *  insets resolve to nothing still costs its paragraph the layout of a line
 *  at a time, which a box with every inset `auto` does not. */
export function isOffset(style: ComputedStyle): boolean {
  if (!isRelative(style)) return false;
  return (
    style.top !== AUTO ||
    style.right !== AUTO ||
    style.bottom !== AUTO ||
    style.left !== AUTO
  );
}

/** Whether an inline box's text is laid out apart from the text around it,
 *  and painted at its own turn among the layers (`paintsApart`): one an
 *  inset moves or a `z-index` places, one a view transition may capture by
 *  a name, whose image is it alone (CSS View Transitions 1, 7.4), one a
 *  `clip-path` cuts, under its clip (CSS Masking 1, 5), one a mask cuts,
 *  laid down in its fragments (7), one a filter is run over (Filter
 *  Effects 1, 5), and one faded with a ground under its text
 *  (`fadesGround`). */
export function laidApart(box: Box, style = box.style): boolean {
  return (
    isOffset(style) ||
    (typeof style.zIndex === 'number' && isRelative(style)) ||
    style.viewTransitionName !== 'none' ||
    style.clipPath !== null ||
    style.filter !== null ||
    masked(style) ||
    fadesGround(box, style)
  );
}

/**
 * Whether an inline box is painted as one of its stacking context's layers
 * rather than by its lines (CSS 2.1 Appendix E, step 8): one an inset moves,
 * so that what is after it in the flow goes under it, and it over a
 * positioned box before it, or one its `z-index` places, under the flow of
 * its context where that is negative. Its text is what makes it possible: a
 * box with an inset has its text laid out apart from the text around it
 * (`collect`), and a line paints a batch a layout, so what is the box's can
 * be left out of the line (`LinesApart`) and drawn at its turn
 * (`paintApart`). A box with every inset and its `z-index` `auto` is in its
 * paragraph's layout, moves nowhere, and stays on its line: laid out apart,
 * joshwcomeau.com's hundreds of them would each take a paragraph off the one
 * layout it is. One with a
 * `view-transition-name` is laid out apart too (`laidApart`): a transition
 * captures it alone, and leaves it out of what it is in. Nor is one in a
 * faded inline box a layer: it is faded with it, by its colours or in its
 * group (`groupFades`), and would be a second time. One that
 * names the fade in `will-change` counts, which one in transition or
 * animated does: its opacity crosses 1 with no gathering of the layers
 * (`hoverChange`), and an answer that turned there would leave the box to
 * neither its lines nor its layer.
 */
export function paintsApart(
  box: Box,
  styles?: ReadonlyMap<Box, ComputedStyle>,
): boolean {
  const styleOf = (b: Box) => styles?.get(b) ?? b.style;
  if (box.kind !== 'inline' || !laidApart(box, styleOf(box))) return false;
  for (let at = box.parent; at?.kind === 'inline'; at = at.parent) {
    if (namesFade(styleOf(at))) return false;
  }
  return true;
}

/** Whether an inline box draws a ground under its text: a background, a
 *  border or a shadow. */
export function hasGround(style: ComputedStyle): boolean {
  return (
    !isTransparent(style.backgroundColor) ||
    style.backgroundGradient !== null ||
    style.backgroundImage !== null ||
    style.backgroundImages !== null ||
    style.boxShadow !== null ||
    style.borderTopStyle !== 'none' ||
    style.borderRightStyle !== 'none' ||
    style.borderBottomStyle !== 'none' ||
    style.borderLeftStyle !== 'none'
  );
}

/** Whether a style fades an inline box, or names the fade in `will-change`,
 *  as one in transition or animated does: a fade crosses 1 then with nothing
 *  laid out again. */
export function namesFade(style: ComputedStyle): boolean {
  return style.opacity < 1 || (style.willChange & WILL_STACK) !== 0;
}

/**
 * Whether a faded inline box has a ground under its text, its own or that of
 * an inline box in it. Faded each on its own, the ground showed through the
 * text, where the box is one group (CSS Color 4, 3.2; WPT's
 * t32-opacity-offscreen-multiple-boxes).
 */
function fadesGround(box: Box, style: ComputedStyle): boolean {
  return (
    namesFade(style) &&
    style.filter === null &&
    (hasGround(style) || groundWithin(box))
  );
}

/** Whether an inline box in `box`, on its lines, has a ground. */
function groundWithin(box: Box): boolean {
  for (const child of box.children) {
    if (child.kind !== 'inline' || child.outOfFlow || child.isFloat) continue;
    if (hasGround(child.style) || groundWithin(child)) return true;
  }
  return false;
}

/** Whether what an inline box has on its block's lines is faded as the group
 *  it is, painted as a layer (`paintsApart`), and not each thing in its own
 *  colours (`inlineFade`). */
export function groupFades(
  box: Box,
  styles?: ReadonlyMap<Box, ComputedStyle>,
): boolean {
  return (
    box.kind === 'inline' &&
    fadesGround(box, styles?.get(box) ?? box.style) &&
    paintsApart(box, styles)
  );
}

/** Whether a style may put its box under its stacking context's flow: a
 *  negative `z-index` on a positioned box, or on a flex item, which that
 *  makes a stacking context as it is (`stacksLayers`). */
function isNegative(style: ComputedStyle): boolean {
  return typeof style.zIndex === 'number' && style.zIndex < 0;
}

/** A box that belongs inside a table: a row group, a row, a cell, a
 *  caption or a column. Asked of every child of every box in a build, so
 *  a text or an inline box is answered from its kind, without its style. */
function isTablePart(box: Box): boolean {
  switch (box.kind) {
    case 'table-row-group':
    case 'table-row':
    case 'table-cell':
    case 'table-caption':
      return !box.outOfFlow && !box.isFloat;
    case 'block': {
      if (box.outOfFlow || box.isFloat) return false;
      const display = box.style.display;
      return display === 'table-column' || display === 'table-column-group';
    }
    default:
      return false;
  }
}

/**
 * Table parts outside a table get one around them (CSS 2.1 17.2.1, rule 3):
 * each run of them — the white space between them no part of it — is
 * wrapped in an anonymous table, an inline one where the parent is inline,
 * and the table is then completed as any other. Laid out on their own, two
 * cells side by side in a line were two inline-blocks with a space between
 * them, and in a block two blocks, one above the other.
 */
function wrapTableParts(box: Box, anonymous: AnonymousStyle): void {
  if (!box.children.some(isTablePart)) return;
  const display = box.kind === 'inline' ? 'inline-table' : 'table';
  const next: Box[] = [];
  let run: Box[] | null = null;
  let space: Box[] = [];
  const flush = (): void => {
    if (!run) return;
    const table = anonymousOf(box, 'table', run, anonymous, display);
    fixUpTable(table, anonymous);
    next.push(table);
    run = null;
  };
  for (const child of box.children) {
    if (isTablePart(child)) {
      run ??= [];
      run.push(child);
      space = [];
      continue;
    }
    if (run && isDroppableWhitespace(child)) {
      // held back: between two parts it goes, after the last it stays
      space.push(child);
      continue;
    }
    flush();
    next.push(...space, child);
    space = [];
  }
  flush();
  next.push(...space);
  box.children = next;
  for (const child of next) child.parent = box;
}

function fixUpTable(table: Box, anonymous: AnonymousStyle): void {
  const groups: Box[] = [];
  const captions: Box[] = [];
  const columns: Box[] = [];
  let looseRows: Box[] | null = null;
  let looseCells: Box[] | null = null;
  const flushCells = (): void => {
    if (!looseCells) return;
    (looseRows ??= []).push(
      anonymousOf(table, 'table-row', looseCells, anonymous),
    );
    looseCells = null;
  };
  for (const child of table.children) {
    const display = child.style.display;
    // an image told to be a column is an inline image, as one told to be a
    // cell is (`flowOf`): taken for a column, it was never drawn
    if (
      (display === 'table-column' || display === 'table-column-group') &&
      child.kind !== 'replaced'
    ) {
      // A column is the table's, beside its rows: it lays out nothing and
      // paints nothing (17.2.1). Taken for a stray child, it was wrapped in
      // a row of its own and drawn as a cell. It ends a run of cells, as
      // any proper table child does (17.2.1).
      flushCells();
      columns.push(child);
    } else if (child.kind === 'table-row-group') {
      flushCells();
      if (looseRows) {
        groups.push(
          anonymousOf(table, 'table-row-group', looseRows, anonymous),
        );
        looseRows = null;
      }
      groups.push(child);
    } else if (child.kind === 'table-caption') {
      flushCells();
      captions.push(child);
    } else if (isDroppableWhitespace(child)) {
      // after a loose child it goes with the loose children, and the cells
      // they are wrapped in say whether it stays (`wrapOrphans`)
      if (looseCells) looseCells.push(child);
      continue;
    } else if (child.kind === 'table-row') {
      flushCells();
      (looseRows ??= []).push(child);
    } else {
      // Anything else that ended up here is a cell, or goes in one, and a
      // run of them shares an anonymous row — which is how a browser
      // rescues `<table>text</table>`, and how three cells in a table
      // with no row are one row of three rather than three rows of one.
      (looseCells ??= []).push(child);
    }
  }
  flushCells();
  if (looseRows) {
    groups.push(anonymousOf(table, 'table-row-group', looseRows, anonymous));
  }
  for (const group of groups) {
    wrapOrphans(group, 'table-row', (k) => k === 'table-row', anonymous);
    for (const row of group.children) {
      wrapOrphans(row, 'table-cell', (k) => k === 'table-cell', anonymous);
    }
  }
  table.children = [...captions, ...columns, ...groups];
  for (const child of table.children) child.parent = table;
}

/**
 * A ruby column (CSS Ruby 1, 2.2): an atomic inline the fix-up made of one
 * ruby segment, its base and the annotations that go with it, which
 * `placeRuby` sets one over (or under) the other. The base is first among
 * its children and the annotations after it, in the order the document
 * has them, so the tree's text stays in document order.
 */
export interface RubyColumn {
  base: Box;
  annotations: Box[];
  /** Which side of the base each annotation is on, `over` or `under`, by
   *  its annotation container's `ruby-position`: an `<rtc>`'s or, for a
   *  `<rt>` with none, the anonymous one's, which inherits the ruby's. An
   *  annotation's own applies to nothing (CSS Ruby 1, 3.1; WPT's
   *  ruby-position). */
  positions: string[];
  /** The base and the annotations whose room is shared out around their
   *  letters (`ruby-align: space-around`). */
  around: ReadonlySet<Box>;
  /** The collapsible spaces beside it that are its base's, which the line
   *  holds apart so that they hang at its ends: its annotations are over
   *  them too where they are drawn (`centreOverSpaces` in block.ts). */
  lead?: Box;
  trail?: Box;
  /** How far those annotations were moved for them, in which layout. */
  moved?: { by: number; serial: number };
  /** How far what it holds reaches from its top, its annotations in it, and
   *  whether there is one past its base at either side (`placeRuby`). */
  reach?: { over: number; under: number; above: boolean; below: boolean };
}

/** The blocks a ruby column holds its annotations in, which are where an
 *  annotation belongs (`wrapRubies`). */
const ANNOTATION_HOLDERS = new WeakSet<Box>();

/** Whether any ruby column was ever made, or emphasis mark placed, which a
 *  layout of a document with neither asks nothing about (`spaceAnnotated`). */
export const annotated = { any: false };

/** Each ruby column the fix-up made, by its box. */
export const RUBY_COLUMNS = new WeakMap<Box, RubyColumn>();

/** The blocks a ruby column holds its base in, whose `ruby-base`s are where
 *  they belong (`wrapRubies`). */
const BASE_HOLDERS = new WeakSet<Box>();

/** Whether a box is an annotation of a ruby: a `ruby-text`, or a container
 *  of them, which a column holds over its base. */
function isAnnotation(box: Box): boolean {
  const kind = box.style.rubyKind;
  return (
    box.kind === 'inline' &&
    (kind === 'ruby-text' || kind === 'ruby-text-container')
  );
}

/** Whether a box is a text of white space alone. */
function blankText(box: Box | undefined): boolean {
  return box?.kind === 'text' && isBlank(box.text);
}

/** Whether the space the content before an annotation ends in stays on the
 *  line, the annotation being `into`'s last child: a base's, or one before a
 *  run of annotations outside a ruby, and not one between a base and its
 *  annotation or at a container's end, which goes. */
function endsInSpace(into: Box): boolean {
  const { children } = into;
  const before = children[children.length - 2];
  if (blankText(before)) {
    const base = children[children.length - 3];
    return (
      into.style.rubyKind === null &&
      !(base && (isAnnotation(base) || isRubyBase(base)))
    );
  }
  let at = before;
  while (at?.kind === 'inline' && at.children.length) {
    at = at.children[at.children.length - 1];
  }
  return !blankText(at) || at!.parent!.style.rubyKind !== 'ruby-base-container';
}

/** Whether a box is a base of a ruby's of its own element, or a container
 *  of them. */
function isRubyBase(box: Box): boolean {
  const kind = box.style.rubyKind;
  return (
    box.kind === 'inline' &&
    (kind === 'ruby-base' || kind === 'ruby-base-container')
  );
}

/** One level of a ruby segment's annotations: an `<rtc>`'s, or the run of
 *  `<rt>`s an anonymous container holds. */
interface RubyLevel {
  units: Box[][];
  /** Whether it is a container's text with no `<rt>` around it, a single
   *  anonymous annotation, which spans every base (CSS Ruby 1, 2.3.2). */
  spans: boolean;
  /** Which side of the base it is on (`ruby-position`). */
  side: 'over' | 'under';
}

/**
 * Pair what a ruby holds into columns (CSS Ruby 1, 2.2 and 2.3). A ruby is
 * segments, each a run of bases and the annotation levels after them; the
 * n-th base of a segment and the n-th annotation of each level are one
 * column, an atomic inline of its own, so a line breaks between columns
 * and never in one, and a column is as wide as the widest of what it
 * holds. A base with no annotation to go with it has none, whatever the
 * level has. An annotation container's own text, with no `ruby-text` in it,
 * spans the segment's bases, and is over a column of them all, which holds
 * the columns of the levels that pair with each. A `ruby-base-container` is
 * a segment of its own, and so is one after another.
 *
 * White space between two bases, or between two segments, is a space of
 * the ruby's own between their columns, and any other is dropped (2.3.1).
 * Where a column pairs a base with annotations that come after other bases,
 * the tree holds the annotation before them, and so its text out of the
 * document's order: only a segment of more than one pair does that.
 */
function fixUpRuby(ruby: Box, anonymous: AnonymousStyle): void {
  // cells in a ruby are in an inline table, as in any inline box: in the
  // column's base, a block, theirs was a table on a line of its own
  wrapTableParts(ruby, anonymous);
  const children = ruby.children;
  if (!children.length) return;
  const out: Box[] = [];
  const made: Box[] = [];
  const align = passiveValue(ruby.style.passiveInherited, 'ruby-align');

  interface Segment {
    bases: Box[][];
    /** Whether the last of its bases is content not of its own element,
     *  which the next such content joins. */
    loose: boolean;
    /** The spaces after each base. */
    spaces: Box[][];
    levels: RubyLevel[];
    /** Whether the last level takes another `ruby-text`. */
    open: boolean;
    /** The container its bases are, which takes no more. */
    container: Box | null;
  }
  const fresh = (): Segment => ({
    bases: [],
    loose: false,
    spaces: [],
    levels: [],
    open: false,
    container: null,
  });
  let segment = fresh();
  /** The spaces beside a base's loose content, which are its own (CSS Ruby
   *  1, 2.2: an anonymous base is made of them as well), by its boxes. */
  const leads = new Map<readonly Box[], Box>();
  const trails = new Map<readonly Box[], Box>();
  /** The space before the loose content that is next. */
  let lead: Box | null = null;
  /** Whether loose content ended in a space before its annotations. */
  let ends = false;

  const column = (
    bases: readonly Box[],
    first: Box | undefined,
    levels: readonly { unit: Box[]; side: 'over' | 'under' }[],
  ): Box[] => {
    const box = new Box('block', null, anonymous(ruby.style, 'inline-block'));
    // aligned as its base says, which inherits the ruby's where it says
    // nothing of its own
    const how = first && first.kind !== 'text' ? alignOf(first) : align;
    const base = new Box(
      'block',
      null,
      rubyBlockStyle(
        anonymous,
        ruby.style,
        how,
        // where nothing in it wraps, as in an `<rb>`, nor does it
        bases.length > 0 &&
          bases.every(({ style }) => style.whiteSpace === 'nowrap'),
      ),
    );
    BASE_HOLDERS.add(base);
    const around = new Set<Box>();
    if (how === 'space-around') around.add(base);
    box.append(base);
    for (const child of bases) base.append(child);
    const annotations: Box[] = [];
    const positions: string[] = [];
    for (const { unit, side } of levels) {
      positions.push(side);
      const how = alignOf(unit[0]);
      const holder = new Box(
        'block',
        null,
        rubyBlockStyle(anonymous, unit[0].style, how),
      );
      for (const child of unit) holder.append(child);
      ANNOTATION_HOLDERS.add(holder);
      if (how === 'space-around') around.add(holder);
      box.append(holder);
      annotations.push(holder);
    }
    const floats: Box[] = [];
    for (const part of box.children) intoColumn(part, floats);
    // a space its base ends in is the line's, after the column: at its end
    // it hung, and what came after stood against the base
    const space = endSpace(base);
    RUBY_COLUMNS.set(box, {
      base,
      annotations,
      positions,
      around,
      lead: leads.get(bases),
      trail: space ?? trails.get(bases),
    });
    annotated.any = true;
    made.push(box);
    return space ? [...floats, box, space] : [...floats, box];
  };

  const flush = (after: Box[]): void => {
    const { bases, spaces, levels, container } = segment;
    segment = fresh();
    const spaced = (i: number): Box[] =>
      i < bases.length - 1 ? (spaces[i] ?? []) : [];
    /** The annotations over a base, but for what is hidden there. */
    const shown = (
      base: readonly Box[],
      from: readonly RubyLevel[],
      i: number,
    ) =>
      from.flatMap(({ units, side }) =>
        units[i]?.length && !hiddenOver(units[i], base)
          ? [{ unit: units[i], side }]
          : [],
      );
    if (bases.length || levels.length) {
      const paired = levels.filter((level) => !level.spans);
      const spanning = levels.filter((level) => level.spans);
      const n = Math.max(1, bases.length, ...levels.map((l) => l.units.length));
      const pieces: Box[] = [];
      if (n === 1) {
        const base = bases[0] ?? [];
        const over = shown(base, levels, 0);
        // white space alone, with nothing over it, is no more than itself
        if (base.length && !over.length && base.every(onlySpace)) {
          pieces.push(...base);
        } else pieces.push(...column(base, base[0], over));
      } else {
        // under a spanning annotation alone the bases are on one line, as
        // they stand
        const apart = paired.length > 0 || !spanning.length;
        for (let i = 0; i < n; i++) {
          const base = bases[i];
          // a base of white space paired with white space or nothing is a
          // space between the columns, as an intra-level space is
          if (
            base &&
            (!apart ||
              (base.every(onlySpace) &&
                paired.every(
                  (l) => !l.units[i] || l.units[i].every(onlySpace),
                )))
          ) {
            pieces.push(...base);
          } else {
            pieces.push(
              ...column(base ?? [], base?.[0], shown(base ?? [], paired, i)),
            );
          }
          pieces.push(...spaced(i));
        }
        if (spanning.length) {
          const all = bases.flat();
          const over = shown(all, spanning, 0);
          pieces.splice(0, pieces.length, ...column([...pieces], all[0], over));
        }
      }
      if (container && bases.length > 1) {
        // a base container's columns are in the order it runs them
        // (CSS Ruby 1, 3.5), so they stay in it
        container.children = [];
        for (const piece of pieces) container.append(piece);
        out.push(container);
      } else out.push(...pieces);
    }
    out.push(...after);
  };

  const next = (from: number): Box | null => {
    for (let i = from + 1; i < children.length; i++) {
      if (!blankText(children[i])) return children[i];
    }
    return null;
  };

  children.forEach((child, i) => {
    if (blankText(child)) {
      const after = next(i);
      const joins = segment.loose && !segment.levels.length;
      if (!after || isAnnotation(after)) {
        if (after && joins) ends = true;
        return;
      }
      // nor before the first of it
      if (!out.length && !segment.bases.length && !segment.levels.length) {
        return;
      }
      const last = segment.bases[segment.bases.length - 1];
      // the one space of the two either side of an annotation is the base's
      // that came first
      if (ends) trails.set(last, child);
      else if (!isRubyBase(after)) {
        if (!joins) lead = child;
      } else if (joins) trails.set(last, child);
      if (
        segment.levels.length ||
        segment.container ||
        after.style.rubyKind === 'ruby-base-container'
      ) {
        flush([child]);
      } else if (segment.loose && !isRubyBase(after)) {
        segment.bases[segment.bases.length - 1].push(child);
      } else if (segment.bases.length) {
        (segment.spaces[segment.bases.length - 1] ??= []).push(child);
        segment.loose = false;
      }
      return;
    }
    if (isAnnotation(child)) {
      const text = child.style.rubyKind === 'ruby-text';
      const { levels } = segment;
      if (text && segment.open) {
        levels[levels.length - 1].units.push([child]);
        return;
      }
      const units = text ? [[child]] : unitsOf(child, 'ruby-text').units;
      const position = passiveValue(
        (text ? ruby : child).style.passiveInherited,
        'ruby-position',
      );
      const before = levels[levels.length - 1];
      const under =
        before && position.includes('alternate')
          ? before.side === 'over'
          : position.includes('under');
      levels.push({
        units,
        spans: units.length === 1 && !text && !annotationIn(units[0]),
        side: under ? 'under' : 'over',
      });
      segment.open = text;
      return;
    }
    const kind = child.style.rubyKind;
    const container = kind === 'ruby-base-container';
    if (
      segment.levels.length ||
      segment.container ||
      (container && segment.bases.length)
    ) {
      flush([]);
    }
    if (container) {
      const { units, spaces } = unitsOf(child, 'ruby-base');
      segment.bases = units;
      segment.spaces = spaces;
      segment.container = child;
    } else if (kind === 'ruby-base' || !segment.loose) {
      const base = [child];
      if (lead && kind !== 'ruby-base') leads.set(base, lead);
      segment.bases.push(base);
      segment.loose = kind !== 'ruby-base';
    } else {
      segment.bases[segment.bases.length - 1].push(child);
    }
    lead = null;
    ends = false;
  });
  flush([]);

  ruby.children = [];
  for (const box of out) {
    if (box.kind === 'text') unbroken(box);
    ruby.append(box);
  }
  for (const box of made) {
    for (const block of box.children) fixUpOwn(block, anonymous);
  }
}

/** A box's own `ruby-align`. */
function alignOf(box: Box): string {
  return passiveValue(box.style.passiveInherited, 'ruby-align');
}

/**
 * What a base container or an annotation container holds, each a unit to
 * pair: each of its own `kind`, and a run of anything else as one, which is
 * in an anonymous one of that kind (CSS Ruby 1, 2.2). White space between
 * two units is the space after the first, and any at its ends is dropped.
 * The container itself where it is one unit, for its own style to show.
 */
function unitsOf(
  container: Box,
  kind: RubyKind,
): { units: Box[][]; spaces: Box[][] } {
  const units: Box[][] = [];
  const spaces: Box[][] = [];
  let loose = false;
  let pending: Box[] = [];
  for (const child of container.children) {
    if (blankText(child)) {
      if (units.length) pending.push(child);
      continue;
    }
    const own = child.kind === 'inline' && child.style.rubyKind === kind;
    if (!own && loose) {
      units[units.length - 1].push(...pending, child);
    } else {
      if (pending.length) spaces[units.length - 1] = pending;
      units.push([child]);
    }
    pending = [];
    loose = !own;
  }
  if (units.length > 1) return { units, spaces };
  if (units.length) container.children = units[0];
  return { units: [[container]], spaces: [] };
}

/** The `ruby-text` a unit of an annotation level is, or holds alone. */
function annotationIn(unit: readonly Box[]): Box | null {
  let at: Box | undefined = unit.length === 1 ? unit[0] : undefined;
  if (at?.style.rubyKind === 'ruby-text-container') {
    at = at.children.find((child) => child.style.rubyKind === 'ruby-text');
  }
  return at?.style.rubyKind === 'ruby-text' ? at : null;
}

/** Whether an annotation is hidden over its base (CSS Ruby 1, 2.4): its
 *  `visibility` is `collapse`, or its text is its base's, as the kana of a
 *  word annotated letter by letter is. It is paired still, and has no part
 *  in the layout. */
function hiddenOver(unit: readonly Box[], base: readonly Box[]): boolean {
  if ((annotationIn(unit) ?? unit[0]).style.visibility === 'collapse') {
    return true;
  }
  const text = unit.map(textOfBox).join('');
  return text !== '' && text === base.map(textOfBox).join('');
}

/** The text a box and what it holds draw. */
function textOfBox(box: Box): string {
  if (box.kind === 'text') return box.text;
  return box.children.map(textOfBox).join('');
}

/**
 * Leave what a ruby column's base or annotation holds as a line of the
 * column can hold it. Its `<br>`s go, and a line feed its white space keeps
 * is a space: a line breaks between columns and never in one (CSS Ruby 1,
 * 2.2, "suppress line breaks"), and as Gecko has it no more in a base. And
 * its floats are no part of it: a base and an
 * annotation are inline boxes of the paragraph's to a float, which goes to
 * the side of the block the ruby is in (WPT's ruby-float-handling-001), so
 * they go in `floats`, for the ruby to hold ahead of the column.
 */
function intoColumn(box: Box, floats: Box[]): void {
  const leaves = (child: Box): boolean =>
    child.kind === 'break' || child.isFloat;
  if (box.children.some(leaves)) {
    for (const child of box.children) if (child.isFloat) floats.push(child);
    box.children = box.children.filter((child) => !leaves(child));
  }
  for (const child of box.children) {
    if (child.kind === 'inline') intoColumn(child, floats);
    else if (child.kind === 'text') unbroken(child);
  }
}

/** A text with its line feeds as spaces. */
function unbroken(text: Box): void {
  if (text.text.includes('\n')) text.text = text.text.replace(/\n/g, ' ');
}

/** The space that may collapse a ruby base ends in, taken off its last text
 *  into one of its own. Null where it ends in none, or is no more. */
function endSpace(base: Box): Box | null {
  if (base.children.every(onlySpace)) return null;
  let at = base.children[base.children.length - 1];
  while (at?.kind === 'inline') at = at.children[at.children.length - 1];
  if (at?.kind !== 'text' || !at.text.endsWith(' ')) return null;
  const { whiteSpace } = at.style;
  if (whiteSpace !== 'normal' && whiteSpace !== 'nowrap') return null;
  if (at.text === ' ') {
    at.parent!.children.pop();
    return at;
  }
  const space = new Box('text', at.el, at.style);
  space.text = ' ';
  space.textEnd = at.textEnd;
  at.text = at.text.slice(0, -1);
  at.textEnd -= 1;
  space.textStart = at.textEnd;
  return space;
}

/** Whether a box holds white space and nothing else. */
function onlySpace(box: Box): boolean {
  if (box.kind === 'text') return isBlank(box.text);
  return box.kind === 'inline' && box.children.every(onlySpace);
}

/** A base or an annotation that is not in a ruby is in one of its own, an
 *  anonymous ruby (CSS Ruby 1, 2.2): a run of them side by side in one, with
 *  the white space between them, as they would be in a ruby. */
function wrapRubies(box: Box, anonymous: AnonymousStyle): void {
  const children = box.children;
  const own = belongsIn(box);
  box.children = [];
  let ruby: Box | null = null;
  // the white space after what is in it, which is its own only where
  // something more of it follows
  let pending: Box[] = [];
  const close = (): void => {
    if (ruby) fixUpRuby(ruby, anonymous);
    for (const space of pending) box.append(space);
    pending = [];
    ruby = null;
  };
  for (const child of children) {
    if ((isAnnotation(child) || isRubyBase(child)) && !own(child)) {
      if (!ruby) {
        ruby = new Box('inline', null, anonymous(box.style, 'inline'));
        box.append(ruby);
      }
      for (const space of pending) ruby.append(space);
      pending = [];
      ruby.append(child);
    } else if (ruby && blankText(child)) {
      pending.push(child);
    } else {
      close();
      box.append(child);
    }
  }
  close();
}

/** Which of the internal ruby boxes a box holds are where they belong: a
 *  container's own, and what a ruby column was made of. */
function belongsIn(box: Box): (child: Box) => boolean {
  const kind = box.style.rubyKind;
  if (kind === 'ruby-base-container' && box.kind === 'inline') {
    return (child) => child.style.rubyKind === 'ruby-base';
  }
  if (kind === 'ruby-text-container' && box.kind === 'inline') {
    return (child) => child.style.rubyKind === 'ruby-text';
  }
  if (BASE_HOLDERS.has(box)) return isRubyBase;
  if (ANNOTATION_HOLDERS.has(box)) return isAnnotation;
  return () => false;
}

/** The style of a ruby column's base or annotation block: its parent's,
 *  as an anonymous block's, set in the middle of the column but where
 *  `ruby-align` says to start it. One per parent and alignment, and among
 *  the styles the tree's `anonymous` made. */
function rubyBlockStyle(
  anonymous: AnonymousStyle,
  parent: ComputedStyle,
  align: string,
  nowrap = false,
): ComputedStyle {
  let byParent = RUBY_BLOCK_STYLES.get(anonymous);
  if (!byParent) {
    byParent = new WeakMap();
    RUBY_BLOCK_STYLES.set(anonymous, byParent);
  }
  let byAlign = byParent.get(parent);
  if (!byAlign) {
    byAlign = new Map();
    byParent.set(parent, byAlign);
  }
  const key = nowrap ? `${align} nowrap` : align;
  let style = byAlign.get(key);
  if (!style) {
    style = copyStyle(anonymous(parent, 'block'));
    if (nowrap) style.whiteSpace = 'nowrap';
    // `space-between` shares the room out between the content's letters
    // and words, its last line too, as a justified line does
    // (CSS Ruby 1, 4.1); `space-around` is centred, with a share between
    // two and half of one at either end (`RubyColumn.around`)
    if (align === 'space-between') {
      style.textAlign = 'justify';
      style.textAlignLast = 'justify';
    } else style.textAlign = align === 'start' ? 'start' : 'center';
    byAlign.set(key, style);
    (ANONYMOUS_MADE.get(anonymous) as Set<ComputedStyle> | undefined)?.add(
      style,
    );
  }
  return style;
}

const RUBY_BLOCK_STYLES = new WeakMap<
  AnonymousStyle,
  WeakMap<ComputedStyle, Map<string, ComputedStyle>>
>();

/** Whether a text's characters are combined into one upright cell
 *  (`text-combine-upright`), which only a vertical line sets. */
function combinesUpright(style: ComputedStyle): boolean {
  return (
    style.textCombineUpright !== 'none' &&
    (style.writingMode === 'vertical-rl' || style.writingMode === 'vertical-lr')
  );
}
