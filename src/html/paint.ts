// Painting a laid-out document.
//
// Two things make this fast enough to be the answer to "what happens on an
// expose", which is one of the two numbers this component is built around:
//
//  - **Every box carries the bounds of everything it draws**, computed once
//    after layout. A repaint intersects that against `paintDamage()` and
//    skips whole subtrees, so an expose of a 40-pixel strip in a document
//    ten thousand pixels tall touches the handful of boxes that overlap it.
//    Ink bounds rather than the border box, because `overflow: visible` means
//    a child may draw outside its parent and a box-rect test would cull
//    something still on screen.
//  - **A paragraph is one glyph batch.** ntk's `TextLayout.draw` emits every
//    line it holds in a single composite, so paint draws each *layout* once
//    rather than each line — which is why `LineText` records where the
//    layout's origin goes rather than where its line does.
//
// The decorations under and over the glyphs are `src/richtext/runs.ts`'s,
// unchanged: the runs handed to ntk were richtext's `TextRun`s, so what comes
// back on the laid-out lines is exactly what that module already knows how to
// draw.
import { recordFills } from './layout/float-shape.js';
import * as ntk from 'react-x11/ntk';
import {
  PIXMAP_SIDE,
  drawImageAt,
  drawImagePart,
  drawImageSized,
  resampled,
  tooLong,
} from './draw-image.js';
import {
  canFill,
  lineBands,
  paintRunBackgrounds,
  paintRunRules,
} from '../richtext/runs.js';
import type {
  FillContext,
  InkGaps,
  LaidLine,
  LaidRun,
  RuleInsets,
  RuleKind,
} from '../richtext/runs.js';
import {
  autoInsetLength,
  decorationInsetsSeen,
  isAutoInset,
  NO_DECORATION_INSET,
} from './css/decoration-inset.js';
import type { TextRun } from '../richtext/index.js';
import { gaugeFlow, gaugeOf } from './controls.js';
import { controlValue } from './form.js';
import {
  AUTO,
  alphaOf,
  inkColor,
  isTransparent,
  resolve,
} from './css/values.js';
import {
  SCHEME_COLORS,
  blend,
  borderShades,
  fadeColor,
  rgbaOf,
} from './css/color.js';
import type { Len } from './css/values.js';
import type {
  BackgroundClip,
  BackgroundRepeat,
  BorderShape,
  BoxShadow,
  ClipPath,
  ComputedStyle,
  CornerShapes,
  GapRule,
  Gradient,
  GradientStop,
  ImageRepeat,
  LinearGradient,
  MaskComposite,
  MaskMode,
  RadialGradient,
  ConicGradient,
  RepeatMode,
} from './css/style.js';
import {
  CONTAIN_LAYOUT,
  CONTAIN_PAINT,
  CONTAIN_SIZE,
  copyStyle,
  densityOf,
  gradientOf,
  htmlMaskBox,
  masked,
  ROUND_CORNERS,
  scrolls,
  urlImageOf,
  urlOf,
  WILL_CONTAIN,
  WILL_HOLD_FIXED_BOX,
  WILL_STACK,
  WILL_STACK_BOX,
  WILL_STACK_Z,
} from './css/style.js';
import { LARGEST } from './css/calc.js';
import { gradientInInk, lineAngle, stopOffsets } from './css/style.js';
export { lineAngle, stopOffsets };
import { svgTransformMatrix } from './css/shape-animations.js';
import { passiveValue, storedAsWritten } from './css/passive-properties.js';
import { cornerInset, cornerReach, halfCorner } from './css/corner-shape.js';
import {
  pathPolygons,
  shapeEllipse,
  shapePolygons,
  strokeBands,
} from './css/basic-shape.js';
import type { FillRule } from './css/basic-shape.js';
import {
  drawnThrough,
  invert,
  mapRect,
  matrixOf,
  multiply,
  outOfPlane,
  parseTransform,
  transformed,
} from './css/transform.js';
import type { Matrix, Placed } from './css/transform.js';
import {
  inFront,
  invertProjection,
  project,
  projectRect,
  projectionAfter,
  projectionMoved,
  tangentAt,
} from './css/transform3d.js';
import type { Projection } from './css/transform3d.js';
import {
  contained,
  containmentApplies,
  placedMatrix,
  placed3d,
  depth3d,
  threeDParent,
  threeDRootOf,
  preserves3d,
  threeDRoot,
  fragmentMatrix,
  containsOutOfFlow,
  viewBoxOf,
  isInlineLevel,
  relativeOffset,
  translationOf,
  ownBackShown,
  firstLineInk,
} from './layout/block.js';
import {
  clipShifts,
  containingParent,
  cutClipColumns,
  REPEATED,
} from './layout/multicol.js';
import { LEGEND_PLACE, legendsPlaced } from './layout/fieldset.js';
import { ownBorders } from './layout/gutters.js';
import { gapSegments, ruled } from './gap-rules.js';
import type { FlexFrame, RuleEnd, RuleSegment } from './gap-rules.js';
import { ruleValue } from './css/gap-rule.js';
import {
  isScroller,
  ownScroll,
  scrollBarsOf,
  scrollStateOf,
  thumbRect,
  wheelScrolls,
} from './layout/scroll.js';
import type { ScrollBar } from './layout/scroll.js';
import {
  FRAME_ROOTS,
  allUpright,
  frameOf,
  frameTurn,
  framed,
  pageSides,
  pageMargins,
  quarterTurnsOf,
  turnsUp,
  UNFRAMED,
  uprightCells,
} from './layout/writing.js';
import type { UprightCell } from './layout/writing.js';
import {
  annotated,
  BOX_RAISES,
  LINE_BOX_RAISES,
  PADDED_FACES,
  Box,
  CLAMPED,
  CLAMP_ESCAPES,
  CLAMP_CUT,
  CLIPPED_CELLS,
  COLLAPSED_CELLS,
  COLUMN_LINES,
  COLUMN_BOXES,
  COLUMN_PIECES,
  COLUMN_ROWS,
  columned,
  DRAWING_SCALE,
  BROKEN_BY,
  CUT_BLOCKS,
  CUT_PIECES,
  CONTENT_GRADIENTS,
  FADED_BLOCKS,
  GENERATED_FROM,
  PAINT_ORDER,
  INLINE_OFFSETS,
  laidApart,
  MOVED_OFF_LINES,
  SHADOWED_TEXT,
  SHAPE_STYLES,
  SHIFTED_LINES,
  STICKY_SIZES,
  TEXT_RAISES,
  TEXT_SHIFTS,
  TRANSITION_IMAGES,
  TRANSITION_KEYS,
  inlineFade,
  textFade,
} from './layout/boxes.js';
import type {
  AtomicPlacement,
  BoxTree,
  ColumnRow,
  SubtreesBuilt,
  ColumnPiece,
  EdgePlacement,
  ForeignObject,
  LineBox,
  LineText,
  Marker,
  SelectionStyler,
  ShapeStyler,
  MaskTyper,
} from './layout/boxes.js';
import type { SelectionStyle } from './css/cascade.js';
import type { DrawingUnits, ShapeStyle, ShapeStyles } from './css/shapes.js';
import type { Element } from './dom.js';
import {
  imageUrlOf,
  isRootElement,
  localNameOf,
  tagOf,
  topLayerOrder,
  treeGeneration,
} from './dom.js';
import {
  CLIPPED_TEXT,
  ascentOnLine,
  clipBoxOf,
  depthOf,
  fadeRun,
  inklessLayout,
  layoutOffsetOf,
  layoutOffsets,
  layoutTextOf,
  decoratingBoxes,
  OVERLINE_ASCENTS,
  ruleRun,
  EMPHASIS_MARKS,
} from './layout/inline.js';
import { columnArea, tableGrid } from './layout/grid.js';
import type { Cell } from './layout/grid.js';
import {
  SvgDrawing,
  dataDrawing,
  dataElement,
  elementDrawing,
  maskDrawing,
  atDensity,
  concreteSize,
  inlineDrawing,
  noteExternalDocument,
  shapeDocuments,
  shapeMaskImages,
  quotedFamilies,
  svgInherited,
  shapesMaskImage,
  svgImagePlace,
  blendsUnder,
} from './svg.js';
import type {
  DrawingCut,
  ForeignBox,
  DrawingFilter,
  FilterPainter,
  ForeignPainter,
  IntrinsicSize,
  MaskImagePainter,
  PicturePainter,
  SurfaceMaker,
} from './svg.js';
import { maskImageTiles } from './css/shape-masks.js';
import type { CollapsedBorder } from './layout/collapse.js';
import {
  applyMatrices,
  backdropFilter,
  blurPixels,
  colourFilter,
  filterOutsets,
  runsOverPixels,
  stepsKey,
} from './css/filter.js';
import type { ColourFilter, FilterFunction, FilterStep } from './css/filter.js';
import { MATH_GLYPH_DRAWN, MATH_MARKS, mathml } from './layout/math-boxes.js';
import type { FilterStore, Filtered } from './filters.js';
import { runsGraph } from './filters.js';
import {
  compileFilter,
  feImagePixels,
  filterGraphOf,
  filterSignature,
  shiftedFilter,
} from './css/svg-filter.js';
import type { CompiledFilter, StraightPixels } from './css/svg-filter.js';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The context slice painting uses beyond `FillContext`. Everything optional
 *  is missing on the mock backend, where paint is a structural no-op. */
export interface PaintContext extends FillContext {
  beginPath?(): void;
  rect?(x: number, y: number, w: number, h: number): void;
  roundRect?(
    x: number,
    y: number,
    w: number,
    h: number,
    radii: (number | { x: number; y: number })[],
  ): void;
  moveTo?(x: number, y: number): void;
  lineTo?(x: number, y: number): void;
  bezierCurveTo?(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    x: number,
    y: number,
  ): void;
  closePath?(): void;
  ellipse?(
    x: number,
    y: number,
    rx: number,
    ry: number,
    rotation: number,
    start: number,
    end: number,
  ): void;
  fill?(rule?: 'nonzero' | 'evenodd'): void;
  createLinearGradient?(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
  ): { addColorStop(offset: number, color: string): void };
  createRadialGradient?(
    x0: number,
    y0: number,
    r0: number,
    x1: number,
    y1: number,
    r1: number,
  ): { addColorStop(offset: number, color: string): void };
  /** Multiplies the current matrix, which a fill's paint is sampled
   *  through and a path already laid down is not. */
  transform?(
    a: number,
    b: number,
    c: number,
    d: number,
    e: number,
    f: number,
  ): void;
  clip?(rule?: 'nonzero' | 'evenodd'): void;
  /** Canvas shadows: ntk bakes and caches the blur, CoreGraphics draws it. */
  shadowColor?: string;
  shadowBlur?: number;
  shadowOffsetX?: number;
  shadowOffsetY?: number;
  drawImage?(image: unknown, ...args: number[]): void;
  /** Transparent again, where the context draws on a surface. */
  clearRect?(x: number, y: number, width: number, height: number): void;
  /** An image drawn through a 3×3 projection, row-major, in one draw, its
   *  pixel (u, v) where the projection takes it and the matrix then: the
   *  Wayland context's, which interpolates in perspective on the GPU, and
   *  no other's. False, having drawn nothing, where a corner of the image
   *  is behind the viewer (`drawProjected`). */
  drawImageProjected?(image: unknown, matrix: readonly number[]): boolean;
  /** ntk's X11 context has patterns; the Cocoa one does not, and tiles. */
  createPattern?(image: unknown, repetition: string): unknown;
  translate?(x: number, y: number): void;
  /** The context's matrix, and the context's matrix set outright: a clip
   *  laid on the surface's own pixels under a box's (`castOutside`), and
   *  whether a copy lands on them (`gradientStrip`). */
  getTransform?(): {
    a: number;
    b: number;
    c: number;
    d: number;
    e: number;
    f: number;
  };
  setTransform?(
    a: number,
    b: number,
    c: number,
    d: number,
    e: number,
    f: number,
  ): void;
  /** Multiplies the context's matrix: what a transformed box is drawn
   *  through (`paintTransformed`). */
  transform?(
    a: number,
    b: number,
    c: number,
    d: number,
    e: number,
    f: number,
  ): void;
  /** Whether text drawn under a matrix that turns or scales is drawn
   *  turned and scaled, glyphs and all: the native contexts', and not
   *  ntk's, whose glyphs are drawn as they were shaped. */
  scalesText?: boolean;
  /** Whether a surface drawn under an alpha below 1 costs about what it
   *  costs at 1: the macOS context, over a bridge that scales a surface's
   *  pixels by the alpha (react-x11 `fadesSurfacesCheaply`). */
  fadesSurfacesCheaply?: boolean;
  /** What every drawing is multiplied by: an element's `opacity`. */
  globalAlpha?: number;
  /** How a drawing meets what is under it; a value a backend does not
   *  have does not stick, and reads back as the one before. */
  globalCompositeOperation?: string;
  /** Canvas's filter list, which react-x11's native contexts run for the
   *  colour functions, and no other does; a list one does not run does
   *  not stick (`FilterStore`'s `through`). */
  filter?: string;
  /** How an image drawn scaled or turned is resampled, canvas's: the
   *  native contexts' (react-x11 `imageSmoothingQuality`), and not ntk's.
   *  A value a context cannot set does not stick. */
  imageSmoothingQuality?: 'low' | 'medium' | 'high';
}

/** An offscreen surface, as painting uses one. */
export interface Offscreen {
  getContext(kind: '2d'): unknown;
  destroy?(): void;
  /** Its size, where the surface says it (ntk's do). */
  readonly width?: number;
  readonly height?: number;
}

/**
 * Where a box drawn on a surface through its matrix keeps that surface from
 * one paint to the next (`paintSprite`): the element's, which knows which
 * boxes are animating and forgets a surface whose box draws something else
 * now.
 */
export interface SpriteSource {
  /** The surface kept for `box`, drawn at this size under `key`, or null. */
  kept(box: Box, width: number, height: number, key: string): Offscreen | null;
  /** Whether an animation is under way on `box`'s element. */
  animates(box: Box): boolean;
  /** Whether an animation is under way on what the box holds, which paints
   *  it again at each of its frames: it keeps a surface however large. */
  animatesWithin?(box: Box): boolean;
  /** What a kept surface holds that a build since changed, in the
   *  document's coordinates, handed over once (`SpriteStore.carry`). */
  stale?(box: Box): Rect[] | null;
  /** A transparent surface to keep for `box` from now on, to be drawn under
   *  `key` — while it animates, where `animated`, and otherwise until what
   *  it draws changes: null where the surface would not fit, and the box is
   *  drawn for this paint alone. */
  keep(
    box: Box,
    width: number,
    height: number,
    key: string,
    animated: boolean,
  ): Offscreen | null;
  /** The context a kept surface is drawn through, held for its life
   *  (`SpriteStore.context`). Absent, one is made for each draw and
   *  destroyed after it. */
  context?(surface: Offscreen): unknown;
}

/**
 * Draw on a surface kept for a box: through the context its source holds
 * for it, else through one made for this draw and destroyed after it, each
 * draw starting from that context's state as it was. A context made per
 * draw and left — one at each frame of an animation inside the box —
 * stayed on the surface's pixmap for as long as the surface did.
 */
function drawOnKept(
  sprites: SpriteSource,
  surface: Offscreen,
  draw: (ctx: PaintContext) => void,
): void {
  const held = sprites.context?.(surface) as PaintContext | undefined;
  const ctx = held ?? (surface.getContext('2d') as PaintContext);
  ctx.save();
  try {
    draw(ctx);
  } finally {
    ctx.restore();
    if (!held) (ctx as { destroy?(): void }).destroy?.();
  }
}

/**
 * A paint of a drag of the window's edge (`PaintOptions.drag`), which a
 * drag that falls behind it draws cheaper (`HtmlViewNode._behind`), with
 * the document's animations paused: a background image whose size moves
 * with the drag is drawn at the nearest of sizes `SIZE_STEP` apart
 * (`steppedTile`), and a box a paused animation turns or scales from the
 * surface kept for it (`paintTransformed`), so that each is copied at the
 * frames of the drag rather than drawn again.
 */
export interface DragPaint {
  /** Whether the drag is drawn cheaper. */
  readonly cheap: boolean;
  /** Whether a background layer, its tile `width` by `height` now, was
   *  another size at a frame of the drag before: one whose size moves
   *  with it. Asked at every frame, so that it knows. */
  moved(layer: object, width: number, height: number): boolean;
  /** Whether an animation of the box's own is under way, and paused. */
  paused(box: Box): boolean;
  /** Called as anything is drawn cheaper, for the paint once the drag
   *  rests to draw it as at rest. */
  drawn(): void;
}

export interface PaintOptions {
  /** Where the document's origin sits in the window. Scrolling is this. */
  originX: number;
  originY: number;
  /** Device pixels per logical pixel, for the run rules — the two lines
   *  of a double one are a logical pixel apart, not a device one; a rule's
   *  thickness is its style's, in device pixels already. Default 1. */
  scale?: number;
  /** The rectangle being repainted, in window coordinates, or null for all. */
  damage: Rect | null;
  /** The document range the selection covers, in code units, or null, and
   *  the runs in it no selection takes (`BoxTree.unselectable`), which it
   *  leaves unlit. */
  selection: {
    start: number;
    end: number;
    skip?: readonly number[];
    /** Lit over the text's content area alone, as an inline box's
     *  background is, rather than over its line too: a custom highlight's,
     *  which Blink does not grow to the line as it does the selection. */
    contentArea?: boolean;
  } | null;
  selectionColor: string | null;
  /** What the page's selection gives the SVG text elements of a drawing it
   *  holds all the text of, by element (`svgSelectionPaint`): laid over the
   *  drawing's shape styles (`paintSvg`). Absent or null for none. */
  svgSelection?: ((svg: Element) => Map<Element, ShapeStyle> | null) | null;
  /** The custom highlights over the document's text (CSS Highlight API
   *  1), the lowest priority first: each a document range in code units
   *  and its name's `::highlight()` styler. Painted as a selection is,
   *  under it, and only where a rule gives the text a look. */
  highlights?: readonly {
    selection: { start: number; end: number };
    styler: SelectionStyler;
  }[];
  /** The colours the custom highlights lay over each replaced box their
   *  ranges hold whole, the lowest priority first: filled over its content
   *  box once the box's content is painted. Absent where none does. */
  litReplaced?: ReadonlyMap<Box, readonly string[]>;
  /** A decoded image for an element, when the host has one. */
  imageFor(box: Box): unknown | null;
  /** An image as a draw whose longest side is `side` device pixels wants
   *  it: a frame of an animation made no larger than that, where it is
   *  large, and any other image itself. */
  reframe?(image: unknown, side: number): unknown;
  /** What a view transition's old or new image draws (`TRANSITION_IMAGES`):
   *  the element it shows, its border box stretched over `w` by `h` at
   *  (`x`, `y`) and what it draws past its border box with it, under the
   *  paint's damage. Null where there is nothing to draw. */
  transitionImage?(box: Box): TransitionDraw | null;
  /** What a frame's box draws of the document the host mounted over it:
   *  set while a view transition of the document holds the frames, whose
   *  mounts show nothing then, so that what the transition captures and
   *  draws has them in it. It draws the frame's document with its
   *  viewport's corner at (`x`, `y`), in device pixels. */
  framePicture?(
    box: Box,
  ): ((ctx: PaintContext, x: number, y: number) => void) | null;
  /** Which of a scroll container's bars a page's `::-webkit-scrollbar`
   *  hides (`Cascade.scrollbarHidden`). */
  scrollbarHidden?(box: Box): { x: boolean; y: boolean };
  /** Whether the document's scrollbars are classic, laid out beside what
   *  they scroll (`layout/gutters.ts`). */
  classicBars?: boolean;
  /** The `<video>`s a player is mounted over (`media.ts`), which draw no
   *  frame where they have no poster: the player's picture is what goes
   *  there. */
  mounted?: ReadonlySet<Element>;
  /** A decoded `background-image`, with its size in CSS pixels, once it has
   *  arrived. An SVG may lack either dimension. `box` is the box being
   *  painted, where one is (`painting`): what an animated image's next
   *  frame repaints. */
  backgroundImageFor?(
    url: string,
    box: Box | null,
  ): ({ image: unknown } & IntrinsicSize) | null;
  /** Ask for an image only a paint knows is wanted — a mask layer of a
   *  drawing's element, whose styles are worked out as it is first drawn —
   *  for `box`, which its arrival paints again. Never from inside the paint:
   *  the ask is made a microtask later. */
  askImage?(url: string, box: Box, markup?: boolean): void;
  /** Whether an image a paint asked for came to nothing: a drawing's mask
   *  layer of it is left out (`MaskImagePainter.failed`). */
  imageFailed?(url: string): boolean;
  /** Whether a loaded image is the document's to read (`ResourceStore.
   *  readable`): an SVG document a drawing names an element of by a `url()`
   *  is drawn from only where it is. Absent, none is. */
  imageReadable?(url: string): boolean;
  /** The whole element in window coordinates: the canvas the root's
   *  background covers (CSS 2.1 14.2). Absent, the root box is it. */
  canvas?: Rect;
  /** The viewport the document is seen through, in window coordinates:
   *  the scroll pane's, where one scrolls the element. What a fixed
   *  background is placed against (CSS 2.1 14.2.1) and where a fixed box
   *  is drawn (9.6.1), both laid out against the viewport at the
   *  document's top. Absent, the element is it. */
  viewport?: Rect;
  /** @internal Painting a fixed box already moved to the viewport. */
  atViewport?: boolean;
  /** A transparent surface `width` by `height` to draw on and composite
   *  with `drawImage`, the caller's to `destroy` once it has: a masked
   *  element is drawn on one. Null where there is no surface to be had. */
  surface?(width: number, height: number): Offscreen | null;
  /** A drawing made once for its key on a surface `width` by `height` and
   *  kept, to be drawn with `drawImage`: a blurred shadow, whose blur is
   *  the cost. Null where there is no surface to be had. */
  cached?(
    key: string,
    width: number,
    height: number,
    draw: (ctx: PaintContext) => void,
  ): unknown;
  /** A block of a small background image's tiles, made for its key on a
   *  surface `width` by `height` and kept, to be drawn with `drawImage`
   *  (`tileBlock`). Null where there is no surface to be had. */
  tilesKept?(
    key: string,
    width: number,
    height: number,
    draw: (ctx: PaintContext) => void,
  ): unknown;
  /** An SVG image's raster at a size, or a raster image's at another than
   *  its own, made for its key on a surface `width` by `height` and kept,
   *  to be drawn with `drawImage` (`drawSvg`, `drawRaster`); null where it
   *  is not kept, and the image is drawn itself. */
  drawingKept?(
    key: string,
    width: number,
    height: number,
    draw: (ctx: PaintContext) => void,
  ): unknown;
  /** Surfaces kept from one paint to the next for the boxes whose
   *  transform is animating (`paintSprite`). Absent, each paint draws such
   *  a box again. */
  sprites?: SpriteSource | null;
  /** Where a filtered box's pixels are kept from one paint to the next,
   *  read back and run through its colour functions (`paintFiltered`).
   *  Absent, a filter's colour functions are not drawn. */
  filters?: FilterStore | null;
  /** On a context that draws nothing, to ask what a drawing fills
   *  (`svgDraws`): nothing the document keeps is asked for or changed. */
  recording?: boolean;
  /** An element of an inline drawing's bounding box, in its user units
   *  (`svg-geometry.ts`'s `bboxOf`): what a `<filter>`'s units are of. */
  svgBox?:
    | ((
        el: Element,
      ) => { x: number; y: number; width: number; height: number } | null)
    | null;
  /** The boxes a presenter has on layers of their own (`src/html/sprites.ts`):
   *  each is a hole in the document, it and all it holds, where the layer
   *  shows through. */
  lifted?: ReadonlySet<Box> | null;
  /** The boxes whose outer shadows a presenter draws on a layer of their
   *  own (`shadowPartOf`): the document draws the box, but not them. */
  shadowless?: ReadonlySet<Box> | null;
  /** Set while the window's edge is dragged (`liveResizing`). */
  drag?: DragPaint | null;
  /** Leave the canvas unpainted: a view transition has captured the root
   *  element, whose image its tree draws it in. With `groundCanvas`, the
   *  `Canvas` colour is still filled under it all, where the root's image
   *  need not reach. */
  noCanvas?: boolean;
  /** Fill the canvas in its scheme's `Canvas` colour under all of it: the
   *  root element's image in a view transition, which is opaque as a
   *  browser's window is (CSS View Transitions 1, 3.5), but for a frame's
   *  document, whose canvas is transparent. */
  groundCanvas?: boolean;
  /** The colour scheme of the element it is embedded in, where it is a
   *  frame's document (`groundScheme`). */
  embedderScheme?: 'light' | 'dark';
  /** The boxes of the elements a view transition captured (CSS View
   *  Transitions 1, 3.5): each is drawn in its image in the transition's
   *  tree, it and all it holds, and is a hole where it is laid out — a
   *  layer in it that a context outside it paints too. */
  captured?: ReadonlySet<Box> | null;
  /** @internal The boxes of the 3D rendering context being painted that
   *  its root paints sorted by depth (`paint3d`), and the boxes they are in
   *  leave out where they stand. */
  hoisted?: ReadonlySet<Box> | null;
  /** @internal The box a capture paints (`paintCapture`), which the
   *  boxes around it do not leave out of it. */
  captureTop?: Box | null;
  /** @internal The box whose background went to the canvas instead. */
  canvasSource?: Box | null;
  /** @internal What a box with a `backdrop-filter` paints what is behind
   *  it from (`paintBackdrop`). */
  backdrop?: BackdropPaint;
  /** Set where a filter's group is painted to be read (`filteredFor`): a
   *  backdrop in it whose own read is still on its way says so, and the
   *  group takes no read without it (`backdropPending`). */
  groupRead?: { pending: boolean };
  /** A box whose picture changes at every frame and the state that keeps
   *  what is painted over it from one paint to the next
   *  (`RetainedForeground`): once a paint has found that nothing but the
   *  box changed twice running, that is drawn from a surface and not
   *  painted again. */
  retain?: RetainRequest;
  /** @internal The box a paint draws nothing before, which makes what is
   *  over it (`retainedForeground`). */
  skip?: SkipUntil | null;
  /** @internal The box a paint draws nothing after once it is painted,
   *  what is over it being drawn from a surface (`retainedForeground`). */
  hold?: Hold | null;
  /** @internal A block-level replaced box whose background and borders
   *  the flow's first pass drew (`blockReplaced`), which its content's
   *  pass leaves out. */
  ownPainted?: Box;
  /** @internal Where the surface being painted on is in the window, for
   *  one painted on a surface of its own (`onSurface`). */
  surfaceX?: number;
  surfaceY?: number;
  /** @internal The boxes clipping what is being painted, outermost first. */
  clips?: ClipLevel[];
  /** @internal Whether the tree has a layer below the flow (`hoistNegative`). */
  negative?: boolean;
  /** @internal The tree's boxes fixed to the viewport (`FIXED_BOXES`). */
  fixed?: readonly Box[] | null;
  /** @internal Each box's `::selection`, where a rule styles one
   *  (`BoxTree.selectionStyler`). */
  selectionStyler?: SelectionStyler | null;
  /** @internal What the rules give the shapes in each drawing, where one
   *  could reach any (`BoxTree.shapeStyler`). */
  shapeStyler?: ShapeStyler | null;
  /** A `<mask>`'s `mask-type` as the rules give it (`BoxTree.maskType`). */
  maskType?: MaskTyper | null;
  /** @internal What a `rem` and a `vw` in a drawing's geometry are of
   *  (`BoxTree.drawingUnits`). */
  drawingUnits?: (() => DrawingUnits) | null;
  /** @internal The HTML of the tree's `<foreignObject>`s, where it has
   *  any (`BoxTree.foreign`), which its drawings paint (`paintForeign`). */
  foreign?: ReadonlyMap<Element, ForeignObject> | null;
  /** @internal The matrix the context draws through, from the coordinates
   *  being painted in to the window's, inside a box drawn through its
   *  transform (`paintTransformed`): what a shadow's offset and blur, which
   *  a context takes in the window's coordinates, are carried out through
   *  (`aside`). Absent, the two are one. */
  matrix?: Matrix;
  /** A layout laid out again from what it was made from, with each
   *  stretch of its text in a colour (`recolouredLayout`); null where it
   *  cannot be, or comes out another shape. What a highlight's colour is
   *  drawn with on an engine whose layout is no ntk's (`drawRecolored`). */
  recolour?:
    | ((
        layout: LineText['layout'],
        stretches: readonly { from: number; to: number; color: string }[],
      ) => LineText['layout'] | null)
    | null;
}

/**
 * The bounds of everything a box and its descendants draw, in document
 * coordinates, into `boundsX`…, with the text `position: relative` moved off
 * its lines where `moved` says there is some. Computed once per layout; the paint pass
 * reads it. Returns how far down the box's content reaches, for the
 * document's height — handed up rather than kept on every box, where
 * writing it and reading it back cost this walk a fifth of its time.
 */
/**
 * How far down an out-of-flow box's scrollable overflow reaches: its border
 * box, and what it holds where it does not clip it (`computePaintBounds`),
 * which the box it is in does not take in and the document does
 * (`layoutDocument`).
 */
export const OUT_OF_FLOW_REACH = new WeakMap<Box, number>();

/**
 * How far above and below a block's lines its inline content draws, at
 * most, by the array its lines are: glyphs taller than a `line-height` under
 * their face's height, and an atomic's ink past the line it is on. The
 * slack a paint's cull of the lines takes on top of their own rows
 * (`paintLines`); none for the lines of almost every block, whose content
 * is inside them.
 */
const LINE_INK = new WeakMap<
  readonly LineBox[],
  { above: number; below: number }
>();

/**
 * For a box painted through a matrix (`placedMatrix`), the bounds of what
 * it and its descendants draw before the matrix is applied: what
 * `boundsX`… would have been, which are where it puts them. The paint
 * inside the box, and a point taken back into it, are in these.
 */
const UNTRANSFORMED = new WeakMap<Box, Rect>();

/** The ink of a filtered box cut to a `clip-path`, before the path cuts
 *  it: what the filter runs over (`filteredFor`), since the path cuts what
 *  the filter made (`drawFiltered`), and a path that moves leaves what it
 *  made as it was. In the box's own coordinates, as `UNTRANSFORMED`'s. */
const FILTERED_INK = new WeakMap<Box, Rect>();

/** The bounds of what a box painted through a matrix draws, in its own
 *  coordinates: asked of a box `placedMatrix` answers for, whose entry the
 *  last `computePaintBounds` wrote. */
export function ownBounds(box: Box): Rect {
  return (
    UNTRANSFORMED.get(box) ?? {
      x: box.boundsX,
      y: box.boundsY,
      width: box.boundsWidth,
      height: box.boundsHeight,
    }
  );
}

/**
 * The ink bounds above, of a box and all it holds (`boundsOf`). Given
 * `kept`, by a layout that kept blocks, the ink of a block nothing in which
 * was laid out or moved is kept from the walk before (`frontierBounds`);
 * without it none is, and every record of before is stale from then on
 * (`INK_EPOCHS`).
 */
export function computePaintBounds(
  box: Box,
  moved = false,
  kept?: KeptInk,
): number {
  let root = box;
  while (root.parent) root = root.parent;
  let epoch = INK_EPOCHS.get(root) ?? 0;
  // a walk that keeps none of the ink it found before works out ink
  // that ink may have been found from, and no record of before is kept
  if (!kept) INK_EPOCHS.set(root, (epoch += 1));
  return boundsOf(box, moved, kept ? { ...kept, epoch } : null, false, false);
}

/**
 * What a layout that kept blocks an earlier one laid out hands the walk of
 * the ink after it (`computePaintBounds`), which keeps the ink of what was
 * not laid out and was not moved: the boxes the passes after its flow
 * moved something in (`moves`, `Blockers.moved` in `layout/block.ts`), and
 * the blocks it kept (`kept`, `LayoutContext.reused`).
 */
export interface KeptInk {
  moves: ReadonlySet<Box>;
  kept: ReadonlySet<Box>;
}

/**
 * The ink a walk found of a block that nothing the passes after a flow
 * move is in (`KeptInk.moves`) — one the walk reached from a box it walked
 * because something in it moved — where its border box was, and how far
 * it reached (`boundsOf`'s answer): what a later walk keeps, where the
 * block is still where it was and a layout kept it or a block it is in,
 * and nothing has worked ink out since but the walks that keep it
 * (`INK_EPOCHS`). Nothing a layout keeps moves in the block, and nothing
 * else moves anything in it without a walk of the whole tree, which marks
 * the record stale, or of what moved (`boundsAfterMove`), around which no
 * record is read and in which one goes by itself as the block moves. A bare
 * layout of joshwcomeau.com's article walked its 3,380 boxes for ink that
 * came out as it was.
 */
interface KeptBlockInk {
  x: number;
  y: number;
  width: number;
  height: number;
  reach: number;
  epoch: number;
}

const KEPT_INK = new WeakMap<Box, KeptBlockInk>();

/** How many blocks' ink walks have kept (`frontierBounds`), for a test to
 *  say that some was. */
let inkKeptCount = 0;
export function inkKept(): number {
  return inkKeptCount;
}

/** How many boxes walks of the ink have worked out (`boundsOf`), for a test
 *  to count what a change walks. */
let inkWalkedCount = 0;
export function inkWalked(): number {
  return inkWalkedCount;
}

/** How many walks of each tree's ink, by its root box, kept none of the
 *  ink before (`computePaintBounds` with no `KeptInk`): a record of a
 *  block's ink (`KEPT_INK`) is kept only by the walks after it until one
 *  does. */
const INK_EPOCHS = new WeakMap<Box, number>();

/** The ink a walk keeps from before, and of what: `computePaintBounds`'
 *  `KeptInk`, with the walk's `INK_EPOCHS`. */
interface HeldInk extends KeptInk {
  epoch: number;
}

/**
 * `boundsOf` a box that nothing in moves after a flow, reached from one
 * something in which moves (`HeldInk.moves`): the ink it had, where a
 * layout kept it or a block it is in (`inKept`), its border box is where it
 * was, and no sticky box moves it (`sticky`), which a scroll of the pane
 * places again with no walk of the tree (`boundsAfterMove`); else worked
 * out, and recorded. Never an inline box, whose ink is its block's lines',
 * and which casts onto them for the walk of its block (`LINE_CASTS`).
 */
function frontierBounds(
  box: Box,
  moved: boolean,
  held: HeldInk,
  inKept: boolean,
  sticky: boolean,
): number {
  if (sticky || box.kind === 'inline') {
    return boundsOf(box, moved, null, false, false);
  }
  const was = KEPT_INK.get(box);
  if (
    was !== undefined &&
    was.epoch === held.epoch &&
    (inKept || held.kept.has(box)) &&
    was.x === box.x &&
    was.y === box.y &&
    was.width === box.width &&
    was.height === box.height
  ) {
    inkKeptCount += 1;
    return was.reach;
  }
  // and down from one that was laid out, as far as the blocks the layout
  // kept in it, whose records stand: nothing in it moves after the flow,
  // so each block under it is a frontier as much as it is. Walked with
  // nothing held, a menu shown in a page's header walked every box of the
  // page, the header's parent being laid out again around it.
  const reach = boundsOf(box, moved, held, inKept, false);
  if (was === undefined) {
    KEPT_INK.set(box, {
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      reach,
      epoch: held.epoch,
    });
  } else {
    was.x = box.x;
    was.y = box.y;
    was.width = box.width;
    was.height = box.height;
    was.reach = reach;
    was.epoch = held.epoch;
  }
  return reach;
}

function boundsOf(
  box: Box,
  moved: boolean,
  held: HeldInk | null,
  inKept: boolean,
  sticky: boolean,
): number {
  inkWalkedCount += 1;
  // A box with no rectangle of its own gives only what it holds: nothing,
  // until a child with bounds is met.
  const own = hasRect(box);
  let x1 = own ? box.x : Infinity;
  let y1 = own ? box.y : Infinity;
  let x2 = own ? box.x + box.width : -Infinity;
  let y2 = own ? box.y + box.height : -Infinity;
  // the border box and the bounds of what it holds, which a `<filter>`'s
  // region is a fraction of (`FILTER_REFERENCE`)
  const referenced = own && filterNamesGraph(box);
  let rx1 = x1;
  let ry1 = y1;
  let rx2 = x2;
  let ry2 = y2;
  // How far down the content reaches, for the document's height: the
  // border box, and every box and line under it, but not past a box that
  // clips what it holds — where the scrollable overflow ends. Out-of-flow
  // boxes are the layout's to count. A border box of no area reaches
  // nowhere, as a browser has it (Blink's `ScrollableOverflowCalculator`
  // adds no empty rect): the empty blocks a design leaves at its end,
  // below the last one's bottom margin, made the page that margin taller
  const empty = own && !(box.width > 0 && box.height > 0);
  let bottom = empty ? -Infinity : y2;
  // A shadow is ink past the box, and no overflow: a repaint of the strip
  // under a card has to reach the card, and the document is no taller.
  const shadows = own ? box.style.boxShadow : null;
  if (shadows) {
    const out = shadowOutsets(shadows);
    x1 -= out.left;
    y1 -= out.top;
    x2 += out.right;
    y2 += out.bottom;
  }
  // and so is what an inline drawing that shows its overflow paints past
  // its box: a flow editor's edges, each in an `<svg>` of the default size
  // at the corner of the graph
  if (own && box.replaced === 'svg') {
    const drawn = drawingOverflow(box);
    if (drawn) {
      x1 = Math.min(x1, drawn.x);
      y1 = Math.min(y1, drawn.y);
      x2 = Math.max(x2, drawn.x + drawn.width);
      y2 = Math.max(y2, drawn.y + drawn.height);
    }
  }
  // and so is a picture that shows what it draws past its box
  if (own && (box.replaced === 'image' || box.replaced === 'frame')) {
    const drawn = replacedOverflow(box);
    if (drawn) {
      x1 = Math.min(x1, drawn.x);
      y1 = Math.min(y1, drawn.y);
      x2 = Math.max(x2, drawn.x + drawn.w);
      y2 = Math.max(y2, drawn.y + drawn.h);
    }
  }
  // and so is an outline
  if (own && box.style.outlineStyle !== 'none') {
    const [gx, gy] = outlineGrowth(box.style, box.width, box.height);
    const rx = Math.max(0, gx);
    const ry = Math.max(0, gy);
    x1 = Math.min(x1, box.x - rx);
    y1 = Math.min(y1, box.y - ry);
    x2 = Math.max(x2, box.x + box.width + rx);
    y2 = Math.max(y2, box.y + box.height + ry);
  }
  // and a border drawn as a shape, which may reach past the border box,
  // with the shadows cast from it
  if (own && box.style.borderShape) {
    const b = shapedBorder(box, DOCUMENT).bounds;
    const out = shadows ? shadowOutsets(shadows) : null;
    x1 = Math.min(x1, b.x - (out?.left ?? 0));
    y1 = Math.min(y1, b.y - (out?.top ?? 0));
    x2 = Math.max(x2, b.x + b.width + (out?.right ?? 0));
    y2 = Math.max(y2, b.y + b.height + (out?.bottom ?? 0));
  }
  // An inline box's fragments are boxes on the lines they are on, and its
  // padding and border reach above and below those lines: they count in
  // the scrollable overflow of the block it is in (CSS Overflow 3, 2.2) —
  // Blink adds each inline box fragment's border box
  // (`ScrollableOverflowCalculator::AddItemsInternal`). Design 150's footer
  // links, 50px of padding under their text, made Chrome's page 19px
  // taller than the box they end. Only a box with padding or a border
  // above or below its text can reach past its lines. And the shadows its
  // fragments cast are ink past them, as a block's are, and no overflow:
  // a repaint of the strip under a link's has to reach it, and so does
  // the cull of the lines it is under (`LINE_CASTS`). So does the outline
  // each fragment draws round itself (`paintOutline`): a link's focus ring
  // stands a pixel or two past its text, and a focus restyled in place
  // repainted the block's ink and left the ring's top and bottom undrawn.
  if (box.kind === 'inline') {
    const padded =
      box.padTop + box.padBottom + box.borderTop + box.borderBottom > 0;
    const shadows = box.style.boxShadow;
    const out = inlineInkOutsets(box.style, shadows);
    const reach = paintsApart(box)
      ? apartReach(box, out)
      : padded || out
        ? inlineFragmentsReach(box, out)
        : null;
    if (reach) {
      x1 = Math.min(x1, reach.x1 - (out?.left ?? 0));
      y1 = Math.min(y1, reach.y1 - (out?.top ?? 0));
      x2 = Math.max(x2, reach.x2 + (out?.right ?? 0));
      y2 = Math.max(y2, reach.y2 + (out?.bottom ?? 0));
      if (padded) bottom = Math.max(bottom, reach.y2);
    }
    // a sticky one has a rect, its lines', which stands where it is held:
    // what a pane's scroll is told it does not copy with the text
    // (`viewportFixedRects`), and what is asked what is over a mount
    const held =
      box.style.position === 'sticky' ? STICKY_SIZES.get(box) : undefined;
    // and a box of no area reaches nowhere: a span of collapsed spaces
    if (held && held.width > 0 && held.height > 0) {
      x1 = Math.min(x1, box.x);
      y1 = Math.min(y1, box.y);
      x2 = Math.max(x2, box.x + held.width);
      y2 = Math.max(y2, box.y + held.height);
    }
  }
  const lines = box.lines;
  // what the inline boxes on its lines cast past them, which they say
  // again as they are walked below
  if (lines && CAST_LINES.has(lines)) {
    CAST_LINES.delete(lines);
    for (const line of lines) LINE_CASTS.delete(line);
  }
  // and the shadows its text casts, as far past the text as they fall: an
  // expose of the strip they fall in, or a hover that fades them, has to
  // reach them
  const cast = lines ? textShadowReach(box) : null;
  if (lines) {
    let tallest = 0;
    for (const line of lines) {
      x1 = Math.min(x1, line.x - (cast?.left ?? 0));
      y1 = Math.min(y1, line.y);
      x2 = Math.max(x2, line.x + line.width + (cast?.right ?? 0));
      y2 = Math.max(y2, line.y + line.height);
      tallest = Math.max(tallest, line.height);
      if (moved && SHIFTED_LINES.has(line)) {
        // text `position: relative` moved off its line
        for (const text of line.texts) {
          const natural = text.layout.lines[text.layoutLine];
          if (!natural) continue;
          const x = text.drawX + natural.x;
          const y = text.drawY + natural.y;
          x1 = Math.min(x1, x);
          y1 = Math.min(y1, y);
          x2 = Math.max(x2, x + natural.width);
          y2 = Math.max(y2, y + natural.height);
        }
      }
    }
    box.maxLineHeight = tallest;
    if (lines.length) {
      const last = lines[lines.length - 1];
      bottom = Math.max(bottom, last.y + last.height);
    }
  }
  const marker = box.marker;
  const drawn = marker?.image ?? marker?.layout;
  if (marker && drawn) {
    // The marker hangs in the padding to the left of the content, so it is
    // outside the border box and has to widen the ink bounds or a repaint
    // clipped to a narrow strip drops it.
    x1 = Math.min(x1, marker.x);
    y1 = Math.min(y1, marker.y);
    x2 = Math.max(x2, marker.x + drawn.width);
    y2 = Math.max(y2, marker.y + drawn.height);
  }
  for (const child of box.children) {
    if (child.kind === 'text' || child.kind === 'break') continue;
    // past a clamp point: nothing drawn, and no overflow (CSS Overflow 4,
    // 5.3.1)
    if (CLAMPED.has(child)) {
      child.boundsX = Infinity;
      child.boundsY = Infinity;
      child.boundsWidth = 0;
      child.boundsHeight = 0;
      // but for what it holds that the clamp does not hide, which reaches
      // as far as it is drawn
      for (const escaped of CLAMP_ESCAPES.get(child) ?? []) {
        OUT_OF_FLOW_REACH.set(
          escaped,
          boundsOf(escaped, moved, null, false, false),
        );
        if (escaped.boundsY === Infinity) continue;
        x1 = Math.min(x1, escaped.boundsX);
        y1 = Math.min(y1, escaped.boundsY);
        x2 = Math.max(x2, escaped.boundsX + escaped.boundsWidth);
        y2 = Math.max(y2, escaped.boundsY + escaped.boundsHeight);
      }
      continue;
    }
    const reach =
      held === null
        ? boundsOf(child, moved, null, false, false)
        : held.moves.has(child)
          ? boundsOf(
              child,
              moved,
              held,
              inKept || held.kept.has(child),
              sticky || child.style.position === 'sticky',
            )
          : frontierBounds(child, moved, held, inKept, sticky);
    if (!child.outOfFlow) bottom = Math.max(bottom, reach);
    else OUT_OF_FLOW_REACH.set(child, reach);
    if (child.boundsY === Infinity) continue;
    x1 = Math.min(x1, child.boundsX);
    y1 = Math.min(y1, child.boundsY);
    x2 = Math.max(x2, child.boundsX + child.boundsWidth);
    y2 = Math.max(y2, child.boundsY + child.boundsHeight);
    if (referenced) {
      rx1 = Math.min(rx1, child.boundsX);
      ry1 = Math.min(ry1, child.boundsY);
      rx2 = Math.max(rx2, child.boundsX + child.boundsWidth);
      ry2 = Math.max(ry2, child.boundsY + child.boundsHeight);
    }
  }
  if (referenced) {
    FILTER_REFERENCE.set(box, {
      x: rx1 - box.x,
      y: ry1 - box.y,
      width: rx2 - rx1,
      height: ry2 - ry1,
    });
  } else FILTER_REFERENCE.delete(box);
  // An atomic on a line is the box's, or an inline box's in it, so the walk
  // above has its bounds already: walked from its line as well, an
  // inline-block in an inline-block was walked twice a level, and twenty of
  // them took seventy milliseconds a layout.
  //
  // And a line's text is drawn from its face's ascent above the baseline to
  // its descent below, its content area (CSS 2.1 10.6.1), which is past the
  // line box wherever `line-height` is under the face's height: a line box
  // is its line-height, whatever its glyphs are. Zen Garden 215's 91px title
  // sits on the 20px lines its body's `line-height: 1.25em` gave it, as a
  // length, and hangs 40px above them and 40px below — ink that a repaint
  // of those rows has to reach, where the lines alone do not.
  let above = 0;
  let below = 0;
  if (lines) {
    const movedOff = MOVED_OFF_LINES.get(lines);
    for (const line of lines) {
      let top = line.y;
      let bottom = line.y + line.height;
      for (const placed of line.atomics) {
        const atomic = placed.box;
        if (atomic.boundsY === Infinity) continue;
        x1 = Math.min(x1, atomic.boundsX);
        y1 = Math.min(y1, atomic.boundsY);
        x2 = Math.max(x2, atomic.boundsX + atomic.boundsWidth);
        y2 = Math.max(y2, atomic.boundsY + atomic.boundsHeight);
        top = Math.min(top, atomic.boundsY);
        bottom = Math.max(bottom, atomic.boundsY + atomic.boundsHeight);
      }
      // and the shadows its inline boxes cast past it
      const casts = LINE_CASTS.get(line);
      if (casts) {
        top = Math.min(top, casts.top);
        bottom = Math.max(bottom, casts.bottom);
      }
      // what `position: relative` moved off a line the cull finds on its
      // own (`reachedOff`), wherever it went
      if (movedOff?.has(line)) continue;
      for (const text of line.texts) {
        const natural = text.layout.lines[text.layoutLine];
        if (!natural) continue;
        const baseline = text.drawY + natural.baseline;
        // its emphasis marks, which the line makes no room for
        const marks = annotated.any ? EMPHASIS_MARKS.get(text) : undefined;
        if (marks) {
          for (const mark of marks) {
            const from = text.drawY + mark.y;
            top = Math.min(top, from - (cast?.top ?? 0));
            bottom = Math.max(
              bottom,
              from + mark.layout.height + (cast?.bottom ?? 0),
            );
          }
        }
        top = Math.min(
          top,
          baseline - (natural.ascent ?? 0) - (cast?.top ?? 0),
        );
        bottom = Math.max(
          bottom,
          baseline + (natural.descent ?? 0) + (cast?.bottom ?? 0),
        );
        // and an underline `text-underline-offset` puts past them, which is
        // ink as the glyphs are: a frame a vertical flow is turned in is
        // painted on a surface its bounds size, and cut such a rule off
        for (const run of natural.runs) {
          const span = run.span;
          if (!span?.underline || span.underlineOffset === undefined) continue;
          const at = baseline + span.underlineOffset;
          const thick = Math.max(2, Math.ceil(span.underlineThickness ?? 0));
          top = Math.min(top, at);
          bottom = Math.max(bottom, at + thick);
        }
        // and an overline, which grows up from the top of the ascent
        for (const run of natural.runs) {
          const span = run.span;
          if (!span?.overline) continue;
          const thick = Math.max(1, Math.ceil(span.overlineThickness ?? 1));
          const ascent = span.overlineAscent ?? natural.ascent ?? 0;
          top = Math.min(top, baseline - ascent - 2 * thick - 1);
        }
        // and the lines of the elements around those that say them
        const rules = natural.runs.some(runDecorated)
          ? coveredRules(text, natural.runs, box)
          : null;
        for (const [rule, setter] of rules ?? []) {
          const on =
            baseline + (TEXT_RAISES.has(text) ? ruleDrop(text, setter) : 0);
          if (rule.underline) {
            const at = on + (rule.underlineOffset ?? 0);
            top = Math.min(top, at);
            bottom = Math.max(
              bottom,
              at + Math.max(2, Math.ceil(rule.underlineThickness ?? 0)),
            );
          }
          if (rule.overline) {
            const thick = Math.max(1, Math.ceil(rule.overlineThickness ?? 1));
            const ascent = rule.overlineAscent ?? natural.ascent ?? 0;
            top = Math.min(top, on - ascent - 2 * thick - 1);
          }
        }
        // and a rule a negative `text-decoration-inset` draws past the text
        // at either end (`ruleInsets`), which is ink as the text is: a
        // change that takes such a rule away or adds one repainted only as
        // far as the text, and left a stub of the old rule beside it or cut
        // the new one there (css-text-decor/invalidation/text-decoration-
        // inset-invalidation)
        if (decorationInsetsSeen()) {
          const past = insetReach(text, natural.runs, lines);
          if (past > 0) {
            const left = text.drawX + natural.x;
            x1 = Math.min(x1, left - past);
            x2 = Math.max(x2, left + natural.width + past);
          }
        }
      }
      if (top < line.y) {
        y1 = Math.min(y1, top);
        above = Math.max(above, line.y - top);
      }
      if (bottom > line.y + line.height) {
        y2 = Math.max(y2, bottom);
        below = Math.max(below, bottom - line.y - line.height);
      }
    }
  }
  if (lines && (above > 0 || below > 0)) LINE_INK.set(lines, { above, below });
  else if (lines) LINE_INK.delete(lines);
  // a filter's blur draws the box and all it holds past where they are, and
  // that is ink and no overflow: a repaint of the strip a glow falls in has
  // to reach the box, as a shadow's does, and the surface the box is
  // filtered on has to hold it (`filteredFor`). The filter comes before a
  // clip path and a transform (Filter Effects 1, 2), so it is reached
  // before they cut and move it.
  // — or what an inline box has on its lines, filtered at its turn
  const filtered =
    x1 !== Infinity &&
    box.style.filter !== null &&
    (own || (box.kind === 'inline' && paintsApart(box)));
  const outsets = filtered ? filterOutsets(box.style.filter) : null;
  if (outsets) {
    x1 -= outsets.left;
    y1 -= outsets.top;
    x2 += outsets.right;
    y2 += outsets.bottom;
  }
  // and a `<filter>` draws all of its region, which reaches past the box
  // by a tenth of it each way where it says nothing (Filter Effects 1, 9.5)
  const graphs = filtered
    ? filterGraphsOf(box, box.style.filter!, box.x, box.y)
    : null;
  if (graphs) {
    for (const graph of graphs) {
      const r = graph.region;
      x1 = Math.min(x1, r.x);
      y1 = Math.min(y1, r.y);
      x2 = Math.max(x2, r.x + r.width);
      y2 = Math.max(y2, r.y + r.height);
    }
  }
  // a `clip-path` cuts the box and all it holds: no ink past the path, and
  // none where it leaves nothing — though the scrollable overflow is what
  // it was, as a browser has it, which is why a page that hides a box with
  // one makes it a pixel square as well
  if (own && box.style.clipPath && box.style.filter && x1 !== Infinity) {
    FILTERED_INK.set(box, { x: x1, y: y1, width: x2 - x1, height: y2 - y1 });
  } else if (own) FILTERED_INK.delete(box);
  if (own && box.style.clipPath) {
    const { rect } = clipPathOf(box, DOCUMENT);
    x1 = Math.max(x1, rect.x);
    y1 = Math.max(y1, rect.y);
    x2 = Math.min(x2, rect.x + rect.w);
    y2 = Math.min(y2, rect.y + rect.h);
    if (!(x2 > x1 && y2 > y1)) x1 = Infinity;
  }
  // A box that turns, scales or skews draws what it holds through its
  // matrix (`paintTransformed`): its ink is where that puts it, the
  // rectangle around the one it would have filled, and the one it would
  // have filled is kept for the paint inside it, which is in its own
  // coordinates. One flattened to nothing draws nothing.
  // What is kept is let go of where the box draws through no matrix now: a
  // box that turned and stopped is drawn where it is laid out, and kept,
  // what it drew while turned was read as its ink inside the matrix it no
  // longer has (`ownBounds`). chrome.dev's hero pictures, which a scroll
  // turns and turns back, were rastered from where they had been the last
  // time they turned, lower down the window, once the scroll came back.
  const matrix = own ? placedMatrix(box) : null;
  if (own && !(matrix && x1 !== Infinity)) UNTRANSFORMED.delete(box);
  if (matrix && x1 !== Infinity) {
    UNTRANSFORMED.set(box, { x: x1, y: y1, width: x2 - x1, height: y2 - y1 });
    if (invert(matrix)) {
      // no further than a length reaches (`LARGEST`): a page's
      // `scale(1e30)` is a box as large as a browser holds one, and no
      // larger
      const to = mapRect(matrix, x1, y1, x2 - x1, y2 - y1);
      x1 = Math.max(to.x, -LARGEST);
      y1 = Math.max(to.y, -LARGEST);
      x2 = Math.min(to.x + to.width, LARGEST);
      y2 = Math.min(to.y + to.height, LARGEST);
    } else x1 = Infinity;
  }
  if (x1 === Infinity) {
    // nothing to draw: no damage meets it, and no parent takes it in
    box.boundsX = Infinity;
    box.boundsY = Infinity;
    box.boundsWidth = 0;
    box.boundsHeight = 0;
  } else {
    box.boundsX = x1;
    box.boundsY = y1;
    box.boundsWidth = x2 - x1;
    box.boundsHeight = y2 - y1;
  }
  buildChildIndexes(box);
  // A box with no rectangle reaches as far as what it holds, and no
  // further: its `y` and `height` were never laid out, but moving a laid
  // out subtree (`translate`) moves them with the rest, so they add up
  // across passes. A flex item laid out at one width and then another had a
  // link in it reach a document's height below its end.
  if (!own) return bottom;
  // whether the box clips only matters where its content reaches past it,
  // and its style is one more object a walk of every box would read. The
  // same answer as the clip it is painted under (`clipsOverflow`), so paint
  // containment, which clips as `overflow: clip` does, ends the reach too —
  // and layout containment, past which all is ink (CSS Containment 2, 3.3)
  const end = empty ? -Infinity : box.y + box.height;
  const reach =
    bottom > end && !clipsOverflow(box) && !contained(box, CONTAIN_LAYOUT)
      ? bottom
      : end;
  // the scrollable overflow of a transformed box is where its transform
  // puts it (CSS Overflow 3, 2.2)
  if (!matrix || reach === -Infinity) return reach;
  const to = mapRect(matrix, box.x, box.y, box.width, reach - box.y);
  return Math.min(to.y + to.height, LARGEST);
}

/**
 * The ink bounds after `box` moved, with all it holds, and nothing else
 * did: a sticky box the viewport keeps, placed again at every frame of a
 * pane's scroll (`restickToViewport`). Its own subtree is worked out again
 * (`computePaintBounds`), its parent's index of its children made again,
 * and each box around it grown to take it in, up to the first that held it
 * already — which its containing block does, since a sticky box stays
 * inside it, so the walk ends there. A box around it is left as large as
 * it was where the moved box left an edge of it, which a culled paint and
 * a damage rectangle take as more to draw, never less; the next layout
 * works them out exact. False, and nothing done, for a box whose ink is its
 * line's or that a clamp hides. Every frame of a scroll of Wikipedia's
 * article on the United States walked its 21,830 elements for its sticky
 * header, 7.6 ms of a 9 ms frame.
 *
 * A box around it whose bounds are not the union of what it holds — one
 * drawn through a matrix, a filter or a clip path — is worked out again
 * whole (`boundsOf`), all it holds and nothing above it, and the walk goes
 * on up from there. `done` holds what was worked out whole for one of a
 * set of boxes that all moved before the first was asked about: what a
 * later one meets of it holds them all already, and its walk ends there.
 * Given up at such a box, YouTube's progress bar, in a list turned by
 * `scaleY(.6)`, walked the ink of the whole page at every frame it played.
 */
export function boundsAfterMove(
  box: Box,
  moved = false,
  done?: Set<Box>,
): boolean {
  // one on a line is its line's ink too, and one past a clamp has none
  if (box.style.display.startsWith('inline') || CLAMPED.has(box)) return false;
  // A record of a block in it says where the block stood, which goes by
  // itself as the block moves (`frontierBounds`), and the boxes around it
  // are in `KeptInk.moves`, whose records no walk reads. Every other record
  // is of ink nothing moved: stale at each frame of a mail page's spinner,
  // all of them sent the layout after down its 12,000 boxes.
  const reach = boundsOf(box, moved, null, false, false);
  // and how far down it reaches, which its parent's walk would have noted
  // and the document's height is read from (`layoutApart`)
  if (box.outOfFlow) OUT_OF_FLOW_REACH.set(box, reach);
  let child = box;
  for (let at = box.parent; at; child = at, at = at.parent) {
    if (done?.has(at)) break;
    if (boundsNotHeld(at)) {
      boundsOf(at, moved, null, false, false);
      done?.add(at);
      continue;
    }
    buildChildIndexes(at);
    if (child.boundsY === Infinity) break;
    const x2 = child.boundsX + child.boundsWidth;
    const y2 = child.boundsY + child.boundsHeight;
    if (at.boundsY === Infinity) {
      at.boundsX = child.boundsX;
      at.boundsY = child.boundsY;
      at.boundsWidth = child.boundsWidth;
      at.boundsHeight = child.boundsHeight;
      continue;
    }
    const ax2 = at.boundsX + at.boundsWidth;
    const ay2 = at.boundsY + at.boundsHeight;
    if (
      child.boundsX >= at.boundsX &&
      child.boundsY >= at.boundsY &&
      x2 <= ax2 &&
      y2 <= ay2
    ) {
      break;
    }
    at.boundsX = Math.min(at.boundsX, child.boundsX);
    at.boundsY = Math.min(at.boundsY, child.boundsY);
    at.boundsWidth = Math.max(ax2, x2) - at.boundsX;
    at.boundsHeight = Math.max(ay2, y2) - at.boundsY;
  }
  return true;
}

/** Whether a box's bounds are something other than the union of its own
 *  and what it holds, which only `boundsOf` works out: what its matrix, its
 *  filter or its clip path does to that union. */
function boundsNotHeld(box: Box): boolean {
  const style = box.style;
  if (style.filter !== null || style.clipPath) return true;
  return hasRect(box) && placedMatrix(box) !== null;
}

/**
 * `boundsAfterMove` of a box a transform moved, which goes with what it
 * holds and moves nothing else (`retranslate`): one on a line from the block
 * those lines are in, since how far it reaches past its line is the block's
 * to say (`LINE_INK`) and a spinner in a line of text turns out of its line.
 */
export function inkAfterMove(
  box: Box,
  moved = false,
  done?: Set<Box>,
): boolean {
  let from = box;
  while (from.style.display.startsWith('inline') && from.parent) {
    from = from.parent;
  }
  return boundsAfterMove(from, moved, done);
}

/**
 * Whether a box has a rectangle of its own to draw in. An inline box has
 * none: it is drawn on its block's lines, which the block's bounds hold,
 * and its `x`…`height` are never laid out. Nor has a table column, drawn in
 * its cells. Taken for rectangles, their (0, 0, 0, 0) stretched every block
 * with a link in it, and every table with a `<col>`, up to the top of the
 * document — and a paint low in a long document went through every block
 * above the viewport, as did a hit test during a selection drag.
 */
export function hasRect(box: Box): boolean {
  if (box.kind === 'inline') return false;
  if (box.kind !== 'block') return true;
  const display = box.style.display;
  return display !== 'table-column' && display !== 'table-column-group';
}

/** How far past its fragments an inline box draws: its outer shadows, and
 *  its outline, which is a ring round each fragment as wide as its width
 *  and its offset together (CSS UI 4, 5.1); null for neither. */
function inlineInkOutsets(
  style: ComputedStyle,
  shadows: readonly BoxShadow[] | null,
): Outsets | null {
  const out = shadows ? shadowOutsets(shadows) : null;
  const ring =
    style.outlineStyle !== 'none' && style.outlineWidth > 0
      ? outlineReach(style)
      : 0;
  if (!ring) return out;
  return {
    left: Math.max(out?.left ?? 0, ring),
    top: Math.max(out?.top ?? 0, ring),
    right: Math.max(out?.right ?? 0, ring),
    bottom: Math.max(out?.bottom ?? 0, ring),
  };
}

/**
 * Where an inline box's fragments are, over the lines of the block it is
 * in that hold its text: from its face's ascent and its top padding and
 * border above each line's baseline to its descent and its bottom ones
 * below, as `paintInlineBoxes` draws them. Null for a box with no text or
 * no face. Where it casts shadows `out` past them, each line notes how far
 * above and below it they fall (`LINE_CASTS`).
 */
function inlineFragmentsReach(
  box: Box,
  out: Outsets | null,
): { x1: number; y1: number; x2: number; y2: number } | null {
  const face = box.decoration ?? PADDED_FACES.get(box);
  if (!face) return null;
  // a box with no text is found by its edges: one a layer paints is culled
  // by what this says, and has nothing else to say it
  const empty = box.subtreeTextEnd <= box.subtreeTextStart;
  if (empty && !paintsApart(box)) return null;
  const lines = linesAround(box);
  if (!lines?.length) return null;
  const from = box.subtreeTextStart;
  const to = box.subtreeTextEnd;
  const moved = offsetOf(box);
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (let i = empty ? 0 : firstLineAt(lines, from); i < lines.length; i += 1) {
    const line = lines[i];
    if (empty) {
      if (!line.edges?.some((edge) => edge.box === box)) continue;
    } else {
      if (line.textStart >= to) break;
      if (line.textEnd <= from) continue;
    }
    const raise = SHIFTED_LINES.has(line)
      ? (LINE_BOX_RAISES.get(line)?.get(box) ?? BOX_RAISES.get(box) ?? 0)
      : 0;
    const baseline = line.y + line.baseline - raise + (moved?.y ?? 0);
    const top = baseline - face.ascent - box.padTop - box.borderTop;
    const bottom = baseline + face.descent + box.padBottom + box.borderBottom;
    x1 = Math.min(x1, line.x + (moved?.x ?? 0));
    x2 = Math.max(x2, line.x + line.width + (moved?.x ?? 0));
    y1 = Math.min(y1, top);
    y2 = Math.max(y2, bottom);
    // only where they fall past the line, which a link's underline does
    // where the line is no taller than its text
    if (
      out &&
      (top - out.top < line.y || bottom + out.bottom > line.y + line.height)
    ) {
      const was = LINE_CASTS.get(line);
      LINE_CASTS.set(line, {
        top: Math.min(top - out.top, was?.top ?? Infinity),
        bottom: Math.max(bottom + out.bottom, was?.bottom ?? -Infinity),
      });
      CAST_LINES.add(lines);
    }
  }
  return x1 === Infinity ? null : { x1, y1, x2, y2 };
}

/** The lines of the block around an inline box. */
function linesAround(box: Box): LineBox[] | null {
  let block = box.parent;
  while (block && block.kind === 'inline') block = block.parent;
  return block?.lines ?? null;
}

/** The first of a block's lines with text at or past a document index. */
function firstLineAt(lines: readonly LineBox[], from: number): number {
  let lo = 0;
  let hi = lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].textEnd > from) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

const NO_OUTSETS: Outsets = { left: 0, top: 0, right: 0, bottom: 0 };

/**
 * How far what an inline box painted as a layer (`paintsApart`) draws on its
 * lines reaches: across, from its own text and edges where they are drawn, and
 * not the lines they are on, which `inlineFragmentsReach` takes; down, from its
 * fragments and from its glyphs' ascent to their descent, with the shadows they
 * cast, and as far as its line where it is still on it, which is what the
 * line's own cull reached. A layer is culled by its own ink and answers what
 * asks what is over something by it, and its text is on the lines of the block
 * around it, so nothing else says where it is. Its fragments are noted on their
 * lines however little they reach (`LINE_CASTS`): they are off the lines, where
 * a repaint of them finds them.
 */
function apartReach(
  box: Box,
  out: Outsets | null,
): { x1: number; y1: number; x2: number; y2: number } | null {
  const reach = inlineFragmentsReach(box, out ?? NO_OUTSETS);
  let block = box.parent;
  while (block && block.kind === 'inline') block = block.parent;
  const lines = block?.lines;
  if (!block || !lines) return null;
  const from = box.subtreeTextStart;
  const to = box.subtreeTextEnd;
  const empty = to <= from;
  const moved = offsetOf(box)?.x ?? 0;
  const cast = textShadowReach(block);
  let x1 = Infinity;
  let y1 = reach?.y1 ?? Infinity;
  let x2 = -Infinity;
  let y2 = reach?.y2 ?? -Infinity;
  for (let i = empty ? 0 : firstLineAt(lines, from); i < lines.length; i += 1) {
    const line = lines[i];
    if (!empty && line.textStart >= to) break;
    for (const edge of line.edges ?? []) {
      if (edge.box !== box) continue;
      x1 = Math.min(x1, edge.x + moved);
      x2 = Math.max(x2, edge.x + edge.width + moved);
    }
    for (const text of line.texts) {
      if (empty || text.textEnd <= from || text.textStart >= to) continue;
      const natural = text.layout.lines[text.layoutLine];
      if (!natural) continue;
      const left = text.drawX + natural.x;
      const right = left + Math.max(natural.width, natural.advance ?? 0);
      const baseline = text.drawY + natural.baseline;
      const home = !TEXT_SHIFTS.has(text);
      x1 = Math.min(x1, left - (cast?.left ?? 0));
      x2 = Math.max(x2, right + (cast?.right ?? 0));
      y1 = Math.min(
        y1,
        home ? line.y : y1,
        baseline - (natural.ascent ?? 0) - (cast?.top ?? 0),
      );
      y2 = Math.max(
        y2,
        home ? line.y + line.height : y2,
        baseline + (natural.descent ?? 0) + (cast?.bottom ?? 0),
      );
    }
  }
  return x1 === Infinity ? null : { x1, y1, x2, y2 };
}

/** How far above and below a line the shadows of the inline boxes on it
 *  fall, in the document's coordinates (`inlineFragmentsReach`): a line
 *  the damage misses is painted where they reach into it (`inkInto`). Said
 *  again each time the boxes' bounds are, for the lines of a block in
 *  `CAST_LINES`, which the block forgets first. */
const LINE_CASTS = new WeakMap<LineBox, { top: number; bottom: number }>();
const CAST_LINES = new WeakSet<readonly LineBox[]>();

/** How far past a block's text the shadows it casts fall on each side, at
 *  most (`SHADOWED_TEXT`); null where its text casts none. */
function textShadowReach(
  box: Box,
): { left: number; top: number; right: number; bottom: number } | null {
  const casts = SHADOWED_TEXT.get(box);
  if (!casts) return null;
  let left = 0;
  let top = 0;
  let right = 0;
  let bottom = 0;
  for (const shadows of casts) {
    for (const s of shadows) {
      const reach = shadowReach(s.blur);
      left = Math.max(left, reach - s.x);
      right = Math.max(right, reach + s.x);
      top = Math.max(top, reach - s.y);
      bottom = Math.max(bottom, reach + s.y);
    }
  }
  return { left, top, right, bottom };
}

/** Children lists past this size get the sorted viewport index; below it a
 *  linear scan is cheaper than keeping one. */
const PAINT_INDEX_MIN = 64;

function buildChildIndexes(box: Box): void {
  box.paintIndex = null;
  box.positionedPaint = null;
  let positioned: Box[] | null = null;
  let paintable = 0;
  let inner = false;
  for (const child of box.children) {
    if (child.kind === 'text' || child.kind === 'break') continue;
    if (child.holdsLayers) inner = true;
    // what a box past a clamp point holds that the clamp does not hide
    // (`CLAMP_ESCAPES`) is a layer of the context around it
    else if (CLAMPED.has(child) && CLAMP_ESCAPES.has(child)) inner = true;
    if (layered(box, child)) (positioned ??= []).push(child);
    else if (!onLine(box, child)) paintable += 1;
  }
  box.holdsLayers = positioned !== null || inner;
  if (positioned) {
    // Pre-sorted once per layout instead of filtered and sorted per paint.
    positioned.sort(byZIndex);
    box.positionedPaint = positioned;
  }
  if (paintable < PAINT_INDEX_MIN) return;
  const boxes: Box[] = [];
  for (const child of box.children) {
    if (child.kind === 'text' || child.kind === 'break') continue;
    if (!layered(box, child) && !onLine(box, child)) boxes.push(child);
  }
  const order = boxes.map((_, i) => i);
  order.sort((a, b) => boxes[a].boundsY - boxes[b].boundsY);
  const sorted = order.map((i) => boxes[i]);
  const prefixBottom: number[] = new Array<number>(sorted.length);
  let running = -Infinity;
  for (let i = 0; i < sorted.length; i += 1) {
    running = Math.max(running, sorted[i].boundsY + sorted[i].boundsHeight);
    prefixBottom[i] = running;
  }
  box.paintIndex = { boxes: sorted, order, prefixBottom };
}

/**
 * The children whose ink can touch `[top, bottom)`, in document order.
 * The prefix maximum of bottoms is monotone, so the first candidate is a
 * binary search; the scan stops at the first sorted top past the bottom.
 */
export function queryChildIndex(
  index: NonNullable<Box['paintIndex']>,
  top: number,
  bottom: number,
): Box[] {
  const { boxes, order, prefixBottom } = index;
  let lo = 0;
  let hi = boxes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (prefixBottom[mid] > top) hi = mid;
    else lo = mid + 1;
  }
  const hits: { at: number; box: Box }[] = [];
  for (let i = lo; i < boxes.length; i += 1) {
    const child = boxes[i];
    if (child.boundsY >= bottom) break;
    if (child.boundsY + child.boundsHeight > top)
      hits.push({ at: order[i], box: child });
  }
  // Paint order is document order; the handful of visible children sort in
  // no time, where sorting the whole list per paint was the point of not
  // filtering per paint.
  hits.sort((a, b) => a.at - b.at);
  return hits.map((h) => h.box);
}

/** Paint a laid-out document. */
export function paintDocument(
  ctx: PaintContext,
  tree: BoxTree,
  options: PaintOptions,
): void {
  if (!canFill(ctx)) return;
  // whether any box's paint asks whether it is a vertical flow's
  framed.any = tree.vertical;
  if (tree.mathml) mathml.any = true;
  brokenZIndex.any = tree.positionedInline;
  // what is painted before a box that changes at every frame, drawn from a
  // surface where nothing else has changed, and none of it painted again
  const held = options.retain ? retainedForeground(ctx, tree, options) : null;
  if (held) ctx = stoppingAt(ctx, held.hold);
  ctx.save();
  const canvas = canvasBackground(tree);
  const scheme = rootScheme(tree);
  // under a canvas of a colour of its own with no transparency, which
  // covers all of it, the scheme's is a fill nobody sees
  // — and under a view transition that captured the root, whose images
  // need not cover the viewport (a group moved, faded or clipped), the
  // canvas a browser's opaque window shows there (`groundCanvas`): left
  // unpainted, a window that keeps its pixels showed its last frame
  if (
    options.noCanvas
      ? !!options.groundCanvas
      : (scheme !== groundScheme(tree, options.embedderScheme) ||
          options.groundCanvas) &&
        !(coloursCanvas(canvas) && rootOpacity(tree) === 1)
  ) {
    // A document is drawn on the window's own ground, the palette's, as an
    // embedded one is on a transparent canvas. Where its root's colour
    // scheme is not the scheme of what it is embedded in, its canvas is
    // opaque, in the `Canvas` colour of its own (CSS Color Adjust 1, 2.2):
    // a page that says it is light, and sets its text dark on no
    // background, is not read against a dark window.
    const area = canvasArea(tree, options);
    if (area) {
      ctx.fillStyle = SCHEME_COLORS[scheme].canvas;
      ctx.fillRect(area.x, area.y, area.w, area.h);
    }
  }
  // the backdrops this paint makes, kept to its end: a box's holds every
  // box with one painted before it, drawn from here
  const backdrop: BackdropPaint = options.backdrop ?? {
    tree,
    root: options,
    made: new Map<Box, Backdrop | null>(),
    until: null,
    matrix: options.matrix,
  };
  // the root element's filter runs over the canvas too, as Chrome and
  // Firefox draw it: the canvas is painted in the root's group
  // (`paintGroupOf`) where the filter is one this paint runs
  const top = topBox(tree.root);
  const filtered =
    canvas &&
    !options.noCanvas &&
    top.style.filter !== null &&
    runsOverPixels(colourOf(top.style.filter));
  if (filtered) FILTERED_CANVAS.set(top, { canvas, tree });
  else FILTERED_CANVAS.delete(top);
  const painted: PaintOptions = {
    ...options,
    canvasSource: canvas?.source,
    negative: tree.negative,
    fixed: FIXED_BOXES.get(tree) ?? null,
    selectionStyler: options.selection ? tree.selectionStyler : null,
    shapeStyler: tree.shapeStyler,
    maskType: tree.maskType,
    drawingUnits: tree.drawingUnits,
    foreign: tree.foreign ?? null,
    backdrop,
    hold: held?.hold ?? null,
  };
  // a view transition that captured the root element has all of the
  // document in its images, which its tree draws in the top layer: the
  // root element's box is a child of the box that stands for the initial
  // containing block, whose flow would paint what it holds (7.4: a
  // captured element is not rendered where it is laid out)
  const rootCaptured =
    !!options.captured?.size &&
    tree.root.children.some(
      (child) =>
        options.captured!.has(child) && !!child.el && isRootElement(child.el),
    );
  const paintRoot = (on: PaintContext, at: PaintOptions): void => {
    if (canvas && !options.noCanvas && !filtered) {
      paintCanvas(on, canvas, tree, { ...at, backdrop }, rootOpacity(tree));
    }
    // but for a backdrop, which is the page under a box its image holds
    if (rootCaptured && !options.backdrop) return;
    // the scroll containers' bars where each is in the paint order, but in
    // a backdrop, which is the page under a box
    const outer = bars;
    bars = options.backdrop ? null : arrangeBars(tree, at);
    try {
      paintBox(on, tree.root, at);
      // and any whose place the paint did not reach
      if (!options.backdrop) paintScrollBars(on, tree, at);
    } finally {
      bars = outer;
    }
  };
  // The root element group (CSS Compositing 1, 9.1.1): what blends at the
  // root blends with the canvas's background and what the document drew,
  // and never with the ground the document is drawn on, so where anything
  // does, the canvas and the root are painted on a surface and the surface
  // over the ground. A page that sets no background on its root or body
  // blends with nothing there, as in a browser. Under a canvas of an opaque
  // colour, which covers the ground, the group would draw what drawing on
  // the window draws, and none is made.
  const area =
    !held &&
    !(coloursCanvas(canvas) && rootOpacity(tree) === 1) &&
    blendsAtRoot(ctx, tree.root)
      ? canvasArea(tree, options)
      : null;
  if (!area || !onAreaSurface(ctx, area, painted, 1, paintRoot)) {
    paintRoot(ctx, painted);
  }
  // and the top layer over all of that, a box at a time, each a stacking
  // context of its own that nothing around it clips, fades or moves (CSS
  // Position 4, 3.3), with the bars in it over it
  for (const box of topLayerBoxes(tree.root)) {
    // one in an element a view transition captured is in its image, and a
    // transition's tree is in no element's
    if (box.pseudo !== 'view-transition' && capturedAround(box, options)) {
      continue;
    }
    paintStacked(ctx, box, painted);
    if (!options.backdrop) paintScrollBars(ctx, tree, options, box);
  }
  ctx.restore();
  // what is over the box that changes at every frame, drawn from the
  // surface it is kept on, after everything the paint drew
  held?.hold.flush();
  if (!options.backdrop) {
    for (const made of backdrop.made.values()) {
      if (made && !made.kept) made.surface.destroy?.();
    }
    backdrop.canvas?.surface.destroy?.();
  }
}

/**
 * One box and all it holds, as laid out — its opacity, its filter, its
 * mask and its clip with it, and not its transform — which is what a view
 * transition captures of an element (CSS View Transitions 1, 3.5): painted
 * as `paintDocument` paints the tree, over nothing, but for `options.lifted`
 * — the elements in it captured on their own — which it leaves out.
 */
export function paintCapture(
  ctx: PaintContext,
  tree: BoxTree,
  box: Box,
  options: PaintOptions,
): void {
  if (!canFill(ctx)) return;
  framed.any = tree.vertical;
  if (tree.mathml) mathml.any = true;
  brokenZIndex.any = tree.positionedInline;
  ctx.save();
  const backdrop: BackdropPaint = {
    tree,
    root: options,
    made: new Map<Box, Backdrop | null>(),
    until: null,
    matrix: options.matrix,
  };
  const painted: PaintOptions = {
    ...options,
    negative: tree.negative,
    fixed: FIXED_BOXES.get(tree) ?? null,
    selectionStyler: options.selection ? tree.selectionStyler : null,
    shapeStyler: tree.shapeStyler,
    maskType: tree.maskType,
    drawingUnits: tree.drawingUnits,
    foreign: tree.foreign ?? null,
    backdrop,
    captureTop: box,
  };
  // its bars over it, at the end, whatever places a document paint it may
  // be painted in has for them (`arrangeBars`)
  const outer = bars;
  bars = null;
  try {
    paintBox(ctx, box, painted);
    // an inline box broken around blocks is all its pieces and the blocks
    // that broke it, which stand beside its first piece in the tree
    // (`breakAround`): a capture of it is of all of them, in the order
    // they are in the flow
    if (box.kind === 'inline' && box.cut) {
      const parts = [
        ...(CUT_BLOCKS.get(box) ?? []),
        ...(CUT_PIECES.get(box) ?? []),
      ];
      const captured = painted.captured;
      const own: PaintOptions = captured?.size
        ? {
            ...painted,
            captured: new Set([...captured].filter((b) => !parts.includes(b))),
          }
        : painted;
      for (const part of parts) paintBox(ctx, part, own);
    }
    // the bars of the scroll containers in it, over it, as the document's
    // are over the document
    paintScrollBars(ctx, tree, painted, box);
  } finally {
    bars = outer;
  }
  ctx.restore();
  for (const made of backdrop.made.values()) {
    if (made && !made.kept) made.surface.destroy?.();
  }
  backdrop.canvas?.surface.destroy?.();
}

/** How a view transition's image is drawn (`PaintOptions.transitionImage`). */
export type TransitionDraw = (
  ctx: PaintContext,
  x: number,
  y: number,
  w: number,
  h: number,
  damage: Rect | null,
  lighter: boolean,
) => void;

/** Whether a box is in one a view transition captured
 *  (`PaintOptions.captured`), short of the box a capture paints. */
function capturedAround(box: Box, options: PaintOptions): boolean {
  const captured = options.captured;
  if (!captured?.size) return false;
  const top = options.captureTop;
  if (box === top) return false;
  // a later piece of an inline box broken around blocks, and a block that
  // broke it, are of the box it captures, beside it in the tree
  if (top?.cut) {
    if (
      CUT_BLOCKS.get(top)?.includes(box) ||
      CUT_PIECES.get(top)?.includes(box)
    ) {
      return false;
    }
  }
  for (let at = box.parent; at && at !== top; at = at.parent) {
    if (captured.has(at)) return true;
  }
  return false;
}

/** What covers the canvas: a style's background, the box that would have
 *  painted it and now paints none, and the box its image is placed by. */
interface CanvasBackground {
  style: ComputedStyle;
  source: Box | null;
  anchor: Frame;
}

/**
 * Whose background covers the canvas (CSS 2.1 14.2): the root element's,
 * or — where `<html>` has neither a colour nor an image — the first
 * `<body>`'s, which then paints no background of its own. A document with
 * no `<html>` tag has the root box standing in for its root element, and a
 * `<body>` in it is still the body: mail often starts at `<body style>`.
 * With neither tag, the root box stands in for the body, and the `<html>`
 * around it is implied: an `html { … }` or a `:root { … }` background, which
 * a test's reference sets on a document with no tags at all, has no box
 * but the canvas to be painted on. `anchor` is the box the image is
 * positioned against: the root element's, whichever box it came from —
 * there, the implied `<html>`'s, which no box is laid out for
 * (`impliedFrame`).
 */
function canvasBackground(tree: BoxTree): CanvasBackground | null {
  const root = tree.root;
  const has = (s: ComputedStyle) =>
    !isTransparent(s.backgroundColor) ||
    !!s.backgroundImage ||
    !!s.backgroundGradient ||
    !!s.backgroundImages;
  const implied = tree.impliedHtml;
  if (implied) {
    // an `<html>` that is not displayed has no background to give
    if (implied.display === 'none') return null;
    if (has(implied)) {
      return { style: implied, source: null, anchor: impliedFrame(tree) };
    }
    // containment on either keeps the body's to the body (CSS Containment 2)
    if (implied.contain || root.style.contain) return null;
    return has(root.style)
      ? { style: root.style, source: root, anchor: impliedFrame(tree) }
      : null;
  }
  const top = topBox(root);
  const anchor = untranslated(top);
  if (has(top.style)) return { style: top.style, source: top, anchor };
  const body = childNamed(top, 'body');
  if (!body || top.style.contain || body.style.contain) return null;
  return has(body.style) ? { style: body.style, source: body, anchor } : null;
}

/**
 * The root element's box where it stands with no transform, which the
 * canvas's background is positioned against: the canvas is no part of the
 * root's box, so the root's transform moves none of it, and layout has
 * moved the box by its transform's translation (`translationOf`). Chrome
 * and Firefox keep a root's gradient where it was under
 * `translate(0, -250vh)`.
 */
function untranslated(box: Box): Frame {
  const [dx, dy] = translationOf(box);
  if (!dx && !dy) return box;
  return {
    x: box.x - dx,
    y: box.y - dy,
    width: box.width,
    height: box.height,
    captionTop: box.captionTop,
    captionBottom: box.captionBottom,
    borderTop: box.borderTop,
    borderRight: box.borderRight,
    borderBottom: box.borderBottom,
    borderLeft: box.borderLeft,
    padTop: box.padTop,
    padRight: box.padRight,
    padBottom: box.padBottom,
    padLeft: box.padLeft,
    style: box.style,
  };
}

/** The opacity of the root element, whose group the canvas is in. */
function rootOpacity(tree: BoxTree): number {
  if (tree.impliedHtml) return tree.impliedHtml.opacity;
  return topBox(tree.root).style.opacity;
}

/** Whether a canvas background paints the whole canvas in an opaque
 *  colour (`paintCanvas`), which nothing under it shows through. */
function coloursCanvas(canvas: CanvasBackground | null): boolean {
  if (!canvas || canvas.style.visibility !== 'visible') return false;
  const color = canvas.style.backgroundColor;
  if (isTransparent(color)) return false;
  return alphaOf(inkColor(color as string, canvas.style.color)) === 1;
}

/**
 * Whether a document paints its canvas — every pixel of the element, before
 * anything else — opaque: in the `Canvas` colour of a scheme of its own, or
 * in an opaque colour of its own (`paintDocument`). What `<Html>` promises
 * core in `opaqueRect()`, which skips every fill under the element.
 */
export function opaqueCanvas(
  tree: BoxTree,
  embedder?: 'light' | 'dark',
): boolean {
  return (
    rootScheme(tree) !== groundScheme(tree, embedder) ||
    (coloursCanvas(canvasBackground(tree)) && rootOpacity(tree) === 1)
  );
}

/**
 * The scheme of what a document is drawn on, which a root of another puts an
 * opaque canvas over: the window's palette, or the `<iframe>` it is in, whose
 * scheme is the page's and not the palette's. JSFiddle's page is dark and a
 * fiddle's document says it is light, which a browser shows on white, and
 * which was drawn dark on dark.
 */
function groundScheme(
  tree: BoxTree,
  embedder?: 'light' | 'dark',
): 'light' | 'dark' {
  return embedder ?? tree.paletteScheme;
}

/** The used colour scheme of the document's root element: the `<html>`'s,
 *  or that of whichever box stands in for it (`canvasBackground`). */
function rootScheme(tree: BoxTree): 'light' | 'dark' {
  if (tree.impliedHtml) return tree.impliedHtml.colorScheme;
  return topBox(tree.root).style.colorScheme;
}

/**
 * The box of the `<html>` a fragment's body is implied in, which the
 * layout makes none for: it has no edges here, so it is the initial
 * containing block as far down as the body's margin box and its floats
 * reach (`DOCUMENT_FLOW`). Not the root box, which is the body's, inside
 * its margins.
 */
function impliedFrame(tree: BoxTree): Frame {
  const root = tree.root;
  const flow = DOCUMENT_FLOW.get(tree) ?? root;
  return {
    x: 0,
    y: 0,
    width: flow.width,
    height: flow.height,
    captionTop: 0,
    captionBottom: 0,
    borderTop: 0,
    borderRight: 0,
    borderBottom: 0,
    borderLeft: 0,
    style: tree.impliedHtml ?? root.style,
  };
}

/** The canvas, cut to what is being painted: the whole element where the
 *  host says what that is, and else the initial containing block as far
 *  down as the document's flow reaches (`DOCUMENT_FLOW`). */
function canvasArea(
  tree: BoxTree,
  options: PaintOptions,
): { x: number; y: number; w: number; h: number } | null {
  const { x, y, w, h } = canvasExtent(tree, options);
  return clampRect(options, x, y, w, h);
}

/** All of the canvas, in the window's pixels, whatever the damage. */
function canvasExtent(
  tree: BoxTree,
  options: PaintOptions,
): { x: number; y: number; w: number; h: number } {
  const flow = DOCUMENT_FLOW.get(tree) ?? tree.root;
  const whole = options.canvas ?? {
    x: options.originX,
    y: options.originY,
    width: flow.width,
    height: flow.height,
  };
  return {
    x: Math.round(whole.x),
    y: Math.round(whole.y),
    w: Math.ceil(whole.width),
    h: Math.ceil(whole.height),
  };
}

/** The canvas a root element's filter runs over, by the root element's
 *  box (`paintDocument`). */
const FILTERED_CANVAS = new WeakMap<
  Box,
  { canvas: CanvasBackground; tree: BoxTree }
>();

/** What a filter runs over (`filteredFor`): the box and what it holds
 *  (`paintFilterGroup`), on the canvas where it is the root element's
 *  (`FILTERED_CANVAS`). */
function paintGroupOf(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
): void {
  const under = FILTERED_CANVAS.get(box);
  if (under) paintCanvas(ctx, under.canvas, under.tree, options);
  paintFilterGroup(ctx, box, options);
}

/** A box's child element of that name, or one inside the anonymous boxes
 *  it is wrapped in: a `<body>` in an `<html>` set `display: table` is in
 *  an anonymous row and cell. */
function childNamed(box: Box, name: string): Box | null {
  for (const child of box.children) {
    if (child.el && tagOf(child.el) === name) return child;
    if (!child.el) {
      const found = childNamed(child, name);
      if (found) return found;
    }
  }
  return null;
}

/** The box of the document's root element — an `<html>`, or in an XML
 *  document whatever it is — or the box that stands in for it. */
function topBox(root: Box): Box {
  const html = childNamed(root, 'html');
  if (html) return html;
  for (const child of root.children) {
    if (child.el && isRootElement(child.el)) return child;
  }
  return root;
}

function paintCanvas(
  ctx: PaintContext,
  canvas: CanvasBackground,
  tree: BoxTree,
  options: PaintOptions,
  opacity = 1,
): void {
  const { style: source, anchor } = canvas;
  const area = canvasArea(tree, options);
  if (!area) return;
  if (opacity < 1) {
    paintFadedCanvas(ctx, canvas, tree, options, area, opacity);
    return;
  }
  const layers = layersOf(source) ?? [source];
  const visible = source.visibility === 'visible';
  if (keptCanvas(ctx, area, options)) return;
  if (smoothCanvas(ctx, layers, anchor, area, visible, options)) return;
  paintCanvasLayers(ctx, layers, anchor, area, visible, options);
}

/**
 * The canvas of a root element under full opacity: the canvas is in the
 * root element group, which is faded as one (CSS Compositing 1, 9.1.1),
 * so its background is drawn on a surface and the surface at the root's
 * opacity, as Chrome, Firefox and Safari draw it — painted whole under the
 * faded group, the page's background image showed at full strength. Where
 * no surface is had, its layers are faded each as they are drawn.
 */
function paintFadedCanvas(
  ctx: PaintContext,
  canvas: CanvasBackground,
  tree: BoxTree,
  options: PaintOptions,
  area: { x: number; y: number; w: number; h: number },
  opacity: number,
): void {
  if (!(opacity > 0)) return;
  if (
    onAreaSurface(ctx, area, options, opacity, (surface, on) =>
      paintCanvas(surface, canvas, tree, on),
    )
  ) {
    return;
  }
  ctx.save();
  if (typeof ctx.globalAlpha === 'number') ctx.globalAlpha *= opacity;
  paintCanvas(ctx, canvas, tree, options);
  ctx.restore();
}

/**
 * `draw` on a surface over the part of `area` the damage reaches, with the
 * options moved onto it, and the surface drawn at `opacity`. False, having
 * drawn nothing, where no surface is had.
 */
function onAreaSurface(
  ctx: PaintContext,
  area: { x: number; y: number; w: number; h: number },
  options: PaintOptions,
  opacity: number,
  draw: (surface: PaintContext, on: PaintOptions) => void,
): boolean {
  if (!ctx.drawImage || !options.surface) return false;
  let x0 = Math.floor(area.x);
  let y0 = Math.floor(area.y);
  let x1 = Math.ceil(area.x + area.w);
  let y1 = Math.ceil(area.y + area.h);
  const damage = options.damage;
  if (damage) {
    x0 = Math.max(x0, Math.floor(damage.x));
    y0 = Math.max(y0, Math.floor(damage.y));
    x1 = Math.min(x1, Math.ceil(damage.x + damage.width));
    y1 = Math.min(y1, Math.ceil(damage.y + damage.height));
  }
  const w = x1 - x0;
  const h = y1 - y0;
  if (!(w > 0 && h > 0)) return true;
  if (w > RASTER_SIDE || h > RASTER_SIDE || w * h > RASTER_LIMIT) return false;
  const surface = options.surface(w, h);
  if (!surface) return false;
  try {
    draw(
      surface.getContext('2d') as PaintContext,
      onSurface(options, x0, y0, w, h),
    );
    drawThrough(ctx, surface, null, x0, y0, opacity);
  } finally {
    surface.destroy?.();
  }
  return true;
}

/** The canvas's background layers, bottom first, over `area`. */
function paintCanvasLayers(
  ctx: PaintContext,
  layers: readonly ComputedStyle[],
  anchor: Frame,
  area: { x: number; y: number; w: number; h: number },
  visible: boolean,
  options: PaintOptions,
): void {
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    const style = layers[i];
    if (!isTransparent(style.backgroundColor) && visible) {
      ctx.fillStyle = inkColor(style.backgroundColor as string, style.color);
      ctx.fillRect(area.x, area.y, area.w, area.h);
    }
    if (style.backgroundGradient && visible) {
      // sized by the root element's box and repeated down the canvas, as a
      // browser does — the stripes a short page with a gradient on its
      // body shows — or by the viewport, where it is fixed
      const box =
        style.backgroundAttachment === 'fixed' && options.canvas
          ? (options.viewport ?? options.canvas)
          : originBox(anchor, options, style);
      paintGradient(
        ctx,
        style,
        style.backgroundGradient,
        area,
        snapped(box.x, box.y, box.width, box.height),
        options,
      );
    }
    if (style.backgroundImage) {
      paintBackgroundImage(
        ctx,
        style,
        area,
        originBox(anchor, options, style),
        options,
      );
    }
  }
}

/**
 * A canvas whose every layer is a gradient that changes slowly across its
 * tile, over a colour (`smoothApart`): painted on a surface made smaller by
 * as much as the least smooth of them allows, and drawn back up once,
 * smoothed. CoreGraphics draws an image scaled up at some 2 ns a pixel, so
 * a page of six orbs the size of the window, each drawn from a raster of
 * its own (`gradientRaster`), was still 43 ms of every frame of the
 * animation moving them on a Mac at 2x; drawn small, the six are shaded
 * at a quarter of the window each way (`SMOOTH_MOST`), and the window is
 * drawn once. Only on a context
 * that draws through a matrix as it draws anything (`scalesText`), and not
 * in one painted through a matrix already. False where it is not painted
 * so.
 */
function smoothCanvas(
  ctx: PaintContext,
  layers: readonly ComputedStyle[],
  anchor: Frame,
  area: { x: number; y: number; w: number; h: number },
  visible: boolean,
  options: PaintOptions,
): boolean {
  if (ctx.scalesText !== true || options.matrix || !visible) return false;
  if (!options.surface || !ctx.drawImage) return false;
  if (area.w * area.h < STRIP_AREA) return false;
  let k = SMOOTH_MOST;
  let gradients = 0;
  for (const style of layers) {
    if (style.backgroundImage) return false;
    const gradient = style.backgroundGradient;
    if (!gradient) continue;
    if (gradient.kind !== 'radial') return false;
    const [w, h] = canvasTile(style, anchor, options);
    k = Math.min(k, smoothScale(gradient, w, h));
    gradients += 1;
  }
  if (!gradients || !(k >= 4)) return false;
  const x = Math.floor(area.x);
  const y = Math.floor(area.y);
  const w = Math.ceil(area.x + area.w) - x;
  const h = Math.ceil(area.y + area.h) - y;
  const across = Math.max(1, Math.ceil(w / k));
  const down = Math.max(1, Math.ceil(h / k));
  const surface = options.surface(across, down);
  if (!surface) return false;
  let kept = false;
  try {
    const on = surface.getContext('2d') as PaintContext;
    if (!on.transform) return false;
    const matrix: Matrix = [1 / k, 0, 0, 1 / k, -x / k, -y / k];
    on.transform(...matrix);
    paintCanvasLayers(on, layers, anchor, { x, y, w, h }, visible, {
      ...options,
      matrix,
    });
    // cut to the area where it is not whole pixels, which a clip of whole
    // pixels it is drawn in already is
    const whole = x === area.x && y === area.y && w === area.w && h === area.h;
    ctx.save();
    if (!whole) {
      ctx.beginPath!();
      ctx.rect!(area.x, area.y, area.w, area.h);
      ctx.clip!();
    }
    ctx.drawImage(surface, 0, 0, w / k, h / k, x, y, w, h);
    ctx.restore();
    // kept to the paint's end, for what is behind a box with a backdrop
    // filter, where the paint has one — and in the window's coordinates
    const bp = options.backdrop;
    if (bp && !bp.until && !bp.canvas) {
      const sx = options.surfaceX ?? 0;
      const sy = options.surfaceY ?? 0;
      bp.canvas = {
        surface,
        across: w / k,
        down: h / k,
        x: x + sx,
        y: y + sy,
        width: w,
        height: h,
      };
      kept = true;
    }
    return true;
  } finally {
    if (!kept) surface.destroy?.();
  }
}

/**
 * The canvas in a paint of what is behind a box (`makeBackdrop`), drawn
 * from the one the window's paint drew small (`smoothCanvas`) where that
 * covers all of `area`. False where it does not, and the canvas is painted.
 */
function keptCanvas(
  ctx: PaintContext,
  area: { x: number; y: number; w: number; h: number },
  options: PaintOptions,
): boolean {
  const bp = options.backdrop;
  const kept = bp?.until ? bp.canvas : undefined;
  if (!kept || !ctx.drawImage) return false;
  const sx = options.surfaceX ?? 0;
  const sy = options.surfaceY ?? 0;
  // the part of it this paint reaches, in the window
  const damage = options.damage ?? {
    x: area.x,
    y: area.y,
    width: area.w,
    height: area.h,
  };
  const x0 = Math.max(area.x, damage.x) + sx;
  const y0 = Math.max(area.y, damage.y) + sy;
  const x1 = Math.min(area.x + area.w, damage.x + damage.width) + sx;
  const y1 = Math.min(area.y + area.h, damage.y + damage.height) + sy;
  if (
    x0 < kept.x ||
    y0 < kept.y ||
    x1 > kept.x + kept.width ||
    y1 > kept.y + kept.height
  ) {
    return false;
  }
  ctx.drawImage(
    kept.surface,
    0,
    0,
    kept.across,
    kept.down,
    kept.x - sx,
    kept.y - sy,
    kept.width,
    kept.height,
  );
  return true;
}

/** The size of a canvas layer's tile: its gradient's, which is the box it
 *  is positioned against, unless `background-size` gives it another. */
function canvasTile(
  style: ComputedStyle,
  anchor: Frame,
  options: PaintOptions,
): [number, number] {
  const box =
    style.backgroundAttachment === 'fixed' && options.canvas
      ? (options.viewport ?? options.canvas)
      : originBox(anchor, options, style);
  const at = snapped(box.x, box.y, box.width, box.height);
  return roundedTile(
    style.backgroundSize,
    style.backgroundRepeat,
    sizedTile(style.backgroundSize, NO_SIZE, at, 1),
    at,
  );
}

const LAYERS = new WeakMap<ComputedStyle, ComputedStyle[]>();

/**
 * A style for each of a background's layers, top first, where it has more
 * than one (CSS Backgrounds 3, 2.1); null where it has one, which the style
 * itself is. Each is the box's own style with the layer's image, repeat,
 * size, attachment and position in place of the first's — a property with
 * fewer values than there are images taking them over again — and the
 * colour on the bottom layer alone, which is painted first, under the
 * others. Made once a style, so a repaint makes none.
 */
function layersOf(style: ComputedStyle): ComputedStyle[] | null {
  const images = style.backgroundImages;
  if (!images) return null;
  let layers = LAYERS.get(style);
  if (layers) return layers;
  const nth = <T>(list: T[] | null, first: T, i: number): T =>
    list ? list[i % list.length] : first;
  layers = images.map((image, i) => {
    const layer = Object.create(style) as ComputedStyle;
    layer.backgroundImages = null;
    layer.backgroundImage = urlImageOf(image);
    layer.backgroundGradient = gradientOf(image);
    layer.backgroundRepeat = nth(
      style.backgroundRepeats,
      style.backgroundRepeat,
      i,
    );
    layer.backgroundSize = nth(style.backgroundSizes, style.backgroundSize, i);
    layer.backgroundAttachment = nth(
      style.backgroundAttachments,
      style.backgroundAttachment,
      i,
    );
    layer.backgroundClip = nth(style.backgroundClips, style.backgroundClip, i);
    layer.backgroundOrigin = nth(
      style.backgroundOrigins,
      style.backgroundOrigin,
      i,
    );
    [layer.backgroundPositionX, layer.backgroundPositionY] = nth(
      style.backgroundPositions,
      [style.backgroundPositionX, style.backgroundPositionY],
      i,
    );
    if (i < images.length - 1) layer.backgroundColor = null;
    return layer;
  });
  LAYERS.set(style, layers);
  return layers;
}

/**
 * A box's background: its colour and each of its layers, bottom first.
 * `paintBackground` draws a colour and a gradient, and `image`, where a
 * caller draws images, a layer that is one.
 */
function paintLayers(
  ctx: PaintContext,
  box: Frame,
  options: PaintOptions,
  image?: (layer: ComputedStyle) => void,
): void {
  // a background painted through the text is painted with it
  // (`paintClippedText`), and not as a box — but for what `border-area
  // text` paints in the border as well
  const style = box.style;
  if (style.backgroundClipText && style.backgroundClip !== 'border-area') {
    return;
  }
  const layers = layersOf(style) ?? [style];
  const blends = layerBlends(ctx, style, layers.length);
  if (blends && paintBlendedLayers(ctx, box, options, layers, blends, image)) {
    return;
  }
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    paintLayer(ctx, box, options, layers[i], image);
  }
}

function paintLayer(
  ctx: PaintContext,
  box: Frame,
  options: PaintOptions,
  layer: ComputedStyle,
  image?: (layer: ComputedStyle) => void,
  blend: string | null = null,
): void {
  if (blend !== null) {
    ctx.save();
    ctx.globalCompositeOperation = blend;
  }
  try {
    if (
      layer.backgroundAttachment === 'local' &&
      paintLocalLayer(ctx, box, options, layer, image)
    ) {
      return;
    }
    // painted over the border box, inside what the border paints
    const area = layer.backgroundClip === 'border-area';
    if (area && !pushBorderArea(ctx, box, options)) return;
    paintBackground(ctx, box, options, layer);
    if (image && layer.backgroundImage) image(layer);
    if (area) ctx.restore();
  } finally {
    if (blend !== null) ctx.restore();
  }
}

/**
 * The operation each of a box's background layers is drawn with for its
 * `background-blend-mode` (CSS Compositing 1, 6), top layer first, the
 * list repeated as a layer's other lists are; null where every one is
 * `normal`, or the context takes none of them (`compositeOp`).
 */
function layerBlends(
  ctx: PaintContext,
  style: ComputedStyle,
  count: number,
): (string | null)[] | null {
  const value = style.passive['background-blend-mode'];
  if (!value || value === 'normal') return null;
  const modes = value.split(', ');
  const ops: (string | null)[] = [];
  let any = false;
  for (let i = 0; i < count; i += 1) {
    const op = compositeOp(ctx, modes[i % modes.length]);
    if (op !== null) any = true;
    ops.push(op);
  }
  return any ? ops : null;
}

/**
 * A background whose layers blend (`layerBlends`), painted as CSS
 * Compositing 1, 6 has it: in an isolated group, a surface of the box's
 * border box with nothing on it, each layer drawn bottom first with its
 * mode over the layers under it and the colour, and the surface then drawn
 * over the page as it is, so that no layer blends with what is behind the
 * box. The colour is the bottom layer's first draw, and blending with
 * nothing is itself. False where it cannot be had: no surface, a painter of
 * images that is not `frameImages`', or a border shape, whose area reaches
 * past the border box; the layers are then painted with no blending.
 */
function paintBlendedLayers(
  ctx: PaintContext,
  box: Frame,
  options: PaintOptions,
  layers: readonly ComputedStyle[],
  blends: readonly (string | null)[],
  image?: (layer: ComputedStyle) => void,
): boolean {
  if (!options.surface || !ctx.drawImage || box.style.borderShape) {
    return false;
  }
  if (image && IMAGE_FRAMES.get(image) !== box) return false;
  let x0 = Math.floor(box.x + options.originX);
  let y0 = Math.floor(frameY(box) + options.originY);
  let x1 = Math.ceil(box.x + box.width + options.originX);
  let y1 = Math.ceil(frameY(box) + frameHeight(box) + options.originY);
  const damage = options.damage;
  if (damage) {
    x0 = Math.max(x0, Math.floor(damage.x));
    y0 = Math.max(y0, Math.floor(damage.y));
    x1 = Math.min(x1, Math.ceil(damage.x + damage.width));
    y1 = Math.min(y1, Math.ceil(damage.y + damage.height));
  }
  const w = x1 - x0;
  const h = y1 - y0;
  if (!(w > 0 && h > 0)) return true;
  if (w > RASTER_SIDE || h > RASTER_SIDE || w * h > RASTER_LIMIT) return false;
  const surface = options.surface(w, h);
  if (!surface) return false;
  try {
    const on = surface.getContext('2d') as PaintContext;
    const sub = onSurface(options, x0, y0, w, h);
    const images = image ? frameImages(on, box, sub) : undefined;
    for (let i = layers.length - 1; i >= 0; i -= 1) {
      paintLayer(on, box, sub, layers[i], images, blends[i]);
    }
    drawThrough(ctx, surface, null, x0, y0, 1);
    return true;
  } finally {
    surface.destroy?.();
  }
}

/**
 * A `local` layer of a scroll container's background (CSS Backgrounds 3,
 * 3.4): placed and painted in its scrollable overflow area where the scroll
 * has it, as though that were the box's border box and padding box both,
 * with the box's padding inside it for `content-box`, and cut to the box's
 * padding box and its inner corners, since the overflow area does not reach
 * the border (a `border-box` clip is a `padding-box` one). False where the
 * box is no scroll container, which paints the layer as `scroll`.
 */
function paintLocalLayer(
  ctx: PaintContext,
  box: Frame,
  options: PaintOptions,
  layer: ComputedStyle,
  image?: (layer: ComputedStyle) => void,
): boolean {
  if (!('el' in box) || !isScroller(box as Box)) return false;
  if (!ctx.save || !ctx.restore || !ctx.clip || !ctx.beginPath) return false;
  const scroller = box as Box;
  const port = clipArea(box, options, paddingClipped(layer), true);
  if (!port) return true;
  const state = scrollStateOf(scroller);
  const left = scroller.x + scroller.borderLeft;
  const top = frameY(scroller) + scroller.borderTop;
  const local: Frame = {
    x: left - state.x,
    y: top - state.y,
    width: state.width,
    height: state.height,
    captionTop: 0,
    captionBottom: 0,
    borderTop: 0,
    borderRight: 0,
    borderBottom: 0,
    borderLeft: 0,
    padTop: scroller.padTop,
    padRight: scroller.padRight,
    padBottom: scroller.padBottom,
    padLeft: scroller.padLeft,
    style: layer,
  };
  const flat = squareCornered(layer);
  ctx.save();
  ctx.beginPath();
  if (port.corners)
    roundedRect(ctx, port.x, port.y, port.w, port.h, port.corners);
  else ctx.rect!(port.x, port.y, port.w, port.h);
  ctx.clip();
  paintBackground(ctx, local, options, flat);
  if (image && flat.backgroundImage) frameImages(ctx, local, options)(flat);
  ctx.restore();
  return true;
}

/** A layer whose `background-clip` is the padding box: where a `local`
 *  layer is cut. */
function paddingClipped(layer: ComputedStyle): ComputedStyle {
  let style = PADDING_CLIPPED.get(layer);
  if (!style) {
    style = Object.create(layer) as ComputedStyle;
    style.backgroundClip = 'padding-box';
    PADDING_CLIPPED.set(layer, style);
  }
  return style;
}

const PADDING_CLIPPED = new WeakMap<ComputedStyle, ComputedStyle>();

/** A layer with square corners and no border shape: a `local` layer's
 *  areas, whose corners the cut to the padding box rounds. */
function squareCornered(layer: ComputedStyle): ComputedStyle {
  let style = SQUARE_CORNERED.get(layer);
  if (!style) {
    style = Object.create(layer) as ComputedStyle;
    style.borderRadius = [0, 0, 0, 0];
    style.borderRadiusY = null;
    style.borderShape = null;
    style.backgroundClip =
      layer.backgroundClip === 'border-area'
        ? 'border-box'
        : layer.backgroundClip;
    SQUARE_CORNERED.set(layer, style);
  }
  return style;
}

const SQUARE_CORNERED = new WeakMap<ComputedStyle, ComputedStyle>();

/** A box's padding box in window coordinates. */
function paddingBox(box: Box, options: PaintOptions): Rect {
  return {
    x: box.x + box.borderLeft + options.originX,
    y: frameY(box) + box.borderTop + options.originY,
    width: box.width - box.borderLeft - box.borderRight,
    height: frameHeight(box) - box.borderTop - box.borderBottom,
  };
}

/** Where a layer of a box's background is placed, in window coordinates:
 *  the box its `background-origin` names (CSS Backgrounds 3, 3.8) — of the
 *  whole strip, for a fragment of an inline box that is sliced. */
function originBox(
  frame: Frame,
  options: PaintOptions,
  style: ComputedStyle,
): Rect {
  const box = frame.strip ?? frame;
  const [t, r, b, l] = edgeInsets(box, style.backgroundOrigin);
  return {
    x: box.x + l + options.originX,
    y: frameY(box) + t + options.originY,
    width: box.width - l - r,
    height: frameHeight(box) - t - b,
  };
}

/**
 * Where a layer of a box's background is painted: the box its
 * `background-clip` names (CSS Backgrounds 3, 3.7), each edge on the pixel
 * it falls nearest, as browsers snap a box — boxes that meet share the
 * column their edge is in, and a rule 1.33px wide is one pixel, not two —
 * with the border box's corners less the widths between (5.3), where
 * `rounded` asks for them — cut to what the paint reaches (`clampArea`).
 * Null where it has no area there.
 */
function clipArea(
  box: Frame,
  options: PaintOptions,
  style: ComputedStyle,
  rounded: boolean,
): Area | null {
  // a border drawn as a shape may reach past the border box, and a layer
  // painted in its area reaches as far, cut to it as it is painted
  // (`pushShapedBorderArea`)
  if (
    style.backgroundClip === 'border-area' &&
    'el' in box &&
    box.style.borderShape &&
    !(box as Box).bordersCollapsed
  ) {
    // as far as a stroke's miters, which half its width does not say
    const { outer, inner, stroke } = shapedBorder(box as Box, options);
    const polys =
      inner || !(stroke > 0) ? outer.polys : strokeBands(outer.polys, stroke);
    let x1 = Infinity;
    let y1 = Infinity;
    let x2 = -Infinity;
    let y2 = -Infinity;
    for (const p of polys) {
      for (let i = 0; i < p.length; i += 2) {
        x1 = Math.min(x1, p[i]);
        x2 = Math.max(x2, p[i]);
        y1 = Math.min(y1, p[i + 1]);
        y2 = Math.max(y2, p[i + 1]);
      }
    }
    const x = Math.floor(x1);
    const y = Math.floor(y1);
    const w = Math.ceil(x2) - x;
    const h = Math.ceil(y2) - y;
    if (!(w > 0 && h > 0)) return null;
    return clampArea(options, x, y, w, h, null);
  }
  const left = box.x + options.originX;
  const top = frameY(box) + options.originY;
  const right = left + box.width;
  const bottom = top + frameHeight(box);
  const [t, r, b, l] = edgeInsets(box, style.backgroundClip);
  const x = Math.round(left + l);
  const y = Math.round(top + t);
  const w = Math.round(right - r) - x;
  const h = Math.round(bottom - b) - y;
  if (!(w > 0 && h > 0)) return null;
  let corners = rounded
    ? cornersOf(
        style,
        Math.round(right) - Math.round(left),
        Math.round(bottom) - Math.round(top),
      )
    : null;
  if (corners && (t || r || b || l)) {
    corners = spreadCorners(
      corners,
      box.width,
      frameHeight(box),
      -t,
      -r,
      -b,
      -l,
    );
  }
  return clampArea(options, x, y, w, h, corners);
}

/** What the background and border painters read of a box — which an
 *  inline box's fragment on a line is as well. */
type Frame = Pick<
  Box,
  | 'x'
  | 'y'
  | 'width'
  | 'height'
  | 'captionTop'
  | 'captionBottom'
  | 'borderTop'
  | 'borderRight'
  | 'borderBottom'
  | 'borderLeft'
  | 'style'
> &
  // the padding a `content-box` background is inset by, where it has any
  Partial<Pick<Box, 'padTop' | 'padRight' | 'padBottom' | 'padLeft'>> & {
    /** Of an inline box's fragment, where the box goes on to another line:
     *  its fragments laid end to end as one box, which its images and
     *  gradients are placed in (`box-decoration-break: slice`). */
    strip?: Frame;
    /** The box whose frames turn what is painted, where the frame is no
     *  box of its own: a table part painted in a cell's area. */
    level?: Box;
  };

/** Where a box's background and border go: its border box, which for a
 *  table leaves out the captions around it (CSS 2.1 17.4). */
function frameY(box: Frame): number {
  return box.y + box.captionTop;
}

function frameHeight(box: Frame): number {
  return box.height - box.captionTop - box.captionBottom;
}

/**
 * The box being painted, innermost first: what a background, a border
 * image, a mask or a marker is drawn for, which `backgroundImageFor` is
 * told, since none of them is handed its box. An animated image's next
 * frame repaints where the box that drew it is (`HtmlViewNode._gifFrame`).
 * A block's background and marker are painted in its parent's flow pass,
 * and name the block themselves (`paintOwnBackground`); what else is drawn
 * for a box from outside its own paint — a table's column backgrounds, an
 * inline box's fragments — is the box around it's, whose ink holds it.
 */
let painting: Box | null = null;

/** Whether a background of the box being painted is fixed to the viewport:
 *  `fixed`, and not in a transformed box, its own among them, where that is
 *  `scroll` (CSS Transforms 1, 3) — nor where `will-change` says it may be
 *  one, as in Chrome. The canvas's, which no box paints, always is. */
function fixedGround(style: ComputedStyle): boolean {
  if (style.backgroundAttachment !== 'fixed') return false;
  for (let at = painting; at?.parent; at = at.parent) {
    // a writing mode's frame turns with no transform of the page's
    if (at.kind === 'inline' || !(at.el || at.pseudo)) continue;
    const own = at.style;
    if (
      own.transform !== null ||
      own.translate !== null ||
      own.rotate !== null ||
      own.scale !== null ||
      own.willChange & WILL_HOLD_FIXED_BOX
    ) {
      return false;
    }
  }
  return true;
}

function paintBox(ctx: PaintContext, box: Box, options: PaintOptions): void {
  const was = painting;
  painting = box;
  const hold = options.hold;
  // a box that reads what is under it is painted over the surface that is
  // drawn for what is over the box that changes, and not under it
  const live = !!hold?.reached && hold.live.has(box);
  if (live) {
    hold!.flush();
    hold!.reached = false;
  }
  try {
    paintOwnBox(ctx, box, options);
    // what is painted over a box that changes at every frame begins here
    const over = hold ?? options.skip;
    if (over && box === over.box) over.reached = true;
  } finally {
    if (live) hold!.reached = true;
    painting = was;
  }
}

function paintOwnBox(ctx: PaintContext, box: Box, options: PaintOptions): void {
  // what is painted over a box kept on a surface is made from what comes
  // after it: a box that does not hold it is all before it, and left
  // unpainted, its groups and kept surfaces are not made for nothing; and
  // one painted live is not kept (`retainedForeground`)
  const skip = options.skip;
  if (skip) {
    if (!skip.reached) {
      if (!skip.path.has(box)) return;
    } else if (skip.live.has(box)) {
      skip.liveSeen = true;
      return;
    }
  }
  // a paint of what is behind a box with a backdrop filter ends at the box
  const until = options.backdrop?.until;
  if (until) {
    if (until.reached) return;
    if (box === until.box) {
      until.reached = true;
      return;
    }
  }
  // a box past a clamp point paints nothing, but where it is the group of
  // what escapes it (`escapeGroup`), which says itself what it meets
  const group = CLAMPED.has(box) && escapeGroup(box);
  if (
    options.lifted?.has(box) ||
    options.captured?.has(box) ||
    (!group && !intersects(box, options)) ||
    COLLAPSED_CELLS.has(box) ||
    (CLAMPED.has(box) && !group)
  ) {
    return;
  }
  // a layer a context outside a captured element paints, which is in the
  // element's image
  if (options.captured?.size && box.pseudo !== 'view-transition') {
    if (capturedAround(box, options)) return;
  }
  // An element under full opacity is painted whole, as the group it is
  // (it is a stacking context, CSS Color 4 3.2; `layered`): at
  // 0 not at all — the control a page keeps invisible until its row is
  // hovered — and between on a surface of its own, faded as it is drawn
  // (`paintGroup`). Where there is no surface, or nothing it draws can
  // fall on anything else it draws, through the context's alpha, which
  // multiplies each thing drawn rather than the group they make.
  const opacity = opacityOf(box);
  if (opacity <= 0) return;
  // what it has on its lines, ahead of what a group of its holds: that is
  // faded as it is drawn, in its colours (`inlineFade`, `paintsApart`)
  if (box.kind === 'inline') paintApart(ctx, box, options);
  // a box both filtered and blended blends what its filter made (CSS
  // Compositing 1, 3.2: blending is of the group, after the filter)
  if (
    box.style.filter !== null &&
    paintFiltered(
      ctx,
      box,
      options,
      null,
      opacity,
      TRANSITION_IMAGES.has(box) ? null : blendOf(ctx, box),
    )
  ) {
    return;
  }
  // A `mix-blend-mode` blends the group a box makes with what is under it
  // (CSS Compositing 1, 3.2; 2): `plus-lighter` adds it, which a view
  // transition's old and new images are drawn with, and sum to the element
  // where the fade has them at any two opacities that come to 1; and
  // `multiply` darkens what is under it by it, which vercel.com's "New"
  // badges are drawn with, a gray `::before` over their text. It is the
  // group that is blended, never each thing in it, or a page's canvas would
  // add up to white whatever is drawn over it; so where no group is had,
  // or the context has no such operation (`blendOf`), the box is drawn as
  // `normal`. And a box that isolates what blends in it is a group, so that
  // what blends meets what is in it and not what is behind it (3.2).
  // A view transition's image is one picture, faded and added as it is
  // drawn (`TransitionDraw`'s `lighter`), and no group.
  const blend = TRANSITION_IMAGES.has(box) ? null : blendOf(ctx, box);
  const isolates = isolatesBlending(ctx, box);
  if (
    ((opacity < 1 && !TRANSITION_IMAGES.has(box)) ||
      blend !== null ||
      isolates) &&
    paintGroup(ctx, box, options, opacity, blend, isolates)
  ) {
    return;
  }
  paintFaded(ctx, box, options, opacity);
}

/**
 * The operation the context draws a box's group with for its
 * `mix-blend-mode`: canvas's name for the mode, which is CSS's but for
 * `plus-lighter`, canvas's `lighter`. Null for `normal`, and where the
 * context does not take the mode — a name it does not have does not stick,
 * and reads back as the one before, as canvas has it. react-x11's macOS
 * context takes every mode CSS has, CoreGraphics' own, and ntk's every one
 * RENDER 0.11 has, which is all of them, where the X server answered 0.11;
 * on a server below it a `multiply` is drawn as `normal`, as it always was.
 */
function blendOf(ctx: PaintContext, box: Box): string | null {
  return compositeOp(ctx, box.style.mixBlendMode);
}

/** Canvas's operation for a CSS blend mode, as `blendOf` has it: null for
 *  `normal`, and where the context does not take the mode. */
function compositeOp(ctx: PaintContext, mode: string): string | null {
  if (mode === 'normal') return null;
  const was = ctx.globalCompositeOperation;
  if (typeof was !== 'string') return null;
  const op = mode === 'plus-lighter' ? 'lighter' : mode;
  ctx.globalCompositeOperation = op;
  const takes = ctx.globalCompositeOperation === op;
  ctx.globalCompositeOperation = was;
  return takes ? op : null;
}

/**
 * Whether a box isolates a box that blends with what is under it: every
 * stacking context is an isolated group (CSS Compositing 1, 3.2), so what
 * blends in it meets what it has drawn and never what is behind it. A box
 * that blends is a stacking context itself, so it is one of its context's
 * layers (`layered`), and the lists are all that is asked. The root box's
 * group is the root element group, which holds the canvas, and is no group
 * made here.
 */
function isolatesBlending(ctx: PaintContext, box: Box): boolean {
  if (!box.parent) return false;
  return (
    blendsIn(ctx, STACKED.get(box)) ||
    blendsIn(ctx, NEGATIVE.get(box)) ||
    drawingBlends(box)
  );
}

/**
 * Whether an inline drawing that is a stacking context has something in it
 * that blends: its root is then an isolated group, and what blends in it
 * meets the drawing and not the page behind it (CSS Compositing 1, 3.2).
 * One that is no stacking context isolates nothing of its own, and what
 * blends in it meets the page (`DrawingFilter`'s `blend`).
 */
function drawingBlends(box: Box): boolean {
  if (box.replaced !== 'svg' || !box.el || !stacksLayers(box)) return false;
  return blendsUnder(box.el, SHAPE_STYLES.get(box)?.of ?? null);
}

/** Whether a stacking context's list holds a box that blends. */
function blendsIn(ctx: PaintContext, layers: Box[] | undefined): boolean {
  if (!layers) return false;
  for (const layer of layers) {
    if (layer.style.mixBlendMode !== 'normal' && blendOf(ctx, layer)) {
      return true;
    }
  }
  return false;
}

/**
 * Whether something blends at the root, in the root element group: a box
 * that blends is a stacking context, so it is one of the root's layers
 * where nothing nearer stacks it (`layered`).
 */
function blendsAtRoot(ctx: PaintContext, root: Box): boolean {
  return blendsIn(ctx, STACKED.get(root)) || blendsIn(ctx, NEGATIVE.get(root));
}

/** A box painted with what it holds, each thing faded on its own where it
 *  is under full opacity and no group was had (`paintOwnBox`). */
function paintFaded(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  opacity: number,
): void {
  const fade = opacity < 1 && typeof ctx.globalAlpha === 'number';
  if (fade) {
    ctx.save();
    ctx.globalAlpha = ctx.globalAlpha! * opacity;
  }
  if (masked(box.style) && paintMasked(ctx, box, options)) {
    if (fade) ctx.restore();
    return;
  }
  // `clip` shows the part of an absolutely positioned box it names, its own
  // background and borders among it (CSS 2.1 11.1.2), and `clip-path` the
  // part of any box (`pushOwnClips`) — the content painted here, not in a
  // call of its own: a frame more a level and a deep document ran out of
  // stack
  const pushed = pushOwnClips(ctx, box, options);
  if (pushed >= 0) {
    paintContent(ctx, box, pathClips(box) ? underPath(options) : options);
    for (let i = 0; i < pushed; i += 1) ctx.restore();
  }
  if (fade) ctx.restore();
}

/** How large a surface a transformed box is drawn on: a large window's
 *  worth of pixels twice over, and no side longer than a pixmap's may be. */
const RASTER_LIMIT = 16 * 1024 * 1024;
const RASTER_SIDE = 16384;

/** How large a surface a box drawn on one keeps while nothing animates it
 *  (`paintSprite`): a card's, a button's, a badge's. A larger one is drawn
 *  again where each paint reaches it, as a panel's is. */
const KEPT_STILL = 128 * 1024;

/** What XRender carries a picture's transform in is 16.16 fixed point: a
 *  number past this does not fit, and is thrown out of the request's
 *  encoder. */
const FIXED_LIMIT = 32000;

/**
 * A box that turns, scales or skews (CSS Transforms 1): painted as it was
 * laid out, through its matrix — about its `transform-origin`, where its
 * translation has already put it (`placedMatrix`). What it holds is
 * painted with it, as the stacking context it is (`stacksLayers`), culled
 * against the damage taken back through the matrix.
 *
 * The native contexts draw everything through a matrix, a text layout's
 * outlines among it, glyphs and all (`scalesText`). ntk's draws paths
 * through one; a glyph it draws as it was shaped, upright and at its size,
 * where the matrix puts its origin, and an image through a transform the
 * server holds in fixed point, which a picture drawn small far across a
 * window does not fit. So there only a box that is paths and flat colour —
 * an icon, a chevron, a spinner — is drawn through the matrix, and any
 * other on a surface of its own, as it was laid out, with the surface
 * drawn through the matrix (`paintRaster`): a picture of its text rather
 * than the text, resampled, and right about where it is and which way up.
 *
 * A context with no `transform` draws the box where it was laid out: the
 * headless mock, which draws nothing, and a recording one.
 */
function paintTransformed(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
): void {
  paintTurned(ctx, box, options);
  // what a vertical flow sets upright, over its frame (`paintUpright`)
  if (framed.any && FRAME_ROOTS.has(box)) paintUpright(ctx, box, options);
}

/** Whether a matrix's linear part is a quarter turn, a half turn or a
 *  mirror: every entry -1, 0 or 1, one of each row and column nonzero. */
/** How far a frame's origin is moved back along an axis its turn runs
 *  backwards, which is far less than anything is drawn to. */
const TIE = 1e-6;

function axisAligned(a: number, b: number, c: number, d: number): boolean {
  const unit = (v: number) => v === 0 || v === 1 || v === -1;
  if (!unit(a) || !unit(b) || !unit(c) || !unit(d)) return false;
  return (
    (a !== 0) !== (b !== 0) &&
    (a !== 0) !== (c !== 0) &&
    (d !== 0) === (a !== 0)
  );
}

/** `paintTransformed`'s box, through its matrix. */
function paintTurned(ctx: PaintContext, box: Box, options: PaintOptions): void {
  const matrix = placedMatrix(box);
  if (!matrix) {
    paintBox(ctx, box, options);
    return;
  }
  // a paint of what is behind a box with a backdrop filter ends at the box,
  // which is painted from here and not through `paintOwnBox` when it turns
  const until = options.backdrop?.until;
  if (until) {
    if (until.reached) return;
    if (box === until.box) {
      until.reached = true;
      return;
    }
  }
  if (
    options.lifted?.has(box) ||
    options.captured?.has(box) ||
    !intersects(box, options) ||
    COLLAPSED_CELLS.has(box) ||
    CLAMPED.has(box)
  ) {
    return;
  }
  if (
    options.captured?.size &&
    box.pseudo !== 'view-transition' &&
    capturedAround(box, options)
  ) {
    return;
  }
  if (typeof ctx.transform !== 'function') {
    paintPlaced(ctx, box, options);
    return;
  }
  // A box columns broke is transformed a fragment at a time, each about
  // its own `transform-origin` and holding what its column holds (CSS
  // Fragmentation 3, 4.1): turned about the rectangle around its pieces, a
  // box scaled from its bottom drew its second column's content over its
  // first (WPT's css-break/transform-019)
  // one columns did not break is a piece of its own, which what it holds
  // may still overflow into the columns after — where it is in columns at
  // all: a box around a multicol container, the frame a vertical writing
  // mode turns among them, is no fragment, and cut to the pieces of what
  // it holds it drew no column past the multicol container's end (WPT's
  // css-position/multicol/static-position/vlr-in-multicol-ref)
  const broken = columned.any
    ? (COLUMN_PIECES.get(box) ??
      (!inMulticol(box)
        ? undefined
        : [
            {
              x: box.x,
              y: box.y,
              width: box.width,
              height: box.height,
              wholeY: box.y,
              wholeHeight: box.height,
            },
          ]))
    : undefined;
  const pieces = broken && overflowPieces(box, broken);
  if (
    pieces &&
    pieces.length > 1 &&
    matrix.length === 6 &&
    ctx.beginPath &&
    ctx.moveTo &&
    ctx.lineTo &&
    ctx.clip
  ) {
    const each = pieces.map((piece) => fragmentMatrix(box, piece));
    if (each.every((m) => m !== null)) {
      pieces.forEach((piece, i) => {
        paintThrough(
          ctx,
          box,
          options,
          each[i]!,
          fragmentRegion(box, pieces, piece, !squareOn(each[i]!)),
          piece,
        );
      });
      return;
    }
  }
  paintThrough(ctx, box, options, matrix, null);
}

/** Whether a box is laid out in a multicol container's columns: one is
 *  around it. */
function inMulticol(box: Box): boolean {
  for (let up = box.parent; up; up = up.parent) {
    if (up.style.columns) return true;
  }
  return false;
}

/** The columns a box is in, where they are one row in no other columns, and
 *  where their row starts on the page. */
function onlyColumns(
  box: Box,
): { row: ColumnRow; x: number; y: number } | null {
  for (let up = box.parent; up; up = up.parent) {
    if (!up.style.columns) continue;
    const rows = COLUMN_BOXES.get(up);
    if (rows?.length !== 1 || !rows[0].every.step || inMulticol(up)) {
      return null;
    }
    const [row] = rows;
    return {
      row,
      x: up.contentX + row.every.left,
      y: up.contentY + row.top,
    };
  }
  return null;
}

/**
 * A broken box's pieces, and a piece of no height at the top of each column
 * after its last that what it holds overflows into: a fragment of the box
 * there, as CSS Fragmentation 3, 4.1 has a transform take its origin from,
 * where the box has no block size left (WPT's css-break/transform-006 and
 * -013). What the box holds is found in its column by its own pieces, by
 * how far across its first piece stands from the box's; and one set whole
 * in a column, by the column its left is in. One that starts in a column
 * before the box's first has the box's fragment there where it starts
 * (transform-009).
 */
function overflowPieces(
  box: Box,
  pieces: readonly ColumnPiece[],
): readonly ColumnPiece[] {
  const last = pieces[pieces.length - 1];
  const extra: ColumnPiece[] = [];
  const seen = (x: number): boolean =>
    pieces.some((p) => Math.abs(p.x - x) < 0.5) ||
    extra.some((p) => Math.abs(p.x - x) < 0.5);
  const walk = (at: Box, depth: number): void => {
    if (depth > 8) return;
    for (const child of at.children) {
      const own = COLUMN_PIECES.get(child);
      if (own) {
        // where the child stands across from the box, in a column both are in
        const both = own.find((o) =>
          pieces.some((p) => o.x >= p.x - 0.5 && o.x < p.x + p.width - 0.5),
        );
        const holder =
          both &&
          pieces.find(
            (p) => both.x >= p.x - 0.5 && both.x < p.x + p.width - 0.5,
          );
        // and where they share none, the child stands where the box does
        // across, as a positioned one with no inset across does
        if (own.length > 1) {
          const across = both && holder ? both.x - holder.x : 0;
          for (const o of own) {
            const x = o.x - across;
            // a column the box is not in
            if (seen(x)) continue;
            extra.push({
              x,
              y: o.y,
              width: last.width,
              height: 0,
              wholeY: o.y,
              wholeHeight: 0,
            });
          }
        }
      }
      walk(child, depth + 1);
    }
  };
  walk(box, 0);
  // what is positioned in the box and set whole in a column it is not in
  const columns = onlyColumns(box);
  if (columns) {
    const { row, x: from, y: top } = columns;
    const { step } = row.every;
    const column = (x: number): number =>
      (step > 0 ? Math.floor : Math.ceil)((x - from + 0.5) / step);
    const at = column(last.x);
    for (const child of box.children) {
      if (child.style.position !== 'absolute' || COLUMN_PIECES.has(child)) {
        continue;
      }
      const c = column(child.x);
      const x = last.x + (c - at) * step;
      if (c === at || seen(x)) continue;
      const y = c < column(pieces[0].x) ? child.y : top;
      extra.push({
        x,
        y,
        width: last.width,
        height: 0,
        wholeY: y,
        wholeHeight: 0,
      });
    }
  }
  if (!extra.length) return pieces;
  return [...pieces, ...extra.sort((a, b) => a.x - b.x)];
}

/**
 * Where a fragment of a box columns broke holds its content, in the
 * document's coordinates as laid out: its column, across, and down as far
 * as what the box holds reaches, or the piece itself where another piece
 * shares its column, a row of columns above or below it.
 */
function fragmentRegion(
  box: Box,
  pieces: readonly ColumnPiece[],
  piece: ColumnPiece,
  /** Whether its matrix leaves its sides level with the page's no more. */
  turned: boolean,
): { x: number; y: number; width: number; height: number } {
  const x = piece.x;
  const right = piece.x + piece.width;
  const shared = pieces.some(
    (other) =>
      other !== piece &&
      other.x < right - 0.5 &&
      other.x + other.width > x + 0.5,
  );
  let top = piece.y;
  let bottom = piece.y + piece.height;
  if (!shared) {
    for (const child of box.children) {
      if (!(child.boundsWidth > 0 || child.boundsHeight > 0)) continue;
      top = Math.min(top, child.boundsY);
      bottom = Math.max(bottom, child.boundsY + child.boundsHeight);
    }
  }
  // and a pixel of the room on each side of the column where there is room,
  // so that an edge the matrix leaves half covered is not halved again
  const alone = (from: number, to: number): boolean =>
    !pieces.some((o) => o !== piece && o.x < to && o.x + o.width > from);
  const before = turned && alone(x - 2, x) ? 1 : 0;
  const after = turned && alone(right, right + 2) ? 1 : 0;
  const down = turned ? 1 : 0;
  return {
    x: x - before,
    y: top - down,
    width: right - x + before + after,
    height: bottom - top + 2 * down,
  };
}

/** `paintTurned`'s box through `matrix`, and only what `region` holds of it
 *  where one is given (`fragmentRegion`). */
function paintThrough(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  matrix: Placed,
  region: { x: number; y: number; width: number; height: number } | null,
  /** The corner snapped to the pixel grid: the box's, or the fragment's
   *  for one of a box columns broke. */
  corner: { x: number; y: number } = box,
): void {
  // In the window's coordinates, where the document's origin is the
  // options': T(origin) · matrix · T(-origin). And about an origin moved
  // with the box's corner to the pixel it is drawn from: what is painted is
  // snapped to the pixel grid a box at a time, so a box a fraction of a
  // pixel down the page is drawn from a whole one, and turned about where
  // it was laid out it came back off the grid — a square mirrored onto
  // itself showed a line of what was under it along each side. A browser
  // snaps a transformed box's corner before its transform the same way: the
  // corner layout gave it, and none of the transform's own translation,
  // which layout moved the box by (`translationOf`) and which keeps its
  // fraction here (WPT's svg/coordinate-systems/outer-svg-transform-
  // attribute-002, a third of a pixel out).
  const left = corner.x + options.originX;
  const top = corner.y + options.originY;
  const ox = options.originX + Math.round(left) - left;
  const oy = options.originY + Math.round(top) - top;
  if (matrix.length === 9) {
    paintProjected(ctx, box, options, projectionMoved(matrix, ox, oy));
    return;
  }
  const [a, b, c, d] = matrix;
  const [tx, ty] = translationOf(box);
  const toX = options.originX + Math.round(left - tx) - (left - tx);
  const toY = options.originY + Math.round(top - ty) - (top - ty);
  let through: Matrix = [
    a,
    b,
    c,
    d,
    matrix[4] + toX - (a * ox + c * oy),
    matrix[5] + toY - (b * ox + d * oy),
  ];
  let within = options;
  // A frame of a writing mode is a quarter turn, which maps whole pixels to
  // whole pixels where its translation is whole. So it is drawn at the
  // translation that puts what it holds exactly where its turn does, made
  // whole, with the fraction moved into the origin what it holds is painted
  // from: what is painted is snapped where the page would snap it, and
  // nothing is moved. Snapped about a translation with a fraction in it,
  // or moved by a corner snapped before the turn, an edge across the frame
  // came out a pixel this side or that of the same edge on the page (WPT's
  // css-writing-modes/available-size-008, a frame's second line).
  if (framed.any && FRAME_ROOTS.has(box) && axisAligned(a, b, c, d)) {
    // where the turn puts the document's origin, exactly
    const kx = matrix[4] + options.originX;
    const ky = matrix[5] + options.originY;
    const tx = Math.round(kx);
    const ty = Math.round(ky);
    through = [a, b, c, d, tx, ty];
    // and what is held painted from Aᵀ · (K − T)
    // An axis the turn runs backwards breaks a tie the other way: what is
    // half a pixel along it rounds up in the frame and down on the page,
    // so it is moved a hair back, to round down (WPT's css-grid
    // grid-self-baseline-vertical-rl-004, whose Ahem baselines fall on
    // halves).
    const tie = (sign: number): number => (sign < 0 ? -TIE : 0);
    within = {
      ...options,
      originX: a * (kx - tx) + b * (ky - ty) + tie(a + b),
      originY: c * (kx - tx) + d * (ky - ty) + tie(c + d),
    };
  }
  const back = invert(through);
  if (!back) return;
  if (region) {
    // the fragment's region where its matrix draws it, in the window's
    // coordinates, which everything drawn after is cut to
    const { x, y, width, height } = region;
    const square = through[1] === 0 && through[2] === 0;
    const corners = [
      [x, y],
      [x + width, y],
      [x + width, y + height],
      [x, y + height],
    ].map(([px, py]) => {
      // on the pixel grid before the matrix, as each piece of what the box
      // holds is clipped to its column (`paintColumnPieces`): taken from
      // the fragment's own fraction of a pixel, the edge came out a pixel
      // inside what a scale drew of those pieces, and left a line of what
      // is under them at the fragment's head (WPT's css-break/transform-018)
      const wx = Math.round(px + within.originX);
      const wy = Math.round(py + within.originY);
      const cx = through[0] * wx + through[2] * wy + through[4];
      const cy = through[1] * wx + through[3] * wy + through[5];
      // on whole pixels where the matrix keeps a rectangle one, as every
      // other clip of a column is: a fraction left the edge of what is
      // drawn on each side of it half covered, a line of what is under
      return square ? [Math.round(cx), Math.round(cy)] : [cx, cy];
    });
    ctx.save();
    ctx.beginPath!();
    ctx.moveTo!(corners[0][0], corners[0][1]);
    for (let i = 1; i < 4; i += 1) ctx.lineTo!(corners[i][0], corners[i][1]);
    ctx.closePath?.();
    ctx.clip!();
    try {
      paintThroughInside(ctx, box, options, within, through, back);
    } finally {
      ctx.restore();
    }
    return;
  }
  paintThroughInside(ctx, box, options, within, through, back);
}

function paintThroughInside(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  within: PaintOptions,
  through: Matrix,
  back: Matrix,
): void {
  const [a, b, c, d] = through;
  const damage = options.damage;
  const inside: PaintOptions = {
    ...within,
    damage:
      damage && mapRect(back, damage.x, damage.y, damage.width, damage.height),
    matrix: options.matrix ? multiply(options.matrix, through) : through,
  };
  // a filter's colour functions are run over the box as laid out, and the
  // result drawn through the matrix (Filter Effects 1, 2: the filter
  // comes before the transform)
  if (
    box.style.filter !== null &&
    paintFiltered(
      ctx,
      box,
      inside,
      through,
      opacityOf(box),
      TRANSITION_IMAGES.has(box) ? null : blendOf(ctx, box),
    )
  ) {
    return;
  }
  // A frame of a writing mode is drawn on a surface in its own axes whether
  // or not it holds text: X RENDER samples a pixel 17 across and 15 down,
  // so an edge rasterized through the turn comes out a level or two apart
  // from the same edge rasterized in the frame, and a frame of paths alone
  // differed from one that also held a word (WPT's css-shapes
  // shape-outside-polygon-020, whose reference holds no text)
  const turnedFrame =
    framed.any && FRAME_ROOTS.has(box) && axisAligned(a, b, c, d) && a === 0;
  if (
    ctx.scalesText !== true &&
    (turnedFrame || !drawnAsPaths(box, options)) &&
    paintRaster(ctx, box, inside, through)
  ) {
    return;
  }
  const opacity = opacityOf(box);
  if (opacity <= 0) return;
  // A drag drawn cheaper pauses the document's animations, and a box one
  // of them turns or scales draws at each frame of the drag what it drew
  // at the one before: from the surface kept for it, through its matrix,
  // as X11 draws it at every frame — where the context could draw it
  // through the matrix itself, and set Zen Garden 214's enso from its
  // paths at every frame of a drag.
  const drag = options.drag;
  if (
    drag?.cheap &&
    drag.paused(box) &&
    options.sprites &&
    paintSprite(ctx, box, inside, through, opacity)
  ) {
    drag.drawn();
    return;
  }
  const blend = TRANSITION_IMAGES.has(box) ? null : blendOf(ctx, box);
  const isolates = isolatesBlending(ctx, box);
  if (
    (opacity < 1 || blend !== null || isolates) &&
    paintGroupThrough(
      ctx,
      box,
      options,
      inside,
      through,
      opacity,
      blend,
      isolates,
    )
  ) {
    return;
  }
  ctx.save();
  ctx.transform!(a, b, c, d, through[4], through[5]);
  paintPlaced(ctx, box, inside);
  ctx.restore();
}

/** How far below the middle of an upright cell its glyph's baseline is, as
 *  a horizontal line as tall as the cell is long has it (`ascentOnLine`):
 *  an em, half of which is there where a punctuation's was trimmed. */
function baselineFromMiddle(
  cell: UprightCell,
  face: { ascent: number; descent: number },
): number {
  const em = Math.round(cell.width * (cell.shift ? 2 : 1) * 64) / 64;
  return ascentOnLine(face.ascent, face.descent, em, false) - em / 2;
}

/**
 * The characters a vertical flow's frame sets upright (`setUpright`),
 * drawn over the frame once it is drawn, each glyph level with the page and
 * in the middle of where the frame's turn puts its cell — so that no context
 * is asked to turn text back, which ntk's cannot, and a frame drawn on a
 * surface keeps its upright glyphs sharp. The frame left them out
 * (`paintLinePart`). Where the context draws through no matrix — the
 * headless mock, which draws nothing — the frame was drawn as laid out,
 * and so are they.
 */
function paintUpright(
  ctx: PaintContext,
  frame: Box,
  options: PaintOptions,
): void {
  if (typeof ctx.transform !== 'function') return;
  if (options.lifted?.has(frame) || options.captured?.has(frame)) return;
  const matrix = placedMatrix(frame);
  if (!matrix || matrix.length === 9) return;
  // as `paintTurned` places it: about the pixel its corner is drawn from
  const left = frame.x + options.originX;
  const top = frame.y + options.originY;
  const ox = options.originX + Math.round(left) - left;
  const oy = options.originY + Math.round(top) - top;
  const [a, b, c, d] = matrix;
  const e = matrix[4] + ox - (a * ox + c * oy);
  const f = matrix[5] + oy - (b * ox + d * oy);
  const damage = options.damage;
  const stack: Box[] = [frame];
  const layers = STACKED.get(frame) ?? [];
  let over: Rect[] = [];
  const draw = (cells: UprightCell[] | undefined, x0: number, y0: number) => {
    for (const cell of cells ?? []) {
      const glyph = cell.glyph;
      const x = x0 + cell.x + cell.width / 2 + cell.shift + ox;
      const y = y0 + cell.middle + oy;
      const px = a * x + c * y + e - glyph.width / 2;
      const py = b * x + d * y + f - glyph.height / 2;
      if (
        damage &&
        (px > damage.x + damage.width ||
          py > damage.y + damage.height ||
          px + glyph.width < damage.x ||
          py + glyph.height < damage.y)
      ) {
        continue;
      }
      // a cell a layer painted after its line covers is under that layer:
      // drawn after the frame, it would be over it, so what covers it is
      // cut out of where it is drawn
      const gx = Math.round(px);
      // its baseline where a line an em tall has it, on a whole pixel, as a
      // horizontal box of one character does: rounded by its top and then by
      // its baseline, it came a pixel off that (WPT's
      // text-combine-upright-compression-001)
      const line = glyph.lines[0];
      const gy = line
        ? Math.round(b * x + d * y + f + baselineFromMiddle(cell, line)) -
          line.baseline
        : Math.round(py);
      const hit = over.filter(
        (r) =>
          r.x < gx + glyph.width &&
          r.y < gy + glyph.height &&
          r.x + r.width > gx &&
          r.y + r.height > gy,
      );
      if (hit.some((r) => contains(r, gx, gy, glyph.width, glyph.height))) {
        continue;
      }
      if (hit.length && ctx.clip && ctx.rect && ctx.beginPath) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(gx - 1, gy - 1, glyph.width + 2, glyph.height + 2);
        for (const r of hit) ctx.rect(r.x, r.y, r.width, r.height);
        ctx.clip('evenodd');
        glyph.draw(ctx, gx, gy);
        ctx.restore();
        continue;
      }
      glyph.draw(ctx, gx, gy);
    }
  };
  while (stack.length) {
    const box = stack.pop()!;
    over = layers.length
      ? coveringIn(opaqueAfter(frame, layers, box), a, b, c, d, e, f, options)
      : [];
    for (const child of box.children) stack.push(child);
    // and a list item's marker combined upright (`layoutMarker`)
    const marker = box.marker?.layout && !box.marker.image ? box.marker : null;
    if (!box.lines && !marker) continue;
    if (opacityOf(box) <= 0 || box.style.visibility !== 'visible') continue;
    if (marker) {
      draw(uprightCells(marker.layout!)?.[0], marker.x, marker.y);
    }
    for (const line of box.lines ?? []) {
      for (const text of line.texts) {
        draw(
          uprightCells(text.layout)?.[text.layoutLine],
          text.drawX,
          text.drawY,
        );
      }
    }
  }
}

/** `rects`, as laid out in the frame, where the frame's matrix draws them
 *  in the window. */
function coveringIn(
  rects: readonly Rect[],
  a: number,
  b: number,
  c: number,
  d: number,
  e: number,
  f: number,
  options: PaintOptions,
): Rect[] {
  return rects.map((r) => {
    const x0 = r.x + options.originX;
    const y0 = r.y + options.originY;
    const xs = [x0, x0 + r.width];
    const ys = [y0, y0 + r.height];
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const x of xs) {
      for (const y of ys) {
        const px = a * x + c * y + e;
        const py = b * x + d * y + f;
        left = Math.min(left, px);
        top = Math.min(top, py);
        right = Math.max(right, px);
        bottom = Math.max(bottom, py);
      }
    }
    return { x: left, y: top, width: right - left, height: bottom - top };
  });
}

/** Whether `r` holds the whole of a box at `x`, `y` of that size. */
function contains(
  r: Rect,
  x: number,
  y: number,
  w: number,
  h: number,
): boolean {
  return (
    r.x <= x && r.y <= y && r.x + r.width >= x + w && r.y + r.height >= y + h
  );
}

/** What the layers of `frame` painted after the flow, or the layer, that
 *  holds `box` fill with an opaque background, as laid out
 *  (`opaqueWithin`): what covers an upright cell `paintUpright` draws. */
function opaqueAfter(frame: Box, layers: readonly Box[], box: Box): Rect[] {
  let from = 0;
  for (let at: Box | null = box; at && at !== frame; at = at.parent) {
    const i = layers.indexOf(at);
    if (i >= 0) {
      from = i + 1;
      break;
    }
  }
  const out: Rect[] = [];
  for (let i = from; i < layers.length; i += 1) {
    const layer = layers[i];
    const z = layer.style.zIndex;
    if (typeof z === 'number' && z < 0) continue;
    out.push(...opaqueWithin(layer, inkOf(layer)));
  }
  return out;
}

/**
 * A box a perspective shows the far side of smaller than the near one
 * (CSS Transforms 2, 6; `placedMatrix`): what its plane comes to is a
 * projection, and a context draws through a matrix of the plane and no
 * more. So the box is painted on a surface of its own, as it was laid out,
 * and the surface drawn through the projection a tile of the device's
 * pixels at a time (`drawProjected`) — resampled, as a browser draws a
 * layer in perspective, and at the box's opacity, as the group it is. The
 * surface is the part of the box the damage reaches, taken back through
 * the projection, or the whole of it kept while its transform animates
 * (`spriteFor`). With no surface to be had it is drawn through the matrix
 * of the plane nearest the projection at its middle.
 *
 * `through` is in the coordinates being painted in. The tiles are whole
 * pixels of the device, so where the context draws through a matrix of a
 * box around this one (`PaintOptions.matrix`) the projection is drawn
 * after it, from the device's coordinates: a tile cut out in the turned
 * box's would be a turned square, and its edges would not meet.
 */
function paintProjected(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  through: Projection,
): void {
  const opacity = opacityOf(box);
  if (opacity <= 0) return;
  // a box that draws nothing of its own and holds one box drawn through a
  // matrix is drawn as that box through the two, as one resample: drawn on
  // a surface and that drawn through its projection, a box turned in a box
  // turned in a box came out three resamples soft, and its view
  // transition's image, drawn through the same matrix once, sharp (WPT's
  // css-view-transitions/new-content-flat-transform-ancestor)
  const sole = soleTransformedChild(box);
  if (sole) {
    if (options.lifted?.has(sole) || options.captured?.has(sole)) return;
    const inner = placedMatrix(sole)!;
    const left = sole.x + options.originX;
    const top = sole.y + options.originY;
    const moved = projectionMoved(
      projectionOf(inner),
      options.originX + Math.round(left) - left,
      options.originY + Math.round(top) - top,
    );
    paintProjected(ctx, sole, options, projectionTimes(through, moved));
    return;
  }
  if (
    !options.surface ||
    !ctx.drawImage ||
    !ctx.beginPath ||
    !ctx.rect ||
    !ctx.clip
  ) {
    const near = tangentAt(
      through,
      box.x + box.width / 2 + options.originX,
      box.y + box.height / 2 + options.originY,
    );
    const back = near && invert(near);
    if (!near || !back) return;
    const damage = options.damage;
    ctx.save();
    ctx.transform!(near[0], near[1], near[2], near[3], near[4], near[5]);
    paintPlaced(ctx, box, {
      ...options,
      damage:
        damage &&
        mapRect(back, damage.x, damage.y, damage.width, damage.height),
      matrix: options.matrix ? multiply(options.matrix, near) : near,
    });
    ctx.restore();
    return;
  }
  const outer = options.matrix;
  const undo = outer ? invert(outer) : null;
  if (outer && !undo) return;
  const total = outer ? projectionAfter(outer, through) : through;
  const back = invertProjection(total);
  if (!back) return;
  const reach = options.damage ?? options.canvas ?? null;
  const bound =
    reach && outer
      ? mapRect(outer, reach.x, reach.y, reach.width, reach.height)
      : reach;
  // nothing of it lands in the damage: the tiles would all miss, and a
  // hero scrolled out of the viewport is not drawn again for a strip
  if (bound && !meetsProjected(total, box, options, bound)) return;
  const tolerance = TILE_ERROR * (options.scale ?? 1);
  ctx.save();
  try {
    if (undo) {
      ctx.transform!(undo[0], undo[1], undo[2], undo[3], undo[4], undo[5]);
    }
    const colour = box.style.filter && colourOf(box.style.filter);
    const filtered = runsOverPixels(colour)
      ? filteredFor(ctx, box, options, total, colour!)
      : null;
    // a filtered box with nothing read for it yet draws nothing
    if (filtered === undefined) return;
    const kept =
      filtered ?? (options.sprites ? spriteFor(box, options, total) : null);
    if (kept) {
      const { surface, x, y, width, height } = kept;
      drawProjected(
        ctx,
        surface,
        total,
        x,
        y,
        width,
        height,
        opacity,
        bound,
        tolerance,
      );
      return;
    }
    const own = ownBounds(box);
    let x0 = Math.floor(own.x + options.originX);
    let y0 = Math.floor(own.y + options.originY);
    let x1 = Math.ceil(own.x + own.width + options.originX);
    let y1 = Math.ceil(own.y + own.height + options.originY);
    if (options.damage && bound) {
      // where the damage comes from on the box, a pixel more each way: the
      // edge of what is drawn is sampled from beside it. All of the box
      // where some of the damage is beyond the horizon, behind the viewer.
      let sx0 = Infinity;
      let sy0 = Infinity;
      let sx1 = -Infinity;
      let sy1 = -Infinity;
      for (const [x, y] of [
        [bound.x, bound.y],
        [bound.x + bound.width, bound.y],
        [bound.x, bound.y + bound.height],
        [bound.x + bound.width, bound.y + bound.height],
      ]) {
        const from = project(back, x, y);
        if (!from) {
          sx0 = -Infinity;
          sx1 = Infinity;
          sy0 = -Infinity;
          sy1 = Infinity;
          break;
        }
        sx0 = Math.min(sx0, from[0]);
        sy0 = Math.min(sy0, from[1]);
        sx1 = Math.max(sx1, from[0]);
        sy1 = Math.max(sy1, from[1]);
      }
      x0 = Math.max(x0, Math.floor(sx0) - 1);
      y0 = Math.max(y0, Math.floor(sy0) - 1);
      x1 = Math.min(x1, Math.ceil(sx1) + 1);
      y1 = Math.min(y1, Math.ceil(sy1) + 1);
    }
    const w = x1 - x0;
    const h = y1 - y0;
    if (!(w > 0 && h > 0)) return;
    if (w > RASTER_SIDE || h > RASTER_SIDE || w * h > RASTER_LIMIT) return;
    const surface = options.surface(w, h);
    if (!surface) return;
    try {
      paintUnfaded(
        surface.getContext('2d') as PaintContext,
        box,
        onSurface(options, x0, y0, w, h),
      );
      drawProjected(
        ctx,
        surface,
        total,
        x0,
        y0,
        w,
        h,
        opacity,
        bound,
        tolerance,
      );
    } finally {
      surface.destroy?.();
    }
  } finally {
    ctx.restore();
  }
}

/**
 * The one child of a box drawn through a projection, where the box draws
 * nothing of its own over it and leaves it as it is — no fade, filter,
 * mask, clip, blend, shadow, outline or 3D context of its own — and the
 * child is drawn through a matrix itself (`paintProjected`); null for any
 * other box.
 */
function soleTransformedChild(box: Box): Box | null {
  if (box.children.length !== 1) return null;
  const child = box.children[0];
  const style = box.style;
  if (
    style.opacity !== 1 ||
    style.filter !== null ||
    style.backdropFilter !== null ||
    style.clipPath !== null ||
    style.boxShadow !== null ||
    style.mixBlendMode !== 'normal' ||
    (style.outlineStyle !== 'none' && style.outlineWidth > 0) ||
    masked(style) ||
    clipsOverflow(box) ||
    drawsOwn(box) ||
    box.kind === 'replaced' ||
    box.marker ||
    (box.lines?.length ?? 0) > 0 ||
    preserves3d(box) ||
    preserves3d(child) ||
    !hasRect(child) ||
    !placedMatrix(child)
  ) {
    return null;
  }
  return child;
}

/** A matrix of the plane as the projection it is. */
function projectionOf(m: Placed): Projection {
  return m.length === 9 ? m : [m[0], m[2], m[4], m[1], m[3], m[5], 0, 0, 1];
}

/** `a` after `b`, as projections. */
function projectionTimes(a: Projection, b: Projection): Projection {
  return [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6],
    a[0] * b[1] + a[1] * b[4] + a[2] * b[7],
    a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
    a[3] * b[0] + a[4] * b[3] + a[5] * b[6],
    a[3] * b[1] + a[4] * b[4] + a[5] * b[7],
    a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
    a[6] * b[0] + a[7] * b[3] + a[8] * b[6],
    a[6] * b[1] + a[7] * b[4] + a[8] * b[7],
    a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
  ];
}

/** How far a tile's matrix may put a point of the surface from where the
 *  projection does, in logical pixels (`drawProjected`): what a line that
 *  crosses from one tile to the next can be off by where it does. */
const TILE_ERROR = 0.25;

/** A tile no wider and no taller than this is not cut again, whatever its
 *  matrix is off by, and past this many tiles none is: only near the
 *  horizon, where a pixel of the device is a field of the surface's. */
const TILE_LEAST = 4;
const TILES_MOST = 4096;

/**
 * A surface with its corner at (`x0`, `y0`), `width` by `height`, drawn
 * through a projection at `opacity`: the device's pixels it lands on cut
 * into tiles of whole pixels, each drawn through the matrix of the plane
 * nearest the projection at its middle (`tangentAt`) and clipped to the
 * tile. A tile is cut in two across its longer side until its matrix puts
 * each of its corners within `tolerance` of where the projection does, so
 * tiles are large where the projection is all but a matrix — a box turned
 * a little, or seen from far off — and small where it bends. Their clips
 * are whole pixels and meet edge to edge: nothing is drawn twice, which a
 * fade would show, and no seam shows between two, which clips cut through
 * a pixel would leave half covered twice over. A line that crosses from
 * one tile to the next is off by no more than the tolerance where it does.
 * Only what is in `bound` is drawn, and nothing behind the viewer.
 */
function drawProjected(
  ctx: PaintContext,
  surface: Offscreen,
  p: Projection,
  x0: number,
  y0: number,
  width: number,
  height: number,
  opacity: number,
  bound: Rect | null,
  tolerance: number,
): void {
  // where the part of it in front of the viewer lands
  let X0 = Infinity;
  let Y0 = Infinity;
  let X1 = -Infinity;
  let Y1 = -Infinity;
  for (const [x, y] of inFront(p, [
    [x0, y0],
    [x0 + width, y0],
    [x0 + width, y0 + height],
    [x0, y0 + height],
  ])) {
    const to = project(p, x, y);
    if (!to) continue;
    X0 = Math.min(X0, to[0]);
    Y0 = Math.min(Y0, to[1]);
    X1 = Math.max(X1, to[0]);
    Y1 = Math.max(Y1, to[1]);
  }
  X0 = Math.max(Math.floor(X0), -FIXED_LIMIT);
  Y0 = Math.max(Math.floor(Y0), -FIXED_LIMIT);
  X1 = Math.min(Math.ceil(X1), FIXED_LIMIT);
  Y1 = Math.min(Math.ceil(Y1), FIXED_LIMIT);
  // The tiles are cut from all of it, whatever the bound, and those the
  // bound misses are passed over before they are cut again: a paint of part
  // of the box draws the very tiles a paint of all of it does there. Cut
  // from the bound instead, a repaint drew it through other matrices, a
  // level or a few apart from what was around it.
  const whole = [X0, Y0, X1, Y1];
  if (bound) {
    X0 = Math.max(X0, Math.floor(bound.x));
    Y0 = Math.max(Y0, Math.floor(bound.y));
    X1 = Math.min(X1, Math.ceil(bound.x + bound.width));
    Y1 = Math.min(Y1, Math.ceil(bound.y + bound.height));
  }
  if (!(X1 > X0 && Y1 > Y0)) return;
  const back = invertProjection(p);
  if (!back) return;
  ctx.save();
  if (opacity < 1 && typeof ctx.globalAlpha === 'number') {
    ctx.globalAlpha *= opacity;
  }
  // One draw where the context draws in perspective — the Wayland one, on
  // the GPU — over the pixels the tiles would cover. Zen Garden 219's tilted
  // sidebar was 258 tiles a frame there, each a batch of its own since each
  // is clipped, at 11 frames a second on a virgl VM where 7 tiles ran at 25.
  // Tiles where the context has no such draw, or declines one for a corner
  // behind the viewer.
  if (ctx.drawImageProjected && ctx.beginPath && ctx.rect && ctx.clip) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(X0, Y0, X1 - X0, Y1 - Y0);
    ctx.clip();
    // the surface's pixel (u, v) is the point (x0 + u, y0 + v) `p` takes
    const drawn = ctx.drawImageProjected(surface, [
      p[0],
      p[1],
      p[0] * x0 + p[1] * y0 + p[2],
      p[3],
      p[4],
      p[3] * x0 + p[4] * y0 + p[5],
      p[6],
      p[7],
      p[6] * x0 + p[7] * y0 + p[8],
    ]);
    ctx.restore();
    if (drawn) {
      ctx.restore();
      return;
    }
  }
  // Bilinear, as a layer in perspective is drawn: each tile's matrix is
  // within a fraction of a pixel of the plane's, and on macOS a context's
  // own 'medium' resamples the whole surface for each tile, whatever its
  // clip — 784 tiles of a 1400 by 1120 surface took 200 ms there, and 27
  // at 'low' (react-x11's `imageSmoothingQuality`, windowkit/appkit#109).
  if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'low';
  const area = { x0, y0, x1: x0 + width, y1: y0 + height };
  const tiles = whole;
  let made = 1;
  while (tiles.length) {
    const by = tiles.pop()!;
    const bx = tiles.pop()!;
    const ay = tiles.pop()!;
    const ax = tiles.pop()!;
    if (bx <= X0 || ax >= X1 || by <= Y0 || ay >= Y1) continue;
    const last = made >= TILES_MOST;
    const fit = tileFit(p, back, ax, ay, bx, by, area, tolerance, last);
    if (fit === MISSES) continue;
    if (fit === CUT_ACROSS || fit === CUT_DOWN) {
      made += 1;
      // a side of one pixel is cut no further
      if (fit === CUT_ACROSS ? bx - ax > 1 : by - ay <= 1) {
        const mid = ax + Math.floor((bx - ax) / 2);
        tiles.push(ax, ay, mid, by, mid, ay, bx, by);
      } else {
        const mid = ay + Math.floor((by - ay) / 2);
        tiles.push(ax, ay, bx, mid, ax, mid, bx, by);
      }
      continue;
    }
    // what of the tile the bound holds
    const cx = Math.max(ax, X0);
    const cy = Math.max(ay, Y0);
    ctx.save();
    ctx.beginPath!();
    ctx.rect!(cx, cy, Math.min(bx, X1) - cx, Math.min(by, Y1) - cy);
    ctx.clip!();
    ctx.transform!(fit[0], fit[1], fit[2], fit[3], fit[4], fit[5]);
    ctx.drawImage!(surface, x0, y0);
    ctx.restore();
  }
  ctx.restore();
}

/** Whether any of a box drawn through `p` lands in `bound`. */
function meetsProjected(
  p: Projection,
  box: Box,
  options: PaintOptions,
  bound: Rect,
): boolean {
  const own = ownBounds(box);
  const at = projectRect(
    p,
    own.x + options.originX,
    own.y + options.originY,
    own.width,
    own.height,
  );
  return at.width > 0 && at.height > 0 && meets(at, bound);
}

/** What a tile is (`tileFit`): none of the surface, or cut in two across
 *  its width or across its height. */
const MISSES = 0;
const CUT_ACROSS = 1;
const CUT_DOWN = 2;

/**
 * The matrix a tile from (`ax`, `ay`) to (`bx`, `by`) is drawn through, or
 * whether it misses the surface or is cut (`drawProjected`). The matrix is
 * the projection's nearest at the tile's middle (`tangentAt`), moved half
 * the way to where that puts the corners on average: a projection that
 * bends one way across the tile puts its middle and its corners off by
 * half as much each, where the nearest matrix puts the middle right and
 * the corners off by all of it. A tile its matrix leaves off by more than
 * `tolerance` is cut across the way the projection bends more — along, up
 * and down, or both ways at once, which a cut either way halves — and the
 * longer way where neither is the more.
 */
function tileFit(
  p: Projection,
  back: Projection,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  area: { x0: number; y0: number; x1: number; y1: number },
  tolerance: number,
  last: boolean,
): Matrix | typeof MISSES | typeof CUT_ACROSS | typeof CUT_DOWN {
  const least = last || (bx - ax <= TILE_LEAST && by - ay <= TILE_LEAST);
  const longer = bx - ax >= by - ay ? CUT_ACROSS : CUT_DOWN;
  // the corners, the middles of the four edges and the middle: where each
  // comes from on the surface
  const mx = (ax + bx) / 2;
  const my = (ay + by) / 2;
  const at = [ax, ay, bx, ay, ax, by, bx, by, ax, my, bx, my, mx, ay, mx, by];
  const from: number[] = [];
  let left = 0;
  let right = 0;
  let above = 0;
  let below = 0;
  for (let i = 0; i < 16; i += 2) {
    const s = project(back, at[i], at[i + 1]);
    // the tile reaches past the horizon: what is beyond it is behind the
    // viewer, and a tile at it is a field of the surface in a pixel
    if (!s) return least ? MISSES : longer;
    from.push(s[0], s[1]);
    if (i < 8) {
      if (s[0] < area.x0) left += 1;
      if (s[0] > area.x1) right += 1;
      if (s[1] < area.y0) above += 1;
      if (s[1] > area.y1) below += 1;
    }
  }
  // a tile is the four-sided figure its corners come from, and one with
  // all four past one side of the surface has all of it there
  if (left === 4 || right === 4 || above === 4 || below === 4) return MISSES;
  const middle = project(back, mx, my);
  const m = middle && tangentAt(p, middle[0], middle[1]);
  if (!m) return least ? MISSES : longer;
  // how far the nearest matrix puts each point from where it lands
  const off: number[] = [];
  for (let i = 0; i < 16; i += 2) {
    const sx = from[i];
    const sy = from[i + 1];
    off.push(
      m[0] * sx + m[2] * sy + m[4] - at[i],
      m[1] * sx + m[3] * sy + m[5] - at[i + 1],
    );
  }
  // half the corners' mean, which the matrix is moved back by
  const hx = (off[0] + off[2] + off[4] + off[6]) / 8;
  const hy = (off[1] + off[3] + off[5] + off[7]) / 8;
  const fit: Matrix = [m[0], m[1], m[2], m[3], m[4] - hx, m[5] - hy];
  if (least) return fit;
  let worst = hx * hx + hy * hy;
  for (let i = 0; i < 8; i += 2) {
    const ex = off[i] - hx;
    const ey = off[i + 1] - hy;
    worst = Math.max(worst, ex * ex + ey * ey);
  }
  if (worst <= tolerance * tolerance) return fit;
  // which way it bends: along, as the middles of the sides do; up and
  // down, as the middles of the top and the bottom do; and both at once,
  // as the corners do against each other
  const along = Math.hypot((off[8] + off[10]) / 2, (off[9] + off[11]) / 2);
  const down = Math.hypot((off[12] + off[14]) / 2, (off[13] + off[15]) / 2);
  const both = Math.hypot(
    (off[0] - off[2] - off[4] + off[6]) / 4,
    (off[1] - off[3] - off[5] + off[7]) / 4,
  );
  if (along > down + both) return CUT_ACROSS;
  if (down > along + both) return CUT_DOWN;
  return longer;
}

/**
 * Whether a box's style turns, scales or skews it, or moves it toward the
 * viewer (`drawnThrough`), which is asked before every box that may be one
 * is painted (`paintPositioned`, `paintLines`) — there, and not in
 * `paintBox`, whose frame is one of three a level of nesting costs the
 * stack: a name more in it, and a document a thousand boxes deep ran out.
 */
function turns(box: Box): boolean {
  return drawnThrough(box.style);
}

/**
 * `paintBox` for a box whose ink bounds are not in the coordinates it is
 * being painted in, and so is not culled by them: one painted through a
 * matrix, in its own (`paintTransformed`).
 */
function paintPlaced(ctx: PaintContext, box: Box, options: PaintOptions): void {
  const opacity = opacityOf(box);
  if (opacity <= 0) return;
  const fade = opacity < 1 && typeof ctx.globalAlpha === 'number';
  if (fade) {
    ctx.save();
    ctx.globalAlpha = ctx.globalAlpha! * opacity;
  }
  paintUnfaded(ctx, box, options);
  if (fade) ctx.restore();
}

/**
 * A box on a layer of its own (`src/html/sprites.ts`): it and all it holds,
 * as laid out, at full opacity and through no matrix — the layer carries
 * both — on a context in the window's coordinates, as the document's are.
 * Nothing culls it: the layer holds the whole of it.
 */
export function paintLiftedBox(
  ctx: PaintContext,
  tree: BoxTree,
  box: Box,
  options: PaintOptions,
  /** The boxes lifted inside it, on layers of their own in its: holes in
   *  it, as it is one in the document. */
  holes: ReadonlySet<Box> | null = null,
): void {
  if (!canFill(ctx)) return;
  framed.any = tree.vertical;
  if (tree.mathml) mathml.any = true;
  brokenZIndex.any = tree.positionedInline;
  // where the document draws it: at the viewport, for one fixed to it or in
  // one that is (`atViewport`)
  const viewport = options.viewport;
  const placed =
    viewport && !options.atViewport && drawnAtViewport(box)
      ? { originX: viewport.x, originY: viewport.y, atViewport: true }
      : null;
  paintUnfaded(ctx, box, {
    ...options,
    ...placed,
    damage: null,
    clips: [],
    lifted: holes,
    sprites: null,
    matrix: undefined,
    canvasSource: canvasBackground(tree)?.source,
    negative: tree.negative,
    fixed: FIXED_BOXES.get(tree) ?? null,
    selectionStyler: options.selection ? tree.selectionStyler : null,
    shapeStyler: tree.shapeStyler,
    maskType: tree.maskType,
    drawingUnits: tree.drawingUnits,
    foreign: tree.foreign ?? null,
  });
}

/**
 * A box the document paints over a video, painted again over its player
 * (`HtmlViewNode.paintCovers`): as the document paints it as a layer — and
 * not as a box on a layer of its own is, `paintLiftedBox` — through its
 * matrix, at its opacity, through its filter, its mask and its clip path
 * (`paintPositioned`), on a context in the window's coordinates, as the
 * document's are, and where the viewport is, where it is fixed to it or in
 * a box that is — the controls over a player in a fixed box.
 * Nothing culls it, and nothing around it clips it but what the caller has.
 */
export function paintCover(
  ctx: PaintContext,
  tree: BoxTree,
  box: Box,
  options: PaintOptions,
): void {
  if (!canFill(ctx)) return;
  framed.any = tree.vertical;
  if (tree.mathml) mathml.any = true;
  brokenZIndex.any = tree.positionedInline;
  const inner: PaintOptions = {
    ...options,
    damage: null,
    clips: [],
    lifted: null,
    sprites: null,
    matrix: undefined,
    canvasSource: canvasBackground(tree)?.source,
    negative: tree.negative,
    fixed: FIXED_BOXES.get(tree) ?? null,
    selectionStyler: options.selection ? tree.selectionStyler : null,
    shapeStyler: tree.shapeStyler,
    maskType: tree.maskType,
    drawingUnits: tree.drawingUnits,
    foreign: tree.foreign ?? null,
  };
  // as `paintLiftedBox` places it: a box in a fixed one is no box `atViewport`
  // moves, and would be drawn at the document's top
  const viewport = options.viewport;
  const placed =
    viewport && !options.atViewport && drawnAtViewport(box)
      ? {
          ...inner,
          originX: viewport.x,
          originY: viewport.y,
          atViewport: true,
        }
      : inner;
  if (turns(box)) paintTransformed(ctx, box, placed);
  else paintBox(ctx, box, placed);
}

/** `paintPlaced` at full opacity: a box drawn on a surface of its own, which
 *  is faded as it is composited (`paintRaster`). */
function paintUnfaded(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
): void {
  if (!masked(box.style) || !paintMasked(ctx, box, options)) {
    paintClipped(ctx, box, options);
  }
}

/**
 * Whether all a box and what it holds draw is paths and flat colour:
 * backgrounds, borders, outlines and inline drawings with no text in them
 * — no text and no list marker, whose glyphs a context may not turn, and
 * no image but a drawing's, gradient, shadow or mask, which one draws through a picture's
 * transform (`paintTransformed`).
 */
function drawnAsPaths(box: Box, options?: PaintOptions): boolean {
  if (box.subtreeTextEnd > box.subtreeTextStart) return false;
  const stack: Box[] = [box];
  while (stack.length) {
    const at = stack.pop()!;
    // nor of what a frame's document or a canvas's picture is
    if (at.marker || at.replaced === 'frame') return false;
    // an image is its pixels, but one that is a drawing of paths, which was
    // soft where the raster of it was scaled up (WPT's
    // svg/coordinate-systems/view-transform-viewBox)
    if (at.replaced === 'image') {
      const image = options?.imageFor(at);
      if (!(image instanceof SvgDrawing && image.pathsAlone())) return false;
    }
    // a drawing's text is glyphs too: bun.sh's badge turned and its
    // words stayed level
    if (at.replaced === 'svg' && at.el && inlineDrawing(at.el).hasText()) {
      return false;
    }
    const style = at.style;
    if (
      style.backgroundImage !== null ||
      style.backgroundGradient !== null ||
      style.backgroundImages !== null ||
      style.boxShadow !== null ||
      style.borderImage.source !== null ||
      masked(style)
    ) {
      return false;
    }
    for (const child of at.children) stack.push(child);
  }
  return true;
}

/**
 * A transformed box painted on a surface of its own, as it was laid out,
 * and the surface drawn through its matrix: the part of what it draws that
 * the damage reaches, or the whole of it on the surface kept for a box
 * whose transform is animating (`paintSprite`). It is painted whole and
 * faded as the surface is drawn, as the group it is (CSS Color 4, 3.2): an
 * opacity on the box does not show its background through its text. True
 * where that is done — or is nothing to do, or cannot be: a part too large
 * for a surface, or a matrix that does not fit the fixed point a picture's
 * transform is sent in, which is one that draws the box a thirtieth its
 * size far across a window, or flatter than can be seen. None of it is
 * drawn then. False where the context has no surface to draw on, and the
 * caller draws the box through the matrix itself.
 */
function paintRaster(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  through: Matrix,
): boolean {
  if (!options.surface || !ctx.drawImage) return false;
  const opacity = opacityOf(box);
  if (opacity <= 0) return true;
  if (options.sprites && paintSprite(ctx, box, options, through, opacity)) {
    return true;
  }
  const own = ownBounds(box);
  let x0 = Math.floor(own.x + options.originX);
  let y0 = Math.floor(own.y + options.originY);
  let x1 = Math.ceil(own.x + own.width + options.originX);
  let y1 = Math.ceil(own.y + own.height + options.originY);
  const damage = options.damage;
  if (damage) {
    // a pixel more each way: the edge of what is drawn is sampled from
    // beside it
    x0 = Math.max(x0, Math.floor(damage.x) - 1);
    y0 = Math.max(y0, Math.floor(damage.y) - 1);
    x1 = Math.min(x1, Math.ceil(damage.x + damage.width) + 1);
    y1 = Math.min(y1, Math.ceil(damage.y + damage.height) + 1);
  }
  const w = x1 - x0;
  const h = y1 - y0;
  if (!(w > 0 && h > 0)) return true;
  if (w > RASTER_SIDE || h > RASTER_SIDE || w * h > RASTER_LIMIT) return true;
  if (!fitsFixedPoint(through, x0, y0)) return true;
  const surface = options.surface(w, h);
  if (!surface) return false;
  try {
    paintUnfaded(
      surface.getContext('2d') as PaintContext,
      box,
      onSurface(options, x0, y0, w, h),
    );
    drawThrough(ctx, surface, through, x0, y0, opacity);
    return true;
  } finally {
    surface.destroy?.();
  }
}

/**
 * A box drawn from the surface it keeps from one paint to the next
 * (`PaintOptions.sprites`), where it keeps one — its transform or its
 * opacity is animating: the whole box painted on it once, and each frame
 * after it only drawn through the matrix the frame has (`paintRaster`), or
 * at the opacity it has (`paintGroup`). A turn, a scale and an opacity
 * leave what is on the surface as it was. True where the box is drawn so;
 * false where it keeps no surface, and it is painted for this paint alone.
 *
 * What the surface holds is the box and all it holds, at the fraction of a
 * pixel its corner falls on — what every box in it is snapped to the grid
 * by — under the document selection's part in its text, and nothing else:
 * that is its key. Everything else that changes what it draws is a change
 * of its boxes, which the element forgets the surface for. The root's box
 * and the canvas's are not kept, nor one that draws against the viewport
 * inside it (`drawsAgainstViewport`), all of which draw what a scroll moves.
 */
function paintSprite(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  through: Matrix | null,
  opacity: number,
): boolean {
  const kept = spriteFor(box, options, through);
  if (!kept) return false;
  drawThrough(ctx, kept.surface, through, kept.x, kept.y, opacity);
  return true;
}

/** A surface kept for a box, with where its corner is. */
interface Kept {
  /** Shadows alone, to be drawn under the box, which is then painted as it
   *  is (`paintFiltered`), not a group the filter ran over. */
  direct?: boolean;
  surface: Offscreen;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** `paintSprite`'s surface: the one the box keeps, or a new one it keeps
 *  from now on with the box painted on it; null where it keeps none. */
function spriteFor(
  box: Box,
  options: PaintOptions,
  through: Placed | null,
): Kept | null {
  const sprites = options.sprites!;
  if (!box.parent || box === options.canvasSource) return null;
  // in its own coordinates where it is drawn through a matrix, and where it
  // is drawn otherwise — its ink, all of it
  const own = through
    ? ownBounds(box)
    : {
        x: box.boundsX,
        y: box.boundsY,
        width: box.boundsWidth,
        height: box.boundsHeight,
      };
  const left = own.x + options.originX;
  const top = own.y + options.originY;
  const x0 = Math.floor(left);
  const y0 = Math.floor(top);
  const w = Math.ceil(left + own.width) - x0;
  const h = Math.ceil(top + own.height) - y0;
  if (!(w > 0 && h > 0)) return null;
  if (w > RASTER_SIDE || h > RASTER_SIDE || w * h > RASTER_LIMIT) return null;
  // a projection is drawn a tile at a time, each tile's matrix asked then
  if (through?.length === 6 && !fitsFixedPoint(through, x0, y0)) return null;
  const key = spriteKey(box, options, through, left - x0, top - y0);
  let surface = sprites.kept(box, w, h, key);
  const on = (): PaintOptions =>
    through ? onSurface(options, x0, y0, w, h) : inGroup(options, x0, y0, w, h);
  if (surface) {
    const stale = sprites.stale?.(box);
    if (stale?.length) {
      drawOnKept(sprites, surface, (ctx) =>
        repaintStale(ctx, box, on(), options, x0, y0, w, h, stale),
      );
    }
  } else {
    // A box painted again at every frame of an animation inside it keeps
    // its surface however large, while the animation runs: what changes is
    // painted again on it, and the rest is not (`repaintStale`).
    const animated =
      sprites.animates(box) || (sprites.animatesWithin?.(box) ?? false);
    if (!animated && w * h > KEPT_STILL) return null;
    if (drawsAgainstViewport(box)) return null;
    surface = sprites.keep(box, w, h, key, animated);
    if (!surface) return null;
    drawOnKept(sprites, surface, (ctx) => paintUnfaded(ctx, box, on()));
  }
  return { surface, x: x0, y: y0, width: w, height: h };
}

/**
 * The part of a box's kept surface a build said changed — the ink, before
 * and after, of what moved inside the box, in the document's coordinates —
 * cleared and painted again, and the rest left as it is. One region round
 * them all: the boxes a damage reaches are painted whole, and what is
 * outside it is clipped away.
 */
function repaintStale(
  ctx: PaintContext,
  box: Box,
  on: PaintOptions,
  options: PaintOptions,
  x0: number,
  y0: number,
  width: number,
  height: number,
  stale: Rect[],
): void {
  if (!ctx.clearRect || !ctx.beginPath || !ctx.rect || !ctx.clip) return;
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const r of stale) {
    x1 = Math.min(x1, r.x);
    y1 = Math.min(y1, r.y);
    x2 = Math.max(x2, r.x + r.width);
    y2 = Math.max(y2, r.y + r.height);
  }
  // a pixel round it: what is drawn at the edge of a box is sampled from
  // beside it
  const ax = Math.max(0, Math.floor(x1 + options.originX) - x0 - 1);
  const ay = Math.max(0, Math.floor(y1 + options.originY) - y0 - 1);
  const bx = Math.min(width, Math.ceil(x2 + options.originX) - x0 + 1);
  const by = Math.min(height, Math.ceil(y2 + options.originY) - y0 + 1);
  if (!(bx > ax && by > ay)) return;
  const area = { x: ax, y: ay, width: bx - ax, height: by - ay };
  ctx.save();
  ctx.beginPath();
  ctx.rect(area.x, area.y, area.width, area.height);
  ctx.clip();
  ctx.clearRect(area.x, area.y, area.width, area.height);
  paintUnfaded(ctx, box, { ...on, damage: area });
  ctx.restore();
}

/**
 * A box a `filter`'s colour functions and blur are run over (Filter
 * Effects 1, 13): painted whole, as the group the filter makes it, on a
 * surface of its own as large as its ink — which takes in how far the
 * blur reaches past it (`filterOutsets`) — and the surface's pixels run
 * through the matrices and the blur before it is drawn, at the box's
 * opacity, and through `through` where it turns.
 * Where the context runs a filter itself, canvas's `filter`, the surface is
 * drawn through it; elsewhere its pixels come back a round trip after they
 * are asked for, so they are read and kept (`src/html/filters.ts`), and
 * until a read arrives the box is drawn from the one before, or not at
 * all. True where it is drawn so, or is to draw nothing yet; false where
 * there is nothing to run, or no way to — the headless mock, a
 * box too large for a surface, an inline box, whose text is drawn on its
 * block's lines — and the caller paints the box as it is.
 */
function paintFiltered(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  through: Matrix | null,
  opacity: number,
  blend: string | null = null,
): boolean {
  const colour = colourOf(box.style.filter!);
  if (!runsOverPixels(colour)) return false;
  // an inline box's is run over what it has on its lines (`paintApart`), and
  // lent to the floats and blocks it holds (`lendFilter`), which are all it
  // paints besides
  if (box.kind === 'inline') return false;
  if (passesThrough(box)) return false;
  const kept = filteredFor(
    ctx,
    box,
    options,
    through,
    colour!,
    opacity === 1 && blend === null && !through,
  );
  if (kept === null) return false;
  if (kept?.direct) {
    drawThrough(ctx, kept.surface, null, kept.x, kept.y, 1, null);
    paintFilterGroup(ctx, box, options);
  } else if (kept) {
    drawFiltered(ctx, box, options, through, kept, opacity, blend);
  }
  return true;
}

/**
 * Whether a box's `filter`, one `url()`, gives back what it is handed: every
 * primitive of its `<filter>` a Gaussian blur of no deviation, which is its
 * input (Filter Effects 1, 15.17), of the source, with a region and
 * subregions that hold all the box draws. Such a box is drawn as though
 * unfiltered: filtered, it was drawn from a surface of its own size, which a
 * transform around it scaled up soft (WPT's filter-effects/filter-scale-001).
 */
function passesThrough(box: Box): boolean {
  const list = box.style.filter!;
  if (list.length !== 1 || list[0].fn !== 'url') return false;
  const made = compileFor(box, list[0].url, list[0].scale, 0, 0);
  if (made === null || made === 'none' || !made.primitives.length) {
    return false;
  }
  const ink = {
    x: box.boundsX - box.x,
    y: box.boundsY - box.y,
    width: box.boundsWidth,
    height: box.boundsHeight,
  };
  const holds = (r: { x: number; y: number; width: number; height: number }) =>
    r.x <= ink.x + 0.5 &&
    r.y <= ink.y + 0.5 &&
    r.x + r.width >= ink.x + ink.width - 0.5 &&
    r.y + r.height >= ink.y + ink.height - 0.5;
  if (!holds(made.region)) return false;
  return made.primitives.every(
    (p) =>
      p.kind === 'fegaussianblur' &&
      p.params.sdx === 0 &&
      p.params.sdy === 0 &&
      // of the source, or of what an earlier one, as unchanging, made
      (p.inputs[0] === 'SourceGraphic' ||
        p.inputs[0] == null ||
        typeof p.inputs[0] === 'number') &&
      holds(p.sub),
  );
}

/** What a filter runs over: the box and what it holds, with its own
 *  `clip`, `clip-path` and mask left for after it (`drawFiltered`). */
function paintFilterGroup(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
): void {
  paintContent(ctx, box, pathClips(box) ? underPath(options) : options);
}

/**
 * A filtered box's output drawn, and then cut to its `clip` and its
 * `clip-path` and masked, which come after the filter (CSS Masking 1, 1.1:
 * filter, clipping, masking, opacity): a `drop-shadow()` reaches past the
 * box, and a clip of the box made before the filter let it out. Its own
 * overflow clip is of what it holds, and is in the group the filter runs
 * over.
 */
function drawFiltered(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  through: Matrix | null,
  kept: Kept,
  opacity: number,
  blend: string | null,
): void {
  const clips = (box.outOfFlow && box.style.clip !== null) || pathClips(box);
  const mask = masked(box.style);
  if (!clips && !mask) {
    drawThrough(ctx, kept.surface, through, kept.x, kept.y, opacity, blend);
    return;
  }
  ctx.save();
  if (blend !== null) ctx.globalCompositeOperation = blend;
  if (through) ctx.transform!(...through);
  if (opacity < 1 && typeof ctx.globalAlpha === 'number') {
    ctx.globalAlpha *= opacity;
  }
  const output = (on: PaintContext, at: PaintOptions): void => {
    const pushed = pushOwnClips(on, box, at);
    if (pushed < 0) return;
    on.drawImage!(
      kept.surface,
      kept.x + at.originX - options.originX,
      kept.y + at.originY - options.originY,
    );
    for (let i = 0; i < pushed; i += 1) on.restore();
  };
  if (!mask || !paintMasked(ctx, box, options, output)) output(ctx, options);
  ctx.restore();
}

/**
 * How many boxes a subtree has, or 0 where something in it blends with, or
 * filters, what is behind it, or it is more than `most` boxes: what a group
 * isolates and drawing the boxes straight onto the window does not.
 */
function plainSubtree(box: Box, most: number): number {
  let left = most;
  const walk = (b: Box): boolean => {
    left -= 1;
    if (left < 0) return false;
    if (b.style.mixBlendMode !== 'normal' || b.style.backdropFilter !== null) {
      return false;
    }
    for (const child of b.children) if (!walk(child)) return false;
    return true;
  };
  return walk(box) ? most - left : 0;
}

/**
 * The surface a filtered box is drawn from (`paintFiltered`): the newest
 * pixels read for its element, run through the matrices it has now, and a
 * read asked for where those were not read under the key it draws under
 * now (`spriteKey`). Undefined where nothing the box's size has been read
 * yet, and nothing is drawn; null where no surface can be had.
 */
function filteredFor(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  through: Placed | null,
  colour: ColourFilter,
  /** Whether the box may be drawn over its shadows as it is: not faded,
   *  blended or moved through a matrix. */
  plain = false,
  /** What draws the group, where it is not the box's own paint: an inline
   *  box's, on its block's lines (`paintApart`). */
  group: (on: PaintContext, at: PaintOptions) => void = (on, at) =>
    paintGroupOf(on, box, at),
): Kept | null | undefined {
  const store = options.filters;
  if (!store || !options.surface || !ctx.drawImage) return null;
  // a shadow in `currentColor` is in the box's colour
  let steps = colour.steps && resolvedSteps(colour.steps, box.style.color);
  let own =
    FILTERED_INK.get(box) ??
    (through
      ? ownBounds(box)
      : {
          x: box.boundsX,
          y: box.boundsY,
          width: box.boundsWidth,
          height: box.boundsHeight,
        });
  if (
    own.width >= RASTER_SIDE ||
    own.height >= RASTER_SIDE ||
    own.width * own.height >= RASTER_LIMIT
  ) {
    const drawn = filteredInkDrawn(box);
    own = (drawn && meet(own, drawn)) ?? own;
  }
  const under = FILTERED_CANVAS.get(box);
  const area = under && !through ? canvasExtent(under.tree, options) : null;
  if (area) {
    const x = Math.min(own.x, area.x - options.originX);
    const y = Math.min(own.y, area.y - options.originY);
    own = {
      x,
      y,
      width: Math.max(own.x + own.width, area.x + area.w - options.originX) - x,
      height:
        Math.max(own.y + own.height, area.y + area.h - options.originY) - y,
    };
  }
  const left = own.x + options.originX;
  const top = own.y + options.originY;
  const x0 = Math.floor(left);
  const y0 = Math.floor(top);
  if (!(own.width > 0 && own.height > 0)) return undefined;
  // a pixel more than the box each way, wherever within a pixel its corner
  // falls: a box moving a fraction at a time — a card lifted on hover —
  // came to one height and the next alternately, and what was read at the
  // other was no use to it
  const w = Math.ceil(own.width) + 1;
  const h = Math.ceil(own.height) + 1;
  if (w > RASTER_SIDE || h > RASTER_SIDE || w * h > RASTER_LIMIT) return null;
  if (through?.length === 6 && !fitsFixedPoint(through, x0, y0)) {
    return undefined;
  }
  // a `url()` is its `<filter>` compiled for the box as it is drawn on the
  // surface: none there, and the list is ignored; one that draws nothing,
  // and the box is not drawn
  let graphed = false;
  // what its `feImage`s show that is to be drawn is drawn below the box, and
  // read with it
  const pictures: FilterPicture[] = [];
  let tall = h;
  if (steps?.some((step) => step.kind === 'svg')) {
    const made = graphStepsFor(
      steps,
      box,
      box.x + options.originX - x0,
      box.y + options.originY - y0,
      options,
      h,
      pictures,
    );
    if (made === null) return null;
    if (made === 'none') return undefined;
    steps = made;
    graphed = true;
    for (const picture of pictures) {
      tall = Math.max(tall, picture.y + picture.height);
    }
    if (tall > RASTER_SIDE || w * tall > RASTER_LIMIT) return null;
  }
  // what the box draws, and not where within a pixel its corner falls,
  // which moves under it every frame of a transition (`placed`)
  const fx = left - x0;
  const fy = top - y0;
  let key = spriteKey(box, options, through, 0, 0);
  // a background fixed to the viewport in it is where the viewport is
  if (drawsAgainstViewport(box)) {
    key += ` ${options.viewport?.x ?? 0} ${options.viewport?.y ?? 0}`;
  }
  for (const picture of pictures) key += ` ${picture.key}`;
  const kept = store.at(box.el ?? box, box.pseudo ?? '', box, w, tall, key);
  // shadows alone, kept for this silhouette, under a box that holds nothing
  // and is cut by nothing: the shadows and then the box, drawn where they
  // go, which is the group over the shadows drawn there, and costs the
  // group, the surface it is composed on and the one it is drawn from
  if (
    plain &&
    steps &&
    plainSubtree(box, 24) > 0 &&
    steps.every((step) => step.kind === 'shadow') &&
    !(box.outOfFlow && box.style.clip !== null) &&
    !pathClips(box) &&
    !masked(box.style) &&
    'filter' in ctx
  ) {
    const under = store.shadowsUnder(kept, stepsKey(steps), fx, fy);
    if (under) {
      return {
        direct: true,
        surface: under,
        x: left - kept.rawX,
        y: top - kept.rawY,
        width: w,
        height: h,
      };
    }
  }
  // a context that runs a filter itself — react-x11's native ones, canvas's
  // `filter` — is handed the group this paint makes, and nothing lags
  if (!store.unfiltered && !graphed && 'filter' in ctx) {
    if (!kept.fresh) {
      const made = store.group(kept, fx, fy);
      if (!made) return null;
      group(
        made.ctx as PaintContext,
        through
          ? onSurface(options, x0, y0, w, h)
          : inGroup(options, x0, y0, w, h),
      );
    }
    const out = steps
      ? store.through(kept, stepsKey(steps), steps)
      : store.through(kept, colour.css);
    if (out) {
      store.placed(kept, fx, fy);
      return {
        surface: out,
        x: left - kept.rawX,
        y: top - kept.rawY,
        width: w,
        height: h,
      };
    }
  }
  if (!kept.fresh && !kept.reading) {
    const surface = options.surface(w, tall);
    if (!surface) return null;
    const on = surface.getContext('2d') as PaintContext;
    const groupRead = { pending: false };
    if (pictures.length) {
      on.save();
      on.beginPath?.();
      on.rect?.(0, 0, w, h);
      on.clip?.();
    }
    group(on, {
      ...(through
        ? onSurface(options, x0, y0, w, h)
        : inGroup(options, x0, y0, w, h)),
      groupRead,
    });
    if (pictures.length) on.restore();
    for (const picture of pictures) {
      on.save();
      on.beginPath?.();
      on.rect?.(picture.x, picture.y, picture.width, picture.height);
      on.clip?.();
      picture.draw(on);
      on.restore();
    }
    // a backdrop in it is still on its way: read once it has come, at the
    // paint its arrival asks for, and draw what was read before till then
    if (groupRead.pending) surface.destroy?.();
    else if (!store.read(kept, surface, on, fx, fy)) return null;
  }
  // the newest pixels read for it, through the filter it has now: a read
  // under way lags what is drawn, and never the filter. One read with the
  // box's corner at another fraction of a pixel is drawn with that corner
  // where the box's is now: drawn at the box's whole pixel, a phone that
  // turned and rose on ekazinich.com's hover jumped a pixel at each frame
  // drawn from a read and back at each drawn from the next
  if (!kept.raw) return undefined;
  const surface = store.filtered(
    kept,
    colour.matrices,
    steps ? stepsKey(steps) : colour.key,
    colour.blur,
    steps,
  );
  if (!surface) return undefined;
  store.placed(kept, fx, fy);
  return {
    surface,
    x: left - kept.rawX,
    y: top - kept.rawY,
    width: w,
    height: h,
  };
}

/** A list's steps with each shadow's colour resolved against the box's,
 *  the list's own where none names `currentColor`. */
function resolvedSteps(
  steps: readonly FilterStep[],
  current: string,
): readonly FilterStep[] {
  let out: FilterStep[] | null = null;
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    if (step.kind !== 'shadow') continue;
    const color = inkColor(step.color, current);
    if (color === step.color) continue;
    out ??= steps.slice();
    out[i] = { ...step, color };
  }
  return out ?? steps;
}

/** The `<filter>` a `url()` names, in the document `box` is in, or in the
 *  one a `data:` URL holds: null for one it does not have, or that is no
 *  `<filter>`. */
function filterElementOf(box: Box, url: string): Element | null {
  const hash = url.indexOf('#');
  if (hash < 0) return null;
  const el = /^data:/i.test(url)
    ? dataElement(url)
    : (documentIds(box)?.get(url.slice(hash + 1)) ?? null);
  return el && tagOf(el) === 'filter' ? el : null;
}

/**
 * A box's reference box for a `<filter>` its `filter` names, from its own
 * corner: its border box and the bounds of all it holds, as Blink takes the
 * bounding box with the stacking children (`FilterReferenceBox`). A region
 * and an `objectBoundingBox` length are fractions of it; of the border box
 * alone, a filter on a box around a scaled child cut the child to half of
 * where it is drawn (WPT's filter-effects/filter-region-transformed-child-001).
 */
const FILTER_REFERENCE = new WeakMap<
  Box,
  { x: number; y: number; width: number; height: number }
>();

/** Whether a box's `filter` names a `<filter>` by a `url()`. */
function filterNamesGraph(box: Box): boolean {
  return !!box.style.filter?.some((f) => f.fn === 'url');
}

/**
 * The `<filter>` a `url()` step names compiled for `box`, whose border box
 * is drawn with its corner at (`ex`, `ey`): its user space is the border
 * box's, from that corner, in CSS pixels, and its bounding box the border
 * box (Filter Effects 1, 9.5). Null where the url names no `<filter>`.
 */
function compileFor(
  box: Box,
  url: string,
  scale: number,
  ex: number,
  ey: number,
): CompiledFilter | 'none' | null {
  const el = filterElementOf(box, url);
  if (!el) return null;
  const ids = documentIds(box);
  const s = scale > 0 ? scale : 1;
  let ref = FILTER_REFERENCE.get(box) ?? {
    x: 0,
    y: 0,
    width: box.width,
    height: box.height,
  };
  // an inline box's is the rectangle around its fragments
  if (box.kind === 'inline') {
    const around = fragmentsRect(box);
    if (!around) return 'none';
    ex += around.x - box.x;
    ey += around.y - box.y;
    ref = { ...around, x: 0, y: 0 };
  }
  return compileFilter(
    el,
    {
      matrix: [s, 0, 0, s, ex, ey],
      bbox: {
        x: ref.x / s,
        y: ref.y / s,
        width: ref.width / s,
        height: ref.height / s,
      },
      viewport:
        box.kind === 'inline'
          ? [ref.width / s, ref.height / s]
          : [box.width / s, box.height / s],
      color: box.style.color,
      em: box.style.fontSize / s,
    },
    (id) => ids?.get(id) ?? null,
  );
}

/** The `<filter>`s a box's `filter` list names, compiled with its border
 *  box's corner at (`ex`, `ey`): what reaches past the box. Null for none,
 *  and for a list one of whose urls names nothing. */
function filterGraphsOf(
  box: Box,
  list: readonly FilterFunction[],
  ex: number,
  ey: number,
): CompiledFilter[] | null {
  let out: CompiledFilter[] | null = null;
  for (const f of list) {
    if (f.fn !== 'url') continue;
    const made = compileFor(box, f.url, f.scale, ex, ey);
    if (made === null) return null;
    if (made === 'none') continue;
    (out ??= []).push(made);
  }
  return out;
}

/** What each `<filter>` came to, by its signature, as of a tree
 *  generation (`filterVersion`). */
const FILTER_VERSIONS = new WeakMap<
  Element,
  { generation: number; text: string; version: number }
>();
let filterVersions = 0;

/**
 * A number that moves only where what `filter` compiles from moves
 * (`filterSignature`): what a cache of a filter's output keys on. Keyed on
 * the tree's generation, any change anywhere in the document ran every
 * filtered box's graph again at its next paint, and a page that touches its
 * tree at every frame of a scroll — glisse's docs — ran a displacement map
 * over its whole glass sidebar at every frame.
 */
function filterVersion(box: Box, filter: Element): number {
  const generation = treeGeneration();
  const kept = FILTER_VERSIONS.get(filter);
  if (kept?.generation === generation) return kept.version;
  const ids = documentIds(box);
  const text = filterSignature(filter, (id) => ids?.get(id) ?? null);
  if (kept && kept.text === text) {
    kept.generation = generation;
    return kept.version;
  }
  const version = ++filterVersions;
  FILTER_VERSIONS.set(filter, { generation, text, version });
  return version;
}

/** What an `feImage` in a box's filter shows where that has to be drawn: an
 *  element of the document, or a drawing. Drawn in a rectangle the filter
 *  region's size on the rows below the box, on the surface the box is read
 *  from, and read with it (`CompiledFilter.stacked`): a read of its own
 *  would land a round trip apart from the box's. */
interface FilterPicture {
  x: number;
  y: number;
  width: number;
  height: number;
  /** What it is drawn from, for the read's key. */
  key: string;
  draw(on: PaintContext): void;
}

/** A list's steps with each `url()` compiled for the box as it is drawn on
 *  a surface with its border box's corner at (`ex`, `ey`): null where one
 *  names no `<filter>`, which has the whole list ignored (Filter Effects 1,
 *  4), and `'none'` where one leaves the box undrawn. What their `feImage`s
 *  show that has to be drawn is put in `pictures`, from the row `top` on. */
function graphStepsFor(
  steps: readonly FilterStep[],
  box: Box,
  ex: number,
  ey: number,
  options: PaintOptions,
  top: number,
  pictures: FilterPicture[],
): FilterStep[] | null | 'none' {
  const out: FilterStep[] = [];
  let row = top;
  for (const step of steps) {
    if (step.kind !== 'svg') {
      out.push(step);
      continue;
    }
    const made = compileFor(box, step.url, step.scale, ex, ey);
    if (made === null) return null;
    if (made === 'none') return 'none';
    const version = filterVersion(box, filterElementOf(box, step.url)!);
    const named = namedImages(made, box, options);
    const drawn = drawnImages(made, box, step.scale, options);
    let filter = named ? { ...made, images: named.images } : made;
    if (drawn.size) {
      filter = { ...filter, stacked: [...drawn.keys()], stackTop: row };
      for (const picture of drawn.values()) {
        const at = row;
        pictures.push({
          ...picture,
          y: at,
          draw: (on) => {
            on.translate?.(0, at - made.region.y);
            picture.draw(on);
          },
        });
        row += made.region.height;
      }
    }
    out.push({
      kind: 'graph',
      filter,
      key:
        `${step.url} ${made.key} ${version} ${box.style.color}` +
        (named?.key ?? ''),
    });
  }
  return out;
}

/**
 * The images a filter's `feImage`s name by a URL, each fitted into its
 * subregion (`feImagePixels`), and what that says of them for a key: asked
 * for where they are not in yet (`askImage`), whose arrival paints the box
 * again, and nothing drawn for them till then. An image whose pixels are
 * not ours to read — a native one's — is nothing, as it was. Null where
 * the filter names none.
 */
function namedImages(
  filter: CompiledFilter,
  box: Box,
  options: PaintOptions,
): { images: Map<string, StraightPixels>; key: string } | null {
  let images: Map<string, StraightPixels> | null = null;
  let key = '';
  for (const prim of filter.primitives) {
    if (prim.kind !== 'feimage') continue;
    const href = String(prim.params.href ?? '');
    if (!href || href.startsWith('#') || /^data:image\/svg\+xml/i.test(href)) {
      continue;
    }
    images ??= new Map();
    const got = options.backgroundImageFor?.(href, box) ?? null;
    if (!got) {
      options.askImage?.(href, box);
      key += ` ${href}:-`;
      continue;
    }
    const raster = got.image as Partial<StraightPixels> | null;
    const data = raster?.data;
    const width = raster?.width ?? 0;
    const height = raster?.height ?? 0;
    if (!data || data.length !== width * height * 4) {
      key += ` ${href}:?`;
      continue;
    }
    images.set(
      href,
      feImagePixels(prim, filter.region, { width, height, data }),
    );
    key += ` ${href}:${width}x${height}`;
  }
  return images ? { images, key } : null;
}

/**
 * What a box's `<filter>` shows by an `feImage` that has to be drawn
 * (`FilterPicture`), each as it is drawn in the filter's own pixels, by the
 * name it is read back under: an element of the document, drawn from its
 * subregion's corner as a `<use>` of it would be (Filter Effects 1, 9.15; as
 * Chromium and WebKit place one, and Firefox shows none), and a drawing,
 * fitted into its subregion.
 */
function drawnImages(
  filter: CompiledFilter,
  box: Box,
  scale: number,
  options: PaintOptions,
): Map<string, FilterPicture> {
  const out = new Map<string, FilterPicture>();
  const { region } = filter;
  for (const prim of filter.primitives) {
    if (prim.kind !== 'feimage') continue;
    const href = String(prim.params.href ?? '');
    const sub = prim.whole ?? prim.sub;
    if (!href || !(sub.width > 0 && sub.height > 0)) continue;
    const fit = String(prim.params.fit ?? 'xMidYMid meet');
    const add = (
      name: string,
      key: string,
      draw: FilterPicture['draw'],
    ): void => {
      if (!out.has(name)) out.set(name, { ...region, key, draw });
    };
    if (href[0] === '#') {
      const ids = documentIds(box);
      const id = href.slice(1);
      const el = ids?.get(id);
      if (!el) continue;
      const s = scale > 0 ? scale : 1;
      const width = region.width + Math.max(0, region.x - sub.x);
      const height = region.height + Math.max(0, region.y - sub.y);
      add(id, `${href} ${treeGeneration()}`, (on) =>
        elementDrawing(
          el,
          ids!,
          width / s,
          height / s,
          options.maskType?.shapes?.(el) ?? null,
        ).drawImage(
          on as unknown as Parameters<SvgDrawing['drawImage']>[0],
          sub.x,
          sub.y,
          width,
          height,
          s,
          box.style.colorScheme,
          surfaceMaker(options),
        ),
      );
      continue;
    }
    // a drawing in its URL is read as it is drawn, once a read
    const written = /^data:image\/svg\+xml/i.test(href);
    const loaded = written
      ? null
      : options.backgroundImageFor?.(href, box)?.image;
    if (!written && !(loaded instanceof SvgDrawing)) continue;
    add(href, `${href} ${fit}`, (on) =>
      (written ? dataDrawing(href, fit) : (loaded as SvgDrawing))?.drawImage(
        on as unknown as Parameters<SvgDrawing['drawImage']>[0],
        sub.x,
        sub.y,
        sub.width,
        sub.height,
        scale > 0 ? scale : 1,
        box.style.colorScheme,
        surfaceMaker(options),
        fit,
      ),
    );
  }
  return out;
}

/** A number for each highlight's styler, which stands for the style it
 *  lights text in while the styler lives (`BoxTree.highlightStyler`). */
const STYLER_IDS = new WeakMap<SelectionStyler, number>();
let stylerIds = 0;

/** What a kept surface's drawing depends on beyond its box's: whether it
 *  is drawn through a matrix, where its corner falls within a pixel, the
 *  display's scale, the part of the box's text the selection covers, and
 *  in what colour, and each custom highlight's part, and its style. */
function spriteKey(
  box: Box,
  options: PaintOptions,
  through: Placed | null,
  fractionX: number,
  fractionY: number,
): string {
  let selected = '';
  const range = options.selection;
  if (range && range.end > range.start) {
    const from = Math.max(range.start, box.subtreeTextStart);
    const to = Math.min(range.end, box.subtreeTextEnd);
    if (to > from) selected = `${from}-${to} ${options.selectionColor}`;
  }
  // a highlight a page sets after the surface was drawn is drawn on a new
  // one, as the selection is
  for (const lit of options.highlights ?? []) {
    const from = Math.max(lit.selection.start, box.subtreeTextStart);
    const to = Math.min(lit.selection.end, box.subtreeTextEnd);
    if (to <= from) continue;
    let id = STYLER_IDS.get(lit.styler);
    if (id === undefined) STYLER_IDS.set(lit.styler, (id = ++stylerIds));
    selected += ` h${id}:${from}-${to}`;
  }
  // The projection is not in it: a box drawn through one is painted on
  // the surface as it was laid out, and the tiles are the paint's. A
  // scroll that only changes the projection keeps the raster.
  const kind = through ? 'turned' : 'group';
  return `${kind} ${fractionX} ${fractionY} ${options.scale ?? 1} ${selected}`;
}

/** Whether a box or anything in it draws a background fixed to the
 *  viewport, which a scroll moves under it. */
export function drawsAgainstViewport(box: Box): boolean {
  const stack: Box[] = [box];
  while (stack.length) {
    const at = stack.pop()!;
    const style = at.style;
    if (
      style.backgroundAttachment === 'fixed' ||
      style.backgroundAttachments?.includes('fixed')
    ) {
      return true;
    }
    for (const child of at.children) stack.push(child);
  }
  return false;
}

/** Whether a box holds one fixed to the viewport, which is drawn where the
 *  viewport is now — past the ink the box was laid out with, once the
 *  document scrolls — and so is no part of a surface the size of that ink.
 *  A transform holds the fixed boxes in it, and an opacity does not. */
function holdsViewportFixed(box: Box, options: PaintOptions): boolean {
  if (!options.fixed) return false;
  for (const fixed of options.fixed) {
    for (let at = fixed.parent; at; at = at.parent) if (at === box) return true;
  }
  return false;
}

/**
 * A box under full opacity painted whole on a surface of its own, and the
 * surface drawn at its opacity: the group CSS Color 4 (3.2) makes it, where
 * fading each thing it draws on its own showed the one under it through it —
 * a card's background through its text, a header through the badge over
 * it. The surface is the part of the box's ink the damage reaches; while
 * the box's opacity animates, all of it, kept from one frame to the next
 * (`paintSprite`), so a frame of a fade draws the surface at another
 * opacity and paints nothing. A positioned box in it that escapes a clip
 * around it is painted where that clip ends, outside the group, as it was.
 * True where the box is drawn so; false where there is no surface to be
 * had — the headless mock — or a part too large for one, where nothing
 * it draws can fall on anything else it draws (`drawsOverItself`), which
 * fading each thing does as well, where it holds a box fixed to the
 * viewport (`holdsViewportFixed`), or where the context is a native one
 * (`groupsOnSurfaces`), and the caller fades each.
 */
function paintGroup(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  opacity: number,
  blend: string | null = null,
  isolates = false,
): boolean {
  // a group that blends with what is under it, or that what blends in it
  // meets, is one whatever it draws, and drawn at every paint: what it
  // comes to changes with what is under it. And it is one on any context
  // that draws a surface, where one that is only faded is had only where
  // a surface is cheap to fade (`groupsOnSurfaces`): drawn a thing at a
  // time, what it draws over itself blends with itself
  const blends = blend !== null || isolates;
  if (!options.surface || !(blends ? ctx.drawImage : groupsOnSurfaces(ctx))) {
    return false;
  }
  if (
    (!blends && !drawsOverItself(ctx, box, options)) ||
    holdsViewportFixed(box, options)
  ) {
    return false;
  }
  if (
    !blends &&
    options.sprites &&
    paintSprite(ctx, box, options, null, opacity)
  ) {
    return true;
  }
  const ink = groupInk(box);
  let x0 = Math.floor(ink.x + options.originX);
  let y0 = Math.floor(ink.y + options.originY);
  let x1 = Math.ceil(ink.x + ink.width + options.originX);
  let y1 = Math.ceil(ink.y + ink.height + options.originY);
  const damage = options.damage;
  if (damage) {
    x0 = Math.max(x0, Math.floor(damage.x));
    y0 = Math.max(y0, Math.floor(damage.y));
    x1 = Math.min(x1, Math.ceil(damage.x + damage.width));
    y1 = Math.min(y1, Math.ceil(damage.y + damage.height));
  }
  const w = x1 - x0;
  const h = y1 - y0;
  if (!(w > 0 && h > 0)) return true;
  if (w > RASTER_SIDE || h > RASTER_SIDE || w * h > RASTER_LIMIT) return false;
  const surface = options.surface(w, h);
  if (!surface) return false;
  try {
    paintUnfaded(
      surface.getContext('2d') as PaintContext,
      box,
      blends
        ? onSurface(options, x0, y0, w, h)
        : inGroup(options, x0, y0, w, h),
    );
    drawThrough(ctx, surface, null, x0, y0, opacity, blend);
    return true;
  } finally {
    surface.destroy?.();
  }
}

/**
 * `paintGroup` for a box drawn through its matrix by the context itself
 * (`paintTransformed`): drawn through the matrix onto a surface the size of
 * the part of where it lands that the damage reaches, as the window would
 * have it, and the surface drawn at the box's opacity. Its text is turned
 * as the context turns text, and nothing is resampled.
 */
function paintGroupThrough(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  inside: PaintOptions,
  through: Matrix,
  opacity: number,
  blend: string | null = null,
  isolates = false,
): boolean {
  // one that blends, or that what blends in it meets, is a group wherever
  // a surface is drawn, and made at every paint, as `paintGroup` has it
  const blends = blend !== null || isolates;
  if (!options.surface || !(blends ? ctx.drawImage : groupsOnSurfaces(ctx))) {
    return false;
  }
  // A box that does not draw over itself is faded a thing at a time, and
  // one faded as a group is the same but for how each edge pixel rounds, a
  // level or two of 255 apart: drawn from a group kept for it, not one made
  // at every paint. Not one with text in it, which CoreGraphics sets
  // otherwise on a surface with nothing under it.
  const over = blends || drawsOverItself(ctx, box, options);
  if (!over && box.subtreeTextEnd > box.subtreeTextStart) return false;
  // a box that turns has its own ink bounds where it is drawn
  let x0 = Math.floor(box.boundsX + options.originX);
  let y0 = Math.floor(box.boundsY + options.originY);
  let x1 = Math.ceil(box.boundsX + box.boundsWidth + options.originX);
  let y1 = Math.ceil(box.boundsY + box.boundsHeight + options.originY);
  if (!blends && groupKept(ctx, box, options, inside, through, opacity)) {
    return true;
  }
  if (!over) return false;
  const damage = options.damage;
  if (damage) {
    x0 = Math.max(x0, Math.floor(damage.x));
    y0 = Math.max(y0, Math.floor(damage.y));
    x1 = Math.min(x1, Math.ceil(damage.x + damage.width));
    y1 = Math.min(y1, Math.ceil(damage.y + damage.height));
  }
  const w = x1 - x0;
  const h = y1 - y0;
  if (!(w > 0 && h > 0)) return true;
  if (w > RASTER_SIDE || h > RASTER_SIDE || w * h > RASTER_LIMIT) return false;
  const surface = options.surface(w, h);
  if (!surface) return false;
  try {
    // A surface's context may be its one state for good (the Cocoa one
    // is): the matrix is put back as it was.
    const on = surface.getContext('2d') as PaintContext;
    on.save();
    on.translate!(-x0, -y0);
    on.transform!(
      through[0],
      through[1],
      through[2],
      through[3],
      through[4],
      through[5],
    );
    // what it draws clear of the surface is clear of the surface's corner
    paintUnfaded(on, box, {
      ...inside,
      matrix: multiply([1, 0, 0, 1, -x0, -y0], through),
    });
    on.restore();
    drawThrough(ctx, surface, null, x0, y0, opacity, blend);
    return true;
  } finally {
    surface.destroy?.();
  }
}

/**
 * A group drawn through its matrix (`paintGroupThrough`) from the surface
 * kept for its box (`PaintOptions.sprites`), painted whole once and drawn
 * again for as long as the matrix — and the fraction of a pixel it puts the
 * box at — is what it was: the surface a paint of the group would make,
 * made once. Zen Garden 214's enso, an image an animation scales and fades
 * and whose matrix moves a step every half second, was set from its paths
 * at every frame of a resize that only moved it. Kept as a box drawn on a
 * surface is kept (`spriteFor`): a still one no larger than a card, and
 * none that draws against the viewport. False where it keeps none.
 */
function groupKept(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  inside: PaintOptions,
  through: Matrix,
  opacity: number,
): boolean {
  const sprites = options.sprites;
  if (!sprites) return false;
  // where it is drawn: its corner on the pixel it is drawn from
  // (`paintTransformed`), and its ink moved as far
  const left = box.x + options.originX;
  const top = box.y + options.originY;
  const bx = Math.round(left);
  const by = Math.round(top);
  const x0 = Math.floor(box.boundsX + options.originX + bx - left);
  const y0 = Math.floor(box.boundsY + options.originY + by - top);
  const x1 = Math.ceil(
    box.boundsX + box.boundsWidth + options.originX + bx - left,
  );
  const y1 = Math.ceil(
    box.boundsY + box.boundsHeight + options.originY + by - top,
  );
  const w = x1 - x0;
  const h = y1 - y0;
  if (!(w > 0 && h > 0)) return false;
  if (w > RASTER_SIDE || h > RASTER_SIDE || w * h > RASTER_LIMIT) return false;
  const animated =
    sprites.animates(box) || (sprites.animatesWithin?.(box) ?? false);
  if (!animated && w * h > KEPT_STILL) return false;
  if (!box.parent || box === options.canvasSource) return false;
  if (drawsAgainstViewport(box)) return false;
  // the matrix, and where it puts the box's corner from the surface's,
  // which a move of the box leaves where it was
  const at = (n: number): number => Math.round(n * 1e6) / 1e6;
  const key =
    `through|${through[0]},${through[1]},${through[2]},${through[3]},` +
    `${at(through[0] * bx + through[2] * by + through[4] - x0)},` +
    `${at(through[1] * bx + through[3] * by + through[5] - y0)}`;
  let surface = sprites.kept(box, w, h, key);
  // what a build since changed inside it is painted again, with the rest
  if (surface && sprites.stale?.(box)?.length) surface = null;
  if (!surface) {
    surface = sprites.keep(box, w, h, key, animated);
    if (!surface) return false;
    drawOnKept(sprites, surface, (on) => {
      on.translate!(-x0, -y0);
      on.transform!(
        through[0],
        through[1],
        through[2],
        through[3],
        through[4],
        through[5],
      );
      paintUnfaded(on, box, {
        ...inside,
        damage: null,
        matrix: multiply([1, 0, 0, 1, -x0, -y0], through),
      });
    });
  }
  drawThrough(ctx, surface, null, x0, y0, opacity);
  return true;
}

/**
 * Whether a context fades a group on a surface of its own (`paintGroup`):
 * ntk's, which X11 and Wayland draw with, whose server composites a surface
 * in a request and sets a box's glyphs again from scratch; and a native one
 * that says a surface under an alpha costs about what it costs at 1
 * (`fadesSurfacesCheaply`, react-x11#810) — macOS over a bridge that scales
 * a surface's pixels rather than drawing it through CoreGraphics' own
 * alpha, which cost a faded card twice what drawing it again did. A native
 * context that does not say so — Windows, and macOS over an older bridge —
 * fades each thing a box draws, as every context did.
 */
function groupsOnSurfaces(ctx: PaintContext): boolean {
  if (!ctx.drawImage) return false;
  return ctx.scalesText !== true || ctx.fadesSurfacesCheaply === true;
}

/** What a paint of the document hands the boxes with a `backdrop-filter`
 *  in it (`paintBackdrop`): the tree and the options it began with, the
 *  matrix those draw through, each backdrop made in it so far — a later
 *  box's backdrop holds an earlier box, which draws its own from here
 *  rather than painting the document again — and, in the paint that makes
 *  one, the box it stops at. */
interface BackdropPaint {
  tree: BoxTree;
  root: PaintOptions;
  made: Map<Box, Backdrop | null>;
  /** Where backdrops earlier in the paint are still being read back, in
   *  the window's pixels: one after them that they meet waits, rather than
   *  read what is behind it without them. */
  waiting?: Rect[];
  until: { box: Box; reached: boolean } | null;
  matrix: Matrix | undefined;
  /** The canvas the paint drew small (`smoothCanvas`), which what is
   *  behind a box is drawn from where it covers it. */
  canvas?: Backdrop;
}

/** What is behind a box, filtered, on a surface `across` by `down` that is
 *  drawn over the window's rectangle at (`x`, `y`), `width` by `height`. */
interface Backdrop {
  surface: Offscreen;
  /** The surface is the `FilterStore`'s, kept from paint to paint, and not
   *  the paint's to destroy: one destroyed was drawn from at the next
   *  paint, by then another surface's pixels. */
  kept?: boolean;
  across: number;
  down: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What a box's backdrop is filtered by: `backdropFilter`'s, or a list of
 *  one `url()`, its `<filter>` compiled for the box's border box
 *  (`backdropUrl`). */
interface BackdropFilter {
  colours: string;
  blur: number;
  url?: { step: FilterStep; key: string };
  /** The list's steps, where a `drop-shadow()` is among them. */
  steps?: FilterStep[];
}

/**
 * A `backdrop-filter` of one `url()` naming a `<filter>` in the document,
 * compiled for the box's border box as a box's own `filter` is
 * (`compileFor`), its corner at the read's: run over what is behind the
 * box where that is read back (Filter Effects 2, 3; WPT's filter-effects/
 * backdrop-filter-svg and backdrop-filter-reference-filter-mutated). Null
 * for any other list, and for a url that names no `<filter>`, which has
 * the list ignored (Filter Effects 1, 4).
 */
function backdropUrl(box: Box): BackdropFilter | null {
  const list = box.style.backdropFilter;
  if (list?.length !== 1 || list[0].fn !== 'url') return null;
  const { url, scale } = list[0];
  const made = compileFor(box, url, scale, 0, 0);
  if (!made || made === 'none') return null;
  const version = filterVersion(box, filterElementOf(box, url)!);
  const key = `${url} ${made.key} ${version} ${box.style.color}`;
  return {
    colours: '',
    blur: 0,
    url: { step: { kind: 'graph', filter: made, key }, key },
  };
}

/** How many pixels across a blur's standard deviation is when what it
 *  blurs is painted for it (`makeBackdrop`): a Gaussian leaves nothing
 *  finer, so painting it finer is work the blur throws away. */
const BACKDROP_PX = 2;

/**
 * What is painted behind a box with a `backdrop-filter`, filtered, cut to
 * the box's border box, rounded as the box is, before the box paints
 * (Filter Effects 2, 3) — the frosted glass of a card over a page. Made
 * once a paint (`makeBackdrop`), where a later box's backdrop draws it
 * again. Nothing where no surface runs the filter — ntk's, on X11 and
 * Wayland, and the headless mock's — or the box is drawn through a matrix,
 * or its own background hides all of it.
 */
function paintBackdrop(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  /** Where it is drawn: the box, or a fragment of an inline box on a line
   *  (`paintInlineFragment`). */
  frame: Frame = box,
): void {
  const bp = options.backdrop;
  if (
    !bp ||
    !options.surface ||
    !ctx.drawImage ||
    !canClip(ctx) ||
    (box.kind === 'inline' && frame === box) ||
    hidesBackdrop(box.style)
  ) {
    return;
  }
  // where a transform is between the box and the window, what takes its
  // coordinates to the window's (`turnOf`)
  const turn = options.matrix === bp.matrix ? null : turnOf(options, bp.matrix);
  if (turn === undefined) return;
  const own = backdropFilter(box.style.backdropFilter!) ?? backdropUrl(box);
  if (!own) return;
  // the border box with each edge on the pixel it falls nearest, as its
  // background's is (`clipArea`), or a box half a pixel down drew half a
  // row of its backdrop over what is above it
  const left = frame.x + options.originX;
  const top = frame.y + options.originY;
  const x = Math.round(left);
  const y = Math.round(top);
  const w = Math.round(left + frame.width) - x;
  const h = Math.round(top + frame.height) - y;
  if (!(w > 0 && h > 0)) return;
  // where the box is in the window, which the document is painted in
  const sx = options.surfaceX ?? 0;
  const sy = options.surfaceY ?? 0;
  let made = bp.made.get(box);
  if (made === undefined) {
    if (turn) {
      // what is behind all the window's pixels the box is drawn over, and
      // blurred as far there as the box's own blur is in the box: the
      // filter runs in its coordinates, which a scale makes larger
      const r = mapRect(turn, x, y, w, h);
      const wx = Math.floor(r.x);
      const wy = Math.floor(r.y);
      const scale = Math.sqrt(Math.abs(turn[0] * turn[3] - turn[1] * turn[2]));
      made = makeBackdrop(
        box,
        bp,
        wx,
        wy,
        Math.ceil(r.x + r.width) - wx,
        Math.ceil(r.y + r.height) - wy,
        { ...own, blur: own.blur * scale },
        options,
      );
    } else made = makeBackdrop(box, bp, x + sx, y + sy, w, h, own, options);
    bp.made.set(box, made);
  }
  if (!made) return;
  const backdrop = made;
  const corners = cornersOf(box.style, w, h);
  if (turn) {
    const back = invert(turn);
    if (!back || !ctx.transform) return;
    // cut to the border box as the box is drawn, and drawn from the
    // window's coordinates back through its matrix
    ctx.save();
    ctx.beginPath!();
    if (corners && ctx.roundRect) roundedRect(ctx, x, y, w, h, corners);
    else ctx.rect!(x, y, w, h);
    ctx.clip!();
    ctx.transform(...back);
    ctx.drawImage(
      backdrop.surface,
      0,
      0,
      backdrop.across,
      backdrop.down,
      backdrop.x,
      backdrop.y,
      backdrop.width,
      backdrop.height,
    );
    ctx.restore();
    return;
  }
  inBorderBox(ctx, x, y, w, h, corners, () =>
    ctx.drawImage!(
      backdrop.surface,
      0,
      0,
      backdrop.across,
      backdrop.down,
      backdrop.x - sx,
      backdrop.y - sy,
      backdrop.width,
      backdrop.height,
    ),
  );
}

/**
 * What takes a box's coordinates to the window's where a transform is
 * between them: the matrix the box is painted through after the one the
 * document is (`BackdropPaint.matrix`). Undefined where there is none to
 * be had — a box on a surface of its own, which is in no window's
 * coordinates, or the document's matrix with no inverse.
 */
function turnOf(
  options: PaintOptions,
  outer: Matrix | undefined,
): Matrix | undefined {
  const matrix = options.matrix;
  if (!matrix || options.surfaceX !== undefined) return undefined;
  if (!outer) return matrix;
  const back = invert(outer);
  return back ? multiply(back, matrix) : undefined;
}

/**
 * `draw` cut to a border box at (`x`, `y`), `w` by `h`, rounded at
 * `corners`: the square inside of it through a rectangle of whole pixels,
 * and only the bands round its edge — under its rounded corners, and the
 * fraction of a pixel its sides may fall on — through its outline. On
 * macOS a clip that is not a rectangle of whole pixels is a mask, which
 * costs a draw some four times what a rectangle does over all of it
 * (`castOutside`); a glass card the size of half the window was 28 ms of
 * every frame of melbcss.com's animation through its outline alone.
 */
function inBorderBox(
  ctx: PaintContext,
  x: number,
  y: number,
  w: number,
  h: number,
  corners: Corners | null,
  draw: () => void,
): void {
  const outline = () => {
    ctx.beginPath!();
    if (corners && ctx.roundRect) roundedRect(ctx, x, y, w, h, corners);
    else ctx.rect!(x, y, w, h);
    ctx.clip!();
  };
  const left = Math.ceil(x);
  const right = Math.floor(x + w);
  const top = Math.ceil(
    y + (corners ? Math.max(corners.y[0], corners.y[1]) : 0),
  );
  const bottom = Math.floor(
    y + h - (corners ? Math.max(corners.y[2], corners.y[3]) : 0),
  );
  if (!(right > left && bottom > top)) {
    ctx.save();
    outline();
    draw();
    ctx.restore();
    return;
  }
  const part = (
    px: number,
    py: number,
    pw: number,
    ph: number,
    round: boolean,
  ) => {
    if (!(pw > 0 && ph > 0)) return;
    ctx.save();
    if (round) outline();
    ctx.beginPath!();
    ctx.rect!(px, py, pw, ph);
    ctx.clip!();
    draw();
    ctx.restore();
  };
  part(left, top, right - left, bottom - top, false);
  part(x, y, w, top - y, true);
  part(x, bottom, w, y + h - bottom, true);
  part(x, top, left - x, bottom - top, true);
  part(right, top, x + w - right, bottom - top, true);
}

/**
 * Whether a box's own background is a colour nothing shows through, over
 * all of its border box: the colour is painted in the bottom layer's
 * `background-clip`, and the backdrop is cut to the border box whatever
 * that is (Filter Effects 2, 3), so a padding or a content box's colour
 * leaves the backdrop under the border or the padding to be seen.
 */
function hidesBackdrop(style: ComputedStyle): boolean {
  const color = style.backgroundColor;
  if (isTransparent(color)) return false;
  const clips = style.backgroundClips;
  const clip = clips ? clips[clips.length - 1] : style.backgroundClip;
  if (clip !== 'border-box' || (!clips && style.backgroundClipText)) {
    return false;
  }
  return alphaOf(inkColor(color as string, style.color)) === 1;
}

/** What `will-change` names that makes a backdrop root of its element, as a
 *  value other than its initial one would (`backdropRootOf`). */
const BACKDROP_ROOT_NAMES = new Set([
  'filter',
  '-webkit-filter',
  'opacity',
  'mask',
  'mask-image',
  'mask-border',
  '-webkit-mask',
  '-webkit-mask-image',
  '-webkit-mask-box-image',
  'clip-path',
  '-webkit-clip-path',
  'backdrop-filter',
  '-webkit-backdrop-filter',
  'mix-blend-mode',
  'view-transition-name',
]);

/**
 * The nearest box around `box` that is a backdrop root (Filter Effects 2,
 * 3.1): one with a filter, an opacity under 1, a mask, a clip path, a
 * backdrop filter of its own, a blend, a view transition name, or a
 * `will-change` naming any of them. Its group is what the box's backdrop
 * is read from, and nothing painted around it (`paintBackdropRoot`). Null
 * where that is the root element, whose backdrop is the whole document,
 * the canvas with it.
 */
function backdropRootOf(box: Box): Box | null {
  for (let at = box.parent; at && at.parent; at = at.parent) {
    if (at.el && isRootElement(at.el)) return null;
    const style = at.style;
    if (
      style.opacity < 1 ||
      style.filter !== null ||
      style.backdropFilter !== null ||
      style.clipPath !== null ||
      style.mixBlendMode !== 'normal' ||
      masked(style) ||
      (style.viewTransitionName !== 'none' && style.viewTransitionName !== '')
    ) {
      return at;
    }
    if (style.willChange !== 0 && style.willChangeNames !== 'auto') {
      for (const name of style.willChangeNames.split(',')) {
        if (BACKDROP_ROOT_NAMES.has(name.trim().toLowerCase())) return at;
      }
    }
  }
  return null;
}

/**
 * What a backdrop root holds as its group is painted (`paintOwnBox`), and
 * not the group's own effects — its opacity, filter, clip, mask and blend,
 * which are the root's to apply to all of it, the backdrop among it.
 */
function paintBackdropRoot(
  ctx: PaintContext,
  root: Box,
  options: PaintOptions,
): void {
  const was = painting;
  painting = root;
  try {
    if (root.kind === 'inline') paintApart(ctx, root, options);
    paintContent(ctx, root, options);
  } finally {
    painting = was;
  }
}

/**
 * What is behind a box, filtered: the document painted from its canvas —
 * or what the backdrop root around the box holds (`backdropRootOf`) — up
 * to the box and no further (`BackdropPaint.until`, and `stoppingAt` for
 * what a later box draws from inside an earlier one's paint) over the
 * box's border box at (`x`, `y`) in the window, `w` by `h`, at a scale
 * that keeps a deviation of the blur `BACKDROP_PX` across; its edges
 * mirrored out as far as the blur reaches, which is what the blur reads
 * there, rather than what the page has, as Chrome reads a backdrop — a
 * glass card beside a dark frame does not darken at its edge; and drawn
 * through the filter, at that scale, onto a surface the box's size. Null
 * where there is no surface to be had, or none runs the filter.
 */
function makeBackdrop(
  box: Box,
  bp: BackdropPaint,
  x: number,
  y: number,
  w: number,
  h: number,
  filter: BackdropFilter,
  at: PaintOptions,
): Backdrop | null {
  const root = bp.root;
  const k = Math.max(1, Math.floor(filter.blur / BACKDROP_PX));
  const pad = Math.ceil((3 * filter.blur) / k);
  // the box from edge to edge, a hair more or less than `k` a pixel, where
  // the blur reaches a fair part of the way across it: rounded up at `k`,
  // the last pixel is partly of the page past the box, which a wide blur
  // spread over all of it (WPT's backdrop-filter-boundary). A box far
  // longer than its blur reaches keeps to `k`, so that one like it but for
  // its length is blurred on the same grid (backdrop-filters-blur-large).
  const cells = (length: number): [number, number] => {
    const near = Math.max(1, Math.round(length / k));
    return near < 8 * pad
      ? [near, length / near]
      : [Math.max(1, Math.ceil(length / k)), k];
  };
  const [across, kx] = cells(w);
  const [down, ky] = cells(h);
  const outW = across + 2 * pad;
  const outH = down + 2 * pad;
  if (outW > RASTER_SIDE || outH > RASTER_SIDE) return null;
  if (outW * outH > RASTER_LIMIT) return null;
  const surfaces: Offscreen[] = [];
  const surface = (width: number, height: number) => {
    const made = root.surface?.(width, height) ?? null;
    if (made) surfaces.push(made);
    return made;
  };
  const inner = surface(across, down);
  const out = surface(across, down);
  const padded = pad ? surface(outW, outH) : inner;
  if (!inner || !out || !padded) {
    for (const s of surfaces) s.destroy?.();
    return null;
  }
  const on = inner.getContext('2d') as PaintContext;
  const to = out.getContext('2d') as PaintContext & { filter?: string };
  const css = [
    filter.blur > 0
      ? `blur(${Math.round((filter.blur / k) * 1000) / 1000}px)`
      : '',
    filter.colours,
  ]
    .filter(Boolean)
    .join(' ');
  // a context with no `filter` of its own takes the property and does
  // nothing with it: asked first, as `FilterStore` asks
  if ('filter' in to) to.filter = css;
  const store = root.filters;
  // where none runs it, what is behind is read back and filtered here
  // a `url()` is its `<filter>` run over the pixels read back, which no
  // context's `filter` runs
  // and no more does a `drop-shadow()` of the backdrop
  const reading =
    (filter.url || filter.steps ? true : to.filter !== css) &&
    !!store &&
    !!on.transform;
  if ((filter.url || !css) && !reading) {
    for (const s of surfaces) s.destroy?.();
    return null;
  }
  if (!on.transform || !to.drawImage || (to.filter !== css && !reading)) {
    for (const s of surfaces) s.destroy?.();
    return null;
  }
  let kept: Filtered | null = null;
  if (reading) {
    // and how many backdrops before it in the paint have landed, which it
    // is read over: one read while an earlier box's was on its way kept
    // the page without that backdrop for good (WPT's filter-effects/
    // backdrop-filter-over-earlier-backdrop-filter)
    const here: Rect = { x, y, width: w, height: h };
    if (bp.waiting?.some((r) => meets(r, here))) {
      for (const s of surfaces) s.destroy?.();
      bp.waiting.push(here);
      if (at.groupRead) at.groupRead.pending = true;
      return null;
    }
    let ready = 0;
    for (const made of bp.made.values()) {
      if (made && meets(made, here)) ready += 1;
    }
    const key =
      `backdrop ${x},${y},${w},${h} ${k} ${treeGeneration()} ` +
      `${filter.colours} ${filter.blur} ${ready} ${filter.url?.key ?? ''}` +
      (filter.steps ? stepsKey(filter.steps) : '');
    kept = store!.at(box.el ?? box, 'backdrop', box, outW, outH, key);
    if (kept.fresh || kept.reading) {
      for (const s of surfaces) s.destroy?.();
      if (!kept.raw) (bp.waiting ??= []).push({ x, y, width: w, height: h });
      return backdropPending(
        readBackdrop(
          store!,
          kept,
          box,
          x,
          y,
          kx,
          ky,
          pad,
          outW,
          outH,
          filter.blur / k,
          filter.url,
          filter.steps,
        ),
        kept,
        at,
      );
    }
  }
  const matrix: Matrix = [1 / kx, 0, 0, 1 / ky, -x / kx, -y / ky];
  const until = { box, reached: false };
  on.save();
  on.transform(...matrix);
  // a draw that reaches past the surface is drawn where it is on it, which
  // is all a scaled image costs for
  const cropped = croppedTo(on, { x: 0, y: 0, width: across, height: down });
  const through = root.matrix ? multiply(matrix, root.matrix) : matrix;
  const holder = backdropRootOf(box);
  if (holder) {
    // what the backdrop root holds, painted as it is in its own group, and
    // nothing of what is around it: the box is where the paint left it,
    // in the window's coordinates
    paintBackdropRoot(stoppingAt(cropped, until), holder, {
      ...at,
      originX: at.originX + (at.surfaceX ?? 0),
      originY: at.originY + (at.surfaceY ?? 0),
      surfaceX: undefined,
      surfaceY: undefined,
      damage: { x, y, width: w, height: h },
      matrix: through,
      clips: undefined,
      skip: null,
      hold: null,
      ownPainted: undefined,
      sprites: null,
      filters: null,
      drawingKept: undefined,
      backdrop: { ...bp, until, matrix },
    });
  } else {
    paintDocument(stoppingAt(cropped, until), bp.tree, {
      ...root,
      damage: { x, y, width: w, height: h },
      matrix: through,
      // what is kept from paint to paint is kept for the window's paint
      sprites: null,
      filters: null,
      drawingKept: undefined,
      // the canvas is behind the root's boxes, so it is behind the box: a
      // page's white under `brightness(50%)` is grey (the window's ground
      // is under the document and in no surface of it)
      groundCanvas: true,
      backdrop: { ...bp, until, matrix },
    });
  }
  on.restore();
  if (pad) {
    mirrorEdges(
      padded.getContext('2d') as PaintContext,
      inner,
      across,
      down,
      pad,
    );
  }
  if (kept) {
    // the store destroys what it reads
    for (const s of surfaces) if (s !== padded) s.destroy?.();
    if (!store!.read(kept, padded, padded.getContext('2d'))) return null;
    const read = readBackdrop(
      store!,
      kept,
      box,
      x,
      y,
      kx,
      ky,
      pad,
      outW,
      outH,
      filter.blur / k,
      filter.url,
      filter.steps,
    );
    if (!read && !kept.raw) {
      (bp.waiting ??= []).push({ x, y, width: w, height: h });
    }
    return backdropPending(read, kept, at);
  }
  to.drawImage(padded, -pad, -pad);
  for (const s of surfaces) if (s !== out) s.destroy?.();
  return {
    surface: out,
    across,
    down,
    x,
    y,
    width: across * kx,
    height: down * ky,
  };
}

/**
 * What is behind a box, filtered, where no surface runs the filter — ntk's,
 * on X11 and Wayland: the backdrop painted as `makeBackdrop` paints it,
 * its edges mirrored out, read back (`FilterStore`), and the colour
 * functions and the blur run over the pixels (`applyMatrices`,
 * `blurPixels`). Null until a read has arrived, whose arrival paints the
 * box again.
 */
/** A backdrop read back, or none yet: where its pixels are still on their
 *  way inside a filter's group painted to be read, the group is told, so
 *  that it reads nothing without it (`groupRead`), as a browser's group
 *  holds the backdrop it filters. */
function backdropPending(
  made: Backdrop | null,
  kept: Filtered,
  at: PaintOptions,
): Backdrop | null {
  if (!made && !kept.raw && at.groupRead) at.groupRead.pending = true;
  return made;
}

function readBackdrop(
  store: FilterStore,
  kept: Filtered,
  box: Box,
  x: number,
  y: number,
  /** The window's pixels one of the surface's covers, across and down. */
  kx: number,
  ky: number,
  pad: number,
  outW: number,
  outH: number,
  /** The blur's deviation in the surface's pixels. */
  blur: number,
  /** The `<filter>` a list of one `url()` is, compiled for the box
   *  (`backdropUrl`). */
  url?: BackdropFilter['url'],
  /** The list's steps where a `drop-shadow()` is among them, which the
   *  shadow's place in the list decides what of. */
  shadowed?: FilterStep[],
): Backdrop | null {
  if (!kept.raw) return null;
  if (shadowed) {
    const steps = resolvedSteps(shadowed, box.style.color).map((step) =>
      step.kind === 'shadow'
        ? { ...step, x: step.x / kx, y: step.y / ky, blur: step.blur / kx }
        : step.kind === 'colour'
          ? { ...step, blur: step.blur / kx }
          : step,
    );
    const surface = store.filtered(kept, [], stepsKey(steps), 0, steps);
    if (!surface) return null;
    return {
      surface,
      kept: true,
      across: outW,
      down: outH,
      x: x - pad * kx,
      y: y - pad * ky,
      width: outW * kx,
      height: outH * ky,
    };
  }
  if (url) {
    const surface = store.filtered(kept, [], `graph ${url.key}`, 0, [url.step]);
    if (!surface) return null;
    return {
      surface,
      kept: true,
      across: outW,
      down: outH,
      x: x - pad * kx,
      y: y - pad * ky,
      width: outW * kx,
      height: outH * ky,
    };
  }
  const list = box.style.backdropFilter!.filter(
    (f) => f.fn !== 'blur' && f.fn !== 'drop-shadow' && f.fn !== 'opacity',
  );
  const colour = colourOf(list);
  const matrices = colour?.matrices ?? [];
  const surface = store.filtered(
    kept,
    matrices,
    `${colour?.key ?? ''} blur ${blur}`,
    blur,
  );
  if (!surface) return null;
  return {
    surface,
    kept: true,
    across: outW,
    down: outH,
    x: x - pad * kx,
    y: y - pad * ky,
    width: outW * kx,
    height: outH * ky,
  };
}

/**
 * A surface `across` by `down` drawn `pad` in from the corner of one
 * `pad` larger all round, and each edge of it and each corner mirrored out
 * into that margin, flipped about the edge it meets: what a blur of it
 * reads past its edge.
 */
function mirrorEdges(
  on: PaintContext,
  inner: Offscreen,
  across: number,
  down: number,
  pad: number,
): void {
  if (!on.drawImage || !on.transform) return;
  const cells = (length: number): [number, number, number, boolean][] => {
    const whole = length + 2 * pad;
    // one pixel is the same whichever way it is turned
    if (length === 1) return [[0, 1, 0, false]];
    const out: [number, number, number, boolean][] = [];
    const n = Math.ceil(pad / length);
    for (let i = -n; i <= n; i += 1) {
      const at = pad + i * length;
      const from = Math.max(0, at);
      const to = Math.min(whole, at + length);
      if (!(to > from)) continue;
      const odd = i % 2 !== 0;
      // the part of the surface the cell shows, and where that is
      out.push([odd ? at + length - to : from - at, to - from, from, odd]);
    }
    return out;
  };
  const rows = cells(down);
  for (const [sx, sw, dx, flipX] of cells(across)) {
    for (const [sy, sh, dy, flipY] of rows) {
      const dw = across === 1 ? across + 2 * pad : sw;
      const dh = down === 1 ? down + 2 * pad : sh;
      on.save();
      on.transform(
        flipX ? -1 : 1,
        0,
        0,
        flipY ? -1 : 1,
        flipX ? 2 * dx + dw : 0,
        flipY ? 2 * dy + dh : 0,
      );
      on.drawImage(inner, sx, sy, sw, sh, dx, dy, dw, dh);
      on.restore();
    }
  }
}

/** What `<Html>` hands `paintDocument` to retain what is painted over a
 *  box (`retainedForeground`): the box, the clock of changes to the document
 *  that are not the box's own, and the state kept from paint to paint. */
export interface RetainRequest {
  box: Box;
  /** Moves at every change to the document but the box's own picture. */
  generation: number;
  state: RetainedForeground;
}

/** What is painted over a box, kept on a surface: its place, and the
 *  paints in a row that found it as it was. */
export interface RetainedForeground {
  box: Box | null;
  key: string;
  seen: number;
  kept: { surface: Offscreen; x: number; y: number } | null;
  /** The parts of the document claimed for a repaint since the paint
   *  before, in the window's coordinates, which what is kept is made again
   *  in. */
  dirty: Rect[];
  /** Whether what was painted over the box could not be kept, for as long
   *  as the key holds. */
  unfit: boolean;
  /** The boxes painted over it that read what is under it (a backdrop
   *  filter, a blend), which are painted again at every frame. */
  live: ReadonlySet<Box>;
}

/** How many parts a `RetainedForeground` holds before it is made again whole. */
export const RETAIN_DIRTY_MOST = 12;

/** A new `RetainedForeground`, which holds nothing. */
export function retainedForegroundState(): RetainedForeground {
  return {
    box: null,
    key: '',
    seen: 0,
    kept: null,
    dirty: [],
    unfit: false,
    live: NO_LIVE,
  };
}

/** Give up the surface a `RetainedForeground` holds. */
export function releaseRetained(state: RetainedForeground): void {
  state.kept?.surface.destroy?.();
  state.kept = null;
  state.box = null;
  state.key = '';
  state.seen = 0;
  state.unfit = false;
  state.live = NO_LIVE;
  state.dirty.length = 0;
}

/** How far past a box what is kept for it reaches, in pixels: the repaint
 *  of a box's ink is a pixel larger than it. */
const RETAIN_EDGE = 2;

/** No boxes are painted live. */
const NO_LIVE: ReadonlySet<Box> = new Set();

/** The smallest box worth retaining what is over: one a surface of its
 *  size costs less than painting what is over it. */
const RETAIN_PIXELS = 256 * 256;

/** Whether what is painted before a box and after it can be told apart on
 *  surfaces of their own: nothing around the box fades, filters, turns,
 *  clips with a path or blends it, so its paint is no group. */
function retainable(box: Box): boolean {
  if (box.kind === 'inline' || box.topLayer || drawnAtViewport(box)) {
    return false;
  }
  for (let at: Box | null = box; at; at = at.parent) {
    const style = at.style;
    if (
      style.opacity < 1 ||
      style.filter !== null ||
      style.backdropFilter !== null ||
      style.mixBlendMode !== 'normal' ||
      style.transform !== null ||
      style.translate !== null ||
      style.rotate !== null ||
      style.scale !== null ||
      style.clipPath ||
      masked(style)
    ) {
      return false;
    }
  }
  return true;
}

/**
 * What is painted over a box whose picture changes at every frame — a
 * canvas a page draws on — kept on a surface, so that the paint of a frame
 * draws what is behind it, the box, and then that, where the paint reached
 * every box over it and drew each again. humanai.au's hero is a WebGL
 * canvas under a glow, a vignette and its text: 20 ms of the 40 a frame
 * was those, the same at every frame, and the page behind the canvas 1.5.
 *
 * Only where the frame is that box alone: the damage is within it, so what
 * is painted over it matters nowhere else. The surface is made on the
 * second paint in a row that finds nothing but the box changed
 * (`generation`, the box's place and the tree), and is given up at the
 * first that does not, so a document that changes over the box, or
 * scrolls, paints as it did and pays no surface. A part of the document
 * claimed for a repaint is made again in it. Where something over the box
 * reads what is under it — a backdrop filter, a blend — nothing is kept.
 * Answers what the paint draws nothing after, which `stoppingAt` leaves
 * undrawn once the box is painted, and the surface drawn when it ends;
 * null where the paint is as it was.
 */
function retainedForeground(
  ctx: PaintContext,
  tree: BoxTree,
  options: PaintOptions,
): { hold: Hold } | null {
  // a paint made inside this one, for what is behind a box that filters it,
  // is no paint of the window's
  if (options.backdrop || options.skip) return null;
  const retain = options.retain!;
  const { box, state } = retain;
  const damage = options.damage;
  // the box's own rectangle and the pixel the repaint of its ink grows by
  const x = Math.floor(box.x + options.originX) - RETAIN_EDGE;
  const y = Math.floor(box.y + options.originY) - RETAIN_EDGE;
  const width =
    Math.ceil(box.x + options.originX + box.width) - x + RETAIN_EDGE;
  const height =
    Math.ceil(box.y + options.originY + box.height) - y + RETAIN_EDGE;
  if (
    options.matrix ||
    options.captured ||
    options.drag ||
    options.surfaceX ||
    options.surfaceY ||
    !damage ||
    !ctx.drawImage ||
    !options.surface ||
    !(width * height >= RETAIN_PIXELS) ||
    width > RASTER_SIDE ||
    height > RASTER_SIDE ||
    width * height > RASTER_LIMIT ||
    damage.x < x ||
    damage.y < y ||
    damage.x + damage.width > x + width ||
    damage.y + damage.height > y + height ||
    !retainable(box)
  ) {
    releaseRetained(state);
    return null;
  }
  const key = `${retain.generation} ${x} ${y} ${width} ${height}`;
  if (state.box !== box || state.key !== key) {
    releaseRetained(state);
    state.box = box;
    state.key = key;
    state.seen = 1;
    return null;
  }
  state.seen += 1;
  if (state.unfit) return null;
  if (!state.kept) {
    state.dirty.length = 0;
    const live = liveBoxes(tree, options, { x, y, width, height });
    if (!live) {
      state.unfit = true;
      return null;
    }
    state.live = live;
    const surface = options.surface(width, height);
    if (!surface) return null;
    const made = paintAfter(surface, box, tree, options, state.live, {
      x,
      y,
      width,
      height,
    });
    if (made !== true) {
      surface.destroy?.();
      if (made === 'unfit') state.unfit = true;
      return null;
    }
    state.kept = { surface, x, y };
  } else if (state.dirty.length) {
    // the parts of the document that changed, made again in it: what is
    // over the box there, as the document has it now
    const parts = state.dirty.splice(0);
    for (const part of parts) {
      const x0 = Math.max(x, Math.floor(part.x));
      const y0 = Math.max(y, Math.floor(part.y));
      const x1 = Math.min(x + width, Math.ceil(part.x + part.width));
      const y1 = Math.min(y + height, Math.ceil(part.y + part.height));
      if (x1 <= x0 || y1 <= y0) continue;
      const made = paintAfter(
        state.kept.surface,
        box,
        tree,
        options,
        state.live,
        { x: x0, y: y0, width: x1 - x0, height: y1 - y0 },
        { x, y },
      );
      if (made !== true) {
        const unfit = made === 'unfit';
        releaseRetained(state);
        state.unfit = unfit;
        return null;
      }
    }
  }
  const kept = state.kept;
  const hold: Hold = {
    box,
    reached: false,
    live: state.live,
    blitted: false,
    flush: () => {
      if (hold.blitted) return;
      hold.blitted = true;
      ctx.drawImage!(kept.surface, kept.x, kept.y);
    },
  };
  return { hold };
}

/** The box a paint draws nothing after once it is painted (the rest being
 *  drawn from a surface), the boxes over it painted anyway, and the draw
 *  of that surface (`retainedForeground`). */
interface Hold {
  box: Box;
  reached: boolean;
  live: ReadonlySet<Box>;
  blitted: boolean;
  flush(): void;
}

/**
 * The boxes of the document that read what is under them — a backdrop
 * filter, a blend — which what is over a box is kept without, and painted
 * at every frame, over it. Null where one is somewhere a surface drawn
 * before it would be cut or moved wrongly: inside a box that clips, masks
 * or turns it, which the surface is not.
 */
function liveBoxes(
  tree: BoxTree,
  options: PaintOptions,
  area: Rect,
): ReadonlySet<Box> | null {
  const live = new Set<Box>();
  const stack: Box[] = [tree.root];
  while (stack.length) {
    const box = stack.pop()!;
    const style = box.style;
    if (style.backdropFilter !== null || style.mixBlendMode !== 'normal') {
      // one that is nowhere near the box reads nothing of it
      const bx = box.x + options.originX;
      const by = box.y + options.originY;
      if (
        bx >= area.x + area.width ||
        by >= area.y + area.height ||
        bx + box.width <= area.x ||
        by + box.height <= area.y
      ) {
        continue;
      }
      for (let at = box.parent; at; at = at.parent) {
        const above = at.style;
        if (
          above.overflowX !== 'visible' ||
          above.overflowY !== 'visible' ||
          above.transform !== null ||
          above.translate !== null ||
          above.rotate !== null ||
          above.scale !== null ||
          above.opacity < 1 ||
          above.clipPath ||
          masked(above)
        ) {
          return null;
        }
      }
      live.add(box);
      continue;
    }
    for (const child of box.children) stack.push(child);
  }
  return live;
}

/**
 * What is painted over `box` in `area`, on `surface`, which holds the
 * window's rectangle at `origin` (the area's corner, for the whole of it):
 * everything the paint draws after the box, over nothing. A part made again
 * is cleared first and cut to the part, so that what is painted over a part
 * of its own layers does not paint twice. True where it was made; false
 * where the surface cannot be drawn on so, and `'unfit'` where something
 * painted over the box reads what is under it.
 */
function paintAfter(
  surface: Offscreen,
  box: Box,
  tree: BoxTree,
  options: PaintOptions,
  live: ReadonlySet<Box>,
  area: Rect,
  origin: { x: number; y: number } = area,
): boolean | 'unfit' {
  const on = surface.getContext('2d') as PaintContext;
  if (!on.transform) return false;
  const whole = origin === area;
  if (!whole && !(on.clearRect && on.beginPath && on.rect && on.clip)) {
    return false;
  }
  const matrix: Matrix = [1, 0, 0, 1, -origin.x, -origin.y];
  const path = new Set<Box>();
  for (let at: Box | null = box; at; at = at.parent) path.add(at);
  const skip: SkipUntil = {
    box,
    reached: false,
    path,
    live,
    liveSeen: false,
    misordered: false,
  };
  on.save();
  on.transform(...matrix);
  if (!whole) {
    on.clearRect!(area.x, area.y, area.width, area.height);
    on.beginPath!();
    on.rect!(area.x, area.y, area.width, area.height);
    on.clip!();
  }
  try {
    paintDocument(
      skippingTo(
        whole
          ? on
          : croppedTo(on, {
              x: area.x - origin.x,
              y: area.y - origin.y,
              width: area.width,
              height: area.height,
            }),
        skip,
      ),
      tree,
      {
        ...options,
        damage: area,
        matrix,
        retain: undefined,
        hold: null,
        skip,
        // what is kept from paint to paint is kept for the window's paint
        sprites: null,
        filters: null,
        drawingKept: undefined,
      },
    );
  } finally {
    on.restore();
  }
  // what is painted after a box that is painted live is over it, and the
  // surface is drawn under it
  return skip.misordered ? 'unfit' : true;
}

/** The box a paint of what is over it draws nothing before, and the boxes
 *  above it, which it does paint. */
interface SkipUntil {
  box: Box;
  reached: boolean;
  path: ReadonlySet<Box>;
  live: ReadonlySet<Box>;
  /** Whether a box painted live was passed, and then something was drawn:
   *  the surface cannot be drawn under that box and over what drew. */
  liveSeen: boolean;
  misordered: boolean;
}

/** How far past `area` a cropped image is drawn (`croppedTo`), which a
 *  clip to the area cuts away: what a scaled draw reads at its edge is the
 *  pixels past it. */
const CROP_MARGIN = 2;

/**
 * A context whose images are drawn only where `area` is, in the pixels of
 * the surface it draws on, cut from the image in proportion: for a part of
 * the document made again (`paintAfter`) and for what is behind a box that
 * filters it (`makeBackdrop`), where the boxes that reach past it draw all
 * they have, and the cost of a scaled draw is its whole size whatever clip
 * it is under — 6 ms of a 2360 by 1324 gradient to remake 65 rows of it, 5
 * of a canvas for the strip a glass bar blurs. Only where the matrix is a
 * move and a scale the same both ways, and a draw that is not much larger
 * than the area is drawn as it is.
 */
function croppedTo(ctx: PaintContext, area: Rect): PaintContext {
  const draw = (...args: unknown[]): void => {
    const target = ctx as unknown as {
      drawImage(...a: unknown[]): void;
      getTransform?(): {
        a: number;
        b: number;
        c: number;
        d: number;
        e: number;
        f: number;
      };
    };
    const m = target.getTransform?.();
    const image = args[0] as { width?: unknown; height?: unknown };
    if (
      !m ||
      !(m.a > 0) ||
      m.a !== m.d ||
      m.b !== 0 ||
      m.c !== 0 ||
      typeof image?.width !== 'number' ||
      typeof image.height !== 'number' ||
      (args.length !== 3 && args.length !== 5 && args.length !== 9)
    ) {
      target.drawImage(...args);
      return;
    }
    // the part of the draw's own space that the area is
    const margin = CROP_MARGIN / m.a;
    const ax = (area.x - m.e) / m.a - margin;
    const ay = (area.y - m.f) / m.a - margin;
    const aw = area.width / m.a + 2 * margin;
    const ah = area.height / m.a + 2 * margin;
    let sx = 0;
    let sy = 0;
    let sw = image.width;
    let sh = image.height;
    let dx: number;
    let dy: number;
    let dw: number;
    let dh: number;
    if (args.length === 9) {
      [, sx, sy, sw, sh, dx, dy, dw, dh] = args as number[];
    } else if (args.length === 5) {
      [, dx, dy, dw, dh] = args as number[];
    } else {
      [, dx, dy] = args as number[];
      dw = sw;
      dh = sh;
    }
    if (!(dw > 0 && dh > 0 && sw > 0 && sh > 0)) {
      target.drawImage(...args);
      return;
    }
    const x0 = Math.max(dx, Math.floor(ax));
    const y0 = Math.max(dy, Math.floor(ay));
    const x1 = Math.min(dx + dw, Math.ceil(ax + aw));
    const y1 = Math.min(dy + dh, Math.ceil(ay + ah));
    if (x1 <= x0 || y1 <= y0) return;
    if ((x1 - x0) * (y1 - y0) > 0.7 * dw * dh) {
      target.drawImage(...args);
      return;
    }
    const fx = sw / dw;
    const fy = sh / dh;
    target.drawImage(
      args[0],
      sx + (x0 - dx) * fx,
      sy + (y0 - dy) * fy,
      (x1 - x0) * fx,
      (y1 - y0) * fy,
      x0,
      y0,
      x1 - x0,
      y1 - y0,
    );
  };
  return new Proxy(ctx, {
    get(target, key) {
      if (key === 'drawImage') return draw;
      const value: unknown = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
    set: (target, key, value) => Reflect.set(target, key, value),
  });
}

/**
 * A context that draws nothing until a paint reaches the box `skip` names,
 * and everything after (`retainedForeground`), keeping what a stopped one
 * keeps: its saves, paths, clips and matrix.
 */
function skippingTo(ctx: PaintContext, skip: SkipUntil): PaintContext {
  return new Proxy(ctx, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== 'function') return value;
      if (typeof key === 'string' && KEEPS_STATE.has(key)) {
        return value.bind(target);
      }
      return (...args: unknown[]) => {
        if (!skip.reached) return undefined;
        if (skip.liveSeen) skip.misordered = true;
        return value.apply(target, args);
      };
    },
    set: (target, key, value) => Reflect.set(target, key, value),
  });
}

/**
 * A context that draws until a paint reaches the box `until` names and
 * nothing after: everything a later box paints, from wherever in the paint
 * it comes, is dropped, and what keeps the context's state — its saves,
 * paths, clips, matrix and the gradients made for it — goes on.
 */
function stoppingAt(
  ctx: PaintContext,
  until: { reached: boolean },
): PaintContext {
  return new Proxy(ctx, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== 'function') return value;
      if (typeof key === 'string' && KEEPS_STATE.has(key)) {
        return value.bind(target);
      }
      return (...args: unknown[]) =>
        until.reached ? undefined : value.apply(target, args);
    },
    set: (target, key, value) => Reflect.set(target, key, value),
  });
}

/** What a stopped context still does (`stoppingAt`): nothing it draws. */
const KEEPS_STATE = new Set([
  'save',
  'restore',
  'beginPath',
  'moveTo',
  'lineTo',
  'bezierCurveTo',
  'quadraticCurveTo',
  'arc',
  'arcTo',
  'ellipse',
  'rect',
  'roundRect',
  'closePath',
  'clip',
  'transform',
  'setTransform',
  'getTransform',
  'resetTransform',
  'translate',
  'scale',
  'rotate',
  'setLineDash',
  'getLineDash',
  'createLinearGradient',
  'createRadialGradient',
  'createConicGradient',
  'createPattern',
  'measureText',
]);

/** `onSurface` for a group: what escapes a clip around the box is painted
 *  where that clip ends, by the box painting the clip, as it was. */
function inGroup(
  options: PaintOptions,
  x0: number,
  y0: number,
  width: number,
  height: number,
): PaintOptions {
  return { ...onSurface(options, x0, y0, width, height), clips: options.clips };
}

/** How many boxes `drawsOverItself` looks through before it takes the box
 *  for one that does. */

/**
 * Whether two things a box draws can fall on one pixel — a background under
 * its text, borders round a background, a child over its parent — where
 * fading each thing on its own shows the one under it through it. One thing
 * drawn — a background alone, text alone, an image alone, the backdrop a
 * dialog dims a page with — is faded the same either way, and needs no
 * that does.
 *
 * An inline box's text, its background and borders, and what is on its
 * lines are drawn on its block's lines, each faded there (`inlineFade`), one
 * a layer paints (`paintsApart`) just ahead of its own paint, and none of it
 * in that paint: what that draws, and a group of its would hold, is the
 * floats and the positioned boxes in it (`paintedApart`).
 */
function drawsOverItself(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
): boolean {
  let things = 0;
  let looked = 0;
  const stack: Box[] = box.kind === 'inline' ? paintedApart(box) : [box];
  for (const at of stack) {
    // the text is one thing, and the selection under it another — and the
    // text is a group of its own where the context does not fade glyphs
    if (at.subtreeTextEnd > at.subtreeTextStart) {
      things += fadesGlyphs(ctx) ? 1 : 2;
      const range = options.selection;
      if (
        range &&
        range.start < at.subtreeTextEnd &&
        range.end > at.subtreeTextStart
      ) {
        things += 1;
      }
    }
  }
  if (things > 1) return true;
  while (stack.length) {
    const at = stack.pop()!;
    looked += 1;
    things += thingsDrawn(at);
    if (things > 1) return true;
    for (const child of at.children) stack.push(child);
  }
  return false;
}

/** What an inline box's own paint draws (`paintContent`): the floats in it,
 *  through the inline boxes in it, and the positioned boxes it paints as
 *  the stacking context its opacity makes it (`stackLayers`). */
function paintedApart(box: Box): Box[] {
  const out = [...(NEGATIVE.get(box) ?? []), ...(STACKED.get(box) ?? [])];
  const stack = [...box.children];
  while (stack.length) {
    const at = stack.pop()!;
    if (at.isFloat) out.push(at);
    else if (at.kind === 'inline') stack.push(...at.children);
  }
  return out;
}

/**
 * Whether a context draws glyphs at its `globalAlpha`: the native ones do
 * (`scalesText`). ntk's draws a text layout's glyphs in its runs' colours
 * whatever alpha the context holds, so on X11 and Wayland text in a faded
 * element is faded only by the composite of the group it is drawn in, and
 * a paragraph at `opacity: .5` drew at full strength.
 */
function fadesGlyphs(ctx: PaintContext): boolean {
  return ctx.scalesText === true;
}

/** What a box draws of its own, for `drawsOverItself`: borders twice, which
 *  meet at the corners, and a replaced element other than an image twice —
 *  a drawing's shapes, a control's parts. Text takes the style of the box
 *  it is set in, whose background and borders it does not draw. */
function thingsDrawn(box: Box): number {
  if (box.kind === 'text' || box.kind === 'break') return 0;
  const style = box.style;
  if (style.visibility !== 'visible') return 0;
  let things = 0;
  if (
    !isTransparent(style.backgroundColor) ||
    style.backgroundImage !== null ||
    style.backgroundImages !== null ||
    style.backgroundGradient !== null
  ) {
    things += 1;
  }
  if (box.borderTop || box.borderRight || box.borderBottom || box.borderLeft) {
    things += 2;
  }
  if (box.collapsed) things += 2;
  if (style.boxShadow !== null) things += 1;
  // drawn under all the rest of the box, over what is behind it
  if (style.backdropFilter !== null) things += 1;
  if (style.outlineStyle !== 'none' && style.outlineWidth > 0) things += 1;
  if (style.textShadow !== null || style.textDecorationLine !== 'none') {
    things += 1;
  }
  if (box.marker) things += 1;
  if (box.replaced !== 'none') things += box.replaced === 'image' ? 1 : 2;
  return things;
}

/** The options a box is painted with on a surface `width` by `height`
 *  whose corner is at (`x0`, `y0`) in the window: its own coordinates, the
 *  window's moved to its corner. */
/** The lifted boxes but for canvases, which a layer shows the pixels of
 *  as the document would draw them: a group a filter runs over holds them. */
function withoutCanvases(
  lifted: ReadonlySet<Box> | null | undefined,
): ReadonlySet<Box> | null {
  if (!lifted?.size) return null;
  let rest: Set<Box> | null = null;
  for (const box of lifted) {
    if (box.replaced !== 'frame') (rest ??= new Set()).add(box);
  }
  return rest;
}

function onSurface(
  options: PaintOptions,
  x0: number,
  y0: number,
  width: number,
  height: number,
): PaintOptions {
  return {
    ...options,
    originX: options.originX - x0,
    originY: options.originY - y0,
    surfaceX: (options.surfaceX ?? 0) + x0,
    surfaceY: (options.surfaceY ?? 0) + y0,
    damage: { x: 0, y: 0, width, height },
    canvas: options.canvas && {
      ...options.canvas,
      x: options.canvas.x - x0,
      y: options.canvas.y - y0,
    },
    viewport: options.viewport && {
      ...options.viewport,
      x: options.viewport.x - x0,
      y: options.viewport.y - y0,
    },
    clips: [],
    // what a group is read from is all of it, a canvas a layer shows too
    lifted: withoutCanvases(options.lifted),
    // drawn on the surface as laid out, and the surface through the matrix
    matrix: undefined,
  };
}

/** Whether a surface at (`x0`, `y0`) can be drawn through `through`: the
 *  picture's transform the context makes of it, the inverse of the matrix
 *  after the surface's place in it, fits the fixed point it is sent in. */
function fitsFixedPoint(through: Matrix, x0: number, y0: number): boolean {
  const placed = invert([
    through[0],
    through[1],
    through[2],
    through[3],
    through[0] * x0 + through[2] * y0 + through[4],
    through[1] * x0 + through[3] * y0 + through[5],
  ]);
  return !!placed && !placed.some((n) => Math.abs(n) > FIXED_LIMIT);
}

/** A surface with its corner at (`x0`, `y0`) drawn through `through`, where
 *  there is one, at `opacity` times the context's, and with the operation
 *  `blend` where it is given one (`blendOf`). */
function drawThrough(
  ctx: PaintContext,
  surface: Offscreen,
  through: Matrix | null,
  x0: number,
  y0: number,
  opacity: number,
  blend: string | null = null,
): void {
  ctx.save();
  if (blend !== null) ctx.globalCompositeOperation = blend;
  if (opacity < 1 && typeof ctx.globalAlpha === 'number') {
    ctx.globalAlpha *= opacity;
  }
  // A scale and a move are drawn as the surface at its scaled size, which a
  // context samples clamped to the surface's edge, as a browser samples a
  // layer it scales: drawn through the matrix, the surface's outer pixels
  // were blended with the nothing past it, and an image under
  // `scale3d(2, 2, 2)` came out with a pale rim (WPT's css-transforms
  // transform3d-image-scale-001)
  const w = surface.width;
  const h = surface.height;
  if (
    through &&
    through[1] === 0 &&
    through[2] === 0 &&
    through[0] > 0 &&
    through[3] > 0 &&
    (through[0] !== 1 || through[3] !== 1) &&
    w &&
    h
  ) {
    const [a, , , d, e, f] = through;
    ctx.drawImage!(surface, 0, 0, w, h, a * x0 + e, d * y0 + f, a * w, d * h);
    ctx.restore();
    return;
  }
  if (through) {
    ctx.transform!(
      through[0],
      through[1],
      through[2],
      through[3],
      through[4],
      through[5],
    );
  }
  ctx.drawImage!(surface, x0, y0);
  ctx.restore();
}

/** A box and what it holds, cut to its `clip` and its `clip-path` as
 *  `paintBox` cuts it. */
function paintClipped(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
): void {
  const pushed = pushOwnClips(ctx, box, options);
  if (pushed < 0) return;
  paintContent(ctx, box, pathClips(box) ? underPath(options) : options);
  for (let i = 0; i < pushed; i += 1) ctx.restore();
}

/**
 * Cut what follows to what a box shows of itself: the part its `clip`
 * names, where it is absolutely positioned, and the part its `clip-path`
 * does (CSS Masking 1, 5.1). How many clips were pushed, for the caller to
 * restore — none where the context cannot clip — or -1 where they leave
 * none of the box to show, and nothing was pushed.
 */
function pushOwnClips(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
): number {
  const style = box.style;
  const clip = box.outOfFlow && style.clip ? clipOf(box, options) : null;
  if (clip && !(clip.w > 0 && clip.h > 0)) return -1;
  const path = pathClips(box) ? clipPathOf(box, options) : null;
  if (path && !(path.rect.w > 0 && path.rect.h > 0)) return -1;
  let pushed = 0;
  if (clip && pushClip(ctx, clip, null)) pushed += 1;
  if (path && pushPathClip(ctx, path)) pushed += 1;
  return pushed;
}

/** Cut what follows to a `clip-path`: its polygon, where it is one and the
 *  context draws one, and its rectangle elsewhere. */
function pushPathClip(ctx: PaintContext, path: PathClip): boolean {
  const polygons = path.polygons;
  if (!polygons || !ctx.moveTo || !ctx.lineTo) {
    return pushClip(ctx, path.rect, path.radii);
  }
  if (!ctx.beginPath || !ctx.clip) return false;
  ctx.save();
  ctx.beginPath();
  if (path.ellipse && ctx.ellipse) {
    // a curve the context sets as it sets every other, a rounded box's
    // corners among them, where chords of our own came out apart from it
    const [cx, cy, rx, ry] = path.ellipse;
    ctx.ellipse(cx, cy, rx, ry, 0, 0, 2 * Math.PI);
    ctx.clip();
    return true;
  }
  for (const points of polygons) {
    ctx.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) {
      ctx.lineTo(points[i], points[i + 1]);
    }
    ctx.closePath?.();
  }
  if (path.rule === 'evenodd') ctx.clip('evenodd');
  else ctx.clip();
  return true;
}

/** Whether a box is cut to a `clip-path`: one with a rectangle of its own
 *  for the path to be measured in. An inline box is drawn on its block's
 *  lines, and is not cut. */
export function pathClips(box: Box): boolean {
  return box.style.clipPath !== null && hasRect(box);
}

/**
 * The options what a box cut to a `clip-path` holds is painted with: no
 * clip around it for a positioned box to escape. The path cuts all the
 * element holds, whatever that is positioned from, where a box that clips
 * its overflow lets out a box whose containing block is outside it — put
 * off until that clip ended (`paintPositioned`), one in here was painted
 * with the path gone too.
 */
function underPath(options: PaintOptions): PaintOptions {
  return { ...options, clips: [] };
}

const MASK_LAYERS = new WeakMap<ComputedStyle, ComputedStyle[]>();

/** Each mask layer's `mask-mode`. */
const LAYER_MODES = new WeakMap<ComputedStyle, MaskMode>();

/** The drawings made of a `<mask>` for the boxes it masks, by size and
 *  mode, as of a tree generation (`maskDrawing`). */
const MASK_DRAWINGS = new WeakMap<
  Element,
  { generation: number; drawings: Map<string, SvgDrawing> }
>();

/** The mask layers whose `mask-mode` is `luminance`: what they are
 *  composited with is their luminance times their alpha (CSS Masking 1,
 *  7.3), which is the alpha of a layer made white where the layer has its
 *  luminance. A gradient is made so as the layer is (`luminanceGradient`),
 *  and an image as it is drawn (`luminanceImage`). */
const LUMINANCE_LAYERS = new WeakSet<ComputedStyle>();

/** Rec. 709's weights on gamma-encoded sRGB, as browsers take a mask's
 *  luminance (CSS Masking 1, 7.3; SVG's `luminanceToAlpha`). */
function luminance(r: number, g: number, b: number): number {
  return 0.2125 * r + 0.7154 * g + 0.0721 * b;
}

/** A gradient whose stops are white at their luminance times their alpha:
 *  stops interpolated premultiplied, as `addStops` hands them over, come to
 *  the luminance the colours between them have, since it is linear in
 *  them. */
function luminanceGradient(gradient: Gradient, current: string): Gradient {
  gradient = gradientInInk(gradient, current);
  const stops = gradient.stops.map((stop) => {
    const rgba = rgbaOf(inkColor(stop.color, current));
    const a = rgba ? luminance(rgba[0], rgba[1], rgba[2]) * rgba[3] : 0;
    return { ...stop, color: `rgba(255, 255, 255, ${a})` };
  });
  return { ...gradient, stops } as Gradient;
}

/** A decoded image white at each pixel's luminance times its alpha, made
 *  once an image; the image itself where its pixels are not ours to read,
 *  as a native one's are not. */
const LUMINANCE_IMAGES = new WeakMap<object, unknown>();
function luminanceImage(image: unknown): unknown {
  if (image instanceof SvgDrawing) return image.luminance();
  const raster = image as {
    width?: number;
    height?: number;
    data?: Uint8Array | Uint8ClampedArray;
    constructor: new (rgba: {
      width: number;
      height: number;
      data: Uint8ClampedArray;
    }) => unknown;
  } | null;
  if (!raster || typeof raster !== 'object') return image;
  const width = raster.width ?? 0;
  const height = raster.height ?? 0;
  const from = raster.data;
  if (!from || from.length !== width * height * 4) return image;
  let out = LUMINANCE_IMAGES.get(raster);
  if (out === undefined) {
    const data = new Uint8ClampedArray(from.length);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] =
        (luminance(from[i], from[i + 1], from[i + 2]) * from[i + 3]) / 255;
    }
    try {
      out = new raster.constructor({ width, height, data });
    } catch {
      out = image;
    }
    LUMINANCE_IMAGES.set(raster, out);
  }
  return out;
}

/**
 * The options a mask layer is painted with: one whose image is a
 * `url(#id)` is the `<mask>` it names in the document, drawn over the box
 * (CSS Masking 1, 7.1), and a transparent layer where it names none, as
 * an image that cannot be had is (7.2); one whose url names a `<mask>` in
 * an SVG document by its fragment is that `<mask>`, the same way, where
 * it names anything else it is the image; and a luminance layer's images
 * handed over as their luminance. A `<mask>` layer's drawing is the
 * `<mask>` composited by the layer's mode already, so is not made one again.
 */
function maskLayerOptions(
  box: Box,
  layer: ComputedStyle,
  options: PaintOptions,
): PaintOptions {
  const url = urlOf(layer.backgroundImage);
  const images = options.backgroundImageFor;
  if (url === null || url[0] !== '#') {
    if (url === null || !images) return options;
    const luminance = LUMINANCE_LAYERS.has(layer);
    // a fragment may name a `<mask>` in the document the url is of
    if (!luminance && !url.includes('#')) return options;
    return {
      ...options,
      backgroundImageFor: (asked, at) => {
        const loaded = images(asked, at);
        if (!loaded) return loaded;
        if (asked === url && loaded.image instanceof SvgDrawing) {
          const named = loaded.image.maskNamed();
          if (named) {
            // whose `mask-type` is its own document's to say, not the rules'
            return maskElementImage(
              box,
              layer,
              options,
              null,
              named.mask,
              named.ids,
            );
          }
        }
        return luminance
          ? { ...loaded, image: luminanceImage(loaded.image) }
          : loaded;
      },
    };
  }
  return {
    ...options,
    backgroundImageFor: (asked, at) => {
      if (asked !== url) return images?.(asked, at) ?? null;
      const ids = documentIds(box);
      const mask = ids?.get(decodeURIComponent(url.slice(1)));
      if (!mask || mask.name.toLowerCase() !== 'mask') return null;
      return maskElementImage(
        box,
        layer,
        options,
        options.maskType,
        mask,
        ids!,
      );
    },
  };
}

/** A `<mask>` drawn as a mask layer's image over a box's border box, in
 *  its CSS pixels (`maskDrawing`), made once a size and a mode; null where
 *  the box has no area. `ids` is the mask's document's, which what it
 *  names is found in. */
function maskElementImage(
  box: Box,
  layer: ComputedStyle,
  options: PaintOptions,
  typer: MaskTyper | null | undefined,
  mask: Element,
  ids: ReadonlyMap<string, Element>,
): { image: unknown; width: number; height: number; ratio: number } | null {
  const unit = (options.scale ?? 1) * box.style.effectiveZoom;
  // over the box's ink where it is the document's, in which its layer is
  // placed (`ELEMENT_MASK_LAYERS`), its user space from the border box
  const inked = ELEMENT_MASK_LAYERS.has(layer);
  const width = (inked ? box.boundsWidth : box.width) / unit;
  const height = (inked ? box.boundsHeight : frameHeight(box)) / unit;
  const ox = inked ? (box.boundsX - box.x) / unit : 0;
  const oy = inked ? (box.boundsY - frameY(box)) / unit : 0;
  if (!(width > 0 && height > 0)) return null;
  const mode = LAYER_MODES.get(layer);
  // a layer's `mask-mode` of its own, else the mask's `mask-type`, which
  // a rule may set as well as the attribute (CSS Masking 1, 7.3.1)
  const type =
    mode === 'alpha' || mode === 'luminance' ? mode : (typer?.(mask) ?? null);
  const generation = treeGeneration();
  let kept = MASK_DRAWINGS.get(mask);
  if (!kept || kept.generation !== generation) {
    kept = { generation, drawings: new Map() };
    MASK_DRAWINGS.set(mask, kept);
  }
  const shapes = typer?.shapes?.(mask) ?? null;
  const key = `${width} ${height} ${ox} ${oy} ${type} ${shapes?.key ?? ''}`;
  let image = kept.drawings.get(key);
  if (!image) {
    image = maskDrawing(mask, ids, width, height, type, shapes, ox, oy);
    kept.drawings.set(key, image);
  }
  return { image, width, height, ratio: width / height };
}

/** The mask layers whose `mask-clip` is `no-clip`: painted as far as the
 *  element and what it holds draw (CSS Masking 1, 7.6), placed in their
 *  origin box all the same (`unclippedFrame`). */
const UNCLIPPED_LAYERS = new WeakSet<ComputedStyle>();

/** A box's ink bounds, in the document's coordinates. */
function inkRect(box: Box): Rect {
  return {
    x: box.boundsX,
    y: box.boundsY,
    width: box.boundsWidth,
    height: box.boundsHeight,
  };
}

/** The smallest rectangle holding both. */
function union(a: Rect, b: Rect): Rect {
  if (!(b.width > 0 && b.height > 0)) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

/** The mask layers that name a `<mask>` the document has: painted over
 *  the box's ink, in which they are placed (`maskElementImage`). */
const ELEMENT_MASK_LAYERS = new WeakSet<ComputedStyle>();

/** What a `no-clip` mask layer is painted in: the box's ink, borderless,
 *  with the box itself as the strip its tiles are placed in, so a layer
 *  is placed in its origin box and painted as far as the box draws. */
function unclippedFrame(box: Box, own = false): Frame {
  return {
    x: box.boundsX,
    y: box.boundsY,
    width: box.boundsWidth,
    height: box.boundsHeight,
    captionTop: 0,
    captionBottom: 0,
    borderTop: 0,
    borderRight: 0,
    borderBottom: 0,
    borderLeft: 0,
    style: box.style,
    // a `<mask>`'s layer is placed in the ink it is drawn over
    ...(own ? {} : { strip: box }),
  };
}

/** No corners: a mask layer is placed in the box's rectangle, which its
 *  radii do not round (CSS Masking 1, 7). */
const SQUARE_RADII: ComputedStyle['borderRadius'] = [0, 0, 0, 0];

/**
 * A style for each of a box's mask layers, top first, as `layersOf` makes
 * a background's: the box's own style with the layer's image, repeat, size,
 * position, origin and clip in its background's place, and no colour — so
 * the background painter places and repeats a mask layer as it does a
 * background layer, which is what CSS Masking 1 says a mask layer is (7).
 * Made once a style.
 */
function maskLayersOf(style: ComputedStyle): ComputedStyle[] {
  let layers = MASK_LAYERS.get(style);
  if (layers) return layers;
  const mask = style.mask;
  const nth = <T>(list: readonly T[], i: number): T => list[i % list.length];
  layers = mask.images.map((image, i) => {
    const layer = Object.create(style) as ComputedStyle;
    layer.backgroundColor = null;
    layer.backgroundImages = null;
    layer.backgroundImage = urlImageOf(image);
    layer.backgroundGradient = gradientOf(image);
    LAYER_MODES.set(layer, nth(mask.modes, i));
    // `match-source` is `alpha` for anything but a `<mask>` (7.3)
    if (nth(mask.modes, i) === 'luminance') {
      LUMINANCE_LAYERS.add(layer);
      if (layer.backgroundGradient) {
        layer.backgroundGradient = luminanceGradient(
          layer.backgroundGradient,
          style.color,
        );
      }
    }
    layer.backgroundRepeat = nth(mask.repeats, i);
    layer.backgroundSize = nth(mask.sizes, i);
    layer.backgroundAttachment = 'scroll';
    [layer.backgroundPositionX, layer.backgroundPositionY] = nth(
      mask.positions,
      i,
    );
    layer.backgroundOrigin = htmlMaskBox(nth(mask.origins, i));
    const clip = nth(mask.clips, i);
    layer.backgroundClip = htmlMaskBox(clip);
    if (clip === 'no-clip') UNCLIPPED_LAYERS.add(layer);
    // a `<mask>` the document has is drawn in the box's user space, which
    // its border box's corner is the origin of, and over all the box draws:
    // no `mask-clip` or `mask-origin` applies to it (CSS Masking 1, 7.1),
    // so one past the border box masks the box's shadow (WPT's
    // css-masking/mask-image-3f and -3g)
    const url = urlOf(layer.backgroundImage);
    if (url !== null && url[0] === '#') {
      UNCLIPPED_LAYERS.add(layer);
      ELEMENT_MASK_LAYERS.add(layer);
      layer.backgroundOrigin = 'border-box';
      layer.backgroundClip = 'border-box';
    }
    layer.backgroundClipText = false;
    layer.borderRadius = SQUARE_RADII;
    layer.borderRadiusY = null;
    return layer;
  });
  MASK_LAYERS.set(style, layers);
  return layers;
}

/**
 * Where a masked box shows anything of itself and what it holds, in the
 * document's coordinates (CSS Masking 1, 7): the mask painting area, its
 * border box, as `paintMasked` cuts it, less where every layer is
 * transparent. A layer reaches its painting area (`mask-clip`); a gradient
 * straight down or across reaches only as far along it as its stops are
 * not all transparent, and where one tile of it covers the painting area
 * that way, or it does not repeat, the tiles past it are not painted
 * there. Whatever the layers are composited with, the mask is transparent
 * wherever all of them are. An image, which may be anything, reaches all
 * of its painting area. Null where the box has no mask.
 *
 * joshwcomeau.com's frosted header has a layer of glass that reaches 100px
 * past the bar, for its blur to catch what is under the bar's edge, masked
 * by `linear-gradient(to bottom, #000 calc(100% - 100px), transparent 0)`
 * to the bar: what asks what is over a frame under it (`inkWithin`) took
 * it for the 100px it draws nothing in, and the frame was cut that far
 * below the bar.
 */
export function maskShows(box: Box): Rect | null {
  const style = box.style;
  if (!masked(style)) return null;
  const top = frameY(box);
  const height = frameHeight(box);
  const area = (which: BackgroundClip): Rect => {
    const [t, r, b, l] = edgeInsets(box, which);
    return {
      x: box.x + l,
      y: top + t,
      width: box.width - l - r,
      height: height - t - b,
    };
  };
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  // a layer that clips nothing shows as far as the box draws
  let reach: Rect = { x: box.x, y: top, width: box.width, height };
  for (const layer of maskLayersOf(style)) {
    const unclipped = UNCLIPPED_LAYERS.has(layer);
    if (unclipped) reach = union(reach, inkRect(box));
    const clip = unclipped ? inkRect(box) : area(layer.backgroundClip);
    const gradient = layer.backgroundGradient;
    const shows = gradient
      ? gradientLayerReach(layer, gradient, area(layer.backgroundOrigin), clip)
      : clip;
    if (!shows || !(shows.width > 0 && shows.height > 0)) continue;
    x0 = Math.min(x0, shows.x);
    y0 = Math.min(y0, shows.y);
    x1 = Math.max(x1, shows.x + shows.width);
    y1 = Math.max(y1, shows.y + shows.height);
  }
  // no further than the border box, or the ink where a layer clips
  // nothing, and none of it where no layer shows
  const left = Math.max(x0, reach.x);
  const right = Math.min(x1, reach.x + reach.width);
  const upper = Math.max(y0, reach.y);
  const lower = Math.min(y1, reach.y + reach.height);
  return {
    x: left,
    y: upper,
    width: Math.max(0, right - left),
    height: Math.max(0, lower - upper),
  };
}

/** Where a gradient layer of a mask paints anything, in its painting area
 *  `clip`, its tiles placed in `at` as `paintGradient` places them: null
 *  where it is transparent all through there. */
function gradientLayerReach(
  layer: ComputedStyle,
  gradient: Gradient,
  at: Rect,
  clip: Rect,
): Rect | null {
  const repeat = layer.backgroundRepeat;
  const [w, h] = roundedTile(
    layer.backgroundSize,
    repeat,
    sizedTile(layer.backgroundSize, NO_SIZE, at, 1),
    at,
  );
  if (!(w > 0 && h > 0)) return null;
  const x =
    w === at.width
      ? at.x
      : at.x + resolve(layer.backgroundPositionX, at.width - w);
  const y =
    h === at.height
      ? at.y
      : at.y + resolve(layer.backgroundPositionY, at.height - h);
  const tile = gradientReach(
    unrolled(gradient, w, h, layer.color),
    x,
    y,
    w,
    h,
    layer.color,
  );
  if (!tile) return null;
  // along an axis the tiles repeat on, all of the painting area, but where
  // the one tile covers it that way
  const once = (
    mode: RepeatMode,
    from: number,
    size: number,
    a: number,
    b: number,
  ): boolean => mode === 'no-repeat' || (from <= a && from + size >= b);
  const alongX = once(repeat[0], x, w, clip.x, clip.x + clip.width);
  const alongY = once(repeat[1], y, h, clip.y, clip.y + clip.height);
  return meet(
    {
      x: alongX ? tile.x : clip.x,
      y: alongY ? tile.y : clip.y,
      width: alongX ? tile.width : clip.width,
      height: alongY ? tile.height : clip.height,
    },
    clip,
  );
}

/** Where a gradient `w` by `h` at (`x`, `y`) is not transparent: as far
 *  along it as its stops are not all transparent, where it runs straight
 *  down or across, and all of it otherwise. Null where every stop is. */
function gradientReach(
  gradient: Gradient,
  x: number,
  y: number,
  w: number,
  h: number,
  currentColor: string,
): Rect | null {
  const stops = gradient.stops;
  // a colour this cannot read is taken for one that shows
  const alpha = stops.map(
    (stop) => rgbaOf(inkColor(stop.color, currentColor))?.[3] ?? 1,
  );
  if (alpha.every((a) => a === 0)) return null;
  const tile = { x, y, width: w, height: h };
  if (gradient.kind !== 'linear' || gradient.corner) return tile;
  const across = Math.abs(Math.cos(gradient.angle)) < 1e-9;
  if (!across && Math.abs(Math.sin(gradient.angle)) >= 1e-9) return tile;
  // where each stop is along the axis, as `gradientRuns` lays them, and
  // the runs between them and past the ends that show
  const length = across ? w : h;
  const dir = across ? Math.sin(gradient.angle) : -Math.cos(gradient.angle);
  const start = across ? x + w / 2 - (dir * w) / 2 : y + h / 2 - (dir * h) / 2;
  const at = stopOffsets(stops, length);
  const n = stops.length;
  let lo = Infinity;
  let hi = -Infinity;
  const take = (from: number, to: number): void => {
    const p = start + dir * length * from;
    const q = start + dir * length * to;
    lo = Math.min(lo, p, q);
    hi = Math.max(hi, p, q);
  };
  if (alpha[0] > 0) take(-Infinity, at[0]);
  for (let i = 0; i + 1 < n; i += 1) {
    if (at[i + 1] > at[i] && (alpha[i] > 0 || alpha[i + 1] > 0)) {
      take(at[i], at[i + 1]);
    }
  }
  if (alpha[n - 1] > 0) take(at[n - 1], Infinity);
  const a = Math.max(lo, across ? x : y);
  const b = Math.min(hi, across ? x + w : y + h);
  if (!(b > a)) return null;
  return across
    ? { x: a, y, width: b - a, height: h }
    : { x, y: a, width: w, height: b - a };
}

/**
 * A masked box (CSS Masking 1, 7): the box and what it holds drawn on a
 * surface of their own, which the alpha of its mask layers — painted as a
 * background's are, on a second surface, each composited with the ones
 * below it as its `mask-composite` says (`compositeMask`) — then cuts with
 * `destination-in`, and the result drawn in its place, as the group a mask
 * makes. Only the mask painting area, the border box, can show, and only
 * its part in the damage is drawn.
 *
 * A layer whose image has not arrived is transparent black (7.2), so a box
 * none of whose layers can be drawn yet draws nothing: an icon masked out
 * of its `background-color` is not a solid square while its image loads.
 * False where there is no surface to draw on, or no `destination-in` to
 * draw with, and the caller paints the box unmasked.
 */
function paintMasked(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  /** What is masked, on the content surface, in its options: the box cut
   *  to its clips, or a filter's output (`drawFiltered`). */
  masks: (on: PaintContext, at: PaintOptions) => void = (on, at) =>
    paintClipped(on, box, at),
): boolean {
  return paintMaskedAs(
    ctx,
    box,
    options,
    [{ box, clip: null }],
    {
      x: box.x,
      y: frameY(box),
      width: box.width,
      height: frameHeight(box),
    },
    masks,
  );
}

/** Where a mask's layers are laid down: a box whose geometry places them,
 *  cut to a rectangle of the document's where it is one piece of more. */
interface MaskArea {
  box: Box;
  clip: Rect | null;
}

/**
 * A box painted on a surface and cut by its mask (`paintMasked`): the mask
 * layers laid down in each of `areas`, in the box they name, and `paint`
 * the content, all within `bounds`, in the document's coordinates. False
 * where there is no surface to draw on, or no `destination-in` to draw
 * with, and the caller paints the box unmasked.
 */
function paintMaskedAs(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  areas: readonly MaskArea[],
  bounds: Rect,
  paint: (on: PaintContext, options: PaintOptions) => void,
): boolean {
  const layers = maskLayersOf(box.style);
  const drawable = layers.some((layer) => {
    if (layer.backgroundGradient) return true;
    const url = urlOf(layer.backgroundImage);
    const images = maskLayerOptions(box, layer, options).backgroundImageFor;
    return url !== null && !!images?.(url, painting);
  });
  if (!drawable) return true;
  if (!options.surface || !ctx.drawImage) return false;
  // a layer that clips nothing reaches as far as the box and what it
  // holds draw, so the group does too
  if (layers.some((layer) => UNCLIPPED_LAYERS.has(layer))) {
    bounds = union(bounds, inkRect(box));
  }
  let x0 = Math.floor(bounds.x + options.originX);
  let y0 = Math.floor(bounds.y + options.originY);
  let x1 = Math.ceil(bounds.x + bounds.width + options.originX);
  let y1 = Math.ceil(bounds.y + bounds.height + options.originY);
  const damage = options.damage;
  if (damage) {
    x0 = Math.max(x0, Math.floor(damage.x));
    y0 = Math.max(y0, Math.floor(damage.y));
    x1 = Math.min(x1, Math.ceil(damage.x + damage.width));
    y1 = Math.min(y1, Math.ceil(damage.y + damage.height));
  }
  const w = x1 - x0;
  const h = y1 - y0;
  if (!(w > 0 && h > 0)) return true;
  const content = options.surface(w, h);
  const mask = content && options.surface(w, h);
  try {
    if (!content || !mask) return false;
    const cctx = content.getContext('2d') as PaintContext;
    const mctx = mask.getContext('2d') as PaintContext;
    const on = onSurface(options, x0, y0, w, h);
    // a layer in each area, cut to it where it is a piece
    const lay = (to: PaintContext, layer: ComputedStyle): void => {
      for (const area of areas) {
        const lon = maskLayerOptions(area.box, layer, on);
        const cut = area.clip;
        if (cut) {
          // on the pixels the fragment's text is drawn from, as a box's
          // edges are
          const left = Math.round(cut.x + on.originX);
          const top = Math.round(cut.y + on.originY);
          to.save();
          to.beginPath?.();
          to.rect?.(
            left,
            top,
            Math.round(cut.x + cut.width + on.originX) - left,
            Math.round(cut.y + cut.height + on.originY) - top,
          );
          to.clip?.();
        }
        const frame = UNCLIPPED_LAYERS.has(layer)
          ? unclippedFrame(area.box, ELEMENT_MASK_LAYERS.has(layer))
          : area.box;
        paintLayer(to, frame, lon, layer, frameImages(to, frame, lon));
        if (cut) to.restore();
      }
    };
    const composites = box.style.mask.composites;
    for (let i = layers.length - 1; i >= 0; i -= 1) {
      const op = composites[i % composites.length];
      // the bottom layer has nothing below it to composite with (7.8)
      if (op === 'add' || i === layers.length - 1) {
        lay(mctx, layers[i]);
        continue;
      }
      const one = options.surface(w, h);
      if (!one) return false;
      try {
        lay(one.getContext('2d') as PaintContext, layers[i]);
        compositeMask(mctx, one, op);
      } finally {
        one.destroy?.();
      }
    }
    paint(cctx, on);
    cctx.globalCompositeOperation = 'destination-in';
    if (cctx.globalCompositeOperation !== 'destination-in') return false;
    cctx.drawImage!(mask, 0, 0);
    cctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(content, x0, y0);
    return true;
  } finally {
    content?.destroy?.();
    mask?.destroy?.();
  }
}

/** The canvas operator each `mask-composite` is, with the layer as the
 *  source and what is below it as the destination (CSS Masking 1, 7.8). */
const MASK_OPERATORS: Record<Exclude<MaskComposite, 'add'>, string> = {
  subtract: 'source-out',
  intersect: 'source-in',
  exclude: 'xor',
};

/**
 * A mask layer painted on a surface of its own composited over the layers
 * below it on `mask`. The surface is drawn whole, so the operator reaches
 * every pixel of the mask, as it has to: an `intersect` empties what the
 * layer leaves empty, which a draw of the layer's shapes alone leaves as it
 * was on either backend. Added where the context has no such operator, as
 * every layer was: a card a page outlines with a box less its content box,
 * `exclude`, was then tinted all over.
 */
function compositeMask(
  mask: PaintContext,
  layer: unknown,
  op: Exclude<MaskComposite, 'add'>,
): void {
  const operator = MASK_OPERATORS[op];
  mask.globalCompositeOperation = operator;
  const took = mask.globalCompositeOperation === operator;
  if (!took) mask.globalCompositeOperation = 'source-over';
  mask.drawImage!(layer, 0, 0);
  mask.globalCompositeOperation = 'source-over';
}

function paintContent(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
): void {
  if (bars) bars.ran.add(box);
  // a box past a clamp point that is the group of what escapes it paints
  // those and nothing of its own (`escapeGroup`)
  if (CLAMPED.has(box)) {
    const below = options.negative ? NEGATIVE.get(box) : undefined;
    if (below) for (const child of below) paintStacked(ctx, child, options);
    const stacked = STACKED.get(box);
    if (stacked) for (const child of stacked) paintStacked(ctx, child, options);
    return;
  }
  // a box that shows the back it hides draws what it holds and nothing of
  // its own (`ownBackShown`)
  const visible = box.style.visibility === 'visible' && !ownBackShown(box);
  if (visible && box.style.backdropFilter) {
    paintBackdrop(ctx, box, options);
  }
  if (visible && options.ownPainted !== box) {
    paintOwnBackground(ctx, box, options);
  }
  // `content-visibility: hidden` skips what the box holds, its own
  // background, borders and outline drawn (CSS Containment 2, 4): of a
  // replaced element, its picture, as Blink, Gecko and WebKit leave an
  // image, a drawing, a canvas and a video undrawn
  if (box.style.skipsContents && contained(box, CONTAIN_SIZE)) {
    if (box.style.outlineStyle !== 'none') paintOutline(ctx, box, options);
    return;
  }
  if (visible) {
    if (box.replaced === 'image') paintImage(ctx, box, options);
    else if (box.replaced === 'svg') paintSvg(ctx, box, options);
    // a gauge the page styled, and a colour well, which have no widget
    else if (box.replaced === 'gauge' && box.style.styledControl) {
      paintGauge(ctx, box, options);
    } else if (box.replaced === 'color') paintColorWell(ctx, box, options);
    // a canvas the host has a picture of, drawn as an image is
    else if (box.replaced === 'frame' && options.imageFor(box)) {
      paintImage(ctx, box, options);
    } else if (box.replaced === 'frame' && options.framePicture) {
      const draw = options.framePicture(box);
      if (draw) paintFramePicture(ctx, box, options, draw);
    }
    const lit = options.litReplaced?.get(box);
    if (lit) paintReplacedHighlights(ctx, box, options, lit);
  } else if (
    // a hidden drawing draws what in it is `visible` again, and what a
    // filter makes of what is not (SVG 2, 11.4; Filter Effects 1, 5)
    box.replaced === 'svg' &&
    box.el &&
    box.style.visibility !== 'visible' &&
    !ownBackShown(box) &&
    inlineDrawing(box.el).drawsHidden(options.shapeStyler?.(box) ?? null)
  ) {
    paintSvg(ctx, box, options);
  }

  // A box that does not let its content overflow clips it to its padding
  // box, rounded where the box is (CSS 2.1 11.1.1). Everything inside is
  // clipped but a positioned box whose containing block is outside: that
  // is painted once this clip is gone (`paintPositioned`).
  let level: ClipLevel | null = null;
  let pushedEdge: ClipEdge | null = null;
  const clips = clipsOverflow(box);
  // a table's captions are outside the table box that clips, and painted
  // before it does
  const table = clips && captionsOutside(box);
  // a stacking context's descendants with a negative `z-index`, over its
  // background and under everything else in it (CSS 2.1 Appendix E), and
  // under its clip: but a table's, which may be in a caption
  const below = options.negative ? NEGATIVE.get(box) : undefined;
  if (below && table) {
    for (const child of below) paintStacked(ctx, child, options);
  }
  if (table) paintFlow(ctx, box, options, CAPTIONS);
  if (clips) {
    const edge = clipEdge(box, options);
    const rect = edge.rect;
    // Clipped to no area, nothing in the box shows but an absolute box
    // whose containing block is outside it, and where it holds none what it
    // holds is not painted at all: a menu at `max-height: 0`. Clipped to an
    // empty rectangle instead, it was painted through a mask the size of
    // the window, which is what an empty rectangle is to the context, built
    // again at every restore — and a nest of them did that at every level.
    if ((rect.w <= 0 || rect.h <= 0) && !holdsAbsolute(box)) {
      if (box.style.outlineStyle !== 'none' && box.kind !== 'inline') {
        paintOutline(ctx, box, options);
      }
      return;
    }
    const squared = squaredFor(edge, box, options);
    if (pushEdgeClip(ctx, squared)) {
      level = { box, deferred: [] };
      pushedEdge = squared;
      (options.clips ??= []).push(level);
    }
  }
  // A layer of this context that escapes this box's clip — positioned
  // against something outside it, a fixed box — is painted where it stands
  // in the order, with the clip lifted for it and put back after
  // (`escapesClip`). Put off until the clip ended, it was painted over every
  // layer after it: an image viewer's `position: fixed` mask, first in an
  // `overflow: hidden` viewer, covered the picture after it.
  const layer = (child: Box) => {
    if (level && pushedEdge && escapesClip(child, level, options)) {
      ctx.restore();
      options.clips!.pop();
      try {
        paintStacked(ctx, child, options);
      } finally {
        pushEdgeClip(ctx, pushedEdge);
        options.clips!.push(level);
      }
      return;
    }
    paintStacked(ctx, child, options);
  };
  if (below && !table) {
    for (const child of below) layer(child);
  }

  // its marker under its clip with the rest, an outside one among it, as
  // all three browsers cut it
  if (visible && box.marker) {
    paintMarker(
      ctx,
      box.marker,
      options,
      box.style.colorScheme,
      box.style.color,
    );
  }
  paintFlow(ctx, box, options, table ? GRID : ALL_PARTS);
  // the bars of the scroll containers in its flow that no layer of its
  // holds, over the flow (`arrangeBars`)
  const inFlow = bars?.flow.get(box);
  if (inFlow) paintBarsAt(ctx, inFlow, options);

  // `z-index: auto` and 0 in document order, then the positive ones
  const stacked = STACKED.get(box);
  if (stacked) for (const child of stacked) layer(child);
  if (level) {
    ctx.restore();
    options.clips!.pop();
    for (const child of level.deferred) paintPositioned(ctx, child, options);
  }
  // its own bars, where it is a stacking context (`barsPlace`)
  if (bars?.own.has(box)) paintBarsAt(ctx, [box], options);
  // over all of it, outside the box's own clip; an inline box's is drawn a
  // fragment at a time, on its lines
  if (box.style.outlineStyle !== 'none' && box.kind !== 'inline') {
    paintBoxOutline(ctx, box, options);
  }
}

/**
 * Where in the paint order each scroll container's bars go (CSS Overflow 3,
 * as Chrome draws them): over what the container scrolls, and under
 * whatever is painted after it that it does not hold. That is after the
 * last of the layers of its stacking context that are the container or in
 * it, a positioned box it holds among them; or, where none is, after the
 * flow of that context, which it is painted in. A container in a frame of
 * a writing mode or in the top layer is left to the pass at the end
 * (`paintScrollBars`), as one whose place the paint does not reach is.
 */
interface BarsOrder {
  /** By layer, the containers whose bars go straight after it. */
  after: Map<Box, Box[]>;
  /** By stacking context, the containers whose bars go after its flow. */
  flow: Map<Box, Box[]>;
  /** The containers that are stacking contexts, whose bars go at the end of
   *  their own group, outside the clip of what they scroll. */
  own: Set<Box>;
  /** The containers whose bars have been painted in this paint. */
  painted: Set<Box>;
  /** The stacking context each container's bars are in the group of. */
  contexts: Map<Box, Box>;
  /** The boxes whose content this paint painted, and did not draw from a
   *  surface kept of them. */
  ran: Set<Box>;
}

/** The bars' places in the paint under way (`arrangeBars`), or null. */
let bars: BarsOrder | null = null;

function arrangeBars(tree: BoxTree, options: PaintOptions): BarsOrder | null {
  // classic ones go with their box's background (`paintClassicBars`)
  if (options.classicBars) return null;
  let order: BarsOrder | null = null;
  const damage = options.damage;
  const inDamage = (x: number, y: number, width: number, height: number) =>
    !damage ||
    (x < damage.x + damage.width &&
      damage.x < x + width &&
      y < damage.y + damage.height &&
      damage.y < y + height);
  // the walk `paintScrollBars` makes, through the boxes whose ink meets the
  // damage, where the viewport has a box fixed to it; what a container's
  // bars are is asked as they are painted, and only then
  const stack: [Box, number, number, boolean][] = [
    [tree.root, options.originX, options.originY, false],
  ];
  while (stack.length) {
    const entry = stack.pop()!;
    const box = entry[0];
    let [, ox, oy, fixed] = entry;
    if (!fixed && options.viewport && fixedToViewport(box)) {
      ox = options.viewport.x;
      oy = options.viewport.y;
      fixed = true;
    }
    if (box.boundsY === Infinity) continue;
    if (framed.any && FRAME_ROOTS.has(box)) continue;
    if (
      !inDamage(
        box.boundsX + ox,
        box.boundsY + oy,
        box.boundsWidth,
        box.boundsHeight,
      )
    ) {
      continue;
    }
    // a container that may show a bar, as `scrollBarsOf` asks first: not
    // an `overflow: hidden` one, of which a page has many
    if (
      (wheelScrolls(box, 'x') || wheelScrolls(box, 'y')) &&
      isScroller(box) &&
      box.style.visibility === 'visible' &&
      inDamage(box.x + ox, box.y + oy, box.width, box.height)
    ) {
      const place = barsPlace(box, tree.root);
      if (place) {
        order ??= {
          after: new Map(),
          flow: new Map(),
          own: new Set(),
          painted: new Set(),
          contexts: new Map(),
          ran: new Set(),
        };
        order.contexts.set(box, place.context);
        if (place.own) order.own.add(box);
        else {
          const map = place.after ? order.after : order.flow;
          const key = place.after ?? place.flow!;
          const list = map.get(key);
          if (list) list.push(box);
          else map.set(key, [box]);
        }
      }
    }
    for (let i = box.children.length - 1; i >= 0; i -= 1) {
      const child = box.children[i];
      if (child.kind === 'text' || child.kind === 'break') continue;
      if (child.topLayer) continue;
      if (options.captured?.has(child)) continue;
      stack.push([child, ox, oy, fixed]);
    }
  }
  return order;
}

/** The layer a container's bars go after, or the stacking context whose
 *  flow they go after (`arrangeBars`). */
function barsPlace(
  scroller: Box,
  root: Box,
): { after?: Box; flow?: Box; own?: true; context: Box } | null {
  // one that is a stacking context of its own paints them in it, over all
  // it holds and under its opacity, its filter, its mask and the like, which
  // are its group's, as Chrome draws them: two scrollers at `opacity: 0`
  // showed their thumbs (WPT's `deferred-timeline-composited`)
  if (scroller !== root && stacksLayers(scroller)) {
    return { own: true, context: scroller };
  }
  // the stacking context it is painted in
  let context: Box | null = null;
  for (let at = scroller.parent; at; at = at.parent) {
    if (at.topLayer) return null;
    if (at === root || stacksLayers(at)) {
      context = at;
      break;
    }
  }
  if (!context) return null;
  const layers = [
    ...(NEGATIVE.get(context) ?? []),
    ...(STACKED.get(context) ?? []),
  ];
  let last: Box | null = null;
  for (const layer of layers) {
    for (let at: Box | null = layer; at && at !== context; at = at.parent) {
      if (at === scroller) {
        last = layer;
        break;
      }
    }
  }
  if (last) return { after: last, context };
  // a container in a layer that is no stacking context — a positioned box
  // of `z-index: auto` — is painted in that layer's flow, after the
  // context's, so its bars go after that flow: after the context's, the
  // layer painted what it scrolls over them
  for (let at = scroller.parent; at && at !== context; at = at.parent) {
    if (layers.includes(at)) return { flow: at, context };
  }
  return { flow: context, context };
}

/** Paint the bars of containers whose place in the paint order this is. */
function paintBarsAt(
  ctx: PaintContext,
  scrollers: readonly Box[],
  options: PaintOptions,
): void {
  if (!bars || !ctx.save || !ctx.restore || !ctx.beginPath || !ctx.rect) {
    return;
  }
  if (!ctx.clip) return;
  const scale = options.scale ?? 1;
  for (const scroller of scrollers) {
    if (bars.painted.has(scroller)) continue;
    bars.painted.add(scroller);
    const at = atViewport(scroller, options);
    paintBarsOf(ctx, scroller, at.originX, at.originY, scale, at);
  }
}

/**
 * The bars of the document's scroll containers (`scrollBarsOf`), over all
 * of it, as an overlay bar is drawn over the page: a thumb in core's look,
 * in `scrollbar-color`'s thumb colour or core's grey — lightened on a dark
 * scheme, where it would not show — cut by the boxes that clip its
 * container, and drawn where the viewport is for one fixed to it. A
 * container is painted in the flow passes of the context it is in, and
 * nothing of its own paints after what it scrolls; so the bars are a pass
 * of their own, at the end, through the boxes whose ink meets the damage.
 * A container drawn through a matrix has none. The ones in a box of the
 * top layer are drawn over that box, after the document's (`top`).
 */
function paintScrollBars(
  ctx: PaintContext,
  tree: BoxTree,
  options: PaintOptions,
  top: Box | null = null,
): void {
  if (options.classicBars) return;
  if (!ctx.save || !ctx.restore || !ctx.beginPath || !ctx.rect || !ctx.clip) {
    return;
  }
  const scale = options.scale ?? 1;
  const damage = options.damage;
  const inDamage = (x: number, y: number, width: number, height: number) =>
    !damage ||
    (x < damage.x + damage.width &&
      damage.x < x + width &&
      y < damage.y + damage.height &&
      damage.y < y + height);
  // the fourth, whether the box is in a frame of a writing mode, whose
  // coordinates are its own and no damage's
  const stack: [Box, number, number, boolean, boolean][] = [
    [top ?? tree.root, options.originX, options.originY, false, false],
  ];
  /** Whether the group a container's bars are in was drawn and what is in it
   *  was not painted: from a surface kept of it, whose picture has them. */
  const keptWithBars = (box: Box): boolean => {
    const context = bars?.contexts.get(box);
    return (
      !!context &&
      context !== tree.root &&
      !bars!.ran.has(context) &&
      !options.lifted?.has(context)
    );
  };
  while (stack.length) {
    const entry = stack.pop()!;
    const box = entry[0];
    let [, ox, oy, fixed] = entry;
    const turned = entry[4];
    if (!fixed && options.viewport && fixedToViewport(box)) {
      ox = options.viewport.x;
      oy = options.viewport.y;
      fixed = true;
    }
    if (box.boundsY === Infinity) continue;
    // nothing a box faded to nothing holds is drawn, its bars no more than
    // the rest: its group is never painted, and its bars never reached the
    // place in it `arrangeBars` gives them
    if (box.style.opacity <= 0) continue;
    if (
      !turned &&
      !inDamage(
        box.boundsX + ox,
        box.boundsY + oy,
        box.boundsWidth,
        box.boundsHeight,
      )
    ) {
      continue;
    }
    // a box's ink is all it holds, clipped or not, and its bars are inside it
    // and one in a group drawn from a surface kept of it has its bars there
    if (
      isScroller(box) &&
      box.style.visibility === 'visible' &&
      !bars?.painted.has(box) &&
      !keptWithBars(box) &&
      (turned || inDamage(box.x + ox, box.y + oy, box.width, box.height))
    ) {
      paintBarsOf(ctx, box, ox, oy, scale, options);
    }
    const inFrame = turned || (framed.any && FRAME_ROOTS.has(box));
    for (let i = box.children.length - 1; i >= 0; i -= 1) {
      const child = box.children[i];
      if (child.kind === 'text' || child.kind === 'break') continue;
      // its own pass, over everything before it
      if (child.topLayer) continue;
      // and one a view transition captured, in its image
      if (options.captured?.has(child)) continue;
      stack.push([child, ox, oy, fixed, inFrame]);
    }
  }
}

/**
 * The matrix the frames of writing modes around a box draw what it holds
 * through onto the page, the nearest first: each a quarter turn about its
 * corner (`pageRectOf`). Null for a box in none, and where the context is
 * already turned (`turned`).
 */
function frameMatrixOf(box: Box): Matrix | null {
  let m: Matrix | null = null;
  for (let frame = frameOf(box); frame; frame = frameOf(frame)) {
    const fx = frame.x;
    const fy = frame.y;
    const turn: Matrix = turnsUp(frameTurn(frame))
      ? [0, -1, 1, 0, fx - fy, fy + fx]
      : [0, 1, -1, 0, fx + fy, fy - fx];
    m = m ? multiply(turn, m) : turn;
  }
  return m;
}

function paintBarsOf(
  ctx: PaintContext,
  box: Box,
  ox: number,
  oy: number,
  scale: number,
  options: PaintOptions,
  /** Whether the context is turned through the frames around it already. */
  turned = false,
): void {
  const bars = scrollBarsOf(box, scale, options.scrollbarHidden);
  if (!bars.length) return;
  // a frame of a writing mode turns them with what they scroll, and any
  // other transform keeps them off
  for (let at: Box | null = box; at; at = at.topLayer ? null : at.parent) {
    if (framed.any && FRAME_ROOTS.has(at)) continue;
    if (placedMatrix(at)) return;
  }
  const turn = framed.any && !turned ? frameMatrixOf(box) : null;
  if (turn && ctx.transform) {
    ctx.save!();
    ctx.transform(
      turn[0],
      turn[1],
      turn[2],
      turn[3],
      turn[4] + ox,
      turn[5] + oy,
    );
    try {
      paintBarsOf(ctx, box, 0, 0, scale, options, true);
    } finally {
      ctx.restore();
    }
    return;
  }
  const cut = clipFor(
    box,
    { x: box.x, y: box.y, width: box.width, height: box.height },
    scale,
  );
  if (cut === null) return;
  ctx.save!();
  if (cut) {
    ctx.beginPath!();
    ctx.rect!(
      cut.rect.x + ox,
      cut.rect.y + oy,
      cut.rect.width,
      cut.rect.height,
    );
    ctx.clip!();
  }
  drawBars(ctx, bars, box.style, ox, oy);
  ctx.restore!();
}

/**
 * Bars in the colours a style gives them: a classic one's track, and the
 * corner where two meet, in `scrollbar-color`'s second colour or a pale
 * grey, and each one's thumb in its first or in core's grey, lightened on a
 * dark scheme, where it would not show.
 */
export function drawBars(
  ctx: PaintContext,
  bars: readonly ScrollBar[],
  style: ComputedStyle,
  ox: number,
  oy: number,
): void {
  const dark = style.colorScheme === 'dark';
  const inked = (own: string | null, plain: string): string =>
    own === null
      ? plain
      : own.toLowerCase() === 'currentcolor'
        ? style.color
        : own;
  const tracks = bars.flatMap((bar) => (bar.track ? [bar.track] : []));
  if (tracks.length) {
    ctx.fillStyle = inked(
      style.scrollbarTrackColor,
      dark ? '#2c2c2c' : '#f1f1f1',
    );
    if (tracks.length === 2) {
      // down the side first, then along the bottom
      const [down, along] = tracks;
      tracks.push({
        x: down.x,
        y: along.y,
        width: down.width,
        height: along.height,
      });
    }
    for (const track of tracks) {
      // on whole pixels, as a background beside it is
      const x = Math.round(track.x + ox);
      const y = Math.round(track.y + oy);
      ctx.fillRect(
        x,
        y,
        Math.round(track.x + ox + track.width) - x,
        Math.round(track.y + oy + track.height) - y,
      );
    }
  }
  ctx.fillStyle = inked(
    style.scrollbarThumbColor,
    dark ? 'rgba(255, 255, 255, 0.3)' : 'rgba(0, 0, 0, 0.25)',
  );
  for (const bar of bars) {
    if (!(bar.thumbLength > 0)) continue;
    const r = thumbRect(bar);
    const x = r.x + ox;
    const y = r.y + oy;
    if (ctx.roundRect && ctx.fill) {
      ctx.beginPath!();
      ctx.roundRect(x, y, r.width, r.height, [bar.thickness / 2]);
      ctx.fill();
    } else ctx.fillRect(x, y, r.width, r.height);
  }
}

/** A box's own background, background image and borders, and a table's
 *  parts' backgrounds; a row or a row group paints none of its own. */
function paintOwnBackground(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
): void {
  // painted in its parent's flow pass, and the box's all the same
  const was = painting;
  painting = box;
  try {
    paintBackgroundOf(ctx, box, options);
    if (options.classicBars) paintClassicBars(ctx, box, options);
  } finally {
    painting = was;
  }
}

/** A scroll container's classic bars, which are beside what it scrolls: they
 *  are painted with its background and under everything after it, as Blink
 *  and Gecko paint them, where an overlay bar goes over what it scrolls
 *  (`arrangeBars`). */
function paintClassicBars(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
): void {
  if (!(wheelScrolls(box, 'x') || wheelScrolls(box, 'y'))) return;
  if (!isScroller(box) || hidden(box)) return;
  const scale = options.scale ?? 1;
  const own = scrollBarsOf(box, scale, options.scrollbarHidden, true);
  if (own.length) {
    drawBars(ctx, own, box.style, options.originX, options.originY);
  }
}

/** Clip a fieldset's border to what is not behind its rendered legend:
 *  false where the context cannot clip, and nothing was pushed. */
function clipPastLegend(
  ctx: PaintContext,
  box: Pick<Frame, 'x' | 'y' | 'width' | 'height' | 'borderTop'>,
  legend: Box,
  options: PaintOptions,
): boolean {
  if (!canClip(ctx)) return false;
  // the border's block-start edge from its outer edge to the legend's
  // margin box, whichever reaches further, across the legend's border
  // box: what is left is to either side of that, and below it
  const top = Math.min(legend.y - legend.marginTop, box.y);
  const bottom = Math.max(
    legend.y + legend.height + legend.marginBottom,
    box.y + box.borderTop,
  );
  const ox = options.originX;
  const oy = options.originY;
  const left = box.x - 1;
  const right = box.x + box.width + 1;
  const end = box.y + box.height + 1;
  ctx.save();
  ctx.beginPath!();
  ctx.rect!(left + ox, top - 1 + oy, legend.x - left, end - top + 1);
  ctx.rect!(
    legend.x + legend.width + ox,
    top - 1 + oy,
    right - legend.x - legend.width,
    end - top + 1,
  );
  ctx.rect!(legend.x + ox, bottom + oy, legend.width, end - bottom);
  ctx.clip!();
  return true;
}

/** A box's shadows, its background and its border, less what of the
 *  border is behind a fieldset's rendered legend, where one is handed. */
function paintEdges(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  legend: Box | null,
): void {
  const style = box.style;
  // A range, a checkbox or a radio button the page left its look draws
  // neither: Blink's theme paints it in their place, unlike a field's,
  // which gives way to them.
  const themed =
    (box.replaced === 'range' ||
      box.replaced === 'checkbox' ||
      box.replaced === 'radio') &&
    style.appearance !== 'none';
  // an outer shadow counts on the box's opaque colour to hide what of it
  // falls under the box, which neither of those paints there: a body
  // whose background is the canvas's shows the canvas through
  if (style.boxShadow) {
    const bare = box === options.canvasSource || themed;
    paintShadows(ctx, box, options, false, bare);
  }
  // a field the page left its look is the palette's widget, which draws
  // its own frame and fill over the box: a background only an animation or
  // a transition gives it is drawn by nobody, as Blink's theme draws a
  // field in its place (WPT's appearance-animation-002)
  const widget =
    (box.replaced === 'input' ||
      box.replaced === 'textarea' ||
      box.replaced === 'select') &&
    !style.styledControl;
  if (box !== options.canvasSource && !themed && !widget) {
    paintLayers(ctx, box, options, frameImages(ctx, box, options));
  }
  if (style.boxShadow) paintShadows(ctx, box, options, true);
  if (themed || box.bordersCollapsed) return;
  const cut = legend !== null && clipPastLegend(ctx, box, legend, options);
  try {
    if (!paintBorderImage(ctx, box, options)) paintBorders(ctx, box, options);
  } finally {
    if (cut) ctx.restore();
  }
}

function paintBackgroundOf(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
): void {
  // A row or a row group paints no background of its own: it is painted in
  // its cells' areas with the table's (`paintPartBackgrounds`), and its
  // borders are the collapsed grid's or none (CSS 2.1 17.6.1). In a table
  // with a shadow on one of them, or one that is a layer, each is painted at
  // its turn: a shadow is over the cells of the rows before its row and under
  // the rows after.
  if (box.kind === 'table-row' || box.kind === 'table-row-group') {
    let table = box.parent;
    while (table && table.kind !== 'table') table = table.parent;
    if (!table) return;
    // one below the flow is painted before its table is
    let parts = PARTS_APART.get(table);
    if (!parts && apart(box)) parts = partsApart(table);
    if (parts) paintPartBackgrounds(ctx, table, options, box, parts);
    return;
  }
  if (hidden(box)) return;
  const style = box.style;
  if (columned.any) {
    const pieces = COLUMN_PIECES.get(box);
    if (pieces) {
      paintColumnPieces(ctx, box, pieces, options);
      // and its rows' and columns' backgrounds, in its cells' pieces
      if (box.kind === 'table') paintPartBackgrounds(ctx, box, options);
      return;
    }
  }
  // A fieldset's border is drawn through the middle of a rendered legend
  // taller than it, and its background from there down, with none of the
  // border behind the legend (HTML 15.3.13): its box is drawn as one that
  // starts there and has its own border, for its edges alone
  const legend = legendsPlaced.any ? LEGEND_PLACE.get(box) : undefined;
  if (legend && legend.legend.parent === box && !style.borderShape) {
    const { y, height, borderTop, borderBottom } = box;
    // where the legend is at the frame's bottom (`LegendPlace.flipped`),
    // the box ends short of it there
    if (!legend.flipped) box.y = y + legend.shift;
    box.height = height - legend.shift;
    if (legend.flipped) box.borderBottom = legend.border;
    else box.borderTop = legend.border;
    try {
      paintEdges(ctx, box, options, legend.legend);
    } finally {
      box.y = y;
      box.height = height;
      box.borderTop = borderTop;
      box.borderBottom = borderBottom;
    }
  } else {
    ownBorders(box, () => {
      if (style.borderShape && !box.bordersCollapsed) {
        paintShapedBorder(ctx, box, options);
      } else paintEdges(ctx, box, options, null);
    });
  }
  // just above the border, under everything the box holds
  if (ruled(style.columnRule) || ruled(style.rowRule)) {
    // in what it holds: cut to its padding box where it clips its
    // overflow, and moved with its content as it scrolls
    if (
      clipsOverflow(box) &&
      ctx.save &&
      ctx.beginPath &&
      ctx.rect &&
      ctx.clip
    ) {
      const pad = paddingBox(box, options);
      const [sx, sy] = ownScroll(box);
      ctx.save();
      ctx.beginPath();
      ctx.rect(
        Math.round(pad.x),
        Math.round(pad.y),
        Math.round(pad.width),
        Math.round(pad.height),
      );
      ctx.clip();
      paintGapRules(ctx, box, {
        ...options,
        originX: options.originX - sx,
        originY: options.originY - sy,
      });
      ctx.restore();
    } else paintGapRules(ctx, box, options);
  }
  if (box.kind === 'table') paintPartBackgrounds(ctx, box, options);
}

/** A shape's outline as a context traces it: its polygons, each `x, y`
 *  by turns, and the rule they are filled by. */
interface ShapeOutline {
  polys: number[][];
  rule: FillRule;
}

/**
 * A `border-shape` laid down for a box (CSS Borders 4, 7), in the
 * coordinates `options` places the box in: the outer shape, and the inner
 * one where two were given; the width a single shape is stroked at, which
 * is none for two; the colour either is drawn in; and the rectangle around
 * what the outer shape and its stroke cover. The width and the colour are
 * the relevant side's (7.6): the first of the block-start, inline-start,
 * block-end and inline-end sides whose style is not `none`, or the
 * block-start side where every one's is — whose width is then none.
 */
interface ShapedBorder {
  outer: ShapeOutline;
  inner: ShapeOutline | null;
  stroke: number;
  color: string;
  bounds: Rect;
}

function shapedBorder(box: Box, options: ClipSpace): ShapedBorder {
  const style = box.style;
  const shape = style.borderShape!;
  const x0 = box.x + options.originX;
  const y0 = frameY(box) + options.originY;
  const lay = (part: BorderShape['outer']): ShapeOutline => {
    const [t, r, b, l] = shapeInsets(box, part.box);
    const w = Math.max(0, box.width - l - r);
    const h = Math.max(0, frameHeight(box) - t - b);
    const out = shapePolygons(part.shape, w, h);
    for (const p of out.polys) {
      for (let i = 0; i < p.length; i += 2) {
        p[i] += x0 + l;
        p[i + 1] += y0 + t;
      }
    }
    return out;
  };
  const outer = lay(shape.outer);
  const inner = shape.inner ? lay(shape.inner) : null;
  // top, right, bottom, left, read from block-start round to inline-end
  const order = style.direction === 'rtl' ? [0, 1, 2, 3] : [0, 3, 2, 1];
  const styles = [
    style.borderTopStyle,
    style.borderRightStyle,
    style.borderBottomStyle,
    style.borderLeftStyle,
  ];
  const side = order.find((i) => styles[i] !== 'none') ?? 0;
  const widths = [
    box.borderTop,
    box.borderRight,
    box.borderBottom,
    box.borderLeft,
  ];
  const colors = [
    style.borderTopColor,
    style.borderRightColor,
    style.borderBottomColor,
    style.borderLeftColor,
  ];
  const stroke = inner ? 0 : widths[side];
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const p of outer.polys) {
    for (let i = 0; i < p.length; i += 2) {
      x1 = Math.min(x1, p[i]);
      y1 = Math.min(y1, p[i + 1]);
      x2 = Math.max(x2, p[i]);
      y2 = Math.max(y2, p[i + 1]);
    }
  }
  const half = stroke / 2;
  const bounds =
    x1 <= x2
      ? {
          x: x1 - half,
          y: y1 - half,
          width: x2 - x1 + stroke,
          height: y2 - y1 + stroke,
        }
      : { x: x0, y: y0, width: 0, height: 0 };
  return {
    outer,
    inner,
    stroke,
    color: inkColor(colors[side], style.color),
    bounds,
  };
}

/** How far in from a box's border box the box a `border-shape` is laid
 *  down in is: top, right, bottom and left, out where it is the margin
 *  box, and half the borders for the half-border box. */
function shapeInsets(
  box: Box,
  within: BorderShape['outer']['box'],
): readonly [number, number, number, number] {
  if (within === 'margin-box') {
    return [
      -box.marginTop,
      -box.marginRight,
      -box.marginBottom,
      -box.marginLeft,
    ];
  }
  if (within === 'half-border-box') {
    return [
      box.borderTop / 2,
      box.borderRight / 2,
      box.borderBottom / 2,
      box.borderLeft / 2,
    ];
  }
  return edgeInsets(box, within);
}

/** Trace polygons, moved by `dx, dy`, on the context's path. */
function traceOutline(
  ctx: PaintContext,
  polys: readonly (readonly number[])[],
  dx = 0,
  dy = 0,
): void {
  for (const p of polys) {
    if (p.length < 6) continue;
    ctx.moveTo!(p[0] + dx, p[1] + dy);
    for (let i = 2; i < p.length; i += 2) {
      ctx.lineTo!(p[i] + dx, p[i + 1] + dy);
    }
    ctx.closePath?.();
  }
}

/** Polygons wound the way one with a positive area in a y-down space is,
 *  so that filled together with `strokeBands`' under the non-zero rule they
 *  make one shape. */
function woundClockwise(polys: readonly number[][]): number[][] {
  return polys.map((p) => {
    let area = 0;
    for (let i = 0; i < p.length; i += 2) {
      const j = (i + 2) % p.length;
      area += p[i] * p[j + 1] - p[j] * p[i + 1];
    }
    if (area >= 0) return p;
    const out: number[] = [];
    for (let i = p.length - 2; i >= 0; i -= 2) out.push(p[i], p[i + 1]);
    return out;
  });
}

/**
 * A box whose border is a shape (CSS Borders 4, 7): its outer shadows cast
 * as though the outer shape were opaque, grown by their spread and by half
 * the stroke, and cut away inside it; its background cut to the outer
 * shape, or to the inner one where its `background-clip` stops at the
 * padding box or in from it; its inset shadows cast inside the inner
 * shape, as though all outside it were opaque; and the border, the band a
 * single shape's stroke covers or the area between two shapes, in the
 * relevant side's colour. Its radii and corner shapes draw nothing
 * (`cornersOf`), and its layout is what it was.
 */
function paintShapedBorder(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
): void {
  const style = box.style;
  if (!ctx.beginPath || !ctx.fill || !ctx.moveTo || !ctx.lineTo) return;
  const sb = shapedBorder(box, options);
  const { outer, inner, stroke } = sb;
  const canClip = !!(ctx.clip && ctx.rect);
  const canShadow = 'shadowBlur' in ctx;
  const shadows = style.boxShadow;
  if (shadows && !options.shadowless?.has(box as Box)) {
    for (let i = shadows.length - 1; i >= 0; i -= 1) {
      const s = shadows[i];
      if (s.inset || (s.blur > 0 && !canShadow)) continue;
      // grown by the spread, and the stroke's outer half: a band that wide
      // round the outline, where it is any; and a spread below nought moves
      // it in, past the stroke's outer half, as a box's shadow shrinks (7.5.2)
      const spread = s.spread;
      const grow = spread + stroke / 2;
      const shrunk = grow < 0 ? insetOutline(outer, -grow) : outer;
      const polys = grow > 0 ? woundClockwise(outer.polys) : shrunk.polys;
      const bands = grow > 0 ? strokeBands(outer.polys, 2 * grow) : [];
      const rule = grow > 0 ? 'nonzero' : shrunk.rule;
      const b = sb.bounds;
      const bounds = {
        x: b.x + s.x - spread,
        y: b.y + s.y - spread,
        width: b.width + 2 * spread,
        height: b.height + 2 * spread,
      };
      const reach = shadowReach(s.blur) + 1;
      if (
        !clampRect(
          options,
          bounds.x - reach,
          bounds.y - reach,
          bounds.width + 2 * reach,
          bounds.height + 2 * reach,
        )
      ) {
        continue;
      }
      const color = inkColor(s.color, style.color);
      // what falls inside the shape is not drawn (7.5.2)
      if (canClip) {
        const x = Math.min(bounds.x, b.x) - reach;
        const y = Math.min(bounds.y, b.y) - reach;
        ctx.save();
        ctx.beginPath!();
        ctx.rect!(
          x,
          y,
          Math.max(bounds.x + bounds.width, b.x + b.width) + reach - x,
          Math.max(bounds.y + bounds.height, b.y + b.height) + reach - y,
        );
        traceOutline(ctx, outer.polys);
        ctx.clip!('evenodd');
      }
      fillShadow(
        ctx,
        options,
        s,
        color,
        (mx, my) => {
          traceOutline(ctx, polys, s.x + mx, s.y + my);
          traceOutline(ctx, bands, s.x + mx, s.y + my);
        },
        bounds,
        rule,
      );
      if (canClip) ctx.restore();
    }
  }
  if (box !== options.canvasSource) {
    const clip = style.backgroundClip;
    // a layer of `border-area` is cut to the border's own area as it is
    // painted (`pushShapedBorderArea`), which a single shape's stroke
    // reaches half a width past
    const to =
      clip === 'border-area'
        ? null
        : inner && clip !== 'border-box'
          ? inner
          : outer;
    if (canClip && to) {
      ctx.save();
      ctx.beginPath!();
      traceOutline(ctx, to.polys);
      ctx.clip!(to.rule);
    }
    paintLayers(ctx, box, options, frameImages(ctx, box, options));
    if (canClip && to) ctx.restore();
  }
  if (shadows && canClip) {
    // an inset shadow falls inside the border: a single shape's from its
    // stroke's inner edge, as what the box holds is cut (`clipEdge`)
    const padded =
      inner ?? (stroke > 0 ? insetOutline(outer, stroke / 2) : outer);
    for (let i = shadows.length - 1; i >= 0; i -= 1) {
      const s = shadows[i];
      if (!s.inset || (s.blur > 0 && !canShadow)) continue;
      // the shape it is cast by moved in by its spread, out by one below
      // nought (CSS Backgrounds 3, 7.1.1)
      const hole = s.spread ? insetOutline(padded, s.spread) : padded;
      const b = sb.bounds;
      const reach = shadowReach(s.blur) + Math.abs(s.x) + Math.abs(s.y) + 1;
      const frame = {
        x: b.x - reach,
        y: b.y - reach,
        width: b.width + 2 * reach,
        height: b.height + 2 * reach,
      };
      ctx.save();
      ctx.beginPath!();
      traceOutline(ctx, padded.polys);
      ctx.clip!(padded.rule);
      fillShadow(
        ctx,
        options,
        s,
        inkColor(s.color, style.color),
        (mx, my) => {
          ctx.rect!(frame.x + mx, frame.y + my, frame.width, frame.height);
          traceOutline(ctx, hole.polys, s.x + mx, s.y + my);
        },
        frame,
        'evenodd',
      );
      ctx.restore();
    }
  }
  if (isTransparent(sb.color)) return;
  ctx.fillStyle = sb.color;
  ctx.beginPath!();
  if (inner) {
    // between the two: the outer shape less the inner
    traceOutline(ctx, outer.polys);
    traceOutline(ctx, inner.polys);
    ctx.fill('evenodd');
  } else if (stroke > 0) {
    traceOutline(ctx, strokeBands(outer.polys, stroke));
    ctx.fill();
  }
}

/**
 * The rules in a container's gaps (CSS Gap Decorations 1), painted just
 * above its border and under what it holds, where `gapSegments` has them.
 * Each gap takes its width, style and colour from its rule's lists by
 * which gap it is (4.6); each piece's ends are moved in by the rule's cap
 * insets at the container's edge and its junction insets where it meets
 * another gap, a percentage of that gap's size, or out across it by
 * `overlap-join` to the middle of the rule crossing there (3.3). Each
 * piece is a band of the rule's width on the gap's middle, drawn as a
 * border side of its style is, `groove` and `ridge` as two shaded bands,
 * and drawn in its axis's turn: the row rules over the column rules, or
 * under them for `column-over-row`.
 */
function paintGapRules(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  /** For a piece of a box columns broke, how far down it reaches: a rule
   *  across a gap the piece does not hold whole is in a gap a break took
   *  away, and is not drawn (3.6). */
  within?: [number, number],
  frame?: FlexFrame,
): void {
  const s = box.style;
  const pieces = gapSegments(box, frame);
  if (!pieces) return;
  const draw = (
    rule: GapRule,
    other: GapRule,
    segments: RuleSegment[],
    down: boolean,
  ) => {
    for (const seg of segments) {
      const width = seg.of
        ? rule.widths
          ? ruleValue(rule.widths, seg.gap, seg.of)
          : rule.width
        : rule.width;
      const listed = rule.styles
        ? ruleValue(rule.styles, seg.gap, seg.of)
        : rule.style;
      // a rule has no box to sink into: `inset` is `ridge` and `outset`
      // is `groove` (CSS Multi-column 1, 4.4)
      const kind =
        listed === 'inset' ? 'ridge' : listed === 'outset' ? 'groove' : listed;
      const color = rule.colors
        ? ruleValue(rule.colors, seg.gap, seg.of)
        : rule.color;
      if (kind === 'none' || kind === 'hidden' || !(width > 0)) continue;
      if (isTransparent(color)) continue;
      if (
        within &&
        !down &&
        (Math.min(seg.at - width / 2, seg.span?.[0] ?? Infinity) <
          within[0] - 0.5 ||
          Math.max(seg.at + width / 2, seg.span?.[1] ?? -Infinity) >
            within[1] + 0.5 ||
          // and a gap the piece ends with, or starts with, is one a break
          // follows or comes after: no row of the piece is past it
          (seg.span !== undefined &&
            (seg.span[1] >= within[1] - 0.5 || seg.span[0] <= within[0] + 0.5)))
      ) {
        continue;
      }
      const moved = (end: RuleEnd, slot: 0 | 1): number => {
        const inset = rule.inset[end.junction ? slot + 2 : slot];
        if (inset === 'join') {
          if (!end.junction) return 0;
          const crossing = other.widths
            ? ruleValue(other.widths, end.cross, end.crossOf)
            : other.width;
          return -(end.size / 2 + crossing / 2);
        }
        return resolve(inset, end.size);
      };
      // a mirrored piece's start is at its far physical end
      const from = seg.flipped
        ? seg.from + moved(seg.end, 1)
        : seg.from + moved(seg.start, 0);
      const to = seg.flipped
        ? seg.to - moved(seg.start, 0)
        : seg.to - moved(seg.end, 1);
      if (!(to > from)) continue;
      // on whole pixels, as a border's edges are, and a pixel at least
      const near = Math.round(seg.at - width / 2);
      const thick = Math.max(1, Math.round(seg.at + width / 2) - near);
      ctx.fillStyle = inkColor(color, s.color);
      const runs: [number, number][] = [[from, to]];
      for (const [r0, r1] of runs) {
        const a = Math.round(r0);
        const length = Math.round(r1) - a;
        if (length <= 0) continue;
        if (kind === 'groove' || kind === 'ridge') {
          // two bands, shaded as a border's right or bottom side is: the
          // far half sunk for `groove`, the near half for `ridge`
          const ink = inkColor(color, s.color);
          const side = down ? 1 : 2;
          const half = Math.round(thick / 2);
          const bands: [number, number, boolean][] = [
            [near, half, kind !== 'groove'],
            [near + half, thick - half, kind === 'groove'],
          ];
          for (const [b0, size, sunk] of bands) {
            if (size <= 0) continue;
            ctx.fillStyle = sculptedInk(ink, side, sunk);
            const rect = down
              ? clampRect(
                  options,
                  b0 + options.originX,
                  a + options.originY,
                  size,
                  length,
                )
              : clampRect(
                  options,
                  a + options.originX,
                  b0 + options.originY,
                  length,
                  size,
                );
            if (rect) ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
          }
          ctx.fillStyle = ink;
          continue;
        }
        if (down) {
          fillEdge(
            ctx as Pick<FillContext, 'fillRect'>,
            options,
            near + options.originX,
            a + options.originY,
            thick,
            length,
            kind,
            false,
          );
        } else {
          fillEdge(
            ctx as Pick<FillContext, 'fillRect'>,
            options,
            a + options.originX,
            near + options.originY,
            length,
            thick,
            kind,
            true,
          );
        }
      }
    }
  };
  if (s.ruleOverlap === 'column-over-row') {
    draw(s.rowRule, s.columnRule, pieces.rows, false);
    draw(s.columnRule, s.rowRule, pieces.columns, true);
  } else {
    draw(s.columnRule, s.rowRule, pieces.columns, true);
    draw(s.rowRule, s.columnRule, pieces.rows, false);
  }
}

/**
 * How a box columns broke has its gap rules drawn in its pieces: where its
 * first piece stands the box as a whole, its rules worked out there. A
 * grid's tracks are the whole box's; a flex box's items are each moved to
 * the column it stands in, so each is put back by the piece it is in.
 * Null for a box with no rules, and for one that is neither.
 */
function pieceRules(
  box: Box,
  pieces: readonly ColumnPiece[],
): { x: number; y: number; frame?: FlexFrame } | null {
  const s = box.style;
  if (s.gridLanes || !(ruled(s.columnRule) || ruled(s.rowRule))) return null;
  const inset = (p: ColumnPiece) => [
    p.x + box.borderLeft + box.padLeft,
    p.wholeY + box.borderTop + box.padTop,
  ];
  if (s.grid || s.columns) {
    // the tracks are from the box's content box, which a piece's frame
    // has inside its border and padding; so are a multicol container's
    // rows of columns, which another's columns break between (`moveNested`)
    return {
      x: box.contentX - box.borderLeft - box.padLeft,
      y: box.contentY - box.borderTop - box.padTop,
    };
  }
  if (s.display !== 'flex' && s.display !== 'inline-flex') return null;
  const [cx, cy] = inset(pieces[0]);
  const place = (item: Box): [number, number, number, number] => {
    // an item columns broke too stands where its first piece does, as
    // wide as it and as tall as all of them, where its own rect takes in
    // every column
    const own = COLUMN_PIECES.get(item)?.[0];
    const x = own ? own.x : item.x;
    const y = own ? own.wholeY : item.y;
    const width = own ? own.width : item.width;
    const height = own ? own.wholeHeight : item.height;
    const k = pieces.findIndex(
      (p) =>
        x + 0.5 >= p.x &&
        x < p.x + p.width &&
        y + 0.5 >= p.y &&
        y < p.y + p.height,
    );
    const p = pieces[Math.max(0, k)];
    return [
      x - p.x + pieces[0].x,
      y - p.wholeY + pieces[0].wholeY,
      width,
      height,
    ];
  };
  return {
    x: pieces[0].x,
    y: pieces[0].wholeY,
    frame: { contentX: cx, contentY: cy, place },
  };
}

/** Whether all a box draws of its own is its background colour, out to its
 *  corners. */
function oneColour(box: Box): boolean {
  const { style } = box;
  return (
    style.backgroundImage === null &&
    style.backgroundGradient === null &&
    style.backgroundImages === null &&
    style.backgroundClip === 'border-box' &&
    style.boxShadow === null &&
    style.borderImage.source === null &&
    style.borderRadius.every((r) => r === 0) &&
    !(box.borderTop + box.borderRight + box.borderBottom + box.borderLeft > 0)
  );
}

/** Whether a matrix keeps a rectangle's sides level with the page's. */
function squareOn([a, b, c, d]: Matrix): boolean {
  return (b === 0 && c === 0) || (a === 0 && d === 0);
}

/**
 * The background and the borders of a block a column break falls inside
 * (CSS Multi-column 1), a piece at a time: drawn in each column as the
 * whole box standing there, and cut to the piece of it that is — which is
 * `box-decoration-break: slice`, CSS's default (CSS Fragmentation 3, 6.1):
 * no border and no padding at a break, and the background going on from
 * one piece to the next. Its shadow is not drawn: a sliced box casts one as
 * a whole and this has no whole box to cast it from.
 */
function paintColumnPieces(
  ctx: PaintContext,
  box: Box,
  pieces: readonly ColumnPiece[],
  options: PaintOptions,
): void {
  if (!ctx.save || !ctx.restore || !ctx.beginPath || !ctx.rect || !ctx.clip)
    return;
  const rules = pieceRules(box, pieces);
  // a fieldset's own border, which its rendered legend took more room than
  // (`paintBackgroundOf`)
  const place = legendsPlaced.any ? LEGEND_PLACE.get(box) : undefined;
  const shift = place && !place.flipped ? place.shift : 0;
  for (const piece of pieces) {
    if (!(piece.height > 0 && piece.width > 0)) continue;
    if (piece.cloned) {
      // a whole box of its own, which casts its own shadow (CSS
      // Fragmentation 3, 5.4), and its part of the rules, where the whole
      // box would stand for what it holds
      paintClonedPiece(ctx, box, piece, options);
      if (rules) {
        // inside the edges the piece clones, which hold none of the box's
        // content, and so none of its rules
        const left = Math.round(piece.x + options.originX);
        const top = Math.round(
          piece.y + box.borderTop + box.padTop + options.originY,
        );
        const right = Math.round(piece.x + piece.width + options.originX);
        const bottom = Math.round(
          piece.y +
            piece.height -
            box.borderBottom -
            box.padBottom +
            options.originY,
        );
        ctx.save();
        ctx.beginPath();
        ctx.rect(left, top, right - left, bottom - top);
        ctx.clip();
        pieceGapRules(ctx, box, piece, rules, options);
        ctx.restore();
      }
      continue;
    }
    const frame: Frame = {
      x: piece.x,
      y: piece.wholeY + shift,
      width: piece.width,
      height: piece.wholeHeight - (place?.shift ?? 0),
      // a table's background and borders are its grid's, inside the
      // captions of the whole box (CSS 2.1 17.4), which a piece is part of
      captionTop: box.captionTop,
      captionBottom: box.captionBottom,
      borderTop: place && !place.flipped ? place.border : box.borderTop,
      borderRight: box.borderRight,
      borderBottom: place?.flipped ? place.border : box.borderBottom,
      borderLeft: box.borderLeft,
      padTop: box.padTop,
      padRight: box.padRight,
      padBottom: box.padBottom,
      padLeft: box.padLeft,
      style: box.style,
      // drawn level with the page where a vertical writing mode turns the
      // box, as the whole box is (`levelOf`)
      level: box,
    };
    const left = Math.round(piece.x + options.originX);
    const top = Math.round(piece.y + options.originY);
    const right = Math.round(piece.x + piece.width + options.originX);
    const bottom = Math.round(piece.y + piece.height + options.originY);
    const shadows = box.style.boxShadow;
    if (shadows?.some((s) => !s.inset)) {
      // the whole box's outer shadow, as far as it reaches past the
      // piece's sides, and above the first piece and below the last, but
      // at no break: a break slices the shadow with the box (CSS
      // Fragmentation 3, 5.4)
      let reach = 0;
      for (const s of shadows) {
        if (s.inset) continue;
        reach = Math.max(
          reach,
          Math.abs(s.x) + s.spread + s.blur,
          Math.abs(s.y) + s.spread + s.blur,
        );
      }
      reach = Math.ceil(reach);
      // by where the whole box's own edges are, which a `vertical-lr`
      // frame put back across has at the other end of each piece
      const above = piece.y <= piece.wholeY + 0.5;
      const below =
        piece.y + piece.height >= piece.wholeY + piece.wholeHeight - 0.5;
      ctx.save();
      ctx.beginPath();
      ctx.rect(
        left - reach,
        above ? top - reach : top,
        right - left + 2 * reach,
        bottom - top + (above ? reach : 0) + (below ? reach : 0),
      );
      ctx.clip();
      paintShadows(ctx, frame, options, false);
      ctx.restore();
    }
    // through a matrix that turns the box its own edges are half covered
    // pixels, which a clip along them would halve again: the cut is only
    // where a break is, and a box of one colour is filled a piece at a time
    const past = options.matrix && !squareOn(options.matrix) ? 1 : 0;
    if (past && !rules && oneColour(box)) {
      paintLayers(
        ctx,
        pieceFrame(box, piece),
        options,
        frameImages(ctx, frame, options),
      );
      continue;
    }
    ctx.save();
    ctx.beginPath();
    const over = past && piece.y <= piece.wholeY + 0.5 ? past : 0;
    const under =
      past && piece.y + piece.height >= piece.wholeY + piece.wholeHeight - 0.5
        ? past
        : 0;
    ctx.rect(
      left - past,
      top - over,
      right - left + 2 * past,
      bottom - top + over + under,
    );
    ctx.clip();
    paintLayers(ctx, frame, options, frameImages(ctx, frame, options));
    if (shadows) paintShadows(ctx, frame, options, true);
    // a cell's collapsed borders are its table's to draw, along the grid
    if (!box.bordersCollapsed) {
      const cut = pastLegend(ctx, piece, frame, place?.legend, options);
      paintBorders(ctx, frame, options);
      if (cut) ctx.restore();
    }
    // the rules in its gaps, as the whole box has them: the piece's part
    // of them, which leaves none at a break (CSS Gap Decorations 1, 3.6)
    if (rules) pieceGapRules(ctx, box, piece, rules, options);
    ctx.restore();
  }
}

/** A piece's part of the rules of a box columns broke, drawn where the
 *  whole box would stand for what it holds in that piece. */
function pieceGapRules(
  ctx: PaintContext,
  box: Box,
  piece: ColumnPiece,
  rules: { x: number; y: number; frame?: FlexFrame },
  options: PaintOptions,
): void {
  const dx = piece.x - rules.x;
  const dy = piece.wholeY + (piece.unclone ?? 0) - rules.y;
  paintGapRules(
    ctx,
    box,
    {
      ...options,
      originX: options.originX + dx,
      originY: options.originY + dy,
    },
    [piece.y - dy, piece.y + piece.height - dy],
    rules.frame,
  );
}

/** Clip a broken fieldset's border past its rendered legend, in the piece
 *  the legend is in (`clipPastLegend`). */
function pastLegend(
  ctx: PaintContext,
  piece: ColumnPiece,
  frame: Frame,
  legend: Box | undefined,
  options: PaintOptions,
): boolean {
  return (
    legend !== undefined &&
    legend.x + legend.width > piece.x &&
    legend.x < piece.x + piece.width &&
    legend.y + legend.height > piece.y &&
    legend.y < piece.y + piece.height &&
    clipPastLegend(ctx, frame, legend, options)
  );
}

/** A piece's frame: the piece, with every edge of its box. */
function pieceFrame(box: Box, piece: ColumnPiece): Frame {
  // a fieldset's first starts through the middle of its rendered legend, and
  // each has the fieldset's own border
  const place = legendsPlaced.any ? LEGEND_PLACE.get(box) : undefined;
  const shift =
    place && !place.flipped && piece === COLUMN_PIECES.get(box)?.[0]
      ? place.shift
      : 0;
  return {
    x: piece.x,
    y: piece.y + shift,
    width: piece.width,
    height: piece.height - shift,
    captionTop: 0,
    captionBottom: 0,
    borderTop: place && !place.flipped ? place.border : box.borderTop,
    borderRight: box.borderRight,
    borderBottom: box.borderBottom,
    borderLeft: box.borderLeft,
    padTop: box.padTop,
    padRight: box.padRight,
    padBottom: box.padBottom,
    padLeft: box.padLeft,
    style: box.style,
    level: box,
  };
}

/** A piece of a box that clones its edges at a break, painted as the box
 *  would be were it that piece alone. */
function paintClonedPiece(
  ctx: PaintContext,
  box: Box,
  piece: ColumnPiece,
  options: PaintOptions,
): void {
  const frame = pieceFrame(box, piece);
  const style = box.style;
  if (style.boxShadow) paintShadows(ctx, frame, options, false);
  paintLayers(ctx, frame, options, frameImages(ctx, frame, options));
  if (style.boxShadow) paintShadows(ctx, frame, options, true);
  const legend = legendsPlaced.any ? LEGEND_PLACE.get(box)?.legend : undefined;
  const cut = pastLegend(ctx, piece, frame, legend, options);
  paintBorders(ctx, frame, options);
  if (cut) ctx.restore();
}

/** A box's outline: a piece at a time where columns broke it and it clones
 *  its edges, each piece being a box of its own. */
function paintBoxOutline(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
): void {
  const pieces = columned.any ? COLUMN_PIECES.get(box) : undefined;
  if (pieces?.[0]?.cloned) {
    for (const piece of pieces)
      paintOutline(ctx, pieceFrame(box, piece), options);
  } else paintOutline(ctx, box, options);
}

/** The most pixels a `filter()`'s image is made of: past it, a tile the
 *  size of a page, it is not drawn. */
const MAX_FILTERED_PIXELS = 4096 * 4096;

/** The images a `filter()` made, by the image and what filtered it. */
const FILTERED_IMAGES = new WeakMap<object, Map<string, unknown>>();

/**
 * An image put through a `filter()`'s list (Filter Effects 1, 12): a new
 * image of its size, its pixels run through the list's steps — colour
 * matrices, blurs and drop shadows, in the order written, each shadow cast
 * from what came before it, offset, coloured and blurred, under it — and
 * cut to the image, which a filter's result is. Made once for an image and
 * a list, and kept. The image as it is where the list does nothing, and
 * null where its pixels cannot be had: an SVG, or an engine's image with
 * no straight RGBA of its own.
 */
function filteredImage<T extends { image: unknown }>(
  loaded: T,
  list: readonly FilterFunction[],
  style: ComputedStyle,
  /** The device size it is drawn at, which it is filtered at. */
  drawnWidth: number,
  drawnHeight: number,
): T | null {
  // an image's `filter()` names no `<filter>` that is drawn here
  if (list.some((f) => f.fn === 'url')) return loaded;
  const colour = colourFilter(list as FilterFunction[]);
  if (!colour) return loaded;
  const image = loaded.image as {
    width?: number;
    height?: number;
    data?: Uint8Array | Uint8ClampedArray;
    constructor: new (rgba: {
      width: number;
      height: number;
      data: Uint8ClampedArray;
    }) => unknown;
  } | null;
  const natW = image?.width ?? 0;
  const natH = image?.height ?? 0;
  if (!image || !image.data || image.data.length !== natW * natH * 4) {
    return null;
  }
  const width = Math.max(1, Math.round(drawnWidth));
  const height = Math.max(1, Math.round(drawnHeight));
  if (width * height > MAX_FILTERED_PIXELS) return null;
  const key = `${colour.key} ${colour.alpha} ${width}x${height} ${style.color}`;
  let made = FILTERED_IMAGES.get(image);
  if (!made) FILTERED_IMAGES.set(image, (made = new Map()));
  let out = made.get(key);
  if (out === undefined) {
    const data = resampled(image.data, natW, natH, width, height);
    const steps: FilterStep[] = colour.steps ?? [
      {
        kind: 'colour',
        matrices: colour.matrices,
        blur: colour.blur,
        css: colour.css,
      },
    ];
    for (const step of steps) {
      if (step.kind === 'colour') {
        if (step.matrices.length) applyMatrices(data, data, step.matrices);
        if (step.blur > 0) blurPixels(data, width, height, step.blur);
        continue;
      }
      if (step.kind === 'shadow') castShadow(data, width, height, step, style);
    }
    if (colour.alpha < 1) {
      for (let i = 3; i < data.length; i += 4) data[i] *= colour.alpha;
    }
    try {
      out = new image.constructor({ width, height, data });
    } catch {
      out = null;
    }
    made.set(key, out);
  }
  return out ? { ...loaded, image: out } : null;
}

/** A `drop-shadow()` under an image's pixels, in place: their alpha
 *  offset, in its colour and blurred, with the pixels over it, all cut to
 *  the image. */
function castShadow(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  shadow: Extract<FilterStep, { kind: 'shadow' }>,
  style: ComputedStyle,
): void {
  const rgba = rgbaOf(inkColor(shadow.color, style.color));
  if (!rgba) return;
  // in device pixels, as the image is
  const dx = Math.round(shadow.x);
  const dy = Math.round(shadow.y);
  const layer = new Uint8ClampedArray(data.length);
  const r = rgba[0] * 255;
  const g = rgba[1] * 255;
  const b = rgba[2] * 255;
  for (let y = 0; y < height; y += 1) {
    const sy = y - dy;
    if (sy < 0 || sy >= height) continue;
    for (let x = 0; x < width; x += 1) {
      const sx = x - dx;
      if (sx < 0 || sx >= width) continue;
      const a = data[(sy * width + sx) * 4 + 3];
      if (!a) continue;
      const i = (y * width + x) * 4;
      layer[i] = r;
      layer[i + 1] = g;
      layer[i + 2] = b;
      layer[i + 3] = a * rgba[3];
    }
  }
  if (shadow.blur > 0) blurPixels(layer, width, height, shadow.blur);
  // the pixels over their shadow, straight alpha
  for (let i = 0; i < data.length; i += 4) {
    const top = data[i + 3] / 255;
    const under = layer[i + 3] / 255;
    const out = top + under * (1 - top);
    if (!(out > 0)) continue;
    for (let c = 0; c < 3; c += 1) {
      data[i + c] =
        (data[i + c] * top + layer[i + c] * under * (1 - top)) / out;
    }
    data[i + 3] = out * 255;
  }
}

/**
 * Clip to the rows of a text's layout that are in the text's column
 * (`COLUMN_ROWS`), where the layout is drawn at `left` and `top`: the rest
 * of it is another column's, drawn there. Answers whether it clipped, and
 * the caller restores.
 */
function clipToRows(
  ctx: PaintContext,
  text: LineText,
  rows: { top: number; bottom: number },
  left: number,
  top: number,
): boolean {
  if (!ctx.save || !ctx.restore || !ctx.beginPath || !ctx.rect || !ctx.clip)
    return false;
  const y1 = Math.round(top + rows.top);
  const y2 = Math.round(top + rows.bottom);
  ctx.save();
  ctx.beginPath();
  ctx.rect(
    Math.floor(left) - ROW_REACH,
    y1,
    Math.ceil(text.layout.width) + 2 * ROW_REACH,
    y2 - y1,
  );
  ctx.clip();
  return true;
}

/** A text a `text-overflow` cut where it is drawn (`LineText.shown`),
 *  clipped across to what it keeps. */
function clipToShown(
  ctx: PaintContext,
  text: LineText,
  dx: number,
  top: number,
): boolean {
  if (!ctx.save || !ctx.restore || !ctx.beginPath || !ctx.rect || !ctx.clip)
    return false;
  const from = text.drawX + (text.layout.lines[text.layoutLine]?.x ?? 0);
  const left = from + text.shown![0];
  const right = from + text.shown![1];
  const height = text.layout.height;
  ctx.save();
  ctx.beginPath();
  // to the nearest pixel either side: a cluster's edge a hair off one
  // takes no column more or less
  const x1 = Math.round(left + dx);
  ctx.rect(
    x1,
    Math.floor(top) - height,
    Math.round(right + dx) - x1,
    3 * Math.ceil(height),
  );
  ctx.clip();
  return true;
}

/** How far to either side of its layout a column's text may draw. */
const ROW_REACH = 2048;

/**
 * How `paintLayers` draws a frame's image layers: each in the area its
 * `background-clip` names, from the box its `background-origin` names
 * (CSS Backgrounds 3, 3.7 and 3.8) — a block's, or an inline box's
 * fragment's, whose background is its images as much as its colour.
 */
function frameImages(
  ctx: PaintContext,
  frame: Frame,
  options: PaintOptions,
): (layer: ComputedStyle) => void {
  const paint = (layer: ComputedStyle): void => {
    const area = clipArea(frame, options, layer, true);
    if (!area) return;
    const at = originBox(frame, options, layer);
    // drawn level with the page in a frame that turns the box, its corners
    // cut where they are before the turn
    const level = levelOf(frame);
    if (level && ctx.transform && ctx.save && ctx.restore) {
      ctx.save();
      if (area.corners && ctx.beginPath && ctx.clip) {
        ctx.beginPath();
        roundedRect(ctx, area.x, area.y, area.w, area.h, area.corners);
        ctx.clip();
      }
      ctx.transform(...level.matrix, 0, 0);
      paintBackgroundImage(
        ctx,
        layer,
        level.span(area),
        levelRect(level, at),
        levelOptions(options, level),
      );
      ctx.restore();
      return;
    }
    paintBackgroundImage(ctx, layer, area, at, options, area.corners);
  };
  IMAGE_FRAMES.set(paint, frame);
  return paint;
}

/** The frame each painter `frameImages` made is for, which a background
 *  that blends makes again on its surface (`paintBlendedLayers`). */
const IMAGE_FRAMES = new WeakMap<(layer: ComputedStyle) => void, Frame>();

/** How far past its shape a shadow's blur shows: three standard deviations,
 *  the blur being two (CSS Backgrounds 3, 7.1.1). */
function shadowReach(blur: number): number {
  return blur > 0 ? Math.ceil(blur * 1.5) : 0;
}

/** How far past its border box a box's outer shadows fall on each side, at
 *  most: by their offset, spread and blur. Made once a list. */
interface Outsets {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const OUTSETS = new WeakMap<readonly BoxShadow[], Outsets>();

/** How far a box's outer shadows reach past its border box, each side. */
export function shadowOutsets(shadows: readonly BoxShadow[]): Outsets {
  let out = OUTSETS.get(shadows);
  if (out) return out;
  out = { left: 0, top: 0, right: 0, bottom: 0 };
  for (const s of shadows) {
    if (s.inset) continue;
    const reach = s.spread + shadowReach(s.blur);
    out.left = Math.max(out.left, reach - s.x);
    out.right = Math.max(out.right, reach + s.x);
    out.top = Math.max(out.top, reach - s.y);
    out.bottom = Math.max(out.bottom, reach + s.y);
  }
  OUTSETS.set(shadows, out);
  return out;
}

const SQUARE: Corners = { x: [0, 0, 0, 0], y: [0, 0, 0, 0] };

/** A rectangle with no area, where a ring has no inside. */
const NOWHERE: Rect = { x: 0, y: 0, width: 0, height: 0 };

/** Corners shrunk by `by` — an inner shadow's spread — or grown where it
 *  is negative; a square corner stays square. */
function grownCorners(c: Corners, by: number): Corners {
  if (c.shape) {
    const grow = (r: number, i: number) =>
      r > 0 ? Math.max(0, r + by * shapedBy(c, i, by > 0)) : 0;
    const by4 = [-by, -by, -by, -by];
    return {
      x: c.x.map(grow) as Corners['x'],
      y: c.y.map(grow) as Corners['y'],
      shape: c.shape,
      edge: movedEdge(c, by4, by4),
    };
  }
  const grow = (r: number) => (r > 0 ? Math.max(0, r + by) : 0);
  return {
    x: [grow(c.x[0]), grow(c.x[1]), grow(c.x[2]), grow(c.x[3])],
    y: [grow(c.y[0]), grow(c.y[1]), grow(c.y[2]), grow(c.y[3])],
  };
}

/**
 * One dimension of a corner's radius moved out by `by`, or in where it is
 * negative (CSS Backgrounds 3, 4.2, the outset-adjusted border radius): a
 * radius small beside the outset grows by less than it, and the less the
 * rounder the corner already is — `coverage` is how much of the box's side
 * its two corners take, 1 for an ellipse — so a small rounded corner on a
 * big outset stays nearly square and a circle stays a circle.
 */
function spreadRadius(radius: number, by: number, coverage: number): number {
  if (by <= 0) return radius + by;
  if (radius > by || coverage > 1) return radius + by;
  return radius + by * (1 - (1 - radius / by) ** 3 * (1 - coverage ** 3));
}

/**
 * A box's shadows (CSS Backgrounds 3, 7.1), the outer ones under its
 * background and the inset ones over it, back to front. A shadow with no
 * blur is a shape of one colour, and one that only spreads, the ring
 * Tailwind's `ring-*` draws a border with, is the band between two shapes.
 * A blurred one is the context's shadow of a shape drawn clear of the
 * window, so only the shadow lands: ntk bakes and caches the blur, and
 * CoreGraphics draws it. An outer shadow is not drawn under its box, which
 * the box's own opaque colour usually sees to; where it does not, a hard
 * one with square corners is drawn as the bands of it beside the box, and
 * any other is clipped out of the box, a clip the size of the window on
 * X11. An inset one is clipped to the padding box. The box is a block's,
 * or the one an inline box's fragment casts its shadows from
 * (`paintFragmentShadows`).
 */
function paintShadows(
  ctx: PaintContext,
  box: Frame,
  options: PaintOptions,
  inset: boolean,
  seen = false,
): void {
  const shadows = box.style.boxShadow!;
  if (!ctx.beginPath || !ctx.fill || !ctx.roundRect) return;
  // on a layer of their own, the render server's to draw
  if (!inset && options.shadowless?.has(box as Box)) return;
  const style = box.style;
  const left = box.x + options.originX;
  const top = frameY(box) + options.originY;
  const rect = snapped(left, top, box.width, frameHeight(box));
  // A box of no size has nothing an inset shadow falls inside, and still
  // casts an outer one, as far as it spreads: but an inline box, whose
  // shadows are its fragments' (`paintFragmentShadows`) and whose own
  // rectangle is no layout's, and a fragment of no size
  if (!(rect.width > 0 && rect.height > 0)) {
    const kind = (box as Partial<Box>).kind;
    if (inset || kind === undefined || kind === 'inline') return;
    if (!(rect.width >= 0 && rect.height >= 0)) return;
  }
  const corners = cornersOf(style, rect.width, rect.height) ?? SQUARE;
  const canShadow = 'shadowBlur' in ctx;
  if (!inset) {
    const bg = style.backgroundColor;
    const covered =
      !seen &&
      !!bg &&
      !isTransparent(bg) &&
      alphaOf(inkColor(bg, style.color)) === 1;
    for (let i = shadows.length - 1; i >= 0; i -= 1) {
      const s = shadows[i];
      if (s.inset || (s.blur > 0 && !canShadow)) continue;
      const shape = {
        x: rect.x + s.x - s.spread,
        y: rect.y + s.y - s.spread,
        width: rect.width + 2 * s.spread,
        height: rect.height + 2 * s.spread,
      };
      if (!(shape.width > 0 && shape.height > 0)) continue;
      const reach = shadowReach(s.blur);
      if (
        !clampRect(
          options,
          shape.x - reach,
          shape.y - reach,
          shape.width + 2 * reach,
          shape.height + 2 * reach,
        )
      ) {
        continue;
      }
      const around =
        spreadCorners(
          corners,
          rect.width,
          rect.height,
          s.spread,
          s.spread,
          s.spread,
          s.spread,
        ) ?? SQUARE;
      // Cut, as a background is (`clampArea`), to what the paint reaches
      // and as far again as the blur does, so the cut edges cast nothing
      // on it, and the box with it, which a ring is the band outside and
      // the shadow is clipped out of. A shadow down a box thousands of
      // pixels tall went to the server whole, and its outline, sent in
      // 16.16 fixed point, threw.
      const [cut, own] = clampPair(
        options,
        reach + CLAMP_PAD,
        { rect: shape, corners: around },
        { rect, corners },
      );
      if (!cut) continue;
      const { x, y, width, height } = cut.rect;
      const color = inkColor(s.color, style.color);
      if (!(s.blur > 0) && !s.x && !s.y && s.spread >= 0 && !covered) {
        // a ring about the box: the band between it and the spread
        ctx.fillStyle = color;
        fillRing(
          ctx,
          cut.rect,
          cut.corners,
          own ? own.rect : NOWHERE,
          own ? own.corners : SQUARE,
        );
        continue;
      }
      if (!(s.blur > 0) && covered) {
        // a hard shadow, under a box that hides what falls under it
        fillShadow(ctx, options, s, color, () => {
          roundedRect(ctx, x, y, width, height, cut.corners);
        });
        continue;
      }
      if (
        !(s.blur > 0) &&
        squareCorners(cut.corners) &&
        (!own || squareCorners(own.corners))
      ) {
        // A hard shadow with square corners, under a box that shows what
        // is behind it: the shape less the part of the box over it, which
        // needs no clip either. The line a link's `0 2px 0` draws under
        // each of its fragments is one, and clipped out of the box, each
        // was a mask the size of the window on X11.
        ctx.fillStyle = color;
        fillOutside(ctx, cut.rect, own ? overlapOf(cut.rect, own.rect) : null);
        continue;
      }
      const cast = () =>
        fillShadow(
          ctx,
          options,
          s,
          color,
          (mx, my) => {
            shadowShape(ctx, x + mx, y + my, width, height, cut.corners);
          },
          { x, y, width, height },
        );
      // what of the shadow falls under the box is not drawn
      if (!ctx.clip || !ctx.rect || !ctx.save) cast();
      else if (covered) {
        castAround(ctx, x, y, width, height, reach, own, cast);
      } else {
        castOutside(
          ctx,
          {
            x: x - reach - 1,
            y: y - reach - 1,
            width: width + 2 * reach + 2,
            height: height + 2 * reach + 2,
          },
          own,
          cast,
        );
      }
    }
    return;
  }
  // the padding box, which an inset shadow falls inside
  const pad = {
    x: rect.x + box.borderLeft,
    y: rect.y + box.borderTop,
    width: rect.width - box.borderLeft - box.borderRight,
    height: rect.height - box.borderTop - box.borderBottom,
  };
  if (!(pad.width > 0 && pad.height > 0)) return;
  if (!clampRect(options, pad.x, pad.y, pad.width, pad.height)) return;
  // cut as an outer shadow is, by as far as any of them reaches: what is
  // cast from beside a cut edge falls short of what the paint reaches
  let furthest = 0;
  for (const s of shadows) {
    if (s.inset) {
      furthest = Math.max(
        furthest,
        shadowReach(s.blur) + Math.abs(s.x) + Math.abs(s.y) + 1,
      );
    }
  }
  const inner = insetCorners(
    corners,
    box.borderTop,
    box.borderRight,
    box.borderBottom,
    box.borderLeft,
  );
  for (let i = shadows.length - 1; i >= 0; i -= 1) {
    const s = shadows[i];
    if (!s.inset || (s.blur > 0 && !canShadow)) continue;
    const color = inkColor(s.color, style.color);
    // The hole the shadow is cast around, moved and shrunk by the spread,
    // cut with the padding box: made from the cut one, it was a spread in
    // from the cut rather than from the box's edge, and a spread wider
    // than the margin left none.
    const [area, hole] = clampPair(
      options,
      furthest + CLAMP_PAD,
      { rect: pad, corners: inner },
      {
        rect: {
          x: pad.x + s.x + s.spread,
          y: pad.y + s.y + s.spread,
          width: Math.max(0, pad.width - 2 * s.spread),
          height: Math.max(0, pad.height - 2 * s.spread),
        },
        corners: grownCorners(inner, -s.spread),
      },
    );
    if (!area) continue;
    if (!(s.blur > 0) && !s.x && !s.y && s.spread >= 0) {
      // Tailwind's `ring-inset`: a band inside the padding edge
      ctx.fillStyle = color;
      fillRing(
        ctx,
        area.rect,
        area.corners,
        hole ? hole.rect : NOWHERE,
        hole ? hole.corners : SQUARE,
      );
      continue;
    }
    if (!ctx.clip || !ctx.save || !ctx.rect) continue;
    const { x, y, width, height } = area.rect;
    ctx.save();
    ctx.beginPath();
    roundedRect(ctx, x, y, width, height, area.corners);
    ctx.clip();
    // a frame around the hole, as wide as the blur and the offset reach
    const reach = shadowReach(s.blur) + Math.abs(s.x) + Math.abs(s.y) + 1;
    const frame = {
      x: x - reach,
      y: y - reach,
      width: width + 2 * reach,
      height: height + 2 * reach,
    };
    fillShadow(
      ctx,
      options,
      s,
      color,
      (mx, my) => {
        ctx.rect!(frame.x + mx, frame.y + my, frame.width, frame.height);
        if (hole) {
          const { rect: r } = hole;
          shadowShape(ctx, r.x + mx, r.y + my, r.width, r.height, hole.corners);
        }
      },
      frame,
      'evenodd',
    );
    ctx.restore();
  }
}

/**
 * Fill a shadow's shape: in its colour where it has no blur, and otherwise
 * as the context's shadow of the shape drawn clear of the window, where
 * `aside` moves it from `bounds`, so that only the shadow lands.
 */
/**
 * `cast`, an outer shadow, drawn in `bounds` less `own`, the box it is cast
 * from, which shows what falls under it (CSS Backgrounds 3, 7.1.1).
 *
 * Cut out of `bounds` with one clip, a rounded box makes the clip a mask
 * the size of `bounds` on macOS, and CoreGraphics draws all of a shadow
 * through it at four times what it costs through a rectangle: a card's
 * 200px glow at 2x took 16 ms where it takes 4.5, at every frame of the
 * hover that brings it in. So where the context's matrix only moves and
 * scales, the shadow is drawn in the bands of `bounds` around the box,
 * each clipped to a rectangle, and over the box itself clipped by its
 * outline as well, so the mask is the box's size. Each rectangle is of
 * whole pixels of the surface, rounded out from the box, since an edge a
 * fraction of a pixel in is a mask too.
 */
function castOutside(
  ctx: PaintContext,
  bounds: Rect,
  own: { rect: Rect; corners: Corners } | null,
  cast: () => void,
): void {
  const outline = (): void => {
    ctx.beginPath!();
    ctx.rect!(bounds.x, bounds.y, bounds.width, bounds.height);
    if (own) {
      const { rect: r } = own;
      roundedRect(ctx, r.x, r.y, r.width, r.height, own.corners, true, true);
    }
    ctx.clip!();
  };
  const m = ctx.getTransform?.();
  if (
    !own ||
    !m ||
    !ctx.setTransform ||
    m.b !== 0 ||
    m.c !== 0 ||
    !(m.a > 0 && m.d > 0)
  ) {
    ctx.save!();
    outline();
    cast();
    ctx.restore!();
    return;
  }
  const r = own.rect;
  const x0 = Math.floor(m.a * bounds.x + m.e);
  const y0 = Math.floor(m.d * bounds.y + m.f);
  const x1 = Math.ceil(m.a * (bounds.x + bounds.width) + m.e);
  const y1 = Math.ceil(m.d * (bounds.y + bounds.height) + m.f);
  const clampX = (v: number) => Math.min(x1, Math.max(x0, v));
  const clampY = (v: number) => Math.min(y1, Math.max(y0, v));
  const bx0 = clampX(Math.floor(m.a * r.x + m.e));
  const by0 = clampY(Math.floor(m.d * r.y + m.f));
  const bx1 = clampX(Math.ceil(m.a * (r.x + r.width) + m.e));
  const by1 = clampY(Math.ceil(m.d * (r.y + r.height) + m.f));
  // above, below, to the left, to the right, and over the box
  const parts: [number, number, number, number][] = [
    [x0, y0, x1, by0],
    [x0, by1, x1, y1],
    [x0, by0, bx0, by1],
    [bx1, by0, x1, by1],
    [bx0, by0, bx1, by1],
  ];
  for (let i = 0; i < parts.length; i += 1) {
    const [px0, py0, px1, py1] = parts[i];
    if (!(px1 > px0 && py1 > py0)) continue;
    ctx.save!();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.beginPath!();
    ctx.rect!(px0, py0, px1 - px0, py1 - py0);
    ctx.clip!();
    ctx.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
    if (i === 4) outline();
    cast();
    ctx.restore!();
  }
}

/**
 * `cast`, an outer shadow, drawn in the bands around `own`, the box it is
 * cast from, where the box hides what falls under it: what it hides is not
 * drawn and painted over. The box less its corners' radii, rounded in to
 * whole pixels of the surface, is left out, so nothing a pixel of its edge
 * or a corner lets through is; each band is clipped to a rectangle, which
 * is no mask. Drawn whole, a shadow under TodoMVC's app was its full area
 * again under the app at every paint, 43% of what its shadows drew.
 */
function castAround(
  ctx: PaintContext,
  x: number,
  y: number,
  width: number,
  height: number,
  reach: number,
  own: { rect: Rect; corners: Corners } | null,
  cast: () => void,
): void {
  const m = ctx.getTransform?.();
  if (
    !own ||
    !m ||
    !ctx.setTransform ||
    m.b !== 0 ||
    m.c !== 0 ||
    !(m.a > 0 && m.d > 0)
  ) {
    cast();
    return;
  }
  const bx = x - reach - 1;
  const by = y - reach - 1;
  const x0 = Math.floor(m.a * bx + m.e);
  const y0 = Math.floor(m.d * by + m.f);
  const x1 = Math.ceil(m.a * (bx + width + 2 * reach + 2) + m.e);
  const y1 = Math.ceil(m.d * (by + height + 2 * reach + 2) + m.f);
  const r = own.rect;
  const c = own.corners;
  const radius = Math.max(...c.x, ...c.y);
  const clampX = (v: number) => Math.min(x1, Math.max(x0, v));
  const clampY = (v: number) => Math.min(y1, Math.max(y0, v));
  const hx0 = clampX(Math.ceil(m.a * (r.x + radius) + m.e));
  const hy0 = clampY(Math.ceil(m.d * (r.y + radius) + m.f));
  const hx1 = clampX(Math.floor(m.a * (r.x + r.width - radius) + m.e));
  const hy1 = clampY(Math.floor(m.d * (r.y + r.height - radius) + m.f));
  if (!(hx1 > hx0 && hy1 > hy0)) {
    cast();
    return;
  }
  // above, below, to the left and to the right of what the box hides
  const parts: [number, number, number, number][] = [
    [x0, y0, x1, hy0],
    [x0, hy1, x1, y1],
    [x0, hy0, hx0, hy1],
    [hx1, hy0, x1, hy1],
  ];
  for (const [px0, py0, px1, py1] of parts) {
    if (!(px1 > px0 && py1 > py0)) continue;
    ctx.save!();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.beginPath!();
    ctx.rect!(px0, py0, px1 - px0, py1 - py0);
    ctx.clip!();
    ctx.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
    cast();
    ctx.restore!();
  }
}

function fillShadow(
  ctx: PaintContext,
  options: PaintOptions,
  s: BoxShadow,
  color: string,
  shape: (mx: number, my: number) => void,
  bounds: Rect | null = null,
  rule: 'nonzero' | 'evenodd' = 'nonzero',
): void {
  if (!(s.blur > 0) || !bounds) {
    ctx.fillStyle = color;
    ctx.beginPath!();
    shape(0, 0);
    ctx.fill!(rule);
    return;
  }
  const move = aside(
    options.matrix,
    bounds.x,
    bounds.y,
    bounds.x + bounds.width + shadowReach(s.blur),
    bounds.y + bounds.height,
    0,
    0,
    s.blur,
  );
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = move.blur;
  ctx.shadowOffsetX = move.offsetX;
  ctx.shadowOffsetY = move.offsetY;
  ctx.fillStyle = '#000000';
  ctx.beginPath!();
  shape(move.x, move.y);
  ctx.fill!(rule);
  ctx.restore();
}

/** Where `aside` moves a drawing, and the shadow that lands it back. */
interface Aside {
  /** The move, in the coordinates painted in. */
  x: number;
  y: number;
  /** The shadow's offset and blur, in the window's. */
  offsetX: number;
  offsetY: number;
  blur: number;
}

/**
 * How a drawing whose shadow alone is to land is drawn clear of the window:
 * moved left, in the window, until the right edge of what it covers — `x0`
 * to `x1` across, `y0` to `y1` down, in the coordinates painted in — is
 * past the window's left, and its shadow offset back by as much, with the
 * shadow's own offset (`sx`, `sy`) and `blur` on top.
 *
 * A context takes a shadow's offset and blur in the window's coordinates,
 * whatever matrix it draws through (HTML, "shadows"), where a transformed
 * box is rendered, shadows and all, in the coordinates its transform makes
 * (CSS Transforms 1, 3). So under `matrix` the move is made in the window
 * and taken back through it, the shadow's offset is carried out through
 * it, and its blur scaled as it scales a length — the square root of what
 * it does to an area. Moved in the box's own coordinates and offset back
 * by as much in the window's, a card drawn at 101% cast its glow a
 * hundredth of the way across the window short of itself.
 */
function aside(
  matrix: Matrix | undefined,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  sx: number,
  sy: number,
  blur: number,
): Aside {
  const back = matrix && invert(matrix);
  if (!matrix || !back) {
    const shift = Math.ceil(x1) + 1;
    return { x: -shift, y: 0, offsetX: shift + sx, offsetY: sy, blur };
  }
  const reach = mapRect(matrix, x0, y0, x1 - x0, y1 - y0);
  const shift = Math.ceil(reach.x + reach.width) + 1;
  const [a, b, c, d] = matrix;
  return {
    x: -shift * back[0],
    y: -shift * back[1],
    offsetX: shift + a * sx + c * sy,
    offsetY: b * sx + d * sy,
    blur: blur * Math.sqrt(Math.abs(a * d - b * c)),
  };
}

/**
 * A shadow's shape, spelled the way a 2d context recognises one: a `rect`,
 * or a `roundRect` with each corner's own radii, elliptical where the
 * corner is. react-x11's contexts draw the blurred shadow of such a shape —
 * and of a `rect` less such a shape, filled `evenodd` — from a tile they
 * keep, where one built of curves they blur afresh on every fill.
 */
function shadowShape(
  ctx: PaintContext,
  x: number,
  y: number,
  w: number,
  h: number,
  c: Corners,
): void {
  if (c.x.every((r) => r === 0) || c.y.every((r) => r === 0)) {
    ctx.rect!(x, y, w, h);
    return;
  }
  // a shaped corner is drawn as its curves, and its blur made afresh
  if (c.shape && canCurve(ctx)) {
    roundedRect(ctx, x, y, w, h, c, true);
    return;
  }
  // a circular corner as the number every context has always taken; only
  // an elliptical one as the point
  const corner = (i: number) =>
    c.x[i] === c.y[i] ? c.x[i] : { x: c.x[i], y: c.y[i] };
  ctx.roundRect!(x, y, w, h, [corner(0), corner(1), corner(2), corner(3)]);
}

/** Whether no corner is rounded: none has a radius both across and down. */
function squareCorners(c: Corners): boolean {
  for (let i = 0; i < 4; i += 1) if (c.x[i] > 0 && c.y[i] > 0) return false;
  return true;
}

/** Where two rectangles overlap: null where they do not. */
function overlapOf(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/**
 * A rectangle less a hole in it, in the colour already set: the bands
 * above, below and to either side of the hole, side by side in one path.
 * Not a rectangle and its hole filled even-odd, which is a ring's
 * (`fillRing`): where the hole shares an edge with the rectangle off the
 * pixel grid, as a shadow offset 1.5px shares the box's sides, ntk covers
 * the pixels along it once for each and draws them full, a hairline down
 * the side.
 */
function fillOutside(ctx: PaintContext, outer: Rect, hole: Rect | null): void {
  ctx.beginPath!();
  if (!hole) {
    ctx.rect!(outer.x, outer.y, outer.width, outer.height);
    ctx.fill!();
    return;
  }
  const right = outer.x + outer.width;
  const bottom = outer.y + outer.height;
  const holeRight = hole.x + hole.width;
  const holeBottom = hole.y + hole.height;
  if (hole.y > outer.y) {
    ctx.rect!(outer.x, outer.y, outer.width, hole.y - outer.y);
  }
  if (holeBottom < bottom) {
    ctx.rect!(outer.x, holeBottom, outer.width, bottom - holeBottom);
  }
  if (hole.x > outer.x) {
    ctx.rect!(outer.x, hole.y, hole.x - outer.x, hole.height);
  }
  if (holeRight < right) {
    ctx.rect!(holeRight, hole.y, right - holeRight, hole.height);
  }
  ctx.fill!();
}

/**
 * The band between two rounded rectangles, the inner inside the outer, in
 * the colour already set. Where a side has no band the two edges meet, and
 * they have to be drawn one way to cancel: two `roundRect`s under the
 * even-odd rule, or two paths of curves, the inside run backwards under
 * the non-zero rule — ntk leaves a hairline along a curve drawn twice the
 * same way, and an arc beside a curve never quite meets it.
 */
function fillRing(
  ctx: PaintContext,
  outer: Rect,
  outerCorners: Corners,
  inner: Rect,
  innerCorners: Corners,
): void {
  const curves =
    canCurve(ctx) &&
    (!circlesFit(outerCorners, outer.width, outer.height) ||
      !circlesFit(innerCorners, inner.width, inner.height));
  // An inside whose corners reach each other fills the outside's rectangle
  // less itself, cut to the outside: there, what is taken from it twice is
  // still taken from it, and out past the outer curve it is not drawn
  if (
    curves &&
    ctx.save &&
    ctx.restore &&
    ctx.clip &&
    ctx.rect &&
    cornersMeet(inner, innerCorners)
  ) {
    ctx.save();
    ctx.beginPath!();
    const { x, y, width, height } = outer;
    roundedRect(ctx, x, y, width, height, outerCorners, true);
    ctx.clip();
    ctx.beginPath!();
    ctx.rect(x, y, width, height);
    const at = inner;
    roundedRect(ctx, at.x, at.y, at.width, at.height, innerCorners, true, true);
    ctx.fill!('nonzero');
    ctx.restore();
    return;
  }
  ctx.beginPath!();
  roundedRect(
    ctx,
    outer.x,
    outer.y,
    outer.width,
    outer.height,
    outerCorners,
    curves,
  );
  if (inner.width > 0 && inner.height > 0) {
    roundedRect(
      ctx,
      inner.x,
      inner.y,
      inner.width,
      inner.height,
      innerCorners,
      curves,
      true,
    );
  }
  ctx.fill!(curves ? 'nonzero' : 'evenodd');
}

/** The children of a box a paint may reach, in document order: where the
 *  box keeps a viewport index, those whose ink meets the damage — which
 *  leaves its positioned children out, for `positionedPaint` to give. */
function paintedChildren(box: Box, options: PaintOptions): readonly Box[] {
  // a flex box's in the order it laid them out
  const ordered = PAINT_ORDER.get(box);
  if (ordered) return ordered;
  const damage = options.damage;
  if (!box.paintIndex || !damage) return box.children;
  return queryChildIndex(
    box.paintIndex,
    damage.y - options.originY,
    damage.y + damage.height - options.originY,
  );
}

/** Whether a child is a box of its parent's flow, painted in the flow's
 *  passes rather than whole in its place: its background with the flow's
 *  backgrounds, its lines with the flow's lines, and what it holds in the
 *  same passes at any depth (CSS 2.1 Appendix E, steps 4 to 7). That is an
 *  in-flow block, one that clips among them, and a table with its parts
 *  and captions. It is not an item of a flex box, which is painted whole
 *  (CSS Flexbox 5.4), nor the root element holding boxes below its flow,
 *  which it paints itself (`hoistNegative`). One that is a stacking context
 *  is painted with the positioned boxes, and is not asked (`layered`). */
function inFlow(parent: Box, child: Box, options: PaintOptions): boolean {
  if (parent.kind === 'flex') return false;
  switch (child.kind) {
    case 'block':
    case 'table':
    case 'table-row-group':
    case 'table-row':
    case 'table-cell':
    case 'table-caption':
      return !(options.negative && NEGATIVE.has(child));
    default:
      return false;
  }
}

/**
 * Whether a child is a block-level replaced box of its parent's flow, whose
 * background and borders are painted with the blocks' and whose content is
 * painted with the lines, over every block background (CSS 2.1 Appendix E,
 * steps 4 and 7). Painted whole at the lines' turn, an iframe's background
 * covered the block after it that a negative margin drew up over it, where
 * Chrome, Firefox and Safari draw that block over the background and under
 * the frame's document (WPT's CSS2 resizable-iframe-paint-order).
 */
function blockReplaced(
  parent: Box,
  child: Box,
  options: PaintOptions,
): boolean {
  return (
    child.kind === 'replaced' &&
    parent.kind !== 'flex' &&
    !child.isFloat &&
    !child.outOfFlow &&
    !onLine(parent, child) &&
    !(options.negative && NEGATIVE.has(child))
  );
}

/** How opaque a box is drawn: its own `opacity`, a filter's `opacity()`
 *  functions, and the opacity it takes from an inline box it broke in
 *  pieces (`FADED_BLOCKS`). */
function opacityOf(box: Box): number {
  const style = box.style;
  const own =
    style.filter === null
      ? style.opacity
      : style.opacity * (colourOf(style.filter)?.alpha ?? 1);
  const taken = FADED_BLOCKS.get(box);
  return taken === undefined ? own : own * taken;
}

/** What a filter's colour functions come to, kept by the list: asked at
 *  each paint of a box with one. */
const COLOUR_FILTERS = new WeakMap<
  readonly FilterFunction[],
  ColourFilter | null
>();

function colourOf(list: readonly FilterFunction[]): ColourFilter | null {
  let known = COLOUR_FILTERS.get(list);
  if (known === undefined) {
    known = colourFilter(list);
    COLOUR_FILTERS.set(list, known);
  }
  return known;
}

/** Whether a child is a flex box of its parent's flow, or a grid. Its
 *  background and borders go with the flow's backgrounds, in the
 *  document's order. Its items go with the flow's lines, under its clip
 *  where it clips, each painted whole as an inline block is (CSS 2.1
 *  Appendix E, CSS Flexbox 5.4). Painted whole in its place, its
 *  background covered a block after it that a negative margin drew up
 *  over it. One that is a stacking context is painted with the positioned
 *  boxes (`layered`). */
function flowFlex(parent: Box, child: Box, options: PaintOptions): boolean {
  if (child.kind !== 'flex' || parent.kind === 'flex') return false;
  // the root element holding boxes below its flow paints them itself
  return !(options.negative && NEGATIVE.has(child));
}

/** Whether a table's captions are outside what it clips: `overflow` clips
 *  the table box (the CSS 2.1 errata, 11.1.1), and paint containment the
 *  table wrapper box, its principal box, captions and all (CSS Containment
 *  2, 3.4). */
function captionsOutside(box: Box): boolean {
  return box.kind === 'table' && !contained(box, CONTAIN_PAINT);
}

/** Which of a box's children a pass over its flow takes: all of them, or,
 *  of a table that clips, either its captions alone, which are outside the
 *  table box and its clip (the CSS 2.1 errata, 11.1.1), or all but them. */
type Part = 0 | 1 | 2;
const ALL_PARTS: Part = 0;
const CAPTIONS: Part = 1;
const GRID: Part = 2;

/** What a pass over a flow leaves to a later pass: the floats it met to the
 *  floats' pass, the outlines to the outlines'. Each is kept with the boxes
 *  between it and the flow's own box that clip what they hold, outermost
 *  first, and is painted in its turn under their clips (`paintLater`). */
interface Later {
  boxes: Box[];
  clips: (readonly Box[])[];
}

/** The first pass's state: the floats it leaves to theirs, and the boxes
 *  that clip it has walked into, with their clips, which are pushed only
 *  once something under them draws (`pushEntered`). A box of text and
 *  images draws nothing in this pass, and on X11 a rounded clip is a mask
 *  the size of the window, made again at every restore: pushed whether or
 *  not anything drew, a page of rounded cards painted an eighth slower. */
interface BackgroundPass {
  floats: Later;
  entered: { box: Box; clip: ClipEdge }[];
  /** How many of `entered` are pushed, the outermost first. */
  pushed: number;
  /** The tables met whose header or footer group columns repeat
   *  (`REPEATED`), painted again after the flow. */
  repeats?: Box[];
}

/**
 * The flow a box holds, in CSS 2.1 Appendix E's order: the backgrounds and
 * borders of its in-flow blocks and tables, then its floats, then the lines
 * of them all, then their outlines. The positioned boxes in it are left to
 * the stacking context that paints them (`stackLayers`). Painted a block
 * at a time instead, a float was covered by the background of every block
 * after it, so the shaded paragraph beside a floated image hid the image,
 * and a block's text was covered by the next one's background where a
 * negative margin overlapped them.
 *
 * A box that clips is in the flow too, unless it is a stacking context. Its
 * own background goes with the flow's, and what it holds goes in each pass
 * under its clip (`flowClip`). A table is the same: its backgrounds, its
 * parts' and its cells' with the blocks', then its collapsed borders over
 * them, its cells' floats with the floats and their lines with the lines.
 * Chrome, Firefox and Safari paint both so. Painted whole at the lines'
 * turn, a box that clips, or a table, covered a block after it that a
 * negative margin drew up over it, and the hit test found that block.
 */
function paintFlow(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  part: Part,
): void {
  const floats: Later = { boxes: [], clips: [] };
  const pass: BackgroundPass = { floats, entered: [], pushed: 0 };
  paintFlowBackgrounds(ctx, box, options, NO_CLIPS, part, pass);
  if (
    box.collapsed &&
    part !== CAPTIONS &&
    box.style.visibility === 'visible'
  ) {
    paintCollapsedBorders(ctx, box, options);
  }
  if (box.kind === 'table-row' || box.kind === 'table-cell') {
    paintPartBorders(ctx, box, options);
  }
  paintLater(ctx, floats, options, true);
  // a hidden box's text is drawn in no ink, so that a visible element's in
  // it is drawn (`runFor`)
  if (box.lines && !(mathml.any && MATH_GLYPH_DRAWN.has(box))) {
    paintLines(ctx, box, options);
  }
  if (mathml.any) paintMathMarks(ctx, box, options);
  const outlines: Later = { boxes: [], clips: [] };
  paintFlowLines(ctx, box, options, NO_CLIPS, part, outlines);
  // the outlines of the blocks in the flow over all of its lines, and under
  // its positioned boxes, as browsers draw them (CSS 2.1 Appendix E, step
  // 10 left the choice open): drawn after each block's own lines, an
  // outline went under an inline-block the next block held
  paintLater(ctx, outlines, options, false);
  // a table's header and footer groups again, at each break columns put
  // inside it (CSS Tables 3, 9.4; `REPEATED`)
  for (const table of pass.repeats ?? []) {
    for (const { group, dx, dy } of REPEATED.get(table) ?? []) {
      paintBox(ctx, group, {
        ...options,
        originX: options.originX + dx,
        originY: options.originY + dy,
      });
    }
  }
}

/** The nearest line-clamp container around a float, which cuts it
 *  (`CLAMP_CUT`), or null. */
function clampCutAround(float: Box): Box | null {
  for (let at = float.parent; at; at = at.parent) {
    if (at.style.lineClamp !== null) return CLAMP_CUT.has(at) ? at : null;
  }
  return null;
}

/** Whether a pass takes a child (`Part`). */
function takes(part: Part, child: Box): boolean {
  return (
    part === ALL_PARTS ||
    (child.kind === 'table-caption') === (part === CAPTIONS)
  );
}

/**
 * The first pass over a box's flow: the backgrounds and borders of its
 * blocks and tables, in document order and at any depth. A table's
 * collapsed borders follow its cells' backgrounds and the blocks in them.
 * The floats met on the way are kept for their own pass. A child that is no
 * box of the flow is left for the last pass, where it is painted whole
 * among the lines: its text is text, over every block background, and it
 * stands beside the floats rather than under them.
 */
function paintFlowBackgrounds(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  clips: readonly Box[],
  part: Part,
  pass: BackgroundPass,
): void {
  for (const child of paintedChildren(box, options)) {
    if (child.kind === 'text' || child.kind === 'break') continue;
    if (!takes(part, child)) continue;
    if (layered(box, child) || onLine(box, child)) continue;
    if (CLAMPED.has(child)) continue;
    // a frame is painted whole in the last pass (`layered`)
    if (framed.any && FRAME_ROOTS.has(child)) continue;
    if (child.isFloat) {
      pass.floats.boxes.push(child);
      // a line-clamp container cuts its floats at its content box's foot
      // (CSS Overflow 4, 5.3.1; WPT's line-clamp-with-floats-005)
      const cut = clampCutAround(child);
      pass.floats.clips.push(cut ? [...clips, cut] : clips);
      continue;
    }
    if (flowFlex(box, child, options)) {
      if (child.style.visibility === 'visible' && intersects(child, options)) {
        if (pass.pushed < pass.entered.length && drawsOwn(child)) {
          pushEntered(ctx, options, pass);
        }
        paintOwnBackground(ctx, child, options);
      }
      continue;
    }
    if (blockReplaced(box, child, options)) {
      if (child.style.visibility === 'visible' && intersects(child, options)) {
        if (pass.pushed < pass.entered.length && drawsOwn(child)) {
          pushEntered(ctx, options, pass);
        }
        paintOwnBackground(ctx, child, options);
      }
      continue;
    }
    if (!inFlow(box, child, options) || !intersects(child, options)) continue;
    if (child.kind === 'table-cell' && COLLAPSED_CELLS.has(child)) continue;
    if (columned.any && child.kind === 'table' && REPEATED.has(child)) {
      (pass.repeats ??= []).push(child);
    }
    const visible = child.style.visibility === 'visible';
    if (visible) {
      if (pass.pushed < pass.entered.length && drawsOwn(child)) {
        pushEntered(ctx, options, pass);
      }
      paintOwnBackground(ctx, child, options);
    }
    // what it holds, under its clip where it clips, in a function of its
    // own: each name more in this one is stack a level of nesting takes
    if (clipsOverflow(child)) {
      paintClippedBackgrounds(ctx, child, options, clips, pass);
      continue;
    }
    paintFlowBackgrounds(ctx, child, options, clips, ALL_PARTS, pass);
    if (child.collapsed && visible) {
      pushEntered(ctx, options, pass);
      paintCollapsedBorders(ctx, child, options);
    }
  }
}

/** The first pass through a box of the flow that clips: a table's
 *  captions, which are outside its clip, and then what it holds under its
 *  clip, a table's collapsed borders among it. */
function paintClippedBackgrounds(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  clips: readonly Box[],
  pass: BackgroundPass,
): void {
  const table = captionsOutside(box);
  if (table) paintFlowBackgrounds(ctx, box, options, clips, CAPTIONS, pass);
  const clip = flowClip(box, options);
  if (!clip) return;
  const entered = pass.entered;
  entered.push({ box, clip });
  const inner = [...clips, box];
  paintFlowBackgrounds(
    ctx,
    box,
    options,
    inner,
    table ? GRID : ALL_PARTS,
    pass,
  );
  if (box.collapsed && box.style.visibility === 'visible') {
    pushEntered(ctx, options, pass);
    paintCollapsedBorders(ctx, box, options);
  }
  if (pass.pushed === entered.length) {
    popFlowClip(ctx, options, false);
    pass.pushed -= 1;
  }
  entered.pop();
}

/** Push the clips of the boxes the first pass has walked into that are not
 *  pushed yet, before something under them draws (`BackgroundPass`). */
function pushEntered(
  ctx: PaintContext,
  options: PaintOptions,
  pass: BackgroundPass,
): void {
  for (; pass.pushed < pass.entered.length; pass.pushed += 1) {
    const { box, clip } = pass.entered[pass.pushed];
    pushFlowClip(ctx, box, clip, options, false);
  }
}

/** Whether a box draws anything of its own in the first pass, as far as its
 *  style says (`paintOwnBackground`): a background, a border or a shadow,
 *  and a table its parts' backgrounds. */
export function drawsOwn(box: Box): boolean {
  const style = box.style;
  return (
    !isTransparent(style.backgroundColor) ||
    style.backgroundImage !== null ||
    style.backgroundImages !== null ||
    style.backgroundGradient !== null ||
    style.boxShadow !== null ||
    style.borderImage.source !== null ||
    box.borderTop > 0 ||
    box.borderRight > 0 ||
    box.borderBottom > 0 ||
    box.borderLeft > 0 ||
    box.kind === 'table'
  );
}

/** The last pass over a box's flow: the markers and lines of its blocks and
 *  tables, and the children painted whole, in document order and at any
 *  depth, over the floats. The outlines met on the way are kept for their
 *  own pass. */
function paintFlowLines(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  clips: readonly Box[],
  part: Part,
  outlines: Later,
): void {
  for (const child of paintedChildren(box, options)) {
    if (child.kind === 'text' || child.kind === 'break') continue;
    if (!takes(part, child)) continue;
    if (layered(box, child) || onLine(box, child) || child.isFloat) continue;
    if (CLAMPED.has(child)) continue;
    if (framed.any && FRAME_ROOTS.has(child)) {
      // through its turn, as a layer is painted (`paintPositioned`)
      if (turns(child)) paintTransformed(ctx, child, options);
      else paintBox(ctx, child, options);
      continue;
    }
    if (flowFlex(box, child, options)) {
      if (!intersects(child, options)) continue;
      paintFlexItems(ctx, child, options);
      if (child.style.outlineStyle !== 'none') {
        outlines.boxes.push(child);
        outlines.clips.push(clips);
      }
      continue;
    }
    if (!inFlow(box, child, options)) {
      paintBox(
        ctx,
        child,
        blockReplaced(box, child, options)
          ? { ...options, ownPainted: child }
          : options,
      );
      continue;
    }
    if (!intersects(child, options)) continue;
    if (child.kind === 'table-cell' && COLLAPSED_CELLS.has(child)) continue;
    // What it holds, under its clip where it clips. The work of the clip is
    // in a function of its own, and so are a flex box's items: each name
    // more in this one is stack a level of nesting takes, and a deep
    // document ran out of it.
    const inner = clipsOverflow(child)
      ? enterFlowClip(ctx, child, options, clips, outlines)
      : clips;
    if (inner) {
      // its marker, an outside one under its clip with the rest, as all
      // three browsers cut it
      if (child.marker && child.style.visibility === 'visible') {
        const was = painting;
        painting = child;
        try {
          paintMarker(
            ctx,
            child.marker,
            options,
            child.style.colorScheme,
            child.style.color,
          );
        } finally {
          painting = was;
        }
      }
      if (child.lines && !(mathml.any && MATH_GLYPH_DRAWN.has(child))) {
        paintLines(ctx, child, options);
      }
      if (mathml.any) paintMathMarks(ctx, child, options);
      paintFlowLines(
        ctx,
        child,
        options,
        inner,
        inner !== clips && captionsOutside(child) ? GRID : ALL_PARTS,
        outlines,
      );
      if (inner !== clips) popFlowClip(ctx, options, true);
    }
    // its own outside its clip, over the lines after it
    if (child.style.outlineStyle !== 'none') {
      outlines.boxes.push(child);
      outlines.clips.push(clips);
    }
  }
}

/**
 * What a MathML box draws besides its text, after it (MathML Core, 3.1.4):
 * a fraction's bar and a radical's overbar as rectangles, and a radical's
 * sign or an operator stretched or set large as its glyphs' outlines, by
 * id, in the box's colour, where the box is visible.
 */
function paintMathMarks(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
): void {
  const marks = MATH_MARKS.get(box);
  if (!marks || box.style.visibility !== 'visible') return;
  const ox = box.x + options.originX;
  const oy = box.y + options.originY;
  ctx.fillStyle = box.style.color;
  for (const mark of marks) {
    if (mark.kind === 'rect') {
      ctx.fillRect(ox + mark.x, oy + mark.y, mark.width, mark.height);
      continue;
    }
    if (!ctx.beginPath || !ctx.moveTo || !ctx.lineTo || !ctx.fill) continue;
    ctx.beginPath();
    for (const glyph of mark.glyphs) {
      const gx = ox + mark.x + glyph.x;
      const gy = oy + mark.y + glyph.y;
      for (const poly of mark.face.outline(glyph.id, mark.size)) {
        if (poly.length < 6) continue;
        ctx.moveTo(gx + poly[0], gy + poly[1]);
        for (let i = 2; i < poly.length; i += 2) {
          ctx.lineTo(gx + poly[i], gy + poly[i + 1]);
        }
        ctx.closePath?.();
      }
    }
    ctx.fill('nonzero');
  }
}

/** A flex box's items, each whole, in `order` — one `float` makes no float
 *  of — under its clip where it clips (`flowFlex`). */
function paintFlexItems(ctx: PaintContext, box: Box, options: PaintOptions) {
  const clip = clipsOverflow(box) ? flowClip(box, options) : undefined;
  if (clip === null) return;
  if (clip) pushFlowClip(ctx, box, clip, options, true);
  for (const item of paintedChildren(box, options)) {
    if (item.kind === 'text' || item.kind === 'break') continue;
    if (layered(box, item) || CLAMPED.has(item)) continue;
    paintBox(ctx, item, options);
  }
  if (clip) popFlowClip(ctx, options, true);
}

/** The last pass into a box of the flow that clips: a table's captions,
 *  which are outside its clip, and then its clip pushed. The clips what it
 *  holds is under, its own last, or null where its clip shows nothing. */
function enterFlowClip(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  clips: readonly Box[],
  outlines: Later,
): readonly Box[] | null {
  if (captionsOutside(box)) {
    paintFlowLines(ctx, box, options, clips, CAPTIONS, outlines);
  }
  const clip = flowClip(box, options);
  if (!clip) return null;
  pushFlowClip(ctx, box, clip, options, true);
  return [...clips, box];
}

/** The edge a box of the flow clips what it holds at (`clipEdge`). Null
 *  where it has no area and nothing under it shows: there is no positioned
 *  box in it, which may be outside the clip. */
function flowClip(box: Box, options: PaintOptions): ClipEdge | null {
  // a line-clamp container cuts its floats at its clamp point, its content
  // box's foot, and nowhere else: one wider than it shows past its side,
  // and one moved up past its top above it (WPT's line-clamp-with-floats-
  // 005, line-clamp-auto-016)
  if (
    CLAMP_CUT.has(box) &&
    box.style.overflowX === 'visible' &&
    box.style.overflowY === 'visible'
  ) {
    const foot = Math.round(box.contentY + box.contentHeight + options.originY);
    return {
      rect: { x: -1e6, y: foot - 2e6, w: 2e6, h: 2e6 },
      radii: null,
      shape: null,
    };
  }
  const clip = clipEdge(box, options);
  // a box the columns cut that clips only across clips what it holds in
  // every column it runs on into, a strip its pieces' width in each
  // (`cutClipColumns`)
  if (
    columned.any &&
    box.style.overflowY === 'visible' &&
    !clip.radii &&
    !clip.shape
  ) {
    const lefts = cutClipColumns(box);
    const first = COLUMN_PIECES.get(box)?.[0];
    if (lefts && first) {
      const { x, y, h } = clip.rect;
      const w = Math.min(
        clip.rect.w,
        first.width - box.borderLeft - box.borderRight,
      );
      const polys = lefts.map((left) => {
        const l = x + (left - first.x);
        return [l, y, l + w, y, l + w, y + h, l, y + h];
      });
      const right = x + (lefts[lefts.length - 1] - first.x) + w;
      return {
        rect: { x, y, w: Math.max(clip.rect.w, right - x), h },
        radii: null,
        shape: { polys, rule: 'nonzero' },
      };
    }
  }
  const { w, h } = clip.rect;
  return (w <= 0 || h <= 0) && !holdsAbsolute(box) ? null : clip;
}

/** Push a box's clip (`flowClip`). With `levels`, also push a level for
 *  `paintPositioned`: a pass that paints boxes whole may reach a positioned
 *  box whose containing block is outside the clip, inside an inline-block
 *  that is a stacking context, and that box is put off until the clip
 *  ends, as `paintContent` puts it off. On a context that cannot clip,
 *  nothing is pushed, and `popFlowClip` pops nothing. */
function pushFlowClip(
  ctx: PaintContext,
  box: Box,
  clip: ClipEdge,
  options: PaintOptions,
  levels: boolean,
): void {
  if (!pushEdgeClip(ctx, squaredFor(clip, box, options))) return;
  if (levels) (options.clips ??= []).push({ box, deferred: [] });
}

/** End a clip `pushFlowClip` pushed, and paint what its level put off. */
function popFlowClip(
  ctx: PaintContext,
  options: PaintOptions,
  levels: boolean,
): void {
  if (!canClip(ctx)) return;
  ctx.restore();
  if (!levels) return;
  const level = options.clips!.pop()!;
  for (const child of level.deferred) paintPositioned(ctx, child, options);
}

/** The floats or the outlines a pass over a flow left (`Later`), each
 *  under the clips of the boxes it was found in. */
function paintLater(
  ctx: PaintContext,
  later: Later,
  options: PaintOptions,
  floats: boolean,
): void {
  for (let i = 0; i < later.boxes.length; i += 1) {
    const box = later.boxes[i];
    let pushed = 0;
    let shown = true;
    for (const clipper of later.clips[i]) {
      const clip = flowClip(clipper, options);
      if (!clip) {
        shown = false;
        break;
      }
      pushFlowClip(ctx, clipper, clip, options, floats);
      pushed += 1;
    }
    if (shown) {
      if (floats) paintBox(ctx, box, options);
      else paintBoxOutline(ctx, box, options);
    }
    for (let j = 0; j < pushed; j += 1) popFlowClip(ctx, options, floats);
  }
}

/** Where a box that clips its overflow clips it: on the pixels its own
 *  background covers, inside its borders. Rounded out to whole pixels
 *  instead, a box at a fractional position showed a row of what it clips
 *  beyond its background's edge. */
function overflowClip(
  box: Box,
  options: ClipSpace,
): { x: number; y: number; w: number; h: number } {
  const left = box.x + options.originX;
  const top = frameY(box) + options.originY;
  const x = Math.round(left);
  const y = Math.round(top);
  return {
    x: x + box.borderLeft,
    y: y + box.borderTop,
    w: Math.round(left + box.width) - x - box.borderLeft - box.borderRight,
    h:
      Math.round(top + frameHeight(box)) - y - box.borderTop - box.borderBottom,
  };
}

/** Where a box that clips cuts what it holds (`clipEdge`). */
interface ClipEdge {
  rect: { x: number; y: number; w: number; h: number };
  radii: Corners | null;
  /** The shape a `border-shape` cuts it to as well, inside the
   *  rectangle; null for none. */
  shape: ShapeOutline | null;
  /** The clip of each piece of a box the columns broke, which the rectangle
   *  is around (`brokenClipEdge`). */
  pieces?: Pick<ClipEdge, 'rect' | 'radii'>[];
}

/** How far past the ink a box's bounds say a glyph may still fall: its
 *  side bearings, which no layout measures. */
const INK_SLOP = 2;

/**
 * `edge` as its rectangle, where what `box` draws of the damage stays clear
 * of its corners, the only pixels a rounded clip and its rectangle differ
 * on. A rounded clip is a mask on macOS, made again as the clip is pushed:
 * a mail page's positioned boxes each pushed the 3,000,000 pixels of the
 * pane around them, 375 of them a paint, and text drew at seventy times its
 * cost through them.
 */
function squaredFor(edge: ClipEdge, box: Box, options: PaintOptions): ClipEdge {
  const c = edge.radii;
  if (!c || edge.shape) return edge;
  const left = box.boundsX + options.originX - INK_SLOP;
  const top = box.boundsY + options.originY - INK_SLOP;
  const damage = options.damage;
  const x1 = Math.max(left, damage?.x ?? -Infinity);
  const y1 = Math.max(top, damage?.y ?? -Infinity);
  const x2 = Math.min(
    left + box.boundsWidth + 2 * INK_SLOP,
    damage ? damage.x + damage.width : Infinity,
  );
  const y2 = Math.min(
    top + box.boundsHeight + 2 * INK_SLOP,
    damage ? damage.y + damage.height : Infinity,
  );
  const { x, y, w, h } = edge.rect;
  const right = x + w;
  const bottom = y + h;
  const reaches = (
    cx1: number,
    cy1: number,
    cx2: number,
    cy2: number,
  ): boolean =>
    cx2 > cx1 && cy2 > cy1 && x1 < cx2 && cx1 < x2 && y1 < cy2 && cy1 < y2;
  return reaches(x, y, x + c.x[0], y + c.y[0]) ||
    reaches(right - c.x[1], y, right, y + c.y[1]) ||
    reaches(right - c.x[2], bottom - c.y[2], right, bottom) ||
    reaches(x, bottom - c.y[3], x + c.x[3], bottom)
    ? edge
    : { rect: edge.rect, radii: null, shape: null };
}

/** Push a box's clip (`clipEdge`): its rectangle, rounded where it is,
 *  and its border's shape inside it, where it has one and the context
 *  traces one. False where the context cannot clip, and nothing was
 *  pushed. */
function pushEdgeClip(ctx: PaintContext, edge: ClipEdge): boolean {
  if (edge.pieces) {
    if (!canClip(ctx)) return false;
    ctx.save();
    ctx.beginPath!();
    for (const { rect, radii } of edge.pieces) {
      const { x, y, w, h } = rect;
      if (radii && ctx.roundRect) roundedRect(ctx, x, y, w, h, radii);
      else ctx.rect!(x, y, w, h);
    }
    ctx.clip!();
    return true;
  }
  if (!pushClip(ctx, edge.rect, edge.radii)) return false;
  const shape = edge.shape;
  if (shape && ctx.moveTo && ctx.lineTo) {
    ctx.beginPath!();
    traceOutline(ctx, shape.polys);
    ctx.clip!(shape.rule);
  }
  return true;
}

/**
 * The edge a box that clips cuts what it holds at: its padding box where it
 * scrolls, and for `overflow: clip` and paint containment its overflow clip
 * edge — the box `overflow-clip-margin` names moved out by its length, or
 * in where that is negative (CSS Overflow 4, 3.2). Its corners are the
 * padding box's moved out as a spread moves them, which is what browsers
 * draw where the text measures from the border edge. Along an axis it lets
 * overflow show, nothing is cut.
 */
function clipEdge(box: Box, options: ClipSpace): ClipEdge {
  if (columned.any && !box.style.borderShape && clipsBothWays(box)) {
    const pieces = COLUMN_PIECES.get(box);
    if (pieces && pieces.length > 1) {
      return brokenClipEdge(box, pieces, options);
    }
  }
  const edge = rectClipEdge(box, options);
  // and a border drawn as a shape cuts it to the inner shape, as its
  // radii would have (CSS Borders 4, 7.5.3) — a single shape's own
  if (box.style.borderShape && edge.rect.w > 0 && edge.rect.h > 0) {
    const style = box.style;
    if (
      (style.overflowClipMargin !== 0 ||
        style.overflowClipBox !== 'padding-box') &&
      (style.overflowX === 'clip' ||
        style.overflowY === 'clip' ||
        contained(box, CONTAIN_PAINT)) &&
      !scrolls(style)
    ) {
      // Where `overflow-clip-margin` moves the edge, the shape is laid
      // down again in the box it moves it to, its inner one where there are
      // two, as WPT's border-shape-overflow-clip-margin-hit-test has it: a
      // circle on a padding box 20px out is 20px wider, where the stroke's
      // inner edge would keep it where it was
      const shaped = style.borderShape!;
      const part = shaped.inner ?? shaped.outer;
      const { x, y, w, h } = edge.rect;
      const shape = shapePolygons(part.shape, w, h);
      for (const p of shape.polys) {
        for (let i = 0; i < p.length; i += 2) {
          p[i] += x;
          p[i + 1] += y;
        }
      }
      edge.shape = shape;
    } else {
      const sb = shapedBorder(box, options);
      // a single shape's inside is in from its stroke's inner edge
      edge.shape =
        sb.inner ??
        (sb.stroke > 0 ? insetOutline(sb.outer, sb.stroke / 2) : sb.outer);
    }
  }
  return edge;
}

/** Whether a box cuts what it holds across and down the page alike. */
function clipsBothWays(box: Box): boolean {
  const { overflowX, overflowY } = box.style;
  return (
    (overflowX !== 'visible' && overflowY !== 'visible') ||
    contained(box, CONTAIN_PAINT)
  );
}

/**
 * The clip of a box the columns broke, a piece at a time: each piece cuts
 * what is in its column at its own edges, with the corners of the box where
 * it has them, and none at a break (CSS Fragmentation 3, 5.4). Cut at the
 * rectangle around them all, what a box positioned in it draws above its
 * start showed in the first column, and what it draws below its end in the
 * last (WPT's css-break/clipping-001), and its corners were that
 * rectangle's (css-break/rounded-clipped-border).
 */
function brokenClipEdge(
  box: Box,
  pieces: readonly ColumnPiece[],
  options: ClipSpace,
): ClipEdge {
  const { x, y, width, height } = box;
  const out: NonNullable<ClipEdge['pieces']> = [];
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const piece of pieces) {
    // the whole box it is cut from, for its edges and its corners
    box.x = piece.x;
    box.y = piece.wholeY;
    box.width = piece.width;
    box.height = piece.wholeHeight;
    const { rect, radii } = rectClipEdge(box, options);
    const end = piece.y + piece.height;
    // which end of the box is in it, and not whether it is the first or the
    // last: a `vertical-lr` flow's pieces run the other way
    const starts = Math.abs(piece.y - piece.wholeY) < 0.01;
    const ends = Math.abs(end - piece.wholeY - piece.wholeHeight) < 0.01;
    const top = starts ? rect.y : Math.round(piece.y + options.originY);
    const bottom = ends ? rect.y + rect.h : Math.round(end + options.originY);
    const cut = (r: Corners['x']): Corners['x'] => [
      starts ? r[0] : 0,
      starts ? r[1] : 0,
      ends ? r[2] : 0,
      ends ? r[3] : 0,
    ];
    out.push({
      rect: {
        x: rect.x,
        y: top,
        w: Math.max(0, rect.w),
        h: Math.max(0, bottom - top),
      },
      radii:
        radii && (starts || ends)
          ? { ...radii, x: cut(radii.x), y: cut(radii.y) }
          : null,
    });
    x1 = Math.min(x1, rect.x);
    y1 = Math.min(y1, top);
    x2 = Math.max(x2, rect.x + rect.w);
    y2 = Math.max(y2, bottom);
  }
  box.x = x;
  box.y = y;
  box.width = width;
  box.height = height;
  return {
    rect: { x: x1, y: y1, w: x2 - x1, h: y2 - y1 },
    radii: null,
    shape: null,
    pieces: out,
  };
}

/**
 * Whether a point of the document is inside the edge a box that clips its
 * overflow cuts what it holds at (`clipEdge`): its padding box, or the box
 * `overflow-clip-margin` names moved out by its length, in the curve of its
 * corners, and the shape of a border drawn as one inside it. What a hit test
 * asks of what the box holds (`deepestAt`): the margin shows it past the
 * box's own rectangle, and the pointer finds it there.
 */
export function inOverflowClip(box: Box, x: number, y: number): boolean {
  const edge = clipEdge(box, DOCUMENT);
  if (edge.pieces) {
    return edge.pieces.some(
      ({ rect: r }) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h,
    );
  }
  const { rect, radii, shape } = edge;
  if (
    x < rect.x ||
    x >= rect.x + rect.w ||
    y < rect.y ||
    y >= rect.y + rect.h
  ) {
    return false;
  }
  // corners of another shape are left square, as they were
  if (radii && !radii.shape && !inCorners(rect, radii, x, y)) return false;
  return !shape || inPolygons(shape.polys, shape.rule, x, y);
}

/**
 * A shape moved in by `by` along its edges' normals, mitred at each
 * corner, and bevelled where a miter would reach more than four times as
 * far: the inner edge of a stroke `2 * by` wide along it. One polygon
 * only; a shape of several, which may hold holes, is left as it is.
 */
function insetOutline(shape: ShapeOutline, by: number): ShapeOutline {
  if (shape.polys.length !== 1) return shape;
  const [p] = woundClockwise(shape.polys);
  const n = p.length / 2;
  if (n < 3) return shape;
  // each edge's inward unit normal: right of its way round, y down
  const normals: [number, number][] = [];
  for (let i = 0; i < n; i += 1) {
    const dx = p[2 * ((i + 1) % n)] - p[2 * i];
    const dy = p[2 * ((i + 1) % n) + 1] - p[2 * i + 1];
    const len = Math.hypot(dx, dy) || 1;
    normals.push([-dy / len, dx / len]);
  }
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const [ux, uy] = normals[(i + n - 1) % n];
    const [wx, wy] = normals[i];
    const vx = p[2 * i];
    const vy = p[2 * i + 1];
    const dot = ux * wx + uy * wy;
    // how far the miter reaches, as a multiple of `by`
    const far = 1 + dot > 1e-9 ? 1 / Math.sqrt((1 + dot) / 2) : Infinity;
    if (far <= 4) {
      const mx = ux + wx;
      const my = uy + wy;
      const ml = Math.hypot(mx, my) || 1;
      out.push(vx + (mx / ml) * far * by, vy + (my / ml) * far * by);
    } else {
      out.push(vx + ux * by, vy + uy * by, vx + wx * by, vy + wy * by);
    }
  }
  return { polys: [out], rule: 'nonzero' };
}

function rectClipEdge(box: Box, options: ClipSpace): ClipEdge {
  const style = box.style;
  const painted = contained(box, CONTAIN_PAINT);
  // A scroll container's clip is its padding box, which a content box, or a
  // length that moves the edge in, cuts further: what lies past the padding
  // box is scrolled to, never shown beside it, so `border-box` and a
  // length out are nothing there (WPT's overflow-clip-margin-018 to -022)
  const scroller = scrolls(style);
  const narrows =
    scroller &&
    style.overflowClipBox !== 'border-box' &&
    (style.overflowClipBox === 'content-box' || style.overflowClipMargin < 0);
  if (
    (scroller && !narrows) ||
    (!scroller &&
      !painted &&
      style.overflowX !== 'clip' &&
      style.overflowY !== 'clip')
  ) {
    return {
      rect: overflowClip(box, options),
      radii: innerRadii(box),
      shape: null,
    };
  }
  // From the padding box, as a browser draws it: out to the box the
  // margin is from and then by the margin, its rounded corners moving out
  // with it as a spread moves them
  const margin = style.overflowClipMargin * (options.scale ?? 1);
  // a paint-contained table clips at its wrapper box, its captions in it,
  // which has no border or padding of its own (CSS Containment 2, 3.4)
  const wrapper = painted && box.kind === 'table';
  const bt = wrapper ? 0 : box.borderTop;
  const br = wrapper ? 0 : box.borderRight;
  const bb = wrapper ? 0 : box.borderBottom;
  const bl = wrapper ? 0 : box.borderLeft;
  const [it, ir, ib, il] = wrapper
    ? [0, 0, 0, 0]
    : edgeInsets(box, style.overflowClipBox);
  const t = bt - it + margin;
  const r = br - ir + margin;
  const b = bb - ib + margin;
  const l = bl - il + margin;
  const left = box.x + options.originX + bl;
  const top = (wrapper ? box.y : frameY(box)) + options.originY + bt;
  const width = box.width - bl - br;
  const height = (wrapper ? box.height : frameHeight(box)) - bt - bb;
  let x = Math.round(left - l);
  let y = Math.round(top - t);
  let w = Math.round(left + width + r) - x;
  let h = Math.round(top + height + b) - y;
  const corners = wrapper
    ? null
    : cornersOf(style, box.width, frameHeight(box));
  let radii = corners
    ? spreadCorners(
        insetCorners(corners, bt, br, bb, bl),
        width,
        height,
        t,
        r,
        b,
        l,
      )
    : null;
  if (scroller) {
    // no further out than the padding box, where the margin moves the
    // content box's edge past it
    const pad = overflowClip(box, options);
    const right = Math.min(x + w, pad.x + pad.w);
    const bottom = Math.min(y + h, pad.y + pad.h);
    x = Math.max(x, pad.x);
    y = Math.max(y, pad.y);
    w = Math.max(0, right - x);
    h = Math.max(0, bottom - y);
  }
  const openX = !painted && !scroller && style.overflowX === 'visible';
  const openY = !painted && !scroller && style.overflowY === 'visible';
  if (openX || openY) {
    // as far as the damage reaches, or the coordinates a clip can carry
    const damage = options.damage;
    radii = null;
    if (openX) {
      x = damage ? damage.x - CLAMP_PAD : -COORD_LIMIT;
      w = damage ? damage.width + 2 * CLAMP_PAD : 2 * COORD_LIMIT;
    }
    if (openY) {
      y = damage ? damage.y - CLAMP_PAD : -COORD_LIMIT;
      h = damage ? damage.height + 2 * CLAMP_PAD : 2 * COORD_LIMIT;
    }
  }
  return { rect: { x, y, w, h }, radii, shape: null };
}

/**
 * The corners of a box `width` by `height` moved out by each side's
 * distance, or in where it is negative (`spreadRadius`) — an outer
 * shadow's spread, an overflow clip edge; a square corner stays square,
 * and so does one that comes to nothing either way. Null where none is
 * left rounded.
 */
export function spreadCorners(
  c: Corners,
  width: number,
  height: number,
  top: number,
  right: number,
  bottom: number,
  left: number,
): Corners | null {
  const x: Corners['x'] = [0, 0, 0, 0];
  const y: Corners['y'] = [0, 0, 0, 0];
  let rounded = false;
  for (let i = 0; i < 4; i += 1) {
    if (!(c.x[i] > 0 && c.y[i] > 0)) continue;
    const coverage = 2 * Math.min(c.x[i] / width, c.y[i] / height);
    // a shaped corner moves by its own share of the distance (`shapedBy`)
    const across = i === 0 || i === 3 ? left : right;
    const down = i < 2 ? top : bottom;
    const fx = c.shape ? shapedBy(c, i, across > 0) : 1;
    const fy = c.shape ? shapedBy(c, i, down > 0) : 1;
    const rx = spreadRadius(c.x[i], across * fx, coverage);
    const ry = spreadRadius(c.y[i], down * fy, coverage);
    if (!(rx > 0 && ry > 0)) continue;
    x[i] = rx;
    y[i] = ry;
    rounded = true;
  }
  if (!rounded) return null;
  if (!c.shape) return { x, y };
  // the edge moved as far as each round corner's radius would be
  const ax = [0, 1, 2, 3].map((i) => {
    if (!(c.x[i] > 0 && c.y[i] > 0)) return 0;
    const across = i === 0 || i === 3 ? left : right;
    const coverage = 2 * Math.min(c.x[i] / width, c.y[i] / height);
    return c.x[i] - spreadRadius(c.x[i], across, coverage);
  });
  const ay = [0, 1, 2, 3].map((i) => {
    if (!(c.x[i] > 0 && c.y[i] > 0)) return 0;
    const down = i < 2 ? top : bottom;
    const coverage = 2 * Math.min(c.x[i] / width, c.y[i] / height);
    return c.y[i] - spreadRadius(c.y[i], down, coverage);
  });
  return { x, y, shape: c.shape, edge: movedEdge(c, ax, ay) };
}

/** How far in from a box's border box the box a `<visual-box>` names is:
 *  top, right, bottom and left — none for `border-area`, whose layer is
 *  painted over the border box inside what the border paints. */
function edgeInsets(
  box: Frame,
  which: BackgroundClip,
): readonly [number, number, number, number] {
  if (which === 'border-box' || which === 'border-area') return NO_INSETS;
  const t = box.borderTop;
  const r = box.borderRight;
  const b = box.borderBottom;
  const l = box.borderLeft;
  if (which === 'padding-box') return [t, r, b, l];
  return [
    t + (box.padTop ?? 0),
    r + (box.padRight ?? 0),
    b + (box.padBottom ?? 0),
    l + (box.padLeft ?? 0),
  ];
}

const NO_INSETS = [0, 0, 0, 0] as const;

/** A box clipping what it holds, and the positioned boxes inside it that
 *  escape the clip, waiting for it to end. */
interface ClipLevel {
  box: Box;
  deferred: Box[];
}

/** Whether a layer `paintContent` reaches, with `level`'s clip the last
 *  pushed, escapes that clip (`paintPositioned`'s test): only then may the
 *  clip be lifted for it in place. Under a clip between it and the context
 *  (`CLIPS_BETWEEN`) it is left to `paintStackedBox`, as before. */
function escapesClip(
  box: Box,
  level: ClipLevel,
  options: PaintOptions,
): boolean {
  if (!box.outOfFlow || options.clips?.at(-1) !== level) return false;
  if (CLIPS_BETWEEN.has(box)) return false;
  const containing = containingBlockOf(box);
  return !containing || !holds(level.box, containing);
}

/**
 * A positioned box, painted under the clips of the boxes its containing
 * block is inside and no others (CSS 2.1 11.1.1): a clip it escapes puts
 * it off until that clip ends. A fixed box escapes them all.
 */
function paintPositioned(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
): void {
  const clips = options.clips;
  if (clips?.length && box.outOfFlow) {
    let escaped = clips.length;
    const containing = containingBlockOf(box);
    if (containing) {
      escaped = 0;
      for (let i = clips.length - 1; i >= 0; i -= 1) {
        if (holds(clips[i].box, containing)) break;
        escaped += 1;
      }
    }
    if (escaped > 0) {
      clips[clips.length - escaped].deferred.push(box);
      return;
    }
  }
  // the root of a 3D rendering context, and what it holds sorted by depth
  if (!options.hoisted?.has(box) && threeDRoot(box)) {
    paint3d(ctx, box, atViewport(box, options));
    return;
  }
  // through its matrix, where it turns, scales or skews
  if (turns(box)) paintTransformed(ctx, box, atViewport(box, options));
  else paintBox(ctx, box, atViewport(box, options));
}

/**
 * A 3D rendering context (CSS Transforms 2, 4 and 5): its root, and every
 * box in it its root sorts (`threeDParent`), each painted through its
 * accumulated transform (`placed3d`) rather than flattened into the plane
 * of the box it is in, and the furthest from the viewer first
 * (`depth3d`), the paint order where two are as far. Each paints what it
 * holds but the boxes the context sorts, which it leaves out where they
 * stand (`PaintOptions.hoisted`). The depth is of each box's centre, where
 * a browser splits planes that cross each other: two that cross are drawn
 * one over the other.
 */
function paint3d(ctx: PaintContext, root: Box, options: PaintOptions): void {
  const { hoisted, order } = planesOf(root);
  if (!hoisted.size) {
    if (turns(root)) paintTransformed(ctx, root, options);
    else paintBox(ctx, root, options);
    return;
  }
  const within: PaintOptions = { ...options, hoisted };
  for (const box of order) {
    if (box === root) {
      if (turns(root)) paintTransformed(ctx, root, within);
      else paintBox(ctx, root, within);
      continue;
    }
    if (
      within.lifted?.has(box) ||
      within.captured?.has(box) ||
      COLLAPSED_CELLS.has(box) ||
      CLAMPED.has(box)
    ) {
      continue;
    }
    const matrix = placed3d(box);
    if (matrix && typeof ctx.transform !== 'function') continue;
    // painted by the root, past the boxes it is in, so cut by what of
    // theirs would have cut it there
    const pushed = pushContextClips(ctx, box, root, within);
    try {
      if (!matrix) paintBox(ctx, box, within);
      else paintThrough(ctx, box, within, matrix, null);
    } finally {
      for (let i = 0; i < pushed; i += 1) ctx.restore();
    }
  }
}

/** The boxes the root of a 3D rendering context paints apart from where
 *  they stand, and those with the root itself in the order it paints them,
 *  the furthest first. */
function planesOf(root: Box): { hoisted: Set<Box>; order: Box[] } {
  const items: Box[] = [root];
  const hoisted = new Set<Box>();
  const gather = (context: Box) => {
    for (const list of [NEGATIVE.get(context), STACKED.get(context)]) {
      if (!list) continue;
      for (const child of list) {
        if (hoisted.has(child) || !threeDParent(child)) continue;
        // one in the plane of the box it is in is painted where it stands,
        // in that box's paint order, and what it holds is still sorted
        if (sortsApart(child)) {
          hoisted.add(child);
          items.push(child);
        }
        gather(child);
      }
    }
  };
  gather(root);
  if (!hoisted.size) return { hoisted, order: items };
  const depth = new Map<Box, number>();
  for (const box of items) depth.set(box, depth3d(box));
  const order = items
    .map((box, i) => ({ box, i }))
    .sort((a, b) => depth.get(a.box)! - depth.get(b.box)! || a.i - b.i)
    .map(({ box }) => box);
  return { hoisted, order };
}

/**
 * The planes of the 3D rendering context a box is in: whether a nearer one
 * reaches over it (`covered`), which the context's root paints after the
 * plane the box is in, where no walk of the layers finds it
 * (`paintedAfter`), and a mount over the document would be drawn over it
 * (WPT's 3d-scene-with-iframe-001); and the others (`under`), which are not
 * over it, wherever they are in the document. Null for a box in none.
 */
export function planesAround(
  box: Box,
): { covered: boolean; under: ReadonlySet<Box> } | null {
  let plane: Box | null = null;
  let root: Box | null = null;
  for (let at: Box | null = box; at && !at.topLayer; at = at.parent) {
    if (!threeDParent(at)) continue;
    root = threeDRootOf(at);
    plane = sortsApart(at) ? at : null;
    if (plane) break;
  }
  if (!root) return null;
  const { order, hoisted: under } = planesOf(root);
  const from = order.indexOf(plane ?? root);
  if (plane) under.delete(plane);
  if (from < 0) return null;
  const drawn = (of: Box, r: Rect): Rect => {
    const matrix = placed3d(of);
    return matrix ? mapRect(matrix, r.x, r.y, r.width, r.height) : r;
  };
  const shown = drawn(plane ?? root, box);
  const covered = order.slice(from + 1).some((nearer) => {
    if (drawsNothing(nearer)) return false;
    const over = drawn(nearer, ownBounds(nearer));
    return (
      over.x + 1 < shown.x + shown.width &&
      shown.x + 1 < over.x + over.width &&
      over.y + 1 < shown.y + shown.height &&
      shown.y + 1 < over.y + over.height
    );
  });
  return { covered, under };
}

/**
 * Push the overflow clips of the boxes a box of a 3D rendering context is
 * in, up to its root and the root's own, each where its own plane draws it
 * (`placed3d`): the root paints the box past them (`paint3d`), and
 * `overflow: clip`, which is no grouping property (CSS Transforms 2, 6),
 * leaves the context whole and still cuts what it holds (WPT's
 * corner-shape-bevel-overflow-composite, a bevelled clip at the root). A
 * positioned box is cut from its containing block up. A clip drawn through
 * a projection, or edge on, is left out. How many saves it pushed, for the
 * caller to restore.
 */
function pushContextClips(
  ctx: PaintContext,
  box: Box,
  root: Box,
  options: PaintOptions,
): number {
  if (typeof ctx.transform !== 'function' || !canClip(ctx)) return 0;
  const position = box.style.position;
  let at: Box | null =
    position === 'absolute' || position === 'fixed'
      ? containingBlockOf(box)
      : box.parent;
  if (!at || !holds(root, at)) return 0;
  let pushed = 0;
  for (; at; at = at.parent) {
    if (clipsOverflow(at)) {
      // the root is drawn through its own matrix (`paint3d`), and the
      // boxes it sorts through theirs, none where they have none
      const matrix =
        at === root ? (turns(root) ? placedMatrix(root) : null) : placed3d(at);
      if (!matrix) {
        if (pushEdgeClip(ctx, clipEdge(at, options))) pushed += 1;
      } else if (matrix.length === 6) {
        const through = throughOf(at, options, matrix);
        const back = invert(through);
        if (back) {
          ctx.save();
          pushed += 1;
          ctx.transform!(...through);
          if (pushEdgeClip(ctx, clipEdge(at, options))) pushed += 1;
          ctx.transform!(...back);
        }
      }
    }
    if (at === root) break;
  }
  return pushed;
}

/** A matrix of the plane a box is drawn through, in the window's
 *  coordinates, about its corner snapped to the pixel grid, as
 *  `paintThrough` draws it. */
function throughOf(box: Box, options: PaintOptions, matrix: Matrix): Matrix {
  const left = box.x + options.originX;
  const top = box.y + options.originY;
  const ox = options.originX + Math.round(left) - left;
  const oy = options.originY + Math.round(top) - top;
  const [a, b, c, d] = matrix;
  return [
    a,
    b,
    c,
    d,
    matrix[4] + ox - (a * ox + c * oy),
    matrix[5] + oy - (b * ox + d * oy),
  ];
}

/** Whether a box of a 3D rendering context is out of the plane of the box
 *  it is in, which a sort has to place: one whose transform takes it out of
 *  the plane, or one that hides its back, which its accumulated transform
 *  may turn away. One with neither — no transform, or one in the plane — is
 *  in its parent's plane, as far as it is, and is painted in its parent's
 *  order through its own matrix (WPT's preserve3d-and-flattening-z-order-
 *  002 and -003, a box after a flattened one and under it). */
function sortsApart(box: Box): boolean {
  return outOfPlane(box.style) || box.style.backfaceVisibility === 'hidden';
}

/**
 * The options a box is painted with where it is fixed to the viewport
 * (CSS 2.1 9.6.1): laid out against the viewport at the document's top,
 * and drawn where the viewport is now, however far the pane that scrolls
 * the element has moved it — a fixed header scrolled away with the text.
 * Once for a box and all it holds.
 */
function atViewport(box: Box, options: PaintOptions): PaintOptions {
  const viewport = options.viewport;
  if (!viewport || options.atViewport || !fixedToViewport(box)) {
    return options;
  }
  // the document's top left, the initial containing block's, which the
  // box was laid out against, drawn at the viewport's: the scroll undone.
  // Not the root box's, which is inside the margins of the element it
  // stands in for (`layoutDocument`)
  return {
    ...options,
    originX: viewport.x,
    originY: viewport.y,
    atViewport: true,
  };
}

/** Per tree, its boxes fixed to the viewport (`fixedToViewport`), found
 *  as the layout positions them: what the element answers a scroll pane's
 *  blit with (`HtmlViewNode.viewportFixedRects`). */
export const FIXED_BOXES = new WeakMap<object, Box[]>();

/** Per tree, the initial containing block as far down as the document's
 *  flow reaches, the root element's margin box and the floats in it: the
 *  canvas, where the host gives it no size (`canvasArea`), and the box of
 *  the `<html>` implied around a fragment's body, which places the
 *  canvas's image (`canvasBackground`). The root box is inside its margins
 *  (`layoutDocument`), so neither is the root box. Set by the layout. */
export const DOCUMENT_FLOW = new WeakMap<
  object,
  { width: number; height: number }
>();

/**
 * Whether a box and all it holds draw nothing: faded to nothing, or hidden
 * with nothing in it made visible again. What asks what is over something
 * — a player, a frame, a layer — passes such a box over: Docusaurus keeps
 * its menu's sidebar and backdrop fixed over the whole viewport, hidden,
 * and they cut a frame beside them to the strip below the window.
 */
export function drawsNothing(box: Box): boolean {
  if (box.style.opacity === 0) return true;
  if (box.style.visibility === 'visible') return false;
  for (const child of box.children) if (!drawsNothing(child)) return false;
  return true;
}

/**
 * Whether a box, or anything it holds, puts ink within `extent`, in the
 * document's coordinates: what asks whether something is over a player, a
 * frame or a layer asks it of each box that could be. A subtree whose ink
 * misses the extent is passed over whole, and one whose ink meets it is
 * looked into rather than taken at its word: a subtree's ink is the union
 * of all it holds, and CodeMirror parks an element ten thousand pixels
 * above an editor, Docusaurus keeps its menu's backdrop over the whole
 * viewport, hidden, and GitHub's header holds a mega menu, hidden, as tall
 * as the hero under it. So what counts is a box's own ink, where it is
 * visible; nothing under an opacity of 0; and nothing a box that clips
 * what it holds cuts away from the extent. A box's own ink is its border
 * box with its shadows and its outline, where it draws something there: a
 * background, a border, a picture or text. A box that is only a frame for
 * what it holds is no more over what is under it than the frame's empty
 * middle is: up.com.au keeps its menu's overlay fixed over the whole
 * viewport, transparent until the menu opens, and GitHub lays an empty box
 * over its hero's video for a script to draw a gradient where it is. A box
 * with no rectangle of its own, an inline box, one drawn through a matrix
 * or a filter, and one with a list marker are taken at their ink. A child
 * `apart` answers true for is not looked into: what is painted in another
 * pass than its parent's flow, which the caller asks about where it is.
 */
export function inkMeets(
  root: Box,
  extent: Rect,
  apart: ((parent: Box, child: Box) => boolean) | null = null,
): boolean {
  return walkInk(root, extent, apart, () => true);
}

/**
 * Where what `inkMeets` finds is: the least rect around all of the ink a
 * box and what it holds put within `extent`, cut to the extent, as
 * `inkMeets` reads ink. Null where they put none there. What cuts a mount
 * by a box over it asks it, and not the box's bounds: joshwcomeau.com's
 * header is a white bar and, over it, its links, whose bounds reach a
 * third of the bar's height past it for the labels of its icons, which
 * draw nothing.
 */
export function inkWithin(
  root: Box,
  extent: Rect,
  apart: ((parent: Box, child: Box) => boolean) | null = null,
): Rect | null {
  const x0 = extent.x;
  const y0 = extent.y;
  const x1 = extent.x + extent.width;
  const y1 = extent.y + extent.height;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  walkInk(root, extent, apart, (ink) => {
    left = Math.min(left, Math.max(ink.x, x0));
    top = Math.min(top, Math.max(ink.y, y0));
    right = Math.max(right, Math.min(ink.x + ink.width, x1));
    bottom = Math.max(bottom, Math.min(ink.y + ink.height, y1));
    return false;
  });
  if (!(right > left && bottom > top)) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** `inkMeets`'s walk: `hit` is handed each piece of ink that meets
 *  `extent`, and stops the walk with true. Inside a mask, what is handed
 *  is cut to where the mask shows anything (`maskShows`). */
function walkInk(
  root: Box,
  extent: Rect,
  apart: ((parent: Box, child: Box) => boolean) | null,
  hit: (ink: Rect) => boolean,
): boolean {
  const stack: Box[] = [root];
  // the extent each is asked in: the caller's, or less of it inside a mask
  const reaches: Rect[] = [extent];
  const found = (ink: Rect, reach: Rect): boolean =>
    hit(reach === extent ? ink : meet(ink, reach)!);
  while (stack.length) {
    const at = stack.pop()!;
    let reach = reaches.pop()!;
    if (!(at.boundsWidth > 0 && at.boundsHeight > 0)) continue;
    const bounds = inkOf(at);
    if (!meets(bounds, reach)) continue;
    const style = at.style;
    // nothing it or what it holds draws shows
    if (drawsNothing(at)) continue;
    // taken at its ink: an inline box, whose rect no layout sets, a box
    // drawn through a matrix or a filter, whose rect is not where it draws,
    // and a marker, which an outside one draws outside it
    if (
      !hasRect(at) ||
      placedMatrix(at) ||
      style.filter !== null ||
      at.marker
    ) {
      if (found(bounds, reach)) return true;
      continue;
    }
    // a mask shows nothing of it or of what it holds where it is
    // transparent: joshwcomeau.com's frosted header is a layer of glass
    // that reaches 100px past the bar, for its blur to catch what comes
    // up under it, masked to the bar
    if (masked(style)) {
      const shows = meet(reach, maskShows(at)!);
      if (!shows) continue;
      reach = shows;
    }
    const outlined = style.outlineStyle !== 'none' && style.outlineWidth > 0;
    if (
      style.visibility === 'visible' &&
      (outlined ||
        drawsOwn(at) ||
        at.kind === 'replaced' ||
        (at.lines?.length ?? 0) > 0)
    ) {
      let { x, y, width, height } = at;
      if (style.boxShadow) {
        const out = shadowOutsets(style.boxShadow);
        x -= out.left;
        y -= out.top;
        width += out.left + out.right;
        height += out.top + out.bottom;
      }
      if (outlined) {
        const [gx, gy] = outlineGrowth(style, at.width, at.height);
        const rx = Math.max(0, gx);
        const ry = Math.max(0, gy);
        x -= rx;
        y -= ry;
        width += 2 * rx;
        height += 2 * ry;
      }
      const own = { x, y, width, height };
      if (meets(own, reach) && found(own, reach)) return true;
    }
    // what it holds, where a box that clips it leaves it within reach
    if (
      clipsOverflow(at) &&
      style.overflowX !== 'visible' &&
      style.overflowY !== 'visible' &&
      !meets(
        {
          x: at.x + at.borderLeft,
          y: at.y + at.borderTop,
          width: at.width - at.borderLeft - at.borderRight,
          height: at.height - at.borderTop - at.borderBottom,
        },
        reach,
      )
    ) {
      continue;
    }
    for (const child of at.children) {
      if (apart?.(at, child)) continue;
      stack.push(child);
      reaches.push(reach);
    }
  }
  return false;
}

/**
 * Where a box, and what it holds, fills `extent` with an opaque
 * background, in the document's coordinates: what nothing under it shows
 * through — a menu's panel, a dialog's card — cut by the boxes in it that
 * clip what they hold. Nothing under an opacity below 1 counts, nor what is
 * drawn through a matrix, a filter, a clip path or a mask, whose rects are
 * not where it draws, nor a picture or text, which may let what is under
 * them show. Its corners are taken square.
 */
export function opaqueWithin(root: Box, extent: Rect): Rect[] {
  const out: Rect[] = [];
  const stack: [Box, Rect][] = [[root, extent]];
  while (stack.length) {
    const [at, within] = stack.pop()!;
    if (!(at.boundsWidth > 0 && at.boundsHeight > 0)) continue;
    if (!meets(inkOf(at), within)) continue;
    const style = at.style;
    if (style.opacity < 1) continue;
    if (
      placedMatrix(at) ||
      style.filter !== null ||
      style.clipPath ||
      masked(style)
    ) {
      continue;
    }
    if (
      style.visibility === 'visible' &&
      hasRect(at) &&
      // a background cut to a border's shape fills no rectangle
      !style.borderShape &&
      style.backgroundColor !== null &&
      !isTransparent(style.backgroundColor) &&
      alphaOf(inkColor(style.backgroundColor, style.color)) === 1
    ) {
      const filled = meet(
        { x: at.x, y: at.y, width: at.width, height: at.height },
        within,
      );
      if (filled) out.push(filled);
    }
    let inner = within;
    if (
      clipsOverflow(at) &&
      style.overflowX !== 'visible' &&
      style.overflowY !== 'visible'
    ) {
      const clip = meet(
        {
          x: at.x + at.borderLeft,
          y: at.y + at.borderTop,
          width: at.width - at.borderLeft - at.borderRight,
          height: at.height - at.borderTop - at.borderBottom,
        },
        within,
      );
      if (!clip) continue;
      inner = clip;
    }
    for (const child of at.children) stack.push([child, inner]);
  }
  return out;
}

/** Where two rects overlap, or null where they do not. */
function meet(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  if (right <= x || bottom <= y) return null;
  return { x, y, width: right - x, height: bottom - y };
}

/** A box's ink bounds, as a rect. */
function inkOf(box: Box): Rect {
  return {
    x: box.boundsX,
    y: box.boundsY,
    width: box.boundsWidth,
    height: box.boundsHeight,
  };
}

/**
 * How far what a box and what it holds draw reaches: its ink bounds less
 * every subtree in it that draws nothing (`drawsNothing`), or null where
 * all of it draws nothing. What a scroll pane is told stays put as it
 * scrolls (`HtmlViewNode.viewportFixedRects`) is repainted at every frame
 * of the scroll, and a subtree's ink is the union of all it holds:
 * Docusaurus keeps its menu's backdrop, fixed over the whole viewport and
 * hidden, in its sticky navbar, and the navbar's ink was the viewport, so
 * every frame of a scroll repainted the window. Exact where nothing in the
 * box draws nothing, which is the bounds as they are; where something
 * does, a box's own ink is its border box with its shadows and its
 * outline, its lines with the glyphs and shadows past them, and its
 * marker, and an inline box and one drawn through a matrix are taken at
 * their bounds, as is what holds them.
 */
export function drawnInkOf(box: Box): Rect | null {
  return drawnInk(box).ink;
}

/** `drawnInkOf`'s, with whether it is the box's bounds as they are — and
 *  cut, where the box is masked, to where its mask shows (`maskShows`). */
function drawnInk(box: Box): { ink: Rect | null; whole: boolean } {
  const drawn = unmaskedInk(box);
  if (!drawn.ink || !masked(box.style) || !hasRect(box) || placedMatrix(box)) {
    return drawn;
  }
  const ink = meet(drawn.ink, maskShows(box)!);
  const same =
    ink !== null &&
    ink.x === drawn.ink.x &&
    ink.y === drawn.ink.y &&
    ink.width === drawn.ink.width &&
    ink.height === drawn.ink.height;
  return { ink, whole: drawn.whole && same };
}

/**
 * What a filtered box draws in its own coordinates where its ink is too large
 * for a surface (`filteredFor`): its ink less what in it draws nothing, grown
 * by what its filter reaches past it. A child faded to nothing that a turn
 * takes past the viewer reaches no end of the way, and the filter of all the
 * box shows was dropped for it. Null where that is no smaller.
 */
function filteredInkDrawn(box: Box): Rect | null {
  const { ink, whole } = unmaskedInk(box, true);
  if (!ink || whole) return null;
  const out = filterOutsets(box.style.filter);
  if (!out) return ink;
  return {
    x: ink.x - out.left,
    y: ink.y - out.top,
    width: ink.width + out.left + out.right,
    height: ink.height + out.top + out.bottom,
  };
}

function unmaskedInk(
  box: Box,
  /** Whether what is asked is what the box draws before its own matrix. */
  within = false,
): { ink: Rect | null; whole: boolean } {
  if (drawsNothing(box)) return { ink: null, whole: false };
  let whole = true;
  let parts: Rect[] | null = null;
  for (const child of box.children) {
    if (child.kind === 'text' || child.kind === 'break') continue;
    if (CLAMPED.has(child) || child.boundsY === Infinity) continue;
    const drawn = drawnInk(child);
    if (!drawn.whole) whole = false;
    if (drawn.ink) (parts ??= []).push(drawn.ink);
  }
  if (whole || box.kind === 'inline' || (!within && placedMatrix(box))) {
    return { ink: inkOf(box), whole };
  }
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  const add = (x: number, y: number, width: number, height: number): void => {
    x1 = Math.min(x1, x);
    y1 = Math.min(y1, y);
    x2 = Math.max(x2, x + width);
    y2 = Math.max(y2, y + height);
  };
  if (hasRect(box)) {
    const out = box.style.boxShadow ? shadowOutsets(box.style.boxShadow) : null;
    const [gx, gy] =
      box.style.outlineStyle !== 'none'
        ? outlineGrowth(box.style, box.width, box.height)
        : [0, 0];
    const rx = Math.max(0, gx);
    const ry = Math.max(0, gy);
    const left = Math.max(out?.left ?? 0, rx);
    const top = Math.max(out?.top ?? 0, ry);
    add(
      box.x - left,
      box.y - top,
      box.width + left + Math.max(out?.right ?? 0, rx),
      box.height + top + Math.max(out?.bottom ?? 0, ry),
    );
  }
  const lines = box.lines;
  if (lines?.length) {
    const slack = LINE_INK.get(lines);
    const cast = textShadowReach(box);
    for (const line of lines) {
      const above = (slack?.above ?? 0) + (cast?.top ?? 0);
      const below = (slack?.below ?? 0) + (cast?.bottom ?? 0);
      add(
        line.x - (cast?.left ?? 0),
        line.y - above,
        line.width + (cast?.left ?? 0) + (cast?.right ?? 0),
        line.height + above + below,
      );
    }
  }
  const marker = box.marker;
  const mark = marker?.image ?? marker?.layout;
  if (marker && mark) add(marker.x, marker.y, mark.width, mark.height);
  for (const part of parts ?? []) add(part.x, part.y, part.width, part.height);
  if (!(x2 > x1 && y2 > y1)) return { ink: null, whole: false };
  return {
    ink: { x: x1, y: y1, width: x2 - x1, height: y2 - y1 },
    whole: false,
  };
}

/** Whether a box is fixed to the viewport: `position: fixed` with no
 *  transformed or contained box around it, which would be its containing
 *  block instead (CSS Transforms 1, CSS Containment 2, 3.3). */
export function fixedToViewport(box: Box): boolean {
  if (box.style.position !== 'fixed') return false;
  // and one in the top layer, whatever is around it, and one in such a
  // box — which nothing above it holds — where nothing between holds it
  if (box.topLayer) return true;
  for (let at = box.parent; at?.parent; at = at.parent) {
    if (holdsFixed(at)) return false;
    if (at.topLayer) return true;
  }
  return true;
}

/** Whether a box is drawn where the viewport is (`atViewport`): fixed to
 *  it, or in a box that is. Such a box keeps its place on the screen as
 *  the pane scrolls the document under it. */
export function drawnAtViewport(box: Box): boolean {
  for (let at: Box | null = box; at?.parent; at = at.parent) {
    if (at.style.position === 'fixed' && fixedToViewport(at)) return true;
    // nothing around a box in the top layer places it
    if (at.topLayer) return false;
  }
  return false;
}

/** Whether a box is the containing block of the fixed boxes in it: a
 *  transformed box, one with layout or paint containment, or one that
 *  names either in `will-change`, or a filter (`containsOutOfFlow`). */
function holdsFixed(box: Box): boolean {
  return containsOutOfFlow(box, true);
}

/**
 * The box an out-of-flow box is positioned in, whose clips are the ones it
 * is under (`paintPositioned`, and the hit test's `deepestAt`): the nearest
 * one the layout has for it (`containsOutOfFlow`), or the root. Null for a
 * box fixed to the viewport, which is under none — one in a transformed box is fixed to
 * that, and under what it is under. A box in the top layer is under
 * nothing around it either: fixed, it is fixed to the viewport, and
 * absolute, positioned in the initial containing block, the root's (CSS
 * Position 4, 3.1).
 */
export function containingBlockOf(box: Box): Box | null {
  if (box.topLayer) {
    if (box.style.position === 'fixed') return null;
    let root = box;
    while (root.parent) root = root.parent;
    return root;
  }
  if (box.style.position === 'fixed') {
    for (let at = box.parent; at?.parent; at = containingParent(at)) {
      if (holdsFixed(at)) return at;
      if (at.topLayer) return null;
    }
    return null;
  }
  let containing = box.parent;
  while (containing?.parent && !containsOutOfFlow(containing, false)) {
    containing = containingParent(containing);
  }
  return containing;
}

/** Whether a box is in one of layout containment, by the boxes it is placed
 *  in: what it reaches past that one is ink, and no one's to scroll (CSS
 *  Containment 2, 3.3). */
export function inkOnly(box: Box): boolean {
  let at: Box | null = box;
  while ((at = at.outOfFlow ? containingBlockOf(at) : at.parent)) {
    if (contained(at, CONTAIN_LAYOUT)) return true;
  }
  return false;
}

/** Whether anything in a box is positioned out of the flow, which may be
 *  outside the box's clip; kept for the tree's life. */
export function holdsAbsolute(box: Box): boolean {
  let holds = HOLDS_ABSOLUTE.get(box);
  if (holds === undefined) {
    holds = false;
    for (const child of box.children) {
      if (child.outOfFlow || holdsAbsolute(child)) {
        holds = true;
        break;
      }
    }
    HOLDS_ABSOLUTE.set(box, holds);
  }
  return holds;
}

const HOLDS_ABSOLUTE = new WeakMap<Box, boolean>();

/** Whether `inner` is `outer` or inside it. */
export function holds(outer: Box, inner: Box | null): boolean {
  for (let at = inner; at; at = at.parent) if (at === outer) return true;
  return false;
}

/**
 * Whether a box clips its content: `overflow` other than `visible`, on a
 * block container (CSS 2.1 11.1.1) — not a table, a row or a row group.
 * The root element's `overflow` and the `<body>`'s it gives the viewport
 * are `visible` by the time they are read here (`propagateOverflow`), so a
 * root clips only under paint containment, as Chrome has it, and a body
 * only where it kept its `overflow`.
 */
export function clipsOverflow(box: Box): boolean {
  if (CLIPPED_CELLS.has(box)) return true;
  const style = box.style;
  if (
    style.overflowX === 'visible' &&
    style.overflowY === 'visible' &&
    // paint containment clips as `overflow: clip` does (CSS Containment
    // 2, 3.5)
    !contained(box, CONTAIN_PAINT)
  ) {
    return false;
  }
  // the root box is the initial containing block, which clips nothing
  if (!box.parent) return false;
  switch (box.kind) {
    case 'block':
    case 'table-cell':
    case 'table-caption':
    case 'flex':
    // the table box, its captions outside it (the CSS 2.1 errata, 11.1.1)
    case 'table':
      return true;
    default:
      return false;
  }
}

/**
 * What the boxes around `box` cut it to, in the document's coordinates, for
 * a layer that has to show it as the document would (`src/html/sprites.ts`):
 * the clip edge of each box that clips what it holds and holds `box` —
 * not one an out-of-flow box on the way escapes by having its containing
 * block outside it (`containingBlockOf`), nor a table's for its caption —
 * and a `clip` on `box` or one of them, up to the root, whose overflow is
 * the viewport's. A rounded edge that `extent`, everywhere `box` can be,
 * keeps clear of does not cut it at all; one it reaches cuts it to a
 * rectangle with round corners (`radius`), where its corners are one
 * circle's and every other clip holds it, as a layer's box can be cut.
 * Undefined where nothing cuts `box`; null where something cuts it in a way
 * neither can. Up to `within` and no further, where it is given: the box
 * whose layer `box`'s goes in, which the clips above it cut already.
 *
 * Where `zoomFrom` is given, the boxes around `box` may be drawn through
 * a scale the same both ways and a move (`media.ts`): it answers, for a
 * box, the factor and the move that what the box draws is drawn through,
 * its own matrix's and every one's above it, and each clip edge goes
 * through them to where it is drawn, as `extent` already has.
 */
export function clipFor(
  box: Box,
  extent: Rect,
  scale: number,
  within: Box | null = null,
  zoomFrom: ((at: Box) => Zoom) | null = null,
  rectangular = false,
): { rect: Rect; radius: number } | null | undefined {
  const space: ClipSpace = { originX: 0, originY: 0, scale, damage: null };
  let clip: Rect | undefined;
  // a clip edge where it is drawn, and the factor its radii scale by
  const drawn = (
    r: { x: number; y: number; w: number; h: number },
    at: Box,
  ): { x: number; y: number; w: number; h: number; k: number } => {
    const z = zoomFrom?.(at);
    if (!z || (z.k === 1 && z.x === 0 && z.y === 0)) return { ...r, k: 1 };
    return {
      x: z.k * r.x + z.x,
      y: z.k * r.y + z.y,
      w: z.k * r.w,
      h: z.k * r.h,
      k: z.k,
    };
  };
  const cut = (r: { x: number; y: number; w: number; h: number }): void => {
    let x = Math.max(r.x, clip ? clip.x : -Infinity);
    let y = Math.max(r.y, clip ? clip.y : -Infinity);
    const right = Math.min(r.x + r.w, clip ? clip.x + clip.width : Infinity);
    const bottom = Math.min(r.y + r.h, clip ? clip.y + clip.height : Infinity);
    // a clip that leaves nothing is kept inside the box that emptied it, and
    // so inside every clip around: it shows nothing wherever it is, and a
    // mount cut by it is placed by it (`shownBy`)
    if (right <= x || bottom <= y) {
      x = Math.min(Math.max(x, r.x), r.x + r.w);
      y = Math.min(Math.max(y, r.y), r.y + r.h);
    }
    clip = {
      x,
      y,
      width: Math.max(0, right - x),
      height: Math.max(0, bottom - y),
    };
  };
  if (box.outOfFlow && box.style.clip) cut(drawn(clipOf(box, space), box));
  // the one with round corners that reaches it, if any does
  let rounded: { x: number; y: number; w: number; h: number } | null = null;
  let radius = 0;
  // the out-of-flow boxes on the way up, each clipped only by the boxes
  // that hold its containing block
  const escaping: Box[] = box.outOfFlow ? [box] : [];
  let below = box;
  for (let at = box.parent; at?.parent; below = at, at = at.parent) {
    const applies =
      !(captionsOutside(at) && below.kind === 'table-caption') &&
      escaping.every((o) => holds(at, containingBlockOf(o)));
    if (applies) {
      if (clipsOverflow(at)) {
        const edge = clipEdge(at, space);
        // a border's shape is no rectangle, nor a circle's corners
        if ((edge.shape || edge.pieces) && !rectangular) return null;
        const rect = drawn(edge.rect, at);
        const radii = rectangular ? undefined : edge.radii;
        if (radii) {
          let r = 0;
          for (const v of radii.x) r = Math.max(r, v);
          for (const v of radii.y) r = Math.max(r, v);
          r *= rect.k;
          const clear =
            extent.x >= rect.x + r &&
            extent.y >= rect.y + r &&
            extent.x + extent.width <= rect.x + rect.w - r &&
            extent.y + extent.height <= rect.y + rect.h - r;
          if (!clear) {
            const circle = circleOf(radii);
            if (circle === null || rounded) return null;
            rounded = rect;
            radius = circle * rect.k;
          }
        } else {
          cut(rect);
        }
      }
      if (at.outOfFlow && at.style.clip) cut(drawn(clipOf(at, space), at));
    }
    if (at === within) break;
    if (at.outOfFlow) escaping.push(at);
  }
  if (rounded) {
    // the rounded box is the clip, which every other clip has to hold
    const c = clip as Rect | undefined;
    if (
      c &&
      !(
        c.x <= rounded.x &&
        c.y <= rounded.y &&
        c.x + c.width >= rounded.x + rounded.w &&
        c.y + c.height >= rounded.y + rounded.h
      )
    ) {
      return null;
    }
    return {
      rect: { x: rounded.x, y: rounded.y, width: rounded.w, height: rounded.h },
      radius,
    };
  }
  return clip && { rect: clip, radius: 0 };
}

/**
 * What cuts what `box` holds where it is drawn — a caret on its lines — in
 * the document's coordinates: its own overflow clip edge as well as the
 * boxes' around it (`clipFor`, which starts at its parent), each as the
 * rectangle around it. Undefined where nothing cuts it; null where
 * something cuts it in a way a rectangle cannot say.
 */
export function contentClipFor(
  box: Box,
  extent: Rect,
  scale: number,
): Rect | null | undefined {
  const around = clipFor(box, extent, scale);
  if (around === null) return null;
  if (!clipsOverflow(box)) return around?.rect;
  const edge = clipEdge(box, { originX: 0, originY: 0, scale, damage: null });
  if (edge.shape || edge.pieces) return null;
  const { x, y, w, h } = edge.rect;
  const outer = around?.rect;
  if (!outer) return { x, y, width: w, height: h };
  const left = Math.max(x, outer.x);
  const top = Math.max(y, outer.y);
  return {
    x: left,
    y: top,
    width: Math.max(0, Math.min(x + w, outer.x + outer.width) - left),
    height: Math.max(0, Math.min(y + h, outer.y + outer.height) - top),
  };
}

/** A scale the same both ways and a move: a point `p` is drawn at
 *  `k·p + (x, y)`. */
export interface Zoom {
  k: number;
  x: number;
  y: number;
}

/** No scale and no move. */
export const NO_ZOOM: Zoom = { k: 1, x: 0, y: 0 };

/**
 * What `from` and the boxes around it are drawn through, from `from`'s own
 * matrix up to `to`'s, which is left out — to the root, or to a box in the
 * top layer, which nothing around it moves, where `to` is null — where
 * each is a scale the same across as down and a move, or none
 * (`evenScaleOf`). Null where one turns, skews, scales two ways, flips or
 * projects: what a sibling over the document stands for then is no
 * rectangle. A slide deck scales its stage to fit the window; an
 * `<iframe>` on a slide is drawn through that.
 */
export function zoomBetween(from: Box, to: Box | null = null): Zoom | null {
  let z = NO_ZOOM;
  for (let at: Box | null = from; at && at !== to; at = at.parent) {
    const m = placedMatrix(at);
    if (m) {
      const k = evenScaleOf(m);
      if (k === null) return null;
      z = { k: k * z.k, x: k * z.x + m[4], y: k * z.y + m[5] };
    }
    if (at.topLayer) break;
  }
  return z;
}

/** How large a move of `box` in the coordinates it is laid out in is drawn:
 *  the scale of what is around it, and not its own, which is about a corner
 *  that moves with it. A slide scaled to half has its sticky box drawn half
 *  as far from where it rests. */
export function scaleAround(box: Box): number {
  return (box.parent && zoomBetween(box.parent)?.k) ?? 1;
}

/** The factor a matrix scales by, where it scales the same across as
 *  down, by more than nothing, and otherwise only moves: null for a turn,
 *  a skew, a scale of two factors, a flip and a projection. */
export function evenScaleOf(m: Placed): number | null {
  if (m.length !== 6) return null;
  const k = m[0];
  if (!(k > 0) || !Number.isFinite(k)) return null;
  const near = (v: number): boolean => Math.abs(v) <= 1e-9 * k;
  return near(m[1]) && near(m[2]) && near(m[3] - k) ? k : null;
}

/** A rect where a zoom draws it. */
export function zoomRect(z: Zoom, r: Rect): Rect {
  return {
    x: z.k * r.x + z.x,
    y: z.k * r.y + z.y,
    width: z.k * r.width,
    height: z.k * r.height,
  };
}

/** A rect drawn through a zoom, where it is before it. */
export function unzoomRect(z: Zoom, r: Rect): Rect {
  return {
    x: (r.x - z.x) / z.k,
    y: (r.y - z.y) / z.k,
    width: r.width / z.k,
    height: r.height / z.k,
  };
}

/** The radius of corners that are all one circle's, or null where they
 *  are not: ellipses, or of more than one size. */
function circleOf(c: Corners): number | null {
  if (c.shape) return null;
  const r = c.x[0];
  for (let i = 0; i < 4; i += 1) {
    if (Math.abs(c.x[i] - r) > 1e-3 || Math.abs(c.y[i] - r) > 1e-3) {
      return null;
    }
  }
  return r;
}

/** A box's `clip` region, in window coordinates. */
function clipOf(
  box: Box,
  options: ClipSpace,
): { x: number; y: number; w: number; h: number } {
  const clip = box.style.clip!;
  const turned = framed.any ? framedClipRect(box, clip, options) : null;
  if (turned) return turned;
  const left = clip.left ?? 0;
  const top = clip.top ?? 0;
  const right = clip.right ?? box.width;
  const bottom = clip.bottom ?? box.height;
  const x = Math.round(box.x + options.originX + left);
  const y = Math.round(box.y + options.originY + top);
  return {
    x,
    y,
    w: Math.round(box.x + options.originX + right) - x,
    h: Math.round(box.y + options.originY + bottom) - y,
  };
}

/**
 * A box's `clip` where the box is laid out in a frame turned a quarter
 * (`makeFrame`): its edges are measured from the top left of its border box
 * on the page (CSS 2.1 11.1.2), as `framedClipPath` has a shape, so the
 * rectangle is laid out there and turned into the frame. Null where the
 * box's axes are the page's.
 */
function framedClipRect(
  box: Box,
  clip: NonNullable<Box['style']['clip']>,
  options: ClipSpace,
): { x: number; y: number; w: number; h: number } | null {
  const frame = frameOf(box);
  if (!frame || quarterTurnsOf(box) % 2 === 0) return null;
  const up = turnsUp(frameTurn(frame));
  // the border box on the pixels its background is drawn on, as
  // `framedClipPath` places a polygon: from its rounded corner, across it
  // the frame's down and down it the frame's across
  const x0 = box.x + options.originX;
  const y0 = frameY(box) + options.originY;
  const left = Math.round(x0);
  const top = Math.round(y0);
  const across = Math.round(x0 + box.width) - left;
  const down = Math.round(y0 + frameHeight(box)) - top;
  // a point of the page's border box where the frame has it
  const on = (p: number, q: number): [number, number] =>
    up ? [left + across - q, top + p] : [left + q, top + down - p];
  const [ax, ay] = on(clip.left ?? 0, clip.top ?? 0);
  const [bx, by] = on(clip.right ?? down, clip.bottom ?? across);
  const x = Math.round(Math.min(ax, bx));
  const y = Math.round(Math.min(ay, by));
  return {
    x,
    y,
    w: Math.round(Math.max(ax, bx)) - x,
    h: Math.round(Math.max(ay, by)) - y,
  };
}

/** What placing a clip reads of a paint's options: where the document's
 *  origin is, its scale, and how far an axis left open has to reach. */
type ClipSpace = Pick<PaintOptions, 'originX' | 'originY' | 'scale' | 'damage'>;

/** The document's own coordinates, as a space to place a clip in. */
const DOCUMENT: ClipSpace = { originX: 0, originY: 0, scale: 1, damage: null };

/**
 * A box's `clip-path` in window coordinates (CSS Masking 1, 5.1): the
 * rectangle its shape is (CSS Shapes 1, 3.1), each edge on the pixel it
 * falls nearest as a box's are, and its corners where it has any — of no
 * area where the shape leaves none of the box to show. Measured in the box
 * the path names, the border box unless it says: `inset()` in from its
 * edges, `rect()` and `xywh()` from its top left, and the box itself, with
 * the element's own corners, where no shape is written. A `polygon()` is
 * its vertices, where they fall, and the whole pixels around them as its
 * rectangle — of no area where they are all on a line, which leaves
 * nothing to show.
 */
function clipPathOf(box: Box, options: ClipSpace): PathClip {
  const turned = framed.any ? framedClipPath(box, options) : null;
  if (turned) return turned;
  const path = box.style.clipPath!;
  // the box it is measured in, in from the border box — or out from it
  const within = path.box;
  const [it, ir, ib, il] =
    within === 'margin-box'
      ? [-box.marginTop, -box.marginRight, -box.marginBottom, -box.marginLeft]
      : edgeInsets(box, within);
  const width = Math.max(0, box.width - il - ir);
  const height = Math.max(0, frameHeight(box) - it - ib);
  // how far in from that box's edges the rectangle's are
  const [a, b, c, d] = path.lengths;
  let top = 0;
  let right = 0;
  let bottom = 0;
  let left = 0;
  if (path.shape === 'inset') {
    top = resolve(a, height);
    right = resolve(b, width);
    bottom = resolve(c, height);
    left = resolve(d, width);
    // a pair that adds up to more than the box is across is reduced to
    // it, each in its proportion, as overlapping radii are (3.1):
    // `inset(50%)` and `inset(75%)` are both the box's centre, and nothing
    if (left + right > width && left > 0 && right > 0) {
      const f = Math.max(0, width) / (left + right);
      left *= f;
      right *= f;
    }
    if (top + bottom > height && top > 0 && bottom > 0) {
      const f = Math.max(0, height) / (top + bottom);
      top *= f;
      bottom *= f;
    }
  } else if (path.shape === 'rect') {
    // four edges from the top and the left, `auto` the box's own; the
    // right and the bottom are no less than the left and the top
    top = a === AUTO ? 0 : resolve(a, height);
    left = d === AUTO ? 0 : resolve(d, width);
    right = b === AUTO ? 0 : width - Math.max(left, resolve(b, width));
    bottom = c === AUTO ? 0 : height - Math.max(top, resolve(c, height));
  } else if (path.shape === 'xywh') {
    left = resolve(a, width);
    top = resolve(b, height);
    right = width - left - Math.max(0, resolve(c, width));
    bottom = height - top - Math.max(0, resolve(d, height));
  }
  const x0 = box.x + options.originX + il;
  const y0 = frameY(box) + options.originY + it;
  if (path.shape === 'polygon') {
    return polygonClip(path, x0, y0, width, height);
  }
  if (path.shape === 'basic' || path.shape === 'url') {
    return shapeClip(box, path, x0, y0, width, height);
  }
  const x = Math.round(x0 + left);
  const y = Math.round(y0 + top);
  const rect = {
    x,
    y,
    w: Math.max(0, Math.round(x0 + width - right) - x),
    h: Math.max(0, Math.round(y0 + height - bottom) - y),
  };
  let radii: Corners | null = null;
  if (path.shape === null) {
    // the box alone: its edge, shaped as the element's corners shape it
    const corners = cornersOf(box.style, box.width, frameHeight(box));
    if (corners) {
      radii =
        within === 'margin-box'
          ? spreadCorners(
              corners,
              box.width,
              frameHeight(box),
              -it,
              -ir,
              -ib,
              -il,
            )
          : roundedOf(insetCorners(corners, it, ir, ib, il));
    }
  } else if (path.radii) {
    // a percentage is of the box the shape is in, and the radii are fitted
    // to the rectangle they round
    radii = cornersFor(path.radii, path.radiiY, width, height, rect.w, rect.h);
  }
  return { rect, radii, polygons: null, rule: 'nonzero' };
}

/**
 * A `clip-path` of a box in a vertical flow's frame: its shape is the
 * page's, so it is laid down on a stand-in for the box with the page's
 * sides and the style the box's was turned from, and turned into the frame
 * the box is drawn through. Null for a box in no frame turned a quarter.
 */
function framedClipPath(box: Box, options: ClipSpace): PathClip | null {
  const frame = frameOf(box);
  if (!frame || quarterTurnsOf(box) % 2 === 0) return null;
  const style = UNFRAMED.get(box.style);
  if (!style?.clipPath) return null;
  const up = turnsUp(frameTurn(frame));
  const mode = up ? 'sideways-lr' : 'vertical-rl';
  const sides = (t: number, r: number, b: number, l: number) =>
    pageSides([t, r, b, l], mode);
  const border = sides(
    box.borderTop,
    box.borderRight,
    box.borderBottom,
    box.borderLeft,
  );
  const pad = sides(box.padTop, box.padRight, box.padBottom, box.padLeft);
  const margin = pageMargins(
    [box.marginTop, box.marginRight, box.marginBottom, box.marginLeft],
    frameTurn(frame),
    box.style,
  );
  // the border box on the page, from its top left
  const w = frameHeight(box);
  const h = box.width;
  const page = {
    style,
    x: 0,
    y: 0,
    width: w,
    height: h,
    captionTop: 0,
    captionBottom: 0,
    borderTop: border[0],
    borderRight: border[1],
    borderBottom: border[2],
    borderLeft: border[3],
    padTop: pad[0],
    padRight: pad[1],
    padBottom: pad[2],
    padLeft: pad[3],
    marginTop: margin[0],
    marginRight: margin[1],
    marginBottom: margin[2],
    marginLeft: margin[3],
  } as unknown as Box;
  const laid = clipPathOf(page, DOCUMENT);
  const x0 = box.x + options.originX;
  const y0 = frameY(box) + options.originY;
  // a point of the page's border box where the frame has it
  const at = (p: number, q: number): [number, number] =>
    up ? [x0 + h - q, y0 + p] : [x0 + q, y0 + w - p];
  if (laid.polygons) {
    // the box on the pixels its background is drawn on, as `polygonClip`
    // places one in the page's own axes: placed from where the frame has
    // its fractional corner, a polygon along its edges drew a row of half
    // coverage above and below what it cut
    const left = Math.round(x0);
    const top = Math.round(y0);
    const across = Math.round(x0 + h) - left;
    const down = Math.round(y0 + w) - top;
    const snapped = clipPathOf(
      { ...page, width: down, height: across } as Box,
      DOCUMENT,
    );
    const on = (p: number, q: number): [number, number] =>
      up ? [left + across - q, top + p] : [left + q, top + down - p];
    const polygons = (snapped.polygons ?? laid.polygons).map((poly) => {
      const out: number[] = [];
      for (let i = 0; i + 1 < poly.length; i += 2) {
        out.push(...on(poly[i], poly[i + 1]));
      }
      return out;
    });
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const poly of polygons) {
      for (let i = 0; i + 1 < poly.length; i += 2) {
        minX = Math.min(minX, poly[i]);
        maxX = Math.max(maxX, poly[i]);
        minY = Math.min(minY, poly[i + 1]);
        maxY = Math.max(maxY, poly[i + 1]);
      }
    }
    const x = Math.floor(minX);
    const y = Math.floor(minY);
    const rect =
      laid.rect.w > 0 && laid.rect.h > 0 && polygons.length
        ? { x, y, w: Math.ceil(maxX) - x, h: Math.ceil(maxY) - y }
        : { x, y, w: 0, h: 0 };
    return { rect, radii: null, polygons, rule: laid.rule };
  }
  const r = laid.rect;
  const [ax, ay] = at(r.x, r.y);
  const [bx, by] = at(r.x + r.w, r.y + r.h);
  const left = Math.round(Math.min(ax, bx));
  const top = Math.round(Math.min(ay, by));
  const rect = {
    x: left,
    y: top,
    w: Math.round(Math.max(ax, bx)) - left,
    h: Math.round(Math.max(ay, by)) - top,
  };
  let radii: Corners | null = null;
  if (laid.radii) {
    // each of the frame's corners is the page's one a quarter round, its
    // radius across the page's down
    const c = laid.radii;
    const shift = up ? 3 : 1;
    const of = <T>(list: readonly T[], i: number): T => list[(i + shift) % 4];
    radii = {
      x: [0, 1, 2, 3].map((i) => of(c.y, i)) as Corners['x'],
      y: [0, 1, 2, 3].map((i) => of(c.x, i)) as Corners['y'],
    };
    if (c.shape) {
      radii.shape = [0, 1, 2, 3].map((i) =>
        of(c.shape!, i),
      ) as unknown as CornerShapes;
      const e = c.edge;
      if (e) {
        const turn = (l: readonly number[]) =>
          [0, 1, 2, 3].map((i) => of(l, i));
        radii.edge = {
          x: turn(e.y),
          y: turn(e.x),
          dx: turn(e.dy),
          dy: turn(e.dx),
        };
      }
    }
  }
  return { rect, radii, polygons: null, rule: laid.rule };
}

/** What a `clip-path` cuts to, in window coordinates (`clipPathOf`). */
interface PathClip {
  /** The rectangle, or the one around the polygons. */
  rect: { x: number; y: number; w: number; h: number };
  radii: Corners | null;
  /** Each subpath's vertices, `x, y` by turns, filled together by `rule`;
   *  null for a rectangle. */
  polygons: number[][] | null;
  rule: 'nonzero' | 'evenodd';
  /** A `circle()`'s or an `ellipse()`'s centre and radii, which a context
   *  that sets curves clips to in place of the polygons. */
  ellipse?: readonly [number, number, number, number];
}

/**
 * A `polygon()` placed in the box at `x0, y0` it is measured in: each
 * vertex a length, or a percentage of the box's width or height, from its
 * top left. The box is on the pixels its background is drawn on, each edge
 * the one it falls nearest, and the vertices are where they fall in it: a
 * polygon along the edges of a box laid out a fraction of a pixel down
 * drew a row of half coverage above and below the background it cut.
 */
function polygonClip(
  path: ClipPath,
  boxX: number,
  boxY: number,
  boxWidth: number,
  boxHeight: number,
): PathClip {
  const x0 = Math.round(boxX);
  const y0 = Math.round(boxY);
  const width = Math.round(boxX + boxWidth) - x0;
  const height = Math.round(boxY + boxHeight) - y0;
  const points = path.points!;
  const polygon: number[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i + 1 < points.length; i += 2) {
    const px = x0 + resolve(points[i], width);
    const py = y0 + resolve(points[i + 1], height);
    polygon.push(px, py);
    minX = Math.min(minX, px);
    minY = Math.min(minY, py);
    maxX = Math.max(maxX, px);
    maxY = Math.max(maxY, py);
  }
  const x = Math.floor(minX);
  const y = Math.floor(minY);
  const rect = encloses(polygon)
    ? { x, y, w: Math.ceil(maxX) - x, h: Math.ceil(maxY) - y }
    : { x, y, w: 0, h: 0 };
  return { rect, radii: null, polygons: [polygon], rule: path.fillRule };
}

/**
 * A `circle()`, an `ellipse()`, a `path()`, a `shape()` or a `<clipPath>`
 * placed in the box at `x0, y0` it is measured in, as polygons: the box on
 * the pixels its background is drawn on, as a `polygon()` is.
 */
function shapeClip(
  box: Box,
  path: ClipPath,
  boxX: number,
  boxY: number,
  boxWidth: number,
  boxHeight: number,
): PathClip {
  const x0 = Math.round(boxX);
  const y0 = Math.round(boxY);
  const width = Math.round(boxX + boxWidth) - x0;
  const height = Math.round(boxY + boxHeight) - y0;
  const laid = path.basic
    ? shapePolygons(path.basic, width, height)
    : clipSourceOf(box, path.url!, width, height);
  if (!laid) {
    // a reference to no `<clipPath>` is as though there were none (CSS
    // Masking 1, 5.1): a rectangle past anything the box draws
    const far = 1e7;
    return {
      rect: { x: x0 - far, y: y0 - far, w: 2 * far, h: 2 * far },
      radii: null,
      polygons: null,
      rule: 'nonzero',
    };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const polygons: number[][] = [];
  for (const poly of laid.polys) {
    const placed: number[] = [];
    for (let i = 0; i + 1 < poly.length; i += 2) {
      const px = x0 + poly[i];
      const py = y0 + poly[i + 1];
      placed.push(px, py);
      minX = Math.min(minX, px);
      minY = Math.min(minY, py);
      maxX = Math.max(maxX, px);
      maxY = Math.max(maxY, py);
    }
    if (encloses(placed)) polygons.push(placed);
  }
  const x = Math.floor(minX);
  const y = Math.floor(minY);
  const rect = polygons.length
    ? { x, y, w: Math.ceil(maxX) - x, h: Math.ceil(maxY) - y }
    : { x: x0, y: y0, w: 0, h: 0 };
  const e = path.basic && shapeEllipse(path.basic, width, height);
  return {
    rect,
    radii: null,
    polygons,
    rule: laid.rule,
    ...(e && polygons.length
      ? { ellipse: [x0 + e[0], y0 + e[1], e[2], e[3]] as const }
      : {}),
  };
}

/** Each document's elements by id, as of a tree generation. */
const CLIP_IDS = new WeakMap<
  object,
  { generation: number; ids: Map<string, Element> }
>();

/** The elements of the document a box is in, by id, as of a tree
 *  generation; null for a box of no element. */
function documentIds(box: Box): Map<string, Element> | null {
  return treeIds(box.el ?? GENERATED_FROM.get(box) ?? null);
}

/** The elements of the tree a node is in, by id, as of a tree generation:
 *  a document's, or an SVG image's own. */
function treeIds(at: { parent?: unknown } | null): Map<string, Element> | null {
  let node = at;
  if (!node) return null;
  while (node.parent) node = node.parent as { parent?: unknown };
  const generation = treeGeneration();
  let kept = CLIP_IDS.get(node);
  if (!kept || kept.generation !== generation) {
    const ids = new Map<string, Element>();
    const stack: unknown[] = [node];
    for (let at = stack.pop(); at; at = stack.pop()) {
      const el = at as Element;
      const id = el.attribs?.id;
      if (id && !ids.has(id)) ids.set(id, el);
      const children = (el as { children?: unknown[] }).children;
      if (children)
        for (let i = children.length - 1; i >= 0; i -= 1)
          stack.push(children[i]);
    }
    kept = { generation, ids };
    CLIP_IDS.set(node, kept);
  }
  return kept.ids;
}

/**
 * What a `<clipPath>` a `url(#id)` names clips to, laid down for a box `w`
 * by `h` (CSS Masking 1, 6): the union of its shapes — a path, a rectangle,
 * a circle, an ellipse, a polygon — in CSS pixels from the box's corner, or
 * in fractions of it under `clipPathUnits="objectBoundingBox"`, each filled
 * by its own `clip-rule`, the first one's taken for all. Null for an id
 * that names no `<clipPath>`.
 */
/** What a length in a `<clipPath>`'s `style` is read against: its user
 *  units, with nothing around it to say more. */
const CLIP_UNITS = {
  em: 16,
  rem: 16,
  vw: 3,
  vh: 1.5,
  scale: 1,
  effectiveZoom: 1,
} as Parameters<typeof parseTransform>[1];

/**
 * A `<clipPath>`'s own transform: the `transform` property in its `style`,
 * which a page's script sets (`clip.style.transform`), over its attribute,
 * which is the property's presentation hint (CSS Masking 1, 8.2; CSS
 * Transforms 1, 7). Read from the attribute alone, a clip a script scaled
 * cut the box to the square it was before. Null for none.
 */
function clipTransformOf(source: Element): Matrix | null {
  const style = source.attribs.style;
  const m = style?.includes('transform')
    ? /(?:^|;)\s*transform\s*:\s*([^;]*)/i.exec(style)
    : null;
  if (m) {
    const list = parseTransform(
      m[1].replace(/!\s*important\s*$/i, ''),
      CLIP_UNITS,
    );
    if (list === null) return null;
    if (list) {
      return matrixOf(
        {
          transform: list,
          translate: null,
          rotate: null,
          scale: null,
          perspective: null,
          motion: null,
        } as Parameters<typeof matrixOf>[0],
        0,
        0,
      );
    }
  }
  return svgTransformMatrix(source.attribs.transform ?? '');
}

function clipSourceOf(
  box: Box,
  url: { id: string; scale: number },
  w: number,
  h: number,
): { polys: number[][]; rule: FillRule } | null {
  const ids = documentIds(box);
  if (!ids) return null;
  const source = ids.get(url.id);
  if (!source || source.name.toLowerCase() !== 'clippath') return null;
  const units = source.attribs.clippathunits ?? source.attribs.clipPathUnits;
  const bounding = units === 'objectBoundingBox';
  // a shape in fractions of the box is laid down at a thousand to the
  // unit, for chords as fine as its curves want, and scaled to the box
  const unit = bounding ? 1000 : url.scale;
  const polys: number[][] = [];
  let rule: FillRule | null = null;
  // the `<clipPath>`'s own transform, and each shape's within it, in its
  // user units (CSS Masking 1, 8.2): a polygon of a hundred units scaled by
  // `scale(0.01)` into a box's fractions was a hundred boxes wide
  const own = clipTransformOf(source);
  for (const child of source.children) {
    if (!(child as Element).attribs) continue;
    const el = child as Element;
    const d = clipShapeData(el);
    if (!d) continue;
    const read = pathPolygons(d, unit);
    if (!read) continue;
    rule ??= /evenodd/i.test(el.attribs['clip-rule'] ?? el.attribs.style ?? '')
      ? 'evenodd'
      : 'nonzero';
    const shape = svgTransformMatrix(el.attribs.transform ?? '');
    const m = own && shape ? multiply(own, shape) : (own ?? shape);
    for (const poly of read) {
      if (m) {
        for (let i = 0; i + 1 < poly.length; i += 2) {
          const x = poly[i];
          const y = poly[i + 1];
          poly[i] = m[0] * x + m[2] * y + m[4] * unit;
          poly[i + 1] = m[1] * x + m[3] * y + m[5] * unit;
        }
      }
      if (bounding) {
        for (let i = 0; i + 1 < poly.length; i += 2) {
          poly[i] = (poly[i] / unit) * w;
          poly[i + 1] = (poly[i + 1] / unit) * h;
        }
      }
      polys.push(poly);
    }
  }
  return { polys, rule: rule ?? 'nonzero' };
}

/** A `<clipPath>`'s shape as path data in its user units; null for an
 *  element that is no shape. */
function clipShapeData(el: Element): string | null {
  const a = el.attribs;
  const n = (name: string): number => Number.parseFloat(a[name] ?? '0') || 0;
  switch (el.name.toLowerCase()) {
    case 'path':
      return a.d ?? null;
    case 'rect': {
      const [x, y, width, height] = [n('x'), n('y'), n('width'), n('height')];
      if (!(width > 0 && height > 0)) return null;
      return `M${x} ${y}h${width}v${height}h${-width}z`;
    }
    case 'circle':
    case 'ellipse': {
      const [cx, cy] = [n('cx'), n('cy')];
      const rx = el.name.toLowerCase() === 'circle' ? n('r') : n('rx');
      const ry = el.name.toLowerCase() === 'circle' ? n('r') : n('ry');
      if (!(rx > 0 && ry > 0)) return null;
      return (
        `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}` +
        `A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}z`
      );
    }
    case 'polygon':
    case 'polyline': {
      const nums = (a.points ?? '')
        .trim()
        .split(/[\s,]+/)
        .filter(Boolean);
      if (nums.length < 6) return null;
      return `M${nums.slice(0, 2).join(' ')}L${nums.slice(2).join(' ')}z`;
    }
    default:
      return null;
  }
}

/** Whether a polygon encloses anything: not where every vertex is on one
 *  line, one vertex or two among them. Its area is no test, since a bow
 *  tie's two halves wind opposite ways and come to none. */
function encloses(points: readonly number[]): boolean {
  const [x0, y0] = points;
  let dx = 0;
  let dy = 0;
  for (let i = 2; i + 1 < points.length; i += 2) {
    const ex = points[i] - x0;
    const ey = points[i + 1] - y0;
    if (dx === 0 && dy === 0) {
      dx = ex;
      dy = ey;
    } else if (Math.abs(dx * ey - dy * ex) > 1e-9 * (dx * dx + dy * dy)) {
      return true;
    }
  }
  return false;
}

/** Corners, or null where every one of them is square. */
function roundedOf(c: Corners): Corners | null {
  for (let i = 0; i < 4; i += 1) if (c.x[i] > 0 && c.y[i] > 0) return c;
  return null;
}

/**
 * Whether a point of the document is in what a box's `clip-path` leaves of
 * it: what a hit test asks, since nothing the path cuts away — of the box
 * or of anything in it — is under a pointer (`deepestAt`).
 */
export function inClipPath(box: Box, x: number, y: number): boolean {
  const { rect, radii, polygons, rule } = clipPathOf(box, DOCUMENT);
  const right = rect.x + rect.w;
  const bottom = rect.y + rect.h;
  if (x < rect.x || x >= right || y < rect.y || y >= bottom) return false;
  if (polygons) return inPolygons(polygons, rule, x, y);
  return !radii || inCorners(rect, radii, x, y);
}

/** Whether a point inside a rectangle is inside its corners' curves too:
 *  each corner is a quarter of an ellipse about a centre its radii in from
 *  the two edges. */
function inCorners(
  rect: { x: number; y: number; w: number; h: number },
  radii: Corners,
  x: number,
  y: number,
): boolean {
  const right = rect.x + rect.w;
  const bottom = rect.y + rect.h;
  for (let i = 0; i < 4; i += 1) {
    const rx = radii.x[i];
    const ry = radii.y[i];
    if (!(rx > 0 && ry > 0)) continue;
    const onLeft = i === 0 || i === 3;
    const cx = onLeft ? rect.x + rx : right - rx;
    const cy = i < 2 ? rect.y + ry : bottom - ry;
    if (onLeft ? x >= cx : x <= cx) continue;
    if (i < 2 ? y >= cy : y <= cy) continue;
    const dx = (x - cx) / rx;
    const dy = (y - cy) / ry;
    if (dx * dx + dy * dy > 1) return false;
  }
  return true;
}

/**
 * Whether a point is inside a polygon, its vertices `x, y` by turns: where
 * a ray from it to the right crosses the edges a number of times other than
 * none — counting each by the way it crosses, under `nonzero`, and each
 * once, under `evenodd`. An edge's bottom end is in it and its top end not,
 * so a ray through a vertex counts the two edges there once.
 */
function inPolygons(
  polygons: readonly (readonly number[])[],
  rule: 'nonzero' | 'evenodd',
  x: number,
  y: number,
): boolean {
  // every subpath's edges count toward one winding, as they fill as one
  let winding = 0;
  for (const points of polygons) {
    const n = points.length;
    for (let i = 0; i < n; i += 2) {
      const ax = points[i];
      const ay = points[i + 1];
      const bx = points[(i + 2) % n];
      const by = points[(i + 3) % n];
      if (ay <= y === by <= y) continue;
      // where the edge is at the point's height, and the point left of it
      const at = ax + ((y - ay) / (by - ay)) * (bx - ax);
      if (x < at) winding += by > ay ? 1 : -1;
    }
  }
  return rule === 'evenodd' ? winding % 2 !== 0 : winding !== 0;
}

/**
 * Whether a point of the document is in the part of a box its `clip` shows
 * (CSS 2.1 11.1.2) — anywhere, for a box that is cut to none: what a hit
 * test asks, since what the clip cuts away is not drawn (`deepestAt`). What
 * it cuts away is the box and what is painted with it: all the box holds
 * where it is a stacking context (`stacksLayers`), and elsewhere all but a
 * fixed box, which the context around it paints under no clip
 * (`clipsFor`). Chrome cuts that one too.
 */
export function inClip(box: Box, x: number, y: number): boolean {
  if (!box.outOfFlow || !box.style.clip) return true;
  const rect = clipOf(box, DOCUMENT);
  return (
    x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h
  );
}

/**
 * The part of the document a box shows through, in the document's own
 * pixels, or null where nothing cuts it: the `clip` it is cut to (CSS 2.1
 * 11.1.2), and the clips of the boxes it is under — each that clips its
 * overflow or is cut to a `clip` of its own, from its containing block up
 * (11.1.1), so an absolute box is outside a box that clips where its
 * containing block is, and a fixed one outside them all. And every
 * `clip-path` from the box up, its own among them: a path cuts all its
 * element holds, whatever that is positioned from (CSS Masking 1, 5.1) —
 * to the rectangle a path's shape is, its corners left square. A rectangle
 * of no area where none of it shows. Painting cuts what it draws as it
 * walks down; this is for what is not painted here and has to be cut all
 * the same, a control's widget (`controlRectsOf`).
 */
export function clipAround(box: Box, scale = 1): Rect | null {
  const space: ClipSpace = { originX: 0, originY: 0, scale, damage: null };
  let x0 = -Infinity;
  let y0 = -Infinity;
  let x1 = Infinity;
  let y1 = Infinity;
  let cut = false;
  const under = (rect: { x: number; y: number; w: number; h: number }) => {
    cut = true;
    x0 = Math.max(x0, rect.x);
    y0 = Math.max(y0, rect.y);
    x1 = Math.min(x1, rect.x + rect.w);
    y1 = Math.min(y1, rect.y + rect.h);
  };
  if (box.outOfFlow && box.style.clip) under(clipOf(box, space));
  // what holds a box, as clips go: its parent, or out of the flow its
  // containing block, and the boxes between them do not clip it
  const holder = (inner: Box): Box | null =>
    inner.outOfFlow ? containingBlockOf(inner) : inner.parent;
  for (let outer = holder(box); outer; outer = holder(outer)) {
    if (outer.outOfFlow && outer.style.clip) under(clipOf(outer, space));
    if (clipsOverflow(outer)) under(clipEdge(outer, space).rect);
  }
  // up to a box in the top layer, which nothing around it cuts
  for (let at: Box | null = box; at; at = at.topLayer ? null : at.parent) {
    if (pathClips(at)) under(clipPathOf(at, space).rect);
  }
  if (!cut) return null;
  return {
    x: x0,
    y: y0,
    width: Math.max(0, x1 - x0),
    height: Math.max(0, y1 - y0),
  };
}

/** The nearest box around `box` whose clip cuts it, as `clipAround` goes
 *  from it: null where none does. */
export function clipperOf(box: Box): Box | null {
  const holder = (inner: Box): Box | null =>
    inner.outOfFlow ? containingBlockOf(inner) : inner.parent;
  for (let outer = holder(box); outer; outer = holder(outer)) {
    if ((outer.outOfFlow && outer.style.clip) || clipsOverflow(outer)) {
      return outer;
    }
  }
  return null;
}

/** A length of an `IntersectionObserver`'s margins: CSS pixels, or a
 *  percentage of the rectangle it grows. */
export interface MarginLength {
  value: number;
  percent: boolean;
}

/**
 * What cuts a box short of an `IntersectionObserver`'s root (Intersection
 * Observer, "compute the intersection"), each rectangle with the box whose
 * own coordinates it is in, so a matrix around it can be taken into
 * account: what `clipAround` cuts the box to — its `clip`, each box from
 * its containing block up that clips its overflow or is cut to a `clip`,
 * and every `clip-path` from the box up — as far as `root`, which is left
 * out: its own clip is the observer's root rectangle, where it clips its
 * overflow (`overflowClipRect`). A box that scrolls has its clip grown by
 * `margin`, the observer's `scrollMargin`, top, right, bottom and left.
 * Null where `root` is no box `box` is in by containing blocks, as a box
 * fixed to the viewport is in none.
 */
export function intersectionClips(
  box: Box,
  root: Box | null,
  scale: number,
  margin: readonly MarginLength[] | null,
  /** Whether the box's own clip path counts: not for a lazy image, which
   *  has no size, and so a clip path of no area, until it has loaded */
  own = true,
): { rect: Rect; at: Box }[] | null {
  const space: ClipSpace = { originX: 0, originY: 0, scale, damage: null };
  const clips: { rect: Rect; at: Box }[] = [];
  const under = (
    r: { x: number; y: number; w: number; h: number },
    at: Box,
    grow: boolean,
  ): void => {
    let { x, y, w, h } = r;
    if (grow && margin) {
      const len = (m: MarginLength, of: number) =>
        m.percent ? (m.value / 100) * of : m.value * scale;
      const [t, ri, b, l] = margin.map((m, i) => len(m, i % 2 ? r.w : r.h));
      x -= l;
      y -= t;
      w += l + ri;
      h += t + b;
    }
    clips.push({ rect: { x, y, width: w, height: h }, at });
  };
  if (box.outOfFlow && box.style.clip) under(clipOf(box, space), box, false);
  const holder = (inner: Box): Box | null =>
    inner.outOfFlow ? containingBlockOf(inner) : inner.parent;
  let reached = !root;
  for (let outer = holder(box); outer; outer = holder(outer)) {
    if (outer === root) {
      reached = true;
      break;
    }
    if (outer.outOfFlow && outer.style.clip) {
      under(clipOf(outer, space), outer, false);
    }
    if (clipsOverflow(outer) && !scrollingTable(outer)) {
      under(clipEdge(outer, space).rect, outer, scrolls(outer.style));
    }
  }
  if (!reached) return null;
  // up to a box in the top layer, which nothing around it cuts
  for (let at: Box | null = box; at && at !== root;) {
    if (pathClips(at) && (own || at !== box)) {
      // a clip path that encloses no area shows nothing, though an edge
      // that only meets the root would count (WPT's clip-path: an inset
      // of 1000px is a box's centre)
      // and one on a scroll container around the box is grown by the
      // scroll margin, as its overflow clip is (WPT's
      // scroll-margin-clip-path)
      const r = clipPathOf(at, space).rect;
      const grown = at !== box && scrolls(at.style);
      under(r.w > 0 && r.h > 0 ? r : { ...r, w: -1, h: -1 }, at, grown);
    }
    at = at.topLayer ? null : at.parent;
  }
  return clips;
}

/** A table box whose `overflow` would scroll: no scroll container, since
 *  overflow applies to no table (CSS Overflow 3, 3), so no content clip of
 *  an `IntersectionObserver`'s, as Chromium measures it: its root
 *  rectangle is its border box (WPT's root-is-table-with-overflow-scroll). */
function scrollingTable(box: Box): boolean {
  return box.kind === 'table' && scrolls(box.style);
}

/** Where a box that clips its overflow cuts what it holds, as a rectangle
 *  in the document's coordinates (`clipEdge`); null for one that does not.
 *  An `IntersectionObserver`'s root rectangle, where its root is one. */
export function overflowClipRect(box: Box, scale: number): Rect | null {
  if (!clipsOverflow(box) || scrollingTable(box)) return null;
  const space: ClipSpace = { originX: 0, originY: 0, scale, damage: null };
  const r = clipEdge(box, space).rect;
  return { x: r.x, y: r.y, width: r.w, height: r.h };
}

/**
 * The radii of a box's padding edge — its border radii less the borders —
 * for a clip, or null where a rectangle clips the same: padding at least a
 * corner's radius on both of its sides keeps the content box clear of the
 * corner, so only content overflowing it both ways at once could tell them
 * apart. A rounded clip is a mask the size of the window on X11, and a code
 * block — rounded, padded, `overflow: hidden` — had one made for every
 * paint.
 */
function innerRadii(box: Box): Corners | null {
  const corners = cornersOf(box.style, box.width, frameHeight(box));
  if (!corners) return null;
  const inner = insetCorners(
    corners,
    box.borderTop,
    box.borderRight,
    box.borderBottom,
    box.borderLeft,
  );
  const { x, y } = inner;
  if (
    box.padLeft >= x[0] &&
    box.padTop >= y[0] &&
    box.padRight >= x[1] &&
    box.padTop >= y[1] &&
    box.padRight >= x[2] &&
    box.padBottom >= y[2] &&
    box.padLeft >= x[3] &&
    box.padBottom >= y[3]
  ) {
    return null;
  }
  return inner;
}

/** The corners of a box's content edge, inside its borders and padding;
 *  null where every one of them is square. */
export function contentCorners(box: Box): Corners | null {
  const corners = cornersOf(box.style, box.width, frameHeight(box));
  if (!corners) return null;
  const inner = insetCorners(
    corners,
    box.borderTop + box.padTop,
    box.borderRight + box.padRight,
    box.borderBottom + box.padBottom,
    box.borderLeft + box.padLeft,
  );
  for (let i = 0; i < 4; i += 1) {
    if (inner.x[i] > 0 && inner.y[i] > 0) return inner;
  }
  return null;
}

/** A box's corners in pixels: each one's horizontal and vertical radius,
 *  from the top left, and the shape each is drawn in where one is not
 *  round (`corner-shape`), which every edge made from them keeps. */
export interface Corners {
  x: [number, number, number, number];
  y: [number, number, number, number];
  shape?: CornerShapes;
  /** Where these are a shaped edge moved in or out of the box's own — its
   *  padding edge, a shadow's spread — the edge it was moved from and by
   *  how much at each corner (`CornerEdge`), which is what the curve is
   *  drawn from: `x` and `y` are then only near what is drawn. */
  edge?: CornerEdge;
}

/**
 * A shaped edge moved from the edge a box's radii shape: those radii, `x`
 * and `y`, and how far in each corner moved across, `dx`, and down, `dy`
 * — out where negative. A shaped corner does not stay the same shape at
 * smaller radii as it is moved in: the curve moves along its own normals,
 * as a border of one width round it does (CSS Borders 4, 3.9.4), so the
 * curve is worked out from the edge it came from (`offsetCorner`).
 */
export interface CornerEdge {
  x: readonly number[];
  y: readonly number[];
  dx: readonly number[];
  dy: readonly number[];
}

/** `c`'s edge moved by `ax` across and `ay` down at each corner, from the
 *  edge `c` was moved from where it was: none where neither has moved, so
 *  a padding edge with no border inside it is the box's own curve. */
function movedEdge(
  c: Corners,
  ax: readonly number[],
  ay: readonly number[],
): CornerEdge | undefined {
  const e = c.edge;
  if (!e) {
    if (ax.every((d) => d === 0) && ay.every((d) => d === 0)) return undefined;
    return { x: c.x.slice(), y: c.y.slice(), dx: ax, dy: ay };
  }
  return {
    x: e.x,
    y: e.y,
    dx: e.dx.map((d, i) => d + ax[i]),
    dy: e.dy.map((d, i) => d + ay[i]),
  };
}

/** The corners of an outline's ring where they are shaped, by the style
 *  the ring is painted in (`paintOutline`): its curves moved out of the
 *  box's, as no radii of its own can draw them. */
const RING_CORNERS = new WeakMap<ComputedStyle, Corners>();

/** How much of a distance in or out each of a shaped corner's radii moves
 *  by (`cornerInset`): 1 for round. Out, no more than twice as far, since
 *  a corner near square is the box's corner whatever its radius. */
function shapedBy(c: Corners, i: number, outward: boolean): number {
  const k = c.shape ? c.shape[i] : 1;
  if (k === 1) return 1;
  const f = cornerInset(k);
  return outward ? Math.min(2, f) : f;
}

/**
 * The radii of a box's corners in pixels (CSS Backgrounds 3, 5.1): a
 * percentage is of the box's width across and of its height down, a corner
 * with either radius nought is square, and where the two on a side would
 * overlap all eight are reduced together (5.5) — which is what makes `50%`
 * an ellipse and `calc(infinity * 1px)` a pill. Null where every corner is
 * square, which is almost every box and the first thing asked.
 */
export function cornersOf(
  style: ComputedStyle,
  w: number,
  h: number,
): Corners | null {
  // a border drawn as a shape takes the corners as square, whatever its
  // radii (CSS Borders 4, 7.5.1)
  if (style.borderShape) return null;
  const ring = RING_CORNERS.get(style);
  if (ring) return ring;
  const across = style.borderRadius;
  const down = style.borderRadiusY;
  if (
    down === null &&
    across[0] === 0 &&
    across[1] === 0 &&
    across[2] === 0 &&
    across[3] === 0
  ) {
    return null;
  }
  const corners = cornersFor(across, down, w, h, w, h);
  if (corners && style.cornerShape !== ROUND_CORNERS) {
    corners.shape = style.cornerShape;
  }
  return corners;
}

/**
 * Radii as corners in pixels: each a length or a percentage of a box `w`
 * by `h`, across and down, and all of them reduced together where two on a
 * side of the rectangle they round — `fitW` by `fitH`, which for a
 * `border-radius` is that box, and for a `clip-path`'s `round` is the
 * rectangle inside it — would overlap. Null where every corner is square.
 */
export function cornersFor(
  across: readonly Len[],
  down: readonly Len[] | null,
  w: number,
  h: number,
  fitW: number,
  fitH: number,
): Corners | null {
  const vertical = down ?? across;
  const x: Corners['x'] = [0, 0, 0, 0];
  const y: Corners['y'] = [0, 0, 0, 0];
  let rounded = false;
  for (let i = 0; i < 4; i += 1) {
    const rx = resolve(across[i], w);
    const ry = resolve(vertical[i], h);
    if (!(rx > 0 && ry > 0)) continue;
    x[i] = rx;
    y[i] = ry;
    rounded = true;
  }
  if (!rounded) return null;
  let f = 1;
  const fit = (side: number, sum: number): void => {
    if (sum > side) f = Math.min(f, Math.max(0, side) / sum);
  };
  fit(fitW, x[0] + x[1]);
  fit(fitH, y[1] + y[2]);
  fit(fitW, x[2] + x[3]);
  fit(fitH, y[3] + y[0]);
  if (f < 1) {
    for (let i = 0; i < 4; i += 1) {
      x[i] *= f;
      y[i] *= f;
    }
  }
  return { x, y };
}

/** The corners of an edge inside a box's outer one — its padding edge,
 *  inside its borders: each radius less the width of the border across it
 *  (CSS Backgrounds 3, 5.2), and square where that leaves none. A shaped
 *  corner loses its own share of the width (`shapedBy`), so a bevel's
 *  border is as thick across the corner as along its sides. */
export function insetCorners(
  c: Corners,
  top: number,
  right: number,
  bottom: number,
  left: number,
): Corners {
  if (c.shape) {
    const f = [0, 1, 2, 3].map((i) => shapedBy(c, i, false));
    const edge = movedEdge(
      c,
      [left, right, right, left],
      [top, top, bottom, bottom],
    );
    return {
      edge,
      x: [
        Math.max(0, c.x[0] - left * f[0]),
        Math.max(0, c.x[1] - right * f[1]),
        Math.max(0, c.x[2] - right * f[2]),
        Math.max(0, c.x[3] - left * f[3]),
      ],
      y: [
        Math.max(0, c.y[0] - top * f[0]),
        Math.max(0, c.y[1] - top * f[1]),
        Math.max(0, c.y[2] - bottom * f[2]),
        Math.max(0, c.y[3] - bottom * f[3]),
      ],
      shape: c.shape,
    };
  }
  const x: Corners['x'] = [
    Math.max(0, c.x[0] - left),
    Math.max(0, c.x[1] - right),
    Math.max(0, c.x[2] - right),
    Math.max(0, c.x[3] - left),
  ];
  const y: Corners['y'] = [
    Math.max(0, c.y[0] - top),
    Math.max(0, c.y[1] - top),
    Math.max(0, c.y[2] - bottom),
    Math.max(0, c.y[3] - bottom),
  ];
  return { x, y };
}

/** How far along a quarter ellipse's radius its Bézier handles reach. */
const KAPPA = 0.5522847498307936;

/**
 * Whether `roundRect` draws these corners as CSS has them: every one a
 * circle, and none more than half the shorter side — the Cocoa context's
 * clamps each corner to that on its own, where CSS reduces them together.
 */
function circlesFit(c: Corners, w: number, h: number): boolean {
  // a shaped corner is no circle's
  if (c.shape) return false;
  const [a, b, d, e] = c.x;
  const [p, q, r, t] = c.y;
  return (
    a === p &&
    b === q &&
    d === r &&
    e === t &&
    Math.max(a, b, d, e) <= Math.min(w, h) / 2
  );
}

/** Whether the context builds a path of curves, as both backends' do. */
function canCurve(ctx: PaintContext): boolean {
  return !!(ctx.moveTo && ctx.lineTo && ctx.bezierCurveTo && ctx.closePath);
}

/**
 * A rectangle with rounded corners, added to the path being built as a
 * subpath of its own: `roundRect` where its circles fit, which ntk fills
 * quickest, and four curves where they do not — an ellipse, which the
 * Cocoa context's `roundRect` cannot draw at all. `curves` asks for the
 * curves regardless, and `reverse` has them run anticlockwise, which is
 * how a hole is cut in the subpath around it.
 */
function roundedRect(
  ctx: PaintContext,
  x: number,
  y: number,
  w: number,
  h: number,
  c: Corners,
  curves = !circlesFit(c, w, h),
  reverse = false,
): void {
  const [a, b, d, e] = c.x;
  const [p, q, r, t] = c.y;
  if (!curves || !canCurve(ctx)) {
    ctx.roundRect!(x, y, w, h, [
      Math.min(a, p),
      Math.min(b, q),
      Math.min(d, r),
      Math.min(e, t),
    ]);
    return;
  }
  const k = 1 - KAPPA;
  const right = x + w;
  const bottom = y + h;
  const moveTo = ctx.moveTo!.bind(ctx);
  const lineTo = ctx.lineTo!.bind(ctx);
  const curveTo = ctx.bezierCurveTo!.bind(ctx);
  const shape = c.shape;
  if (shape && c.edge) {
    offsetEdge(ctx, x, y, w, h, shape, c.edge, reverse);
    return;
  }
  if (shape) {
    // each corner from where its radius meets the side the path is on to
    // where it meets the next, round its outer point
    const corner = (
      i: number,
      ox: number,
      oy: number,
      ax: number,
      ay: number,
      bx: number,
      by: number,
    ) => shapedCorner(ctx, shape[i], ox, oy, ax, ay, bx, by);
    if (!reverse) {
      moveTo(x + a, y);
      lineTo(right - b, y);
      corner(1, right, y, right - b, y, right, y + q);
      lineTo(right, bottom - r);
      corner(2, right, bottom, right, bottom - r, right - d, bottom);
      lineTo(x + e, bottom);
      corner(3, x, bottom, x + e, bottom, x, bottom - t);
      lineTo(x, y + p);
      corner(0, x, y, x, y + p, x + a, y);
    } else {
      moveTo(x + a, y);
      corner(0, x, y, x + a, y, x, y + p);
      lineTo(x, bottom - t);
      corner(3, x, bottom, x, bottom - t, x + e, bottom);
      lineTo(right - d, bottom);
      corner(2, right, bottom, right - d, bottom, right, bottom - r);
      lineTo(right, y + q);
      corner(1, right, y, right, y + q, right - b, y);
    }
    ctx.closePath!();
    return;
  }
  // by more than a box's radii fitted to it can come to by rounding
  if (
    a + b > w + 0.5 ||
    e + d > w + 0.5 ||
    p + t > h + 0.5 ||
    q + r > h + 0.5
  ) {
    pastItsBox(ctx, x, y, w, h, c, reverse);
    return;
  }
  if (!reverse) {
    moveTo(x + a, y);
    lineTo(right - b, y);
    curveTo(right - b * k, y, right, y + q * k, right, y + q);
    lineTo(right, bottom - r);
    curveTo(right, bottom - r * k, right - d * k, bottom, right - d, bottom);
    lineTo(x + e, bottom);
    curveTo(x + e * k, bottom, x, bottom - t * k, x, bottom - t);
    lineTo(x, y + p);
    curveTo(x, y + p * k, x + a * k, y, x + a, y);
  } else {
    moveTo(x + a, y);
    curveTo(x + a * k, y, x, y + p * k, x, y + p);
    lineTo(x, bottom - t);
    curveTo(x, bottom - t * k, x + e * k, bottom, x + e, bottom);
    lineTo(right - d, bottom);
    curveTo(right - d * k, bottom, right, bottom - r * k, right, bottom - r);
    lineTo(right, y + q);
    curveTo(right, y + q * k, right - b * k, y, right - b, y);
  }
  ctx.closePath!();
}

/**
 * A rounded rectangle as `roundedRect` lays it down, as a polygon of points
 * from its top left: what reads a box's corners as a shape rather than
 * drawing them, a float's area (`float-shape.ts`), takes a shaped corner
 * from here, so the two cannot come apart. Each curve is cut into lines a
 * pixel or so long, and no fewer than eight.
 */
export function roundedPolygon(
  x: number,
  y: number,
  w: number,
  h: number,
  c: Corners,
): number[] {
  const subpaths: number[][] = [];
  let out: number[] = [];
  let px = x;
  let py = y;
  const to = (ax: number, ay: number): void => {
    out.push(ax, ay);
    px = ax;
    py = ay;
  };
  const path = {
    moveTo(ax: number, ay: number): void {
      out = [];
      subpaths.push(out);
      to(ax, ay);
    },
    lineTo: to,
    bezierCurveTo(
      c1x: number,
      c1y: number,
      c2x: number,
      c2y: number,
      ex: number,
      ey: number,
    ): void {
      const reach =
        Math.hypot(c1x - px, c1y - py) + Math.hypot(ex - c2x, ey - c2y);
      const n = Math.min(256, Math.max(8, Math.ceil(reach)));
      const sx = px;
      const sy = py;
      for (let k = 1; k <= n; k += 1) {
        const t = k / n;
        const u = 1 - t;
        const a = u * u * u;
        const b = 3 * u * u * t;
        const d = 3 * u * t * t;
        const e = t * t * t;
        out.push(
          a * sx + b * c1x + d * c2x + e * ex,
          a * sy + b * c1y + d * c2y + e * ey,
        );
      }
      px = ex;
      py = ey;
    },
    closePath(): void {},
  };
  roundedRect(path as unknown as PaintContext, x, y, w, h, c, true);
  if (subpaths.length < 2) return subpaths[0] ?? [];
  // a moved edge is the rectangle and each corner's region cut out of it
  // (`offsetEdge`): the region holds the rectangle's corner, and its other
  // points, from the side before the corner to the side after, are that
  // corner in one outline
  const corners: Pt[] = [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ];
  // how far a point is from the side before each corner, clockwise
  const before = [
    (p: Pt) => Math.abs(p[0] - x),
    (p: Pt) => Math.abs(p[1] - y),
    (p: Pt) => Math.abs(p[0] - x - w),
    (p: Pt) => Math.abs(p[1] - y - h),
  ];
  const spliced: (Pt[] | null)[] = [null, null, null, null];
  for (const sub of subpaths.slice(1)) {
    const pts: Pt[] = [];
    for (let k = 0; k + 1 < sub.length; k += 2) pts.push([sub[k], sub[k + 1]]);
    for (let i = 0; i < 4; i += 1) {
      const isCorner = (q: Pt): boolean =>
        Math.abs(q[0] - corners[i][0]) < 1e-6 &&
        Math.abs(q[1] - corners[i][1]) < 1e-6;
      const at = pts.findIndex(isCorner);
      if (at < 0) continue;
      // the corner, which a closed region can hold twice, is no part of it
      const rest = [...pts.slice(at + 1), ...pts.slice(0, at)].filter(
        (q) => !isCorner(q),
      );
      if (rest.length && before[i](rest[0]) > before[i](rest[rest.length - 1]))
        rest.reverse();
      spliced[i] = rest;
      break;
    }
  }
  const outline: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    for (const [qx, qy] of spliced[i] ?? [corners[i]]) outline.push(qx, qy);
  }
  return outline;
}

/**
 * A rounded rectangle whose curves reach past it, as `roundedRect` adds one:
 * a padding edge's radius is the border's less the border's width (CSS
 * Backgrounds 3, 5.2), which leaves a corner as wide as the border box where
 * the corner beside it has none, and the padding box is narrower by the
 * border across. What is inside is the rectangle and inside each curve,
 * so each curve is laid down in short lines with every point kept in the
 * rectangle: a point past a side is on it. As curves, the path ran past the
 * rectangle, and a background clipped to the padding box was drawn in the
 * border beside it (WPT's background-clip-padding-box-with-border-radius-003).
 */
function pastItsBox(
  ctx: PaintContext,
  x: number,
  y: number,
  w: number,
  h: number,
  c: Corners,
  reverse: boolean,
): void {
  const [a, b, d, e] = c.x;
  const [p, q, r, t] = c.y;
  const right = x + w;
  const bottom = y + h;
  // each corner's centre, its radii, and the turn its curve starts at,
  // clockwise from the top-left corner's left end
  const corners: [number, number, number, number, number][] = [
    [x + a, y + p, a, p, Math.PI],
    [right - b, y + q, b, q, Math.PI * 1.5],
    [right - d, bottom - r, d, r, 0],
    [x + e, bottom - t, e, t, Math.PI / 2],
  ];
  const order = reverse ? [0, 3, 2, 1] : [0, 1, 2, 3];
  let first = true;
  for (const i of order) {
    const [cx, cy, rx, ry, from] = corners[i];
    const steps = Math.min(64, Math.max(4, Math.ceil(Math.max(rx, ry) / 4)));
    for (let s = 0; s <= steps; s += 1) {
      const turn = from + (((reverse ? steps - s : s) / steps) * Math.PI) / 2;
      const px = Math.min(right, Math.max(x, cx + rx * Math.cos(turn)));
      const py = Math.min(bottom, Math.max(y, cy + ry * Math.sin(turn)));
      if (first) ctx.moveTo!(px, py);
      else ctx.lineTo!(px, py);
      first = false;
    }
  }
  ctx.closePath!();
}

/** How far a point is from a segment. */
function toSegment(x: number, y: number, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l = dx * dx + dy * dy;
  const t = l
    ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l))
    : 0;
  return Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y);
}

/** How far the one cubic `shapedCorner` draws a corner of shape `k` with
 *  strays from its superellipse, as a share of its radius, by `k`. */
const CUBIC_STRAY = new Map<number, number>();

/**
 * How far from its superellipse the cubic through a corner's ends, along
 * its tangents there and through where it crosses the diagonal, comes, as
 * a share of the corner's radius: a few ten-thousandths for a round or a
 * scoop corner, and a hundredth for a squircle or `superellipse(-0.3)`,
 * which at a radius of 200px is two pixels off the curve (WPT's
 * render-corner-shape). Worked out once a shape, in the corner's unit
 * square, by sampling both.
 */
function cubicStray(k: number): number {
  let stray = CUBIC_STRAY.get(k);
  if (stray !== undefined) return stray;
  const reach = cornerReach(k);
  const c = k > 0 ? (4 - 8 * reach) / 3 : (8 * reach - 4) / 3;
  const n = 2 ** Math.abs(k);
  // O at the origin, A at (0, 1), B at (1, 0); the handles towards O on a
  // convex curve and towards the inner point (1, 1) on a concave one
  const h = k > 0 ? 0 : 1;
  const curve: Pt[] = [];
  for (let s = 0; s <= 256; s += 1) {
    const turn = ((s / 256) * Math.PI) / 2;
    const sin = Math.sin(turn) ** (2 / n);
    const cos = Math.cos(turn) ** (2 / n);
    curve.push(k > 0 ? [1 - cos, 1 - sin] : [sin, cos]);
  }
  stray = 0;
  for (let s = 1; s < 64; s += 1) {
    const t = s / 64;
    const m = 1 - t;
    // A, A + c(H − A), B + c(H − B), B
    const x =
      3 * m * m * t * (c * h) + 3 * m * t * t * (1 + c * (h - 1)) + t ** 3;
    const y =
      m ** 3 + 3 * m * m * t * (1 + c * (h - 1)) + 3 * m * t * t * (c * h);
    let near = Infinity;
    for (let i = 1; i < curve.length; i += 1) {
      near = Math.min(near, toSegment(x, y, curve[i - 1], curve[i]));
    }
    stray = Math.max(stray, near);
  }
  CUBIC_STRAY.set(k, stray);
  return stray;
}

/**
 * A corner of shape `k` added to the path (CSS Borders 4, 3.9), from A,
 * where the path is, to B, round its outer point O: a line for a bevel,
 * two for the square corner and for the notch, which goes through the
 * corner's inner point; one cubic where the superellipse is near enough
 * one — through its ends, along its tangents there, and through the point
 * it crosses the corner's diagonal at — which is within a quarter pixel of
 * it at the corner's radius (`cubicStray`), and chords of the curve itself
 * where it is not: close to square or to a notch, and a large corner of
 * most shapes but round and scoop.
 */
function shapedCorner(
  ctx: PaintContext,
  k: number,
  ox: number,
  oy: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): void {
  const lineTo = ctx.lineTo!.bind(ctx);
  // a corner with no radius one way is square, whatever its shape
  const square = (ax === ox && ay === oy) || (bx === ox && by === oy);
  if (square || k === Infinity) {
    lineTo(ox, oy);
    lineTo(bx, by);
    return;
  }
  // the corner's inner point, the far corner of its square from O
  const ix = ax + bx - ox;
  const iy = ay + by - oy;
  if (k === -Infinity) {
    lineTo(ix, iy);
    lineTo(bx, by);
    return;
  }
  if (k === 0) {
    lineTo(bx, by);
    return;
  }
  const reach = cornerReach(k);
  // the handles: towards the outer point on a convex curve, and on a
  // concave one along the sides, towards the inner point
  const c = k > 0 ? (4 - 8 * reach) / 3 : (8 * reach - 4) / 3;
  const radius = Math.max(
    Math.hypot(ax - ox, ay - oy),
    Math.hypot(bx - ox, by - oy),
  );
  if (c >= 0 && c <= 1 && cubicStray(k) * radius <= 0.25) {
    const [hx, hy] = k > 0 ? [ox, oy] : [ix, iy];
    ctx.bezierCurveTo!(
      ax + c * (hx - ax),
      ay + c * (hy - ay),
      bx + c * (hx - bx),
      by + c * (hy - by),
      bx,
      by,
    );
    return;
  }
  // the curve in the corner's square, u along O to A and v along O to B:
  // |1 − u|ⁿ + |1 − v|ⁿ = 1 convex, |u|ⁿ + |v|ⁿ = 1 concave
  const n = 2 ** Math.abs(k);
  const steps = Math.max(8, Math.min(48, Math.ceil(radius / 2)));
  for (let s = 1; s < steps; s += 1) {
    const turn = ((s / steps) * Math.PI) / 2;
    const sin = Math.sin(turn) ** (2 / n);
    const cos = Math.cos(turn) ** (2 / n);
    const u = k > 0 ? 1 - sin : cos;
    const v = k > 0 ? 1 - cos : sin;
    lineTo(
      ox + u * (ax - ox) + v * (bx - ox),
      oy + u * (ay - oy) + v * (by - oy),
    );
  }
  // ending on B itself: cos(π/2) is 6e-17 and no 0, which raised to the
  // 2/n of a curve near square or near a notch is 1, and the run ended at
  // the corner's outer or inner point (WPT's superellipse(-100))
  lineTo(bx, by);
}

type Pt = [number, number];

/** The way along each corner's first side from its outer point, the way
 *  across to its second, and which of the corner's radii and of its
 *  edge's moves lie along each: the top left, top right, bottom right and
 *  bottom left, each run clockwise. */
const CORNER_AXES: readonly {
  along: Pt;
  across: Pt;
  /** whether the radius along `along` is the corner's down one */
  down: boolean;
}[] = [
  { along: [0, 1], across: [1, 0], down: true },
  { along: [-1, 0], across: [0, 1], down: false },
  { along: [0, -1], across: [-1, 0], down: true },
  { along: [1, 0], across: [0, -1], down: false },
];

/**
 * A shaped edge moved in or out of the one its box's radii shape
 * (`CornerEdge`), added to the path: the rectangle `x, y, w, h` the edge
 * is moved to, and in it, run the other way round, each corner's region
 * outside its curve (`offsetCorner`) cut to the rectangle — which takes
 * the region away under either fill rule, as the reference construction
 * clips each corner out of the rectangle. A concave corner's curve moved
 * far in can run outside the rectangle while what it cuts off crosses
 * it, so the curve alone, cut to the rectangle, is not the edge.
 */
function offsetEdge(
  ctx: PaintContext,
  x: number,
  y: number,
  w: number,
  h: number,
  shape: CornerShapes,
  edge: CornerEdge,
  reverse: boolean,
): void {
  const outer = rectPoints(x, y, w, h);
  const subpath = (points: readonly Pt[]) => {
    ctx.moveTo!(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i += 1) {
      ctx.lineTo!(points[i][0], points[i][1]);
    }
    ctx.closePath!();
  };
  // the rectangle clockwise, or anticlockwise to cut a hole
  subpath(reverse ? [...outer].reverse() : outer);
  for (const cut of cornerRegions(x, y, w, h, shape, edge)) {
    // against the rectangle's way round: clockwise is a positive area
    // here, with y down
    if (signedArea(cut) > 0 !== reverse) cut.reverse();
    subpath(cut);
  }
}

const rectPoints = (x: number, y: number, w: number, h: number): Pt[] => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
];

/** What of a rectangle is outside a moved edge's curve at each corner that
 *  has any (`offsetEdge`). */
function cornerRegions(
  x: number,
  y: number,
  w: number,
  h: number,
  shape: CornerShapes,
  edge: CornerEdge,
): Pt[][] {
  const outer = rectPoints(x, y, w, h);
  const out: Pt[][] = [];
  for (let i = 0; i < 4; i += 1) {
    const a = CORNER_AXES[i];
    const curve = offsetCorner(
      a.down ? edge.x[i] : edge.y[i],
      a.down ? edge.y[i] : edge.x[i],
      a.down ? edge.dx[i] : edge.dy[i],
      a.down ? edge.dy[i] : edge.dx[i],
      outer[i],
      a.along,
      a.across,
      shape[i],
    );
    if (!curve) continue;
    const cut = clipPolygon([...curve, outer[i]], x, y, x + w, y + h);
    if (cut.length < 3 || Math.abs(signedArea(cut)) < 1e-3) continue;
    out.push(cut);
  }
  return out;
}

/**
 * Whether two corners of a moved edge may reach each other: a scoop's
 * border thick for its box, whose inner curves meet across the padding box
 * and leave nothing of it. What two of them take away is counted twice by
 * a fill rule, so such an edge is no hole in another path (`fillRing`).
 */
function cornersMeet({ x, y, width, height }: Rect, c: Corners): boolean {
  if (!c.shape || !c.edge) return false;
  const boxes = cornerRegions(x, y, width, height, c.shape, c.edge).map(
    (points) => {
      const xs = points.map((p) => p[0]);
      const ys = points.map((p) => p[1]);
      return [
        Math.min(...xs),
        Math.min(...ys),
        Math.max(...xs),
        Math.max(...ys),
      ];
    },
  );
  return boxes.some((a, i) =>
    boxes
      .slice(i + 1)
      .some(
        (b) =>
          Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 1e-3 &&
          Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 1e-3,
      ),
  );
}

/** Twice a polygon's signed area, positive where it runs clockwise on a
 *  canvas, y down. */
function signedArea(p: readonly Pt[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i += 1) {
    const [x0, y0] = p[i];
    const [x1, y1] = p[(i + 1) % p.length];
    a += x0 * y1 - x1 * y0;
  }
  return a;
}

/** A polygon cut to a rectangle (Sutherland–Hodgman), whatever its own
 *  shape: what it encloses inside the rectangle. */
function clipPolygon(
  poly: readonly Pt[],
  left: number,
  top: number,
  right: number,
  bottom: number,
): Pt[] {
  const edges: [(p: Pt) => number][] = [
    [(p) => p[0] - left],
    [(p) => right - p[0]],
    [(p) => p[1] - top],
    [(p) => bottom - p[1]],
  ];
  let out: Pt[] = poly.slice();
  for (const [inside] of edges) {
    if (!out.length) break;
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i += 1) {
      const cur = input[i];
      const prev = input[(i + input.length - 1) % input.length];
      const dc = inside(cur);
      const dp = inside(prev);
      if (dc >= 0) {
        if (dp < 0) {
          const t = dp / (dp - dc);
          out.push([
            prev[0] + t * (cur[0] - prev[0]),
            prev[1] + t * (cur[1] - prev[1]),
          ]);
        }
        out.push(cur);
      } else if (dp >= 0) {
        const t = dp / (dp - dc);
        out.push([
          prev[0] + t * (cur[0] - prev[0]),
          prev[1] + t * (cur[1] - prev[1]),
        ]);
      }
    }
  }
  return out;
}

/**
 * The curve of a shaped corner whose edge was moved by `inAcross` and
 * `inAlong` (in where positive) from the corner of radii `rAcross` and
 * `rAlong` it was drawn at, now at `outer`: from the point on its first
 * side to the point on its second, as CSS Borders 4 has a moved corner
 * drawn (3.9.4, the reference construction of WPT's corner-shape
 * rendering): each end moved along the curve's normal at its control
 * point, and the superellipse drawn again between them; an end moved out
 * meets the side it would cross at its tangent. Null where the corner is
 * square.
 */
function offsetCorner(
  rAcross: number,
  rAlong: number,
  inAcross: number,
  inAlong: number,
  outer: Pt,
  along: Pt,
  across: Pt,
  k: number,
): Pt[] | null {
  if (!(rAcross > 0) || !(rAlong > 0) || k === Infinity) return null;
  const at = (p: Pt, ...v: Pt[]): Pt => {
    let px = p[0];
    let py = p[1];
    for (const [vx, vy] of v) {
      px += vx;
      py += vy;
    }
    return [px, py];
  };
  const sc = (v: Pt, f: number): Pt => [v[0] * f, v[1] * f];
  const unit = (v: Pt): Pt => {
    const l = Math.hypot(v[0], v[1]);
    return l ? [v[0] / l, v[1] / l] : v;
  };
  const cross = (a: Pt, b: Pt) => a[0] * b[1] - a[1] * b[0];
  const sub = (a: Pt, b: Pt): Pt => [b[0] - a[0], b[1] - a[1]];
  const meet = (a0: Pt, a1: Pt, b0: Pt, b1: Pt): Pt | null => {
    const da = sub(a0, a1);
    const db = sub(b0, b1);
    const d = cross(da, db);
    if (Math.abs(d) < 1e-6) return null;
    return at(a0, sc(da, cross(sub(a0, b0), db) / d));
  };
  const clamp = (l: number, v: number, u: number) =>
    Math.max(l, Math.min(v, u));
  const origin = at(outer, sc(along, -inAlong), sc(across, -inAcross));
  const start0 = at(origin, sc(along, rAlong));
  const end0 = at(origin, sc(across, rAcross));
  const half = halfCorner(k);
  const cp = clamp(0, half / (Math.SQRT2 - 1) - 1 / Math.SQRT2, 1);
  const diff = clamp(-rAcross, inAlong - inAcross, rAlong);
  if (k <= 0 && (diff === -rAcross || diff === rAlong)) return null;
  let cpStart = cp;
  let cpEnd = cp;
  if (diff !== 0) {
    const delta = Math.sqrt(rAcross ** 2 + rAlong ** 2 - diff ** 2);
    const nx = rAlong * diff + rAcross * delta;
    const ny = -rAcross * diff + rAlong * delta;
    const bevel = (rAcross * ny) / (rAcross * ny + rAlong * nx);
    if (k < 0) cpStart = bevel * (2 * cp);
    else cpStart = 1 - (1 - bevel) * (2 * (1 - cp));
    cpEnd = 2 * cp - cpStart;
  }
  const us = unit([(1 - cpStart) * rAcross, cpStart * rAlong]);
  const ue = unit([cpEnd * rAcross, (1 - cpEnd) * rAlong]);
  const nStart = at([0, 0], sc(along, us[0]), sc(across, us[1]));
  const nEnd = at([0, 0], sc(along, ue[0]), sc(across, ue[1]));
  let start = at(start0, sc(nStart, inAcross));
  let end = at(end0, sc(nEnd, inAlong));
  const tStart: Pt = [nStart[1], -nStart[0]];
  const tEnd: Pt = [-nEnd[1], nEnd[0]];
  let miterStart = start;
  let miterEnd = end;
  if (inAcross < 0) {
    miterStart =
      meet(start, at(start, tStart), at(outer, along), outer) ?? start;
    if (k >= 0) start = miterStart;
  }
  if (inAlong < 0) {
    miterEnd = meet(end, at(end, tEnd), at(outer, across), outer) ?? end;
    if (k >= 0) end = miterEnd;
  }
  const height =
    (end[0] - start[0]) * across[0] + (end[1] - start[1]) * across[1];
  const cornerOut = at(end, sc(across, -height));
  const centre = at(start, sc(across, height));
  const map = (u: number, v: number, c: Pt): Pt =>
    at(c, sc(sub(c, end), u), sc(sub(c, start), v));
  // the curve's parameters, one where it crosses each whole pixel
  const params = (n: number): number[] => {
    const set = new Set([0, 1]);
    const denom = Math.log(1 / n);
    const x0 = Math.min(start[0], end[0]);
    const x1 = Math.max(start[0], end[0]);
    for (let px = x0; px < x1; px += 1) {
      const t = Math.log((px - start[0]) / (end[0] - start[0])) / denom;
      if (t > 0 && t < 1) set.add(t);
    }
    const y0 = Math.min(start[1], end[1]);
    const y1 = Math.max(start[1], end[1]);
    for (let py = y0; py < y1; py += 1) {
      const t = Math.log(1 - (py - start[1]) / (end[1] - start[1])) / denom;
      if (t > 0 && t < 1) set.add(t);
    }
    return [...set].sort((a, b) => a - b);
  };
  let crossing: Pt | null = null;
  if (
    k < 0 &&
    inAcross < 0 &&
    inAlong < 0 &&
    (-inAlong >= rAcross || -inAcross >= rAlong)
  ) {
    crossing = segmentMeet(miterStart, start, miterEnd, end);
  }
  const out: Pt[] = [miterStart];
  if (crossing) out.push(crossing);
  else if (k === -Infinity) out.push(centre);
  else if (k > 0 || k <= -1) {
    const n = 2 ** Math.abs(k);
    const c = k < 0 ? cornerOut : centre;
    for (const t of params(n))
      out.push(map(t ** (1 / n), (1 - t) ** (1 / n), c));
  } else {
    const c = meet(start, at(start, tStart), end, at(end, tEnd)) ?? start;
    for (const t of params(2)) {
      out.push(map(1 - (1 - t) ** 0.5, 1 - t ** 0.5, c));
    }
  }
  out.push(miterEnd);
  return out;
}

/** Where a segment meets a line, either way round (the reference's
 *  `segment_line_intersection`): null where neither does. */
function segmentMeet(a0: Pt, a1: Pt, b0: Pt, b1: Pt): Pt | null {
  const ax = a1[0] - a0[0];
  const ay = a1[1] - a0[1];
  const bx = b1[0] - b0[0];
  const by = b1[1] - b0[1];
  const d = ax * by - ay * bx;
  if (Math.abs(d) < 1e-6) return null;
  const ox = b0[0] - a0[0];
  const oy = b0[1] - a0[1];
  const ta = (ox * by - oy * bx) / d;
  if (ta >= 0 && ta <= 1) return [a0[0] + ta * ax, a0[1] + ta * ay];
  const tb = (ox * ay - oy * ax) / d;
  if (tb >= 0 && tb <= 1) return [b0[0] + tb * bx, b0[1] + tb * by];
  return null;
}

/** Whether a context can clip what follows; the mock backend's cannot. */
function canClip(ctx: PaintContext): boolean {
  return !!(ctx.beginPath && ctx.rect && ctx.clip);
}

/** Clip what follows to a rectangle, rounded where `radii` are: false
 *  where the context cannot clip, and nothing was pushed. */
function pushClip(
  ctx: PaintContext,
  rect: { x: number; y: number; w: number; h: number },
  radii: Corners | null,
): boolean {
  if (!canClip(ctx)) return false;
  ctx.save();
  ctx.beginPath!();
  const w = Math.max(0, rect.w);
  const h = Math.max(0, rect.h);
  if (radii && ctx.roundRect) roundedRect(ctx, rect.x, rect.y, w, h, radii);
  else ctx.rect!(rect.x, rect.y, w, h);
  ctx.clip!();
  return true;
}

/**
 * Whether a child is painted with the positioned boxes, after the flow
 * rather than in it: an absolutely positioned box, and a relatively
 * positioned block, which CSS paints among them in document order (CSS 2.1
 * Appendix E) — a relative box after an absolute one covers it. And a box
 * that is a stacking context unpositioned — under full opacity,
 * filtered, transformed, masked, cut to a path, contained, isolated —
 * which is
 * painted in the
 * layer of the positioned boxes with a `z-index` of 0, in the document's
 * order among them (Appendix E, step 8; CSS Color 4, 3.2), as Chrome,
 * Firefox and Safari paint and hit-test it, block, float and flex item
 * alike: painted whole in its place in the flow, a translucent box went
 * under the text of a block after it that a negative margin drew up over
 * it, and under a relative box before it. An inline-block or an image is
 * one of them as much as a block is, the three engines agreeing again:
 * painted by its line, it went under the text a negative margin drew over
 * it, of its line and of a block after it, and under a positioned box
 * before it. An inline box is painted by its lines, a fragment at a time,
 * but for one an inset moves (`paintsApart`), which goes with the positioned
 * boxes as a block does.
 */
export function layered(parent: Box, child: Box): boolean {
  if (child.outOfFlow) return true;
  // A frame is drawn through its turn, which makes it a stacking context of
  // what it holds, but a writing mode makes no layer of its context's: the
  // frame is painted whole in its root's flow, among the lines, as an
  // inline-block is (`paintFlowLines`). As a layer it went over a positioned
  // box before its root, which Chrome, Firefox and Safari draw over it
  // (WPT's border-spacing-vlr-003).
  if (framed.any && FRAME_ROOTS.has(child)) return false;
  const style = child.style;
  // a flex item with a `z-index` is a stacking context, positioned or not
  // (CSS Flexbox 5.4), and a grid's
  if (parent.kind === 'flex' && typeof style.zIndex === 'number') return true;
  if (
    style.position !== 'relative' &&
    style.position !== 'sticky' &&
    !stacksLayers(child)
  ) {
    return false;
  }
  return child.kind !== 'inline' || paintsApart(child);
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
 * faded inline box a layer: its fade is in the colours of its text, and
 * the fading box is a group it would be faded in a second time. One that
 * names the fade in `will-change` counts, which one in transition or
 * animated does: its opacity crosses 1 with no gathering of the layers
 * (`hoverChange`), and an answer that turned there would leave the box to
 * neither its lines nor its layer.
 */
export function paintsApart(box: Box): boolean {
  if (box.kind !== 'inline' || !laidApart(box.style)) return false;
  for (let at = box.parent; at?.kind === 'inline'; at = at.parent) {
    if (at.style.opacity < 1 || at.style.willChange & WILL_STACK) return false;
  }
  return true;
}

/** The nearest inline box at or around `box` that is painted as a layer
 *  (`paintsApart`): the one what is there goes with. */
export function apartAround(box: Box | null): Box | null {
  for (let at = box; at?.kind === 'inline'; at = at.parent) {
    if (paintsApart(at)) return at;
  }
  return null;
}

/** What one inline box painted as a layer has on a block's lines. */
export interface ApartBox {
  /** The lines with something of it on them. */
  lines: Set<LineBox>;
  /** What else is on those lines. */
  skip: Set<LineText | AtomicPlacement>;
}

/**
 * What the inline boxes on a block's lines that are layers paint of them
 * (`paintsApart`): each box's, by the box, and all of it together, which the
 * block's own paint and the hit test through it leave out.
 */
interface LinesApart {
  skip: Set<LineText | AtomicPlacement>;
  boxes: Map<Box, ApartBox>;
}

/** By the array a block's lines are, where any of them hold such a box:
 *  made as the layers are gathered, so that a box that stops being a layer
 *  in place leaves its lines to the block (`stackLayers`), and again after a
 *  layout, which makes a block's lines new (`stackAfterLayout`). */
const LINES_APART = new WeakMap<readonly LineBox[], LinesApart>();

/** Per tree, by its root box, what `gatherLayers` found to be inline among
 *  the layers, and the lines in `LINES_APART`. */
const APART_LINES = new WeakMap<
  Box,
  { boxes: readonly Box[]; lines: Set<readonly LineBox[]> }
>();

/** The inline boxes the gather has found among the layers, where it is
 *  gathering a whole tree's. */
let gatheringInline: Box[] | null = null;

/** Note the lines of the inline boxes a tree has among its layers. */
function noteApartLines(root: Box, boxes: readonly Box[]): void {
  const was = APART_LINES.get(root);
  if (was) for (const lines of was.lines) LINES_APART.delete(lines);
  const noted = new Set<readonly LineBox[]>();
  for (const box of boxes) {
    const lines = linesAround(box);
    if (!lines || noted.has(lines) || !paintsApart(box)) continue;
    noted.add(lines);
    LINES_APART.set(lines, linesApart(lines));
  }
  if (boxes.length) APART_LINES.set(root, { boxes, lines: noted });
  else if (was) APART_LINES.delete(root);
}

/** What the inline boxes that are layers have on a block's lines. */
function linesApart(lines: readonly LineBox[]): LinesApart {
  const around = new Map<LineText | AtomicPlacement, Box>();
  const boxes = new Map<Box, ApartBox>();
  const on = (owner: Box, line: LineBox): void => {
    const own = boxes.get(owner);
    if (own) own.lines.add(line);
    else boxes.set(owner, { lines: new Set([line]), skip: new Set() });
  };
  for (const line of lines) {
    for (const text of line.texts) {
      const at = text.spans.boxAt?.(text.layoutStart);
      const owner = at ? apartAround(at.parent) : null;
      if (!owner) continue;
      around.set(text, owner);
      on(owner, line);
    }
    for (const placed of line.atomics) {
      const owner = apartAround(placed.box.parent);
      if (!owner) continue;
      around.set(placed, owner);
      on(owner, line);
    }
    for (const edge of line.edges ?? []) {
      const owner = apartAround(edge.box);
      if (owner) on(owner, line);
    }
  }
  for (const [owner, own] of boxes) {
    for (const line of own.lines) {
      placesOn(line, (item) => {
        if (around.get(item) !== owner) own.skip.add(item);
      });
    }
  }
  return { skip: new Set(around.keys()), boxes };
}

/** What of a block's lines the hit test leaves to the inline boxes that are
 *  layers (`LinesApart`), which it enters in their turn. */
export function apartFromLines(
  lines: readonly LineBox[],
): ReadonlySet<LineText | AtomicPlacement> | undefined {
  return LINES_APART.get(lines)?.skip;
}

/** What an inline box that is a layer has on its block's lines. */
export function apartOf(box: Box): ApartBox | undefined {
  if (!paintsApart(box)) return undefined;
  const lines = linesAround(box);
  return lines ? LINES_APART.get(lines)?.boxes.get(box) : undefined;
}

/** Paint what an inline box that is a layer has on its block's lines, at
 *  its turn among the layers. */
function paintApart(ctx: PaintContext, box: Box, options: PaintOptions): void {
  if (!apartOf(box)) return;
  let block = box.parent;
  while (block && block.kind === 'inline') block = block.parent;
  if (!block) return;
  // what it has on the lines, through its filter, which comes before its
  // clip and its mask (CSS Masking 1, 1.1)
  const drawn = (on: PaintContext, at: PaintOptions): void => {
    const colour = box.style.filter && colourOf(box.style.filter);
    if (runsOverPixels(colour)) {
      const kept = filteredFor(on, box, at, null, colour!, false, (to, there) =>
        paintLines(to, block, there, box),
      );
      if (kept) {
        drawThrough(on, kept.surface, null, kept.x, kept.y, 1);
        return;
      }
      // nothing read of it yet
      if (kept === undefined) return;
    }
    paintLines(on, block, at, box);
  };
  const content = (on: PaintContext, at: PaintOptions): void => {
    // under its `clip-path`, measured in its first fragment
    let pushed = false;
    if (box.style.clipPath) {
      const first = firstFragmentBox(box);
      if (!first) return;
      const path = clipPathOf(first, at);
      if (!(path.rect.w > 0 && path.rect.h > 0)) return;
      pushed = pushPathClip(on, path);
    }
    drawn(on, at);
    if (pushed) on.restore();
  };
  // and its mask, laid down in its fragments (`maskAreas`)
  if (masked(box.style)) {
    const areas = maskAreas(box);
    if (!areas) return;
    const bounds = areas.bounds;
    if (paintMaskedAs(ctx, box, options, areas.areas, bounds, content)) return;
  }
  content(ctx, options);
}

/**
 * Where an inline box's mask is laid down (CSS Masking 1, 7; CSS
 * Fragmentation 3, 5.4): each fragment cut out of the box its fragments
 * make laid end to end, where its `box-decoration-break` slices it, or a
 * box of its own with all its edges, where it clones them. And the
 * rectangle around them all, in the document's coordinates. Null for a box
 * on no line.
 */
function maskAreas(box: Box): { areas: MaskArea[]; bounds: Rect } | null {
  const pieces = fragmentBoxes(box);
  if (!pieces.length) return null;
  const clone = box.style.boxDecorationBreak === 'clone';
  const total = pieces.reduce((sum, piece) => sum + piece.width, 0);
  const rtl = box.style.direction === 'rtl';
  let before = 0;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const areas: MaskArea[] = [];
  for (const piece of pieces) {
    const clip = {
      x: piece.x,
      y: piece.y,
      width: piece.width,
      height: piece.height,
    };
    x0 = Math.min(x0, clip.x);
    y0 = Math.min(y0, clip.y);
    x1 = Math.max(x1, clip.x + clip.width);
    y1 = Math.max(y1, clip.y + clip.height);
    if (clone) {
      const whole = Object.create(piece) as Box;
      whole.borderLeft = box.borderLeft;
      whole.borderRight = box.borderRight;
      whole.padLeft = box.padLeft;
      whole.padRight = box.padRight;
      areas.push({ box: whole, clip: null });
      continue;
    }
    // the strip the fragments make, this one's part of it where it is
    const strip = Object.create(piece) as Box;
    strip.x = rtl ? piece.x - (total - before - piece.width) : piece.x - before;
    strip.width = total;
    strip.borderLeft = box.borderLeft;
    strip.borderRight = box.borderRight;
    strip.padLeft = box.padLeft;
    strip.padRight = box.padRight;
    areas.push({ box: strip, clip });
    before += piece.width;
  }
  return { areas, bounds: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } };
}

/**
 * An inline box as its first fragment: where its text starts, as tall as
 * its face, its padding and its borders, with the edges it has on that line
 * alone, as `paintInlineFragment` draws it. What a `clip-path` on an inline
 * box is measured in and placed from, as Blink places it (WPT's css-masking/
 * clip-path/clip-path-inline-001): its other fragments are cut by the same
 * shape, where it is. Null for a box on no line.
 */
function firstFragmentBox(box: Box): Box | null {
  return fragmentBoxes(box, true)[0] ?? null;
}

/** The rectangle around an inline box's fragments, which its `<filter>`'s
 *  region is of, in the document's coordinates; null for a box on no line. */
function fragmentsRect(
  box: Box,
): { x: number; y: number; width: number; height: number } | null {
  const pieces = fragmentBoxes(box);
  if (!pieces.length) return null;
  const x = Math.min(...pieces.map((p) => p.x));
  const y = Math.min(...pieces.map((p) => p.y));
  return {
    x,
    y,
    width: Math.max(...pieces.map((p) => p.x + p.width)) - x,
    height: Math.max(...pieces.map((p) => p.y + p.height)) - y,
  };
}

/** Each fragment of an inline box as `firstFragmentBox` makes the first, in
 *  the order its lines are; only the first where `first` says. */
function fragmentBoxes(box: Box, first = false): Box[] {
  const out: Box[] = [];
  const face = box.decoration;
  const lines = linesAround(box);
  if (!face || !lines) return out;
  const moved = offsetOf(box);
  for (const line of lines) {
    for (const f of fragmentsOn(line, false)?.get(box) ?? []) {
      const raise = SHIFTED_LINES.has(line)
        ? (LINE_BOX_RAISES.get(line)?.get(box) ?? BOX_RAISES.get(box) ?? 0)
        : 0;
      const baseline = line.y + line.baseline - raise;
      const top = baseline - face.ascent - box.padTop - box.borderTop;
      const bottom = baseline + face.descent + box.padBottom + box.borderBottom;
      const rtl = box.style.direction === 'rtl';
      const leftEnds = rtl ? f.end : f.start;
      const rightEnds = rtl ? f.start : f.end;
      const piece = Object.create(box) as Box;
      piece.x = f.left + (moved?.x ?? 0);
      piece.y = top + (moved?.y ?? 0);
      piece.width = f.right - f.left;
      piece.height = bottom - top;
      // its margins above and below, which no line reads, for `margin-box`,
      // of its block's width as every margin is
      let block = box.parent;
      while (block && block.kind === 'inline') block = block.parent;
      const across = block?.contentWidth ?? 0;
      piece.marginTop = resolve(box.style.marginTop, across);
      piece.marginBottom = resolve(box.style.marginBottom, across);
      if (!leftEnds) piece.borderLeft = piece.padLeft = piece.marginLeft = 0;
      if (!rightEnds) {
        piece.borderRight = piece.padRight = piece.marginRight = 0;
      }
      out.push(piece);
      if (first) return out;
    }
  }
  return out;
}

/**
 * Whether a child is painted by its parent's lines rather than as a child:
 * an inline-block or an image in a line of text is placed on the line, and
 * `paintLines` paints it there. Painted as a child as well, its text was
 * drawn twice — darker at every antialiased edge — and a translucent
 * background had its alpha doubled.
 */
export function onLine(parent: Box, child: Box): boolean {
  if (parent.lines === null && parent.kind !== 'inline') return false;
  if (child.isFloat || child.outOfFlow) return false;
  // A list item none of whose content has a line has one of its own for
  // its marker (`layoutBlock`), and the blocks it holds are in its flow as
  // they were: on no line, so painted by none
  if (parent.marker && parent.lines !== null && !isInlineLevel(child)) {
    return false;
  }
  return (
    child.kind !== 'inline' && child.kind !== 'text' && child.kind !== 'break'
  );
}

/**
 * Per stacking context — the root, and a positioned box with a `z-index` —
 * the positioned boxes it paints over its flow (CSS 2.1 9.9.1, Appendix E,
 * steps 8 and 9): every one in it that no stacking context inside it
 * paints, at any depth, in document order and then by `z-index`. Painted
 * by their parent after its flow, as they were, the ones in a box painted
 * whole — one that clips, a table, a flex box, a float, a positioned box
 * with no `z-index` — were painted with it, among the flow around it: a
 * box absolute in an `overflow: hidden` one went under a positioned box
 * before it, and a menu with a `z-index` in a positioned header under the
 * positioned content after the header.
 */
const STACKED = new WeakMap<Box, Box[]>();

/** Where each box is in its context's list of layers (`STACKED`), made as
 *  a list is first asked about: a walk from each of many controls in a page
 *  of many layers looked each up in the list. */
const LAYER_INDEX = new WeakMap<Box[], Map<Box, number>>();

function layerIndex(list: Box[], box: Box): number {
  let index = LAYER_INDEX.get(list);
  if (!index) {
    index = new Map();
    for (let i = 0; i < list.length; i += 1) index.set(list[i], i);
    LAYER_INDEX.set(list, index);
  }
  return index.get(box) ?? -1;
}

/** Between a positioned box and the stacking context that paints it, the
 *  boxes whose clips it is under (`clipsFor`), outermost first. */
const CLIPS_BETWEEN = new WeakMap<Box, Box[]>();
const NO_CLIPS: Box[] = [];

/** Per tree, by its root box, the boxes of its top layer, in the order
 *  they are painted over everything else (`paintDocument`): each element's
 *  `::backdrop` and then its own box, the elements in the order they went
 *  into the layer (CSS Position 4, 3.1). Set by `stackLayers`. */
const TOP_LAYER = new WeakMap<Box, Box[]>();
const NO_BOXES: readonly Box[] = [];

/** The boxes of a tree's top layer, by its root box, in paint order. */
export function topLayerBoxes(root: Box): readonly Box[] {
  return TOP_LAYER.get(root) ?? NO_BOXES;
}

/** The boxes in the top layer the gather is finding, in the tree's order. */
let gatheringTop: Box[] | null = null;

/**
 * Gather each stacking context's positioned boxes (`STACKED`), after
 * `hoistNegative`, whose boxes it leaves where they are. And the boxes in
 * the top layer, which are in no context's but their own (`TOP_LAYER`).
 * What a layout asks for it asks through `stackAfterLayout`.
 */
export function stackLayers(root: Box): void {
  const list: Box[] = [];
  const top: Box[] = [];
  const inline: Box[] = [];
  gatheringTop = top;
  gatheringInline = inline;
  try {
    if (root.holdsLayers) gatherLayers(root, root, list);
  } finally {
    gatheringTop = null;
    gatheringInline = null;
  }
  noteApartLines(root, inline);
  settleLayers(root, list);
  if (!top.length) {
    TOP_LAYER.delete(root);
    return;
  }
  // in the order the elements went in, each `::backdrop` under its own,
  // and a view transition's tree over all of them (CSS View Transitions 1,
  // 3.4)
  const order = (box: Box): number =>
    box.pseudo === 'view-transition'
      ? Infinity
      : 2 * topLayerOrder(box.el ?? GENERATED_FROM.get(box)!) +
        (box.pseudo === 'backdrop' ? 0 : 1);
  top.sort((a, b) => order(a) - order(b));
  TOP_LAYER.set(root, top);
}

function gatherLayers(
  box: Box,
  context: Box,
  into: Box[],
  /** Whether the stacking contexts in it are gathered too. */
  nested = true,
): void {
  for (const child of PAINT_ORDER.get(box) ?? box.children) {
    layersWalkedCount += 1;
    if (child.kind === 'text' || child.kind === 'break') continue;
    // a positioned box past a clamp point, or in a box that is, but for
    // one positioned against something the clamp does not hide
    if (CLAMPED.has(child)) {
      const escapes = CLAMP_ESCAPES.get(child);
      if (escapes) gatherEscapes(child, escapes, context, into, nested);
      continue;
    }
    // one below the flow is on its stacking context's list already
    const below = HOISTED.has(child);
    if (child.topLayer) {
      // over every context, under no clip of theirs, and a stacking
      // context of its own
      CLIPS_BETWEEN.delete(child);
      gatheringTop?.push(child);
    } else if (below || layered(box, child)) {
      const clips = clipsFor(child, context);
      if (clips.length) CLIPS_BETWEEN.set(child, clips);
      else CLIPS_BETWEEN.delete(child);
      if (!below) into.push(child);
      if (child.kind === 'inline') gatheringInline?.push(child);
    }
    if (below || stacksLayers(child)) {
      if (!nested) continue;
      const own: Box[] = [];
      if (child.holdsLayers) gatherLayers(child, child, own);
      settleLayers(child, own);
    } else if (child.holdsLayers) {
      // one a restyle in place took out of being a stacking context
      // (`HoverChange.order`) paints no list it had: its layers are its
      // context's now, and drawn by it too, they were drawn twice
      STACKED.delete(child);
      gatherLayers(child, context, into, nested);
    }
  }
}

/** The layers a box past a clamp point holds that the clamp does not hide
 *  (`CLAMP_ESCAPES`), gathered as the box's own would be were it shown. */
function gatherEscapes(
  hidden: Box,
  escapes: readonly Box[],
  context: Box,
  into: Box[],
  nested: boolean,
): void {
  // a hidden box that makes a group of what it holds — an opacity, a
  // filter, a mask — still makes it of what escapes it, as a browser draws
  // it: it is a layer of its own that paints nothing but them
  if (escapeGroup(hidden)) {
    const clips = clipsFor(hidden, context);
    if (clips.length) CLIPS_BETWEEN.set(hidden, clips);
    else CLIPS_BETWEEN.delete(hidden);
    into.push(hidden);
    if (!nested) return;
    const own: Box[] = [];
    gatherEscaped(escapes, hidden, own, nested);
    settleLayers(hidden, own);
    return;
  }
  gatherEscaped(escapes, context, into, nested);
}

/** How far what a group paints reaches: a box's ink, or for a box past a
 *  clamp point, which has none, what escapes it (`escapeGroup`). */
function groupInk(box: Box): Rect {
  if (!CLAMPED.has(box)) {
    return {
      x: box.boundsX,
      y: box.boundsY,
      width: box.boundsWidth,
      height: box.boundsHeight,
    };
  }
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const at of CLAMP_ESCAPES.get(box) ?? []) {
    if (at.boundsY === Infinity) continue;
    x1 = Math.min(x1, at.boundsX);
    y1 = Math.min(y1, at.boundsY);
    x2 = Math.max(x2, at.boundsX + at.boundsWidth);
    y2 = Math.max(y2, at.boundsY + at.boundsHeight);
  }
  return x1 === Infinity
    ? { x: 0, y: 0, width: 0, height: 0 }
    : { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

/** Whether a box past a clamp point paints what escapes it as a group of
 *  its own (`gatherEscapes`): it stacks what it holds, and something does. */
function escapeGroup(box: Box): boolean {
  return CLAMPED.has(box) && CLAMP_ESCAPES.has(box) && stacksLayers(box);
}

function gatherEscaped(
  escapes: readonly Box[],
  context: Box,
  into: Box[],
  nested: boolean,
): void {
  for (const escaped of escapes) {
    const clips = clipsFor(escaped, context);
    if (clips.length) CLIPS_BETWEEN.set(escaped, clips);
    else CLIPS_BETWEEN.delete(escaped);
    into.push(escaped);
    if (stacksLayers(escaped)) {
      if (!nested) continue;
      const own: Box[] = [];
      if (escaped.holdsLayers) gatherLayers(escaped, escaped, own);
      settleLayers(escaped, own);
    } else if (escaped.holdsLayers) {
      STACKED.delete(escaped);
      gatherLayers(escaped, context, into, nested);
    }
  }
}

/**
 * The trees whose order of layers is what a walk of them would find
 * (`hoistNegative`, `stackLayers`), each with the stacking contexts that are
 * to be gathered again first: what a build of subtrees put a layer into or
 * took one out of (`carryLayers`), which a walk of the context has to find
 * in its place among the layers it holds, once a layout has said which
 * boxes hold any (`Box.holdsLayers`).
 *
 * All of the order but one thing is made of what no layout changes: styles,
 * which a restyle in place that moves a box among its layers works out
 * again itself (`_restyleInPlace`'s `reorders`), and the tree's shape, which
 * only a build changes. So it is worked out once for a tree, and neither
 * pass walks a tree a layout laid out at another width. At each of the 280
 * layouts of a drag of a mail page, `hoistNegative` walked all of its 14,800
 * boxes and `stackLayers` 4,100, some 3 ms of layouts that laid out 500.
 * What a layout does decide is in `layerMarks`,
 * and a layout that moved it walks: a box past a clamp point, which no list
 * holds, and a cell whose clip a layer is under. So does one that sets boxes
 * aside, whose lists are of what it left, and the layout after it. The one
 * thing is `LINES_APART`, which is by a block's lines, and is noted again.
 */
const LAYERS_HELD = new WeakMap<BoxTree, Set<Box>>();

/** The order of the layers after a layout of `tree`: kept where it holds,
 *  with the contexts a build owes gathered again, and otherwise walked, where
 *  the layout moved what it reads (`moved`) or set boxes aside (`cut`). */
export function stackAfterLayout(
  tree: BoxTree,
  moved: boolean,
  cut: boolean,
): void {
  const root = tree.root;
  const owed = moved || cut ? undefined : LAYERS_HELD.get(tree);
  if (!owed) {
    if (tree.negative) hoistNegative(root);
    stackLayers(root);
    if (cut) LAYERS_HELD.delete(tree);
    else LAYERS_HELD.set(tree, new Set());
    return;
  }
  for (const context of owed) {
    if (tree.negative) hoistFrom(context, context === root, false);
    const own: Box[] = [];
    if (context.holdsLayers) gatherLayers(context, context, own, false);
    settleLayers(context, own);
  }
  owed.clear();
  const inline = APART_LINES.get(root);
  if (inline) noteApartLines(root, inline.boxes);
}

/** That a tree's next layout walks its layers whatever it does: one given
 *  up for a whole one may have moved what the walk reads, and said nothing. */
export function forgetLayers(tree: BoxTree): void {
  LAYERS_HELD.delete(tree);
}

/**
 * Whether a box is in a list of layers, or may have been. One a build took
 * out has no parent, and says no more of being a flex item or being named
 * for a view transition than that it may.
 */
function inLayers(box: Box): boolean {
  const style = box.style;
  const z = style.zIndex;
  if (box.parent) {
    return (typeof z === 'number' && z < 0) || layered(box.parent, box);
  }
  return (
    typeof z === 'number' ||
    style.viewTransitionName !== 'none' ||
    layered(box, box)
  );
}

/**
 * The order of the layers of the tree a build of subtrees made from `from`
 * (`buildSubtrees`), from `from`'s. Where nothing it took out or put in is
 * in a list of them, the lists stand. Where something is, the stacking
 * context it is in gathers what it holds again at the next layout, with each
 * new context in what was put in (`LAYERS_HELD`): a mail page's spinner is
 * built again in its button at most steps of a drag, and its button is a
 * context of a few boxes. Nothing is carried for what no context's lists
 * say, which a walk of the tree finds: a box in the top layer, a layer on
 * its block's lines, a context inside what a clamp point hides.
 */
export function carryLayers(from: BoxTree, built: SubtreesBuilt): void {
  const held = LAYERS_HELD.get(from);
  if (!held) return;
  const owed = new Set(held);
  const stack: Box[] = [];
  /** Whether what is on `stack` holds a layer, with what new contexts it
   *  holds into `contexts`; null where only a walk of the tree can say. */
  const reached = (contexts: Set<Box> | null): boolean | null => {
    let found = false;
    while (stack.length) {
      const at = stack.pop()!;
      if (at.kind === 'text' || at.kind === 'break') continue;
      if (at.topLayer || paintsApart(at)) return null;
      if (inLayers(at)) found = true;
      if (contexts && stacksLayers(at)) contexts.add(at);
      for (const child of at.children) stack.push(child);
    }
    return found;
  };
  /** Note the context around a box; false where no walk reaches it. */
  const owes = (parent: Box): boolean => {
    let context: Box | null = null;
    for (let at: Box | null = parent; at; at = at.parent) {
      if (CLAMPED.has(at)) return false;
      if (!context && (!at.parent || stacksLayers(at))) context = at;
    }
    owed.add(context!);
    return true;
  };
  for (let i = 0; i < built.replaced.length; i += 1) {
    stack.push(...built.replaced[i]);
    const found = reached(null);
    if (found === null || (found && !owes(built.parents[i]))) return;
  }
  for (const box of built.added) {
    stack.push(box);
    const found = reached(owed);
    if (found === null || (found && !owes(box.parent!))) return;
  }
  LAYERS_HELD.set(built.tree, owed);
}

/** How many boxes the walks of the layers have looked at (`hoistNegative`,
 *  `stackLayers`), for a test to count what a change walks. */
let layersWalkedCount = 0;
export function layersWalked(): number {
  return layersWalkedCount;
}

/**
 * Whether anything the document paints after `box` puts ink within
 * `extent`, in the document's coordinates: what a layer drawn over the
 * document in `box`'s place would wrongly cover (`src/html/sprites.ts`) —
 * but for the boxes in `above`, which are layers of their own over it,
 * with everything they hold.
 * In `paintContent`'s order (CSS 2.1 Appendix E), a stacking context
 * paints its flow, its layers and then its outline, so after a box painted
 * as one of its context's layers come the layers after it in that list,
 * the context's outline, and then the same of the context in the one
 * around it, up to the root. The flow it is over and every layer before it
 * are under it wherever it goes. A layer after it is asked what it draws
 * within the extent, and not how far it reaches (`inkMeets`). A box fixed
 * to the viewport is left out, since where it is drawn turns on the
 * scroll, which the caller asks about itself (`FIXED_BOXES`). Null where
 * `box`, or a context on the way up, is not painted from a list of layers
 * — a box in the flow, one below it (`NEGATIVE`), one an inline box paints
 * on its lines, where it is no layer — and the caller has to ask of every
 * box instead.
 */
export function paintedAfter(
  box: Box,
  extent: Rect,
  fixedExtent: Rect | null = null,
  above: ReadonlySet<Box> | null = null,
  zoomed = false,
): boolean | null {
  return walkPaintedAfter(
    box,
    extent,
    fixedExtent,
    above,
    () => true,
    false,
    zoomed,
  );
}

/**
 * The layers `paintedAfter` finds: each a box the document paints after
 * `box` whose ink is within `extent`, from the one painted first — what a
 * layer of `box`'s would cover, and what would have to be layers of their
 * own over it for it to be one (`HtmlViewNode.sprites`). Null where
 * `paintedAfter` is, and where the outline of a context around `box`
 * reaches the extent, which is no box to give a layer.
 */
export function coverersAfter(
  box: Box,
  extent: Rect,
  fixedExtent: Rect | null = null,
  above: ReadonlySet<Box> | null = null,
): Box[] | null {
  const found: Box[] = [];
  const stopped = walkPaintedAfter(box, extent, fixedExtent, above, (later) => {
    found.push(later);
    return false;
  });
  return stopped === false ? found : null;
}

/**
 * The layers the document paints after `box` whose ink is within `extent`,
 * as `coverersAfter` finds them, for a box wherever it is painted — in the
 * flow too, which is where a control most often is: a box in the flow of a
 * layer is painted with the layer, so what is after the nearest box around
 * it that is one of its context's layers is after it, and a box in its
 * context's own flow is under every layer the context paints (CSS 2.1
 * Appendix E). In-flow boxes painted after it, which reach it only by a
 * negative margin, are not asked about. Null where the outline of a context
 * around it reaches the extent.
 */
export function layersOver(
  box: Box,
  extent: Rect,
  fixedExtent: Rect | null = null,
): Box[] | null {
  const found: Box[] = [];
  const stopped = walkPaintedAfter(
    box,
    extent,
    fixedExtent,
    null,
    (later) => {
      found.push(later);
      return false;
    },
    true,
  );
  return stopped === false ? found : null;
}

/**
 * The layers `coverersAfter` finds, for a box in the flow of a layer as well
 * as for one that is a layer: what is painted after the box it is painted
 * with (`flowLayerOf`) is after it, and the box is under every layer of a
 * context it is in the own flow of — diabrowser.com's hero video is in the
 * flow of a box its scroll moves, under a sticky dock. What else that box's
 * flow puts within `extent` is asked of whatever its place in the tree
 * (`flowMeets`). Null where something there does, where the box it is
 * painted with is in the top layer, where a context on the way up is
 * painted from no list of layers, and where the outline of a context
 * around it reaches the extent. The boxes fixed to the viewport are left
 * out, as `paintedAfter` leaves them, but where `fixedExtent` is given: for
 * a box at the viewport, which they keep their place against.
 */
export function coverersOver(
  box: Box,
  extent: Rect,
  fixedExtent: Rect | null = null,
): Box[] | null {
  const layer = flowLayerOf(box);
  if (!layer || flowMeets(layer, box, extent)) return null;
  const found: Box[] = [];
  const stopped = walkPaintedAfter(
    box,
    extent,
    fixedExtent,
    null,
    (later) => {
      found.push(later);
      return false;
    },
    'once',
  );
  return stopped === false ? found : null;
}

/**
 * The box `box` is painted with, as `walkPaintedAfter` finds it in its
 * context's flow: `box` where it is one of its context's layers, the
 * nearest box around it that is one, or the context, in whose own flow it
 * is — the root where nothing above paints layers. Null where a box in the
 * top layer is around it before any of those, which is painted over every
 * context and from no list of one.
 */
function flowLayerOf(box: Box): Box | null {
  let context: Box | null = box.parent;
  while (context && !STACKED.has(context)) context = context.parent;
  const list = context ? STACKED.get(context)! : null;
  let at = box;
  for (; at.parent && at !== context; at = at.parent) {
    if (at.topLayer) return null;
    if (list && layerIndex(list, at) >= 0) return at;
  }
  return at;
}

/**
 * Whether anything painted in the flow of `layer` but `box` and the boxes
 * around it puts ink within `extent`: what is painted with `box` rather
 * than as a layer of its own, which `walkPaintedAfter` asks about in the
 * order layers are painted. Asked of what is before `box` in the tree as
 * well as after it, since a flow paints in passes (CSS 2.1 Appendix E) —
 * the backgrounds of its blocks, its floats, then its lines and its
 * replaced boxes — and a caption pulled up over a video by a negative
 * margin is painted over it. An outline around `box` that reaches in is
 * over it too.
 */
function flowMeets(layer: Box, box: Box, extent: Rect): boolean {
  const path = new Set<Box>();
  for (let at: Box | null = box; at; at = at.parent) {
    path.add(at);
    if (outlineMeets(at, extent)) return true;
    if (at === layer) break;
  }
  // A block-level replaced box's content is painted with its flow's lines,
  // in tree order, over the backgrounds and borders of every block in the
  // flow and over its floats (CSS 2.1 Appendix E, steps 4, 5 and 7): what
  // comes before it is under it but for its outlines, and what comes after
  // it is over it by its lines and replaced content alone. Taken whole, the
  // background of a block a negative margin drew over an iframe kept the
  // frame from being mounted, and its document was never shown (WPT's CSS2
  // resizable-iframe-paint-order)
  const parent = box.parent;
  const content =
    box.kind === 'replaced' &&
    parent !== null &&
    path.has(parent) &&
    !box.isFloat &&
    !box.outOfFlow &&
    parent.kind !== 'flex' &&
    !onLine(parent, box);
  const stack: Box[] = [layer];
  const after: boolean[] = [false];
  while (stack.length) {
    const at = stack.pop()!;
    const later = after.pop()!;
    if (at === box) continue;
    if (path.has(at)) {
      let past = false;
      for (const child of at.children) {
        if (path.has(child)) {
          stack.push(child);
          after.push(false);
          past = true;
        } else if (!apartFromFlow(at, child)) {
          stack.push(child);
          after.push(past);
        }
      }
      continue;
    }
    if (!content) {
      if (inkMeets(at, extent, apartFromFlow)) return true;
    } else if (
      later ? afterContentMeets(at, extent) : outlinesMeet(at, extent)
    ) {
      return true;
    }
  }
  return false;
}

/** The kinds of box a flow paints the background of with its blocks'
 *  (`inFlow`). */
const FLOW_KINDS: ReadonlySet<string> = new Set([
  'block',
  'table',
  'table-row-group',
  'table-row',
  'table-cell',
  'table-caption',
]);

/** Whether the outline of a box of a flow, or of anything in its flow,
 *  meets an extent: all of it a flow paints after its lines (CSS 2.1
 *  Appendix E, step 10). */
function outlinesMeet(root: Box, extent: Rect): boolean {
  const stack: Box[] = [root];
  while (stack.length) {
    const at = stack.pop()!;
    if (outlineMeets(at, extent)) return true;
    for (const child of at.children) {
      if (!apartFromFlow(at, child)) stack.push(child);
    }
  }
  return false;
}

/**
 * Whether what a flow paints of a box after it in tree order is over a
 * block-level replaced box's content (`flowMeets`): its outlines, its
 * lines, and the replaced content and anything else in it that is no
 * in-flow block, taken at its ink; not the background and borders of an
 * in-flow block, painted with the blocks', nor a float, painted whole with
 * the floats, both before the lines (CSS 2.1 Appendix E, steps 4 and 5).
 */
function afterContentMeets(root: Box, extent: Rect): boolean {
  const stack: Box[] = [root];
  while (stack.length) {
    const at = stack.pop()!;
    if (at.isFloat) continue;
    const parent = at.parent;
    const block =
      parent !== null &&
      parent.kind !== 'flex' &&
      !at.outOfFlow &&
      FLOW_KINDS.has(at.kind);
    if (!block) {
      if (inkMeets(at, extent, apartFromFlow)) return true;
      continue;
    }
    if (outlineMeets(at, extent)) return true;
    // its lines, at its content box and what overflows it
    if ((at.lines?.length ?? 0) > 0 && meets(inkOf(at), extent)) return true;
    for (const child of at.children) {
      if (!apartFromFlow(at, child) && !onLine(at, child)) stack.push(child);
    }
  }
  return false;
}

/** Whether a child is painted in no pass of its parent's flow: as a layer
 *  of a context (`layered`), below one's flow (`HOISTED`), or in the top
 *  layer. */
function apartFromFlow(parent: Box, child: Box): boolean {
  return child.topLayer || HOISTED.has(child) || layered(parent, child);
}

/** Whether `child` is in the top layer, as `inkMeets`' `apart` asks. */
const inTopLayer = (_parent: Box, child: Box): boolean => child.topLayer;

/** The walk `paintedAfter` and `coverersAfter` share: each layer painted
 *  after `box` whose ink is within the extent is handed to `meet`, which
 *  stops the walk by answering true. True where it was stopped, or an
 *  outline reaches the extent; false where neither; null where `box`, or a
 *  context on the way up, is painted from no list of layers. */
function walkPaintedAfter(
  box: Box,
  extent: Rect,
  fixedExtent: Rect | null,
  above: ReadonlySet<Box> | null,
  meet: (later: Box) => boolean,
  /** Whether a box in the flow is painted where its layer, or its
   *  context's flow, is (`layersOver`), rather than answered with null;
   *  `'once'` for `box` alone, and null for a context on the way up that
   *  is painted from no list (`coverersOver`). */
  flow: boolean | 'once' = false,
  /**
   * Whether the boxes around `box` may be drawn through a scale and a move
   * (`zoomBetween`), and `extent` is in `box`'s own coordinates, before its
   * matrix: it is taken through each on the way up, so that it is in the
   * coordinates the layers of each context are laid out in.
   */
  zoomed = false,
): boolean | null {
  const over = (later: Box): boolean => {
    // a layer of its own over this one's, with all it holds (`above`)
    if (above?.has(later)) return false;
    // a view transition's tree, whose images are the document's own: a
    // widget or a frame mounted beside the document shows through the
    // root's live one as it shows through the document
    if (later.pseudo === 'view-transition') return false;
    // one fixed to the viewport is asked about at every frame, where the
    // scroll has it (`fixedWithin`), but by a box at the viewport too,
    // which it keeps its place against
    const fixed = fixedToViewport(later);
    if (fixed && !fixedExtent) return false;
    const within = fixed ? fixedExtent! : extent;
    // passed over where all of it misses, before it is looked into
    if (
      !(later.boundsWidth > 0 && later.boundsHeight > 0) ||
      later.boundsX >= within.x + within.width ||
      later.boundsX + later.boundsWidth <= within.x ||
      later.boundsY >= within.y + within.height ||
      later.boundsY + later.boundsHeight <= within.y
    ) {
      return false;
    }
    // what it and all it holds draw there, not how far all of it reaches —
    // but for what it holds in the top layer, painted over everything and
    // asked about there: a header holding an open popover
    return inkMeets(later, within, inTopLayer) && meet(later);
  };
  let item = box;
  while (item.parent) {
    // in the top layer, under the boxes after it there and nothing else
    if (item.topLayer) {
      let root = item;
      while (root.parent) root = root.parent;
      const top = topLayerBoxes(root);
      for (let k = top.indexOf(item) + 1; k < top.length; k += 1) {
        if (over(top[k])) return true;
      }
      return false;
    }
    // its context: the nearest box that paints layers, which has it among
    // them where it is one
    let context: Box | null = item.parent;
    while (context && !STACKED.has(context)) context = context.parent;
    if (zoomed) {
      const z = zoomBetween(item, context);
      if (!z) return null;
      extent = zoomRect(z, extent);
    }
    const inFlow = flow === true || (flow === 'once' && item === box);
    // no box above paints layers: nothing is painted over it but its flow
    if (!context && inFlow) break;
    const list = context ? STACKED.get(context)! : null;
    let index = list ? layerIndex(list, item) : -1;
    if (index < 0 && inFlow && context) {
      // painted with the nearest box around it that is one of the
      // context's layers, or in the context's own flow, before them all
      let at: Box | null = item.parent;
      while (at && at !== context && layerIndex(list!, at) < 0) at = at.parent;
      if (at && at !== context) {
        item = at;
        index = layerIndex(list!, at);
      }
    } else if (!context || index < 0) return null;
    for (let k = index + 1; k < list!.length; k += 1) {
      if (over(list![k])) return true;
    }
    if (outlineMeets(context!, extent)) return true;
    item = context!;
  }
  // and the whole top layer over the root
  while (item.parent) item = item.parent;
  for (const later of topLayerBoxes(item)) if (over(later)) return true;
  return false;
}

/**
 * Where `box` is in the order the document paints its layers, as
 * `paintedAfter` walks it: its index among its context's layers, after its
 * context's place in the same terms, from the root down — compared index
 * by index, a box painted later has the larger key. Null where it, or a
 * context on the way up, is not painted from a list of layers.
 */
export function paintOrderOf(box: Box): number[] | null {
  const key: number[] = [];
  let item = box;
  while (item.parent) {
    // the top layer's boxes after all the root's layers, in its order
    if (item.topLayer) {
      let root = item;
      while (root.parent) root = root.parent;
      const top = topLayerBoxes(root).indexOf(item);
      if (top < 0) return null;
      key.push((STACKED.get(root)?.length ?? 0) + top);
      return key.reverse();
    }
    let context: Box | null = item.parent;
    while (context && !STACKED.has(context)) context = context.parent;
    const index = context ? STACKED.get(context)!.indexOf(item) : -1;
    if (context && index >= 0) {
      key.push(index);
      item = context;
      continue;
    }
    // or one with a negative `z-index`, which its stacking context paints
    // below its flow and every layer of its own (`hoistNegative`): before
    // them in the key. A backdrop fixed at `z-index: -1` had no place in
    // the order, and nothing over it could be told to be painted after it.
    let below: Box | null = item.parent;
    let at = -1;
    for (; below; below = below.parent) {
      at = NEGATIVE.get(below)?.indexOf(item) ?? -1;
      if (at >= 0) break;
    }
    if (!below) return null;
    key.push(at - NEGATIVE.get(below)!.length);
    item = below;
  }
  return key.reverse();
}

/** Whether two rectangles share any area. */
function meets(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

/** Whether a box's outline, the ring `paintOutline` draws, reaches into
 *  `rect`: what is inside the ring all of it is clear of it. */
function outlineMeets(box: Box, rect: Rect): boolean {
  const s = box.style;
  if (s.outlineStyle === 'none' || !(s.outlineWidth > 0)) return false;
  if (s.visibility !== 'visible') return false;
  const top = frameY(box);
  const height = frameHeight(box);
  const [gx, gy] = outlineGrowth(s, box.width, height);
  const outer = {
    x: box.x - gx,
    y: top - gy,
    width: box.width + 2 * gx,
    height: height + 2 * gy,
  };
  if (!meets(outer, rect)) return false;
  const w = s.outlineWidth;
  return !(
    rect.x >= outer.x + w &&
    rect.y >= outer.y + w &&
    rect.x + rect.width <= outer.x + outer.width - w &&
    rect.y + rect.height <= outer.y + outer.height - w
  );
}

function settleLayers(box: Box, list: Box[]): void {
  if (!list.length) {
    STACKED.delete(box);
    return;
  }
  // a stable sort: `z-index: auto` and 0 in document order, then the
  // positive ones, each in document order
  list.sort(byZIndex);
  STACKED.set(box, list);
}

/**
 * Whether a box is a stacking context, which paints the positioned boxes in
 * it itself, and the ones below its flow: positioned with a `z-index`, or a
 * flex item with one; fixed or sticky with none (CSS Positioned Layout 3, as
 * browsers paint them — a fixed header's box set behind its content with
 * `z-index: -1` went behind the page); transformed (CSS Transforms 1, 3);
 * filtered (Filter Effects 1, 2); or under full opacity (CSS Color 4
 * 3.2), its own or the opacity it takes from an inline box it broke
 * (`FADED_BLOCKS`), which is painted as one group — faded with it, or at
 * `opacity: 0` not at all, where its root context drew a hover menu's
 * absolute children.
 */
export function stacksLayers(box: Box): boolean {
  const style = box.style;
  if (style.position === 'fixed' || style.position === 'sticky') return true;
  // and one in the top layer, absolute or not (CSS Position 4, 3.3), and a
  // scope's `::view-transition`, which stands in for the top layer in it
  if (box.topLayer) return true;
  if (box.pseudo === 'view-transition') {
    if (TRANSITION_KEYS.get(box) === 'view-transition') return true;
  }
  if (style.opacity < 1) return true;
  // and a filter, which is applied to the group (Filter Effects 1, 2), and
  // a backdrop filter (Filter Effects 2, 2)
  if (style.filter !== null || style.backdropFilter !== null) return true;
  // and so does a mask, which is applied to the group (CSS Masking 1, 7),
  // and a clip path, which cuts it (5.1), an inline box's too, painted
  // apart from its lines under it (`paintApart`)
  if (masked(style) || pathClips(box)) return true;
  if (box.kind === 'inline' && style.clipPath !== null) return true;
  // layout and paint containment make one (CSS Containment 2, 3.3, 3.5),
  // and isolation, whose whole purpose that is (CSS Compositing 1, 3.2)
  if (contained(box, CONTAIN_LAYOUT | CONTAIN_PAINT)) return true;
  if (style.isolation === 'isolate' && box.kind !== 'inline') return true;
  // and a blend mode, whose group is blended with what is under it (3.2):
  // a block in the flow is then painted whole, as a layer, where its own
  // paint can blend it (`blendOf`). An inline box's text is drawn on its
  // block's lines, and it is left as it was, drawn as `normal`
  if (style.mixBlendMode !== 'normal' && box.kind !== 'inline') return true;
  // and a view transition's name, which a transition captures it by with
  // all it holds (CSS View Transitions 1, 3.5) — an inline box's too, which
  // is laid out and painted apart from its lines for it (`laidApart`) — but
  // on the root element, which the user agent names and which is the root
  // of them all already
  if (style.viewTransitionName !== 'none' && !!box.parent?.parent) {
    return true;
  }
  // and a transform (CSS Transforms 1, 3), on a box one applies to: what it
  // holds is painted with it, through its matrix, and not by a context
  // outside it
  if (transformed(style) && box.kind !== 'inline') return true;
  // and `transform-style: preserve-3d`, whose 3D rendering context its
  // root sorts and paints as one (CSS Transforms 2, 4)
  if (
    style.passive['transform-style'] === 'preserve-3d' &&
    box.kind !== 'inline'
  ) {
    return true;
  }
  // and a box that hides its back in a 3D rendering context, which the
  // context sorts and draws through its accumulated transform (`paint3d`)
  if (style.backfaceVisibility === 'hidden' && threeDParent(box)) return true;
  if (
    typeof style.zIndex === 'number' &&
    (style.position !== 'static' || flexItem(box))
  ) {
    return true;
  }
  // and naming any of them in `will-change`, which a running animation of
  // one does as well (CSS Will Change 1, 2; Web Animations 1, 5.6)
  if (style.willChange && willStack(box)) return true;
  // the opacity taken from an inline box, asked last: `layered` asks this
  // of every box in the flow at every paint, and a map lookup is the one
  // question here that is not a field read
  if (FADED_BLOCKS.has(box)) return true;
  // and the `z-index` of a positioned inline box it was broken around by,
  // whose layer it is painted in with the inline box's pieces (`brokenZ`)
  return brokenZ(box) !== null;
}

/**
 * Whether the tree being painted may hold a block broken around a
 * positioned inline box (`BoxTree.positionedInline`), set as a paint of a
 * tree begins, as `framed.any` is: where it may not, `brokenZ` asks no map,
 * since `layered` and `layerOf` ask it of every box at every paint.
 */
export const brokenZIndex = { any: false };

/**
 * The `z-index` of the positioned inline box a block was broken around by
 * (CSS 2.1 9.2.1.1), where that box has one: the block is the box's as its
 * pieces are, and is painted at the box's place among its stacking
 * context's layers, where in the flow it went under a layer the box is
 * over (WPT's CSS2 zindex-affects-block-in-inline). Null for any other
 * block.
 */
function brokenZ(box: Box): number | null {
  if (!brokenZIndex.any) return null;
  const head = BROKEN_BY.get(box);
  if (!head) return null;
  const style = head.style;
  return typeof style.zIndex === 'number' && style.position !== 'static'
    ? style.zIndex
    : null;
}

/** Whether what `will-change` names makes a box a stacking context: each
 *  name on the boxes its property applies to (`WILL_CHANGES`) — an opacity
 *  on any box, a transform on one that is not inline, a `z-index` where
 *  one applies, containment where it does. */
function willStack(box: Box): boolean {
  const bits = box.style.willChange;
  if (bits & WILL_STACK) return true;
  if (bits & WILL_STACK_BOX && box.kind !== 'inline') return true;
  if (
    bits & WILL_STACK_Z &&
    (box.style.position !== 'static' || flexItem(box))
  ) {
    return true;
  }
  return (
    !!(bits & WILL_CONTAIN) &&
    containmentApplies(box, CONTAIN_LAYOUT | CONTAIN_PAINT)
  );
}

/** Whether a box is an item of a flex box — or a grid, to the box tree the
 *  same — which a `z-index` makes a stacking context unpositioned. */
function flexItem(box: Box): boolean {
  return !box.outOfFlow && box.parent?.kind === 'flex';
}

/**
 * The boxes between a positioned box and its stacking context whose clips
 * it is under: the ones that clip their overflow, or are cut to a `clip`,
 * at or above its containing block (CSS 2.1 11.1.1). An absolute box is
 * outside a box that clips where its containing block is, a fixed one
 * outside every one, and a relative one inside every one.
 */
export function clipsFor(box: Box, context: Box): Box[] {
  let from: Box | null = box.parent;
  // a caption is outside the table box that clips (`paintContent`)
  if (
    box.kind === 'table-caption' &&
    from &&
    from !== context &&
    captionsOutside(from)
  ) {
    from = from.parent;
  }
  if (box.outOfFlow) {
    const fixed = box.style.position === 'fixed';
    while (from && from !== context) {
      if (containsOutOfFlow(from, fixed)) break;
      from = from.parent;
    }
  }
  let clips: Box[] | null = null;
  // up from there by what holds each box as clips go: its parent, or out of
  // the flow its containing block, past the boxes between them, which clip
  // it no more than they clip the box it is (`clipAround`). An absolute box
  // in an absolute box outside a box that clips was cut by it all the same
  const up = (at: Box): Box | null => {
    if (!at.outOfFlow) return at.parent;
    const holder = containingBlockOf(at);
    for (let p = at.parent; p && p !== holder; p = p.parent) {
      if (p === context) return context;
    }
    return holder;
  };
  // a float a line-clamp container cuts is cut there as a layer too: a
  // relative one is painted by its stacking context (WPT's line-clamp-with-
  // floats-008)
  const cut = box.isFloat ? clampCutAround(box) : null;
  for (let at = from; at && at !== context; at = up(at)) {
    if (clipsOverflow(at) || (at.outOfFlow && at.style.clip) || at === cut) {
      (clips ??= []).push(at);
    }
  }
  return clips ? clips.reverse() : NO_CLIPS;
}

/**
 * A positioned box its stacking context paints, under the clips of the
 * boxes between them that hold it (`clipsFor`): inside them, where its
 * parent painted it, it was. A clip of no area leaves none of it to paint.
 */
function paintStacked(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
): void {
  paintStackedBox(ctx, box, options);
  // the bars of the scroll containers this layer is the last of, over it
  // and what it holds (`arrangeBars`)
  const after = bars?.after.get(box);
  if (after) paintBarsAt(ctx, after, options);
}

function paintStackedBox(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
): void {
  // a box a 3D rendering context sorts is painted by its root (`paint3d`)
  if (options.hoisted?.has(box)) return;
  options = atViewport(box, options);
  // a box past a clamp point has no ink of its own, and the group of what
  // escapes it says itself what it meets (`escapeGroup`); and the root of
  // a 3D rendering context draws what it holds through matrices of their
  // own, which its bounds, taken through its own plane, need not hold
  if (!intersects(box, options) && !escapeGroup(box) && !threeDRoot(box)) {
    return;
  }
  const between = CLIPS_BETWEEN.get(box);
  if (!between) {
    paintPositioned(ctx, box, options);
    return;
  }
  // each clip pushed, and the level of one that clips an overflow
  const pushed: (ClipLevel | null)[] = [];
  let empty = false;
  for (const clipper of between) {
    if (clipper.outOfFlow && clipper.style.clip) {
      const rect = clipOf(clipper, options);
      if (rect.w <= 0 || rect.h <= 0) empty = true;
      else if (pushClip(ctx, rect, null)) pushed.push(null);
    }
    if (!empty && !clipsOverflow(clipper) && CLAMP_CUT.has(clipper)) {
      // a line-clamp container's cut of its floats, at its clamp point
      const edge = flowClip(clipper, options);
      if (edge && pushEdgeClip(ctx, edge)) pushed.push(null);
    }
    if (!empty && clipsOverflow(clipper)) {
      // A level, as `paintContent` makes one: an absolute box the box
      // paints whose containing block is outside the clip is put off until
      // the clip ends (`paintPositioned`) — one in a translucent box under
      // it, a stacking context and no containing block, which was cut off
      // with the box once the box was painted here rather than in its
      // place. And a clip of no area is pushed where that may be so.
      const edge = clipEdge(clipper, options);
      const rect = edge.rect;
      // a box cut into columns the box that clips it goes on in: its clip
      // in each (`clipShifts`), where it is a rectangle
      const shifts =
        !edge.radii && !edge.shape ? clipShifts(clipper, box) : null;
      if (shifts && canClip(ctx)) {
        ctx.save();
        ctx.beginPath!();
        for (const [dx, dy] of shifts) {
          ctx.rect!(
            rect.x + dx,
            rect.y + dy,
            Math.max(0, rect.w),
            Math.max(0, rect.h),
          );
        }
        ctx.clip!();
        const level: ClipLevel = { box: clipper, deferred: [] };
        (options.clips ??= []).push(level);
        pushed.push(level);
      } else if ((rect.w <= 0 || rect.h <= 0) && !holdsAbsolute(box)) {
        empty = true;
      } else if (pushEdgeClip(ctx, squaredFor(edge, box, options))) {
        const level: ClipLevel = { box: clipper, deferred: [] };
        (options.clips ??= []).push(level);
        pushed.push(level);
      }
    }
    if (empty) break;
  }
  if (!empty) paintPositioned(ctx, box, options);
  for (let i = pushed.length - 1; i >= 0; i -= 1) {
    ctx.restore();
    const level = pushed[i];
    if (!level) continue;
    options.clips!.pop();
    for (const child of level.deferred) paintPositioned(ctx, child, options);
  }
}

/** Per stacking context, its descendants with a negative `z-index`, in
 *  paint order; and every box so placed, which its parent's positioned
 *  children then leave out. Kept beside the boxes: few documents have one. */
const NEGATIVE = new WeakMap<Box, Box[]>();
const HOISTED = new WeakSet<Box>();

/**
 * Give each stacking context — the root, and a positioned box with a
 * `z-index` — the positioned descendants with a negative `z-index` it paints
 * below its flow (CSS 2.1 9.9.1, Appendix E). They were painted with the
 * rest of the positioned boxes, over the flow, so a box set behind the page
 * with `z-index: -1` covered what it was meant to be under. Asked only of a
 * tree that has one (`BoxTree.negative`).
 */
export function hoistNegative(root: Box): void {
  hoistFrom(root, true);
}

function hoistFrom(
  box: Box,
  root: boolean,
  /** Whether the stacking contexts in it are worked out too. */
  nested = true,
): Box[] | null {
  let pending: Box[] | null = null;
  // a flex or a grid box's items in order-modified document order, which
  // two of one `z-index` below the flow are painted in as they are over it
  // (CSS Flexbox 5.4, `gatherLayers`; WPT's flexbox-paint-ordering-002)
  for (const child of PAINT_ORDER.get(box) ?? box.children) {
    layersWalkedCount += 1;
    if (child.kind === 'text' || child.kind === 'break') continue;
    // the root element is the root stacking context, over its own borders
    const top = root && !!child.el && isRootElement(child.el);
    const up =
      nested || top || !stacksLayers(child)
        ? hoistFrom(child, top, nested)
        : null;
    if (up) (pending ??= []).push(...up);
    const z = child.style.zIndex;
    if (
      typeof z === 'number' &&
      z < 0 &&
      !child.topLayer &&
      (child.style.position !== 'static' || flexItem(child))
    ) {
      (pending ??= []).push(child);
    }
  }
  if (!root && !stacksLayers(box)) {
    // and one taken out of being a stacking context in place paints none
    // below its flow: what it had there is its context's
    NEGATIVE.delete(box);
    return pending;
  }
  if (pending) {
    pending.sort(byZIndex);
    NEGATIVE.set(box, pending);
    for (const b of pending) HOISTED.add(b);
  } else {
    NEGATIVE.delete(box);
  }
  return null;
}

/** @internal What the stacking passes left of a box, for a test to hold
 *  what a layout kept to what a build of the whole document works out: the
 *  layers it paints over its flow and below it, the boxes whose clips it is
 *  painted under, and, of an inline box that is a layer, what it has on its
 *  block's lines. Nothing of a box a clamp hides, or one in it, which no
 *  walk reaches and which keeps what it had. */
export function stackingOf(box: Box): {
  above: readonly Box[];
  below: readonly Box[];
  clips: readonly Box[];
  lines: number;
} {
  for (let at: Box | null = box; at; at = at.parent) {
    if (CLAMPED.has(at)) {
      return { above: NO_BOXES, below: NO_BOXES, clips: NO_BOXES, lines: 0 };
    }
  }
  return {
    above: STACKED.get(box) ?? NO_BOXES,
    below: NEGATIVE.get(box) ?? NO_BOXES,
    clips: CLIPS_BETWEEN.get(box) ?? NO_BOXES,
    lines: apartOf(box)?.lines.size ?? 0,
  };
}

function byZIndex(a: Box, b: Box): number {
  return layerOf(a) - layerOf(b);
}

/** The `z-index` a box is ordered by among its stacking context's layers:
 *  its own where one applies — to a positioned box, and to a flex or a grid
 *  item (CSS 2.1 9.9.1, CSS Flexbox 5.4) — and none for a box that is
 *  among them for being a stacking context alone, a transform's or an
 *  opacity's, which is painted in the document's order whatever `z-index`
 *  it was given. */
export function layerOf(box: Box): number {
  // a scope's `::view-transition` is drawn over all its scope holds, as the
  // document's is over the document from the top layer (CSS View
  // Transitions 2, 4)
  if (box.pseudo === 'view-transition' && !box.topLayer) {
    if (TRANSITION_KEYS.get(box) === 'view-transition') {
      return Number.MAX_SAFE_INTEGER;
    }
  }
  const style = box.style;
  const z = style.zIndex;
  if (z === 'auto') {
    // a block a positioned inline box was broken around, at the box's
    return style.position === 'static' ? (brokenZ(box) ?? 0) : 0;
  }
  return style.position !== 'static' || flexItem(box) ? z : 0;
}

/** Whether anything this box or its descendants draw is in the damage. */
function intersects(box: Box, options: PaintOptions): boolean {
  const damage = options.damage;
  if (!damage) return true;
  const x = box.boundsX + options.originX;
  const y = box.boundsY + options.originY;
  return (
    x < damage.x + damage.width &&
    x + box.boundsWidth > damage.x &&
    y < damage.y + damage.height &&
    y + box.boundsHeight > damage.y
  );
}

/**
 * A fill rectangle clamped to the neighbourhood of the damage.
 *
 * Load-bearing, not an optimization: the X protocol carries a fill's
 * position as Int16 and its size as Uint16, so the background of a box
 * hundreds of thousands of pixels tall *thrown at the server whole* dies in
 * the request encoder — the pixels beyond the viewport were never going to
 * exist, but the numbers still had to fit. The margin keeps rounded corners
 * and antialiasing outside the damage honest; with no damage at all the
 * Int16 envelope itself is the clamp.
 */
const CLAMP_PAD = 64;

/** `clampRect` with a margin of its own, as a `Rect`. */
function clampAround(options: PaintOptions, r: Rect, pad: number): Rect | null {
  const damage = options.damage;
  const x1 = Math.max(r.x, damage ? damage.x - pad : -COORD_LIMIT);
  const y1 = Math.max(r.y, damage ? damage.y - pad : -COORD_LIMIT);
  const x2 = Math.min(
    r.x + r.width,
    damage ? damage.x + damage.width + pad : COORD_LIMIT,
  );
  const y2 = Math.min(
    r.y + r.height,
    damage ? damage.y + damage.height + pad : COORD_LIMIT,
  );
  if (x2 <= x1 || y2 <= y1) return null;
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

function clampRect(
  options: PaintOptions,
  x: number,
  y: number,
  w: number,
  h: number,
): { x: number; y: number; w: number; h: number } | null {
  const damage = options.damage;
  const left = damage ? damage.x - CLAMP_PAD : -COORD_LIMIT;
  const top = damage ? damage.y - CLAMP_PAD : -COORD_LIMIT;
  const right = damage ? damage.x + damage.width + CLAMP_PAD : COORD_LIMIT;
  const bottom = damage ? damage.y + damage.height + CLAMP_PAD : COORD_LIMIT;
  const x1 = Math.max(x, left);
  const y1 = Math.max(y, top);
  const x2 = Math.min(x + w, right);
  const y2 = Math.min(y + h, bottom);
  if (x2 <= x1 || y2 <= y1) return null;
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/** A rectangle with its corners, square where they are null. */
interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
  corners: Corners | null;
}

/** A rectangle as the drawing calls take one. */
interface Span {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The turn back that sets what a box draws level with the page where the
 * frames of writing modes turn it (`sidesTurned`): an image's
 * content and a background's images and gradients are physical, upright
 * whatever way the box's lines run, as browsers draw them (CSS Writing
 * Modes 4, 7.1). The matrix the context is turned by about the frame's
 * origin, and what a rectangle in the frame's axes is in the axes it
 * turns to, whose whole pixels are whole pixels. Null where nothing is
 * turned, and for a table part's stand-in, which is in no frame.
 */
function levelOf(
  box: Frame,
): { matrix: [number, number, number, number]; span(r: Span): Span } | null {
  if (!framed.any) return null;
  return levelTurn(sidesTurned(box));
}

/** `levelOf`'s turn back for a box turned `turns` quarter turns
 *  clockwise on the page. */
function levelTurn(
  turns: number,
): { matrix: [number, number, number, number]; span(r: Span): Span } | null {
  if (turns === 1) {
    return {
      matrix: [0, -1, 1, 0],
      span: (r) => ({ x: -(r.y + r.h), y: r.x, w: r.h, h: r.w }),
    };
  }
  if (turns === 3) {
    return {
      matrix: [0, 1, -1, 0],
      span: (r) => ({ x: r.y, y: -(r.x + r.w), w: r.h, h: r.w }),
    };
  }
  if (turns === 2) {
    return {
      matrix: [-1, 0, 0, -1],
      span: (r) => ({ x: -(r.x + r.w), y: -(r.y + r.h), w: r.w, h: r.h }),
    };
  }
  return null;
}

/**
 * What a box drawn level with the page (`levelOf`) is painted with: the
 * matrix its draws go through now, the frame's turn and the one back, and
 * the damage in the axes it turns to. Where that comes to quarter turns
 * and a move by whole pixels — a frame painted on a surface of its own,
 * which is turned onto the page after, or one on the pixel grid — it is
 * told it has none: a raster kept at the size it is drawn at is copied
 * through a quarter turn pixel for pixel (`drawRaster`, `drawSvg`), where
 * the image itself drawn through it is resampled, and its edges washed
 * with what is past them.
 */
function levelOptions(
  options: PaintOptions,
  level: { matrix: [number, number, number, number]; span(r: Span): Span },
): PaintOptions {
  const through: Matrix = [...level.matrix, 0, 0];
  const now = options.matrix ? multiply(options.matrix, through) : through;
  const unit = (v: number) => Math.abs(Math.abs(v) - 1) < 1e-9;
  const none = (v: number) => Math.abs(v) < 1e-9;
  const quarter =
    (unit(now[0]) && none(now[1]) && none(now[2]) && unit(now[3])) ||
    (none(now[0]) && unit(now[1]) && unit(now[2]) && none(now[3]));
  const whole =
    quarter &&
    Math.abs(now[4] - Math.round(now[4])) < 1e-9 &&
    Math.abs(now[5] - Math.round(now[5])) < 1e-9;
  return {
    ...options,
    matrix: whole ? undefined : now,
    damage: options.damage && levelRect(level, options.damage),
  };
}

/** A `Rect` through `levelOf`'s turn. */
function levelRect(level: { span(r: Span): Span }, r: Rect): Rect {
  const s = level.span({ x: r.x, y: r.y, w: r.width, h: r.height });
  return { x: s.x, y: s.y, width: s.w, height: s.h };
}

/**
 * `clampRect` for a rectangle that may be rounded, with the corners it is
 * left with. Where no radius is larger than `CLAMP_PAD` they are its own,
 * and it is cut as a square one is: a corner the cut leaves on a cut edge
 * curves no further in from it than the margin, which keeps it out of what
 * is painted. A larger radius, a circle's or a pill's, would bend into it
 * — a circle 400 across repainted a strip at a time was another shape in
 * every strip across its curve — so there the window is moved out past
 * any curve it would cross, and a corner on a side it cut is square
 * (`cutRounded`, as a rounded border's ring is cut).
 */
function clampArea(
  options: PaintOptions,
  x: number,
  y: number,
  w: number,
  h: number,
  corners: Corners | null,
): Area | null {
  if (corners && curvesPast(corners, CLAMP_PAD)) {
    const shape = { rect: { x, y, width: w, height: h }, corners };
    const cut = cutRounded(roundedWindow(options, [shape]), shape);
    if (!cut) return null;
    const { rect } = cut;
    return {
      x: rect.x,
      y: rect.y,
      w: rect.width,
      h: rect.height,
      corners: cut.corners,
    };
  }
  const rect = clampRect(options, x, y, w, h);
  return rect && { x: rect.x, y: rect.y, w: rect.w, h: rect.h, corners };
}

/**
 * Two rounded rectangles drawn against each other — a shadow's shape and
 * the box it is clipped out of, a hole and what it is cut in — cut to one
 * window, `pad` round what the paint reaches, as `clampArea` cuts one:
 * where neither has a corner that curves further than `CLAMP_PAD`, as
 * square ones are, keeping their corners, and otherwise to a window moved
 * out past every curve of either it would cross, each square on the sides
 * it cut. `CLAMP_PAD` and not `pad`, because what a shadow's margin has
 * past it is what the blur casts back across the cut, and a corner bent
 * into the margin is cast that far further in. Null for one with nothing
 * in the window.
 */
function clampPair(
  options: PaintOptions,
  pad: number,
  a: Rounded,
  b: Rounded,
): [Rounded | null, Rounded | null] {
  if (!curvesPast(a.corners, CLAMP_PAD) && !curvesPast(b.corners, CLAMP_PAD)) {
    return [clampKeeping(options, a, pad), clampKeeping(options, b, pad)];
  }
  const cut = roundedWindow(options, [a, b], pad);
  return [cutRounded(cut, a), cutRounded(cut, b)];
}

/** `clampAround` for a rounded rectangle, keeping its corners. */
function clampKeeping(
  options: PaintOptions,
  { rect, corners }: Rounded,
  pad: number,
): Rounded | null {
  const cut = clampAround(options, rect, pad);
  return cut && { rect: cut, corners };
}

/** Whether a corner curves further than `by` along either of its sides. */
function curvesPast({ x, y }: Corners, by: number): boolean {
  for (let i = 0; i < 4; i += 1) if (x[i] > by || y[i] > by) return true;
  return false;
}

function paintBackground(
  ctx: PaintContext,
  box: Frame,
  options: PaintOptions,
  style: ComputedStyle,
): void {
  const color = style.backgroundColor;
  const gradient = style.backgroundGradient;
  const solid = !isTransparent(color);
  if (!solid && !gradient) return;
  const rect = clipArea(
    box,
    options,
    style,
    !!(ctx.roundRect && ctx.fill && ctx.beginPath),
  );
  if (!rect) return;
  const rounded = rect.corners;
  const fill = (): void => {
    if (rounded) {
      ctx.beginPath!();
      roundedRect(ctx, rect.x, rect.y, rect.w, rect.h, rounded);
      ctx.fill!();
    } else ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  };
  if (solid) {
    ctx.fillStyle = inkColor(color as string, style.color);
    fill();
  }
  if (gradient) {
    // over the colour, as the layer an image is: the size of the padding
    // box, which is where it starts, and repeated under the borders — or
    // the viewport's, where it is fixed; its line runs across the whole of
    // it, not the part this paint reaches
    const fixed = fixedGround(style) && (options.viewport ?? options.canvas);
    const origin = fixed || originBox(box, options, style);
    const at = snapped(origin.x, origin.y, origin.width, origin.height);
    // level with the page in a frame that turns the box (`levelOf`), cut
    // to its corners where they are before the turn
    const level = levelOf(box);
    if (level && ctx.transform && ctx.save && ctx.restore) {
      ctx.save();
      if (rounded && ctx.beginPath && ctx.clip) {
        ctx.beginPath();
        roundedRect(ctx, rect.x, rect.y, rect.w, rect.h, rounded);
        ctx.clip();
      }
      ctx.transform(...level.matrix, 0, 0);
      paintGradient(
        ctx,
        style,
        gradient,
        level.span(rect),
        levelRect(level, at),
        levelOptions(options, level),
      );
      ctx.restore();
      return;
    }
    if (rounded && style.backgroundSize !== 'auto' && ctx.clip) {
      // tiles of the size it was given, cut to the rounded shape
      ctx.save();
      ctx.beginPath!();
      roundedRect(ctx, rect.x, rect.y, rect.w, rect.h, rounded);
      ctx.clip();
      paintGradient(ctx, style, gradient, rect, at, options);
      ctx.restore();
    } else if (rounded) {
      // one fill in the rounded shape; under the borders it carries on
      // with its end colours where a browser would show the next tile
      if (!(at.width > 0 && at.height > 0)) return;
      const paint = gradientFill(
        ctx,
        gradient,
        at.x,
        at.y,
        at.width,
        at.height,
        style.color,
        rect,
      );
      if (paint) fillGradient(ctx, paint, rect, rounded);
    } else paintGradient(ctx, style, gradient, rect, at, options);
  }
}

/** A rectangle with each edge on the pixel it falls nearest. */
function snapped(x: number, y: number, w: number, h: number): Rect {
  const left = Math.round(x);
  const top = Math.round(y);
  return {
    x: left,
    y: top,
    width: Math.round(x + w) - left,
    height: Math.round(y + h) - top,
  };
}

/** A gradient's own size: none, and no ratio. */
const NO_SIZE: IntrinsicSize = { width: null, height: null, ratio: 0 };

/**
 * A gradient layer across `area`: an image the size `background-size`
 * gives it, the size of `at` where that is `auto` (CSS Backgrounds 3, 3.9 —
 * an image with no size of its own is the size of its positioning area),
 * placed by `background-position` and repeated as `background-repeat`
 * says. Each tile is its own fill, so a tile's colours are the first's.
 */
function paintGradient(
  ctx: PaintContext,
  style: ComputedStyle,
  gradient: Gradient,
  area: { x: number; y: number; w: number; h: number },
  at: Rect,
  options: PaintOptions,
): void {
  // a gradient has no size of its own: the positioning area's, unless
  // `background-size` gives it one, and then `background-position` places
  // it in the area as it does an image
  let repeat = style.backgroundRepeat;
  let [w, h] = roundedTile(
    style.backgroundSize,
    repeat,
    sizedTile(style.backgroundSize, NO_SIZE, at, 1),
    at,
  );
  if (!(w > 0 && h > 0)) return;
  // a tile as large as its area is placed by a length all the same: only
  // a percentage of the room it leaves comes to nothing
  const x0 = at.x + resolve(style.backgroundPositionX, at.width - w);
  const y0 = at.y + resolve(style.backgroundPositionY, at.height - h);
  const cell = periodicCell(gradient, w, h, x0, y0, area, repeat);
  if (cell) {
    gradient = cell.gradient;
    w = cell.w;
    h = cell.h;
    repeat = cell.repeat;
  }
  const across = tileRun(
    repeat[0],
    x0,
    w,
    area.x,
    area.x + area.w,
    at.x,
    at.width,
  );
  const down = tileRun(
    repeat[1],
    y0,
    h,
    area.y,
    area.y + area.h,
    at.y,
    at.height,
  );
  const { from: fromX, to: toX, step: stepX } = across;
  const { from: fromY, to: toY, step: stepY } = down;
  if (
    Math.ceil((toX - fromX) / stepX) * Math.ceil((toY - fromY) / stepY) >
    MAX_TILES
  ) {
    // a sliver of a root repeated down a long canvas: the one tile, and
    // its end colours on past it
    gradientTile(ctx, gradient, x0, y0, w, h, style.color, area, options);
    return;
  }
  if (
    stepX === w &&
    stepY === h &&
    gradientLines(
      ctx,
      gradient,
      w,
      h,
      style.color,
      { fromX, toX, fromY, toY },
      area,
      options,
    )
  ) {
    return;
  }
  if (
    stepX === w &&
    stepY === h &&
    Math.ceil((toX - fromX) / w) * Math.ceil((toY - fromY) / h) > BLOCK_FROM &&
    gradientBlocks(
      ctx,
      gradient,
      w,
      h,
      style.color,
      { fromX, toX, fromY, toY },
      repeats(repeat[0], toX - fromX, w),
      repeats(repeat[1], toY - fromY, h),
      area,
      options,
    )
  ) {
    return;
  }
  for (let y = fromY; y < toY; y += stepY) {
    const top = Math.max(y, area.y);
    const bottom = Math.min(y + h, area.y + area.h);
    if (bottom <= top) continue;
    for (let x = fromX; x < toX; x += stepX) {
      const left = Math.max(x, area.x);
      const right = Math.min(x + w, area.x + area.w);
      if (right <= left) continue;
      const tile = { x: left, y: top, w: right - left, h: bottom - top };
      gradientTile(ctx, gradient, x, y, w, h, style.color, tile, options);
    }
  }
}

/**
 * A repeating gradient straight down or across, whose period is a few whole
 * pixels, as the cell it repeats in: a hatch of 1px lines over a window
 * unrolls to a thousand stops, which CoreGraphics searches for each pixel
 * and which `gradientRuns` fills a line at a time, and a cell of a few
 * dozen pixels is shaded once and copied (`gradientBlocks`). The cell is a
 * whole number of periods, with the stops moved so that it holds the box's
 * pattern wherever it lands. Only where the box is the whole positioning
 * area's tile and no repeat shows beyond it, and the tile has room for
 * several cells; null where it is not done.
 */
function periodicCell(
  gradient: Gradient,
  w: number,
  h: number,
  x0: number,
  y0: number,
  area: { x: number; y: number; w: number; h: number },
  repeat: ComputedStyle['backgroundRepeat'],
): {
  gradient: Gradient;
  w: number;
  h: number;
  repeat: ComputedStyle['backgroundRepeat'];
} | null {
  if (gradient.kind !== 'linear' || !gradient.repeating || gradient.corner) {
    return null;
  }
  const angle = lineAngle(gradient, w, h);
  const dx = Math.sin(angle);
  const dy = -Math.cos(angle);
  const down = Math.abs(dx) < 1e-9;
  if (!down && Math.abs(dy) >= 1e-9) return null;
  const axis = down ? 1 : 0;
  if (repeat[axis] !== 'repeat') return null;
  const size = down ? h : w;
  const start = down ? y0 : x0;
  const lo = down ? area.y : area.x;
  const hi = lo + (down ? area.h : area.w);
  if (lo < start || hi > start + size) return null;
  const at = stopOffsets(gradient.stops, size).map((t) => t * size);
  const period = at[at.length - 1] - at[0];
  if (!(period >= 1) || size < 8 * period) return null;
  let cell = 0;
  for (let k = 1; k <= 64 && k * period <= 128; k += 1) {
    const length = k * period;
    if (Math.abs(length - Math.round(length)) < 1e-6) {
      cell = Math.round(length);
      break;
    }
  }
  if (!cell) return null;
  cell *= Math.ceil(16 / cell);
  if (size < 4 * cell) return null;
  // where along the line a pixel of the cell is, as the box has it
  const shift = dx + dy < 0 ? size - cell : 0;
  const stops = gradient.stops.map((stop, i) => ({
    ...stop,
    at: at[i] - shift,
  }));
  const modes: [RepeatMode, RepeatMode] = [repeat[0], repeat[1]];
  return {
    gradient: { ...gradient, stops },
    w: down ? w : cell,
    h: down ? cell : h,
    repeat: modes as ComputedStyle['backgroundRepeat'],
  };
}

/**
 * A gradient's tiles copied from a block of them, as a small image's are
 * (`tileBlock`): one tile shaded on a raster kept for it, `w` by `h` at its
 * corner, and the block made of it drawn across the tiles, cut to `area`.
 * Tailwind's docs hatch their gutters with a `repeating-linear-gradient`
 * ten pixels a side, and each of the hundreds of tiles a paint reached was
 * the gradient's stops laid down again, their colours read again and the
 * tile shaded again: most of a frame of a scroll on a Mac. Only where the
 * context draws in whole pixels of its own and every tile's corner and the
 * area's edges are whole pixels, so a tile copied is the tile shaded there,
 * pixel for pixel — a translucent one may come out a level apart, the
 * store-and-composite rounding a kept raster has, and so may the edge a
 * rounded box cuts it at. False where it is not drawn so, and the tiles
 * are shaded one by one.
 */
function gradientBlocks(
  ctx: PaintContext,
  gradient: Gradient,
  w: number,
  h: number,
  currentColor: string,
  run: { fromX: number; toX: number; fromY: number; toY: number },
  across: boolean,
  down: boolean,
  area: { x: number; y: number; w: number; h: number },
  options: PaintOptions,
): boolean {
  const keep = options.tilesKept;
  if (!keep || !ctx.drawImage || !ctx.getTransform) return false;
  const { fromX, toX, fromY, toY } = run;
  const m = ctx.getTransform();
  // a box drawn small through a matrix — a page's thumbnail of its own
  // stage, a 20px dot grid at a twelfth of its size, over a thousand
  // tiles — is no pixel for pixel copy of anything, and each tile shaded
  // on its own, a hundred stops apiece, was most of a frame there
  const shrunk =
    !!options.matrix &&
    m.b === 0 &&
    m.c === 0 &&
    m.a > 0 &&
    m.d > 0 &&
    m.a < 1 &&
    m.d < 1;
  if (options.matrix && !shrunk) return false;
  if (
    !(
      shrunk ? [w, h] : [w, h, fromX, fromY, area.x, area.y, area.w, area.h]
    ).every(Number.isInteger)
  ) {
    return false;
  }
  if (!shrunk) {
    if (m.a !== 1 || m.b !== 0 || m.c !== 0 || m.d !== 1) return false;
    if (!Number.isInteger(m.e) || !Number.isInteger(m.f)) return false;
  }
  const tile = keep(
    `gradient ${JSON.stringify(gradient)} ${currentColor} ${w}x${h}`,
    w,
    h,
    (sctx) => {
      const whole = { x: 0, y: 0, w, h };
      gradientTile(sctx, gradient, 0, 0, w, h, currentColor, whole, options);
    },
  );
  if (!tile) return false;
  const block = tileBlock(tile, w, h, across, down, options) ?? {
    surface: tile,
    width: w,
    height: h,
  };
  const bw = block.width;
  const bh = block.height;
  if (
    Math.ceil((toX - fromX) / bw) * Math.ceil((toY - fromY) / bh) >
    MAX_TILES
  ) {
    return false;
  }
  // only what the paint reaches: a window's background is one box, and its
  // damage is most often a small part of it
  const damage = shrunk ? null : options.damage;
  const reach = damage
    ? {
        x: Math.max(area.x, Math.floor(damage.x - m.e)),
        y: Math.max(area.y, Math.floor(damage.y - m.f)),
        r: Math.min(area.x + area.w, Math.ceil(damage.x + damage.width - m.e)),
        b: Math.min(area.y + area.h, Math.ceil(damage.y + damage.height - m.f)),
      }
    : { x: area.x, y: area.y, r: area.x + area.w, b: area.y + area.h };
  if (reach.r <= reach.x || reach.b <= reach.y) return true;
  const right = reach.r;
  const bottom = reach.b;
  const startY = fromY + Math.max(0, Math.floor((reach.y - fromY) / bh)) * bh;
  const startX = fromX + Math.max(0, Math.floor((reach.x - fromX) / bw)) * bw;
  for (let y = startY; y < toY && y < bottom; y += bh) {
    const top = Math.max(y, reach.y);
    const end = Math.min(y + bh, bottom);
    if (end <= top) continue;
    for (let x = startX; x < toX && x < right; x += bw) {
      const left = Math.max(x, reach.x);
      const far = Math.min(x + bw, right);
      if (far <= left) continue;
      ctx.drawImage(
        block.surface,
        left - x,
        top - y,
        far - left,
        end - top,
        left,
        top,
        far - left,
        end - top,
      );
    }
  }
  return true;
}

/** Whether a repeating gradient of flat runs is drawn as its lines
 *  (`gradientLines`), which a test turns off to hold them to its tiles. */
let gradientLinesDrawn = true;
export function gradientLinesOn(on: boolean): void {
  gradientLinesDrawn = on;
}

/**
 * A gradient straight across or down that is runs of one colour, opaque or
 * none, repeated edge to edge, as the lines it is: each opaque run filled
 * once a period, as long as the paint reaches along the other axis, where
 * it is the same colour all the way. A grid of 1px lines every 26px under
 * a page is two such, `linear-gradient(#e3ebf6 1px, transparent 1px)` and
 * its turn, and copied in blocks of tiles (`gradientBlocks`) each strip a
 * scroll exposed was a megapixel of copies, nearly all of it transparent,
 * where it is a few dozen rectangles. Each pixel is the one a tile filled
 * by `gradientRuns` has, which is what a block is copied from. Only where
 * the context draws in whole pixels of its own; false where it is not done.
 */
function gradientLines(
  ctx: PaintContext,
  gradient: Gradient,
  w: number,
  h: number,
  currentColor: string,
  run: { fromX: number; toX: number; fromY: number; toY: number },
  area: { x: number; y: number; w: number; h: number },
  options: PaintOptions,
): boolean {
  if (!gradientLinesDrawn) return false;
  if (options.matrix || !ctx.getTransform || !ctx.fillRect) return false;
  const { fromX, toX, fromY, toY } = run;
  if (
    ![w, h, fromX, fromY, toX, toY, area.x, area.y, area.w, area.h].every(
      Number.isInteger,
    )
  ) {
    return false;
  }
  const m = ctx.getTransform();
  if (m.a !== 1 || m.b !== 0 || m.c !== 0 || m.d !== 1) return false;
  if (!Number.isInteger(m.e) || !Number.isInteger(m.f)) return false;
  const tile = unrolled(gradient, w, h, currentColor);
  const across = straightAcross(tile);
  if (across === null) return false;
  const length = across ? w : h;
  const runs = runsAlong(tile, 0, 0, w, h, currentColor, 0, length);
  if (!runs || runs.merged.some((piece) => piece.flat === null)) return false;
  const lines = runs.merged.filter((piece) => runs.rgba[piece.flat!]![3] > 0);
  // only what the paint reaches, as `gradientBlocks` has it
  const damage = options.damage;
  const reach = damage
    ? {
        x: Math.max(area.x, Math.floor(damage.x - m.e)),
        y: Math.max(area.y, Math.floor(damage.y - m.f)),
        r: Math.min(area.x + area.w, Math.ceil(damage.x + damage.width - m.e)),
        b: Math.min(area.y + area.h, Math.ceil(damage.y + damage.height - m.f)),
      }
    : { x: area.x, y: area.y, r: area.x + area.w, b: area.y + area.h };
  // along the gradient, and across it, where the tiles are
  const lo = Math.max(across ? reach.x : reach.y, across ? fromX : fromY);
  const hi = Math.min(across ? reach.r : reach.b, across ? toX : toY);
  const top = Math.max(across ? reach.y : reach.x, across ? fromY : fromX);
  const end = Math.min(across ? reach.b : reach.r, across ? toY : toX);
  if (hi <= lo || end <= top) return true;
  const first = across ? fromX : fromY;
  for (
    let at = first + Math.max(0, Math.floor((lo - first) / length)) * length;
    at < hi;
    at += length
  ) {
    for (const line of lines) {
      const a = Math.max(lo, at + line.a);
      const b = Math.min(hi, at + line.b);
      if (b <= a) continue;
      ctx.fillStyle = runs.colors[line.flat!];
      if (across) ctx.fillRect(a, top, b - a, end - top);
      else ctx.fillRect(top, a, end - top, b - a);
    }
  }
  return true;
}

/** A gradient `w` by `h` at (`x`, `y`), filled in `part` of it. */
function gradientTile(
  ctx: PaintContext,
  gradient: Gradient,
  x: number,
  y: number,
  w: number,
  h: number,
  currentColor: string,
  part: { x: number; y: number; w: number; h: number },
  options: PaintOptions,
): void {
  gradient = unrolled(gradient, w, h, currentColor);
  if (gradientRuns(ctx, gradient, x, y, w, h, currentColor, part, options)) {
    return;
  }
  shadedPart(ctx, gradient, x, y, w, h, currentColor, part, options);
}

/** Whether a colour is written as no ink at all, which only says yes for
 *  the spellings that are certain. */
function clearInk(color: string): boolean {
  return (
    color === 'transparent' ||
    /^#[0-9a-f]{3}0$/i.test(color) ||
    /^#[0-9a-f]{6}00$/i.test(color) ||
    /^rgba\([^)]*[,/]\s*0(\.0*)?\s*\)$/i.test(color) ||
    /^hsla\([^)]*[,/]\s*0(\.0*)?%?\s*\)$/i.test(color)
  );
}

/**
 * The part of `part` a radial gradient that ends in no ink can draw in: the
 * box its last stop's ellipse sits in, which is all of it that shows. A
 * sparkle is a `radial-gradient(circle at 8% 18%, #fff 1px, #0000 3px)`
 * across a box the size of the page, and shaded across all of it
 * CoreGraphics spent most of a frame of villagecinemas.com.au's resize on
 * twenty of them. Null where there is nothing of it in `part`; `part` itself
 * where the gradient is not such a one.
 */
function radialReach(
  gradient: Gradient,
  x: number,
  y: number,
  w: number,
  h: number,
  part: { x: number; y: number; w: number; h: number },
): { x: number; y: number; w: number; h: number } | null {
  if (gradient.kind !== 'radial' || gradient.repeating) return part;
  const stops = gradient.stops;
  if (!stops.length || !clearInk(stops[stops.length - 1].color)) return part;
  const { cx, cy, rx, ry } = radialShape(gradient, w, h);
  if (!(rx > 0 && ry > 0)) return part;
  const at = stopOffsets(stops, rx);
  const reach = at[at.length - 1];
  if (!(reach >= 0) || !Number.isFinite(reach)) return part;
  const ex = rx * reach + 1;
  const ey = ry * reach + 1;
  const left = Math.max(part.x, x + cx - ex);
  const top = Math.max(part.y, y + cy - ey);
  const right = Math.min(part.x + part.w, x + cx + ex);
  const bottom = Math.min(part.y + part.h, y + cy + ey);
  if (right <= left || bottom <= top) return null;
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** A gradient shaded in `part`: from a strip of it where that pays
 *  (`gradientStrip`), and filled where it does not. */
function shadedPart(
  ctx: PaintContext,
  gradient: Gradient,
  x: number,
  y: number,
  w: number,
  h: number,
  currentColor: string,
  part: { x: number; y: number; w: number; h: number },
  options: PaintOptions,
): void {
  const inDot = radialReach(gradient, x, y, w, h, part);
  if (!inDot) return;
  part = inDot;
  if (gradientStrip(ctx, gradient, x, y, w, h, currentColor, part, options)) {
    return;
  }
  if (gradientRaster(ctx, gradient, x, y, w, h, currentColor, part, options)) {
    return;
  }
  const paint = gradientFill(ctx, gradient, x, y, w, h, currentColor, part);
  if (paint) fillGradient(ctx, paint, part);
}

/** Whether a linear gradient runs straight across (true) or down
 *  (false); null where it runs any other way, or from a corner. */
function straightAcross(gradient: Gradient): boolean | null {
  if (gradient.kind !== 'linear' || gradient.corner) return null;
  if (Math.abs(Math.cos(gradient.angle)) < 1e-9) return true;
  if (Math.abs(Math.sin(gradient.angle)) < 1e-9) return false;
  return null;
}

/**
 * The runs of a gradient `w` by `h` at (`x`, `y`) straight across or down,
 * from `lo` to `hi` along it, as the pixels whose centres they hold: each
 * one colour (`flat`, the stop it is) where it is opaque or transparent,
 * and null where it is shaded — between two colours, or translucent, whose
 * alpha a fill and a shading may round a level apart. A run of one colour
 * beside another of the same is one. Null where a pixel's centre is on a
 * stop, which is either run's as the floating point of the two has it, or
 * a colour is not one this reads.
 */
function runsAlong(
  gradient: Gradient,
  x: number,
  y: number,
  w: number,
  h: number,
  currentColor: string,
  lo: number,
  hi: number,
): {
  across: boolean;
  stops: readonly GradientStop[];
  at: number[];
  start: number;
  dir: number;
  length: number;
  colors: string[];
  rgba: (number[] | null)[];
  merged: { a: number; b: number; flat: number | null }[];
} | null {
  if (gradient.kind !== 'linear') return null;
  const across = straightAcross(gradient);
  if (across === null) return null;
  const length = across ? w : h;
  if (!(length > 0)) return null;
  // where each stop is along the axis, as `linearGradient` lays its line
  const stops = gradient.stops;
  const dir = across ? Math.sin(gradient.angle) : -Math.cos(gradient.angle);
  const start = across ? x + w / 2 - (dir * w) / 2 : y + h / 2 - (dir * h) / 2;
  const at = stopOffsets(stops, length);
  const colors = stops.map((stop) => inkColor(stop.color, currentColor));
  const rgba = colors.map((color) => rgbaOf(color));
  if (rgba.some((c) => c === null)) return null;
  const same = (i: number, j: number): boolean =>
    rgba[i]!.every((v, k) => v === rgba[j]![k]);
  // The runs between stops along the line, and the ends past the first
  // stop and the last, as the pixels whose centres they hold: one colour
  // where it is opaque or transparent — a fill and a shading may round a
  // translucent one's alpha a level apart — and shaded otherwise.
  const edge = (t: number): number => start + dir * length * t;
  const pieces: { a: number; b: number; flat: number | null }[] = [];
  const n = stops.length;
  const runs: [number, number, number | null][] = [[-Infinity, at[0], 0]];
  for (let i = 0; i + 1 < n; i += 1) {
    if (at[i + 1] > at[i])
      runs.push([at[i], at[i + 1], same(i, i + 1) ? i : null]);
  }
  runs.push([at[n - 1], Infinity, n - 1]);
  for (const [from, to, run] of runs) {
    // the ends past the first and the last stop go off the way the line does
    let p = edge(from);
    let q = edge(to);
    if (p > q) [p, q] = [q, p];
    // a pixel whose centre a stop is on is either run's, as the floating
    // point of the two has it: left to the shading
    for (const e of [p, q]) {
      if (
        Number.isFinite(e) &&
        Math.abs(e - 0.5 - Math.round(e - 0.5)) < 1e-6
      ) {
        return null;
      }
    }
    const a = Math.max(lo, Math.ceil(p - 0.5));
    const b = Math.min(hi, Math.ceil(q - 0.5));
    if (b <= a) continue;
    // a translucent run is shaded with the rest: CoreGraphics fills one a
    // level apart from where it shades it
    const alpha = run === null ? 0.5 : rgba[run]![3];
    const flat = alpha === 0 || alpha === 1 ? run : null;
    pieces.push({ a, b, flat });
  }
  pieces.sort((u, v) => u.a - v.a);
  const merged: { a: number; b: number; flat: number | null }[] = [];
  for (const piece of pieces) {
    const last = merged[merged.length - 1];
    if (
      last &&
      last.b === piece.a &&
      (last.flat === piece.flat ||
        (last.flat !== null &&
          piece.flat !== null &&
          same(last.flat, piece.flat)))
    ) {
      last.b = piece.b;
    } else merged.push({ ...piece });
  }
  return { across, stops, at, start, dir, length, colors, rgba, merged };
}

/**
 * A gradient straight across or down whose stops hold one colour over a
 * run, drawn a run at a time: an opaque run filled with the one colour it
 * is, a transparent one not at all, and what runs between two colours — or
 * is translucent, whose alpha a fill and a shading may round a level
 * apart — shaded as before. A page paints a column with one:
 * `linear-gradient(to right, #fff 66%, #e5ede8 66%)` behind Zen Garden
 * 214's sidebar was shaded and copied down the window at every frame of a
 * resize. A pixel takes the colour at its centre, which is where ntk's
 * shading samples, pixel for pixel; CoreGraphics puts a hard stop a column
 * either side of a pixel's centre, as the rectangle and the clip it shades
 * through have it, so a repaint of part of such a gradient could move the
 * stop by a column there before, and a run filled holds it where its centre
 * is. Only where the context draws in whole pixels of its own. False where
 * it is not drawn so.
 */
function gradientRuns(
  ctx: PaintContext,
  gradient: Gradient,
  x: number,
  y: number,
  w: number,
  h: number,
  currentColor: string,
  part: { x: number; y: number; w: number; h: number },
  options: PaintOptions,
): boolean {
  if (options.matrix || !ctx.getTransform || !canClip(ctx)) return false;
  const { x: px, y: py, w: pw, h: ph } = part;
  if (![px, py, pw, ph].every(Number.isInteger)) return false;
  const m = ctx.getTransform();
  if (m.a !== 1 || m.b !== 0 || m.c !== 0 || m.d !== 1) return false;
  if (!Number.isInteger(m.e) || !Number.isInteger(m.f)) return false;
  const along = gradient.kind === 'linear' ? straightAcross(gradient) : null;
  if (along === null) return false;
  const lo = along ? px : py;
  const hi = lo + (along ? pw : ph);
  const runs = runsAlong(gradient, x, y, w, h, currentColor, lo, hi);
  if (!runs) return false;
  const { across, stops, at, start, dir, length, colors, rgba, merged } = runs;
  const fills: { a: number; b: number; flat: number }[] = [];
  for (const { a, b, flat } of merged)
    if (flat !== null) fills.push({ a, b, flat });
  if (!fills.length) return false;
  const span = (a: number, b: number) =>
    across
      ? { x: a, y: py, w: b - a, h: ph }
      : { x: px, y: a, w: pw, h: b - a };
  // what is shaded is the part shaded whole, as before, cut to what is not
  // filled, as a repaint of part of it is
  const shaded = (a: number, b: number): void => {
    // only the stops the piece sees: a hatch of a thousand stops shaded a
    // line at a time was a gradient of a thousand stops made for each
    const seen = stopsSeen(
      stops,
      at,
      (a - start) / (dir * length),
      (b - start) / (dir * length),
    );
    const sub = seen ? { ...gradient, stops: seen } : gradient;
    pushClip(ctx, span(a, b), null);
    if (b - a < 4 * STRIP) {
      const paint = gradientFill(ctx, sub, x, y, w, h, currentColor, part);
      if (paint) fillGradient(ctx, paint, part);
    } else shadedPart(ctx, sub, x, y, w, h, currentColor, part, options);
    ctx.restore();
  };
  let from = lo;
  for (const fill of fills) {
    if (fill.a > from) shaded(from, fill.a);
    if (rgba[fill.flat]![3] > 0) {
      const r = span(fill.a, fill.b);
      ctx.fillStyle = colors[fill.flat];
      ctx.fillRect(r.x, r.y, r.w, r.h);
    }
    from = fill.b;
  }
  if (hi > from) shaded(from, hi);
  return true;
}

/**
 * The stops of a gradient that colour a stretch of its line, `t0` to `t1` of
 * its length, and the one either side of it: the same colours there, and a
 * line as long as the stops' own, since each stop keeps its place. Null where
 * that is all of them, or too few to be a gradient.
 */
function stopsSeen(
  stops: readonly GradientStop[],
  at: readonly number[],
  t0: number,
  t1: number,
): GradientStop[] | null {
  const lo = Math.min(t0, t1);
  const hi = Math.max(t0, t1);
  if (stops.length < MANY_STOPS) return null;
  let first = 0;
  while (first + 1 < at.length && at[first + 1] <= lo) first += 1;
  let last = at.length - 1;
  while (last - 1 > first && at[last - 1] >= hi) last -= 1;
  if (last - first + 1 >= stops.length) return null;
  return stops.slice(first, last + 1);
}

/** The most stops a gradient has before a piece of it is made of the stops
 *  it sees alone (`stopsSeen`). */
const MANY_STOPS = 32;

/** How wide a strip of a gradient is shaded (`gradientStrip`). */
const STRIP = 64;

/** The least a gradient fills before it is shaded as a strip. */
const STRIP_AREA = 64 * 1024;

/**
 * A linear gradient that runs straight down or straight across, filled in
 * `part` from a strip of it `STRIP` pixels wide, shaded on a surface and
 * copied along the axis its colours do not change on. A gradient is
 * shaded a pixel at a time, which on macOS is some 3.6 ns a pixel at 2x,
 * and a copy of pixels as they are a tenth of that: a page's body,
 * `linear-gradient(to bottom, …)` from its top to its foot, took 7 ms of
 * every frame that repainted most of a window. Only where the context
 * draws in whole pixels of its own, a copy landing on the pixels the strip
 * was shaded for, and only where a part is large enough to be worth a
 * surface; false where it is not done, and the gradient is filled itself.
 */
function gradientStrip(
  ctx: PaintContext,
  gradient: Gradient,
  x: number,
  y: number,
  w: number,
  h: number,
  currentColor: string,
  part: { x: number; y: number; w: number; h: number },
  options: PaintOptions,
): boolean {
  if (gradient.kind !== 'linear' || gradient.corner) return false;
  const down = Math.abs(Math.sin(gradient.angle)) < 1e-9;
  if (!down && Math.abs(Math.cos(gradient.angle)) >= 1e-9) return false;
  const { x: px, y: py, w: pw, h: ph } = part;
  const long = down ? pw : ph;
  if (long < 4 * STRIP || pw * ph < STRIP_AREA) return false;
  if (!options.surface || !ctx.drawImage || !ctx.getTransform) return false;
  if (![px, py, pw, ph].every(Number.isInteger)) return false;
  const m = ctx.getTransform();
  if (m.a !== 1 || m.b !== 0 || m.c !== 0 || m.d !== 1) return false;
  if (!Number.isInteger(m.e) || !Number.isInteger(m.f)) return false;
  const sw = down ? STRIP : pw;
  const sh = down ? ph : STRIP;
  const surface = options.surface(sw, sh);
  if (!surface) return false;
  try {
    // the part's corner at the strip's
    const on = surface.getContext('2d') as PaintContext;
    const strip = { x: 0, y: 0, w: sw, h: sh };
    const paint = gradientFill(
      on,
      gradient,
      x - px,
      y - py,
      w,
      h,
      currentColor,
      strip,
    );
    if (!paint) return false;
    fillGradient(on, paint, strip);
    for (let at = 0; at < long; at += STRIP) {
      const n = Math.min(STRIP, long - at);
      if (down) ctx.drawImage(surface, 0, 0, n, ph, px + at, py, n, ph);
      else ctx.drawImage(surface, 0, 0, pw, n, px, py + at, pw, n);
    }
    return true;
  } finally {
    surface.destroy?.();
  }
}

/**
 * How many device pixels apart two stops of other colours are, at least,
 * for each pixel of a smooth gradient's raster (`gradientRaster`), and the
 * most it is made smaller than its tile. A quarter each way, and no less:
 * CoreGraphics shades a gradient a raster that small is not smooth in —
 * along one radius its steps went 7, 8, 13, 7, 7, 7, 7, 14 levels, and a
 * row and the next were a level apart — and drawn back up eight times,
 * each of its pixels was a blotch of the window's: a glow on a dark page
 * was a mottle of squares. A quarter is as smooth as the gradient shaded
 * where it is, and six orbs the size of a 2560 by 1600 window cost 6.2 ms
 * to shade at it where a sixteenth cost 0.4 (`smoothCanvas`, which shades
 * them every frame an animation moves them).
 */
const SMOOTH_PX = 24;
const SMOOTH_MOST = 4;

/**
 * How much smaller than its tile, `w` by `h`, a radial gradient may be drawn
 * and lose nothing a pixel would show: no two of its stops of other colours
 * nearer than `SMOOTH_PX` of its pixels, and no more than `SMOOTH_MOST`. 0
 * for one that is drawn as it is — a hard stop, a radius of nothing.
 */
function smoothScale(gradient: RadialGradient, w: number, h: number): number {
  // a hard edge at every period, which its one period of stops leaves out
  if (gradient.repeating) return 0;
  const { rx, ry } = radialShape(gradient, w, h);
  if (!(rx > 0 && ry > 0)) return 0;
  const at = stopOffsets(gradient.stops, rx);
  let apart = Infinity;
  for (let i = 1; i < at.length; i += 1) {
    if (gradient.stops[i].color === gradient.stops[i - 1].color) continue;
    apart = Math.min(apart, (at[i] - at[i - 1]) * Math.min(rx, ry));
  }
  return Math.min(SMOOTH_MOST, Math.floor(apart / SMOOTH_PX));
}

/**
 * A radial gradient whose colours change slowly across its tile, drawn from
 * a raster of the tile made smaller and kept (`PaintOptions.cached`),
 * scaled up smoothed: no two stops of other colours are fewer than
 * `SMOOTH_PX` raster pixels' worth apart, so a sample a few pixels apart
 * misses nothing a pixel would show. CoreGraphics shades a radial gradient
 * a pixel at a time, and melbcss.com's liquid glass, six orbs the size of
 * the window that an animation moves, was 65 ms of every frame of it on a
 * Mac at 2x. Kept by the gradient's value and its tile's size, and not
 * where the tile is, so a layer an animation moves draws the raster it
 * has. Only on a context that draws through a matrix as it draws anything
 * (`scalesText`): ntk's shades a gradient in the server, and draws one
 * where it is. False where it is not drawn so.
 */
function gradientRaster(
  ctx: PaintContext,
  gradient: Gradient,
  x: number,
  y: number,
  w: number,
  h: number,
  currentColor: string,
  part: { x: number; y: number; w: number; h: number },
  options: PaintOptions,
): boolean {
  if (gradient.kind !== 'radial' || ctx.scalesText !== true) return false;
  if (!options.cached || !ctx.drawImage) return false;
  if (part.w * part.h < STRIP_AREA) return false;
  const k = smoothScale(gradient, w, h);
  if (!(k >= 4)) return false;
  const sw = Math.max(1, Math.ceil(w / k));
  const sh = Math.max(1, Math.ceil(h / k));
  const key = `radial ${JSON.stringify(gradient)} ${currentColor} ${w} ${h} ${sw} ${sh}`;
  const raster = options.cached(key, sw, sh, (on) => {
    if (!on.transform) return;
    on.transform(sw / w, 0, 0, sh / h, 0, 0);
    const tile = { x: 0, y: 0, w, h };
    const paint = gradientFill(on, gradient, 0, 0, w, h, currentColor, tile);
    if (paint) fillGradient(on, paint, tile);
  });
  if (!raster) return false;
  ctx.drawImage(
    raster,
    ((part.x - x) * sw) / w,
    ((part.y - y) * sh) / h,
    (part.w * sw) / w,
    (part.h * sh) / h,
    part.x,
    part.y,
    part.w,
    part.h,
  );
  return true;
}

/**
 * A `linear-gradient()` across a box (CSS Images 3, 3.1.1): its line
 * through the box's centre at its angle, as long as the box is across at
 * that angle, so its ends are the colours at the corners that line points
 * to; a corner's angle is the one whose perpendicular runs through the
 * other two corners. A stop without a position is spread evenly between
 * its neighbours', and none is before the one before it. A stop off the
 * line lengthens it, so the colours at its ends are the ones between.
 */
function linearGradient(
  ctx: PaintContext,
  gradient: LinearGradient,
  x: number,
  y: number,
  w: number,
  h: number,
  currentColor: string,
  visible: { x: number; y: number; w: number; h: number } | null = null,
): unknown {
  const angle = lineAngle(gradient, w, h);
  const dx = Math.sin(angle);
  const dy = -Math.cos(angle);
  const length = Math.abs(w * dx) + Math.abs(h * dy);
  const stops = gradient.stops;
  const at = stopOffsets(stops, length);
  // the context's offsets are 0 to 1, so a line that stops reach past runs
  // from the first to the last, and the box sees the part of it between
  const from = Math.min(0, at[0]);
  const to = Math.max(1, at[at.length - 1]);
  const startX = x + w / 2 - (dx * length) / 2;
  const startY = y + h / 2 - (dy * length) / 2;
  const x0 = startX + dx * length * from;
  const y0 = startY + dy * length * from;
  const x1 = startX + dx * length * to;
  const y1 = startY + dy * length * to;
  const colors = stops.map((stop) => inkColor(stop.color, currentColor));
  if (
    visible &&
    length > 0 &&
    !(
      Math.abs(x0) < GRADIENT_REACH &&
      Math.abs(y0) < GRADIENT_REACH &&
      Math.abs(x1) < GRADIENT_REACH &&
      Math.abs(y1) < GRADIENT_REACH
    )
  ) {
    return clippedGradient(
      ctx,
      at as number[],
      colors,
      startX,
      startY,
      dx * length,
      dy * length,
      visible,
    );
  }
  const g = ctx.createLinearGradient!(x0, y0, x1, y1);
  addStops(
    g,
    (at as number[]).map((t) => (t - from) / (to - from)),
    colors,
  );
  return g;
}

/** How many times a repeating gradient's stops are laid down across a box
 *  at most: past it, a period is a few pixels or none across a large box,
 *  and the gradient is drawn as its average colour, as CSS lets one too
 *  fine for the device be (CSS Images 3, 3.4). */
const MAX_REPEATS = 512;

/**
 * A repeating gradient across a box `w` by `h` as the gradient that draws
 * the same there: its stops, from the first to the last, laid down again
 * and again along its line — a linear gradient's, as long as the box is
 * across at its angle, or a radial one's ray, out to the box's farthest
 * corner — at lengths, with the last colour of one period and the first of
 * the next meeting at its edge (CSS Images 3, 3.4). Every path a gradient
 * is painted along takes the one it comes to. A gradient that does not
 * repeat is itself.
 */
function unrolled(
  gradient: Gradient,
  w: number,
  h: number,
  currentColor: string,
): Gradient {
  gradient = gradientInInk(gradient, currentColor);
  if (!gradient.repeating || gradient.kind === 'conic') return gradient;
  let length: number;
  let reach: number;
  if (gradient.kind === 'linear') {
    const angle = lineAngle(gradient, w, h);
    length = Math.abs(w * Math.sin(angle)) + Math.abs(h * Math.cos(angle));
    reach = length;
  } else {
    const { cx, cy, rx, ry } = radialShape(gradient, w, h);
    if (!(rx > 0 && ry > 0)) return { ...gradient, repeating: undefined };
    length = rx;
    let far = 0;
    for (const px of [0, w]) {
      for (const py of [0, h]) {
        far = Math.max(far, Math.hypot((px - cx) / rx, (py - cy) / ry));
      }
    }
    reach = far * rx;
  }
  const at = stopOffsets(gradient.stops, length).map((t) => t * length);
  const colors = gradient.stops.map((stop) => stop.color);
  const first = at[0];
  const period = at[at.length - 1] - first;
  const stops: GradientStop[] = [];
  if (!(period > 0) || reach / period > MAX_REPEATS) {
    const average = averageColor(at, colors, currentColor);
    stops.push({ color: average, at: 0 }, { color: average, at: reach });
  } else {
    const from = Math.floor(-first / period);
    const to = Math.ceil((reach - first) / period);
    for (let k = from; k < to; k += 1) {
      for (let i = 0; i < at.length; i += 1) {
        stops.push({ color: colors[i], at: at[i] + k * period });
      }
    }
  }
  return { ...gradient, repeating: undefined, stops };
}

/** The colour a gradient's stops come to over one period, premultiplied:
 *  what a repeating one too fine to show is drawn as. */
function averageColor(
  at: readonly number[],
  colors: readonly string[],
  currentColor: string,
): string {
  const rgba = colors.map(
    (c) => rgbaOf(inkColor(c, currentColor)) ?? [0, 0, 0, 0],
  );
  const sum = [0, 0, 0, 0];
  let span = 0;
  for (let i = 1; i < at.length; i += 1) {
    const d = at[i] - at[i - 1];
    if (!(d > 0)) continue;
    span += d;
    for (const c of [rgba[i - 1], rgba[i]]) {
      sum[0] += (c[0] * c[3] * d) / 2;
      sum[1] += (c[1] * c[3] * d) / 2;
      sum[2] += (c[2] * c[3] * d) / 2;
      sum[3] += (c[3] * d) / 2;
    }
  }
  if (!(span > 0)) return colors[colors.length - 1];
  const a = sum[3] / span;
  if (!(a > 0)) return 'transparent';
  const channel = (v: number) => Math.round((v / span / a) * 255);
  return `rgba(${channel(sum[0])}, ${channel(sum[1])}, ${channel(sum[2])}, ${a})`;
}

/** What a run between two partly transparent colours of other alphas is
 *  cut into, for a context that interpolates straight (`addStops`). */
const ALPHA_STEPS = 8;

/**
 * A gradient's stops, added so that it comes out as CSS has it — its
 * colours interpolated premultiplied (CSS Images 3, 3.5.2, "Coloring the
 * Gradient Line") — whatever the context interpolates in. Canvas specifies
 * straight RGBA, and CoreGraphics follows it: there an orb fading to
 * `transparent` faded through grey, the colour of transparent black. A
 * stop with no alpha is given the colour of each stop beside it, twice at
 * its offset where both have one, which interpolates to the same in either
 * space; and a run between two partly transparent colours of other alphas
 * is cut into steps worked out premultiplied (`blend`). ntk interpolates
 * premultiplied, and draws what it drew.
 */
function addStops(
  g: { addColorStop(offset: number, color: string): void },
  offsets: readonly number[],
  colors: readonly string[],
): void {
  // the stops a list comes to are a function of it, and a page paints the
  // same few gradients at every frame of a scroll
  const key = `${offsets.join(',')}|${colors.join('|')}`;
  let stops = STOPS_KEPT.get(key);
  if (!stops) {
    stops = [];
    stopsOf(offsets, colors, (o, c) => stops!.push(o, c));
    if (STOPS_KEPT.size >= 256) STOPS_KEPT.clear();
    STOPS_KEPT.set(key, stops);
  }
  for (let i = 0; i < stops.length; i += 2) {
    g.addColorStop(stops[i] as number, stops[i + 1] as string);
  }
}

const STOPS_KEPT = new Map<string, (number | string)[]>();

function stopsOf(
  offsets: readonly number[],
  colors: readonly string[],
  add: (offset: number, color: string) => void,
): void {
  const g = { addColorStop: add };
  const rgba = colors.map((c) => rgbaOf(c));
  const clear = (i: number): string | null => {
    const c = rgba[i];
    if (!c || !(c[3] > 0)) return null;
    const [r, gr, b] = c.map((v) => Math.round(v * 255));
    return `rgba(${r}, ${gr}, ${b}, 0)`;
  };
  for (let i = 0; i < offsets.length; i += 1) {
    const here = rgba[i];
    if (here && !(here[3] > 0)) {
      const before = i > 0 ? clear(i - 1) : null;
      const after = i + 1 < offsets.length ? clear(i + 1) : null;
      if (before) g.addColorStop(offsets[i], before);
      if (after && after !== before) g.addColorStop(offsets[i], after);
      if (!before && !after) g.addColorStop(offsets[i], colors[i]);
      continue;
    }
    const was = i > 0 ? rgba[i - 1] : null;
    if (here && was && was[3] > 0 && was[3] !== here[3]) {
      const from = offsets[i - 1];
      const span = offsets[i] - from;
      for (let k = 1; k < ALPHA_STEPS; k += 1) {
        const step = blend(colors[i - 1], colors[i], k / ALPHA_STEPS);
        if (step) g.addColorStop(from + (span * k) / ALPHA_STEPS, step);
      }
    }
    g.addColorStop(offsets[i], colors[i]);
  }
}

/** What a gradient fills with: the context's gradient, or the one colour
 *  it comes to, and the matrix it is sampled through where it is an
 *  ellipse — a context's radial gradients are circles, and an ellipse is
 *  one stretched along its longer axis. */
interface GradientFill {
  style: unknown;
  matrix: [number, number, number, number, number, number] | null;
  /** A picture of the gradient, drawn through `matrix` where the context
   *  makes no pattern of it (`style` null): macOS's has no
   *  `createPattern`, and every conic gradient there drew nothing. */
  image?: unknown;
}

/** A gradient's fill for a box at (`x`, `y`), `w` by `h`: null where the
 *  context draws no gradient of its kind. */
function gradientFill(
  ctx: PaintContext,
  gradient: Gradient,
  x: number,
  y: number,
  w: number,
  h: number,
  currentColor: string,
  visible: { x: number; y: number; w: number; h: number } | null = null,
): GradientFill | null {
  if (gradient.kind === 'conic') {
    return conicFill(ctx, gradient, x, y, w, h, currentColor);
  }
  gradient = unrolled(gradient, w, h, currentColor);
  if (gradient.kind === 'radial') {
    return radialGradient(ctx, gradient, x, y, w, h, currentColor, visible);
  }
  if (gradient.kind === 'conic' || !ctx.createLinearGradient) return null;
  return {
    style: linearGradient(ctx, gradient, x, y, w, h, currentColor, visible),
    matrix: null,
  };
}

/**
 * A `radial-gradient()` across a box (CSS Images 3, 3.2.2): centred where
 * its position puts it, and as large as its radii, or as its keyword says
 * — the side or the corner of the box nearest the centre or furthest from
 * it, and for an ellipse through a corner, the ellipse with the shape the
 * sides would give it. The stops are spaced along the ray from the centre
 * to the ending shape's edge, which for an ellipse is its horizontal
 * radius; one before the centre, where the ray starts, gives the colour
 * there and no more, and one past the edge carries the gradient on.
 *
 * A shape with no width or no height is drawn as its last colour, as
 * Chrome draws each (crbug.com/635727): the spec draws a zero width as a
 * gradient mirrored about the centre line, which Chrome does not.
 */
function radialGradient(
  ctx: PaintContext,
  gradient: RadialGradient,
  x: number,
  y: number,
  w: number,
  h: number,
  currentColor: string,
  visible: { x: number; y: number; w: number; h: number } | null = null,
): GradientFill | null {
  const colors = gradient.stops.map((stop) =>
    inkColor(stop.color, currentColor),
  );
  const { cx, cy, rx, ry } = radialShape(gradient, w, h);
  if (!(rx > 0 && ry > 0)) {
    return { style: colors[colors.length - 1], matrix: null };
  }
  if (!hasRadialGradients(ctx)) return null;
  let at = stopOffsets(gradient.stops, rx);
  let inks = colors;
  if (at[0] < 0) {
    // the colour at the centre, between the stops either side of it
    const first = colorAlong(at, colors, 0);
    const i = at.findIndex((t) => t > 0);
    if (i < 0) return { style: first, matrix: null };
    at = [0, ...at.slice(i)];
    inks = [first, ...colors.slice(i)];
  }
  const ax = x + cx;
  const ay = y + cy;
  const seen = visible ?? { x, y, w, h };
  if (!(Math.abs(ax) < RADIAL_REACH && Math.abs(ay) < RADIAL_REACH)) {
    return farRadial(ctx, at, inks, ax, ay, rx, ry, seen);
  }
  let to = Math.max(1, at[at.length - 1]);
  if (Math.max(rx, ry) * to > GRADIENT_REACH) {
    // as far along the ray as what is seen of it reaches, and no further:
    // a circle a context cannot carry, cut to the part it draws
    let reach = 0;
    for (const px of [seen.x, seen.x + seen.w]) {
      for (const py of [seen.y, seen.y + seen.h]) {
        reach = Math.max(reach, Math.hypot((px - ax) / rx, (py - ay) / ry));
      }
    }
    if (reach > 0 && reach < to) {
      const last = colorAlong(at, inks, reach);
      const kept = at.filter((t) => t < reach).length;
      at = [...at.slice(0, kept), reach];
      inks = [...inks.slice(0, kept), last];
      to = reach;
    }
  }
  const circle = rx === ry;
  // a circle as wide as the ellipse is narrow, stretched along the other
  // axis: the matrix only ever widens, so its inverse, which a context
  // samples the gradient through, reaches no further than the centre does
  const r = Math.min(rx, ry);
  const g = circle
    ? ctx.createRadialGradient!(ax, ay, 0, ax, ay, r * to)
    : ctx.createRadialGradient!(0, 0, 0, 0, 0, r * to);
  addStops(
    g,
    at.map((t) => t / to),
    inks,
  );
  return {
    style: g,
    matrix: circle ? null : [rx / r, 0, 0, ry / r, ax, ay],
  };
}

/** A radial gradient's centre and radii across a box `w` by `h`
 *  (`radialGradient`): its radii as written, or as its keyword says. */
export function radialShape(
  gradient: RadialGradient,
  w: number,
  h: number,
): { cx: number; cy: number; rx: number; ry: number } {
  const cx = resolve(gradient.at[0], w);
  const cy = resolve(gradient.at[1], h);
  if (gradient.radii) {
    return {
      cx,
      cy,
      rx: resolve(gradient.radii[0], w),
      ry: resolve(gradient.radii[1], h),
    };
  }
  const extent = gradient.extent ?? 'farthest-corner';
  const side = extent.startsWith('closest') ? Math.min : Math.max;
  const sx = side(Math.abs(cx), Math.abs(w - cx));
  const sy = side(Math.abs(cy), Math.abs(h - cy));
  const corner = extent.endsWith('corner');
  if (gradient.circle) {
    const r = corner ? Math.hypot(sx, sy) : side(sx, sy);
    return { cx, cy, rx: r, ry: r };
  }
  // through the corner, in the shape the sides give it
  return {
    cx,
    cy,
    rx: corner ? sx * Math.SQRT2 : sx,
    ry: corner ? sy * Math.SQRT2 : sy,
  };
}

/**
 * How far from the origin a radial gradient's centre may be and still be
 * the context's to draw: ntk makes a gradient past what X RENDER carries at
 * a scale that fits, and its 16.16 matrix holds that scale to a fraction of
 * a pixel to here.
 */
const RADIAL_REACH = 1 << 18;

/**
 * A radial gradient whose centre is further off than a context carries —
 * `at 0 calc(infinity * 1px)`, which comes to the largest length there is —
 * across the part of it that is seen: from that far its rings are as good
 * as straight, so it is drawn as the linear gradient that runs the way the
 * rings spread there, as fast as they do, cut to what is seen as a linear
 * gradient's line is. The rings bend away from it by the square of what is
 * seen over eight times the distance, under a pixel from here.
 */
function farRadial(
  ctx: PaintContext,
  at: number[],
  colors: string[],
  ax: number,
  ay: number,
  rx: number,
  ry: number,
  seen: { x: number; y: number; w: number; h: number },
): GradientFill | null {
  if (!ctx.createLinearGradient) return null;
  // the middle of what is seen, in the circle's own space, and how fast
  // the gradient runs there, a pixel
  const px = seen.x + seen.w / 2;
  const py = seen.y + seen.h / 2;
  const ux = (px - ax) / rx;
  const uy = (py - ay) / ry;
  const t = Math.hypot(ux, uy);
  const gx = ux / rx / t;
  const gy = uy / ry / t;
  const g2 = gx * gx + gy * gy;
  if (!(t > 0 && g2 > 0 && Number.isFinite(t / g2))) {
    return { style: colorAlong(at, colors, t), matrix: null };
  }
  // the line it runs along, from where it would start to where it is 1
  const lx = gx / g2;
  const ly = gy / g2;
  return {
    style: clippedGradient(
      ctx,
      at,
      colors,
      px - lx * t,
      py - ly * t,
      lx,
      ly,
      seen,
    ),
    matrix: null,
  };
}

/**
 * Whether a context draws radial gradients. react-x11's macOS and Windows
 * contexts have the method and paint what it returns flat, in one colour
 * — over whatever a vignette was meant to let through — and theirs takes
 * no circles, which is how it is told from one that draws them: ntk's and
 * the Wayland context's take the six numbers canvas gives it. There a
 * radial gradient is drawn as nothing, as every one was.
 */
function hasRadialGradients(ctx: PaintContext): boolean {
  return (ctx.createRadialGradient?.length ?? 0) >= 6;
}

/**
 * Fills a rectangle, rounded where `corners` says, with a gradient. An
 * ellipse's shape is laid down first and filled under its matrix, which a
 * context applies to the fill's paint and not to a path it already has.
 */
function fillGradient(
  ctx: PaintContext,
  fill: GradientFill,
  r: { x: number; y: number; w: number; h: number },
  corners: Corners | null = null,
): void {
  if (fill.image) {
    if (!fill.matrix || !ctx.drawImage) return;
    if (!ctx.save || !ctx.transform || !ctx.beginPath || !ctx.rect) return;
    if (!ctx.clip || !ctx.restore) return;
    ctx.save();
    ctx.beginPath();
    if (corners) roundedRect(ctx, r.x, r.y, r.w, r.h, corners);
    else ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    ctx.transform(...fill.matrix);
    ctx.drawImage(fill.image, 0, 0);
    ctx.restore();
    return;
  }
  ctx.fillStyle = fill.style;
  if (!fill.matrix) {
    if (corners) {
      ctx.beginPath!();
      roundedRect(ctx, r.x, r.y, r.w, r.h, corners);
      ctx.fill!();
    } else ctx.fillRect(r.x, r.y, r.w, r.h);
    return;
  }
  if (!ctx.transform || !ctx.beginPath || !ctx.rect || !ctx.fill) return;
  ctx.save();
  ctx.beginPath();
  if (corners) roundedRect(ctx, r.x, r.y, r.w, r.h, corners);
  else ctx.rect(r.x, r.y, r.w, r.h);
  ctx.transform(...fill.matrix);
  ctx.fill();
  ctx.restore();
}

/**
 * How far from the origin a gradient's line may end. X RENDER takes the
 * ends in 16.16 fixed point, and a pair past ±32,767 pixels threw from the
 * paint: a gradient down a document's long wrapper, scrolled far enough,
 * or a stop at `calc(1px / 0)`.
 */
const GRADIENT_REACH = 16384;

/**
 * A gradient's line cut to the part `visible` sees — the colours the rest
 * of it holds are never drawn — and moved along its perpendicular to run
 * through `visible`, which a linear gradient's colours do not change
 * along. `at` is where each stop is on the line from (`sx`, `sy`) that
 * runs (`lx`, `ly`) for 1; a stop before or past the part is its colour
 * there instead.
 */
function clippedGradient(
  ctx: PaintContext,
  at: number[],
  colors: string[],
  sx: number,
  sy: number,
  lx: number,
  ly: number,
  visible: { x: number; y: number; w: number; h: number },
): unknown {
  const along = (px: number, py: number): number =>
    ((px - sx) * lx + (py - sy) * ly) / (lx * lx + ly * ly);
  // and no further out than a context draws
  const left = Math.max(visible.x, -GRADIENT_REACH);
  const top = Math.max(visible.y, -GRADIENT_REACH);
  const right = Math.max(left, Math.min(visible.x + visible.w, GRADIENT_REACH));
  const bottom = Math.max(top, Math.min(visible.y + visible.h, GRADIENT_REACH));
  let t0 = Infinity;
  let t1 = -Infinity;
  for (const [px, py] of [
    [left, top],
    [right, top],
    [left, bottom],
    [right, bottom],
  ]) {
    const t = along(px, py);
    t0 = Math.min(t0, t);
    t1 = Math.max(t1, t);
  }
  if (!(t1 > t0)) t1 = t0 + 1e-6;
  const cx = (left + right) / 2;
  const cy = (top + bottom) / 2;
  const tc = along(cx, cy);
  const g = ctx.createLinearGradient!(
    cx + (t0 - tc) * lx,
    cy + (t0 - tc) * ly,
    cx + (t1 - tc) * lx,
    cy + (t1 - tc) * ly,
  );
  const offsets = [0];
  const inks = [colorAlong(at, colors, t0)];
  for (let i = 0; i < at.length; i += 1) {
    if (at[i] > t0 && at[i] < t1) {
      offsets.push((at[i] - t0) / (t1 - t0));
      inks.push(colors[i]);
    }
  }
  offsets.push(1);
  inks.push(colorAlong(at, colors, t1));
  addStops(g, offsets, inks);
  return g;
}

/** The colour at a place along a gradient whose stops are at `at`: a
 *  stop's, or between two. */
function colorAlong(at: number[], colors: string[], t: number): string {
  if (!(t > at[0])) return colors[0];
  for (let i = 1; i < at.length; i += 1) {
    if (t > at[i]) continue;
    const span = at[i] - at[i - 1];
    const f = span > 0 ? (t - at[i - 1]) / span : 1;
    return (
      blend(colors[i - 1], colors[i], f) ??
      (f < 0.5 ? colors[i - 1] : colors[i])
    );
  }
  return colors[colors.length - 1];
}

/**
 * The backgrounds of a table's column groups, columns, row groups and rows
 * (CSS 2.1 17.5.1), in that order: over the table's own and under its
 * cells', in the area of each cell in them. So the spacing between the
 * cells shows the table, and a row group with no cells in it shows nothing,
 * as neither laid its background over the whole of its box. An image is
 * placed against the part's own box and seen through its cells. A column is
 * laid out nowhere, so its box is the one its cells make: from the first of
 * its columns to the last, and from the table's first row to its last. And
 * where borders are separate a part's edges are its cells' border edges
 * (17.5.1), so a row's box runs from its first cell to its last, without
 * the spacing either side of them that the row's laid-out box holds.
 */
function paintPartBackgrounds(
  ctx: PaintContext,
  table: Box,
  options: PaintOptions,
  only: Box | null = null,
  parts: PartsApart | null = null,
): void {
  const grid = tableGrid(table);
  const cells = only ? (parts!.cells.get(only) ?? []) : grid.cells;
  const layers: [(Box | null)[], (cell: Cell) => number][] = only
    ? [[only.kind === 'table-row' ? grid.rows : grid.groups, rowOf]]
    : [
        [grid.columnGroups, columnOf],
        [grid.columnBoxes, columnOf],
      ];
  if (!only) {
    if (grid.groups.some(apart) || grid.rows.some(apart)) {
      PARTS_APART.set(table, partsApart(table));
    } else {
      PARTS_APART.delete(table);
      layers.push([grid.groups, rowOf], [grid.rows, rowOf]);
    }
  }
  const shadowed =
    only?.style.boxShadow && !hidden(only) ? shadowFrame(only, parts!) : null;
  if (shadowed) paintShadows(ctx, shadowed, options, false, true);
  // each part's box, and the cells' extent across the table, found once
  const areas = new Map<Box, Rect>();
  let across: Rect | null = null;
  for (const [layer, indexOf] of layers) {
    if (!(only ? paintsPart(only) : layer.some(paintsPart))) continue;
    const columns = indexOf === columnOf;
    for (const cell of cells) {
      const part = layer[indexOf(cell)];
      if (!part || !paintsPart(part) || hidden(cell.box)) continue;
      const box = cell.box;
      let at = areas.get(part);
      if (!at) {
        at = columns
          ? columnBox(part, layer, grid.rows, cells, options)
          : paddingBox(part, options);
        if (!columns && table.style.borderCollapse !== 'collapse') {
          across ??= columnBox(null, null, grid.rows, grid.cells, options);
          at = { ...at, x: across.x, width: across.width };
        }
        areas.set(part, at);
      }
      // a cell columns broke is painted a piece at a time, the part placed
      // in each as its own piece in that column stands, or as the whole
      // part where it has none there
      const cellPieces = columned.any ? COLUMN_PIECES.get(box) : undefined;
      for (const cp of cellPieces ?? [null]) {
        const rect = cp ?? box;
        let placed = at;
        if (cp) {
          const own = COLUMN_PIECES.get(part)?.find(
            (pp) =>
              cp.x + 0.5 >= pp.x &&
              cp.x < pp.x + pp.width &&
              cp.y + 0.5 >= pp.y &&
              cp.y < pp.y + pp.height,
          );
          placed = own
            ? {
                x: at.x + own.x - part.x,
                y: own.wholeY + options.originY,
                width: at.width,
                height: own.wholeHeight,
              }
            : {
                ...at,
                x: at.x + cp.x - box.x,
                y: at.y + cp.wholeY - box.y,
              };
        }
        const frame: Frame = {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
          captionTop: 0,
          captionBottom: 0,
          borderTop: 0,
          borderRight: 0,
          borderBottom: 0,
          borderLeft: 0,
          style: part.style,
          // and drawn level with the page where a vertical writing mode
          // turns the table, as the cell's own is (`levelOf`)
          level: box,
          // a gradient is placed in the part's box as an image is, and seen
          // through the cell (`originBox`): placed in each cell, a row's
          // `no-repeat` gradient was drawn once a cell
          strip: {
            x: placed.x - options.originX,
            y: placed.y - options.originY,
            width: placed.width,
            height: placed.height,
            captionTop: 0,
            captionBottom: 0,
            borderTop: 0,
            borderRight: 0,
            borderBottom: 0,
            borderLeft: 0,
            style: part.style,
          },
        };
        paintLayers(ctx, frame, options, (style) => {
          const left = rect.x + options.originX;
          const top = rect.y + options.originY;
          const area = clampRect(
            options,
            Math.round(left),
            Math.round(top),
            Math.round(left + rect.width) - Math.round(left),
            Math.round(top + rect.height) - Math.round(top),
          );
          if (area) paintBackgroundImage(ctx, style, area, placed, options);
        });
      }
    }
  }
  if (shadowed) paintShadows(ctx, shadowed, options, true);
}

/** What a table paints its rows and row groups from where one of them is
 *  painted apart from it (`apart`), each at its own turn: the cells in each,
 *  and where the table's first cell starts and its last ends, from its row's
 *  start. */
interface PartsApart {
  cells: Map<Box, Cell[]>;
  left: number;
  right: number;
}

/** The tables whose rows and row groups are painted so, as their last paint
 *  found them, which comes before any of their rows'. A row of one whose
 *  borders collapse casts no shadow by CSS Backgrounds 3, 7.1, and casts it in
 *  Chrome and here. */
const PARTS_APART = new WeakMap<Box, PartsApart>();

/** Whether a row or a row group has anything to paint apart from the table:
 *  a shadow, or its background among the layers where it is one — of a row
 *  group, its rows' too. */
const apart = (part: Box | null): boolean =>
  part !== null &&
  (part.style.boxShadow !== null ||
    ((part.kind === 'table-row-group' || paintsPart(part)) &&
      part.parent !== null &&
      layered(part.parent, part)));

function partsApart(table: Box): PartsApart {
  const grid = tableGrid(table);
  const cells = new Map<Box, Cell[]>();
  let left = Infinity;
  let right = -Infinity;
  for (const cell of grid.cells) {
    const x = cell.box.x - (grid.rows[cell.row]?.x ?? 0);
    left = Math.min(left, x);
    right = Math.max(right, x + cell.box.width);
    for (const part of [grid.groups[cell.row], grid.rows[cell.row]]) {
      if (!part) continue;
      const own = cells.get(part);
      if (own) own.push(cell);
      else cells.set(part, [cell]);
    }
  }
  return { cells, left, right };
}

/** What a row or a row group casts its shadows from: its own height, and
 *  from the table's first cell to its last, as its background is. */
function shadowFrame(part: Box, { left, right }: PartsApart): Frame | null {
  if (!(right > left)) return null;
  return {
    x: part.x + left,
    y: part.y,
    width: right - left,
    height: part.height,
    captionTop: 0,
    captionBottom: 0,
    borderTop: 0,
    borderRight: 0,
    borderBottom: 0,
    borderLeft: 0,
    style: part.style,
  };
}

const columnOf = (cell: Cell): number => cell.column;
const rowOf = (cell: Cell): number => cell.row;

/**
 * A cell `empty-cells: hide` leaves undrawn: one with no content, where
 * borders are separate — no background of its own or of its row, its
 * column or their groups, and no borders (CSS 2.1 17.6.1.1). A cell holds
 * content when anything in its flow does, an empty element or a float
 * among it, but not white space its `white-space` collapses away.
 */
function hidden(cell: Box): boolean {
  if (cell.kind !== 'table-cell' || cell.style.emptyCells !== 'hide') {
    return false;
  }
  if (cell.bordersCollapsed) return false;
  for (const child of cell.children) {
    if (child.outOfFlow) continue;
    if (child.kind !== 'text' || !BLANK_TEXT.test(child.text)) return false;
    const ws = child.style.whiteSpace;
    if (ws === 'pre' || ws === 'pre-wrap') return false;
    if (ws === 'pre-line' && /[\n\r]/.test(child.text)) return false;
  }
  return true;
}

const BLANK_TEXT = /^[ \t\n\r\f]*$/;

/** Whether a table part has a background to paint: a colour, or an image. */
function paintsPart(box: Box | null): boolean {
  if (box === null || box.style.visibility !== 'visible') return false;
  return (
    !isTransparent(box.style.backgroundColor) ||
    !!box.style.backgroundImage ||
    !!box.style.backgroundGradient ||
    !!box.style.backgroundImages
  );
}

/** The box a column or a column group would have, in window coordinates:
 *  across its columns, as its cells lay them out, and down the table's
 *  rows — or, with no part, across all of them. */
function columnBox(
  part: Box | null,
  layer: (Box | null)[] | null,
  rows: Box[],
  cells: Cell[],
  options: PaintOptions,
): Rect {
  const at = columnArea(part, layer, rows, cells);
  if (!at) return { x: 0, y: 0, width: 0, height: 0 };
  return { ...at, x: at.x + options.originX, y: at.y + options.originY };
}

/** How many tiles a repeating background may draw one by one, where the
 *  context has no pattern to fill with. Past it, the image draws once. */
const MAX_TILES = 4096;

/** How many tiles of a repeating background make it worth drawing them
 *  from a block of them (`tileBlock`) rather than one by one. */
const BLOCK_FROM = 16;

/** The side, in device pixels, a block of tiles is made up to along each
 *  axis the image repeats on, and the most pixels one may hold. */
const BLOCK_SIDE = 256;
const BLOCK_PIXELS = 1 << 20;

/** The most copies a level of a block is made of (`tileBlock`). */
const BLOCK_COPIES = 16;

/** A number for a decoded image, the same while it lives: its part in the
 *  key of a block of its tiles (`tileBlock`), or of a raster kept of it at
 *  a size (`drawRaster`). */
const IMAGES = new WeakMap<object, number>();
let images = 0;

function imageId(image: object): number {
  let id = IMAGES.get(image);
  if (id === undefined) IMAGES.set(image, (id = ++images));
  return id;
}

/** Whether a background's tiles repeat along an axis, by its mode, which
 *  keeps a block's key the same however much of a box a paint reaches: all
 *  but `no-repeat`, and `space` with room for no more than one. */
function repeats(mode: RepeatMode, run: number, size: number): boolean {
  return mode !== 'no-repeat' && (mode !== 'space' || run > size);
}

/**
 * A block of a repeating background's tiles, `iw` by `ih` device pixels
 * each, kept on a surface (`PaintOptions.tilesKept`) and drawn in their
 * place: a block at least `BLOCK_SIDE` along each axis the image repeats
 * on. A tile is drawn with a `drawImage` of its own where a context has no
 * pattern — on macOS, and on X11 at any scale but 1, where a tile is not
 * the image's own size — so the 4 by 4 GIF a Zen Garden design lays
 * across a box was thousands of calls a paint, and the 1 pixel wide strip
 * across its page a thousand: a frame of a resize of 008 painted for 35
 * ms. Each tile is where the one by one path draws it, a whole number of
 * device pixels from the last, and a surface drawn where it is takes it
 * pixel for pixel. A block is made a level at a time, each of at most
 * `BLOCK_COPIES` of the level under it a side, so a tile of a pixel or two
 * costs a few hundred draws to make once. Null where a block is no gain or
 * none can be had.
 */
function tileBlock(
  image: unknown,
  iw: number,
  ih: number,
  across: boolean,
  down: boolean,
  options: PaintOptions,
): { surface: unknown; width: number; height: number } | null {
  const keep = options.tilesKept;
  if (!keep || typeof image !== 'object' || image === null) return null;
  const id = imageId(image);
  let source: unknown = image;
  let w = iw;
  let h = ih;
  for (let level = 0; ; level += 1) {
    const kx = across ? Math.min(BLOCK_COPIES, Math.ceil(BLOCK_SIDE / w)) : 1;
    const ky = down ? Math.min(BLOCK_COPIES, Math.ceil(BLOCK_SIDE / h)) : 1;
    if ((kx <= 1 && ky <= 1) || w * kx * h * ky > BLOCK_PIXELS) break;
    const from = source;
    const tw = w;
    const th = h;
    const made = keep(
      `${id}|${iw}x${ih}|${across ? 1 : 0}${down ? 1 : 0}|${level}`,
      tw * kx,
      th * ky,
      (sctx) => {
        for (let j = 0; j < ky; j += 1) {
          for (let i = 0; i < kx; i += 1) {
            // the image at the tile's size; a level above it as it is
            if (level === 0) drawImageSized(sctx, from, i * tw, j * th, tw, th);
            else sctx.drawImage!(from, i * tw, j * th);
          }
        }
      },
    );
    if (!made) break;
    source = made;
    w = tw * kx;
    h = th * ky;
  }
  return source === image ? null : { surface: source, width: w, height: h };
}

/**
 * A `background-image` (CSS 2.1 14.2.1): positioned in `at`, the padding
 * box — or the viewport, the element, where it is fixed (`fixedGround`) —
 * repeated across `area`, the border box within the damage, over the
 * colour and under the borders. Filled with a pattern where the context has
 * one, drawn a tile at a time where it does not.
 */
function paintBackgroundImage(
  ctx: PaintContext,
  style: ComputedStyle,
  area: { x: number; y: number; w: number; h: number },
  at: Rect,
  options: PaintOptions,
  corners: Corners | null = null,
): void {
  if (fixedGround(style) && options.canvas) {
    at = options.viewport ?? options.canvas;
  }
  const url = urlOf(style.backgroundImage);
  let loaded =
    url !== null ? options.backgroundImageFor?.(url, painting) : null;
  if (!loaded) return;
  const svg = loaded.image instanceof SvgDrawing ? loaded.image : null;
  if (!svg && !ctx.drawImage) return;
  // an image pixel is a CSS pixel, and the box is device — but for one an
  // `image-set()` chose at another density, whose pixels are that many to
  // the CSS pixel: a `2x` image is half its pixels across
  const scale = options.scale ?? 1;
  const repeat = style.backgroundRepeat;
  const natural = atDensity(loaded, densityOf(style.backgroundImage));
  // and zoomed as the box's lengths are (CSS Viewport 1, 5)
  let tile = sizedTile(
    style.backgroundSize,
    natural,
    at,
    scale * style.effectiveZoom,
  );
  const drag = options.drag;
  const stepped =
    drag && steppedTile(style.backgroundSize, tile, natural.ratio);
  if (stepped && drag.moved(style, tile[0], tile[1]) && drag.cheap) {
    tile = stepped;
    drag.drawn();
  }
  let [iw, ih] = roundedTile(style.backgroundSize, repeat, tile, at);
  if (!(iw > 0 && ih > 0)) return;
  // a tile under a device pixel along an axis it repeats on is a pixel, as
  // browsers draw it: tiles a fifth of a pixel apart are too many to draw
  // one by one, and drawn as one tile it covered no pixel (WPT's
  // background-size-near-zero-png)
  if (iw < 1 && repeat[0] !== 'no-repeat') iw = 1;
  if (ih < 1 && repeat[1] !== 'no-repeat') ih = 1;
  // a `filter()`'s image filtered at the size it is drawn, whose lengths
  // are the page's and not the image's pixels (WPT's
  // css/filter-effects/filter-function/filter-function-007)
  const through = urlImageOf(style.backgroundImage);
  if (through && typeof through !== 'string' && through.filter && !svg) {
    const filtered = filteredImage(loaded, through.filter, style, iw, ih);
    if (!filtered) return;
    loaded = filtered;
  }
  const offset = (len: Len, extent: number, size: number): number =>
    resolve(len, extent - size);
  const exactX = at.x + offset(style.backgroundPositionX, at.width, iw);
  const exactY = at.y + offset(style.backgroundPositionY, at.height, ih);
  const x0 = Math.round(exactX);
  const y0 = Math.round(exactY);
  // how far the tiles are from where they are placed, which each tile's
  // far edge is snapped from: snapped from the rounded corner, a cover
  // image at 80% zoom, 403.2px from x 6.4, ended a column short of the
  // box it covers, whose edges are snapped from 6.4 and 409.6 (WPT's
  // background-image-cover-zoomed-1). None where `space` sets them, from
  // the area's own edge
  let fracX = exactX - x0;
  let fracY = exactY - y0;
  // the tiles that reach the area: from the first at or before its edge
  const across = tileRun(
    repeat[0],
    x0,
    iw,
    area.x,
    area.x + area.w,
    at.x,
    at.width,
  );
  const down = tileRun(
    repeat[1],
    y0,
    ih,
    area.y,
    area.y + area.h,
    at.y,
    at.height,
  );
  const { from: fromX, to: toX, step: stepX } = across;
  const { from: fromY, to: toY, step: stepY } = down;
  if (across.exact) fracX = 0;
  if (down.exact) fracY = 0;

  ctx.save();
  if (ctx.beginPath && ctx.rect && ctx.clip) {
    ctx.beginPath();
    // in the box's corners, as its colour is (CSS Backgrounds 3, 5.3)
    if (corners && ctx.roundRect) {
      roundedRect(ctx, area.x, area.y, area.w, area.h, corners);
    } else ctx.rect(area.x, area.y, area.w, area.h);
    ctx.clip();
  }
  const tiles =
    Math.ceil((toX - fromX) / stepX) * Math.ceil((toY - fromY) / stepY);
  let block: ReturnType<typeof tileBlock> = null;
  // null where the context has no patterns — the Wayland backend's, today —
  // and the tiles below are drawn the other ways
  let pattern: unknown = null;
  if (svg) {
    // a drawing is drawn a tile at a time, at the size it was given
    if (tiles <= MAX_TILES) {
      for (let y = fromY; y < toY; y += stepY) {
        for (let x = fromX; x < toX; x += stepX) {
          drawSvg(
            ctx,
            svg,
            Math.round(x),
            Math.round(y),
            iw,
            ih,
            style.colorScheme,
            options,
          );
        }
      }
    } else {
      drawSvg(ctx, svg, x0, y0, iw, ih, style.colorScheme, options);
    }
  } else if (
    tiles > 1 &&
    !tooLong(loaded.image) &&
    // its pixels', which a pattern draws it at: not its natural size where
    // its EXIF density makes that another (`densityCorrected`)
    iw === (loaded.image as { width?: number }).width &&
    ih === (loaded.image as { height?: number }).height &&
    stepX === iw &&
    stepY === ih &&
    ctx.createPattern &&
    ctx.translate &&
    (pattern = ctx.createPattern(loaded.image, 'repeat'))
  ) {
    // a pattern tiles from the origin of the space it is filled in, and
    // draws the image at its own size: a tile of a device pixel an image
    // pixel, which is 1x and `background-size` leaving it be
    ctx.fillStyle = pattern;
    ctx.translate(x0, y0);
    ctx.fillRect(fromX - x0, fromY - y0, toX - fromX, toY - fromY);
  } else if (
    tiles > BLOCK_FROM &&
    stepX === iw &&
    stepY === ih &&
    Number.isInteger(iw) &&
    Number.isInteger(ih) &&
    Number.isInteger(fromX) &&
    Number.isInteger(fromY) &&
    (block = tileBlock(
      loaded.image,
      iw,
      ih,
      repeats(repeat[0], toX - fromX, iw),
      repeats(repeat[1], toY - fromY, ih),
      options,
    )) !== null &&
    Math.ceil((toX - fromX) / block.width) *
      Math.ceil((toY - fromY) / block.height) <=
      MAX_TILES
  ) {
    for (let y = fromY; y < toY; y += block.height) {
      for (let x = fromX; x < toX; x += block.width) {
        ctx.drawImage!(block.surface, x, y);
      }
    }
  } else if (tiles <= MAX_TILES) {
    // each tile's edges on the pixels they fall nearest, so tiles `space`
    // sets apart or `round` sizes to a fraction meet without a seam; and
    // one at another size than the image's from a raster kept at it
    // (`drawRaster`), as an `<img>` is: at 2x every tile is
    for (let y = fromY; y < toY; y += stepY) {
      const top = Math.round(y + fracY);
      const height = Math.round(y + fracY + ih) - top;
      for (let x = fromX; x < toX; x += stepX) {
        const left = Math.round(x + fracX);
        drawRaster(
          ctx,
          loaded.image,
          left,
          top,
          Math.round(x + fracX + iw) - left,
          height,
          options,
          area,
          false,
          NEAREST.has(style.imageRendering),
        );
      }
    }
  } else {
    drawImageSized(ctx, loaded.image, x0, y0, iw, ih);
  }
  ctx.restore();
}

/**
 * Where a background's tiles fall along one axis (CSS Backgrounds 3, 3.4):
 * from the first at or before the painting area's start, a step apart, to
 * its end. `space` fits as many whole tiles into the positioning area as it
 * holds, the first and last against its edges and the rest spread evenly
 * between — or one, where two do not fit, placed as `background-position`
 * says — and `round`'s tile is already the size that fits (`roundedTile`).
 * `exact` where the run is `space`'s, which starts at the positioning area's
 * own edge and not at `start`, which may have been put on a pixel.
 */
function tileRun(
  mode: RepeatMode,
  start: number,
  size: number,
  areaStart: number,
  areaEnd: number,
  originStart: number,
  originSize: number,
): { from: number; step: number; to: number; exact?: true } {
  let step = size;
  if (mode === 'space') {
    const fits = Math.floor(originSize / size + 1e-6);
    if (fits < 2) return { from: start, step, to: start + size };
    step = size + (originSize - fits * size) / (fits - 1);
    start = originStart;
  } else if (mode === 'no-repeat') {
    return { from: start, step, to: start + size };
  }
  return {
    from: start - Math.ceil((start - areaStart) / step) * step,
    step,
    to: areaEnd,
    ...(mode === 'space' && { exact: true as const }),
  };
}

/**
 * A tile that `round` fits a whole number of times into the positioning
 * area along the axes it rounds (CSS Backgrounds 3, 3.9): the nearest whole
 * number, and one at least. Rounded one way only, with the size `auto` the
 * other way, the tile keeps its ratio.
 */
function roundedTile(
  size: ComputedStyle['backgroundSize'],
  [modeX, modeY]: BackgroundRepeat,
  [w, h]: [number, number],
  at: Rect,
): [number, number] {
  const acrossRounds = modeX === 'round' && w > 0 && at.width > 0;
  const downRounds = modeY === 'round' && h > 0 && at.height > 0;
  if (!acrossRounds && !downRounds) return [w, h];
  const w2 = acrossRounds
    ? at.width / Math.max(1, Math.round(at.width / w))
    : w;
  const h2 = downRounds
    ? at.height / Math.max(1, Math.round(at.height / h))
    : h;
  const autoW =
    size === 'auto' || (typeof size !== 'string' && size[0] === 'auto');
  const autoH =
    size === 'auto' || (typeof size !== 'string' && size[1] === 'auto');
  if (acrossRounds && !downRounds && autoH) return [w2, (h * w2) / w];
  if (downRounds && !acrossRounds && autoW) return [(w * h2) / h, h2];
  return [w2, h2];
}

/**
 * A background tile's size (CSS Backgrounds 3, 3.9, over CSS Images' sizing
 * of an object): `auto` is the image's own, as `concreteSize` has it; `cover`
 * and `contain` scale it to fill the positioning area or to fit inside it,
 * keeping its ratio, and one with no ratio is the size of the area; and a
 * width or a height alone takes the other from the ratio, or else from the
 * image's own size in it, or else from the area. Percentages are of the
 * area.
 */
function sizedTile(
  size: ComputedStyle['backgroundSize'],
  image: IntrinsicSize,
  area: Rect,
  scale: number,
): [number, number] {
  if (size === 'auto')
    return concreteSize(image, area.width, area.height, scale);
  const { ratio } = image;
  if (size === 'cover' || size === 'contain') {
    if (!(ratio > 0)) return [area.width, area.height];
    // an area of no height is wider than any ratio: `cover` takes its
    // width, and `contain` its no height (CSS Backgrounds 3, 3.9)
    const wider = area.width > area.height * ratio;
    return (size === 'cover') === wider
      ? [area.width, area.width / ratio]
      : [area.height * ratio, area.height];
  }
  const [sw, sh] = size;
  // a calculation is held to the range (CSS Values 4, 10.12)
  const w = sw === 'auto' ? null : Math.max(0, resolve(sw, area.width));
  const h = sh === 'auto' ? null : Math.max(0, resolve(sh, area.height));
  if (w !== null && h !== null) return [w, h];
  if (w !== null) {
    if (ratio > 0) return [w, w / ratio];
    return [w, image.height === null ? area.height : image.height * scale];
  }
  if (h !== null) {
    if (ratio > 0) return [h * ratio, h];
    return [image.width === null ? area.width : image.width * scale, h];
  }
  return concreteSize(image, area.width, area.height, scale);
}

/** How far apart, as a fraction, the sizes are that a drag drawn cheaper
 *  draws a scaled background at (`steppedTile`): the most an image is
 *  drawn larger than at rest, or smaller where it is to fit. */
const SIZE_STEP = 0.04;
const STEP_LOG = Math.log1p(SIZE_STEP);

/** `n` on the nearest of the sizes `SIZE_STEP` apart — a whole power of
 *  `1 + SIZE_STEP` — above it, or below. */
function onStep(n: number, up: boolean): number {
  const k = Math.log(n) / STEP_LOG;
  return Math.exp((up ? Math.ceil(k) : Math.floor(k)) * STEP_LOG);
}

/**
 * A background tile `sizedTile` sized from its area, on the nearest of the
 * sizes `SIZE_STEP` apart, for a drag drawn cheaper (`DragPaint`); null
 * where its size is none of the area's. Each width of a drag sized a
 * `cover` photograph anew, and drew it, resampled, at every frame; a size
 * on a step holds across the frames of a few per cent of the drag, and the
 * raster kept of it is copied. `cover` and a percentage step up, so the
 * image still covers what it covered, and `contain` down, so it still
 * fits; a side `auto` keeps the image's ratio to the side that stepped.
 * Whole pixels, from the step alone, so every width on one step draws the
 * same.
 */
function steppedTile(
  size: ComputedStyle['backgroundSize'],
  [w, h]: [number, number],
  ratio: number,
): [number, number] | null {
  if (size === 'auto' || !(w > 0 && h > 0)) return null;
  if (size === 'cover' || size === 'contain') {
    if (!(ratio > 0)) return null;
    const up = size === 'cover';
    const across = onStep(w, up);
    const whole = up ? Math.ceil : Math.floor;
    return [whole(across), whole(across / ratio)];
  }
  const [sw, sh] = size;
  const pw = typeof sw === 'object';
  const ph = typeof sh === 'object';
  if (!pw && !ph) return null;
  const across = pw ? Math.ceil(onStep(w, true)) : w;
  const down = ph ? Math.ceil(onStep(h, true)) : h;
  if (pw && sh === 'auto' && ratio > 0) {
    return [across, Math.ceil(across / ratio)];
  }
  if (ph && sw === 'auto' && ratio > 0) {
    return [Math.ceil(down * ratio), down];
  }
  return [across, down];
}

/**
 * How far an outline's outer edge is out from the border box it rings, on
 * each axis: its offset and its width together, but where a negative
 * offset would bring the outer edge in to less than twice the width across
 * a dimension, the ring is that wide there, centred on the box (CSS UI 4,
 * 5.4), so an outline drawn with any offset is drawn. Each dimension on its
 * own, and each of an inline box's fragments, a shape of its own, on its
 * own. Negative where the ring is inside the box.
 */
export function outlineGrowth(
  style: ComputedStyle,
  width: number,
  height: number,
): [x: number, y: number] {
  const w = style.outlineWidth;
  const grow = style.outlineOffset + w;
  const along = (size: number): number =>
    style.outlineOffset < 0 && size + 2 * grow < 2 * w ? w - size / 2 : grow;
  return [along(width), along(height)];
}

/** How far past a shape of `style`'s an outline may reach, whatever the
 *  shape's size: its offset and width together, or, where a negative offset
 *  may meet `outlineGrowth`'s floor, its width. */
function outlineReach(style: ComputedStyle): number {
  const w = style.outlineWidth;
  return style.outlineOffset < 0 ? Math.max(0, w) : style.outlineOffset + w;
}

/**
 * A box's outline (CSS 2.1 18.4, CSS UI 4 5): a border of its own width,
 * style and colour round the border box grown by `outline-offset` — which
 * a negative offset brings inside it, as Tailwind UI's `-outline-offset-1`
 * frames an image with a hairline over its edge — with the box's corners
 * grown along with it, and taking no room. Drawn over the box's content,
 * which is where a browser draws it; `auto` is drawn solid.
 */
function paintOutline(
  ctx: PaintContext,
  box: Frame,
  options: PaintOptions,
): void {
  const s = box.style;
  const width = s.outlineWidth;
  if (!(width > 0) || s.visibility !== 'visible') return;
  const height = frameHeight(box);
  // no smaller across than twice its width, however far in its offset
  // brings it (`outlineGrowth`)
  const [gx, gy] = outlineGrowth(s, box.width, height);
  const w = box.width + 2 * gx;
  const h = height + 2 * gy;
  if (!(w > 0 && h > 0)) return;
  const corners = cornersOf(s, box.width, height);
  const kind = s.outlineStyle === 'auto' ? 'solid' : s.outlineStyle;
  // a shaped corner by its own share of the distance (`shapedBy`), the
  // shapes going with the style the ring is painted in
  const grownBy =
    (grow: number) =>
    (r: number, i: number): number =>
      r > 0
        ? Math.max(0, r + grow * (corners ? shapedBy(corners, i, grow > 0) : 1))
        : 0;
  const ring = copyStyle(s);
  ring.borderTopStyle = kind;
  ring.borderRightStyle = kind;
  ring.borderBottomStyle = kind;
  ring.borderLeftStyle = kind;
  ring.borderTopColor = s.outlineColor;
  ring.borderRightColor = s.outlineColor;
  ring.borderBottomColor = s.outlineColor;
  ring.borderLeftColor = s.outlineColor;
  ring.borderRadius = corners
    ? (corners.x.map(grownBy(gx)) as ComputedStyle['borderRadius'])
    : [0, 0, 0, 0];
  ring.borderRadiusY = corners
    ? (corners.y.map(grownBy(gy)) as ComputedStyle['borderRadius'])
    : null;
  if (corners?.shape) {
    // a shaped corner's curve moved out with the outline (`movedEdge`),
    // which radii of the ring's own cannot say
    RING_CORNERS.set(ring, {
      x: corners.x.map(grownBy(gx)) as Corners['x'],
      y: corners.y.map(grownBy(gy)) as Corners['y'],
      shape: corners.shape,
      edge: movedEdge(corners, [-gx, -gx, -gx, -gx], [-gy, -gy, -gy, -gy]),
    });
  }
  paintBorders(
    ctx,
    {
      x: box.x - gx,
      y: frameY(box) - gy,
      width: w,
      height: h,
      captionTop: 0,
      captionBottom: 0,
      borderTop: width,
      borderRight: width,
      borderBottom: width,
      borderLeft: width,
      style: ring,
    },
    options,
  );
}

/**
 * Borders, a side at a time.
 *
 * As rectangles where they can be, the top and the bottom full width and
 * the sides between them, and not as a stroked path, for the reason
 * richtext gives about its underlines: the mock backend has no path API, and
 * a 1px border on a pixel grid is a rectangle rather than something an
 * antialiased stroke improves. That is every border whose sides share a
 * colour, where a corner looks the same whichever side it is given to.
 *
 * Where two sides that meet differ in colour — one of them transparent
 * included — the corner is cut on the diagonal from its outer point to its
 * inner one and each side takes its half (CSS Backgrounds 3, 4.4), so a side
 * is a trapezoid, and a triangle where the box inside the borders has no
 * width: the CSS triangle a dropdown's caret and a tooltip's arrow are
 * drawn with, which came out as the rectangle around it. Only a solid side
 * is cut, and only against a side that is solid or paints nothing; dots,
 * dashes and a double border's two lines keep their rectangles, the lines
 * joined where two double sides of one colour meet (`fillSide`).
 */
function paintBorders(
  ctx: PaintContext,
  box: Frame,
  options: PaintOptions,
): void {
  // most boxes have none, and are asked on every paint
  if (!(box.borderTop || box.borderRight || box.borderBottom || box.borderLeft))
    return;
  const s = box.style;
  const left = box.x + options.originX;
  const top = frameY(box) + options.originY;
  const x = Math.round(left);
  const y = Math.round(top);
  const w = Math.round(left + box.width) - x;
  const h = Math.round(top + frameHeight(box)) - y;
  if (w <= 0 || h <= 0) return;
  if (roundedRing(ctx, box, x, y, w, h, options)) return;
  if (sculpted(s)) {
    // drawn level with the page where frames of writing modes turn the
    // box, its sides the page's, so that the light falls on the page's top
    // and left and a corner's diagonal is rasterized as a horizontal box's
    const level = levelTurn(sidesTurned(box));
    if (level && ctx.transform && ctx.save && ctx.restore) {
      ctx.save();
      ctx.transform(...level.matrix, 0, 0);
      const at = level.span({ x, y, w, h });
      const drawn = paintSculpted(
        ctx,
        pageSidesOf(box, sidesTurned(box)),
        at.x,
        at.y,
        at.w,
        at.h,
        levelOptions(options, level),
      );
      ctx.restore();
      if (drawn) return;
    } else if (paintSculpted(ctx, box, x, y, w, h, options)) return;
  }

  const t = box.borderTop;
  const r = box.borderRight;
  const b = box.borderBottom;
  const l = box.borderLeft;
  /** What a side is painted in, null where it paints nothing. */
  const ink = (width: number, color: string): string | null =>
    width > 0 && !isTransparent(color) ? inkColor(color, s.color) : null;
  const topInk = ink(t, s.borderTopColor);
  const rightInk = ink(r, s.borderRightColor);
  const bottomInk = ink(b, s.borderBottomColor);
  const leftInk = ink(l, s.borderLeftColor);
  // the corners cut on the diagonal; none where the context draws no path,
  // and the sides are rectangles
  const paths = !!(ctx.beginPath && ctx.moveTo && ctx.lineTo && ctx.fill);
  const topStyle = s.borderTopStyle;
  const rightStyle = s.borderRightStyle;
  const bottomStyle = s.borderBottomStyle;
  const leftStyle = s.borderLeftStyle;
  const tl = paths && mitred(t, l, topInk, leftInk, topStyle, leftStyle);
  const tr = paths && mitred(t, r, topInk, rightInk, topStyle, rightStyle);
  const br =
    paths && mitred(b, r, bottomInk, rightInk, bottomStyle, rightStyle);
  const bl = paths && mitred(b, l, bottomInk, leftInk, bottomStyle, leftStyle);

  const widths = [t, r, b, l];
  const joins = doubleJoins(box);
  /** A side with square corners, the top first and clockwise. */
  const edge = (
    at: number,
    style: ComputedStyle['borderTopStyle'],
    color: string,
  ): void => {
    ctx.fillStyle = color;
    fillSide(ctx, options, at, x, y, w, h, widths, style, joins);
  };
  /** A side with a cut corner: its outer edge and then its inner one. */
  const side = (points: number[], color: string): void => {
    const area = clampRect(options, x, y, w, h);
    if (!area) return;
    ctx.fillStyle = color;
    fillPolygon(ctx, points, area);
  };
  // the border box's far edges, and the padding box inside it
  const x1 = x + w;
  const y1 = y + h;
  const px0 = x + l;
  const py0 = y + t;
  const px1 = Math.max(px0, x1 - r);
  const py1 = Math.max(py0, y1 - b);
  // The left and the right are drawn after the top and the bottom. Where
  // one of them is opaque it draws its half of a cut corner over the side
  // drawn before, which keeps the whole corner: two halves each
  // antialiased along the diagonal would let what is under the border
  // show through between them.
  const over = (color: string | null): boolean =>
    color !== null && alphaOf(color) === 1;
  if (topInk !== null) {
    const cutLeft = tl && !over(leftInk);
    const cutRight = tr && !over(rightInk);
    if (cutLeft || cutRight) {
      side(
        [x, y, x1, y, cutRight ? px1 : x1, py0, cutLeft ? px0 : x, py0],
        topInk,
      );
    } else edge(0, topStyle, topInk);
  }
  if (bottomInk !== null) {
    const cutLeft = bl && !over(leftInk);
    const cutRight = br && !over(rightInk);
    if (cutLeft || cutRight) {
      side(
        [x1, y1, x, y1, cutLeft ? px0 : x, py1, cutRight ? px1 : x1, py1],
        bottomInk,
      );
    } else edge(2, bottomStyle, bottomInk);
  }
  if (leftInk !== null) {
    if (tl || bl) {
      side([x, bl ? y1 : py1, x, tl ? y : py0, px0, py0, px0, py1], leftInk);
    } else edge(3, leftStyle, leftInk);
  }
  if (rightInk !== null) {
    if (tr || br) {
      side([x1, tr ? y : py0, x1, br ? y1 : py1, px1, py1, px1, py0], rightInk);
    } else edge(1, rightStyle, rightInk);
  }
}

/**
 * Whether the corner two sides meet at is cut on its diagonal, each side
 * taking its half (CSS Backgrounds 3, 4.4): where both have a width, they
 * are painted in different colours or only one is painted at all, and each
 * is solid or unpainted. Sides of one colour make the same corner either
 * way, and so does a corner of a single pixel, which is left to the side
 * that has it.
 */
function mitred(
  a: number,
  b: number,
  inkA: string | null,
  inkB: string | null,
  styleA: ComputedStyle['borderTopStyle'],
  styleB: ComputedStyle['borderTopStyle'],
): boolean {
  if (!(a > 0 && b > 0) || (a <= 1 && b <= 1) || inkA === inkB) return false;
  return (
    (inkA === null || styleA === 'solid') &&
    (inkB === null || styleB === 'solid')
  );
}

/**
 * Fill a polygon, its corners as `x, y` pairs, cut to `area`: the part of
 * it near what is painted, which is what keeps a side thousands of pixels
 * long inside X's coordinates. Cut edge by edge rather than by moving its
 * corners in, which would turn a diagonal that crosses the painted area: a
 * slanted divider, `border-left: 100vw solid transparent`, has a corner far
 * outside it. A polygon that is not convex, a rounded ring's share, may
 * come out of the cut with an edge run there and back along the area's
 * border, which fills nothing, and that border is outside the paint.
 */
function fillPolygon(
  ctx: PaintContext,
  points: number[],
  area: { x: number; y: number; w: number; h: number },
): void {
  const bounds = [area.x, area.y, area.x + area.w, area.y + area.h];
  let cut = points;
  // each edge of the area in turn: what is inside it is kept, and an edge
  // of the polygon that crosses it ends on it (Sutherland–Hodgman)
  for (let edge = 0; edge < 4 && cut.length; edge += 1) {
    const axis = edge & 1;
    const bound = bounds[edge];
    const sign = edge < 2 ? 1 : -1;
    const from = cut;
    cut = [];
    for (let i = 0; i < from.length; i += 2) {
      const j = (i + 2) % from.length;
      const da = sign * (from[i + axis] - bound);
      const db = sign * (from[j + axis] - bound);
      if (da >= 0) cut.push(from[i], from[i + 1]);
      if (da < 0 !== db < 0) {
        const k = da / (da - db);
        const other =
          from[i + 1 - axis] + (from[j + 1 - axis] - from[i + 1 - axis]) * k;
        if (axis) cut.push(other, bound);
        else cut.push(bound, other);
      }
    }
  }
  if (cut.length < 6) return;
  ctx.beginPath!();
  ctx.moveTo!(cut[0], cut[1]);
  for (let i = 2; i < cut.length; i += 2) ctx.lineTo!(cut[i], cut[i + 1]);
  ctx.closePath?.();
  ctx.fill!();
}

/**
 * A box's border image in place of its border's style (CSS Backgrounds 3,
 * 6.2): the image cut into nine by its slices, drawn over the border image
 * area — the border box grown by the outset — in the nine parts the widths
 * make. The corners are scaled into theirs, the edges scaled to their
 * sides' widths and repeated along them as `border-image-repeat` says, and
 * the middle drawn only where `fill` asks for it. False where there is no
 * image to draw, or none here yet, and the border is drawn as its style
 * says.
 */
function paintBorderImage(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
): boolean {
  const spec = box.style.borderImage;
  const source = spec.source;
  if (!source || !ctx.drawImage) return false;
  // a `filter()`'s image is drawn filtered in a background alone: a
  // border image of one is drawn as none, as before it was known
  const through = urlImageOf(source);
  if (through && typeof through !== 'string' && through.filter) return false;
  const url = urlOf(source);
  const gradient = gradientOf(source);
  const loaded =
    url !== null ? options.backgroundImageFor?.(url, painting) : null;
  if (url !== null && !loaded) return false;
  // an image an `image-set()` chose at another density is that many of its
  // pixels to the CSS pixel, its slices' unit too — as Chrome, Firefox and
  // WebKit slice one
  const density = densityOf(source);
  const scale = options.scale ?? 1;
  const borders = [
    box.borderTop,
    box.borderRight,
    box.borderBottom,
    box.borderLeft,
  ];
  const outset = spec.outset.map((o, i) =>
    typeof o === 'number' ? o : o.times * borders[i],
  );
  const left = box.x + options.originX - outset[3];
  const top = frameY(box) + options.originY - outset[0];
  const aw = box.width + outset[1] + outset[3];
  const ah = frameHeight(box) + outset[0] + outset[2];
  // the image's size, CSS Images' default sizing in the area: a drawing
  // with no size of its own is as large as it fits there, and a gradient,
  // which has none, is the area's
  const [cw, ch] = loaded
    ? concreteSize(atDensity(loaded, density), aw, ah, scale)
    : [aw, ah];
  const iw = cw / scale;
  const ih = ch / scale;
  if (!(iw > 0 && ih > 0)) return false;
  // by what is drawn: an image as its file stores it is another picture
  // than the same image turned (`image-orientation: none`)
  const key =
    url === null
      ? gradientKey(gradient!, box.style.color)
      : storedAsWritten(box.style)
        ? `${url}|stored`
        : url;
  // A drawing or a gradient is drawn once at that size and cut as a raster
  // is, so that each piece stretches its part of the one picture
  let image = loaded?.image;
  let unitX = density > 0 ? density : 1;
  let unitY = unitX;
  if (!loaded || image instanceof SvgDrawing) {
    const svg = image instanceof SvgDrawing ? image : null;
    const w = Math.max(1, Math.round(cw));
    const h = Math.max(1, Math.round(ch));
    // no longer a side than a surface has, the picture squeezed to that
    const across = Math.min(w, PIXMAP_SIDE);
    const along = Math.min(h, PIXMAP_SIDE);
    const scheme = box.style.colorScheme;
    const drawn = options.cached?.(
      `border-image|${key}|${w}x${h}|${scheme}`,
      across,
      along,
      (sctx) => {
        if (across !== w || along !== h) {
          sctx.transform?.(across / w, 0, 0, along / h, 0, 0);
        }
        if (svg) {
          svg.drawImage(sctx, 0, 0, w, h, scale, scheme, surfaceMaker(options));
        } else if (gradient) {
          const paint = gradientFill(
            sctx,
            gradient,
            0,
            0,
            w,
            h,
            box.style.color,
          );
          if (paint) fillGradient(sctx, paint, { x: 0, y: 0, w, h });
        }
      },
    );
    if (!drawn) return false;
    image = drawn;
    unitX = across / iw;
    unitY = along / ih;
  }
  // the slices, image pixels in from each edge, and none past the image
  const slices = spec.slice.map((s, i) =>
    Math.min(i % 2 ? iw : ih, Math.max(0, resolve(s, i % 2 ? iw : ih))),
  );
  const widths = spec.width.map((w, i) => {
    if (w === 'auto') return slices[i] * scale;
    if (typeof w === 'number') return w;
    if ('times' in w) return w.times * borders[i];
    // a math function's sum of a length and a percentage, below nought
    // where the area is small, is nought
    return Math.max(0, resolve(w, i % 2 ? aw : ah));
  });
  // widths that overlap across the area are scaled down together
  const f = Math.min(
    aw / (widths[1] + widths[3]),
    ah / (widths[0] + widths[2]),
  );
  if (f < 1) for (let i = 0; i < 4; i += 1) widths[i] *= f;
  const [st, sr, sb, sl] = slices;
  const [wt, wr, wb, wl] = widths;
  // Each column and row of the image, as from and to: the slices may
  // overlap, and each corner is still all of its own; the edges and the
  // middle between two that meet or cross are empty (6.2)
  const sx = [
    [0, sl],
    [sl, Math.max(sl, iw - sr)],
    [iw - sr, iw],
  ];
  const sy = [
    [0, st],
    [st, Math.max(st, ih - sb)],
    [ih - sb, ih],
  ];
  const dx = [
    Math.round(left),
    Math.round(left + wl),
    Math.round(left + aw - wr),
    Math.round(left + aw),
  ];
  const dy = [
    Math.round(top),
    Math.round(top + wt),
    Math.round(top + ah - wb),
    Math.round(top + ah),
  ];
  const sized = `${Math.round(cw)}x${Math.round(ch)}`;
  const part = (col: number, row: number, across: number, down: number) => {
    // the piece, whole pixels of the image
    const px = Math.round(sx[col][0] * unitX);
    const py = Math.round(sy[row][0] * unitY);
    const pw = Math.round(sx[col][1] * unitX) - px;
    const ph = Math.round(sy[row][1] * unitY) - py;
    const w = dx[col + 1] - dx[col];
    const h = dy[row + 1] - dy[row];
    if (!(pw > 0 && ph > 0 && w > 0 && h > 0)) return;
    const [modeX, modeY] = spec.repeat;
    const runX = edgeRun(col === 1 ? modeX : 'stretch', dx[col], w, across);
    const runY = edgeRun(row === 1 ? modeY : 'stretch', dy[row], h, down);
    // A piece drawn at another size is filtered, and the filter reads past
    // the piece's edge into its neighbours in the image: the middle's
    // colour bled into every edge. Copied out to a surface of its own, a
    // piece is padded at its own edge, as a browser draws it.
    let source = image;
    let ox = px;
    let oy = py;
    const scaled =
      runX.some(([a, b, c0, c1]) => b - a !== (c1 - c0) * pw) ||
      runY.some(([a, b, c0, c1]) => b - a !== (c1 - c0) * ph);
    const piece =
      scaled &&
      options.cached?.(
        `border-image|${key}|${sized}|${px},${py},${pw},${ph}`,
        pw,
        ph,
        (sctx) => drawImagePart(sctx, image, px, py, pw, ph, 0, 0, pw, ph),
      );
    if (piece) {
      source = piece;
      ox = 0;
      oy = 0;
    }
    // a whole tile of a piece scaled to the nearest pixel, where the
    // context cannot be told to: a tile the part cuts is drawn smooth
    const whole = copied ? pieceOf(image, px, py, pw, ph) : null;
    for (const [x0, x1, cx0, cx1] of runX) {
      for (const [y0, y1, cy0, cy1] of runY) {
        if (
          whole &&
          cx0 === 0 &&
          cx1 === 1 &&
          cy0 === 0 &&
          cy1 === 1 &&
          drawNearest(ctx, whole, x0, y0, x1 - x0, y1 - y0)
        ) {
          continue;
        }
        drawImagePart(
          ctx,
          source,
          ox + cx0 * pw,
          oy + cy0 * ph,
          (cx1 - cx0) * pw,
          (cy1 - cy0) * ph,
          x0,
          y0,
          x1 - x0,
          y1 - y0,
        );
      }
    }
  };
  // Along an edge, a tile is the slice scaled to the side's width; the
  // middle's is scaled as the top edge is across and the left edge is
  // down, or the bottom and the right, or not at all
  const factor = (d: number, s: number) => (s > 0 && d > 0 ? d / s : 0);
  const top0 = factor(dy[1] - dy[0], st) || factor(dy[3] - dy[2], sb) || scale;
  const left0 = factor(dx[1] - dx[0], sl) || factor(dx[3] - dx[2], sr) || scale;
  const middleW = (sx[1][1] - sx[1][0]) * top0;
  const middleH = (sy[1][1] - sy[1][0]) * left0;
  // `image-rendering: pixelated` scales each piece to the nearest pixel, a
  // border image as much as any (CSS Images 3, 6.1): through the context's
  // switch where it has one, else from a copy of each piece scaled here
  // (`drawNearest`), where the image says its pixels
  const smoothing = ctx as { imageSmoothingEnabled?: boolean };
  const nearest = NEAREST.has(box.style.imageRendering);
  const switched =
    nearest && typeof smoothing.imageSmoothingEnabled === 'boolean';
  if (switched) {
    ctx.save();
    smoothing.imageSmoothingEnabled = false;
  }
  const copied = nearest && !switched;
  part(0, 0, 0, 0);
  part(2, 0, 0, 0);
  part(0, 2, 0, 0);
  part(2, 2, 0, 0);
  part(1, 0, (sx[1][1] - sx[1][0]) * factor(dy[1] - dy[0], st), 0);
  part(1, 2, (sx[1][1] - sx[1][0]) * factor(dy[3] - dy[2], sb), 0);
  part(0, 1, 0, (sy[1][1] - sy[1][0]) * factor(dx[1] - dx[0], sl));
  part(2, 1, 0, (sy[1][1] - sy[1][0]) * factor(dx[3] - dx[2], sr));
  if (spec.fill) part(1, 1, middleW, middleH);
  if (switched) ctx.restore();
  return true;
}

const GRADIENT_KEYS = new WeakMap<Gradient, string>();

/** A gradient with each of its stops faded by `fade`, `currentColor` among
 *  them the colour it is: the gradient faded, as each stop is faded alike. */
function fadedGradient(
  gradient: Gradient,
  fade: number,
  currentColor: string,
): Gradient {
  if (!(fade < 1)) return gradient;
  gradient = gradientInInk(gradient, currentColor);
  return {
    ...gradient,
    stops: gradient.stops.map((stop) => ({
      ...stop,
      color: fadeColor(inkColor(stop.color, currentColor), fade),
    })),
  };
}

/** A gradient as a key for what is drawn of it: its angle and stops, and
 *  the colour `currentColor` among them is. */
function gradientKey(gradient: Gradient, color: string): string {
  let key = GRADIENT_KEYS.get(gradient);
  if (key === undefined) {
    key = JSON.stringify(gradient);
    GRADIENT_KEYS.set(gradient, key);
  }
  return `${key}|${color}`;
}

/**
 * The tiles of a border image part along one axis, each as where it is
 * drawn — its start and end, whole pixels — and the fraction of the slice
 * it shows, which is all of it but where the part cuts a tile. `stretch`
 * is one tile over the part; `repeat` tiles of `tile`'s size centred on it;
 * `round` as many as fit, the nearest whole number, sized to fill it; and
 * `space` as many whole ones as fit, the room left spread around them
 * (CSS Backgrounds 3, 6.5). A tile of no size is the part's.
 */
function edgeRun(
  mode: ImageRepeat,
  start: number,
  length: number,
  tile: number,
): [number, number, number, number][] {
  if (mode === 'stretch' || !(tile > 0)) return [[start, start + length, 0, 1]];
  const end = start + length;
  const tiles: [number, number, number, number][] = [];
  let step = tile;
  let from: number;
  if (mode === 'round') {
    step = tile = length / Math.max(1, Math.round(length / tile));
    from = start;
  } else if (mode === 'space') {
    const fits = Math.floor(length / tile + 1e-6);
    if (!fits) return tiles;
    const gap = (length - fits * tile) / (fits + 1);
    step = tile + gap;
    from = start + gap;
  } else {
    // centred: the first tile at or before the start
    from = start + (length - tile) / 2;
    from -= Math.ceil((from - start) / tile) * tile;
  }
  for (let at = from; at < end - 1e-6 && tiles.length < MAX_TILES; at += step) {
    const a = Math.max(at, start);
    const b = Math.min(at + tile, end);
    const x0 = Math.round(a);
    const x1 = Math.round(b);
    if (x1 <= x0) continue;
    tiles.push([x0, x1, (a - at) / tile, (b - at) / tile]);
  }
  return tiles;
}

/**
 * A rounded box's border as the ring between its border edge and its
 * padding edge, each rounded, where every side that has a border has a
 * solid rule: a card's or a button's. Drawn straight, its corners were
 * square over the background's rounded ones, and an accent border down one
 * side did not follow the corner. The inner radius is the outer less the
 * wider border at that corner (CSS Backgrounds 3, 5.2). Sides of one colour
 * are one fill; sides of more are each given their share of the ring
 * (`ringSides`). An `inset` or an `outset` side is a solid one in its shade
 * (`sculptedInk`), so a field the page rounded, its 2px inset border the
 * UA's, is rounded as a browser rounds it. False where the border is not
 * such a one, and it is drawn a side at a time.
 */
function roundedRing(
  ctx: PaintContext,
  box: Frame,
  x: number,
  y: number,
  w: number,
  h: number,
  options: PaintOptions,
): boolean {
  const s = box.style;
  if (!ctx.fill || !ctx.beginPath) return false;
  const corners = cornersOf(s, w, h);
  if (!corners) return false;
  const sides: [number, string, ComputedStyle['borderTopStyle']][] = [
    [box.borderTop, s.borderTopColor, s.borderTopStyle],
    [box.borderRight, s.borderRightColor, s.borderRightStyle],
    [box.borderBottom, s.borderBottomColor, s.borderBottomStyle],
    [box.borderLeft, s.borderLeftColor, s.borderLeftStyle],
  ];
  let color: string | null = null;
  let mixed = false;
  for (const [width, ink, style] of sides) {
    if (!width) continue;
    if (!ringed(style)) return false;
    // two shades, a side's share each
    if (style !== 'solid') mixed = true;
    if (color !== null && ink !== color) mixed = true;
    color = ink;
  }
  if (mixed) return ringSides(ctx, box, x, y, w, h, corners, options);
  if (!ctx.roundRect) return false;
  if (color === null) return true;
  if (isTransparent(color)) return true;
  wholeRing(ctx, box, inkColor(color, s.color), x, y, w, h, corners, options);
  return true;
}

/** The ring of a rounded border in one colour, cut to what the paint
 *  reaches (`cutRing`). */
function wholeRing(
  ctx: PaintContext,
  box: Frame,
  color: string,
  x: number,
  y: number,
  w: number,
  h: number,
  corners: Corners,
  options: PaintOptions,
): void {
  const ring = cutRing(
    options,
    x,
    y,
    w,
    h,
    corners,
    box.borderTop,
    box.borderRight,
    box.borderBottom,
    box.borderLeft,
  );
  if (!ring) return;
  const { outer, inner } = ring;
  ctx.fillStyle = color;
  fillRing(
    ctx,
    outer.rect,
    outer.corners,
    inner ? inner.rect : NOWHERE,
    inner ? inner.corners : outer.corners,
  );
}

/** How far a chord of a flattened corner may stray from its curve, in
 *  device pixels: a sixteenth, well inside what antialiasing shows. */
const CURVE_TOLERANCE = 1 / 16;

/** How far past a cut a share reaches under the one drawn over it, in
 *  device pixels: past the antialiased edge of either. */
const SEAM = 1.5;

/** Which way a border's sides run at each corner, clockwise from the top
 *  left: the side that ends at corner i arrives along `ALONG[i]`, and the
 *  side that begins there leaves along `ALONG[i + 1]`. */
const ALONG: readonly (readonly [number, number])[] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

/**
 * A rounded border whose solid sides are not all one colour, each side's
 * share of the ring filled in its own. Where two sides of different colours
 * meet, the corner is cut on the line from the border box's corner through
 * the padding box's, as Blink cuts it: CSS Backgrounds 3, 4.4 puts the
 * transition on the curve at a point that follows the ratio of the two
 * widths and leaves the rest to the UA. A corner between a side and one
 * with no width is all the side's (4.4 again), and sides of one colour that
 * meet are one fill, so nothing is cut where the colour does not change.
 * Drawn a side at a time, the spinner the web draws — `border-radius: 50%`
 * with one side of another colour — was a square frame.
 *
 * A share is a polygon: the curves flattened to chords no further than
 * `CURVE_TOLERANCE` from them, so that it is cut to what the paint reaches
 * as the square corners are (`fillPolygon`) and a large ring repainted a
 * strip at a time is the same ring. False where the context draws no
 * lines, and the sides are drawn straight.
 */
function ringSides(
  ctx: PaintContext,
  box: Frame,
  x: number,
  y: number,
  w: number,
  h: number,
  corners: Corners,
  options: PaintOptions,
): boolean {
  if (!ctx.moveTo || !ctx.lineTo) return false;
  if (corners.shape) return shapedSides(ctx, box, x, y, w, h, corners, options);
  const area = clampRect(options, x, y, w, h);
  if (!area) return true;
  const s = box.style;
  const widths = [
    box.borderTop,
    box.borderRight,
    box.borderBottom,
    box.borderLeft,
  ];
  const colors = [
    s.borderTopColor,
    s.borderRightColor,
    s.borderBottomColor,
    s.borderLeftColor,
  ];
  const styles = [
    s.borderTopStyle,
    s.borderRightStyle,
    s.borderBottomStyle,
    s.borderLeftStyle,
  ];
  // what each side is painted in, null where it paints nothing
  const turns = sidesTurned(box);
  const inks = widths.map((width, i) => {
    if (!(width > 0) || isTransparent(colors[i])) return null;
    const ink = inkColor(colors[i], s.color);
    const style = styles[i];
    return style === 'inset' || style === 'outset'
      ? sculptedInk(ink, i, style === 'inset', turns)
      : ink;
  });
  // Corners from the top left, clockwise. Corner i is where side i - 1
  // ends and side i begins: the top left ends the left and begins the top.
  // Two sides of one colour are joined across their corner.
  const joined = [0, 1, 2, 3].map((i) => {
    const before = (i + 3) % 4;
    return widths[before] > 0 && widths[i] > 0 && inks[before] === inks[i];
  });
  if (!joined.includes(false)) {
    // one colour after all, `currentColor` and the colour it is
    if (!ctx.roundRect) return false;
    if (inks[0] !== null) {
      wholeRing(ctx, box, inks[0], x, y, w, h, corners, options);
    }
    return true;
  }
  const [t, r, b, l] = widths;
  const x1 = x + w;
  const y1 = y + h;
  // the padding box, inside the borders
  const ix0 = x + l;
  const iy0 = y + t;
  const ix1 = Math.max(ix0, x1 - r);
  const iy1 = Math.max(iy0, y1 - b);
  const inside = insetCorners(corners, t, r, b, l);
  const hollow = ix1 > ix0 && iy1 > iy0;
  // each corner's point on the border box and on the padding box, which
  // way it points, and the quarter ellipses that round the two there
  const sx = [-1, 1, 1, -1];
  const sy = [-1, -1, 1, 1];
  const ox = [x, x1, x1, x];
  const oy = [y, y, y1, y1];
  const px = [ix0, ix1, ix1, ix0];
  const py = [iy0, iy0, iy1, iy1];
  type Quarter = { cx: number; cy: number; rx: number; ry: number } | null;
  const quarter = (
    i: number,
    cornerX: number,
    cornerY: number,
    rx: number,
    ry: number,
  ): Quarter =>
    rx > 0 && ry > 0
      ? { cx: cornerX - sx[i] * rx, cy: cornerY - sy[i] * ry, rx, ry }
      : null;
  const outer: Quarter[] = [];
  const inner: Quarter[] = [];
  for (let i = 0; i < 4; i += 1) {
    outer.push(quarter(i, ox[i], oy[i], corners.x[i], corners.y[i]));
    inner.push(
      hollow ? quarter(i, px[i], py[i], inside.x[i], inside.y[i]) : null,
    );
  }
  // A corner's quarter turns clockwise from the angle it starts at: the top
  // left's from pointing left to pointing up.
  const QUARTER = Math.PI / 2;
  const start = (i: number): number => Math.PI + i * QUARTER;
  /** Where a line from (fromX, fromY) along (dx, dy) first meets a quarter
   *  ellipse, as the angle it is at; the line starts outside it. */
  const crossing = (
    i: number,
    q: Quarter,
    fromX: number,
    fromY: number,
    dx: number,
    dy: number,
  ): number => {
    const a0 = start(i);
    if (!q) return a0;
    const ux = (fromX - q.cx) / q.rx;
    const uy = (fromY - q.cy) / q.ry;
    const vx = dx / q.rx;
    const vy = dy / q.ry;
    const qa = vx * vx + vy * vy;
    const qb = ux * vx + uy * vy;
    const disc = qb * qb - qa * (ux * ux + uy * uy - 1);
    const k = qa > 0 && disc > 0 ? (-qb - Math.sqrt(disc)) / qa : 0;
    let a = Math.atan2(uy + k * vy, ux + k * vx);
    // into the quarter's own turn
    a += 2 * Math.PI * Math.round((a0 + QUARTER / 2 - a) / (2 * Math.PI));
    return Math.min(a0 + QUARTER, Math.max(a0, a));
  };
  // Where the shares meet at each corner, as angles on its two quarters: on
  // the cut, or at the end of the corner where one side has no width and
  // the other has all of it — the side that has none paints nothing.
  const cutOuter: number[] = [];
  const cutInner: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const before = widths[(i + 3) % 4] > 0;
    const after = widths[i] > 0;
    if (before && after) {
      const dx = px[i] - ox[i];
      const dy = py[i] - oy[i];
      cutOuter.push(crossing(i, outer[i], ox[i], oy[i], dx, dy));
      cutInner.push(crossing(i, inner[i], px[i], py[i], dx, dy));
    } else {
      const end = before ? start(i) + QUARTER : start(i);
      cutOuter.push(end);
      cutInner.push(end);
    }
  }
  // The shares, a run of sides of one colour each, from the corner the
  // colour changes at to the next one it changes at. Those that show what
  // is under them are drawn first.
  const runs: { from: number; to: number; ink: string | null }[] = [];
  for (let i = 0; i < 4; i += 1) {
    if (joined[i]) continue;
    let j = (i + 1) % 4;
    while (joined[j]) j = (j + 1) % 4;
    runs.push({ from: i, to: j, ink: inks[i] });
  }
  const opaque = (ink: string | null): boolean =>
    ink !== null && alphaOf(ink) === 1;
  runs.sort((a, b) => Number(opaque(a.ink)) - Number(opaque(b.ink)));
  /** Whether a share reaches past its cut at a corner, under the one on
   *  the other side of it: where that one is drawn after it and covers it. */
  const under = (k: number, corner: number): boolean => {
    const before = widths[(corner + 3) % 4] > 0;
    if (!(before && widths[corner] > 0)) return false;
    const other = runs.findIndex(
      (run) => run !== runs[k] && (run.from === corner || run.to === corner),
    );
    return other > k && opaque(runs[other].ink);
  };
  // The straight part of each side's edge, between the quarters at its
  // ends, on the border edge and the padding edge: as far as a share may
  // reach along it past a corner.
  const straight = (q: Quarter[], across: number, down: number): number[] => {
    const rx = (i: number) => q[i]?.rx ?? 0;
    const ry = (i: number) => q[i]?.ry ?? 0;
    return [
      across - rx(0) - rx(1),
      down - ry(1) - ry(2),
      across - rx(2) - rx(3),
      down - ry(3) - ry(0),
    ].map((v) => Math.max(0, v));
  };
  const outerRoom = straight(outer, w, h);
  const innerRoom = straight(inner, ix1 - ix0, iy1 - iy0);
  /**
   * A share's end moved past the cut at a corner, onto the other share,
   * along an edge from the angle `a` it is at on a quarter: `forward` the
   * way the corner turns, onto the side that begins there, or back onto
   * the side that ends there. Far enough that the line it ends on is
   * `SEAM` from the cut, whatever angle the two make; as the angle it
   * reaches on the quarter and how far it goes on along the straight edge
   * past it, no further than `room`.
   */
  const past = (
    q: Quarter,
    i: number,
    a: number,
    forward: boolean,
    room: number,
  ): [number, number] => {
    const end = forward ? start(i) + QUARTER : start(i);
    const sign = forward ? 1 : -1;
    const [ex, ey] = forward ? ALONG[(i + 1) % 4] : ALONG[i];
    // the way it goes, and the sine of its angle with the cut
    let tx = forward ? ex : -ex;
    let ty = forward ? ey : -ey;
    if (q && a !== end) {
      const speed = Math.hypot(q.rx * Math.sin(a), q.ry * Math.cos(a));
      tx = (sign * -q.rx * Math.sin(a)) / speed;
      ty = (sign * q.ry * Math.cos(a)) / speed;
    }
    const dx = px[i] - ox[i];
    const dy = py[i] - oy[i];
    const sine = Math.abs(tx * dy - ty * dx) / Math.hypot(dx, dy);
    let left = SEAM / Math.max(0.25, sine);
    let at = a;
    for (let n = 0; q && n < 8 && left > 0 && at !== end; n += 1) {
      const speed = Math.hypot(q.rx * Math.sin(at), q.ry * Math.cos(at));
      const turn = Math.abs(end - at);
      if (left >= turn * speed) {
        left -= turn * speed;
        at = end;
      } else {
        at += (sign * left) / speed;
        left = 0;
      }
    }
    return [at, at === end ? Math.min(left, room) : 0];
  };
  const points: number[] = [];
  /** The point at an angle on a quarter, or the corner where it is square,
   *  and `over` on past the quarter's end along the edge `along`. */
  const point = (
    q: Quarter,
    a: number,
    cx: number,
    cy: number,
    over = 0,
    along: readonly number[] = ALONG[0],
  ): void => {
    const x = (q ? q.cx + q.rx * Math.cos(a) : cx) + over * along[0];
    const y = (q ? q.cy + q.ry * Math.sin(a) : cy) + over * along[1];
    const n = points.length;
    if (n && points[n - 2] === x && points[n - 1] === y) return;
    points.push(x, y);
  };
  /** A quarter's curve from one angle to another, as chords, after the
   *  point it starts at. */
  const sweep = (q: Quarter, from: number, to: number): void => {
    if (!q || from === to) return;
    const radius = Math.max(q.rx, q.ry);
    const step =
      radius > CURVE_TOLERANCE
        ? 2 * Math.acos(1 - CURVE_TOLERANCE / radius)
        : QUARTER;
    const n = Math.min(64, Math.ceil(Math.abs(to - from) / step));
    for (let k = 1; k <= n; k += 1) {
      point(q, from + ((to - from) * k) / n, 0, 0);
    }
  };
  for (let k = 0; k < runs.length; k += 1) {
    const { from: i, to: j, ink } = runs[k];
    if (ink === null) continue;
    // Where the share starts and ends on each edge. Two antialiased fills
    // that meet on a line each cover half of the pixels along it, and what
    // is under the border shows through between them. So a share reaches
    // on under the one drawn after it and covering it, and that one's
    // edge is the cut, over it — as Blink overdraws a corner, and as the
    // square corners are drawn.
    let [so, soOver] = [cutOuter[i], 0];
    let [si, siOver] = [cutInner[i], 0];
    let [eo, eoOver] = [cutOuter[j], 0];
    let [ei, eiOver] = [cutInner[j], 0];
    const back = (i + 3) % 4;
    if (under(k, i)) {
      [so, soOver] = past(outer[i], i, so, false, outerRoom[back]);
      [si, siOver] = past(inner[i], i, si, false, innerRoom[back]);
    }
    if (under(k, j)) {
      [eo, eoOver] = past(outer[j], j, eo, true, outerRoom[j]);
      [ei, eiOver] = past(inner[j], j, ei, true, innerRoom[j]);
    }
    const onward = ALONG[(j + 1) % 4];
    const backward = [-ALONG[i][0], -ALONG[i][1]];
    points.length = 0;
    // along the border edge, clockwise
    point(outer[i], so, ox[i], oy[i], soOver, backward);
    point(outer[i], so, ox[i], oy[i]);
    sweep(outer[i], so, start(i) + QUARTER);
    for (let c = (i + 1) % 4; ; c = (c + 1) % 4) {
      point(outer[c], start(c), ox[c], oy[c]);
      if (c === j) break;
      sweep(outer[c], start(c), start(c) + QUARTER);
    }
    sweep(outer[j], start(j), eo);
    point(outer[j], eo, ox[j], oy[j], eoOver, onward);
    // and back along the padding edge
    point(inner[j], ei, px[j], py[j], eiOver, onward);
    point(inner[j], ei, px[j], py[j]);
    sweep(inner[j], ei, start(j));
    for (let c = (j + 3) % 4; ; c = (c + 3) % 4) {
      point(inner[c], start(c) + QUARTER, px[c], py[c]);
      if (c === i) break;
      sweep(inner[c], start(c) + QUARTER, start(c));
    }
    sweep(inner[i], start(i) + QUARTER, si);
    point(inner[i], si, px[i], py[i], siOver, backward);
    ctx.fillStyle = ink;
    fillPolygon(ctx, points, area);
  }
  return true;
}

/**
 * `ringSides` where a corner is shaped (`corner-shape`): the ring between
 * the shaped border edge and the shaped padding edge, filled once for each
 * run of sides of one colour through a clip to that run's wedge — from the
 * box's middle out across its sides, cut at each end on the line from the
 * border box's corner through the padding box's, as the round ring is. A
 * run drawn before an opaque neighbour reaches `SEAM` past the cut under
 * it, so nothing under the border shows between the two. False where the
 * context cannot clip, and the sides are drawn straight.
 */
function shapedSides(
  ctx: PaintContext,
  box: Frame,
  x: number,
  y: number,
  w: number,
  h: number,
  corners: Corners,
  options: PaintOptions,
): boolean {
  if (!canClip(ctx) || !canCurve(ctx)) return false;
  const s = box.style;
  const widths = [
    box.borderTop,
    box.borderRight,
    box.borderBottom,
    box.borderLeft,
  ];
  const colors = [
    s.borderTopColor,
    s.borderRightColor,
    s.borderBottomColor,
    s.borderLeftColor,
  ];
  const styles = [
    s.borderTopStyle,
    s.borderRightStyle,
    s.borderBottomStyle,
    s.borderLeftStyle,
  ];
  const turns = sidesTurned(box);
  const inks = widths.map((width, i) => {
    if (!(width > 0) || isTransparent(colors[i])) return null;
    const ink = inkColor(colors[i], s.color);
    const style = styles[i];
    return style === 'inset' || style === 'outset'
      ? sculptedInk(ink, i, style === 'inset', turns)
      : ink;
  });
  const [t, r, b, l] = widths;
  // the ring, cut to what the paint reaches as a one-colour ring is
  const ring = cutRing(options, x, y, w, h, corners, t, r, b, l);
  if (!ring) return true;
  const x1 = x + w;
  const y1 = y + h;
  const ix0 = x + l;
  const iy0 = y + t;
  const ix1 = Math.max(ix0, x1 - r);
  const iy1 = Math.max(iy0, y1 - b);
  // corner i ends side i - 1 and begins side i, as `ringSides` has them
  const joined = [0, 1, 2, 3].map((i) => {
    const before = (i + 3) % 4;
    return widths[before] > 0 && widths[i] > 0 && inks[before] === inks[i];
  });
  const ox = [x, x1, x1, x];
  const oy = [y, y, y1, y1];
  const px = [ix0, ix1, ix1, ix0];
  const py = [iy0, iy0, iy1, iy1];
  const cx = (ix0 + ix1) / 2;
  const cy = (iy0 + iy1) / 2;
  const far = 2 * (w + h);
  const reach = [0, 1, 2, 3].map(
    (i) =>
      Math.max(corners.x[i], corners.y[i]) + widths[i] + widths[(i + 3) % 4],
  );
  const runs: { from: number; to: number; ink: string | null }[] = [];
  if (!joined.includes(false)) runs.push({ from: 0, to: 0, ink: inks[0] });
  else {
    for (let i = 0; i < 4; i += 1) {
      if (joined[i]) continue;
      let j = (i + 1) % 4;
      while (joined[j]) j = (j + 1) % 4;
      runs.push({ from: i, to: j, ink: inks[i] });
    }
  }
  const opaque = (ink: string | null): boolean =>
    ink !== null && alphaOf(ink) === 1;
  runs.sort((a, b) => Number(opaque(a.ink)) - Number(opaque(b.ink)));
  /** A corner's cut, from inside the ring — as far in as its corner's
   *  curves reach, short of the middle — to far outside it, moved `shift`
   *  across it the way the corner turns. */
  const cut = (i: number, shift: number): [number, number, number, number] => {
    let dx = px[i] - ox[i];
    let dy = py[i] - oy[i];
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const inward = Math.min(reach[i], Math.hypot(cx - ox[i], cy - oy[i]));
    // across the cut, clockwise: the way the side that begins here runs
    const [ax, ay] = ALONG[(i + 1) % 4];
    const sx = ax * shift;
    const sy = ay * shift;
    return [
      ox[i] + dx * inward + sx,
      oy[i] + dy * inward + sy,
      ox[i] - dx * far + sx,
      oy[i] - dy * far + sy,
    ];
  };
  for (let k = 0; k < runs.length; k += 1) {
    const { from: i, to: j, ink } = runs[k];
    if (ink === null) continue;
    ctx.save();
    if (runs.length > 1) {
      // reach under a later, opaque neighbour on either side
      const later = (corner: number) =>
        runs
          .slice(k + 1)
          .some(
            (run) =>
              run !== runs[k] &&
              (run.from === corner || run.to === corner) &&
              opaque(run.ink),
          );
      const [iInX, iInY, iOutX, iOutY] = cut(i, later(i) ? -SEAM : 0);
      const [jInX, jInY, jOutX, jOutY] = cut(j, later(j) ? SEAM : 0);
      ctx.beginPath!();
      ctx.moveTo!(cx, cy);
      ctx.lineTo!(iInX, iInY);
      ctx.lineTo!(iOutX, iOutY);
      // round the outside of the sides between, clockwise
      for (let c = (i + 1) % 4; c !== j; c = (c + 1) % 4) {
        ctx.lineTo!(ox[c] + (ox[c] - cx) * 4, oy[c] + (oy[c] - cy) * 4);
      }
      ctx.lineTo!(jOutX, jOutY);
      ctx.lineTo!(jInX, jInY);
      ctx.closePath!();
      ctx.clip!();
    }
    ctx.fillStyle = ink;
    const { outer, inner } = ring;
    fillRing(
      ctx,
      outer.rect,
      outer.corners,
      inner ? inner.rect : NOWHERE,
      inner ? inner.corners : outer.corners,
    );
    ctx.restore();
  }
  return true;
}

/** A rectangle and the radii of its corners. */
interface Rounded {
  rect: Rect;
  corners: Corners;
}

/**
 * A rounded box's ring — its border edge and its padding edge, the box
 * inside its borders — cut to the neighbourhood of what is being painted,
 * as `clampRect` cuts a rectangle. Both edges are the box's own, cut to
 * one window, so what is left is the part of the true ring in it. Cutting
 * the box first and insetting the cut by the borders put the hole a
 * border's width in from the cut rather than from the box's edge, and left
 * none where a border was wider than `CLAMP_PAD`: the ring filled whatever
 * of the box a paint reached. The window is the border edge's
 * (`roundedWindow`), whose curves the padding edge's run inside, and each
 * edge is cut to it as `cutRounded` cuts one. Null where the ring has
 * nothing in the window.
 */
function cutRing(
  options: PaintOptions,
  x: number,
  y: number,
  w: number,
  h: number,
  corners: Corners,
  top: number,
  right: number,
  bottom: number,
  left: number,
): { outer: Rounded; inner: Rounded | null } | null {
  const edge = { rect: { x, y, width: w, height: h }, corners };
  const cut = roundedWindow(options, [edge]);
  const outer = cutRounded(cut, edge);
  if (!outer) return null;
  const iw = w - left - right;
  const ih = h - top - bottom;
  const inner =
    iw > 0 && ih > 0
      ? cutRounded(cut, {
          rect: { x: x + left, y: y + top, width: iw, height: ih },
          corners: insetCorners(corners, top, right, bottom, left),
        })
      : null;
  // a window inside the padding edge, where the ring has nothing
  if (inner && sameRounded(outer, inner)) return null;
  return { outer, inner };
}

/** Where a paint is cut to (`roundedWindow`): left, top, right, bottom. */
type Cut = [number, number, number, number];

/**
 * The window `clampRect` cuts to, `pad` round what the paint reaches, for
 * rectangles with rounded corners: a cut is straight, so a side of it is
 * moved out past any corner's curve it would cross, in any of them.
 */
function roundedWindow(
  options: PaintOptions,
  shapes: readonly Rounded[],
  pad = CLAMP_PAD,
): Cut {
  // where each corner's curve runs, across and down
  const across: [number, number][] = [];
  const down: [number, number][] = [];
  for (const { rect, corners } of shapes) {
    const { x, y, width: w, height: h } = rect;
    const { x: cx, y: cy } = corners;
    across.push(
      [x, x + cx[0]],
      [x + w - cx[1], x + w],
      [x + w - cx[2], x + w],
      [x, x + cx[3]],
    );
    down.push(
      [y, y + cy[0]],
      [y, y + cy[1]],
      [y + h - cy[2], y + h],
      [y + h - cy[3], y + h],
    );
  }
  const d = options.damage;
  const side = (at: number, spans: [number, number][], towards: number) =>
    Math.max(
      -COORD_LIMIT,
      Math.min(COORD_LIMIT, outOfSpans(at, spans, towards)),
    );
  return [
    side(d ? d.x - pad : -COORD_LIMIT, across, -1),
    side(d ? d.y - pad : -COORD_LIMIT, down, -1),
    side(d ? d.x + d.width + pad : COORD_LIMIT, across, 1),
    side(d ? d.y + d.height + pad : COORD_LIMIT, down, 1),
  ];
}

/**
 * A rounded rectangle cut to a window (`roundedWindow`), as `clampRect`
 * cuts a rectangle: a corner on a side the window cut is square, its
 * curve being outside, and the rest are whole. Null where none of it is in
 * the window.
 */
function cutRounded(
  [x0, y0, x1, y1]: Cut,
  { rect: { x, y, width: w, height: h }, corners: c }: Rounded,
): Rounded | null {
  const l = Math.max(x, x0);
  const t = Math.max(y, y0);
  const r = Math.min(x + w, x1);
  const b = Math.min(y + h, y1);
  if (r <= l || b <= t) return null;
  // the corners of the sides the window left where they were
  const kept = [
    t === y && l === x,
    t === y && r === x + w,
    b === y + h && r === x + w,
    b === y + h && l === x,
  ];
  const corners: Corners = {
    x: c.x.map((v, i) => (kept[i] ? v : 0)) as Corners['x'],
    y: c.y.map((v, i) => (kept[i] ? v : 0)) as Corners['y'],
  };
  if (c.shape) corners.shape = c.shape;
  if (c.edge) {
    const e = c.edge;
    corners.edge = {
      x: e.x.map((v, i) => (kept[i] ? v : 0)),
      y: e.y.map((v, i) => (kept[i] ? v : 0)),
      dx: e.dx,
      dy: e.dy,
    };
  }
  return { rect: { x: l, y: t, width: r - l, height: b - t }, corners };
}

/** A position moved out of any of `spans` it is inside, towards their
 *  starts where `towards` is negative and their ends where it is not. */
function outOfSpans(
  at: number,
  spans: readonly [number, number][],
  towards: number,
): number {
  for (let moved = true; moved;) {
    moved = false;
    for (const [from, to] of spans) {
      if (at > from && at < to) {
        at = towards < 0 ? from : to;
        moved = true;
      }
    }
  }
  return at;
}

/** Whether two rounded rectangles are one shape. */
function sameRounded(a: Rounded, b: Rounded): boolean {
  return (
    a.rect.x === b.rect.x &&
    a.rect.y === b.rect.y &&
    a.rect.width === b.rect.width &&
    a.rect.height === b.rect.height &&
    a.corners.x.every((v, i) => v === b.corners.x[i]) &&
    a.corners.y.every((v, i) => v === b.corners.y[i])
  );
}

/**
 * Clip to what a box's border paints, for a layer of `background-clip:
 * border-area` (CSS Backgrounds 4, 2.1): each side's width and style, and
 * not its colour — a transparent border still has an area, which is what
 * the value is for. The shapes are the border painter's own, so that the
 * background shows exactly where that border would: the ring `roundedRing`
 * fills where a rounded border is solid, inset or outset, the ring the
 * trapezoids of a 3D style make, and otherwise the rectangles `fillSide`
 * fills a side at a time — the dots, the dashes, the two lines of a double
 * border joined as they are painted, by the sides' colours though neither
 * is drawn. All of them run clockwise and a ring's inside the other way, so
 * the clip is the union by the non-zero rule, the one every context's
 * `clip` takes. Each is placed from the box's edges and then cut to the
 * painted area: placed from the cut, a border wider than `CLAMP_PAD` put
 * its bands and its ring's hole a border's width in from wherever the paint
 * was cut, and the background was painted over the content of a box
 * repainted in part. False where the border paints nothing in the painted
 * area or the context cannot clip, and nothing is pushed.
 */
/** Clip to what a border drawn as a shape paints (`pushBorderArea`): the
 *  band its stroke covers along one shape, or the area between two. False
 *  where it paints nothing or the context cannot trace a shape, and
 *  nothing is pushed. */
function pushShapedBorderArea(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
): boolean {
  if (!ctx.beginPath || !ctx.clip || !ctx.moveTo || !ctx.lineTo) return false;
  const { outer, inner, stroke } = shapedBorder(box, options);
  if (!inner && !(stroke > 0)) return false;
  ctx.save();
  ctx.beginPath();
  if (inner) {
    traceOutline(ctx, outer.polys);
    traceOutline(ctx, inner.polys);
    ctx.clip('evenodd');
  } else {
    traceOutline(ctx, strokeBands(outer.polys, stroke));
    ctx.clip();
  }
  return true;
}

function pushBorderArea(
  ctx: PaintContext,
  box: Frame,
  options: PaintOptions,
): boolean {
  // a border drawn as a shape paints its stroke along the one shape, or the
  // area between the two (CSS Borders 4, 7), and that is its area
  if ('el' in box && box.style.borderShape && !(box as Box).bordersCollapsed) {
    return pushShapedBorderArea(ctx, box as Box, options);
  }
  const t = box.borderTop;
  const r = box.borderRight;
  const b = box.borderBottom;
  const l = box.borderLeft;
  if (!(t || r || b || l) || !ctx.beginPath || !ctx.rect || !ctx.clip) {
    return false;
  }
  const s = box.style;
  const left = box.x + options.originX;
  const top = frameY(box) + options.originY;
  const x = Math.round(left);
  const y = Math.round(top);
  const w = Math.round(left + box.width) - x;
  const h = Math.round(top + frameHeight(box)) - y;
  if (w <= 0 || h <= 0) return false;
  if (!clampRect(options, x, y, w, h)) return false;
  const corners = cornersOf(s, w, h);
  ctx.save();
  ctx.beginPath();
  // how many shapes the path has: none, and the border paints nothing here
  let shapes = 0;
  if (corners && canCurve(ctx) && solidBorder(box)) {
    const ring = cutRing(options, x, y, w, h, corners, t, r, b, l);
    if (ring) {
      const add = ({ rect, corners: c }: Rounded, hole: boolean): void =>
        roundedRect(
          ctx,
          rect.x,
          rect.y,
          rect.width,
          rect.height,
          c,
          true,
          hole,
        );
      add(ring.outer, false);
      // the padding edge run the other way, which cuts it out
      if (ring.inner) add(ring.inner, true);
      shapes = 1;
    }
  } else {
    // A side at a time, from the box's edges and cut to the painted area
    // after: a 3D side as a band, which the trapezoids cover between them,
    // and any other as `fillSide` fills it.
    const path = {
      fillRect(ex: number, ey: number, ew: number, eh: number) {
        ctx.rect!(ex, ey, ew, eh);
        shapes += 1;
      },
    };
    const widths = [t, r, b, l];
    const joins = doubleJoins(box);
    const styles: ComputedStyle['borderTopStyle'][] = sculpted(s)
      ? ['solid', 'solid', 'solid', 'solid']
      : [
          s.borderTopStyle,
          s.borderRightStyle,
          s.borderBottomStyle,
          s.borderLeftStyle,
        ];
    for (let at = 0; at < 4; at += 1) {
      if (widths[at] > 0) {
        fillSide(path, options, at, x, y, w, h, widths, styles[at], joins);
      }
    }
  }
  if (!shapes) {
    ctx.restore();
    return false;
  }
  ctx.clip();
  return true;
}

/** Whether every side a box has a border on is solid, or inset or outset,
 *  which a rounded box draws as one ring (`roundedRing`). */
function solidBorder(box: Frame): boolean {
  const s = box.style;
  return (
    (!box.borderTop || ringed(s.borderTopStyle)) &&
    (!box.borderRight || ringed(s.borderRightStyle)) &&
    (!box.borderBottom || ringed(s.borderBottomStyle)) &&
    (!box.borderLeft || ringed(s.borderLeftStyle))
  );
}

/** Whether a side of a rounded box is its share of the ring: a solid one in
 *  its colour, an inset or an outset one in its shade (`sculptedInk`). */
function ringed(style: ComputedStyle['borderTopStyle']): boolean {
  return style === 'solid' || style === 'inset' || style === 'outset';
}

/** The border styles drawn in two shades, as though lit from the top left. */
const SCULPTED = new Set(['groove', 'ridge', 'inset', 'outset']);

/** The shade a side of a 3D border is painted in, the top first and
 *  clockwise: a sunk one's top and left, which face the light, in the
 *  colour's shadow and its bottom and right lit, and a raised one's the
 *  other way round (`borderShades`). */
function sculptedInk(
  color: string,
  side: number,
  sunk: boolean,
  turns = 0,
): string {
  const shades = borderShades(color) ?? { lit: color, shadowed: color };
  const page = (side + turns) % 4;
  const facing = page === 0 || page === 3;
  return sunk === facing ? shades.shadowed : shades.lit;
}

/** How many quarter turns clockwise the frames of writing modes turn a box
 *  on the page: those around it (`quarterTurnsOf`), and its own where it is
 *  a frame, which a vertical table's grid is, its background and borders
 *  with it. What a background is drawn level by (`levelOf`), and an
 *  `inset` or an `outset` border too (`paintBorders`): the light falls on
 *  the page's top and left whichever of the box's own sides are drawn
 *  there, as all three engines shade a vertical table's borders. */
function sidesTurned(box: Frame): number {
  if (!framed.any) return 0;
  const owner = box.level ?? (box as Box);
  // a frame's own borders, a vertical table's, turn with it
  const own = FRAME_ROOTS.has(owner) ? (turnsUp(frameTurn(owner)) ? 3 : 1) : 0;
  return (quarterTurnsOf(owner) + own) % 4;
}

const BORDER_SIDES = ['Top', 'Right', 'Bottom', 'Left'] as const;

/** A box's border as the page has it, where frames turn it `turns`
 *  quarter turns: each side of the page the side of the box drawn there. */
function pageSidesOf(box: Frame, turns: number): Frame {
  const widths = [
    box.borderTop,
    box.borderRight,
    box.borderBottom,
    box.borderLeft,
  ];
  const style = { ...box.style } as Record<string, unknown>;
  const from = box.style as unknown as Record<string, unknown>;
  const out = { ...box, style: style as unknown as ComputedStyle };
  for (let page = 0; page < 4; page += 1) {
    const side = (page - turns + 4) % 4;
    const to = BORDER_SIDES[page];
    const of = BORDER_SIDES[side];
    out[`border${to}`] = widths[side];
    style[`border${to}Style`] = from[`border${of}Style`];
    style[`border${to}Color`] = from[`border${of}Color`];
  }
  return out;
}

function sculpted(s: ComputedStyle): boolean {
  return (
    SCULPTED.has(s.borderTopStyle) ||
    SCULPTED.has(s.borderRightStyle) ||
    SCULPTED.has(s.borderBottomStyle) ||
    SCULPTED.has(s.borderLeftStyle)
  );
}

/**
 * A border with a 3D style in it, a side at a time as a trapezoid whose
 * ends meet its neighbours' on the diagonal, so a corner is shared rather
 * than stacked (CSS 2.1 8.5.3). `inset` shades its top and left in the
 * colour's shadow and `outset` its bottom and right; `groove` is `inset`
 * outside `outset`, a band each, and `ridge` the other way round
 * (`borderShades`). A side of any other style takes its trapezoid in its
 * colour. The trapezoids are cut to the painted area (`fillPolygon`), which
 * keeps a long box's far corners out of X's coordinates and a join on its
 * diagonal: its corners clamped in, a border wider than `CLAMP_PAD` turned
 * the join to cross the damage at 45° wherever it was, and a scrolled
 * strip smeared the corners of a thick one. False where the context cannot
 * draw a path, and the sides are drawn straight.
 */
function paintSculpted(
  ctx: PaintContext,
  box: Frame,
  x: number,
  y: number,
  w: number,
  h: number,
  options: PaintOptions,
): boolean {
  if (!ctx.beginPath || !ctx.moveTo || !ctx.lineTo || !ctx.fill) return false;
  const area = clampRect(options, x, y, w, h);
  if (!area) return true;
  const s = box.style;
  const t = box.borderTop;
  const r = box.borderRight;
  const b = box.borderBottom;
  const l = box.borderLeft;
  /** The band between the edge `outer` of the way in and `inner`, for one
   *  side: 0 is the border box, 1 the padding box. */
  const band = (side: number, outer: number, inner: number, color: string) => {
    const at = (k: number) => ({
      x0: x + l * k,
      y0: y + t * k,
      x1: x + w - r * k,
      y1: y + h - b * k,
    });
    const o = at(outer);
    const i = at(inner);
    const points =
      side === 0
        ? [o.x0, o.y0, o.x1, o.y0, i.x1, i.y0, i.x0, i.y0]
        : side === 1
          ? [o.x1, o.y0, o.x1, o.y1, i.x1, i.y1, i.x1, i.y0]
          : side === 2
            ? [o.x1, o.y1, o.x0, o.y1, i.x0, i.y1, i.x1, i.y1]
            : [o.x0, o.y1, o.x0, o.y0, i.x0, i.y0, i.x0, i.y1];
    ctx.fillStyle = color;
    fillPolygon(ctx, points, area);
  };
  const sides: [number, string, string][] = [
    [t, s.borderTopStyle, s.borderTopColor],
    [r, s.borderRightStyle, s.borderRightColor],
    [b, s.borderBottomStyle, s.borderBottomColor],
    [l, s.borderLeftStyle, s.borderLeftColor],
  ];
  // each side's bands, from its outer edge in, or null for one that paints
  // nothing
  const bands = sides.map(
    ([width, style, raw], side): [number, number, string][] | null => {
      if (!(width > 0) || style === 'none' || style === 'hidden') return null;
      if (isTransparent(raw)) return null;
      const color = inkColor(raw, s.color);
      if (!SCULPTED.has(style)) return [[0, 1, color]];
      const shade = (sunk: boolean) => sculptedInk(color, side, sunk);
      if (style === 'inset' || style === 'outset') {
        return [[0, 1, shade(style === 'inset')]];
      }
      return [
        [0, 0.5, shade(style === 'groove')],
        [0.5, 1, shade(style !== 'groove')],
      ];
    },
  );
  // Two sides halve the pixels of the corner they meet at on its diagonal,
  // and two antialiased halves leave a quarter of what is under them
  // showing through: a cell's background, which its border is drawn over.
  // So the corner is laid first in the colour of the side drawn first
  // there, which the other then covers its half of.
  const corners: [number, number, number, number, number, number][] = [
    [0, 3, x, y, l, t],
    [0, 1, x + w - r, y, r, t],
    [1, 2, x + w - r, y + h - b, r, b],
    [2, 3, x, y + h - b, l, b],
  ];
  for (const [first, other, cx, cy, cw, ch] of corners) {
    const under = bands[first];
    if (!under || !bands[other]) continue;
    const x0 = Math.max(cx, area.x);
    const y0 = Math.max(cy, area.y);
    const x1 = Math.min(cx + cw, area.x + area.w);
    const y1 = Math.min(cy + ch, area.y + area.h);
    if (x1 <= x0 || y1 <= y0) continue;
    ctx.fillStyle = under[0][2];
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  }
  for (let side = 0; side < 4; side += 1) {
    for (const [outer, inner, color] of bands[side] ?? []) {
      band(side, outer, inner, color);
    }
  }
  return true;
}

/** Rows `r0` to `r1` and columns `c0` to `c1` of a table's grid, ends
 *  out, and how far a relative offset moved what is in them. */
interface GridPart {
  r0: number;
  r1: number;
  c0: number;
  c1: number;
  dx: number;
  dy: number;
}

/** Whether a segment of a collapsed grid is on the edge of a part of it or
 *  inside it: a row line from `r0` to `r1` across one of its columns, or a
 *  column line from `c0` to `c1` down one of its rows. */
function aroundPart(
  at: GridPart,
  row: number,
  column: number,
  horizontal: boolean,
): boolean {
  return horizontal
    ? column >= at.c0 && column < at.c1 && row >= at.r0 && row <= at.r1
    : row >= at.r0 && row < at.r1 && column >= at.c0 && column <= at.c1;
}

/**
 * The collapsed borders around a table row or a cell painted as a layer of
 * its own — a positioned one — over the backgrounds it paints then, which
 * would cover the borders the table painted with its flow: Blink paints a
 * self-painting row's or cell's collapsed borders with it (crbug.com/
 * 1180773; css-tables/collapsed-border-positioned-tr-td). Moved as far as
 * its relative offset and its row's moved it, where the table's grid is
 * not.
 */
function paintPartBorders(
  ctx: PaintContext,
  part: Box,
  options: PaintOptions,
): void {
  const row = part.kind === 'table-row' ? part : part.parent;
  if (!row || row.kind !== 'table-row') return;
  const table =
    row.parent?.kind === 'table-row-group' ? row.parent.parent : row.parent;
  if (!table || table.kind !== 'table' || !table.collapsed) return;
  if (table.style.visibility !== 'visible') return;
  let r0 = Infinity;
  let r1 = -Infinity;
  let c0 = Infinity;
  let c1 = -Infinity;
  for (const cell of tableGrid(table).cells) {
    if (
      part.kind === 'table-cell' ? cell.box !== part : cell.box.parent !== row
    )
      continue;
    r0 = Math.min(r0, cell.row);
    r1 = Math.max(r1, cell.row + cell.rowSpan);
    c0 = Math.min(c0, cell.column);
    c1 = Math.max(c1, cell.column + cell.colSpan);
  }
  if (!(r1 > r0 && c1 > c0)) return;
  let dx = 0;
  let dy = 0;
  for (let at: Box | null = part; at && at !== table; at = at.parent) {
    if (at.style.position !== 'relative') continue;
    const [x, y] = relativeOffset(at);
    dx += x;
    dy += y;
  }
  paintCollapsedBorders(ctx, table, options, { r0, r1, c0, c1, dx, dy });
}

/**
 * A table's collapsed borders: one per segment of its grid, centred on the
 * line, reaching across the borders it meets at either end. The winners
 * are painted last, so where two cross, the corner is the one that won
 * (CSS 2.1 17.6.2.1). Painted over the cells' backgrounds and those of the
 * blocks in them, and under their floats and lines (`paintFlow`), as
 * browsers paint them.
 */
function paintCollapsedBorders(
  ctx: PaintContext,
  table: Box,
  options: PaintOptions,
  /** Only the segments around these rows and columns, moved by this much:
   *  a part painted as a layer of its own (`paintPartBorders`). */
  within: GridPart | null = null,
): void {
  const pieces = !within && columned.any ? COLUMN_PIECES.get(table) : undefined;
  if (!pieces) {
    paintGridBorders(ctx, table, options, within, null);
    return;
  }
  if (!ctx.save || !ctx.restore || !ctx.beginPath || !ctx.rect || !ctx.clip)
    return;
  // a table columns broke has each row's in the column the row is in, cut
  // where the column ends as its cells' backgrounds are (CSS Fragmentation
  // 3, 5.4)
  const { rows } = tableGrid(table);
  const flipped = table.collapsed!.flipped;
  for (const piece of pieces) {
    if (!(piece.height > 0 && piece.width > 0)) continue;
    const right = piece.x + piece.width;
    const bottom = piece.y + piece.height;
    const placed = rows.map((row): [number, number] | null => {
      const parts = COLUMN_PIECES.get(row);
      const part = parts
        ? parts.find(
            (p) =>
              p.x >= piece.x - 0.5 &&
              p.x < right &&
              p.y < bottom &&
              p.y + p.height > piece.y,
          )
        : row.x >= piece.x - 0.5 && row.x < right && row.y < bottom
          ? row
          : undefined;
      if (!part) return null;
      const y = 'wholeY' in part ? part.wholeY : part.y;
      const height = 'wholeY' in part ? part.wholeHeight : part.height;
      // a table put back across has its row lines the other way up
      return flipped ? [y + height, y] : [y, y + height];
    });
    const left = Math.round(piece.x + options.originX);
    const top = Math.round(piece.y + options.originY);
    ctx.save();
    ctx.beginPath();
    ctx.rect(
      left,
      top,
      Math.round(right + options.originX) - left,
      Math.round(bottom + options.originY) - top,
    );
    ctx.clip();
    paintGridBorders(ctx, table, options, null, { x: piece.x, rows: placed });
    ctx.restore();
  }
}

/** Where a table's grid is in one of the columns it is broken into: its left
 *  edge, and each row's block-start and block-end lines, for a row with a
 *  piece there. */
interface GridInColumn {
  x: number;
  rows: ([number, number] | null)[];
}

/** The borders of a table's grid, or of a part of it, or of what of it is in
 *  a column (`paintCollapsedBorders`). */
function paintGridBorders(
  ctx: PaintContext,
  table: Box,
  options: PaintOptions,
  within: GridPart | null,
  column: GridInColumn | null,
): void {
  const grid = table.collapsed!;
  const { rows: R, columns: C, lineX, lineY, horizontal, vertical } = grid;
  if (lineX.length !== C + 1 || lineY.length !== R + 1) return;
  const ox = (column?.x ?? table.x) + options.originX + (within?.dx ?? 0);
  const oy = (column ? 0 : table.y) + options.originY + (within?.dy ?? 0);
  /** A row's lines, or null for one that is not in the column. */
  const linesOf = (r: number): readonly [number, number] | null =>
    column ? (column.rows[r] ?? null) : [lineY[r], lineY[r + 1]];
  const widthOf = (b: CollapsedBorder | null): number => (b ? b.width : 0);
  const h = (line: number, c: number): number =>
    c < 0 || c >= C ? 0 : widthOf(horizontal[line * C + c]);
  const v = (r: number, line: number): number =>
    r < 0 || r >= R ? 0 : widthOf(vertical[r * (C + 1) + line]);
  const segments: {
    border: CollapsedBorder;
    x: number;
    y: number;
    w: number;
    h: number;
    horizontal: boolean;
    /** Where on the grid it starts: its row, and its column. */
    row: number;
    column: number;
  }[] = [];
  // A border centred on a grid line starts half its width before it,
  // rounded there, on the page: a line at 12.5 carries a 25px border from
  // 0, where rounding the line first and taking a whole half off drew it
  // from 1, and a line 18.4 into a table at 50.4 carries a pixel's from
  // 69, where rounding the two apart drew it from 68
  const from = (origin: number, line: number, width: number): number =>
    Math.round(origin + line - width / 2);
  for (let line = 0; line <= R; line += 1) {
    const y = linesOf(line)?.[0] ?? linesOf(line - 1)?.[1];
    if (y === undefined) continue;
    for (let c = 0; c < C; c += 1) {
      const border = horizontal[line * C + c];
      if (!border) continue;
      const start = Math.max(v(line - 1, c), v(line, c));
      const end = Math.max(v(line - 1, c + 1), v(line, c + 1));
      const x = from(ox, lineX[c], start);
      segments.push({
        border,
        x,
        y: from(oy, y, border.width),
        w: from(ox, lineX[c + 1], end) + end - x,
        h: border.width,
        horizontal: true,
        row: line,
        column: c,
      });
    }
  }
  for (let r = 0; r < R; r += 1) {
    const rowLines = linesOf(r);
    if (!rowLines) continue;
    for (let line = 0; line <= C; line += 1) {
      const border = vertical[r * (C + 1) + line];
      if (!border) continue;
      let start = Math.max(h(r, line - 1), h(r, line));
      let end = Math.max(h(r + 1, line - 1), h(r + 1, line));
      let [top, bottom] = rowLines;
      // a table put back across has its row lines the other way up
      // (`reflectTable`)
      if (bottom < top) {
        [top, bottom] = [bottom, top];
        [start, end] = [end, start];
      }
      const y = from(oy, top, start);
      segments.push({
        border,
        x: from(ox, lineX[line], border.width),
        y,
        w: border.width,
        h: from(oy, bottom, end) + end - y,
        horizontal: false,
        row: r,
        column: line,
      });
    }
  }
  // The winners last, where segments cross — and between two that won
  // alike, the one further up and further left, as between two borders
  // on one segment (CSS 2.1 17.6.2.1): a corner four equal borders meet
  // at is the top-left cell's. Painted in the order they were found, the
  // segment below a corner took it.
  segments.sort(
    (a, b) =>
      a.border.rank - b.border.rank || b.row - a.row || b.column - a.column,
  );
  for (const s of segments) {
    if (isTransparent(s.border.color)) continue;
    if (within && !aroundPart(within, s.row, s.column, s.horizontal)) continue;
    if (!clampRect(options, s.x, s.y, s.w, s.h)) continue;
    ctx.fillStyle = s.border.color;
    fillEdge(ctx, options, s.x, s.y, s.w, s.h, s.border.style, s.horizontal);
  }
}

/**
 * One side of a border box at `x, y`, `w` by `h` — `at` counts the top
 * first and clockwise — as rectangles cut to what the paint reaches: the
 * top and the bottom the width of the box and the left and the right
 * between them, so a corner is a square of one side or the other.
 *
 * A double side is two lines, a band each along its outer and its inner
 * edge. Where it meets another double side of its colour (`joins`, the
 * top left corner first) the lines of the two meet as two frames do, one
 * inside the other (CSS Backgrounds 3, 4.2 and 4.3): the outer line of the
 * left or the right runs on to the outer line of the top or the bottom,
 * and the inner line of the top or the bottom stops at the inner line of
 * the side. With square corners the outer frame was open at each of them
 * and the inner line of the top ran on past the side's to the border edge.
 * Each line is cut to the paint on its own, so a border wider than the
 * reach around the paint keeps its lines at its edges, and not at the
 * edges of the part of it cut out.
 */
function fillSide(
  ctx: Pick<FillContext, 'fillRect'>,
  options: PaintOptions,
  at: number,
  x: number,
  y: number,
  w: number,
  h: number,
  widths: readonly number[],
  style: ComputedStyle['borderTopStyle'],
  joins: readonly boolean[],
): void {
  const [t, r, b, l] = widths;
  const width = widths[at];
  const horizontal = (at & 1) === 0;
  if (style === 'double' && width >= 3) {
    const band = doubleBand(width);
    const line = (lx: number, ly: number, lw: number, lh: number): void => {
      const rect = clampRect(options, lx, ly, lw, lh);
      if (rect) ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    };
    if (horizontal) {
      // the outer line the width of the box, and the inner one from the
      // inner line of a side it joins, or from the edge of the box
      const from = joins[at === 0 ? 0 : 3] ? x + l - doubleBand(l) : x;
      const to = joins[at === 0 ? 1 : 2] ? x + w - r + doubleBand(r) : x + w;
      line(x, at === 0 ? y : y + h - band, w, band);
      line(from, at === 0 ? y + t - band : y + h - b, to - from, band);
    } else {
      // the outer line from the outer line of a side it joins, or from
      // that side's inner edge, and the inner one between the two sides
      const from = joins[at === 3 ? 0 : 1] ? y + doubleBand(t) : y + t;
      const to = joins[at === 3 ? 3 : 2] ? y + h - doubleBand(b) : y + h - b;
      line(at === 3 ? x : x + w - band, from, band, to - from);
      line(at === 3 ? x + l - band : x + w - r, y + t, band, h - t - b);
    }
    return;
  }
  const ex = at === 1 ? x + w - r : x;
  const ey = at === 0 ? y : at === 2 ? y + h - b : y + t;
  if (horizontal) fillEdge(ctx, options, ex, ey, w, width, style, true);
  else fillEdge(ctx, options, ex, ey, width, h - t - b, style, false);
}

/**
 * The corners of a box where two double sides of one colour meet, the top
 * left first and clockwise, and whose lines `fillSide` joins. By the
 * colours as written, a transparent one included, which is how a clip to
 * the border's area draws the border it does not paint.
 */
function doubleJoins(box: Frame): readonly boolean[] {
  const s = box.style;
  const color = (
    width: number,
    style: ComputedStyle['borderTopStyle'],
    value: string,
  ): string | null =>
    style === 'double' && width >= 3 ? inkColor(value, s.color) : null;
  const top = color(box.borderTop, s.borderTopStyle, s.borderTopColor);
  const bottom = color(
    box.borderBottom,
    s.borderBottomStyle,
    s.borderBottomColor,
  );
  if (top === null && bottom === null) return UNJOINED;
  const right = color(box.borderRight, s.borderRightStyle, s.borderRightColor);
  const left = color(box.borderLeft, s.borderLeftStyle, s.borderLeftColor);
  return [
    top !== null && top === left,
    top !== null && top === right,
    bottom !== null && bottom === right,
    bottom !== null && bottom === left,
  ];
}

const UNJOINED: readonly boolean[] = [false, false, false, false];

/** How wide each of a double border's two lines is, the gap between them
 *  what is left of the side. */
function doubleBand(thickness: number): number {
  return Math.max(1, Math.floor(thickness / 3));
}

/**
 * A side at `x, y`, `w` by `h`, running across when `horizontal`, as the
 * rectangles its style makes, each cut to what the paint reaches. The
 * dashes, the dots and a double side's lines are measured from the side
 * and cut after: measured from the cut, a side wider than `CLAMP_PAD` had
 * dashes as long and as far apart as the cut was wide, starting wherever
 * it started, and a strip repainted down one dash was striped across it.
 */
function fillEdge(
  ctx: Pick<FillContext, 'fillRect'>,
  options: PaintOptions,
  x: number,
  y: number,
  w: number,
  h: number,
  style: ComputedStyle['borderTopStyle'],
  horizontal: boolean,
): void {
  const length = horizontal ? w : h;
  const thickness = horizontal ? h : w;
  if (!(length > 0 && thickness > 0)) return;
  const fill = (fx: number, fy: number, fw: number, fh: number): void => {
    const rect = clampRect(options, fx, fy, fw, fh);
    if (rect) ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  };
  if (style === 'dashed' || style === 'dotted') {
    // what of the side the paint reaches, so that a side far longer than
    // that is not walked from its start
    const cut = clampRect(options, x, y, w, h);
    if (!cut) return;
    const period = style === 'dotted' ? thickness * 2 : thickness * 3;
    const on = style === 'dotted' ? thickness : thickness * 2;
    const start = horizontal ? x : y;
    const end = start + length;
    const from = horizontal ? cut.x : cut.y;
    const to = from + (horizontal ? cut.w : cut.h);
    // from the side's start, so the dash the paint cuts into is the one it
    // always was
    for (
      let i = start + Math.floor((from - start) / period) * period;
      i < to;
      i += period
    ) {
      const run = Math.min(i + on, end) - i;
      if (horizontal) fill(i, y, run, thickness);
      else fill(x, i, thickness, run);
    }
    return;
  }
  if (style === 'double' && thickness >= 3) {
    const band = doubleBand(thickness);
    if (horizontal) {
      fill(x, y, length, band);
      fill(x, y + thickness - band, length, band);
    } else {
      fill(x, y, band, length);
      fill(x + thickness - band, y, band, length);
    }
    return;
  }
  fill(x, y, w, h);
}

/** A list item's bullet or number, in the margin. */
function paintMarker(
  ctx: PaintContext,
  marker: Marker,
  options: PaintOptions,
  /** The item's colour scheme, which an SVG image in it is drawn in. */
  scheme: 'light' | 'dark',
  /** The item's colour, a gradient's `currentcolor`. */
  color: string,
): void {
  const x = marker.x + options.originX;
  const y = marker.y + options.originY;
  if (marker.image) {
    // `list-style-image`'s, at its own size
    const { url, width, height, gradient } = marker.image;
    if (gradient) {
      // a gradient across the square it is given (CSS Lists 3, 3.1)
      if (!(width > 0 && height > 0)) return;
      const fill = gradientFill(ctx, gradient, x, y, width, height, color);
      if (fill) fillGradient(ctx, fill, { x, y, w: width, h: height });
      return;
    }
    const loaded = options.backgroundImageFor?.(url, painting);
    if (!loaded || !(width > 0 && height > 0)) return;
    if (loaded.image instanceof SvgDrawing) {
      drawSvg(ctx, loaded.image, x, y, width, height, scheme, options);
    } else if (ctx.drawImage) {
      drawImageSized(ctx, loaded.image, x, y, width, height);
    }
    return;
  }
  // a combined one is drawn upright after the frame (`paintUpright`)
  if (marker.layout && !allUpright(marker.layout)) {
    marker.layout.draw(ctx, x, y);
    for (const mark of marker.marks ?? []) {
      mark.layout.draw(ctx, x + mark.x, y + mark.y);
    }
  }
}

/** The custom highlights over a replaced element (CSS Pseudo 4, 3.4,
 *  3.6.4): each one's colour over its content box, in priority order, on
 *  the pixel grid as its image is. */
function paintReplacedHighlights(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  colours: readonly string[],
): void {
  const left = box.contentX + options.originX;
  const top = box.contentY + options.originY;
  const x = Math.round(left);
  const y = Math.round(top);
  const w = Math.round(left + box.contentWidth) - x;
  const h = Math.round(top + box.contentHeight) - y;
  if (w <= 0 || h <= 0) return;
  for (const colour of colours) {
    ctx.fillStyle = colour;
    ctx.fillRect(x, y, w, h);
  }
}

/**
 * A `<meter>` or a `<progress>` the page styled, as Chrome draws one that
 * has no native look: its bar across its content box, and its value over
 * the bar from the line's start, as far as it is full. A progress bar's are
 * grey and green, and a meter's Blink's gradients, by its region. A page's
 * rules for the parts, `::-webkit-progress-value` and its kin, are not read.
 */
function paintGauge(ctx: PaintContext, box: Box, options: PaintOptions): void {
  const gauge = gaugeOf(box.el!);
  const left = box.contentX + options.originX;
  const top = box.contentY + options.originY;
  const w = box.contentWidth;
  const h = box.contentHeight;
  if (w <= 0 || h <= 0) return;
  const meter = gauge.region !== undefined;
  // along its inline axis, from its start: down the box where its own
  // writing mode is vertical and no frame's turn takes it there already
  // (`gaugeFlow`), and from the far end in `rtl` and up `sideways-lr`
  const style = box.style;
  const flow =
    framed.any && quarterTurnsOf(box) % 2
      ? style.direction === 'rtl'
        ? 'row-reverse'
        : 'row'
      : gaugeFlow(style.writingMode, style.direction);
  const down = flow === 'column' || flow === 'column-reverse';
  const length = down ? h : w;
  const fill = (from: number, span: number, stops: readonly string[]) => {
    if (span <= 0) return;
    if (stops.length > 1 && ctx.createLinearGradient) {
      // the gradient runs across the bar, top to bottom on a level one
      const g = down
        ? ctx.createLinearGradient(left, 0, left + w, 0)
        : ctx.createLinearGradient(0, top, 0, top + h);
      METER_STOPS.forEach((at, i) => g.addColorStop(at, stops[i]));
      ctx.fillStyle = g as unknown as string;
    } else ctx.fillStyle = stops[0];
    if (down) ctx.fillRect(left, from, w, span);
    else ctx.fillRect(from, top, span, h);
  };
  fill(down ? top : left, length, meter ? METER_BAR : ['#808080']);
  if (gauge.share === null) return;
  const value = length * gauge.share;
  const start = down ? top : left;
  const from = flow.endsWith('reverse') ? start + length - value : start;
  fill(from, value, meter ? METER_VALUES[gauge.region!] : ['#008000']);
}

/**
 * An `<input type=color>`'s well, as Blink's `::-webkit-color-swatch` draws
 * it: its value in a swatch with a grey edge, inside the content box less
 * 4px above and below and 2px beside. What a page's rules for the swatch
 * say is not read.
 */
function paintColorWell(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
): void {
  const unit = box.style.effectiveZoom * (options.scale ?? 1);
  const x = Math.round(box.contentX + options.originX + 2 * unit);
  const y = Math.round(box.contentY + options.originY + 4 * unit);
  const w = Math.round(box.contentWidth - 4 * unit);
  const h = Math.round(box.contentHeight - 8 * unit);
  if (w <= 0 || h <= 0) return;
  const edge = Math.max(1, Math.round(unit));
  ctx.fillStyle = '#777777';
  ctx.fillRect(x, y, w, h);
  // a value with an alpha or in Display P3 is a `color()`, which a context
  // is handed as the sRGB it comes to
  const value = controlValue(box.el!);
  const rgba = value.startsWith('#') ? null : rgbaOf(value);
  ctx.fillStyle = rgba
    ? `rgba(${rgba
        .slice(0, 3)
        .map((v) => Math.round(v * 255))
        .join(', ')}, ${rgba[3]})`
    : value;
  ctx.fillRect(x + edge, y + edge, w - 2 * edge, h - 2 * edge);
}

/** Where Blink's meter gradients change colour, top to bottom. */
const METER_STOPS = [0, 0.2, 0.45, 0.55];
const METER_BAR = ['#dddddd', '#eeeeee', '#cccccc', '#cccccc'];
const METER_VALUES = {
  optimum: ['#aadd77', '#cceeaa', '#77aa33', '#77aa33'],
  suboptimum: ['#ffee77', '#ffffcc', '#ddbb33', '#ddbb33'],
  'even-less-good': ['#ff7777', '#ffcccc', '#dd4444', '#dd4444'],
};

/** Whether a replaced box shows what its picture draws past its content
 *  box: `overflow: visible` both ways, over the sheet's `overflow: clip`
 *  for the replaced elements, as Blink's and WebKit's sheets have it, and
 *  no paint containment, which cuts it at the overflow clip edge as it
 *  cuts what any box holds (CSS Containment 2, 3.4). */
function showsReplacedOverflow(box: Box): boolean {
  return (
    box.style.overflowX === 'visible' &&
    box.style.overflowY === 'visible' &&
    !contained(box, CONTAIN_PAINT)
  );
}

/** Where a picture that shows its overflow draws past its box
 *  (`showsReplacedOverflow`), in the document's coordinates; null where it
 *  draws within it, or is cut to it. */
function replacedOverflow(
  box: Box,
): { x: number; y: number; w: number; h: number } | null {
  if (box.replaced !== 'image' && box.replaced !== 'frame') return null;
  if (!box.intrinsic) return null;
  if (!showsReplacedOverflow(box)) return null;
  const x = box.contentX;
  const y = box.contentY;
  const w = box.contentWidth;
  const h = box.contentHeight;
  if (w <= 0 || h <= 0) return null;
  const at = fitted(box, x, y, w, h);
  return at.x < x || at.y < y || at.x + at.w > x + w || at.y + at.h > y + h
    ? at
    : null;
}

function paintImage(ctx: PaintContext, box: Box, options: PaintOptions): void {
  if (TRANSITION_IMAGES.has(box)) {
    const draw = options.transitionImage?.(box);
    if (draw) paintTransitionImage(ctx, box, options, draw);
    return;
  }
  const image = options.imageFor(box);
  const left = box.contentX + options.originX;
  const top = box.contentY + options.originY;
  const x = Math.round(left);
  const y = Math.round(top);
  const w = Math.round(left + box.contentWidth) - x;
  const h = Math.round(top + box.contentHeight) - y;
  if (w <= 0 || h <= 0) return;
  // a gradient its `content` replaces it with, across its content box, an
  // image of no size of its own (CSS Content 3, 1)
  const gradient = CONTENT_GRADIENTS.get(box);
  if (gradient) {
    const fill = gradientFill(
      ctx,
      gradient.gradient,
      x,
      y,
      w,
      h,
      box.style.color,
    );
    if (fill) fillGradient(ctx, fill, { x, y, w, h });
    return;
  }
  // upright, level with the page, where a frame of a writing mode turns
  // the box: what it shows is drawn in the axes the turn takes it to
  const level =
    image instanceof SvgDrawing || (image && ctx.drawImage)
      ? levelOf(box)
      : null;
  if (level && ctx.transform && ctx.save && ctx.restore) {
    const s = level.span({ x, y, w, h });
    const drawn = levelOptions(options, level);
    ctx.save();
    ctx.transform(...level.matrix, 0, 0);
    const at = fitted(box, s.x, s.y, s.w, s.h);
    at.x = Math.round(at.x);
    at.y = Math.round(at.y);
    const past =
      !showsReplacedOverflow(box) &&
      (at.x < s.x ||
        at.y < s.y ||
        at.x + at.w > s.x + s.w ||
        at.y + at.h > s.y + s.h);
    if (past && ctx.beginPath && ctx.rect && ctx.clip) {
      ctx.beginPath();
      ctx.rect(s.x, s.y, s.w, s.h);
      ctx.clip();
    }
    if (image instanceof SvgDrawing) {
      drawSvg(ctx, image, at.x, at.y, at.w, at.h, box.style.colorScheme, drawn);
    } else {
      drawRaster(
        ctx,
        image!,
        at.x,
        at.y,
        at.w,
        at.h,
        drawn,
        s,
        true,
        NEAREST.has(box.style.imageRendering),
      );
    }
    ctx.restore();
    return;
  }
  if (image instanceof SvgDrawing || (image && ctx.drawImage)) {
    // on the pixel grid, as a background's tile is: a fraction of a pixel
    // is a blur, or a row of the image the next pixel's
    const at = fitted(box, x, y, w, h);
    at.x = Math.round(at.x);
    at.y = Math.round(at.y);
    // trimmed to the curve of its content edge (CSS Backgrounds 3, 5.3):
    // an avatar is a round photograph. A rounded clip is a mask the size
    // of the window on X11, so only a box that has corners pays for one;
    // an image `object-fit` puts past its box is cut by a rectangle
    // and by nothing where the page shows what overflows it: the sheet's
    // `overflow: clip` at the content box is all that cuts it (CSS
    // Overflow 4, 3.1; css-overflow/overflow-img.html)
    const shows = showsReplacedOverflow(box);
    const corners = shows ? null : contentCorners(box);
    const past =
      !shows &&
      (at.x < x || at.y < y || at.x + at.w > x + w || at.y + at.h > y + h);
    const clipped =
      (!!corners || past) && pushClip(ctx, { x, y, w, h }, corners);
    // and inside a border drawn as a shape, which cuts what the box holds
    // at its inner edge, its picture among it (`clipEdge`)
    const shaped =
      !shows &&
      !!box.style.borderShape &&
      pushEdgeClip(ctx, clipEdge(box, options));
    if (image instanceof SvgDrawing) {
      drawSvg(
        ctx,
        image,
        at.x,
        at.y,
        at.w,
        at.h,
        box.style.colorScheme,
        options,
        at.w === w &&
          at.h === h &&
          (w !== box.contentWidth || h !== box.contentHeight)
          ? [box.contentWidth, box.contentHeight]
          : null,
      );
    } else {
      // what of a large one is drawn: its box within the damage
      const damage = options.damage;
      const within = damage
        ? {
            x: Math.max(x, damage.x),
            y: Math.max(y, damage.y),
            w: Math.min(x + w, damage.x + damage.width) - Math.max(x, damage.x),
            h:
              Math.min(y + h, damage.y + damage.height) - Math.max(y, damage.y),
          }
        : { x, y, w, h };
      drawRaster(
        ctx,
        image,
        at.x,
        at.y,
        at.w,
        at.h,
        options,
        within,
        false,
        NEAREST.has(box.style.imageRendering),
      );
    }
    if (shaped) ctx.restore();
    if (clipped) ctx.restore();
    return;
  }
  // No image yet, or no image at all: a faint frame where it will be, so a
  // document with blocked resources still reads as a document with pictures
  // in it rather than as one with holes — but for a video a player shows,
  // which is no hole.
  if (box.el && options.mounted?.has(box.el)) return;
  if (!box.style.backgroundColor) {
    ctx.fillStyle = box.style.color;
    const t = 1;
    ctx.fillRect(x, y, w, t);
    ctx.fillRect(x, y + h - t, w, t);
    ctx.fillRect(x, y, t, h);
    ctx.fillRect(x + w - t, y, t, h);
  }
}

/** A frame's document drawn in its box (`PaintOptions.framePicture`), cut
 *  to its content box, which is its viewport. */
function paintFramePicture(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  draw: (ctx: PaintContext, x: number, y: number) => void,
): void {
  const x = Math.round(box.contentX + options.originX);
  const y = Math.round(box.contentY + options.originY);
  const w = Math.round(box.contentX + options.originX + box.contentWidth) - x;
  const h = Math.round(box.contentY + options.originY + box.contentHeight) - y;
  if (w <= 0 || h <= 0 || !ctx.save || !ctx.rect || !ctx.clip) return;
  ctx.save();
  try {
    ctx.beginPath?.();
    ctx.rect(x, y, w, h);
    ctx.clip();
    draw(ctx, x, y);
  } finally {
    ctx.restore!();
  }
}

/** How far a view transition's image may be from its picture's size and
 *  still be drawn at that size (`paintTransitionImage`). */
const SNAP_SCALED = 0.01;

/**
 * A view transition's old or new image (`TRANSITION_IMAGES`), a replaced
 * element whose content is its element's picture (CSS View Transitions 1,
 * 3.2.4): fitted and placed in its content box by `object-fit`,
 * `object-position` and `object-view-box` as an image is, the captured
 * border box standing for the image's natural size and what its element
 * drew past that going with it, and cut where the pseudo-element's own
 * `overflow` cuts it, rounded as its corners are. Its overflow is
 * `visible` by default, so `object-fit: none` on a box smaller than its
 * element shows all of the element, as an `<img>`, which a browser cuts
 * to its content box, does not.
 */
function paintTransitionImage(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  draw: TransitionDraw,
): void {
  const at = fitted(
    box,
    box.contentX + options.originX,
    box.contentY + options.originY,
    box.contentWidth,
    box.contentHeight,
  );
  // scaled, it is drawn over whole pixels, its edges each rounded, as a
  // browser snaps a replaced element's content rect: drawn where it fell,
  // `object-view-box`'s 142.86 by 125 came out a row and a column short of
  // a box of the same size laid out at the same place. Not scaled is
  // within a hundredth of a pixel: the group is sized from its element in
  // CSS pixels written to a ten-thousandth (`cssPx`), and a table 69.03125
  // wide had an image 69.0313 wide, which snapping would have scaled
  const own = box.intrinsic;
  if (
    own &&
    (Math.abs(at.w - own.width) > SNAP_SCALED ||
      Math.abs(at.h - own.height) > SNAP_SCALED)
  ) {
    const x = Math.round(at.x);
    const y = Math.round(at.y);
    at.w = Math.round(at.x + at.w) - x;
    at.h = Math.round(at.y + at.h) - y;
    at.x = x;
    at.y = y;
  }
  const style = box.style;
  const clips = !showsReplacedOverflow(box) && !!ctx.save;
  // the whole edge, its corners and all: what the picture draws past the
  // box is in no bounds of the box's, which `squaredFor` reads
  const pushed = clips && pushEdgeClip(ctx, clipEdge(box, options));
  try {
    draw(
      ctx,
      at.x,
      at.y,
      at.w,
      at.h,
      options.damage,
      style.mixBlendMode === 'plus-lighter' &&
        typeof ctx.globalCompositeOperation === 'string',
    );
  } finally {
    if (pushed) ctx.restore!();
  }
}

/**
 * Where an image is drawn in its content box (CSS Images 3, 5.5):
 * stretched to it, the `fill` everything is by default, or at its own
 * ratio — within it (`contain`), over the whole of it (`cover`, which
 * Tailwind's `object-cover` avatars and card images are), at its own size
 * (`none`), or the smaller of those two (`scale-down`) — and placed by
 * `object-position`, the middle unless it says otherwise.
 *
 * Under an `object-view-box` (CSS Images 5, 6.6) it is the view box that
 * is fitted and placed so, its size the natural size, and the answer is
 * where the whole of the image lands around it: what is outside the view
 * box is cut by the content box and by nothing else, as browsers draw it.
 */
function fitted(
  box: Box,
  x: number,
  y: number,
  w: number,
  h: number,
): { x: number; y: number; w: number; h: number } {
  const view = box.style.objectViewBox ? viewBoxOf(box) : null;
  if (view) {
    const natural = box.intrinsic!;
    const at = fittedTo(
      box,
      { width: view.width, height: view.height, missing: 0, ratio: 0 },
      x,
      y,
      w,
      h,
    );
    const sx = at.w / view.width;
    const sy = at.h / view.height;
    return {
      x: at.x - view.x * sx,
      y: at.y - view.y * sy,
      w: natural.width * sx,
      h: natural.height * sy,
    };
  }
  return fittedTo(box, box.intrinsic, x, y, w, h);
}

/** `fitted` for content of the natural size `own`. */
function fittedTo(
  box: Box,
  own: Box['intrinsic'],
  x: number,
  y: number,
  w: number,
  h: number,
): { x: number; y: number; w: number; h: number } {
  const fit = box.style.objectFit;
  if (!own) return { x, y, w, h };
  // what of its size it has of its own: an SVG may have a ratio from its
  // `viewBox` and neither side, or one side
  const hasWidth = !(own.missing & 1) && own.width > 0;
  const hasHeight = !(own.missing & 2) && own.height > 0;
  const ratio =
    own.ratio > 0
      ? own.ratio
      : hasWidth && hasHeight
        ? own.width / own.height
        : 0;
  // at its ratio within the box, and over the whole of it; the box where
  // it has none
  const within: [number, number] = !ratio
    ? [w, h]
    : w / h > ratio
      ? [h * ratio, h]
      : [w, w / ratio];
  const over: [number, number] = !ratio
    ? [w, h]
    : w / h > ratio
      ? [w, w / ratio]
      : [h * ratio, h];
  // its own size: a side it lacks from the other through its ratio, and
  // with neither side, within the box (CSS Images 3, 5.2)
  const natural = (): [number, number] =>
    hasWidth && hasHeight
      ? [own.width, own.height]
      : hasWidth
        ? [own.width, ratio ? own.width / ratio : h]
        : hasHeight
          ? [ratio ? own.height * ratio : w, own.height]
          : within;
  let dw = w;
  let dh = h;
  if (fit === 'contain') [dw, dh] = within;
  else if (fit === 'cover') [dw, dh] = over;
  else if (fit === 'none') [dw, dh] = natural();
  else if (fit === 'scale-down') {
    const n = natural();
    [dw, dh] = n[0] * n[1] <= within[0] * within[1] ? n : within;
  }
  // `fill` is the box's size; placed, it has no room to move in by a
  // percentage, but it does by a length — `right 2px` puts it two pixels
  // in from the right, and cut there
  return {
    x: x + resolve(box.style.objectPositionX, w - dw),
    y: y + resolve(box.style.objectPositionY, h - dh),
    w: dw,
    h: dh,
  };
}

/** An inline `<svg>`, drawn in its content box. Its `currentColor` is the
 *  box's `color`, as an icon's is the text's around it, and what it is
 *  painted with the box's `fill` and `stroke`, where the document's style
 *  sheets set them: an icon set's `.icon { fill: currentColor }`. What
 *  they give a shape inside it is asked for here (`BoxTree.shapeStyler`). */
/**
 * Whether an inline drawing draws anything: what it fills, drawn on a
 * context that records fills and draws nothing (`recordFills`), whatever
 * the fill's colour — Paint Timing's contentful drawing, which a `<use>`
 * of `display: none` is not.
 */
export function svgDraws(box: Box, options: PaintOptions): boolean {
  const drawn = {
    ...options,
    drawingKept: undefined,
    matrix: undefined,
    recording: true,
  };
  return (
    recordFills((ctx) => paintSvg(ctx as PaintContext, box, drawn), -1).length >
    0
  );
}

/** A drawing's shape styles with what the page's selection gives the text
 *  elements it holds all of laid over them (`svgSelection`), and in the key
 *  a raster of the drawing is kept by. */
function withSelected(
  shapes: ShapeStyles | null,
  picked: Map<Element, ShapeStyle> | null,
): ShapeStyles | null {
  if (!picked?.size) return shapes;
  const of = new Map(shapes?.of ?? []);
  const said: string[] = [];
  for (const [el, style] of picked) {
    of.set(el, { ...of.get(el), ...style });
    said.push(JSON.stringify(style));
  }
  return {
    of,
    used: shapes?.used ?? null,
    key: `${shapes?.key ?? ''}|selected:${picked.size}:${said.join()}`,
  };
}

function paintSvg(ctx: PaintContext, box: Box, options: PaintOptions): void {
  if (!box.el) return;
  const x = Math.round(box.contentX + options.originX);
  const y = Math.round(box.contentY + options.originY);
  const w = Math.round(box.contentX + options.originX + box.contentWidth) - x;
  const h = Math.round(box.contentY + options.originY + box.contentHeight) - y;
  const style = box.style;
  const paint = (value: string | null): string | null =>
    value === null || value === 'currentColor' || value === 'none'
      ? value
      : inkColor(value, style.color);
  // a user unit is a CSS pixel, zoomed as the box's lengths are
  const scale = (options.scale ?? 1) * style.effectiveZoom;
  let drawing = inlineDrawing(box.el);
  const shapes = withSelected(
    options.shapeStyler?.(box) ?? null,
    box.el ? (options.svgSelection?.(box.el) ?? null) : null,
  );
  // the documents its `<use>`s, and its elements' `url()`s, its rules' among
  // them, name an element of, an icon sprite's, asked for where they are
  // not in, whose arrival paints the box again; one that is in for the
  // first time makes the drawings new, which may draw it now
  if (externalSprites(drawing, box, options, shapeDocuments(shapes))) {
    drawing = inlineDrawing(box.el);
  }
  // and the images its rules mask its elements by
  for (const url of shapeMaskImages(shapes)) {
    if (
      !options.backgroundImageFor?.(url, box) &&
      !options.imageFailed?.(url)
    ) {
      options.askImage?.(url, box);
    }
  }
  const fill = paint(style.fill);
  const stroke = paint(style.stroke);
  const size = style.fontSize / scale;
  const inherited =
    svgInherited(style) +
    (style.visibility === 'visible' ? '' : 'visibility:hidden;');
  const units = options.drawingUnits?.() ?? null;
  // cut past its box by `overflow-clip-margin`, which the drawing cannot
  // do: drawn uncut, under a clip of that edge (`drawingClip`)
  const clip = drawingClip(box, options);
  const cut = clip ? NO_CUT : drawingCut(box);
  const set = (on: PaintContext, left: number, top: number): void =>
    drawing.draw(
      on,
      left,
      top,
      w,
      h,
      scale,
      style.color,
      fill,
      stroke,
      shapes,
      surfaceMaker(options),
      // its text is set in the box's font where it names none, as a
      // browser sets it: a size is a CSS pixel, which is a user unit
      {
        family: quotedFamilies(style.fontFamily),
        size,
        weight: style.fontWeight,
        style: style.fontStyle,
      },
      inherited,
      options.foreign && drawing.foreignObjects().length
        ? foreignPainter(options.foreign, options)
        : null,
      units,
      cut,
      style.colorScheme,
      drawing.filteredWith(shapes) ? drawingFilterPainter(box, options) : null,
      shapesMaskImage(shapes) ? maskImagePainter(box, options) : null,
      drawingImagePainter(box, options),
    );
  // from a raster where the context draws in whole pixels of its own, as an
  // SVG image is (`drawSvg`), and it is cut to the raster: a page's icons
  // were parsed and set from their paths at every paint that reached them,
  // and sixty of them were a seventh of each frame of a window's edge
  const key =
    !options.matrix &&
    options.drawingKept &&
    ctx.drawImage &&
    cut === CUT_BOTH &&
    !drawing.filteredWith(shapes) &&
    // an image a mask layer is drawn from arrives after the paint that
    // asked for it, and a raster kept would show it as it was not
    !shapesMaskImage(shapes)
      ? drawing.keptAs(
          w,
          h,
          scale,
          style.color,
          fill,
          stroke,
          shapes,
          size,
          inherited,
          units,
          style.colorScheme,
        )
      : null;
  const kept =
    key !== null
      ? options.drawingKept!(key, w, h, (sctx) =>
          set(sctx as PaintContext, 0, 0),
        )
      : null;
  if (kept) ctx.drawImage!(kept, x, y);
  else if (clip && ctx.save && ctx.restore && ctx.beginPath && ctx.rect) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(clip.x, clip.y, clip.width, clip.height);
    ctx.clip!();
    set(ctx, x, y);
    ctx.restore();
  } else set(ctx, x, y);
}

const NO_CUT: DrawingCut = { x: false, y: false };

/**
 * Ask for the documents a drawing's `<use>`s name an element of by a URL of
 * their own (`externalHref`), as images, and note each that is in for the
 * drawing's document (`noteExternalDocument`): true where one is news. An
 * icon sprite, `<use href="/icons.svg#arrow">`, drew nothing at all, and a
 * page of a hundred icons drawn from one was a page of empty boxes.
 */
function externalSprites(
  drawing: SvgDrawing,
  box: Box,
  options: PaintOptions,
  /** Those what the rules give its elements name (`shapeDocuments`). */
  ruled: readonly string[] = [],
): boolean {
  if (!box.el || !(drawing.externalDocuments().length || ruled.length)) {
    return false;
  }
  let news = false;
  const asked = new Set<string>();
  const next = (): string | undefined =>
    [...drawing.externalDocuments(), ...ruled].find((url) => !asked.has(url));
  // one that is in may name others (`externalDocuments`)
  for (let url = next(); url !== undefined; url = next()) {
    asked.add(url);
    const loaded = options.backgroundImageFor?.(url, box);
    if (loaded?.image instanceof SvgDrawing) {
      const readable = options.imageReadable?.(url) ?? false;
      if (noteExternalDocument(box.el, url, loaded.image, readable)) {
        news = true;
      }
    } else if (!loaded && !options.imageFailed?.(url)) {
      // a document an element is named in, whatever type its markup has
      options.askImage?.(url, box, true);
    }
  }
  return news;
}

/**
 * What draws the image layers of a drawing's elements' CSS masks
 * (`MaskImagePainter`): each tile of the image, in the element's user
 * space, cut to where the layer may paint. An image not in yet is asked for
 * (`askImage`), and its layer is transparent until it lands, which paints
 * the drawing's box again.
 */
function maskImagePainter(box: Box, options: PaintOptions): MaskImagePainter {
  const painter: MaskImagePainter = (layer, on) => {
    const ctx = on as unknown as PaintContext;
    const loaded = options.backgroundImageFor?.(layer.image, box);
    if (!loaded) {
      options.askImage?.(layer.image, box);
      return;
    }
    const tiles = maskImageTiles(layer, loaded);
    if (!tiles) return;
    ctx.save();
    if (layer.clip && ctx.beginPath && ctx.rect && ctx.clip) {
      const [cx, cy, cw, ch] = layer.clip;
      ctx.beginPath();
      ctx.rect(cx, cy, cw, ch);
      ctx.clip();
    }
    for (const [x, y, w, h] of tiles) {
      if (loaded.image instanceof SvgDrawing) {
        loaded.image.drawImage(
          ctx,
          x,
          y,
          w,
          h,
          1,
          box.style.colorScheme,
          surfaceMaker(options),
        );
      } else if (ctx.drawImage) {
        drawImageSized(ctx, loaded.image, x, y, w, h);
      }
    }
    ctx.restore();
  };
  const failed = options.imageFailed;
  if (failed) painter.failed = (url) => failed(url);
  return painter;
}

/**
 * What draws a drawing's `<image>`s (`PicturePainter`): the image its `href`
 * names, as the store has it, fitted into the object the copy stood for it
 * as its `preserveAspectRatio` says (SVG 2, 12.3.2), an `auto` length its
 * image's own (12.3.1). An image not in yet draws nothing, and is asked for,
 * which paints the drawing again as it lands.
 */
function drawingImagePainter(box: Box, options: PaintOptions): PicturePainter {
  return (picture, on, object) => {
    const ctx = on as unknown as PaintContext;
    const url = imageUrlOf(picture.element);
    if (!url) return;
    const loaded = options.backgroundImageFor?.(url, box);
    if (!loaded) {
      options.askImage?.(url, box);
      return;
    }
    const placed = svgImagePlace(picture, object, loaded);
    if (!placed) return;
    const [dx, dy, dw, dh, clip] = placed;
    ctx.save();
    if (clip && ctx.beginPath && ctx.rect && ctx.clip) {
      ctx.beginPath();
      ctx.rect(object.x, object.y, placed[5], placed[6]);
      ctx.clip();
    }
    if (loaded.image instanceof SvgDrawing) {
      loaded.image.drawImage(
        ctx,
        dx,
        dy,
        dw,
        dh,
        1,
        box.style.colorScheme,
        surfaceMaker(options),
        'none',
      );
    } else if (ctx.drawImage) {
      const at = enlargedAt(ctx, loaded.image, dx, dy, dw, dh);
      if (at) ctx.setTransform!(1, 0, 0, 1, 0, 0);
      drawImageSized(ctx, loaded.image, ...(at ?? [dx, dy, dw, dh]));
    }
    ctx.restore();
  };
}

/**
 * Where on the context's own pixels an image drawn larger than it is goes,
 * under a transform that only moves and scales it: null for any other draw.
 * ntk blends the edge of an image it draws through a transform with nothing,
 * half of one of the image's pixels in, which is most of an icon a few pixels
 * wide drawn at two hundred (WPT's transform-box/fill-box-mutation-002, one
 * pixel), and draws one with none to its edge, as a browser does. On whole
 * pixels, as the document's own images are.
 */
function enlargedAt(
  ctx: PaintContext,
  image: unknown,
  x: number,
  y: number,
  width: number,
  height: number,
): [number, number, number, number] | null {
  const m = ctx.getTransform?.();
  if (!m || !ctx.setTransform || m.b || m.c || !(m.a > 0 && m.d > 0)) {
    return null;
  }
  const own = image as { width?: number; height?: number };
  if (
    !(width * m.a > (own.width ?? Infinity)) &&
    !(height * m.d > (own.height ?? Infinity))
  ) {
    return null;
  }
  const left = Math.round(m.a * x + m.e);
  const top = Math.round(m.d * y + m.f);
  return [
    left,
    top,
    Math.max(1, Math.round(m.a * (x + width) + m.e) - left),
    Math.max(1, Math.round(m.d * (y + height) + m.f) - top),
  ];
}

/**
 * What draws an SVG image's filtered elements where it is made a raster of
 * for a page's canvas (`HtmlViewNode._svgRasterFor`), as a paint draws them
 * (`drawingFilterPainter`), over a store and surfaces of its own: the first
 * draw reads each element back, and one after the reads land draws them
 * filtered.
 */
export function rasterFilterPainter(
  store: FilterStore,
  surface: (width: number, height: number) => Offscreen | null,
  /** An element's bounding box, a filter's region is of (`svgBox`). */
  svgBox: PaintOptions['svgBox'],
): FilterPainter {
  const owner = { style: { color: '#000000' } } as unknown as Box;
  return drawingFilterPainter(
    owner,
    { filters: store, surface, svgBox, scale: 1 } as unknown as PaintOptions,
    true,
  );
}

/**
 * What draws an inline drawing's filtered elements (`DrawingFilter`): the
 * element alone, unfiltered, on a surface the filter region's size in the
 * device pixels its user space is drawn at, read back (`FilterStore`), the
 * `<filter>` run over what was read, and the result drawn where the region
 * is. Until a read arrives the element draws nothing; its arrival paints the
 * drawing's box again. Nothing where no surface is to be had, or no read: the
 * headless mock.
 */
function drawingFilterPainter(
  box: Box,
  options: PaintOptions,
  /** An SVG image's: its ids are its own document's, and its `color` its
   *  own, black where it says none. */
  ownDocument = false,
): FilterPainter {
  return (job, on, source, image) => {
    const ctx = on as unknown as PaintContext & {
      getTransform?(): {
        a: number;
        b: number;
        c: number;
        d: number;
        e: number;
        f: number;
      };
      setTransform?(
        a: number,
        b: number,
        c: number,
        d: number,
        e: number,
        f: number,
      ): void;
    };
    const store = options.filters;
    // what an element fills is all a recorder is asked for: a read asked
    // for here is of an element without the HTML it holds, which this paint
    // has none of, and was kept for the next paint to draw
    if (options.recording) {
      source(on);
      return;
    }
    const t = ctx.getTransform?.();
    if (!job.list.length) {
      if (t && ctx.setTransform) drawnAlone(ctx, job, t, options, source);
      else source(on);
      return;
    }
    if (!store || !options.surface || !ctx.drawImage || !t || !ctx.setTransform)
      return;
    const matrix: Matrix = [t.a, t.b, t.c, t.d, t.e, t.f];
    const scale = Math.sqrt(Math.abs(t.a * t.d - t.b * t.c)) || 1;
    const ids = ownDocument ? treeIds(job.element) : documentIds(box);
    const bbox = drawingBox(job, options);
    const color = drawingColor(
      job.element,
      ownDocument ? '#000000' : box.style.color,
    );
    // the list's lengths are user units: in device pixels here
    const list = job.list.map((f) => scaledFunction(f, scale));
    // the surface: the element's box a tenth wider each way, as far as its
    // functions reach past it, and each `<filter>`'s region
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    const take = (r: {
      x: number;
      y: number;
      width: number;
      height: number;
    }) => {
      x0 = Math.min(x0, r.x);
      y0 = Math.min(y0, r.y);
      x1 = Math.max(x1, r.x + r.width);
      y1 = Math.max(y1, r.y + r.height);
    };
    const graphs = new Map<string, CompiledFilter>();
    for (const f of job.list) {
      if (f.fn !== 'url') continue;
      const el = job.filters.get(f.url);
      if (!el) continue;
      const compiled = compileFilter(
        el,
        { matrix, bbox, viewport: job.viewport, color },
        (id) => ids?.get(id) ?? null,
      );
      if (compiled === 'none') return;
      if (!compiled) {
        source(on);
        return;
      }
      graphs.set(f.url, compiled);
      take(compiled.region);
    }
    // one `url()` and nothing else, which a context runs on the GPU and
    // draws (`drawFilterGraph`): the element painted on a surface the
    // region's size, kept with what the graph made of it, and nothing read
    if (
      job.list.length === 1 &&
      graphs.size === 1 &&
      !job.blend &&
      !job.luminance &&
      !job.imageIds.length &&
      drawGraphed(
        ctx,
        box,
        job,
        graphs.values().next().value!,
        store,
        options,
        t,
        source,
      )
    ) {
      return;
    }
    if (job.list.some((f) => f.fn !== 'url')) {
      const b = bbox ?? {
        x: 0,
        y: 0,
        width: job.viewport[0],
        height: job.viewport[1],
      };
      const box10 = {
        x: b.x - b.width * 0.1,
        y: b.y - b.height * 0.1,
        width: b.width * 1.2,
        height: b.height * 1.2,
      };
      const r = mapRect(matrix, box10.x, box10.y, box10.width, box10.height);
      const out = filterOutsets(list);
      take({
        x: r.x - (out?.left ?? 0),
        y: r.y - (out?.top ?? 0),
        width: r.width + (out?.left ?? 0) + (out?.right ?? 0),
        height: r.height + (out?.top ?? 0) + (out?.bottom ?? 0),
      });
    }
    if (!(x1 > x0 && y1 > y0)) return;
    const r = {
      x: Math.floor(x0),
      y: Math.floor(y0),
      width: Math.ceil(x1) - Math.floor(x0),
      height: Math.ceil(y1) - Math.floor(y0),
    };
    // what each `feImage` names is drawn below the source, a region's
    // height apart, and read with it
    const stacked = job.imageIds;
    const tall = r.height * (1 + stacked.length);
    if (
      r.width > RASTER_SIDE ||
      tall > RASTER_SIDE ||
      r.width * tall > RASTER_LIMIT
    ) {
      return;
    }
    const colour = colourFilter(list);
    if (!colour) {
      source(on);
      return;
    }
    let steps: FilterStep[] = colour.steps
      ? resolvedSteps(colour.steps, color).slice()
      : [
          {
            kind: 'colour',
            matrices: colour.matrices,
            blur: colour.blur,
            css: colour.css,
          },
        ];
    steps = steps.map((step) => {
      if (step.kind !== 'svg') return step;
      const compiled = graphs.get(step.url)!;
      return {
        kind: 'graph',
        filter: { ...shiftedFilter(compiled, -r.x, -r.y), stacked },
        key: step.url,
      };
    });
    const key =
      `drawing ${JSON.stringify(job.list)} ${r.x},${r.y},${r.width},${r.height} ` +
      `${matrix.join(',')} ${treeGeneration()} ${color}`;
    // the element drawn and read, and `run` over it
    const made = (as: string, run: FilterStep[]) => {
      const kept = store.at(
        job.element,
        `drawing filter${as}`,
        box,
        r.width,
        tall,
        key,
      );
      if (!kept.fresh && !kept.reading) {
        const surface = options.surface?.(r.width, tall);
        if (!surface) return null;
        const sctx = surface.getContext('2d') as PaintContext & {
          setTransform?(
            a: number,
            b: number,
            c: number,
            d: number,
            e: number,
            f: number,
          ): void;
        };
        sctx.save?.();
        if (stacked.length) {
          sctx.beginPath?.();
          sctx.rect?.(0, 0, r.width, r.height);
          sctx.clip?.();
        }
        sctx.setTransform?.(t.a, t.b, t.c, t.d, t.e - r.x, t.f - r.y);
        source(sctx);
        sctx.restore?.();
        stacked.forEach((id, i) => {
          sctx.save?.();
          sctx.beginPath?.();
          sctx.setTransform?.(1, 0, 0, 1, 0, 0);
          sctx.rect?.(0, (i + 1) * r.height, r.width, r.height);
          sctx.clip?.();
          const drawing = job.dataImages.get(id);
          if (drawing !== undefined) {
            // an image of a drawing fills its subregion, fitted as the
            // `feImage` says
            const prim = [...graphs.values()]
              .flatMap((g) => g.primitives)
              .find((p) => p.kind === 'feimage' && p.params.href === id);
            const sub = prim?.whole ?? prim?.sub;
            if (drawing && sub && sub.width > 0 && sub.height > 0) {
              drawing.draw(
                sctx as unknown as Parameters<SvgDrawing['draw']>[0],
                sub.x - r.x,
                sub.y - r.y + (i + 1) * r.height,
                sub.width,
                sub.height,
                scale,
                color,
              );
            }
          } else {
            sctx.setTransform?.(
              t.a,
              t.b,
              t.c,
              t.d,
              t.e - r.x,
              t.f - r.y + (i + 1) * r.height,
            );
            image(id, sctx);
          }
          sctx.restore?.();
        });
        if (!store.read(kept, surface, sctx)) return null;
      }
      return kept.raw ? store.filtered(kept, [], key, 0, run) : null;
    };
    const draw = (out: ReturnType<typeof made>, op: string | null): void => {
      if (!out) return;
      ctx.save!();
      ctx.setTransform!(1, 0, 0, 1, 0, 0);
      if (colour.alpha < 1 && typeof ctx.globalAlpha === 'number') {
        ctx.globalAlpha *= colour.alpha;
      }
      if (op) ctx.globalCompositeOperation = op;
      ctx.drawImage!(out, 0, 0, r.width, r.height, r.x, r.y, r.width, r.height);
      ctx.restore!();
    };
    if (!job.luminance) {
      draw(made('', steps), job.blend ? compositeOp(ctx, job.blend) : null);
      return;
    }
    // in a mask, as `SvgView` draws a mark there: what is under it erased by
    // its alpha, and its luminance added
    const light = made(' luminance', [...steps, { kind: 'luminance' }]);
    const cover = made('', steps);
    if (!light || !cover) return;
    draw(cover, 'destination-out');
    draw(light, 'lighter');
  };
}

/**
 * An element of a drawing that blends, unfiltered, or a group that keeps
 * what blends in it to itself (`DrawingFilter`'s `blend` and `isolate`):
 * drawn alone on a surface around its box, in the device pixels its user
 * space is drawn at, and the surface drawn over what is under it with its
 * mode, at the opacity the group around its object has. What blends in a
 * group drawn so is drawn on the group's surface, and meets what the group
 * drew before it and nothing behind the group (CSS Compositing 1, 3.3). A
 * surface is the box a tenth wider each way, as a filter's region is where
 * it says none, and some pixels more for a stroke, which no box holds.
 * Drawn as it is where the context takes no such mode, or no surface is to
 * be had: the headless mock.
 */
function drawnAlone(
  ctx: PaintContext & {
    setTransform?(
      a: number,
      b: number,
      c: number,
      d: number,
      e: number,
      f: number,
    ): void;
  },
  job: DrawingFilter,
  t: { a: number; b: number; c: number; d: number; e: number; f: number },
  options: PaintOptions,
  source: (on: unknown) => void,
): void {
  const op = job.blend ? compositeOp(ctx, job.blend) : null;
  if ((job.blend && !op) || !options.surface || !ctx.drawImage) {
    source(ctx);
    return;
  }
  const b = drawingBox(job, options) ?? {
    x: 0,
    y: 0,
    width: job.viewport[0],
    height: job.viewport[1],
  };
  const m = mapRect(
    [t.a, t.b, t.c, t.d, t.e, t.f],
    b.x - b.width * 0.1,
    b.y - b.height * 0.1,
    b.width * 1.2,
    b.height * 1.2,
  );
  const STROKE_PX = 16;
  let x0 = Math.floor(m.x) - STROKE_PX;
  let y0 = Math.floor(m.y) - STROKE_PX;
  let x1 = Math.ceil(m.x + m.width) + STROKE_PX;
  let y1 = Math.ceil(m.y + m.height) + STROKE_PX;
  const damage = options.damage;
  if (damage) {
    x0 = Math.max(x0, Math.floor(damage.x));
    y0 = Math.max(y0, Math.floor(damage.y));
    x1 = Math.min(x1, Math.ceil(damage.x + damage.width));
    y1 = Math.min(y1, Math.ceil(damage.y + damage.height));
  }
  const w = x1 - x0;
  const h = y1 - y0;
  if (!(w > 0 && h > 0)) return;
  if (w > RASTER_SIDE || h > RASTER_SIDE || w * h > RASTER_LIMIT) {
    source(ctx);
    return;
  }
  const surface = options.surface(w, h);
  if (!surface) {
    source(ctx);
    return;
  }
  try {
    const sctx = surface.getContext('2d') as PaintContext & {
      setTransform?(
        a: number,
        b: number,
        c: number,
        d: number,
        e: number,
        f: number,
      ): void;
    };
    sctx.setTransform?.(t.a, t.b, t.c, t.d, t.e - x0, t.f - y0);
    source(sctx);
    ctx.save!();
    ctx.setTransform!(1, 0, 0, 1, 0, 0);
    if (op) ctx.globalCompositeOperation = op;
    ctx.drawImage(surface, 0, 0, w, h, x0, y0, w, h);
    ctx.restore!();
  } finally {
    surface.destroy?.();
  }
}

/**
 * An element of a drawing filtered by one `<filter>`, run by a context that
 * runs the graph itself (`drawFilterGraph`, `docs/prd-svg-filters-gpu.md`):
 * the element painted unfiltered on a surface the filter region's size, kept
 * while it draws the same (`FilterStore.group`), the graph run over it onto
 * a second, kept while the group and the graph are what they were
 * (`FilterStore.throughGraph`), and that drawn where the region is. No read,
 * so nothing lags and nothing is blank while one is under way. False where
 * the context runs no such graph, or answered that it cannot run this one:
 * the caller reads the element back and runs it itself.
 */
function drawGraphed(
  ctx: PaintContext & {
    setTransform?(
      a: number,
      b: number,
      c: number,
      d: number,
      e: number,
      f: number,
    ): void;
  },
  box: Box,
  job: DrawingFilter,
  compiled: CompiledFilter,
  store: FilterStore,
  options: PaintOptions,
  t: { a: number; b: number; c: number; d: number; e: number; f: number },
  source: (on: unknown) => void,
): boolean {
  const graph = filterGraphOf(compiled);
  if (!graph || !runsGraph(ctx, graph)) return false;
  const r = compiled.region;
  // the graph is in the region's own pixels, so it says the same wherever
  // a scroll has moved the region by whole pixels: kept by it rather than
  // by `compiled.key`, which holds where the region is, a scroll repaints
  // what it exposed from the surfaces it has and runs nothing
  const graphKey = JSON.stringify(graph);
  // and what it paints is what its tree alone (`job.solo`) says, which a
  // page's change elsewhere in the document leaves as it was: a build and
  // a scroll, which make every kept surface stale, repaint nothing of it.
  // A tree with what can arrive late in it — an image, text in a face —
  // draws otherwise with no change to it, and goes by the tree
  const said = soloSaid(job);
  const key =
    `graph ${JSON.stringify(job.list)} ${graphKey} ` +
    `${said ?? `t${treeGeneration()}`} ` +
    `${drawingColor(job.element, box.style.color)}`;
  const kept = store.at(
    job.element,
    'drawing filter graph',
    box,
    r.width,
    r.height,
    key,
  );
  if (
    !kept.fresh &&
    !(said !== null && kept.group && GRAPH_GROUP_FOR.get(kept) === key)
  ) {
    const group = store.group(kept);
    if (!group) return false;
    GRAPH_GROUP_FOR.set(kept, key);
    const sctx = group.ctx as PaintContext & {
      setTransform?(
        a: number,
        b: number,
        c: number,
        d: number,
        e: number,
        f: number,
      ): void;
    };
    sctx.save?.();
    sctx.setTransform?.(t.a, t.b, t.c, t.d, t.e - r.x, t.f - r.y);
    source(sctx);
    sctx.restore?.();
  }
  const out = store.throughGraph(kept, graph, graphKey);
  if (!out) {
    // what is fresh is a group, and no read: one is asked for
    kept.fresh = false;
    return false;
  }
  ctx.save!();
  ctx.setTransform!(1, 0, 0, 1, 0, 0);
  ctx.drawImage!(out, 0, 0, r.width, r.height, r.x, r.y, r.width, r.height);
  ctx.restore!();
  return true;
}

/** Each filtered element's bounding box, by the copy of its drawing it is
 *  drawn from (`drawingBox`). */
const DRAWING_BOXES = new WeakMap<
  DrawingFilter,
  { x: number; y: number; width: number; height: number } | null
>();

/**
 * A filtered element of a drawing's bounding box, what a `<filter>`'s units
 * are of (`PaintOptions.svgBox`): worked out once for the copy of the
 * drawing it is drawn from, which a change to what it draws makes again —
 * at each paint, a page whose scroll repaints a strip at a time walked its
 * geometry for every strip. Where what it draws can change with no change
 * to it (`soloSaid`), text in a face that arrives, it is worked out each
 * time.
 */
function drawingBox(
  job: DrawingFilter,
  options: PaintOptions,
): { x: number; y: number; width: number; height: number } | null {
  if (DRAWING_BOXES.has(job)) return DRAWING_BOXES.get(job)!;
  const box = options.svgBox?.(job.element) ?? null;
  if (soloSaid(job) !== null) DRAWING_BOXES.set(job, box);
  return box;
}

/** What each kept graph's group was painted under (`drawGraphed`). */
const GRAPH_GROUP_FOR = new WeakMap<object, string>();

/** What each tree a filtered element is drawn alone from says, by the
 *  tree, as a number: null where it holds what draws otherwise with no
 *  change to the tree. */
const SOLO_SAID = new WeakMap<object, number | null>();
/** The numbers what trees said are interned as, by what they said. */
const SAID_NUMBERS = new Map<string, number>();
let saidNumbers = 0;

/** Elements that draw what arrives after the tree is made: an image, and
 *  text, whose face may arrive. */
const DRAWS_LATE = new Set(['image', 'text', 'foreignobject', 'feimage']);

/**
 * A number for what a filtered element of a drawing draws, from the tree it
 * is drawn alone from: the element in what it inherits from, and what in
 * the tree's `<defs>` it names, followed as far as it goes — their names,
 * attributes and text. The rest of the drawing, which the `<defs>` hold
 * too, it does not draw, and a page that changes it, or anything else in
 * the document, leaves the number as it was. Worked out once a copy. Null
 * where what it draws can draw otherwise while it says the same
 * (`DRAWS_LATE`).
 */
function soloSaid(job: DrawingFilter): number | null {
  const solo = job.solo;
  if (!solo) return null;
  const had = SOLO_SAID.get(solo);
  if (had !== undefined) return had;
  const byId = new Map<string, Element>();
  const index = (el: Element): void => {
    const id = el.attribs.id;
    if (id && !byId.has(id)) byId.set(id, el);
    for (const child of el.children) {
      if (child.type === 'tag') index(child as Element);
    }
  };
  index(solo);
  const parts: string[] = [];
  const seen = new Set<Element>();
  let late = false;
  const walk = (node: { type: string }): void => {
    if (late) return;
    if (node.type === 'text') {
      parts.push(`"${(node as { data?: string }).data ?? ''}"`);
      return;
    }
    if (node.type !== 'tag') return;
    const el = node as Element;
    if (DRAWS_LATE.has(localNameOf(el).toLowerCase())) {
      late = true;
      return;
    }
    parts.push(`<${el.name}`);
    const named: Element[] = [];
    for (const name in el.attribs) {
      const v = el.attribs[name];
      parts.push(` ${name}=${v}`);
      const ids =
        name === 'href' || name.endsWith(':href')
          ? v.startsWith('#')
            ? [v.slice(1)]
            : []
          : [...v.matchAll(/url\(\s*['"]?#([^)'"\s]+)/g)].map((m) => m[1]);
      for (const id of ids) {
        const at = byId.get(id);
        if (at && !seen.has(at)) {
          seen.add(at);
          named.push(at);
        }
      }
    }
    parts.push('>');
    for (const child of el.children) walk(child);
    // what it names, after it
    for (const at of named) walk(at);
    parts.push('/');
  };
  // the root's attributes, which it inherits from, and the last of the
  // tree's children, which is the element in the groups around it
  parts.push('<svg');
  for (const name in solo.attribs) parts.push(` ${name}=${solo.attribs[name]}`);
  const drawn = solo.children[solo.children.length - 1];
  if (drawn) walk(drawn);
  let n: number | null = null;
  if (!late && drawn?.type === 'tag') {
    const text = parts.join('');
    n = SAID_NUMBERS.get(text) ?? null;
    if (n === null) {
      if (SAID_NUMBERS.size > 1024) SAID_NUMBERS.clear();
      n = ++saidNumbers;
      SAID_NUMBERS.set(text, n);
    }
  }
  SOLO_SAID.set(solo, n);
  return n;
}

/** The `color` an element of a drawing has, which `currentColor` in its
 *  filter is: its own or an ancestor's in the drawing, as an attribute or
 *  in a `style`, else the drawing's box's. */
function drawingColor(el: Element, box: string): string {
  for (let at: Element | null = el; at; at = at.parent as Element | null) {
    if (at.type !== 'tag') break;
    const style = at.attribs.style;
    const m = style ? /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(style) : null;
    const v = (m?.[1] ?? at.attribs.color)?.trim();
    if (v && !/^(inherit|currentcolor)$/i.test(v)) return inkColor(v, box);
    if (tagOf(at) === 'svg') break;
  }
  return box;
}

/** A filter function with its lengths, in user units, at `scale`. */
function scaledFunction(f: FilterFunction, scale: number): FilterFunction {
  if (scale === 1) return f;
  if (f.fn === 'blur') return { ...f, radius: f.radius * scale };
  if (f.fn === 'drop-shadow') {
    return { ...f, x: f.x * scale, y: f.y * scale, blur: f.blur * scale };
  }
  return f;
}

/**
 * Where an inline drawing cut on both axes is cut where that is not its
 * content box: a replaced element's `overflow` clips it, which its
 * `overflow-clip-margin` moves out from the box it names (CSS Overflow 4,
 * 3.2; WPT's overflow-clip-margin-svg). Null where it is cut at its content
 * box, which the drawing does itself, or where it shows its overflow.
 */
function drawingClip(
  box: Box,
  options: { originX: number; originY: number; scale?: number },
): Rect | null {
  const style = box.style;
  if (box.el && isRootElement(box.el)) return null;
  const cut = drawingCut(box);
  if (!cut.x || !cut.y) return null;
  const [it, ir, ib, il] = edgeInsets(box, style.overflowClipBox);
  const margin = style.overflowClipMargin * (options.scale ?? 1);
  const t = it - box.borderTop - box.padTop;
  const r = ir - box.borderRight - box.padRight;
  const b = ib - box.borderBottom - box.padBottom;
  const l = il - box.borderLeft - box.padLeft;
  // how far out of the content box the edge is on each side
  const top = margin - t;
  const right = margin - r;
  const bottom = margin - b;
  const left = margin - l;
  if (!top && !right && !bottom && !left) return null;
  const x = box.contentX + options.originX - left;
  const y = box.contentY + options.originY - top;
  return {
    x: Math.round(x),
    y: Math.round(y),
    width:
      Math.round(box.contentX + options.originX + box.contentWidth + right) -
      Math.round(x),
    height:
      Math.round(box.contentY + options.originY + box.contentHeight + bottom) -
      Math.round(y),
  };
}

/** The axes an inline drawing is cut to its content box on: those its
 *  `overflow` is not `visible` on, `auto` among them, as every engine cuts
 *  one, and both where paint containment cuts it, whatever its `overflow`
 *  (CSS Containment 2, 3.4; WPT's paint-containment-svg). A drawing that is
 *  its document is cut on both, whatever went to the viewport (Chrome's
 *  `LayoutSVGRoot::ShouldApplyViewportClip`): a `<svg width="100">` at the
 *  top shows a hundred pixels of what it draws. */
function drawingCut(box: Box): DrawingCut {
  const { style, el } = box;
  if ((el && isRootElement(el)) || contained(box, CONTAIN_PAINT)) {
    return CUT_BOTH;
  }
  const x = style.overflowX !== 'visible';
  const y = style.overflowY !== 'visible';
  return x && y ? CUT_BOTH : { x, y };
}

const CUT_BOTH: DrawingCut = { x: true, y: true };

/** Whether an inline drawing shows what it paints past its box on an axis
 *  (`drawingOverflow`). */
export function drawingOverflows(box: Box): boolean {
  const cut = drawingCut(box);
  return !cut.x || !cut.y;
}

/** Where an inline drawing whose `overflow` shows what is past its box
 *  paints, in document coordinates, on the axes it shows it on
 *  (`SvgDrawing.reach`): null where it is cut on both, or paints nothing
 *  past its box. */
function drawingOverflow(box: Box): Rect | null {
  const style = box.style;
  if (!box.el || box.replaced !== 'svg') return null;
  // cut where its `overflow-clip-margin` puts the edge, past its box
  const clip = drawingClip(box, {
    originX: 0,
    originY: 0,
    scale: DRAWING_SCALE.get(box) ?? style.effectiveZoom,
  });
  if (clip) return clip;
  const cut = drawingCut(box);
  if (cut.x && cut.y) return null;
  const scale = DRAWING_SCALE.get(box) ?? style.effectiveZoom;
  const x = box.contentX;
  const y = box.contentY;
  const w = box.contentWidth;
  const h = box.contentHeight;
  const reach = inlineDrawing(box.el).reach(
    x,
    y,
    w,
    h,
    scale,
    SHAPE_STYLES.get(box) ?? null,
    style.fontSize / scale,
  );
  if (!reach) return null;
  // and a pixel round it, for what an edge's antialiasing touches
  const x1 = cut.x ? x : Math.min(x, reach.x - 1);
  const y1 = cut.y ? y : Math.min(y, reach.y - 1);
  const x2 = cut.x ? x + w : Math.max(x + w, reach.x + reach.width + 1);
  const y2 = cut.y ? y + h : Math.max(y + h, reach.y + reach.height + 1);
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

/** What paints the HTML of a drawing's `<foreignObject>`s where the
 *  drawing reaches each (`ForeignPainter`), for a tree that has any. */
function foreignPainter(
  objects: ReadonlyMap<Element, ForeignObject>,
  options: PaintOptions,
): ForeignPainter {
  return (el, ctx, box, apart) => {
    const object = objects.get(el);
    if (!object) return;
    // on a surface of the drawing's, a masked object's, the window's damage
    // is of other pixels: cut by it, what a mask is laid over was not
    // painted but where the two happened to meet (WPT's mask-clip-5)
    const on = apart ? { ...options, damage: null } : options;
    paintForeign(ctx as PaintContext, object, box, on);
  };
}

/** Whether something in a `<foreignObject>`'s tree blends: a box, or an
 *  element of a drawing in it. Asked once a tree, which is made anew where
 *  anything in it changes. */
const BLENDS_INSIDE = new WeakMap<BoxTree, boolean>();
function blendsInside(tree: BoxTree): boolean {
  let known = BLENDS_INSIDE.get(tree);
  if (known === undefined) {
    const walk = (box: Box): boolean =>
      box.style.mixBlendMode !== 'normal' ||
      (box.replaced === 'svg' &&
        !!box.el &&
        blendsUnder(box.el, tree.shapeStyler?.(box)?.of ?? null)) ||
      box.children.some(walk);
    known = walk(tree.root);
    BLENDS_INSIDE.set(tree, known);
  }
  return known;
}

/** What paints the HTML an SVG image's `<foreignObject>`s hold, laid out by
 *  the view of the image's own document (`HtmlViewNode._imageDocument`),
 *  whose `options` those are: all of it, whatever the paint around the image
 *  repaints. */
export function imageObjectPainter(
  objects: ReadonlyMap<Element, ForeignObject>,
  options: PaintOptions,
): ForeignPainter {
  return foreignPainter(objects, { ...options, damage: null });
}

/** How near a matrix's terms are to a translation's for the paint through
 *  it to be one: well under what a pixel's worth of the largest surface
 *  comes to. */
const LEVEL = 1e-9;

/**
 * The HTML a `<foreignObject>` holds, painted where the drawing reaches the
 * object (`ForeignObject`): `ctx` is in the object's user space, cut to
 * what cuts the object in the drawing, and the object's own rectangle cuts
 * what it holds too, unless its `overflow` is `visible`. What it holds was
 * laid out in device pixels, `object.scale` to a user unit, from its
 * corner, so it is painted through the matrix that makes of those the
 * user space's — as a document of its own, its canvas the object's box
 * (`paintDocument`).
 *
 * Where that matrix is a move and no more — a drawing at its own size, no
 * `viewBox` scaling it, no transform turning it — it is painted with no
 * matrix at all, from where the move puts its corner, so that it is set on
 * the pixel grid as the document around the drawing is, and the paint's
 * damage culls it. Where the matrix scales, turns or skews it, the context
 * draws through it where it sets text through it (`scalesText`), and where
 * what it holds is paths and flat colour (`drawnAsPaths`); anywhere else —
 * ntk's context, which sets a glyph as it was shaped, where the matrix puts
 * its origin — it is painted on a surface as it was laid out and the
 * surface drawn through the matrix, as a transformed box is
 * (`paintRaster`). And on a surface wherever the drawing fades it, which
 * fades it as the group it is.
 */
function paintForeign(
  ctx: PaintContext,
  object: ForeignObject,
  rect: ForeignBox,
  options: PaintOptions,
): void {
  const { tree, scale } = object;
  const alpha = rect.opacity;
  const width = Math.ceil(object.width);
  const height = Math.ceil(object.height);
  if (!(width > 0 && height > 0) || !(alpha > 0)) return;
  if (!ctx.transform || !ctx.beginPath || !ctx.rect || !ctx.clip) return;
  ctx.save();
  try {
    if (object.clips) {
      ctx.beginPath();
      ctx.rect(rect.x, rect.y, rect.width, rect.height);
      ctx.clip();
    }
    ctx.transform(1 / scale, 0, 0, 1 / scale, rect.x, rect.y);
    // what the drawing set, a mark's alpha among it, is its own
    if (typeof ctx.globalAlpha === 'number') ctx.globalAlpha = 1;
    const m = ctx.getTransform?.() ?? null;
    const matrix: Matrix | null = m && [m.a, m.b, m.c, m.d, m.e, m.f];
    const level =
      m !== null &&
      Math.abs(m.a - 1) < LEVEL &&
      Math.abs(m.d - 1) < LEVEL &&
      Math.abs(m.b) < LEVEL &&
      Math.abs(m.c) < LEVEL;
    const through = level || ctx.scalesText === true || drawnAsPaths(tree.root);
    // an object is a stacking context, so what blends in it meets what it
    // holds and not the drawing behind it (CSS Compositing 1, 3.2)
    if (alpha >= 1 && through && !blendsInside(tree)) {
      if (level && ctx.setTransform) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        paintDocument(
          ctx,
          tree,
          foreignOptions(options, m!.e, m!.f, width, height, options.damage),
        );
      } else {
        paintDocument(
          ctx,
          tree,
          foreignOptions(options, 0, 0, width, height, null, matrix),
        );
      }
      return;
    }
    const surface =
      options.surface &&
      ctx.drawImage &&
      width <= RASTER_SIDE &&
      height <= RASTER_SIDE &&
      width * height <= RASTER_LIMIT &&
      (!matrix || fitsFixedPoint(matrix, 0, 0))
        ? options.surface(width, height)
        : null;
    if (!surface) {
      // nothing to paint it on: through the matrix, its text set where
      // the matrix puts each glyph, faded a thing at a time
      if (typeof ctx.globalAlpha === 'number') ctx.globalAlpha = alpha;
      paintDocument(
        ctx,
        tree,
        foreignOptions(options, 0, 0, width, height, null, matrix),
      );
      return;
    }
    try {
      paintDocument(
        surface.getContext('2d') as PaintContext,
        tree,
        foreignOptions(options, 0, 0, width, height, null),
      );
      if (typeof ctx.globalAlpha === 'number') ctx.globalAlpha = alpha;
      ctx.drawImage!(surface, 0, 0);
    } finally {
      surface.destroy?.();
    }
  } finally {
    ctx.restore();
  }
}

/**
 * How a `<foreignObject>`'s tree is painted (`paintForeign`): from
 * (`x`, `y`), its canvas and its viewport the object's box there, with the
 * images, the surfaces and the rasters the document is painted with, and
 * none of what the document keeps by its own boxes — the surfaces kept for
 * them, their filters' reads, what a presenter lifted — nor its selection,
 * which is in the document's text and not the object's.
 */
function foreignOptions(
  options: PaintOptions,
  x: number,
  y: number,
  width: number,
  height: number,
  damage: Rect | null,
  matrix: Matrix | null = null,
): PaintOptions {
  const box = { x, y, width, height };
  return {
    originX: x,
    originY: y,
    scale: options.scale,
    damage,
    selection: null,
    selectionColor: options.selectionColor,
    imageFor: options.imageFor,
    backgroundImageFor: options.backgroundImageFor,
    imageReadable: options.imageReadable,
    scrollbarHidden: options.scrollbarHidden,
    surface: options.surface,
    cached: options.cached,
    tilesKept: options.tilesKept,
    drawingKept: options.drawingKept,
    canvas: box,
    viewport: box,
    ...(matrix && { matrix }),
  };
}

/** A number for an SVG image, the same while it lives: its part in the key
 *  of a raster kept of it (`drawSvg`). */
const DRAWINGS = new WeakMap<SvgDrawing, number>();
let drawings = 0;

/**
 * An SVG image, `w` by `h` device pixels at (`x`, `y`), drawn from a raster
 * of it kept at that size (`drawingKept`) where the context draws in whole
 * pixels of its own: no matrix (`PaintOptions.matrix`) and a corner on the
 * grid, where a raster copied is the drawing set again, pixel for pixel.
 * Elsewhere, and where none is kept, from its paths. A drawing of a few
 * tens of kilobytes took milliseconds to set from its paths, at every
 * paint that reached it: Zen Garden 219's fixed backgrounds at every frame
 * of a scroll, the panels its hovers move at every frame they moved.
 */
function drawSvg(
  ctx: PaintContext,
  svg: SvgDrawing,
  x: number,
  y: number,
  w: number,
  h: number,
  scheme: 'light' | 'dark',
  options: PaintOptions,
  /** The size it is laid out at, where `w` by `h` is that on the pixel grid
   *  (`SvgDrawing.drawImage`). */
  laid: readonly [number, number] | null = null,
): void {
  // a CSS pixel of the image's is the box's, which a `zoom` makes larger: a
  // stroke in it that does not scale is as wide as the zoomed box has it
  // (WPT's non-scaling-stroke-009 and -010)
  const scale = (options.scale ?? 1) * (painting?.style.effectiveZoom ?? 1);
  const filter = svg.rootFilter(w, h, scale, scheme);
  if (
    filter &&
    drawFilteredSvg(ctx, svg, x, y, w, h, scheme, options, filter)
  ) {
    return;
  }
  // an element a `filter` reaches is drawn through what reads it back and
  // lands a paint later, as an inline drawing's is: no raster is kept of
  // what that first paint left out
  const filtered =
    painting && svg.filteredAsImage(w, h, scale, scheme)
      ? drawingFilterPainter(painting, options, true)
      : null;
  if (
    !filtered &&
    // one whose animations move draws what they set at each paint
    !svg.animation &&
    !options.matrix &&
    options.drawingKept &&
    ctx.drawImage &&
    Number.isInteger(x) &&
    Number.isInteger(y)
  ) {
    let n = DRAWINGS.get(svg);
    if (n === undefined) DRAWINGS.set(svg, (n = ++drawings));
    const kept = options.drawingKept(
      `${n}|${w}x${h}|${scale}|${scheme}${laid ? `|${laid.join('x')}` : ''}`,
      Math.ceil(w),
      Math.ceil(h),
      (sctx) =>
        svg.drawImage(
          sctx,
          0,
          0,
          w,
          h,
          scale,
          scheme,
          surfaceMaker(options),
          null,
          null,
          laid,
        ),
    );
    if (kept) {
      drawImageAt(ctx, kept, x, y);
      return;
    }
  }
  // what blends in it meets the image alone, which is drawn as one group
  // and then over what is under it (WPT's css/compositing/svg/
  // mix-blend-mode-in-svg-image, a difference over the page)
  if (
    filtered &&
    options.surface &&
    ctx.drawImage &&
    !options.matrix &&
    svg.blendsAsImage(w, h, scale, scheme)
  ) {
    const left = Math.floor(x);
    const top = Math.floor(y);
    const sw = Math.ceil(x + w) - left;
    const sh = Math.ceil(y + h) - top;
    const group = sw > 0 && sh > 0 ? options.surface(sw, sh) : null;
    if (group) {
      try {
        const gctx = group.getContext('2d') as PaintContext;
        svg.drawImage(
          gctx,
          x - left,
          y - top,
          w,
          h,
          scale,
          scheme,
          surfaceMaker(options),
          null,
          drawingFilterPainter(
            painting!,
            onSurface(options, left, top, sw, sh),
            true,
          ),
        );
        drawImageAt(ctx, group, left, top);
      } finally {
        group.destroy?.();
      }
      return;
    }
  }
  svg.drawImage(
    ctx,
    x,
    y,
    w,
    h,
    scale,
    scheme,
    surfaceMaker(options),
    null,
    filtered,
    laid,
  );
}

/**
 * An SVG image whose root has a `filter`, drawn through it: where the
 * context runs a filter itself, through its `filter`; elsewhere the image
 * is drawn on a surface, read back once for its size, and the read run
 * through the filter's matrices and blur (`FilterStore`), drawn from then
 * on — nothing until the read lands, a paint later, as a filtered box is
 * (`filteredFor`). True where it is drawn so, or is to draw nothing yet;
 * false where the filter is none this can run, and it is drawn as any.
 */
function drawFilteredSvg(
  ctx: PaintContext,
  svg: SvgDrawing,
  x: number,
  y: number,
  w: number,
  h: number,
  scheme: 'light' | 'dark',
  options: PaintOptions,
  list: readonly FilterFunction[],
): boolean {
  const colour = colourOf(list);
  if (!runsOverPixels(colour) || colour!.steps) return false;
  const scale = options.scale ?? 1;
  const draw = (on: unknown, at: number, top: number) =>
    svg.drawImage(
      on as Parameters<SvgDrawing['drawImage']>[0],
      at,
      top,
      w,
      h,
      scale,
      scheme,
      surfaceMaker(options),
    );
  const native = ctx as PaintContext & { filter?: string };
  if ('filter' in native) {
    const was = native.filter;
    native.filter = colour!.css;
    if (native.filter === colour!.css) {
      draw(ctx, x, y);
      native.filter = was;
      return true;
    }
    native.filter = was;
  }
  const store = options.filters;
  const box = painting;
  if (!store || !box || !options.surface || !ctx.drawImage) return false;
  const width = Math.ceil(w);
  const height = Math.ceil(h);
  if (width * height > RASTER_LIMIT) return false;
  let n = DRAWINGS.get(svg);
  if (n === undefined) DRAWINGS.set(svg, (n = ++drawings));
  // by what the raster is drawn from, as `drawingKept`'s key, and what the
  // filter makes of it
  const slot = `${n}|${w}x${h}|${scale}|${scheme}`;
  const kept = store.at(svg, slot, box, width, height, slot);
  if (!kept.fresh && !kept.reading) {
    const surface = options.surface(width, height);
    if (!surface) return false;
    const on = surface.getContext('2d');
    draw(on, 0, 0);
    if (!store.read(kept, surface, on)) return false;
  }
  const out = store.filtered(kept, colour!.matrices, colour!.key, colour!.blur);
  if (out) drawImageAt(ctx, out, x, y);
  return true;
}

/**
 * A raster image, `w` by `h` device pixels at (`x`, `y`), drawn from a
 * raster of it kept at that size (`drawingKept`) where the draw resamples
 * it — the image is not that many pixels — and the context draws in whole
 * pixels of its own: no matrix and a corner on the grid, where a raster
 * copied is the image drawn there again, pixel for pixel, as an SVG
 * image's is (`drawSvg`). Elsewhere, and where none is kept, the image
 * itself. CoreGraphics reads all of a source for a draw that scales it,
 * whatever the clip, so a photograph drawn small cost its whole size at
 * every paint that reached any of it: the Zen Garden's all-designs page
 * draws a preview of 1022 by 1132 pixels at a third of that, 2.5 ms a
 * draw, nine of them in each frame of a card's hover.
 */
/** The `image-rendering` keywords that scale an image to the nearest pixel
 *  (CSS Images 3, 6.1), SVG's `optimizeSpeed` with them. */
const NEAREST = new Set(['pixelated', 'crisp-edges', 'optimizespeed']);

/** An image scaled to the nearest pixel, by its size: made once a size. */
const NEAREST_KEPT = new WeakMap<object, Map<string, unknown>>();
/** The most pixels an image scaled to the nearest pixel is made at here. */
const NEAREST_PIXELS = 1 << 22;

/**
 * An image drawn at `w` by `h` scaled to the nearest pixel: through the
 * context's own smoothing where it has a switch for it, and otherwise from
 * an image made at that size here, where the image says its pixels (ntk's
 * keeps its straight RGBA). False where neither can, and it is drawn as any
 * image is.
 */
function drawNearest(
  ctx: PaintContext,
  image: unknown,
  x: number,
  y: number,
  w: number,
  h: number,
): boolean {
  if (!ctx.drawImage) return false;
  const smoothing = ctx as { imageSmoothingEnabled?: boolean };
  if (typeof smoothing.imageSmoothingEnabled === 'boolean' && ctx.save) {
    ctx.save();
    smoothing.imageSmoothingEnabled = false;
    // a bridge with no switch keeps it on, and says so
    if (smoothing.imageSmoothingEnabled === false) {
      ctx.drawImage(image, x, y, w, h);
      ctx.restore();
      return true;
    }
    ctx.restore();
  }
  const own = image as { width?: unknown; height?: unknown; data?: unknown };
  const sw = own.width;
  const sh = own.height;
  const data = own.data;
  const dw = Math.round(w);
  const dh = Math.round(h);
  if (
    typeof sw !== 'number' ||
    typeof sh !== 'number' ||
    !(data instanceof Uint8Array || data instanceof Uint8ClampedArray) ||
    data.length !== sw * sh * 4 ||
    dw <= 0 ||
    dh <= 0 ||
    dw * dh > NEAREST_PIXELS
  ) {
    return false;
  }
  let sizes = NEAREST_KEPT.get(image as object);
  if (!sizes) NEAREST_KEPT.set(image as object, (sizes = new Map()));
  const key = `${dw}x${dh}`;
  let scaled = sizes.get(key);
  if (!scaled) {
    const out = new Uint8Array(dw * dh * 4);
    for (let row = 0; row < dh; row += 1) {
      const sy = Math.min(sh - 1, Math.floor(((row + 0.5) * sh) / dh));
      for (let col = 0; col < dw; col += 1) {
        const sx = Math.min(sw - 1, Math.floor(((col + 0.5) * sw) / dw));
        const from = (sy * sw + sx) * 4;
        const to = (row * dw + col) * 4;
        out[to] = data[from];
        out[to + 1] = data[from + 1];
        out[to + 2] = data[from + 2];
        out[to + 3] = data[from + 3];
      }
    }
    scaled = new (ntk.Image as unknown as new (rgba: unknown) => unknown)({
      width: dw,
      height: dh,
      data: out,
    });
    sizes.set(key, scaled);
  }
  drawImageAt(ctx, scaled, x, y);
  return true;
}

/** A piece of an image by its pixels, as an image of its own, for
 *  `drawNearest` to scale: made once a piece. */
const PIECES = new WeakMap<object, Map<string, unknown>>();

/**
 * The `pw` by `ph` pixels of `image` from `px`, `py`, as an image, or null
 * where the image does not say its pixels (ntk's keeps its straight RGBA)
 * or the piece is not inside it.
 */
function pieceOf(
  image: unknown,
  px: number,
  py: number,
  pw: number,
  ph: number,
): unknown | null {
  const own = image as { width?: unknown; height?: unknown; data?: unknown };
  const sw = own.width;
  const sh = own.height;
  const data = own.data;
  if (
    typeof sw !== 'number' ||
    typeof sh !== 'number' ||
    !(data instanceof Uint8Array || data instanceof Uint8ClampedArray) ||
    data.length !== sw * sh * 4 ||
    px < 0 ||
    py < 0 ||
    pw <= 0 ||
    ph <= 0 ||
    px + pw > sw ||
    py + ph > sh
  ) {
    return null;
  }
  if (px === 0 && py === 0 && pw === sw && ph === sh) return image;
  let pieces = PIECES.get(image as object);
  if (!pieces) PIECES.set(image as object, (pieces = new Map()));
  const key = `${px},${py},${pw},${ph}`;
  let piece = pieces.get(key);
  if (!piece) {
    const out = new Uint8Array(pw * ph * 4);
    for (let row = 0; row < ph; row += 1) {
      const from = ((py + row) * sw + px) * 4;
      out.set(data.subarray(from, from + pw * 4), row * pw * 4);
    }
    piece = new (ntk.Image as unknown as new (rgba: unknown) => unknown)({
      width: pw,
      height: ph,
      data: out,
    });
    pieces.set(key, piece);
  }
  return piece;
}

function drawRaster(
  ctx: PaintContext,
  image: unknown,
  x: number,
  y: number,
  w: number,
  h: number,
  options: PaintOptions,
  within: { x: number; y: number; w: number; h: number } | null = null,
  /** Whether it is drawn through a quarter turn (`levelOf`): an image
   *  resampled through one has its edges washed with what is past them,
   *  so one not kept is scaled on a surface of its own and copied. */
  turned = false,
  /** Whether it is scaled to the nearest pixel, as `image-rendering:
   *  pixelated` has it, rather than smoothed. */
  nearest = false,
): void {
  if (options.reframe && !nearest)
    image = options.reframe(image, Math.max(w, h));
  const own = image as { width?: unknown; height?: unknown };
  if (nearest && (own.width !== w || own.height !== h)) {
    if (drawNearest(ctx, image, x, y, w, h)) return;
  }
  if (
    (own.width !== w || own.height !== h) &&
    typeof own.width === 'number' &&
    typeof own.height === 'number' &&
    !options.matrix &&
    options.drawingKept &&
    Number.isInteger(x) &&
    Number.isInteger(y)
  ) {
    if (
      w * h > RASTER_TILE * RASTER_TILE &&
      Number.isInteger(w) &&
      Number.isInteger(h)
    ) {
      drawRasterTiles(ctx, image, x, y, w, h, options, within);
      return;
    }
    const kept = options.drawingKept(
      `image|${imageId(image as object)}|${w}x${h}`,
      Math.ceil(w),
      Math.ceil(h),
      (sctx) => drawImageSized(sctx, image, 0, 0, w, h),
    );
    if (kept) {
      drawImageAt(ctx, kept, x, y);
      return;
    }
    const surface =
      turned && Number.isInteger(w) && Number.isInteger(h)
        ? options.surface?.(w, h)
        : null;
    if (surface) {
      try {
        drawImageSized(
          surface.getContext('2d') as PaintContext,
          image,
          0,
          0,
          w,
          h,
        );
        ctx.drawImage!(surface, x, y);
      } finally {
        surface.destroy?.();
      }
      return;
    }
  }
  if (
    !nearest &&
    options.matrix &&
    options.drawingKept &&
    typeof own.width === 'number' &&
    typeof own.height === 'number' &&
    drawnThroughScale(ctx, image, own.width, own.height, x, y, w, h, options)
  )
    return;
  drawImageSized(ctx, image, x, y, w, h);
}

/**
 * An image a box drawn through a scale shows smaller than its own size,
 * drawn from a raster kept at the size it comes to in the window
 * (`drawingKept`), copied with the matrix set aside onto the whole device
 * pixel nearest its corner; false, having drawn nothing, where the matrix
 * turns or skews, where the image is not shrunk, or where no raster is
 * kept yet. CoreGraphics reads all of a source for a draw that scales it,
 * whatever the clip, and interpolates one drawn at a fraction of a pixel,
 * so chrome.dev's stack of cards, four 2160px photographs drawn at 800
 * device pixels under `scale(0.84)` to `scale(0.96)`, cost 1.5 to 10 ms a
 * card at every frame of a scroll that repainted a strip of them, and
 * 1.5 ms a card drawn from the raster through the matrix; copied, 0.3. The
 * copy lands within half a device pixel of where the matrix has it, which
 * a shrunk photograph does not show.
 */
function drawnThroughScale(
  ctx: PaintContext,
  image: unknown,
  ownWidth: number,
  ownHeight: number,
  x: number,
  y: number,
  w: number,
  h: number,
  options: PaintOptions,
): boolean {
  const t = ctx.getTransform?.();
  const m = t ? [t.a, t.b, t.c, t.d, t.e, t.f] : options.matrix!;
  if (m[1] !== 0 || m[2] !== 0 || !(m[0] > 0) || !(m[3] > 0)) return false;
  const dw = Math.round(w * m[0]);
  const dh = Math.round(h * m[3]);
  if (dw < 1 || dh < 1 || dw * dh > RASTER_TILE * RASTER_TILE) return false;
  // what is no smaller is no cheaper kept
  if (ownWidth * ownHeight <= dw * dh) return false;
  const kept = options.drawingKept!(
    `image|${imageId(image as object)}|${dw}x${dh}|through`,
    dw,
    dh,
    (sctx) => drawImageSized(sctx, image, 0, 0, dw, dh),
  );
  if (!kept) return false;
  if (!t || !ctx.setTransform) {
    drawImageSized(ctx, kept, x, y, w, h);
    return true;
  }
  ctx.save!();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  drawImageAt(
    ctx,
    kept,
    Math.round(m[0] * x + m[4]),
    Math.round(m[3] * y + m[5]),
  );
  ctx.restore!();
  return true;
}

/** The side of a tile a large raster is kept in (`drawRasterTiles`), in
 *  device pixels: a tile is a quarter of what the kept drawings' cache
 *  takes in one surface. */
const RASTER_TILE = 1024;

/**
 * A raster image too large to keep on one surface at the size it is drawn
 * at, kept a tile of `RASTER_TILE` device pixels at a time, and only the
 * tiles that reach `within` drawn — each the image drawn at its whole size
 * on the tile's surface, moved by the tile's corner, so a tile copied is
 * the image drawn there again, pixel for pixel. A tile not kept yet is the
 * image drawn under a clip to it, and where none is, the image drawn once.
 * Zen Garden 101's page is a 1972 by 667 GIF behind the whole document,
 * and at 2x CoreGraphics resampled all of it at every paint: 4 to 6 ms of
 * each frame of a resize, which copies of its tiles take a fraction of.
 */
function drawRasterTiles(
  ctx: PaintContext,
  image: unknown,
  x: number,
  y: number,
  w: number,
  h: number,
  options: PaintOptions,
  within: { x: number; y: number; w: number; h: number } | null,
): void {
  const id = imageId(image as object);
  // the tiles that reach what is painted, of those that make the image
  let left = 0;
  let top = 0;
  let right = Math.ceil(w / RASTER_TILE);
  let bottom = Math.ceil(h / RASTER_TILE);
  if (within) {
    left = Math.max(left, Math.floor((within.x - x) / RASTER_TILE));
    top = Math.max(top, Math.floor((within.y - y) / RASTER_TILE));
    right = Math.min(right, Math.ceil((within.x + within.w - x) / RASTER_TILE));
    bottom = Math.min(
      bottom,
      Math.ceil((within.y + within.h - y) / RASTER_TILE),
    );
  }
  const missed: { x: number; y: number; w: number; h: number }[] = [];
  let tiles = 0;
  for (let j = top; j < bottom; j += 1) {
    for (let i = left; i < right; i += 1) {
      tiles += 1;
      const tx = i * RASTER_TILE;
      const ty = j * RASTER_TILE;
      const tw = Math.min(RASTER_TILE, w - tx);
      const th = Math.min(RASTER_TILE, h - ty);
      const kept = options.drawingKept!(
        `image|${id}|${w}x${h}|${i},${j}`,
        tw,
        th,
        (sctx) => drawImageSized(sctx, image, -tx, -ty, w, h),
      );
      if (kept) ctx.drawImage!(kept, x + tx, y + ty);
      else missed.push({ x: x + tx, y: y + ty, w: tw, h: th });
    }
  }
  if (missed.length === 0) return;
  if (missed.length === tiles || !canClip(ctx)) {
    drawImageSized(ctx, image, x, y, w, h);
    return;
  }
  for (const tile of missed) {
    pushClip(ctx, tile, null);
    drawImageSized(ctx, image, x, y, w, h);
    ctx.restore();
  }
}

/** What makes the surface a masked element inside a drawing is drawn on:
 *  the one the document's own masks are drawn on. */
function surfaceMaker(options: PaintOptions): SurfaceMaker | null {
  const make = options.surface;
  return make ? (width, height) => make(width, height) : null;
}

/**
 * The X protocol carries glyph positions as Int16, so anything drawn past
 * ±32767 window coordinates does not clip — it throws in the encoder. The
 * caller bounds a full repaint to the window (see `HtmlViewNode.paint`),
 * which keeps every *culled* coordinate in range; this margin is how far a
 * drawn layout's own lines may run past the damage before the batch itself
 * would overflow.
 */
const COORD_LIMIT = 30000;

/**
 * Whether a layout drawn from (`left`, `top`) runs past `COORD_LIMIT` where
 * the context lands it: through `matrix`, the matrix the context draws
 * through, where there is one. A vertical flow's frame lays its lines out
 * along its own axes, tens of thousands of pixels down a long page, and its
 * turn draws them on screen: tested where they are laid out, the text of a
 * page scrolled 16,000 pixels down its block axis was left out on macOS,
 * which draws a frame through its matrix (WPT's
 * massive-element-left-of-viewport-partially-onscreen). X11 draws a frame
 * on a surface, from coordinates near the surface's corner.
 */
function pastCoordLimit(
  matrix: Matrix | undefined,
  left: number,
  top: number,
  width: number,
  height: number,
): boolean {
  if (matrix) {
    const r = mapRect(matrix, left, top, width, height);
    top = r.y;
    height = r.height;
  }
  return top < -COORD_LIMIT || top + height > COORD_LIMIT;
}

function paintLines(
  ctx: PaintContext,
  box: Box,
  options: PaintOptions,
  /** The inline box to paint what it has on them, at its turn among the
   *  layers, and nothing else (`paintsApart`). */
  only: Box | null = null,
): void {
  const lines = box.lines;
  if (!lines) return;
  const dy = options.originY;
  const damage = options.damage;

  const visible: LineBox[] = [];
  if (damage) {
    // Lines are built top to bottom, so `y` is monotone; a line's *bottom*
    // is not (heights vary), which is what the tallest-line slack is for.
    // Start at the first line that could reach the damage, stop at the
    // first one past it: the cost is the visible lines, not the box's.
    // And the lines whose text casts a shadow that falls in it, from as far
    // above or below as the shadows fall (`textShadowReach`)
    const cast = textShadowReach(box);
    const top = damage.y - dy - (cast?.bottom ?? 0);
    const bottom = damage.y - dy + damage.height + (cast?.top ?? 0);
    let lo = 0;
    let hi = lines.length;
    // and a line whose glyphs, or an atomic on it, reach past it
    // (`LINE_INK`) is drawn where they reach
    const ink = LINE_INK.get(lines);
    const above = ink?.above ?? 0;
    const below = ink?.below ?? 0;
    const slack = top - box.maxLineHeight - below;
    // the lines columns took apart are in no order down the page
    const apart = columned.any && COLUMN_LINES.has(lines);
    while (!apart && lo < hi) {
      const mid = (lo + hi) >> 1;
      if (lines[mid].y > slack) hi = mid;
      else lo = mid + 1;
    }
    for (let i = lo; i < lines.length; i += 1) {
      const line = lines[i];
      if (line.y - above >= bottom) {
        if (apart) continue;
        break;
      }
      if (line.y < bottom && line.y + line.height > top) visible.push(line);
      else if (ink && inkInto(line, top, bottom)) {
        visible.push(line);
      }
    }
    // and a line the damage misses whose text or inline-block `position:
    // relative` moved into it: drawn by its line, it went undrawn with it
    const moved = MOVED_OFF_LINES.get(lines);
    if (moved && reachedOff(visible, moved, top, bottom)) {
      const drawn = new Set(visible);
      for (const line of moved) {
        if (inkInto(line, top, bottom)) drawn.add(line);
      }
      visible.length = 0;
      for (const line of lines) if (drawn.has(line)) visible.push(line);
    }
  } else {
    visible.push(...lines);
  }
  if (!visible.length) return;
  // A line's atomics are painted in their turn among its text (CSS 2.1
  // Appendix E, 7.2.1), and so is all of a line before a later one: drawn
  // after it all, an inline-block a negative margin had a word after it
  // drawn over went over the word, and over the text of the next line it
  // hung into. They are painted after their stretch of the lines' text,
  // which is that order wherever nothing after one in the document is
  // under it, so the lines are painted in parts only where something is
  // (`lineParts`): text after an atomic it covers starts a part of its
  // own. It is never inside a layout: an atomic ends the text before it.
  const apart = LINES_APART.get(lines);
  if (apart) {
    paintLinesApart(ctx, box, lines, visible, options, apart, only);
    return;
  }
  const parts = lineParts(lines, visible);
  if (!parts) paintLinePart(ctx, box, lines, visible, options, null);
  else {
    for (const part of parts) {
      paintLinePart(ctx, box, lines, part.lines, options, part);
    }
  }
}

/**
 * `paintLines`' end for lines an inline box on them paints part of, as a
 * layer (`LinesApart`): what the block has of them, with the boxes' left
 * out, or at a box's turn what it has and nothing else, each as a part of
 * the lines is painted, by the same seam. A line's text goes through
 * `paintLinePart` once for each that has any of it, so that its text,
 * selection, rules, shadows, atomics and fragments all go with it.
 */
function paintLinesApart(
  ctx: PaintContext,
  box: Box,
  lines: LineBox[],
  visible: LineBox[],
  options: PaintOptions,
  apart: LinesApart,
  only: Box | null,
): void {
  const own = only ? apart.boxes.get(only) : null;
  if (only && !own) return;
  const drawn = own ? visible.filter((line) => own.lines.has(line)) : visible;
  if (!drawn.length) return;
  const skip = own ? own.skip : apart.skip;
  const parts = lineParts(lines, drawn);
  if (!parts) {
    paintLinePart(ctx, box, lines, drawn, options, {
      lines: drawn,
      skip,
      from: 0,
      to: Infinity,
      apart: only,
    });
    return;
  }
  for (const part of parts) {
    paintLinePart(ctx, box, lines, part.lines, options, {
      ...part,
      skip: new Set([...part.skip, ...skip]),
      apart: only,
    });
  }
}

/** What of a block's visible lines `paintLines` paints, a part of them at
 *  a time (`LinePart`), or all of them in one where `part` is null. */
/** Whether a layout was drawn at an origin already (`paintLinePart`):
 *  `at` holds each origin it was drawn at, x then y. */
function placedAt(at: number[], x: number, y: number): boolean {
  for (let i = 0; i < at.length; i += 2) {
    if (at[i] === x && at[i + 1] === y) return true;
  }
  return false;
}

/**
 * The outlines of the inline boxes on lines being painted, kept to be drawn
 * over the lines' text, as browsers draw an outline over its box's content
 * (CSS UI 4, 5.1; WPT's css-ui/outline-016, whose outlines, brought inside
 * their fragments by a negative offset, went under the text they covered).
 * A fragment's outline once, however often a bleed paints it again.
 */
let OUTLINES_LATER: Map<string, () => void> | null = null;

function paintLinePart(
  ctx: PaintContext,
  box: Box,
  lines: LineBox[],
  visible: LineBox[],
  options: PaintOptions,
  part: LinePart | null,
): void {
  const outer = OUTLINES_LATER;
  const later = new Map<string, () => void>();
  OUTLINES_LATER = later;
  try {
    paintLinePartUnder(ctx, box, lines, visible, options, part);
  } finally {
    OUTLINES_LATER = outer;
  }
  for (const draw of later.values()) draw();
}

function paintLinePartUnder(
  ctx: PaintContext,
  box: Box,
  lines: LineBox[],
  visible: LineBox[],
  options: PaintOptions,
  part: LinePart | null,
): void {
  const dx = options.originX;
  const dy = options.originY;
  const skip = part?.skip;
  // Three passes over the visible lines, not one: ntk draws a whole layout
  // in one glyph batch, so a multi-line paragraph's ink all lands on the
  // first line that references it — and anything painted "under the ink" on
  // a later line would land *over* it. Everything under the glyphs is
  // painted for every line first, then the ink once per layout, then the
  // rules over it.
  const bleeds: Bleed[] = [];
  // where a fragment over text before it is painted after that text, which
  // only a whole block's lines, of ntk's layouts, drawn in no other
  // colours, can have (`Interleave`)
  const interleave: Interleave | null =
    !part &&
    !options.selectionStyler &&
    !options.highlights?.length &&
    !CLIPPED_TEXT.has(box) &&
    !(columned.any && COLUMN_LINES.has(lines)) &&
    !(framed.any && box.style.writingMode !== 'horizontal-tb') &&
    visible.every((line) => line.texts.every((t) => ownLayout(t.layout)))
      ? {
          visible,
          index: 0,
          below: LINE_INK.get(lines)?.below ?? 0,
          late: [],
          deferred: new Set(),
          block: box,
        }
      : null;
  for (let i = 0; i < visible.length; i += 1) {
    const line = visible[i];
    if (line.background && (!part || (!part.apart && startsIn(part, line)))) {
      paintLineBackground(ctx, line, options);
    }
    if (interleave) interleave.index = i;
    paintInlineBoxes(
      ctx,
      line,
      lines,
      options,
      line === lines[0] ? null : bleeds,
      part,
      interleave,
    );
    for (const text of line.texts) {
      if (skip?.has(text)) continue;
      const natural = text.layout.lines[text.layoutLine];
      if (!natural) continue;
      for (const laid of [natural, trailOf(text, natural)]) {
        if (!laid) continue;
        paintRunBackgrounds(
          ctx,
          laid,
          text.drawX + dx,
          text.drawY + dy,
          options.scale ?? 1,
        );
      }
    }
    for (const lit of highlightOptions(options)) {
      paintSelection(ctx, line, lit, skip);
    }
    paintSelection(ctx, line, options, skip);
  }
  if (SHADOWED_TEXT.has(box)) {
    paintTextShadows(ctx, visible, options, skip, box);
  }
  paintHighlightShadows(ctx, visible, options, skip);

  // an underline goes under the glyphs, a line through over them (CSS 2.1
  // Appendix E): a descender crosses its own underline
  paintRules(ctx, box, visible, dx, dy, options.scale ?? 1, 'under', skip);
  paintHighlightRules(ctx, visible, options, dx, dy, 'under', skip);

  if (CLIPPED_TEXT.has(box)) {
    paintClippedText(ctx, box, visible, options, skip);
  }

  // One `draw` per layout: a paragraph is a single glyph composite, and
  // drawing it once per line would be one X request per line for the same
  // batch.
  // A layout the text engine hands back for the same runs is the same
  // object, so where two lines each hold one at their own place — the
  // ellipsis `text-overflow` ends each of a block's lines in, or what it
  // left of each — a layout of one line is drawn once at each place
  // (WPT's `text-overflow-013`), where a paragraph's lines, which share
  // one layout, are drawn once whole
  const drawn = new Map<unknown, number[]>();
  // text a `::highlight()` or a `::selection` colours is drawn in that
  // colour where it is lit, the selection's over the highlights'
  const lit = highlightOptions(options);
  const recolored =
    options.selectionStyler || lit.length
      ? recoloredWith(visible, [...lit, options], skip)
      : null;
  if (interleave?.late.length) {
    drawInterleaved(ctx, visible, interleave.late, dx, dy, options.matrix);
  }
  for (const line of interleave?.late.length ? [] : visible) {
    for (const text of line.texts) {
      if (skip?.has(text)) continue;
      // once for each column its lines are in, where they are in several
      const rows = columned.any ? COLUMN_ROWS.get(text) : undefined;
      const key = rows ?? (text.shown ? text : text.layout);
      const at = drawn.get(key);
      if (
        at &&
        (text.layout.lines.length > 1 || placedAt(at, text.drawX, text.drawY))
      ) {
        continue;
      }
      if (at) at.push(text.drawX, text.drawY);
      else drawn.set(key, [text.drawX, text.drawY]);
      const top = text.drawY + dy;
      if (
        pastCoordLimit(
          options.matrix,
          text.drawX + dx,
          top,
          text.layout.width,
          text.layout.height,
        )
      ) {
        // A single layout so tall its own lines overflow the Int16 envelope
        // — a one-paragraph document tens of thousands of pixels high. The
        // element scrolling itself (phase 2, see the PRD) is the real
        // answer; until then the overflowing batch is skipped rather than
        // thrown from the protocol encoder.
        continue;
      }
      // what a vertical line sets upright is drawn over its frame, level
      // with the page (`paintUpright`), and left out here
      const cells =
        framed.any && box.style.writingMode !== 'horizontal-tb'
          ? uprightCells(text.layout)
          : null;
      if (cells) {
        drawSideways(ctx, text, text.drawX + dx, top);
        continue;
      }
      const bands = recolored?.get(text.layout);
      const clipped =
        rows !== undefined && clipToRows(ctx, text, rows, text.drawX + dx, top);
      const shown = !!text.shown && clipToShown(ctx, text, dx, top);
      if (bands) {
        drawRecolored(ctx, options, text.layout, text.drawX + dx, top, bands);
      } else text.layout.draw(ctx, text.drawX + dx, top);
      if (shown) ctx.restore();
      if (clipped) ctx.restore();
    }
  }

  paintRules(ctx, box, visible, dx, dy, options.scale ?? 1, 'over', skip);
  paintHighlightRules(ctx, visible, options, dx, dy, 'over', skip);
  paintEmphasis(ctx, visible, dx, dy, skip);
  if (bleeds.length) paintBleeds(ctx, bleeds, options);
  // One painted with the positioned boxes is its stacking context's to
  // paint, there (`layered`) — one set below the flow with a negative
  // `z-index` among them (`hoistNegative`): painted by its line as well,
  // it came back over the box it was under.
  for (const line of visible) {
    for (const placed of line.atomics) {
      const atomic = placed.box;
      if (skip?.has(placed) || liftedOff(atomic)) continue;
      // drawn on its line rather than in the inline boxes it is in, which
      // fade it here (`inlineFade`)
      const fade = inlineFade(atomic.parent);
      if (fade <= 0) continue;
      const faded = fade < 1 && typeof ctx.globalAlpha === 'number';
      if (faded) {
        ctx.save();
        ctx.globalAlpha = ctx.globalAlpha! * fade;
      }
      paintBox(ctx, atomic, options);
      if (faded) ctx.restore();
    }
  }
}

/** How near a line's end an upright cell is at that end (`drawSideways`):
 *  a bidi control before it takes no room. */
const CELL_AT_END = 0.5;

/**
 * A layout of a vertical line's text without the characters it sets
 * upright (`paintUpright`): drawn whole, clipped to the runs it turns on
 * their sides, and not at all where it turns none.
 */
function drawSideways(
  ctx: PaintContext,
  text: LineText,
  x: number,
  y: number,
): void {
  const layout = text.layout;
  if (allUpright(layout)) return;
  if (
    typeof ctx.clip !== 'function' ||
    typeof ctx.rect !== 'function' ||
    typeof ctx.beginPath !== 'function'
  ) {
    layout.draw(ctx, x, y);
    return;
  }
  ctx.save();
  ctx.beginPath();
  const cells = uprightCells(layout)!;
  for (let i = 0; i < layout.lines.length; i += 1) {
    const line = layout.lines[i];
    // the line's height, and past it at the layout's ends, for the glyphs
    // that reach past it there — not into a line beside it, whose upright
    // characters it would draw on their sides
    const reach = line.height;
    const top = y + line.y - (i === 0 ? reach : 0);
    const bottom =
      y + line.y + line.height + (i === layout.lines.length - 1 ? reach : 0);
    const height = bottom - top;
    // and along it, past its ends as far: only an upright cell is cut
    // out, and a clip's edge where a glyph meets the line's start, a
    // fraction of a pixel into it, cut that glyph's first row there. A
    // cell at either end takes what is past that end with it: what the
    // line draws there on its side is the cell's own text, which a
    // combination's spacing can set past its em
    const start = x + line.x;
    const stop = start + Math.max(line.width, line.advance ?? 0);
    let from = start - reach;
    for (const cell of cells[i]) {
      // from whole pixel to whole pixel, as the glyphs either side of it
      // are placed: cut at the fraction it starts at, the last row of the
      // letter before it was drawn faint, and the first of the one after
      let left = Math.round(x + cell.x);
      let right = Math.round(x + cell.x + cell.width);
      if (left <= start + CELL_AT_END) left = start - reach;
      if (right >= stop - CELL_AT_END) right = stop + reach;
      if (left > from) ctx.rect(from, top, left - from, height);
      from = Math.max(from, right);
    }
    const end = stop + reach;
    if (end > from) ctx.rect(from, top, end - from, height);
  }
  ctx.clip();
  layout.draw(ctx, x, y);
  ctx.restore();
}

/** Whether an atomic on a line is painted with the positioned boxes, and
 *  not by its line (`layered`). */
function liftedOff(box: Box): boolean {
  return box.parent !== null && layered(box.parent, box);
}

/**
 * A stretch of a block's visible lines, in the document's order, that
 * `paintLines` paints before the next: an atomic and what is before it, or
 * what is after one, up to the next atomic that covers what is after it.
 * The items of its lines that another part paints are in `skip`, and only
 * its first and last lines have any; how far its inline boxes' fragments
 * and a `::first-line` background on those go with it, its places there
 * say (`placesOn`).
 */
interface LinePart {
  lines: LineBox[];
  skip: Set<LineText | AtomicPlacement>;
  /** Its first item's place on its first line, and the place on its last
   *  line of the first item it does not paint: Infinity where it paints
   *  all of it. */
  from: number;
  to: number;
  /** Where inline boxes on the lines are layers (`LinesApart`), whose
   *  fragments it paints: the box's whose turn it is, or null for none of
   *  theirs. */
  apart?: Box | null;
}

/** Whether a part of a block's lines paints what is at the start of one of
 *  its lines. */
function startsIn(part: LinePart, line: LineBox): boolean {
  return line !== part.lines[0] || part.from === 0;
}

/**
 * Each text and atomic on a line, with its place among them all in the
 * document's order (`AtomicPlacement.before`): `line.texts` and
 * `line.atomics` are each in that order, and apart.
 */
function placesOn(
  line: LineBox,
  each: (item: LineText | AtomicPlacement, place: number) => void,
): void {
  const texts = line.texts;
  const atomics = line.atomics;
  let j = 0;
  for (let i = 0; i <= texts.length; i += 1) {
    while (j < atomics.length && atomics[j].before <= i) {
      each(atomics[j], i + j);
      j += 1;
    }
    if (i < texts.length) each(texts[i], i + j);
  }
}

/**
 * Where `paintLines` has to paint a block's visible lines in parts, so that
 * an atomic is painted in its turn among their text: after an atomic that
 * what is after it in the document is drawn over. Null where nothing is,
 * which is nearly every block, painted in one part as it always was.
 */
function lineParts(lines: LineBox[], visible: LineBox[]): LinePart[] | null {
  // the lines columns took apart are in no order down the page
  const apart = columned.any && COLUMN_LINES.has(lines);
  const above = LINE_INK.get(lines)?.above ?? 0;
  let cuts: [number, number][] | null = null;
  for (let i = 0; i < visible.length; i += 1) {
    const atomics = visible[i].atomics;
    for (let j = 0; j < atomics.length; j += 1) {
      const placed = atomics[j];
      if (liftedOff(placed.box)) continue;
      if (!coversLater(visible, i, placed, above, apart)) continue;
      // after it: its place, and one
      (cuts ??= []).push([i, placed.before + j + 1]);
    }
  }
  if (!cuts) return null;
  const parts: LinePart[] = [];
  let first = 0;
  let from = 0;
  cuts.push([visible.length - 1, Infinity]);
  for (const [last, to] of cuts) {
    const skip = new Set<LineText | AtomicPlacement>();
    placesOn(visible[first], (item, place) => {
      if (place < from) skip.add(item);
    });
    placesOn(visible[last], (item, place) => {
      if (place >= to) skip.add(item);
    });
    parts.push({ lines: visible.slice(first, last + 1), skip, from, to });
    // and the next from there, or from the next line where that is the
    // end of this one
    const line = visible[last];
    if (to >= line.texts.length + line.atomics.length) {
      first = last + 1;
      from = 0;
    } else {
      first = last;
      from = to;
    }
    if (first >= visible.length) break;
  }
  return parts;
}

/**
 * Whether what an atomic draws reaches text after it in the document, which
 * is painted over it: on its line after it, or on a line after its line.
 */
function coversLater(
  visible: LineBox[],
  at: number,
  placed: AtomicPlacement,
  /** How far a line's glyphs reach above it (`LINE_INK`). */
  above: number,
  apart: boolean,
): boolean {
  const box = placed.box;
  const known = Number.isFinite(box.boundsY);
  const x1 = known ? box.boundsX : box.x;
  const y1 = known ? box.boundsY : box.y;
  const x2 = x1 + (known ? box.boundsWidth : box.width);
  const y2 = y1 + (known ? box.boundsHeight : box.height);
  if (!(x2 > x1 && y2 > y1)) return false;
  const line = visible[at];
  for (let i = placed.before; i < line.texts.length; i += 1) {
    if (textMeets(line.texts[i], x1, y1, x2, y2)) return true;
  }
  for (let k = at + 1; k < visible.length; k += 1) {
    const next = visible[k];
    if (next.y - above >= y2) {
      if (apart) continue;
      break;
    }
    for (const text of next.texts) {
      if (textMeets(text, x1, y1, x2, y2)) return true;
    }
  }
  return false;
}

/** Whether a text on a line, where its glyphs reach from ascent to descent
 *  and across its run of the line, meets a rectangle. */
function textMeets(
  text: LineText,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): boolean {
  const natural = text.layout.lines[text.layoutLine];
  if (!natural) return false;
  const left = text.drawX + natural.x;
  const right = left + natural.width + (text.trail ?? 0);
  if (right <= x1 || left >= x2) return false;
  const baseline = text.drawY + natural.baseline;
  const top = Math.min(
    text.drawY + natural.y,
    baseline - (natural.ascent ?? 0),
  );
  const bottom = Math.max(
    text.drawY + natural.y + natural.height,
    baseline + (natural.descent ?? 0),
  );
  return top < y2 && bottom > y1;
}

/**
 * The inline fragments a part of a block's lines paints after text that is
 * before them in the lines' order (CSS 2.1 Appendix E, 7.2.1.4: each inline
 * box's background, then what it holds, a line at a time). A paragraph's
 * text is one layout, drawn in one batch after every fragment's background,
 * which is that order wherever no fragment reaches text before it. One that
 * does is put off (`late`), and the text is drawn in pieces around it
 * (`drawInterleaved`): a box a line's small `line-height` hangs up over the
 * line before, and one a negative margin pulls back over the words before
 * it. Only where one does, since a piece is a draw of its own.
 */
interface Interleave {
  visible: LineBox[];
  /** The line being painted, in `visible`. */
  index: number;
  /** How far a line's glyphs reach above and below it (`LINE_INK`). */
  below: number;
  late: LateFragment[];
  /** The boxes a fragment of which was put off: what they hold is put off
   *  with them, and painted over them. */
  deferred: Set<Box>;
  /** The block whose lines these are, and whether they draw anything under
   *  their text for all of them at once (`drawsUnderText`), asked as a
   *  fragment is first to be put off. */
  block: Box;
  underText?: boolean;
}

/** A fragment put off until the text before it is drawn: where it starts
 *  in the lines' order (`InlineFragment.at`), and its painting. */
interface LateFragment {
  line: number;
  t: number;
  c: number;
  /** How deep its box is, so a box is painted before what it holds. */
  depth: number;
  paint: () => void;
}

/** Whether a fragment's rectangle meets text before it in the lines'
 *  order: on its own line before where it starts, or on a line before. */
function coversEarlier(
  interleave: Interleave,
  line: LineBox,
  at: { t: number; c: number },
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): boolean {
  if (!(x2 > x1 && y2 > y1)) return false;
  const texts = line.texts;
  for (let i = 0; i < texts.length && i <= at.t; i += 1) {
    const text = texts[i];
    if (!textMeets(text, x1, y1, x2, y2)) continue;
    // what it has drawn of its runs before the fragment starts: a text of
    // nothing, an empty line's, meets it at a point and draws nothing
    const natural = text.layout.lines[text.layoutLine];
    const left = text.drawX + natural.x;
    for (const run of natural.runs) {
      if (i === at.t && run.start >= at.c) continue;
      if (inkBefore(run, left, i === at.t ? at.c : Infinity, x1, x2)) {
        return true;
      }
    }
  }
  const { visible, index, below } = interleave;
  for (let k = index - 1; k >= 0; k -= 1) {
    const before = visible[k];
    if (before.y + before.height + below <= y1) break;
    for (const text of before.texts) {
      if (textMeets(text, x1, y1, x2, y2)) return true;
    }
  }
  return false;
}

/** Whether a block's lines draw anything under their text for all of them
 *  at once (`paintLinePart`): a text shadow, or an underline. */
function drawsUnderText(box: Box, visible: readonly LineBox[]): boolean {
  if (SHADOWED_TEXT.has(box)) return true;
  for (const line of visible) {
    for (const text of line.texts) {
      const natural = text.layout.lines[text.layoutLine];
      if (!natural) continue;
      for (const run of natural.runs) {
        const span = run.span as
          { underline?: unknown; overline?: unknown } | undefined;
        if (span?.underline || span?.overline) return true;
      }
    }
  }
  return false;
}

/**
 * Whether a run draws anything across `x1` to `x2` before the code unit
 * `before` of its layout's text: glyph by glyph, white space and the
 * no-break space an inline box's edge is laid out as (`spacerRun`) drawing
 * nothing — a box's padding, or its shadow, is over its edge's and the
 * space before it wherever it has any. A run with no glyphs to read is
 * taken whole.
 */
function inkBefore(
  run: LaidOutRun,
  left: number,
  before: number,
  x1: number,
  x2: number,
): boolean {
  const from = left + run.x;
  if (!(run.width > 0) || from >= x2 || from + run.width <= x1) return false;
  const glyphs = (run.run as { glyphs?: readonly NtkGlyph[] } | undefined)
    ?.glyphs;
  if (!glyphs) return true;
  // the glyphs are in visual order, and a right-to-left run's last is its
  // first in the text (`cutRun`)
  const rtl = run.run!.direction === 'rtl';
  let unit = rtl ? run.end : run.start;
  let x = from;
  for (const g of glyphs) {
    let units = 0;
    for (const cp of g.codePoints) units += cp > 0xffff ? 2 : 1;
    if (rtl) unit -= units;
    const at = unit;
    if (!rtl) unit += units;
    const end = x + g.ax;
    if (
      at < before &&
      x < x2 &&
      end > x1 &&
      g.codePoints.some((cp) => !INKLESS.has(cp))
    ) {
      return true;
    }
    x = end;
  }
  return false;
}

/** The characters that draw nothing (`inkBefore`). */
const INKLESS = new Set([
  0x09, 0x0a, 0x0c, 0x0d, 0x20, 0xa0, 0x2028, 0x200b, 0x200c, 0x200d, 0xfeff,
]);

/**
 * The text of a part of a block's lines with the fragments put off
 * (`Interleave`) painted among it: each text a line holds drawn as far as
 * the next fragment that starts in it, which is painted there, then on. A
 * text is drawn a line at a time (`onlyOf`), where it is otherwise drawn a
 * layout at a time.
 */
function drawInterleaved(
  ctx: PaintContext,
  visible: LineBox[],
  late: LateFragment[],
  dx: number,
  dy: number,
  matrix: Matrix | undefined,
): void {
  late.sort(
    (a, b) => a.line - b.line || a.t - b.t || a.c - b.c || a.depth - b.depth,
  );
  let next = 0;
  for (let li = 0; li < visible.length; li += 1) {
    const texts = visible[li].texts;
    for (let ti = 0; ti < texts.length; ti += 1) {
      while (
        next < late.length &&
        (late[next].line < li || (late[next].line === li && late[next].t < ti))
      ) {
        late[next++].paint();
      }
      const text = texts[ti];
      const natural = text.layout.lines[text.layoutLine];
      const left = text.drawX + dx;
      const top = text.drawY + dy;
      if (
        !natural ||
        pastCoordLimit(matrix, left, top, text.layout.width, text.layout.height)
      ) {
        continue;
      }
      let from = Infinity;
      let to = -Infinity;
      for (const run of natural.runs) {
        from = Math.min(from, run.start);
        to = Math.max(to, run.end);
      }
      if (!(to > from)) continue;
      let at = from;
      while (
        next < late.length &&
        late[next].line === li &&
        late[next].t === ti
      ) {
        const cut = Math.max(at, Math.min(late[next].c, to));
        if (cut > at) {
          onlyOf(text.layout, [{ from: at, to: cut }]).draw(ctx, left, top);
        }
        at = cut;
        late[next++].paint();
      }
      if (to > at) onlyOf(text.layout, [{ from: at, to }]).draw(ctx, left, top);
    }
    while (next < late.length && late[next].line === li) late[next++].paint();
  }
  while (next < late.length) late[next++].paint();
}

/** Whether any of the lines moved content was taken off, and the damage
 *  does not already draw, has it within the damage's rows. */
function reachedOff(
  visible: readonly LineBox[],
  moved: ReadonlySet<LineBox>,
  top: number,
  bottom: number,
): boolean {
  for (const line of moved) {
    if (!visible.includes(line) && inkInto(line, top, bottom)) return true;
  }
  return false;
}

/** Whether what a line draws — its inline-blocks and images, where their
 *  ink is, its texts, where they are drawn, their glyphs from ascent to
 *  descent, and the shadows its inline boxes cast — reaches the rows
 *  between `top` and `bottom`: what was moved off it, and what hangs past
 *  it. */
function inkInto(line: LineBox, top: number, bottom: number): boolean {
  const casts = LINE_CASTS.get(line);
  if (casts && casts.top < bottom && casts.bottom > top) return true;
  for (const placed of line.atomics) {
    const box = placed.box;
    if (box.boundsY < bottom && box.boundsY + box.boundsHeight > top) {
      return true;
    }
  }
  for (const text of line.texts) {
    const natural = text.layout.lines[text.layoutLine];
    if (!natural) continue;
    const baseline = text.drawY + natural.baseline;
    const y1 = Math.min(
      text.drawY + natural.y,
      baseline - (natural.ascent ?? 0),
    );
    const y2 = Math.max(
      text.drawY + natural.y + natural.height,
      baseline + (natural.descent ?? 0),
    );
    if (y1 < bottom && y2 > top) return true;
  }
  return false;
}

/** An inline box's fragment whose padding, border or shadow reaches up
 *  over the lines before its own, the box its shadows are cast from
 *  (`paintFragmentShadows`), where its own line starts, and how faded the
 *  box is drawn (`inlineFade`). */
interface Bleed {
  fragment: Frame;
  caster: Frame;
  lineTop: number;
  fade: number;
}

/**
 * The part of each such fragment above its line, drawn again over the
 * text there. CSS 2.1 Appendix E paints a block's inline content a line at
 * a time, backgrounds before text, so a box on the second line with
 * padding enough to reach the first is drawn over the first line's text,
 * and so is a shadow it casts that far; the ink here goes on in one batch
 * after every line's backgrounds (`paintLines`), which left that text over
 * it.
 */
function paintBleeds(
  ctx: PaintContext,
  bleeds: Bleed[],
  options: PaintOptions,
): void {
  if (!ctx.save || !ctx.restore || !ctx.beginPath || !ctx.rect || !ctx.clip)
    return;
  for (const { fragment, caster, lineTop, fade } of bleeds) {
    const shadows = fragment.style.boxShadow;
    const out = shadows ? shadowOutsets(shadows) : null;
    const left =
      Math.floor(fragment.x - (out?.left ?? 0) + options.originX) - 1;
    const top = Math.floor(fragment.y - (out?.top ?? 0) + options.originY) - 1;
    const width =
      Math.ceil(fragment.width + (out ? out.left + out.right : 0)) + 2;
    const bottom = Math.round(lineTop + options.originY);
    if (bottom <= top) continue;
    ctx.save();
    if (fade < 1 && typeof ctx.globalAlpha === 'number') {
      ctx.globalAlpha *= fade;
    }
    ctx.beginPath();
    ctx.rect(left, top, width, bottom - top);
    ctx.clip();
    if (shadows) paintFragmentShadows(ctx, fragment, caster, options, false);
    paintLayers(ctx, fragment, options, frameImages(ctx, fragment, options));
    if (shadows) paintFragmentShadows(ctx, fragment, caster, options, true);
    paintBorders(ctx, fragment, options);
    ctx.restore();
  }
}

/**
 * The backgrounds painted through text (`background-clip: text`, CSS
 * Backgrounds 4): Tailwind's `bg-clip-text text-transparent` over a
 * gradient, which is how a landing page colours its headline. The text is
 * laid out again with no ink of its own (`inklessLayout`) and drawn with
 * the box's background as the fill — a gradient, which both engines fill
 * glyphs with, or its colour — clipped to the runs that are the box's, so
 * the text around them keeps its own ink. The gradient spans the box's
 * padding box, or an inline box's own runs and its padding.
 */
function paintClippedText(
  ctx: PaintContext,
  block: Box,
  lines: LineBox[],
  options: PaintOptions,
  /** What of the lines another part of them paints (`LinePart`). */
  skip?: ReadonlySet<unknown>,
): void {
  if (!ctx.save || !ctx.restore || !ctx.beginPath || !ctx.rect || !ctx.clip)
    return;
  const dx = options.originX;
  const dy = options.originY;
  interface Part {
    layout: LineText['layout'];
    x: number;
    y: number;
    rects: Rect[];
  }
  // each box's runs, a layout at a time: one draw a layout, clipped to all
  // of them
  const parts = new Map<Box, Map<object, Part>>();
  for (const line of lines) {
    for (const text of line.texts) {
      if (skip?.has(text)) continue;
      const natural = text.layout.lines[text.layoutLine];
      if (!natural) continue;
      const x = text.drawX + dx;
      const y = text.drawY + dy;
      // a glyph may reach past its line box, where its line is tight
      const top =
        y + Math.min(natural.y, natural.baseline - (natural.ascent ?? 0)) - 2;
      const bottom =
        y +
        Math.max(
          natural.y + natural.height,
          natural.baseline + (natural.descent ?? 0),
        ) +
        2;
      // a glyph may reach past its advance, as an italic's top does: at
      // either end of the line, where no other run of the layout is, the
      // clip goes as far again as the line is tall, so the gradient fills
      // the whole of the glyph and not a slice of it
      let first = Infinity;
      let last = -Infinity;
      for (const run of natural.runs) {
        first = Math.min(first, run.x);
        last = Math.max(last, run.x + run.width);
      }
      const reach = bottom - top;
      for (const run of natural.runs) {
        const clip = clipBoxOf(text.spans.boxAt?.(run.start) ?? null);
        if (!clip) continue;
        let byLayout = parts.get(clip);
        if (!byLayout) parts.set(clip, (byLayout = new Map()));
        let part = byLayout.get(text.layout);
        if (!part) {
          part = { layout: text.layout, x, y, rects: [] };
          byLayout.set(text.layout, part);
        }
        const before = run.x <= first ? reach : 1;
        const after = run.x + run.width >= last ? reach : 1;
        part.rects.push({
          x: x + natural.x + run.x - before,
          y: top,
          width: run.width + before + after,
          height: bottom - top,
        });
      }
    }
  }
  for (const [clip, byLayout] of parts) {
    // an inline box's background, faded with it and the inline boxes
    // around it (`inlineFade`) — in its colours, since ntk draws glyphs at
    // full strength whatever the context's alpha is
    const fade = inlineFade(clip);
    if (fade <= 0) continue;
    const list = [...byLayout.values()];
    const style = clip.style;
    let area: Rect;
    if (clip.kind !== 'inline') area = paddingBox(clip, options);
    else {
      // an inline box: its runs, and its padding round them
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (const part of list) {
        for (const r of part.rects) {
          x0 = Math.min(x0, r.x);
          y0 = Math.min(y0, r.y);
          x1 = Math.max(x1, r.x + r.width);
          y1 = Math.max(y1, r.y + r.height);
        }
      }
      area = {
        x: x0 - clip.padLeft,
        y: y0 - clip.padTop,
        width: x1 - x0 + clip.padLeft + clip.padRight,
        height: y1 - y0 + clip.padTop + clip.padBottom,
      };
    }
    const found =
      style.backgroundGradient ??
      gradientOf(
        style.backgroundImages?.find((image) => gradientOf(image)) ?? null,
      );
    const gradient = found && fadedGradient(found, fade, style.color);
    let fill: unknown = null;
    // where the fill is a picture of the gradient, the corner it starts at
    let origin: { x: number; y: number } | null = null;
    // a background with an image in it is a picture of all its layers,
    // painted as a box's would be, which the glyphs are filled with
    const picture = imageLayered(style)
      ? clipTextPicture(ctx, clip, area, options)
      : null;
    if (picture) {
      fill = ctx.createPattern!(picture.surface, 'no-repeat');
      origin = { x: picture.left, y: picture.top };
    } else if (gradient) {
      if (!(area.width > 0 && area.height > 0)) continue;
      // the text it shows through: what the fill is drawn over
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (const part of list) {
        for (const r of part.rects) {
          x0 = Math.min(x0, r.x);
          y0 = Math.min(y0, r.y);
          x1 = Math.max(x1, r.x + r.width);
          y1 = Math.max(y1, r.y + r.height);
        }
      }
      const paint = gradientFill(
        ctx,
        gradient,
        area.x,
        area.y,
        area.width,
        area.height,
        style.color,
        x1 > x0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null,
      );
      if (paint?.matrix) {
        // An ellipse is a circle filled through a matrix, which would draw
        // the glyphs through it too: they are filled with a picture of the
        // gradient instead, drawn once at the area's size
        const left = Math.round(area.x);
        const top = Math.round(area.y);
        const w = Math.max(1, Math.round(area.x + area.width) - left);
        const h = Math.max(1, Math.round(area.y + area.height) - top);
        const picture =
          ctx.createPattern && ctx.translate
            ? options.cached?.(
                `clip-text|${gradientKey(gradient, style.color)}|${w}x${h}`,
                w,
                h,
                (sctx) => {
                  const p = gradientFill(
                    sctx,
                    gradient,
                    0,
                    0,
                    w,
                    h,
                    style.color,
                  );
                  if (p) fillGradient(sctx, p, { x: 0, y: 0, w, h });
                },
              )
            : null;
        if (!picture) continue;
        fill = ctx.createPattern!(picture, 'no-repeat');
        origin = { x: left, y: top };
      } else if (paint) fill = paint.style;
    }
    if (fill === null && !isTransparent(style.backgroundColor)) {
      fill = fadeColor(
        inkColor(style.backgroundColor as string, style.color),
        fade,
      );
    }
    if (fill === null) continue;
    for (const part of list) {
      const inkless = inklessLayout(part.layout);
      if (!inkless) continue;
      ctx.save();
      ctx.beginPath();
      for (const r of part.rects) ctx.rect(r.x, r.y, r.width, r.height);
      ctx.clip();
      ctx.fillStyle = fill;
      if (origin) {
        // a pattern is placed from the origin of the space it fills
        ctx.translate!(origin.x, origin.y);
        inkless.draw(ctx, part.x - origin.x, part.y - origin.y);
      } else inkless.draw(ctx, part.x, part.y);
      ctx.restore();
    }
    picture?.surface.destroy?.();
  }
}

/** Whether any of a background's layers is an image, not a gradient. */
function imageLayered(style: ComputedStyle): boolean {
  if (style.backgroundImages) {
    return style.backgroundImages.some((image) => urlImageOf(image) !== null);
  }
  return !!style.backgroundImage;
}

/**
 * A box's background as `background-clip: text` shows it, where a layer is
 * an image: its colour and every layer painted as the box's own would be,
 * on a surface over `area`, the box's padding box or an inline box's runs
 * and its padding, with the box's own clips but the text. Null where no
 * surface or pattern is had. Before, a background image painted through
 * text drew nothing (WPT's clip-text-multiline-background-image).
 */
function clipTextPicture(
  ctx: PaintContext,
  clip: Box,
  area: Rect,
  options: PaintOptions,
): { surface: Offscreen; left: number; top: number } | null {
  if (!options.surface || !ctx.createPattern || !ctx.translate) return null;
  const left = Math.floor(area.x);
  const top = Math.floor(area.y);
  const w = Math.ceil(area.x + area.width) - left;
  const h = Math.ceil(area.y + area.height) - top;
  if (!(w > 0 && h > 0)) return null;
  if (w > RASTER_SIDE || h > RASTER_SIDE || w * h > RASTER_LIMIT) return null;
  const surface = options.surface(w, h);
  if (!surface) return null;
  const on = surface.getContext('2d') as PaintContext;
  const sub = onSurface(options, left, top, w, h);
  const style = throughNoText(clip.style);
  const frame: Frame =
    clip.kind === 'inline'
      ? {
          x: area.x - options.originX,
          y: area.y - options.originY,
          width: area.width,
          height: area.height,
          captionTop: 0,
          captionBottom: 0,
          borderTop: 0,
          borderRight: 0,
          borderBottom: 0,
          borderLeft: 0,
          style,
          level: clip,
        }
      : {
          x: clip.x,
          y: clip.y,
          width: clip.width,
          height: clip.height,
          captionTop: clip.captionTop,
          captionBottom: clip.captionBottom,
          borderTop: clip.borderTop,
          borderRight: clip.borderRight,
          borderBottom: clip.borderBottom,
          borderLeft: clip.borderLeft,
          padTop: clip.padTop,
          padRight: clip.padRight,
          padBottom: clip.padBottom,
          padLeft: clip.padLeft,
          style,
          level: clip,
        };
  paintLayers(on, frame, sub, frameImages(on, frame, sub));
  return { surface, left, top };
}

/** A style whose background is painted as a box's, not through its text:
 *  what `clipTextPicture` paints the layers with. */
function throughNoText(style: ComputedStyle): ComputedStyle {
  let out = NO_TEXT_CLIP.get(style);
  if (!out) {
    out = Object.create(style) as ComputedStyle;
    out.backgroundClipText = false;
    NO_TEXT_CLIP.set(style, out);
  }
  return out;
}

const NO_TEXT_CLIP = new WeakMap<ComputedStyle, ComputedStyle>();

/** The shadows one stretch of a layout's text casts, the colour its
 *  `currentColor` is, and how much the inline boxes around the text fade
 *  them (`textFade`). */
interface Cast {
  shadows: BoxShadow[];
  color: string;
  fade: number;
}

/**
 * The shadows text casts (CSS Text Decoration 3, 4), under it and its
 * underline: a layout drawn again for each shadow, the last first, as
 * `fillShadow` draws a box's — clear of the window to the left, the
 * shadow offset back by as much — so that only the shadow lands. The
 * engines draw a layout's glyphs in its runs' own colours, and a copy in a
 * shadow's would be another layout. One whose runs do not all cast the
 * same shadows draws each stretch's clipped to it, a line at a time.
 */
function paintTextShadows(
  ctx: PaintContext,
  lines: LineBox[],
  options: PaintOptions,
  /** What of the lines another part of them paints (`LinePart`). */
  skip?: ReadonlySet<unknown>,
  /** The block whose lines these are, whose decorations cast the text's
   *  shadows as its glyphs do; none for the glyphs alone. */
  paragraph?: Box,
): void {
  if (!('shadowBlur' in ctx) || !ctx.save || !ctx.restore) return;
  const dx = options.originX;
  const dy = options.originY;
  // each text's decorations, drawn in each of its shadows with its glyphs
  const rules = paragraph
    ? ruleCasters(ctx, paragraph, lines, options, skip)
    : null;
  const whole = new Set<unknown>();
  for (const line of lines) {
    for (const text of line.texts) {
      if (skip?.has(text)) continue;
      const layout = text.layout;
      const top = text.drawY + dy;
      if (top < -COORD_LIMIT || top + layout.height > COORD_LIMIT) continue;
      const cast = castOf(text);
      if (cast === null) continue;
      const left = text.drawX + dx;
      if (cast !== MIXED) {
        // every run casts the same: the layout's once for each shadow, in
        // each column its lines are in
        const rows = columned.any ? COLUMN_ROWS.get(text) : undefined;
        if (whole.has(rows ?? layout)) continue;
        whole.add(rows ?? layout);
        const clipped =
          rows !== undefined && clipToRows(ctx, text, rows, left, top);
        castShadows(
          ctx,
          options,
          text,
          left,
          top,
          cast,
          null,
          rules?.get(rows ?? layout),
        );
        if (clipped) ctx.restore();
        continue;
      }
      const natural = layout.lines[text.layoutLine];
      if (!natural || !text.spans.boxAt) continue;
      const own = rules?.get(text);
      for (const [stretch, from, to, runs] of stretchesOf(text, natural)) {
        castShadows(
          ctx,
          options,
          // ntk's layout is drawn with the stretch's runs alone, which cut
          // no glyph that hangs past them; any other is clipped to them
          ownLayout(layout)
            ? { ...text, layout: ofRuns(layout, natural, runs) }
            : text,
          left,
          top,
          stretch,
          {
            x: left + natural.x + from,
            y: text.drawY + dy + natural.y,
            width: to - from,
            height: natural.height,
          },
          own,
        );
      }
    }
  }
}

/** Whether a run draws a decoration of its own. */
function runDecorated(run: { span?: unknown }): boolean {
  const span = run.span as
    { underline?: unknown; strike?: unknown; overline?: unknown } | undefined;
  return !!(span && (span.underline || span.strike || span.overline));
}

/** A layout whose runs do not all cast the same shadows. */
const MIXED: Cast = { shadows: [], color: '', fade: 1 };

/** What a layout's runs cast: null for none, the one cast of all of them,
 *  or `MIXED`. Kept by the map of its runs to their boxes, which is its
 *  paragraph's own — not by the layout, which another paragraph of the same
 *  runs may share, casting other shadows or none, since a shadow is no
 *  field of a run — until a restyle in place changes what its boxes cast
 *  (`forgetCasts`). */
const CASTS = new WeakMap<object, Cast | null>();

/** A restyle in place (a `:hover`, a frame of an animation) has given the
 *  boxes of a layout's runs new styles, which may cast other shadows, in
 *  another colour or faded otherwise: the layout's cast is asked again. */
export function forgetCasts(spans: object): void {
  CASTS.delete(spans);
}

function castOf(text: LineText): Cast | null {
  const layout = text.layout;
  if (CASTS.has(text.spans)) return CASTS.get(text.spans)!;
  let cast: Cast | null | undefined;
  const boxAt = text.spans.boxAt;
  for (const natural of layout.lines) {
    for (const run of natural.runs) {
      // a spacer, or a bidi control, is no one's text and draws nothing
      const box = boxAt?.call(text.spans, run.start);
      if (!box) continue;
      const shadows = box.style.textShadow;
      const next = shadows
        ? { shadows, color: box.style.color, fade: textFade(box) }
        : null;
      if (cast === undefined) cast = next;
      else if (!sameCast(cast, next)) cast = MIXED;
      if (cast === MIXED) break;
    }
    if (cast === MIXED) break;
  }
  CASTS.set(text.spans, cast ?? null);
  return cast ?? null;
}

function sameCast(a: Cast | null, b: Cast | null): boolean {
  return (
    a === b ||
    (!!a &&
      !!b &&
      a.shadows === b.shadows &&
      a.color === b.color &&
      a.fade === b.fade)
  );
}

/** The stretches of one line of a layout that cast shadows: each cast,
 *  where along the line its runs start and end, and those runs. */
function stretchesOf(
  text: LineText,
  natural: LineText['layout']['lines'][number],
): [Cast, number, number, LaidOutRun[]][] {
  const out: [Cast, number, number, LaidOutRun[]][] = [];
  for (const run of natural.runs) {
    const box = text.spans.boxAt!.call(text.spans, run.start);
    if (!box?.style.textShadow) continue;
    const cast = {
      shadows: box.style.textShadow,
      color: box.style.color,
      fade: textFade(box),
    };
    const last = out[out.length - 1];
    if (last && sameCast(last[0], cast) && Math.abs(last[2] - run.x) < 0.5) {
      last[2] = Math.max(last[2], run.x + run.width);
      last[3].push(run);
    } else out.push([cast, run.x, run.x + run.width, [run]]);
  }
  return out;
}

/**
 * Whether a context casts a shadow from what it draws, its colour's alpha
 * and all, rather than from the coverage alone, as ntk's does and a
 * browser casts a text's — so that `color: transparent` with a
 * `text-shadow` is blurred text there. The native contexts (`scalesText`)
 * are the first: on macOS, text in a transparent colour casts no shadow,
 * and a run faded by the inline boxes around it (`fadeRun`) casts one
 * faded as much already. Windows' is taken to cast as macOS's does, and
 * has not been tried.
 */
function castsFromInk(ctx: PaintContext): boolean {
  return ctx.scalesText === true;
}

/** A layout's shadows, drawn where `left` and `top` put it, each clipped to
 *  `stretch` where the layout's runs do not all cast them: the glyphs of a
 *  layout that is ntk's are the stretch's alone, and only the rules, which
 *  are the line's, are clipped. */
function castShadows(
  ctx: PaintContext,
  options: PaintOptions,
  text: LineText,
  left: number,
  top: number,
  cast: Cast,
  stretch: { x: number; y: number; width: number; height: number } | null,
  /** The decorations drawn with the glyphs, moved by as much
   *  (`ruleCasters`). */
  rules?: (dx: number, dy: number) => void,
): void {
  if (cast.fade <= 0) return;
  // faded by the inline boxes around the text, as its glyphs are — which
  // a context that casts from what it draws has done already
  const fade = castsFromInk(ctx) ? 1 : cast.fade;
  const layout = text.layout;
  // clear of the window: the far end of its furthest line, which a line
  // `text-align` moves in from the layout's left reaches past its width,
  // at the window's left
  let right = layout.width;
  for (const natural of layout.lines) {
    right = Math.max(right, natural.x + natural.width);
  }
  for (let i = cast.shadows.length - 1; i >= 0; i -= 1) {
    const s = cast.shadows[i];
    ctx.save!();
    const own = ownLayout(layout);
    // where the stretch's shadow falls, and no more: the stretch moved by
    // the offset, and its blur. Taken with the stretch itself, the next
    // stretch's clip took in the shadow the last glyph before it casts
    // across it, drawn in the next stretch's colour (WPT's
    // decorations-multiple-zorder)
    const clip = (): void => {
      if (!stretch || !ctx.beginPath || !ctx.rect || !ctx.clip) return;
      const reach = shadowReach(s.blur);
      const x = stretch.x + s.x - reach;
      const right = stretch.x + s.x + stretch.width + reach;
      ctx.beginPath();
      if (own) {
        // the line's rules, on whole pixels, as they are drawn, to the one
        // past where they end: cut at a fraction of one, an overline over
        // its line's top was cast faint
        const from = Math.round(x);
        const far = COORD_LIMIT;
        ctx.rect(from, -far, Math.ceil(right) - from, 2 * far);
      } else {
        const y = stretch.y + s.y - reach;
        ctx.rect(x, y, right - x, stretch.height + 2 * reach);
      }
      ctx.clip();
    };
    const color = fadeColor(inkColor(s.color, cast.color), fade);
    // A hard shadow is the glyphs again in its colour, moved: cast, their
    // coverage was one mask, which two glyphs' edges on a pixel came to a
    // level from the glyphs drawn there, and each run was set on a whole
    // pixel from the first, where the glyphs keep its fraction of one
    const hard = own && s.blur <= 0;
    if (hard) inColour(layout, color).draw(ctx, left + s.x, top + s.y);
    if (!hard || rules) {
      if (!own) clip();
      ctx.shadowColor = color;
      // CoreGraphics casts no shadow with no blur at all: a hard one is one
      // blurred too little to see
      const move = aside(
        options.matrix,
        left,
        top,
        left + right,
        top + layout.height,
        s.x,
        s.y,
        s.blur > 0 ? s.blur : 0.01,
      );
      ctx.shadowBlur = move.blur;
      ctx.shadowOffsetX = move.offsetX;
      ctx.shadowOffsetY = move.offsetY;
      if (!hard) layout.draw(ctx, left + move.x, top + move.y);
      if (rules && own) clip();
      rules?.(move.x, move.y);
    }
    ctx.restore!();
  }
}

/**
 * What draws the decorations of the texts whose shadows are cast, by what
 * casts them: the layout (or the rows of it a column holds) where every run
 * casts the same, and the text where they do not. A shadow is of the glyphs
 * and their decorations together (CSS Text Decoration 3, 4), each shadow
 * whole under the next, so `castShadows` draws them in the shadow it draws
 * the glyphs in, clear of the window by as much.
 */
function ruleCasters(
  ctx: PaintContext,
  paragraph: Box,
  lines: LineBox[],
  options: PaintOptions,
  skip?: ReadonlySet<unknown>,
): Map<unknown, (dx: number, dy: number) => void> | null {
  let out: Map<unknown, (dx: number, dy: number) => void> | null = null;
  const scale = options.scale ?? 1;
  const state = ruleState();
  for (const line of lines) {
    for (const text of line.texts) {
      if (skip?.has(text)) continue;
      const natural = text.layout.lines[text.layoutLine];
      if (!natural?.runs.some(runDecorated)) continue;
      const cast = castOf(text);
      if (cast === null) continue;
      const key =
        cast === MIXED
          ? text
          : ((columned.any ? COLUMN_ROWS.get(text) : undefined) ?? text.layout);
      const before = out?.get(key);
      const draw = (dx: number, dy: number): void => {
        before?.(dx, dy);
        for (const rules of ['under', 'over'] as const) {
          paintTextRules(
            ctx,
            paragraph,
            lines,
            line,
            text,
            options.originX + dx,
            options.originY + dy,
            scale,
            rules,
            state,
          );
        }
      };
      (out ??= new Map()).set(key, draw);
    }
  }
  return out;
}

/** One pass of the lines' run rules, `under` or `over` their glyphs. */
function paintRules(
  ctx: PaintContext,
  /** The block whose lines these are: the paragraph a rule's element
   *  starts and ends in, for its insets. */
  paragraph: Box,
  lines: LineBox[],
  dx: number,
  dy: number,
  scale: number,
  rules: 'under' | 'over',
  /** What of the lines another part of them paints (`LinePart`). */
  skip?: ReadonlySet<unknown>,
): void {
  const state = ruleState();
  for (const line of lines) {
    for (const text of line.texts) {
      if (skip?.has(text)) continue;
      paintTextRules(
        ctx,
        paragraph,
        lines,
        line,
        text,
        dx,
        dy,
        scale,
        rules,
        state,
      );
    }
  }
}

/** What a pass of rules keeps across its texts: whose each rule is and
 *  how far in it is drawn, where any element has said
 *  (`text-decoration-inset`): nothing is asked of a page that has not. */
interface RuleState {
  whole: Map<Box, number> | null;
  ranges: Map<Box, readonly [number, number]> | null;
  /** The elements that decorate each text box's text (`decoratingBoxes`). */
  setters: Map<Box, readonly Box[]>;
}

function ruleState(): RuleState {
  const seen = decorationInsetsSeen();
  return {
    whole: seen ? new Map<Box, number>() : null,
    ranges: seen ? new Map<Box, readonly [number, number]>() : null,
    setters: new Map(),
  };
}

/**
 * The elements that decorate each run of a text, the outermost first, where
 * any run has two or more: a run says one line of each kind, the innermost
 * element's, and an underlined word in an underlined paragraph is
 * underlined twice (CSS Text Decoration 3, 2.1). Null where none has, as
 * nearly no text has, and where a run's lines are not the ones its elements
 * set — moved to the other side of a vertical line (`sideRules`) — whose
 * runs are drawn as they say.
 */
function nestedSetters(
  text: LineText,
  runs: readonly LaidRun[],
  setters: Map<Box, readonly Box[]>,
): (readonly Box[])[] | null {
  let nested = false;
  const out: (readonly Box[])[] = [];
  for (const r of runs) {
    const box = runDecorated(r) ? text.spans.boxAt?.(r.start) : null;
    if (!box) {
      out.push([]);
      continue;
    }
    let boxes = setters.get(box);
    if (!boxes) setters.set(box, (boxes = decoratingBoxes(box)));
    out.push(boxes);
    if (boxes.length < 2) continue;
    nested = true;
    const sets = (line: string): boolean =>
      boxes!.some((b) => b.style.textDecorationLine.includes(line));
    if (
      !r.span!.underline === sets('underline') ||
      !r.span!.overline === sets('overline') ||
      !r.span!.strike === sets('line-through')
    ) {
      return null;
    }
  }
  return nested ? out : null;
}

/** The lines of a text's elements that its runs do not say, each with the
 *  element that sets it (`nestedSetters`); null where it has none. */
function coveredRules(
  text: LineText,
  runs: readonly LaidRun[],
  paragraph: Box,
): [TextRun, Box][] | null {
  const nested = nestedSetters(text, runs, new Map());
  if (!nested) return null;
  const out: [TextRun, Box][] = [];
  runs.forEach((run, i) => {
    for (let k = 0; k + 1 < nested[i].length; k += 1) {
      out.push([rulesOf(run, nested[i], k, text, paragraph), nested[i][k]]);
    }
  });
  return out;
}

/**
 * The lines the `k`th of the elements that decorate a run draws through it.
 * Of a kind no element inside it sets they are the run's own, which has
 * what the element's font said of them (`collect`); of a kind one does, the
 * element's, faded as the run's are.
 */
function rulesOf(
  run: LaidRun,
  boxes: readonly Box[],
  k: number,
  text: LineText,
  paragraph: Box,
): TextRun {
  const out: TextRun = { text: '' };
  const box = boxes[k];
  if (!box) return out;
  const own = run.span!;
  const { style } = box;
  const lines = style.textDecorationLine;
  const covered = (line: string): boolean => {
    for (let i = k + 1; i < boxes.length; i += 1) {
      if (boxes[i].style.textDecorationLine.includes(line)) return true;
    }
    return false;
  };
  const again: Partial<ComputedStyle> = {
    // an `auto` thickness is of the font of the inline box the line is on:
    // the element's, or a block's around its paragraph's text (`decorate`)
    fontSize: box.kind === 'inline' ? style.fontSize : paragraph.style.fontSize,
  };
  if (lines.includes('underline')) {
    if (covered('underline')) {
      again.underline = style.underline;
      again.underlineStyle = style.underlineStyle;
      again.underlineThickness = style.underlineThickness;
      again.underlineOffset = style.underlineOffset;
    } else {
      out.underline = own.underline;
      out.underlineStyle = own.underlineStyle;
      out.underlineThickness = own.underlineThickness;
      out.underlineOffset = own.underlineOffset;
    }
  }
  if (lines.includes('overline')) {
    if (covered('overline')) {
      again.overline = style.overline;
      again.overlineStyle = style.overlineStyle;
      again.overlineThickness = style.overlineThickness;
      out.overlineAscent = OVERLINE_ASCENTS.get(style);
    } else {
      out.overline = own.overline;
      out.overlineStyle = own.overlineStyle;
      out.overlineThickness = own.overlineThickness;
      out.overlineAscent = own.overlineAscent;
    }
  }
  if (lines.includes('line-through')) {
    if (covered('line-through')) {
      again.lineThrough = style.lineThrough;
      again.lineThroughStyle = style.lineThroughStyle;
      again.lineThroughThickness = style.lineThroughThickness;
    } else {
      out.strike = own.strike;
      out.strikeStyle = own.strikeStyle;
      out.strikeThickness = own.strikeThickness;
    }
  }
  if (again.underline || again.overline || again.lineThrough) {
    const at = text.spans.boxAt?.(run.start);
    const rule: TextRun = { text: '' };
    ruleRun(rule, again as ComputedStyle);
    Object.assign(out, fadeRun(rule, at ? textFade(at) : 1), {
      text: '',
    });
  }
  return out;
}

/** One text's run rules, `under` or `over` its glyphs, its draw origin
 *  moved by `dx` and `dy`. */
function paintTextRules(
  ctx: PaintContext,
  paragraph: Box,
  lines: LineBox[],
  line: LineBox,
  text: LineText,
  dx: number,
  dy: number,
  scale: number,
  rules: 'under' | 'over',
  state: RuleState,
): void {
  const natural = text.layout.lines[text.layoutLine];
  if (!natural) return;
  const { whole: wholes, ranges, setters } = state;
  // the elements a run's lines are of, where it has more than one
  const nested = nestedSetters(text, natural.runs, setters);
  const insetsOf = (owner?: RuleInsets['owner']) =>
    wholes && ranges
      ? ruleInsets(
          text,
          paragraph,
          lines,
          wholes,
          ranges,
          scale,
          owner as ((r: LaidRun) => Box | null) | undefined,
        )
      : undefined;
  const spaces = paragraph.style.passiveInherited
    ? passiveValue(
        paragraph.style.passiveInherited,
        'text-decoration-skip-spaces',
      )
    : 'start end';
  const shifted = SHIFTED_LINES.has(line);
  // the glyphs' ink, where an underline leaves it out: a rule a raise
  // moved is that much further down the glyphs than its line says
  const gapsAt = (drop: number): InkGaps | undefined =>
    rules === 'under'
      ? (top, thickness, first, last) =>
          skipsInk(textBoxIn(text, first.start, last.end) ?? paragraph)
            ? inkGapsOf(natural, top + drop, thickness)
            : null
      : undefined;
  for (const whole of [natural, trailOf(text, natural)]) {
    if (!whole) continue;
    const laid =
      whole === natural
        ? skippingSpaces(
            text,
            natural,
            spaces,
            lineEnds(line, text),
            paragraph.style.whiteSpace !== 'normal' &&
              paragraph.style.whiteSpace !== 'nowrap' &&
              paragraph.style.whiteSpace !== 'pre-line',
          )
        : whole;
    const paint = (
      of: LaidLine,
      drop: number,
      owner?: RuleInsets['owner'],
    ): void =>
      paintRunRules(
        ctx,
        of,
        text.drawX + dx,
        text.drawY + dy + drop,
        scale,
        rules,
        insetsOf(owner),
        gapsAt(drop),
      );
    if (!nested) {
      paint(laid, shifted ? ruleDrop(text) : 0);
      continue;
    }
    // each element's lines a pass of their own, the outermost's under the
    // rest: where it has its baseline, and inset at its own ends
    const boxesAt = (r: LaidRun): readonly Box[] => {
      const box = runDecorated(r) ? text.spans.boxAt?.(r.start) : null;
      return (box && setters.get(box)) || [];
    };
    const deep = nested.reduce((most, b) => Math.max(most, b.length), 0);
    for (let k = 0; k < deep; k += 1) {
      const owner = (r: LaidRun): Box | null => boxesAt(r)[k] ?? null;
      // a text raised apart is in one box, whose elements all its runs have
      const setter = shifted ? nested.find((b) => b[k])?.[k] : undefined;
      paint(
        {
          ...laid,
          runs: laid.runs.map((r) => ({
            ...r,
            span: rulesOf(r, boxesAt(r), k, text, paragraph),
          })),
        },
        shifted ? ruleDrop(text, setter) : 0,
        // by the run as the text has it, whose span says it is decorated
        (r) => owner(laid.runs.find((o) => o.start === r.start) ?? r),
      );
    }
  }
}

/** Whether the underline under a text box's glyphs leaves them out
 *  (`text-decoration-skip-ink`, CSS Text Decoration 4): `auto`, the initial
 *  value, and `all`, as the text's own style has it, which is its element's
 *  or a `::marker`'s. */
function skipsInk(box: Box): boolean {
  const passive = box.style.passiveInherited;
  return (
    !passive || passiveValue(passive, 'text-decoration-skip-ink') !== 'none'
  );
}

/** The first text box of a text's between two offsets of its layout: past
 *  what is no box's, the bidi control a marker is isolated in. */
function textBoxIn(text: LineText, from: number, to: number): Box | null {
  const boxAt = text.spans.boxAt;
  if (!boxAt) return null;
  for (let at = from; at < to; at += 1) {
    const box = boxAt.call(text.spans, at);
    if (box) return box;
  }
  return null;
}

/** How far an underline stays from the ink it leaves out, as a multiple of
 *  its thickness, and the most it is in pixels. */
const INK_CLEARANCE = 1;
const INK_CLEARANCE_MAX = 13;

/** What each line's underline leaves out, by the band it crosses: kept
 *  for the line's life, so a repaint asks the engine nothing again. */
const INK_GAPS = new WeakMap<object, Map<string, readonly number[] | null>>();

/**
 * The stretches across a line of a layout an underline `thickness` thick
 * whose top is `top` down it leaves out for the glyphs it would cross, in
 * the layout's coordinates, a start and an end each; null where nothing is
 * crossed, or the line's runs carry no glyphs to work it out from, which
 * draws the rule unbroken. Kept by line and band (`INK_GAPS`), so a repaint
 * asks nothing, and worked out from each glyph's own ink across the band
 * (`lineGaps`), which a new layout of known text costs lookups. A layout
 * read whole, which an engine whose runs carry no glyphs would need, is
 * some 0.75 ms a paragraph of links at every new width: such a line's rule
 * is drawn unbroken, as it was.
 */
function inkGapsOf(
  line: InkLine,
  top: number,
  thickness: number,
): readonly number[] | null {
  let kept = INK_GAPS.get(line);
  const key = `${top} ${thickness}`;
  const known = kept?.get(key);
  if (known !== undefined) return known;
  if (!kept) INK_GAPS.set(line, (kept = new Map()));
  const gaps = lineGaps(line, top, thickness) ?? null;
  kept.set(key, gaps);
  return gaps;
}

/** A line as `lineGaps` reads it: each run's glyphs where its engine hands
 *  them over, as ntk's does, with the face that outlines them. */
interface InkLine {
  x: number;
  baseline: number;
  runs: readonly {
    x: number;
    run?: unknown;
  }[];
}

/** A run's glyphs and the face they are in, as ntk shapes them: an id and
 *  the advance and offsets each is placed by. Structural. */
interface GlyphRun {
  font: {
    outline(glyphId: number, size: number): readonly ArrayLike<number>[];
  };
  size: number;
  glyphs: readonly { id: number; ax: number; dx: number; dy: number }[];
}

function glyphRunOf(run: unknown): GlyphRun | null {
  const r = run as Partial<GlyphRun> | null | undefined;
  return r &&
    Array.isArray(r.glyphs) &&
    typeof r.size === 'number' &&
    typeof r.font?.outline === 'function'
    ? (r as GlyphRun)
    : null;
}

/**
 * A line's gaps from its glyphs: each glyph's ink across the band, from its
 * outline (`glyphInk`), placed where the engine draws the glyph — the run's
 * place, its pen moved by each advance and the glyph by its offsets, as
 * ntk's `draw` and `coverage` place them — widened by the clearance and
 * joined where they meet. Undefined where a run carries no glyphs, as
 * CoreText's and DirectWrite's carry none: the rule is drawn unbroken.
 */
function lineGaps(
  line: InkLine,
  top: number,
  thickness: number,
): readonly number[] | null | undefined {
  const runs: GlyphRun[] = [];
  for (const r of line.runs) {
    const run = glyphRunOf(r.run);
    if (!run) return undefined;
    runs.push(run);
  }
  // the rows the rule is drawn on, which it is drawn rounded to
  const y0 = Math.round(top);
  const clear = Math.min(INK_CLEARANCE * thickness, INK_CLEARANCE_MAX);
  const spans: number[] = [];
  for (let k = 0; k < runs.length; k += 1) {
    const run = runs[k];
    let pen = line.x + line.runs[k].x;
    for (const g of run.glyphs) {
      const gx = pen + g.dx;
      const gy = line.baseline - g.dy;
      pen += g.ax;
      const ink = glyphInk(run.font, run.size, g.id, y0 - gy, thickness);
      for (let i = 0; i < ink.length; i += 2) {
        spans.push(gx + ink[i] - clear, gx + ink[i + 1] + clear);
      }
    }
  }
  return joined(spans);
}

/** Stretches, a start and an end each, sorted and joined where they meet;
 *  null for none. */
function joined(spans: number[]): readonly number[] | null {
  if (!spans.length) return null;
  const order: number[] = [];
  for (let i = 0; i < spans.length; i += 2) order.push(i);
  order.sort((a, b) => spans[a] - spans[b]);
  const out: number[] = [];
  for (const i of order) {
    const from = spans[i];
    const to = spans[i + 1];
    if (out.length && from <= out[out.length - 1]) {
      out[out.length - 1] = Math.max(out[out.length - 1], to);
    } else {
      out.push(from, to);
    }
  }
  return out;
}

/** What each face's glyphs cross of a band, by size, glyph and band. */
const GLYPH_INK = new WeakMap<object, Map<string, readonly number[]>>();

/** How finely a band's place on a glyph is told apart: a quarter of a
 *  pixel, since a line's baseline falls anywhere within one. */
const BAND_STEP = 4;

/**
 * Where a glyph's outline crosses the band from `from` down `thickness`,
 * from its origin on the baseline, down positive: for each of its contours
 * that reaches the band, the extent across of the parts of its edges inside
 * it, joined where they meet. Worked out once for a face, a size, a glyph
 * and a band; nothing is rasterized.
 */
function glyphInk(
  font: GlyphRun['font'],
  size: number,
  glyph: number,
  from: number,
  thickness: number,
): readonly number[] {
  const a = Math.round(from * BAND_STEP) / BAND_STEP;
  const b = a + thickness;
  let kept = GLYPH_INK.get(font);
  if (!kept) GLYPH_INK.set(font, (kept = new Map()));
  const key = `${size} ${glyph} ${a} ${thickness}`;
  const known = kept.get(key);
  if (known) return known;
  const spans: number[] = [];
  for (const poly of font.outline(glyph, size)) {
    let lo = Infinity;
    let hi = -Infinity;
    const n = poly.length;
    for (let i = 0; i < n; i += 2) {
      const x0 = poly[i];
      const y0 = poly[i + 1];
      const x1 = poly[(i + 2) % n];
      const y1 = poly[(i + 3) % n];
      if ((y0 < a && y1 < a) || (y0 > b && y1 > b)) continue;
      // the part of the edge inside the band
      const dy = y1 - y0;
      let t0 = 0;
      let t1 = 1;
      if (dy !== 0) {
        const ta = (a - y0) / dy;
        const tb = (b - y0) / dy;
        t0 = Math.max(0, Math.min(ta, tb));
        t1 = Math.min(1, Math.max(ta, tb));
        if (t0 > t1) continue;
      }
      const xa = x0 + (x1 - x0) * t0;
      const xb = x0 + (x1 - x0) * t1;
      lo = Math.min(lo, xa, xb);
      hi = Math.max(hi, xa, xb);
    }
    if (lo <= hi) spans.push(lo, hi);
  }
  const ink = joined(spans) ?? [];
  kept.set(key, ink);
  return ink;
}

/** Whether a text is at its line's start, and at its end, by where in the
 *  document each text is: no text but spaces before it on the line, and
 *  none after it, since the spaces at a line's ends are one run whichever
 *  elements they are in. */
function lineEnds(line: LineBox, text: LineText): readonly [boolean, boolean] {
  let first = true;
  let last = true;
  for (const other of line.texts) {
    if (other === text) continue;
    if (other.textStart < text.textStart && !allSpaces(other)) first = false;
    if (other.textEnd > text.textEnd && !allSpaces(other)) last = false;
  }
  return [first, last];
}

/** Whether all a text's fragment holds is white space. */
function allSpaces(text: LineText): boolean {
  const natural = text.layout.lines[text.layoutLine];
  const all = layoutTextOf(text.layout);
  if (!natural || all === null) return false;
  const chars = all.slice(natural.start, natural.end);
  for (const ch of chars) if (!SKIPPED_SPACE.test(ch)) return false;
  return true;
}

/** White space a document's white-space rules collapse. */
const COLLAPSIBLE = /[ \t\n\r]/;

/** A white space character, of any of Unicode's kinds. */
const SKIPPED_SPACE = /\s/u;

/**
 * A line's runs as `text-decoration-skip-spaces` leaves them to be ruled
 * (CSS Text Decoration 4, 2.4): cut to the stretches between the spaces it
 * skips — those at the line's start and its end for `start` and `end`,
 * every one for `all` — so the rules are drawn under what is between them
 * alone. The line as it was where it skips none, or none is there.
 */
function skippingSpaces(
  text: LineText,
  line: LineText['layout']['lines'][number],
  skip: string,
  /** Whether this text starts its line and whether it ends it: a line of
   *  several texts skips the spaces at its own ends, and none between. */
  ends: readonly [boolean, boolean],
  /** Whether the text keeps its spaces (`white-space: pre` and its
   *  kin). */
  keepsSpaces: boolean,
): LineText['layout']['lines'][number] {
  if (skip === 'none') return line;
  if (skip !== 'all' && !ends[0] && !ends[1]) return line;
  const all = layoutTextOf(text.layout);
  if (all === null) return line;
  // a space, a tab or a line feed white space collapses is the line
  // breaker's: at a line's ends it hangs, and draws no rule there already
  const kept = keepsSpaces;
  const skips = (ch: string, at: number, length: number): boolean =>
    SKIPPED_SPACE.test(ch) &&
    (kept || !COLLAPSIBLE.test(ch) || (at > 0 && at < length - 1));
  const from = line.start;
  const to = line.end;
  const chars = all.slice(from, to);
  if (![...chars].some((ch, k) => skips(ch, k, chars.length))) return line;
  const start = skip === 'all' || (ends[0] && skip.includes('start'));
  const end = skip === 'all' || (ends[1] && skip.includes('end'));
  // the spaces skipped, in code units of the layout's text
  const skipped: number[] = [];
  if (skip === 'all') {
    for (let k = 0; k < chars.length; k += 1) {
      if (skips(chars[k], k, chars.length)) skipped.push(from + k);
    }
  } else {
    // past every space at the ends, skipping those it may
    let a = 0;
    let b = chars.length;
    if (start) {
      for (; a < b && SKIPPED_SPACE.test(chars[a]); a += 1) {
        if (skips(chars[a], a, chars.length)) skipped.push(from + a);
      }
    }
    if (end) {
      for (; b > a && SKIPPED_SPACE.test(chars[b - 1]); b -= 1) {
        if (skips(chars[b - 1], b - 1, chars.length)) {
          skipped.push(from + b - 1);
        }
      }
    }
  }
  if (!skipped.length) return line;
  // where each is across the line, from the layout's origin: between the
  // caret's place before it and after it, which the engine asks in code
  // points — one space at a time, since in text of both directions the
  // ends of a stretch of them are no ends of the line's
  const point = (unit: number): number => Array.from(all.slice(0, unit)).length;
  const holes = skipped.map((unit) => {
    // a caret's place is the layout's, and a run's the line's
    const x1 = text.layout.caretPosition(point(unit)).x - line.x;
    const x2 = text.layout.caretPosition(point(unit + 1)).x - line.x;
    return [Math.min(x1, x2), Math.max(x1, x2)] as const;
  });
  let runs: (typeof line.runs)[number][] = line.runs.slice();
  for (const [x1, x2] of holes) {
    if (!(x2 > x1)) continue;
    const next: typeof runs = [];
    for (const run of runs) {
      const a = run.x;
      const b = run.x + run.width;
      if (x2 <= a || x1 >= b) {
        next.push(run);
        continue;
      }
      if (x1 > a) next.push({ ...run, width: x1 - a });
      if (x2 < b) next.push({ ...run, x: x2, width: b - x2 });
    }
    runs = next;
  }
  return { ...line, runs };
}

/**
 * How far past its text at the most a negative `text-decoration-inset`
 * draws a text's rules, for its ink (`boundsOf`): each decorating box's
 * inset that is less than nothing, a percentage of it taken of every line
 * of the paragraph together, which is as long as its element can be in
 * it, so the reach is never short of where the paint draws the rule
 * (`ruleInsets`). Nothing where no inset is negative.
 */
function insetReach(
  text: LineText,
  runs: readonly { start: number }[],
  lines: readonly LineBox[],
): number {
  let reach = 0;
  let base = -1;
  const seen = new Set<Box>();
  for (const run of runs) {
    const at = text.spans.boxAt?.(run.start) ?? null;
    if (!at) continue;
    for (const box of decoratingBoxes(at)) {
      if (seen.has(box)) continue;
      seen.add(box);
      const value = box.style.textDecorationInset;
      if (!value || value === NO_DECORATION_INSET || isAutoInset(value)) {
        continue;
      }
      if (base < 0) {
        base = box.padLeft + box.padRight + box.borderLeft + box.borderRight;
        for (const line of lines) base += line.width;
      }
      for (const side of value) {
        reach = Math.max(reach, -resolve(side, base), -resolve(side, 0));
      }
    }
  }
  return reach;
}

/**
 * The element whose underline or line through a box's text is drawn with:
 * the nearest around it that sets that line (`decorate`), up to a box that
 * takes none from above, through blocks, which do. A text box shares its
 * element's style, so the walk starts above it, or each text of an element
 * would be one of its own.
 */
function decoratingBox(box: Box | null, line: string): Box | null {
  for (let at = box?.kind === 'text' ? box.parent : box; at; at = at.parent) {
    const style = at.style;
    if (style.textDecorationLine.split(' ').includes(line)) return at;
    if (
      style.float !== 'none' ||
      style.position === 'absolute' ||
      style.position === 'fixed' ||
      style.display === 'inline-block' ||
      style.display === 'inline-table' ||
      style.display === 'inline-flex'
    ) {
      return null;
    }
  }
  return null;
}

/**
 * How a text's rules are inset (CSS Text Decoration 4, 2.6): each stretch
 * is its element's (`decoratingBox`), and is drawn in from that element's
 * start where it holds the element's first character in the paragraph
 * and from its end where it holds its last there — at every one of its
 * lines' ends where the element's `box-decoration-break` is `clone`. A
 * block in an element, or one around a paragraph that its rule reaches,
 * ends a paragraph, as Chrome has it: each part of `<u>a<div>b</div>c</u>`
 * is inset at both ends. A percentage is of the element's inline size in
 * the paragraph: its text, all of its stretches the paragraph's lines hold
 * where it is sliced over them (`whole`, worked out once), and an inline
 * box's own padding and borders. `auto` is half the rule's thickness,
 * between one pixel and two (`autoInsetLength`), which is what Chrome draws.
 */
function ruleInsets(
  text: LineText,
  paragraph: Box,
  lines: readonly LineBox[],
  whole: Map<Box, number>,
  ranges: Map<Box, readonly [number, number]>,
  scale: number,
  /** Whose a run's rule is, where it is not the innermost element's that
   *  sets such a line (`nestedSetters`). */
  setter?: (r: LaidRun) => Box | null,
): RuleInsets {
  const spans = text.spans;
  const word = (rule: RuleKind) =>
    rule === 'under'
      ? 'underline'
      : rule === 'over'
        ? 'overline'
        : 'line-through';
  const owner = (r: LaidRun, rule: RuleKind): Box | null =>
    setter
      ? setter(r)
      : decoratingBox(spans.boxAt?.(r.start) ?? null, word(rule));
  return {
    owner,
    inset(first, last, width, rule, thickness) {
      const box = owner(first, rule);
      const value = box?.style.textDecorationInset;
      if (!box || !value || value === NO_DECORATION_INSET) return null;
      // its start and its end in this paragraph: a block in it, or a block
      // around it the rule is drawn into, ends one paragraph and starts
      // the next
      const inline = box.kind === 'inline';
      const clone = box.style.boxDecorationBreak === 'clone';
      const own = textRangeOf(box, ranges);
      const here = textRangeOf(paragraph, ranges);
      const from = Math.max(own[0], here[0]);
      const to = Math.min(own[1], here[1]);
      const starts = clone || spans.documentAt(first.start) <= from;
      const ends = clone || spans.documentAt(last.end) >= to;
      if (!starts && !ends) return null;
      if (isAutoInset(value)) {
        const by = autoInsetLength(thickness, scale);
        return [starts ? by : 0, ends ? by : 0];
      }
      // of the decorating box's inline size: its text in this paragraph —
      // on each line where it is cloned there — and an inline box's own
      // padding and borders
      const edges = inline
        ? box.padLeft + box.padRight + box.borderLeft + box.borderRight
        : 0;
      const base =
        edges +
        (clone || (starts && ends)
          ? width
          : wholeWidth(box, from, to, lines, whole));
      return [
        starts ? resolve(value[0], base) : 0,
        ends ? resolve(value[1], base) : 0,
      ];
    },
  };
}

/** Where an element's text is in the document's: from its first text
 *  box's start to its last's end, since an inline box keeps no range of its
 *  own; kept for the paint. */
function textRangeOf(
  box: Box,
  ranges: Map<Box, readonly [number, number]>,
): readonly [number, number] {
  const kept = ranges.get(box);
  if (kept) return kept;
  let from = Infinity;
  let to = -Infinity;
  const walk = (at: Box): void => {
    if (at.kind === 'text') {
      from = Math.min(from, at.textStart);
      to = Math.max(to, at.textEnd);
      return;
    }
    for (const child of at.children) walk(child);
  };
  walk(box);
  const range = from <= to ? ([from, to] as const) : ([0, 0] as const);
  ranges.set(box, range);
  return range;
}

/** How wide all of an element's text is on the lines a paint is handed,
 *  kept for the paint: the inline size a sliced inset's percentage is of. */
function wholeWidth(
  box: Box,
  from: number,
  to: number,
  lines: readonly LineBox[],
  whole: Map<Box, number>,
): number {
  const kept = whole.get(box);
  if (kept !== undefined) return kept;
  let sum = 0;
  for (const line of lines) {
    for (const text of line.texts) {
      const natural = text.layout.lines[text.layoutLine];
      if (!natural) continue;
      for (const r of natural.runs) {
        const at = text.spans.documentAt(r.start);
        if (at >= from && at < to) sum += r.width;
      }
    }
  }
  whole.set(box, sum);
  return sum;
}

/**
 * The lines a custom highlight's `text-decoration` draws (CSS Pseudo 4,
 * 3.6), over the stretch of each run it lights, the lowest priority's
 * first and a `::selection`'s last: its underline under the glyphs and its
 * line through over them, as the element's own are (`paintRules`), each
 * where the element's would be with the same style.
 */
function paintHighlightRules(
  ctx: PaintContext,
  lines: LineBox[],
  options: PaintOptions,
  dx: number,
  dy: number,
  rules: 'under' | 'over',
  skip?: ReadonlySet<unknown>,
): void {
  const lit = highlightOptions(options);
  // and the selection's, which is over them all
  const all = options.selectionStyler ? [...lit, options] : lit;
  if (!all.length) return;
  const scale = options.scale ?? 1;
  for (const each of all) {
    for (const line of lines) {
      for (const { text, laid } of highlightRuled(line, each, skip)) {
        // an underline leaves out the glyphs it crosses as the element's
        // own does, by the text's own `text-decoration-skip-ink`: drawn
        // unbroken, it ran through every descender the element's skipped
        const natural = text.layout.lines[text.layoutLine];
        const gaps: InkGaps | undefined =
          rules === 'under' && natural
            ? (top, thickness, first, last) => {
                const box = textBoxIn(text, first.start, last.end);
                return !box || skipsInk(box)
                  ? inkGapsOf(natural, top, thickness)
                  : null;
              }
            : undefined;
        paintRunRules(
          ctx,
          laid,
          text.drawX + dx,
          text.drawY + dy,
          scale,
          rules,
          undefined,
          gaps,
        );
      }
    }
  }
}

/** A highlight's decoration as a run's rules, faded as the text under it
 *  is: kept by the decoration's style, for each fade. */
const HIGHLIGHT_RULES = new WeakMap<ComputedStyle, Map<number, TextRun>>();
function highlightRun(style: ComputedStyle, fade: number): TextRun {
  let byFade = HIGHLIGHT_RULES.get(style);
  if (!byFade) HIGHLIGHT_RULES.set(style, (byFade = new Map()));
  let run = byFade.get(fade);
  if (!run) {
    run = {} as TextRun;
    ruleRun(run, style);
    byFade.set(fade, fadeRun(run, fade));
  }
  return run;
}

/** A stretch of a line's text a highlight lights, in its layout's code
 *  units, in the style it lights it in, faded as the boxes around it fade
 *  it (`selectionPieces`). */
interface LitPiece {
  text: LineText;
  natural: LineText['layout']['lines'][number];
  from: number;
  to: number;
  style: SelectionStyle;
  fade: number;
}

/** The stretches of a line's text a highlight lights, each in the style it
 *  lights it in, cut where it lights them as its band is
 *  (`selectedBands`). */
function litPieces(
  line: LineBox,
  options: PaintOptions,
  skip?: ReadonlySet<unknown>,
): LitPiece[] {
  const range = options.selection;
  if (!range || range.end <= range.start) return [];
  if (line.textEnd <= range.start || line.textStart >= range.end) return [];
  const out: LitPiece[] = [];
  for (const text of line.texts) {
    if (skip?.has(text)) continue;
    const natural = text.layout.lines[text.layoutLine];
    if (!natural) continue;
    const from = Math.max(range.start, text.textStart);
    const to = Math.min(range.end, text.textEnd);
    if (to <= from) continue;
    const pieces = range.skip?.length
      ? selectedPieces(from, to, range.skip)
      : [[from, to] as const];
    for (const [a, b] of pieces) {
      const lit = selectionPieces(
        text,
        natural,
        layoutOffsetOf(text, a),
        layoutOffsetOf(text, b, true),
        options.selectionStyler ?? null,
      );
      for (const piece of lit ?? []) {
        if (!piece.style || piece.fade <= 0) continue;
        out.push({
          text,
          natural,
          from: piece.from,
          to: piece.to,
          style: piece.style,
          fade: piece.fade,
        });
      }
    }
  }
  return out;
}

/**
 * The texts of a line a highlight decorates, each as its laid-out line
 * with only the stretches of its runs the highlight lights, carrying the
 * highlight's rules for their span.
 */
function highlightRuled(
  line: LineBox,
  options: PaintOptions,
  skip?: ReadonlySet<unknown>,
): { text: LineText; laid: LaidLine }[] {
  const byText = new Map<LineText, LaidRun[]>();
  for (const piece of litPieces(line, options, skip)) {
    const decoration = piece.style.decoration;
    if (!decoration) continue;
    const { text, natural } = piece;
    const span = highlightRun(decoration, piece.fade);
    const offsets = layoutOffsets(text.layout);
    let runs = byText.get(text);
    if (!runs) byText.set(text, (runs = []));
    for (const r of natural.runs) {
      const start = Math.max(piece.from, r.start);
      const end = Math.min(piece.to, r.end);
      if (end <= start) continue;
      const one = { ...natural, runs: [r] };
      for (const band of lineBands(text.layout, one, offsets, start, end)) {
        runs.push({
          ...r,
          x: band.x - natural.x,
          width: band.width,
          start,
          end,
          span,
        });
      }
    }
  }
  const out: { text: LineText; laid: LaidLine }[] = [];
  for (const [text, runs] of byText) {
    if (runs.length) {
      out.push({ text, laid: { ...text.layout.lines[text.layoutLine], runs } });
    }
  }
  return out;
}

/**
 * The shadows a custom highlight's `text-shadow` casts (CSS Pseudo 4,
 * 3.6), from the text it lights and under every glyph, the lowest
 * priority's first: on ntk from a copy of the layout with only that text
 * in it (`onlyOf`), so a glyph beside it casts none; anywhere else from the
 * layout, clipped to each band as far as its shadow falls, as a paragraph
 * whose runs cast unlike shadows is (`castShadows`).
 */
function paintHighlightShadows(
  ctx: PaintContext,
  lines: LineBox[],
  options: PaintOptions,
  skip?: ReadonlySet<unknown>,
): void {
  const lit = highlightOptions(options);
  if (!lit.length || !('shadowBlur' in ctx) || !ctx.save || !ctx.restore) {
    return;
  }
  const dx = options.originX;
  const dy = options.originY;
  for (const each of lit) {
    // each layout's pieces, by what they cast
    const casts = new Map<
      LineText['layout'],
      Map<string, { cast: Cast; text: LineText; pieces: LitPiece[] }>
    >();
    for (const line of lines) {
      for (const piece of litPieces(line, each, skip)) {
        const shadow = piece.style.shadow;
        if (!shadow) continue;
        const layout = piece.text.layout;
        let byCast = casts.get(layout);
        if (!byCast) casts.set(layout, (byCast = new Map()));
        const key = `${castKey(shadow)}|${piece.fade}`;
        let entry = byCast.get(key);
        if (!entry) {
          entry = {
            cast: {
              shadows: shadow.shadows,
              color: shadow.color,
              fade: piece.fade,
            },
            text: piece.text,
            pieces: [],
          };
          byCast.set(key, entry);
        }
        entry.pieces.push(piece);
      }
    }
    for (const [layout, byCast] of casts) {
      for (const { cast, text, pieces } of byCast.values()) {
        const left = text.drawX + dx;
        const top = text.drawY + dy;
        if (top < -COORD_LIMIT || top + layout.height > COORD_LIMIT) continue;
        if (ownLayout(layout)) {
          const only = { ...text, layout: onlyOf(layout, pieces) };
          castShadows(ctx, options, only, left, top, cast, null);
          continue;
        }
        // any other engine's laid out again with the text it does not light
        // transparent, which casts nothing (`recolour`): clipped to bands,
        // a glyph hanging past one cast half a shadow
        const unlit = options.recolour?.(layout, outsidePieces(pieces));
        if (unlit) {
          const only = { ...text, layout: unlit };
          castShadows(ctx, options, only, left, top, cast, null);
          continue;
        }
        for (const piece of pieces) {
          const natural = piece.natural;
          const offsets = layoutOffsets(layout);
          const each = piece.text;
          for (const band of lineBands(
            layout,
            natural,
            offsets,
            piece.from,
            piece.to,
          )) {
            castShadows(
              ctx,
              options,
              each,
              each.drawX + dx,
              each.drawY + dy,
              cast,
              {
                x: each.drawX + dx + band.x,
                y: each.drawY + dy + natural.y,
                width: band.width,
                height: natural.height,
              },
            );
          }
        }
      }
    }
  }
}

/** The text around some stretches of a layout's, transparent: what a
 *  layout laid out again in it (`recolour`) casts the stretches' shadows
 *  alone from. */
function outsidePieces(
  pieces: readonly { from: number; to: number }[],
): { from: number; to: number; color: string }[] {
  const sorted = [...pieces].sort((a, b) => a.from - b.from);
  const out: { from: number; to: number; color: string }[] = [];
  let at = 0;
  for (const p of sorted) {
    if (p.from > at) out.push({ from: at, to: p.from, color: 'transparent' });
    at = Math.max(at, p.to);
  }
  out.push({ from: at, to: Number.MAX_SAFE_INTEGER, color: 'transparent' });
  return out;
}

/** What a highlight's shadows are, as a key: two styles of the same
 *  shadows cast them once. */
const CAST_KEYS = new WeakMap<object, string>();
function castKey(shadow: { shadows: BoxShadow[]; color: string }): string {
  let key = CAST_KEYS.get(shadow);
  if (key === undefined) {
    key = `${JSON.stringify(shadow.shadows)}|${shadow.color}`;
    CAST_KEYS.set(shadow, key);
  }
  return key;
}

/**
 * The spaces a text ends on where its line goes on after them
 * (`LineText.trail`), as a line of one run to draw the decorations of: the
 * run they are the end of, as wide as they are, after the line's content.
 * The engine stripped them from the piece it laid out as a line, and a
 * link's underline stopped at its last letter, a space short of where a
 * browser draws it. Null where the text has none, or reads right to left.
 */
function trailOf<L extends LineText['layout']['lines'][number]>(
  text: LineText,
  natural: L,
): L | null {
  const last = trailMark(text, natural);
  if (!last) return null;
  return {
    ...natural,
    runs: [
      { ...last, x: natural.width, width: text.trail, span: text.trailRun },
    ],
  };
}

/** The run of a text's layout that the spaces it ends on are the end of
 *  (`LineText.trail`), where it has them: its last, or the one its
 *  `trailRun` was laid out as. Null where it has none, or reads right to
 *  left, whose spaces the engine hangs at the other end. */
function trailMark<L extends LineText['layout']['lines'][number]>(
  text: LineText,
  natural: L,
): L['runs'][number] | null {
  if (!text.trail || !text.trailRun) return null;
  const runs = natural.runs;
  let last = runs[runs.length - 1];
  for (let k = runs.length - 1; k >= 0; k -= 1) {
    if (runs[k].span === text.trailRun) {
      last = runs[k];
      break;
    }
  }
  if (!last || last.run?.direction === 'rtl') return null;
  return last;
}

/**
 * How far below a raised text its rules go: to the baseline of the element
 * that decorates it. `vertical-align` moves the text and not the lines an
 * element outside it draws through it, which stay on that element's
 * baseline (CSS Text Decoration 3, 2.1). `position: relative` moves both.
 * `setter` is that element where the text has several (`nestedSetters`).
 */
function ruleDrop(text: LineText, setter?: Box): number {
  const raise = TEXT_RAISES.get(text);
  if (!raise) return 0;
  if (setter) {
    return (
      raise - (setter.kind === 'inline' ? (BOX_RAISES.get(setter) ?? 0) : 0)
    );
  }
  const owner = text.spans.boxAt?.(text.layoutStart);
  for (let at = owner?.parent; at?.kind === 'inline'; at = at.parent) {
    if (at.style.textDecorationLine !== 'none') {
      return raise - (BOX_RAISES.get(at) ?? 0);
    }
  }
  return raise;
}

/**
 * The backgrounds and borders of the inline boxes on one line — a `<mark>`, a
 * padded `<span>`, a link set as a button — under the text, a fragment each:
 * from the ascent to the descent of the box's own face, with its vertical
 * padding and border beyond (CSS 2.1 10.6.1, 10.8.1, which is also why they
 * do not make the line taller), and across the box's text and atomics on
 * this line out to its padding and border where it starts or ends. Outer
 * boxes first, so a highlight shows behind a nested element's text too. A
 * run finds its element from its place in the document, as a click does.
 */
/** A `::first-line` background: behind all the line's content, across it,
 *  over its face's height from the baseline, as an inline box around the
 *  line's content would be painted. */
function paintLineBackground(
  ctx: PaintContext,
  line: LineBox,
  options: PaintOptions,
): void {
  const background = line.background!;
  let left = Infinity;
  let right = -Infinity;
  let baseline = line.y + line.baseline;
  const shifted = SHIFTED_LINES.has(line);
  for (const text of line.texts) {
    const natural = text.layout.lines[text.layoutLine];
    if (!natural) continue;
    // where the line has it, not where `position: relative` moved it or
    // `vertical-align` raised it
    const shift = shifted ? TEXT_SHIFTS.get(text) : undefined;
    const raise = shifted ? (TEXT_RAISES.get(text) ?? 0) : 0;
    const x = text.drawX - (shift?.x ?? 0) + natural.x;
    baseline = text.drawY - (shift?.y ?? 0) + raise + natural.baseline;
    left = Math.min(left, x);
    right = Math.max(right, x + natural.width);
  }
  for (const placed of line.atomics) {
    left = Math.min(left, placed.x - placed.box.marginLeft);
    right = Math.max(
      right,
      placed.x + placed.box.width + placed.box.marginRight,
    );
  }
  if (!(right > left)) return;
  const top = baseline - background.ascent;
  const frame: Frame = {
    x: left,
    y: top,
    width: right - left,
    height: baseline + background.descent - top,
    captionTop: 0,
    captionBottom: 0,
    borderTop: 0,
    borderBottom: 0,
    borderLeft: 0,
    borderRight: 0,
    style: background.style,
  };
  // its images as well as its colour and gradients: with no painter of
  // images, a `::first-line`'s `background-image` drew nothing (WPT's
  // background-image-first-line)
  paintLayers(ctx, frame, options, frameImages(ctx, frame, options));
}

/**
 * The fragments of the decorated inline boxes on a line: how far across it
 * each reaches, its border box, and whether the box opens or closes on it.
 * Where the line holds text `position: relative` moved, taken where the
 * text was: a fragment is moved by its own box's offset.
 *
 * A box is more than one fragment on a line where bidi reordering puts
 * what is not the box's between parts of it (CSS 2.1 9.10): a letter of
 * another element, an atomic, another element's edge. Its parts are one
 * fragment wherever nothing else comes between them, whatever room is
 * between them — a space it hangs, a box of its own inside it — so a line
 * that reads one way has one fragment of each box, as it always had.
 */
function fragmentsOn(
  line: LineBox,
  /** Whether to say where in the line's order each fragment starts
   *  (`InlineFragment.first`). */
  places = false,
): Map<Box, InlineFragment[]> | null {
  /** What is on the line, where, and which decorated boxes it is in. */
  const marks: {
    left: number;
    right: number;
    boxes: readonly Box[];
    /** An edge's own box, whose fragment it opens or closes. */
    edge?: EdgePlacement;
    /** Its text's or atomic's place on the line (`placesOn`). */
    place?: number;
    /** Where it is in the line's logical order: the index of its text, or
     *  of the text an atomic is before, and its first character in that
     *  text's layout (-1 for an atomic) (`InlineFragment.at`). */
    t?: number;
    c?: number;
  }[] = [];
  const shifted = SHIFTED_LINES.has(line);
  const atomics = line.atomics;
  let before = 0;
  for (let i = 0; i < line.texts.length; i += 1) {
    const text = line.texts[i];
    const natural = text.layout.lines[text.layoutLine];
    const boxAt = text.spans.boxAt;
    if (places)
      while (before < atomics.length && atomics[before].before <= i)
        before += 1;
    const place = places ? i + before : undefined;
    if (!natural || !boxAt) continue;
    const shift = shifted ? TEXT_SHIFTS.get(text) : undefined;
    const x = text.drawX - (shift?.x ?? 0) + natural.x;
    for (const run of natural.runs) {
      const owner = boxAt.call(text.spans, run.start);
      if (!owner) continue;
      // Within the line: a space a line ends on hangs past it, and CoreText
      // keeps it in the run it ends even where the line's width does not.
      const left = Math.max(x, x + run.x);
      const right = Math.min(x + natural.width, x + run.x + run.width);
      if (right <= left) continue;
      marks.push({
        left,
        right,
        boxes: decoratedAncestors(owner),
        place,
        t: i,
        c: run.start,
      });
    }
    // and the collapsible spaces it ends on where the line goes on after
    // them (`LineText.trail`), which the engine stripped from the piece it
    // laid out as a line: they take room, and are their box's, under its
    // background as under its underline (`trailOf`)
    const trail = trailMark(text, natural);
    if (trail) {
      const owner = boxAt.call(text.spans, trail.start);
      if (owner) {
        marks.push({
          left: x + natural.width,
          right: x + natural.width + text.trail!,
          boxes: decoratedAncestors(owner),
          place,
          t: i,
          c: trail.start,
        });
      }
    }
    // and the spaces `pre-wrap` keeps that the line ends on, which hang
    // past it and are their box's all the same (`LineText.hung`)
    for (const space of text.hung ?? []) {
      const owner = boxAt.call(text.spans, space.at);
      if (!owner) continue;
      const left = text.drawX - (shift?.x ?? 0) + space.x;
      marks.push({
        left,
        right: left + space.width,
        boxes: decoratedAncestors(owner),
        place,
        t: i,
        c: space.at,
      });
    }
  }
  for (let j = 0; j < atomics.length; j += 1) {
    const placed = atomics[j];
    const atomic = placed.box;
    marks.push({
      left: placed.x - atomic.marginLeft,
      right: placed.x + atomic.width + atomic.marginRight,
      boxes: decoratedAncestors(atomic),
      place: places ? placed.before + j : undefined,
      t: placed.before,
      c: -1,
    });
  }
  for (const edge of line.edges ?? []) {
    marks.push({
      left: edge.x,
      right: edge.x + edge.width,
      boxes: decoratedAncestors(edge.box),
      edge,
    });
  }
  let fragments: Map<Box, InlineFragment[]> | null = null;
  // each box's parts, left to right
  const parts = new Map<Box, typeof marks>();
  for (const mark of marks) {
    for (const box of mark.boxes) {
      let list = parts.get(box);
      if (!list) parts.set(box, (list = []));
      list.push(mark);
    }
    const own = mark.edge?.box;
    if (own?.decoration) {
      let list = parts.get(own);
      if (!list) parts.set(own, (list = []));
      list.push(mark);
    }
  }
  for (const [box, list] of parts) {
    list.sort((a, b) => a.left - b.left || a.right - b.right);
    const out: InlineFragment[] = [];
    let open: InlineFragment | null = null;
    let reach = -Infinity;
    for (const mark of list) {
      // The element's `direction` says which side its start is on, whatever
      // its text reads as (CSS 2.1 8.6); its own edge's margin is outside
      // the box, its border and padding inside.
      let left = mark.left;
      let right = mark.right;
      const own = mark.edge?.box === box ? mark.edge : null;
      if (own) {
        const onLeft =
          (own.side === 'start') !== (box.style.direction === 'rtl');
        if (onLeft) left = right = own.x + box.marginLeft;
        else left = right = own.x + own.width - box.marginRight;
      }
      if (!open || between(marks, box, reach, mark.left)) {
        open = { left, right, start: false, end: false };
        out.push(open);
      } else {
        open.left = Math.min(open.left, left);
        open.right = Math.max(open.right, right);
      }
      reach = Math.max(reach, mark.right);
      if (own) {
        if (own.side === 'start') open.start = true;
        else open.end = true;
      }
      if (mark.place !== undefined) {
        open.first = Math.min(open.first ?? Infinity, mark.place);
      }
      if (
        mark.t !== undefined &&
        (!open.at ||
          mark.t < open.at.t ||
          (mark.t === open.at.t && mark.c! < open.at.c))
      ) {
        open.at = { t: mark.t, c: mark.c! };
      }
    }
    (fragments ??= new Map()).set(box, out);
  }
  return fragments;
}

/** Whether anything on a line that is not in a box lies between two of its
 *  parts, from `left` to `right`: what splits it into two fragments. */
function between(
  marks: readonly {
    left: number;
    right: number;
    boxes: readonly Box[];
    edge?: EdgePlacement;
  }[],
  box: Box,
  left: number,
  right: number,
): boolean {
  if (right - left < 0.5) return false;
  for (const mark of marks) {
    if (mark.right - mark.left < 0.5) continue;
    if (mark.boxes.includes(box) || mark.edge?.box === box) continue;
    const middle = (mark.left + mark.right) / 2;
    if (middle > left && middle < right) return true;
  }
  return false;
}

function paintInlineBoxes(
  ctx: PaintContext,
  line: LineBox,
  /** The block's lines, which `line` is one of. */
  lines: readonly LineBox[],
  options: PaintOptions,
  /** Where a fragment that reaches up over the lines before goes, to be
   *  drawn again over their text; null for a block's first line. */
  bleeds: Bleed[] | null = null,
  /** The part of the lines being painted, whose fragments are the ones
   *  that start in it: one is painted before what it is around, and over
   *  an atomic before it (`LinePart`). */
  part: LinePart | null = null,
  /** Where a fragment over text before it in the lines' order goes, to be
   *  painted after that text (`Interleave`): null where it is not looked
   *  for. */
  interleave: Interleave | null = null,
): void {
  // where the part starts and ends on this line, in places
  const from = part && line === part.lines[0] ? part.from : 0;
  const to =
    part && line === part.lines[part.lines.length - 1] ? part.to : Infinity;
  const whole = from === 0 && to === Infinity;
  const fragments = fragmentsOn(line, !whole);
  if (!fragments) return;
  // Every text on a line is drawn on one baseline (`finishLine`), and an
  // engine's is from the top of its layout rather than of the line. Taken
  // where the line has each text: a box `position: relative` moves is
  // moved by its own offset below, and the boxes around it are not.
  let baseline = line.y + line.baseline;
  const shifted = SHIFTED_LINES.has(line);
  for (const text of line.texts) {
    const natural = text.layout.lines[text.layoutLine];
    if (!natural || !text.spans.boxAt) continue;
    const shift = shifted ? TEXT_SHIFTS.get(text) : undefined;
    const raise = shifted ? (TEXT_RAISES.get(text) ?? 0) : 0;
    baseline = text.drawY - (shift?.y ?? 0) + raise + natural.baseline;
  }
  const boxes = [...fragments.keys()].sort((a, b) => depthOf(a) - depthOf(b));
  for (const box of boxes) {
    if (box.style.visibility !== 'visible') continue;
    // a layer's, at its turn (`LinesApart`)
    if (part && part.apart !== undefined) {
      if (apartAround(box) !== part.apart) continue;
    }
    // faded by its own opacity and the inline boxes' around it, each
    // fragment on its own (`inlineFade`)
    const fade = inlineFade(box);
    if (fade <= 0) continue;
    for (const f of fragments.get(box)!) {
      if (!whole) {
        const first = f.first ?? 0;
        if (first < from || first >= to) continue;
      }
      paintInlineFragment(
        ctx,
        line,
        lines,
        options,
        bleeds,
        box,
        f,
        baseline,
        fade,
        interleave,
      );
    }
  }
}

/** One fragment of an inline box on a line (`paintInlineBoxes`). */
function paintInlineFragment(
  ctx: PaintContext,
  line: LineBox,
  lines: readonly LineBox[],
  options: PaintOptions,
  bleeds: Bleed[] | null,
  box: Box,
  f: InlineFragment,
  baseline: number,
  fade: number,
  interleave: Interleave | null = null,
): void {
  // a paint of what is behind an inline box with a backdrop filter ends at
  // it, as one of a box's ends at the box (`paintBox`)
  const until = options.backdrop?.until;
  if (until) {
    if (until.reached) return;
    if (box === until.box) {
      until.reached = true;
      return;
    }
  }
  const shifted = SHIFTED_LINES.has(line);
  {
    const face = box.decoration!;
    // on its own baseline, which `vertical-align` may raise off the line's
    const own = shifted
      ? baseline -
        (LINE_BOX_RAISES.get(line)?.get(box) ?? BOX_RAISES.get(box) ?? 0)
      : baseline;
    const top = own - face.ascent - box.padTop - box.borderTop;
    const bottom = own + face.descent + box.padBottom + box.borderBottom;
    // Sliced where the box goes on to another line: no border and no
    // rounded corner on a side it does not end on (`box-decoration-break:
    // slice`, CSS's default). Left and right swap for right-to-left text.
    const rtl = box.style.direction === 'rtl';
    const leftEnds = rtl ? f.end : f.start;
    const rightEnds = rtl ? f.start : f.end;
    const moved = shifted ? offsetOf(box) : null;
    const style = fragmentStyle(
      line === lines[0] ? styleOnFirst(box) : box.style,
      leftEnds,
      rightEnds,
    );
    const fragment: Frame = {
      x: f.left + (moved?.x ?? 0),
      y: top + (moved?.y ?? 0),
      width: f.right - f.left,
      height: bottom - top,
      captionTop: 0,
      captionBottom: 0,
      borderTop: box.borderTop,
      borderBottom: box.borderBottom,
      borderLeft: leftEnds ? box.borderLeft : 0,
      borderRight: rightEnds ? box.borderRight : 0,
      padTop: box.padTop,
      padBottom: box.padBottom,
      padLeft: leftEnds ? box.padLeft : 0,
      padRight: rightEnds ? box.padRight : 0,
      style,
    };
    if (fragment.width <= 0) return;
    // Its images and gradients placed along the strip its fragments make,
    // where it goes on to another line, and its shadows cast by it, cut
    // where this fragment is: a sliced box is drawn as though it had not
    // broken (CSS Fragmentation 3, 5.4). From its own box where it is on
    // this line alone, or `clone` says each fragment is its own.
    const shadows = style.boxShadow;
    let caster: Frame = fragment;
    if (
      !(f.start && f.end) &&
      box.style.boxDecorationBreak === 'slice' &&
      (shadows !== null || sliced(box.style))
    ) {
      const strip = stripFor(lines, line, box, fragment);
      if (strip && sliced(box.style)) fragment.strip = strip;
      if (strip && shadows) caster = strip;
    }
    const draw = (): void => {
      // what is behind it filtered, under all it draws (Filter Effects 2,
      // 3; WPT's filter-effects/backdrop-filter-inline-positioning)
      if (style.backdropFilter) paintBackdrop(ctx, box, options, fragment);
      const faded = fade < 1 && typeof ctx.globalAlpha === 'number';
      if (faded) {
        ctx.save();
        ctx.globalAlpha = ctx.globalAlpha! * fade;
      }
      // the outer shadows under the background, the inset ones over it and
      // under the border, as a block's (CSS Backgrounds 3, 7.1)
      if (shadows) paintFragmentShadows(ctx, fragment, caster, options, false);
      paintLayers(ctx, fragment, options, frameImages(ctx, fragment, options));
      if (shadows) paintFragmentShadows(ctx, fragment, caster, options, true);
      paintBorders(ctx, fragment, options);
      if (faded) ctx.restore();
      if (box.style.outlineStyle !== 'none') {
        const outline = (): void => {
          const fades = fade < 1 && typeof ctx.globalAlpha === 'number';
          if (fades) {
            ctx.save();
            ctx.globalAlpha = ctx.globalAlpha! * fade;
          }
          paintOutline(ctx, fragment, options);
          if (fades) ctx.restore();
        };
        const later = OUTLINES_LATER;
        if (later) {
          later.set(
            `${fragment.x},${fragment.y},${fragment.width},${fragment.height},${depthOf(box)}`,
            outline,
          );
        } else outline();
      }
    };
    // over text before it in the lines' order, which is painted first
    if (interleave) {
      const at = f.at ?? { t: 0, c: -1 };
      const out = shadows ? shadowOutsets(shadows) : null;
      let within = false;
      for (let up = box.parent; up?.kind === 'inline'; up = up.parent) {
        if (interleave.deferred.has(up)) within = true;
      }
      if (
        (within ||
          coversEarlier(
            interleave,
            line,
            at,
            fragment.x - (out?.left ?? 0),
            fragment.y - (out?.top ?? 0),
            fragment.x + fragment.width + (out?.right ?? 0),
            fragment.y + fragment.height + (out?.bottom ?? 0),
          )) &&
        // A fragment put off would be painted over what is drawn under the
        // text for all of the lines at once — the text's shadows and its
        // underlines, its own among them — which its own text has over it.
        // Where there are any it is painted in its turn, and what reaches
        // up over a line before is drawn again over its text (`Bleed`).
        !(interleave.underText ??= drawsUnderText(
          interleave.block,
          interleave.visible,
        ))
      ) {
        interleave.deferred.add(box);
        interleave.late.push({
          line: interleave.index,
          t: at.t,
          c: at.c,
          depth: depthOf(box),
          paint: draw,
        });
        return;
      }
    }
    draw();
    const reach = shadows ? shadowOutsets(shadows).top : 0;
    if (bleeds && fragment.y - reach < line.y - 0.5) {
      bleeds.push({
        fragment,
        caster,
        lineTop: line.y + (moved?.y ?? 0),
        fade,
      });
    }
  }
}

/**
 * The shadows of one kind an inline box's fragment casts, from `caster`:
 * the fragment itself, or the strip its fragments make laid end to end
 * (`stripFor`), cut at each edge of the fragment's that the strip goes on
 * past. So a sliced box casts no shadow at an edge where it breaks, and one
 * that runs along it — a ring's top and bottom, the line a link's `0 2px 0`
 * draws under it — runs on to the cut (CSS Fragmentation 3, 5.4), as
 * Chrome, Firefox and Safari draw them. Where a shadow is offset along the
 * line by more than the fragments past the break reach, they part: Chrome
 * casts it from the fragment run on past the break without end, Firefox
 * and Safari from the fragment alone, and this from the unbroken box, as
 * the spec has it.
 */
function paintFragmentShadows(
  ctx: PaintContext,
  fragment: Frame,
  caster: Frame,
  options: PaintOptions,
  inset: boolean,
): void {
  const shadows = fragment.style.boxShadow!;
  if (!shadows.some((s) => s.inset === inset)) return;
  if (caster === fragment) {
    paintShadows(ctx, fragment, options, inset);
    return;
  }
  if (!ctx.save || !ctx.restore || !ctx.beginPath || !ctx.rect || !ctx.clip)
    return;
  // cut on the pixel the fragment's background is cut on, and on a side the
  // box ends on, as far out as the shadows fall
  const out = shadowOutsets(shadows);
  const dx = options.originX;
  const dy = options.originY;
  const right = fragment.x + fragment.width;
  const left =
    caster.x < fragment.x - 0.01
      ? Math.round(fragment.x + dx)
      : Math.floor(fragment.x - out.left + dx) - 1;
  const end =
    caster.x + caster.width > right + 0.01
      ? Math.round(right + dx)
      : Math.ceil(right + out.right + dx) + 1;
  const top = Math.floor(fragment.y - out.top + dy) - 1;
  const bottom = Math.ceil(fragment.y + fragment.height + out.bottom + dy) + 1;
  if (!(end > left)) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, end - left, bottom - top);
  ctx.clip();
  paintShadows(ctx, caster, options, inset);
  ctx.restore();
}

/** Whether an inline box places background images or gradients, which
 *  `slice` places across its fragments, as one box end to end. */
function sliced(style: ComputedStyle): boolean {
  return (
    style.boxDecorationBreak === 'slice' &&
    (style.backgroundImage !== null ||
      style.backgroundGradient !== null ||
      style.backgroundImages !== null)
  );
}

/** Where an inline box's fragments sit along the strip they make laid end
 *  to end: how wide it is, on how many lines, and how far along it each
 *  line's fragment starts, in the box's direction. */
interface Strip {
  width: number;
  lines: number;
  before: Map<LineBox, number>;
}

/** Of a block's lines, by the array they are, the strip of each decorated
 *  inline box on them, which its images are placed along and its shadows
 *  cast from (`sliced`, `paintFragmentShadows`): made once a layout, as
 *  `MOVED_OFF_LINES` is, so a repaint of one line reads the lines before it
 *  without going over them again. A restyle in place that decorates a box
 *  or stops decorating one forgets them (`forgetDecoratedAncestors`). */
const STRIPS = new WeakMap<readonly LineBox[], Map<Box, Strip>>();

function stripsOf(lines: readonly LineBox[]): Map<Box, Strip> {
  const strips = new Map<Box, Strip>();
  for (const line of lines) {
    const fragments = fragmentsOn(line);
    if (!fragments) continue;
    for (const [box, list] of fragments) {
      let strip = strips.get(box);
      if (!strip) {
        strip = { width: 0, lines: 0, before: new Map() };
        strips.set(box, strip);
      }
      strip.before.set(line, strip.width);
      for (const f of list) strip.width += Math.max(0, f.right - f.left);
      strip.lines += 1;
    }
  }
  return strips;
}

/**
 * The box an inline box's fragment on `line` is a slice of (CSS
 * Fragmentation 3, 5.4): the box's fragments laid end to end in its
 * direction, as though it had not wrapped — as wide as
 * they are together, with the box's own borders and padding at its two
 * ends, placed so that this fragment is where it falls along it. So an
 * image `no-repeat` at the start is on the first fragment alone, and a
 * gradient runs once across them all. Undefined where the box is on one
 * line.
 */
function stripFor(
  lines: readonly LineBox[],
  line: LineBox,
  box: Box,
  fragment: Frame,
): Frame | undefined {
  let strips = STRIPS.get(lines);
  if (!strips) {
    strips = stripsOf(lines);
    STRIPS.set(lines, strips);
  }
  const strip = strips.get(box);
  const before = strip?.before.get(line);
  if (!strip || strip.lines < 2 || before === undefined) return undefined;
  const x =
    box.style.direction === 'rtl'
      ? fragment.x + fragment.width + before - strip.width
      : fragment.x - before;
  return {
    ...fragment,
    x,
    width: strip.width,
    borderLeft: box.borderLeft,
    borderRight: box.borderRight,
    padLeft: box.padLeft,
    padRight: box.padRight,
  };
}

/** Each inline box's style in its `::first-line` colour (`styleOnFirst`). */
const FIRST_LINE_STYLES = new WeakMap<ComputedStyle, ComputedStyle>();

/** An inline box's style on the first line of its block: its own, in the
 *  `::first-line`'s colour where its text takes that, since what is on the
 *  line inherits from it (CSS Pseudo 4, 2.1.2). A `linear-gradient()` of
 *  `currentcolor` was in the block's colour under text in the line's. */
function styleOnFirst(box: Box): ComputedStyle {
  let block = box.parent;
  while (block?.kind === 'inline') block = block.parent;
  const ink = block && firstLineInk(block, box);
  if (!ink) return box.style;
  let out = FIRST_LINE_STYLES.get(box.style);
  if (out?.color !== ink) {
    out = copyStyle(box.style);
    out.color = ink;
    FIRST_LINE_STYLES.set(box.style, out);
  }
  return out;
}

/** An inline box's style on a line it does not both start and end on: no
 *  rounded corner on a side it goes on from. Made once a style and a pair
 *  of ends, so a repaint copies no style and the layers made of it are
 *  found again. */
const FRAGMENT_STYLES = new WeakMap<
  ComputedStyle,
  (ComputedStyle | undefined)[]
>();

function fragmentStyle(
  style: ComputedStyle,
  leftEnds: boolean,
  rightEnds: boolean,
): ComputedStyle {
  if (leftEnds && rightEnds) return style;
  let made = FRAGMENT_STYLES.get(style);
  if (!made) {
    made = [];
    FRAGMENT_STYLES.set(style, made);
  }
  const which = (leftEnds ? 1 : 0) | (rightEnds ? 2 : 0);
  let out = made[which];
  if (!out) {
    const ends = (radii: ComputedStyle['borderRadius']) =>
      [
        leftEnds ? radii[0] : 0,
        rightEnds ? radii[1] : 0,
        rightEnds ? radii[2] : 0,
        leftEnds ? radii[3] : 0,
      ] as ComputedStyle['borderRadius'];
    out = copyStyle(style);
    out.borderRadius = ends(style.borderRadius);
    out.borderRadiusY = style.borderRadiusY ? ends(style.borderRadiusY) : null;
    made[which] = out;
  }
  return out;
}

/** How far `position: relative` moved an inline box: its own offset, and
 *  those of the inline boxes around it. */
function offsetOf(box: Box): { x: number; y: number } | null {
  let x = 0;
  let y = 0;
  let moved = false;
  for (let at: Box | null = box; at?.kind === 'inline'; at = at.parent) {
    const offset = INLINE_OFFSETS.get(at);
    if (!offset) continue;
    x += offset.x;
    y += offset.y;
    moved = true;
  }
  return moved ? { x, y } : null;
}

interface InlineFragment {
  left: number;
  right: number;
  /** Whether the box opens or closes on this line. */
  start: boolean;
  end: boolean;
  /** The place on the line of the first text or atomic it is around
   *  (`placesOn`), where that was asked; none for one around nothing but
   *  its edges, which goes with the line's start. */
  first?: number;
  /** Where it starts in the line's logical order: the index of the first
   *  text it is around, or of the text the first atomic is before, and the
   *  character it starts at in that text's layout, -1 for an atomic; none
   *  for one around nothing but its edges. */
  at?: { t: number; c: number };
}

/** The inline boxes around a box, within its line's block, that paint a
 *  background or a border — outermost last. */
const DECORATED = new WeakMap<Box, Box[]>();

function decoratedAncestors(box: Box): Box[] {
  let found = DECORATED.get(box);
  if (found) return found;
  found = [];
  for (let at = box.parent; at && at.kind === 'inline'; at = at.parent) {
    if (at.decoration) found.push(at);
  }
  DECORATED.set(box, found);
  return found;
}

/** A restyle in place (a `:hover`) gave an inline box a decoration where it
 *  had none, or took it away, and the lists kept above do not know: every
 *  box whose list could name it — inside it, through the inline boxes the
 *  walk above climbs — looks again. So do the strips of its block's lines,
 *  which are of the boxes decorated (`STRIPS`). A document built again has
 *  new boxes, and so no lists. */
export function forgetDecoratedAncestors(box: Box): void {
  const stack = [...box.children];
  while (stack.length) {
    const at = stack.pop()!;
    DECORATED.delete(at);
    if (at.kind === 'inline') stack.push(...at.children);
  }
  let block = box.parent;
  while (block?.kind === 'inline') block = block.parent;
  if (block?.lines) STRIPS.delete(block.lines);
}

/**
 * The band the document selection covers on one line.
 *
 * Translucent under the glyphs rather than inverted over them, so the ink
 * keeps its contrast on either palette — the same call `<textarea>` and
 * `<richtext>` both make. From the top of the line to its bottom, and past
 * them over the glyphs where they are taller than the line (`selectionRows`).
 */
function paintSelection(
  ctx: PaintContext,
  line: LineBox,
  options: PaintOptions,
  /** What of the line another part of its lines paints (`LinePart`). */
  skip?: ReadonlySet<unknown>,
): void {
  for (const band of selectedBands(line, options, skip)) {
    const fill =
      band.style && !band.style.palette
        ? band.style.background
        : options.selectionColor;
    if (!fill || isTransparent(fill) || band.fade <= 0) continue;
    ctx.fillStyle = fadeColor(fill, band.fade);
    ctx.fillRect(band.x, band.y, band.width, band.height);
  }
}

/** A stretch of selected text on one line, in window pixels, and the
 *  `::selection` of the element it is in: null for the palette's. */
interface SelectedBand extends Rect {
  style: SelectionStyle | null;
  /** How much the inline boxes around its text fade it (`textFade`), whose
   *  highlight is drawn as a part of what they hold. */
  fade: number;
  /** The layout whose text it is. */
  layout: unknown;
  /** The text it lights, in the layout's code units. */
  from: number;
  to: number;
}

const NO_BANDS: SelectedBand[] = [];

/**
 * Where the document selection covers a line's text, a band for each
 * stretch of it one `::selection` styles, in window pixels as the band is
 * filled — rounded, so a band's text is drawn to its edges and no further
 * (`drawRecolored`).
 */
function selectedBands(
  line: LineBox,
  options: PaintOptions,
  skip?: ReadonlySet<unknown>,
): SelectedBand[] {
  const range = options.selection;
  if (!range || range.end <= range.start) return NO_BANDS;
  if (line.textEnd <= range.start || line.textStart >= range.end) {
    return NO_BANDS;
  }
  const out: SelectedBand[] = [];
  for (const text of line.texts) {
    if (skip?.has(text)) continue;
    const natural = text.layout.lines[text.layoutLine];
    if (!natural) continue;
    const from = Math.max(range.start, text.textStart);
    const to = Math.min(range.end, text.textEnd);
    if (to <= from) continue;
    const offsets = layoutOffsets(text.layout);
    let y: number;
    let height: number;
    if (range.contentArea) {
      // each edge snapped, as an inline box's background's are
      const baseline = text.drawY + natural.baseline + options.originY;
      y = Math.round(baseline - (natural.ascent ?? 0));
      height = Math.round(baseline + (natural.descent ?? 0)) - y;
    } else {
      const rows = selectionRows(line, text, natural);
      y = Math.round(rows.y + options.originY);
      height = Math.round(rows.y + options.originY + rows.height) - y;
    }
    // less the text no selection takes: generated content, mostly
    const pieces = range.skip?.length
      ? selectedPieces(from, to, range.skip)
      : [[from, to] as const];
    for (const [a, b] of pieces) {
      selectedIn(text, natural, offsets, a, b, y, height, options, out);
    }
  }
  return out;
}

/** A document range, in code units, less the runs no selection takes
 *  (`BoxTree.unselectable`): what a highlight lights of it. */
export function selectedPieces(
  from: number,
  to: number,
  skip: readonly number[],
): (readonly [number, number])[] {
  const out: [number, number][] = [];
  let at = from;
  for (let i = 0; i < skip.length && at < to; i += 2) {
    if (skip[i + 1] <= at) continue;
    if (skip[i] >= to) break;
    if (skip[i] > at) out.push([at, skip[i]]);
    at = Math.max(at, skip[i + 1]);
  }
  if (at < to) out.push([at, to]);
  return out;
}

/** The bands of one stretch of a line text's selected text, from `from` to
 *  `to` in the document's code units, a band for each `::selection` and
 *  fade over it (`selectionPieces`). */
function selectedIn(
  text: LineText,
  natural: LineText['layout']['lines'][number],
  offsets: ReturnType<typeof layoutOffsets>,
  from: number,
  to: number,
  y: number,
  height: number,
  options: PaintOptions,
  out: SelectedBand[],
): void {
  const layoutFrom = layoutOffsetOf(text, from);
  const layoutTo = layoutOffsetOf(text, to, true);
  const pieces = selectionPieces(
    text,
    natural,
    layoutFrom,
    layoutTo,
    options.selectionStyler ?? null,
  ) ?? [{ from: layoutFrom, to: layoutTo, style: null, fade: 1 }];
  for (const piece of pieces) {
    for (const band of lineBands(
      text.layout,
      natural,
      offsets,
      piece.from,
      piece.to,
    )) {
      // a highlight's edges each snapped, as its height is, and as an
      // inline box's background's are: a width rounded up from a rounded
      // left ran a column past the background the same text has in a span
      // — and none over what a `text-overflow` hides of it
      const shown = shownBand(text, natural, band);
      if (!shown) continue;
      const left = shown.x + text.drawX + options.originX;
      const x = Math.round(left);
      out.push({
        x,
        y,
        width: Math.round(left + shown.width) - x,
        height,
        style: piece.style,
        fade: piece.fade,
        layout: text.layout,
        from: piece.from,
        to: piece.to,
      });
    }
  }
}

/** What of a band of a line's text shows, where a `text-overflow` cut the
 *  text where it is drawn (`LineText.shown`): the band under the ellipsis
 *  lit it with the text it hides (WPT's text-overflow-with-selection). Null
 *  for none of it. */
function shownBand(
  text: LineText,
  natural: LineText['layout']['lines'][number],
  band: { x: number; width: number },
): { x: number; width: number } | null {
  if (!text.shown) return band;
  const x = Math.max(band.x, natural.x + text.shown[0]);
  const end = Math.min(band.x + band.width, natural.x + text.shown[1]);
  return end > x ? { x, width: end - x } : null;
}

/** A stretch of a line's selected text, in the layout's offsets, that one
 *  `::selection` styles and the inline boxes around it fade alike. */
interface SelectionPiece {
  from: number;
  to: number;
  style: SelectionStyle | null;
  fade: number;
}

/**
 * A line's selected text, `from` to `to` in the layout's offsets, cut where
 * the `::selection` over it changes, or how much the inline boxes around it
 * fade it (`textFade`): a run's are its element's, and a run of no
 * element's — an inline box's edge, laid out as a spacer — the one beside
 * it, so a styled band has no palette-coloured gap at a `<span>`. Null
 * where no rule styles a selection and no box around the text fades it,
 * which is one piece.
 */
function selectionPieces(
  text: LineText,
  natural: LineText['layout']['lines'][number],
  from: number,
  to: number,
  styler: SelectionStyler | null,
): SelectionPiece[] | null {
  const runs = natural.runs
    .filter((run) => run.end > from && run.start < to)
    .sort((a, b) => a.start - b.start);
  const boxAt = text.spans.boxAt;
  const styles: (SelectionStyle | null | undefined)[] = [];
  const fades: (number | undefined)[] = [];
  // selected text nobody can see is lit by no band and set in no colour:
  // a heading a page hid under the `::after` it shows was drawn over it
  const unseen: boolean[] = [];
  let faded = false;
  let hidden = false;
  for (const run of runs) {
    const box = boxAt?.call(text.spans, run.start) ?? null;
    styles.push(box ? withCurrentColor(styler?.(box) ?? null, box) : undefined);
    const fade = box ? textFade(box) : undefined;
    if (fade !== undefined && fade < 1) faded = true;
    fades.push(fade);
    const away = !!box && box.style.visibility !== 'visible';
    if (away) hidden = true;
    unseen.push(away);
  }
  if (!styler && !faded && !hidden) return null;
  for (let i = 1; i < runs.length; i += 1) {
    if (styles[i] === undefined) styles[i] = styles[i - 1];
    if (fades[i] === undefined) fades[i] = fades[i - 1];
  }
  for (let i = runs.length - 2; i >= 0; i -= 1) {
    if (styles[i] === undefined) styles[i] = styles[i + 1];
    if (fades[i] === undefined) fades[i] = fades[i + 1];
  }
  const out: SelectionPiece[] = [];
  let apart = false;
  runs.forEach((run, i) => {
    if (unseen[i]) {
      apart = true;
      return;
    }
    const style = styles[i] ?? null;
    const fade = fades[i] ?? 1;
    const last = out[out.length - 1];
    if (last && !apart && last.style === style && last.fade === fade) {
      last.to = Math.min(to, run.end);
    } else {
      apart = false;
      out.push({
        from: Math.max(from, run.start),
        to: Math.min(to, run.end),
        style,
        fade,
      });
    }
  });
  return out;
}

/**
 * A highlight's style with a background still in `currentColor` worked out
 * to the colour of the text it lights (CSS Pseudo 4, 3.6.3): a custom
 * highlight with no colour up its chain keeps it as it computed
 * (`highlightBackground`), since a context takes no `currentColor` — as a
 * fill it threw, and the document was drawn blank. One object a style and
 * a colour, so pieces lit alike stay one band.
 */
function withCurrentColor(
  style: SelectionStyle | null,
  box: Box,
): SelectionStyle | null {
  if (
    !style?.background ||
    style.backgroundWaits === undefined ||
    style.background !== style.backgroundWaits
  ) {
    return style;
  }
  const color = style.color ?? box.style.color;
  let byColor = CURRENT_COLORED.get(style);
  if (!byColor) CURRENT_COLORED.set(style, (byColor = new Map()));
  let out = byColor.get(color);
  if (!out) {
    out = { ...style, background: inkColor(style.background, color) };
    byColor.set(color, out);
  }
  return out;
}
const CURRENT_COLORED = new WeakMap<
  SelectionStyle,
  Map<string, SelectionStyle>
>();

/**
 * The layouts whose selected text a `::selection` gives a colour of its
 * own, each with the bands it is drawn in that colour (`drawRecolored`).
 * Null where none does, which is every document with no such rule.
 */
/** Each custom highlight's paint options: the document's, with the
 *  highlight's range for the selection's, its `::highlight()` for the
 *  `::selection`, and no palette colour, so only what a rule styles is lit.
 *  Made once for each options object. */
const HIGHLIGHT_OPTIONS = new WeakMap<PaintOptions, PaintOptions[]>();
const NO_HIGHLIGHTS: PaintOptions[] = [];
function highlightOptions(options: PaintOptions): PaintOptions[] {
  if (!options.highlights?.length) return NO_HIGHLIGHTS;
  let made = HIGHLIGHT_OPTIONS.get(options);
  if (!made) {
    made = options.highlights.map((h) => ({
      ...options,
      selection: { ...h.selection, contentArea: true },
      selectionStyler: h.styler,
      selectionColor: null,
    }));
    HIGHLIGHT_OPTIONS.set(options, made);
  }
  return made;
}

/** The recoloured bands of several ranges, a layout's in the order the
 *  ranges are given: where two colour the same text, the later's colour
 *  alone, as the topmost highlight that sets one is the text's (CSS
 *  Pseudo 4, 4.2) — drawn over the earlier, the earlier's glyphs showed
 *  round the later's edges. */
function recoloredWith(
  lines: LineBox[],
  each: readonly PaintOptions[],
  skip?: ReadonlySet<unknown>,
): Map<unknown, SelectedBand[]> | null {
  let out: Map<unknown, SelectedBand[]> | null = null;
  for (const options of each) {
    if (!options.selectionStyler) continue;
    const bands = recoloredBands(lines, options, skip);
    if (!bands) continue;
    out ??= new Map();
    for (const [layout, list] of bands) {
      const had = out.get(layout);
      out.set(layout, had ? [...bandsLess(had, list), ...list] : list.slice());
    }
  }
  return out;
}

/** Bands less what some rectangles cover: each cut into what is above,
 *  below, left and right of each rectangle it meets. */
function bandsLess(
  bands: readonly SelectedBand[],
  cuts: readonly Rect[],
): SelectedBand[] {
  let out = bands.slice();
  for (const cut of cuts) {
    const right = cut.x + cut.width;
    const bottom = cut.y + cut.height;
    const next: SelectedBand[] = [];
    for (const b of out) {
      const bRight = b.x + b.width;
      const bBottom = b.y + b.height;
      if (
        cut.x >= bRight ||
        right <= b.x ||
        cut.y >= bBottom ||
        bottom <= b.y
      ) {
        next.push(b);
        continue;
      }
      if (cut.y > b.y) next.push({ ...b, height: cut.y - b.y });
      if (bottom < bBottom) {
        next.push({ ...b, y: bottom, height: bBottom - bottom });
      }
      const y = Math.max(b.y, cut.y);
      const height = Math.min(bBottom, bottom) - y;
      if (cut.x > b.x) next.push({ ...b, y, height, width: cut.x - b.x });
      if (right < bRight) {
        next.push({ ...b, x: right, y, height, width: bRight - right });
      }
    }
    out = next;
  }
  return out;
}

function recoloredBands(
  lines: LineBox[],
  options: PaintOptions,
  skip?: ReadonlySet<unknown>,
): Map<unknown, SelectedBand[]> | null {
  let out: Map<unknown, SelectedBand[]> | null = null;
  for (const line of lines) {
    for (const band of selectedBands(line, options, skip)) {
      if (!band.style?.color || !(band.width > 0)) continue;
      out ??= new Map();
      const list = out.get(band.layout);
      if (list) list.push(band);
      else out.set(band.layout, [band]);
    }
  }
  return out;
}

/**
 * A layout with some of its text selected in a `::selection`'s colour
 * (CSS Pseudo 4, 3.2): its own colours everywhere but those bands, and in
 * each band the glyphs in that band's colour. ntk's layout is drawn there
 * again with its runs in that colour (`inColour`), since it draws each run
 * in its own; any other is cast there as a hard shadow from the layout
 * drawn clear of the window, the way `castShadows` draws a text shadow.
 * Not ntk's as a shadow: its text shadow sets each run on a whole pixel,
 * where its glyphs are drawn from the run's fraction of one, and a glyph
 * of a highlight came out a pixel from where the text had it. Drawn over
 * rather than in place of the text, the old glyphs' edges showed round
 * the new ones. Where the context cannot clip or cast, the text keeps its
 * own colours. A band's colour is faded as the inline boxes around its
 * text fade it, as the glyphs it replaces were (`fadeRun`) — but by a
 * context that casts from what it draws, which casts from those faded
 * glyphs.
 */
function drawRecolored(
  ctx: PaintContext,
  options: PaintOptions,
  layout: LineText['layout'],
  left: number,
  top: number,
  bands: SelectedBand[],
): void {
  if (ownLayout(layout)) {
    inColours(layout, bands).draw(ctx, left, top);
    return;
  }
  // Any other engine's is laid out again with the lit text cut into runs
  // of their colours, as the page lays out a `<span>` of another colour:
  // a glyph is drawn whole in the colour of the band over where it starts,
  // and a transparent one draws nothing. Cast from the glyphs as a shadow
  // clipped to the bands, CoreText's came out other than the same text in
  // a span — its edges, a glyph hanging past a band cut, and
  // `color: transparent` casting nothing at all
  const again = options.recolour?.(
    layout,
    bands.map((b) => ({
      from: b.from,
      to: b.to,
      color: fadeColor(b.style!.color!, b.fade),
    })),
  );
  if (again) {
    again.draw(ctx, left, top);
    return;
  }
  if (
    !ctx.save ||
    !ctx.restore ||
    !ctx.beginPath ||
    !ctx.rect ||
    !ctx.clip ||
    !('shadowBlur' in ctx)
  ) {
    layout.draw(ctx, left, top);
    return;
  }
  ctx.save();
  ctx.beginPath();
  for (const r of outsideOf(bands)) ctx.rect(r.x, r.y, r.width, r.height);
  ctx.clip();
  layout.draw(ctx, left, top);
  ctx.restore();
  let right = layout.width;
  for (const natural of layout.lines) {
    right = Math.max(right, natural.x + natural.width);
  }
  const move = aside(
    options.matrix,
    left,
    top,
    left + right,
    top + layout.height,
    0,
    0,
    0.01,
  );
  const colors = new Map<string, SelectedBand[]>();
  const inked = castsFromInk(ctx);
  for (const band of bands) {
    const color = inked
      ? band.style!.color!
      : fadeColor(band.style!.color!, band.fade);
    const group = colors.get(color);
    if (group) group.push(band);
    else colors.set(color, [band]);
  }
  for (const [color, group] of colors) {
    ctx.save();
    ctx.beginPath();
    for (const r of group) ctx.rect(r.x, r.y, r.width, r.height);
    ctx.clip();
    ctx.shadowColor = color;
    ctx.shadowBlur = move.blur;
    ctx.shadowOffsetX = move.offsetX;
    ctx.shadowOffsetY = move.offsetY;
    layout.draw(ctx, left + move.x, top + move.y);
    ctx.restore();
  }
}

/**
 * The runs a layout was made from with each stretch of its text — in its
 * own code units, the last over a unit the one it takes — in that
 * stretch's colour, the runs cut at the stretches' edges: what a highlight
 * recolours on an engine that draws runs it was handed and no others
 * (`drawRecolored`). Null where nothing changes.
 */
export function recolouredRuns<R extends { text: string; color?: unknown }>(
  content: readonly R[],
  stretches: readonly { from: number; to: number; color: string }[],
): R[] | null {
  const out: R[] = [];
  let changed = false;
  let offset = 0;
  for (const run of content) {
    const length = run.text.length;
    const end = offset + length;
    // where the colour over the run changes
    const cuts = new Set<number>([offset, end]);
    for (const s of stretches) {
      if (s.from > offset && s.from < end) cuts.add(s.from);
      if (s.to > offset && s.to < end) cuts.add(s.to);
    }
    const at = [...cuts].sort((a, b) => a - b);
    for (let i = 0; i + 1 < at.length; i += 1) {
      const from = at[i];
      const to = at[i + 1];
      const over = lastOver(
        stretches.filter((s) => s.from < s.to),
        from,
      );
      const piece =
        at.length === 2
          ? run
          : { ...run, text: run.text.slice(from - offset, to - offset) };
      if (over && over.color !== run.color) {
        out.push({ ...piece, color: over.color });
        changed = true;
      } else out.push(piece);
    }
    offset = end;
  }
  return changed ? out : null;
}

/** ntk's text layout, which draws each run in its span's colour from the
 *  layout's `lines` (`TextLayout.draw`). */
const NtkLayout = (ntk as unknown as { TextLayout?: abstract new () => object })
  .TextLayout;
function ownLayout(layout: LineText['layout']): boolean {
  return typeof NtkLayout === 'function' && layout instanceof NtkLayout;
}

/** A glyph of ntk's, as much of it as `cutRun` reads. */
interface NtkGlyph {
  ax: number;
  codePoints: readonly number[];
}

type LaidOutRun = LineText['layout']['lines'][number]['runs'][number];

/**
 * A run of ntk's layout cut where `keyAt` changes, by the first code unit
 * of each glyph's cluster — in logical order from the run's start, or from
 * its end where the glyphs are in visual order right to left — each piece
 * the run's glyphs from one to the next, from where its first glyph is in
 * the run, with the key it is cut for. A run with no glyphs to cut is one
 * piece, of its start's key.
 */
function cutRun<K>(
  r: LaidOutRun,
  keyAt: (at: number) => K | null,
): { run: LaidOutRun; key: K | null }[] {
  const glyphs = (r.run as { glyphs?: readonly NtkGlyph[] } | undefined)
    ?.glyphs;
  if (!glyphs) return [{ run: r, key: keyAt(r.start) }];
  const rtl = r.run!.direction === 'rtl';
  let at = rtl ? r.end : r.start;
  let last: K | null = null;
  const of = glyphs.map((g) => {
    let units = 0;
    for (const cp of g.codePoints) units += cp > 0xffff ? 2 : 1;
    if (!units) return last;
    if (rtl) at -= units;
    last = keyAt(at);
    if (!rtl) at += units;
    return last;
  });
  const out: { run: LaidOutRun; key: K | null }[] = [];
  let from = 0;
  let x = r.x;
  for (let i = 1; i <= glyphs.length; i += 1) {
    if (i < glyphs.length && of[i] === of[from]) continue;
    let width = 0;
    for (let k = from; k < i; k += 1) width += glyphs[k].ax;
    out.push({
      run: {
        ...r,
        x,
        width,
        run: { ...r.run!, glyphs: glyphs.slice(from, i) } as typeof r.run,
      },
      key: of[from],
    });
    x += width;
    from = i;
  }
  return out;
}

/** The last of some stretches of a layout's text over a code unit. */
function lastOver<T extends { from: number; to: number }>(
  stretches: readonly T[],
  at: number,
): T | null {
  for (let i = stretches.length - 1; i >= 0; i -= 1) {
    if (stretches[i].from <= at && at < stretches[i].to) return stretches[i];
  }
  return null;
}

/**
 * ntk's layout with its lit text in the colour of the band over it, the
 * last band over a character the one it takes: the same lines and glyphs,
 * a run a band lights only some of cut where the colour changes
 * (`cutRun`). So the layout is drawn once, and a glyph where it is drawn
 * unlit — clipped to the bands instead, a pixel two glyphs share took one
 * colour for both.
 */
function inColours(
  layout: LineText['layout'],
  bands: readonly SelectedBand[],
): LineText['layout'] {
  const colours = new Map(
    bands.map((b) => [b, fadeColor(b.style!.color!, b.fade)]),
  );
  const lines = layout.lines.map((line) => {
    const runs: LaidOutRun[] = [];
    for (const r of line.runs) {
      if (!bands.some((b) => b.from < r.end && b.to > r.start)) {
        runs.push(r);
        continue;
      }
      for (const { run, key } of cutRun(r, (at) => lastOver(bands, at))) {
        runs.push(
          key
            ? { ...run, span: { ...run.span!, color: colours.get(key)! } }
            : run,
        );
      }
    }
    return { ...line, runs };
  });
  return Object.create(layout, { lines: { value: lines } });
}

/** ntk's layout with only some runs of one line of it. */
function ofRuns(
  layout: LineText['layout'],
  line: LineText['layout']['lines'][number],
  runs: LaidOutRun[],
): LineText['layout'] {
  return Object.create(layout, { lines: { value: [{ ...line, runs }] } });
}

/** ntk's layout with every run in one colour: a shadow's. */
function inColour(layout: LineText['layout'], color: string): typeof layout {
  const lines = layout.lines.map((line) => ({
    ...line,
    runs: line.runs.map((run) => ({ ...run, span: { ...run.span!, color } })),
  }));
  return Object.create(layout, { lines: { value: lines } });
}

/** ntk's layout with only the text of some stretches of it: the glyphs
 *  where the layout has them, for a highlight's shadow to be cast from. */
function onlyOf(
  layout: LineText['layout'],
  stretches: readonly { from: number; to: number }[],
): LineText['layout'] {
  const lines = layout.lines.map((line) => {
    const runs: LaidOutRun[] = [];
    for (const r of line.runs) {
      if (!stretches.some((p) => p.from < r.end && p.to > r.start)) continue;
      for (const { run, key } of cutRun(r, (at) => lastOver(stretches, at))) {
        if (key) runs.push(run);
      }
    }
    return { ...line, runs };
  });
  return Object.create(layout, { lines: { value: lines } });
}

/** Everything but some rectangles, as rectangles: a strip between each two
 *  of their edges, less what of it they cover. */
function outsideOf(rects: readonly Rect[]): Rect[] {
  const far = COORD_LIMIT;
  const edges = new Set<number>();
  for (const r of rects) {
    edges.add(r.y);
    edges.add(r.y + r.height);
  }
  const ys = [...edges].sort((a, b) => a - b);
  const out: Rect[] = [
    { x: -far, y: -far, width: 2 * far, height: ys[0] + far },
    {
      x: -far,
      y: ys[ys.length - 1],
      width: 2 * far,
      height: far - ys[ys.length - 1],
    },
  ];
  for (let i = 0; i + 1 < ys.length; i += 1) {
    const y0 = ys[i];
    const y1 = ys[i + 1];
    const spans = rects
      .filter((r) => r.y <= y0 && r.y + r.height >= y1)
      .sort((a, b) => a.x - b.x);
    let x = -far;
    for (const r of spans) {
      if (r.x > x) out.push({ x, y: y0, width: r.x - x, height: y1 - y0 });
      x = Math.max(x, r.x + r.width);
    }
    if (x < far) out.push({ x, y: y0, width: far - x, height: y1 - y0 });
  }
  return out;
}

/**
 * The rows a highlight over a line's text covers: the line box's, united
 * with the text's content area — its face's ascent above the baseline to
 * its descent below (CSS 2.1 10.6.1) — which is taller wherever
 * `line-height` is under the face's height. Blink unites the two in the
 * block direction (`ExpandSelectionRectToLineHeight`), so a selection over
 * a tall line fills it and one over tall glyphs on a short line covers
 * them: Zen Garden 215's 91px title on 20px lines had a band a fifth of
 * its letters' height through their middle.
 */
export function selectionRows(
  line: LineBox,
  text: LineText,
  natural: { baseline: number; ascent?: number; descent?: number },
): { y: number; height: number } {
  const baseline = text.drawY + natural.baseline;
  const top = Math.min(line.y, baseline - (natural.ascent ?? 0));
  const bottom = Math.max(
    line.y + line.height,
    baseline + (natural.descent ?? 0),
  );
  return { y: top, height: bottom - top };
}

/** The emphasis marks over or under the text of lines (CSS Text Decoration
 *  3, 3), drawn after its glyphs where the line placed them
 *  (`placeMarks`). */
function paintEmphasis(
  ctx: unknown,
  lines: readonly LineBox[],
  dx: number,
  dy: number,
  skip: ReadonlySet<unknown> | null | undefined,
): void {
  for (const line of lines) {
    for (const text of line.texts) {
      if (skip?.has(text)) continue;
      const marks = EMPHASIS_MARKS.get(text);
      if (!marks) continue;
      for (const mark of marks) {
        mark.layout.draw(
          ctx,
          text.drawX + dx + mark.x,
          text.drawY + dy + mark.y,
        );
      }
    }
  }
}

/** A conic gradient's colour at each angle round its centre, as a table
 *  a turn long (`CONIC_STEPS` entries), straight RGBA: what `conicImage`
 *  and `shape-outside` look a pixel's angle up in. */
export function conicTable(
  gradient: ConicGradient,
  currentColor: string,
): Float32Array {
  gradient = gradientInInk(gradient, currentColor) as ConicGradient;
  const at = stopOffsets(gradient.stops, 360);
  const rgba = gradient.stops.map(
    (stop) => rgbaOf(inkColor(stop.color, currentColor)) ?? [0, 0, 0, 0],
  );
  const first = at[0];
  const period = at[at.length - 1] - first;
  const table = new Float32Array(CONIC_STEPS * 4);
  // a repeating one whose stops span nothing is one colour, the last of
  // them, as a linear or a radial one is (`averageColor`, CSS Images 3,
  // 3.5.1): taken for one that does not repeat, it went round once
  if (gradient.repeating && !(period > 0)) {
    const last = rgba[rgba.length - 1];
    for (let k = 0; k < CONIC_STEPS; k += 1) table.set(last, k * 4);
    return table;
  }
  for (let k = 0; k < CONIC_STEPS; k += 1) {
    let t = (k + 0.5) / CONIC_STEPS;
    // a repeating one's stops go round again from the first, both ways
    if (gradient.repeating && period > 0) {
      t = first + ((((t - first) % period) + period) % period);
    }
    let i = 0;
    while (i < at.length && at[i] <= t) i += 1;
    let c: number[];
    if (i === 0) c = rgba[0];
    else if (i === at.length) c = rgba[at.length - 1];
    else {
      const a = rgba[i - 1];
      const b = rgba[i];
      const span = at[i] - at[i - 1];
      const q = span > 0 ? (t - at[i - 1]) / span : 1;
      // premultiplied, as a gradient mixes its stops (CSS Images 3, 3.5.2)
      const alpha = a[3] + (b[3] - a[3]) * q;
      c = [0, 1, 2].map((j) =>
        alpha > 0
          ? (a[j] * a[3] + (b[j] * b[3] - a[j] * a[3]) * q) / alpha
          : a[j] + (b[j] - a[j]) * q,
      );
      c.push(alpha);
    }
    table.set(c, k * 4);
  }
  return table;
}

/** How finely a turn of a conic gradient is looked up: a tenth of a degree. */
const CONIC_STEPS = 3600;

/** Where a conic gradient's centre is in a box `w` by `h`, and the share
 *  of a turn a point is round it, clockwise from where the stops start. */
export function conicPlace(
  gradient: ConicGradient,
  w: number,
  h: number,
): { cx: number; cy: number; turn: (x: number, y: number) => number } {
  const cx = resolve(gradient.at[0], w);
  const cy = resolve(gradient.at[1], h);
  const from = gradient.from;
  return {
    cx,
    cy,
    turn: (x, y) => {
      const angle = Math.atan2(x - cx, cy - y) - from;
      const t = angle / (2 * Math.PI);
      return t - Math.floor(t);
    },
  };
}

/** The pictures of the conic gradients drawn, by what each is drawn from:
 *  a box's background drawn again draws the picture it drew. */
const CONIC_IMAGES = new Map<string, unknown>();

/** The most pixels a conic gradient's picture is made of: past it, the
 *  gradient draws nothing, as it did before it was drawn at all. */
const CONIC_MOST = 4096 * 4096;

/**
 * A `conic-gradient()` across a box (CSS Images 4, 3.3), as a picture its
 * size, worked out a pixel at a time from the angle of the pixel's centre
 * round the gradient's, and filled as a pattern from the box's corner: no
 * context has a conic gradient of its own. Kept by what it was made from.
 */
function conicFill(
  ctx: PaintContext,
  gradient: ConicGradient,
  x: number,
  y: number,
  w: number,
  h: number,
  currentColor: string,
): GradientFill | null {
  if (!ctx.createPattern && !ctx.drawImage) return null;
  if (Math.ceil(w) * Math.ceil(h) > CONIC_MOST) return null;
  // one thinner than that and longer than a server makes a picture is made
  // as long as it makes one and drawn out to its length, with a pixel past
  // each end for the first and the last to be filtered with
  const width = Math.min(PIXMAP_SIDE, Math.max(1, Math.ceil(w)));
  const height = Math.min(PIXMAP_SIDE, Math.max(1, Math.ceil(h)));
  const endX = w > PIXMAP_SIDE ? 1 : 0;
  const endY = h > PIXMAP_SIDE ? 1 : 0;
  const kx = endX ? w / (width - 2) : 1;
  const ky = endY ? h / (height - 2) : 1;
  const key = `${width * kx}x${height * ky} ${currentColor} ${JSON.stringify(gradient)}`;
  let image = CONIC_IMAGES.get(key);
  if (image === undefined) {
    const table = conicTable(gradient, currentColor);
    const { turn } = conicPlace(gradient, w, h);
    const data = new Uint8ClampedArray(width * height * 4);
    for (let py = 0; py < height; py += 1) {
      for (let px = 0; px < width; px += 1) {
        const k = Math.min(
          CONIC_STEPS - 1,
          Math.floor(
            turn((px - endX + 0.5) * kx, (py - endY + 0.5) * ky) * CONIC_STEPS,
          ),
        );
        const o = (py * width + px) * 4;
        // straight RGBA, as a canvas's pixels are
        data[o] = table[k * 4] * 255;
        data[o + 1] = table[k * 4 + 1] * 255;
        data[o + 2] = table[k * 4 + 2] * 255;
        data[o + 3] = table[k * 4 + 3] * 255;
      }
    }
    image = new ntk.Image({ width, height, data });
    if (CONIC_IMAGES.size > 64) CONIC_IMAGES.clear();
    CONIC_IMAGES.set(key, image);
  }
  const matrix: GradientFill['matrix'] = [
    kx,
    0,
    0,
    ky,
    x - endX * kx,
    y - endY * ky,
  ];
  // a context with no patterns draws the picture itself (`fillGradient`)
  if (!ctx.createPattern) return { style: null, matrix, image };
  const style = ctx.createPattern(image, 'no-repeat');
  if (!style) return null;
  return { style, matrix };
}
