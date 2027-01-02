// The computed style: what the cascade produces and what everything below it
// reads. One flat object per element, built once per style pass and then
// treated as immutable — layout reads it many times and writes to it never,
// which is what lets a resize skip the whole cascade.
//
// Two rules the shape encodes:
//
//  - **Inherited and non-inherited properties are separated by construction.**
//    `inherit(parent)` copies the inherited half and resets the rest to its
//    initial value, so "did I remember to reset `border-width` on the child"
//    is not a question that can be got wrong one property at a time.
//  - **Nothing here depends on the containing block.** Percentages and `auto`
//    survive as `Len`s (see values.ts). A style computed at one width is
//    correct at every width, which is the whole of the resize story.
import { Document } from 'domhandler';
import { VISITED_STYLE, visitedSeen } from './visited.js';
import { parseWhiteSpace } from './white-space.js';
import { INTRINSIC_AUTO } from '../layout/remembered.js';
import {
  NO_PASSIVE,
  OFFSET_LONGHANDS,
  PASSIVE,
  interestDelayLonghands,
  PAGE_BREAKS,
  pageBreakLonghand,
  offsetLonghands,
} from './passive-properties.js';
import { MIXED_PASSIVE, MIXED_PASSIVE_INHERITED } from './passive-mix.js';
import {
  AUTO,
  alphaOf,
  fontSizeBasis,
  fourSides,
  currentColorIn,
  inkColor,
  isTransparent,
  keptColorText,
  keywordFontSize,
  liveSource,
  waitsForColor,
  parseAlpha,
  parseZoom,
  parseColor,
  isPct,
  parseLength,
  isMathFunction,
  parseNumber,
  parseStretch,
  parseWeight,
  resolve,
  snapBorderWidth,
  splitCommas,
  splitValue,
  trimValue,
  COLOR_SOURCES,
} from './values.js';
import type { FontSizeBasis, Len, Pct, UnitContext } from './values.js';
import { paintKeyOf } from './paint-image.js';
import { mathAnglePercentage } from './math.js';
import { fadeKeyOf, fadeOf } from './cross-fade.js';
import type { FadePart } from './cross-fade.js';
import { firstOf, mapList, ruleInset, ruleList, single } from './gap-rule.js';
import type { RuleInset, RuleList } from './gap-rule.js';
import { cornerShapeOf } from './corner-shape.js';
import { CORNER_SIDE_NAMES, cornerSideLonghands } from './corner-sides.js';
import { parseCursor } from './cursor.js';
import { textIndentParts } from './text-indent.js';
import { CALC_SIZE, calcSizeOf } from './calc-size.js';
import { stretches } from './stretch.js';
import {
  parseMath,
  parseMathAngleWith,
  parseMathChannel,
  parseMathNumberWith,
} from './calc.js';
import {
  crossFadeSyntax,
  gradientSyntax,
  lightDarkImage,
} from './gradient-syntax.js';
import { unprefixedGradient } from './webkit-gradient.js';
import {
  joinFamilies,
  keyedFamily,
  withoutQuotedGenerics,
  parseModifiedUrl,
  parseUrl,
  readFamilies,
  resolutionOf,
} from './parse.js';
import { withLinkParams } from './link-params.js';
import { corsOfKey, requestKeyed } from '../url.js';
import { objectFit, readString } from './grammars.js';
import type { FamilyName } from './parse.js';
import { decodesImageType } from '../image-types.js';
import { pick } from '../srcset.js';
import type { ImageSource } from '../srcset.js';
import { closingParen, CustomProps } from './vars.js';
import { validName } from './containers.js';
import {
  CONTENT_ALT,
  parseContent,
  parseCounterList,
  parseListStyleType,
  parseQuotes,
  quotesInherited,
  quotesOfParent,
} from './content.js';
import type { ContentItem, CounterChange, Quotes } from './content.js';
import {
  lengthIn,
  parseAngle,
  parseRotate,
  parseScale,
  parseTransform,
  webkitLengths,
} from './transform.js';
import { notePathUrl, pathSubpaths } from './motion.js';
import type { CoordBox, Motion, MotionPath, RaySize } from './motion.js';
import type { TransformFunction, Turn } from './transform.js';
import { colourFilter, parseFilter } from './filter.js';
import type { FilterFunction } from './filter.js';
import {
  ANIMATION_LONGHANDS,
  NO_ANIMATIONS,
  NO_TRANSITIONS,
  TRANSITION_LONGHANDS,
  animationLonghand,
  parseAnimation,
  parseTransition,
  transitionLonghand,
} from './animation.js';
import type { Animations, Transitions } from './animation.js';
import {
  LIGHT_DARK,
  SYSTEM_COLOR,
  colorSchemeKeywords,
  lightDark,
  mixIn,
  rgbaOf,
  systemColors,
  usedColorScheme,
  hueArc,
} from './color.js';
import { svgPaint } from './shapes.js';
import { parseBasicShape, polygonHead } from './basic-shape.js';
import { parseObjectViewBox } from './object-view-box.js';
import {
  parseTextTransform,
  parseWordSpaceTransform,
} from './text-transform.js';
import { parseTextAutospace } from './autospace.js';
import {
  parseTextBox,
  parseTextBoxEdge,
  parseTextBoxTrim,
} from './text-box.js';
import type { TextBoxTrim } from './text-box.js';
import {
  isShapeImage,
  namesShapeBox,
  saysWhere,
  shapeMarginComputed,
  shapeOutsideSpecified,
  shapeThresholdComputed,
} from './shape-outside.js';
import {
  autoInset,
  isAutoInset,
  NO_DECORATION_INSET,
  parseDecorationInset,
} from './decoration-inset.js';
import type { AutoInset } from './decoration-inset.js';
import type { ObjectViewBox } from './object-view-box.js';
import {
  anchorMathValue,
  nestedValue,
  parseAnchor,
  parseAnchorMath,
  parseAnchorSize,
  parsePositionArea,
  parseTryFallbacks,
  readsAnchor,
} from './anchor.js';
import type {
  AnchorInset,
  AnchorRef,
  AnchorSize,
  AnchorSizeRef,
  InsetSide,
  PositionArea,
  TryOption,
} from './anchor.js';
import {
  NO_TIMELINE_TRIGGERS,
  RANGE_END,
  RANGE_START,
  applyTimelineTrigger,
  parseAnimationRanges,
  parseEdges,
  parseTriggerScope,
} from './triggers.js';
import type { RangeEdge, TimelineTriggers, TriggerScope } from './triggers.js';
import { systemFontKeyword, systemFontOf } from './font-specified.js';
import { absoluteImageText } from './image-text.js';
import {
  serializeIdent,
  unescapeIdent,
  viewTransitionClass,
  viewTransitionGroup,
  viewTransitionName,
} from './specified.js';
import type { BasicShape } from './basic-shape.js';

/** `writing-mode`'s values (CSS Writing Modes 4, 3.1). */
export type WritingMode =
  | 'horizontal-tb'
  | 'vertical-rl'
  | 'vertical-lr'
  | 'sideways-rl'
  | 'sideways-lr';

/** What each value `writing-mode` is written with computes to: its own
 *  five, and SVG 1.1's, which pages written for IE still use (`-ms-
 *  writing-mode: tb-rl`) and every browser still reads (3.1.1). */
const WRITING_MODES: Readonly<Record<string, WritingMode>> = {
  'horizontal-tb': 'horizontal-tb',
  'vertical-rl': 'vertical-rl',
  'vertical-lr': 'vertical-lr',
  'sideways-rl': 'sideways-rl',
  'sideways-lr': 'sideways-lr',
  lr: 'horizontal-tb',
  'lr-tb': 'horizontal-tb',
  rl: 'horizontal-tb',
  'rl-tb': 'horizontal-tb',
  tb: 'vertical-rl',
  'tb-rl': 'vertical-rl',
  'tb-lr': 'vertical-lr',
};

/** Whether a writing mode's lines run down the page (or up it, for
 *  `sideways-lr`): any but `horizontal-tb`. */
export function verticalMode(mode: WritingMode): boolean {
  return mode !== 'horizontal-tb';
}

/** The boxes of CSS Ruby 1's layout model (2.1). */
export type RubyKind =
  | 'ruby'
  | 'ruby-base'
  | 'ruby-text'
  | 'ruby-base-container'
  | 'ruby-text-container';

const RUBY_KINDS = new Set<string>([
  'ruby',
  'ruby-base',
  'ruby-text',
  'ruby-base-container',
  'ruby-text-container',
]);

export type Display =
  | 'none'
  | 'block'
  | 'inline'
  | 'inline-block'
  | 'list-item'
  | 'flex'
  | 'inline-flex'
  | 'table'
  | 'inline-table'
  | 'table-row'
  | 'table-row-group'
  | 'table-header-group'
  | 'table-footer-group'
  | 'table-cell'
  | 'table-caption'
  | 'table-column'
  | 'table-column-group'
  | 'contents';

/** A grid track's sizing: its minimum and maximum sizing functions (CSS
 *  Grid 1, 7.2.3). A plain length is both; `auto` is a minimum of the
 *  items' min-content and a maximum of their max-content. */
export interface GridTrack {
  min: Len | 'min-content' | 'max-content';
  /** `fit-content()`'s argument is `fit`. */
  max: Len | 'min-content' | 'max-content' | { fr: number } | { fit: Len };
}

/** A track as it was written, which `getComputedStyle` reads it as
 *  (`computed.ts`): a size alone, `minmax()` or `fit-content()`, since
 *  `1fr` and `minmax(auto, 1fr)` come to one track. */
export interface WrittenTrack {
  track: GridTrack;
  form: 'size' | 'minmax' | 'fit';
}

/** A track list's parts as written: groups of line names, tracks, and
 *  `repeat()`s of them, which the computed value keeps (CSS Grid 1, 7.2.6:
 *  an element that is no grid container reads it so). */
export type WrittenPart =
  | { names: string[] }
  | WrittenTrack
  | { repeat: number | 'auto-fill' | 'auto-fit'; parts: WrittenPart[] };

/** `grid-template-columns` or `-rows`: its tracks and the names of the
 *  lines between them — `names[i]` the line's before track `i`, and the
 *  last the line's after the last track — and a `repeat()` whose count the
 *  width decides (`auto-fill`, `auto-fit`): where it goes, its tracks and
 *  its own lines' names, and the names of the line after it. */
export interface GridTemplate {
  tracks: GridTrack[];
  names: string[][];
  repeat: {
    at: number;
    tracks: GridTrack[];
    names: string[][];
    after: string[];
    /** `auto-fit`, whose repetitions no item is in collapse. */
    fit: boolean;
  } | null;
  /** `subgrid` (CSS Grid 2, 9), with no tracks of its own: its parent
   *  grid's over the lines it spans. These are the names it gives those
   *  lines, a group a line: the ones before a `repeat(auto-fill, …)`, the
   *  groups that repeats, and the ones after it, which the span the box
   *  has counts out (`subgridNames` in `layout/css-grid.ts`). */
  subgrid?: SubgridNames;
  /** Its parts as written, for `getComputedStyle`. */
  written?: WrittenPart[];
}

/** A subgrid's `<line-name-list>`, a group of names a line. */
export interface SubgridNames {
  names: string[][];
  fill: { names: string[][]; after: string[][] } | null;
  /** The groups as written after `subgrid`, each `repeat()` kept, which
   *  an element that is no grid reads them as; '' for none. */
  text: string;
}

/** `grid-template-areas` (CSS Grid 1, 7.3): how many rows and columns its
 *  strings make, and each named area's lines, from zero, start and end. */
export interface GridAreas {
  rows: number;
  columns: number;
  areas: Map<string, { rows: [number, number]; columns: [number, number] }>;
}

/** One of a `box-shadow`'s shadows, in device pixels. */
/** `scroll-snap-type`'s axes and strictness, `mandatory` or not. */
export interface ScrollSnapType {
  axis: 'x' | 'y' | 'block' | 'inline' | 'both' | 'pair';
  mandatory: boolean;
}

/** One axis of `scroll-snap-align`. */
export type SnapAlign = 'none' | 'start' | 'end' | 'center';

/** Every axis `none`: no snap area. */
export const NO_SNAP_ALIGN: readonly [SnapAlign, SnapAlign] = Object.freeze([
  'none',
  'none',
]);

export interface BoxShadow {
  x: number;
  y: number;
  blur: number;
  spread: number;
  /** A colour as `parseColor` leaves it, `currentColor` included. */
  color: string;
  /** The colour as written where it is no legacy sRGB colour
   *  (`keptColorText`), which runs in Oklab (`colorEnd`). */
  source?: string;
  inset: boolean;
}

/** A gradient's colour stop: its colour, at a position along the gradient
 *  or, with none, where its neighbours put it. */
export interface GradientStop {
  color: string;
  at: Len | null;
}

/** How a gradient's colours mix where one of them waits for
 *  `currentColor`: outside sRGB, or by a hint, with a stop whose colour is
 *  the element's, which only its use has (`gradientInInk`). The stops'
 *  colours as written, the hint before each, and the interpolation. */
export interface GradientMix {
  written: string[];
  hints: (Len | null)[];
  space: string;
  hue: string;
}

/** A `linear-gradient()` (CSS Images 3, 3.1): its direction, an angle
 *  clockwise from up or a corner the box's shape turns into one, and its
 *  colour stops. */
export interface LinearGradient {
  kind: 'linear';
  angle: number;
  corner: 'top left' | 'top right' | 'bottom left' | 'bottom right' | null;
  stops: GradientStop[];
  /** A `repeating-linear-gradient()` (CSS Images 3, 3.4): its stops, from
   *  the first to the last, again and again along the whole line. */
  repeating?: true;
  mix?: GradientMix;
}

/** A `radial-gradient()` (CSS Images 3, 3.2): its ending shape, a circle or
 *  an ellipse; that shape's size, a keyword for the side or the corner of
 *  the box it reaches or the radii it was given, one for a circle and two
 *  for an ellipse; its centre, a position in the box; and its colour stops,
 *  along the ray from the centre to the shape's edge. */
export interface RadialGradient {
  kind: 'radial';
  circle: boolean;
  extent: RadialExtent | null;
  radii: [Len, Len] | null;
  at: [Len, Len];
  stops: GradientStop[];
  /** A `repeating-radial-gradient()`, its rings again and again out to
   *  every corner of the box (CSS Images 3, 3.4). */
  repeating?: true;
  mix?: GradientMix;
}

export type RadialExtent =
  'closest-side' | 'closest-corner' | 'farthest-side' | 'farthest-corner';

/** An image a gradient function draws. */
/** A `conic-gradient()` (CSS Images 4, 3.3): its stops around a centre,
 *  clockwise from the angle it starts at, a position in percentages of a
 *  turn — an angle's taken as its share of 360deg. */
export interface ConicGradient {
  kind: 'conic';
  /** Where the stops start, clockwise from up, in radians. */
  from: number;
  at: [Len, Len];
  stops: GradientStop[];
  /** A `repeating-conic-gradient()`: its stops again and again round. */
  repeating?: true;
  mix?: GradientMix;
}

export type Gradient = LinearGradient | RadialGradient | ConicGradient;

/** A linear gradient's angle across a box `w` by `h`: its own, or the
 *  one a corner gives it there, whose perpendicular runs through the other
 *  two corners. */
export function lineAngle(
  gradient: LinearGradient,
  w: number,
  h: number,
): number {
  if (!gradient.corner) return gradient.angle;
  const turn = Math.atan2(h, w);
  return gradient.corner === 'top right'
    ? turn
    : gradient.corner === 'bottom right'
      ? Math.PI - turn
      : gradient.corner === 'bottom left'
        ? Math.PI + turn
        : 2 * Math.PI - turn;
}

/**
 * Where each of a gradient's stops is along a line `length` long, as a
 * fraction of it (CSS Images 3, 3.5.1): a stop without a position is
 * spread evenly between its neighbours', the first at 0 and the last at 1
 * where they have none, and none is before the one before it.
 */
export function stopOffsets(stops: GradientStop[], length: number): number[] {
  const at: (number | null)[] = stops.map((stop) =>
    stop.at === null
      ? null
      : length > 0
        ? resolve(stop.at, length) / length
        : 0,
  );
  if (at[0] === null) at[0] = 0;
  if (at[at.length - 1] === null) at[at.length - 1] = 1;
  for (let i = 1; i < at.length; i += 1) {
    if (at[i] === null) {
      // spread the ones without a position between the ones with
      let j = i;
      while (at[j] === null) j += 1;
      const from = at[i - 1]!;
      const to = at[j]!;
      for (let k = i; k < j; k += 1) {
        at[k] = from + ((to - from) * (k - i + 1)) / (j - i + 1);
      }
    }
    at[i] = Math.max(at[i]!, at[i - 1]!);
  }
  return at as number[];
}

/** Where a grid item starts or ends (CSS Grid 1, 8.3): a line, counted
 *  among the lines of a name where it has one; a span, to a line of a name
 *  where it has one; a name alone, an area's edge or a line's; or auto. */
export type GridLine =
  | { line: number; name?: string }
  | { span: number; name?: string }
  | { name: string }
  | null;

export interface ClipRect {
  top: number | null;
  right: number | null;
  bottom: number | null;
  left: number | null;
}

/** Whether a length is one `padding` takes: not `auto`, not negative. A
 *  `calc()` with a percentage in it has no sign until layout, which clamps
 *  it at zero (CSS Values 4 10.12). */
function notNegative(len: Len): boolean {
  if (len === AUTO) return true;
  if (typeof len === 'number') return len >= 0;
  return len.px !== undefined || len.pct >= 0;
}

/** A size or a gap, which may not be negative: a negative length is none,
 *  and the declaration goes (CSS 2.1 10.2, 10.4, 10.5, 10.7), but a math
 *  function below nought is nought (CSS Values 4, 10.12), which is what
 *  `calc(10px - 0.5em)` at a font size of 40px is (WPT's
 *  `css-align/parsing/*gap-computed`, `css-sizing/parsing/max-*-computed`). */
function nonNegativeLen(len: Len | null, value: string): Len | null {
  if (len === null || (!belowNought(len) && notNegative(len))) return len;
  if (!isMathFunction(value)) return null;
  return typeof len === 'number' ? 0 : { pct: 0 };
}

/** Whether a length is a percentage and nothing else, below nought, which a
 *  calculation that comes to one is held at nought for as it computes, with
 *  no box to ask. */
function belowNought(len: Len): boolean {
  return isPct(len) && !len.of && !len.px && len.pct < 0;
}

function validPadding(len: Len | null): boolean {
  if (len === null || len === AUTO) return false;
  return notNegative(len);
}

/** One side's `scroll-padding`: a math function that comes to less than
 *  nought is nought, where a literal below it is no value (CSS Values 4,
 *  10.12). A physical name and a logical pair both read a side with it. */
function scrollPaddingOf(value: string, ctx: UnitContext): Len | null {
  const len = parseLength(value, ctx);
  return len !== null && isMathFunction(value)
    ? nonNegativeLen(len, value)
    : len;
}

/** `scroll-padding` takes what `padding` does and `auto` (CSS Scroll Snap 1,
 *  6.1), a percentage being of the scrollport. */
function validScrollPadding(len: Len | null): boolean {
  return len === AUTO || validPadding(len);
}

/** `auto`, or `rect()` of four lengths or `auto`s, commas between them or
 *  not; undefined for anything else, which leaves the value as it was. */
function parseClip(
  value: string,
  ctx: UnitContext,
): ClipRect | null | undefined {
  const v = value.trim();
  if (/^auto$/i.test(v)) return null;
  // a side may be a math function, whose parentheses and spaces are its own
  const m = /^rect\((.*)\)$/is.exec(v);
  if (!m) return undefined;
  const commas = splitCommas(m[1]);
  const parts =
    commas.length > 1
      ? commas.map((p) => p.trim())
      : splitValue(m[1].trim()).filter(Boolean);
  if (parts.length !== 4) return undefined;
  const edges: (number | null)[] = [];
  for (const part of parts) {
    if (/^auto$/i.test(part)) {
      edges.push(null);
      continue;
    }
    const len = parseLength(part, ctx);
    if (typeof len !== 'number') return undefined;
    edges.push(len);
  }
  return { top: edges[0], right: edges[1], bottom: edges[2], left: edges[3] };
}

/** The box a `clip-path`'s shape is measured in, a `<geometry-box>` (CSS
 *  Masking 1, 5.1). */
export type ClipBox =
  'margin-box' | 'border-box' | 'padding-box' | 'content-box';

/**
 * `clip-path` (CSS Masking 1, 5.1): a rectangle in a box of the element's,
 * its corners rounded or not — a `<basic-shape-rect>` (CSS Shapes 1, 3.1)
 * — or a polygon, kept as the function it was written as, since each
 * measures its lengths its own way and a percentage among them has no
 * pixels before layout. The element shows through it, and everything in
 * it does.
 */
export interface ClipPath {
  box: ShapeBox;
  /** The box as named, where that is one of SVG's, which computes to its
   *  own name. */
  named?: string;
  /** What the four lengths are: `inset()`'s, how far in from the box's
   *  top, right, bottom and left; `rect()`'s, those four edges from its top
   *  and its left, `auto` the box's own; `xywh()`'s, the rectangle's left
   *  and top from the box's, and its width and height. Null for a box
   *  named alone, which is the shape: the whole of it, rounded as the
   *  element's corners are. */
  shape: 'inset' | 'rect' | 'xywh' | 'polygon' | 'basic' | 'url' | null;
  lengths: readonly [Len, Len, Len, Len];
  /** `polygon()`'s vertices, across and down from the box's top left by
   *  turns, a percentage of its width or its height; null for any other
   *  shape. */
  points: readonly Len[] | null;
  /** Which of a polygon's points are inside where its edges cross. */
  fillRule: 'nonzero' | 'evenodd';
  /** How far a polygon's corners are rounded, where they are. */
  round?: number;
  /** `round`: the corners' radii across, and down where they differ, as
   *  `border-radius` has them — a percentage is of the box, and not of the
   *  rectangle in it. Null for square corners. */
  radii: readonly [Len, Len, Len, Len] | null;
  radiiY: readonly [Len, Len, Len, Len] | null;
  /** `circle()`, `ellipse()`, `path()` or `shape()`, laid down as polygons
   *  in the box (`shapePolygons`); null for any other shape. */
  basic?: BasicShape | null;
  /** Whether a circle or an ellipse said where it is, which its computed
   *  value says only then: `shape-outside`'s alone. */
  atGiven?: boolean;
  /** A `<clipPath>` element by its id, `url(#id)`, and the device pixels
   *  to its user unit; the URL of the document it is in, where it is
   *  another; null for any other shape. */
  url?: { id: string; scale: number; doc?: string } | null;
}

/** The box a `border-shape`'s shape is laid down in: a `<geometry-box>`,
 *  or the one half way between the border box's edge and the padding
 *  box's (CSS Borders 4, 7.3). */
export type ShapeBox = ClipBox | 'half-border-box';

/**
 * `border-shape` (CSS Borders 4, 7): the border drawn as a shape rather
 * than along the box's edges. One shape is a stroke along it, as wide as
 * the relevant side's border, in its colour; two are the area between
 * them, `outer` and `inner`, filled in that colour. Each is laid down in a
 * box of the element's (`ShapeBox`), defaulting to the half-border box for
 * one shape, and to the border box and the padding box for two.
 */
export interface BorderShape {
  outer: BorderShapePart;
  inner: BorderShapePart | null;
}
export interface BorderShapePart {
  shape: BasicShape;
  box: ShapeBox;
  /** Whether a circle or an ellipse said where it is (`ClipPath.atGiven`). */
  atGiven: boolean;
}

/** A shape as the `clip-path` it would be in a border box, which is what
 *  runs between two and writes them. */
export function shapeAsClip(part: BorderShapePart): ClipPath {
  const { shape, atGiven } = part;
  const box = 'border-box' as const;
  if (shape.kind === 'polygon') {
    return {
      ...NO_SHAPE,
      box,
      shape: 'polygon',
      points: shape.points,
      fillRule: shape.rule,
      ...(shape.round ? { round: shape.round } : null),
    };
  }
  if ('lengths' in shape) {
    const { kind, lengths, radii, radiiY } = shape;
    return { ...NO_SHAPE, box, shape: kind, lengths, radii, radiiY };
  }
  return { ...NO_SHAPE, box, shape: 'basic', basic: shape, atGiven };
}

/** The shape a `clip-path` is; null for a box or a `url()`. */
export function clipAsShape(clip: ClipPath): BasicShape | null {
  if (clip.shape === 'basic') return clip.basic ?? null;
  if (clip.shape === 'polygon') {
    return {
      kind: 'polygon',
      points: clip.points!,
      rule: clip.fillRule,
      ...(clip.round ? { round: clip.round } : null),
    };
  }
  if (!clip.shape || clip.shape === 'url') return null;
  const { shape: kind, lengths, radii, radiiY } = clip;
  return { kind, lengths, radii, radiiY };
}

/** The boxes `border-shape` names. */
const SHAPE_BOXES: Record<string, ShapeBox> = {
  'half-border-box': 'half-border-box',
};

/**
 * `none`, or one or two basic shapes, each with the box it is laid down in
 * after it; undefined for anything else, which leaves the value as it was.
 */
export function parseBorderShape(
  value: string,
  ctx: UnitContext,
): BorderShape | null | undefined {
  const v = value.trim();
  if (/^none$/i.test(v)) return null;
  const read: {
    shape: BasicShape;
    box: ShapeBox | null;
    atGiven: boolean;
  }[] = [];
  for (const part of splitValue(v)) {
    const word = part.toLowerCase();
    const box = SHAPE_BOXES[word] ?? CLIP_BOXES[word];
    if (box) {
      const last = read[read.length - 1];
      if (!last || last.box) return undefined;
      last.box = box;
      continue;
    }
    const shape = parseBasicShape(part, ctx, (radii) => parseRadii(radii, ctx));
    if (!shape || read.length === 2) return undefined;
    read.push({ shape, box: null, atGiven: saysWhere(part) });
  }
  if (!read.length) return undefined;
  const [outer, inner] = read;
  // two that are one shape in one box are that shape's stroke, as Chromium
  // reads it back
  const one =
    !inner ||
    ((outer.box ?? 'border-box') === (inner.box ?? 'padding-box') &&
      sameValue(outer.shape, inner.shape));
  if (one) {
    return {
      outer: {
        ...outer,
        box: outer.box ?? (inner ? 'border-box' : 'half-border-box'),
      },
      inner: null,
    };
  }
  return {
    outer: { ...outer, box: outer.box ?? 'border-box' },
    inner: { ...inner, box: inner.box ?? 'padding-box' },
  };
}

/** The boxes `clip-path` names; an SVG one is the CSS box that stands for
 *  it on an element with a CSS layout box (5.1). */
const CLIP_BOXES: Record<string, ClipBox> = {
  'margin-box': 'margin-box',
  'border-box': 'border-box',
  'padding-box': 'padding-box',
  'content-box': 'content-box',
  'fill-box': 'content-box',
  'stroke-box': 'border-box',
  'view-box': 'border-box',
};

/** The shapes that are neither a rectangle nor a polygon, each laid down
 *  as polygons (`parseBasicShape`). */
const BASIC_CLIPS = /^(circle|ellipse|path|shape)\(/i;

const NO_LENGTHS = [0, 0, 0, 0] as const;

/** A clip's fields that a shape of another kind leaves empty. */
const NO_SHAPE = {
  lengths: NO_LENGTHS,
  radii: null,
  radiiY: null,
  points: null,
  fillRule: 'nonzero',
} as const;

/** Lengths as a computed value holds them: CSS pixels and percentages,
 *  which nothing here scales. */
const CSS_PIXELS: UnitContext = { em: 16, rem: 16, vw: 0, vh: 0, scale: 1 };

/** A basic shape of `offset-path`'s computed value, without its box, read
 *  as `shape-outside` reads one, which writes it back the same way
 *  (`shapeOutsideText`); null where it is none. */
export function computedShapeOf(
  text: string,
  ctx: UnitContext = CSS_PIXELS,
): ClipPath | null {
  const shape = parseClipPath(text, ctx);
  if (!shape || shape.shape === 'url' || shape.shape === null) return null;
  return { ...shape, box: 'margin-box', atGiven: saysWhere(text) };
}

/**
 * `none`; a rectangle's function, a box, or the two in either order; or a
 * shape that is no rectangle, which is a value and clips nothing here.
 * Undefined for anything else, which leaves the value as it was.
 */
function parseClipPath(
  value: string,
  ctx: UnitContext,
): ClipPath | null | undefined {
  const v = value.trim();
  if (/^none$/i.test(v)) return null;
  let box: ShapeBox | null = null;
  let svg: { named?: string } = {};
  let shape: Omit<ClipPath, 'box'> | null | undefined;
  for (const part of splitValue(v)) {
    const named =
      CLIP_BOXES[part.toLowerCase()] ?? SHAPE_BOXES[part.toLowerCase()];
    if (named) {
      if (box) return undefined;
      box = named;
      if (part.toLowerCase() !== named) svg = { named: part.toLowerCase() };
      continue;
    }
    if (shape !== undefined) return undefined;
    if (BASIC_CLIPS.test(part) && part.endsWith(')')) {
      const basic = parseBasicShape(part, ctx, (radii) =>
        parseRadii(radii, ctx),
      );
      if (!basic) return undefined;
      shape = { ...NO_SHAPE, shape: 'basic', basic };
    } else if (/^url\(/i.test(part)) {
      // a reference is the whole value, with no box beside it, and one into
      // another document names a `<clipPath>` there
      if (box || splitValue(v).length > 1) return undefined;
      // an address in quotes may have parentheses in it
      const m =
        /^url\(\s*(["'])([^"'#]*)#([^"']+)\1\s*\)$/i.exec(part) ??
        /^url\(\s*()([^"')\s#]*)#([^"')\s]+)\s*\)$/i.exec(part);
      // one that names no element clips nothing, and is kept for a page to
      // read and for the stacking context it makes all the same
      const bare = m ? null : /^url\(\s*(["']?)(.*?)\1\s*\)$/is.exec(part);
      if (!m && !bare?.[2]) return null;
      if (!m) {
        return {
          box: 'border-box',
          ...NO_SHAPE,
          shape: 'url',
          url: { id: '', scale: ctx.scale, doc: bare![2] },
        };
      }
      return {
        box: 'border-box',
        ...NO_SHAPE,
        shape: 'url',
        url: { id: m[3], scale: ctx.scale, ...(m[2] ? { doc: m[2] } : {}) },
      };
    } else if (/^polygon\(/i.test(part)) shape = polygonShape(part, ctx);
    else shape = rectShape(part, ctx);
    if (shape === undefined) return undefined;
  }
  if (shape === null) return null;
  if (shape) return { box: box ?? 'border-box', ...svg, ...shape };
  if (!box) return undefined;
  return {
    box,
    ...svg,
    shape: null,
    lengths: NO_LENGTHS,
    radii: null,
    radiiY: null,
    points: null,
    fillRule: 'nonzero',
  };
}

/**
 * A `clip-path` that is a basic shape, as a drawing's element takes it: the
 * shape, and the reference box it names, or null for `none`, a `url()` and
 * anything else. The box is the SVG one it stands for (CSS Masking 1, 5.1):
 * `fill-box` for the content and padding boxes, `stroke-box` for the border
 * and margin boxes and where none is named.
 */
export function drawingClipOf(
  value: string,
  ctx: UnitContext,
): { shape: BasicShape; box: 'fill-box' | 'stroke-box' | 'view-box' } | null {
  let shape: BasicShape | null = null;
  let box: 'fill-box' | 'stroke-box' | 'view-box' = 'stroke-box';
  for (const part of splitValue(value.trim())) {
    const word = part.toLowerCase();
    if (
      word === 'fill-box' ||
      word === 'content-box' ||
      word === 'padding-box'
    ) {
      box = 'fill-box';
    } else if (
      word === 'stroke-box' ||
      word === 'border-box' ||
      word === 'margin-box'
    ) {
      box = 'stroke-box';
    } else if (word === 'view-box') box = 'view-box';
    else if (!shape && part.endsWith(')')) {
      shape = parseBasicShape(part, ctx, (radii) => parseRadii(radii, ctx));
      if (!shape) return null;
    } else return null;
  }
  return shape ? { shape, box } : null;
}

/** A `clip-path`'s value as `parseClipPath` reads it, null for none and for
 *  what is no value. */
export function clipPathOf(value: string, ctx: UnitContext): ClipPath | null {
  return parseClipPath(value, ctx) ?? null;
}

/**
 * `polygon()` (CSS Shapes 1, 3.1): a fill rule, how far its corners are
 * rounded, or both, and a comma, or none of it, then one vertex or more,
 * each a pair of lengths or percentages; undefined for anything else.
 */
function polygonShape(
  text: string,
  ctx: UnitContext,
): Omit<ClipPath, 'box'> | undefined {
  const m = /^polygon\((.*)\)$/is.exec(text);
  if (!m) return undefined;
  const args = splitCommas(m[1]).map((arg) => arg.trim());
  const head = polygonHead(args, ctx);
  if (!head || !args.length) return undefined;
  const points: Len[] = [];
  for (const arg of args) {
    const pair = splitValue(arg);
    if (pair.length !== 2) return undefined;
    for (const part of pair) {
      const len = parseLength(part, ctx);
      if (len === null || len === AUTO) return undefined;
      points.push(len);
    }
  }
  return {
    shape: 'polygon',
    lengths: NO_LENGTHS,
    radii: null,
    radiiY: null,
    points,
    fillRule: head.rule,
    ...(head.round ? { round: head.round } : null),
  };
}

/** `inset()`, `rect()` or `xywh()`, with the corners it rounds; undefined
 *  for anything else. */
function rectShape(
  text: string,
  ctx: UnitContext,
): Omit<ClipPath, 'box'> | undefined {
  const m = /^(inset|rect|xywh)\((.*)\)$/is.exec(text);
  if (!m) return undefined;
  const shape = m[1].toLowerCase() as 'inset' | 'rect' | 'xywh';
  const parts = splitValue(m[2].trim());
  const round = parts.findIndex((p) => p.toLowerCase() === 'round');
  const sides = round < 0 ? parts : parts.slice(0, round);
  let radii: ClipPath['radii'] = null;
  let radiiY: ClipPath['radiiY'] = null;
  if (round >= 0) {
    const corners = parseRadii(parts.slice(round + 1).join(' '), ctx);
    if (!corners) return undefined;
    [radii, radiiY] = corners;
  }
  // one to four insets, as a margin's sides are written; the other two
  // take all four
  if (
    shape === 'inset' ? !sides.length || sides.length > 4 : sides.length !== 4
  )
    return undefined;
  const lengths: Len[] = [];
  for (let i = 0; i < sides.length; i += 1) {
    const len = parseLength(sides[i], ctx);
    if (len === null) return undefined;
    // only `rect()` has an edge that is `auto`, and a width is not negative
    if (len === AUTO && shape !== 'rect') return undefined;
    if (shape === 'xywh' && i > 1 && !notNegative(len)) return undefined;
    lengths.push(len);
  }
  return {
    shape,
    lengths: fourSides(lengths),
    radii,
    radiiY,
    points: null,
    fillRule: 'nonzero',
  };
}

/**
 * The rule one axis's gaps are drawn with (CSS Gap Decorations 1): its
 * width, in device pixels, its style and colour, as a border side's — the
 * first of each where a list gives each gap its own, which `widths`,
 * `styles` and `colors` then hold (4.5); where a rule is broken
 * (`*-rule-break`) — `none` one rule the gap's length, `normal` broken
 * only where an item spans the gap, `intersection` at every gap it crosses
 * too; how far in each end of a piece of it stands (`*-rule-inset-*`), as
 * cap start, cap end, junction start and junction end, a percentage of the
 * gap it ends at; and next to which items it is drawn
 * (`*-rule-visibility-items`). Shared, as nearly every box has `NO_RULE`.
 */
export interface GapRule {
  width: number;
  style: BorderStyle;
  color: string;
  widths?: RuleList<number>;
  styles?: RuleList<BorderStyle>;
  colors?: RuleList<string>;
  /** What each colour that is no legacy sRGB colour was written as, by the
   *  colour it is drawn in, for a page to read (`COLOR_SOURCES`). */
  colorTexts?: Readonly<Record<string, string>>;
  break: 'none' | 'normal' | 'intersection';
  inset: readonly [RuleInset, RuleInset, RuleInset, RuleInset];
  visibility: 'normal' | 'all' | 'around' | 'between';
}

/** A size as a share of the one its keyword gives a box, and a length or
 *  a percentage added (`ComputedStyle.widthSize`): `size` × the keyword's
 *  size + `plus`. */
export interface SizeOf {
  size: number;
  plus: Len;
  /** How it reads, in CSS pixels: the `calc-size()` it was written as. A
   *  size an interpolation made has none, and reads as the sum it is. */
  text?: string;
  /** The calculation in place of the two numbers, where a function has
   *  `size` in it and no sum says it (`sizeAt`), with what its pixels are
   *  to the device's. */
  calc?: string;
  scale?: number;
  /** Its calculation where it was written, a basis that needs no box written
   *  in for `size`: what an interpolation runs it as. */
  flat?: string;
  /** Whether its basis is a percentage, which runs with no keyword. */
  percent?: true;
  /** What an interpolation made it of, which says how it reads: the two `q`
   *  of the way between, or with no `q` one added to the other. */
  of?: { a: SizeOf; b: SizeOf; q: number | null };
  /** The argument of the `stretch()` it was written as, whose length beside
   *  it is that less the box's edges (`css/stretch.ts`). */
  stretch?: Len;
}

/** Each corner's superellipse parameter (`ComputedStyle.cornerShape`). */
export type CornerShapes = readonly [number, number, number, number];

/** Every corner round, as nearly every box's are: one array, so a style
 *  copies none and a test for it is one comparison. */
export const ROUND_CORNERS: CornerShapes = Object.freeze([
  1, 1, 1, 1,
]) as CornerShapes;

/** `background-position`'s initial value, `0% 0%` (CSS Backgrounds 3, 3.6):
 *  it draws as `0 0` does, and reads as itself. */
const NO_POSITION: [Len, Len] = [{ pct: 0 }, { pct: 0 }];
/** The initial lists of a background's sizes and positions, of one layer
 *  each: these two are always lists, so that an animation can repeat two
 *  of other lengths to the length both divide (CSS Backgrounds 3, 2.2). */
const NO_POSITIONS: [Len, Len][] = [NO_POSITION];
const NO_SIZES: ComputedStyle['backgroundSize'][] = ['auto'];

export type BorderStyle =
  | 'none'
  | 'hidden'
  | 'solid'
  | 'dashed'
  | 'dotted'
  | 'double'
  | 'groove'
  | 'ridge'
  | 'inset'
  | 'outset';

/** A background layer's image: a url, a url at a pixel density other than
 *  1x — the option an `image-set()` chose (`imageSetOf`) — a gradient, or
 *  none. */
export type BackgroundImage = string | ImageSource | Gradient | null;

/** An image a url names: the url, or the url and its density where that
 *  is not 1x, which is its size (`atDensity`). A 1x choice is the url
 *  alone, as `url()` writes it. */
export type UrlImage = string | ImageSource;

/** A gradient `list-style-image` names: what is drawn, and its text with
 *  its relative lengths resolved, which `getComputedStyle` reads. */
export interface GradientImage {
  gradient: Gradient;
  text: string;
}

/** A `list-style-image`'s gradient, where it is one. */
export function listGradientOf(
  image: UrlImage | GradientImage | null,
): GradientImage | null {
  return image !== null && typeof image === 'object' && 'gradient' in image
    ? image
    : null;
}

/** A gradient `list-style-image` names, as the style keeps it; null for an
 *  image function this draws no marker as. */
function listGradient(text: string, ctx: UnitContext): GradientImage | null {
  const gradient = parseGradient(text, ctx);
  return gradient && { gradient, text: absoluteImageText(text, ctx) };
}

/** A layer image's url, where it names one. */
export function urlOf(image: BackgroundImage | GradientImage): string | null {
  if (typeof image === 'string') return image;
  return image !== null && 'url' in image ? image.url : null;
}

/** A layer image's pixel density: the resolution of the `image-set()`
 *  option it was chosen from, and 1 for anything else. */
export function densityOf(image: BackgroundImage | GradientImage): number {
  return image !== null && typeof image !== 'string' && 'url' in image
    ? image.density
    : 1;
}

/** A layer image as a url's, where it is one. */
export function urlImageOf(image: BackgroundImage): UrlImage | null {
  return typeof image === 'string' || (image !== null && 'url' in image)
    ? image
    : null;
}

/** A layer image's gradient, where it is one. */
export function gradientOf(image: BackgroundImage): Gradient | null {
  return image !== null && typeof image !== 'string' && 'kind' in image
    ? image
    : null;
}

/** An intrinsic size: `min-content`, `max-content` or `fit-content`, and
 *  `fit-content()`, whose argument stands in for the room (`fit`). */
export type ContentSize =
  | 'min-content'
  | 'max-content'
  | 'fit-content'
  /** What the box's margins leave of its containing block (CSS Sizing 4),
   *  `-webkit-fill-available` and `-moz-available` as browsers wrote it. */
  | 'stretch'
  | { fit: Len };

/** `alignment-baseline`'s keywords (CSS Inline 3, 4.2.1). */
export type AlignmentBaseline =
  | 'baseline'
  | 'text-bottom'
  | 'alphabetic'
  | 'ideographic'
  | 'middle'
  | 'central'
  | 'mathematical'
  | 'hanging'
  | 'text-top'
  /** `vertical-align: middle`, which reads back as `middle` and is not it:
   *  every browser keeps CSS 2.1's (10.8.1), the box's own middle on its
   *  parent's, and the longhand alone sets the two fonts' on each other. */
  | 'box-middle'
  /** An image's `align=middle` (HTML 15.4.3), which CSS has no keyword for:
   *  Blink's and WebKit's name for it, a `vertical-align` alone. */
  | '-webkit-baseline-middle';
/** `baseline-shift` as it computes (CSS Inline 3, 4.2.2). */
export type BaselineShift =
  'sub' | 'super' | 'top' | 'center' | 'bottom' | number | Pct;

const ALIGNMENT_BASELINES: ReadonlySet<string> = new Set([
  'baseline',
  'text-bottom',
  'alphabetic',
  'ideographic',
  'middle',
  'central',
  'mathematical',
  'hanging',
  'text-top',
]);
const isAlignmentBaseline = (v: string): v is AlignmentBaseline =>
  ALIGNMENT_BASELINES.has(v);

/** A `baseline-shift`, or null for what is none. SVG 1.1's `baseline` is a
 *  shift of nothing. */
function baselineShiftOf(
  value: string,
  ctx: UnitContext,
): BaselineShift | null {
  const v = value.trim().toLowerCase();
  switch (v) {
    case 'sub':
    case 'super':
    case 'top':
    case 'center':
    case 'bottom':
      return v;
    case 'baseline':
      return 0;
  }
  const len = parseLength(value, ctx);
  return len === AUTO ? null : len;
}

/** Whether a box sits on its parent's baseline by its own and no more:
 *  `vertical-align: baseline`. */
export function onBaseline(style: ComputedStyle): boolean {
  return style.alignmentBaseline === 'baseline' && style.baselineShift === 0;
}

/** The line box's edge, or its middle, that a `baseline-shift` sets a box
 *  against, and what is in it with it; null for one raised from its parent's
 *  baseline. */
export function lineEdgeOf(
  style: ComputedStyle,
): 'top' | 'center' | 'bottom' | null {
  const shift = style.baselineShift;
  return shift === 'top' || shift === 'bottom' || shift === 'center'
    ? shift
    : null;
}

export interface ComputedStyle {
  // --- inherited ------------------------------------------------------------
  color: string;
  /**
   * The colour `color` was read from, where its computed value keeps a
   * space of its own — an `oklch()`, a `color-mix()`, a relative colour —
   * and null where it is a legacy sRGB colour (`keptColorText`). The field
   * itself is sRGB, which is what every drawing context reads; this is for
   * `getComputedStyle` alone (`cssomColor`), and holds only while it reads
   * to the field's value. Each colour `getComputedStyle` answers for has
   * one: `backgroundColorSource`, the borders' and `outlineColorSource`.
   */
  colorSource: string | null;
  /**
   * The colour scheme the element is drawn in (CSS Color Adjust 1, 2.2):
   * its `color-scheme` resolved against the scheme the palette is, which
   * stands for the reader's preference, as it does for `@media
   * (prefers-color-scheme)`. What a `light-dark()` picks by. `normal` is
   * the palette's own, since the palette is this renderer's default look,
   * unless the host names another (`RootLook.normalScheme`).
   */
  colorScheme: 'light' | 'dark';
  /** The `color-scheme` as computed, which `getComputedStyle` reads:
   *  `normal`, or the schemes it names (`colorSchemeKeywords`). Not what
   *  anything is drawn by — that is `colorScheme` — and not the page's
   *  `<meta name=color-scheme>`, which leaves the root's `normal`. */
  colorSchemeKeywords: string;
  /** Whether the palette is nothing to it, nor to what inherits from it:
   *  its system colours and the user agent's are a browser's own
   *  (`Cascade._webParent`), as a script can read a picture of it. */
  webColors: boolean;
  fontFamily: string;
  /** The list `fontFamily` was made from, as the sheets wrote it, where
   *  `fontFamily` is what the text engine is handed: two lists can come to
   *  one of those while no face of a family has loaded, and only this says
   *  which of them a face that arrives is for (`WebFonts.affects`). */
  familyWritten: string;
  /** The declaration's value as it was written, which a page reads back
   *  (`fontFamilyText`, `computed.ts`) and neither list above can say: both
   *  have lost their quotes, so `'monospace'` is the generic, and go on to
   *  the document's own family where the sheet stopped. `''` where no sheet
   *  named one, and `monospace` for the host's code face, which the UA
   *  sheet names for that generic. */
  fontFamilyText: string;
  fontSize: number;
  /** `font-size-adjust` (CSS Fonts 5, 2.5): the aspect a metric of the first
   *  available font is held to, or null for `none`. A `from-font` is the
   *  element's own font's, which the cascade works out as it computes the
   *  style (`Cascade._computeStyle`), so it inherits as a number. */
  fontSizeAdjust: SizeAdjust | null;
  /** The size the element's glyphs are set at: `fontSize`, scaled by what
   *  `font-size-adjust` asks of the first available font. An `em` and a
   *  number's line height are `fontSize`'s, and the text, an `ex`, a `ch`,
   *  a `cap` and an `ic` are this one's. */
  textSize: number;
  /** What `fontSize` is worked out from — an absolute-size keyword, a size
   *  relative to such a keyword's, or a length that is its own — which
   *  Blink keeps beside the size: what the generic `monospace`'s smaller
   *  size is taken from (`Cascade._cascadeStyle`). The root's is `medium`. */
  fontSizeBasis: FontSizeBasis;
  /** Whether the family is the generic `monospace` and nothing else: an
   *  author's `font-family: monospace`, or the code face the UA sheet
   *  names for it (`UnitContext.codeFamily`). Not `monospace, monospace`,
   *  nor a list with a family before it. */
  genericMonospace: boolean;
  fontWeight: number;
  fontStyle: 'normal' | 'italic' | 'oblique';
  /** The angle of an `oblique`, in degrees (CSS Fonts 4, 2.4): null for one
   *  that says none, which is 14deg, and 0 for `normal` and `italic`. A
   *  number where it can be, so that it interpolates by itself, field by
   *  field as every animation and transition here runs, `normal` and an
   *  oblique meeting in between (`interpolateField`). */
  fontStyleAngle: number | null;
  /** `font-stretch`: how wide the text is set, as a percentage of its
   *  face's normal width (CSS Fonts 4, 2.3). A variable face is set at it
   *  on its `wdth` axis, and a family the document declares faces of
   *  several widths in is matched by it before anything else (`fonts.ts`). */
  fontStretch: number;
  /** A multiplier, or a px number when the author wrote a length. `normal`
   *  is the font's own, which only the inline layout can know. */
  lineHeight: number | 'normal';
  lineHeightIsLength: boolean;
  textAlign: 'left' | 'right' | 'center' | 'justify' | 'start' | 'end';
  /** How a block's last line is aligned, and each line a forced break ends
   *  (CSS Text 3, 7.2); `auto` is as `textAlign` has it, but `justify`,
   *  which leaves those lines at the start. */
  textAlignLast:
    'auto' | 'left' | 'right' | 'center' | 'justify' | 'start' | 'end';
  /** `none` turns justification off, the lines `justify` sets going to the
   *  start (CSS Text 3, 7.4); the rest space the words apart. */
  textJustify: 'auto' | 'none' | 'inter-word' | 'inter-character';
  /** Where an element aligns the blocks in it that fill no line of their
   *  own and have no auto margin: HTML's `<center>` and `align`, and the
   *  `-webkit-center` that browsers spell them as. Inherited with
   *  `text-align`, which resets it. */
  alignBlocks: 'left' | 'right' | 'center' | null;
  textIndent: Len;
  /** `text-indent`'s `hanging` (CSS Text 3, 7.1): every line indented but
   *  those that would be. Inherited with `text-indent`. */
  textIndentHanging: boolean;
  /** Its `each-line`: a line after a forced break, or after a block-level
   *  box in the inline content, indented as well as the first. */
  textIndentEachLine: boolean;
  /** `text-transform` as it computes (`parseTextTransform`): `none`,
   *  `math-auto`, or a case keyword, `full-width` and `full-size-kana`,
   *  each at most once and in that order. One string, so two styles
   *  transform alike where it is the same. */
  textTransform: string;
  /** `word-space-transform` (CSS Text 4, 2.2) as written and checked
   *  (`parseWordSpaceTransform`): what a zero width space and a `<wbr>`
   *  are set as. Inherited. */
  wordSpaceTransform: string;
  /** `text-autospace` (CSS Text 4, 6.4) as it computes
   *  (`parseTextAutospace`): where room goes between ideographs and the
   *  letters and numerals beside them. Inherited. */
  textAutospace: string;
  /** `text-autospace-size`: that room, in ems of the text it follows.
   *  Inherited. */
  textAutospaceSize: number;
  /** `text-combine-upright` as it computes (CSS Writing Modes 4, 9.1):
   *  `none`, `all` or `digits <n>`. Read for `text-autospace` alone, which
   *  puts no room beside what it combines, and not laid out. Inherited. */
  textCombineUpright: string;
  letterSpacing: number;
  wordSpacing: number;
  /** The part of `letter-spacing` and `word-spacing` that is a percentage of
   *  the font size, as a fraction, and the length beside it (CSS Text 4,
   *  7.2, 7.3): what is inherited, so that an element of another size is
   *  spaced by its own (`settleSpacing`). 0 where the value has none. */
  letterSpacingPct: number;
  letterSpacingFixed: number;
  wordSpacingPct: number;
  wordSpacingFixed: number;
  /** The shadows its text casts, front to back, as `boxShadow`'s are but
   *  with no spread and never inset; null for none. Inherited. */
  textShadow: BoxShadow[] | null;
  /** The OpenType features the `font-variant` longhands, `font-kerning`
   *  and `font-feature-settings` ask for, each as `tag=value` pairs joined
   *  by commas, and '' for none: strings, so that equal ones are equal,
   *  and a run's features are found by them (`featuresOf`). */
  fontVariantNumeric: string;
  fontVariantCaps: string;
  fontVariantLigatures: string;
  fontVariantPosition: string;
  fontKerning: string;
  fontFeatureSettings: string;
  /** `font-variant-east-asian`'s features (CSS Fonts 4, 6.10), as the
   *  other variants' are. */
  fontVariantEastAsian: string;
  /** `font-variant-alternates` as written, its words in order and '' for
   *  `normal`: its functions name values a `@font-feature-values` rule
   *  gives a family, so its features (`fontAlternateFeatures`) are worked
   *  out against the element's families (`settleAlternates`). */
  fontVariantAlternates: string;
  fontAlternateFeatures: string;
  /** Which of the longhands `font` sets that no text is set by here have a
   *  value other than their initial one, a bit each (`UNSAID_FONT`). */
  fontUnsaid: number;
  /** `font-variation-settings` (CSS Fonts 4, 7.7): a value on each axis it
   *  names, the last of a tag's, or null for `normal`. One object a value,
   *  since the text engine tells two runs' variations apart by identity
   *  (`variationSettingsOf`). */
  fontVariationSettings: Readonly<Record<string, number>> | null;
  /** The palette a colour font's glyphs are drawn in, which `font-palette`
   *  names, for the element's families (`Cascade.fontPaletteOf`); null for
   *  `normal`. One object a palette, by which two runs are told apart. */
  fontPalette: FontPalette | null;
  /** What each of those longhands computes to where its bit is set, by its
   *  name: what `getComputedStyle` reads (`unsaidText`). */
  fontUnsaidText: Readonly<Record<string, string>>;
  /** Where a kept tab's stops are (CSS Text 3, 4.2): every so many spaces,
   *  or every so many pixels where `tabSizeIsLength`. */
  tabSize: number;
  tabSizeIsLength: boolean;
  whiteSpace: 'normal' | 'nowrap' | 'pre' | 'pre-wrap' | 'pre-line';
  /** `white-space-collapse: break-spaces` (CSS Text 4, 3.1), which
   *  `white-space: break-spaces` is with wrapping: the spaces it keeps take
   *  room at a line's end, where `pre-wrap`'s hang, and a line may break
   *  after each of them. `whiteSpace` says `pre-wrap` for it, or `pre`
   *  where the lines do not wrap, so all that holds of kept spaces holds of
   *  these (`layoutBreakSpaces`). Inherited. */
  breakSpaces: boolean;
  /** Whether a word too long for its line may be cut inside itself
   *  (`overflow-wrap`, CSS Text 3, 5.5): `normal` lets it run past the
   *  line's end, as a browser does, and `anywhere` is `break-word`. */
  /** `anywhere` breaks as `break-word` does here, and is kept for a page
   *  to read. */
  overflowWrap: 'normal' | 'break-word' | 'anywhere';
  /** `word-break` (CSS Text 3, 5.2): `break-all` and `break-word` cut a
   *  word too long for its line whatever `overflow-wrap` says, which is
   *  as near as the engines come to breaking between any two letters.
   *  `auto-phrase` breaks as `normal` does but in Japanese, whose phrases it
   *  keeps whole (`phraseStarts`), and holds back a soft hyphen. */
  wordBreak: 'normal' | 'break-all' | 'keep-all' | 'break-word' | 'auto-phrase';
  /** `line-break: anywhere` (CSS Text 3, 5.3) breaks between any two
   *  letters, which the engines come nearest to by cutting a word where
   *  its line runs out; the other values are the engine's own breaking. */
  lineBreakAnywhere: boolean;
  /** The rest of `line-break` (CSS Text 3, 5.3): how strictly CJK text
   *  breaks. `strict` keeps small kana (UAX #14's CJ) with what is before
   *  them, and `normal` and `auto` do not; `loose` also breaks before
   *  iteration marks, prolonged sound marks and the CJK hyphens. */
  lineBreak: 'auto' | 'loose' | 'normal' | 'strict';
  /** `text-wrap-style` (CSS Text 4, 6.2): `balance` evens a short
   *  paragraph's lines out, `pretty` keeps its last word off a line of its
   *  own as Chrome does (`layout/pretty.ts`); `stable` wraps as `auto`
   *  does, which is all it asks of a text that is not being edited. */
  textWrapStyle: 'auto' | 'balance' | 'pretty' | 'stable';
  direction: 'ltr' | 'rtl';
  /** `writing-mode` (CSS Writing Modes 4, 3.1): which way lines run and
   *  which way they stack. Inherited; a box whose mode is vertical and
   *  whose parent's is not is an orthogonal flow (`layout/writing.ts`). */
  writingMode: WritingMode;
  /** `text-orientation` (5.1): how the glyphs of a vertical line stand —
   *  `mixed` turns the sideways scripts and keeps CJK upright, `upright`
   *  keeps every character so, `sideways` turns them all. Inherited, and
   *  read only in a vertical mode. */
  textOrientation: 'mixed' | 'upright' | 'sideways';
  /** How an element's text takes part in the bidi algorithm: not
   *  inherited, and carried out as the control characters it stands for
   *  (`bidiControls`). */
  unicodeBidi:
    | 'normal'
    | 'embed'
    | 'isolate'
    | 'bidi-override'
    | 'isolate-override'
    | 'plaintext';
  /** `collapse` is `hidden` but on a table's rows, which it takes out of
   *  the table (CSS 2.1 17.5.5); paint draws `visible` only. */
  visibility: 'visible' | 'hidden' | 'collapse';
  listStyleType: string;
  /** The shadow root of the tree whose rule named the counter style, null
   *  for the document's: where its name is looked for first (CSS Scoping 1,
   *  3.5; `Cascade.counterStylesOf`). */
  listStyleTypeTree: object | null;
  listStylePosition: 'inside' | 'outside';
  /** `list-style-image`: an image a list item's marker is, where it loads,
   *  in place of its `list-style-type`'s; null for `none`. */
  listStyleImage: UrlImage | GradientImage | null;
  cursor: string | null;
  /** `pointer-events`: `none` for an element the pointer passes through,
   *  to what is under it (CSS UI 4, 5.2). Its SVG values are `auto`. */
  pointerEvents: 'auto' | 'none';
  /** `user-select` (CSS UI 4, 6.1), as used: `auto` is `none` in an
   *  element whose own is `none`, `all` in one whose own is `all`, and
   *  `none` on a `::before` or an `::after` (`Cascade.pseudoStyleFor`),
   *  whose text no browser selects. Not inherited. */
  userSelect:
    | 'auto'
    | 'text'
    | 'none'
    | 'contain'
    | 'all'
    // an `auto` its parent's value makes that
    | 'auto none'
    | 'auto all';
  /** `fill` and `stroke`, what an `<svg>` in the document is painted with
   *  (SVG 2, 13.2): a colour, `currentColor`, `none`, or a `url()` of a
   *  paint server in the drawing — and null where nothing has set one,
   *  which leaves the drawing its own. */
  fill: string | null;
  stroke: string | null;
  /** The rest of what an `<svg>`'s drawing inherits from the document
   *  around it (SVG 2, 13): each as written, and null where nothing has
   *  set it, which leaves the drawing its own (`SVG_INHERITED`). */
  strokeWidth: string | null;
  strokeDasharray: string | null;
  strokeDashoffset: string | null;
  strokeLinecap: string | null;
  strokeLinejoin: string | null;
  strokeMiterlimit: string | null;
  strokeOpacity: string | null;
  fillOpacity: string | null;
  fillRule: string | null;
  borderCollapse: 'separate' | 'collapse';
  /** `border-spacing`: between columns, and between rows. */
  borderSpacing: number;
  borderSpacingY: number;
  captionSide: 'top' | 'bottom';
  /** `empty-cells` (CSS 2.1 17.6.1.1): `hide` draws no background and no
   *  borders for a cell with nothing in it, where borders are separate. */
  emptyCells: 'show' | 'hide';
  /** Inherited so a `<td>` picks up the table's, which is how authors expect
   *  `text-align` on a `<table>` to behave. */
  tableTextAlignSet: boolean;
  /** The marks `open-quote` and `close-quote` write, pairs outermost first. */
  quotes: Quotes;
  /** `math-depth`, computed (MathML Core, 4.5): the depth a formula's
   *  scripts are at, which `font-size: math` scales the text by. */
  mathDepth: number;
  /** Custom properties, `--name`, with their `var()`s replaced (`vars.ts`);
   *  null where none is set. Inherited as the same map. */
  custom: CustomProps | null;

  // --- not inherited --------------------------------------------------------
  display: Display;
  /** The ruby box an element's `display` makes (CSS Ruby 1, 2.1), its
   *  `display` being `inline` for each, or `block` for `block ruby`: what
   *  the fix-up pairs into columns (`fixUpRuby`), and null for anything
   *  else. */
  rubyKind: RubyKind | null;
  /** Whether `display`'s inner display is `math` (MathML Core, 4.1): a
   *  `display` of `inline-block` for `math` and `inline math`, and `block`
   *  for `block math`, which a MathML element lays out by its own
   *  algorithm (`layout/math.ts`) and any other element as the flow it is
   *  then. */
  math: boolean;
  /** `font-size: math`, applied: the size is the parent's, scaled by how
   *  far `math-depth` moved, once the element's `math-depth` is known
   *  (`mathFontScale`). Not inherited. */
  fontSizeMath: boolean;
  /** The lengths MathML's attributes give an element that no property of
   *  CSS holds — an `<mspace>`'s `height`, an `<mpadded>`'s `depth`, an
   *  `<mo>`'s `lspace`, an `<mfrac>`'s `linethickness` — by the attribute's
   *  name, resolved as a property's length is: what the hints set as
   *  `-rx-math-<name>` (`mathmlHints`). Null where none is set. Not
   *  inherited. */
  mathLengths: Readonly<Record<string, Len>> | null;
  /** `display: flow-root`: a block that makes a formatting context of its
   *  own, which is what `display` is then (CSS Display 3, 2.3); and beside
   *  `list-item` or `inline-block`, a `flow-root list-item`, block or inline,
   *  and beside `inline`, an `inline list-item` (`isItemStyle`). */
  flowRoot: boolean;
  /** The `display` a `<fieldset>` was given where it is laid out as
   *  another (`settleFieldset`), which `getComputedStyle` reads: the used
   *  value is the block container's, the computed one what was written.
   *  Null for every other element. Not inherited. */
  displayAsWritten: string | null;
  /** `contain` (CSS Containment 2), the `CONTAIN_*` bits it sets, and
   *  those `content-visibility` adds. */
  contain: number;
  /** `content-visibility`: `hidden` skips painting what the box holds. */
  contentVisibility: 'visible' | 'auto' | 'hidden';
  /** The bits of `contain` that `content-visibility` added and nothing
   *  else set (`settleContentVisibility`): what a transition of it, which
   *  runs after the cascade has settled them, takes back. */
  containFromVisibility: number;
  /** Whether `content-visibility` skips what the box holds: `hidden`
   *  always, and `auto` while the element is not relevant to the user
   *  (CSS Containment 2, 4.1; `HtmlViewNode._autoSkipped`). What skips is
   *  laid out as though it held nothing, under size containment. */
  skipsContents: boolean;
  /** `container-type` (CSS Conditional 5, 3.1): whether the element is a
   *  query container for size queries, and in which axes — which applies
   *  the size containment of those axes and style containment to it, and
   *  makes it a formatting context of its own (`settleContainer`). Every
   *  element is one for `style()` queries, whatever this says. */
  containerType: 'normal' | 'size' | 'inline-size';
  /** Whether `container-type` names `scroll-state` too: the element answers
   *  `scroll-state()` queries (CSS Conditional 5, 3.2.6), which takes no
   *  containment. */
  scrollStateContainer: boolean;
  /** Whether `container-type` names `anchored` (CSS Anchor Positioning
   *  2): an anchored container, which `@container anchored()` asks which
   *  of its position options it is placed by. */
  anchoredContainer: boolean;
  /** `anchor-name`: the names an anchor-positioned box finds the element
   *  by (CSS Anchor Positioning 1, 2.1); null for `none`. */
  anchorNames: readonly string[] | null;
  /** `position-anchor`: the anchor an `anchor()` that names none, and a
   *  `position-area`, are of; null for `auto` and `none`. */
  positionAnchor: string | null;
  /** `position-anchor` as it computes: `normal`, `none`, `auto` or the
   *  name. */
  positionAnchorText: string;
  /** `anchor-scope`: `none`, `all`, or the names it scopes, joined. */
  anchorScope: string;
  /**
   * The trees the anchor names are scoped to (CSS Shadow 1, 3.5, tree-scoped
   * names; CSS Anchor Positioning 1, 2.1): the shadow root of the tree
   * whose rule declared `anchor-name`, `position-anchor`, `anchor-scope`,
   * the `anchor()`s and `anchor-size()`s of the insets and sizes, and
   * `position-try-fallbacks` — null for the document's. A name matches a
   * reference written in the same tree (`Cascade._noteTree`).
   */
  anchorNamesTree: object | null;
  /** The trees the rules that set `scroll-timeline-name`,
   *  `view-timeline-name` and `animation-timeline` were written in, null
   *  for the document's: a timeline's name is tree-scoped, and matches a
   *  reference of its own tree or of one inside it (CSS Scoping 1, 3.5;
   *  `namedTimeline`). */
  scrollTimelineNameTree: object | null;
  viewTimelineNameTree: object | null;
  animationTimelineTree: object | null;
  positionAnchorTree: object | null;
  anchorScopeTree: object | null;
  anchorFunctionsTree: object | null;
  positionTryTree: object | null;
  /** The `@position-try` rules the options name, as their declarations
   *  read: a change of one is a change of the box's position options,
   *  which forgets its last successful one (6.5.1). */
  positionTryRules: string;
  /** `position-try-order`. */
  positionTryOrder: string;
  /** `position-visibility` (CSS Anchor Positioning 1, 5.4): when the box
   *  is strongly hidden, as bits — `anchor-visible` (1) where its default
   *  anchor is clipped away, `no-overflow` (2) where it overflows its
   *  containing block, `anchor-valid` (4) — 0 for `always`. */
  positionVisibility: number;
  /** The insets written with an `anchor()`, alone or in a math function,
   *  by side: what each comes to is layout's, and the inset itself holds
   *  what it is with every call's fallback, or `auto`. Null where none
   *  is. */
  anchorInsets: Readonly<Partial<Record<InsetSide, AnchorInset>>> | null;
  /** A property written with an `anchor-size()`, as the insets are with
   *  an `anchor()`: a size, a least or a greatest one, an inset or a
   *  margin (CSS Anchor Positioning 1, 5.1), by its field. */
  anchorSizes: Readonly<Partial<Record<AnchorSizeField, AnchorSize>>> | null;
  /** The fields of these an `inherit` took: where the parent is placed
   *  by an anchor function or a position option, the computed value it
   *  inherits is what that came to (CSS Anchor Positioning 1, 2.1 and
   *  4.1), which only layout knows, so layout hands it the parent's as it
   *  places the parent (`inheritAnchored`). Null where none is. */
  anchorInherited: readonly AnchorSizeField[] | null;
  /** `position-area`: the cells of the grid its anchor makes of its
   *  containing block that it is placed in; null for `none`. */
  positionArea: PositionArea | null;
  /** `position-try-fallbacks`: the options it is placed by in turn where
   *  it overflows its containing block; null for `none`. */
  positionTryFallbacks: readonly TryOption[] | null;
  /** For each of those options, the style a `@position-try` rule it names
   *  makes of this one, which the cascade works out (`_cascadeStyle`);
   *  null for one that names none, or a rule there is none of. */
  positionTryStyles: readonly (ComputedStyle | null)[] | null;
  /** `container-name`: the names an `@container` rule finds the element by,
   *  each with one space between, or '' for `none`. */
  containerName: string;
  /** `overflow-clip-margin`: the box an `overflow: clip` box cuts what it
   *  holds at, and how far out from it (CSS Overflow 3, 3.2). */
  overflowClipBox: VisualBox;
  overflowClipMargin: number;
  /** `contain-intrinsic-size`'s two lengths: the size a box's content
   *  comes to under size containment, none where it says `none`. */
  containIntrinsicWidth: number | null;
  containIntrinsicHeight: number | null;
  /** Whether each of the two says `auto`: the box's last remembered size
   *  that way stands for the length, where it has one (CSS Sizing 4, 5.4;
   *  `layout/remembered.ts`). */
  containIntrinsicAutoWidth: boolean;
  containIntrinsicAutoHeight: boolean;
  position: 'static' | 'relative' | 'absolute' | 'fixed' | 'sticky';
  float: 'none' | 'left' | 'right';
  clear: 'none' | 'left' | 'right' | 'both';
  /** `float` and `clear` as they computed where they were written by the
   *  flow (CSS Logical Properties 1, 2.1), `''` where they were not: what
   *  `getComputedStyle` reads, `float` and `clear` holding the side they
   *  come to by the direction of the block they are placed in. */
  floatLogical: '' | 'inline-start' | 'inline-end';
  clearLogical: '' | 'inline-start' | 'inline-end';
  /** The direction of the block container the element is in, which a
   *  float's `inline-start` and `inline-end` are the sides of: its
   *  parent's, or past an inline or a `display: contents` parent that
   *  one's. Worked out from the parent's style alone (`inherit`). */
  blockDirection: 'ltr' | 'rtl';
  boxSizing: 'content-box' | 'border-box';
  /** `box-decoration-break` (CSS Fragmentation 3, 5.4): how an inline box
   *  that goes on to another line places its background images and
   *  gradients — `slice`, from its fragments laid end to end as one box,
   *  or `clone`, from each fragment's own. */
  boxDecorationBreak: 'slice' | 'clone';
  /** Whether a block is a line-clamp container, and how many lines of its
   *  formatting context it shows (CSS Overflow 4, 5.3.1): its `max-lines`,
   *  or Infinity for `line-clamp: auto`, which shows as many as its height
   *  holds; null for a box that clamps nothing. Settled from the longhands
   *  below once the cascade is done (`settleClamp`), since whether
   *  `-webkit-line-clamp` counts depends on `display` and
   *  `-webkit-box-orient`. */
  lineClamp: number | null;
  /** `max-lines`, which `line-clamp` sets: its count, or null for `auto`
   *  alone. */
  maxLines: number | null;
  /** Whether `max-lines` has `auto` beside its count (`3 auto`), which a
   *  computed style writes back and nothing lays out by yet. */
  maxLinesAuto: boolean;
  /** `continue`: `collapse` hides what is past the clamp point, and
   *  `-webkit-line-clamp`'s `-webkit-legacy` does so only in a vertical
   *  `-webkit-box`; `discard` is read as `collapse`. */
  clampContinue: 'auto' | 'collapse' | 'discard' | 'legacy';
  /** `block-ellipsis`, inherited: whether the line before a clamp point
   *  ends in an ellipsis. */
  blockEllipsis: boolean;
  /** What the clamp's ellipsis is drawn as: `…`, or the string
   *  `block-ellipsis` or `line-clamp` names, as `textOverflowMarkOf` reads
   *  it. Inherited with `blockEllipsis`. */
  blockEllipsisMark: string;
  /** `block-ellipsis` as it computes, its specified value: `no-ellipsis`,
   *  `ellipsis` or a string, written as CSSOM writes one. Inherited with
   *  `blockEllipsis`. */
  blockEllipsisText: string;
  /** `display: -webkit-box` (`block`) or `-webkit-inline-box`, as
   *  specified: the legacy flexible box, a flex box whose direction is
   *  `-webkit-box-orient`'s, or where it clamps its lines vertically, a
   *  block of its own formatting context (`settleClamp`). */
  webkitBox: 'block' | 'inline' | null;
  webkitBoxOrient: 'horizontal' | 'vertical';
  webkitBoxDirection: 'normal' | 'reverse';
  /** `-webkit-box-pack` and `-webkit-box-align`, which such a box takes
   *  for `justify-content` and `align-items`; null where unset. */
  webkitBoxPack: ComputedStyle['justifyContent'] | null;
  webkitBoxAlign: ComputedStyle['alignItems'] | null;
  /** `-webkit-box-flex`: how an item of a `-webkit-box` grows and shrinks,
   *  which is not at all unless it is set. */
  webkitBoxFlex: number;
  /** Whether `column-count` (1), `column-width` (2) or `column-height`
   *  (4) makes the box a
   *  multicol container, which this lays out as one column and which
   *  `line-clamp` does not clamp (CSS Overflow 4, 5.2). */
  columns: number;
  /** `column-count` where it is a number, and `column-width` where it is
   *  a length; null for `auto` (CSS Multi-column 1, 2 and 3). */
  columnCount: number | null;
  columnWidth: number | null;
  /** `column-height` where it is a length, and `column-wrap` (CSS
   *  Multi-column 2, 3.6 and 3.7): rows of columns that tall, one under
   *  another a row gap apart. `auto` wraps where a height is given. Both
   *  are kept in the passive record as well, for a page to read back. */
  columnHeight: number | null;
  columnWrap: 'auto' | 'nowrap' | 'wrap';
  /** Whether `column-gap` is `normal`: nothing in a flex box or a grid,
   *  and an em between the columns of a multicol container (4.1). */
  columnGapNormal: boolean;
  /** The fewest lines of a block a column may end on, and the fewest it
   *  may start with (CSS Fragmentation 3, 4.3). Inherited. */
  orphans: number;
  widows: number;
  /** `break-inside`: whether a column break may fall inside the box;
   *  `avoid-column` and `avoid-page` are read as `avoid`. */
  breakInside: 'auto' | 'avoid';
  /** `column-fill`: whether the columns are balanced, or each filled
   *  before the next is started; `balance-all` is `balance`. */
  columnFill: 'balance' | 'auto';
  /** `column-span: all`: whether the box is set across all the columns of
   *  the multicol container it is in (CSS Multi-column 1, 6). */
  columnSpan: boolean;
  /** How a line cut by `overflow` ends: `clip`, or with an ellipsis. */
  textOverflow: 'clip' | 'ellipsis';
  /** What an ellipsis is drawn as: `…`, or the string `text-overflow`
   *  names (CSS Overflow 4, 4.1), its forced breaks made a space as
   *  `textOverflowMarkOf` has it. `textOverflow` is `ellipsis` for both. */
  textOverflowMark: string;
  /** `aspect-ratio`: a box's width over its height, where its height is
   *  `auto`; `auto` beside it, as `auto 16 / 9`, gives a replaced element
   *  its own where it has one. Null for `auto` alone. */
  aspectRatio: { ratio: number; auto: boolean } | null;
  /** `aspect-ratio` as it computes, for a page to read: the two numbers
   *  it was written with, a lone one over 1, a ratio of nothing among
   *  them (CSS Sizing 4, 7.1), which `aspectRatio` has as none. Null for
   *  `auto` alone. Layout never reads it. */
  aspectRatioWritten: { auto: boolean; width: number; height: number } | null;
  /** How an image fills its content box, and where in it. */
  objectFit:
    'fill' | 'contain' | 'cover' | 'none' | 'scale-down' | 'cover scale-down';
  /** `image-rendering` (CSS Images 3, 6.1), in lower case: how an image
   *  drawn at another size than its own is scaled. */
  imageRendering: string;
  /** `object-view-box` (CSS Images 5, 6.6): the part of a replaced
   *  element's content that stands for all of it, which `object-fit` and
   *  `object-position` place, and whose size is its natural size; null for
   *  `none`. Not inherited. */
  objectViewBox: ObjectViewBox | null;
  /** `shape-outside`, `shape-margin` and `shape-image-threshold` (CSS
   *  Shapes 1, 6), as they compute (`shape-outside.ts`): read back, and a
   *  float's lines laid out along them (`layout/float-shape.ts`). Not
   *  inherited. */
  shapeOutside: ClipPath | string | null;
  /** The image a `shape-outside` that is one names, read as a background
   *  layer's is — a url, a gradient — for its alpha; null where it is a
   *  shape or none. */
  shapeImage: BackgroundImage;
  shapeMargin: Len;
  shapeImageThreshold: number;
  /** A form control's own look (`auto`), or `none`: the page draws it,
   *  with its own background, borders and padding (`ControlFace`). */
  appearance: 'auto' | 'none';
  /** The keyword `appearance` was given, for a page to read: every one but
   *  `none` is `auto` to what draws it. Its initial value is `none`, which
   *  the UA sheet makes `auto` on a control, where `appearance` stays
   *  `auto` for what draws a control's parts (`::-webkit-slider-thumb`)
   *  whatever sheet gives them none. */
  appearanceText: string;
  /** Whether the page styled a form control's box: set a background or a
   *  border property on it, whatever to, or `appearance: none`. Its look
   *  is the page's then and not the palette's (`Cascade`'s
   *  `stylesControl`, `styledField`). Not inherited. */
  styledControl: boolean;
  /** Whether this is a `display: contents` element in a flex or a grid
   *  box, or in another such element: having no box of its own, it hands
   *  that box what it holds, its `::before` and `::after` as much as its
   *  children, so those are items (`holdsItems`). The cascade's, from the
   *  parent's style. Not inherited. */
  itemsThrough: boolean;
  /** Whether the element is drawn in its document's top layer (CSS
   *  Position 4, 3.3): over every stacking context, against the viewport
   *  or the initial containing block whatever is around it. The cascade's
   *  to say, for a modal dialog (`Cascade._cascadeStyle`), and no page's:
   *  `overlay` is the user agent's alone. Not inherited. */
  overlay: 'none' | 'auto';
  /** What was set of the properties a style holds and nothing here lays
   *  out or paints by yet (`passive-properties.ts`): the ones that do not
   *  inherit, and the ones that do. A property missing is at its initial
   *  value, and a record is new at each change. */
  passive: Readonly<Record<string, string>>;
  passiveInherited: Readonly<Record<string, string>>;
  objectPositionX: Len;
  objectPositionY: Len;
  overflowX: 'visible' | 'hidden' | 'scroll' | 'auto' | 'clip';
  overflowY: 'visible' | 'hidden' | 'scroll' | 'auto' | 'clip';
  /** `scrollbar-width`: whether a scroll container draws its bars, and how
   *  wide (CSS Scrollbars 1, 3). Not inherited. */
  scrollbarWidth: 'auto' | 'thin' | 'none';
  /** `scrollbar-color`'s thumb colour, null for `auto` (CSS Scrollbars 1,
   *  2): the track is an overlay bar's, which draws none. Inherited. */
  scrollbarThumbColor: string | null;
  /** `scrollbar-color`'s track, which an overlay bar draws none of and a
   *  page reads. */
  scrollbarTrackColor: string | null;
  /** `caret-color`, null for `auto`, the text's own colour (CSS UI 4,
   *  6.2.1): what an editing host's caret is drawn in. Inherited, and as a
   *  keyword where it is `currentColor`, worked out against each element's
   *  `color` where its caret is. */
  caretColor: string | null;
  /** `caret-color`'s second colour, the character's under a block caret,
   *  null for `auto`, its own. */
  caretTextColor: string | null;
  /** `clip: rect(…)`: the part of an absolutely positioned box that shows,
   *  its edges measured from the border box's top left, a null edge the
   *  border box's own (CSS 2.1 11.1.2). Null for `auto`. */
  clip: ClipRect | null;
  /** `clip-path`: the rectangle or the polygon the element and all it
   *  holds show through (CSS Masking 1, 5.1); null for `none`, and for a
   *  shape this does not draw. */
  clipPath: ClipPath | null;
  opacity: number;
  /** `zoom` (CSS Viewport 1, 5): the element's own factor, 1 for `normal`
   *  and for 0. */
  zoom: number;
  /** The `zoom`s from the root down to the element, multiplied: every
   *  length the style holds is scaled by it already, as Blink keeps them,
   *  so layout and paint read zoomed values and know nothing of it, and
   *  `getComputedStyle` divides it back out (`computed.ts`). */
  effectiveZoom: number;
  /** `filter`: its functions in the order written (`css/filter.ts`); null
   *  for `none`. Any list makes the box a stacking context and the
   *  containing block of the absolute and the fixed boxes in it, an inline
   *  box as well (Filter Effects 1, 2), and paints it as a group, whose
   *  pixels the colour functions are run over (`paintFiltered`). */
  filter: FilterFunction[] | null;
  /** `backdrop-filter`: its functions in the order written; null for
   *  `none`. Applied to what is painted behind the box, cut to its border
   *  box, before the box paints (Filter Effects 2, `paintBackdrop`); any
   *  list makes the box a stacking context and the containing block of the
   *  absolute and the fixed boxes in it, as `filter` does (2). */
  backdropFilter: FilterFunction[] | null;
  /** `isolation: isolate` makes the element a stacking context (CSS
   *  Compositing 1, 3.2): what it holds with a `z-index` is ordered inside
   *  it, a negative one over its own background. */
  isolation: 'auto' | 'isolate';
  /** `mix-blend-mode` (CSS Compositing 1, 3.2), as it is read and written:
   *  a view transition's images take `plus-lighter` between them. */
  mixBlendMode: string;
  /** What `will-change` names, as what that makes of the element
   *  (`WILL_STACK` and the rest, CSS Will Change 1): what a value of each
   *  property other than its initial one would. And what the properties
   *  its running animations set make of it, which act as named there
   *  (Web Animations 1, 5.6). 0 for `auto`. */
  willChange: number;
  /** And the names it lists, as its computed value is serialized: `auto`,
   *  or the names, lowercased, in the order written. What an animation
   *  makes of the element is none of them. */
  /** `animation-timeline` (CSS Animations 2, Scroll-driven Animations 1):
   *  each animation's timeline, as its computed value is serialized. */
  animationTimeline: readonly TimelineRef[];
  /** `animation-range-start` and `-end` (Scroll-driven Animations 1, 5.1):
   *  where on its timeline each animation's active range starts and ends,
   *  by the same index as its name. */
  animationRangeStart: readonly RangeEdge[];
  animationRangeEnd: readonly RangeEdge[];
  /** `timeline-scope`: `none`, `all`, or the names, as written. */
  timelineScope: string;
  /** `scroll-timeline-name` and `-axis`, `view-timeline-name` and `-axis`:
   *  their lists as written, keywords lowercased. */
  scrollTimelineName: string;
  scrollTimelineAxis: string;
  viewTimelineName: string;
  viewTimelineAxis: string;
  /** `view-timeline-inset`: each timeline's start and end inset. */
  viewTimelineInset: readonly (readonly [Len, Len])[];
  willChangeNames: string;
  /** `view-transition-name` and `view-transition-class` (CSS View
   *  Transitions), as they are serialized: `none`, a keyword or the names
   *  as written. What a transition captures the element by. */
  viewTransitionName: string;
  viewTransitionClass: string;
  /** The shadow root whose rule set each, null for the document's (CSS
   *  View Transitions 2, 3.1): a name or classes a shadow tree's sheet
   *  gives are associated with no document, and capture nothing, and
   *  `auto` takes an element's `id` only from a rule of the element's own
   *  tree (`Cascade._noteTree`). */
  viewTransitionNameTree: object | null;
  viewTransitionClassTree: object | null;
  viewTransitionGroupTree: object | null;
  /** `view-transition-scope` (CSS View Transitions 2, 4): `all` keeps the
   *  names in the element out of a transition started outside it; an
   *  element a transition is started on has it for the transition's
   *  length. */
  viewTransitionScope: 'none' | 'all';
  /** `view-transition-group` (CSS View Transitions 2, 3.3): `normal`,
   *  `contain`, `nearest`, or the name of the ancestor whose group this
   *  element's nests in, as written. */
  /** '' where no rule says, which is `normal` for all but a transition's
   *  scope that clips: that holds the groups of what is in it (CSS View Transitions 2,
   *  3.3). */
  viewTransitionGroup: string;
  /** Where `translate` moves the box after layout (CSS Transforms 2): a
   *  length or a percentage of its own border box across and down, and a
   *  depth toward the viewer in device pixels, 0 where none is written;
   *  null for `none`. */
  translate: [Len, Len, number] | null;
  /** `rotate`: a turn in the plane of the page, or about an axis in space
   *  (`Turn`); null for `none`. */
  rotate: Turn | null;
  /** `scale`: across, down and in depth, 1 in depth where none is written;
   *  null for `none`. */
  scale: [number, number, number] | null;
  /** `transform`: its functions in the order written (`css/transform.ts`);
   *  null for `none`. Any of the four makes the box a containing block and
   *  a stacking context, and paints it with the positioned boxes (CSS
   *  Transforms 1, 3; `transformed`). */
  transform: TransformFunction[] | null;
  /** The motion path the offset properties place the box on
   *  (`css/motion.ts`), which is one of its transforms, between `scale` and
   *  `transform`; null where `offset-path` is `none`. */
  motion: Motion | null;
  /** `offset-path` as written, which the motion is laid down from: the
   *  passive record holds its serialization, whose numbers are rounded as
   *  a browser rounds them to read back, and a path a hair off draws a few
   *  pixels apart from the same path written exactly; null where the
   *  record is as written. */
  offsetPathText: string | null;
  /** `transform-origin`: the point a transform turns and scales about,
   *  from the border box's top left, a percentage of its width and height. */
  transformOrigin: [Len, Len];
  /** `transform-origin`'s depth: how far toward the viewer the point is,
   *  in device pixels, which only a turn out of the plane is about. */
  transformOriginZ: number;
  /** `perspective`: how far the viewer is from the plane the boxes this
   *  box is the containing block of are laid out in, in device pixels — so
   *  that one a transform turns out of that plane is drawn smaller where
   *  it goes away and larger where it comes near (CSS Transforms 2, 6.1);
   *  null for `none`. Like a transform it makes the box a containing block
   *  and a stacking context (`transformed`). */
  perspective: number | null;
  /** `perspective-origin`: where across the box the viewer is, from its
   *  border box's top left, as a position is. */
  perspectiveOrigin: [Len, Len];
  /** `backface-visibility`: whether the box is drawn where its transform
   *  turns it to face away from the viewer. */
  backfaceVisibility: 'visible' | 'hidden';
  /** `animation` and its longhands, each a list (`css/animation.ts`):
   *  `NO_ANIMATIONS`, shared, where nothing sets one. What they leave on
   *  the style is in its other fields already (`Cascade._computeStyle`). */
  animations: Animations;
  /** `timeline-trigger` and its longhands (CSS Animation Triggers 1): the
   *  triggers the element defines, each a range of its view or scroll
   *  timeline an animation that names it waits for (`css/triggers.ts`).
   *  `NO_TIMELINE_TRIGGERS`, shared, where it defines none. */
  timelineTriggers: TimelineTriggers;
  /** `trigger-scope`: the trigger names whose triggers defined in the
   *  element are heard only inside it. */
  triggerScope: TriggerScope;
  /** `transition` and its longhands, each a list (`css/animation.ts`):
   *  `NO_TRANSITIONS`, shared, where nothing sets one. What they make of
   *  the style as they run is in its other fields already
   *  (`AnimationTimeline.transition`). */
  transitions: Transitions;
  zIndex: number | 'auto';
  /** `alignment-baseline`: which baseline of the box goes on the same one of
   *  its parent's. With `baselineShift` and `baseline-source`, a longhand of
   *  `vertical-align` (CSS Inline 3, 4.2). */
  alignmentBaseline: AlignmentBaseline;
  /** `baseline-shift`: how far the box is raised from there, as a length or
   *  a percentage of its own line height, or the edge or the middle of the
   *  line box it is set against instead. */
  baselineShift: BaselineShift;

  width: Len;
  height: Len;
  minWidth: Len;
  maxWidth: Len | 'none';
  minHeight: Len;
  maxHeight: Len | 'none';
  /** `width`, `min-width` and `max-width` as an intrinsic size (CSS Sizing
   *  3, 3.1): the box's content's, where the length beside it is `auto`
   *  or `none` so that what does not know these sizes the box as though it
   *  had none; null for a length or a percentage. A height of one is its
   *  content's, which is what `auto` already is. */
  widthKeyword: ContentSize | null;
  minWidthKeyword: ContentSize | null;
  maxWidthKeyword: ContentSize | null;
  /** `min-height` as one: the content's height, which a flex item in a
   *  column is no shorter than whatever its `overflow` (`flex.ts`). */
  minHeightKeyword: ContentSize | null;
  /** `max-height` as one: the content's height, or `stretch`'s. */
  maxHeightKeyword: ContentSize | null;
  /** `height` as one, which is its content's as `auto` is — but it is not
   *  `auto`, and what stretches an item of `auto` height does not stretch
   *  it (CSS Grid 1, 10.3). */
  heightKeyword: ContentSize | null;
  /** A size as a `calc-size()` (CSS Values 5, 9): the size `auto` or the
   *  keyword beside it would give the box, as much of it as `size` says
   *  and `plus` added — which is also what a width and a height run
   *  through between a length and a keyword under `interpolate-size:
   *  allow-keywords`. Where one comes to a length on every box, the
   *  length is the size, and this says how it reads. Null for any other
   *  size. */
  widthSize: SizeOf | null;
  heightSize: SizeOf | null;
  minWidthSize: SizeOf | null;
  maxWidthSize: SizeOf | null;
  minHeightSize: SizeOf | null;
  maxHeightSize: SizeOf | null;
  flexBasisSize: SizeOf | null;
  /** `flex-basis` as a `calc-size()` of a content keyword. */
  flexBasisKeyword: ContentSize | null;
  /** Whether a size may run between a length and a keyword (CSS Values 5,
   *  12.1): `allow-keywords` lets `height: 0` grow to `auto`. Inherited. */
  interpolateSize: 'numeric-only' | 'allow-keywords';
  /** The order Tab reaches what a flex, grid or block container holds in
   *  (CSS Display 4, 4.1): `normal`, the document's, or its items as they
   *  are seen, along its flex flow, by its grid's rows or columns, by
   *  `order`, or in the document's order with `reading-order` read. */
  readingFlow:
    | 'normal'
    | 'flex-visual'
    | 'flex-flow'
    | 'grid-rows'
    | 'grid-columns'
    | 'grid-order'
    | 'grid-lanes-track'
    | 'grid-lanes-flow'
    | 'grid-lanes-order'
    | 'source-order';
  /** Where an item of a container a `reading-flow` reorders comes in it,
   *  before its others: lower first, and in their order among equals. */
  readingOrder: number;

  marginTop: Len;
  marginRight: Len;
  marginBottom: Len;
  marginLeft: Len;
  paddingTop: Len;
  paddingRight: Len;
  paddingBottom: Len;
  paddingLeft: Len;

  borderTopWidth: number;
  borderRightWidth: number;
  borderBottomWidth: number;
  borderLeftWidth: number;
  borderTopStyle: BorderStyle;
  borderRightStyle: BorderStyle;
  borderBottomStyle: BorderStyle;
  borderLeftStyle: BorderStyle;
  borderTopColor: string;
  borderRightColor: string;
  borderBottomColor: string;
  borderLeftColor: string;
  /** The colours the borders' were read from, as `colorSource`. */
  borderTopColorSource: string | null;
  borderRightColorSource: string | null;
  borderBottomColorSource: string | null;
  borderLeftColorSource: string | null;
  /** The corners' horizontal radii — top-left, top-right, bottom-right,
   *  bottom-left — each a length or a percentage of the border box's
   *  width. */
  borderRadius: [Len, Len, Len, Len];
  /** Their vertical radii, percentages of its height, where `/` wrote
   *  them apart; null where they are the same values, as almost always. */
  borderRadiusY: [Len, Len, Len, Len] | null;
  /** The shape each corner its radii make is drawn in (CSS Borders 4,
   *  `corner-shape`), in `border-radius`'s order: a superellipse's
   *  parameter, 1 for `round` — a quarter of an ellipse — 2 for
   *  `squircle`, 0 for `bevel`, -1 for `scoop`, and the infinities for
   *  `square` and `notch`. `ROUND_CORNERS` where all four are round. */
  cornerShape: CornerShapes;
  /** The shape its border is drawn as (`BorderShape`), which its radii
   *  and corner shapes then draw nothing of; null for `none`. */
  borderShape: BorderShape | null;
  /** Its shadows front to back, the ones that can be seen; null for none. */
  boxShadow: BoxShadow[] | null;
  /** Its outline (CSS 2.1 18.4, CSS UI 4): drawn around the border box,
   *  grown by `outlineOffset`, taking no room; `auto` is the palette's
   *  focus ring (`settleOutline`), drawn solid. */
  outlineStyle: BorderStyle | 'auto';
  outlineWidth: number;
  outlineColor: string;
  /** The colour `outlineColor` was read from, as `colorSource`; `auto`
   *  where it is the keyword, which is `currentColor` to all but a ring. */
  outlineColorSource: string | null;
  /** Its gap from the border box, `OUTLINE_INSET` for `inset` until
   *  `settleOutline` makes it a length. */
  outlineOffset: number;
  /** What a page reads of its width, its offset, its colour and that one's
   *  source where what is drawn is other than what was written: the
   *  palette's ring, and an `inset` offset. Null where they are the same. */
  outlineRead: readonly [number, number, string, string | null] | null;
  /** The rules drawn in a multicol, flex or grid container's gaps (CSS
   *  Gap Decorations 1): down the column gaps and across the row gaps,
   *  each a width, a border style and a colour, as an outline is. */
  columnRule: GapRule;
  rowRule: GapRule;
  /** Which is drawn over the other where they cross: `row-over-column`,
   *  the initial value, draws the row rules last. */
  ruleOverlap: 'row-over-column' | 'column-over-row';

  top: Len;
  right: Len;
  bottom: Len;
  left: Len;

  /** `scroll-snap-type` (CSS Scroll Snap 1, 5.1): the axes a scroll
   *  container snaps on and whether it must, or null for `none`. */
  scrollSnapType: ScrollSnapType | null;
  /** `scroll-snap-align`: where a snap area lines up in the block axis
   *  and in the inline axis. */
  scrollSnapAlign: readonly [SnapAlign, SnapAlign];
  /** `scroll-snap-stop`. */
  scrollSnapStop: 'normal' | 'always';
  /** `touch-action` (Pointer Events 3, 11), as the ways it lets a finger
   *  set off to scroll: `'lrud'` for `auto`, `''` for `none`. Its zooms are
   *  nothing here, so `manipulation` is `'lrud'` and `pinch-zoom` alone is
   *  `''`. */
  touchAction: string;
  /** `touch-action` as a page reads it. */
  touchActionText: string;
  /** `scroll-initial-target` (CSS Scroll Snap 2, 3.1): whether the box is
   *  what its nearest scroll container is first scrolled to. */
  scrollInitialTarget: 'none' | 'nearest';
  /** `scroll-padding`, top, right, bottom and left: what a scroll
   *  container's snapport is inset by, `auto` being none. */
  scrollPaddingTop: Len;
  scrollPaddingRight: Len;
  scrollPaddingBottom: Len;
  scrollPaddingLeft: Len;
  /** `scroll-margin`, top, right, bottom and left: what a snap area's
   *  border box is outset by. */
  scrollMarginTop: number;
  scrollMarginRight: number;
  scrollMarginBottom: number;
  scrollMarginLeft: number;

  backgroundColor: string | null;
  /** The colour `backgroundColor` was read from, as `colorSource`. */
  backgroundColorSource: string | null;
  /** The first layer's url, at the density an `image-set()` chose it at
   *  where that is not 1x. */
  backgroundImage: UrlImage | null;
  /** A background drawn rather than fetched: the first layer's linear
   *  gradient, where it is one. */
  backgroundGradient: Gradient | null;
  /** How the first layer repeats across and down (CSS Backgrounds 3, 3.4):
   *  one of a few pairs made once, so a style copies no array. */
  backgroundRepeat: BackgroundRepeat;
  /** `auto`, `cover`, `contain`, or a width and a height, either of which
   *  may be `auto` (CSS Backgrounds 3, 3.9). */
  backgroundSize: 'auto' | 'cover' | 'contain' | [Len | 'auto', Len | 'auto'];
  backgroundAttachment: 'scroll' | 'fixed' | 'local';
  backgroundPositionX: Len;
  backgroundPositionY: Len;
  /** Where a background has more than one layer (CSS Backgrounds 3, 2.1),
   *  each layer's image, top first; null where it has one, which the fields
   *  above are. The four lists after it are the same for the others: all of
   *  a property's values where it has more than one, which the layers take
   *  in turn, and over again where there are fewer than the images. The
   *  fields above are the first of each. */
  backgroundImages: BackgroundImage[] | null;
  /** Each layer's `background-image` as its declaration wrote it, once
   *  substituted, a comma between them: what `getComputedStyle` serializes
   *  (`computed.ts`), which the fields above cannot say — the options of an
   *  `image-set()`, a gradient's direction. Null for `none`. */
  backgroundImageText: string | null;
  backgroundRepeats: ComputedStyle['backgroundRepeat'][] | null;
  /** Every layer's size, the first `backgroundSize`: always a list. */
  backgroundSizes: ComputedStyle['backgroundSize'][];
  backgroundAttachments: ComputedStyle['backgroundAttachment'][] | null;
  /** Every layer's position, the first `backgroundPositionX` and `-Y`:
   *  always a list. */
  backgroundPositions: [Len, Len][];
  /** `background-clip: text` (CSS Backgrounds 4): the background is
   *  painted through the element's text rather than behind its box. */
  backgroundClipText: boolean;
  /** `background-clip` and `background-origin` (CSS Backgrounds 3, 3.7 and
   *  3.8): the box a layer is painted in and the box it is placed in, the
   *  colour painted in the bottom layer's; each a list as the four above. */
  backgroundClip: BackgroundClip;
  backgroundOrigin: VisualBox;
  backgroundClips: BackgroundClip[] | null;
  backgroundOrigins: VisualBox[] | null;
  /** `border-image` and its longhands (CSS Backgrounds 3, 6): one object,
   *  replaced whole when any of them changes, and `NO_BORDER_IMAGE` where
   *  nothing sets them. */
  borderImage: BorderImage;
  /** `mask-border` (CSS Masking 1, 8): a border image that masks the box,
   *  kept as a border's is; `NO_MASK_BORDER` where there is none. */
  maskBorder: BorderImage;
  /** `mask-image` and the longhands that place its layers (CSS Masking 1,
   *  7): one object, replaced whole when any of them changes, and
   *  `NO_MASK` where nothing sets them. */
  mask: MaskLayers;
  /** `-webkit-text-fill-color`: what the glyphs are filled with where it
   *  is not the text's `color` — Tailwind's `text-transparent` over a
   *  `bg-clip-text` gradient; null for `color`, as `currentColor` is. */
  textFillColor: string | null;
  /** `-webkit-text-stroke-width` and `-color` (Compat 4.2): the pen the
   *  glyphs' outlines are drawn with, in device pixels, no pen at 0, and its
   *  colour, null for `color`. */
  textStrokeWidth: number;
  textStrokeColor: string | null;
  /** Whether `paint-order` draws that stroke under the fill (CSS Fill and
   *  Stroke 3, 5). */
  textStrokeFirst: boolean;

  /** `none`, or the lines drawn, space-separated in the order written:
   *  `underline line-through` draws both. */
  textDecorationLine: string;
  textDecorationColor: string | null;
  textDecorationStyle: 'solid' | 'double' | 'dotted' | 'dashed' | 'wavy';
  /** `text-decoration-thickness`, or null for `auto` and `from-font`:
   *  its length, with `textDecorationThicknessPct` beside it. */
  textDecorationThickness: number | null;
  /** The percentage of the font size `text-decoration-thickness` adds to
   *  its length (`calc(50% + 2px)`), which the used thickness resolves
   *  against this box's font size (`usedThickness`), and the computed
   *  value keeps (CSS Text Decoration 4, 2.4). */
  textDecorationThicknessPct: number;
  /** `text-decoration-inset` (CSS Text Decoration 4, 2.6): how far in from
   *  this box's start and end the decorations it sets begin and end, a
   *  length or a percentage of the box's inline size each, or `auto`, a
   *  little in, as the user agent chooses (`insetOf`, in `paint.ts`). Not
   *  inherited: it is read off the decorating box itself. */
  textDecorationInset: readonly [Len, Len] | AutoInset;
  /** `text-box-trim` (CSS Inline 3, 5.1): which of a block container's
   *  first and last formatted lines are trimmed to their root inline box's
   *  `text-box-edge`. Not inherited. */
  textBoxTrim: TextBoxTrim;
  /** `text-box-edge` (CSS Inline 3, 5.2) as it computes (`parseTextBoxEdge`):
   *  `auto`, or the metric a trimmed line's over side is trimmed to and its
   *  under side's, one keyword where one says both. Inherited. */
  textBoxEdge: string;
  /** `text-underline-offset`, from the alphabetic baseline down, or null
   *  for `auto`. Inherited. */
  textUnderlineOffset: number | null;
  /** The percentage of the font size `text-underline-offset` adds to its
   *  length, inherited as a percentage, so a child of another size
   *  resolves it against its own (CSS Text Decoration 4, 2.5). */
  textUnderlineOffsetPct: number;
  /** What this box's text is drawn with: its own `text-decoration` and the
   *  ones its ancestors propagate to it, each in the colour of the box that
   *  set it (`decorate`). No property: the cascade works them out. */
  underline: string | null;
  underlineStyle: 'solid' | 'double' | 'dotted' | 'dashed' | 'wavy';
  /** And the underline's thickness and offset, the box's that set it: the
   *  thickness the one used (`usedThickness`), null where it is `auto`,
   *  which each run takes from its own font size (`autoThickness`), and the
   *  offset null where it is `auto`. */
  underlineThickness: number | null;
  underlineOffset: number | null;
  lineThrough: string | null;
  /** And the line through's style and thickness, the box's that set it, as
   *  the underline's are. It has no offset to set: it is drawn where each
   *  font it crosses puts it (`paintRunRules`). */
  lineThroughStyle: 'solid' | 'double' | 'dotted' | 'dashed' | 'wavy';
  lineThroughThickness: number | null;
  /** And the overline's colour, style and thickness, the box's that set
   *  it, as the line through's are: it is drawn over the top of each
   *  font's ascent it crosses (`paintRunRules`). */
  overline: string | null;
  overlineStyle: 'solid' | 'double' | 'dotted' | 'dashed' | 'wavy';
  overlineThickness: number | null;

  // flex — handed to yoga rather than interpreted here
  flexDirection: 'row' | 'row-reverse' | 'column' | 'column-reverse';
  flexWrap: 'nowrap' | 'wrap' | 'wrap-reverse';
  /** `flex-wrap: balance` (CSS Flexbox 2): lines broken so that they are
   *  as near one length as they can be, where `flexWrap` says which way
   *  they stack, `wrap` or `wrap-reverse` (`balancedLines` in flex.ts). */
  flexBalance: boolean;
  /** `start` and `end` are the writing mode's, and `left` and `right`
   *  the page's sides, which a flex box resolves against its direction
   *  (`flex.ts`); `flex-start` and `flex-end` are its main axis's. */
  justifyContent:
    | 'normal'
    | 'stretch'
    | 'flex-start'
    | 'flex-end'
    | 'start'
    | 'end'
    | 'left'
    | 'right'
    | 'center'
    | 'space-between'
    | 'space-around'
    | 'space-evenly';
  /** `normal` is `stretch` in a flex box, and is kept apart from it only
   *  in a grid, where it does not stretch an item with a natural size or a
   *  ratio (`settleAlign`). */
  alignItems:
    'normal' | 'flex-start' | 'flex-end' | 'center' | 'stretch' | 'baseline';
  alignSelf:
    | 'auto'
    | 'normal'
    | 'flex-start'
    | 'flex-end'
    | 'center'
    | 'stretch'
    | 'baseline';
  /** `start` and `end` are kept: a flex box that wraps in reverse puts
   *  them at the other ends of its lines from `flex-start` and `flex-end`. */
  alignContent:
    | 'flex-start'
    | 'flex-end'
    | 'start'
    | 'end'
    | 'center'
    | 'stretch'
    | 'space-between'
    | 'space-around'
    | 'space-evenly';
  flexGrow: number;
  flexShrink: number;
  flexBasis: Len | 'auto' | 'content';
  order: number;
  /** The four above where `settleClamp` wrote over them, as a page reads
   *  them: a `-webkit-box` and its items keep the flex properties they
   *  were given, and are laid out by `-webkit-box-orient` and
   *  `-webkit-box-flex`. Null for every other box. */
  flexRead: Pick<
    ComputedStyle,
    'flexDirection' | 'flexWrap' | 'flexBalance' | 'flexGrow' | 'flexShrink'
  > | null;
  /** The alignment properties as a page reads them (`alignmentText`). The
   *  fields above and below are what layout reads, one keyword of each
   *  kind, which `settleAlign`, `settleClamp` and a position option write
   *  over; these are what the sheets said: `start`, `safe center` and
   *  `last baseline`. `justifyItemsText` is `legacy` for what reads
   *  `normal` and takes a parent's `legacy` keyword (`settleAlign`). */
  alignItemsText: string;
  alignSelfText: string;
  alignContentText: string;
  justifyContentText: string;
  justifyItemsText: string;
  justifySelfText: string;
  /** A length or a percentage of the box's content size along it. */
  rowGap: Len;
  /** Whether `row-gap` is `normal`: nothing in a flex box or a grid, and
   *  in a subgrid its parent grid's gap (CSS Grid 2, 9). */
  rowGapNormal: boolean;
  columnGap: Len;

  // grid (CSS Grid 1): a grid container is a flex box to the box tree, and
  // laid out by `layout/css-grid.ts`
  grid: boolean;
  /** `display: grid-lanes` (CSS Grid 3, 2.2): a grid container — `grid` is
   *  true as well — whose items go into the lanes one axis's tracks make,
   *  each into the one that leaves it highest (`layout/grid-lanes.ts`). */
  gridLanes: boolean;
  /** `grid-lanes-direction` as it serializes: `normal`, or `row` or
   *  `column` with `fill-reverse` and then `track-reverse` after it. */
  gridLanesDirection: string;
  /** `grid-lanes-pack`: whether an item goes back for a hole it fits. */
  gridLanesPack: 'normal' | 'dense';
  /** `fit-tolerance` (CSS Grid 3, 4.2): how near the highest place another
   *  must be to count as tied with it — `normal`, which is 1em in grid
   *  lanes, `infinite`, or a length or a percentage of the grid axis's
   *  content size, never below nought. */
  fitTolerance: Len | 'normal' | 'infinite';
  gridColumns: GridTemplate | null;
  gridRows: GridTemplate | null;
  gridAutoRows: GridTrack;
  /** `grid-auto-rows` and `grid-auto-columns` as written, every track of
   *  the list, where layout takes the first: null for `auto`. */
  gridAutoRowsWritten: WrittenTrack[] | null;
  gridAutoColumnsWritten: WrittenTrack[] | null;
  /** `grid-auto-columns`: a column the placement makes past the template. */
  gridAutoColumns: GridTrack;
  /** `grid-template-areas`, which also names the lines at their edges. */
  gridAreas: GridAreas | null;
  /** `grid-auto-flow`: which way the placement fills the grid, and whether
   *  it goes back for the holes it left. */
  gridAutoFlow: 'row' | 'column' | 'row dense' | 'column dense';
  gridColumnStart: GridLine;
  gridColumnEnd: GridLine;
  gridRowStart: GridLine;
  gridRowEnd: GridLine;
  /** `normal` stretches a grid item unless it is replaced or has a ratio,
   *  which it starts (CSS Box Alignment 3, 6.1): kept apart from
   *  `stretch`, which stretches every item. */
  justifyItems: 'normal' | 'stretch' | 'flex-start' | 'flex-end' | 'center';
  justifySelf:
    'auto' | 'normal' | 'stretch' | 'flex-start' | 'flex-end' | 'center';
  /** `justify-self: anchor-center` and `align-self: anchor-center` (CSS
   *  Anchor Positioning 1, 4.2), which `justifySelf` and `alignSelf` hold
   *  as `center`: what each behaves as everywhere but in an absolutely
   *  positioned box with a default anchor, which it centres on the anchor
   *  (`layoutPositioned`). */
  justifyAnchorCenter: boolean;
  alignAnchorCenter: boolean;

  tableLayout: 'auto' | 'fixed';

  // generated content (CSS 2.1 12)
  /** What a `::before` or `::after` holds; `normal` and `none` make none. */
  content: ContentItem[] | 'normal' | 'none';
  /** As `listStyleTypeTree`, of the `counter()`s of `content`. */
  contentTree: object | null;
  counterReset: CounterChange[] | null;
  counterIncrement: CounterChange[] | null;
  counterSet: CounterChange[] | null;
}

/** The properties that inherit. Named once, so `inherit()` and the `inherit`
 *  keyword cannot disagree about the list. */
/** The fields a style takes from its parent's (CSS 2.1's "Inherited:
 *  yes"), which `inherit` copies one by one; the test holds the two to the
 *  same list. */
/** `image-rendering`'s keywords, SVG's old two among them. */
const IMAGE_RENDERINGS = new Set([
  'auto',
  'smooth',
  'high-quality',
  'pixelated',
  'crisp-edges',
  'optimizespeed',
  'optimizequality',
]);

export const INHERITED = [
  'color',
  'webColors',
  'imageRendering',
  'passiveInherited',
  'colorSource',
  'interpolateSize',
  'scrollbarThumbColor',
  'scrollbarTrackColor',
  'caretColor',
  'caretTextColor',
  'colorScheme',
  'colorSchemeKeywords',
  'textFillColor',
  'textStrokeWidth',
  'textStrokeColor',
  'textStrokeFirst',
  'fontFamily',
  'familyWritten',
  'fontFamilyText',
  'fontSize',
  'fontSizeAdjust',
  'textSize',
  'fontSizeBasis',
  'genericMonospace',
  'fontWeight',
  'fontStyle',
  'fontStyleAngle',
  'fontStretch',
  'lineHeight',
  'lineHeightIsLength',
  'textAlign',
  'textAlignLast',
  'textJustify',
  'blockEllipsis',
  'blockEllipsisMark',
  'blockEllipsisText',
  'alignBlocks',
  'textIndent',
  'textIndentHanging',
  'textIndentEachLine',
  'textTransform',
  'textAutospace',
  'textAutospaceSize',
  'textBoxEdge',
  'wordSpaceTransform',
  'textUnderlineOffset',
  'textUnderlineOffsetPct',
  'letterSpacing',
  'wordSpacing',
  'letterSpacingPct',
  'letterSpacingFixed',
  'wordSpacingPct',
  'wordSpacingFixed',
  'textShadow',
  'fontVariantNumeric',
  'fontVariantCaps',
  'fontVariantLigatures',
  'fontVariantPosition',
  'fontKerning',
  'fontFeatureSettings',
  'fontVariantEastAsian',
  'fontVariantAlternates',
  'fontAlternateFeatures',
  'fontUnsaid',
  'fontVariationSettings',
  'fontPalette',
  'fontUnsaidText',
  'tabSize',
  'tabSizeIsLength',
  'orphans',
  'widows',
  'whiteSpace',
  'breakSpaces',
  'overflowWrap',
  'wordBreak',
  'lineBreakAnywhere',
  'lineBreak',
  'textWrapStyle',
  'direction',
  'writingMode',
  'textOrientation',
  'textCombineUpright',
  'visibility',
  'listStyleType',
  'listStyleTypeTree',
  'listStylePosition',
  'listStyleImage',
  'cursor',
  'pointerEvents',
  'fill',
  'stroke',
  'strokeWidth',
  'strokeDasharray',
  'strokeDashoffset',
  'strokeLinecap',
  'strokeLinejoin',
  'strokeMiterlimit',
  'strokeOpacity',
  'fillOpacity',
  'fillRule',
  'borderCollapse',
  'borderSpacing',
  'borderSpacingY',
  'captionSide',
  'emptyCells',
  'tableTextAlignSet',
  'quotes',
  'mathDepth',
  'custom',
  'effectiveZoom',
] as const satisfies readonly (keyof ComputedStyle)[];

/** What the document's root inherits from — the host's own text look, so an
 *  unstyled document reads as part of the application rather than as a
 *  white rectangle from 1994. */
/** The scheme a document is told the reader prefers (`RootLook.preferredScheme`). */
export function preferredSchemeOf(look: RootLook): 'light' | 'dark' {
  return look.preferredScheme ?? look.colorScheme;
}

export interface RootLook {
  /** The system colours the document's `<body>` sets with its `link`,
   *  `vlink` and `alink` (HTML 15.3.2), where it has any: lower-cased name,
   *  then colour. */
  bodyLinks?: readonly (readonly [string, string])[];
  color: string;
  fontFamily: string;
  fontSize: number;
  monoFamily: string;
  linkColor: string;
  borderColor: string;
  mutedColor: string;
  background: string;
  /** Whether the colours are a browser's own and not the palette's
   *  (`browserColors`): a document's whose scripts can read them. */
  webColors?: boolean;
  /** The edge round a field, and a `::placeholder`'s colour, where they are
   *  not `borderColor` and `mutedColor`. */
  fieldBorder?: string;
  placeholder?: string;
  /** Which scheme the palette is — what `@media (prefers-color-scheme)`
   *  is answered from. */
  colorScheme: 'light' | 'dark';
  /** What the selection is lit in where no `::selection` says otherwise
   *  (`HtmlProps.selectionColor`), which is the palette's `Highlight`: a
   *  browser lights a selection in `Highlight`, and a page that paints
   *  its own in it matches (WPT's system-color-hightlights-vs-getSelection). */
  selection?: string;
  /** Whether the host named `selection` (`HtmlProps.selectionColor`): one of
   *  the palette's is drawn only on a page of the palette's scheme. */
  selectionGiven?: boolean;
  /** The scheme `color-scheme: normal` is drawn in, the user agent's
   *  default (`HtmlProps.defaultColorScheme`): the palette's, where it is
   *  missing. */
  normalScheme?: 'light' | 'dark';
  /**
   * The scheme the reader prefers, as this document is told it: what
   * `@media (prefers-color-scheme)` answers and what `color-scheme: light
   * dark` picks by. The palette's (`colorScheme`) where it is missing. A
   * frame's document is told its `<iframe>`'s used colour scheme, or the
   * page's preference where the `<iframe>` says `normal` and the page names
   * none (CSS Color Adjust 1, 2.3), whatever the palette is: `colorScheme`
   * stays the palette's, which the UA sheet's colours are made from.
   */
  preferredScheme?: 'light' | 'dark';
  /**
   * The palette's own control chrome, carried here because the **box in the
   * flow has to be the size the widget will be** and layout runs long before
   * the widget exists. These are the same tokens core's `<Button>` and
   * `<Select>` read, so a form in a document and a form in the window around
   * it come out the same height.
   */
  surface: string;
  controlPadY: number;
  controlBorder: number;
  controlRadius: number;
  /**
   * The size the palette's widgets set their text at, `theme.fontSize` — and
   * so the size of a control's text, whatever the text around it is: a
   * browser's controls take a system font rather than their parent's, and
   * this is the system's. Without it, `fontSize`.
   */
  controlFontSize?: number;
  /**
   * The family they set it in, `theme.fontFamily`, for the same reason: a
   * browser's system font is its own, Arial in Chrome whatever the page is
   * set in. A `<textarea>` is `monoFamily`, a browser's `monospace`, as it
   * is in Chrome. Without it, `fontFamily`.
   */
  controlFontFamily?: string;
  /**
   * The ring the palette's widgets draw round the one that has the focus —
   * `theme.focusRing`, `focusRingWidth` and `focusRingOffset` — which is
   * what an `outline-style: auto` is, the platform's own (CSS UI 4, 5.3),
   * and what `-webkit-focus-ring-color` names. Without them, core's own
   * defaults.
   */
  focusRing?: string;
  focusRingWidth?: number;
  focusRingOffset?: number;
}

/** Core's focus ring, where a look names none (`DEFAULT_FOCUS_RING`). */
const FOCUS_RING = { color: '#2980b9', width: 2, offset: 1 };

/**
 * An `outline-style: auto` as the platform's focus ring: the palette's
 * width and, where the outline's colour is the text's or the keyword's,
 * its colour, the palette's gap outside `outline-offset` — so a field the
 * document draws is ringed as the window's own fields are. A browser
 * draws `auto` in a style of its own the same way, whatever width it was
 * given. `look` is the device one, as every length here is, and `scale`
 * what makes core's defaults device lengths too.
 */
export function settleOutline(
  style: ComputedStyle,
  look: RootLook,
  scale: number,
): void {
  const auto = style.outlineStyle === 'auto';
  const inset = style.outlineOffset === OUTLINE_INSET;
  if (!auto && !inset) return;
  // what a page reads is what was written, as every browser answers it
  style.outlineRead = [
    style.outlineWidth,
    style.outlineOffset,
    style.outlineColor,
    style.outlineColorSource,
  ];
  if (auto) {
    style.outlineWidth = look.focusRingWidth ?? FOCUS_RING.width * scale;
    // the text's own colour where it was asked for by name
    if (style.outlineColorSource === 'auto') {
      // the element's accent colour, where it has one (CSS UI 4, 5.3)
      const accent = style.passiveInherited['accent-color'];
      style.outlineColor =
        (accent && accent !== 'auto' ? parseColor(accent) : null) ??
        look.focusRing ??
        FOCUS_RING.color;
    }
  }
  // `inset` brings the outline's outer edge to the border box's
  if (inset) style.outlineOffset = -style.outlineWidth;
  else style.outlineOffset += look.focusRingOffset ?? FOCUS_RING.offset * scale;
}

/** Whether what is in an element is kept out of a selection, by its own
 *  `user-select` or its parent's (CSS UI 4, 6.1). */
export function selectsNone(style: ComputedStyle): boolean {
  return style.userSelect === 'none' || style.userSelect === 'auto none';
}

/** `outline-offset: inset` (CSS UI 4, 5.4), which is no length until the
 *  outline's width is known (`settleOutline`). */
export const OUTLINE_INSET = -Infinity;

/** `-webkit-focus-ring-color`, a colour of an outline's. */
function outlineColorOf(v: string, ctx: UnitContext): string | null {
  const lower = v.trim().toLowerCase();
  if (lower === 'invert' || lower === 'auto') return 'currentColor';
  if (lower === '-webkit-focus-ring-color') {
    return ctx.focusRing ?? FOCUS_RING.color;
  }
  return parseColor(v);
}

/** What `outlineColorSource` keeps of a colour: `invert`, which nothing here
 *  can draw, asks for no colour by name, so it is `auto` as the initial one
 *  is, and a ring keeps its own. */
function outlineSourceOf(v: string, color: string): string | null {
  const lower = v.trim().toLowerCase();
  return lower === 'invert' || lower === 'auto'
    ? 'auto'
    : keptColorText(v, color);
}

export function initialStyle(look: RootLook, scale = 1): ComputedStyle {
  // `medium`, in device pixels
  const medium = BORDER_WIDTH_KEYWORDS.medium * scale;
  // a copy of the literal, not the literal: see `copyStyle`
  const initial = copyStyle({
    color: look.color,
    colorSource: null,
    // what the root has where no rule sets one: `normal`'s
    colorScheme: look.normalScheme ?? look.colorScheme,
    colorSchemeKeywords: 'normal',
    webColors: look.webColors === true,
    fontFamily: look.fontFamily,
    // the host's, which is no list of the sheets' and is handed on as it is
    familyWritten: '',
    fontFamilyText: '',
    fontSize: look.fontSize,
    fontSizeAdjust: null,
    textSize: look.fontSize,
    // the host's font is a browser's standard font, which is no generic
    fontSizeBasis: 'medium',
    genericMonospace: false,
    fontWeight: 400,
    fontStyle: 'normal',
    fontStyleAngle: 0,
    fontStretch: 100,
    lineHeight: 'normal',
    lineHeightIsLength: false,
    textAlign: 'start',
    textAlignLast: 'auto',
    textJustify: 'auto',
    alignBlocks: null,
    textIndent: 0,
    textIndentHanging: false,
    textIndentEachLine: false,
    textTransform: 'none',
    wordSpaceTransform: 'none',
    textAutospace: 'normal',
    textAutospaceSize: 0.125,
    textCombineUpright: 'none',
    letterSpacing: 0,
    wordSpacing: 0,
    letterSpacingPct: 0,
    letterSpacingFixed: 0,
    wordSpacingPct: 0,
    wordSpacingFixed: 0,
    textShadow: null,
    fontVariantNumeric: '',
    fontVariantCaps: '',
    fontVariantLigatures: '',
    fontVariantPosition: '',
    fontKerning: '',
    fontFeatureSettings: '',
    fontVariantEastAsian: '',
    fontVariantAlternates: '',
    fontAlternateFeatures: '',
    fontUnsaid: 0,
    fontVariationSettings: null,
    fontPalette: null,
    fontUnsaidText: NO_UNSAID,
    tabSize: 8,
    tabSizeIsLength: false,
    whiteSpace: 'normal',
    breakSpaces: false,
    overflowWrap: 'normal',
    wordBreak: 'normal',
    lineBreakAnywhere: false,
    lineBreak: 'auto',
    textWrapStyle: 'auto',
    direction: 'ltr',
    writingMode: 'horizontal-tb',
    textOrientation: 'mixed',
    unicodeBidi: 'normal',
    visibility: 'visible',
    listStyleType: 'disc',
    listStyleTypeTree: null,
    listStylePosition: 'outside',
    listStyleImage: null,
    cursor: null,
    pointerEvents: 'auto',
    userSelect: 'auto',
    fill: null,
    stroke: null,
    strokeWidth: null,
    strokeDasharray: null,
    strokeDashoffset: null,
    strokeLinecap: null,
    strokeLinejoin: null,
    strokeMiterlimit: null,
    strokeOpacity: null,
    fillOpacity: null,
    fillRule: null,
    borderCollapse: 'separate',
    // CSS's initial value; a `<table>` gets its 2px from the UA sheet, and
    // an anonymous table, which no sheet names, has none
    borderSpacing: 0,
    borderSpacingY: 0,
    captionSide: 'top',
    emptyCells: 'show',
    tableTextAlignSet: false,
    quotes: 'auto',
    mathDepth: 0,
    custom: null,

    display: 'inline',
    rubyKind: null,
    math: false,
    fontSizeMath: false,
    mathLengths: null,
    flowRoot: false,
    displayAsWritten: null,
    contain: 0,
    contentVisibility: 'visible',
    containFromVisibility: 0,
    skipsContents: false,
    containerType: 'normal',
    scrollStateContainer: false,
    anchoredContainer: false,
    anchorNames: null,
    positionAnchor: null,
    positionAnchorText: 'normal',
    anchorScope: 'none',
    anchorNamesTree: null,
    scrollTimelineNameTree: null,
    viewTimelineNameTree: null,
    animationTimelineTree: null,
    positionAnchorTree: null,
    anchorScopeTree: null,
    anchorFunctionsTree: null,
    positionTryTree: null,
    positionTryRules: '',
    positionTryOrder: 'normal',
    positionVisibility: 1,
    anchorInsets: null,
    anchorSizes: null,
    anchorInherited: null,
    positionArea: null,
    positionTryFallbacks: null,
    positionTryStyles: null,
    containerName: '',
    overflowClipBox: 'padding-box',
    overflowClipMargin: 0,
    containIntrinsicWidth: null,
    containIntrinsicHeight: null,
    containIntrinsicAutoWidth: false,
    containIntrinsicAutoHeight: false,
    position: 'static',
    float: 'none',
    clear: 'none',
    floatLogical: '',
    clearLogical: '',
    blockDirection: 'ltr',
    boxSizing: 'content-box',
    boxDecorationBreak: 'slice',
    lineClamp: null,
    maxLines: null,
    maxLinesAuto: false,
    clampContinue: 'auto',
    blockEllipsis: false,
    blockEllipsisMark: '\u2026',
    blockEllipsisText: 'no-ellipsis',
    webkitBox: null,
    webkitBoxOrient: 'horizontal',
    webkitBoxDirection: 'normal',
    webkitBoxPack: null,
    webkitBoxAlign: null,
    webkitBoxFlex: 0,
    columns: 0,
    columnCount: null,
    columnWidth: null,
    columnHeight: null,
    columnWrap: 'auto',
    columnGapNormal: true,
    orphans: 2,
    widows: 2,
    breakInside: 'auto',
    columnFill: 'balance',
    columnSpan: false,
    textOverflow: 'clip',
    textOverflowMark: '\u2026',
    aspectRatio: null,
    aspectRatioWritten: null,
    objectFit: 'fill',
    imageRendering: 'auto',
    objectViewBox: null,
    shapeOutside: null,
    shapeImage: null,
    shapeMargin: 0,
    shapeImageThreshold: 0,
    appearance: 'auto',
    appearanceText: 'none',
    styledControl: false,
    itemsThrough: false,
    overlay: 'none',
    passive: NO_PASSIVE,
    passiveInherited: NO_PASSIVE,
    objectPositionX: { pct: 50 },
    objectPositionY: { pct: 50 },
    overflowX: 'visible',
    overflowY: 'visible',
    scrollbarWidth: 'auto',
    scrollbarThumbColor: null,
    scrollbarTrackColor: null,
    caretColor: null,
    caretTextColor: null,
    clip: null,
    clipPath: null,
    opacity: 1,
    animationTimeline: AUTO_TIMELINES,
    animationRangeStart: [RANGE_START],
    animationRangeEnd: [RANGE_END],
    timelineScope: 'none',
    scrollTimelineName: 'none',
    scrollTimelineAxis: 'block',
    viewTimelineName: 'none',
    viewTimelineAxis: 'block',
    viewTimelineInset: AUTO_INSETS,
    zoom: 1,
    effectiveZoom: 1,
    filter: null,
    backdropFilter: null,
    isolation: 'auto',
    mixBlendMode: 'normal',
    willChangeNames: 'auto',
    viewTransitionName: 'none',
    viewTransitionNameTree: null,
    viewTransitionClassTree: null,
    viewTransitionGroupTree: null,
    viewTransitionClass: 'none',
    viewTransitionScope: 'none',
    viewTransitionGroup: '',
    willChange: 0,
    translate: null,
    rotate: null,
    scale: null,
    transform: null,
    motion: null,
    offsetPathText: null,
    transformOrigin: [{ pct: 50 }, { pct: 50 }],
    transformOriginZ: 0,
    perspective: null,
    perspectiveOrigin: [{ pct: 50 }, { pct: 50 }],
    backfaceVisibility: 'visible',
    animations: NO_ANIMATIONS,
    timelineTriggers: NO_TIMELINE_TRIGGERS,
    triggerScope: 'none',
    transitions: NO_TRANSITIONS,
    zIndex: AUTO,
    alignmentBaseline: 'baseline',
    baselineShift: 0,

    width: AUTO,
    height: AUTO,
    // `auto`, which is 0 but for a flex item (CSS Flexbox 4.5): what
    // `min-w-0` undoes has to be told from what it is set to
    minWidth: AUTO,
    maxWidth: 'none',
    minHeight: AUTO,
    maxHeight: 'none',
    widthKeyword: null,
    minWidthKeyword: null,
    minHeightKeyword: null,
    maxWidthKeyword: null,
    maxHeightKeyword: null,
    heightKeyword: null,
    widthSize: null,
    heightSize: null,
    minWidthSize: null,
    maxWidthSize: null,
    minHeightSize: null,
    maxHeightSize: null,
    flexBasisSize: null,
    flexBasisKeyword: null,
    interpolateSize: 'numeric-only',
    readingFlow: 'normal',
    readingOrder: 0,

    marginTop: 0,
    marginRight: 0,
    marginBottom: 0,
    marginLeft: 0,
    paddingTop: 0,
    paddingRight: 0,
    paddingBottom: 0,
    paddingLeft: 0,

    // `medium`, and drawn as nothing while the style is `none`: a width
    // computes to zero there (CSS 2.1 8.5.1), which is the layout's to
    // apply, so that `border-style: solid` alone brings a border back
    borderTopWidth: medium,
    borderRightWidth: medium,
    borderBottomWidth: medium,
    borderLeftWidth: medium,
    borderTopStyle: 'none',
    borderRightStyle: 'none',
    borderBottomStyle: 'none',
    borderLeftStyle: 'none',
    // The token, not a colour: a border with no colour of its own follows
    // the element's ink wherever the cascade takes it, resolved at paint.
    borderTopColor: 'currentColor',
    borderRightColor: 'currentColor',
    borderBottomColor: 'currentColor',
    borderLeftColor: 'currentColor',
    borderTopColorSource: null,
    borderRightColorSource: null,
    borderBottomColorSource: null,
    borderLeftColorSource: null,
    borderRadius: [0, 0, 0, 0],
    borderRadiusY: null,
    cornerShape: ROUND_CORNERS,
    borderShape: null,
    boxShadow: null,
    outlineStyle: 'none',
    outlineWidth: medium,
    outlineColor: 'currentColor',
    outlineColorSource: 'auto',
    outlineOffset: 0,
    outlineRead: null,
    columnRule: noRule(medium),
    rowRule: noRule(medium),
    ruleOverlap: 'row-over-column',

    top: AUTO,
    right: AUTO,
    bottom: AUTO,
    left: AUTO,

    scrollSnapType: null,
    scrollSnapAlign: NO_SNAP_ALIGN,
    scrollSnapStop: 'normal',
    touchAction: 'lrud',
    touchActionText: 'auto',
    scrollInitialTarget: 'none',
    scrollPaddingTop: AUTO,
    scrollPaddingRight: AUTO,
    scrollPaddingBottom: AUTO,
    scrollPaddingLeft: AUTO,
    scrollMarginTop: 0,
    scrollMarginRight: 0,
    scrollMarginBottom: 0,
    scrollMarginLeft: 0,
    backgroundColor: null,
    backgroundColorSource: null,
    backgroundImage: null,
    backgroundGradient: null,
    backgroundRepeat: REPEAT,
    backgroundSize: 'auto',
    backgroundAttachment: 'scroll',
    backgroundPositionX: NO_POSITION[0],
    backgroundPositionY: NO_POSITION[1],
    backgroundImages: null,
    backgroundImageText: null,
    backgroundRepeats: null,
    backgroundSizes: NO_SIZES,
    backgroundAttachments: null,
    backgroundPositions: NO_POSITIONS,
    backgroundClipText: false,
    backgroundClip: 'border-box',
    backgroundOrigin: 'padding-box',
    backgroundClips: null,
    backgroundOrigins: null,
    borderImage: NO_BORDER_IMAGE,
    maskBorder: NO_MASK_BORDER,
    mask: NO_MASK,
    textFillColor: null,
    textStrokeWidth: 0,
    textStrokeColor: null,
    textStrokeFirst: false,

    textDecorationLine: 'none',
    textDecorationColor: null,
    textDecorationStyle: 'solid',
    textDecorationThickness: null,
    textDecorationThicknessPct: 0,
    textDecorationInset: NO_DECORATION_INSET,
    textBoxTrim: 'none',
    textBoxEdge: 'auto',
    textUnderlineOffset: null,
    textUnderlineOffsetPct: 0,
    underline: null,
    underlineStyle: 'solid',
    underlineThickness: null,
    underlineOffset: null,
    lineThrough: null,
    lineThroughStyle: 'solid',
    lineThroughThickness: null,
    overline: null,
    overlineStyle: 'solid',
    overlineThickness: null,

    flexDirection: 'row',
    flexWrap: 'nowrap',
    flexBalance: false,
    justifyContent: 'normal',
    alignItems: 'normal',
    alignSelf: 'auto',
    alignContent: 'stretch',
    flexGrow: 0,
    flexShrink: 1,
    flexBasis: AUTO,
    order: 0,
    flexRead: null,
    alignItemsText: 'normal',
    alignSelfText: 'auto',
    alignContentText: 'normal',
    justifyContentText: 'normal',
    justifyItemsText: 'legacy',
    justifySelfText: 'auto',
    rowGap: 0,
    rowGapNormal: true,
    columnGap: 0,
    grid: false,
    gridLanes: false,
    gridLanesDirection: 'normal',
    gridLanesPack: 'normal',
    fitTolerance: 'normal',
    gridColumns: null,
    gridRows: null,
    gridAutoRows: AUTO_TRACK,
    gridAutoRowsWritten: null,
    gridAutoColumns: AUTO_TRACK,
    gridAutoColumnsWritten: null,
    gridAreas: null,
    gridAutoFlow: 'row',
    gridColumnStart: null,
    gridColumnEnd: null,
    gridRowStart: null,
    gridRowEnd: null,
    justifyItems: 'normal',
    justifySelf: 'auto',
    justifyAnchorCenter: false,
    alignAnchorCenter: false,

    tableLayout: 'auto',

    content: 'normal',
    contentTree: null,
    counterReset: null,
    counterIncrement: null,
    counterSet: null,
  });
  // what `font: menu` and its kin come to, where controls are set in it
  PALETTE_FONT.set(initial, {
    family: look.controlFontFamily ?? look.fontFamily,
    // in CSS pixels, where the palette's lengths are device ones
    size: (look.controlFontSize ?? look.fontSize) / scale,
  });
  return initial;
}

type StyleCopy = new (from: ComputedStyle) => ComputedStyle;
let StyleCopy: StyleCopy | null = null;

/**
 * A copy of a style, made by a constructor that assigns every field.
 *
 * Never `{ ...style }`. V8 gives an object literal of 128 properties or
 * more a dictionary map — a hash table where a shape would be — and a
 * spread of one adds the copy's properties one at a time: 20 µs a copy at
 * 149 fields, where a literal of 127 spreads in 0.2. A style passed 128 and
 * every `inherit` paid it, and a spread of a style that is not a literal
 * costs 4 µs. A constructor's fields are laid out in the object whatever
 * their number: 0.13 µs a copy, and read as fast as a small literal's.
 *
 * The constructor is written from the fields of the first style copied,
 * which is `initialStyle`'s literal and so every field there is: one added
 * to the style cannot be left out of the copy.
 */
export function copyStyle(from: ComputedStyle): ComputedStyle {
  StyleCopy ??= copyConstructor(Object.keys(from));
  return new StyleCopy(from);
}

/** A copy of a computed style with what was noted of it as it was worked
 *  out (`CLIPPED_AXIS`, `INLINE_BEFORE_ABSOLUTE`): one a cascade kept, and
 *  hands an element of its own (`Cascade._computedFor`). */
/** The styles whose element's own rules set its `color`, in a document with
 *  a `::first-line` rule: on that line it is in its colour and not the
 *  line's, though the two it might inherit are alike (`firstLineColour`). */
export const OWN_COLOR = new WeakSet<ComputedStyle>();
export const ownColors = { any: false };

export function copyComputedStyle(from: ComputedStyle): ComputedStyle {
  const out = copyStyle(from);
  if (ownColors.any && OWN_COLOR.has(from)) OWN_COLOR.add(out);
  const axis = CLIPPED_AXIS.get(from);
  if (axis) CLIPPED_AXIS.set(out, axis);
  if (INLINE_BEFORE_ABSOLUTE.has(from)) INLINE_BEFORE_ABSOLUTE.add(out);
  if (INLINIFYING.has(from)) INLINIFYING.add(out);
  return out;
}

function copyConstructor(fields: string[]): StyleCopy {
  const body = fields.map((field) => {
    if (!/^[A-Za-z_$][\w$]*$/.test(field)) {
      throw new Error(`a style field that is not a name: ${field}`);
    }
    return `this.${field} = from.${field};`;
  });
  return new Function('from', body.join('\n')) as unknown as StyleCopy;
}

/**
 * A child's starting style: the inherited half of `parent`, everything else
 * back at its initial value. `initial` is passed in rather than rebuilt
 * because it is the same object for every element in a pass.
 */
export function inherit(
  parent: ComputedStyle,
  initial: ComputedStyle,
): ComputedStyle {
  const out = copyStyle(initial);
  // `INHERITED`, a field at a time: a loop over the names was three
  // quarters of the cost of every element's style, a store through a
  // computed name costing thirty times one through a written one
  out.color = parent.color;
  out.colorSource = parent.colorSource;
  out.interpolateSize = parent.interpolateSize;
  out.scrollbarThumbColor = parent.scrollbarThumbColor;
  out.scrollbarTrackColor = parent.scrollbarTrackColor;
  out.caretColor = parent.caretColor;
  out.caretTextColor = parent.caretTextColor;
  out.colorScheme = parent.colorScheme;
  out.colorSchemeKeywords = parent.colorSchemeKeywords;
  out.webColors = parent.webColors;
  out.textFillColor = parent.textFillColor;
  out.textStrokeWidth = parent.textStrokeWidth;
  out.textStrokeColor = parent.textStrokeColor;
  out.textStrokeFirst = parent.textStrokeFirst;
  out.passiveInherited = parent.passiveInherited;
  out.imageRendering = parent.imageRendering;
  out.fontFamily = parent.fontFamily;
  out.familyWritten = parent.familyWritten;
  out.fontFamilyText = parent.fontFamilyText;
  out.fontSize = parent.fontSize;
  out.fontSizeAdjust = parent.fontSizeAdjust;
  out.textSize = parent.textSize;
  out.fontSizeBasis = parent.fontSizeBasis;
  out.genericMonospace = parent.genericMonospace;
  out.fontWeight = parent.fontWeight;
  out.fontStyle = parent.fontStyle;
  out.fontStyleAngle = parent.fontStyleAngle;
  out.fontStretch = parent.fontStretch;
  out.lineHeight = parent.lineHeight;
  out.lineHeightIsLength = parent.lineHeightIsLength;
  out.textAlign = parent.textAlign;
  out.textAlignLast = parent.textAlignLast;
  out.textJustify = parent.textJustify;
  out.blockEllipsis = parent.blockEllipsis;
  out.blockEllipsisMark = parent.blockEllipsisMark;
  out.blockEllipsisText = parent.blockEllipsisText;
  out.alignBlocks = parent.alignBlocks;
  out.textIndent = parent.textIndent;
  out.textIndentHanging = parent.textIndentHanging;
  out.textIndentEachLine = parent.textIndentEachLine;
  out.textTransform = parent.textTransform;
  out.textAutospace = parent.textAutospace;
  out.textAutospaceSize = parent.textAutospaceSize;
  out.textBoxEdge = parent.textBoxEdge;
  out.wordSpaceTransform = parent.wordSpaceTransform;
  out.letterSpacing = parent.letterSpacing;
  out.wordSpacing = parent.wordSpacing;
  out.letterSpacingPct = parent.letterSpacingPct;
  out.letterSpacingFixed = parent.letterSpacingFixed;
  out.wordSpacingPct = parent.wordSpacingPct;
  out.wordSpacingFixed = parent.wordSpacingFixed;
  out.textShadow = parent.textShadow;
  out.fontVariantNumeric = parent.fontVariantNumeric;
  out.fontVariantCaps = parent.fontVariantCaps;
  out.fontVariantLigatures = parent.fontVariantLigatures;
  out.fontVariantPosition = parent.fontVariantPosition;
  out.fontKerning = parent.fontKerning;
  out.fontFeatureSettings = parent.fontFeatureSettings;
  out.fontVariantEastAsian = parent.fontVariantEastAsian;
  out.fontVariantAlternates = parent.fontVariantAlternates;
  out.fontAlternateFeatures = parent.fontAlternateFeatures;
  out.fontUnsaid = parent.fontUnsaid;
  out.fontVariationSettings = parent.fontVariationSettings;
  out.fontPalette = parent.fontPalette;
  out.fontUnsaidText = parent.fontUnsaidText;
  out.tabSize = parent.tabSize;
  out.tabSizeIsLength = parent.tabSizeIsLength;
  out.orphans = parent.orphans;
  out.widows = parent.widows;
  out.whiteSpace = parent.whiteSpace;
  out.breakSpaces = parent.breakSpaces;
  out.overflowWrap = parent.overflowWrap;
  out.wordBreak = parent.wordBreak;
  out.lineBreakAnywhere = parent.lineBreakAnywhere;
  out.lineBreak = parent.lineBreak;
  out.textWrapStyle = parent.textWrapStyle;
  out.direction = parent.direction;
  out.blockDirection =
    parent.display === 'inline' || parent.display === 'contents'
      ? parent.blockDirection
      : parent.direction;
  out.writingMode = parent.writingMode;
  out.textOrientation = parent.textOrientation;
  out.textCombineUpright = parent.textCombineUpright;
  out.visibility = parent.visibility;
  out.listStyleType = parent.listStyleType;
  out.listStyleTypeTree = parent.listStyleTypeTree;
  out.listStylePosition = parent.listStylePosition;
  out.listStyleImage = parent.listStyleImage;
  out.cursor = parent.cursor;
  out.pointerEvents = parent.pointerEvents;
  out.fill = parent.fill;
  out.stroke = parent.stroke;
  out.strokeWidth = parent.strokeWidth;
  out.strokeDasharray = parent.strokeDasharray;
  out.strokeDashoffset = parent.strokeDashoffset;
  out.strokeLinecap = parent.strokeLinecap;
  out.strokeLinejoin = parent.strokeLinejoin;
  out.strokeMiterlimit = parent.strokeMiterlimit;
  out.strokeOpacity = parent.strokeOpacity;
  out.fillOpacity = parent.fillOpacity;
  out.fillRule = parent.fillRule;
  out.borderCollapse = parent.borderCollapse;
  out.borderSpacing = parent.borderSpacing;
  out.borderSpacingY = parent.borderSpacingY;
  out.captionSide = parent.captionSide;
  out.emptyCells = parent.emptyCells;
  out.tableTextAlignSet = parent.tableTextAlignSet;
  out.quotes = quotesInherited(parent.quotes);
  out.mathDepth = parent.mathDepth;
  out.custom = parent.custom;
  out.effectiveZoom = parent.effectiveZoom;
  out.borderTopColor = 'currentColor';
  out.borderRightColor = 'currentColor';
  out.borderBottomColor = 'currentColor';
  out.borderLeftColor = 'currentColor';
  out.textUnderlineOffset = parent.textUnderlineOffset;
  out.textUnderlineOffsetPct = parent.textUnderlineOffsetPct;
  // propagated, not inherited: `decorate` drops them where CSS stops them
  out.underline = parent.underline;
  out.underlineStyle = parent.underlineStyle;
  out.underlineThickness = parent.underlineThickness;
  out.underlineOffset = parent.underlineOffset;
  out.lineThrough = parent.lineThrough;
  out.lineThroughStyle = parent.lineThroughStyle;
  out.lineThroughThickness = parent.lineThroughThickness;
  out.overline = parent.overline;
  out.overlineStyle = parent.overlineStyle;
  out.overlineThickness = parent.overlineThickness;
  return out;
}

/** The box's own lengths an `inherit` takes from the parent, which
 *  `zoomedBy` scales. */
const BOX_LENGTHS = [
  'width',
  'height',
  'minWidth',
  'minHeight',
  'maxWidth',
  'maxHeight',
  'marginTop',
  'marginRight',
  'marginBottom',
  'marginLeft',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'top',
  'right',
  'bottom',
  'left',
] as const satisfies readonly (keyof ComputedStyle)[];
const BOX_WIDTHS = [
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'outlineWidth',
  'outlineOffset',
] as const satisfies readonly (keyof ComputedStyle)[];

/** The lengths of the rest that a style holds one to a field, a keyword or
 *  a null where it has none (`zoomInherited`). */
const INHERIT_LENGTHS = [
  'baselineShift',
  'columnGap',
  'rowGap',
  'columnWidth',
  'columnHeight',
  'containIntrinsicWidth',
  'containIntrinsicHeight',
  'fitTolerance',
  'flexBasis',
  'objectPositionX',
  'objectPositionY',
  'overflowClipMargin',
  'backgroundPositionX',
  'backgroundPositionY',
] as const satisfies readonly (keyof ComputedStyle)[];

const SCROLL_PADDINGS = [
  'scrollPaddingTop',
  'scrollPaddingRight',
  'scrollPaddingBottom',
  'scrollPaddingLeft',
] as const satisfies readonly (keyof ComputedStyle)[];
const SCROLL_MARGINS = [
  'scrollMarginTop',
  'scrollMarginRight',
  'scrollMarginBottom',
  'scrollMarginLeft',
] as const satisfies readonly (keyof ComputedStyle)[];

/** A shape scaled by `r` (`zoomedBy`): its lengths, its points and its
 *  radii, a path's polygons; a `shape()` and a `url()` as they are. */
function zoomClip(c: ClipPath, r: number): ClipPath {
  const all = <T extends Len | string>(list: readonly T[]): T[] =>
    list.map((v) => zoomLen(v as Len, r) as T);
  const four = <T extends Len>(list: readonly T[] | null) =>
    list && (all(list) as unknown as readonly [T, T, T, T]);
  let basic = c.basic ?? null;
  if (basic) {
    switch (basic.kind) {
      case 'circle':
        basic = {
          ...basic,
          r: zoomLen(basic.r as Len, r) as typeof basic.r,
          at: all(basic.at) as [Len, Len],
        };
        break;
      case 'ellipse':
        basic = {
          ...basic,
          rx: zoomLen(basic.rx as Len, r) as typeof basic.rx,
          ry: zoomLen(basic.ry as Len, r) as typeof basic.ry,
          at: all(basic.at) as [Len, Len],
        };
        break;
      case 'polygon':
        basic = {
          ...basic,
          points: all(basic.points),
          ...(basic.round ? { round: basic.round * r } : null),
        };
        break;
      case 'path':
        basic = {
          ...basic,
          polys: basic.polys.map((poly) => poly.map((v) => v * r)),
        };
        break;
      case 'shape':
        break;
      default:
        basic = {
          ...basic,
          lengths: four(basic.lengths)!,
          radii: four(basic.radii),
          radiiY: four(basic.radiiY),
        };
    }
  }
  return {
    ...c,
    lengths: four(c.lengths)!,
    points: c.points && all(c.points),
    ...(c.round ? { round: c.round * r } : null),
    radii: four(c.radii),
    radiiY: four(c.radiiY),
    ...(c.basic !== undefined ? { basic } : null),
  };
}

/** A length scaled by `r`, its percentage left as it is. */
/** A function of a `transform` list at another zoom: its lengths, a
 *  matrix's translation and a perspective's distance by `r`, as `matrix()`
 *  takes its translation in CSS pixels (`parseTransformFunction`). */
function zoomFn(f: TransformFunction, r: number): TransformFunction {
  const fn =
    'fn' in f && f.fn?.kind === 'perspective' && f.fn.depth !== null
      ? { ...f.fn, depth: f.fn.depth * r }
      : 'fn' in f
        ? f.fn
        : undefined;
  if ('by' in f) {
    const by: [Len, Len] = [zoomLen(f.by[0], r), zoomLen(f.by[1], r)];
    return f.z === undefined ? { ...f, by } : { ...f, by, z: f.z * r };
  }
  if ('matrix' in f) {
    const [a, b, c, d, e, g] = f.matrix;
    const matrix = [a, b, c, d, e * r, g * r] as const;
    return fn ? { matrix, fn } : { matrix };
  }
  const solid = f.solid.map((x, i) =>
    i === 12 || i === 13 || i === 14
      ? x * r
      : i === 3 || i === 7 || i === 11
        ? x / r
        : x,
  ) as unknown as typeof f.solid;
  return fn ? { solid, fn } : { solid };
}

function zoomLen<T extends Len | 'none'>(v: T, r: number): T {
  if (typeof v === 'number') return (v * r) as T;
  if (typeof v !== 'object' || v.px === undefined) return v;
  return { ...v, px: v.px * r } as T;
}

const hasPixels = (v: Len): boolean =>
  typeof v === 'number' ? v !== 0 : typeof v === 'object' && !!v.px;

/** The initial values that are lengths other than nothing: `medium`
 *  widths, which a style's lengths hold at its effective zoom. */
const ZOOMED_INITIALS = [...BOX_WIDTHS.filter((k) => k !== 'outlineOffset')];

const INITIALS_AT = new WeakMap<ComputedStyle, Map<number, ComputedStyle>>();

/** `initial` at an effective zoom of `zoom` (CSS Viewport 1, 5): its
 *  lengths scaled by it, the rest as they are. Kept by the zoom. */
export function initialAtZoom(
  initial: ComputedStyle,
  zoom: number,
): ComputedStyle {
  let byZoom = INITIALS_AT.get(initial);
  if (!byZoom) INITIALS_AT.set(initial, (byZoom = new Map()));
  let out = byZoom.get(zoom);
  if (!out) {
    out = copyStyle(initial);
    for (const key of ZOOMED_INITIALS) out[key] = initial[key] * zoom;
    out.columnRule = {
      ...initial.columnRule,
      width: initial.columnRule.width * zoom,
    };
    out.rowRule = { ...initial.rowRule, width: initial.rowRule.width * zoom };
    // a system font's size is in CSS pixels, at any zoom
    const palette = PALETTE_FONT.get(initial);
    if (palette) PALETTE_FONT.set(out, palette);
    if (byZoom.size >= 64) byZoom.clear();
    byZoom.set(zoom, out);
  }
  return out;
}

/** A style just made from `inherit` at an effective zoom other than 1 takes
 *  the zoomed initial lengths `initialAtZoom` made, which `inherit` took
 *  unzoomed from the initial style: every one of them is not inherited. */
export function takeZoomedInitials(
  style: ComputedStyle,
  initial: ComputedStyle,
): void {
  for (const key of ZOOMED_INITIALS) style[key] = initial[key];
  style.columnRule = initial.columnRule;
  style.rowRule = initial.rowRule;
}

/**
 * `style` as a child whose own `zoom` is `r` sees it (CSS Viewport 1, 5):
 * every length the child can take from it scaled by `r`, since a style's
 * lengths are at its own effective zoom. What the child inherits, what an
 * `inherit` names and what an `em` in its `font-size` or a `larger` reads
 * are the parent's lengths at the child's zoom: a `50px` parent's child at
 * `zoom: 2` with `width: inherit` is 100px across.
 */
export function zoomedBy(style: ComputedStyle, r: number): ComputedStyle {
  const out = copyStyle(style);
  const at = (v: number | null): number | null => (v === null ? v : v * r);
  out.fontSize *= r;
  out.textSize *= r;
  if (style.lineHeightIsLength && typeof style.lineHeight === 'number') {
    out.lineHeight = style.lineHeight * r;
  }
  out.textIndent = zoomLen(style.textIndent, r);
  out.textStrokeWidth *= r;
  out.letterSpacing *= r;
  out.wordSpacing *= r;
  out.letterSpacingFixed *= r;
  out.wordSpacingFixed *= r;
  if (style.textShadow) {
    out.textShadow = style.textShadow.map((s) => ({
      ...s,
      x: s.x * r,
      y: s.y * r,
      blur: s.blur * r,
      spread: s.spread * r,
    }));
  }
  if (style.tabSizeIsLength) out.tabSize *= r;
  out.borderSpacing *= r;
  out.borderSpacingY *= r;
  out.textUnderlineOffset = at(style.textUnderlineOffset);
  out.underlineThickness = at(style.underlineThickness);
  out.underlineOffset = at(style.underlineOffset);
  out.lineThroughThickness = at(style.lineThroughThickness);
  out.overlineThickness = at(style.overlineThickness);
  const inset = style.textDecorationInset;
  if (isAutoInset(inset)) out.textDecorationInset = { auto: inset.auto * r };
  else if (inset !== NO_DECORATION_INSET) {
    out.textDecorationInset = [zoomLen(inset[0], r), zoomLen(inset[1], r)];
  }
  const fields = out as unknown as Record<string, unknown>;
  for (const key of BOX_LENGTHS) fields[key] = zoomLen(style[key], r);
  for (const key of BOX_WIDTHS) fields[key] = style[key] * r;
  // and what only an `inherit` takes: the corners, the scroll margins and
  // paddings, a shape's margin
  out.borderRadius = style.borderRadius.map((v) => zoomLen(v, r)) as [
    Len,
    Len,
    Len,
    Len,
  ];
  if (style.borderRadiusY) {
    out.borderRadiusY = style.borderRadiusY.map((v) => zoomLen(v, r)) as [
      Len,
      Len,
      Len,
      Len,
    ];
  }
  for (const key of SCROLL_PADDINGS) fields[key] = zoomLen(style[key], r);
  for (const key of SCROLL_MARGINS) fields[key] = style[key] * r;
  out.shapeMargin = zoomLen(style.shapeMargin, r);
  if (style.textDecorationThickness !== null) {
    out.textDecorationThickness = style.textDecorationThickness * r;
  }
  if (!style.columnRule.widths) {
    out.columnRule = { ...style.columnRule, width: style.columnRule.width * r };
  }
  if (!style.rowRule.widths) {
    out.rowRule = { ...style.rowRule, width: style.rowRule.width * r };
  }
  for (const key of ['borderImage', 'maskBorder'] as const) {
    const image = style[key];
    out[key] = {
      ...image,
      width: image.width.map((v) =>
        zoomLen(v as Len, r),
      ) as unknown as typeof image.width,
      outset: image.outset.map((v) =>
        zoomLen(v as Len, r),
      ) as unknown as typeof image.outset,
    };
  }
  if (style.shapeOutside && typeof style.shapeOutside === 'object') {
    out.shapeOutside = zoomClip(style.shapeOutside, r);
  }
  // and the transforms, whose lengths a child takes by an `inherit` as
  // well, a matrix's translation among them
  if (style.transform) out.transform = style.transform.map((f) => zoomFn(f, r));
  if (style.translate) {
    const [x, y, z] = style.translate;
    out.translate = [zoomLen(x, r), zoomLen(y, r), z * r];
  }
  out.transformOrigin = [
    zoomLen(style.transformOrigin[0], r),
    zoomLen(style.transformOrigin[1], r),
  ];
  out.transformOriginZ = style.transformOriginZ * r;
  if (style.perspective !== null) out.perspective = style.perspective * r;
  out.perspectiveOrigin = [
    zoomLen(style.perspectiveOrigin[0], r),
    zoomLen(style.perspectiveOrigin[1], r),
  ];
  // and an animation's range offsets (WPT's zoom/animation-range)
  const edge = (e: RangeEdge): RangeEdge =>
    e.offset === 0 ? e : { ...e, offset: zoomLen(e.offset, r) };
  out.animationRangeStart = style.animationRangeStart.map(edge);
  out.animationRangeEnd = style.animationRangeEnd.map(edge);
  zoomInherited(out, style, r);
  out.effectiveZoom = style.effectiveZoom * r;
  return out;
}

/** The lengths of `style` that a child takes by an `inherit` alone, and that
 *  are in no box's edges or size, scaled into `out` (`zoomedBy`; WPT's
 *  zoom/explicit-inherit). */
function zoomInherited(
  out: ComputedStyle,
  style: ComputedStyle,
  r: number,
): void {
  const fields = out as unknown as Record<string, unknown>;
  for (const key of INHERIT_LENGTHS) {
    const v = style[key];
    if (v !== null) fields[key] = zoomLen(v as Len, r);
  }
  if (style.boxShadow) {
    out.boxShadow = style.boxShadow.map((s) => ({
      ...s,
      x: s.x * r,
      y: s.y * r,
      blur: s.blur * r,
      spread: s.spread * r,
    }));
  }
  if (style.clip) {
    const at = (v: number | null): number | null => (v === null ? v : v * r);
    const { top, right, bottom, left } = style.clip;
    out.clip = {
      top: at(top),
      right: at(right),
      bottom: at(bottom),
      left: at(left),
    };
  }
  if (style.clipPath) out.clipPath = zoomClip(style.clipPath, r);
  if (style.objectViewBox) {
    const [a, b, c, d] = style.objectViewBox.lengths;
    out.objectViewBox = {
      ...style.objectViewBox,
      lengths: [zoomLen(a, r), zoomLen(b, r), zoomLen(c, r), zoomLen(d, r)],
    };
  }
  if (style.gridColumns) out.gridColumns = zoomTemplate(style.gridColumns, r);
  if (style.gridRows) out.gridRows = zoomTemplate(style.gridRows, r);
  out.gridAutoRows = zoomTrack(style.gridAutoRows, r);
  out.gridAutoColumns = zoomTrack(style.gridAutoColumns, r);
  const written = (list: WrittenTrack[] | null): WrittenTrack[] | null =>
    list && list.map((t) => ({ ...t, track: zoomTrack(t.track, r) }));
  out.gridAutoRowsWritten = written(style.gridAutoRowsWritten);
  out.gridAutoColumnsWritten = written(style.gridAutoColumnsWritten);
  if (style.viewTimelineInset.length) {
    out.viewTimelineInset = style.viewTimelineInset.map(
      ([a, b]) => [zoomLen(a, r), zoomLen(b, r)] as const,
    );
  }
  if (style.timelineTriggers !== NO_TIMELINE_TRIGGERS) {
    const edge = <T extends RangeEdge | null>(e: T): T =>
      // one with no pixels in it is itself, by which an end left at its
      // initial value is told (`RANGE_END`)
      e && hasPixels(e.offset) ? { ...e, offset: zoomLen(e.offset, r) } : e;
    const t = style.timelineTriggers;
    out.timelineTriggers = {
      ...t,
      activation: t.activation.map(([a, b]) => [edge(a), edge(b)] as const),
      active: t.active.map(([a, b]) => [edge(a), edge(b)] as const),
    };
  }
  // the first layer's beside the list of every layer's
  const at = ([x, y]: [Len, Len]): [Len, Len] => [zoomLen(x, r), zoomLen(y, r)];
  const size = <T>(v: T): T =>
    Array.isArray(v) ? (v.map((l) => zoomLen(l as Len, r)) as T) : v;
  out.backgroundPositions = style.backgroundPositions.map(at);
  out.backgroundSizes = style.backgroundSizes.map(size);
  out.backgroundSize = size(style.backgroundSize);
  if (style.mask !== NO_MASK) {
    const { positions, sizes } = style.mask;
    out.mask = {
      ...style.mask,
      positions: positions.map(([x, y]) => at([x, y])),
      sizes: sizes.map(size),
    };
  }
  if (style.filter) out.filter = zoomFilter(style.filter, r);
  if (style.backdropFilter) {
    out.backdropFilter = zoomFilter(style.backdropFilter, r);
  }
}

/** A track list scaled, its parts as written with it. */
function zoomTemplate(t: GridTemplate, r: number): GridTemplate {
  const part = (p: WrittenPart): WrittenPart =>
    'names' in p
      ? p
      : 'track' in p
        ? { ...p, track: zoomTrack(p.track, r) }
        : { ...p, parts: p.parts.map(part) };
  return {
    ...t,
    tracks: t.tracks.map((track) => zoomTrack(track, r)),
    repeat: t.repeat && {
      ...t.repeat,
      tracks: t.repeat.tracks.map((track) => zoomTrack(track, r)),
    },
    ...(t.written ? { written: t.written.map(part) } : null),
  };
}

/** A filter list's blurs and shadows scaled; a `url()`'s `<filter>` is in
 *  the user units of the zoom it is at. */
function zoomFilter(list: readonly FilterFunction[], r: number) {
  return list.map((f): FilterFunction => {
    if (f.fn === 'blur') return { ...f, radius: f.radius * r };
    if (f.fn === 'url') return { ...f, scale: f.scale * r };
    if (f.fn !== 'drop-shadow') return f;
    return { ...f, x: f.x * r, y: f.y * r, blur: f.blur * r };
  });
}

/** A grid track's sizes scaled. */
function zoomTrack(t: GridTrack, r: number): GridTrack {
  const { min, max } = t;
  return {
    min: zoomLen(min as Len, r) as GridTrack['min'],
    max:
      typeof max !== 'object' || !('fit' in max || 'fr' in max)
        ? (zoomLen(max as Len, r) as GridTrack['max'])
        : 'fit' in max
          ? { fit: zoomLen(max.fit, r) }
          : max,
  };
}

/**
 * The properties that apply to `::first-line` and inherit (CSS Pseudo 4,
 * 2.1.1): its fonts, colour, spacing, transform and decorations. Only
 * these are inherited through it by what is on the line; the rest are the
 * parent's own (2.1.2).
 */
export const FIRST_LINE_INHERITED = [
  'color',
  'colorSource',
  'textFillColor',
  'textStrokeWidth',
  'textStrokeColor',
  'textStrokeFirst',
  'fontFamily',
  'familyWritten',
  'fontFamilyText',
  'fontSize',
  'fontSizeAdjust',
  'textSize',
  'fontSizeBasis',
  'genericMonospace',
  'fontWeight',
  'fontStyle',
  'fontStyleAngle',
  'fontStretch',
  'lineHeight',
  'lineHeightIsLength',
  'textTransform',
  'textUnderlineOffset',
  'letterSpacing',
  'wordSpacing',
  'letterSpacingPct',
  'letterSpacingFixed',
  'wordSpacingPct',
  'wordSpacingFixed',
  'textShadow',
  'fontVariantNumeric',
  'fontVariantCaps',
  'fontVariantLigatures',
  'fontVariantPosition',
  'fontKerning',
  'fontFeatureSettings',
  'fontVariantEastAsian',
  'fontVariantAlternates',
  'fontAlternateFeatures',
  'fontPalette',
  'underline',
  'underlineStyle',
  'underlineThickness',
  'underlineOffset',
  'lineThrough',
  'lineThroughStyle',
  'lineThroughThickness',
  'overline',
  'overlineStyle',
  'overlineThickness',
] as const satisfies readonly (keyof ComputedStyle)[];

/**
 * What a box on its block's first line inherits from: its parent's style,
 * with the properties `::first-line` takes from the parent's style on that
 * line (CSS Pseudo 4, 2.1.2) — the pseudo-element's own, for the block's
 * children.
 */
export function firstLineParent(
  parent: ComputedStyle,
  onLine: ComputedStyle,
): ComputedStyle {
  const out = copyStyle(parent);
  const to = out as unknown as Record<string, unknown>;
  const from = onLine as unknown as Record<string, unknown>;
  for (const name of FIRST_LINE_INHERITED) to[name] = from[name];
  return out;
}

// --- applying a declaration -------------------------------------------------

/** Longhands that take a colour and nothing else, by property name. */
/** The properties a colour is written in, alone or in a shorthand, a
 *  shadow, a gradient or an image's mask. */
const TAKES_COLOR =
  /^(?:color|background|border|outline|box-shadow|text-shadow|text-decoration|text-emphasis|column-rule|row-rule|rule|fill|stroke|stop-color|flood-color|lighting-color|caret-color|accent-color|scrollbar-color|filter|mask|list-style|-webkit-text-(?:fill|stroke))/;

const COLOR_PROPS: Record<string, keyof ComputedStyle> = {
  color: 'color',
  'background-color': 'backgroundColor',
  'border-top-color': 'borderTopColor',
  'border-right-color': 'borderRightColor',
  'border-bottom-color': 'borderBottomColor',
  'border-left-color': 'borderLeftColor',
  'text-decoration-color': 'textDecorationColor',
  '-webkit-text-fill-color': 'textFillColor',
  '-webkit-text-stroke-color': 'textStrokeColor',
};

/** The source fields `COLOR_SOURCES` names: what draws nothing, and changes
 *  in place with the colour beside it. */
export const COLOR_SOURCE_FIELDS = [
  'colorSource',
  'backgroundColorSource',
  'borderTopColorSource',
  'borderRightColorSource',
  'borderBottomColorSource',
  'borderLeftColorSource',
  'outlineColorSource',
] as const satisfies readonly (keyof ComputedStyle)[];

const SIDE_PROPS: Record<
  string,
  [
    keyof ComputedStyle,
    keyof ComputedStyle,
    keyof ComputedStyle,
    keyof ComputedStyle,
  ]
> = {
  margin: ['marginTop', 'marginRight', 'marginBottom', 'marginLeft'],
  padding: ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'],
  inset: ['top', 'right', 'bottom', 'left'],
};

/** An `outline-style`: a border style but `hidden`, or `auto`. */
function outlineStyleOf(v: string): ComputedStyle['outlineStyle'] | null {
  if (v === 'auto') return 'auto';
  return BORDER_STYLES.has(v) && v !== 'hidden' ? (v as BorderStyle) : null;
}

const BORDER_STYLES = new Set<string>([
  'none',
  'hidden',
  'solid',
  'dashed',
  'dotted',
  'double',
  'groove',
  'ridge',
  'inset',
  'outset',
]);

/** The largest font size, in CSS pixels (`font-size`). */
const MAX_FONT_SIZE = 10000;

/** The most columns a `column-count` computes to, as in Blink, which keeps
 *  it in sixteen bits: a page that asks for a billion has no page for them. */
const MOST_COLUMN_COUNT = 65535;

const BORDER_WIDTH_KEYWORDS: Record<string, number> = {
  thin: 1,
  medium: 3,
  thick: 5,
};

/** A math function's number, a length in it the element's. */
function mathNumberIn(value: string, ctx: UnitContext): number | null {
  return parseMathNumberWith(value, (token) => {
    const len = parseLength(token, ctx);
    return typeof len === 'number' ? len : null;
  });
}

/** The angle of `oblique <angle>` (CSS Fonts 4, 2.4), in degrees: one from
 *  -90deg to 90deg, or a calculation held to them, a length in it the
 *  element's. Null for anything else. */
function obliqueAngle(value: string, ctx: UnitContext): number | null {
  const words = splitValue(value);
  if (words.length !== 2 || words[0] !== 'oblique') return null;
  const word = words[1];
  if (!isMathFunction(word)) {
    const deg = parseAngle(word, false);
    return deg !== null && deg >= -90 && deg <= 90 ? deg : null;
  }
  const deg = parseMathAngleWith(word, (token) => {
    const len = parseLength(token, ctx);
    return typeof len === 'number' ? len : null;
  });
  return deg === null ? null : Math.max(-90, Math.min(90, deg));
}

/** The words `font-synthesis` takes. */
const SYNTHESIS_KINDS = /^(?:weight|style|oblique-only|small-caps|position)$/;

/** What `appearance` takes (CSS UI 4, 7.2): `none`, `auto`, and the
 *  compatibility keywords, `<compat-special>` and `<compat-auto>`, each of
 *  which a page reads back as it wrote it. Every other control part's name
 *  Chromium, Gecko and WebKit once took (`push-button`, `sliderthumb-
 *  horizontal`) is no value, which drops its declaration (WPT's
 *  appearance-cssom-001). */
export const APPEARANCE_KEYWORDS: ReadonlySet<string> = new Set([
  'none',
  'auto',
  'textfield',
  'menulist-button',
  'searchfield',
  'textarea',
  'checkbox',
  'radio',
  'menulist',
  'listbox',
  'meter',
  'progress-bar',
  'button',
  // a customizable select's (CSS UI 4): its own look, the base one, where
  // the element is a select (`Cascade._baseSelect`), and `auto` elsewhere
  'base-select',
  // and every control's base look (CSS Forms 1, `Cascade._baseLook`)
  'base',
]);

/** The standard name of a property a `-webkit-` alias names, which a
 *  `random()`'s key is of (`random.ts`): `-webkit-animation-delay` is
 *  `animation-delay`. Any other name as it is. */
export function standardName(name: string): string {
  return Object.hasOwn(PREFIXED_ALIASES, name) ? PREFIXED_ALIASES[name] : name;
}

/** `-webkit-` names that are the multicol properties' own, the
 *  animation's and `user-select`'s. */
const PREFIXED_ALIASES: Record<string, string> = {
  // `color-adjust` is a legacy shorthand of `print-color-adjust` alone,
  // which an alias says the same as
  '-webkit-print-color-adjust': 'print-color-adjust',
  'color-adjust': 'print-color-adjust',
  '-webkit-columns': 'columns',
  '-webkit-column-count': 'column-count',
  '-webkit-column-width': 'column-width',
  '-webkit-column-gap': 'column-gap',
  '-webkit-column-break-inside': 'break-inside',
  '-webkit-animation': 'animation',
  '-webkit-animation-name': 'animation-name',
  '-webkit-animation-duration': 'animation-duration',
  '-webkit-animation-timing-function': 'animation-timing-function',
  '-webkit-animation-delay': 'animation-delay',
  '-webkit-animation-iteration-count': 'animation-iteration-count',
  '-webkit-animation-direction': 'animation-direction',
  '-webkit-animation-fill-mode': 'animation-fill-mode',
  '-webkit-animation-play-state': 'animation-play-state',
  '-webkit-transition': 'transition',
  '-webkit-transition-property': 'transition-property',
  '-webkit-transition-duration': 'transition-duration',
  '-webkit-transition-timing-function': 'transition-timing-function',
  '-webkit-transition-delay': 'transition-delay',
  // Safari's only name for it until 2024, and so what every page that
  // sets it writes beside the standard one, or alone
  '-webkit-user-select': 'user-select',
  '-webkit-filter': 'filter',
  // Safari's name for it until 18, which pages still write beside the
  // standard one
  '-webkit-backdrop-filter': 'backdrop-filter',
  // the vertical text of an EPUB, and of pages written for IE and for
  // WebKit before the standard names
  '-webkit-writing-mode': 'writing-mode',
  '-ms-writing-mode': 'writing-mode',
  '-epub-writing-mode': 'writing-mode',
  '-webkit-text-orientation': 'text-orientation',
  // emphasis marks and ruby under the names WebKit had them by
  '-webkit-text-emphasis': 'text-emphasis',
  '-webkit-text-emphasis-style': 'text-emphasis-style',
  '-webkit-text-emphasis-color': 'text-emphasis-color',
  '-webkit-text-emphasis-position': 'text-emphasis-position',
  '-epub-text-orientation': 'text-orientation',
  // CSS Fonts 4's name for it, of which `font-stretch` is the legacy one
  'font-width': 'font-stretch',
};

/** Every name the cascade takes a declaration under, which is what a page
 *  finds `in` a style: anything with a `case` is in one of these. */
export function declaredProperties(): string[] {
  return [
    ...Object.keys(PASSIVE),
    ...Object.keys(PREFIXED_ALIASES),
    ...Object.keys(LOGICAL),
    ...Object.keys(INHERIT_TARGETS),
  ];
}

/**
 * Apply one declaration to a style, in place.
 *
 * Unknown properties and unparseable values are dropped silently, which is
 * CSS's own error handling and not laziness: a document written for a real
 * browser is full of properties this renderer has never heard of, and the
 * correct response to every one of them is to render the rest.
 */
export function applyDeclaration(
  style: ComputedStyle,
  parent: ComputedStyle,
  prop: string,
  rawValue: string,
  ctx: UnitContext,
): void {
  const written = prop.toLowerCase();
  // the multicol and animation properties under the names WebKit had them
  // by, which Blink still reads, each an alias of the property (`-webkit-
  // column-count` in its `css_properties.json5`): a page written for it
  // alone names no other
  const name = PREFIXED_ALIASES[written] ?? written;
  let value = trimValue(rawValue);
  if (!value) return;
  // a longhand a system font set, as a block keeps it (`fontLonghands`)
  if (value.charCodeAt(0) === 45) {
    const keyword = systemFontOf(value);
    if (keyword !== null) value = systemLonghand(name, keyword, ctx);
  }
  // a side's corners, or a corner's radius and its shape, as their longhands
  if (name.startsWith('corner') || name.endsWith('-radius')) {
    const sides = cornerSideLonghands(
      name,
      value.replace(/\s*!\s*important$/i, ''),
    );
    if (sides) {
      for (const [n, v] of sides) applyDeclaration(style, parent, n, v, ctx);
      return;
    }
  }
  // a logical property is the physical one it stands for, the CSS-wide
  // keywords and a stray `!important` included, so it is read first
  const logical = LOGICAL[name];
  if (logical) {
    applyLogical(
      style,
      parent,
      logical,
      value.replace(/\s*!\s*important$/i, ''),
      ctx,
    );
    return;
  }

  // what an `inherit` before it took of an anchor function, it sets anew
  if (style.anchorInherited) forgetAnchorInherited(style, name);
  // CSS-wide keywords, before anything else parses the value.
  const lower = value.toLowerCase();
  if (name === 'all') {
    applyAll(style, parent, lower.replace(/\s*!\s*important$/, ''), ctx);
    return;
  }
  // `text-emphasis` (CSS Text Decoration 3, 3.3): its style and its colour,
  // in either order, each set back where it is not said
  if (name === 'text-emphasis') {
    const bare = value.replace(/\s*!\s*important$/i, '');
    const keyword = bare.toLowerCase();
    if (
      /^(?:inherit|initial|unset|revert|revert-layer|revert-rule)$/.test(
        keyword,
      )
    ) {
      applyDeclaration(style, parent, 'text-emphasis-style', bare, ctx);
      applyDeclaration(style, parent, 'text-emphasis-color', bare, ctx);
      return;
    }
    const marks: string[] = [];
    const colors: string[] = [];
    for (const word of splitValue(bare)) {
      if (EMPHASIS_WORD.test(word) || /^["']/.test(word)) marks.push(word);
      else colors.push(word);
    }
    if (colors.length > 1 || (!marks.length && !colors.length)) return;
    const mark = PASSIVE['text-emphasis-style'].take(marks.join(' ') || 'none');
    const color = PASSIVE['text-emphasis-color'].take(
      colors[0] ?? 'currentcolor',
    );
    if (mark === null || color === null) return;
    applyDeclaration(style, parent, 'text-emphasis-style', mark, ctx);
    applyDeclaration(style, parent, 'text-emphasis-color', color, ctx);
    return;
  }
  // `overscroll-behavior` (CSS Overscroll Behavior 1, 3): one keyword for
  // both axes or one each, across then down, or none of it where a part
  // is no value of an axis's
  if (name === 'overscroll-behavior') {
    const bare = value.replace(/\s*!\s*important$/i, '').trim();
    const parts =
      /^(?:inherit|initial|unset|revert|revert-layer|revert-rule)$/i.test(bare)
        ? [bare]
        : splitValue(bare);
    if (parts.length < 1 || parts.length > 2) return;
    const axis = PASSIVE['overscroll-behavior-x'];
    if (parts.length === 2 && parts.some((p) => axis.take(p) === null)) return;
    applyDeclaration(style, parent, 'overscroll-behavior-x', parts[0], ctx);
    applyDeclaration(
      style,
      parent,
      'overscroll-behavior-y',
      parts[1] ?? parts[0],
      ctx,
    );
    return;
  }
  // CSS 2.1's page breaks (CSS Fragmentation 3, 3.4): each its longhand
  if (name.startsWith('page-break-') && PAGE_BREAKS[name]) {
    const bare = value.replace(/\s*!\s*important$/i, '').trim();
    const longhand =
      /^(?:inherit|initial|unset|revert|revert-layer|revert-rule)$/i.test(bare)
        ? [PAGE_BREAKS[name].of, bare]
        : pageBreakLonghand(name, bare);
    if (longhand) {
      applyDeclaration(style, parent, longhand[0], longhand[1], ctx);
    }
    return;
  }
  // `interest-delay`: its two longhands, the end the start where it says one
  if (name === 'interest-delay') {
    const bare = value.replace(/\s*!\s*important$/i, '').trim();
    const longhands =
      /^(?:inherit|initial|unset|revert|revert-layer|revert-rule)$/i.test(bare)
        ? (['interest-delay-start', 'interest-delay-end'] as const).map(
            (part): [string, string] => [part, bare],
          )
        : interestDelayLonghands(bare);
    if (!longhands) return;
    for (const [part, v] of longhands) {
      applyDeclaration(style, parent, part, v, ctx);
    }
    return;
  }
  // `offset` (CSS Motion Path 1, 4): its five longhands, each set back
  // where it is not said
  if (name === 'offset') {
    const bare = value.replace(/\s*!\s*important$/i, '').trim();
    const longhands =
      /^(?:inherit|initial|unset|revert|revert-layer|revert-rule)$/i.test(bare)
        ? OFFSET_LONGHANDS.map((part): [string, string] => [part, bare])
        : offsetLonghands(bare);
    if (!longhands) return;
    for (const [part, v] of longhands) {
      applyDeclaration(style, parent, part, v, ctx);
    }
    return;
  }
  // `font-synthesis` (CSS Fonts 4, 7.6): `none`, or the kinds that may be
  // made up, each longhand `auto` where it is named and `none` where not
  if (name === 'font-synthesis') {
    const bare = value.replace(/\s*!\s*important$/i, '').trim();
    const keyword = bare.toLowerCase();
    const wide =
      /^(?:inherit|initial|unset|revert|revert-layer|revert-rule)$/.test(
        keyword,
      );
    const words = keyword === 'none' || wide ? [] : splitValue(keyword);
    const kinds = new Set(words);
    if (
      !wide &&
      keyword !== 'none' &&
      (kinds.size !== words.length ||
        !words.every((w) => SYNTHESIS_KINDS.test(w)) ||
        (kinds.has('style') && kinds.has('oblique-only')))
    ) {
      return;
    }
    const of = (kind: string) =>
      wide ? bare : kinds.has(kind) ? 'auto' : 'none';
    applyDeclaration(style, parent, 'font-synthesis-weight', of('weight'), ctx);
    applyDeclaration(
      style,
      parent,
      'font-synthesis-style',
      wide ? bare : kinds.has('oblique-only') ? 'oblique-only' : of('style'),
      ctx,
    );
    applyDeclaration(
      style,
      parent,
      'font-synthesis-small-caps',
      of('small-caps'),
      ctx,
    );
    applyDeclaration(
      style,
      parent,
      'font-synthesis-position',
      of('position'),
      ctx,
    );
    return;
  }
  if (lower === 'inherit') {
    inheritOne(style, parent, name);
    return;
  }
  // an author's `revert` is the property as the user agent's rules alone
  // have it, which an author origin it is in rolls back to
  if (lower === 'revert' && ctx.reverted) {
    const back = ctx.reverted();
    if (back) {
      inheritOne(style, back, name);
      return;
    }
  }
  // and its `revert-layer` as the layers under its own have it
  if (lower === 'revert-layer' && ctx.revertedLayer) {
    const back = ctx.revertedLayer();
    if (back) {
      inheritOne(style, back, name);
      return;
    }
  }
  // and its `revert-rule` as the rules before its own in cascade order
  // have it
  if (lower === 'revert-rule' && ctx.revertedRule) {
    const back = ctx.revertedRule();
    if (back) {
      inheritOne(style, back, name);
      return;
    }
  }
  if (
    lower === 'initial' ||
    lower === 'unset' ||
    lower === 'revert' ||
    lower === 'revert-layer' ||
    lower === 'revert-rule'
  ) {
    // `unset` is `inherit` for an inherited property and `initial` otherwise.
    // `initial` is the value the property starts at, which an inherited one
    // does not keep: left as it was, `line-height: initial` in a box inside
    // a 200px line height was that line height still, and one after an
    // earlier declaration of the property was that declaration. `revert`
    // would be the UA sheet's value, and leaving the one the cascade has
    // reached is the closest this gets without a third cascade level.
    // A property the UA sheet never sets reverts to what no sheet set,
    // which is `unset`.
    const unset =
      lower === 'unset' ||
      (lower !== 'initial' && ctx.uaSets !== undefined && !ctx.uaSets(name));
    // `color`'s initial value is `CanvasText`, which the element's own
    // scheme picks (CSS Color Adjust 1, 2.1): the initial style holds the
    // page's, so an element whose scheme is the other one takes the
    // system colour instead
    if (
      name === 'color' &&
      lower === 'initial' &&
      ctx.initial &&
      style.colorScheme !== ctx.initial.colorScheme
    ) {
      applyDeclaration(style, parent, name, 'CanvasText', ctx);
      return;
    }
    if (unset && isInherited(name)) inheritOne(style, parent, name);
    else if ((lower === 'initial' || unset) && ctx.initial) {
      inheritOne(style, ctx.initial, name);
    }
    return;
  }
  // `!important` is stripped by the parser; a stray one here is an author
  // writing it in an inline style, where it still wins by being last.
  if (/!\s*important$/i.test(value)) {
    value = value.replace(/!\s*important$/i, '').trim();
  }
  // what is held and read back and nothing here draws yet
  // (`passive-properties.ts`)
  const passive = PASSIVE[name];
  if (passive) {
    // a system colour, or a `light-dark()`, is the element's scheme's
    if (name === 'accent-color') {
      if (SYSTEM_COLOR.test(value)) {
        value = systemColors(value, ctx.systemColors);
      }
      if (LIGHT_DARK.test(value)) {
        value = lightDark(value, style.colorScheme) ?? value;
      }
    }
    const taken = passive.take(value);
    if (taken === null) return;
    const key = passive.inherited ? 'passiveInherited' : 'passive';
    const kept = passive.computed ? passive.computed(taken, ctx) : taken;
    style[key] = { ...style[key], [name]: kept };
    if (name === 'offset-path') {
      const text = value.trim();
      style.offsetPathText = text === kept ? null : text;
    }
    if (name === 'column-height' || name === 'column-wrap') {
      columnRows(style, ctx);
    }
    if (name.startsWith('offset-')) motionOf(style, ctx);
    return;
  }
  // a system colour is a `light-dark()` of its own, in a property that
  // takes a colour: `Menu` is a font in `font`, and `Mark` a family's name
  if (TAKES_COLOR.test(name) && SYSTEM_COLOR.test(value)) {
    value = systemColors(value, ctx.systemColors);
  }
  // the branch of each `light-dark()` this element's scheme picks, before
  // anything reads the value: it stands wherever a colour can, in a
  // shorthand, a shadow, a gradient or a mix, and most often arrives
  // through a `var()` from a theme on `:root`
  if (LIGHT_DARK.test(value)) {
    // where an image goes, a branch of `none` is an image of transparency,
    // `image(transparent)` (CSS Color 5, 6.1): no marker, no background
    if (TAKES_IMAGE.test(name)) {
      // and two images are what one is of, where nothing but images goes
      if (
        /-(?:image|source)$/.test(name) &&
        splitCommas(value).some((layer) => lightDarkImage(layer) === false)
      ) {
        return;
      }
      value = noneAsTransparent(value);
    }
    const picked = lightDark(value, style.colorScheme);
    if (picked === null) return;
    value = picked;
  }

  // and what a length of the element's comes to in a colour's component,
  // for a computed colour has none
  if (TAKES_COLOR.test(name)) value = colorsInUnits(value, ctx);

  const color = COLOR_PROPS[name];
  if (color) {
    const parsed = parseColor(value);
    if (parsed === null) return;
    // `currentColor` in `color` is the one place the token refers to itself:
    // it means the inherited colour, and so does one in a `color-mix()`
    if (name === 'color') {
      if (parsed === 'currentColor') {
        style.color = parent.color;
        style.colorSource = parent.colorSource;
        return;
      }
      // worked out from the inherited colour as its computed value keeps
      // it, which is what `getComputedStyle` reads it in
      const text = waitsForColor(parsed)
        ? currentColorIn(
            parsed,
            liveSource(parent.color, parent.colorSource) ?? parent.color,
          )
        : null;
      const drawn = text === null ? parsed : parseColor(text);
      style.color = drawn ?? parent.color;
      style.colorSource =
        drawn === null
          ? parent.colorSource
          : keptColorText(text ?? value, drawn);
      return;
    }
    const record = style as unknown as Record<string, unknown>;
    record[color] = parsed;
    const source = COLOR_SOURCES[color];
    if (source) record[source] = keptColorText(value, parsed);
    return;
  }

  switch (name) {
    case 'color-scheme': {
      // `normal` is the page's supported colour schemes where its `<meta>`
      // says some, on any element and not the root's alone, as every engine
      // has it (WPT's meta-color-scheme-normal-descendant-change), and
      // `initial`'s otherwise: the initial value is `normal`
      const scheme = usedColorScheme(
        value,
        ctx.paletteScheme ?? ctx.initial?.colorScheme,
        ctx.pageScheme ?? ctx.initial?.colorScheme,
      );
      if (scheme) {
        style.colorScheme = scheme;
        style.colorSchemeKeywords = colorSchemeKeywords(value);
      }
      return;
    }

    // --- box ----------------------------------------------------------------
    case 'display': {
      const lower = value.trim().toLowerCase();
      // a ruby box is an inline one to everything but the fix-up, which
      // pairs what it holds (`fixUpRuby`); `block ruby` a block holding one
      const ruby =
        lower === 'inline ruby' || lower === 'ruby inline'
          ? 'ruby'
          : lower === 'block ruby' || lower === 'ruby block'
            ? 'block ruby'
            : RUBY_KINDS.has(lower)
              ? lower
              : null;
      if (ruby) {
        style.display = ruby === 'block ruby' ? 'block' : 'inline';
        style.rubyKind = ruby === 'block ruby' ? 'ruby' : (ruby as RubyKind);
        style.flowRoot = false;
        style.gridLanes = false;
        style.grid = false;
        style.webkitBox = null;
        style.math = false;
        return;
      }
      // `math` is an inner display (MathML Core, 4.1): an atomic inline or
      // a block to the box tree, which lays a MathML element out by its own
      // algorithm
      const math = MATH_DISPLAYS.get(lower);
      if (math) {
        style.display = math;
        style.rubyKind = null;
        style.flowRoot = false;
        style.gridLanes = false;
        style.grid = false;
        style.webkitBox = null;
        style.math = true;
        return;
      }
      const v = oneDisplay(lower);
      if (v === 'inline-block' || v === 'inline-flex') style.display = v;
      // a grid container is a flex container to the box tree — its
      // children are blockified items, and it holds its floats — and its
      // own layout (`css-grid.ts`) to the engine
      else if (v === 'grid' || v === 'grid-lanes') style.display = 'flex';
      else if (v === 'inline-grid' || v === 'inline-grid-lanes') {
        style.display = 'inline-flex';
      } else if (v === 'flow-root') style.display = 'block';
      else if (v === FLOW_ROOT_ITEM) style.display = 'list-item';
      else if (v === INLINE_FLOW_ROOT_ITEM) style.display = 'inline-block';
      else if (v === INLINE_ITEM) style.display = 'inline';
      // the legacy flexible box, a flex box until `settleClamp` has read
      // its orient, and the prefixed spelling of the modern one
      else if (v === '-webkit-box' || v === '-webkit-flex') {
        style.display = 'flex';
      } else if (v === '-webkit-inline-box' || v === '-webkit-inline-flex') {
        style.display = 'inline-flex';
      } else if (DISPLAYS.has(v)) style.display = v as Display;
      else return;
      style.rubyKind = null;
      style.math = false;
      style.flowRoot =
        v === 'flow-root' ||
        v === FLOW_ROOT_ITEM ||
        v === INLINE_FLOW_ROOT_ITEM ||
        v === INLINE_ITEM;
      style.gridLanes = v === 'grid-lanes' || v === 'inline-grid-lanes';
      style.grid = style.gridLanes || v === 'grid' || v === 'inline-grid';
      style.webkitBox =
        v === '-webkit-box'
          ? 'block'
          : v === '-webkit-inline-box'
            ? 'inline'
            : null;
      return;
    }
    case '-webkit-box-orient': {
      const v = value.toLowerCase();
      if (v === 'horizontal' || v === 'inline-axis') {
        style.webkitBoxOrient = 'horizontal';
      } else if (v === 'vertical' || v === 'block-axis') {
        style.webkitBoxOrient = 'vertical';
      }
      return;
    }
    case '-webkit-box-direction': {
      const v = value.toLowerCase();
      if (v === 'normal' || v === 'reverse') style.webkitBoxDirection = v;
      return;
    }
    case '-webkit-box-pack': {
      const v = BOX_PACK.get(value.trim().toLowerCase());
      if (v) style.webkitBoxPack = v;
      return;
    }
    case '-webkit-box-align': {
      const v = BOX_ALIGN.get(value.trim().toLowerCase());
      if (v) style.webkitBoxAlign = v;
      return;
    }
    case 'column-count':
    case 'column-width':
    case 'columns': {
      // `auto`, or a count, a width or both of them, in either order; what
      // the shorthand leaves out is `auto`
      const bit = name === 'column-count' ? 1 : name === 'column-width' ? 2 : 3;
      let count: number | null = null;
      let width: number | null = null;
      // `columns` takes a `column-height` after a slash, and sets
      // `column-wrap` back (CSS Multi-column 2, 3.8)
      let rowHeight = 'auto';
      if (bit === 3) {
        const slash = value.indexOf('/');
        if (slash >= 0) {
          rowHeight =
            PASSIVE['column-height'].take(value.slice(slash + 1)) ?? '';
          if (!rowHeight) return;
          value = value.slice(0, slash);
          if (!value.trim()) return;
        }
      }
      // a count and a width at most, `auto` standing for either, and one
      // value for a longhand: a third is no value of it, an `auto` or not
      const parts = splitValue(value);
      if (parts.length > (bit === 3 ? 2 : 1)) return;
      for (const part of parts) {
        const v = part.toLowerCase();
        if (v === 'auto') continue;
        // an integer, one or more, or a calculation of one, rounded
        // (CSS Values 4, 10.9): `calc(1 + 234)` is 235
        const math = isMathFunction(v);
        const n = /^\d+$/.test(v)
          ? Number(v)
          : math && bit & 1
            ? parseMathNumberWith(v, lengthIn(ctx), MOST_COLUMN_COUNT)
            : null;
        // one that comes to less than one is one (10.12)
        if (n !== null && (math || Math.round(n) >= 1)) {
          if (count !== null || !(bit & 1)) return;
          count = Math.min(Math.max(1, Math.round(n)), MOST_COLUMN_COUNT);
          continue;
        }
        // a length not below nought, 0 among them, which is a column a
        // pixel wide (`columnsOf`); a calculation below it is 0 (CSS
        // Values 4, 10.12)
        const len = parseLength(part, ctx);
        if (typeof len !== 'number' || !(len >= 0 || math)) return;
        if (width !== null || !(bit & 2)) return;
        width = Math.max(0, len);
      }
      if (bit & 1) style.columnCount = count;
      if (bit & 2) style.columnWidth = width;
      if (bit === 3) {
        const passive = { ...style.passive };
        if (rowHeight === 'auto') delete passive['column-height'];
        else passive['column-height'] = rowHeight;
        delete passive['column-wrap'];
        style.passive = passive;
        columnRows(style, ctx);
        return;
      }
      style.columns = multicolBits(style);
      return;
    }
    case 'orphans':
    case 'widows': {
      // a whole number of lines, one or more, or a calculation of one,
      // rounded (CSS Values 4, 10.9), and one where it comes to less
      // (10.12): `calc(1 + 234)` is 235
      const v = value.trim();
      const math = isMathFunction(v);
      const n = /^\+?\d+$/.test(v)
        ? Number(v)
        : math
          ? parseMathNumberWith(v, lengthIn(ctx), LARGEST_INTEGER)
          : null;
      if (n === null || (!math && Math.round(n) < 1)) return;
      style[name] = Math.max(1, Math.round(n));
      return;
    }
    case '-webkit-column-span':
    case 'column-span': {
      const v = value.trim().toLowerCase();
      if (v === 'all') style.columnSpan = true;
      else if (v === 'none') style.columnSpan = false;
      return;
    }
    case 'column-fill': {
      const v = value.trim().toLowerCase();
      if (v === 'auto') style.columnFill = 'auto';
      else if (v === 'balance' || v === 'balance-all') {
        style.columnFill = 'balance';
      }
      return;
    }
    case 'break-inside': {
      const v = value.trim().toLowerCase();
      if (v === 'auto') style.breakInside = 'auto';
      else if (/^avoid(?:-page|-column|-region)?$/.test(v)) {
        style.breakInside = 'avoid';
      } else return;
      // the keyword itself, which a page reads back (`computed.ts`): only
      // columns are laid out here, where `avoid-page` and `avoid-region`
      // avoid nothing, and `avoid-column` what `avoid` does
      if (style.passive['break-inside'] !== v) {
        style.passive = { ...style.passive, 'break-inside': v };
      }
      return;
    }
    case '-webkit-box-flex': {
      const n = parseNumber(value);
      if (n !== null) style.webkitBoxFlex = n;
      return;
    }
    case 'position': {
      const v = value.toLowerCase();
      if (
        v === 'static' ||
        v === 'relative' ||
        v === 'absolute' ||
        v === 'fixed' ||
        v === 'sticky'
      ) {
        style.position = v;
      }
      return;
    }
    case 'float': {
      // `inline-start` and `inline-end` are the sides of the block the box
      // is placed in, whatever direction its parent or it itself has
      const v = value.toLowerCase();
      if (v === 'left' || v === 'right' || v === 'none') {
        style.float = v;
        style.floatLogical = '';
      } else if (v === 'inline-start' || v === 'inline-end') {
        style.float =
          (v === 'inline-start') === (style.blockDirection === 'rtl')
            ? 'right'
            : 'left';
        style.floatLogical = v;
      }
      return;
    }
    case 'clear': {
      const v = value.toLowerCase();
      if (v === 'left' || v === 'right' || v === 'both' || v === 'none') {
        style.clear = v;
        style.clearLogical = '';
      } else if (v === 'inline-start' || v === 'inline-end') {
        style.clear =
          (v === 'inline-start') === (style.blockDirection === 'rtl')
            ? 'right'
            : 'left';
        style.clearLogical = v;
      }
      return;
    }
    case 'line-clamp': {
      // `none`, or a count of lines, `auto` or both, an ellipsis, and
      // `-webkit-legacy` (CSS Overflow 4, 5.1): its longhands `max-lines`,
      // `block-ellipsis` and `continue`, `ellipsis` where it names none
      const parts = splitValue(value);
      if (parts.length === 1 && parts[0].toLowerCase() === 'none') {
        clampNone(style);
        return;
      }
      let lines: number | null = null;
      let auto = false;
      let ellipsis: ReturnType<typeof readBlockEllipsis> = null;
      let legacy = false;
      for (const part of parts) {
        const v = part.toLowerCase();
        if (/^\d+$/.test(v) && lines === null) lines = Number(v);
        else if (v === 'auto') {
          if (auto) return;
          auto = true;
        } else if (v === '-webkit-legacy' && !legacy) legacy = true;
        else if (ellipsis === null && (ellipsis = readBlockEllipsis(part))) {
          continue;
        } else return;
      }
      if (lines === 0 || (lines === null && !auto && ellipsis === null)) {
        return;
      }
      style.maxLines = lines;
      style.maxLinesAuto = auto && lines !== null;
      style.clampContinue = legacy ? 'legacy' : 'collapse';
      setBlockEllipsis(style, ellipsis ?? readBlockEllipsis('ellipsis')!);
      return;
    }
    case '-webkit-line-clamp': {
      // `line-clamp` as it was, which clamps only a vertical `-webkit-box`
      // (5.1.1) and always with an ellipsis; `none` sets the longhands
      // `line-clamp: none` does
      const v = value.trim().toLowerCase();
      if (v === 'none') clampNone(style);
      else if (/^\d+$/.test(v) && Number(v) >= 1) {
        style.maxLines = Number(v);
        style.maxLinesAuto = false;
        style.clampContinue = 'legacy';
        setBlockEllipsis(style, readBlockEllipsis('ellipsis')!);
      }
      return;
    }
    case 'max-lines': {
      // a count of 1 or more, `auto`, or both (5.3); `none` as it was
      // written before, as `auto`
      const words = splitValue(value.trim().toLowerCase());
      if (words.length === 1 && (words[0] === 'auto' || words[0] === 'none')) {
        style.maxLines = null;
        style.maxLinesAuto = false;
        return;
      }
      const counts = words.filter((w) => w !== 'auto');
      if (counts.length !== 1 || words.length > 2) return;
      // a calculation rounded half up and held to 1, as an <integer
      // [1,∞]> is (CSS Values 4, 10.9; WPT's calc-rounds-to-integer)
      if (/^[a-z-]+\(/.test(counts[0])) {
        const n = mathNumberIn(counts[0], ctx);
        if (n === null || !Number.isFinite(n)) return;
        style.maxLines = Math.max(1, Math.floor(n + 0.5));
        style.maxLinesAuto = words.length === 2;
        return;
      }
      if (!/^\d+$/.test(counts[0]) || Number(counts[0]) < 1) return;
      style.maxLines = Number(counts[0]);
      style.maxLinesAuto = words.length === 2;
      return;
    }
    case 'continue': {
      // `normal`, its initial value, which it named `auto` before
      const v = value.trim().toLowerCase();
      if (v === 'normal' || v === 'auto') style.clampContinue = 'auto';
      else if (v === 'collapse') style.clampContinue = 'collapse';
      else if (v === 'discard') style.clampContinue = 'discard';
      else if (v === '-webkit-legacy') style.clampContinue = 'legacy';
      return;
    }
    case 'block-ellipsis': {
      const read = readBlockEllipsis(value.trim());
      if (read) setBlockEllipsis(style, read);
      return;
    }
    case 'text-overflow': {
      // the end a line is cut at; the two values CSS Overflow 3 has, for
      // either end, are Firefox's alone
      const v = value.trim().toLowerCase();
      if (v === 'clip' || v === 'ellipsis') {
        style.textOverflow = v;
        style.textOverflowMark = '\u2026';
        return;
      }
      const mark = textOverflowMarkOf(value.trim());
      if (mark !== null) {
        style.textOverflow = 'ellipsis';
        style.textOverflowMark = mark;
      }
      return;
    }
    case 'box-sizing': {
      const v = value.toLowerCase();
      if (v === 'border-box' || v === 'content-box') style.boxSizing = v;
      return;
    }
    case 'box-decoration-break':
    case '-webkit-box-decoration-break': {
      const v = value.trim().toLowerCase();
      if (v === 'slice' || v === 'clone') style.boxDecorationBreak = v;
      return;
    }
    case 'aspect-ratio': {
      const parsed = parseAspectRatio(value, ctx);
      if (parsed !== undefined) {
        style.aspectRatioWritten = parsed;
        style.aspectRatio =
          parsed && parsed.width > 0 && parsed.height > 0
            ? { ratio: parsed.width / parsed.height, auto: parsed.auto }
            : null;
      }
      return;
    }
    case 'object-fit': {
      const v = (objectFit(value) ?? '').toLowerCase();
      if (OBJECT_FITS.has(v)) style.objectFit = v as ComputedStyle['objectFit'];
      return;
    }
    case 'image-rendering': {
      const v = value.trim().toLowerCase();
      if (IMAGE_RENDERINGS.has(v)) style.imageRendering = v;
      return;
    }
    case 'object-view-box': {
      const box = parseObjectViewBox(value, ctx);
      if (box !== undefined) style.objectViewBox = box;
      return;
    }
    case 'shape-outside': {
      // a shape is read as `clip-path` reads one, whose interpolation it
      // takes, about the margin box where it names none; an image is kept
      // as written, for its computed value, and read as a background's is,
      // for its alpha (`layout/float-shape.ts`)
      const v = value.trim();
      if (/^none$/i.test(v)) {
        style.shapeOutside = null;
        style.shapeImage = null;
      } else if (isShapeImage(v)) {
        style.shapeOutside = absoluteImageText(v, ctx);
        style.shapeImage = imageByCors(backgroundImageOf(v, ctx) ?? null);
      } else if (shapeOutsideSpecified(v)) {
        style.shapeImage = null;
        const shape = parseClipPath(v, ctx);
        if (!shape) return;
        style.shapeOutside = {
          ...shape,
          box: namesShapeBox(v) ? shape.box : 'margin-box',
          atGiven: saysWhere(v),
        };
      }
      return;
    }
    case 'shape-margin': {
      const margin = shapeMarginComputed(value, ctx);
      if (margin !== undefined) style.shapeMargin = margin;
      return;
    }
    case 'shape-image-threshold': {
      const t = shapeThresholdComputed(value);
      if (t !== undefined) style.shapeImageThreshold = t;
      return;
    }
    case 'appearance':
    case '-webkit-appearance':
    case '-moz-appearance': {
      // every keyword but `none` is some control's own look, which is the
      // only other thing this engine has; a keyword of no grammar's is no
      // value (`APPEARANCE_KEYWORDS`)
      const v = value.trim().toLowerCase();
      if (APPEARANCE_KEYWORDS.has(v)) {
        style.appearance = v === 'none' ? 'none' : 'auto';
        style.appearanceText = v;
      }
      return;
    }
    case 'contain': {
      const bits = containOf(value);
      if (bits !== null) style.contain = bits;
      return;
    }
    case 'overflow-clip-margin': {
      let box: ComputedStyle['overflowClipBox'] | null = null;
      let margin: number | null = null;
      // a length that shrinks the box where it is negative (CSS Overflow 4)
      for (const part of splitValue(value)) {
        const word = part.toLowerCase();
        if (box === null && isVisualBox(word)) {
          box = word;
          continue;
        }
        const len = parseLength(part, ctx);
        if (margin !== null || typeof len !== 'number') return;
        margin = len;
      }
      if (box === null && margin === null) return;
      style.overflowClipBox = box ?? 'padding-box';
      style.overflowClipMargin = margin ?? 0;
      return;
    }
    case 'content-visibility': {
      const v = value.trim().toLowerCase();
      if (v === 'visible' || v === 'auto' || v === 'hidden') {
        style.contentVisibility = v;
      }
      return;
    }
    case 'container-type': {
      const type = containerTypeOf(value);
      if (type !== null) {
        style.containerType = type.type;
        style.scrollStateContainer = type.scroll;
        style.anchoredContainer = type.anchored;
      }
      return;
    }
    case 'anchor-name': {
      if (/^\s*none\s*$/i.test(value)) {
        style.anchorNames = null;
        return;
      }
      const names = splitCommas(value).map((n) => n.trim());
      if (names.every((n) => /^--\S+$/.test(n))) style.anchorNames = names;
      return;
    }
    case 'position-anchor': {
      const v = value.trim();
      if (/^(?:normal|auto|none|match-parent)$/i.test(v)) {
        style.positionAnchor = null;
        style.positionAnchorText = v.toLowerCase();
      } else if (/^--\S+$/.test(v)) {
        style.positionAnchor = v;
        style.positionAnchorText = v;
      }
      return;
    }
    case 'anchor-scope': {
      const v = value.trim();
      if (/^(?:none|all)$/i.test(v)) style.anchorScope = v.toLowerCase();
      else {
        const names = dashedList(v, false);
        if (names) style.anchorScope = names;
      }
      return;
    }
    case 'position-visibility': {
      const words = value.trim().toLowerCase().split(/\s+/);
      if (words.length === 1 && words[0] === 'always') {
        style.positionVisibility = 0;
        return;
      }
      let bits = 0;
      for (const w of words) {
        // the names CSS Anchor Positioning 1 gives them now, and the
        // plural ones it gave them first, which pages still write
        const bit =
          w === 'anchor-visible' || w === 'anchors-visible'
            ? 1
            : w === 'no-overflow'
              ? 2
              : w === 'anchor-valid' || w === 'anchors-valid'
                ? 4
                : 0;
        if (!bit || bits & bit) return;
        bits |= bit;
      }
      style.positionVisibility = bits;
      return;
    }
    case 'position-try-order': {
      const v = value.trim().toLowerCase();
      if (TRY_ORDERS.test(v)) style.positionTryOrder = v;
      return;
    }
    case 'position-area': {
      const area = parsePositionArea(value);
      if (area !== undefined) style.positionArea = area;
      return;
    }
    case 'position-try':
    case 'position-try-fallbacks': {
      // the shorthand's order, which comes first, is not read: the options
      // are tried in the order they are written
      const order =
        name === 'position-try'
          ? /^\s*(normal|most-width|most-height|most-block-size|most-inline-size)\b\s*/i.exec(
              value,
            )
          : null;
      const list = order ? value.slice(order[0].length) : value;
      const fallbacks = parseTryFallbacks(list || 'none');
      if (fallbacks !== undefined) {
        style.positionTryFallbacks = fallbacks;
        style.positionTryStyles = null;
        if (name === 'position-try') {
          style.positionTryOrder = order ? order[1].toLowerCase() : 'normal';
        }
      }
      return;
    }
    case 'container-name': {
      const names = containerNamesOf(value);
      if (names !== null) style.containerName = names;
      return;
    }
    case 'container': {
      // `<container-name> [ / <container-type> ]?`, the type `normal` where
      // it gives none
      const slash = value.indexOf('/');
      const names = containerNamesOf(slash < 0 ? value : value.slice(0, slash));
      const type =
        slash < 0
          ? { type: 'normal' as const, scroll: false, anchored: false }
          : containerTypeOf(value.slice(slash + 1));
      if (names === null || type === null) return;
      style.containerName = names;
      style.containerType = type.type;
      style.scrollStateContainer = type.scroll;
      style.anchoredContainer = type.anchored;
      return;
    }
    // the logical two are these by the writing mode (`LOGICAL`)
    case 'contain-intrinsic-size':
    case 'contain-intrinsic-width':
    case 'contain-intrinsic-height': {
      const parts = splitValue(value);
      const sizes: (number | null)[] = [];
      // `auto` before a length or `none`: the last remembered size, where
      // the box has one, and the length where it has not
      const autos: boolean[] = [];
      for (let i = 0; i < parts.length; i += 1) {
        const word = parts[i].toLowerCase();
        const auto = word === 'auto';
        if (auto) {
          if (i + 1 >= parts.length) return;
          i += 1;
        }
        const next = auto ? parts[i].toLowerCase() : word;
        if (next === 'auto') return;
        autos.push(auto);
        if (next === 'none') {
          sizes.push(null);
          continue;
        }
        const len = parseLength(parts[i], ctx);
        if (typeof len !== 'number' || len < 0) return;
        sizes.push(len);
      }
      if (!sizes.length || sizes.length > 2) return;
      if (autos.includes(true)) INTRINSIC_AUTO.seen = true;
      if (name === 'contain-intrinsic-size') {
        style.containIntrinsicWidth = sizes[0];
        style.containIntrinsicHeight = sizes.length > 1 ? sizes[1] : sizes[0];
        style.containIntrinsicAutoWidth = autos[0];
        style.containIntrinsicAutoHeight =
          sizes.length > 1 ? autos[1] : autos[0];
      } else if (sizes.length === 1) {
        if (name === 'contain-intrinsic-width') {
          style.containIntrinsicWidth = sizes[0];
          style.containIntrinsicAutoWidth = autos[0];
        } else {
          style.containIntrinsicHeight = sizes[0];
          style.containIntrinsicAutoHeight = autos[0];
        }
      }
      return;
    }
    case 'object-position': {
      const pair = positionPair(
        splitValue(value).map((word) => positionSide(word, style)),
        ctx,
        true,
      );
      if (!pair) return;
      style.objectPositionX = pair[0];
      style.objectPositionY = pair[1];
      return;
    }
    case 'scrollbar-width': {
      const v = value.trim().toLowerCase();
      if (v === 'auto' || v === 'thin' || v === 'none')
        style.scrollbarWidth = v;
      return;
    }
    case 'scrollbar-color': {
      if (value.trim().toLowerCase() === 'auto') {
        style.scrollbarThumbColor = null;
        style.scrollbarTrackColor = null;
        return;
      }
      // a thumb and a track: an overlay bar draws no track
      const parts = splitValue(value);
      if (parts.length !== 2) return;
      const thumb = parseColor(parts[0]);
      const track = parseColor(parts[1]);
      if (thumb === null || track === null) return;
      style.scrollbarThumbColor = thumb;
      style.scrollbarTrackColor = track;
      return;
    }
    case 'caret-color': {
      const words = splitValue(value);
      if (words.length === 1 && /^auto$/i.test(words[0])) {
        style.caretColor = null;
        style.caretTextColor = null;
        return;
      }
      const color = parseColor(words[0]);
      const own = words.length < 2 || /^auto$/i.test(words[1]);
      const text = own ? null : parseColor(words[1]);
      if (color === null || (!own && text === null) || words.length > 2) return;
      style.caretColor = color;
      style.caretTextColor = text;
      return;
    }
    case 'overflow':
    case 'overflow-x':
    case 'overflow-y': {
      const parts = splitValue(value);
      const x = overflowKeyword(parts[0]);
      const y = overflowKeyword(parts[1] ?? parts[0]);
      if (name !== 'overflow-y' && x) style.overflowX = x;
      if (name !== 'overflow-x' && y) style.overflowY = y;
      return;
    }
    case 'clip': {
      const clip = parseClip(value, ctx);
      if (clip !== undefined) style.clip = clip;
      return;
    }
    case 'clip-path':
    case '-webkit-clip-path': {
      const path = parseClipPath(value, ctx);
      // a circle's or an ellipse's centre said only where the value said
      // it, as its computed value writes it
      if (path !== undefined) {
        style.clipPath =
          path && path.shape === 'basic' && !saysWhere(value)
            ? { ...path, atGiven: false }
            : path;
      }
      return;
    }
    case 'scroll-snap-type': {
      const t = parseSnapType(value);
      if (t !== undefined) style.scrollSnapType = t;
      return;
    }
    case 'scroll-snap-align': {
      const a = parseSnapAlign(value);
      if (a) style.scrollSnapAlign = a;
      return;
    }
    case 'scroll-snap-stop': {
      const v = value.trim().toLowerCase();
      if (v === 'normal' || v === 'always') style.scrollSnapStop = v;
      return;
    }
    case 'touch-action': {
      const t = parseTouchAction(value);
      if (t !== null) {
        style.touchAction = t;
        style.touchActionText = touchActionText(value);
      }
      return;
    }
    case 'scroll-initial-target': {
      const v = value.trim().toLowerCase();
      if (v === 'none' || v === 'nearest') style.scrollInitialTarget = v;
      return;
    }
    case 'scroll-padding':
    case 'scroll-padding-top':
    case 'scroll-padding-right':
    case 'scroll-padding-bottom':
    case 'scroll-padding-left': {
      const parts = splitValue(value).map((p) => scrollPaddingOf(p, ctx));
      if (!parts.length || parts.length > (name.length > 14 ? 1 : 4)) return;
      if (!parts.every(validScrollPadding)) return;
      setScrollSides(style, 'scrollPadding', name.slice(14), parts as Len[]);
      return;
    }
    case 'scroll-margin':
    case 'scroll-margin-top':
    case 'scroll-margin-right':
    case 'scroll-margin-bottom':
    case 'scroll-margin-left': {
      // lengths alone, which may be negative (6.2)
      const parts = splitValue(value).map((p) => parseLength(p, ctx));
      if (!parts.length || parts.length > (name.length > 13 ? 1 : 4)) return;
      if (parts.some((p) => typeof p !== 'number')) return;
      setScrollSides(style, 'scrollMargin', name.slice(13), parts as number[]);
      return;
    }
    case 'opacity': {
      // `auto` is 1 but for a highlight's
      const a =
        value.toLowerCase() === 'auto' ? 1 : parseAlpha(value, lengthIn(ctx));
      if (a !== null) style.opacity = a;
      return;
    }
    case 'zoom': {
      const z = parseZoom(value, lengthIn(ctx));
      if (z !== null) style.zoom = z;
      return;
    }
    case 'filter': {
      const list = parseFilter(value, ctx);
      if (list !== undefined) style.filter = list;
      return;
    }
    case 'backdrop-filter': {
      const list = parseFilter(value, ctx);
      if (list !== undefined) style.backdropFilter = list;
      return;
    }
    // a page's `overlay` is read and set aside: the user agent's sheet has
    // `overlay: none !important` on every element, and puts what is in the
    // top layer in it itself (CSS Position 4, 3.2)
    case 'overlay':
      return;
    case 'isolation': {
      const v = value.trim().toLowerCase();
      if (v === 'auto' || v === 'isolate') style.isolation = v;
      return;
    }
    case 'mix-blend-mode': {
      const v = value.trim().toLowerCase();
      if (BLEND_MODES.has(v)) style.mixBlendMode = v;
      return;
    }
    case 'view-transition-name': {
      const name = viewTransitionName(value);
      if (name !== null) {
        style.viewTransitionName = name;
        style.viewTransitionNameTree = name === 'none' ? SAID_NONE : null;
      }
      return;
    }
    case 'view-transition-class': {
      const names = viewTransitionClass(value);
      if (names !== null) style.viewTransitionClass = names;
      return;
    }
    case 'view-transition-group': {
      const group = viewTransitionGroup(value);
      if (group !== null) style.viewTransitionGroup = group;
      return;
    }
    case 'view-transition-scope': {
      const v = value.trim().toLowerCase();
      if (v === 'none' || v === 'all') style.viewTransitionScope = v;
      return;
    }
    case 'animation-timeline': {
      const timelines = timelinesOf(value, ctx);
      if (timelines) style.animationTimeline = timelines;
      return;
    }
    case 'animation-range': {
      const ranges = parseAnimationRanges(value, ctx);
      if (!ranges) return;
      style.animationRangeStart = ranges.map((r) => r[0]);
      style.animationRangeEnd = ranges.map((r) => r[1]);
      return;
    }
    case 'animation-range-start':
    case 'animation-range-end': {
      const edges = parseEdges(value, written === 'animation-range-end', ctx);
      if (!edges) return;
      if (written === 'animation-range-end') style.animationRangeEnd = edges;
      else style.animationRangeStart = edges;
      return;
    }
    case 'timeline-scope': {
      const v = value.trim();
      if (/^(?:none|all)$/i.test(v)) style.timelineScope = v.toLowerCase();
      else {
        const names = dashedList(v, false);
        if (names) style.timelineScope = names;
      }
      return;
    }
    case 'scroll-timeline-name':
    case 'view-timeline-name': {
      const names = dashedList(value, true);
      if (!names) return;
      if (written === 'scroll-timeline-name') style.scrollTimelineName = names;
      else style.viewTimelineName = names;
      return;
    }
    case 'scroll-timeline-axis':
    case 'view-timeline-axis': {
      const axes = axisList(value);
      if (!axes) return;
      if (written === 'scroll-timeline-axis') style.scrollTimelineAxis = axes;
      else style.viewTimelineAxis = axes;
      return;
    }
    // the shorthands: each item a name, then an axis and, for a view
    // timeline, an inset, in either order (Scroll Animations 1, 2.4.3)
    case 'scroll-timeline':
    case 'view-timeline': {
      const view = written === 'view-timeline';
      const names: string[] = [];
      const axes: string[] = [];
      const insets: [Len, Len][] = [];
      for (const part of splitCommas(value)) {
        const words = splitValue(part.trim()).filter(Boolean);
        const name = words.shift();
        if (!name) return;
        if (/^none$/i.test(name)) names.push('none');
        else if (DASHED.test(name)) names.push(name);
        else return;
        let axis = 'block';
        if (words.length && AXES.test(words[0])) {
          axis = words.shift()!.toLowerCase();
        } else if (words.length && AXES.test(words[words.length - 1])) {
          axis = words.pop()!.toLowerCase();
        }
        axes.push(axis);
        let inset: [Len, Len] = ['auto', 'auto'];
        if (words.length) {
          const read = view ? insetOf(words, ctx) : null;
          if (!read) return;
          inset = read;
        }
        insets.push(inset);
      }
      if (!names.length) return;
      if (view) {
        style.viewTimelineName = names.join(', ');
        style.viewTimelineAxis = axes.join(', ');
        style.viewTimelineInset = insets;
      } else {
        style.scrollTimelineName = names.join(', ');
        style.scrollTimelineAxis = axes.join(', ');
      }
      return;
    }
    case 'view-timeline-inset': {
      const insets: [Len, Len][] = [];
      for (const part of splitCommas(value)) {
        const inset = insetOf(splitValue(part.trim()), ctx);
        if (!inset) return;
        insets.push(inset);
      }
      if (insets.length) style.viewTimelineInset = insets;
      return;
    }
    case 'will-change': {
      const bits = parseWillChange(value);
      if (bits === null) return;
      style.willChange = bits;
      // a keyword in lower case, and a property's name as it was written,
      // which computes as specified (CSS Will Change 1, 2)
      const v = value.trim();
      style.willChangeNames =
        v.toLowerCase() === 'auto'
          ? 'auto'
          : v
              .split(',')
              .map((name) => {
                const n = name.trim();
                const k = n.toLowerCase();
                return k === 'scroll-position' || k === 'contents' ? k : n;
              })
              .join(', ');
      return;
    }
    case 'animation': {
      const animations = parseAnimation(value, lengthIn(ctx));
      if (animations) style.animations = animations;
      return;
    }
    case 'animation-name':
    case 'animation-duration':
    case 'animation-timing-function':
    case 'animation-delay':
    case 'animation-iteration-count':
    case 'animation-direction':
    case 'animation-fill-mode':
    case 'animation-play-state':
    case 'animation-trigger': {
      const animations = animationLonghand(
        style.animations,
        ANIMATION_LONGHANDS[name],
        value,
        lengthIn(ctx),
      );
      if (animations) style.animations = animations;
      return;
    }
    case 'timeline-trigger':
    case 'timeline-trigger-name':
    case 'timeline-trigger-source':
    case 'timeline-trigger-range':
    case 'timeline-trigger-activation-range':
    case 'timeline-trigger-activation-range-start':
    case 'timeline-trigger-activation-range-end':
    case 'timeline-trigger-active-range':
    case 'timeline-trigger-active-range-start':
    case 'timeline-trigger-active-range-end': {
      const triggers = applyTimelineTrigger(
        style.timelineTriggers,
        name,
        value,
        ctx,
      );
      if (triggers) style.timelineTriggers = triggers;
      return;
    }
    case 'trigger-scope': {
      const scope = parseTriggerScope(value);
      if (scope !== undefined) style.triggerScope = scope;
      return;
    }
    case 'transition': {
      const transitions = parseTransition(value, lengthIn(ctx));
      if (transitions) style.transitions = transitions;
      return;
    }
    case 'transition-property':
    case 'transition-duration':
    case 'transition-timing-function':
    case 'transition-delay':
    case 'transition-behavior': {
      const transitions = transitionLonghand(
        style.transitions,
        TRANSITION_LONGHANDS[name],
        value,
        lengthIn(ctx),
      );
      if (transitions) style.transitions = transitions;
      return;
    }
    case 'translate': {
      // `none`, or across, down, and a depth toward the viewer, which is a
      // length and no percentage
      if (value.trim().toLowerCase() === 'none') {
        style.translate = null;
        return;
      }
      const parts = splitValue(value);
      if (parts.length > 3) return;
      const [x, y, z] = parts.map((p) => parseLength(p, ctx));
      if (x == null || x === AUTO || y === null || y === AUTO) return;
      if (z !== undefined && typeof z !== 'number') return;
      style.translate = [x, y ?? 0, z ?? 0];
      return;
    }
    case 'rotate': {
      const turn = parseRotate(value, ctx);
      if (turn !== undefined) style.rotate = turn;
      return;
    }
    case 'scale': {
      const factors = parseScale(value, ctx);
      if (factors !== undefined) style.scale = factors;
      return;
    }
    case 'transform':
    case '-webkit-transform': {
      const list = parseTransform(webkitLengths(name, value), ctx);
      if (list !== undefined) style.transform = list;
      return;
    }
    case 'transform-origin':
    case '-webkit-transform-origin': {
      // across and down, as a position is, and a depth, a length
      const parts = splitValue(value);
      let depth = 0;
      if (parts.length === 3) {
        const z = parseLength(parts.pop()!, ctx);
        if (typeof z !== 'number') return;
        depth = z;
      } else if (parts.length > 2) return;
      const origin = positionPair(parts, ctx);
      if (!origin) return;
      style.transformOrigin = origin;
      style.transformOriginZ = depth;
      return;
    }
    case 'perspective':
    case '-webkit-perspective': {
      value = webkitLengths(name, value);
      if (value.trim().toLowerCase() === 'none') {
        style.perspective = null;
        return;
      }
      // a distance, and none behind the viewer
      const depth = parseLength(value, ctx);
      // a math function is clamped to the range, where a bare negative
      // length is no value (CSS Values 4, 10.12)
      if (typeof depth === 'number' && depth >= 0) style.perspective = depth;
      else if (typeof depth === 'number' && value.includes('(')) {
        style.perspective = 0;
      }
      return;
    }
    case 'perspective-origin':
    case '-webkit-perspective-origin': {
      const origin = positionPair(splitValue(value), ctx);
      if (origin) style.perspectiveOrigin = origin;
      return;
    }
    case 'backface-visibility':
    case '-webkit-backface-visibility': {
      const v = value.trim().toLowerCase();
      if (v === 'visible' || v === 'hidden') style.backfaceVisibility = v;
      return;
    }
    case 'visibility': {
      const v = value.toLowerCase();
      if (v === 'hidden' || v === 'collapse' || v === 'visible') {
        style.visibility = v;
      }
      return;
    }
    case 'z-index': {
      // an integer: `1.5` is none, and a `calc()` is rounded to one, half
      // up (CSS Values 4 10.9)
      const v = value.trim().toLowerCase();
      if (v === 'auto') style.zIndex = AUTO;
      else if (/^[+-]?\d+$/.test(v)) style.zIndex = Number(v);
      else if (/^[a-z-]+\(/.test(v)) {
        // a length in it the element's: `calc(10em / 1rem)`
        const n = mathNumberIn(v, ctx);
        if (n !== null) style.zIndex = Math.floor(n + 0.5);
      }
      return;
    }
    case 'alignment-baseline': {
      const v = value.toLowerCase();
      if (isAlignmentBaseline(v)) style.alignmentBaseline = v;
      return;
    }
    case 'baseline-shift': {
      const shift = baselineShiftOf(value, ctx);
      if (shift !== null) style.baselineShift = shift;
      return;
    }
    case 'vertical-align': {
      // each of its longhands at most once and in any order, and one it
      // leaves out at its initial value
      let source: string | null = null;
      let alignment: AlignmentBaseline | null = null;
      let shift: BaselineShift | null = null;
      for (const word of splitValue(value)) {
        const v = word.toLowerCase();
        if (v === 'first' || v === 'last') {
          if (source !== null) return;
          source = v;
        } else if (isAlignmentBaseline(v) || v === '-webkit-baseline-middle') {
          if (alignment !== null) return;
          alignment = v;
        } else {
          if (shift !== null) return;
          shift = baselineShiftOf(word, ctx);
          if (shift === null) return;
        }
      }
      if (source === null && alignment === null && shift === null) return;
      style.alignmentBaseline =
        alignment === 'middle' ? 'box-middle' : (alignment ?? 'baseline');
      style.baselineShift = shift ?? 0;
      if (source !== null) {
        style.passive = { ...style.passive, 'baseline-source': source };
      } else if (style.passive['baseline-source'] !== undefined) {
        const passive = { ...style.passive };
        delete passive['baseline-source'];
        style.passive = passive;
      }
      return;
    }

    // --- geometry -----------------------------------------------------------
    case 'width':
    case 'height':
    case 'min-width':
    case 'min-height': {
      const across = name.endsWith('width');
      if (setCalcSize(style, name, value, ctx)) return;
      // a value that is no size sets nothing, an earlier declaration's
      // `calc-size()` and anchor size included
      if (!ANCHOR_SIZE.test(value) && !takesSize(value, ctx, false)) {
        return;
      }
      const sizeField = `${camel(name)}Size` as SizeField;
      style[sizeField] = null;
      // the anchor's size, kept beside the size, which takes the fallback
      if (
        setAnchorSize(
          style,
          camel(name) as AnchorSizeField,
          value,
          across ? 'width' : 'height',
          ctx,
        )
      ) {
        if (name === 'width') style.widthKeyword = null;
        else if (name === 'height') style.heightKeyword = null;
        else if (name === 'min-width') style.minWidthKeyword = null;
        else style.minHeightKeyword = null;
        return;
      }
      const keyword = contentSizeOf(value, ctx);
      if (keyword) {
        // `auto` beside it, which is a height's content height already
        (style as unknown as Record<string, unknown>)[camel(name)] = AUTO;
        if (name === 'width') style.widthKeyword = keyword;
        else if (name === 'min-width') style.minWidthKeyword = keyword;
        else if (name === 'min-height') style.minHeightKeyword = keyword;
        else style.heightKeyword = keyword;
        return;
      }
      // a negative size is no value, and the declaration goes (CSS 2.1
      // 10.2, 10.4, 10.5, 10.7)
      const len = nonNegativeLen(parseLength(value, ctx), value);
      if (len !== null) {
        (style as unknown as Record<string, unknown>)[camel(name)] = len;
        if (name === 'width') style.widthKeyword = null;
        else if (name === 'min-width') style.minWidthKeyword = null;
        else if (name === 'min-height') style.minHeightKeyword = null;
        else style.heightKeyword = null;
      }
      return;
    }
    case 'reading-flow': {
      const v = value.trim().toLowerCase();
      if (READING_FLOWS.has(v)) {
        style.readingFlow = v as ComputedStyle['readingFlow'];
      }
      return;
    }
    case 'interpolate-size': {
      const v = value.trim().toLowerCase();
      if (v === 'numeric-only' || v === 'allow-keywords') {
        style.interpolateSize = v;
      }
      return;
    }
    case 'max-width':
    case 'max-height': {
      const across = name === 'max-width';
      if (setCalcSize(style, name, value, ctx)) return;
      if (!ANCHOR_SIZE.test(value) && !takesSize(value, ctx, true)) {
        return;
      }
      style[across ? 'maxWidthSize' : 'maxHeightSize'] = null;
      if (
        setAnchorSize(
          style,
          across ? 'maxWidth' : 'maxHeight',
          value,
          across ? 'width' : 'height',
          ctx,
        )
      ) {
        if (across) style.maxWidthKeyword = null;
        else style.maxHeightKeyword = null;
        return;
      }
      const keyword = contentSizeOf(value, ctx);
      if (keyword || value.toLowerCase() === 'none') {
        (style as unknown as Record<string, unknown>)[camel(name)] = 'none';
        if (name === 'max-width') style.maxWidthKeyword = keyword;
        else style.maxHeightKeyword = keyword;
        return;
      }
      const len = nonNegativeLen(parseLength(value, ctx), value);
      if (len !== null) {
        (style as unknown as Record<string, unknown>)[camel(name)] = len;
        if (name === 'max-width') style.maxWidthKeyword = null;
        else style.maxHeightKeyword = null;
      }
      return;
    }
    case 'top':
    case 'right':
    case 'bottom':
    case 'left': {
      setInset(style, name, value, ctx);
      return;
    }
    case 'size':
    case 'min-size':
    case 'max-size': {
      // CSS Sizing 4, 3.1: a width and a height, the height the width
      // again where it is not given, and not one of `@page`'s page sizes
      const parts = splitValue(value);
      if (!parts.length || parts.length > 2) return;
      const [w, h = w] = parts;
      const takes = (v: string): boolean =>
        ANCHOR_SIZE.test(v) ||
        /^calc-size\(/i.test(v) ||
        takesSize(v, ctx, name === 'max-size');
      if (!takes(w) || !takes(h)) return;
      const of = name.slice(0, -4);
      applyDeclaration(style, parent, `${of}width`, w, ctx);
      applyDeclaration(style, parent, `${of}height`, h, ctx);
      return;
    }
    case 'inset': {
      const parts = splitValue(value);
      if (!parts.length || parts.length > 4) return;
      if (!parts.some(readsAnchor)) {
        const lens = parts.map((p) => parseLength(p, ctx));
        if (lens.some((p) => p === null)) return;
      } else if (
        parts.some((p) =>
          readsAnchor(p) ? !parseAnchor(p, ctx) : parseLength(p, ctx) === null,
        )
      ) {
        return;
      }
      const [t, r = t, b = t, l = r] = parts;
      setInset(style, 'top', t, ctx);
      setInset(style, 'right', r, ctx);
      setInset(style, 'bottom', b, ctx);
      setInset(style, 'left', l, ctx);
      return;
    }
    case 'margin':
    case 'padding': {
      const keys = SIDE_PROPS[name];
      if (name === 'margin' && (ANCHOR_SIZE.test(value) || style.anchorSizes)) {
        // each side as its longhand takes it, an `anchor-size()` of any
        const words = splitValue(value);
        if (!words.length || words.length > 4) return;
        const four = fourSides(words);
        for (let i = 0; i < 4; i += 1) {
          applyDeclaration(style, parent, MARGIN_SIDES[i], four[i], ctx);
        }
        return;
      }
      const parts = splitValue(value).map((p) => parseLength(p, ctx));
      if (parts.some((p) => p === null)) return;
      // padding is never `auto` and never negative: a value that is either
      // is no value, and the declaration goes (CSS 2.1 8.4)
      if (name === 'padding' && !parts.every(validPadding)) return;
      const sides = fourSides(parts as Len[]);
      for (let i = 0; i < 4; i += 1) {
        (style as unknown as Record<string, unknown>)[keys[i]] = sides[i];
      }
      return;
    }
    case 'margin-top':
    case 'margin-right':
    case 'margin-bottom':
    case 'margin-left':
    case 'padding-top':
    case 'padding-right':
    case 'padding-bottom':
    case 'padding-left': {
      if (
        name.startsWith('margin') &&
        setAnchorSize(
          style,
          camel(name) as AnchorSizeField,
          value,
          name === 'margin-left' || name === 'margin-right'
            ? 'width'
            : 'height',
          ctx,
        )
      ) {
        return;
      }
      let len = parseLength(value, ctx);
      if (len === null) return;
      if (name.startsWith('padding')) {
        if (!validPadding(len) && !belowNought(len)) return;
        len = nonNegativeLen(len, value);
        if (len === null) return;
      }
      (style as unknown as Record<string, unknown>)[camel(name)] = len;
      return;
    }

    // --- borders ------------------------------------------------------------
    case 'border':
    case 'border-top':
    case 'border-right':
    case 'border-bottom':
    case 'border-left': {
      applyBorderShorthand(style, name, value, ctx);
      return;
    }
    case 'border-width': {
      const parts = splitValue(value).map((p) => borderWidth(p, ctx));
      if (parts.some((p) => p === null)) return;
      const sides = fourSides(parts as number[]);
      style.borderTopWidth = sides[0];
      style.borderRightWidth = sides[1];
      style.borderBottomWidth = sides[2];
      style.borderLeftWidth = sides[3];
      return;
    }
    case 'border-style': {
      const parts = splitValue(value).map((p) => p.toLowerCase());
      if (!parts.every((p) => BORDER_STYLES.has(p))) return;
      const sides = fourSides(parts as BorderStyle[]);
      style.borderTopStyle = sides[0];
      style.borderRightStyle = sides[1];
      style.borderBottomStyle = sides[2];
      style.borderLeftStyle = sides[3];
      return;
    }
    case 'border-color': {
      const texts = splitValue(value);
      const parts = texts.map((p) => parseColor(p));
      if (parts.some((p) => p === null)) return;
      const sides = fourSides(parts as string[]);
      style.borderTopColor = sides[0];
      style.borderRightColor = sides[1];
      style.borderBottomColor = sides[2];
      style.borderLeftColor = sides[3];
      const sources = fourSides(
        texts.map((text, i) => keptColorText(text, parts[i] as string)),
      );
      style.borderTopColorSource = sources[0];
      style.borderRightColorSource = sources[1];
      style.borderBottomColorSource = sources[2];
      style.borderLeftColorSource = sources[3];
      return;
    }
    case 'border-top-width':
    case 'border-right-width':
    case 'border-bottom-width':
    case 'border-left-width': {
      const w = borderWidth(value, ctx);
      if (w !== null)
        (style as unknown as Record<string, unknown>)[camel(name)] = w;
      return;
    }
    case 'border-top-style':
    case 'border-right-style':
    case 'border-bottom-style':
    case 'border-left-style': {
      const v = value.toLowerCase();
      if (BORDER_STYLES.has(v))
        (style as unknown as Record<string, unknown>)[camel(name)] = v;
      return;
    }
    case 'border-top-left-radius':
    case 'border-top-right-radius':
    case 'border-bottom-right-radius':
    case 'border-bottom-left-radius': {
      // a radius, or a horizontal one and a vertical one
      const parts = splitValue(value).map((p) => radiusOf(p, ctx));
      if (!parts.length || parts.length > 2 || parts.includes(null)) return;
      const [x, y = x] = parts as Len[];
      setCorner(style, CORNERS.indexOf(name), x, y);
      return;
    }
    case 'outline': {
      // width, style and colour in any order, each reset where it is left
      // out, as `border`'s are
      let width = BORDER_WIDTH_KEYWORDS.medium * ctx.scale;
      let outline: ComputedStyle['outlineStyle'] = 'none';
      let color = 'currentColor';
      let source: string | null = 'auto';
      for (const part of splitValue(value)) {
        const v = part.toLowerCase();
        const kind = outlineStyleOf(v);
        if (kind) {
          outline = kind;
          continue;
        }
        const w = borderWidth(part, ctx);
        if (w !== null) {
          width = w;
          continue;
        }
        const c = outlineColorOf(part, ctx);
        if (c === null) return;
        color = c;
        source = outlineSourceOf(part, c);
      }
      style.outlineStyle = outline;
      style.outlineWidth = width;
      style.outlineColor = color;
      style.outlineColorSource = source;
      return;
    }
    case 'outline-style': {
      const kind = outlineStyleOf(value.trim().toLowerCase());
      if (kind) style.outlineStyle = kind;
      return;
    }
    case 'outline-width': {
      const w = borderWidth(value, ctx);
      if (w !== null) style.outlineWidth = w;
      return;
    }
    case 'outline-color': {
      // `invert` is the text's colour where a browser cannot invert
      const c = outlineColorOf(value, ctx);
      if (c === null) return;
      style.outlineColor = c;
      style.outlineColorSource = outlineSourceOf(value, c);
      return;
    }
    case 'outline-offset': {
      // snapped as a line width, its sign kept (csswg-drafts#12906), as
      // `outline-width` is: a 0.5px offset is a device pixel out, and a
      // 1.5px one is one
      if (value.trim().toLowerCase() === 'inset') {
        style.outlineOffset = OUTLINE_INSET;
        return;
      }
      const len = parseLength(value, ctx);
      if (typeof len === 'number') style.outlineOffset = snapOffset(len);
      return;
    }
    case 'column-rule':
    case 'row-rule':
    case 'rule':
    case 'column-rule-width':
    case 'row-rule-width':
    case 'rule-width':
    case 'column-rule-style':
    case 'row-rule-style':
    case 'rule-style':
    case 'column-rule-color':
    case 'row-rule-color':
    case 'rule-color':
    case 'column-rule-break':
    case 'row-rule-break':
    case 'rule-break':
    case 'column-rule-inset':
    case 'row-rule-inset':
    case 'rule-inset':
    case 'column-rule-visibility-items':
    case 'column-rule-inset-cap':
    case 'column-rule-inset-junction':
    case 'column-rule-inset-start':
    case 'column-rule-inset-end':
    case 'column-rule-inset-cap-start':
    case 'column-rule-inset-cap-end':
    case 'column-rule-inset-junction-start':
    case 'column-rule-inset-junction-end':
    case 'row-rule-visibility-items':
    case 'row-rule-inset-cap':
    case 'row-rule-inset-junction':
    case 'row-rule-inset-start':
    case 'row-rule-inset-end':
    case 'row-rule-inset-cap-start':
    case 'row-rule-inset-cap-end':
    case 'row-rule-inset-junction-start':
    case 'row-rule-inset-junction-end':
    case 'rule-visibility-items':
    case 'rule-inset-cap':
    case 'rule-inset-junction':
    case 'rule-inset-start':
    case 'rule-inset-end':
    case 'rule-inset-cap-start':
    case 'rule-inset-cap-end':
    case 'rule-inset-junction-start':
    case 'rule-inset-junction-end': {
      applyGapRule(style, name, value, ctx);
      return;
    }
    case 'rule-overlap': {
      const v = value.trim().toLowerCase();
      if (v === 'row-over-column' || v === 'column-over-row') {
        style.ruleOverlap = v;
      }
      return;
    }
    case 'box-shadow': {
      const shadows = parseBoxShadow(value, ctx);
      if (shadows !== undefined) style.boxShadow = shadows;
      return;
    }
    // the pen the glyphs' outlines are drawn with (Compat 4.2): a border's
    // width, but for the snapping, since a tenth of a pixel is a faint line
    case '-webkit-text-stroke-width': {
      const width = strokeWidth(value, ctx);
      if (width !== null) style.textStrokeWidth = width;
      return;
    }
    case '-webkit-text-stroke': {
      let width: number | null = null;
      let color: string | null = null;
      for (const word of splitValue(value)) {
        const w: number | null = width === null ? strokeWidth(word, ctx) : null;
        if (w !== null) {
          width = w;
          continue;
        }
        const c: string | null = color === null ? parseColor(word) : null;
        if (c === null) return;
        color = c;
      }
      if (width === null && color === null) return;
      style.textStrokeWidth = width ?? 0;
      style.textStrokeColor = color === 'currentColor' ? null : color;
      return;
    }
    case 'paint-order': {
      const order = value.trim().toLowerCase().split(/\s+/);
      const known = order.every((w) => /^(?:fill|stroke|markers)$/.test(w));
      if (order.join() !== 'normal' && !known) return;
      // what is not named comes after, in the order it is drawn
      style.textStrokeFirst =
        order.includes('stroke') &&
        !order.slice(0, order.indexOf('stroke')).includes('fill');
      return;
    }
    case 'text-shadow': {
      const shadows = parseBoxShadow(value, ctx, true);
      if (shadows !== undefined) style.textShadow = shadows;
      return;
    }
    case 'border-radius': {
      const radii = parseRadii(value, ctx);
      if (radii) [style.borderRadius, style.borderRadiusY] = radii;
      return;
    }
    case 'corner-shape':
    case 'corner-top-left-shape':
    case 'corner-top-right-shape':
    case 'corner-bottom-right-shape':
    case 'corner-bottom-left-shape':
    case 'corner-top-shape':
    case 'corner-right-shape':
    case 'corner-bottom-shape':
    case 'corner-left-shape': {
      const shapes = cornerShapesOf(name, value, style.cornerShape);
      if (shapes) style.cornerShape = shapes;
      return;
    }
    case 'border-shape': {
      const shape = parseBorderShape(value, ctx);
      if (shape !== undefined) style.borderShape = shape;
      return;
    }

    // --- background ---------------------------------------------------------
    case 'background': {
      applyBackgroundShorthand(style, value, ctx);
      return;
    }
    case 'background-image': {
      // one a layer; a bad url makes the declaration invalid, and it is
      // dropped
      const images: BackgroundImage[] = [];
      for (const part of splitCommas(value)) {
        const image = backgroundImageOf(part, ctx);
        if (image === undefined) return;
        images.push(image);
      }
      if (!images.length) return;
      const [first] = images;
      style.backgroundImage = urlImageOf(first);
      style.backgroundGradient = gradientOf(first);
      style.backgroundImages = images.length > 1 ? images : null;
      // its relative lengths as they compute, which only the cascade knows
      // (`image-text.ts`)
      const text = value.trim();
      style.backgroundImageText = /^none$/i.test(text)
        ? null
        : absoluteImageText(text, ctx);
      return;
    }
    case 'background-clip':
    case '-webkit-background-clip': {
      // `text` the first layer's alone, which paints through the text —
      // and with `border-area` through its border as well, in either order
      // (CSS Backgrounds 4, 2.1)
      const clips = layerValues(value, (part) => {
        const v = part.toLowerCase();
        if (v === 'text' || isBackgroundClip(v)) return v;
        const [a, b, more] = splitValue(v);
        return !more &&
          ((a === 'border-area' && b === 'text') ||
            (a === 'text' && b === 'border-area'))
          ? 'border-area text'
          : null;
      });
      if (!clips) return;
      style.backgroundClipText =
        clips[0] === 'text' || clips[0] === 'border-area text';
      const boxes = clips.map((c): BackgroundClip =>
        c === 'text'
          ? 'border-box'
          : c === 'border-area text'
            ? 'border-area'
            : (c as BackgroundClip),
      );
      style.backgroundClip = boxes[0];
      style.backgroundClips = boxes.length > 1 ? boxes : null;
      return;
    }
    case 'border-image':
    case 'mask-border':
    case '-webkit-mask-box-image': {
      const field = imageField(name);
      const image =
        field === 'maskBorder'
          ? readMaskBorder(value, ctx, name === '-webkit-mask-box-image')
          : readBorderImage(value, ctx);
      if (image) style[field] = image;
      return;
    }
    case 'border-image-source':
    case 'mask-border-source':
    case '-webkit-mask-box-image-source': {
      const field = imageField(name);
      const image = backgroundImageOf(value, ctx);
      if (image === undefined) return;
      // a mask's is asked for by CORS (CSS Masking 1, 6.1)
      const source =
        field === 'maskBorder' && image ? imageByCors(image) : image;
      const sourceText =
        source === null ? null : absoluteImageText(value.trim(), ctx);
      style[field] = { ...style[field], source, sourceText };
      return;
    }
    case 'border-image-slice':
    case 'mask-border-slice':
    case '-webkit-mask-box-image-slice': {
      const field = imageField(name);
      const slice = borderImageSlice(splitValue(value), ctx);
      if (slice) style[field] = { ...style[field], ...slice };
      return;
    }
    case 'border-image-width':
    case 'mask-border-width':
    case '-webkit-mask-box-image-width': {
      const field = imageField(name);
      const width = sidesOf(splitValue(value), (p) => imageWidthOf(p, ctx));
      if (width) style[field] = { ...style[field], width };
      return;
    }
    case 'border-image-outset':
    case 'mask-border-outset':
    case '-webkit-mask-box-image-outset': {
      const field = imageField(name);
      const outset = sidesOf(splitValue(value), (p) => imageOutsetOf(p, ctx));
      if (outset) style[field] = { ...style[field], outset };
      return;
    }
    case 'border-image-repeat':
    case 'mask-border-repeat':
    case '-webkit-mask-box-image-repeat': {
      const field = imageField(name);
      const repeat = imageRepeatOf(splitValue(value.toLowerCase()));
      if (repeat) style[field] = { ...style[field], repeat };
      return;
    }
    case 'mask-border-mode': {
      const mode = value.trim().toLowerCase();
      if (mode === 'alpha' || mode === 'luminance') {
        style.maskBorder = { ...style.maskBorder, mode };
      }
      return;
    }
    case 'background-origin': {
      const origins = layerValues(value, (part) => {
        const v = part.toLowerCase();
        return isVisualBox(v) ? v : null;
      });
      if (!origins) return;
      style.backgroundOrigin = origins[0];
      style.backgroundOrigins = origins.length > 1 ? origins : null;
      return;
    }
    case 'background-repeat': {
      const repeats = layerValues(value, (part) => {
        const words = splitValue(part.toLowerCase());
        return words.length <= 2 ? readRepeat(words) : null;
      });
      if (!repeats) return;
      style.backgroundRepeat = repeats[0];
      style.backgroundRepeats = repeats.length > 1 ? repeats : null;
      return;
    }
    case 'background-attachment': {
      const attachments = layerValues(value, (part) => {
        const v = part.toLowerCase();
        return v === 'scroll' || v === 'fixed' || v === 'local' ? v : null;
      });
      if (!attachments) return;
      style.backgroundAttachment = attachments[0];
      style.backgroundAttachments = attachments.length > 1 ? attachments : null;
      return;
    }
    case 'background-size': {
      const sizes = layerValues(value, (part) =>
        backgroundSizeOf(splitValue(part), ctx),
      );
      if (!sizes) return;
      style.backgroundSize = sizes[0];
      style.backgroundSizes = sizes;
      return;
    }
    case 'background-position': {
      const pairs = layerValues(value, (part) =>
        positionPair(splitValue(part), ctx, true),
      );
      if (!pairs) return;
      [style.backgroundPositionX, style.backgroundPositionY] = pairs[0];
      style.backgroundPositions = pairs;
      return;
    }
    // One axis of each layer's position (CSS Backgrounds 4, 2.4), the
    // other kept as it was: a list of one length is all layers', and one of
    // more replaces each layer's in turn, repeated as the positions are
    case 'background-position-x':
    case 'background-position-y': {
      const down = name === 'background-position-y';
      const offsets = layerValues(value, (part) =>
        axisPosition(splitValue(part), down, ctx),
      );
      if (!offsets) return;
      const was: [Len, Len][] = style.backgroundPositions ?? [
        [style.backgroundPositionX, style.backgroundPositionY],
      ];
      const count = Math.max(was.length, offsets.length);
      const pairs: [Len, Len][] = [];
      for (let i = 0; i < count; i += 1) {
        const [x, y] = was[i % was.length];
        const offset = offsets[i % offsets.length];
        pairs.push(down ? [x, offset] : [offset, y]);
      }
      const [cx, cy] = positionCountsOf(was);
      notePositionCounts(
        pairs,
        down ? cx : offsets.length,
        down ? offsets.length : cy,
      );
      [style.backgroundPositionX, style.backgroundPositionY] = pairs[0];
      style.backgroundPositions = pairs;
      return;
    }

    // --- masking --------------------------------------------------------------
    // Each `-webkit-` name is the same property's (Compatibility, 5): every
    // engine takes both, and a page writes both — Wikipedia's icons do.
    case 'mask':
    case '-webkit-mask':
    case 'mask-image':
    case '-webkit-mask-image':
    case 'mask-mode':
    case 'mask-repeat':
    case '-webkit-mask-repeat':
    case 'mask-size':
    case '-webkit-mask-size':
    case 'mask-position':
    case '-webkit-mask-position':
    case 'mask-origin':
    case '-webkit-mask-origin':
    case 'mask-clip':
    case '-webkit-mask-clip':
    case 'mask-composite':
    case '-webkit-mask-composite': {
      const mask = maskPropertyOf(style.mask, name, value, ctx);
      if (mask) {
        style.mask = mask;
        if (name === 'mask' || name === '-webkit-mask') {
          style.maskBorder = NO_MASK_BORDER;
        }
      }
      return;
    }

    // --- generated content --------------------------------------------------
    case 'content': {
      const parsed = parseContent(
        value,
        (text) => {
          const image = IMAGE_SET.test(text)
            ? imageSetOf(text, ctx)
            : backgroundImageOf(text, ctx);
          if (image === undefined) return undefined;
          const url = urlOf(image);
          return url === null ? null : { url, density: densityOf(image) };
        },
        (text) => listGradient(text, ctx),
        (text) => absoluteImageText(text, ctx),
      );
      if (parsed !== null) style.content = parsed;
      return;
    }
    case 'counter-reset':
    case 'counter-increment':
    case 'counter-set': {
      const reset = name === 'counter-reset';
      const increment = name === 'counter-increment';
      const written = counterIntegers(value, ctx);
      if (written === null) return;
      const parsed = parseCounterList(written, increment ? 1 : 0, reset);
      if (parsed === null) return;
      const list = parsed === 'none' ? null : parsed;
      if (reset) style.counterReset = list;
      else if (increment) style.counterIncrement = list;
      else style.counterSet = list;
      return;
    }
    case 'quotes': {
      const parsed = parseQuotes(value);
      if (parsed !== null) {
        style.quotes =
          parsed === 'match-parent' ? quotesOfParent(parent.quotes) : parsed;
      }
      return;
    }

    // --- text ---------------------------------------------------------------
    case 'font': {
      applyFontShorthand(style, parent, value, ctx);
      return;
    }
    case 'font-family': {
      // ntk's font matcher takes the CSS list and walks it, so the names pass
      // through rather than being resolved here — once every one is a name:
      // a string, or identifiers (CSS 2.1 15.3). `test!foo, Ahem` is no list,
      // and set Ahem.
      const names = readFamilies(value);
      if (!names) return;
      const list = joinFamilies(names);
      // A list that ends in no generic family ends in the document's own
      // font: where no face in the list matches, the text is set in the
      // user agent's default (CSS Fonts 4, 5.1), which for a browser is its
      // standard font and here is the one the document is set in. The text
      // engine's own answer for a name nothing has is its platform's pick,
      // Verdana under fontconfig: the Zen Garden's 216 sets its summary in
      // Montserrat alone, which no machine here has, and Chrome sets it in
      // Times where ours was Verdana, a fifth wider
      const last = names[names.length - 1];
      const generic =
        !last.quoted && GENERIC_FAMILY.has(last.name.toLowerCase());
      const fallback = generic ? null : (ctx.fallbackFamily?.() ?? null);
      const full =
        fallback && list ? `${list}, ${fallback}` : list || fallback || '';
      style.fontFamily = ctx.families
        ? ctx.families(full)
        : withoutQuotedGenerics(full);
      style.familyWritten = full;
      // the generic `monospace` alone — a browser's IsMonospace, which a
      // quoted 'monospace' is not — or the host's code face where the UA
      // sheet names it, which stands for that generic
      const code = list === ctx.codeFamily?.();
      style.genericMonospace =
        (generic && names.length === 1 && last.name === 'monospace') || code;
      style.fontFamilyText = code ? 'monospace' : value;
      return;
    }
    case 'font-size': {
      // No larger than 10,000 pixels, as Chrome keeps it: a text engine
      // handed a face at a size of millions shapes and caches glyphs that
      // size, and a nest of `larger`s gets there on its own
      const most = MAX_FONT_SIZE * ctx.scale;
      // the parent's, until `math-depth` is known (`mathFontScale`)
      if (value.trim().toLowerCase() === 'math') {
        style.fontSize = parent.fontSize;
        style.fontSizeBasis = fontSizeBasis('100%', parent.fontSizeBasis);
        style.fontSizeMath = true;
        return;
      }
      const kw = keywordFontSize(
        value,
        parent.fontSize,
        ctx.initial ? ctx.initial.fontSize * (ctx.zoom ?? 1) : ctx.rem,
      );
      if (kw !== null) {
        style.fontSize = Math.min(kw, most);
        style.fontSizeBasis = fontSizeBasis(value, parent.fontSizeBasis);
        style.fontSizeMath = false;
        return;
      }
      // `em` in a `font-size` is relative to the *parent's* size, not this
      // element's — the one place the unit context has to be overridden.
      // 0 is a size — the text takes no room, which is what a container of
      // inline-blocks sets to lose the spaces between them — and a negative
      // one is no size at all, so the declaration goes
      const len = parseLength(value, { ...ctx, em: parent.fontSize });
      let size =
        typeof len === 'number'
          ? len
          : len && typeof len === 'object'
            ? resolve(len, parent.fontSize)
            : -1;
      // what a math function comes to is held to the range, not refused by
      // it (CSS Values 4, 10.12): `calc(1em - 100px)` is a size of 0
      if (size < 0 && len !== null && MATH_FUNCTION.test(value.trim()))
        size = 0;
      if (size >= 0) {
        style.fontSize = Math.min(size, most);
        style.fontSizeBasis = fontSizeBasis(value, parent.fontSizeBasis);
        style.fontSizeMath = false;
      }
      return;
    }
    case '-rx-math-height':
    case '-rx-math-depth':
    case '-rx-math-lspace':
    case '-rx-math-rspace':
    case '-rx-math-voffset':
    case '-rx-math-minsize':
    case '-rx-math-maxsize':
    case '-rx-math-linethickness': {
      // a percentage is of what each is the default of, which only layout
      // knows (MathML Core, 3.2.4.2, 3.3.2, 3.3.6)
      const len = parseLength(value, ctx);
      if (len === null || len === AUTO) return;
      style.mathLengths = { ...style.mathLengths, [name.slice(9)]: len };
      return;
    }
    case 'math-depth': {
      // `auto-add` one more where the inherited `math-style` is compact,
      // `add(n)` n more, an integer itself (MathML Core, 4.5)
      const v = value.trim().toLowerCase();
      if (v === 'auto-add') {
        const compact =
          (parent.passiveInherited['math-style'] ?? 'normal') === 'compact';
        style.mathDepth = parent.mathDepth + (compact ? 1 : 0);
        return;
      }
      const add = /^add\((.*)\)$/s.exec(v);
      const text = (add ? add[1] : v).trim();
      // a calculation comes to the nearest integer, the greater of two (CSS
      // Values 4, 10.9)
      const n = /^[+-]?\d+$/.test(text)
        ? Number(text)
        : isMathFunction(text)
          ? mathNumberIn(text, ctx)
          : null;
      if (n === null || Number.isNaN(n)) return;
      style.mathDepth = clampDepth(
        Math.floor(n + 0.5) + (add ? parent.mathDepth : 0),
      );
      return;
    }
    case 'font-weight': {
      // a keyword, or a number from 1 to 1000; anything else is dropped,
      // and leaves the weight an earlier declaration gave (CSS Fonts 4,
      // 2.2), where it had been the parent's. A calculation is held to the
      // range rather than refused by it (CSS Values 4, 10.12), and a length
      // in one is the element's (`sign(1rem - 1px)`)
      const v = value.trim().toLowerCase();
      if (/^(?:normal|bold|bolder|lighter)$/.test(v)) {
        style.fontWeight = parseWeight(v, parent.fontWeight);
        return;
      }
      const math = isMathFunction(v);
      const n = math ? mathNumberIn(v, ctx) : parseNumber(v);
      if (n === null || (!math && (n < 1 || n > 1000))) return;
      style.fontWeight = Math.max(1, Math.min(1000, n));
      return;
    }
    case 'font-style': {
      const v = value.trim().toLowerCase();
      if (v === 'italic' || v === 'oblique' || v === 'normal') {
        style.fontStyle = v;
        style.fontStyleAngle = v === 'oblique' ? null : 0;
        return;
      }
      const angle = obliqueAngle(v, ctx);
      if (angle === null) return;
      // `oblique 0deg` is `normal` (CSS Fonts 4, 2.4)
      style.fontStyle = angle === 0 ? 'normal' : 'oblique';
      style.fontStyleAngle = angle;
      return;
    }
    case 'font-stretch': {
      const stretch = parseStretch(value, false, ctx);
      if (stretch !== null) style.fontStretch = stretch;
      return;
    }
    case 'line-height': {
      const v = value.toLowerCase();
      if (v === 'normal') {
        style.lineHeight = 'normal';
        style.lineHeightIsLength = false;
        return;
      }
      // none of it below nought, which drops the declaration (CSS 2.1
      // 10.8.1), but a calculation, which comes to nought (CSS Values 4,
      // 10.12)
      const math = isMathFunction(v);
      const n = parseNumber(value);
      if (n !== null) {
        if (n < 0 && !math) return;
        style.lineHeight = Math.max(0, n);
        style.lineHeightIsLength = false;
        return;
      }
      const len = parseLength(value, ctx);
      if (typeof len === 'number') {
        if (len < 0 && !math) return;
        style.lineHeight = Math.max(0, len);
        style.lineHeightIsLength = true;
      } else if (len && typeof len === 'object') {
        // a percentage of the element's own font size, the one it is
        // computed with (CSS 2.1 10.8.1), which `em` already is: not the
        // size in `style` as this declaration comes up, which a `font`
        // earlier in the same rule has just set to its own — `p { font:
        // 12px …; line-height: 100% }` under a `.lead { font-size: 16px }`
        // set sixteen-pixel text on twelve-pixel lines
        const px = resolve(len, ctx.em);
        if (px < 0 && !math) return;
        style.lineHeight = Math.max(0, px);
        style.lineHeightIsLength = true;
      } else if (math) {
        // a number with a length in it: `calc(10 + sign(2cqw - 10px) * 5)`
        // — a percentage being a length, of the font's size: `10% / 1px`
        const text = v.replace(
          /([+-]?(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?)%/g,
          (_, pct) => `${(Number(pct) * ctx.em) / 100 / ctx.scale}px`,
        );
        const n = mathNumberIn(text, ctx);
        const px = n ?? parseLength(text, ctx);
        if (typeof px !== 'number') return;
        style.lineHeight = Math.max(0, px);
        style.lineHeightIsLength = n === null;
      }
      return;
    }
    case 'text-align': {
      const v = value.toLowerCase();
      if (
        v === 'left' ||
        v === 'right' ||
        v === 'center' ||
        v === 'justify' ||
        v === 'start' ||
        v === 'end'
      ) {
        style.textAlign = v;
        style.alignBlocks = null;
        style.tableTextAlignSet = true;
        return;
      }
      // A header cell's, from the user agent sheet: centred where its
      // parent's is the initial value, and its parent's otherwise (HTML
      // 15.3.8), as Blink's `-internal-center` and Gecko's
      // `-moz-center-or-inherit` have it. Set `center`, a table set
      // `text-align: left` had its header row centred over a body at the
      // left: github.blog's
      if (v === '-internal-th-center') {
        const initial =
          parent.textAlign === 'start' && parent.alignBlocks === null;
        style.textAlign = initial ? 'center' : parent.textAlign;
        style.alignBlocks = initial ? null : parent.alignBlocks;
        return;
      }
      // the parent's, its `start` or `end` read in the parent's direction
      // and computed to the side that is there (CSS Text 3, 7.1)
      if (v === 'match-parent') {
        style.textAlign = sideInParent(parent.textAlign, parent, ctx);
        style.alignBlocks = parent.alignBlocks;
        style.tableTextAlignSet = true;
        return;
      }
      // every line justified, the last as well (CSS Text 3, 7.1)
      if (v === 'justify-all') {
        style.textAlign = 'justify';
        style.textAlignLast = 'justify';
        style.alignBlocks = null;
        style.tableTextAlignSet = true;
        return;
      }
      // the value HTML's alignment is given as, the blocks inside aligned
      // with the text — and which mail writes for itself
      const aligned = /^-(?:webkit|moz|khtml)-(left|right|center)$/.exec(v);
      if (aligned) {
        const side = aligned[1] as 'left' | 'right' | 'center';
        style.textAlign = side;
        style.alignBlocks = side;
        style.tableTextAlignSet = true;
      }
      return;
    }
    case 'text-align-last': {
      const v = value.toLowerCase();
      if (
        v === 'auto' ||
        v === 'left' ||
        v === 'right' ||
        v === 'center' ||
        v === 'justify' ||
        v === 'start' ||
        v === 'end'
      ) {
        style.textAlignLast = v;
      } else if (v === 'match-parent') {
        style.textAlignLast = sideInParent(parent.textAlignLast, parent, ctx);
      }
      return;
    }
    case 'text-justify': {
      const v = value.toLowerCase();
      if (
        v === 'auto' ||
        v === 'none' ||
        v === 'inter-word' ||
        v === 'inter-character'
      ) {
        style.textJustify = v;
      } else if (v === 'distribute') {
        style.textJustify = 'inter-character';
      }
      return;
    }
    case 'text-indent': {
      const read = textIndentParts(value);
      if (!read) return;
      const len = parseLength(read.length, ctx);
      if (len === null || len === AUTO) return;
      style.textIndent = len;
      style.textIndentHanging = read.hanging;
      style.textIndentEachLine = read.eachLine;
      return;
    }
    case 'word-space-transform': {
      const v = parseWordSpaceTransform(value);
      if (v !== undefined) style.wordSpaceTransform = v;
      return;
    }
    case 'text-autospace': {
      const v = parseTextAutospace(value);
      if (v !== undefined) style.textAutospace = v;
      return;
    }
    case 'text-combine-upright': {
      const v = value.trim().toLowerCase();
      const digits = /^digits(?:\s*(?=\+)|\s+|$)(.*)$/.exec(v);
      if (v === 'none' || v === 'all') style.textCombineUpright = v;
      else if (digits) {
        // an `<integer>` from 2 to 4, which a calculation of integers may
        // come to (WPT's text-combine-upright-parsing-invalid-002)
        const fraction = /\.\d|\de[-+\d]/.test(digits[1]);
        const n = digits[1] ? counterIntegers(digits[1].trim(), ctx) : '2';
        const count = /^\+?0*([234])$/.exec(n ?? '')?.[1];
        if (count && !fraction) style.textCombineUpright = `digits ${count}`;
      }
      return;
    }
    case 'text-autospace-size': {
      const n = parseNumber(value);
      if (n !== null && Number.isFinite(n)) style.textAutospaceSize = n;
      return;
    }
    case 'text-transform': {
      const v = parseTextTransform(value);
      if (v !== undefined) style.textTransform = v;
      return;
    }
    case 'letter-spacing':
    case 'word-spacing': {
      const letter = name === 'letter-spacing';
      let fixed: number;
      let pct = 0;
      if (value.toLowerCase() === 'normal') fixed = 0;
      else {
        const len = parseLength(value, ctx);
        if (typeof len === 'number') fixed = len;
        else if (len && isPct(len)) {
          // a percentage of the font size, as `em` is (CSS Text 4): `200%`
          // was dropped, where it is twice the letter's size apart. What is
          // inherited is the percentage, which a child of another size
          // comes to its own length of (`settleSpacing`)
          fixed = resolve(len, 0);
          pct = resolve(len, 1) - fixed || NOUGHT_PERCENT;
        } else return;
      }
      const used = spacingIn(fixed, pct, ctx.em);
      if (letter) {
        style.letterSpacing = used;
        style.letterSpacingPct = pct;
        style.letterSpacingFixed = fixed;
      } else {
        style.wordSpacing = used;
        style.wordSpacingPct = pct;
        style.wordSpacingFixed = fixed;
      }
      return;
    }
    case 'font-variant-numeric':
    case 'font-variant-caps':
    case 'font-variant-ligatures':
    case 'font-variant-position': {
      const kind = name.slice('font-variant-'.length) as VariantKind;
      const variant = parseFontVariant(value, kind);
      if (variant) Object.assign(style, variant);
      return;
    }
    case 'font-variant': {
      applyVariantShorthand(style, value);
      return;
    }
    case 'font-size-adjust':
    case 'font-variation-settings':
    case 'font-optical-sizing':
    case 'font-language-override':
    case 'font-variant-east-asian':
    case 'font-variant-alternates':
    case 'font-variant-emoji': {
      const { bit, initial } = UNSAID_FONT[name];
      const v = value.trim().toLowerCase();
      const text = v === initial ? null : unsaidText(name, value, ctx);
      if (v !== initial && text === null) return;
      if (text === null) style.fontUnsaid &= ~bit;
      else style.fontUnsaid |= bit;
      style.fontUnsaidText = withUnsaid(style.fontUnsaidText, name, text);
      if (name === 'font-size-adjust') {
        style.fontSizeAdjust = v === initial ? null : sizeAdjustOf(v, ctx);
      }
      if (name === 'font-variation-settings') {
        style.fontVariationSettings =
          text === null ? null : variationSettingsOf(text);
      }
      if (name === 'font-variant-east-asian') {
        style.fontVariantEastAsian = eastAsianFeatures(v);
      } else if (name === 'font-variant-alternates') {
        style.fontVariantAlternates =
          v === 'normal' ? '' : alternatesText(value);
      }
      return;
    }
    case 'font-kerning': {
      const v = value.trim().toLowerCase();
      if (v === 'auto') style.fontKerning = '';
      else if (v === 'normal') style.fontKerning = 'kern=1';
      else if (v === 'none') style.fontKerning = 'kern=0';
      return;
    }
    case 'font-feature-settings': {
      const settings = parseFeatureSettings(value, ctx);
      if (settings !== null) style.fontFeatureSettings = settings;
      return;
    }
    case 'tab-size':
    case '-moz-tab-size': {
      // a number of spaces, or a length; neither below nought, and one a
      // math function comes to clamped there (CSS Values 4, 10.12)
      const v = value.trim();
      if (/^[+]?(\d+\.?\d*|\.\d+)$/.test(v)) {
        style.tabSize = Number(v);
        style.tabSizeIsLength = false;
        return;
      }
      const math = /^[a-z-]+\(/i.test(v);
      const spaces = math ? parseMathNumberWith(v, lengthIn(ctx)) : null;
      if (spaces !== null) {
        style.tabSize = Math.max(0, spaces);
        style.tabSizeIsLength = false;
        return;
      }
      const len = parseLength(v, ctx);
      if (typeof len === 'number' && (len >= 0 || math)) {
        style.tabSize = Math.max(0, len);
        style.tabSizeIsLength = true;
      }
      return;
    }
    case 'white-space': {
      // its three longhands' keywords (`white-space.ts`), `white-space-trim`
      // one that does not inherit (`_openTrim` in layout/boxes.ts);
      // `preserve-spaces` keeps the spaces as `preserve` does
      const parts = parseWhiteSpace(value);
      if (!parts) return;
      const collapse =
        parts.collapse === 'collapse' || parts.collapse === 'preserve-breaks'
          ? parts.collapse
          : 'preserve';
      style.whiteSpace = whiteSpaceOf(collapse, parts.wrap);
      // `pre-wrap` whose spaces take room at a line's end rather than
      // hanging past it (`breakSpaces`)
      style.breakSpaces = parts.collapse === 'break-spaces';
      if (parts.trims.length) {
        const trims = parts.trims.join(' ');
        style.passive = { ...style.passive, 'white-space-trim': trims };
      } else if (style.passive['white-space-trim'] !== undefined) {
        const passive = { ...style.passive };
        delete passive['white-space-trim'];
        style.passive = passive;
      }
      return;
    }
    // a word is cut inside itself only where the style says it may be:
    // `anywhere` as `break-word` is
    case 'overflow-wrap':
    case 'word-wrap': {
      const v = value.trim().toLowerCase();
      if (v === 'normal') style.overflowWrap = 'normal';
      else if (v === 'break-word' || v === 'anywhere') style.overflowWrap = v;
      return;
    }
    case 'line-break': {
      const v = value.trim().toLowerCase();
      if (
        v === 'auto' ||
        v === 'loose' ||
        v === 'normal' ||
        v === 'strict' ||
        v === 'anywhere'
      ) {
        style.lineBreakAnywhere = v === 'anywhere';
        style.lineBreak = v === 'anywhere' ? 'auto' : v;
      }
      return;
    }
    case 'word-break': {
      const v = value.trim().toLowerCase();
      if (
        v === 'normal' ||
        v === 'break-all' ||
        v === 'keep-all' ||
        v === 'break-word' ||
        v === 'auto-phrase'
      ) {
        style.wordBreak = v;
      }
      return;
    }
    // CSS Text 4 splits `white-space` into what it keeps of the white space
    // and whether its lines wrap; each longhand changes its half of it
    case 'white-space-collapse': {
      const v = value.trim().toLowerCase();
      const collapse =
        v === 'collapse'
          ? 'collapse'
          : v === 'preserve' || v === 'break-spaces' || v === 'preserve-spaces'
            ? 'preserve'
            : v === 'preserve-breaks'
              ? 'preserve-breaks'
              : null;
      if (collapse) {
        style.whiteSpace = whiteSpaceOf(collapse, wrapsIn(style.whiteSpace));
        style.breakSpaces = v === 'break-spaces';
      }
      return;
    }
    case 'text-wrap':
    case 'text-wrap-mode':
    case 'text-wrap-style': {
      // `text-wrap` is both, and resets the one it leaves out: Tailwind 4
      // writes `text-nowrap` and `text-balance` in it
      let wrap: boolean | null = null;
      let kind: ComputedStyle['textWrapStyle'] | null = null;
      for (const word of splitValue(value.toLowerCase())) {
        const mode = word === 'wrap' || word === 'nowrap';
        const styled =
          word === 'auto' ||
          word === 'balance' ||
          word === 'pretty' ||
          word === 'stable';
        if (mode && wrap === null && name !== 'text-wrap-style') {
          wrap = word === 'wrap';
        } else if (styled && kind === null && name !== 'text-wrap-mode') {
          // `stable` lays lines out as `auto` does here, a line at a time,
          // and is kept to be read back (CSS Text 4, 6.1)
          kind = word as ComputedStyle['textWrapStyle'];
        } else return;
      }
      if (wrap === null && kind === null) return;
      if (name === 'text-wrap') {
        wrap ??= true;
        kind ??= 'auto';
      }
      if (wrap !== null) {
        style.whiteSpace = whiteSpaceOf(COLLAPSE_OF[style.whiteSpace], wrap);
      }
      if (kind !== null) style.textWrapStyle = kind;
      return;
    }
    case 'direction': {
      const v = value.toLowerCase();
      if (v === 'ltr' || v === 'rtl') style.direction = v;
      return;
    }
    case 'writing-mode': {
      const mode = WRITING_MODES[value.toLowerCase()];
      if (mode) style.writingMode = mode;
      return;
    }
    case 'text-orientation': {
      const v = value.toLowerCase();
      if (v === 'mixed' || v === 'upright' || v === 'sideways') {
        style.textOrientation = v;
      } else if (v === 'sideways-right') style.textOrientation = 'sideways';
      return;
    }
    case 'unicode-bidi': {
      const v = value.trim().toLowerCase();
      if (
        v === 'normal' ||
        v === 'embed' ||
        v === 'isolate' ||
        v === 'bidi-override' ||
        v === 'isolate-override' ||
        v === 'plaintext'
      ) {
        style.unicodeBidi = v;
      }
      return;
    }
    case 'text-decoration':
    case 'text-decoration-line': {
      // Read whole before any of it is taken: a word the property does not
      // know, one given twice, or `none` beside a line makes the declaration
      // invalid, and it is ignored (CSS 2.1 4.2) — `underline overline
      // line-through diagonal` draws nothing, where it drew a line-through.
      const lines: string[] = [];
      let none = false;
      let color: string | null = null;
      let decorationStyle: ComputedStyle['textDecorationStyle'] | null = null;
      let thickness: { px: number; pct: number } | null | undefined;
      let thicknessFromFont = false;
      for (const part of splitValue(value)) {
        const v = part.toLowerCase();
        if (LINE_KEYWORDS.has(v)) {
          if (none || lines.includes(v)) return;
          lines.push(v);
          continue;
        }
        if (v === 'none' || ERROR_LINES.has(v)) {
          // each the whole of the value
          if (none || lines.length) return;
          none = true;
          if (v !== 'none') lines.push(v);
          continue;
        }
        if (name !== 'text-decoration') return;
        const c = parseColor(part);
        if (c) {
          if (color !== null) return;
          color = c;
        } else if (DECORATION_STYLES.has(v)) {
          if (decorationStyle !== null) return;
          decorationStyle = v as ComputedStyle['textDecorationStyle'];
        } else {
          const t = decorationLength(part, ctx, 'from-font');
          if (t === undefined || thickness !== undefined) return;
          thickness = t;
          thicknessFromFont = v === 'from-font';
        }
      }
      if (!none && !lines.length && name === 'text-decoration-line') return;
      style.textDecorationLine = lines.length ? lines.join(' ') : 'none';
      if (name === 'text-decoration') {
        // a shorthand: what it does not name goes back to its initial value
        style.textDecorationColor = color;
        style.textDecorationStyle = decorationStyle ?? 'solid';
        style.textDecorationThickness = thickness?.px ?? null;
        style.textDecorationThicknessPct =
          thickness?.pct ?? (thicknessFromFont ? THICKNESS_FROM_FONT : 0);
      }
      return;
    }
    case 'text-decoration-thickness': {
      const thickness = decorationLength(value, ctx, 'from-font');
      if (thickness !== undefined) {
        style.textDecorationThickness = thickness?.px ?? null;
        style.textDecorationThicknessPct =
          thickness?.pct ??
          (value.trim().toLowerCase() === 'from-font'
            ? THICKNESS_FROM_FONT
            : 0);
      }
      return;
    }
    case 'text-decoration-inset': {
      const inset = parseDecorationInset(value, ctx);
      if (inset === 'auto') {
        // with the length it runs from, of the thickness the element has
        style.textDecorationInset = autoInset(usedThickness(style), ctx.scale);
      } else if (inset !== undefined) style.textDecorationInset = inset;
      return;
    }
    case 'text-box-trim': {
      const trim = parseTextBoxTrim(value);
      if (trim !== undefined) style.textBoxTrim = trim;
      return;
    }
    case 'text-box-edge': {
      const edge = parseTextBoxEdge(value);
      if (edge !== undefined) style.textBoxEdge = edge;
      return;
    }
    case 'text-box': {
      const box = parseTextBox(value);
      if (box !== undefined) {
        style.textBoxTrim = box.trim;
        style.textBoxEdge = box.edge;
      }
      return;
    }
    case 'text-underline-offset': {
      const offset = decorationLength(value, ctx);
      if (offset !== undefined) {
        style.textUnderlineOffset = offset?.px ?? null;
        style.textUnderlineOffsetPct = offset?.pct ?? 0;
      }
      return;
    }
    case 'text-decoration-style': {
      const v = value.toLowerCase();
      if (DECORATION_STYLES.has(v)) {
        style.textDecorationStyle = v as ComputedStyle['textDecorationStyle'];
      }
      return;
    }
    case 'cursor': {
      // its images are none this loads, so the keyword is what shows
      // (`cursorKeyword`); a hot spot's calculation is worked out, a length
      // in it the element's (WPT's css-ui/cursor-calc-hotspot)
      const read = parseCursor(value);
      if (!read) return;
      const items: string[] = [];
      for (const { image, spot } of read.images) {
        const at = (spot ?? []).map(
          (word) => parseNumber(word) ?? mathNumberIn(word, ctx),
        );
        if (at.includes(null)) return;
        items.push([image, ...at].join(' '));
      }
      style.cursor = [...items, read.keyword].join(', ');
      return;
    }
    case 'user-select': {
      const v = value.trim().toLowerCase();
      if (USER_SELECT.has(v))
        style.userSelect = v as ComputedStyle['userSelect'];
      return;
    }
    case 'pointer-events': {
      // `none`, or one of the values SVG gives it, which are `auto` on
      // anything that is not SVG's to draw
      const v = value.trim().toLowerCase();
      if (v !== 'none' && !POINTER_EVENTS.has(v)) return;
      style.pointerEvents = v === 'none' ? v : 'auto';
      svgPointerEvents(style, v === 'none' || v === 'auto' ? undefined : v);
      return;
    }
    case 'fill':
    case 'stroke': {
      const paint = svgPaint(value);
      if (paint !== null) style[name] = paint;
      return;
    }
    // what an `<svg>` drawing inherits besides its paint, kept as written
    // for the drawing to read (`SVG_INHERITED`)
    case 'stroke-width':
    case 'stroke-dasharray':
    case 'stroke-dashoffset':
    case 'stroke-linecap':
    case 'stroke-linejoin':
    case 'stroke-miterlimit':
    case 'stroke-opacity':
    case 'fill-opacity':
    case 'fill-rule': {
      const v = value.trim();
      if (!v || /[;{}]/.test(v)) return;
      // a length with math or a relative unit in it is the pixels it comes
      // to, as its computed value is, in the CSS pixels of the drawing; a
      // number or a percentage is the drawing's to read
      const length = (part: string): string => {
        if (!/[a-z(]/i.test(part) || /^[\d.+-]+px$/i.test(part)) return part;
        const px = parseLength(part, ctx);
        return typeof px === 'number'
          ? `${Math.round((px / ctx.scale) * 1e4) / 1e4}px`
          : part;
      };
      style[SVG_INHERITED[name]] =
        name === 'stroke-width' || name === 'stroke-dashoffset'
          ? length(v)
          : name === 'stroke-dasharray'
            ? splitValue(v.replace(/,/g, ' ')).map(length).join(' ')
            : v;
      return;
    }

    // --- lists --------------------------------------------------------------
    case 'list-style': {
      // a type, a position and an image, each at most once and in any
      // order, and each left out reset (CSS 2.1 12.5.1); a `none` is
      // whichever of the type and the image is not otherwise given, both
      // where neither is, and a third thing where both are, which is
      // nothing and makes the declaration invalid
      let type: string | null = null;
      let position: ComputedStyle['listStylePosition'] | null = null;
      let image: UrlImage | GradientImage | null | undefined;
      let nones = 0;
      for (const part of splitValue(value)) {
        const v = part.toLowerCase();
        if (v === 'inside' || v === 'outside') {
          if (position) return;
          position = v;
        } else if (v === 'none') nones += 1;
        else if (IMAGE_SET.test(v)) {
          // what it chose, where that is a url's image: a gradient is one
          // this draws no marker as
          const set = imageSetOf(part, ctx);
          if (image !== undefined || set === undefined) return;
          image = urlImageOf(set);
        } else if (v.startsWith('cross-fade(')) {
          const fade = backgroundImageOf(part, ctx);
          if (image !== undefined || typeof fade !== 'string') return;
          image = fade;
        } else if (v.startsWith('url(') || IMAGE_FUNCTION.test(v)) {
          if (image !== undefined) return;
          image = v.startsWith('url(')
            ? (parseUrl(part) ?? null)
            : listGradient(part, ctx);
        } else {
          if (type !== null) return;
          type = parseListStyleType(part);
          if (type === null) return;
        }
      }
      if (nones > 2) return;
      if (nones === 2 && (type !== null || image !== undefined)) return;
      if (nones === 1) {
        if (type !== null && image !== undefined) return;
        if (type === null) type = 'none';
        else image = null;
      }
      if (nones === 2) {
        type = 'none';
        image = null;
      }
      style.listStyleType = type ?? 'disc';
      style.listStylePosition = position ?? 'outside';
      style.listStyleImage = image ?? null;
      return;
    }
    case 'list-style-image': {
      const v = value.trim();
      if (v.toLowerCase() === 'none') style.listStyleImage = null;
      else if (/^image\(/i.test(v)) {
        // a colour's image, which has no size of its own, as a gradient's
        const image = imageFunctionOf(v);
        if (image && typeof image === 'object' && 'kind' in image) {
          style.listStyleImage = { gradient: image, text: v };
        }
      } else if (IMAGE_SET.test(v)) {
        const set = imageSetOf(v, ctx);
        if (set !== undefined) style.listStyleImage = urlImageOf(set);
      } else if (/^cross-fade\(/i.test(v)) {
        const fade = backgroundImageOf(v, ctx);
        if (typeof fade === 'string') style.listStyleImage = fade;
      } else if (IMAGE_FUNCTION.test(v.toLowerCase())) {
        // a gradient, drawn as an image of no size of its own (CSS Lists 3,
        // 3.1); any other image function, none this draws a marker as
        style.listStyleImage = listGradient(v, ctx);
      } else if (/^url\(/i.test(v)) {
        const url = parseUrl(v);
        if (url !== undefined) style.listStyleImage = url;
      }
      return;
    }
    case 'list-style-type': {
      const type = parseListStyleType(value);
      if (type !== null) style.listStyleType = type;
      return;
    }
    case 'list-style-position': {
      const v = value.toLowerCase();
      if (v === 'inside' || v === 'outside') style.listStylePosition = v;
      return;
    }

    // --- flex ---------------------------------------------------------------
    case 'flex-direction': {
      const v = value.toLowerCase();
      if (
        v === 'row' ||
        v === 'row-reverse' ||
        v === 'column' ||
        v === 'column-reverse'
      ) {
        style.flexDirection = v;
      }
      return;
    }
    case 'flex-wrap': {
      const wrap = flexWrapOf(splitValue(value.toLowerCase()));
      if (wrap) [style.flexWrap, style.flexBalance] = wrap;
      return;
    }
    case 'flex-flow': {
      // a shorthand is one declaration, and sets what it leaves out
      const parts = splitValue(value.toLowerCase());
      const direction = parts.filter((p) => FLEX_DIRECTIONS.has(p));
      const words = parts.filter((p) => !FLEX_DIRECTIONS.has(p));
      if (direction.length > 1) return;
      const wrap = words.length ? flexWrapOf(words) : ['nowrap', false];
      if (!wrap) return;
      style.flexDirection = (direction[0] ??
        'row') as ComputedStyle['flexDirection'];
      [style.flexWrap, style.flexBalance] = wrap as [
        ComputedStyle['flexWrap'],
        boolean,
      ];
      return;
    }
    case 'justify-content': {
      const text = alignmentText(name, value);
      if (text === null) return;
      style.justifyContentText = text;
      const v = justifyKeyword(text);
      if (v) style.justifyContent = v;
      return;
    }
    case 'align-items': {
      const text = alignmentText(name, value);
      if (text === null) return;
      style.alignItemsText = text;
      const v = text === 'normal' ? 'normal' : alignKeyword(text);
      if (v) style.alignItems = v as ComputedStyle['alignItems'];
      return;
    }
    case 'align-self': {
      const text = alignmentText(name, value);
      if (text === null) return;
      style.alignSelfText = text;
      if (text === 'auto' || text === 'normal') {
        style.alignSelf = text;
        style.alignAnchorCenter = false;
        return;
      }
      if (text === 'anchor-center') {
        style.alignSelf = 'center';
        style.alignAnchorCenter = true;
        return;
      }
      const v = alignKeyword(text);
      if (v) {
        style.alignSelf = v as ComputedStyle['alignSelf'];
        style.alignAnchorCenter = false;
      }
      return;
    }
    case 'align-content': {
      const text = alignmentText(name, value);
      if (text === null) return;
      style.alignContentText = text;
      // `normal` is `stretch` in a flex and a grid container, the only
      // boxes it moves anything in (CSS Box Alignment 3, 5.1); `start` and
      // `end` are the box's own edges, and stay those
      const plain = overflowAligned(text);
      const v =
        text === 'normal'
          ? 'stretch'
          : plain === 'start' || plain === 'end'
            ? plain
            : alignKeyword(text);
      if (v) style.alignContent = v as ComputedStyle['alignContent'];
      return;
    }
    case 'flex': {
      applyFlexShorthand(style, value, ctx);
      return;
    }
    case 'flex-grow':
    case 'flex-shrink': {
      const n = flexFactorOf(value, ctx);
      if (n !== null) {
        if (name === 'flex-grow') style.flexGrow = n;
        else style.flexShrink = n;
      }
      return;
    }
    case 'flex-basis': {
      if (CALC_SIZE.test(value)) {
        const calc = calcSizeOf(value, name, ctx);
        if (!calc) return;
        style.flexBasisSize = calc.sized;
        style.flexBasisKeyword =
          calc.keyword === 'content' ? null : calc.keyword;
        style.flexBasis =
          calc.len ?? (calc.keyword === 'content' ? 'content' : AUTO);
        return;
      }
      const basis = flexBasisOf(value, ctx);
      if (basis) setFlexBasis(style, basis);
      return;
    }
    case 'reading-order':
    case 'order': {
      // an integer (CSS Flexbox 5.4), which a calculation is rounded to and
      // kept to the 32 bits Blink holds one in: Tailwind's `order-first` is
      // `calc(-infinity)`
      const v = value.trim();
      const n = /^[+-]?\d+$/.test(v)
        ? Number(v)
        : isMathFunction(v)
          ? parseMathNumberWith(v.toLowerCase(), lengthIn(ctx), LARGEST_INTEGER)
          : null;
      if (n === null) return;
      style[name === 'order' ? 'order' : 'readingOrder'] = Math.min(
        LARGEST_INTEGER,
        Math.max(-LARGEST_INTEGER - 1, Math.round(n)),
      );
      return;
    }
    case 'gap':
    case 'row-gap':
    case 'column-gap':
    // the names CSS Grid 1 first gave them, which browsers still read
    case 'grid-gap':
    case 'grid-row-gap':
    case 'grid-column-gap': {
      const which = name.replace(/^grid-/, '');
      // a length or a percentage, not below nought, or `normal`, which is
      // nought outside columns of text
      const gap = (part: string | undefined): Len | null => {
        if (part === undefined) return null;
        if (part.toLowerCase() === 'normal') return 0;
        const len = nonNegativeLen(parseLength(part, ctx), part);
        if (typeof len === 'number') return len;
        return len !== null && isPct(len) && !(len.pct < 0) ? len : null;
      };
      const parts = splitValue(value);
      if (!parts.length || parts.length > (which === 'gap' ? 2 : 1)) return;
      const row = gap(parts[0]);
      const col = parts.length > 1 ? gap(parts[1]) : row;
      if (row === null || col === null) return;
      if (which !== 'column-gap') {
        style.rowGap = row;
        style.rowGapNormal = parts[0].toLowerCase() === 'normal';
      }
      if (which !== 'row-gap') {
        style.columnGap = col;
        const word = parts[parts.length - 1].toLowerCase();
        style.columnGapNormal = word === 'normal';
      }
      return;
    }
    case 'grid-template-columns':
    case 'grid-template-rows': {
      const template =
        value.toLowerCase() === 'none' ? null : parseGridTemplate(value, ctx);
      if (template === undefined) return;
      if (name === 'grid-template-columns') style.gridColumns = template;
      else style.gridRows = template;
      return;
    }
    case 'grid-template-areas': {
      if (value.trim().toLowerCase() === 'none') {
        style.gridAreas = null;
        return;
      }
      const parts = trackParts(value);
      if (!parts?.length || !parts.every((p) => /^["']/.test(p))) return;
      const areas = parseAreas(parts);
      if (areas) style.gridAreas = areas;
      return;
    }
    case 'grid-auto-flow': {
      const words = value.trim().toLowerCase().split(/\s+/);
      const dense = words.includes('dense');
      const axis = words.filter((w) => w !== 'dense');
      if (
        axis.length > 1 ||
        words.length > 2 ||
        (axis.length && axis[0] !== 'row' && axis[0] !== 'column') ||
        (!dense && !axis.length)
      ) {
        return;
      }
      const flow = axis[0] ?? 'row';
      style.gridAutoFlow = dense
        ? flow === 'row'
          ? 'row dense'
          : 'column dense'
        : (flow as 'row' | 'column');
      return;
    }
    case 'grid-lanes-direction': {
      const direction = lanesDirection(value);
      if (direction !== null) style.gridLanesDirection = direction;
      return;
    }
    case 'grid-lanes-pack': {
      const v = value.trim().toLowerCase();
      if (v === 'normal' || v === 'dense') style.gridLanesPack = v;
      return;
    }
    case 'fit-tolerance': {
      const v = value.trim().toLowerCase();
      if (v === 'normal' || v === 'infinite') {
        style.fitTolerance = v;
        return;
      }
      if (/\s/.test(v) && !/^[a-z-]*\(/.test(v)) return;
      const len = parseLength(v, ctx);
      if (len === null || len === AUTO) return;
      // a length below nought is refused as written, and a calculation that
      // comes to one is nought (CSS Values 4, 10.12)
      if (typeof len === 'number') {
        if (len < 0 && !/\(/.test(v)) return;
        style.fitTolerance = Math.max(0, len);
      } else if (!(len.pct < 0 && len.px === undefined)) {
        style.fitTolerance = len;
      }
      return;
    }
    case 'grid-lanes': {
      // a track list, with an area string, for the axis the direction
      // names, and the direction, `column` where it is not given (CSS Grid
      // 3); `none` alone sets the templates back to theirs
      const lanes = lanesShorthand(value, ctx);
      if (!lanes) return;
      style.gridColumns = lanes.columns;
      style.gridRows = lanes.rows;
      style.gridAreas = lanes.areas;
      style.gridLanesDirection = lanes.direction;
      return;
    }
    case 'grid-auto-rows':
    case 'grid-auto-columns': {
      // a list of track sizes, which the implicit tracks take in turn; the
      // layout takes the first, and the computed value all of them
      const parts = splitValue(value);
      const written: WrittenTrack[] = [];
      for (const part of parts) {
        const track = parseGridTrack(part, ctx);
        if (!track) return;
        written.push({ track, form: trackForm(part) });
      }
      if (!written.length) return;
      const kept =
        written.length === 1 && written[0].track === AUTO_TRACK
          ? null
          : written;
      if (name === 'grid-auto-rows') {
        style.gridAutoRows = written[0].track;
        style.gridAutoRowsWritten = kept;
      } else {
        style.gridAutoColumns = written[0].track;
        style.gridAutoColumnsWritten = kept;
      }
      return;
    }
    case 'grid-template': {
      // rows, a slash and columns, or `none` (CSS Grid 1, 7.4)
      if (value.trim().toLowerCase() === 'none') {
        style.gridRows = null;
        style.gridColumns = null;
        style.gridAreas = null;
        return;
      }
      const template = parseTemplateShorthand(value, ctx);
      if (!template) return;
      style.gridRows = template.rows;
      style.gridColumns = template.columns;
      style.gridAreas = template.areas;
      return;
    }
    case 'grid': {
      // a template, or one axis's template and the other's `auto-flow`
      // tracks (7.8); every longhand it does not name back to its initial
      const parts = splitTopLevelSlash(value);
      const flows = (part: string | undefined) =>
        part !== undefined && /(^|\s)auto-flow(\s|$)/i.test(part);
      // the `auto-flow` axis's implicit tracks, as written, null for
      // `auto`, or undefined for none
      const autoTracks = (part: string): WrittenTrack[] | null | undefined => {
        const words = splitValue(part).filter(
          (w) => !/^(auto-flow|dense)$/i.test(w),
        );
        if (!words.length) return null;
        const written: WrittenTrack[] = [];
        for (const word of words) {
          const track = parseGridTrack(word, ctx);
          if (!track) return undefined;
          written.push({ track, form: trackForm(word) });
        }
        return written;
      };
      const dense = (part: string) => /(^|\s)dense(\s|$)/i.test(part);
      const axis = (part: string): GridTemplate | null | undefined =>
        part.trim().toLowerCase() === 'none'
          ? null
          : parseGridTemplate(part, ctx);
      if (parts.length === 2 && flows(parts[0])) {
        const rows = autoTracks(parts[0]);
        const columns = axis(parts[1]);
        if (rows === undefined || columns === undefined) return;
        style.gridRows = null;
        style.gridColumns = columns;
        style.gridAreas = null;
        style.gridAutoRows = rows?.[0].track ?? AUTO_TRACK;
        style.gridAutoRowsWritten = rows;
        style.gridAutoColumns = AUTO_TRACK;
        style.gridAutoColumnsWritten = null;
        style.gridAutoFlow = dense(parts[0]) ? 'row dense' : 'row';
        return;
      }
      if (parts.length === 2 && flows(parts[1])) {
        const rows = axis(parts[0]);
        const columns = autoTracks(parts[1]);
        if (rows === undefined || columns === undefined) return;
        style.gridRows = rows;
        style.gridColumns = null;
        style.gridAreas = null;
        style.gridAutoRows = AUTO_TRACK;
        style.gridAutoRowsWritten = null;
        style.gridAutoColumns = columns?.[0].track ?? AUTO_TRACK;
        style.gridAutoColumnsWritten = columns;
        style.gridAutoFlow = dense(parts[1]) ? 'column dense' : 'column';
        return;
      }
      const none = value.trim().toLowerCase() === 'none';
      const template = none ? null : parseTemplateShorthand(value, ctx);
      if (!none && !template) return;
      style.gridRows = template?.rows ?? null;
      style.gridColumns = template?.columns ?? null;
      style.gridAreas = template?.areas ?? null;
      style.gridAutoRows = AUTO_TRACK;
      style.gridAutoRowsWritten = null;
      style.gridAutoColumns = AUTO_TRACK;
      style.gridAutoColumnsWritten = null;
      style.gridAutoFlow = 'row';
      return;
    }
    case 'grid-column':
    case 'grid-row': {
      // an end left out is the start where the start is a name, and auto
      // where it is not (8.4)
      const parts = splitTopLevelSlash(value);
      const start = parseGridLine(parts[0], ctx);
      const end =
        parts.length > 1 ? parseGridLine(parts[1], ctx) : named(start);
      if (start === undefined || end === undefined || parts.length > 2) return;
      if (name === 'grid-column') {
        style.gridColumnStart = start;
        style.gridColumnEnd = end;
      } else {
        style.gridRowStart = start;
        style.gridRowEnd = end;
      }
      return;
    }
    case 'grid-area': {
      // the lines left out copy a name: the column start the row start's,
      // and each end its start's (8.4)
      const parts = splitTopLevelSlash(value).map((part) =>
        parseGridLine(part, ctx),
      );
      if (parts.length > 4 || parts.some((p) => p === undefined)) return;
      const rowStart = parts[0] ?? null;
      const columnStart = parts.length > 1 ? parts[1]! : named(rowStart);
      style.gridRowStart = rowStart;
      style.gridColumnStart = columnStart;
      style.gridRowEnd = parts.length > 2 ? parts[2]! : named(rowStart);
      style.gridColumnEnd = parts.length > 3 ? parts[3]! : named(columnStart);
      return;
    }
    case 'grid-column-start':
    case 'grid-column-end':
    case 'grid-row-start':
    case 'grid-row-end': {
      const line = parseGridLine(value, ctx);
      if (line === undefined) return;
      (style as unknown as Record<string, unknown>)[camel(name)] = line;
      return;
    }
    case 'justify-items':
    case 'justify-self': {
      const text = alignmentText(name, value);
      if (text === null) return;
      if (name === 'justify-items') style.justifyItemsText = text;
      else style.justifySelfText = text;
      if (text === 'anchor-center') {
        style.justifySelf = 'center';
        style.justifyAnchorCenter = true;
        return;
      }
      // a first baseline lays an item out as its fallback, `start`, does
      // (CSS Box Alignment 3, 4.2), and moves it by its baseline where the
      // grid shares one along its columns (`alignColumnBaselines`), which
      // reads the text; a last one is `end`, as `alignKeyword` has it
      const keyword =
        text === 'legacy'
          ? 'normal'
          : text === 'auto' || text === 'normal' || text === 'stretch'
            ? text
            : text === 'baseline'
              ? 'flex-start'
              : alignKeyword(text);
      if (
        keyword === 'auto' ||
        keyword === 'normal' ||
        keyword === 'stretch' ||
        keyword === 'flex-start' ||
        keyword === 'flex-end' ||
        keyword === 'center'
      ) {
        if (name === 'justify-items' && keyword !== 'auto') {
          style.justifyItems = keyword;
        } else if (name === 'justify-self') {
          style.justifySelf = keyword;
          style.justifyAnchorCenter = false;
        }
      }
      return;
    }
    case 'place-content':
    case 'place-items':
    case 'place-self': {
      const place = PLACE_LONGHANDS[name];
      const halves = placeHalves(place, value);
      if (!halves) return;
      applyDeclaration(style, parent, place[0], halves[0], ctx);
      applyDeclaration(style, parent, place[1], halves[1], ctx);
      return;
    }

    // --- tables -------------------------------------------------------------
    case 'border-collapse': {
      const v = value.toLowerCase();
      if (v === 'collapse' || v === 'separate') style.borderCollapse = v;
      return;
    }
    case 'caption-side': {
      const v = value.toLowerCase();
      if (v === 'top' || v === 'bottom') style.captionSide = v;
      return;
    }
    case 'empty-cells': {
      const v = value.trim().toLowerCase();
      if (v === 'show' || v === 'hide') style.emptyCells = v;
      return;
    }
    case 'border-spacing': {
      // one length for both, or the columns' and then the rows' (CSS 2.1
      // 17.6.1), never negative
      const parts = splitValue(value);
      if (parts.length < 1 || parts.length > 2) return;
      // a math function that comes to less is clamped to the range, where
      // a negative length is refused (CSS Values 4, 10.12)
      const spacing = (part: string): number | null => {
        const len = parseLength(part, ctx);
        if (typeof len !== 'number') return null;
        if (len < 0) return MATH_FUNCTION.test(part.trim()) ? 0 : null;
        return len;
      };
      const x = spacing(parts[0]);
      const y = parts.length > 1 ? spacing(parts[1]) : x;
      if (x === null || y === null) return;
      style.borderSpacing = x;
      style.borderSpacingY = y;
      return;
    }
    case 'table-layout': {
      const v = value.toLowerCase();
      if (v === 'fixed' || v === 'auto') style.tableLayout = v;
      return;
    }
    default:
      return;
  }
}

/** `-webkit-box-pack` and `-webkit-box-align`, as `justify-content` and
 *  `align-items` say them. */
const BOX_PACK = new Map<string, ComputedStyle['justifyContent']>([
  ['start', 'flex-start'],
  ['end', 'flex-end'],
  ['center', 'center'],
  ['justify', 'space-between'],
]);
const BOX_ALIGN = new Map<string, ComputedStyle['alignItems']>([
  ['start', 'flex-start'],
  ['end', 'flex-end'],
  ['center', 'center'],
  ['baseline', 'baseline'],
  ['stretch', 'stretch'],
]);

const DISPLAYS = new Set<string>([
  'none',
  'block',
  'inline',
  'inline-block',
  'list-item',
  'flex',
  'inline-flex',
  'table',
  'inline-table',
  'table-row',
  'table-row-group',
  'table-header-group',
  'table-footer-group',
  'table-cell',
  'table-caption',
  'table-column',
  'table-column-group',
  'contents',
]);

/** What a box is inside, which an outer display can stand beside. */
const INNER_DISPLAYS = new Set([
  'flow',
  'flow-root',
  'flex',
  'grid',
  'grid-lanes',
  'table',
]);

/** A list item that makes a formatting context of its own, as
 *  `oneDisplay` names it: a `list-item` whose style says `flowRoot`. */
const FLOW_ROOT_ITEM = 'flow-root list-item';

/** An inline list item that makes a formatting context of its own: an
 *  inline block to the box tree whose style says `flowRoot`, as no other
 *  inline block's does (`isItemStyle`). Refused, it stayed inline, and took
 *  no `::first-letter` (WPT's css-pseudo/first-letter-exclude-inline-
 *  marker). */
const INLINE_FLOW_ROOT_ITEM = 'inline flow-root list-item';

/** An inline list item in the flow it is in: an inline box to the box tree
 *  whose style says `flowRoot`, as no other inline box's does. */
const INLINE_ITEM = 'inline list-item';

/** Whether a style's `display` is a list item's, which counts and has a
 *  marker: `list-item`, a formatting context of its own or none, the inline
 *  block an `inline flow-root list-item` is laid out as, or the inline box
 *  an `inline list-item` is. */
export function isItemStyle(style: ComputedStyle): boolean {
  return (
    style.display === 'list-item' ||
    (style.flowRoot &&
      (style.display === 'inline-block' || style.display === 'inline'))
  );
}

/** Whether a list item's marker is inside it, at the start of its content:
 *  where `list-style-position` says so, and in an inline box whatever it
 *  says, which has no outside for one (CSS Lists 3, 3.4). */
export function marksInside(style: ComputedStyle): boolean {
  return style.listStylePosition === 'inside' || style.display === 'inline';
}

/** A `math-depth` in the range Blink keeps it in, past which no script
 *  could be told from the one before it anyway. */
function clampDepth(depth: number): number {
  return Math.max(-512, Math.min(512, depth));
}

/** The `display` values whose inner display is `math`, as what the box tree
 *  makes of them (`ComputedStyle.math`). */
const MATH_DISPLAYS = new Map<string, Display>([
  ['math', 'inline-block'],
  ['inline math', 'inline-block'],
  ['math inline', 'inline-block'],
  ['block math', 'block'],
  ['math block', 'block'],
]);

/**
 * `display`'s words as the one keyword that says the same (CSS Display 3,
 * 2.1): an outer display and an inner one, in either order, and `list-item`
 * beside them, so `inline flex` is `inline-flex` and `flow` is `block`.
 * pdf.js's toolbar is written so, and every group in it was a block. A value
 * of one keyword is itself, and what is no display comes back to be refused.
 */
function oneDisplay(value: string): string {
  if (value === 'flow') return 'block';
  if (!/\s/.test(value)) return value;
  let outer = '';
  let inner = '';
  let item = false;
  for (const word of value.split(/\s+/)) {
    if (word === 'block' || word === 'inline') {
      if (outer) return value;
      outer = word;
    } else if (word === 'list-item') {
      if (item) return value;
      item = true;
    } else if (INNER_DISPLAYS.has(word)) {
      if (inner) return value;
      inner = word;
    } else return value;
  }
  // a list item may be the root of a flow of its own (2.3)
  if (item) {
    if (outer === 'inline') {
      if (inner === '' || inner === 'flow') return INLINE_ITEM;
      return inner === 'flow-root' ? INLINE_FLOW_ROOT_ITEM : value;
    }
    if (inner === '' || inner === 'flow') return 'list-item';
    return inner === 'flow-root' ? FLOW_ROOT_ITEM : value;
  }
  if (!inner || inner === 'flow') return outer;
  if (outer !== 'inline') return inner;
  return inner === 'flow-root' ? 'inline-block' : `inline-${inner}`;
}

/** `text-decoration-line`'s lines. `blink` is one a user agent may leave
 *  undrawn (CSS 2.1 16.3.1), and this one does. */
const LINE_KEYWORDS = new Set([
  'underline',
  'overline',
  'line-through',
  'blink',
]);

/** The lines a user agent marks an error with (CSS Text Decoration 4, 2.1),
 *  each in a colour of its own, which `text-decoration-color` does not
 *  change: a wavy underline, as Chromium draws them. */
const ERROR_LINES: ReadonlyMap<string, string> = new Map([
  ['spelling-error', '#ff0000'],
  ['grammar-error', '#008000'],
]);

const DECORATION_STYLES = new Set([
  'solid',
  'double',
  'dotted',
  'dashed',
  'wavy',
]);

function overflowKeyword(
  v: string | undefined,
): ComputedStyle['overflowX'] | null {
  const s = (v ?? '').toLowerCase();
  if (
    s === 'visible' ||
    s === 'hidden' ||
    s === 'scroll' ||
    s === 'auto' ||
    s === 'clip'
  ) {
    return s;
  }
  // the legacy alias of `auto`, which it computes to (CSS Overflow 3, 3.1)
  return s === 'overlay' ? 'auto' : null;
}

/** A `container-type` value as the type it computes to, or null where it
 *  is none: `normal`, or `size` or `inline-size` — either beside
 *  `scroll-state`, which no query here reads. */
export function containerTypeOf(value: string): {
  type: ComputedStyle['containerType'];
  scroll: boolean;
  anchored: boolean;
} | null {
  const words = value.trim().toLowerCase().split(/\s+/);
  if (words.length === 1 && words[0] === 'normal') {
    return { type: 'normal', scroll: false, anchored: false };
  }
  let type: ComputedStyle['containerType'] = 'normal';
  let scroll = false;
  let anchored = false;
  for (const word of words) {
    if (word === 'scroll-state' && !scroll) scroll = true;
    else if (word === 'anchored' && !anchored) anchored = true;
    else if ((word === 'size' || word === 'inline-size') && type === 'normal') {
      type = word;
    } else return null;
  }
  return { type, scroll, anchored };
}

/**
 * One inset from a value: a length, or an `anchor()`, which is kept by
 * side (`anchorInsets`) with the inset its fallback — `auto` where it has
 * none. A value that is neither leaves the inset as it was.
 */
function setInset(
  style: ComputedStyle,
  side: InsetSide,
  value: string,
  ctx: UnitContext,
): void {
  // an `anchor-size()` with no `anchor()` beside it, which is a length
  if (
    !/(?<![\w-])anchor\(/i.test(value) &&
    setAnchorSize(
      style,
      side,
      value,
      side === 'left' || side === 'right' ? 'width' : 'height',
      ctx,
    )
  ) {
    if (style.anchorInsets?.[side]) {
      const { [side]: _gone, ...rest } = style.anchorInsets;
      style.anchorInsets = Object.keys(rest).length ? rest : null;
    }
    return;
  }
  if (readsAnchor(value)) {
    // the call alone, or a math function with calls among its terms —
    // `calc(anchor(bottom) + 8px)` — which comes to what it is with each
    // call's fallback until layout has the anchors
    const ref: AnchorInset | null =
      parseAnchor(value, ctx) ?? parseAnchorMath<AnchorRef>(value, ctx, null);
    if (!ref) return;
    style[side] =
      'calls' in ref
        ? (anchorMathValue(
            ref,
            ref.calls.map(() => null),
          ) ?? AUTO)
        : (ref.fallback ??
          (ref.nested ? nestedValue(ref.nested) : null) ??
          AUTO);
    style.anchorInsets = { ...style.anchorInsets, [side]: ref };
    return;
  }
  const len = parseLength(value, ctx);
  if (len === null) return;
  style[side] = len;
  if (style.anchorInsets?.[side]) {
    const { [side]: _gone, ...rest } = style.anchorInsets;
    style.anchorInsets = Object.keys(rest).length ? rest : null;
  }
}

/** The fields an `anchor-size()` may be written in (CSS Anchor
 *  Positioning 1, 5.1): the sizes, the least and greatest ones, the
 *  insets and the margins. */
export type AnchorSizeField =
  | 'width'
  | 'height'
  | 'minWidth'
  | 'minHeight'
  | 'maxWidth'
  | 'maxHeight'
  | 'top'
  | 'right'
  | 'bottom'
  | 'left'
  | 'marginTop'
  | 'marginRight'
  | 'marginBottom'
  | 'marginLeft';

const ANCHOR_SIZE = /(?<![\w-])anchor-size\(/i;

const MARGIN_SIDES = [
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
] as const;

/** What a field is where an `anchor-size()` in it has no anchor and no
 *  fallback: invalid at computed-value time, so its initial value. */
export const ANCHOR_SIZE_UNSET: Record<AnchorSizeField, Len | 'none'> = {
  width: AUTO,
  height: AUTO,
  minWidth: AUTO,
  minHeight: AUTO,
  maxWidth: 'none',
  maxHeight: 'none',
  top: AUTO,
  right: AUTO,
  bottom: AUTO,
  left: AUTO,
  marginTop: 0,
  marginRight: 0,
  marginBottom: 0,
  marginLeft: 0,
};

/**
 * A field from a value with an `anchor-size()` in it (CSS Anchor
 * Positioning 1, 5.1): the call, alone or in a math function with
 * `axis` the size it reads where it names none, kept by the field
 * (`anchorSizes`) with the field its fallback, which layout replaces for
 * an anchored box. True where the value had one — a value whose call does
 * not parse is dropped — and false for any other value, which clears what
 * was kept for the field.
 */
/** Whether a size property takes a value that is no `calc-size()` and no
 *  anchor size: a content size's keyword, a length or percentage that is
 *  not negative (`auto` but for a limit), or a limit's `none`. */
function takesSize(value: string, ctx: UnitContext, limit: boolean): boolean {
  if (stretchArgument(value, ctx) !== null) return true;
  if (contentSizeOf(value, ctx)) return true;
  if (limit && value.trim().toLowerCase() === 'none') return true;
  const len = nonNegativeLen(parseLength(value, ctx), value);
  // a limit is no `auto`
  return len !== null && !(limit && len === AUTO);
}

function setAnchorSize(
  style: ComputedStyle,
  field: AnchorSizeField,
  value: string,
  axis: 'width' | 'height',
  ctx: UnitContext,
): boolean {
  if (!ANCHOR_SIZE.test(value)) {
    if (style.anchorSizes?.[field]) {
      const { [field]: _gone, ...rest } = style.anchorSizes;
      style.anchorSizes = Object.keys(rest).length ? rest : null;
    }
    return false;
  }
  const ref: AnchorSize | null =
    parseAnchorSize(value, axis, ctx) ??
    parseAnchorMath<AnchorSizeRef>(value, ctx, axis);
  if (!ref) return true;
  const unset = ANCHOR_SIZE_UNSET[field];
  const fallback =
    'calls' in ref
      ? anchorMathValue(
          ref,
          ref.calls.map(() => null),
        )
      : (ref.fallback ?? (ref.nested ? nestedValue(ref.nested) : null));
  (style as unknown as Record<string, unknown>)[field] = fallback ?? unset;
  style.anchorSizes = { ...style.anchorSizes, [field]: ref };
  return true;
}

/** A `container-name` value as the names it gives, one space between, ''
 *  for `none`; null where it is none. */
export function containerNamesOf(value: string): string | null {
  const words = value.trim().split(/\s+/);
  if (words.length === 1 && words[0].toLowerCase() === 'none') return '';
  for (const word of words) {
    // an identifier, a dashed one among them (CSS Values 4, 4.2)
    if (!/^(?:--|-?[_a-zA-Z\u0080-\uffff])[\w\u0080-\uffff-]*$/.test(word)) {
      return null;
    }
    if (!validName(word)) return null;
  }
  return words.join(' ');
}

/**
 * What `container-type` makes of an element (CSS Conditional 5, 3.1): a
 * size container is size-contained in the axes it answers for —
 * `inline-size` in the inline one, `size` in both — and style-contained,
 * and its box is a formatting context of its own (`establishesBFC`). It
 * is not layout-contained: what is positioned inside it is placed against
 * whatever it would be without it, as in Chrome.
 */
export function settleContainer(style: ComputedStyle): void {
  // an anchored container is style-contained as a size one is (CSS Anchor
  // Positioning 2): what counts in it counts nothing outside it
  if (style.anchoredContainer) style.contain |= CONTAIN_STYLE;
  if (style.containerType === 'normal') return;
  style.contain |= CONTAIN_STYLE;
  if (style.containerType === 'size') {
    style.contain = (style.contain & ~CONTAIN_INLINE_SIZE) | CONTAIN_SIZE;
  } else if (!(style.contain & CONTAIN_SIZE)) {
    style.contain |= CONTAIN_INLINE_SIZE;
  }
}

/** `contain`'s containments (CSS Containment 2, 3). */
/** A view transition's scope's style, by what its rules make it without the
 *  containment and the size the transition holds it to, which a page is not
 *  told of (`Cascade.transitionScopes`). */
export const SCOPE_READS = new WeakMap<ComputedStyle, ComputedStyle>();
/** `ComputedStyle.viewTransitionNameTree` where a rule said `none`, which a
 *  transition's scope is not named over. */
export const SAID_NONE = {};

export const CONTAIN_SIZE = 1;
export const CONTAIN_INLINE_SIZE = 2;
export const CONTAIN_LAYOUT = 4;
export const CONTAIN_STYLE = 8;
export const CONTAIN_PAINT = 16;

/** A `contain` value as its bits, or null where it is none: `strict` and
 *  `content` are shorthands, and the rest a set of the five, `size` and
 *  `inline-size` not both. */
function containOf(value: string): number | null {
  const words = value.trim().toLowerCase().split(/\s+/);
  if (words.length === 1) {
    if (words[0] === 'none') return 0;
    if (words[0] === 'strict') {
      return CONTAIN_SIZE | CONTAIN_LAYOUT | CONTAIN_STYLE | CONTAIN_PAINT;
    }
    if (words[0] === 'content') {
      return CONTAIN_LAYOUT | CONTAIN_STYLE | CONTAIN_PAINT;
    }
  }
  let bits = 0;
  for (const word of words) {
    const bit =
      word === 'size'
        ? CONTAIN_SIZE
        : word === 'inline-size'
          ? CONTAIN_INLINE_SIZE
          : word === 'layout'
            ? CONTAIN_LAYOUT
            : word === 'style'
              ? CONTAIN_STYLE
              : word === 'paint'
                ? CONTAIN_PAINT
                : 0;
    if (!bit || bits & bit) return null;
    bits |= bit;
  }
  if (bits & CONTAIN_SIZE && bits & CONTAIN_INLINE_SIZE) return null;
  return bits;
}

/** `will-change`'s bits (`WILL_CHANGES`): a stacking context, on any box. */
export const WILL_STACK = 1;
/** A stacking context, on a box a transform applies to: not an inline box
 *  (CSS Transforms 1, the transformable element). */
export const WILL_STACK_BOX = 2;
/** A stacking context, where `z-index` applies: a positioned box, or a
 *  flex or a grid item (CSS 2.1 9.9.1, CSS Flexbox 5.4). */
export const WILL_STACK_Z = 4;
/** The containing block of the absolute boxes in it, on any box. */
export const WILL_HOLD_ABSOLUTE = 8;
/** The containing block of the fixed boxes in it, and so of the absolute
 *  ones, on any box. */
export const WILL_HOLD_FIXED = 16;
/** …on a box a transform applies to. */
export const WILL_HOLD_FIXED_BOX = 32;
/** A stacking context, and the containing block of the fixed boxes in it,
 *  on a box containment applies to (`contained`). */
export const WILL_CONTAIN = 64;
/** A backdrop root (Filter Effects 2, 3.1), what a `backdrop-filter` in it is
 *  run over nothing outside of. */
export const WILL_BACKDROP = 128;

const TRANSFORMING = WILL_STACK_BOX | WILL_HOLD_FIXED_BOX;
const ROOTING = WILL_STACK | WILL_BACKDROP;
const FILTERING = ROOTING | WILL_HOLD_FIXED;

/** `mix-blend-mode`'s keywords (CSS Compositing 1, 3.2; 2, 3.1). */
const BLEND_MODES = new Set([
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
  'plus-darker',
  'plus-lighter',
]);

/**
 * What naming a property in `will-change` makes of an element: what a value
 * of the property other than its initial one would make of it (CSS Will
 * Change 1, 2) — a stacking context, the containing block of the absolute
 * boxes in it, of the fixed ones as well — on the boxes the property
 * applies to. A name not here is a property no value of which does any of
 * it, or no property at all, and makes nothing.
 */
const WILL_CHANGES: Record<string, number> = {
  opacity: ROOTING,
  'clip-path': ROOTING,
  '-webkit-clip-path': ROOTING,
  mask: ROOTING,
  'mask-image': ROOTING,
  'mask-border': ROOTING,
  'mask-border-source': ROOTING,
  '-webkit-mask': ROOTING,
  '-webkit-mask-image': ROOTING,
  '-webkit-mask-box-image': ROOTING,
  'mix-blend-mode': ROOTING,
  'view-transition-name': ROOTING,
  // as `isolation: isolate` makes one here (`stacksLayers`)
  isolation: WILL_STACK_BOX,
  // `fixed` and `sticky` make a stacking context, and every value but
  // `static` a containing block of absolute boxes — not of fixed ones
  position: WILL_STACK | WILL_HOLD_ABSOLUTE,
  'z-index': WILL_STACK_Z,
  // a filter applies to an inline box as well, and holds what is fixed in
  // it (CSS Filter Effects 1, 2; 2 again for `backdrop-filter`)
  filter: FILTERING,
  '-webkit-filter': FILTERING,
  'backdrop-filter': FILTERING,
  '-webkit-backdrop-filter': FILTERING,
  transform: TRANSFORMING,
  '-webkit-transform': TRANSFORMING,
  translate: TRANSFORMING,
  rotate: TRANSFORMING,
  scale: TRANSFORMING,
  perspective: TRANSFORMING,
  '-webkit-perspective': TRANSFORMING,
  'transform-style': TRANSFORMING,
  '-webkit-transform-style': TRANSFORMING,
  'offset-path': TRANSFORMING,
  contain: WILL_CONTAIN,
};

/** What naming `property` in `will-change` makes of an element, or what an
 *  animation of it does while it runs (`Cascade._computeStyle`). */
export function willChangeOf(property: string): number {
  return WILL_CHANGES[property] ?? 0;
}

/** The names `will-change` takes as no property (CSS Will Change 1, 2): its
 *  own keywords, and what a `<custom-ident>` is never. */
const NOT_PROPERTIES = new Set([
  'will-change',
  'none',
  'all',
  'auto',
  'default',
  'initial',
  'inherit',
  'unset',
  'revert',
  'revert-layer',
  'revert-rule',
]);

/** A `will-change` value as its bits: `auto` is none of them, and a list
 *  of `scroll-position`, `contents` and property names what the names
 *  make of the element (`willChangeOf`); null where it is no value. */
function parseWillChange(value: string): number | null {
  const v = value.trim().toLowerCase();
  if (v === 'auto') return 0;
  let bits = 0;
  for (const part of v.split(',')) {
    const name = part.trim();
    if (!/^(?:--|-?[a-z_\u0080-￿])[a-z0-9_\-\u0080-￿]*$/.test(name)) {
      return null;
    }
    if (NOT_PROPERTIES.has(name)) return null;
    bits |= willChangeOf(name);
  }
  return bits;
}

/**
 * The two axes' `overflow` as they compute together (CSS Overflow 3, 3.1):
 * `visible` and `clip` hold beside each other, and beside a value that
 * makes the box a scroll container, `visible` is `auto` and `clip` is
 * `hidden`.
 */
/**
 * The containment `content-visibility` brings with it (CSS Containment 2,
 * 4): `auto` layout, style and paint containment — and size containment
 * where the box is not on screen, which a document laid out whole never
 * tells — and `hidden` all four.
 */
export function settleContentVisibility(
  style: ComputedStyle,
  /** Whether an `auto` element is not relevant to the user, and so skips
   *  what it holds as `hidden` does. */
  autoSkipped = false,
): void {
  // what an earlier settling added is taken back first: a transition of
  // `content-visibility` settles it again (`Cascade._computeStyle`)
  style.contain &= ~style.containFromVisibility;
  const skips =
    style.contentVisibility === 'hidden' ||
    (style.contentVisibility === 'auto' && autoSkipped);
  let bits = 0;
  if (style.contentVisibility !== 'visible') {
    bits = CONTAIN_LAYOUT | CONTAIN_STYLE | CONTAIN_PAINT;
  }
  if (skips) bits |= CONTAIN_SIZE;
  style.containFromVisibility = bits & ~style.contain;
  style.contain |= bits;
  style.skipsContents = skips;
  // and `auto` keeps the size it was last laid out at, as though its
  // `contain-intrinsic-size` said `auto` both ways (CSS Containment 2, 4.1;
  // csswg-drafts#8407): what it skips off screen keeps its size
  if (style.contentVisibility === 'auto') {
    style.containIntrinsicAutoWidth = true;
    style.containIntrinsicAutoHeight = true;
    INTRINSIC_AUTO.seen = true;
  }
  if (skips) style.contain &= ~CONTAIN_INLINE_SIZE;
}

/**
 * `align-items: normal` and `align-self: normal`, settled once the cascade
 * knows what the box and its parent are. In a grid `normal` stretches an
 * item only where it has neither a natural size nor a ratio, and `stretch`
 * stretches every item (CSS Grid 1, 6.2; CSS Box Alignment 3, 6.1), so the
 * grid keeps the two apart; everywhere else `normal` is `stretch`, and a
 * flex box reads nothing new. Unread, `normal` was dropped, and a grid could
 * not tell an unset `align-items` from `stretch`: an image under an explicit
 * `stretch` kept the height its ratio gave it.
 */
export function settleAlign(
  style: ComputedStyle,
  parent: ComputedStyle | null,
): void {
  if (style.alignItems === 'normal' && !style.grid) {
    style.alignItems = 'stretch';
  }
  if (style.alignSelf === 'normal' && !parent?.grid) {
    style.alignSelf = 'stretch';
  }
  // the one `justify-items` a box takes from its parent unasked (CSS Box
  // Alignment 3, 6.4)
  if (
    style.justifyItemsText === 'legacy' &&
    parent?.justifyItemsText.startsWith('legacy ')
  ) {
    style.justifyItemsText = parent.justifyItemsText;
  }
}

/** `letter-spacing` and `word-spacing` with a percentage in them come to
 *  that much of the element's own font size, the inherited ones as well
 *  (CSS Text 4, 7.2, 7.3): a `small` under `letter-spacing: 10%` is spaced
 *  by a tenth of its own size, not of its parent's. */
export function settleSpacing(style: ComputedStyle): void {
  if (style.letterSpacingPct) {
    style.letterSpacing = spacingIn(
      style.letterSpacingFixed,
      style.letterSpacingPct,
      style.fontSize,
    );
  }
  if (style.wordSpacingPct) {
    style.wordSpacing = spacingIn(
      style.wordSpacingFixed,
      style.wordSpacingPct,
      style.fontSize,
    );
  }
}

/** A spacing of a length and a share of the font: nothing at all of `0%`,
 *  since a spacing that is not 0 takes a text's ligatures. */
function spacingIn(fixed: number, pct: number, em: number): number {
  return pct === NOUGHT_PERCENT ? fixed : fixed + pct * em;
}

export function settleOverflow(style: ComputedStyle): void {
  const x = style.overflowX;
  const y = style.overflowY;
  const scrollsX = x !== 'visible' && x !== 'clip';
  const scrollsY = y !== 'visible' && y !== 'clip';
  if (scrollsX === scrollsY) return;
  const clipped = scrollsX ? y === 'clip' : x === 'clip';
  if (scrollsX) style.overflowY = y === 'visible' ? 'auto' : 'hidden';
  else style.overflowX = x === 'visible' ? 'auto' : 'hidden';
  if (clipped) CLIPPED_AXIS.set(style, scrollsX ? 'y' : 'x');
}

/** The axis a scroll container's style was written to `clip` on, which
 *  computes to `hidden` beside one that scrolls (`settleOverflow`). */
const CLIPPED_AXIS = new WeakMap<ComputedStyle, 'x' | 'y'>();

/** Note the axis a style clips on for its copy turned a quarter, whose
 *  axes are the other way round. */
export function turnClippedAxis(from: ComputedStyle, to: ComputedStyle): void {
  const axis = CLIPPED_AXIS.get(from);
  if (axis) CLIPPED_AXIS.set(to, axis === 'x' ? 'y' : 'x');
}

/**
 * Whether a scroll container scrolls along an axis, as what it does to its
 * automatic least size there (CSS Flexbox 1, 4.5; CSS Grid 1, 6.6) and to
 * its baseline (CSS Box Alignment 3, 9.2) goes by, and an anonymous scroll
 * or view timeline looking for its source (CSS Scroll-driven Animations 1,
 * 2.2.1): its `overflow` there is neither `visible` nor `clip`, as it was
 * written. One clipped on that axis and scrolled on the other is a
 * single-axis scroll container, which the lookup passes over.
 */
export function scrollsAlong(style: ComputedStyle, axis: 'x' | 'y'): boolean {
  const v = axis === 'x' ? style.overflowX : style.overflowY;
  return v !== 'visible' && v !== 'clip' && CLIPPED_AXIS.get(style) !== axis;
}

/** A `<visual-box>` (CSS Box 4): the edge of a box a property names. */
export type VisualBox = 'border-box' | 'padding-box' | 'content-box';

function isVisualBox(v: string): v is VisualBox {
  return v === 'border-box' || v === 'padding-box' || v === 'content-box';
}

/** Where a background layer is painted: inside one of the box's edges, or
 *  `border-area`, in what its border paints (CSS Backgrounds 4, 2.1). */
export type BackgroundClip = VisualBox | 'border-area';

function isBackgroundClip(v: string): v is BackgroundClip {
  return v === 'border-area' || isVisualBox(v);
}

/**
 * Whether a box is a scroll container: its `overflow` is neither `visible`
 * nor `clip`. `clip` cuts what overflows as `hidden` does, but makes no
 * formatting context and keeps a flex or grid item's automatic minimum
 * (CSS Overflow 3, 3.1) — so only this asks it apart from `hidden`.
 */
export function scrolls(style: ComputedStyle): boolean {
  const x = style.overflowX;
  const y = style.overflowY;
  return (x !== 'visible' && x !== 'clip') || (y !== 'visible' && y !== 'clip');
}

/** Whether a style's default anchor is its box's implicit anchor element
 *  (CSS Anchor Positioning 1, `position-anchor`): `auto`'s, and
 *  `normal`'s where it has a `position-area`, which is `none` without. */
export function anchorsImplicitly(style: ComputedStyle): boolean {
  if (style.positionAnchor !== null) return false;
  const text = style.positionAnchorText;
  return text === 'auto' || (text === 'normal' && style.positionArea !== null);
}

/** What an alignment property takes beside `normal`, as Blink has them
 *  (CSS Box Alignment 3). */
const SELF_POSITIONS: ReadonlySet<string> = new Set([
  'center',
  'start',
  'end',
  'self-start',
  'self-end',
  'flex-start',
  'flex-end',
  'flow-start',
  'flow-end',
]);
const CONTENT_POSITIONS: ReadonlySet<string> = new Set([
  'center',
  'start',
  'end',
  'flex-start',
  'flex-end',
  'flow-start',
  'flow-end',
]);
const CONTENT_DISTRIBUTIONS: ReadonlySet<string> = new Set([
  'space-between',
  'space-around',
  'space-evenly',
]);

/**
 * An alignment property's value as `getComputedStyle` reads it, in the
 * words and the order Chrome does, or null for what the property does not
 * take. `justify-content` takes no baseline. `align-content` takes a last
 * one, as CSS Box Alignment 3 has it and Firefox and Safari, where Chrome
 * takes the first alone. An element
 * lays out by the keyword `alignKeyword` makes of this, and reads `safe` and
 * `unsafe` from this.
 */
function alignmentText(name: string, value: string): string | null {
  const v = value.trim().toLowerCase().replace(/\s+/g, ' ');
  const content = name.endsWith('-content');
  const self = name.endsWith('-self');
  const justify = name.startsWith('justify-');
  if (v === 'normal' || v === 'stretch') return v;
  if (!content && /^(?:safe|unsafe) normal$/.test(v)) return v;
  if (self && v === 'auto') return v;
  if (self && ANCHOR_CENTER.test(v)) return 'anchor-center';
  if (content && CONTENT_DISTRIBUTIONS.has(v)) return v;
  if (v === 'baseline' || v === 'first baseline') {
    return name === 'justify-content' ? null : 'baseline';
  }
  if (v === 'last baseline') return name === 'justify-content' ? null : v;
  if (name === 'justify-items') {
    if (v === 'legacy') return v;
    const legacy = /^legacy (left|right|center)$|^(left|right|center) legacy$/;
    const m = legacy.exec(v);
    if (m) return `legacy ${m[1] ?? m[2]}`;
  }
  const position = v.replace(/^(?:safe|unsafe) /, '');
  if ((content ? CONTENT_POSITIONS : SELF_POSITIONS).has(position)) return v;
  return justify && (position === 'left' || position === 'right') ? v : null;
}

/** The longhands of the `place-` shorthands, the align one first. */
const PLACE_LONGHANDS: Record<string, readonly [string, string]> = {
  'place-content': ['align-content', 'justify-content'],
  'place-items': ['align-items', 'justify-items'],
  'place-self': ['align-self', 'justify-self'],
};

/**
 * A `place-` shorthand's two halves (CSS Box Alignment 3), or null where
 * either is no value of its longhand: a shorthand is one declaration. A
 * half may be two words, so each place it could end is tried, and a value
 * that is one half is both, but for `place-content`'s baseline, which is
 * no `justify-content`: `start`.
 */
function placeHalves(
  [align, justify]: readonly [string, string],
  value: string,
): [string, string] | null {
  const words = value.trim().split(/\s+/);
  for (let cut = words.length; cut > 0; cut -= 1) {
    const first = words.slice(0, cut).join(' ');
    if (alignmentText(align, first) === null) continue;
    const baseline = /baseline$/i.test(first);
    const second =
      cut < words.length
        ? words.slice(cut).join(' ')
        : baseline && justify === 'justify-content'
          ? 'start'
          : first;
    if (alignmentText(justify, second) !== null) return [first, second];
  }
  return null;
}

/** A `justify-content`: the writing mode's `start` and `end`, and `left`
 *  and `right`, kept for the flex box to resolve against its direction;
 *  `normal` and `stretch` pack as `flex-start` does (`overflowAligned`). */
function justifyKeyword(value: string): ComputedStyle['justifyContent'] | null {
  const v = overflowAligned(value);
  switch (v) {
    case 'start':
    case 'end':
    case 'left':
    case 'right':
    case 'flex-start':
    case 'flex-end':
    case 'center':
    case 'space-between':
    case 'space-around':
    case 'space-evenly':
      return v;
    case 'flow-start':
      return 'flex-start';
    case 'flow-end':
      return 'flex-end';
    case 'normal':
    case 'stretch':
      return v;
    default:
      return null;
  }
}

/** `anchor-center`, which takes an overflow position as the other
 *  self-positions do. */
const ANCHOR_CENTER = /^(?:(?:safe|unsafe)\s+)?anchor-center$/;

/** An alignment's position, with `safe` or `unsafe` before it read past:
 *  which of the two it is is in the text a layout asks (`alignmentText`). */
function overflowAligned(value: string): string {
  const v = value.trim().toLowerCase().replace(/\s+/g, ' ');
  return v.replace(/^(?:safe|unsafe) /, '');
}

function alignKeyword(value: string): string | null {
  const v = overflowAligned(value);
  switch (v) {
    case 'start':
    case 'flex-start':
    case 'flow-start':
    case 'self-start':
    case 'left':
      return 'flex-start';
    case 'end':
    case 'flex-end':
    case 'flow-end':
    case 'self-end':
    case 'right':
      return 'flex-end';
    case 'first baseline':
      return 'baseline';
    // By last baselines, which nothing here aligns: set where that falls
    // back to, the end (CSS Box Alignment 3, 4.2). Dropped, a row that asks
    // for it stretched its items, and a flex box among them was as tall as
    // the row, its lines spread down it.
    case 'last baseline':
      return 'flex-end';
    case 'center':
      return 'center';
    case 'stretch':
      return 'stretch';
    case 'baseline':
      return 'baseline';
    case 'space-between':
    case 'space-around':
    case 'space-evenly':
      return v;
    default:
      return null;
  }
}

const MATH_FUNCTION =
  /^(?:calc(?:-mix)?|min|max|clamp|round|mod|rem|abs|sign)\(/i;
function borderWidth(value: string, ctx: UnitContext): number | null {
  const kw = BORDER_WIDTH_KEYWORDS[value.trim().toLowerCase()];
  // The keywords are CSS pixels that never pass through `parseLength`, so
  // they take the display scale here.
  if (kw !== undefined) return snapBorderWidth(kw * ctx.scale);
  const len = parseLength(value, ctx);
  if (typeof len !== 'number') return null;
  // a negative width is not a width: the declaration is dropped, and the
  // one before it stands (CSS 2.1 8.5.1); but a math function is clamped
  // to the range the property takes (CSS Values 4, 10.12)
  if (len < 0) return MATH_FUNCTION.test(value.trim()) ? 0 : null;
  return snapBorderWidth(len);
}

/** A `-webkit-text-stroke-width`: a border's keywords and lengths, unsnapped. */
function strokeWidth(value: string, ctx: UnitContext): number | null {
  const kw = BORDER_WIDTH_KEYWORDS[value.trim().toLowerCase()];
  if (kw !== undefined) return kw * ctx.scale;
  const len = parseLength(value, ctx);
  if (typeof len !== 'number') return null;
  if (len < 0) return MATH_FUNCTION.test(value.trim()) ? 0 : null;
  return len;
}

/** An `outline-offset` in whole device pixels, as `snapBorderWidth` has a
 *  width, its sign kept (csswg-drafts#12906). */
export function snapOffset(offset: number): number {
  return offset < 0 ? -snapBorderWidth(-offset) : snapBorderWidth(offset);
}

const HORIZONTAL: Record<string, number> = { left: 0, center: 50, right: 100 };
const VERTICAL: Record<string, number> = { top: 0, center: 50, bottom: 100 };

/**
 * A `background-position` as its horizontal and vertical parts. A keyword
 * says which axis it is on, so one value alone is centred on the other —
 * `bottom` is the bottom, midway across — and two keywords come in either
 * order; with a length or a percentage among two, the first is across and
 * the second down (CSS 2.1 14.2.1). Three or four are CSS3's edge form:
 * `right 10px center` is ten pixels in from the right, midway down.
 */
function positionPair(
  parts: string[],
  ctx: UnitContext,
  /** Whether a side's keyword computes to `0%` rather than `0px`: a
   *  background's and an object's position, whose computed value keeps
   *  the percentage (CSS Backgrounds 3, 3.6). */
  keepPct = false,
): [Len, Len] | null {
  if (parts.length === 0 || parts.length > 4) return null;
  const words = parts.map((p) => p.toLowerCase());
  if (parts.length > 2) return edgePosition(words, ctx, keepPct);
  const keyword = (w: string) => w in HORIZONTAL || w in VERTICAL;
  const pct = (n: number): Len => (n === 0 && !keepPct ? 0 : { pct: n });
  if (parts.length === 1) {
    const [w] = words;
    if (w in VERTICAL && !(w in HORIZONTAL)) return [pct(50), pct(VERTICAL[w])];
    if (keyword(w)) return [pct(HORIZONTAL[w]), pct(50)];
    const x = positionLength(w, ctx);
    return x === null ? null : [x, pct(50)];
  }
  const [a, b] = words;
  if (keyword(a) && keyword(b)) {
    const swap =
      (a in VERTICAL && !(a in HORIZONTAL)) ||
      (b in HORIZONTAL && !(b in VERTICAL));
    const [h, v] = swap ? [b, a] : [a, b];
    if (!(h in HORIZONTAL) || !(v in VERTICAL)) return null;
    return [pct(HORIZONTAL[h]), pct(VERTICAL[v])];
  }
  if (a in VERTICAL && !(a in HORIZONTAL)) return null;
  if (b in HORIZONTAL && !(b in VERTICAL)) return null;
  const x = keyword(a) ? pct(HORIZONTAL[a]) : positionLength(a, ctx);
  const y = keyword(b) ? pct(VERTICAL[b]) : positionLength(b, ctx);
  return x === null || y === null ? null : [x, y];
}

/** A side of a `<position>` the writing mode names (CSS Values 5, 4.1),
 *  `x-start` or `y-end`, as the physical one it is in `style`'s: the start
 *  of whichever of the two axes runs that way. Any other word as it is. */
function positionSide(word: string, style: ComputedStyle): string {
  const m = /^([xy])-(start|end)$/i.exec(word);
  if (!m) return word;
  const across = m[1].toLowerCase() === 'x';
  const mode = style.writingMode;
  const rtl = style.direction === 'rtl';
  // the lines run across in a horizontal mode, and stack across in a
  // vertical one; those of `sideways-lr` run from the bottom
  const far = across
    ? mode === 'horizontal-tb'
      ? rtl
      : mode === 'vertical-rl' || mode === 'sideways-rl'
    : mode !== 'horizontal-tb' && rtl !== (mode === 'sideways-lr');
  const start = m[2].toLowerCase() === 'start';
  const sides = across ? ['left', 'right'] : ['top', 'bottom'];
  return sides[start === far ? 1 : 0];
}

/** One axis of a position (`background-position-x` and `-y`): `center`, a
 *  length or a percentage, or a side of the axis with an offset from it or
 *  none. The logical sides are the physical ones of a left-to-right,
 *  horizontal box. */
function axisPosition(
  parts: string[],
  down: boolean,
  ctx: UnitContext,
): Len | null {
  if (parts.length === 0 || parts.length > 2) return null;
  const words = parts.map((p) => p.toLowerCase());
  const logical: Record<string, string> = down
    ? { 'y-start': 'top', 'y-end': 'bottom' }
    : { 'x-start': 'left', 'x-end': 'right' };
  const side = logical[words[0]] ?? words[0];
  const sides = down ? ['top', 'bottom'] : ['left', 'right'];
  if (parts.length === 1) {
    if (side === 'center') return { pct: 50 };
    if (side === sides[0]) return { pct: 0 };
    if (side === sides[1]) return { pct: 100 };
    return positionLength(words[0], ctx);
  }
  if (!sides.includes(side)) return null;
  const pair = down
    ? positionPair(['left', side, words[1]], ctx, true)
    : positionPair([side, words[1], 'top'], ctx, true);
  return pair === null ? null : pair[down ? 1 : 0];
}

/** A position's length or percentage — `auto` is none. */
function positionLength(word: string, ctx: UnitContext): Len | null {
  const len = parseLength(word, ctx);
  return len === AUTO ? null : len;
}

/** The edge form: a keyword for each axis, each but `center` with an
 *  offset in from its edge or not. */
function edgePosition(
  words: string[],
  ctx: UnitContext,
  keepPct = false,
): [Len, Len] | null {
  const keyword = (w: string | undefined) =>
    w !== undefined && (w in HORIZONTAL || w in VERTICAL);
  const groups: { word: string; offset: Len | null }[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (!keyword(word)) return null;
    let offset: Len | null = null;
    if (i + 1 < words.length && !keyword(words[i + 1])) {
      if (word === 'center') return null;
      offset = positionLength(words[i + 1], ctx);
      if (offset === null) return null;
      i += 1;
    }
    groups.push({ word, offset });
  }
  if (groups.length !== 2) return null;
  let [h, v] = groups;
  if (
    (h.word in VERTICAL && !(h.word in HORIZONTAL)) ||
    (v.word in HORIZONTAL && !(v.word in VERTICAL))
  ) {
    [h, v] = [v, h];
  }
  if (!(h.word in HORIZONTAL) || !(v.word in VERTICAL)) return null;
  const x = fromEdge(HORIZONTAL[h.word], h.offset, keepPct);
  const y = fromEdge(VERTICAL[v.word], v.offset, keepPct);
  return x === null || y === null ? null : [x, y];
}

function fromEdge(at: number, offset: Len | null, keepPct = false): Len | null {
  if (offset === null) return at === 0 && !keepPct ? 0 : { pct: at };
  if (at === 0) return offset;
  // in from the right or the bottom: `100% - offset`, which a comparison
  // (`right min(10%, 20px)`) is not the sum for
  if (typeof offset === 'number') return { pct: 100, px: -offset };
  if (offset === AUTO || offset.of) return null;
  return { pct: 100 - offset.pct, px: -(offset.px ?? 0) };
}

/** `background-repeat`: one keyword, or one for each axis (CSS3). `space`
 *  and `round` tile as `repeat` does. */
/**
 * A border's image (CSS Backgrounds 3, 6): the image, where it is cut —
 * each side's slice in image pixels or a percentage of the image, top
 * first — and whether its middle is drawn; how wide it is drawn over each
 * side and how far past the border box it reaches, each a multiple of the
 * border's width or a length; and how its edges repeat, across and down.
 */
export interface BorderImage {
  source: BackgroundImage;
  /** The image as written, its relative lengths as they compute, for a
   *  page to read back (`absoluteImageText`); null for none. */
  sourceText: string | null;
  slice: readonly [Slice, Slice, Slice, Slice];
  fill: boolean;
  width: readonly [ImageWidth, ImageWidth, ImageWidth, ImageWidth];
  outset: readonly [ImageOutset, ImageOutset, ImageOutset, ImageOutset];
  repeat: readonly [ImageRepeat, ImageRepeat];
  /** What of the image masks, of a mask's alone (`mask-border-mode`). */
  mode?: 'alpha' | 'luminance';
}

/** A slice's depth: image pixels, or a percentage of the image. */
export type Slice = number | Pct;

/** A multiple of the border's width, which a bare number is. */
export interface Times {
  times: number;
}

/** A border image's width over a side: `auto` is its slice's own. */
export type ImageWidth = Times | Len;

/** How far a border image reaches past the border box on a side. */
export type ImageOutset = Times | number;

/** How a border image's edges and middle fill their parts. */
export type ImageRepeat = 'stretch' | 'repeat' | 'round' | 'space';

const ONCE: Times = { times: 1 };
/** No outset, which is a number, as Chrome has it: a transition from it to
 *  a multiple runs, and `0px` is another value. */
const NO_TIMES: Times = { times: 0 };
const ALL: Pct = { pct: 100 };

export const NO_BORDER_IMAGE: BorderImage = {
  source: null,
  sourceText: null,
  slice: [ALL, ALL, ALL, ALL],
  fill: false,
  width: [ONCE, ONCE, ONCE, ONCE],
  outset: [NO_TIMES, NO_TIMES, NO_TIMES, NO_TIMES],
  repeat: ['stretch', 'stretch'],
};

/** No `mask-border`: each longhand at its initial value, which cuts nothing
 *  from the image and draws it as wide as it is cut. */
export const NO_MASK_BORDER: BorderImage = {
  ...NO_BORDER_IMAGE,
  slice: [0, 0, 0, 0],
  width: ['auto', 'auto', 'auto', 'auto'],
  mode: 'alpha',
};

/** The field a `border-image` or a `mask-border` property sets. */
function imageField(name: string): 'borderImage' | 'maskBorder' {
  return name.startsWith('border-image') ? 'borderImage' : 'maskBorder';
}

/**
 * An element's mask layers (CSS Masking 1, 7), top first, a list a
 * property as a background's are: each layer takes the images' place in
 * the others, and they repeat where they are fewer. A layer's image is a
 * url, a gradient, or null for `none` — which is the one layer of an
 * element that is not masked.
 */
export interface MaskLayers {
  images: readonly BackgroundImage[];
  repeats: readonly BackgroundRepeat[];
  sizes: readonly ComputedStyle['backgroundSize'][];
  positions: readonly (readonly [Len, Len])[];
  /** The box a layer is placed in, and the one it is painted in: the
   *  border box unless a layer says (7.5, 7.6), kept by the names they
   *  were written with — an SVG box is a box of its own to a drawing's
   *  element, and `getComputedStyle` reads the name — and `no-clip`,
   *  which paints a layer as far as the element draws. */
  origins: readonly MaskBox[];
  clips: readonly MaskClip[];
  /** How each layer is composited with the layers below it (7.8). */
  composites: readonly MaskComposite[];
  /** Each layer's image as it was written, for `getComputedStyle`, null
   *  for `none`; and its mode, which nothing here draws by (7.3). */
  imageTexts: readonly (string | null)[];
  modes: readonly MaskMode[];
}

/** A `<coord-box>` (CSS Masking 1, 7.5): a `<visual-box>`, or one of the
 *  SVG boxes, which an HTML element reads as its content box and its
 *  border box (`htmlMaskBox`). */
export type MaskBox = VisualBox | 'fill-box' | 'stroke-box' | 'view-box';

/** What `mask-clip` takes (7.6): a box, or `no-clip`. */
export type MaskClip = MaskBox | 'no-clip';

/** The box of an HTML element a mask's box names: its content box for
 *  `fill-box`, its border box for `stroke-box` and `view-box` (7.5). */
export function htmlMaskBox(box: MaskClip): VisualBox {
  if (box === 'fill-box') return 'content-box';
  if (box === 'stroke-box' || box === 'view-box' || box === 'no-clip') {
    return 'border-box';
  }
  return box;
}

/** A `mask-mode` keyword (CSS Masking 1, 7.3). */
export type MaskMode = 'alpha' | 'luminance' | 'match-source';

/** A `mask-composite` operator (CSS Masking 1, 7.8). */
export type MaskComposite = 'add' | 'subtract' | 'intersect' | 'exclude';

/**
 * A `mask-composite` keyword, or one of `-webkit-mask-composite`'s, which
 * are Porter-Duff names (Compatibility, 5): a page writes the two side by
 * side, `-webkit-mask-composite: xor; mask-composite: exclude`, for the
 * ring a box's border box less its content box makes. Null for none.
 */
function maskCompositeOf(text: string): MaskComposite | null {
  switch (text.trim().toLowerCase()) {
    case 'add':
    case 'source-over':
      return 'add';
    case 'subtract':
    case 'source-out':
      return 'subtract';
    case 'intersect':
    case 'source-in':
      return 'intersect';
    case 'exclude':
    case 'xor':
      return 'exclude';
    default:
      return null;
  }
}

/** Whether a style masks its element: a layer of its mask has an image. */
export function masked(style: ComputedStyle): boolean {
  const mask = style.mask;
  if (mask === NO_MASK) return style.maskBorder.source !== null;
  for (const image of mask.images) if (image !== null) return true;
  return style.maskBorder.source !== null;
}

/**
 * One layer's `mask-image`: a url — a `url(#id)` among them, which names an
 * SVG `<mask>` element in the document rather than an image to fetch (CSS
 * Masking 1, 7.1), and is never asked for — a gradient, or none, for an
 * image function this does not draw. Undefined where it is no image at all.
 * One to fetch is asked for by CORS whatever its url says (6.1), so another
 * origin's that does not let the page have it masks as an image that failed
 * does: its layer is transparent (7.2).
 */
function maskImageOf(
  text: string,
  ctx: UnitContext,
): BackgroundImage | undefined {
  const image = backgroundImageOf(text, ctx);
  return image && imageByCors(image);
}

/** An image asked for by CORS: a mask layer's, and a `shape-outside`'s, which
 *  a page reads by where the lines beside its float go (CSS Shapes 1, 3.2). */
function imageByCors(image: BackgroundImage): BackgroundImage {
  if (typeof image === 'string') return byCors(image);
  return image && 'url' in image ? { ...image, url: byCors(image.url) } : image;
}

/** A store's key for an image asked for by CORS, in the mode its url says
 *  where it says one (`requestKeyed`). */
function byCors(key: string): string {
  const fade = fadeOf(key);
  if (fade) {
    return fadeKeyOf({
      ...fade,
      parts: fade.parts.map((part) => ({
        ...part,
        image: part.image && imageByCors(part.image),
      })),
    });
  }
  if (!/^https?:/i.test(key)) return key;
  const { url, mode, ...request } = corsOfKey(key);
  return mode ? key : requestKeyed(url, { ...request, mode: 'anonymous' });
}

/**
 * A mask's layers with a mask property set (CSS Masking 1, 7): the
 * shorthand, or a longhand's list of a value a layer; null where the value
 * is none of the property's, which drops the declaration. An HTML
 * element's style and a drawing's element's (`drawingMask`) read them so.
 */
export function maskPropertyOf(
  mask: MaskLayers,
  name: string,
  value: string,
  ctx: UnitContext,
): MaskLayers | null {
  switch (name) {
    case 'mask':
    case '-webkit-mask': {
      return readMask(value, ctx);
    }
    case 'mask-image':
    case '-webkit-mask-image': {
      // `none` a layer as much as an image is; a bad url drops it all
      const images: BackgroundImage[] = [];
      for (const part of splitCommas(value)) {
        const image = maskImageOf(part, ctx);
        if (image === undefined) return null;
        images.push(image);
      }
      if (images.length) {
        const imageTexts = splitCommas(value).map((part) =>
          /^\s*none\s*$/i.test(part)
            ? null
            : absoluteImageText(part.trim(), ctx),
        );
        return { ...mask, images, imageTexts };
      }
      return null;
    }
    case 'mask-mode': {
      const modes = layerValues(value, (part) => {
        const v = part.trim().toLowerCase();
        return v === 'alpha' || v === 'luminance' || v === 'match-source'
          ? (v as MaskMode)
          : null;
      });
      if (modes) return { ...mask, modes };
      return null;
    }
    case 'mask-repeat':
    case '-webkit-mask-repeat': {
      const repeats = layerValues(value, (part) => {
        const words = splitValue(part.toLowerCase());
        return words.length <= 2 ? readRepeat(words) : null;
      });
      if (repeats) return { ...mask, repeats };
      return null;
    }
    case 'mask-size':
    case '-webkit-mask-size': {
      const sizes = layerValues(value, (part) =>
        backgroundSizeOf(splitValue(part), ctx),
      );
      if (sizes) return { ...mask, sizes };
      return null;
    }
    case 'mask-position':
    case '-webkit-mask-position': {
      const positions = layerValues(value, (part) =>
        positionPair(splitValue(part), ctx),
      );
      if (positions) return { ...mask, positions };
      return null;
    }
    case 'mask-origin':
    case '-webkit-mask-origin': {
      const origins = layerValues(value, (part) => maskBox(part));
      if (origins) return { ...mask, origins };
      return null;
    }
    case 'mask-clip':
    case '-webkit-mask-clip': {
      const clips = layerValues(value, (part): MaskClip | null =>
        part.trim().toLowerCase() === 'no-clip' ? 'no-clip' : maskBox(part),
      );
      if (clips) return { ...mask, clips };
      return null;
    }
    case 'mask-composite':
    case '-webkit-mask-composite': {
      const composites = layerValues(value, maskCompositeOf);
      if (composites) return { ...mask, composites };
      return null;
    }
    default:
      return null;
  }
}

/** A `<coord-box>` (CSS Masking 1, 7.5), by its name: what it is to an
 *  HTML element is worked out where the layer is painted
 *  (`htmlMaskBox`). */
function maskBox(text: string): MaskBox | null {
  const v = text.trim().toLowerCase();
  if (isVisualBox(v)) return v;
  if (v === 'fill-box' || v === 'stroke-box' || v === 'view-box') return v;
  return null;
}

/**
 * The `mask` shorthand (CSS Masking 1, 7.10): a layer a comma group, each
 * an image, a position with a size after a `/`, a repeat, one box for the
 * origin and the clip or two, `no-clip`, a compositing operator and a
 * mode, each at most once, in any order. Null where a layer is not one,
 * which drops the declaration.
 */
/** Whether the `mask` shorthand takes a value, as the cascade reads it. */
export function maskShorthandTakes(value: string, ctx: UnitContext): boolean {
  return readMask(value, ctx) !== null;
}

function readMask(value: string, ctx: UnitContext): MaskLayers | null {
  const out = {
    images: [] as BackgroundImage[],
    repeats: [] as BackgroundRepeat[],
    sizes: [] as ComputedStyle['backgroundSize'][],
    positions: [] as [Len, Len][],
    origins: [] as MaskBox[],
    clips: [] as MaskClip[],
    composites: [] as MaskComposite[],
    imageTexts: [] as (string | null)[],
    modes: [] as MaskMode[],
  };
  for (const text of splitCommas(value)) {
    const parts = splitValue(text).flatMap(splitSlash);
    let image: BackgroundImage = null;
    let repeat = NO_MASK.repeats[0];
    let size: ComputedStyle['backgroundSize'] = 'auto';
    let position: [Len, Len] = [{ pct: 0 }, { pct: 0 }];
    let composite: MaskComposite = 'add';
    let imageText: string | null = null;
    let mode: MaskMode = 'match-source';
    const boxes: MaskBox[] = [];
    let seen = 0;
    const once = (bit: number): boolean => {
      if (seen & bit) return false;
      seen |= bit;
      return true;
    };
    for (let i = 0; i < parts.length;) {
      const part = parts[i];
      const v = part.toLowerCase();
      if (v === 'none' || v.startsWith('url(') || IMAGE_FUNCTION.test(v)) {
        if (!once(1)) return null;
        const read = maskImageOf(part, ctx);
        if (read === undefined) return null;
        image = read;
        imageText = v === 'none' ? null : absoluteImageText(part, ctx);
        i += 1;
      } else if (v === 'repeat-x' || v === 'repeat-y' || REPEATS.has(v)) {
        if (!once(2)) return null;
        const pair = REPEATS.has(v) && REPEATS.has(parts[i + 1]?.toLowerCase());
        const read = readRepeat(pair ? [v, parts[i + 1].toLowerCase()] : [v]);
        if (!read) return null;
        repeat = read;
        i += pair ? 2 : 1;
      } else if (maskBox(v) || v === 'no-clip') {
        // `no-clip` is the clip, and a box beside it, before or after, the
        // origin (7.10)
        if (v === 'no-clip') {
          if (!once(4) || boxes.length === 2) return null;
        } else if (boxes.length === (seen & 4 ? 1 : 2)) return null;
        else boxes.push(maskBox(v)!);
        i += 1;
      } else if (/^(?:add|subtract|intersect|exclude)$/.test(v)) {
        if (!once(8)) return null;
        composite = v as MaskComposite;
        i += 1;
      } else if (/^(?:alpha|luminance|match-source)$/.test(v)) {
        if (!once(16)) return null;
        mode = v as MaskMode;
        i += 1;
      } else if (isPositionPart(v, ctx)) {
        if (!once(32)) return null;
        let end = i;
        while (
          end < parts.length &&
          isPositionPart(parts[end].toLowerCase(), ctx)
        ) {
          end += 1;
        }
        const read = positionPair(parts.slice(i, end), ctx);
        if (!read) return null;
        position = read;
        i = end;
        if (parts[i] !== '/') continue;
        const first = parts[i + 1]?.toLowerCase();
        if (first === 'cover' || first === 'contain') {
          size = first;
          i += 2;
        } else if (first !== undefined && isSizePart(first, ctx)) {
          const two =
            i + 2 < parts.length && isSizePart(parts[i + 2].toLowerCase(), ctx);
          size =
            backgroundSizeOf(parts.slice(i + 1, i + (two ? 3 : 2)), ctx) ??
            'auto';
          i += two ? 3 : 2;
        } else {
          return null;
        }
      } else {
        return null;
      }
    }
    out.images.push(image);
    out.repeats.push(repeat);
    out.sizes.push(size);
    out.positions.push(position);
    out.origins.push(boxes[0] ?? 'border-box');
    out.clips.push(
      seen & 4 ? 'no-clip' : (boxes[1] ?? boxes[0] ?? 'border-box'),
    );
    out.composites.push(composite);
    out.imageTexts.push(imageText);
    out.modes.push(mode);
  }
  return out.images.length ? out : null;
}

/** One to four values, one a side as `margin` takes them; null where one
 *  is not a value. */
function sidesOf<T>(
  parts: string[],
  read: (part: string) => T | null,
): readonly [T, T, T, T] | null {
  if (!parts.length || parts.length > 4) return null;
  const values: T[] = [];
  for (const part of parts) {
    const v = read(part);
    if (v === null) return null;
    values.push(v);
  }
  return fourSides(values) as [T, T, T, T];
}

/** A slice's depth: a number, image pixels, or a percentage; neither may
 *  be negative. */
function sliceOf(part: string, ctx: UnitContext): Slice | null {
  if (part.endsWith('%')) {
    const n = parseNumber(part.slice(0, -1));
    return n !== null && n >= 0 ? { pct: n } : null;
  }
  const n = parseNumber(part);
  if (n !== null) return n >= 0 ? n : isMathFunction(part) ? 0 : null;
  if (!isMathFunction(part)) return null;
  // a math function a length is worked out in, `calc(sign(20rem - 20px) *
  // 180)`, or one that comes to a percentage alone
  const unit = (token: string) => {
    const len = parseLength(token, ctx);
    return typeof len === 'number' ? len : null;
  };
  const number = parseMathNumberWith(part, unit);
  if (number !== null) return Math.max(0, number);
  const len = parseMath(part, unit);
  if (len === null || typeof len !== 'object' || 'of' in len) return null;
  if (!('pct' in len) || (len.px ?? 0) !== 0) return null;
  return { pct: Math.max(0, len.pct) };
}

/** `border-image-slice`: one to four depths and `fill`, before them or
 *  after them. */
function borderImageSlice(
  parts: string[],
  ctx: UnitContext,
): Pick<BorderImage, 'slice' | 'fill'> | null {
  const words = parts.map((p) => p.toLowerCase());
  const at = words.indexOf('fill');
  let fill = false;
  if (at >= 0) {
    if (at !== 0 && at !== words.length - 1) return null;
    fill = true;
    words.splice(at, 1);
  }
  const slice = sidesOf(words, (p) => sliceOf(p, ctx));
  return slice ? { slice, fill } : null;
}

/** A border image's width over a side: a multiple, a length or a
 *  percentage of the image area, or `auto`; none negative. */
function imageWidthOf(part: string, ctx: UnitContext): ImageWidth | null {
  const n = parseNumber(part);
  if (n !== null && n < 0) return isMathFunction(part) ? { times: 0 } : null;
  if (n !== null) return { times: n };
  const math = isMathFunction(part);
  // a math function may come to a multiple, and what it comes to below
  // nought is nought (CSS Values 4, 10.12), where a value written so is none
  if (math) {
    const times = mathNumberIn(part, ctx);
    if (times !== null) return { times: Math.max(0, times) };
  }
  const len = parseLength(part, ctx);
  if (len === null) return null;
  if (typeof len === 'number') return len >= 0 ? len : math ? 0 : null;
  if (len === 'auto') return len;
  if ('of' in len) return null;
  if (!len.px) return len.pct >= 0 ? len : math ? { pct: 0 } : null;
  // a length beside a percentage, which only a math function is, held to
  // nought where it is drawn
  return math ? len : null;
}

/** How far a border image reaches out on a side: a multiple, or a
 *  length; neither negative, but a math function's, which is held to
 *  nought. */
function imageOutsetOf(part: string, ctx: UnitContext): ImageOutset | null {
  const n = parseNumber(part);
  if (n !== null && n < 0) return isMathFunction(part) ? { times: 0 } : null;
  if (n !== null) return { times: n };
  const math = isMathFunction(part);
  if (math) {
    const times = mathNumberIn(part, ctx);
    if (times !== null) return { times: Math.max(0, times) };
  }
  const len = parseLength(part, ctx);
  if (typeof len !== 'number') return null;
  return len >= 0 ? len : math ? 0 : null;
}

const IMAGE_REPEATS = new Set(['stretch', 'repeat', 'round', 'space']);

/** `border-image-repeat`: one keyword for both ways, or two. */
function imageRepeatOf(
  words: string[],
): readonly [ImageRepeat, ImageRepeat] | null {
  if (!words.length || words.length > 2) return null;
  if (!words.every((w) => IMAGE_REPEATS.has(w))) return null;
  const [x, y = x] = words as ImageRepeat[];
  return [x, y];
}

/**
 * The `border-image` shorthand: the image, the slices — with a width after
 * a slash and an outset after a second — and the repeat, in any order; each
 * at most once, and what it does not name reset (CSS Backgrounds 3, 6.8).
 */
/** Whether the `border-image` shorthand takes a value, as the cascade
 *  reads it. */
export function borderImageTakes(value: string, ctx: UnitContext): boolean {
  return readBorderImage(value, ctx) !== null;
}

/** The `mask-border` shorthand (CSS Masking 1, 8.7): `border-image`'s, and a
 *  mode. WebKit's `-webkit-mask-box-image` with no slices is all of its
 *  image over all of the box. */
function readMaskBorder(
  value: string,
  ctx: UnitContext,
  webkit: boolean,
): BorderImage | null {
  let mode: BorderImage['mode'];
  const rest = splitValue(value).filter((word) => {
    const v = word.toLowerCase();
    if (mode || (v !== 'alpha' && v !== 'luminance')) return true;
    mode = v;
    return false;
  });
  const said: { slice?: boolean } = {};
  const image = rest.length
    ? readBorderImage(rest.join(' '), ctx, NO_MASK_BORDER, said)
    : mode
      ? NO_MASK_BORDER
      : null;
  return (
    image && {
      ...image,
      source: image.source && imageByCors(image.source),
      ...(webkit && !said.slice && { fill: true }),
      mode: mode ?? 'alpha',
    }
  );
}

function readBorderImage(
  value: string,
  ctx: UnitContext,
  initial: BorderImage = NO_BORDER_IMAGE,
  said?: { slice?: boolean },
): BorderImage | null {
  const parts = splitValue(value).flatMap(splitSlash);
  const image: {
    -readonly [K in keyof BorderImage]: BorderImage[K];
  } = { ...initial };
  let seen = 0;
  const once = (bit: number): boolean => {
    if (seen & bit) return false;
    seen |= bit;
    return true;
  };
  const isSlice = (p: string) =>
    p.toLowerCase() === 'fill' || sliceOf(p, ctx) !== null;
  for (let i = 0; i < parts.length;) {
    const part = parts[i];
    const v = part.toLowerCase();
    if (v === 'none' || v.startsWith('url(') || IMAGE_FUNCTION.test(v)) {
      const source = backgroundImageOf(part, ctx);
      if (source === undefined || !once(1)) return null;
      image.source = source;
      image.sourceText = source === null ? null : absoluteImageText(part, ctx);
      i += 1;
    } else if (IMAGE_REPEATS.has(v)) {
      let end = i + 1;
      if (end < parts.length && IMAGE_REPEATS.has(parts[end].toLowerCase())) {
        end += 1;
      }
      const repeat = imageRepeatOf(
        parts.slice(i, end).map((p) => p.toLowerCase()),
      );
      if (!repeat || !once(2)) return null;
      image.repeat = repeat;
      i = end;
    } else if (isSlice(part)) {
      let end = i;
      while (end < parts.length && isSlice(parts[end])) end += 1;
      const slice = borderImageSlice(parts.slice(i, end), ctx);
      if (!slice || !once(4)) return null;
      image.slice = slice.slice;
      image.fill = slice.fill;
      if (said) said.slice = true;
      i = end;
      if (parts[i] !== '/') continue;
      // `/ width`, `/ width / outset` or `/ / outset`
      i += 1;
      end = i;
      while (end < parts.length && imageWidthOf(parts[end], ctx) !== null) {
        end += 1;
      }
      if (end > i) {
        const width = sidesOf(parts.slice(i, end), (p) => imageWidthOf(p, ctx));
        if (!width) return null;
        image.width = width;
      }
      const widened = end > i;
      i = end;
      if (parts[i] !== '/') {
        if (!widened) return null;
        continue;
      }
      i += 1;
      end = i;
      while (end < parts.length && imageOutsetOf(parts[end], ctx) !== null) {
        end += 1;
      }
      const outset = sidesOf(parts.slice(i, end), (p) => imageOutsetOf(p, ctx));
      if (!outset) return null;
      image.outset = outset;
      i = end;
    } else {
      return null;
    }
  }
  return image;
}

function readRepeat(words: string[]): BackgroundRepeat | null {
  if (words.length === 1) {
    const [w] = words;
    if (w === 'repeat-x') return repeatPair('repeat', 'no-repeat');
    if (w === 'repeat-y') return repeatPair('no-repeat', 'repeat');
    return isRepeatMode(w) ? repeatPair(w, w) : null;
  }
  if (words.length !== 2) return null;
  const [x, y] = words;
  return isRepeatMode(x) && isRepeatMode(y) ? repeatPair(x, y) : null;
}

/** How a background repeats along one axis. */
export type RepeatMode = 'repeat' | 'space' | 'round' | 'no-repeat';

/** How a background repeats across, and down. */
export type BackgroundRepeat = readonly [RepeatMode, RepeatMode];

const REPEATS = new Set(['repeat', 'space', 'round', 'no-repeat']);

function isRepeatMode(word: string): word is RepeatMode {
  return REPEATS.has(word);
}

const REPEAT_PAIRS = new Map<string, BackgroundRepeat>();

/** The one pair for each way of repeating. */
function repeatPair(x: RepeatMode, y: RepeatMode): BackgroundRepeat {
  const key = `${x} ${y}`;
  let pair = REPEAT_PAIRS.get(key);
  if (!pair) {
    pair = Object.freeze([x, y] as const);
    REPEAT_PAIRS.set(key, pair);
  }
  return pair;
}

const REPEAT = repeatPair('repeat', 'repeat');

export const NO_MASK: MaskLayers = {
  images: [null],
  repeats: [REPEAT],
  sizes: ['auto'],
  // `0% 0%`, which a page reads, and which places a layer where `0 0` does
  positions: [[{ pct: 0 }, { pct: 0 }]],
  origins: ['border-box'],
  clips: ['border-box'],
  composites: ['add'],
  imageTexts: [null],
  modes: ['match-source'],
};

function applyBorderShorthand(
  style: ComputedStyle,
  name: string,
  value: string,
  ctx: UnitContext,
): void {
  const sides =
    name === 'border'
      ? (['Top', 'Right', 'Bottom', 'Left'] as const)
      : ([
          name.slice('border-'.length).replace(/^./, (c) => c.toUpperCase()),
        ] as const);
  // `border: none` and `border: 0` both mean "no border", and neither names
  // all three components — so the shorthand resets all three first, which is
  // what the spec says and what an author relies on to undo a UA border.
  let width = BORDER_WIDTH_KEYWORDS.medium * ctx.scale;
  let borderStyle: BorderStyle = 'none';
  let color: string | null = 'currentColor';
  let source: string | null = null;
  // each of the three at most once (`<line-width> || <line-style> ||
  // <color>`): `red solid 16px red` is no border, where the second colour
  // was taken for the first
  let seen = 0;
  for (const part of splitValue(value)) {
    const v = part.toLowerCase();
    if (BORDER_STYLES.has(v)) {
      if (seen & 1) return;
      seen |= 1;
      borderStyle = v as BorderStyle;
      continue;
    }
    const w = borderWidth(part, ctx);
    if (w !== null) {
      if (seen & 2) return;
      seen |= 2;
      width = w;
      continue;
    }
    const c = parseColor(part);
    if (c !== null) {
      if (seen & 4) return;
      seen |= 4;
      color = c;
      source = keptColorText(part, c);
      continue;
    }
    // a negative width makes the whole shorthand invalid
    const len = parseLength(part, ctx);
    if (typeof len === 'number' && len < 0) return;
  }
  // A width with no style is kept rather than zeroed — the layout draws
  // nothing for `none` — so a later `border-style` alone finds it.
  if (name === 'border') {
    // named, not built: preflight's `border: 0 solid` is on every element,
    // and twelve stores through a computed name were most of its cost
    style.borderTopWidth = width;
    style.borderRightWidth = width;
    style.borderBottomWidth = width;
    style.borderLeftWidth = width;
    style.borderTopStyle = borderStyle;
    style.borderRightStyle = borderStyle;
    style.borderBottomStyle = borderStyle;
    style.borderLeftStyle = borderStyle;
    if (color !== null) {
      style.borderTopColor = color;
      style.borderRightColor = color;
      style.borderBottomColor = color;
      style.borderLeftColor = color;
      style.borderTopColorSource = source;
      style.borderRightColorSource = source;
      style.borderBottomColorSource = source;
      style.borderLeftColorSource = source;
    }
    return;
  }
  for (const side of sides) {
    (style as unknown as Record<string, unknown>)[`border${side}Width`] = width;
    (style as unknown as Record<string, unknown>)[`border${side}Style`] =
      borderStyle;
    if (color !== null) {
      (style as unknown as Record<string, unknown>)[`border${side}Color`] =
        color;
      (style as unknown as Record<string, unknown>)[
        `border${side}ColorSource`
      ] = source;
    }
  }
}

function applyBackgroundShorthand(
  style: ComputedStyle,
  value: string,
  ctx: UnitContext,
): void {
  // A layer a comma group, top first: each has to be a layer, and only the
  // last, which is painted against the box, may have a colour, or the
  // declaration is none
  const texts = splitCommas(value);
  const layers: BackgroundLayer[] = [];
  for (let k = 0; k < texts.length; k += 1) {
    const layer = readBackgroundLayer(texts[k], ctx, k === texts.length - 1);
    if (!layer) return;
    layers.push(layer);
  }
  if (!layers.length) return;
  const [top] = layers;
  // `text` the first layer's alone, which paints through the text, as the
  // longhand has it
  style.backgroundClipText = top.clipText;
  style.backgroundColor = layers[layers.length - 1].color;
  style.backgroundColorSource = layers[layers.length - 1].colorSource;
  style.backgroundImage = top.image;
  style.backgroundGradient = top.gradient;
  style.backgroundRepeat = top.repeat;
  style.backgroundSize = top.size;
  style.backgroundAttachment = top.attachment;
  style.backgroundOrigin = top.origin;
  style.backgroundClip = top.clip;
  [style.backgroundPositionX, style.backgroundPositionY] =
    top.position ?? NO_POSITION;
  const many = layers.length > 1;
  style.backgroundImages = many
    ? layers.map((l) => l.image ?? l.gradient)
    : null;
  style.backgroundImageText = layers.some((l) => l.imageText !== null)
    ? layers.map((l) => l.imageText ?? 'none').join(', ')
    : null;
  style.backgroundRepeats = many ? layers.map((l) => l.repeat) : null;
  style.backgroundSizes = layers.map((l) => l.size);
  style.backgroundAttachments = many ? layers.map((l) => l.attachment) : null;
  style.backgroundOrigins = many ? layers.map((l) => l.origin) : null;
  style.backgroundClips = many ? layers.map((l) => l.clip) : null;
  style.backgroundPositions = layers.map((l) => l.position ?? NO_POSITION);
}

/** One layer's `background-image`: a url, a gradient, what an
 *  `image-set()` chose — none where it is one this does not draw, as though
 *  there were none — or none; undefined where it is not an image at all,
 *  as a string alone is not: a string is a URL only where `src()`,
 *  `image()` or `image-set()` takes one (CSS Images 4, 2). */
function backgroundImageOf(
  text: string,
  ctx: UnitContext,
): BackgroundImage | undefined {
  const v = text.trim();
  if (IMAGE_SET.test(v)) return imageSetOf(v, ctx);
  const lower = v.toLowerCase();
  if (lower.startsWith('paint(')) {
    // a painter's name, and what it is handed (CSS Painting API 1, 5)
    const end = closingParen(v, 6);
    if (end >= 0 && end < v.length - 1) return undefined;
    const args = splitCommas(v.slice(6, end < 0 ? undefined : end));
    return /^-?[a-z_\u0080-\uffff][\w\u0080-\uffff-]*$/i.test(
      args[0]?.trim() ?? '',
    ) && args.every((a) => a.trim())
      ? paintKeyOf(args)
      : undefined;
  }
  if (IMAGE_FUNCTION.test(lower)) {
    // a gradient written as none is no image, and the declaration goes
    if (gradientSyntax(v) === false || crossFadeSyntax(lower) === false) {
      return undefined;
    }
    if (lower.startsWith('cross-fade(')) return crossFadeOf(v, ctx);
    return parseGradient(v, ctx);
  }
  if (lower.startsWith('src(')) return srcUrl(v);
  if (lower.startsWith('image(')) return imageFunctionOf(v);
  if (lower.startsWith('filter(')) return filteredImageOf(v, ctx);
  if (lower !== 'none' && !lower.startsWith('url(')) return undefined;
  return imageUrlOf(v);
}

/** A `cross-fade()` (CSS Images 4, 2.6), as its key (`cross-fade.ts`);
 *  undefined where one of its images is none. */
function crossFadeOf(text: string, ctx: UnitContext): string | undefined {
  const end = closingParen(text, 11);
  if (end >= 0 && end < text.length - 1) return undefined;
  const parts: FadePart[] = [];
  for (const arg of splitCommas(text.slice(11, end < 0 ? undefined : end))) {
    let share: number | null = null;
    let image: BackgroundImage | undefined;
    let color: string | null = null;
    for (const word of splitValue(arg.trim())) {
      const amount = share === null ? parseLength(word, ctx) : null;
      if (amount !== null && typeof amount === 'object' && 'pct' in amount) {
        share = Math.min(100, Math.max(0, amount.pct));
        continue;
      }
      if (image !== undefined || color !== null) return undefined;
      color = parseColor(word);
      if (color !== null) continue;
      image = backgroundImageOf(word, ctx);
      if (image === undefined) return undefined;
    }
    if (image === undefined && color === null) return undefined;
    parts.push({ image: image ?? null, color, share });
  }
  return parts.length
    ? fadeKeyOf({ parts, text: absoluteImageText(text, ctx) })
    : undefined;
}

/**
 * A `url()` as an image's: its url, or the store's key for it where request
 * URL modifiers follow its string (CSS Values 5, 4.5.1.3) — the url with the
 * CORS mode, the referrer policy and the integrity metadata the store asks
 * the host for it under (`requestKeyed`), which a paint finds it by as it
 * finds an `<img crossorigin>`'s. Null for none, a url of nothing with
 * modifiers among it; undefined for a bad url, or modifiers that are not.
 */
function imageUrlOf(text: string): string | null | undefined {
  const modified = parseModifiedUrl(text);
  if (modified === null) return parseUrl(text);
  if (!modified) return undefined;
  const { url, modifiers } = modified;
  if (url === null) return null;
  return requestKeyed(withLinkParams(url, modifiers.params ?? []), {
    mode: modifiers.crossOrigin ?? null,
    integrity: modifiers.integrity,
    referrerPolicy: modifiers.referrerPolicy,
  });
}

/** Whether a background's part is an image's start: a `url()`, or a
 *  function that is an image. */
function startsImage(lower: string): boolean {
  return (
    lower.startsWith('url(') ||
    lower.startsWith('src(') ||
    lower.startsWith('image(') ||
    lower.startsWith('filter(') ||
    IMAGE_FUNCTION.test(lower)
  );
}

/**
 * A `filter()` (Filter Effects 1, 12): an image run through a filter list.
 * Of a gradient through colour functions alone — `invert()`, `sepia()`,
 * `hue-rotate()` and their kin, and `opacity()` — each of which is a map
 * of one colour to another, applied to the gradient's stops, which comes
 * to the gradient filtered: the maps are affine, and a gradient mixes its
 * stops linearly. Undefined for any other, as though the function were
 * not known: an image, a blur and a shadow need pixels.
 */
function filteredImageOf(
  text: string,
  ctx: UnitContext,
): BackgroundImage | undefined {
  const end = closingParen(text, 7);
  if (end < 0 || end < text.length - 1) return undefined;
  const args = splitCommas(text.slice(7, end));
  // `filter( <image>, <filter-value-list> )`, whose list is no `none`
  if (args.length !== 2) return undefined;
  const image = backgroundImageOf(args[0], ctx);
  if (!image) return undefined;
  const list = parseFilter(args[1], ctx);
  if (!list) return undefined;
  // an image's pixels are filtered as it is drawn (`filteredImage`)
  if (typeof image === 'string')
    return { url: image, density: 1, filter: list };
  if ('url' in image) return { ...image, filter: list };
  if (list.some((f) => f.fn === 'url')) return image;
  const colour = colourFilter(list);
  if (!colour) return image;
  if (colour.steps || colour.blur > 0) return undefined;
  const stops: GradientStop[] = [];
  for (const stop of image.stops) {
    const rgba = rgbaOf(stop.color);
    if (!rgba) return undefined;
    let r = rgba[0] * 255;
    let g = rgba[1] * 255;
    let b = rgba[2] * 255;
    for (const m of colour.matrices) {
      const r1 = m[0] * r + m[1] * g + m[2] * b + m[3];
      const g1 = m[4] * r + m[5] * g + m[6] * b + m[7];
      const b1 = m[8] * r + m[9] * g + m[10] * b + m[11];
      r = Math.min(255, Math.max(0, r1));
      g = Math.min(255, Math.max(0, g1));
      b = Math.min(255, Math.max(0, b1));
    }
    const a = rgba[3] * colour.alpha;
    stops.push({
      ...stop,
      color: `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${a})`,
    });
  }
  return { ...image, stops };
}

/** A `src()` (CSS Values 4, 4.5.1): the url its string names, its
 *  modifiers passed over; undefined where it holds no string. */
function srcUrl(text: string): string | null | undefined {
  const end = closingParen(text, 4);
  if (end < 0 || end < text.length - 1) return undefined;
  const quoted = QUOTED.exec(text.slice(4, end).trim());
  return quoted ? parseUrl(quoted[1]) : undefined;
}

/**
 * An `image()` (CSS Images 4, 2.2) of a url, a string that is one or a
 * colour: the url's image, or a colour's, which is the colour all over —
 * drawn here as a gradient of it alone. Its `ltr` and `rtl` are passed
 * over, and a colour after a url too, which is the image's only where the
 * url draws nothing. Undefined where it is none of those.
 */
function imageFunctionOf(text: string): BackgroundImage | undefined {
  const end = closingParen(text, 6);
  if (end < 0 || end < text.length - 1) return undefined;
  const args = splitCommas(text.slice(6, end)).map((a) => a.trim());
  if (!args.length || args.length > 2) return undefined;
  const first = args[0].replace(/^(?:ltr|rtl)\s+/i, '');
  if (args.length === 1) {
    const color = parseColor(first);
    if (color !== null) {
      return {
        kind: 'linear',
        angle: 180,
        corner: null,
        stops: [
          { color, at: null },
          { color, at: null },
        ],
      };
    }
  }
  if (args.length === 2 && parseColor(args[1]) === null) return undefined;
  if (/^url\(/i.test(first)) return parseUrl(first);
  const quoted = QUOTED.exec(first);
  return quoted && !quoted[2].trim() ? parseUrl(quoted[1]) : undefined;
}

/** The properties a `light-dark()` of `none` is an image in. */
const TAKES_IMAGE =
  /^(?:background|background-image|list-style|list-style-image|border-image|border-image-source|mask|mask-image|-webkit-mask|-webkit-mask-image|content)$/;

/** A value with each `light-dark()` branch that is `none` an image of
 *  transparency. */
function noneAsTransparent(value: string): string {
  return value.replace(
    // looked ahead for, so the comma after one is there for the next
    /(light-dark\(\s*)none(?=\s*,)|(,\s*)none(?=\s*\))/gi,
    (_, first, second) => `${first ?? second}image(transparent)`,
  );
}

/** `image-set()`, and `-webkit-image-set()`, which every engine reads as
 *  the same function. */
const IMAGE_SET = /^(?:-webkit-)?image-set\(/i;

/** An option's `<resolution>`: a number at or above 0, and its unit. */
const RESOLUTION =
  /^\+?(\d+(?:\.\d+)?(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)(x|dppx|dpi|dpcm)$/i;

/** Dots per CSS pixel in each unit (CSS Values 4, 7.4). */
const DPPX: Record<string, number> = {
  x: 1,
  dppx: 1,
  dpi: 1 / 96,
  dpcm: 2.54 / 96,
};

const QUOTED = /^("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')(.*)$/s;
const TYPE = /^type\(\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')\s*\)$/is;

/** One of an `image-set()`'s options: what it draws, its resolution in
 *  dppx, and its `type()`, as `pick` takes it. */
interface ImageSetOption extends ImageSource {
  image: string | Gradient | null;
  type: string | null;
}

/**
 * An `image-set()` (CSS Images 4, 2.4): the option this display shows, as
 * the image it is. Of its options — each a `url()`, a string that is one,
 * or a gradient, with a resolution, `1x` where it has none, and a
 * `type()` — those whose type does not decode here are passed over, and of
 * the rest the least dense at or above the scale is chosen, else the
 * densest; of two at one density, the first. That is `<img srcset>`'s
 * choice (`pick`), and Chrome, Firefox and WebKit all make it.
 *
 * A url chosen at a density other than 1x is a url and its density, which
 * is its size: a `2x` image is half its pixels across, as a background at
 * `background-size: auto`, a list marker or generated content. A drawing
 * the same (Firefox and WebKit; Chrome leaves an SVG at its own size).
 *
 * The scale is the element's: a cascade is made for one, so a style
 * computed for one display is computed again for another, and what an
 * `image-set()` chose goes with the lengths. Undefined where it is not an
 * `image-set()` — no options, an option that is none, two resolutions, a
 * nested one — which drops the declaration; null where it has no option
 * this decodes, an invalid image that is drawn as nothing, and the
 * declaration stands.
 */
function imageSetOf(
  text: string,
  ctx: UnitContext,
): BackgroundImage | undefined {
  const open = text.indexOf('(');
  const end = closingParen(text, open + 1);
  if (end < 0 || end < text.length - 1) return undefined;
  const options: ImageSetOption[] = [];
  for (const part of splitCommas(text.slice(open + 1, end))) {
    const option = imageSetOption(part, ctx);
    if (!option) return undefined;
    if (option.type === null || setTypeDecodes(option.type)) {
      options.push(option);
    }
  }
  const chosen = pick(options, ctx.scale);
  // an option of no resolution at all, `0x`, is an image that is none
  if (!chosen || !(chosen.density > 0)) return null;
  const { image, density } = chosen;
  return typeof image === 'string' && density !== 1
    ? { url: image, density }
    : image;
}

/** The URL an `image-set()` chooses at a display's `scale` and its
 *  density; null where it is none, or chooses no URL. For what reads one
 *  outside a style's computation, a `cursor`'s images. */
export function imageSetUrl(
  text: string,
  scale: number,
): { url: string; density: number } | null {
  if (!IMAGE_SET.test(text)) return null;
  const image = imageSetOf(text, { scale } as UnitContext);
  if (image === undefined) return null;
  const url = urlOf(image);
  return url === null ? null : { url, density: densityOf(image) };
}

/** An `image-set()` option, `[ <image> | <string> ] [ <resolution> ||
 *  type(<string>) ]?`; null where it is none. */
function imageSetOption(text: string, ctx: UnitContext): ImageSetOption | null {
  // a string ends at its quote, whatever follows it: `"a.png"2x`
  const quoted = QUOTED.exec(text);
  const [first, ...rest] = quoted
    ? [quoted[1], ...splitValue(quoted[2])]
    : splitValue(text);
  if (!first || rest.length > 2) return null;
  let image: string | Gradient | null;
  const lower = first.toLowerCase();
  if (quoted || lower.startsWith('url(')) {
    const url = quoted ? parseUrl(first) : imageUrlOf(first);
    if (url === undefined) return null;
    image = url;
  } else if (IMAGE_SET.test(first) || !IMAGE_FUNCTION.test(lower)) {
    // nor is one nested in another
    return null;
  } else image = parseGradient(first, ctx);
  let density: number | null = null;
  let type: string | null = null;
  for (const word of rest) {
    const resolution = RESOLUTION.exec(word);
    if (resolution) {
      if (density !== null) return null;
      density = Number(resolution[1]) * DPPX[resolution[2].toLowerCase()];
      continue;
    }
    if (isMathFunction(word)) {
      // a calculation of resolutions, which comes to none under 0
      const dppx = resolutionOf(word, false);
      if (dppx === null || density !== null) return null;
      density = dppx;
      continue;
    }
    const named = TYPE.exec(word);
    if (!named || type !== null) return null;
    type = parseUrl(named[1]) ?? '';
  }
  return {
    url: typeof image === 'string' ? image : '',
    density: density ?? 1,
    image,
    type,
  };
}

/** Whether an `image-set()` option's `type()` names one this decodes
 *  (`decodesImageType`). The string is the type as written: one with a
 *  parameter, white space round it, or nothing at all is a type no engine
 *  has — Chrome, Firefox and WebKit alike — where a `<source type>` is read
 *  for its essence. */
function setTypeDecodes(type: string): boolean {
  return /^[^\s;]+$/.test(type) && decodesImageType(type);
}

/** A background property's values, one a comma-separated layer, each read
 *  by `read`; null where one is not a value, which drops the declaration. */
function layerValues<T>(
  value: string,
  read: (part: string) => T | null,
): T[] | null {
  const out: T[] = [];
  for (const part of splitCommas(value)) {
    const v = read(part.trim());
    if (v === null) return null;
    out.push(v);
  }
  return out.length ? out : null;
}

interface BackgroundLayer {
  color: string | null;
  /** What `color` was read from, as `ComputedStyle.colorSource`. */
  colorSource: string | null;
  image: UrlImage | null;
  gradient: Gradient | null;
  /** The image as written, null for none (`backgroundImageText`). */
  imageText: string | null;
  repeat: ComputedStyle['backgroundRepeat'];
  size: ComputedStyle['backgroundSize'];
  attachment: ComputedStyle['backgroundAttachment'];
  origin: VisualBox;
  clip: BackgroundClip;
  /** Whether the clip is `text`, with `clip` its `border-area` or the
   *  border box (CSS Backgrounds 4, 2.1). */
  clipText: boolean;
  position: [Len, Len] | null;
}

/**
 * One layer of the `background` shorthand, read whole before anything is
 * set: each part at most once, and a token that is none of them — a
 * string, `red\;`, a second colour — makes the declaration invalid, and it
 * is dropped rather than resetting the background it meant to replace
 * (CSS 2.1 4.2). What CSS3 adds is read too, so that a declaration a
 * browser keeps is kept: `/ cover` after the position, `space` and `round`,
 * and a gradient, over the layer's colour.
 */
function readBackgroundLayer(
  text: string,
  ctx: UnitContext,
  last: boolean,
): BackgroundLayer | null {
  const parts = splitValue(text).flatMap(splitSlash);
  const layer: BackgroundLayer = {
    color: null,
    colorSource: null,
    image: null,
    gradient: null,
    imageText: null,
    repeat: REPEAT,
    size: 'auto',
    attachment: 'scroll',
    origin: 'padding-box',
    clip: 'border-box',
    clipText: false,
    position: null,
  };
  let seen = 0;
  const once = (bit: number): boolean => {
    if (seen & bit) return false;
    seen |= bit;
    return true;
  };
  let boxes = 0;
  for (let i = 0; i < parts.length;) {
    const part = parts[i];
    const v = part.toLowerCase();
    if (v === 'none' || startsImage(v)) {
      if (!once(1)) return null;
      if (v !== 'none') {
        const image = backgroundImageOf(part, ctx);
        if (image === undefined) return null;
        layer.image = urlImageOf(image);
        layer.gradient = gradientOf(image);
        layer.imageText = absoluteImageText(part, ctx);
      }
      i += 1;
    } else if (v === 'repeat-x' || v === 'repeat-y' || REPEATS.has(v)) {
      if (!once(2)) return null;
      const pair = REPEATS.has(v) && REPEATS.has(parts[i + 1]?.toLowerCase());
      const repeat = readRepeat(pair ? [v, parts[i + 1].toLowerCase()] : [v]);
      if (!repeat) return null;
      layer.repeat = repeat;
      i += pair ? 2 : 1;
    } else if (v === 'scroll' || v === 'fixed' || v === 'local') {
      if (!once(4)) return null;
      layer.attachment = v;
      i += 1;
    } else if (isVisualBox(v)) {
      // one box is both the origin and the clip, and a second the clip —
      // which `border-area` or `text` is instead of, and the one box the
      // origin
      if ((boxes += 1) > (seen & 96 ? 1 : 2)) return null;
      if (boxes === 1) layer.origin = v;
      if (!(seen & 96)) layer.clip = v;
      i += 1;
    } else if (v === 'border-area' || v === 'text') {
      if (boxes > 1 || !once(v === 'text' ? 64 : 32)) return null;
      // and either clip makes the one box there is the origin alone
      if (v === 'text') {
        layer.clipText = true;
        if (!(seen & 32)) layer.clip = 'border-box';
      } else {
        layer.clip = v;
      }
      i += 1;
    } else if (isPositionPart(v, ctx)) {
      if (!once(8)) return null;
      let end = i;
      while (
        end < parts.length &&
        isPositionPart(parts[end].toLowerCase(), ctx)
      ) {
        end += 1;
      }
      layer.position = positionPair(parts.slice(i, end), ctx, true);
      if (!layer.position) return null;
      i = end;
      if (parts[i] !== '/') continue;
      // `/ <size>`: `cover`, `contain`, or one or two lengths
      const first = parts[i + 1]?.toLowerCase();
      if (first === 'cover' || first === 'contain') {
        layer.size = first;
        i += 2;
      } else if (first !== undefined && isSizePart(first, ctx)) {
        const two =
          i + 2 < parts.length && isSizePart(parts[i + 2].toLowerCase(), ctx);
        layer.size =
          backgroundSizeOf(parts.slice(i + 1, i + (two ? 3 : 2)), ctx) ??
          'auto';
        i += two ? 3 : 2;
      } else {
        return null;
      }
    } else {
      const color = parseColor(part);
      if (color === null || !last || !once(16)) return null;
      layer.color = color;
      layer.colorSource = keptColorText(part, color);
      i += 1;
    }
  }
  return layer;
}

/**
 * A `linear-gradient()`, or null for any other image function and for one
 * that is no gradient: a direction by angle, by side or by corner, and its
 * colour stops.
 */
function parseLinearGradient(
  text: string,
  ctx: UnitContext,
): LinearGradient | null {
  const m = /^(repeating-)?linear-gradient\((.*)\)$/is.exec(text.trim());
  if (!m) return null;
  const args = splitCommas(m[2]).map((a) => a.trim());
  const out: LinearGradient = {
    kind: 'linear',
    angle: Math.PI,
    corner: null,
    stops: [],
  };
  if (m[1]) out.repeating = true;
  const first = withoutInterpolation(args[0] ?? '');
  let from = 0;
  if (!first || first.startsWith('to ')) {
    from = 1;
    const sides = first.split(/\s+/).slice(1).sort();
    const side = sides.join(' ');
    const SIDES: Record<string, number> = {
      top: 0,
      right: Math.PI / 2,
      bottom: Math.PI,
      left: (3 * Math.PI) / 2,
    };
    if (sides.length === 1 && side in SIDES) out.angle = SIDES[side];
    else if (sides.length === 2) {
      const [a, b] = sides;
      const vertical = a === 'bottom' || a === 'top' ? a : b;
      const horizontal = a === 'left' || a === 'right' ? a : b;
      if (vertical === horizontal) return null;
      out.corner = `${vertical} ${horizontal}` as LinearGradient['corner'];
    } else if (sides.length) return null;
  } else {
    const angle = /^(-?\d*\.?\d+)(deg|rad|grad|turn)?$/.exec(first);
    if (angle) {
      const n = Number(angle[1]);
      const unit = angle[2] ?? (n === 0 ? 'deg' : '');
      const turns: Record<string, number> = {
        deg: 1 / 360,
        rad: 1 / (2 * Math.PI),
        grad: 1 / 400,
        turn: 1,
      };
      if (!(unit in turns)) return null;
      out.angle = n * turns[unit] * 2 * Math.PI;
      from = 1;
    } else if (isMathFunction(first)) {
      // `calc(45deg * 2)`; a colour's `rgb(calc(…))` is no math function
      const deg = turnsOf(first, ctx);
      if (deg !== null) {
        out.angle = (deg * Math.PI) / 180;
        from = 1;
      }
    }
  }
  const stops = parseStops(args.slice(from), ctx, interpolationOf(args[0]));
  if (!stops) return null;
  Object.assign(out, stops);
  return out;
}

/**
 * A `radial-gradient()` (CSS Images 3, 3.2.1), or null for anything else:
 * an ending shape, `circle` or `ellipse`, and its size, in either order —
 * a keyword for the side or corner of the box it reaches, one length for a
 * circle's radius, or two lengths or percentages for an ellipse's — then
 * `at` and its centre, a position as `background-position` writes one;
 * each of the three may be left out, for an ellipse through the farthest
 * corner from the middle of the box. Its stops, and the space they mix
 * in, are a linear gradient's (`parseStops`), spaced along
 * the ray from the centre to the shape's edge.
 */
function parseRadialGradient(
  text: string,
  ctx: UnitContext,
): RadialGradient | null {
  const m = /^(repeating-)?radial-gradient\((.*)\)$/is.exec(text.trim());
  if (!m) return null;
  const args = splitCommas(m[2]).map((a) => a.trim());
  const out: RadialGradient = {
    kind: 'radial',
    circle: false,
    extent: null,
    radii: null,
    at: [{ pct: 50 }, { pct: 50 }],
    stops: [],
  };
  if (m[1]) out.repeating = true;
  const first = withoutInterpolation(args[0] ?? '');
  let from = 0;
  if (!first) from = 1;
  else if (parseColor(splitValue(first)[0]) === null) {
    from = 1;
    const words = splitValue(first);
    const at = words.indexOf('at');
    if (at >= 0) {
      const position = positionPair(words.slice(at + 1), ctx);
      if (!position) return null;
      out.at = position;
    }
    let shape: string | null = null;
    const sizes: Len[] = [];
    // the size is one run of words, the shape's keyword before or after it
    let sized = false;
    for (const word of at >= 0 ? words.slice(0, at) : words) {
      if (word === 'circle' || word === 'ellipse') {
        if (shape) return null;
        shape = word;
        if (sizes.length || out.extent) sized = true;
        continue;
      }
      if (sized || out.extent) return null;
      if (RADIAL_EXTENTS.has(word)) {
        if (sizes.length) return null;
        out.extent = word as RadialExtent;
        continue;
      }
      const read = parseLength(word, ctx);
      // a calculation below nought is nought (CSS Values 4, 10.12)
      const len =
        typeof read === 'number' && read < 0 && isMathFunction(word) ? 0 : read;
      if (len === null || len === AUTO || !notNegative(len)) return null;
      sizes.push(len);
    }
    if (sizes.length === 1) {
      // a circle's radius is a length: a percentage of what, the spec asks
      const [r] = sizes;
      if (shape === 'ellipse' || typeof r !== 'number') {
        return null;
      }
      out.circle = true;
      out.radii = [r, r];
    } else if (sizes.length === 2) {
      if (shape === 'circle') return null;
      out.radii = [sizes[0], sizes[1]];
    } else if (sizes.length) return null;
    else {
      out.circle = shape === 'circle';
      out.extent ??= 'farthest-corner';
    }
  }
  const stops = parseStops(args.slice(from), ctx, interpolationOf(args[0]));
  if (!stops) return null;
  Object.assign(out, stops);
  return out;
}

const RADIAL_EXTENTS = new Set([
  'closest-side',
  'closest-corner',
  'farthest-side',
  'farthest-corner',
]);

/** A gradient's first argument, lower-cased, without the colour
 *  interpolation method CSS Images 4 adds to it (`in oklab`, which
 *  Tailwind 4 writes), which `interpolationOf` reads. */
function withoutInterpolation(arg: string): string {
  return arg
    .toLowerCase()
    .replace(
      /\bin\s+[a-z0-9-]+(?:\s+(?:shorter|longer|increasing|decreasing)\s+hue)?/,
      '',
    )
    .trim();
}

/** A gradient's colour interpolation method, as its first argument writes
 *  it (`in oklch longer hue`), or null where it names none. */
function interpolationOf(arg: string): { space: string; hue: string } | null {
  const m =
    /(?:^|\s)in\s+([a-z0-9-]+)(?:\s+(shorter|longer|increasing|decreasing)\s+hue)?(?:\s|$)/i.exec(
      arg,
    );
  if (!m) return null;
  return { space: m[1].toLowerCase(), hue: (m[2] ?? 'shorter').toLowerCase() };
}

/** A colour CSS Color 4 calls legacy: one sRGB had before it, which a
 *  gradient with nothing else mixes in sRGB (CSS Images 4, 3.5.2). */
const MODERN_COLOR =
  /^(?:lab|lch|oklab|oklch|color|hwb|color-mix|light-dark|contrast-color)\(/i;

/**
 * A gradient's colour stops, each with no position, one or two, and the
 * hints between them; a single stop is a gradient of that one colour (CSS
 * Images 4, 3.5). Null where an argument is none of those. Where the
 * gradient mixes its colours in another space than sRGB — the one it
 * names, or oklab where a colour is no legacy one — or a hint moves a
 * transition's middle, the stops are made many: each transition is cut
 * into `MIX_STEPS` straight runs, the colours between worked out in that
 * space and with that hint, which is what every way a gradient is drawn
 * then draws (`expandStops`).
 */
function parseStops(
  args: string[],
  ctx: UnitContext,
  method: { space: string; hue: string } | null = null,
  /** How a stop's or a hint's position is read: a length, or for a conic
   *  gradient an angle as its share of a turn. */
  position: (part: string) => Len | null = (part) => parseLength(part, ctx),
): { stops: GradientStop[]; mix?: GradientMix } | null {
  const stops: GradientStop[] = [];
  /** Each stop's colour as written, which a transition is mixed from:
   *  the stop's own is clipped to sRGB for the context to draw. */
  const written: string[] = [];
  /** The hint before each stop, by the stop's index. */
  const hints: (Len | null)[] = [];
  let modern = false;
  let pendingHint: Len | null = null;
  for (const arg of args) {
    const parts = splitValue(arg);
    const color = parseColor(colorsInUnits(parts[0] ?? '', ctx));
    if (color === null) {
      // a hint, the midpoint of the transition between two stops
      if (parts.length === 1) {
        const hint = position(parts[0]);
        if (hint !== null && hint !== AUTO) {
          if (!stops.length || pendingHint !== null) return null;
          pendingHint = hint;
          continue;
        }
      }
      return null;
    }
    if (parts.length > 3) return null;
    // a colour of CSS Color 4's own, a relative one, or one with a
    // component it leaves out (`rgb(none 255 0)`), is no legacy one, and
    // takes the gradient to oklab; `rgb()` and `hsl()` without either are
    // legacy in any syntax (WPT's legacy-color-with-calc-gradient)
    if (
      MODERN_COLOR.test(parts[0]) ||
      /\(\s*from\s/i.test(parts[0]) ||
      MISSING_IN.test(parts[0])
    ) {
      modern = true;
    }
    const at = parts.slice(1).map((p) => position(p));
    if (at.some((p) => p === null || p === AUTO)) return null;
    if (!at.length) {
      hints[stops.length] = pendingHint;
      stops.push({ color, at: null });
      written.push(parts[0]);
    }
    for (const [k, p] of at.entries()) {
      hints[stops.length] = k === 0 ? pendingHint : null;
      stops.push({ color, at: p as Len });
      written.push(parts[0]);
    }
    pendingHint = null;
  }
  // a hint must stand between two stops
  if (pendingHint !== null || !stops.length) return null;
  // one stop is that colour all the way
  if (stops.length === 1) {
    stops.push({ color: stops[0].color, at: null });
    written.push(written[0]);
  }
  const space = method?.space ?? (modern ? 'oklab' : 'srgb');
  const hue = method?.hue ?? 'shorter';
  if (
    space === 'srgb' &&
    !hints.some((h) => h != null) &&
    // a component left out is its neighbour's, either side of the stop
    !written.some((c) => MISSING_IN.test(c))
  ) {
    return { stops };
  }
  // one with `currentColor` in it is mixed where it is used, whose colour
  // that is
  if (written.some((c) => /currentcolor/i.test(c))) {
    return { stops, mix: { written, hints, space, hue } };
  }
  return { stops: expandStops(stops, written, hints, space, hue) ?? stops };
}

/** A component a colour leaves out. */
const MISSING_IN = /(?:^|[\s(,/])none(?=[\s),/])/i;

/** Each gradient that waits for `currentColor` in the colour it was last
 *  used in: an element draws its own every paint. */
const IN_INK = new WeakMap<Gradient, { ink: string; gradient: Gradient }>();

/** A gradient as it is drawn on an element whose colour is `ink`: one that
 *  mixes outside sRGB, or by a hint, with `currentColor` in a stop has its
 *  stops made many here (`expandStops`), as any other has them as it is
 *  parsed. Mixed in sRGB for want of the colour, a `color-mix()` of it ran
 *  as a legacy colour does (WPT's css-backgrounds
 *  background-image-gradient-currentcolor-self-repaint). Every other
 *  gradient is itself. */
export function gradientInInk(gradient: Gradient, ink: string): Gradient {
  const { mix } = gradient;
  if (!mix) return gradient;
  const kept = IN_INK.get(gradient);
  if (kept?.ink === ink) return kept.gradient;
  const inked = (color: string) => color.replace(/currentcolor/gi, ink);
  const stops = gradient.stops.map((stop) => ({
    ...stop,
    color: parseColor(inked(stop.color)) ?? stop.color,
  }));
  const out: Gradient = {
    ...gradient,
    stops:
      expandStops(
        stops,
        mix.written.map(inked),
        mix.hints,
        mix.space,
        mix.hue,
      ) ?? stops,
  };
  delete out.mix;
  IN_INK.set(gradient, { ink, gradient: out });
  return out;
}

/** The math functions a colour's channel may be a calculation of. */
const CHANNEL_MATH =
  /\b(?:calc(?:-mix)?|sign|abs|min|max|clamp|round|mod|rem|sqrt|pow|exp|log|hypot|sin|cos|tan|asin|acos|atan|atan2)\(/gi;

/** A length only an element's style can resolve: one relative to a font,
 *  a line, the viewport or a container. */
const RELATIVE_LENGTH =
  /\d(?:r?(?:em|ex|cap|ch|ic|lh)|[sld]?v(?:w|h|i|b|min|max)|cq(?:w|h|i|b|min|max))\b/i;

const COLOR_FUNCTION =
  /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|contrast-color|alpha)\(/gi;

/**
 * A value whose colours' components may be calculations of the element's
 * lengths, `rgb(calc(50% + sign(1em - 10px) * 10%) 0 0)`, which only its
 * style can resolve (CSS Values 4, 10.13), as it reads once they are: each
 * calculation a colour function holds is written as the number, the
 * percentage or the angle it comes to. A value with no relative length in a
 * colour is as it was, for the price of a test.
 */
function colorsInUnits(value: string, ctx: UnitContext): string {
  if (!RELATIVE_LENGTH.test(value)) return value;
  let out = '';
  let from = 0;
  COLOR_FUNCTION.lastIndex = 0;
  for (let m = COLOR_FUNCTION.exec(value); m; m = COLOR_FUNCTION.exec(value)) {
    const end = closingAt(value, m.index);
    if (end < 0) break;
    out +=
      value.slice(from, m.index) + mathInUnits(value.slice(m.index, end), ctx);
    from = COLOR_FUNCTION.lastIndex = end;
  }
  return from === 0 ? value : out + value.slice(from);
}

/** Where the function that starts at `start` ends, past its bracket, or -1
 *  where nothing closes it. */
function closingAt(value: string, start: number): number {
  let depth = 0;
  for (let i = start; i < value.length; i += 1) {
    if (value[i] === '(') depth += 1;
    else if (value[i] === ')' && --depth === 0) return i + 1;
  }
  return -1;
}

/** `text` with each calculation in it that a relative length is in as what
 *  it comes to, and one that comes to nothing by itself — a relative
 *  colour's, `calc(l * sign(1em - 1px))` — with those inside it so. */
function mathInUnits(text: string, ctx: UnitContext): string {
  const math = new RegExp(CHANNEL_MATH);
  const lengths = (token: string): number | null => {
    const len = parseLength(token, ctx);
    return typeof len === 'number' ? len : null;
  };
  let out = '';
  let from = 0;
  for (let m = math.exec(text); m; m = math.exec(text)) {
    const end = closingAt(text, m.index);
    if (end < 0) break;
    const own = text.slice(m.index, end);
    out += text.slice(from, m.index);
    if (!RELATIVE_LENGTH.test(own)) out += own;
    else {
      const read = parseMathChannel(own.toLowerCase(), lengths);
      out += read
        ? `${read.value}${read.unit}`
        : m[0] + mathInUnits(own.slice(m[0].length), ctx);
    }
    from = math.lastIndex = end;
  }
  return out + text.slice(from);
}

/** How many straight runs a transition mixed in another space is drawn
 *  as: enough that what lies between them is within a level of the curve. */
const MIX_STEPS = 64;

/**
 * How many degrees of hue one of those runs goes round at most: past 120
 * degrees a transition is twice as many runs, and past 240 four times. So
 * half of one, stopped at the colour it has there, is cut where the whole is,
 * and the two are drawn the same; cut as many times each, they came to
 * either side of a half here and there, a level apart (WPT's
 * gradient-longer-hue-hsl-001).
 */
const HUE_STEP = 120 / MIX_STEPS;

/** How many times a run between two of those is halved where the mix bends
 *  away from it (`expandStops`): to a 1,024th of the transition. */
const MIX_DEPTH = 4;

/** The most stops halving makes a gradient (`expandStops`): past it the
 *  runs are drawn as they are. */
const MIX_STOPS_MOST = 1024;

/** A colour's channels as `mixIn` writes them, alpha in levels too. */
function channelsOf(color: string): number[] | null {
  const hex = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(color);
  if (hex) {
    const n = parseInt(hex[1], 16);
    const alpha = hex[2] ? parseInt(hex[2], 16) : 255;
    return [n >> 16, (n >> 8) & 255, n & 255, alpha];
  }
  const m =
    /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)$/i.exec(
      color,
    );
  if (!m) return null;
  return [+m[1], +m[2], +m[3], m[4] === undefined ? 255 : +m[4] * 255];
}

/** Whether a mix bends at `y` more than a level, between the steps `x` and
 *  `z` either side of it (`channelsOf` each). */
function bent(
  x: number[] | null,
  y: number[] | null,
  z: number[] | null,
): boolean {
  if (!x || !y || !z) return false;
  for (let i = 0; i < 4; i += 1) {
    if (Math.abs(x[i] - 2 * y[i] + z[i]) > 2) return true;
  }
  return false;
}

/** Whether `color` is more than a level from the straight run from `from`
 *  to `to`, at `f` along it, in any channel. */
function offRun(from: string, to: string, color: string, f: number): boolean {
  const x = channelsOf(from);
  const y = channelsOf(to);
  const z = channelsOf(color);
  if (!x || !y || !z) return false;
  for (let i = 0; i < 4; i += 1) {
    if (Math.abs(z[i] - (x[i] + (y[i] - x[i]) * f)) > 1) return true;
  }
  return false;
}

/** A position as a percentage and a length added to it, or null for one
 *  that is neither (`min()`, `max()`). */
function pctPx(len: Len): [number, number] | null {
  if (typeof len === 'number') return [0, len];
  if (len === AUTO || len.of) return null;
  return [len.pct, len.px ?? 0];
}

/**
 * The stops of a gradient made many (`parseStops`): positions spread as
 * `stopOffsets` spreads them, worked out as a percentage and a length
 * where the box is not known yet, and between each two of them the colours
 * of the transition, in `space`, eased by its hint. A transition is mixed
 * from the colours as written, outside sRGB as much as in it, as CSS
 * Images 4, 3.5.2 has it, and only what it comes to is clipped: mixed from
 * the stops clipped, `lch()` stops a hue apart came to another path round
 * the hue. Null where a position
 * is one that cannot be spread so, which draws as before.
 */
function expandStops(
  stops: GradientStop[],
  written: string[],
  hints: (Len | null)[],
  space: string,
  hue: string,
): GradientStop[] | null {
  const at: ([number, number] | null)[] = [];
  for (const stop of stops) {
    if (stop.at === null) at.push(null);
    else {
      const p = pctPx(stop.at);
      if (!p) return null;
      at.push(p);
    }
  }
  at[0] ??= [0, 0];
  at[at.length - 1] ??= [100, 0];
  for (let i = 1; i < at.length; i += 1) {
    if (at[i] !== null) continue;
    let j = i;
    while (at[j] === null) j += 1;
    const from = at[i - 1]!;
    const to = at[j]!;
    for (let k = i; k < j; k += 1) {
      const f = (k - i + 1) / (j - i + 1);
      at[k] = [
        from[0] + (to[0] - from[0]) * f,
        from[1] + (to[1] - from[1]) * f,
      ];
    }
  }
  const lenOf = ([pct, px]: [number, number]): Len =>
    pct === 0 ? px : { pct, px };
  const out: GradientStop[] = [{ color: stops[0].color, at: lenOf(at[0]!) }];
  for (let i = 1; i < stops.length; i += 1) {
    const a = at[i - 1]!;
    const b = at[i]!;
    const c0 = stops[i - 1].color;
    const c1 = stops[i].color;
    const hint = hints[i] ? pctPx(hints[i]!) : null;
    // where the hint is along the transition: a fraction only where its
    // ends and it are all of one kind, percentages or lengths
    let middle = 0.5;
    if (hint) {
      const span = (k: 0 | 1): number => b[k] - a[k];
      const k = span(0) !== 0 || hint[0] !== 0 ? 0 : 1;
      const other = k === 0 ? 1 : 0;
      if (a[other] === b[other] && hint[other] === a[other] && span(k) !== 0) {
        middle = (hint[k] - a[k]) / span(k);
      }
    }
    const eased = (t: number): number => {
      if (!hint || middle === 0.5) return t;
      if (middle <= 0) return 1;
      if (middle >= 1) return 0;
      return Math.pow(t, Math.log(0.5) / Math.log(middle));
    };
    // a component a stop leaves out is its neighbour's, another one either
    // side of it, which is two colours at the one place
    const missing =
      MISSING_IN.test(written[i - 1]) || MISSING_IN.test(written[i]);
    const straight = space === 'srgb' && (!hint || middle === 0.5);
    const plain = straight && !missing;
    let last = c1;
    const mixable = !plain && c0 !== c1 && !/currentcolor/i.test(c0 + c1);
    if (mixable || (hint && c0 !== c1 && !/currentcolor/i.test(c0 + c1))) {
      // the colours as written where both are read so, else as drawn
      const unclipped = mixIn(written[i - 1], written[i], 0, space, hue);
      const [m0, m1] = unclipped ? [written[i - 1], written[i]] : [c0, c1];
      const mixAt = (t: number): string | null =>
        mixIn(m0, m1, eased(t), space, hue);
      const push = (t: number, color: string): void => {
        out.push({
          color,
          at: lenOf([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]),
        });
      };
      // a run between two steps is drawn straight in sRGB, which the mix
      // is not: where its middle is more than a level from the run's, the
      // run is cut there, as far as `MIX_DEPTH` halvings. Where the mix
      // clips to sRGB it bends sharply, and a run across the bend was
      // tens of levels off (WPT's gradient-decreasing-hue-lch)
      const refine = (
        t0: number,
        from: string,
        t1: number,
        to: string,
        depth: number,
      ): boolean => {
        if (depth === 0 || out.length >= MIX_STOPS_MOST) return true;
        const t = (t0 + t1) / 2;
        const color = mixAt(t);
        if (color === null) return false;
        // the middle alone can sit on the run with a bend either side of it
        const quarter = mixAt((3 * t0 + t1) / 4);
        const last = mixAt((t0 + 3 * t1) / 4);
        if (
          !offRun(from, to, color, 0.5) &&
          (quarter === null || !offRun(from, to, quarter, 0.25)) &&
          (last === null || !offRun(from, to, last, 0.75))
        ) {
          return true;
        }
        if (!refine(t0, from, t, color, depth - 1)) return false;
        push(t, color);
        return refine(t, color, t1, to, depth - 1);
      };
      // the steps first; a run is looked into only where the steps either
      // side of it say the mix bends there, so one that bends nowhere
      // costs what it did
      const arc = hueArc(m0, m1, space, hue);
      let steps = straight ? 1 : MIX_STEPS;
      while (arc > steps * HUE_STEP + 1e-6) steps *= 2;
      const grid: string[] = [];
      for (let k = 0; k <= steps; k += 1) {
        const color = mixAt(k / steps);
        if (color === null) break;
        grid.push(color);
      }
      const levels = grid.map(channelsOf);
      const bends = levels.map((y, k) =>
        k > 0 && k < grid.length - 1
          ? bent(levels[k - 1], y, levels[k + 1])
          : false,
      );
      if (missing && grid.length > steps) {
        if (i === 1) out.length = 0;
        // each as a stop written so is drawn
        push(0, parseColor(grid[0]) ?? grid[0]);
        last = parseColor(grid[steps]) ?? grid[steps];
      }
      for (let k = 1; k < grid.length; k += 1) {
        const t0 = (k - 1) / steps;
        const t = k / steps;
        if (
          (bends[k - 1] || bends[k]) &&
          !refine(t0, grid[k - 1], t, grid[k], MIX_DEPTH)
        ) {
          break;
        }
        if (k < steps) push(t, grid[k]);
      }
    }
    out.push({ color: last, at: lenOf(b) });
  }
  return out;
}

/** A gradient function's image, where it is one this draws. */
function parseGradient(text: string, ctx: UnitContext): Gradient | null {
  // a prefixed one draws as the unprefixed gradient it is written again as
  const plain = unprefixedGradient(text);
  if (plain === null) return null;
  if (plain !== undefined) text = plain;
  return (
    parseLinearGradient(text, ctx) ??
    parseRadialGradient(text, ctx) ??
    parseConicGradient(text, ctx)
  );
}

/** An angle as a share of a turn, in degrees, or null for none. */
function turnsOf(part: string, ctx?: UnitContext): number | null {
  const m =
    /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(deg|rad|grad|turn)?$/i.exec(
      part.trim(),
    );
  if (!m) {
    // a math function that comes to an angle, a length in it the
    // element's: `from calc(Infinity * 1deg)`, whose infinity is held to
    // the largest angle there is (CSS Values 4, 10.9)
    if (!ctx || !isMathFunction(part.trim())) return null;
    return parseMathAngleWith(part.trim(), (token) => {
      const len = parseLength(token, ctx);
      return typeof len === 'number' ? len : null;
    });
  }
  const n = Number(m[1]);
  const unit = (m[2] ?? (n === 0 ? 'deg' : '')).toLowerCase();
  const per: Record<string, number> = {
    deg: 1,
    rad: 180 / Math.PI,
    grad: 0.9,
    turn: 360,
  };
  return unit in per ? n * per[unit] : null;
}

/**
 * A `conic-gradient()` (CSS Images 4, 3.3), or null for anything else:
 * `from` an angle, `at` a position as `background-position` writes one,
 * and a colour interpolation method, each optional, then the stops, whose
 * positions are angles or percentages of a turn.
 */
function parseConicGradient(
  text: string,
  ctx: UnitContext,
): ConicGradient | null {
  const m = /^(repeating-)?conic-gradient\((.*)\)$/is.exec(text.trim());
  if (!m) return null;
  const args = splitCommas(m[2]).map((a) => a.trim());
  const out: ConicGradient = {
    kind: 'conic',
    from: 0,
    at: [{ pct: 50 }, { pct: 50 }],
    stops: [],
  };
  if (m[1]) out.repeating = true;
  const first = withoutInterpolation(args[0] ?? '');
  let from = 0;
  const words = splitValue(first);
  if (!first || words[0] === 'from' || words[0] === 'at') {
    from = 1;
    let i = 0;
    if (words[i] === 'from') {
      const deg = turnsOf(words[i + 1] ?? '', ctx);
      if (deg === null) return null;
      out.from = (deg * Math.PI) / 180;
      i += 2;
    }
    if (words[i] === 'at') {
      const position = positionPair(words.slice(i + 1), ctx);
      if (!position) return null;
      out.at = position;
      i = words.length;
    }
    if (i < words.length) return null;
  }
  const stops = parseStops(
    args.slice(from),
    ctx,
    interpolationOf(args[0]),
    (part) => {
      const deg = turnsOf(part, ctx);
      if (deg !== null) return deg === 0 ? 0 : { pct: deg / 3.6 };
      // a calculation of percentages, and of angles with them, which are as
      // much of a turn as they are
      if (isMathFunction(part) && mathAnglePercentage(part)) {
        const turned = parseLength(
          part.replace(ANGLE_IN, (_, n: string, unit: string) => {
            const degrees = parseAngle(`${n}${unit}`, false)!;
            return `${degrees / 3.6}%`;
          }),
          ctx,
        );
        return turned === null || turned === AUTO
          ? null
          : { pct: resolve(turned, 100) };
      }
      const len = parseLength(part, ctx);
      // a percentage is of a turn; a length is no position round one
      return len !== null && typeof len === 'object' && !len.px && !len.of
        ? len
        : null;
    },
  );
  if (!stops) return null;
  Object.assign(out, stops);
  return out;
}

/** An angle in a calculation. */
const ANGLE_IN =
  /(?<![\w.])([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(deg|grad|rad|turn)\b/gi;

/** The images CSS3 has beyond `url()`, which a layer may name: a linear
 *  and a radial gradient are drawn, repeating or not, and the rest draw as
 *  nothing. */
const IMAGE_FUNCTION =
  /^(?:-(?:webkit|moz|o|ms)-)?(?:(?:repeating-)?(?:linear|radial|conic)-gradient|gradient|image-set|cross-fade|element|paint)\(/;

function isPositionPart(word: string, ctx: UnitContext): boolean {
  return (
    word in HORIZONTAL || word in VERTICAL || positionLength(word, ctx) !== null
  );
}

function isSizePart(word: string, ctx: UnitContext): boolean {
  if (word === 'auto') return true;
  const len = positionLength(word, ctx);
  if (len === null || len === AUTO) return false;
  // a calculation is held to the range, where a length out of it is none
  if (isMathFunction(word)) return true;
  return typeof len === 'number' ? len >= 0 : len.pct >= 0;
}

type WhiteSpace = ComputedStyle['whiteSpace'];
type Collapse = 'collapse' | 'preserve' | 'preserve-breaks';

/** What each `white-space` keeps of the white space (CSS Text 4, 3.1). */
const COLLAPSE_OF: Record<WhiteSpace, Collapse> = {
  normal: 'collapse',
  nowrap: 'collapse',
  pre: 'preserve',
  'pre-wrap': 'preserve',
  'pre-line': 'preserve-breaks',
};

function wrapsIn(whiteSpace: WhiteSpace): boolean {
  return whiteSpace !== 'nowrap' && whiteSpace !== 'pre';
}

/** The `white-space` of a collapse and a wrap. Kept breaks and no wrapping
 *  have no keyword of their own, and keep their breaks, as `pre-line`. */
function whiteSpaceOf(collapse: Collapse, wrap: boolean): WhiteSpace {
  if (collapse === 'collapse') return wrap ? 'normal' : 'nowrap';
  if (collapse === 'preserve') return wrap ? 'pre-wrap' : 'pre';
  return 'pre-line';
}

/** An intrinsic size keyword, with the prefixes browsers still read, or
 *  `fit-content()` of a length or a percentage (CSS Sizing 3, 3.1) — a
 *  width's, where a height's is its content height as the keyword is;
 *  null for anything else. */
/** What `reading-flow` takes (CSS Display 4, 4.1). */
const READING_FLOWS = new Set([
  'normal',
  'flex-visual',
  'flex-flow',
  'grid-rows',
  'grid-columns',
  'grid-order',
  'grid-lanes-track',
  'grid-lanes-flow',
  'grid-lanes-order',
  'source-order',
]);

/** A size's field for what it is as a `calc-size()`. */
type SizeField =
  | 'widthSize'
  | 'heightSize'
  | 'minWidthSize'
  | 'maxWidthSize'
  | 'minHeightSize'
  | 'maxHeightSize';

/**
 * `width`, `height` or one of their limits as a `calc-size()`: true where
 * the value is one, which leaves the declaration as it was where the
 * property does not take it. Any other value is the caller's.
 */
function setCalcSize(
  style: ComputedStyle,
  name: string,
  value: string,
  ctx: UnitContext,
): boolean {
  const field = camel(name);
  const fields = style as unknown as Record<string, unknown>;
  const stretch = stretchArgument(value, ctx);
  if (stretch !== null) {
    stretches.any = true;
    fields[field] = stretch;
    fields[`${field}Keyword`] = null;
    fields[`${field}Size`] = { size: 0, plus: 0, stretch };
    // what an `anchor-size()` before it left
    setAnchorSize(
      style,
      field as AnchorSizeField,
      value,
      name.endsWith('width') ? 'width' : 'height',
      ctx,
    );
    return true;
  }
  if (!CALC_SIZE.test(value)) return false;
  const calc = calcSizeOf(value, name, ctx);
  if (!calc) return true;
  fields[field] = calc.len ?? (name.startsWith('max-') ? 'none' : AUTO);
  fields[`${field}Keyword`] = calc.keyword;
  fields[`${field}Size`] = calc.sized;
  // what an `anchor-size()` before it left
  setAnchorSize(
    style,
    field as AnchorSizeField,
    value,
    name.endsWith('width') ? 'width' : 'height',
    ctx,
  );
  return true;
}

/** A `stretch()`'s argument, a length or a percentage that is not negative
 *  (CSS Sizing 4, 6.2); null for anything else. */
function stretchArgument(value: string, ctx: UnitContext): Len | null {
  const m = /^\s*stretch\((.*)\)\s*$/is.exec(value);
  if (!m) return null;
  const len = nonNegativeLen(parseLength(m[1], ctx), m[1].trim());
  return len === AUTO ? null : len;
}

function contentSizeOf(value: string, ctx: UnitContext): ContentSize | null {
  const word = value.trim().toLowerCase();
  if (
    word === 'stretch' ||
    word === '-webkit-fill-available' ||
    word === '-moz-available'
  ) {
    return 'stretch';
  }
  const v = word.replace(/^-(?:webkit|moz)-/, '');
  if (v === 'min-content' || v === 'max-content' || v === 'fit-content') {
    return v;
  }
  const m = /^fit-content\((.*)\)$/s.exec(v);
  if (!m) return null;
  const fit = parseLength(m[1], ctx);
  if (fit === null || fit === AUTO || !notNegative(fit)) return null;
  return { fit };
}

/** A `background-size`: `cover`, `contain`, `auto`, or one or two of a
 *  length, a percentage and `auto`, the second `auto` where there is none;
 *  null for what is none of these. */
function backgroundSizeOf(
  parts: string[],
  ctx: UnitContext,
): ComputedStyle['backgroundSize'] | null {
  const words = parts.map((p) => p.toLowerCase());
  if (words.length === 1 && (words[0] === 'cover' || words[0] === 'contain')) {
    return words[0];
  }
  if (!words.length || words.length > 2) return null;
  if (!words.every((w) => isSizePart(w, ctx))) return null;
  const axis = (w: string | undefined): Len | 'auto' => {
    if (w === undefined || w === 'auto') return 'auto';
    const len = positionLength(w, ctx);
    if (len === null || len === AUTO) return 'auto';
    if (typeof len === 'number') return Math.max(0, len);
    return len.pct < 0 && !len.px && !len.of ? { pct: 0 } : len;
  };
  const width = axis(words[0]);
  const height = axis(words[1]);
  return width === 'auto' && height === 'auto' ? 'auto' : [width, height];
}

/** `center/cover` is three tokens, as `center / cover` is. */
function splitSlash(part: string): string[] {
  if (!part.includes('/') || part.includes('(')) return [part];
  return part.split(/(\/)/).filter(Boolean);
}

type VariantKind = 'numeric' | 'caps' | 'ligatures' | 'position';

/** A `::marker`'s `font-variant-numeric` in the user agent's sheet (CSS
 *  Lists 3, 3.1.1), `tabular-nums`: digits as wide as one another, so the
 *  numbers down a list end in a line. */
export const MARKER_NUMERIC = 'tnum=1';

/** Each `font-variant` keyword: the longhand it belongs to and the features
 *  it stands for (CSS Fonts 3, 6). */
const VARIANTS: Record<string, [VariantKind, string]> = {
  'lining-nums': ['numeric', 'lnum=1'],
  'oldstyle-nums': ['numeric', 'onum=1'],
  'proportional-nums': ['numeric', 'pnum=1'],
  'tabular-nums': ['numeric', 'tnum=1'],
  'diagonal-fractions': ['numeric', 'frac=1'],
  'stacked-fractions': ['numeric', 'afrc=1'],
  ordinal: ['numeric', 'ordn=1'],
  'slashed-zero': ['numeric', 'zero=1'],
  'small-caps': ['caps', 'smcp=1'],
  'all-small-caps': ['caps', 'c2sc=1,smcp=1'],
  'petite-caps': ['caps', 'pcap=1'],
  'all-petite-caps': ['caps', 'c2pc=1,pcap=1'],
  unicase: ['caps', 'unic=1'],
  'titling-caps': ['caps', 'titl=1'],
  'common-ligatures': ['ligatures', 'liga=1,clig=1'],
  'no-common-ligatures': ['ligatures', 'liga=0,clig=0'],
  'discretionary-ligatures': ['ligatures', 'dlig=1'],
  'no-discretionary-ligatures': ['ligatures', 'dlig=0'],
  'historical-ligatures': ['ligatures', 'hlig=1'],
  'no-historical-ligatures': ['ligatures', 'hlig=0'],
  contextual: ['ligatures', 'calt=1'],
  'no-contextual': ['ligatures', 'calt=0'],
  sub: ['position', 'subs=1'],
  super: ['position', 'sups=1'],
};

/** The group each `font-variant` keyword excludes the rest of, where it
 *  is not its longhand's whole: caps and position have one each. */
const VARIANT_GROUPS: Readonly<Record<string, string>> = {
  'lining-nums': 'figures',
  'oldstyle-nums': 'figures',
  'proportional-nums': 'spacing',
  'tabular-nums': 'spacing',
  'diagonal-fractions': 'fractions',
  'stacked-fractions': 'fractions',
  ordinal: 'ordinal',
  'slashed-zero': 'zero',
  'common-ligatures': 'common',
  'no-common-ligatures': 'common',
  'discretionary-ligatures': 'discretionary',
  'no-discretionary-ligatures': 'discretionary',
  'historical-ligatures': 'historical',
  'no-historical-ligatures': 'historical',
  contextual: 'contextual',
  'no-contextual': 'contextual',
};

const VARIANT_FIELDS = {
  numeric: 'fontVariantNumeric',
  caps: 'fontVariantCaps',
  ligatures: 'fontVariantLigatures',
  position: 'fontVariantPosition',
} as const;

const ALL_VARIANTS: VariantKind[] = [
  'numeric',
  'caps',
  'ligatures',
  'position',
];

/** The features `font-variant-ligatures: none` turns off. */
const NO_LIGATURES = 'liga=0,clig=0,dlig=0,hlig=0,calt=0';

/**
 * `font-variant` from its longhands: each keyword in the order the shorthand
 * is serialized, whatever order it was written in. `none` is `font-variant-
 * ligatures`' alone, so beside anything else the shorthand cannot say it, and
 * reads ''.
 */
/** One `font-variant` longhand's value, its keywords in the shorthand's
 *  order. */
export function fontVariantPartText(
  style: ComputedStyle,
  kind: 'ligatures' | 'caps' | 'numeric' | 'position',
): string {
  const held = style[VARIANT_FIELDS[kind]];
  if (!held) return 'normal';
  if (kind === 'ligatures' && held === NO_LIGATURES) return 'none';
  const words: string[] = [];
  for (const word of Object.keys(VARIANTS)) {
    const [of, features] = VARIANTS[word];
    if (of !== kind) continue;
    const named =
      kind === 'caps'
        ? held === features
        : `,${held},`.includes(`,${features},`);
    if (named) words.push(word);
  }
  return words.join(' ') || 'normal';
}

export function fontVariantText(style: ComputedStyle): string {
  const {
    fontVariantLigatures: ligatures,
    fontVariantCaps: caps,
    fontVariantNumeric: numeric,
    fontVariantPosition: position,
  } = style;
  const unsaid = style.fontUnsaidText;
  const alternates = unsaid['font-variant-alternates'];
  const eastAsian = unsaid['font-variant-east-asian'];
  const emoji = unsaid['font-variant-emoji'];
  const others = alternates || eastAsian || emoji;
  if (!ligatures && !caps && !numeric && !position && !others) return 'normal';
  if (ligatures === NO_LIGATURES) {
    return caps || numeric || position || others ? '' : 'none';
  }
  const words: string[] = [];
  // in the order the shorthand is serialized (CSS Fonts 4, 6.11)
  for (const kind of [
    'ligatures',
    'caps',
    'alternates',
    'numeric',
    'east-asian',
    'position',
    'emoji',
  ] as const) {
    if (kind === 'alternates' || kind === 'east-asian' || kind === 'emoji') {
      const text = unsaid[`font-variant-${kind}`];
      if (text) words.push(text);
      continue;
    }
    const held = style[VARIANT_FIELDS[kind]];
    for (const word of Object.keys(VARIANTS)) {
      const [of, features] = VARIANTS[word];
      if (of !== kind) continue;
      // `all-small-caps` holds what `small-caps` does and more
      const named =
        kind === 'caps'
          ? held === features
          : `,${held},`.includes(`,${features},`);
      if (named) words.push(word);
    }
  }
  return words.join(' ');
}

/**
 * A `font-variant` longhand's value, or the shorthand's (`kind` null), as
 * the fields it sets; null for a value it does not take. The shorthand
 * sets all four, the ones it names nothing of back to `normal`.
 */
function parseFontVariant(
  value: string,
  kind: VariantKind | null,
): Partial<ComputedStyle> | null {
  const words = value.trim().toLowerCase().split(/\s+/);
  const kinds = kind ? [kind] : ALL_VARIANTS;
  const named: Partial<Record<VariantKind, string[]>> = {};
  if (words.length === 1 && words[0] === 'normal') {
    // every longhand the value sets goes back to none
  } else if (
    words.length === 1 &&
    words[0] === 'none' &&
    (kind === null || kind === 'ligatures')
  ) {
    named.ligatures = [NO_LIGATURES];
  } else {
    // each of a longhand's exclusive groups at most once (CSS Fonts 4,
    // 6.4-6.7): a caps value and a position are one keyword, and a
    // ligature, figure, spacing or fraction value one of each pair
    const groups = new Set<string>();
    for (const word of words) {
      const known = VARIANTS[word];
      if (!known || !kinds.includes(known[0])) return null;
      const group = VARIANT_GROUPS[word] ?? known[0];
      if (groups.has(group)) return null;
      groups.add(group);
      (named[known[0]] ??= []).push(known[1]);
    }
  }
  const fields: Partial<ComputedStyle> = {};
  for (const k of kinds) {
    fields[VARIANT_FIELDS[k]] = (named[k] ?? []).join(',');
  }
  return fields;
}

/** `font-feature-settings`: `"tnum", "liga" 0, "ss01" on` as `tnum=1,…`,
 *  '' for `normal`, and null for a value that is neither. */
function parseFeatureSettings(
  value: string,
  ctx: UnitContext | null = null,
): string | null {
  const v = value.trim();
  if (v.toLowerCase() === 'normal') return '';
  const pairs: string[] = [];
  for (const part of splitCommas(v)) {
    const m =
      /^(["'])([\x20-\x7e]{4})\1(?:\s+(on|off|\d+|[a-z-]+\(.*\)))?$/is.exec(
        part.trim(),
      );
    if (!m) return null;
    const setting = (m[3] ?? 'on').toLowerCase();
    // an integer a math function comes to is rounded to the nearest, and
    // held at nought (CSS Values 4, 10.12): `"vert" calc(2)` is 2
    const math = /\(/.test(setting) ? numberIn(setting, ctx) : null;
    if (/\(/.test(setting) && math === null) return null;
    const n =
      math !== null
        ? Math.max(0, Math.round(math))
        : setting === 'on'
          ? 1
          : setting === 'off'
            ? 0
            : Number(setting);
    pairs.push(`${m[2]}=${n}`);
  }
  return pairs.join(',');
}

/** A longhand of `font` that no text is set by here (`UNSAID_FONT`): its bit
 *  of `fontUnsaid`, its initial value, and whether a lower-cased value that
 *  is not that one is one it takes. */
interface UnsaidFont {
  bit: number;
  initial: string;
  takes(value: string): boolean;
}

/** Whether every word of an `a || b || c` is of a kind, and no two of one. */
function eachOnce(
  value: string,
  kindOf: (word: string) => string | null,
): boolean {
  const seen = new Set<string>();
  for (const word of splitValue(value)) {
    const kind = kindOf(word);
    if (kind === null || seen.has(kind)) return false;
    seen.add(kind);
  }
  return true;
}

const EAST_ASIAN: UnsaidFont = {
  bit: 1,
  initial: 'normal',
  takes: (value) =>
    eachOnce(value, (word) =>
      /^(?:jis78|jis83|jis90|jis04|simplified|traditional)$/.test(word)
        ? 'form'
        : /^(?:full-width|proportional-width)$/.test(word)
          ? 'width'
          : word === 'ruby'
            ? 'ruby'
            : null,
    ),
};

/** An identifier, its escapes and its letters past ASCII among them (CSS
 *  Syntax 3, 4.3.10), as a value in lower case writes one. */
const ESCAPE = String.raw`\\(?:[0-9a-f]{1,6}[ \t\n\r\f]?|[^\n\r\f0-9a-f])`;
const IDENT = String.raw`(?:--|-?(?:[a-z_]|[^\x00-\x7f]|${ESCAPE}))(?:[-\w]|[^\x00-\x7f]|${ESCAPE})*`;

/** One word of a `font-variant-alternates` (CSS Fonts 4, 6.8): only two of
 *  its functions take a list, and a name is any identifier. */
const ALTERNATE = new RegExp(
  String.raw`^(?:historical-forms|(?:stylistic|swash|ornaments|annotation)\(\s*${IDENT}\s*\)|(?:styleset|character-variant)\(\s*${IDENT}(?:\s*,\s*${IDENT})*\s*\))$`,
);

const ALTERNATES: UnsaidFont = {
  bit: 2,
  initial: 'normal',
  takes: (value) =>
    eachOnce(value, (word) =>
      ALTERNATE.test(word) ? word.split('(')[0] : null,
    ),
};

const EMOJI: UnsaidFont = {
  bit: 4,
  initial: 'normal',
  takes: (value) => /^(?:text|emoji|unicode)$/.test(value),
};

/** The longhands a `font-variant` sets that no text is set by here, whose
 *  bits are `VARIANT_UNSAID`. */
const UNSAID_VARIANTS = [EAST_ASIAN, ALTERNATES, EMOJI];
const VARIANT_UNSAID = 1 | 2 | 4;

/** `font-size-adjust`: a number or `from-font`, after a metric or not. */
function isSizeAdjust(value: string): boolean {
  const [first, second, more] = splitValue(value);
  if (more !== undefined) return false;
  if (
    second !== undefined &&
    !/^(?:ex-height|cap-height|ch-width|ic-width|ic-height)$/.test(first)
  ) {
    return false;
  }
  const last = second ?? first;
  const n = parseNumber(last);
  // a calculation is held to nought, where a number below it is refused
  return last === 'from-font' || (n !== null && n >= 0) || isMathFunction(last);
}

/** What `font-size-adjust` holds the first available font to. */
export interface SizeAdjust {
  metric: 'ex-height' | 'cap-height' | 'ch-width' | 'ic-width' | 'ic-height';
  /** The aspect, a metric over the size, or the font's own. */
  value: number | 'from-font';
}

/** A `font-size-adjust` other than `none` (CSS Fonts 5, 2.5), which
 *  `isSizeAdjust` has taken: a calculation the number it comes to, held to
 *  nought, a length in it the element's. */
function sizeAdjustOf(value: string, ctx: UnitContext): SizeAdjust | null {
  const words = splitValue(value.trim().toLowerCase());
  const metric = (
    words.length === 2 ? words[0] : 'ex-height'
  ) as SizeAdjust['metric'];
  const last = words[words.length - 1];
  if (last === 'from-font') return { metric, value: 'from-font' };
  let n = parseNumber(last);
  if (n === null && isMathFunction(last)) {
    n = parseMathNumberWith(last, (token) => {
      const len = parseLength(token, ctx);
      return typeof len === 'number' ? len : null;
    });
  }
  return n === null ? null : { metric, value: Math.max(0, n) };
}

/** One object a value of `font-variation-settings`, by its text. */
const VARIATION_SETTINGS = new Map<string, Readonly<Record<string, number>>>();

/** `font-variation-settings`' axes and values, a tag's last value standing,
 *  or null where it names none: one object for a value, as the text engine
 *  compares them. */
function variationSettingsOf(
  value: string,
): Readonly<Record<string, number>> | null {
  const axes = new Map<string, number>();
  for (const part of splitCommas(value)) {
    const m = /^(["'])([\x20-\x7e]{4})\1\s*(.+)$/.exec(part.trim());
    const n = m ? parseNumber(m[3]) : null;
    if (!m || n === null) return null;
    axes.delete(m[2]);
    axes.set(m[2], n);
  }
  if (!axes.size) return null;
  // by the tags' order, so that one value is one object however written
  const sorted = [...axes].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const key = sorted.map(([tag, n]) => `${tag}=${n}`).join(',');
  let settings = VARIATION_SETTINGS.get(key);
  if (!settings) {
    if (VARIATION_SETTINGS.size > 256) VARIATION_SETTINGS.clear();
    settings = Object.freeze(Object.fromEntries(sorted));
    VARIATION_SETTINGS.set(key, settings);
  }
  return settings;
}

/** `font-variation-settings` as `getComputedStyle` reads it: from the
 *  settings the text is set with, which an animation runs, where the text
 *  kept beside them is the declared value's alone (`fontUnsaidText`). */
export function variationSettingsText(style: ComputedStyle): string {
  const settings = style.fontVariationSettings;
  if (!settings) return 'normal';
  return Object.keys(settings)
    .map((tag) => `${JSON.stringify(tag)} ${numberText(settings[tag])}`)
    .join(', ');
}

/** `font-variation-settings`: `"wght" 500, "wdth" 90`. */
function isVariationSettings(value: string): boolean {
  return splitCommas(value).every((part) => {
    const m = /^(["'])[\x20-\x7e]{4}\1\s*(.+)$/.exec(part.trim());
    return m !== null && parseNumber(m[2]) !== null;
  });
}

/**
 * The longhands `font` sets that no text is set by here, held only for
 * `getComputedStyle(el).font`, which reads '' where one of them has anything
 * but its initial value (`fontText`, `computed.ts`). `font` and `font-variant`
 * set them back as they set the longhands text is set by. A bit each, on one
 * field, since few pages write any of them and every element would copy a
 * field each.
 */
const UNSAID_FONT: Readonly<Record<string, UnsaidFont>> = {
  'font-variant-east-asian': EAST_ASIAN,
  'font-variant-alternates': ALTERNATES,
  'font-variant-emoji': EMOJI,
  'font-size-adjust': { bit: 8, initial: 'none', takes: isSizeAdjust },
  'font-variation-settings': {
    bit: 16,
    initial: 'normal',
    takes: isVariationSettings,
  },
  'font-optical-sizing': {
    bit: 32,
    initial: 'auto',
    takes: (value) => value === 'none',
  },
  'font-language-override': {
    bit: 64,
    initial: 'normal',
    takes: (value) => /^(["'])[\x20-\x7e]{1,4}\1$/.test(value),
  },
};

/** The bits of `fontUnsaid` each property that sets some of them sets. */
const UNSAID_BITS: Readonly<Record<string, number>> = {
  font: 127,
  'font-variant': VARIANT_UNSAID,
  'font-variant-east-asian': 1,
  'font-variant-alternates': 2,
  'font-variant-emoji': 4,
  'font-size-adjust': 8,
  'font-variation-settings': 16,
  'font-optical-sizing': 32,
  'font-language-override': 64,
};

/** What none of the longhands of `UNSAID_FONT` is set to: their initial
 *  values, which a computed style reads from the table. */
const NO_UNSAID: Readonly<Record<string, string>> = Object.freeze({});

/** The longhands of `UNSAID_VARIANTS`, in its order. */
const UNSAID_VARIANT_NAMES = [
  'font-variant-east-asian',
  'font-variant-alternates',
  'font-variant-emoji',
];

/** `texts` with one longhand's computed text, or without it for null. */
function withUnsaid(
  texts: Readonly<Record<string, string>>,
  name: string,
  text: string | null,
): Readonly<Record<string, string>> {
  if (text === null) {
    if (!(name in texts)) return texts;
    const next = { ...texts };
    delete next[name];
    return Object.keys(next).length ? next : NO_UNSAID;
  }
  return texts[name] === text ? texts : { ...texts, [name]: text };
}

/** A number, or a math function that comes to one, a length in it read in
 *  the element's units where `ctx` is there (`sign(1em - 1px)`). */
function numberIn(word: string, ctx: UnitContext | null): number | null {
  const n = parseNumber(word);
  if (n !== null || !ctx || !isMathFunction(word)) return n;
  return parseMathNumberWith(word, (token) => {
    const len = parseLength(token, ctx);
    return typeof len === 'number' ? len : null;
  });
}

/** A number as CSS writes it back. */
function numberText(n: number): string {
  return String(Object.is(n, -0) ? 0 : Math.round(n * 1e6) / 1e6);
}

const EAST_ASIAN_ORDER = [
  /^(?:jis78|jis83|jis90|jis04|simplified|traditional)$/,
  /^(?:full-width|proportional-width)$/,
  /^ruby$/,
];

/**
 * What a longhand of `UNSAID_FONT` other than at its initial value computes
 * to (CSS Fonts 4), or null where it takes no such value: its keywords in
 * the grammar's order, a calculation the number it comes to, and a list of
 * variations each tag once, its last value, in the order of the tags, as
 * all three engines write them.
 */
function unsaidText(
  name: string,
  value: string,
  ctx: UnitContext | null,
): string | null {
  const v = value.trim().toLowerCase();
  switch (name) {
    case 'font-variant-east-asian': {
      if (!EAST_ASIAN.takes(v)) return null;
      const words = splitValue(v);
      return EAST_ASIAN_ORDER.flatMap((kind) =>
        words.filter((word) => kind.test(word)),
      ).join(' ');
    }
    case 'font-variant-alternates':
      return ALTERNATES.takes(v) ? alternatesText(value) : null;
    case 'font-variant-emoji':
      return EMOJI.takes(v) ? v : null;
    case 'font-optical-sizing':
      return v === 'none' ? v : null;
    case 'font-language-override': {
      const m = /^(["'])([\x20-\x7e]{1,4})\1$/.exec(value.trim());
      return m ? JSON.stringify(m[2].replace(/ +$/, '')) : null;
    }
    case 'font-size-adjust': {
      const words = splitValue(value.trim());
      if (!words.length || words.length > 2) return null;
      const metric = words.length === 2 ? words[0].toLowerCase() : 'ex-height';
      if (
        !/^(?:ex-height|cap-height|ch-width|ic-width|ic-height)$/.test(metric)
      ) {
        return null;
      }
      const last = words[words.length - 1];
      let said: string;
      if (last.toLowerCase() === 'from-font') said = 'from-font';
      else {
        const n = numberIn(last, ctx);
        if (n === null || (n < 0 && !isMathFunction(last))) return null;
        said = numberText(Math.max(0, n));
      }
      return metric === 'ex-height' ? said : `${metric} ${said}`;
    }
    case 'font-variation-settings': {
      const settings = new Map<string, number>();
      for (const part of splitCommas(value.trim())) {
        const m = /^(["'])([\x20-\x7e]{4})\1\s*(.+)$/s.exec(part.trim());
        if (!m) return null;
        const n = numberIn(m[3].trim(), ctx);
        if (n === null) return null;
        settings.delete(m[2]);
        settings.set(m[2], n);
      }
      if (!settings.size) return null;
      return [...settings.keys()]
        .sort()
        .map(
          (tag) => `${JSON.stringify(tag)} ${numberText(settings.get(tag)!)}`,
        )
        .join(', ');
    }
  }
  return null;
}

/**
 * `font-variant`, which sets all seven longhands it stands for: the four text
 * is set by, and the three of `UNSAID_VARIANTS`, whose words are told apart
 * here. `none` and `normal` stand alone, so neither goes with one of those.
 */
function applyVariantShorthand(style: ComputedStyle, value: string): void {
  const said: string[] = [];
  const unsaid: string[][] = UNSAID_VARIANTS.map(() => []);
  for (const word of splitValue(value.toLowerCase())) {
    const at = UNSAID_VARIANTS.findIndex((variant) => variant.takes(word));
    if (at < 0) said.push(word);
    else unsaid[at].push(word);
  }
  let bits = 0;
  for (let i = 0; i < unsaid.length; i += 1) {
    if (!unsaid[i].length) continue;
    if (!UNSAID_VARIANTS[i].takes(unsaid[i].join(' '))) return;
    bits |= UNSAID_VARIANTS[i].bit;
  }
  if (bits && (said.includes('none') || said.includes('normal'))) return;
  const variant = parseFontVariant(said.join(' ') || 'normal', null);
  if (!variant) return;
  Object.assign(style, variant);
  style.fontUnsaid = (style.fontUnsaid & ~VARIANT_UNSAID) | bits;
  let texts = style.fontUnsaidText;
  for (let i = 0; i < unsaid.length; i += 1) {
    const name = UNSAID_VARIANT_NAMES[i];
    texts = withUnsaid(
      texts,
      name,
      unsaid[i].length ? unsaidText(name, unsaid[i].join(' '), null) : null,
    );
  }
  style.fontUnsaidText = texts;
  style.fontVariantEastAsian = eastAsianFeatures(unsaid[0].join(' '));
  style.fontVariantAlternates = unsaid[1].length
    ? alternatesText(unsaid[1].join(' '))
    : '';
}

/** `font-variant-east-asian`'s words as the features they stand for. */
const EAST_ASIAN_FEATURES: Readonly<Record<string, string>> = {
  jis78: 'jp78=1',
  jis83: 'jp83=1',
  jis90: 'jp90=1',
  jis04: 'jp04=1',
  simplified: 'smpl=1',
  traditional: 'trad=1',
  'full-width': 'fwid=1',
  'proportional-width': 'pwid=1',
  ruby: 'ruby=1',
};

/** Characters a segment break between two of is removed rather than made
 *  a space (CSS Text 4, 4.1.3): East Asian wide and fullwidth letters, not
 *  Hangul. An emoji is wide too and keeps its space, as Chromium has it. */
const SEGMENT_WIDE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\uff01-\uff60\uffe0-\uffe6]/u;

/** Forced breaks a `text-overflow` string may hold: each run of them is one
 *  segment break, drawn on the one line an ellipsis is. */
const FORCED_BREAKS = /[\n\r\f\v\u0085\u2028\u2029]+/g;

/**
 * The string a `text-overflow: "<string>"` draws (CSS Overflow 4, 4.1), or
 * null where the value is no one string. An ellipsis is on one line, so a
 * run of forced breaks in it is a segment break: a space, or nothing
 * between two wide characters (WPT's `text-overflow-string-0xx`).
 */
export function textOverflowMarkOf(value: string): string | null {
  const read = readString(value);
  if (!read || read.end !== value.length) return null;
  return read.value.replace(FORCED_BREAKS, (_, at: number, all: string) => {
    const before = [...all.slice(0, at)].pop() ?? '';
    const after = [...all.slice(at).replace(FORCED_BREAKS, '')][0] ?? '';
    return SEGMENT_WIDE.test(before) && SEGMENT_WIDE.test(after) ? '' : ' ';
  });
}

/** A `block-ellipsis` (CSS Overflow 4, 5.4): `no-ellipsis`, `ellipsis` or a
 *  string, what it draws and how it computes, or null for none of them.
 *  `auto`, its name for `ellipsis` before, is read as it is, since a WPT
 *  test still writes it (discard-multicol-002). */
export function readBlockEllipsis(
  value: string,
): { on: boolean; mark: string; text: string } | null {
  const lower = value.toLowerCase();
  if (lower === 'no-ellipsis') {
    return { on: false, mark: '…', text: 'no-ellipsis' };
  }
  if (lower === 'ellipsis' || lower === 'auto') {
    return { on: true, mark: '…', text: 'ellipsis' };
  }
  const read = textOverflowMarkOf(value);
  if (read === null) return null;
  const raw = readString(value)!.value;
  return {
    on: read !== '',
    mark: read || '…',
    text: `"${raw.replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\a ')}"`,
  };
}

function setBlockEllipsis(
  style: ComputedStyle,
  read: { on: boolean; mark: string; text: string },
): void {
  style.blockEllipsis = read.on;
  style.blockEllipsisMark = read.mark;
  style.blockEllipsisText = read.text;
}

/** `line-clamp: none`, or `-webkit-line-clamp: none`: each longhand at its
 *  initial value (CSS Overflow 4, 5.1). */
function clampNone(style: ComputedStyle): void {
  style.maxLines = null;
  style.maxLinesAuto = false;
  style.clampContinue = 'auto';
  setBlockEllipsis(style, readBlockEllipsis('no-ellipsis')!);
}

function eastAsianFeatures(value: string): string {
  const out: string[] = [];
  for (const word of splitValue(value)) {
    const features = EAST_ASIAN_FEATURES[word];
    if (features) out.push(features);
  }
  return out.join(',');
}

/** A `font-variant-alternates` value with its functions' names in lower
 *  case and the names in them in their case, their escapes read and
 *  written as an identifier is serialized: what a `@font-feature-values`
 *  rule's are matched to. Taken out with the white space around them, an
 *  escape's terminating space made `\41 bc` U+41BC. */
function alternatesText(value: string): string {
  return splitValue(value.trim())
    .map((word) => {
      const at = word.indexOf('(');
      if (at < 0) return word.toLowerCase();
      const names = word
        .slice(at + 1, word.lastIndexOf(')'))
        .split(',')
        .map((name) => serializeIdent(unescapeIdent(name.trim())));
      return `${word.slice(0, at).toLowerCase()}(${names.join(',')})`;
    })
    .join(' ');
}

/**
 * The colours a colour font's glyphs are drawn in (CSS Fonts 4, 9), as the
 * text engine takes it on a run: the font's palette, by its index or as the
 * one it has for a light or a dark background, and colours of a page's own
 * in place of some of its entries. An engine that draws no colour font reads
 * none of it.
 */
export interface FontPalette {
  base?: number | 'light' | 'dark';
  colors?: Record<number, string>;
  /** The palette of each family of the style's list that has one, by its
   *  name in lower case, where more than one has: text is drawn in the
   *  palette of the face each character is set in. */
  faces?: ReadonlyMap<string, FontPalette>;
}

/** The values a `@font-feature-values` rule gives a family's names, by the
 *  feature type's at-rule (`stylistic`, `styleset`, …), lower case. */
export type FeatureValues = Map<string, Map<string, Map<string, number[]>>>;

/**
 * The OpenType features a style's `font-variant-alternates` comes to (CSS
 * Fonts 4, 6.8, 6.9): `historical-forms` is `hist`, and each function's
 * name is looked up in the `@font-feature-values` of the first of the
 * element's families that gives it one. A name no family gives does
 * nothing.
 */
export function settleAlternates(
  style: ComputedStyle,
  values: FeatureValues | null,
): void {
  const text = style.fontVariantAlternates;
  if (!text) {
    style.fontAlternateFeatures = '';
    return;
  }
  const families = style.familyWritten.split(',').map((family) =>
    family
      .trim()
      .replace(/^(['"])(.*)\1$/, '$2')
      .toLowerCase(),
  );
  const find = (type: string, name: string): number[] | null => {
    if (!values) return null;
    for (const family of families) {
      const found = values.get(family)?.get(type)?.get(name);
      if (found) return found;
    }
    return null;
  };
  const out: string[] = [];
  const two = (n: number) => String(n).padStart(2, '0');
  for (const word of text.split(' ')) {
    if (word === 'historical-forms') {
      out.push('hist=1');
      continue;
    }
    const m = /^([a-z-]+)\((.*)\)$/.exec(word);
    if (!m) continue;
    const [, fn, args] = m;
    const names = args.split(',').map(unescapeIdent);
    if (fn === 'styleset') {
      for (const name of names) {
        for (const n of find('styleset', name) ?? []) {
          if (n >= 1 && n <= 20) out.push(`ss${two(n)}=1`);
        }
      }
      continue;
    }
    if (fn === 'character-variant') {
      for (const name of names) {
        const v = find('character-variant', name);
        if (v && v[0] >= 1 && v[0] <= 99 && v.length <= 2) {
          out.push(`cv${two(v[0])}=${v.length > 1 ? v[1] : 1}`);
        }
      }
      continue;
    }
    const v = find(fn, names[0]);
    if (!v || v.length !== 1) continue;
    if (fn === 'stylistic') out.push(`salt=${v[0]}`);
    else if (fn === 'swash') out.push(`swsh=${v[0]}`, `cswh=${v[0]}`);
    else if (fn === 'ornaments') out.push(`ornm=${v[0]}`);
    else if (fn === 'annotation') out.push(`nalt=${v[0]}`);
  }
  style.fontAlternateFeatures = out.join(',');
}

/** A weight a `font` shorthand says as a number: one from 1 to 1000, or a
 *  calculation coming to a number, held to that range (CSS Fonts 4, 2.2).
 *  Null for anything else, a keyword among them. */
function shorthandWeight(word: string, ctx: UnitContext): number | null {
  if (isMathFunction(word)) {
    const n = mathNumberIn(word, ctx);
    return n === null ? null : Math.max(1, Math.min(1000, n));
  }
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(word)) return null;
  const n = Number(word);
  return n >= 1 && n <= 1000 ? n : null;
}

/** A `font` shorthand's parts, as written (CSS Fonts 4, 2.8). */
interface FontShorthand {
  style: ComputedStyle['fontStyle'];
  /** The slant of an `oblique` with an angle, null for one without. */
  angle: number | null;
  weight: string | null;
  smallCaps: boolean;
  stretch: number;
  size: string;
  lineHeight: string | undefined;
  family: string;
  names: FamilyName[];
}

/** The font the palette's widgets are set in, by the initial style made of
 *  it: what a system font is here. */
const PALETTE_FONT = new WeakMap<
  ComputedStyle,
  { family: string; size: number }
>();

/** A system font's size against a control's, for those set smaller: what
 *  macOS has them at, 11 and 9 points to 13. */
const SYSTEM_FONT_SCALE: Readonly<Record<string, number>> = {
  'small-caption': 11 / 13,
  '-webkit-small-control': 11 / 13,
  '-webkit-mini-control': 9 / 13,
};

/**
 * The family and the size, in CSS pixels, of a system font (CSS Fonts 4,
 * 2.8): the one controls and menus are set in, which for a document in an
 * application is its palette's, as the UA sheet sets a control. A browser's
 * are its platform's: `system-ui` at 13px where no palette is known.
 */
function systemFont(
  keyword: string,
  ctx: UnitContext,
): { family: string; size: number } {
  const own = ctx.initial && PALETTE_FONT.get(ctx.initial);
  const { family, size } = own ?? { family: 'system-ui', size: 13 };
  const scale = SYSTEM_FONT_SCALE[keyword] ?? 1;
  return { family, size: scale === 1 ? size : Math.round(size * scale) };
}

/** What a system font gives one of `font`'s longhands: its family and its
 *  size, and every other at its initial value. */
function systemLonghand(
  name: string,
  keyword: string,
  ctx: UnitContext,
): string {
  if (name === 'font-family') return systemFont(keyword, ctx).family;
  if (name === 'font-size') return `${systemFont(keyword, ctx).size}px`;
  return 'initial';
}

/**
 * Read a `font` shorthand: its slant, weight, small capitals and width in
 * any order, then a size, a line height after a slash, and the families.
 * Null for a value that is none — no size or no family, a family that is no
 * name, or a line height below nought — which CSS drops whole, as it drops
 * any value it cannot read: `font: 4em/-2em serif` set the text at 4em.
 */
function readFontShorthand(
  value: string,
  parentSize: number,
  ctx: UnitContext,
): FontShorthand | null {
  const system = systemFontKeyword(value);
  if (system !== null) {
    const { size, family } = systemFont(system, ctx);
    value = `${size}px ${family}`;
  }
  const parts = splitValue(value);
  if (parts.length < 2) return null;
  let fontStyle: ComputedStyle['fontStyle'] = 'normal';
  let angle: number | null = null;
  let weight: string | null = null;
  let smallCaps = false;
  let stretch = 100;
  let i = 0;
  for (; i < parts.length; i += 1) {
    const v = parts[i].toLowerCase();
    if (v === 'italic' || v === 'oblique') {
      fontStyle = v;
      // `oblique` takes an angle after it (CSS Fonts 4, 2.4)
      const slant =
        v === 'oblique' && parts[i + 1]
          ? obliqueAngle(`oblique ${parts[i + 1]}`, ctx)
          : null;
      if (slant !== null) {
        angle = slant;
        fontStyle = slant === 0 ? 'normal' : 'oblique';
        i += 1;
      }
    } else if (
      v === 'bold' ||
      v === 'bolder' ||
      v === 'lighter' ||
      shorthandWeight(v, ctx) !== null
    ) {
      weight = v;
    } else if (v === 'small-caps') smallCaps = true;
    else if (v === 'normal') continue;
    else {
      // a width by its keyword alone: `condensed`, never `75%` (CSS Fonts
      // 4, 2.7's `<font-width-css3>`)
      const width = parseStretch(v, true);
      if (width === null) break;
      stretch = width;
    }
  }
  // `12px/1.5`, or the same with space round the slash
  let [sizeText, lineText] = (parts[i] ?? '').split('/');
  let next = i + 1;
  if (lineText === '' || (lineText === undefined && parts[next]?.[0] === '/')) {
    const slash = lineText === undefined ? parts[next++].slice(1) : '';
    lineText = slash || parts[next++];
  }
  const family = parts.slice(next).join(' ');
  // `math` is a size too (CSS Fonts 4, 2.5), the parent's until
  // `math-depth` says otherwise, as `font-size` reads it
  const size =
    (sizeText ?? '').trim().toLowerCase() === 'math'
      ? parentSize
      : (keywordFontSize(
          sizeText ?? '',
          parentSize,
          ctx.initial?.fontSize ?? ctx.rem,
        ) ?? parseLength(sizeText ?? '', { ...ctx, em: parentSize }));
  if (!family || size === null || size === AUTO) return null;
  if (lineText && negativeLength(lineText, ctx)) return null;
  const names = readFamilies(family);
  if (!names) return null;
  return {
    style: fontStyle,
    angle,
    weight,
    smallCaps,
    stretch,
    size: sizeText ?? '',
    lineHeight: lineText,
    family,
    names,
  };
}

function applyFontShorthand(
  style: ComputedStyle,
  parent: ComputedStyle,
  value: string,
  ctx: UnitContext,
): void {
  const font = readFontShorthand(value, parent.fontSize, ctx);
  if (!font) return;
  // What the shorthand does not name goes back to its initial value rather
  // than keeping the parent's (CSS 2.1 15.8): `p { font: 12pt serif }`
  // inside a document set at `20px/1em` has lines of normal height, not 20px.
  style.fontStyle = font.style;
  style.fontStyleAngle = font.angle ?? (font.style === 'oblique' ? null : 0);
  style.fontWeight = font.weight
    ? (shorthandWeight(font.weight, ctx) ??
      parseWeight(font.weight, parent.fontWeight))
    : 400;
  style.fontStretch = font.stretch;
  // the variants too, save the small capitals it may name, and the features
  // and everything else it cannot name (CSS Fonts 4, 2.8)
  style.fontVariantNumeric = '';
  style.fontVariantCaps = font.smallCaps ? 'smcp=1' : '';
  style.fontVariantLigatures = '';
  style.fontVariantPosition = '';
  style.fontKerning = '';
  style.fontFeatureSettings = '';
  style.fontVariantEastAsian = '';
  style.fontVariantAlternates = '';
  style.fontUnsaid = 0;
  style.fontSizeAdjust = null;
  style.fontVariationSettings = null;
  style.fontUnsaidText = NO_UNSAID;
  style.lineHeight = 'normal';
  style.lineHeightIsLength = false;
  applyDeclaration(style, parent, 'font-size', font.size, ctx);
  // against the element's own size, which `ctx.em` is once the cascade has
  // settled it: a later rule's `font-size` outranks this one's, and
  // `font: 12px/150%` under a `font-size: 16px` is on 24px lines
  if (font.lineHeight) {
    applyDeclaration(style, parent, 'line-height', font.lineHeight, ctx);
  }
  applyDeclaration(style, parent, 'font-family', font.family, ctx);
}

/** What a `font` asks of the faces a document declares (`fontQuery`). */
export interface FontQuery {
  /** The families, unquoted, the generic ones left out: a document's
   *  `@font-face` names a family, never a generic one. Each as a face is
   *  keyed by, so `"serif"` is the face a rule named with a string
   *  (`keyedFamily`). */
  families: string[];
  weight: number;
  italic: boolean;
  /** As a `font-stretch` percentage. */
  stretch: number;
}

/** What a `font` shorthand is read against outside a cascade: the initial
 *  sizes, as CSS Font Loading 3 absolutizes a relative length (2.6). */
const QUERY_UNITS: UnitContext = { em: 16, rem: 16, vw: 0, vh: 0, scale: 1 };

/**
 * A `font` shorthand as CSS Font Loading 3 reads `document.fonts.load()`'s
 * and `check()`'s (2.6, "find the matching font faces"): the families, and
 * the weight, slant and width a face is matched at, a relative weight
 * against `normal`. Null for a value that is no `font` or is a CSS-wide
 * keyword, which the page is answered with a `SyntaxError`.
 */
export function fontQuery(value: string): FontQuery | null {
  if (
    /^\s*(inherit|initial|unset|revert|revert-layer|revert-rule)\s*$/i.test(
      value,
    )
  ) {
    return null;
  }
  const font = readFontShorthand(value, 16, QUERY_UNITS);
  if (!font) return null;
  return {
    families: font.names
      .filter((n) => n.quoted || !GENERIC_FAMILY.has(n.name.toLowerCase()))
      .map(keyedFamily)
      .filter(Boolean),
    weight: font.weight
      ? (shorthandWeight(font.weight, QUERY_UNITS) ??
        parseWeight(font.weight, 400))
      : 400,
    italic: font.style !== 'normal',
    stretch: font.stretch,
  };
}

/** Whether a line height is a number or a length below nought. */
function negativeLength(value: string, ctx: UnitContext): boolean {
  const n = parseNumber(value);
  if (n !== null) return n < 0;
  const len = parseLength(value, ctx);
  if (typeof len === 'number') return len < 0;
  return !!len && typeof len === 'object' && resolve(len, 100) < 0;
}

/** The largest number a float holds, which Blink keeps a `flex-grow` in. */
const LARGEST_FLOAT = 3.4028234663852886e38;
/** The largest number 32 bits hold, which Blink keeps an `order` in. */
const LARGEST_INTEGER = 2147483647;

const FLEX_DIRECTIONS: ReadonlySet<string> = new Set([
  'row',
  'row-reverse',
  'column',
  'column-reverse',
]);
/** `nowrap | [ wrap | wrap-reverse ] || balance` (CSS Flexbox 2, 5.2):
 *  which way lines stack, and whether they are balanced, `balance` alone
 *  wrapping; null for none. */
function flexWrapOf(
  words: readonly string[],
): [ComputedStyle['flexWrap'], boolean] | null {
  if (words.length === 1) {
    const w = words[0];
    if (w === 'nowrap' || w === 'wrap' || w === 'wrap-reverse') {
      return [w, false];
    }
    return w === 'balance' ? ['wrap', true] : null;
  }
  if (words.length !== 2 || !words.includes('balance')) return null;
  const other = words[0] === 'balance' ? words[1] : words[0];
  return other === 'wrap' || other === 'wrap-reverse' ? [other, true] : null;
}

/** A flex box's `flex-wrap` as a page reads it: `balance` after the way
 *  it wraps, which says nothing where it is `wrap` (`flexWrapOf`). */
export function flexWrapText(style: {
  flexWrap: ComputedStyle['flexWrap'];
  flexBalance: boolean;
}): string {
  if (!style.flexBalance) return style.flexWrap;
  return style.flexWrap === 'wrap-reverse' ? 'wrap-reverse balance' : 'balance';
}

/** A `flex-grow` or a `flex-shrink`: a number, nought or more, or null. A
 *  calculation below nought is nought and no error (CSS Values 4, 10.12),
 *  and a length in one is in the element's units: `sign(20cqw - 10px)` is
 *  of its container's width, which no parse of the text alone can say. */
function flexFactorOf(value: string, ctx: UnitContext): number | null {
  const n =
    parseNumber(value, LARGEST_FLOAT) ??
    (isMathFunction(value) ? mathNumberIn(value, ctx) : null);
  if (n === null) return null;
  if (n >= 0) return Math.min(n, LARGEST_FLOAT);
  return isMathFunction(value) ? 0 : null;
}

type FlexBasis = Pick<ComputedStyle, 'flexBasis' | 'flexBasisKeyword'> &
  Partial<Pick<ComputedStyle, 'flexBasisSize'>>;

/** The keywords a `flex-basis` takes as they are, which is none of the
 *  prefixed ones a size takes. */
const FLEX_BASIS_SIZES: ReadonlySet<string> = new Set([
  'min-content',
  'max-content',
  'fit-content',
  'stretch',
]);

/** A `flex-basis` but for a `calc-size()`, which `flex` does not take, or
 *  null for what it is not. Its keywords are for a page to read, since
 *  each lays out as `auto` does here. */
function flexBasisOf(value: string, ctx: UnitContext): FlexBasis | null {
  const word = value.trim().toLowerCase();
  if (word === 'content') {
    return { flexBasis: 'content', flexBasisKeyword: null };
  }
  if (FLEX_BASIS_SIZES.has(word)) {
    return { flexBasis: AUTO, flexBasisKeyword: word as ContentSize };
  }
  if (word.startsWith('fit-content(')) {
    const fit = contentSizeOf(word, ctx);
    return fit && { flexBasis: AUTO, flexBasisKeyword: fit };
  }
  const stretch = stretchArgument(value, ctx);
  if (stretch !== null) {
    stretches.any = true;
    return {
      flexBasis: stretch,
      flexBasisKeyword: null,
      flexBasisSize: { size: 0, plus: 0, stretch },
    };
  }
  const len = parseLength(value, ctx);
  if (len === null) return null;
  // a calculation of a percentage alone has a `px` of nought, and one of
  // the two is no negative it could yet be told is one
  const below =
    typeof len === 'number' ? len < 0 : len !== AUTO && !len.px && len.pct < 0;
  if (!below) return { flexBasis: len, flexBasisKeyword: null };
  if (!isMathFunction(value)) return null;
  return {
    flexBasis: typeof len === 'number' ? 0 : { pct: 0 },
    flexBasisKeyword: null,
  };
}

function setFlexBasis(style: ComputedStyle, basis: FlexBasis): void {
  style.flexBasis = basis.flexBasis;
  style.flexBasisKeyword = basis.flexBasisKeyword;
  style.flexBasisSize = basis.flexBasisSize ?? null;
}

/**
 * `flex` (CSS Flexbox 7.3): `none`, or a grow and perhaps a shrink beside
 * one basis, in the order Blink reads them, and refused whole where any
 * part is none of those: a part left out of what is kept would have the
 * rest set a flex nobody wrote. A nought is a basis only after both
 * numbers, and only as a nought is written; a basis goes before or after
 * the numbers, not between them.
 */
function applyFlexShorthand(
  style: ComputedStyle,
  value: string,
  ctx: UnitContext,
): void {
  const parts = splitValue(value);
  if (parts.length === 1 && parts[0].toLowerCase() === 'none') {
    style.flexGrow = 0;
    style.flexShrink = 0;
    setFlexBasis(style, { flexBasis: AUTO, flexBasisKeyword: null });
    return;
  }
  let grow: number | null = null;
  let shrink: number | null = null;
  let basis: FlexBasis | null = null;
  for (let i = 0; i < parts.length; i += 1) {
    const factor = flexFactorOf(parts[i], ctx);
    if (factor !== null) {
      if (grow === null) grow = factor;
      else if (shrink === null) shrink = factor;
      else if (factor === 0 && !isMathFunction(parts[i]) && !basis) {
        basis = { flexBasis: 0, flexBasisKeyword: null };
      } else return;
      continue;
    }
    if (basis || (i === 1 && parts.length > 2)) return;
    basis = flexBasisOf(parts[i], ctx);
    if (!basis) return;
  }
  // what the shorthand leaves out is grow 1 and basis 0 (CSS Flexbox 7.1.1),
  // so `flex: 10px` grows. Every browser writes that basis as `0%`, and the
  // two differ: a percentage of a height that is not definite is the
  // content's (7.2.3), so `flex: 1` down a column of no height of its own
  // keeps its content where `min-height: 0` would let `0` take it all
  // away — a dialog's scrolling body drawn empty. Across a row, and down a
  // column of a definite height, it is `0` all the same: not `auto`, which
  // would size each `flex: 1` sibling to its content rather than share.
  style.flexGrow = grow ?? 1;
  style.flexShrink = shrink ?? 1;
  setFlexBasis(
    style,
    basis ?? { flexBasis: { pct: 0 }, flexBasisKeyword: null },
  );
}

// --- grid ------------------------------------------------------------------

const AUTO_TRACK: GridTrack = { min: 'auto', max: 'auto' };

/** One track's sizing, or null for what is not one. */
export function parseGridTrack(
  token: string,
  ctx: UnitContext,
): GridTrack | null {
  const t = token.trim().toLowerCase();
  if (!t) return null;
  if (t === 'auto') return AUTO_TRACK;
  if (t === 'min-content' || t === 'max-content') return { min: t, max: t };
  const fr = /^(\d*\.?\d+)fr$/.exec(t);
  if (fr) return { min: 'auto', max: { fr: Number(fr[1]) } };
  const fn = /^(minmax|fit-content)\((.*)\)$/s.exec(t);
  if (fn) {
    if (fn[1] === 'fit-content') {
      const fit = trackLength(fn[2].trim(), ctx);
      if (fit === null) return null;
      return { min: AUTO, max: { fit } };
    }
    const args = splitCommas(fn[2]).map((p) => p.trim());
    if (args.length !== 2) return null;
    const [a, b] = args;
    // a breadth, never a function of the two (CSS Grid 1, 7.2)
    if (
      /^(minmax|fit-content)\(/i.test(a) ||
      /^(minmax|fit-content)\(/i.test(b)
    ) {
      return null;
    }
    const min = parseGridTrack(a, ctx);
    const max = parseGridTrack(b, ctx);
    // an `fr` is no minimum
    if (
      !min ||
      !max ||
      (typeof min.max === 'object' && min.max !== null && 'fr' in min.max)
    )
      return null;
    return { min: min.min, max: max.max };
  }
  const len = trackLength(token.trim(), ctx);
  if (len !== null) return { min: len, max: len };
  // a calculation of `fr`s, which a length may be in where only its sign or
  // its ratio to another counts: `calc(3fr + 1fr * sign(1em - 20px))`
  if (!isMathFunction(t) || !/\dfr\b/.test(t)) return null;
  const sum = parseMath(
    t,
    (part) => (part.endsWith('fr') ? Number(part.slice(0, -2)) : null),
    null,
    lengthIn(ctx),
  );
  if (typeof sum !== 'number') return null;
  return { min: 'auto', max: { fr: Math.max(0, sum) } };
}

/** A track's length or percentage: none below nought as written, where a
 *  calculation that comes to less is nought when it computes (CSS Values
 *  4, 10.12). */
function trackLength(text: string, ctx: UnitContext): Len | null {
  const len = parseLength(text, ctx);
  if (len === null || len === AUTO) return null;
  if (isMathFunction(text)) return belowNought(len) ? { pct: 0 } : len;
  if (typeof len === 'number') return len < 0 ? null : len;
  return len.pct < 0 ? null : len;
}

/**
 * A track list's parts: a bracketed group of line names as one part, a
 * quoted string as one, and a size or a function as one — a group of two
 * names was two parts, and the second was no size. A function ends at its
 * closing paren, as `splitValue`'s parts do: Tailwind writes
 * `minmax(0,1.25fr)minmax(0,1fr)`, which was one part and no track list.
 * Undefined where a bracket or a quote is not closed.
 */
export function trackParts(value: string): string[] | undefined {
  const out: string[] = [];
  const text = value.trim();
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    const close = ch === '[' ? ']' : ch === '"' || ch === "'" ? ch : null;
    if (close) {
      const end = text.indexOf(close, i + 1);
      if (end < 0) return undefined;
      out.push(text.slice(i, end + 1));
      i = end + 1;
      continue;
    }
    let depth = 0;
    let j = i;
    for (; j < text.length; j += 1) {
      const c = text[j];
      if (c === '(') depth += 1;
      else if (c === ')' && --depth === 0) {
        j += 1;
        break;
      } else if (depth === 0 && /[\s["']/.test(c)) break;
    }
    out.push(text.slice(i, j));
    i = j;
  }
  return out;
}

/** The names in a bracketed group of line names, or undefined for a part
 *  that is not one or names what no line may be called. */
export function lineNames(part: string): string[] | undefined {
  if (!part.startsWith('[') || !part.endsWith(']')) return undefined;
  const names = part.slice(1, -1).trim().split(/\s+/).filter(Boolean);
  return names.every(isLineName) ? names : undefined;
}

/** A `<custom-ident>` a grid line may take: not `span` nor `auto`. */
export function isLineName(word: string): boolean {
  return (
    /^(?:--|-?(?:[a-zA-Z_\u0080-\uffff]|\\[^\n]))(?:[\w\u0080-\uffff-]|\\[^\n]|(?<=\\[\da-f]{1,6}) )*$/i.test(
      word,
    ) && !/^(span|auto|inherit|initial|unset|default)$/i.test(word)
  );
}

/**
 * A track list (CSS Grid 1, 7.2): lengths, `fr`s, `auto`, `minmax()`,
 * `fit-content()`, `repeat()` with a count or with `auto-fill`/`auto-fit`,
 * whose count the width decides, and the names of the lines between them.
 * Undefined for a list that is none.
 */
export function parseGridTemplate(
  value: string,
  ctx: UnitContext,
): GridTemplate | undefined {
  if (/^\s*subgrid\b/i.test(value)) {
    const names = parseSubgrid(value.trim().slice('subgrid'.length));
    return names && { tracks: [], names: [[]], repeat: null, subgrid: names };
  }
  const out: GridTemplate = {
    tracks: [],
    names: [[]],
    repeat: null,
    written: [],
  };
  // where a group of names goes: the line after the last track, or the
  // line after an auto repeat until a track follows it
  let pending: string[] | null = null;
  const read = (
    parts: string[],
    into: GridTrack[],
    names: string[][],
    top: boolean,
    written: WrittenPart[],
  ): boolean => {
    let named = false;
    for (const part of parts) {
      if (part.startsWith('[')) {
        // two groups side by side are one group written wrongly
        if (named) return false;
        named = true;
        const group = lineNames(part);
        if (!group) return false;
        (top && pending ? pending : names[names.length - 1]).push(...group);
        written.push({ names: group });
        continue;
      }
      named = false;
      const repeat = /^repeat\((.*)\)$/is.exec(part);
      if (repeat) {
        // a repetition holds tracks and names, and no repetition
        if (!top) return false;
        const [count, ...rest] = splitCommas(repeat[1]);
        const inner: GridTrack[] = [];
        const innerNames: string[][] = [[]];
        const innerWritten: WrittenPart[] = [];
        const innerParts = trackParts(rest.join(','));
        if (
          !innerParts ||
          !read(innerParts, inner, innerNames, false, innerWritten) ||
          !inner.length
        ) {
          return false;
        }
        const n = count.trim().toLowerCase();
        if (n === 'auto-fill' || n === 'auto-fit') {
          if (out.repeat || !top) return false;
          out.repeat = {
            at: into.length,
            tracks: inner,
            names: innerNames,
            after: [],
            fit: n === 'auto-fit',
          };
          pending = out.repeat.after;
          written.push({ repeat: n, parts: innerWritten });
          continue;
        }
        const times = repeatCount(n, ctx);
        if (!Number.isInteger(times) || times < 1) return false;
        written.push({ repeat: times, parts: innerWritten });
        // an explicit grid past its limit is clamped (CSS Grid 2, 7.10):
        // `repeat(1000, 1px)` written a hundred thousand times would be a
        // hundred million tracks, which no layout lays out
        for (
          let i = 0;
          i < times && into.length < MAX_EXPLICIT_TRACKS;
          i += 1
        ) {
          // the first repetition's names after an auto repetition are on
          // the line after it, as a group written there is: put on the
          // line before it, they were the first auto-fit track's
          // (WPT's subgrid/parent-repeat-auto-fit-001)
          (i === 0 && top && pending ? pending : names[names.length - 1]).push(
            ...innerNames[0],
          );
          for (let t = 0; t < inner.length; t += 1) {
            into.push(inner[t]);
            names.push([...innerNames[t + 1]]);
          }
        }
        if (top) pending = null;
        continue;
      }
      const track = parseGridTrack(part, ctx);
      if (!track) return false;
      into.push(track);
      names.push([]);
      written.push({ track, form: trackForm(part) });
      if (top) pending = null;
    }
    return true;
  };
  const parts = trackParts(value);
  if (!parts || !read(parts, out.tracks, out.names, true, out.written!)) {
    return undefined;
  }
  if (!out.tracks.length && !out.repeat) return undefined;
  // beside an auto repetition every track is a fixed size, at least or at
  // most a length or a percentage (CSS Grid 2, 7.2's `<auto-track-list>`):
  // `max-content repeat(auto-fill, 100px)` is no track list
  if (out.repeat && !out.tracks.every(fixedTrack)) return undefined;
  return out;
}

/** How a track was written: `minmax()`, `fit-content()`, or a size. */
function trackForm(part: string): WrittenTrack['form'] {
  const t = part.trim().toLowerCase();
  if (t.startsWith('minmax(')) return 'minmax';
  if (t.startsWith('fit-content(')) return 'fit';
  return 'size';
}

/** A counter list with each calculation in it the integer it comes to
 *  (CSS Lists 3, 4), rounded half up as an `<integer>` is (CSS Values 4,
 *  10.9) and kept to 32 bits. Null where one is no number. */
function counterIntegers(value: string, ctx: UnitContext): string | null {
  if (!value.includes('(')) return value;
  const words: string[] = [];
  for (const word of splitValue(value)) {
    if (!isMathFunction(word)) {
      words.push(word);
      continue;
    }
    const n = parseMathNumberWith(
      word,
      (token) => {
        const length = parseLength(token, ctx);
        return typeof length === 'number' ? length : null;
      },
      LARGEST_INTEGER,
    );
    if (n === null) return null;
    words.push(
      String(
        Math.min(
          LARGEST_INTEGER,
          Math.max(-LARGEST_INTEGER - 1, Math.floor(n + 0.5)),
        ),
      ),
    );
  }
  return words.join(' ');
}

/** How many tracks an explicit grid takes along an axis, past which a
 *  track list is cut (CSS Grid 2, 7.10, "Clamping Overly Large Grids"):
 *  ten thousand lines, as Gecko's. */
const MAX_EXPLICIT_TRACKS = 9999;

/** A `repeat()`'s count: an integer, or a calculation that comes to one,
 *  rounded as an `<integer>` is (CSS Values 4, 10.9). NaN for anything
 *  else. */
function repeatCount(text: string, ctx: UnitContext): number {
  if (/^\d+$/.test(text)) return Number(text);
  if (!isMathFunction(text)) return NaN;
  const n = mathNumberIn(text, ctx);
  return n === null ? NaN : Math.round(n);
}

/** Whether a track is a `<fixed-size>`: its least or its greatest size a
 *  length or a percentage. */
export function fixedTrack(track: GridTrack): boolean {
  const fixed = (len: GridTrack['min'] | GridTrack['max']): boolean =>
    typeof len === 'number' ||
    (typeof len === 'object' &&
      len !== null &&
      !('fr' in len) &&
      !('fit' in len));
  return fixed(track.min) || fixed(track.max);
}

/**
 * What follows `subgrid` (CSS Grid 2, 7.2): groups of line names, and
 * `repeat()`s of them, by a count or one by `auto-fill`. Undefined for
 * anything else.
 */
export function parseSubgrid(value: string): SubgridNames | undefined {
  const out: SubgridNames = { names: [], fill: null, text: '' };
  const parts = value.trim() ? trackParts(value) : [];
  if (!parts) return undefined;
  let into = out.names;
  const group = (names: readonly string[]) => `[${names.join(' ')}]`;
  const written: string[] = [];
  for (const part of parts) {
    const names = lineNames(part);
    if (names) {
      into.push(names);
      written.push(group(names));
      continue;
    }
    const repeat = /^repeat\((.*)\)$/is.exec(part);
    if (!repeat) return undefined;
    const [count, ...rest] = splitCommas(repeat[1]);
    const inner = trackParts(rest.join(','));
    const groups = inner?.map(lineNames);
    if (!groups?.length || !groups.every((g) => g !== undefined)) {
      return undefined;
    }
    const n = count.trim().toLowerCase();
    const inside = (groups as string[][]).map(group).join(' ');
    if (n === 'auto-fill') {
      if (out.fill) return undefined;
      out.fill = { names: groups as string[][], after: [] };
      into = out.fill.after;
      written.push(`repeat(auto-fill, ${inside})`);
      continue;
    }
    const times = Number(n);
    if (!Number.isInteger(times) || times < 1 || times > 1000) return undefined;
    for (let i = 0; i < times; i += 1) {
      for (const g of groups as string[][]) into.push([...g]);
    }
    written.push(`repeat(${times}, ${inside})`);
  }
  out.text = written.join(' ');
  return out;
}

/**
 * `grid-lanes-direction` (CSS Grid 3) as it serializes: `normal`, or `row`
 * or `column` first and then `fill-reverse` and `track-reverse`, each at
 * most once, in either order. Null for anything else.
 */
export function lanesDirection(value: string): string | null {
  const words = value.trim().toLowerCase().split(/\s+/);
  if (words.length === 1 && words[0] === 'normal') return 'normal';
  const [axis, ...rest] = words;
  if (axis !== 'row' && axis !== 'column') return null;
  let fill = false;
  let track = false;
  for (const word of rest) {
    if (word === 'fill-reverse' && !fill) fill = true;
    else if (word === 'track-reverse' && !track) track = true;
    else return null;
  }
  return `${axis}${fill ? ' fill-reverse' : ''}${track ? ' track-reverse' : ''}`;
}

const LANE_WORDS = new Set([
  'normal',
  'row',
  'column',
  'fill-reverse',
  'track-reverse',
]);

/**
 * `grid-lanes` (CSS Grid 3): a track list for the lanes' axis, with an area
 * string before it or after it whose words are the lanes', and the
 * direction before, after or between the two, `column` where it is left out.
 * The other axis's template, and every template where it is `none`, is
 * none. Null for anything else.
 */
export function lanesShorthand(
  value: string,
  ctx: UnitContext,
): {
  columns: GridTemplate | null;
  rows: GridTemplate | null;
  areas: GridAreas | null;
  direction: string;
  /** The direction with its reversals in the order they were written in. */
  said: string;
} | null {
  if (value.trim().toLowerCase() === 'none') {
    return {
      columns: null,
      rows: null,
      areas: null,
      direction: 'column',
      said: 'column',
    };
  }
  const parts = trackParts(value);
  if (!parts?.length) return null;
  const isWord = (part: string) => LANE_WORDS.has(part.toLowerCase());
  const quoted = (part: string) => /^["']/.test(part);
  const from = parts.findIndex(isWord);
  let to = from;
  while (from >= 0 && to < parts.length && isWord(parts[to])) to += 1;
  const words = from < 0 ? [] : parts.slice(from, to);
  const direction = words.length ? lanesDirection(words.join(' ')) : 'column';
  if (direction === null) return null;
  const before = from < 0 ? parts : parts.slice(0, from);
  const after = from < 0 ? [] : parts.slice(to);
  let rest = [...before, ...after];
  if (rest.some(isWord)) return null;
  // in the middle it stands between the string and the list, each whole
  if (
    before.length &&
    after.length &&
    !(before.length === 1 && quoted(before[0])) &&
    !(after.length === 1 && quoted(after[0]))
  ) {
    return null;
  }
  let area: string | null = null;
  if (rest.length && quoted(rest[0])) {
    area = rest[0];
    rest = rest.slice(1);
  } else if (rest.length && quoted(rest[rest.length - 1])) {
    area = rest[rest.length - 1];
    rest = rest.slice(0, -1);
  }
  if (rest.some(quoted)) return null;
  // two groups of names side by side are one group written wrongly
  for (let i = 1; i < rest.length; i += 1) {
    if (rest[i].startsWith('[') && rest[i - 1].startsWith('[')) return null;
  }
  if (area !== null && !rest.length) return null;
  const template = rest.length ? parseGridTemplate(rest.join(' '), ctx) : null;
  if (template === undefined || template?.subgrid) return null;
  const rows = direction.startsWith('row');
  let areas: GridAreas | null = null;
  if (area !== null) {
    const cells = area.slice(1, -1).trim().split(/\s+/).filter(Boolean);
    if (!cells.length) return null;
    const parsed = parseAreas(
      rows ? cells.map((cell) => `"${cell}"`) : [`"${cells.join(' ')}"`],
    );
    if (!parsed) return null;
    areas = parsed;
  }
  return {
    columns: rows ? null : template,
    rows: rows ? template : null,
    areas,
    direction,
    said: words.length ? words.join(' ').toLowerCase() : 'column',
  };
}

/**
 * `grid-template-areas`' strings (CSS Grid 1, 7.3): a row each, a cell to a
 * word or a run of dots, every row as wide as the first and every name a
 * rectangle. Undefined where they are not.
 */
export function parseAreas(strings: string[]): GridAreas | undefined {
  const grid: (string | null)[][] = [];
  for (const quoted of strings) {
    const cells: (string | null)[] = [];
    const text = quoted.slice(1, -1);
    const re = /\s*(?:(\.+)|([\w\u0080-\uffff-]+)|(\S))/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) && m[0].trim()) {
      if (m[3]) return undefined;
      cells.push(m[1] ? null : m[2]);
    }
    if (!cells.length) return undefined;
    if (grid.length && cells.length !== grid[0].length) return undefined;
    grid.push(cells);
  }
  const areas: GridAreas['areas'] = new Map();
  grid.forEach((cells, r) =>
    cells.forEach((name, c) => {
      if (name === null) return;
      const area = areas.get(name);
      if (!area) areas.set(name, { rows: [r, r + 1], columns: [c, c + 1] });
      else {
        area.rows[1] = Math.max(area.rows[1], r + 1);
        area.columns[1] = Math.max(area.columns[1], c + 1);
      }
    }),
  );
  // each name fills the rectangle its first and last cells make, and
  // nothing else
  let cellsNamed = 0;
  for (const cells of grid) for (const name of cells) if (name) cellsNamed += 1;
  let rectangles = 0;
  for (const [name, { rows, columns }] of areas) {
    for (let r = rows[0]; r < rows[1]; r += 1) {
      for (let c = columns[0]; c < columns[1]; c += 1) {
        if (grid[r][c] !== name) return undefined;
      }
    }
    rectangles += (rows[1] - rows[0]) * (columns[1] - columns[0]);
  }
  if (rectangles !== cellsNamed) return undefined;
  return { rows: grid.length, columns: grid[0].length, areas };
}

/**
 * `grid-template`'s rows and columns either side of a slash (7.4): the
 * rows as track list and the columns as another, or the rows as the
 * strings of `grid-template-areas` (`templateRows`) and the columns, where
 * there is a slash, as a list with no `repeat()`. Undefined for no value.
 */
function parseTemplateShorthand(
  value: string,
  ctx: UnitContext,
):
  | {
      rows: GridTemplate | null;
      columns: GridTemplate | null;
      areas: GridAreas | null;
    }
  | undefined {
  const parts = splitTopLevelSlash(value);
  if (parts.length > 2) return undefined;
  if (!/["']/.test(parts[0])) {
    if (parts.length !== 2) return undefined;
    const axis = (part: string) =>
      part.trim().toLowerCase() === 'none'
        ? null
        : parseGridTemplate(part, ctx);
    const rows = axis(parts[0]);
    const columns = axis(parts[1]);
    if (rows === undefined || columns === undefined) return undefined;
    return { rows, columns, areas: null };
  }
  // the strings' form, whose columns are an explicit list: no `none`, no
  // `subgrid` and no `repeat()`
  let columns: GridTemplate | null = null;
  if (parts.length === 2) {
    if (/^\s*(none|subgrid)\b|repeat\(/i.test(parts[1])) return undefined;
    const list = parseGridTemplate(parts[1], ctx);
    if (!list) return undefined;
    columns = list;
  }
  const template = templateRows(parts[0]);
  if (!template) return undefined;
  const areas = parseAreas(template.strings);
  if (!areas) return undefined;
  const tracks: GridTrack[] = [];
  for (const size of template.sizes) {
    const track = size === null ? AUTO_TRACK : parseGridTrack(size, ctx);
    if (!track) return undefined;
    tracks.push(track);
  }
  return {
    rows: { tracks, names: template.lines, repeat: null },
    columns,
    areas,
  };
}

/**
 * The rows of `grid-template`'s strings' form (CSS Grid 1, 7.4): `[
 * <line-names>? <string> <track-size>? <line-names>? ]+`. Each string a
 * row, with the size right after it, or none for `auto`, and the names of
 * the lines between: one group before the first row and one after the
 * last, and two between two rows, which are one line's. Undefined where
 * the pieces are not that, a size anywhere but after a string, or a third
 * group of names, among them.
 */
export function templateRows(
  value: string,
):
  | { lines: string[][]; sizes: (string | null)[]; strings: string[] }
  | undefined {
  const pieces = trackParts(value);
  if (!pieces?.length) return undefined;
  const lines: string[][] = [[]];
  const sizes: (string | null)[] = [];
  const strings: string[] = [];
  // groups of names since the last string or size, and whether a size may
  // come next, which it may only right after a string
  let groups = 0;
  let sized = true;
  for (const piece of pieces) {
    if (piece.startsWith('[')) {
      const group = lineNames(piece);
      if (!group || groups >= (strings.length ? 2 : 1)) return undefined;
      groups += 1;
      sized = true;
      lines[lines.length - 1].push(...group);
      continue;
    }
    if (/^["']/.test(piece)) {
      strings.push(piece);
      sizes.push(null);
      lines.push([]);
      groups = 0;
      sized = false;
      continue;
    }
    if (sized || /^repeat\(/i.test(piece)) return undefined;
    sizes[sizes.length - 1] = piece;
    sized = true;
  }
  if (!strings.length || groups > 1) return undefined;
  return { lines, sizes, strings };
}

/**
 * A grid line (CSS Grid 1, 8.3): `auto`; a number; a name; a number and a
 * name, in either order; or `span` with a number, a name or both.
 * Undefined for a value that is none of them.
 */
export function parseGridLine(
  value: string | undefined,
  ctx?: UnitContext,
): GridLine | undefined {
  if (value === undefined) return null;
  const words = splitValue(value.trim());
  if (words.length === 1 && words[0].toLowerCase() === 'auto') return null;
  let span = false;
  let count: number | null = null;
  let calculated = false;
  let name: string | null = null;
  for (const word of words) {
    if (word.toLowerCase() === 'span') {
      if (span) return undefined;
      span = true;
    } else if (/^[+-]?\d+$/.test(word)) {
      if (count !== null) return undefined;
      count = Number(word);
    } else if (ctx && isMathFunction(word)) {
      // an integer a calculation comes to, rounded half up and held to the
      // 32 bits Blink keeps one in, its lengths the element's (CSS Values 4,
      // 10.9): `calc(2 * sign(100em - 1px) - 1)` is line 1, where any math
      // function was no line and the item placed itself (WPT's
      // css-grid/computed-grid-column)
      if (count !== null) return undefined;
      const n = mathNumberIn(word, ctx);
      if (n === null || Number.isNaN(n)) return undefined;
      count = Math.min(
        LARGEST_INTEGER,
        Math.max(-LARGEST_INTEGER - 1, Math.floor(n + 0.5)),
      );
      calculated = true;
    } else if (isLineName(word)) {
      if (name !== null) return undefined;
      name = word.includes('\\') ? unescapeIdent(word) : word;
    } else return undefined;
  }
  // `span` goes first or last, never between a number and a name
  if (span && words.length === 3 && words[1].toLowerCase() === 'span') {
    return undefined;
  }
  if (span) {
    // and with a number or a name: `span` alone is no line
    if (count === null && name === null) return undefined;
    // a calculation under 1 is clamped to it (CSS Values 4, 10.12)
    if (count !== null && count < 1) {
      if (!calculated) return undefined;
      count = 1;
    }
    const out: { span: number; name?: string } = { span: count ?? 1 };
    if (name !== null) out.name = name;
    return out;
  }
  if (count !== null) {
    if (count === 0) return undefined;
    return name === null ? { line: count } : { line: count, name };
  }
  return name === null ? undefined : { name };
}

/** A grid line that is a name alone, which a shorthand copies to the
 *  line it leaves out; auto for any other. */
function named(line: GridLine | undefined): GridLine {
  return line && 'name' in line && !('line' in line) && !('span' in line)
    ? line
    : null;
}

/** A value's parts either side of a top-level `/`. */
function splitTopLevelSlash(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < value.length; i += 1) {
    const c = value[i];
    if (c === '(') depth += 1;
    else if (c === ')') depth -= 1;
    else if (c === '/' && depth === 0) {
      out.push(value.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(value.slice(start).trim());
  return out;
}

// --- logical properties ----------------------------------------------------

/** Keep which of SVG's values an element's `pointer-events` is, in its
 *  inherited passive record, or that it is none of them. */
function svgPointerEvents(style: ComputedStyle, v: string | undefined): void {
  if (style.passiveInherited['pointer-events'] === v) return;
  const next = { ...style.passiveInherited };
  if (v === undefined) delete next['pointer-events'];
  else next['pointer-events'] = v;
  style.passiveInherited = next;
}

/** `pointer-events`' values besides `none` (CSS UI 4, SVG 2 15.6). */
const USER_SELECT = new Set(['auto', 'text', 'none', 'contain', 'all']);

export const POINTER_EVENTS: ReadonlySet<string> = new Set([
  'auto',
  'bounding-box',
  'visiblepainted',
  'visiblefill',
  'visiblestroke',
  'visible',
  'painted',
  'fill',
  'stroke',
  'all',
]);

const OBJECT_FITS = new Set([
  'fill',
  'contain',
  'cover',
  'none',
  'scale-down',
  'cover scale-down',
]);

/** The SVG presentation properties a drawing inherits from the document
 *  around it besides `fill` and `stroke` (SVG 2, 13.5 and 13.6), and the
 *  field each is kept in, as written. */
export const SVG_INHERITED: Readonly<
  Record<
    string,
    | 'strokeWidth'
    | 'strokeDasharray'
    | 'strokeDashoffset'
    | 'strokeLinecap'
    | 'strokeLinejoin'
    | 'strokeMiterlimit'
    | 'strokeOpacity'
    | 'fillOpacity'
    | 'fillRule'
  >
> = {
  'stroke-width': 'strokeWidth',
  'stroke-dasharray': 'strokeDasharray',
  'stroke-dashoffset': 'strokeDashoffset',
  'stroke-linecap': 'strokeLinecap',
  'stroke-linejoin': 'strokeLinejoin',
  'stroke-miterlimit': 'strokeMiterlimit',
  'stroke-opacity': 'strokeOpacity',
  'fill-opacity': 'fillOpacity',
  'fill-rule': 'fillRule',
};

/**
 * `aspect-ratio` (CSS Sizing 4, 5.1): `auto`, a ratio — one number, or
 * two with a `/` between — or both, in either order. Undefined where it is
 * none of that, and the declaration is dropped; a ratio with a nought in it
 * is none, and `auto` is what is left.
 */
function parseAspectRatio(
  value: string,
  ctx: UnitContext,
): ComputedStyle['aspectRatioWritten'] | undefined {
  // `auto`, a `<ratio>`, or both in either order (CSS Sizing 4, 7.1); a
  // ratio is a number or two about a slash, each of which may be a
  // calculation, `sign(1rem - 1px)` among them
  const words = splitValue(value.trim());
  let auto = false;
  const rest: string[] = [];
  for (const w of words) {
    if (/^auto$/i.test(w)) {
      if (auto) return undefined;
      auto = true;
    } else rest.push(w);
  }
  if (!rest.length) return auto ? null : undefined;
  // the ratio's words are together, with `auto` before them or after
  if (auto && !/^auto$/i.test(words[0]) && !/^auto$/i.test(words.at(-1)!))
    return undefined;
  const text = rest.join(' ');
  const slash = text.split('/');
  if (slash.length > 2) return undefined;
  const number = (part: string): number | null => {
    const v = part.trim();
    if (/^(\d*\.?\d+(?:e[+-]?\d+)?)$/i.test(v)) return Number(v);
    if (isMathFunction(v)) return mathNumberIn(v, ctx);
    return null;
  };
  const width = number(slash[0]);
  const height = slash.length === 2 ? number(slash[1]) : 1;
  if (width === null || height === null || width < 0 || height < 0)
    return undefined;
  return { auto, width, height };
}

/**
 * A `box-shadow` (CSS Backgrounds 3, 7.1): `none`, or shadows front to
 * back, each two offsets and then a blur and a spread, with a colour and
 * `inset` on either side of the lengths. Undefined where the value is none
 * of that, and the declaration is dropped. A shadow no colour can be seen
 * in is kept, since a page reads the list back and a transition runs one to
 * one with another, and is no part of what is drawn (`drawnShadows`).
 */
/** `box-shadow`'s shadows, or with `text` `text-shadow`'s, which have no
 *  spread and are never inset (CSS Text Decoration 3, 4): null for none,
 *  and undefined for a value that is not one. */
export function parseBoxShadow(
  value: string,
  ctx: UnitContext,
  text = false,
): BoxShadow[] | null | undefined {
  if (value.trim().toLowerCase() === 'none') return null;
  const out: BoxShadow[] = [];
  for (const part of splitCommas(value)) {
    let inset = false;
    let color: string | null = null;
    let source: string | null = null;
    const lengths: number[] = [];
    let blurIsMath = false;
    // the lengths are written together, with nothing between them
    let closed = false;
    for (const token of splitValue(part.trim())) {
      if (token.toLowerCase() === 'inset') {
        if (inset || text) return undefined;
        inset = true;
        closed = lengths.length > 0;
        continue;
      }
      const len = parseLength(token, ctx);
      if (typeof len === 'number') {
        if (closed || lengths.length === (text ? 3 : 4)) return undefined;
        lengths.push(len);
        if (lengths.length === 3) blurIsMath = isMathFunction(token);
        continue;
      }
      const c = parseColor(token);
      if (c === null || color !== null) return undefined;
      color = c;
      source = keptColorText(token, c);
      closed = lengths.length > 0;
    }
    if (lengths.length < 2) return undefined;
    const [x, y, , spread = 0] = lengths;
    let blur = lengths[2] ?? 0;
    // no blur is negative, and a calculation that comes to one is held to
    // none (CSS Values 4, 10.12)
    if (blur < 0) {
      if (!blurIsMath) return undefined;
      blur = 0;
    }
    const ink = color ?? 'currentColor';
    out.push(
      source
        ? { x, y, blur, spread, color: ink, source, inset }
        : { x, y, blur, spread, color: ink, inset },
    );
  }
  return out.length ? out : null;
}

/**
 * The shadows of a `box-shadow` or a `text-shadow` that draw anything, or
 * null for none: Tailwind writes four in no colour, `0 0 #0000`, under every
 * one it means, and most boxes on its pages have those alone.
 */
export function drawnShadows(shadows: BoxShadow[] | null): BoxShadow[] | null {
  if (!shadows) return null;
  let drawn = DRAWN_SHADOWS.get(shadows);
  if (drawn === undefined) {
    drawn = shadows.filter(
      ({ color }) => alphaOf(color) !== 0 && !isTransparent(color),
    );
    if (!drawn.length) drawn = null;
    else if (drawn.length === shadows.length) drawn = shadows;
    DRAWN_SHADOWS.set(shadows, drawn);
  }
  return drawn;
}

const DRAWN_SHADOWS = new WeakMap<BoxShadow[], BoxShadow[] | null>();

/** A corner's radius: a length or a percentage, and neither negative nor
 *  `auto`; null where it is none. */
function radiusOf(text: string, ctx: UnitContext): Len | null {
  const len = parseLength(text, ctx);
  if (len === null || len === AUTO) return null;
  // a calculation is held to the range, where a length out of it is none
  // (CSS Values 4, 10.12)
  if (typeof len === 'number') {
    return len >= 0 ? len : isMathFunction(text) ? 0 : null;
  }
  if (len.pct >= 0 || len.px || len.of) return len;
  return isMathFunction(text) ? { pct: 0 } : null;
}

/**
 * `border-radius`'s value: one to four radii, and after a `/` one to four
 * more for the vertical radii where they differ, elliptical corners — the
 * radii across, and the ones down, null where they are the same values.
 * Null for anything else.
 */
function parseRadii(
  value: string,
  ctx: UnitContext,
): [[Len, Len, Len, Len], [Len, Len, Len, Len] | null] | null {
  const halves = splitTopLevelSlash(value);
  if (halves.length > 2) return null;
  const [horizontal, vertical] = halves.map((half) =>
    splitValue(half).map((p) => radiusOf(p, ctx)),
  );
  for (const parts of vertical ? [horizontal, vertical] : [horizontal]) {
    if (!parts.length || parts.length > 4 || parts.includes(null)) return null;
  }
  const across = fourSides(horizontal as Len[]);
  const down = vertical ? fourSides(vertical as Len[]) : null;
  return [across, down && !sameRadii(across, down) ? down : null];
}

/** Whether two corners' radii are the same values. */
function sameRadii(a: readonly Len[], b: readonly Len[]): boolean {
  for (let i = 0; i < 4; i += 1) {
    const x = a[i];
    const y = b[i];
    if (x === y) continue;
    if (typeof x !== 'object' || typeof y !== 'object') return false;
    if (x.pct !== y.pct || x.px !== y.px || x.of || y.of) return false;
  }
  return true;
}

/** A gap's rule where none is drawn: `medium`, `none`, `currentcolor`,
 *  broken where an item spans the gap, and no inset. */
function noRule(medium: number): GapRule {
  return {
    width: medium,
    style: 'none',
    color: 'currentColor',
    // with no list of any, said so as a declaration says it (`listed`), or
    // the same rule is another where a transition compares the two
    widths: undefined,
    styles: undefined,
    colors: undefined,
    colorTexts: undefined,
    break: 'normal',
    inset: NO_INSET,
    visibility: 'normal',
  };
}

const NO_INSET: GapRule['inset'] = Object.freeze([
  0, 0, 0, 0,
]) as GapRule['inset'];

/**
 * A declaration of a gap's rule (CSS Gap Decorations 1): `column-rule`,
 * `row-rule` or `rule` for both axes, and each one's `-width`, `-style`,
 * `-color`, `-break`, `-visibility-items` and the `-inset` family. The
 * shorthand takes a list of rules, each a width, a style and a colour in
 * any order, each reset where it is left out, as `outline` does; the
 * width, the style and the colour each take a list of their own (4.5).
 */
function applyGapRule(
  style: ComputedStyle,
  name: string,
  value: string,
  ctx: UnitContext,
): void {
  const axes: ('columnRule' | 'rowRule')[] = name.startsWith('column-')
    ? ['columnRule']
    : name.startsWith('row-')
      ? ['rowRule']
      : ['columnRule', 'rowRule'];
  const part = name.replace(/^(?:column-|row-)?rule-?/, '');
  const v = value.trim().toLowerCase();
  let change: Partial<GapRule> | null = null;
  const widthOf = (p: string) => {
    const w = borderWidth(p, ctx);
    return w !== null && w >= 0 ? w : null;
  };
  const styleOf = (p: string) => {
    const lower = p.trim().toLowerCase();
    return BORDER_STYLES.has(lower) ? (lower as BorderStyle) : null;
  };
  let texts: Record<string, string> | undefined;
  const colorOf = (p: string) => {
    const color = /^repeat\(/i.test(p.trim()) ? null : parseColor(p);
    const text = color && keptColorText(p.trim(), color);
    if (text) (texts ??= {})[color] = text;
    return color;
  };
  switch (part) {
    case '': {
      const list = ruleList(value, (entry) => {
        let width = BORDER_WIDTH_KEYWORDS.medium * ctx.scale;
        let kind: BorderStyle = 'none';
        let color = 'currentColor';
        const seen = new Set<string>();
        for (const p of splitValue(entry)) {
          const k = styleOf(p);
          if (k !== null && !seen.has('s')) {
            kind = k;
            seen.add('s');
            continue;
          }
          const w = widthOf(p);
          if (w !== null && !seen.has('w')) {
            width = w;
            seen.add('w');
            continue;
          }
          const c = colorOf(p);
          if (c === null || seen.has('c')) return null;
          color = c;
          seen.add('c');
        }
        return { width, style: kind, color };
      });
      if (!list) return;
      change = {
        ...listed(
          'width',
          'widths',
          mapList(list, (r) => r.width),
        ),
        ...listed(
          'style',
          'styles',
          mapList(list, (r) => r.style),
        ),
        ...listed(
          'color',
          'colors',
          mapList(list, (r) => r.color),
        ),
        colorTexts: texts,
      };
      break;
    }
    case 'width': {
      const list = ruleList(value, widthOf);
      if (list) change = listed('width', 'widths', list);
      break;
    }
    case 'style': {
      const list = ruleList(value, styleOf);
      if (list) change = listed('style', 'styles', list);
      break;
    }
    case 'color': {
      const list = ruleList(value, colorOf);
      if (list) {
        change = { ...listed('color', 'colors', list), colorTexts: texts };
      }
      break;
    }
    case 'break':
      // `spanning-item` is the name an earlier draft gave `normal`
      if (v === 'none' || v === 'normal' || v === 'intersection') {
        change = { break: v };
      } else if (v === 'spanning-item') change = { break: 'normal' };
      break;
    case 'visibility-items':
      if (v === 'all' || v === 'around' || v === 'between' || v === 'normal') {
        change = { visibility: v };
      }
      break;
    default: {
      const which = INSET_PARTS[part];
      if (!which) return;
      const insets = gapInsets(part, value, ctx);
      if (!insets) return;
      for (const axis of axes) {
        const next = style[axis].inset.slice() as RuleInset[];
        which.forEach((slot, k) => (next[slot] = insets[k]));
        style[axis] = {
          ...style[axis],
          inset: next as unknown as GapRule['inset'],
        };
      }
      return;
    }
  }
  if (!change) return;
  for (const axis of axes) style[axis] = { ...style[axis], ...change };
}

/** A rule's width, style or colour from its list: the first value, and
 *  the list beside it only where it has more than one. */
function listed<K extends 'width' | 'style' | 'color'>(
  key: K,
  lists: 'widths' | 'styles' | 'colors',
  list: RuleList<GapRule[K]>,
): Partial<GapRule> {
  return {
    [key]: firstOf(list),
    [lists]: single(list) ? undefined : list,
  } as Partial<GapRule>;
}

/** The inset slots each `-inset` property sets — cap start, cap end,
 *  junction start, junction end — in the order `gapInsets` answers. */
const INSET_PARTS: Record<string, readonly number[]> = {
  inset: [0, 1, 2, 3],
  'inset-cap': [0, 1],
  'inset-junction': [2, 3],
  'inset-start': [0, 2],
  'inset-end': [1, 3],
  'inset-cap-start': [0],
  'inset-cap-end': [1],
  'inset-junction-start': [2],
  'inset-junction-end': [3],
};

/**
 * The values an `-inset` property sets, in its `INSET_PARTS` order (3.3):
 * `-inset` a cap's start and end and, after a slash, a junction's, which
 * are the cap's where left out; `-inset-cap` and `-inset-junction` a start
 * and an end, the end the start where left out; `-inset-start` and
 * `-inset-end` one value for the cap and the junction; a longhand one.
 */
function gapInsets(
  part: string,
  value: string,
  ctx: UnitContext,
): RuleInset[] | null {
  const pair = (text: string): RuleInset[] | null => {
    const parts = splitValue(text).map((p) => ruleInset(p, ctx));
    if (!parts.length || parts.length > 2 || parts.includes(null)) return null;
    const [start, end = start] = parts as RuleInset[];
    return [start, end];
  };
  if (part === 'inset') {
    const halves = value.split('/');
    if (halves.length > 2) return null;
    const cap = pair(halves[0]);
    const junction = halves.length > 1 ? pair(halves[1]) : cap;
    return cap && junction ? [...cap, ...junction] : null;
  }
  if (part === 'inset-cap' || part === 'inset-junction') return pair(value);
  const one = splitValue(value);
  if (one.length !== 1) return null;
  const inset = ruleInset(one[0], ctx);
  if (inset === null) return null;
  return part === 'inset-start' || part === 'inset-end'
    ? [inset, inset]
    : [inset];
}

/** What each `corner-shape` keyword is as a superellipse's parameter (CSS
 *  Borders 4, 3.9.1). */
/** Which corners each `corner-*-shape` property sets, in `border-radius`'s
 *  order: a side's two, the first value the one at its left or its top. */
const CORNER_SHAPE_TARGETS: Record<string, readonly number[]> = {
  'corner-top-left-shape': [0],
  'corner-top-right-shape': [1],
  'corner-bottom-right-shape': [2],
  'corner-bottom-left-shape': [3],
  'corner-top-shape': [0, 1],
  'corner-right-shape': [1, 2],
  'corner-bottom-shape': [3, 2],
  'corner-left-shape': [0, 3],
};

/**
 * The corners' shapes after a `corner-shape` declaration, or null where its
 * value is none. The shorthand takes one to four, filled in as
 * `border-radius` fills its radii; a side's takes one or two; a corner's
 * one.
 */
function cornerShapesOf(
  name: string,
  value: string,
  was: CornerShapes,
): CornerShapes | null {
  const parts = splitValue(value).map(cornerShapeOf);
  if (!parts.length || parts.includes(null)) return null;
  const k = parts as number[];
  let out: number[];
  if (name === 'corner-shape') {
    if (k.length > 4) return null;
    const [a, b = a, c = a, d = b] = k;
    out = [a, b, c, d];
  } else {
    const targets = CORNER_SHAPE_TARGETS[name];
    if (k.length > Math.min(2, targets.length)) return null;
    out = was.slice();
    targets.forEach((corner, i) => (out[corner] = k[i] ?? k[0]));
  }
  return asCornerShapes(out);
}

/** Four corners' shapes as a style keeps them: `ROUND_CORNERS` where all
 *  are round, which is what a paint compares with. */
function asCornerShapes(shapes: number[]): CornerShapes {
  return shapes.every((s) => s === 1)
    ? ROUND_CORNERS
    : (shapes as unknown as CornerShapes);
}

/** The four corners, in `border-radius`'s order. */
const CORNERS = [
  'border-top-left-radius',
  'border-top-right-radius',
  'border-bottom-right-radius',
  'border-bottom-left-radius',
];

/** One corner's radii, across and down, the others as they were: the two
 *  fields hold all four. */
function setCorner(style: ComputedStyle, corner: number, x: Len, y: Len): void {
  const radii = style.borderRadius.slice() as ComputedStyle['borderRadius'];
  const vertical = (
    style.borderRadiusY ?? style.borderRadius
  ).slice() as ComputedStyle['borderRadius'];
  radii[corner] = x;
  vertical[corner] = y;
  style.borderRadius = radii;
  style.borderRadiusY = sameRadii(radii, vertical) ? null : vertical;
}

export type LogicalSide =
  'inline-start' | 'inline-end' | 'block-start' | 'block-end';
type Side = LogicalSide;

/** What a logical property stands for: a physical one found by a side, the
 *  two sides of an axis, or a corner. */
type Logical =
  | { kind: 'side'; side: Side; physical: (side: string) => string }
  | {
      kind: 'axis';
      axis: 'inline' | 'block';
      /** One value for both sides, as `border-inline` takes it, rather
       *  than one each, as `margin-inline` does. */
      same: boolean;
      physical: (side: string) => string;
      valid: (part: string, ctx: UnitContext) => boolean;
    }
  | {
      kind: 'size';
      /** The physical property in a horizontal writing mode, and in a
       *  vertical one, whose inline axis is the page's height. */
      physical: string;
      vertical: string;
    }
  | {
      kind: 'corner';
      block: 'start' | 'end';
      inline: 'start' | 'end';
      /** The physical corner's property, from its name: `top-left`. */
      physical: (corner: string) => string;
    };

/**
 * CSS Logical Properties 1: the inline axis is the line's, its start the
 * left of a left-to-right element and the right of a right-to-left one,
 * and the block axis runs down — in a horizontal writing mode. In a
 * vertical one the inline axis runs down the page (up it, in
 * `sideways-lr`) and the block axis across, right to left or left to right
 * (`physicalSide`). Tailwind 4 writes its spacing in them — `px-4` is
 * `padding-inline`, `mx-auto` is `margin-inline: auto` — and every modern
 * reset writes some.
 */
const LOGICAL: Record<string, Logical> = (() => {
  const out: Record<string, Logical> = {};
  const length = (part: string, ctx: UnitContext) =>
    parseLength(part, ctx) !== null;
  const groups: [
    string,
    (side: string) => string,
    (part: string, ctx: UnitContext) => boolean,
  ][] = [
    ['margin', (side) => `margin-${side}`, length],
    [
      'padding',
      (side) => `padding-${side}`,
      (part, ctx) => validPadding(parseLength(part, ctx)),
    ],
    ['inset', (side) => side, length],
    [
      'border-*-width',
      (side) => `border-${side}-width`,
      (part, ctx) => borderWidth(part, ctx) !== null,
    ],
    [
      'border-*-style',
      (side) => `border-${side}-style`,
      (part) => BORDER_STYLES.has(part.toLowerCase()),
    ],
    [
      'border-*-color',
      (side) => `border-${side}-color`,
      (part) => parseColor(part) !== null,
    ],
    [
      'scroll-margin',
      (side) => `scroll-margin-${side}`,
      (part, ctx) => typeof parseLength(part, ctx) === 'number',
    ],
    [
      'scroll-padding',
      (side) => `scroll-padding-${side}`,
      (part, ctx) => validScrollPadding(scrollPaddingOf(part, ctx)),
    ],
  ];
  for (const [group, physical, valid] of groups) {
    for (const axis of ['inline', 'block'] as const) {
      const name = group.includes('*')
        ? group.replace('*', axis)
        : `${group}-${axis}`;
      out[name] = { kind: 'axis', axis, same: false, physical, valid };
      for (const end of ['start', 'end'] as const) {
        const side = `${axis}-${end}` as Side;
        const longhand = group.includes('*')
          ? group.replace('*', side)
          : `${group}-${side}`;
        out[longhand] = { kind: 'side', side, physical };
      }
    }
  }
  for (const axis of ['inline', 'block'] as const) {
    out[`border-${axis}`] = {
      kind: 'axis',
      axis,
      same: true,
      physical: (side) => `border-${side}`,
      valid: () => true,
    };
    for (const end of ['start', 'end'] as const) {
      out[`border-${axis}-${end}`] = {
        kind: 'side',
        side: `${axis}-${end}`,
        physical: (side) => `border-${side}`,
      };
    }
  }
  const sizes: [string, string, string][] = [
    ['inline-size', 'width', 'height'],
    ['block-size', 'height', 'width'],
    ['min-inline-size', 'min-width', 'min-height'],
    ['min-block-size', 'min-height', 'min-width'],
    ['max-inline-size', 'max-width', 'max-height'],
    ['max-block-size', 'max-height', 'max-width'],
    [
      'contain-intrinsic-inline-size',
      'contain-intrinsic-width',
      'contain-intrinsic-height',
    ],
    [
      'contain-intrinsic-block-size',
      'contain-intrinsic-height',
      'contain-intrinsic-width',
    ],
  ];
  for (const [name, physical, vertical] of sizes) {
    out[name] = { kind: 'size', physical, vertical };
  }
  // the overflow of an axis, by the same turn (CSS Overflow 3, 3.2)
  out['overflow-inline'] = {
    kind: 'size',
    physical: 'overflow-x',
    vertical: 'overflow-y',
  };
  out['overflow-block'] = {
    kind: 'size',
    physical: 'overflow-y',
    vertical: 'overflow-x',
  };
  // and what a scroll does past the edge of an axis (CSS Overscroll
  // Behavior 1, 3.1)
  out['overscroll-behavior-inline'] = {
    kind: 'size',
    physical: 'overscroll-behavior-x',
    vertical: 'overscroll-behavior-y',
  };
  out['overscroll-behavior-block'] = {
    kind: 'size',
    physical: 'overscroll-behavior-y',
    vertical: 'overscroll-behavior-x',
  };
  for (const block of ['start', 'end'] as const) {
    for (const inline of ['start', 'end'] as const) {
      out[`border-${block}-${inline}-radius`] = {
        kind: 'corner',
        block,
        inline,
        physical: (corner) => `border-${corner}-radius`,
      };
      out[`corner-${block}-${inline}-shape`] = {
        kind: 'corner',
        block,
        inline,
        physical: (corner) => `corner-${corner}-shape`,
      };
    }
  }
  return out;
})();

/** Whether `text-orientation: upright` sets a style's text, which makes its
 *  used direction `ltr` and its characters all strongly left to right, as
 *  Gecko has it (CSS Writing Modes 4, 5.1): a table in it runs down the
 *  page whatever its `direction`. */
export function setsUpright(
  style: Pick<ComputedStyle, 'writingMode' | 'textOrientation'>,
): boolean {
  const mode = style.writingMode;
  return (
    style.textOrientation === 'upright' &&
    (mode === 'vertical-rl' || mode === 'vertical-lr')
  );
}

/** Whether a style's lines run right to left, as they are laid out. */
export function runsRtl(
  style: Pick<ComputedStyle, 'direction' | 'writingMode' | 'textOrientation'>,
): boolean {
  return style.direction === 'rtl' && !setsUpright(style);
}

/** The physical side a logical one is, by the element's direction and its
 *  writing mode (CSS Writing Modes 4, 6.4): in a vertical mode the inline
 *  axis runs down the page, up it in `sideways-lr`, and the block axis
 *  starts at the right of `vertical-rl` and `sideways-rl` and at the left
 *  of the other two. */
export function physicalSide(
  side: LogicalSide,
  rtl: boolean,
  mode: WritingMode = 'horizontal-tb',
): 'top' | 'right' | 'bottom' | 'left' {
  if (mode === 'horizontal-tb') {
    switch (side) {
      case 'inline-start':
        return rtl ? 'right' : 'left';
      case 'inline-end':
        return rtl ? 'left' : 'right';
      case 'block-start':
        return 'top';
      default:
        return 'bottom';
    }
  }
  const up = mode === 'sideways-lr';
  const fromRight = mode === 'vertical-rl' || mode === 'sideways-rl';
  switch (side) {
    case 'inline-start':
      return rtl !== up ? 'bottom' : 'top';
    case 'inline-end':
      return rtl !== up ? 'top' : 'bottom';
    case 'block-start':
      return fromRight ? 'right' : 'left';
    default:
      return fromRight ? 'left' : 'right';
  }
}

/**
 * Whether a property is a shorthand: one that sets all some other property
 * sets and more — `margin` of `margin-left`, `border-left` of
 * `border-left-width` — by the fields of the computed style each sets
 * (`animatedFields`); a logical one is what the physical ones it stands for
 * are, and one of an axis is. What a script's keyframe orders its
 * properties by, a longhand over a shorthand (Web Animations 1, 5.3.4).
 */
export function isShorthandProperty(name: string): boolean {
  if (Object.hasOwn(LOGICAL, name)) {
    return (
      LOGICAL[name].kind === 'axis' ||
      physicalNames(name, false, 'horizontal-tb')!.some(isShorthandProperty)
    );
  }
  SHORTHAND_NAMES ??= shorthandNames();
  return SHORTHAND_NAMES.has(PREFIXED_ALIASES[name] ?? name);
}

let SHORTHAND_NAMES: ReadonlySet<string> | null = null;

/**
 * The longhands a shorthand's keyframes run as, each a track of its own
 * (Web Animations 1, 5.3.4), or null for a property that runs as itself:
 * a longhand, and a shorthand no longhands of which set all it sets. `all`
 * keeps a track of its own ahead of them, for what no longhand here runs.
 */
export function longhandNames(name: string): readonly string[] | null {
  const prop = PREFIXED_ALIASES[name] ?? name;
  let names = LONGHAND_NAMES.get(prop);
  if (names === undefined) {
    LONGHAND_NAMES.set(prop, (names = longhandsRun(prop)));
  }
  return names;
}

const LONGHAND_NAMES = new Map<string, readonly string[] | null>();

function longhandsRun(name: string): readonly string[] | null {
  // the two sides of one list, which no field of theirs tells apart
  const POSITION = ['background-position-x', 'background-position-y'];
  if (name === 'background-position') return POSITION;
  const all = name === 'all';
  // a gap rule's parts are parts of one record, which no field tells apart
  if (
    !all &&
    (/^(?:column-|row-)?rule/.test(name) || !isShorthandProperty(name))
  )
    return null;
  const wanted = all ? null : new Set<string>(animatedFields(name) ?? []);
  const found: [string, readonly string[]][] = [];
  for (const other of [
    ...Object.keys(INHERIT_TARGETS),
    ...Object.keys(COLOR_PROPS),
  ]) {
    if (other.startsWith('-') || other === name) continue;
    if (other === 'direction' || other === 'unicode-bidi') continue;
    if (isShorthandProperty(other)) continue;
    const fields = animatedFields(other);
    if (!fields?.length) continue;
    if (wanted && !fields.every((f) => wanted.has(f))) continue;
    found.push([other, fields]);
  }
  // the least of them first, so none is one that another two make up
  found.sort((a, b) => a[1].length - b[1].length);
  const covered = new Set<string>();
  const out = all ? ['all'] : [];
  for (const [other, fields] of found) {
    if (fields.every((f) => covered.has(f))) continue;
    for (const f of fields) covered.add(f);
    if (POSITION.includes(other) || other === 'background-position') {
      out.push(...POSITION);
    } else out.push(other);
  }
  return wanted && covered.size < wanted.size ? null : out;
}

function shorthandNames(): ReadonlySet<string> {
  const sets: [string, ReadonlySet<string>][] = [];
  for (const name of [
    ...Object.keys(INHERIT_TARGETS),
    ...Object.keys(COLOR_PROPS),
  ]) {
    const fields = animatedFields(name);
    if (fields?.length) sets.push([name, new Set(fields)]);
  }
  const out = new Set<string>();
  for (const [name, fields] of sets) {
    if (fields.size < 2) continue;
    for (const [other, inner] of sets) {
      if (
        other !== name &&
        inner.size < fields.size &&
        [...inner].every((f) => fields.has(f))
      ) {
        out.add(name);
        break;
      }
    }
  }
  return out;
}

/** Whether a property is a logical one (CSS Logical Properties 1), which
 *  stands for physical ones by the element's writing mode and direction. */
export function isLogicalProperty(name: string): boolean {
  return Object.hasOwn(LOGICAL, name);
}

/**
 * The physical properties a logical property stands for in a writing mode
 * and a direction (CSS Logical Properties 1): `margin-block` is
 * `margin-top` and `margin-bottom` across the page, `block-size` is
 * `height`. Null for a name that is no logical property's. What a
 * transition on a logical property runs on, by the element's own writing
 * mode and direction (CSS Logical Properties 1, 4).
 */
export function physicalNames(
  name: string,
  rtl: boolean,
  mode: WritingMode,
): string[] | null {
  const logical = LOGICAL[name];
  if (!logical) return null;
  switch (logical.kind) {
    case 'side':
      return [logical.physical(physicalSide(logical.side, rtl, mode))];
    case 'size':
      return [mode === 'horizontal-tb' ? logical.physical : logical.vertical];
    case 'corner': {
      const block = physicalSide(`block-${logical.block}`, rtl, mode);
      const inline = physicalSide(`inline-${logical.inline}`, rtl, mode);
      const across = block === 'top' || block === 'bottom';
      return [
        logical.physical(across ? `${block}-${inline}` : `${inline}-${block}`),
      ];
    }
    default:
      return [
        logical.physical(physicalSide(`${logical.axis}-start`, rtl, mode)),
        logical.physical(physicalSide(`${logical.axis}-end`, rtl, mode)),
      ];
  }
}

/**
 * A logical declaration as the physical ones it stands for in a writing
 * mode and a direction, each with its part of the value: what a CSS
 * animation's `getKeyframes()` lists for a frame that sets one. Null for a
 * name that is no logical property's; a two-value shorthand's value that
 * is not one or two parts is given to both sides as it is.
 */
export function physicalDeclarations(
  name: string,
  value: string,
  rtl: boolean,
  mode: WritingMode,
): [string, string][] | null {
  const logical = LOGICAL[name];
  const names = physicalNames(name, rtl, mode);
  if (!logical || !names) return null;
  if (names.length === 1) return [[names[0], value]];
  const parts =
    logical.kind === 'axis' &&
    !logical.same &&
    !CSS_WIDE.has(value.toLowerCase())
      ? splitValue(value)
      : [value];
  const [start, end] = parts.length === 2 ? parts : [value, value];
  return [
    [names[0], start],
    [names[1], end],
  ];
}

/**
 * A logical declaration, as the physical ones it stands for. The direction
 * is the element's as far as the cascade has got: its parent's, or one it
 * set itself earlier in cascade order, which is where HTML's `dir` puts it.
 * A two-value shorthand with a part that is no value for its property is
 * none, and the declaration goes, as a physical shorthand's does.
 */
function applyLogical(
  style: ComputedStyle,
  parent: ComputedStyle,
  logical: Logical,
  value: string,
  ctx: UnitContext,
): void {
  const rtl = runsRtl(style);
  const mode = style.writingMode;
  switch (logical.kind) {
    case 'side':
      applyDeclaration(
        style,
        parent,
        logical.physical(physicalSide(logical.side, rtl, mode)),
        value,
        ctx,
      );
      return;
    case 'size':
      applyDeclaration(
        style,
        parent,
        mode === 'horizontal-tb' ? logical.physical : logical.vertical,
        value,
        ctx,
      );
      return;
    case 'corner': {
      const block = physicalSide(`block-${logical.block}`, rtl, mode);
      const inline = physicalSide(`inline-${logical.inline}`, rtl, mode);
      // a corner is named by its side across the page and then its side
      // down it, whichever of them is the block axis's
      const across = block === 'top' || block === 'bottom';
      applyDeclaration(
        style,
        parent,
        logical.physical(across ? `${block}-${inline}` : `${inline}-${block}`),
        value,
        ctx,
      );
      return;
    }
    default: {
      const start = physicalSide(`${logical.axis}-start`, rtl, mode);
      const end = physicalSide(`${logical.axis}-end`, rtl, mode);
      let parts: string[];
      if (logical.same || CSS_WIDE.has(value.toLowerCase())) {
        parts = [value, value];
      } else {
        parts = splitValue(value);
        if (parts.length === 1) parts.push(parts[0]);
        if (parts.length !== 2 || !parts.every((p) => logical.valid(p, ctx)))
          return;
      }
      applyDeclaration(style, parent, logical.physical(start), parts[0], ctx);
      applyDeclaration(style, parent, logical.physical(end), parts[1], ctx);
    }
  }
}

const CSS_WIDE = new Set([
  'inherit',
  'initial',
  'unset',
  'revert',
  'revert-layer',
  'revert-rule',
]);

function camel(name: string): string {
  return name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
}

const INHERITED_NAMES = new Set<string>([
  ...Object.keys(PASSIVE).filter((name) => PASSIVE[name].inherited),
  'color',
  'image-rendering',
  'interpolate-size',
  'scrollbar-color',
  'caret-color',
  'color-scheme',
  '-webkit-text-fill-color',
  '-webkit-text-stroke',
  '-webkit-text-stroke-width',
  '-webkit-text-stroke-color',
  'paint-order',
  'font',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'font-stretch',
  'font-variant',
  'font-variant-numeric',
  'font-variant-caps',
  'font-variant-ligatures',
  'font-variant-position',
  'font-variant-east-asian',
  'font-variant-alternates',
  'font-variant-emoji',
  'font-kerning',
  'font-feature-settings',
  'font-size-adjust',
  'font-variation-settings',
  'font-optical-sizing',
  'font-language-override',
  'line-height',
  'text-align',
  'text-align-last',
  'text-justify',
  'block-ellipsis',
  'text-indent',
  'text-transform',
  'text-autospace',
  'text-autospace-size',
  'text-box-edge',
  'word-space-transform',
  'letter-spacing',
  'word-spacing',
  'white-space',
  'overflow-wrap',
  'word-wrap',
  'word-break',
  'line-break',
  'white-space-collapse',
  'text-wrap',
  'text-wrap-mode',
  'text-wrap-style',
  'direction',
  'writing-mode',
  'text-orientation',
  'text-combine-upright',
  'visibility',
  'list-style',
  'list-style-type',
  'list-style-position',
  'list-style-image',
  'cursor',
  'pointer-events',
  'fill',
  'stroke',
  'stroke-width',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-opacity',
  'fill-opacity',
  'fill-rule',
  'border-collapse',
  'border-spacing',
  'empty-cells',
  'quotes',
  'math-depth',
  'orphans',
  'widows',
  'tab-size',
  '-moz-tab-size',
  'caption-side',
  'text-shadow',
  'text-underline-offset',
  'font-width',
  '-webkit-writing-mode',
  '-webkit-text-orientation',
  'text-emphasis',
  '-webkit-text-emphasis',
  '-webkit-text-emphasis-style',
  '-webkit-text-emphasis-color',
  '-webkit-text-emphasis-position',
]);

/**
 * The fields of a computed style a property sets, for an animation to
 * interpolate between two frames (`Cascade._animatedDeclarations`); null
 * for one this cannot say that of — a logical property, a custom property,
 * a mask's or an animation's lists — whose value goes over half-way as its
 * declaration.
 */
export function animatedFields(
  name: string,
): readonly (keyof ComputedStyle)[] | null {
  const prop = PREFIXED_ALIASES[name] ?? name;
  // a mask's positions run, in the one field the layers are (`mask` in
  // `interpolateField`); its other lists go over as they did
  if (prop === 'mask-position') return ['mask'];
  if (MASK_LISTS[prop] || ANIMATION_LONGHANDS[prop]) return null;
  if (TRANSITION_LONGHANDS[prop] || prop === 'transition') return null;
  const color = COLOR_PROPS[prop];
  if (color) return [color];
  // an offset property that runs runs in the passive record, an entry at a
  // time (`passive-mix.ts`)
  if (MIXED_PASSIVE.has(prop) || prop === 'interest-delay') return ['passive'];
  if (MIXED_PASSIVE_INHERITED.has(prop) || prop === 'text-emphasis') {
    return ['passiveInherited'];
  }
  // in fields of their own beside the record, which `columns` runs and a
  // page reads (`computed.ts`)
  if (prop === 'column-wrap') return ['columnWrap'];
  if (prop === 'column-height') return ['columnHeight'];
  return INHERIT_TARGETS[prop] ?? null;
}

/** The longhands of `font` whose computed text no field of theirs says
 *  (`fontUnsaidText`), and that go over whole: an animation of one goes
 *  over as its declaration, which sets the text as well, and a transition
 *  named for one runs on that text (`transitionFields`). */
export const READ_ALONE: ReadonlySet<string> = new Set([
  'font-variant-east-asian',
  'font-variant-alternates',
  'font-variant-emoji',
  'font-optical-sizing',
  'font-language-override',
]);

/** The fields a transition of `name` runs on: `animatedFields`, and for a
 *  list of the mask's layers the one field they all are in, which only
 *  `mask-position` interpolates and any other goes over in under
 *  `allow-discrete`. */
export function transitionedFields(
  name: string,
): readonly (keyof ComputedStyle)[] | null {
  return maskListOf(name) ? ['mask'] : animatedFields(name);
}

/** The list of a mask's layers a longhand is, or undefined. */
export function maskListOf(name: string): keyof MaskLayers | undefined {
  return MASK_LISTS[name];
}

/**
 * What a transition of a mask starts from, from `was` to `to`: the lists
 * its `transition-property` names as they were, and the rest as they are
 * now, since one field holds them all — run whole, a `mask-size` changed
 * beside it went with the `mask-position` a page put in transition.
 */
export function maskFrom(
  properties: readonly string[],
  was: unknown,
  to: unknown,
): unknown {
  if (!was || !to || typeof was !== 'object' || typeof to !== 'object') {
    return was;
  }
  const from: Record<string, unknown> = { ...to };
  for (const name of properties) {
    const list = maskListOf(name);
    if (!list) {
      if (name === 'all' || transitionedFields(name)?.includes('mask')) {
        return was;
      }
      continue;
    }
    from[list] = (was as MaskLayers)[list];
    const beside = MASK_COMPANIONS[list];
    if (beside) from[beside] = (was as MaskLayers)[beside];
  }
  return from;
}

/** The longhand a transition on `field` is of, as `transitionProperty`
 *  names it (CSS Transitions 2, 6.1): `named` where that sets the field
 *  alone, and otherwise the longhand that does — the one a shorthand or
 *  `all` stands for: of the names that set the field, the first of those
 *  that set the fewest fields, since a shorthand sets its longhands'. */
export function propertyOfField(field: string, named: string): string {
  const own = transitionedFields(named);
  if (own?.length === 1 && own[0] === field) return named;
  if (field === 'fontUnsaidText' && READ_ALONE.has(named)) return named;
  if (!FIELD_PROPERTIES) {
    FIELD_PROPERTIES = new Map();
    const names = [...Object.keys(INHERIT_TARGETS), ...Object.keys(COLOR_PROPS)]
      .filter((name) => !name.startsWith('-'))
      .map((name) => ({
        name,
        fields: (animatedFields(name) ?? []).filter(
          (f) => !SPACING_PARTS.has(f),
        ),
      }))
      .sort((x, y) => x.fields.length - y.fields.length);
    for (const { name, fields } of names) {
      for (const f of fields) {
        if (!FIELD_PROPERTIES.has(f)) FIELD_PROPERTIES.set(f, name);
      }
    }
  }
  return FIELD_PROPERTIES.get(field) ?? named;
}

/**
 * The longhands a transition of `field` from `from` to `to` is of, one
 * `transitionend` each: the longhand of the field, but where several keep
 * their values in one — the corners' radii, a background's position across
 * and down, a gap's rule — those of the parts that change. None for a field
 * worked out of others, whose own runs tell it, and null where
 * `transition-property` names (`named`) one of several that does not change.
 */
export function longhandsOfChange(
  field: string,
  named: string,
  from: unknown,
  to: unknown,
): readonly string[] | null {
  // what `font-size` and `font-size-adjust` come to
  if (field === 'textSize') return NO_NAMES;
  const parts = changedParts(field, from, to);
  if (!parts) return [propertyOfField(field, named)];
  const all = parts.map(([name]) => name);
  if (all.includes(named)) {
    return parts.some(([name, changed]) => changed && name === named)
      ? [named]
      : null;
  }
  const changed = parts.filter((part) => part[1]).map(([name]) => name);
  return changed.length ? changed : [propertyOfField(field, named)];
}

const NO_NAMES: readonly string[] = [];

/** Each longhand kept in a field several share, and whether its part of the
 *  field changes; null for a field that is one longhand's. */
function changedParts(
  field: string,
  from: unknown,
  to: unknown,
): [name: string, changed: boolean][] | null {
  switch (field) {
    case 'borderRadius':
    case 'borderRadiusY': {
      const a = from as Len[] | null;
      const b = to as Len[] | null;
      return ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map(
        (corner, i) => [
          `border-${corner}-radius`,
          !sameValue(a?.[i] ?? null, b?.[i] ?? null),
        ],
      );
    }
    case 'backgroundPositions': {
      const a = from as [Len, Len][];
      const b = to as [Len, Len][];
      const moves = (axis: 0 | 1): boolean => {
        for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
          const was = a.length ? a[i % a.length][axis] : NO_POSITION[axis];
          const is = b.length ? b[i % b.length][axis] : NO_POSITION[axis];
          if (!sameValue(was, is)) return true;
        }
        return false;
      };
      return [
        ['background-position-x', moves(0)],
        ['background-position-y', moves(1)],
      ];
    }
    case 'columnRule':
    case 'rowRule': {
      const a = from as GapRule;
      const b = to as GapRule;
      const name = field === 'columnRule' ? 'column-rule' : 'row-rule';
      return [
        [
          `${name}-width`,
          a.width !== b.width || !sameValue(a.widths ?? null, b.widths ?? null),
        ],
        [
          `${name}-style`,
          a.style !== b.style || !sameValue(a.styles ?? null, b.styles ?? null),
        ],
        [
          `${name}-color`,
          a.color !== b.color || !sameValue(a.colors ?? null, b.colors ?? null),
        ],
      ];
    }
    default:
      return null;
  }
}

let FIELD_PROPERTIES: Map<string, string> | null = null;

/** What `letter-spacing` and `word-spacing` keep beside the length they
 *  come to (`settleSpacing`), which a transition does not run on: their
 *  length does, and is told as the property's. Run on as well, a
 *  transition of `all` told two `transitionend`s of `all` for a change of
 *  `letter-spacing`. */
export const SPACING_PARTS: ReadonlySet<string> = new Set([
  'letterSpacingPct',
  'letterSpacingFixed',
  'wordSpacingPct',
  'wordSpacingFixed',
]);

/** The first layer's position, which a style keeps beside the list of every
 *  layer's (`backgroundPositions`): a transition runs on the list alone and
 *  writes this from it (`mirrorPositions`), or a change of
 *  `background-position-x` was two transitions and two `transitionend`s. */
export const POSITION_MIRRORS: ReadonlySet<string> = new Set([
  'backgroundPositionX',
  'backgroundPositionY',
]);

/** The first layer's position written from the list a transition runs on
 *  (`POSITION_MIRRORS`), where that list is not `after`'s. */
export function mirrorPositions(
  style: ComputedStyle,
  after: ComputedStyle,
): void {
  const pairs = style.backgroundPositions;
  if (pairs === after.backgroundPositions || !pairs.length) return;
  [style.backgroundPositionX, style.backgroundPositionY] = pairs[0];
}

/**
 * The fields a transition of `all` may run on (CSS Transitions 1, 2.1):
 * every field a property `animatedFields` names sets, but what is no
 * quantity — the bits `contain` and `will-change` are, and the lists an
 * animation, a transition and a mask are. Whether one runs is then
 * whether its two values interpolate (`interpolateField`): a keyword does
 * not, and goes over at once, as a property with no animation type does.
 */
export function transitionableFields(): ReadonlySet<keyof ComputedStyle> {
  if (TRANSITIONABLE) return TRANSITIONABLE;
  const fields = new Set<keyof ComputedStyle>();
  for (const name of [
    ...Object.keys(INHERIT_TARGETS),
    ...Object.keys(COLOR_PROPS),
  ]) {
    for (const field of animatedFields(name) ?? []) fields.add(field);
  }
  // and the passive records, whose offset properties and counts of
  // `hyphenate-limit-chars` run (`passive-mix.ts`)
  fields.add('passive');
  fields.add('passiveInherited');
  for (const field of NOT_TRANSITIONABLE) fields.delete(field);
  for (const field of [...SPACING_PARTS, ...POSITION_MIRRORS]) {
    fields.delete(field as keyof ComputedStyle);
  }
  return (TRANSITIONABLE = fields);
}

let TRANSITIONABLE: ReadonlySet<keyof ComputedStyle> | null = null;

const NOT_TRANSITIONABLE: readonly (keyof ComputedStyle)[] = [
  'interpolateSize',
  'contain',
  'willChange',
  'animationTimeline',
  'timelineScope',
  'scrollTimelineName',
  'scrollTimelineAxis',
  'viewTimelineName',
  'viewTimelineAxis',
  'viewTimelineInset',
  'willChangeNames',
  'viewTransitionName',
  'viewTransitionClass',
  'viewTransitionScope',
  'viewTransitionGroup',
  'animations',
  'transitions',
  'custom',
];

export function isInherited(name: string): boolean {
  return INHERITED_NAMES.has(name);
}

/**
 * `all` (CSS Cascade 4, 3.2.1): every property but `direction` and
 * `unicode-bidi` at the CSS-wide keyword it is given, which is the only
 * value it takes, and the custom properties untouched. So it is a field at
 * a time rather than a property at a time — `unset` is the style a child
 * starts from (`inherit`), `initial` the initial style — less the fields
 * `NOT_ALL` names. A page's `button { all: unset }`, the usual
 * first line of a reset, was no declaration at all: the UA sheet's
 * background stayed, and asteriskmag.com's menu button, three 2px lines in
 * a button 24px tall, was a box filled with the palette's surface around
 * them.
 */
function applyAll(
  style: ComputedStyle,
  parent: ComputedStyle,
  keyword: string,
  ctx: UnitContext,
): void {
  let from: ComputedStyle;
  if (keyword === 'inherit') from = parent;
  else if (keyword === 'initial' && ctx.initial) from = ctx.initial;
  else if (keyword === 'unset' && ctx.initial) {
    from = inherit(parent, ctx.initial);
  } else if (keyword === 'revert' && ctx.reverted) {
    // an author's, every property as the user agent's rules give it
    const back = ctx.reverted();
    if (!back) return;
    from = back;
  } else if (keyword === 'revert-layer' && ctx.revertedLayer) {
    const back = ctx.revertedLayer();
    if (!back) return;
    from = back;
  } else if (keyword === 'revert-rule' && ctx.revertedRule) {
    const back = ctx.revertedRule();
    if (!back) return;
    from = back;
  } else return;
  AllCopy ??= allConstructor(Object.keys(from));
  AllCopy(style, from);
}

/** The fields `all` leaves alone: the two properties it does not name,
 *  the custom properties, and what is no property — the decorations an
 *  ancestor propagates (`decorate`), and whether the page styled a
 *  control and whether items pass through it, which the cascade works out
 *  after the declarations. */
const NOT_ALL: ReadonlySet<string> = new Set<keyof ComputedStyle>([
  'direction',
  'unicodeBidi',
  'custom',
  'underline',
  'underlineStyle',
  'underlineThickness',
  'underlineOffset',
  'lineThrough',
  'lineThroughStyle',
  'lineThroughThickness',
  'overline',
  'overlineStyle',
  'overlineThickness',
  'styledControl',
  'itemsThrough',
  'overlay',
  'effectiveZoom',
]);

type AllCopier = (to: ComputedStyle, from: ComputedStyle) => void;
let AllCopy: AllCopier | null = null;

/** `all`'s copy, written out a field at a time as `copyStyle`'s is: a
 *  store through a computed name costs thirty times one through a written
 *  one, and `* { all: unset }` is a reset some pages start with. */
function allConstructor(fields: string[]): AllCopier {
  const body = fields
    .filter((field) => !NOT_ALL.has(field))
    .map((field) => {
      if (!/^[A-Za-z_$][\w$]*$/.test(field)) {
        throw new Error(`a style field that is not a name: ${field}`);
      }
      return `to.${field} = from.${field};`;
    });
  return new Function('to', 'from', body.join('\n')) as AllCopier;
}

/** `prop: inherit` — take the parent's computed value for whatever longhands
 *  the property names. Shorthands copy each of their longhands. */
function inheritOne(
  style: ComputedStyle,
  parent: ComputedStyle,
  name: string,
): void {
  // a passive property is its record's entry, the parent's taken over
  const passive = PASSIVE[name];
  if (name === 'quotes') {
    style.quotes = quotesInherited(parent.quotes);
    return;
  }
  if (name === 'pointer-events') {
    svgPointerEvents(style, parent.passiveInherited['pointer-events']);
  }
  if (passive) {
    const key = passive.inherited ? 'passiveInherited' : 'passive';
    const next = { ...style[key] };
    const v = parent[key][name];
    if (v === undefined) delete next[name];
    else next[name] = v;
    style[key] = next;
    if (name === 'offset-path') style.offsetPathText = parent.offsetPathText;
    if (name === 'column-height' || name === 'column-wrap') {
      style.columnHeight = parent.columnHeight;
      style.columnWrap = parent.columnWrap;
      columnRows(style, null);
    }
    if (name.startsWith('offset-')) motionOf(style, null, parent);
    return;
  }
  const list = MASK_LISTS[name];
  if (list) {
    const companion = MASK_COMPANIONS[list];
    style.mask = {
      ...style.mask,
      [list]: parent.mask[list],
      ...(companion ? { [companion]: parent.mask[companion] } : {}),
    };
    return;
  }
  // each longhand of the animation is a list of its own, as the mask's are
  const animation = ANIMATION_LONGHANDS[PREFIXED_ALIASES[name] ?? name];
  if (animation) {
    style.animations = {
      ...style.animations,
      [animation]: parent.animations[animation],
    };
    return;
  }
  const transition = TRANSITION_LONGHANDS[PREFIXED_ALIASES[name] ?? name];
  if (transition) {
    style.transitions = {
      ...style.transitions,
      [transition]: parent.transitions[transition],
    };
    return;
  }
  const part = FIELD_PARTS.get(name);
  if (part) {
    part(style, parent);
    noteAnchorInherited(style, name);
    return;
  }
  // a bit or a few of one field, so the others stay as they are
  const unsaid = UNSAID_BITS[name];
  if (unsaid) {
    style.fontUnsaid =
      (style.fontUnsaid & ~unsaid) | (parent.fontUnsaid & unsaid);
    let texts = style.fontUnsaidText;
    for (const each of Object.keys(UNSAID_FONT)) {
      if (UNSAID_BITS[each] & unsaid) {
        texts = withUnsaid(texts, each, parent.fontUnsaidText[each] ?? null);
      }
    }
    style.fontUnsaidText = texts;
  }
  const keys = INHERIT_TARGETS[name];
  if (!keys) return;
  // A border colour left to `currentColor` inherits as the keyword and
  // takes the child's own colour (CSS Color 4) — not the parent's colour,
  // which is what CSS 2.1 computed it to.
  copyFields(style, parent, keys);
  noteAnchorInherited(style, name);
}

/** The fields an anchor function may stand in, by the property that names
 *  each (`anchorInherited`). */
const ANCHOR_INHERITABLE: Readonly<Record<string, AnchorSizeField>> = {
  top: 'top',
  right: 'right',
  bottom: 'bottom',
  left: 'left',
  width: 'width',
  height: 'height',
  'min-width': 'minWidth',
  'min-height': 'minHeight',
  'max-width': 'maxWidth',
  'max-height': 'maxHeight',
  'margin-top': 'marginTop',
  'margin-right': 'marginRight',
  'margin-bottom': 'marginBottom',
  'margin-left': 'marginLeft',
};

/** The fields of `anchorInherited` a property sets, a shorthand's too. */
const ANCHOR_INHERITABLE_SET: Readonly<Record<string, readonly string[]>> = {
  inset: ['top', 'right', 'bottom', 'left'],
  margin: ['marginTop', 'marginRight', 'marginBottom', 'marginLeft'],
};

/** Take back what `anchorInherited` says of the fields a declaration of
 *  `name` sets, which `inherit` notes again where that is what it says. */
function forgetAnchorInherited(style: ComputedStyle, name: string): void {
  const one = ANCHOR_INHERITABLE[name];
  const set = one ? [one] : ANCHOR_INHERITABLE_SET[name];
  if (!set) return;
  const rest = style.anchorInherited!.filter((f) => !set.includes(f));
  style.anchorInherited = rest.length ? rest : null;
}

/** Note that `inherit` took one of the fields an anchored box's placement
 *  decides (`anchorInherited`): whatever the parent's style says of it, the
 *  parent may be placed by an anchor function or a position option, which
 *  only layout knows. */
function noteAnchorInherited(style: ComputedStyle, name: string): void {
  const field = ANCHOR_INHERITABLE[name];
  if (!field || style.anchorInherited?.includes(field)) return;
  style.anchorInherited = [...(style.anchorInherited ?? []), field];
}

/** `keys` of `from` into `style`, and the source a colour field keeps
 *  beside it (`COLOR_SOURCES`) with it: not one of the fields a property
 *  names, which an animation would interpolate, but the field's own. */
function copyFields(
  style: ComputedStyle,
  from: ComputedStyle,
  keys: readonly (keyof ComputedStyle)[],
): void {
  const to = style as unknown as Record<string, unknown>;
  for (const key of keys) {
    to[key] = from[key];
    const source = COLOR_SOURCES[key];
    if (source) to[source] = from[source];
  }
}

const SIDES = ['Top', 'Right', 'Bottom', 'Left'] as const;
const sides = (
  make: (side: (typeof SIDES)[number]) => keyof ComputedStyle,
): (keyof ComputedStyle)[] => SIDES.map(make);

/**
 * The list of the mask's layers each longhand is, which `initial`,
 * `inherit` and a `var()` that fails reset alone: one field holds them all,
 * and reset whole, a `mask-size: calc(var(--x) - 4px)` put back the
 * `mask-repeat: no-repeat` before it, and Wikipedia's chevron repeated.
 */
const MASK_LISTS: Record<string, keyof MaskLayers> = {
  'mask-image': 'images',
  '-webkit-mask-image': 'images',
  'mask-repeat': 'repeats',
  '-webkit-mask-repeat': 'repeats',
  'mask-size': 'sizes',
  '-webkit-mask-size': 'sizes',
  'mask-position': 'positions',
  '-webkit-mask-position': 'positions',
  'mask-origin': 'origins',
  '-webkit-mask-origin': 'origins',
  'mask-clip': 'clips',
  '-webkit-mask-clip': 'clips',
  'mask-composite': 'composites',
  '-webkit-mask-composite': 'composites',
  'mask-mode': 'modes',
};

/** What a mask's list carries beside it, set and reset with it. */
const MASK_COMPANIONS: Partial<Record<keyof MaskLayers, keyof MaskLayers>> = {
  images: 'imageTexts',
};

/** A longhand's share of a field, from `from` into `style`, what its
 *  siblings hold of the field left as it was. */
type FieldPart = (style: ComputedStyle, from: ComputedStyle) => void;

/** The fields that are an object with a member or two for each longhand. */
type PartedField =
  'borderImage' | 'maskBorder' | 'columnRule' | 'rowRule' | 'timelineTriggers';

/** `keys` of the object in `field`. */
function partOf<F extends PartedField>(
  field: F,
  ...keys: (keyof ComputedStyle[F])[]
): FieldPart {
  return (style, from) => {
    const part = { ...style[field] };
    for (const key of keys) part[key] = from[field][key];
    style[field] = part;
  };
}

/** A member of a gap's rule under its three names, `rule-width` being the
 *  rule of both axes. */
function ruleParts(
  name: string,
  ...keys: (keyof GapRule)[]
): [string, FieldPart][] {
  const column = partOf('columnRule', ...keys);
  const row = partOf('rowRule', ...keys);
  return [
    [`column-rule-${name}`, column],
    [`row-rule-${name}`, row],
    [
      `rule-${name}`,
      (style, from) => {
        column(style, from);
        row(style, from);
      },
    ],
  ];
}

/** One edge of each of a trigger's ranges, the other as it was; an active
 *  range's `auto` at either end is null. */
function triggerEdge(list: 'activation' | 'active', edge: 0 | 1): FieldPart {
  return (style, from) => {
    const t = style.timelineTriggers;
    const was = t[list];
    const ranges = (
      from.timelineTriggers[list] as readonly (readonly [
        RangeEdge | null,
        RangeEdge | null,
      ])[]
    ).map((range, i) => {
      const kept = was[i % was.length];
      return edge ? [kept[0], range[1]] : [range[0], kept[1]];
    });
    style.timelineTriggers = { ...t, [list]: ranges };
  };
}

/** A style's `column-height` and `column-wrap` from its passive record,
 *  where they are kept as written: a length resolved with `ctx`, or, with
 *  none, the field as it stands. */
/** The CSS boxes a `<coord-box>` names, `fill-box` the content box and
 *  `stroke-box` and `view-box` the border box (CSS Box 4, 3.2). */
const COORD_BOXES: Record<string, CoordBox> = {
  'content-box': 'content-box',
  'padding-box': 'padding-box',
  'border-box': 'border-box',
  'margin-box': 'margin-box',
  'fill-box': 'content-box',
  'stroke-box': 'border-box',
  'view-box': 'border-box',
};

const RAY_SIZES = new Set([
  'closest-side',
  'closest-corner',
  'farthest-side',
  'farthest-corner',
  'sides',
]);

/** The last unit context a style's offset properties were read with, for
 *  one that inherits one of them, which is handed none. */
let motionUnits: UnitContext | null = null;

/** A style's motion path again, after an animation set its passive record
 *  (`Cascade`'s computed declarations), in the units it was read with. */
export function motionAgain(style: ComputedStyle, ctx: UnitContext): void {
  motionOf(style, ctx);
}

/** A style's motion path (`style.motion`) from the offset properties in its
 *  passive record, which keeps them as written: null where `offset-path`
 *  is `none` or reads as none here. */
function motionOf(
  style: ComputedStyle,
  ctx: UnitContext | null,
  parent?: ComputedStyle,
): void {
  if (ctx) motionUnits = ctx;
  const units = ctx ?? motionUnits;
  const p = style.passive;
  const kept = p['offset-path'];
  const written =
    kept === undefined || kept === 'none'
      ? kept
      : (style.offsetPathText ?? kept);
  if (written === undefined || written === 'none' || !units) {
    style.motion = written === undefined ? null : (parent?.motion ?? null);
    if (written === 'none') style.motion = null;
    return;
  }
  style.motion = motionFrom(p, written, units);
}

/**
 * The motion path offset properties written as `p` has them come to, with
 * `offset-path` as `written`, in `units`: null where it reads as none. A
 * box's (`motionOf`), and a drawing's element's, which has no style
 * (`ShapeAnimations`).
 */
export function motionFrom(
  p: Readonly<Record<string, string | undefined>>,
  written: string,
  units: UnitContext,
): Motion | null {
  let box: CoordBox = 'border-box';
  let fn: string | null = null;
  for (const part of splitValue(written)) {
    const word = part.toLowerCase();
    if (word in COORD_BOXES) box = COORD_BOXES[word];
    else fn = part;
  }
  let path: MotionPath | null = null;
  if (fn === null) path = { kind: 'box' };
  else {
    const m = /^([a-z-]+)\(([\s\S]*)\)$/i.exec(fn.trim());
    const name = m?.[1].toLowerCase();
    const inner = m?.[2].trim() ?? '';
    if (name === 'ray') path = rayOf(inner, units);
    else if (name === 'url') {
      const id = /^["']?#([^"')]*)["']?$/.exec(inner)?.[1];
      path = id ? { kind: 'url', id } : null;
      if (id) notePathUrl();
    } else if (name === 'path') {
      const d = /(["'])([\s\S]*)\1\s*$/.exec(inner)?.[2];
      const segments = d === undefined ? null : pathSubpaths(d, units.scale);
      path = { kind: 'path', segments: segments ?? [] };
    } else if (m) {
      const shape = parseBasicShape(fn, units, (radii) =>
        parseRadii(radii, units),
      );
      if (shape) path = { kind: 'shape', shape, at: /\bat\b/i.test(inner) };
    }
  }
  if (!path) return null;
  const distance = parseLength(p['offset-distance'] ?? '0px', units);
  const place = (value: string | undefined) => {
    if (value === undefined) return null;
    return positionPair(splitValue(value), units);
  };
  const position = p['offset-position'];
  const anchor = p['offset-anchor'];
  const rotate = (p['offset-rotate'] ?? 'auto').split(/\s+/);
  let auto = false;
  let reverse = false;
  let angle = 0;
  for (const w of rotate) {
    if (w === 'auto') auto = true;
    else if (w === 'reverse') auto = reverse = true;
    else angle = parseAngle(w) ?? 0;
  }
  return {
    path,
    box,
    distance: distance === null || distance === AUTO ? 0 : distance,
    position:
      position === undefined || position === 'normal'
        ? 'normal'
        : position === 'auto'
          ? 'auto'
          : (place(position) ?? 'normal'),
    anchor:
      anchor === undefined || anchor === 'auto'
        ? 'auto'
        : (place(anchor) ?? 'auto'),
    rotate: { auto, angle: angle + (reverse ? 180 : 0) },
  };
}

/** `ray()`'s arguments, in any order (CSS Motion Path 1, 2.1.1). */
function rayOf(inner: string, ctx: UnitContext): MotionPath | null {
  const parts = splitValue(inner);
  let angle: number | null = null;
  let size: RaySize = 'closest-side';
  let contain = false;
  let at: [Len, Len] | null = null;
  for (let i = 0; i < parts.length; i += 1) {
    const word = parts[i].toLowerCase();
    if (word === 'at') {
      at = positionPair(parts.slice(i + 1), ctx);
      if (!at) return null;
      break;
    }
    if (word === 'contain') contain = true;
    else if (RAY_SIZES.has(word)) size = word as RaySize;
    else {
      const a = parseAngle(parts[i], false);
      if (a === null) return null;
      angle = a;
    }
  }
  if (angle === null) return null;
  return { kind: 'ray', angle, size, contain, at };
}

function columnRows(style: ComputedStyle, ctx: UnitContext | null): void {
  const height = style.passive['column-height'];
  if (height === undefined || height === 'auto') style.columnHeight = null;
  else if (ctx) {
    const len = parseLength(height, ctx);
    // a calculation under nought is held at it, and nothing else is one
    style.columnHeight = typeof len === 'number' ? Math.max(0, len) : null;
  }
  const wrap = style.passive['column-wrap'];
  style.columnWrap = wrap === 'nowrap' || wrap === 'wrap' ? wrap : 'auto';
  style.columns = multicolBits(style);
}

/** Which of a count and a width a multicol container has, as `columns`
 *  keeps them. */
function multicolBits(style: ComputedStyle): number {
  return (
    (style.columnCount !== null ? 1 : 0) |
    (style.columnWidth !== null ? 2 : 0) |
    (style.columnHeight !== null ? 4 : 0)
  );
}

/** `white-space`'s half from `from`, what it keeps of the white space or
 *  whether its lines wrap (`white-space-collapse`, `text-wrap-mode`). */
function whiteSpacePart(
  style: ComputedStyle,
  from: ComputedStyle,
  wraps: boolean,
): void {
  style.whiteSpace = wraps
    ? whiteSpaceOf(COLLAPSE_OF[style.whiteSpace], wrapsIn(from.whiteSpace))
    : whiteSpaceOf(COLLAPSE_OF[from.whiteSpace], wrapsIn(style.whiteSpace));
  // `break-spaces` is what is kept of the white space, and goes with it
  if (!wraps) style.breakSpaces = from.breakSpaces;
}

/**
 * The longhands that share a field with their siblings, as the mask's do
 * (`MASK_LISTS`), and what `inherit`, `initial` and a `var()` take of it: a
 * declaration with a `var()` goes back as `unset` before what it substitutes
 * is applied (`Cascade._apply`), and taken whole, each undid the sibling
 * before it. GitHub's search box rounds its left side with
 * `border-top-left-radius: var(--borderRadius-medium)` and the same at the
 * bottom left, and its top corner was square.
 */
/** One inset of `from`'s on `style`: its length, and its anchor function
 *  and `anchor-size()` where it has them. */
function insetPart(
  style: ComputedStyle,
  from: ComputedStyle,
  side: InsetSide,
): void {
  style[side] = from[side];
  const inset = from.anchorInsets?.[side];
  if (inset) style.anchorInsets = { ...style.anchorInsets, [side]: inset };
  else if (style.anchorInsets?.[side]) {
    const { [side]: _gone, ...rest } = style.anchorInsets;
    style.anchorInsets = Object.keys(rest).length ? rest : null;
  }
  const size = from.anchorSizes?.[side];
  if (size) style.anchorSizes = { ...style.anchorSizes, [side]: size };
  else if (style.anchorSizes?.[side]) {
    const { [side]: _gone, ...rest } = style.anchorSizes;
    style.anchorSizes = Object.keys(rest).length ? rest : null;
  }
}

/** One axis of each layer's position taken from another style, the other
 *  axis of each kept, the two lists repeated to the longer as a
 *  declaration of the axis repeats them (`background-position-x`). */
function positionAxisPart(down: boolean): FieldPart {
  return (style, from) => {
    const own: [Len, Len][] = style.backgroundPositions ?? [
      [style.backgroundPositionX, style.backgroundPositionY],
    ];
    const theirs: [Len, Len][] = from.backgroundPositions ?? [
      [from.backgroundPositionX, from.backgroundPositionY],
    ];
    const pairs: [Len, Len][] = [];
    for (let i = 0; i < Math.max(own.length, theirs.length); i += 1) {
      const [x, y] = own[i % own.length];
      const [fx, fy] = theirs[i % theirs.length];
      pairs.push(down ? [x, fy] : [fx, y]);
    }
    const [ox, oy] = positionCountsOf(own);
    const [tx, ty] = positionCountsOf(theirs);
    notePositionCounts(pairs, down ? ox : tx, down ? ty : oy);
    [style.backgroundPositionX, style.backgroundPositionY] = pairs[0];
    style.backgroundPositions = pairs;
  };
}

/**
 * How many values each axis was given (`background-position-x` and `-y`),
 * by the list of pairs a style keeps them in, which is as long as the longer
 * of the two, the shorter repeated: `getComputedStyle` reads each axis as
 * long as it was written (CSS Backgrounds 3, 2.2), and the list says only
 * the longer. Kept by the list, which a keyword's copy takes whole, and so
 * nothing where both are its length, as a list an animation made is.
 */
const POSITION_COUNTS = new WeakMap<object, readonly [number, number]>();

function notePositionCounts(
  pairs: readonly (readonly [Len, Len])[],
  x: number,
  y: number,
): void {
  if (x !== pairs.length || y !== pairs.length) {
    POSITION_COUNTS.set(pairs, [x, y]);
  }
}

/** How many values each axis of a list of positions was given. */
export function positionCountsOf(
  pairs: readonly (readonly [Len, Len])[],
): readonly [number, number] {
  return POSITION_COUNTS.get(pairs) ?? [pairs.length, pairs.length];
}

const FIELD_PARTS = new Map<string, FieldPart>([
  ['background-position-x', positionAxisPart(false)],
  ['background-position-y', positionAxisPart(true)],
  ...CORNERS.map((name, i): [string, FieldPart] => [
    name,
    (style, from) =>
      setCorner(
        style,
        i,
        from.borderRadius[i],
        (from.borderRadiusY ?? from.borderRadius)[i],
      ),
  ]),
  ...Object.entries(CORNER_SHAPE_TARGETS).map(
    ([name, corners]): [string, FieldPart] => [
      name,
      (style, from) => {
        const shapes = style.cornerShape.slice();
        for (const corner of corners) shapes[corner] = from.cornerShape[corner];
        style.cornerShape = asCornerShapes(shapes);
      },
    ],
  ),
  ['border-image-source', partOf('borderImage', 'source', 'sourceText')],
  ['border-image-slice', partOf('borderImage', 'slice', 'fill')],
  ['border-image-width', partOf('borderImage', 'width')],
  ['border-image-outset', partOf('borderImage', 'outset')],
  ['border-image-repeat', partOf('borderImage', 'repeat')],
  ...['mask-border', '-webkit-mask-box-image'].flatMap(
    (name): [string, FieldPart][] => [
      [`${name}-source`, partOf('maskBorder', 'source', 'sourceText')],
      [`${name}-slice`, partOf('maskBorder', 'slice', 'fill')],
      [`${name}-width`, partOf('maskBorder', 'width')],
      [`${name}-outset`, partOf('maskBorder', 'outset')],
      [`${name}-repeat`, partOf('maskBorder', 'repeat')],
    ],
  ),
  ['mask-border-mode', partOf('maskBorder', 'mode')],
  ...ruleParts('width', 'width', 'widths'),
  ...ruleParts('style', 'style', 'styles'),
  ...ruleParts('color', 'color', 'colors'),
  ...ruleParts('break', 'break'),
  ...ruleParts('visibility-items', 'visibility'),
  ...[
    'inset',
    'inset-cap',
    'inset-junction',
    'inset-start',
    'inset-end',
    'inset-cap-start',
    'inset-cap-end',
    'inset-junction-start',
    'inset-junction-end',
  ].flatMap((name) => ruleParts(name, 'inset')),
  // an inset, with what of it an `anchor()` or an `anchor-size()` holds
  // (`anchorInsets`, `anchorSizes`): `unset` in a `@position-try` rule took
  // the length back and left the base style's `anchor()` on the side
  ...(['top', 'right', 'bottom', 'left'] as const).map(
    (side): [string, FieldPart] => [
      side,
      (style, from) => insetPart(style, from, side),
    ],
  ),
  ['timeline-trigger-name', partOf('timelineTriggers', 'names')],
  [
    'timeline-trigger-source',
    partOf('timelineTriggers', 'sources', 'sourceText'),
  ],
  [
    'timeline-trigger-range',
    partOf('timelineTriggers', 'activation', 'active'),
  ],
  [
    'timeline-trigger-activation-range',
    partOf('timelineTriggers', 'activation'),
  ],
  ['timeline-trigger-active-range', partOf('timelineTriggers', 'active')],
  ['timeline-trigger-activation-range-start', triggerEdge('activation', 0)],
  ['timeline-trigger-activation-range-end', triggerEdge('activation', 1)],
  ['timeline-trigger-active-range-start', triggerEdge('active', 0)],
  ['timeline-trigger-active-range-end', triggerEdge('active', 1)],
  [
    'column-count',
    (style, from) => {
      style.columnCount = from.columnCount;
      style.columns = multicolBits(style);
    },
  ],
  [
    'column-width',
    (style, from) => {
      style.columnWidth = from.columnWidth;
      style.columns = multicolBits(style);
    },
  ],
  ['white-space-collapse', (style, from) => whiteSpacePart(style, from, false)],
  ['text-wrap-mode', (style, from) => whiteSpacePart(style, from, true)],
  [
    'text-wrap',
    (style, from) => {
      whiteSpacePart(style, from, true);
      style.textWrapStyle = from.textWrapStyle;
    },
  ],
]);

const INHERIT_TARGETS: Record<string, readonly (keyof ComputedStyle)[]> = {
  color: ['color'],
  'color-scheme': ['colorScheme', 'colorSchemeKeywords'],
  '-webkit-text-fill-color': ['textFillColor'],
  '-webkit-text-stroke': ['textStrokeWidth', 'textStrokeColor'],
  '-webkit-text-stroke-width': ['textStrokeWidth'],
  '-webkit-text-stroke-color': ['textStrokeColor'],
  'paint-order': ['textStrokeFirst'],
  'background-clip': [
    'backgroundClipText',
    'backgroundClip',
    'backgroundClips',
  ],
  '-webkit-background-clip': [
    'backgroundClipText',
    'backgroundClip',
    'backgroundClips',
  ],
  'background-origin': ['backgroundOrigin', 'backgroundOrigins'],
  'border-image': ['borderImage'],
  mask: ['mask', 'maskBorder'],
  '-webkit-mask': ['mask', 'maskBorder'],
  animation: ['animations'],
  '-webkit-animation': ['animations'],
  'timeline-trigger': ['timelineTriggers'],
  'timeline-trigger-name': ['timelineTriggers'],
  'timeline-trigger-source': ['timelineTriggers'],
  'timeline-trigger-range': ['timelineTriggers'],
  'timeline-trigger-activation-range': ['timelineTriggers'],
  'timeline-trigger-activation-range-start': ['timelineTriggers'],
  'timeline-trigger-activation-range-end': ['timelineTriggers'],
  'timeline-trigger-active-range': ['timelineTriggers'],
  'timeline-trigger-active-range-start': ['timelineTriggers'],
  'timeline-trigger-active-range-end': ['timelineTriggers'],
  'trigger-scope': ['triggerScope'],
  transition: ['transitions'],
  '-webkit-transition': ['transitions'],
  'border-image-source': ['borderImage'],
  'border-image-slice': ['borderImage'],
  'border-image-width': ['borderImage'],
  'border-image-outset': ['borderImage'],
  'border-image-repeat': ['borderImage'],
  ...Object.fromEntries(
    ['mask-border', '-webkit-mask-box-image'].flatMap((name) =>
      ['', '-source', '-slice', '-width', '-outset', '-repeat', '-mode'].map(
        (part): [string, (keyof ComputedStyle)[]] => [
          name + part,
          ['maskBorder'],
        ],
      ),
    ),
  ),
  'font-family': [
    'fontFamily',
    'familyWritten',
    'fontFamilyText',
    'genericMonospace',
  ],
  'font-size': ['fontSize', 'fontSizeBasis', 'textSize'],
  'font-size-adjust': ['fontSizeAdjust'],
  'font-weight': ['fontWeight'],
  'font-style': ['fontStyle', 'fontStyleAngle'],
  'font-stretch': ['fontStretch'],
  // the unit travels with the height: a length inherited as a bare number
  // would be read as a multiple of the font size
  font: [
    'fontFamily',
    'familyWritten',
    'fontFamilyText',
    'genericMonospace',
    'fontSize',
    'fontSizeAdjust',
    'textSize',
    'fontSizeBasis',
    'fontWeight',
    'fontStyle',
    'fontStyleAngle',
    'fontStretch',
    'lineHeight',
    'lineHeightIsLength',
    'fontVariantNumeric',
    'fontVariantCaps',
    'fontVariantLigatures',
    'fontVariantPosition',
    'fontKerning',
    'fontFeatureSettings',
    'fontVariantEastAsian',
    'fontVariantAlternates',
    'fontAlternateFeatures',
    'fontVariationSettings',
  ],
  'font-variation-settings': ['fontVariationSettings'],
  'line-height': ['lineHeight', 'lineHeightIsLength'],
  'text-align': ['textAlign', 'alignBlocks'],
  'text-align-last': ['textAlignLast'],
  'text-justify': ['textJustify'],
  'text-indent': ['textIndent', 'textIndentHanging', 'textIndentEachLine'],
  'text-transform': ['textTransform'],
  'word-space-transform': ['wordSpaceTransform'],
  'text-autospace': ['textAutospace'],
  'text-autospace-size': ['textAutospaceSize'],
  'text-combine-upright': ['textCombineUpright'],
  'letter-spacing': ['letterSpacing', 'letterSpacingPct', 'letterSpacingFixed'],
  'word-spacing': ['wordSpacing', 'wordSpacingPct', 'wordSpacingFixed'],
  'font-variant': [
    'fontVariantNumeric',
    'fontVariantCaps',
    'fontVariantLigatures',
    'fontVariantPosition',
    'fontVariantEastAsian',
    'fontVariantAlternates',
    'fontAlternateFeatures',
  ],
  'font-variant-numeric': ['fontVariantNumeric'],
  'font-variant-caps': ['fontVariantCaps'],
  'font-variant-ligatures': ['fontVariantLigatures'],
  'font-variant-position': ['fontVariantPosition'],
  'font-kerning': ['fontKerning'],
  'font-feature-settings': ['fontFeatureSettings'],
  'font-variant-east-asian': ['fontVariantEastAsian'],
  'font-variant-alternates': ['fontVariantAlternates', 'fontAlternateFeatures'],
  'tab-size': ['tabSize', 'tabSizeIsLength'],
  '-moz-tab-size': ['tabSize', 'tabSizeIsLength'],
  'white-space': ['whiteSpace', 'breakSpaces'],
  'overflow-wrap': ['overflowWrap'],
  'word-wrap': ['overflowWrap'],
  'word-break': ['wordBreak'],
  'line-break': ['lineBreakAnywhere', 'lineBreak'],
  'white-space-collapse': ['whiteSpace', 'breakSpaces'],
  'text-wrap': ['whiteSpace', 'textWrapStyle'],
  'text-wrap-mode': ['whiteSpace'],
  'text-wrap-style': ['textWrapStyle'],
  direction: ['direction'],
  'writing-mode': ['writingMode'],
  'text-orientation': ['textOrientation'],
  'unicode-bidi': ['unicodeBidi'],
  visibility: ['visibility'],
  'list-style': [
    'listStyleType',
    'listStyleTypeTree',
    'listStylePosition',
    'listStyleImage',
  ],
  'list-style-type': ['listStyleType', 'listStyleTypeTree'],
  'list-style-position': ['listStylePosition'],
  'list-style-image': ['listStyleImage'],
  cursor: ['cursor'],
  'pointer-events': ['pointerEvents'],
  'user-select': ['userSelect'],
  fill: ['fill'],
  stroke: ['stroke'],
  'stroke-width': ['strokeWidth'],
  'stroke-dasharray': ['strokeDasharray'],
  'stroke-dashoffset': ['strokeDashoffset'],
  'stroke-linecap': ['strokeLinecap'],
  'stroke-linejoin': ['strokeLinejoin'],
  'stroke-miterlimit': ['strokeMiterlimit'],
  'stroke-opacity': ['strokeOpacity'],
  'fill-opacity': ['fillOpacity'],
  'fill-rule': ['fillRule'],
  'border-collapse': ['borderCollapse'],
  'caption-side': ['captionSide'],
  'empty-cells': ['emptyCells'],
  quotes: ['quotes'],
  content: ['content', 'contentTree'],
  'counter-reset': ['counterReset'],
  'counter-increment': ['counterIncrement'],
  'counter-set': ['counterSet'],
  'border-spacing': ['borderSpacing', 'borderSpacingY'],
  display: [
    'display',
    'rubyKind',
    'flowRoot',
    'displayAsWritten',
    'webkitBox',
    'grid',
    'gridLanes',
    'math',
  ],
  'math-depth': ['mathDepth'],
  width: ['width', 'widthKeyword', 'widthSize'],
  height: ['height', 'heightKeyword', 'heightSize'],
  size: [
    'width',
    'widthKeyword',
    'widthSize',
    'height',
    'heightKeyword',
    'heightSize',
  ],
  'min-size': [
    'minWidth',
    'minWidthKeyword',
    'minWidthSize',
    'minHeight',
    'minHeightKeyword',
    'minHeightSize',
  ],
  'max-size': [
    'maxWidth',
    'maxWidthKeyword',
    'maxWidthSize',
    'maxHeight',
    'maxHeightKeyword',
    'maxHeightSize',
  ],
  'interpolate-size': ['interpolateSize'],
  'reading-flow': ['readingFlow'],
  'reading-order': ['readingOrder'],
  'min-width': ['minWidth', 'minWidthKeyword', 'minWidthSize'],
  'max-width': ['maxWidth', 'maxWidthKeyword', 'maxWidthSize'],
  'min-height': ['minHeight', 'minHeightKeyword', 'minHeightSize'],
  'max-height': ['maxHeight', 'maxHeightKeyword', 'maxHeightSize'],
  'box-sizing': ['boxSizing'],
  'box-decoration-break': ['boxDecorationBreak'],
  '-webkit-box-decoration-break': ['boxDecorationBreak'],
  margin: sides((s) => `margin${s}`),
  'margin-top': ['marginTop'],
  'margin-right': ['marginRight'],
  'margin-bottom': ['marginBottom'],
  'margin-left': ['marginLeft'],
  padding: sides((s) => `padding${s}`),
  'padding-top': ['paddingTop'],
  'padding-right': ['paddingRight'],
  'padding-bottom': ['paddingBottom'],
  'padding-left': ['paddingLeft'],
  border: [
    ...sides((s) => `border${s}Width`),
    ...sides((s) => `border${s}Style`),
    ...sides((s) => `border${s}Color`),
  ],
  'border-width': sides((s) => `border${s}Width`),
  'border-style': sides((s) => `border${s}Style`),
  'border-color': sides((s) => `border${s}Color`),
  ...Object.fromEntries(
    SIDES.flatMap((s) => {
      const side = s.toLowerCase();
      return [
        [
          `border-${side}`,
          [`border${s}Width`, `border${s}Style`, `border${s}Color`],
        ],
        [`border-${side}-width`, [`border${s}Width`]],
        [`border-${side}-style`, [`border${s}Style`]],
        [`border-${side}-color`, [`border${s}Color`]],
      ];
    }),
  ),
  'box-shadow': ['boxShadow'],
  outline: ['outlineStyle', 'outlineWidth', 'outlineColor'],
  'outline-style': ['outlineStyle'],
  'outline-width': ['outlineWidth'],
  'outline-color': ['outlineColor'],
  'outline-offset': ['outlineOffset'],
  // a rule's parts are one field an axis, so `inherit` and `initial` of
  // any of them are of the whole rule
  'column-rule': ['columnRule'],
  'column-rule-width': ['columnRule'],
  'column-rule-style': ['columnRule'],
  'column-rule-color': ['columnRule'],
  'column-rule-break': ['columnRule'],
  'column-rule-inset': ['columnRule'],
  'row-rule': ['rowRule'],
  'row-rule-width': ['rowRule'],
  'row-rule-style': ['rowRule'],
  'row-rule-color': ['rowRule'],
  'row-rule-break': ['rowRule'],
  'row-rule-inset': ['rowRule'],
  rule: ['columnRule', 'rowRule'],
  'rule-width': ['columnRule', 'rowRule'],
  'rule-style': ['columnRule', 'rowRule'],
  'rule-color': ['columnRule', 'rowRule'],
  'rule-break': ['columnRule', 'rowRule'],
  'rule-inset': ['columnRule', 'rowRule'],
  'column-rule-visibility-items': ['columnRule'],
  'row-rule-visibility-items': ['rowRule'],
  'rule-visibility-items': ['columnRule', 'rowRule'],
  'column-rule-inset-cap': ['columnRule'],
  'row-rule-inset-cap': ['rowRule'],
  'rule-inset-cap': ['columnRule', 'rowRule'],
  'column-rule-inset-junction': ['columnRule'],
  'row-rule-inset-junction': ['rowRule'],
  'rule-inset-junction': ['columnRule', 'rowRule'],
  'column-rule-inset-start': ['columnRule'],
  'row-rule-inset-start': ['rowRule'],
  'rule-inset-start': ['columnRule', 'rowRule'],
  'column-rule-inset-end': ['columnRule'],
  'row-rule-inset-end': ['rowRule'],
  'rule-inset-end': ['columnRule', 'rowRule'],
  'column-rule-inset-cap-start': ['columnRule'],
  'row-rule-inset-cap-start': ['rowRule'],
  'rule-inset-cap-start': ['columnRule', 'rowRule'],
  'column-rule-inset-cap-end': ['columnRule'],
  'row-rule-inset-cap-end': ['rowRule'],
  'rule-inset-cap-end': ['columnRule', 'rowRule'],
  'column-rule-inset-junction-start': ['columnRule'],
  'row-rule-inset-junction-start': ['rowRule'],
  'rule-inset-junction-start': ['columnRule', 'rowRule'],
  'column-rule-inset-junction-end': ['columnRule'],
  'row-rule-inset-junction-end': ['rowRule'],
  'rule-inset-junction-end': ['columnRule', 'rowRule'],
  'rule-overlap': ['ruleOverlap'],
  'text-shadow': ['textShadow'],
  'line-clamp': [
    'maxLines',
    'maxLinesAuto',
    'clampContinue',
    'blockEllipsis',
    'blockEllipsisMark',
    'blockEllipsisText',
  ],
  '-webkit-line-clamp': [
    'maxLines',
    'maxLinesAuto',
    'clampContinue',
    'blockEllipsis',
    'blockEllipsisMark',
    'blockEllipsisText',
  ],
  'max-lines': ['maxLines', 'maxLinesAuto'],
  continue: ['clampContinue'],
  'block-ellipsis': ['blockEllipsis', 'blockEllipsisMark', 'blockEllipsisText'],
  '-webkit-box-orient': ['webkitBoxOrient'],
  '-webkit-box-direction': ['webkitBoxDirection'],
  '-webkit-box-pack': ['webkitBoxPack'],
  '-webkit-box-align': ['webkitBoxAlign'],
  '-webkit-box-flex': ['webkitBoxFlex'],
  columns: [
    'columns',
    'columnCount',
    'columnWidth',
    'columnHeight',
    'columnWrap',
  ],
  'column-count': ['columns', 'columnCount'],
  'column-width': ['columns', 'columnWidth'],
  orphans: ['orphans'],
  widows: ['widows'],
  'break-inside': ['breakInside'],
  'column-fill': ['columnFill'],
  'column-span': ['columnSpan'],
  '-webkit-column-span': ['columnSpan'],
  'text-overflow': ['textOverflow', 'textOverflowMark'],
  // a flex box's and its items', and a grid's
  'flex-direction': ['flexDirection'],
  'flex-wrap': ['flexWrap', 'flexBalance'],
  'flex-flow': ['flexDirection', 'flexWrap', 'flexBalance'],
  'justify-content': ['justifyContent', 'justifyContentText'],
  'align-items': ['alignItems', 'alignItemsText'],
  'align-self': ['alignSelf', 'alignAnchorCenter', 'alignSelfText'],
  'align-content': ['alignContent', 'alignContentText'],
  flex: [
    'flexGrow',
    'flexShrink',
    'flexBasis',
    'flexBasisKeyword',
    'flexBasisSize',
  ],
  'flex-grow': ['flexGrow'],
  'flex-shrink': ['flexShrink'],
  'flex-basis': ['flexBasis', 'flexBasisKeyword', 'flexBasisSize'],
  order: ['order'],
  gap: ['rowGap', 'rowGapNormal', 'columnGap', 'columnGapNormal'],
  'row-gap': ['rowGap', 'rowGapNormal'],
  'column-gap': ['columnGap', 'columnGapNormal'],
  'grid-gap': ['rowGap', 'rowGapNormal', 'columnGap', 'columnGapNormal'],
  'grid-row-gap': ['rowGap', 'rowGapNormal'],
  'grid-column-gap': ['columnGap', 'columnGapNormal'],
  'grid-template-columns': ['gridColumns'],
  'grid-template-rows': ['gridRows'],
  'grid-auto-rows': ['gridAutoRows', 'gridAutoRowsWritten'],
  'grid-auto-columns': ['gridAutoColumns', 'gridAutoColumnsWritten'],
  'grid-template-areas': ['gridAreas'],
  'grid-auto-flow': ['gridAutoFlow'],
  'grid-lanes-direction': ['gridLanesDirection'],
  'grid-lanes-pack': ['gridLanesPack'],
  'fit-tolerance': ['fitTolerance'],
  'grid-lanes': ['gridColumns', 'gridRows', 'gridAreas', 'gridLanesDirection'],
  'grid-template': ['gridRows', 'gridColumns', 'gridAreas'],
  grid: [
    'gridRows',
    'gridColumns',
    'gridAreas',
    'gridAutoRows',
    'gridAutoRowsWritten',
    'gridAutoColumns',
    'gridAutoColumnsWritten',
    'gridAutoFlow',
  ],
  'grid-area': [
    'gridRowStart',
    'gridColumnStart',
    'gridRowEnd',
    'gridColumnEnd',
  ],
  'grid-row': ['gridRowStart', 'gridRowEnd'],
  'grid-row-start': ['gridRowStart'],
  'grid-row-end': ['gridRowEnd'],
  'grid-column': ['gridColumnStart', 'gridColumnEnd'],
  'grid-column-start': ['gridColumnStart'],
  'grid-column-end': ['gridColumnEnd'],
  'justify-items': ['justifyItems', 'justifyItemsText'],
  'justify-self': ['justifySelf', 'justifyAnchorCenter', 'justifySelfText'],
  'place-content': [
    'alignContent',
    'justifyContent',
    'alignContentText',
    'justifyContentText',
  ],
  'place-items': [
    'alignItems',
    'justifyItems',
    'alignItemsText',
    'justifyItemsText',
  ],
  'place-self': [
    'alignSelf',
    'justifySelf',
    'alignAnchorCenter',
    'justifyAnchorCenter',
    'alignSelfText',
    'justifySelfText',
  ],
  'border-radius': ['borderRadius', 'borderRadiusY'],
  'border-top-left-radius': ['borderRadius', 'borderRadiusY'],
  'border-top-right-radius': ['borderRadius', 'borderRadiusY'],
  'border-bottom-right-radius': ['borderRadius', 'borderRadiusY'],
  'border-bottom-left-radius': ['borderRadius', 'borderRadiusY'],
  'corner-shape': ['cornerShape'],
  'corner-top-left-shape': ['cornerShape'],
  'corner-top-right-shape': ['cornerShape'],
  'corner-bottom-right-shape': ['cornerShape'],
  'corner-bottom-left-shape': ['cornerShape'],
  'corner-top-shape': ['cornerShape'],
  'corner-right-shape': ['cornerShape'],
  'corner-bottom-shape': ['cornerShape'],
  'corner-left-shape': ['cornerShape'],
  ...Object.fromEntries(
    CORNER_SIDE_NAMES.map((name) => [
      name,
      name.endsWith('-radius')
        ? (['borderRadius', 'borderRadiusY'] as const)
        : (['borderRadius', 'borderRadiusY', 'cornerShape'] as const),
    ]),
  ),
  'border-shape': ['borderShape'],
  inset: ['top', 'right', 'bottom', 'left'],
  background: [
    'backgroundColor',
    'backgroundImage',
    'backgroundGradient',
    'backgroundRepeat',
    'backgroundSize',
    'backgroundAttachment',
    'backgroundPositionX',
    'backgroundPositionY',
    'backgroundImages',
    'backgroundImageText',
    'backgroundRepeats',
    'backgroundSizes',
    'backgroundAttachments',
    'backgroundPositions',
    'backgroundClipText',
    'backgroundClip',
    'backgroundOrigin',
    'backgroundClips',
    'backgroundOrigins',
  ],
  'background-color': ['backgroundColor'],
  'background-image': [
    'backgroundImage',
    'backgroundGradient',
    'backgroundImages',
    'backgroundImageText',
  ],
  'background-repeat': ['backgroundRepeat', 'backgroundRepeats'],
  'background-size': ['backgroundSize', 'backgroundSizes'],
  'background-attachment': ['backgroundAttachment', 'backgroundAttachments'],
  'background-position': [
    'backgroundPositionX',
    'backgroundPositionY',
    'backgroundPositions',
  ],
  // the whole field, for what animates it: a keyword takes one axis alone
  // (`positionAxisPart`)
  'background-position-x': [
    'backgroundPositionX',
    'backgroundPositionY',
    'backgroundPositions',
  ],
  'background-position-y': [
    'backgroundPositionX',
    'backgroundPositionY',
    'backgroundPositions',
  ],
  'aspect-ratio': ['aspectRatio', 'aspectRatioWritten'],
  'object-fit': ['objectFit'],
  'image-rendering': ['imageRendering'],
  'object-view-box': ['objectViewBox'],
  'shape-outside': ['shapeOutside', 'shapeImage'],
  'shape-margin': ['shapeMargin'],
  'shape-image-threshold': ['shapeImageThreshold'],
  appearance: ['appearance', 'appearanceText'],
  '-webkit-appearance': ['appearance', 'appearanceText'],
  '-moz-appearance': ['appearance', 'appearanceText'],
  contain: ['contain'],
  'content-visibility': ['contentVisibility'],
  'container-type': [
    'containerType',
    'scrollStateContainer',
    'anchoredContainer',
  ],
  'anchor-name': ['anchorNames'],
  'position-anchor': ['positionAnchor', 'positionAnchorText'],
  'anchor-scope': ['anchorScope'],
  'position-try-order': ['positionTryOrder'],
  'position-visibility': ['positionVisibility'],
  'position-area': ['positionArea'],
  'position-try-fallbacks': ['positionTryFallbacks', 'positionTryStyles'],
  'position-try': [
    'positionTryFallbacks',
    'positionTryStyles',
    'positionTryOrder',
  ],
  'container-name': ['containerName'],
  container: [
    'containerName',
    'containerType',
    'scrollStateContainer',
    'anchoredContainer',
  ],
  'overflow-clip-margin': ['overflowClipBox', 'overflowClipMargin'],
  'contain-intrinsic-size': [
    'containIntrinsicWidth',
    'containIntrinsicHeight',
    'containIntrinsicAutoWidth',
    'containIntrinsicAutoHeight',
  ],
  'contain-intrinsic-width': [
    'containIntrinsicWidth',
    'containIntrinsicAutoWidth',
  ],
  'contain-intrinsic-height': [
    'containIntrinsicHeight',
    'containIntrinsicAutoHeight',
  ],
  'object-position': ['objectPositionX', 'objectPositionY'],
  position: ['position'],
  top: ['top'],
  right: ['right'],
  bottom: ['bottom'],
  left: ['left'],
  float: ['float', 'floatLogical'],
  clear: ['clear', 'clearLogical'],
  overflow: ['overflowX', 'overflowY'],
  clip: ['clip'],
  'clip-path': ['clipPath'],
  '-webkit-clip-path': ['clipPath'],
  'overflow-x': ['overflowX'],
  'overflow-y': ['overflowY'],
  'scrollbar-width': ['scrollbarWidth'],
  'scrollbar-color': ['scrollbarThumbColor', 'scrollbarTrackColor'],
  'caret-color': ['caretColor', 'caretTextColor'],
  opacity: ['opacity'],
  'scroll-snap-type': ['scrollSnapType'],
  'scroll-snap-align': ['scrollSnapAlign'],
  'scroll-snap-stop': ['scrollSnapStop'],
  'touch-action': ['touchAction', 'touchActionText'],
  'scroll-initial-target': ['scrollInitialTarget'],
  'scroll-padding': [
    'scrollPaddingTop',
    'scrollPaddingRight',
    'scrollPaddingBottom',
    'scrollPaddingLeft',
  ],
  'scroll-padding-top': ['scrollPaddingTop'],
  'scroll-padding-right': ['scrollPaddingRight'],
  'scroll-padding-bottom': ['scrollPaddingBottom'],
  'scroll-padding-left': ['scrollPaddingLeft'],
  'scroll-margin': [
    'scrollMarginTop',
    'scrollMarginRight',
    'scrollMarginBottom',
    'scrollMarginLeft',
  ],
  'scroll-margin-top': ['scrollMarginTop'],
  'scroll-margin-right': ['scrollMarginRight'],
  'scroll-margin-bottom': ['scrollMarginBottom'],
  'scroll-margin-left': ['scrollMarginLeft'],
  zoom: ['zoom'],
  filter: ['filter'],
  'animation-timeline': ['animationTimeline'],
  'animation-range': ['animationRangeStart', 'animationRangeEnd'],
  'animation-range-start': ['animationRangeStart'],
  'animation-range-end': ['animationRangeEnd'],
  'timeline-scope': ['timelineScope'],
  'scroll-timeline-name': ['scrollTimelineName'],
  'scroll-timeline-axis': ['scrollTimelineAxis'],
  'view-timeline-name': ['viewTimelineName'],
  'view-timeline-axis': ['viewTimelineAxis'],
  'view-timeline-inset': ['viewTimelineInset'],
  'scroll-timeline': ['scrollTimelineName', 'scrollTimelineAxis'],
  'view-timeline': [
    'viewTimelineName',
    'viewTimelineAxis',
    'viewTimelineInset',
  ],
  'backdrop-filter': ['backdropFilter'],
  isolation: ['isolation'],
  // what a transition runs, `allow-discrete`, to keep a closing popover or
  // dialog in the top layer to its end (CSS Position 4, 3.2)
  overlay: ['overlay'],
  'mix-blend-mode': ['mixBlendMode'],
  'will-change': ['willChange', 'willChangeNames'],
  'view-transition-name': ['viewTransitionName'],
  'view-transition-class': ['viewTransitionClass'],
  'view-transition-scope': ['viewTransitionScope'],
  'view-transition-group': ['viewTransitionGroup'],
  translate: ['translate'],
  rotate: ['rotate'],
  scale: ['scale'],
  transform: ['transform'],
  '-webkit-transform': ['transform'],
  'transform-origin': ['transformOrigin', 'transformOriginZ'],
  '-webkit-transform-origin': ['transformOrigin', 'transformOriginZ'],
  perspective: ['perspective'],
  '-webkit-perspective': ['perspective'],
  'perspective-origin': ['perspectiveOrigin'],
  '-webkit-perspective-origin': ['perspectiveOrigin'],
  'backface-visibility': ['backfaceVisibility'],
  '-webkit-backface-visibility': ['backfaceVisibility'],
  'z-index': ['zIndex'],
  'alignment-baseline': ['alignmentBaseline'],
  'baseline-shift': ['baselineShift'],
  'vertical-align': ['alignmentBaseline', 'baselineShift'],
  'text-decoration': [
    'textDecorationLine',
    'textDecorationColor',
    'textDecorationStyle',
  ],
  'text-decoration-line': ['textDecorationLine'],
  'text-decoration-color': ['textDecorationColor'],
  'text-decoration-style': ['textDecorationStyle'],
  'text-decoration-thickness': [
    'textDecorationThickness',
    'textDecorationThicknessPct',
  ],
  'text-decoration-inset': ['textDecorationInset'],
  'text-box-trim': ['textBoxTrim'],
  'text-box-edge': ['textBoxEdge'],
  'text-box': ['textBoxTrim', 'textBoxEdge'],
  'text-underline-offset': ['textUnderlineOffset', 'textUnderlineOffsetPct'],
  'table-layout': ['tableLayout'],
};

/** The fields of a computed style a property sets, by its name: a
 *  shorthand's are its longhands', which is how two properties are told to
 *  overlap (Web Animations 1, 5.5). Empty for a name with none. */
export function fieldsOfProperty(name: string): readonly string[] {
  return INHERIT_TARGETS[name.toLowerCase()] ?? [];
}

/** What a style holds before a declaration is tried on it, a field at a
 *  time: no value a parse makes is one of these. */
const UNTOUCHED = Object.freeze({});

let probeStyle: ComputedStyle | null = null;

/** An initial style, of no document's: what a question about a style's
 *  fields, rather than about an element, is asked of. */
export function probedStyle(): ComputedStyle {
  return (probeStyle ??= initialStyle(PROBE_LOOK));
}

/**
 * Whether the cascade takes a declaration of a property, read from what it
 * makes of it rather than from a grammar written beside it: the value is
 * applied to a style whose fields the property sets hold `UNTOUCHED`, and
 * one that leaves every one of them as it was is no value of the
 * property's, since an unparseable value is dropped by changing nothing
 * (`applyDeclaration`). Undefined where this cannot say: a name with no
 * fields, a value read only as it is substituted, a CSS-wide keyword, or a
 * parse that fails on a field it did not expect.
 */
export function cascadeTakes(name: string, value: string): boolean | undefined {
  const key = `${name}:${value}`;
  if (TAKES.has(key)) return TAKES.get(key);
  const taken = cascadeTakesNow(name, value);
  // a page writes the same few values over and over
  if (TAKES.size >= 4096) TAKES.clear();
  TAKES.set(key, taken);
  return taken;
}

const TAKES = new Map<string, boolean | undefined>();

const CSS_WIDE_KEYWORD =
  /^(?:inherit|initial|unset|revert|revert-layer|revert-rule)$/;

function cascadeTakesNow(name: string, value: string): boolean | undefined {
  const prop = name.toLowerCase();
  if (UNASKED.has(prop)) return undefined;
  // a font property kept as a bit of `fontUnsaid`, which another sets as
  // well, answers by its own grammar
  const unsaid = UNSAID_FONT[prop];
  if (unsaid) {
    const v = value.trim().toLowerCase();
    if (
      !v ||
      CSS_WIDE_KEYWORD.test(v) ||
      /(?<![\w-])(?:var|env|attr|ident|if|inherit|random-item|sibling-index|sibling-count)\(/.test(
        v,
      )
    ) {
      return undefined;
    }
    if (unreadValue(prop, v)) return undefined;
    return v === unsaid.initial || unsaid.takes(v);
  }
  const fields = INHERIT_TARGETS[PREFIXED_ALIASES[prop] ?? prop];
  if (!fields?.length) {
    const logical = LOGICAL[prop];
    return logical ? logicalTakes(logical, value) : undefined;
  }
  const v = value.trim();
  if (
    !v ||
    /(?<![\w-])(?:var|env|attr|ident|if|inherit|random-item|sibling-index|sibling-count)\(/i.test(
      v,
    )
  ) {
    return undefined;
  }
  if (/^(?:inherit|initial|unset|revert|revert-layer|revert-rule)$/i.test(v)) {
    return undefined;
  }
  if (unreadValue(prop, v)) return undefined;
  probeStyle ??= probedStyle();
  const style = copyStyle(probeStyle) as unknown as Record<string, unknown>;
  for (const f of fields) style[f] = UNTOUCHED;
  try {
    applyDeclaration(
      style as unknown as ComputedStyle,
      probeStyle,
      prop,
      v,
      PROBE_UNITS,
    );
  } catch {
    return undefined;
  }
  return fields.some((f) => style[f] !== UNTOUCHED);
}

/**
 * Whether the cascade takes a logical property's value: what the physical
 * property it stands for takes, in a horizontal left-to-right flow, since
 * which side it is changes nothing of what it takes. An axis's shorthand
 * takes one value for both sides, or, where it takes one each, two at most,
 * each one its side's longhand takes. Not by the logical name's own fields,
 * which it has none of: it is mapped as it is applied (`LOGICAL`), so the
 * probe found nothing to change and every value was taken.
 */
function logicalTakes(logical: Logical, value: string): boolean | undefined {
  const v = value.trim();
  switch (logical.kind) {
    case 'side':
      return cascadeTakes(
        logical.physical(physicalSide(logical.side, false)),
        v,
      );
    case 'size':
      return cascadeTakes(logical.physical, v);
    case 'corner':
      return cascadeTakes(logical.physical('top-left'), v);
    case 'axis': {
      const longhand = logical.physical('top');
      if (logical.same) return cascadeTakes(longhand, v);
      const parts = splitValue(v);
      if (!parts.length || parts.length > 2) return false;
      if (
        parts.length === 2 &&
        parts.some((p) => CSS_WIDE_KEYWORD.test(p.toLowerCase()))
      ) {
        return false;
      }
      let taken: boolean | undefined = true;
      for (const part of parts) {
        const one = cascadeTakes(longhand, part);
        if (one === false) return false;
        if (one === undefined) taken = undefined;
      }
      return taken;
    }
  }
}

/**
 * The properties the cascade is not asked about, since what it drops of
 * theirs includes values each takes: their newer keywords and forms
 * (`font-style: oblique 10deg`, a gap rule's
 * `repeat()` lists, `content`'s alternative text), or every value, where a
 * field is kept with no parse of its own yet (`box-shadow-color`). Each was
 * found by WPT's `css/*\/parsing/*-valid` tests, which a value refused here
 * fails; one that comes to read them is taken off the list.
 */
const UNASKED = new Set([
  'block-ellipsis',
  'block-step',
  'block-step-align',
  'block-step-insert',
  'block-step-round',
  'block-step-size',
  'border-clip',
  'border-shape',
  'box-shadow-blur',
  'box-shadow-color',
  'box-shadow-offset',
  'box-shadow-position',
  'box-shadow-spread',
  'caret-color',
  'content',
  'continue',
  'counter-increment',
  'counter-reset',
  'counter-set',
  'font-style',
  'frame-sizing',
  'image-resolution',
  'list-style',
  'list-style-image',
  'max-lines',
  'object-fit',
  'outline-color',
  'outline-offset',
  'quotes',
  'ruby-merge',
  'text-align',
  'text-align-all',
  'text-decoration',
  'text-decoration-line',
  'text-overflow',
  'text-spacing',
  'word-break',
]);

/**
 * Whether a value holds what the cascade does not read yet, though a
 * property takes it, so that its dropping it says nothing: an escape or a
 * comment, a math function
 * (whose ranges a property clamps at computed-value time, and which
 * `specifiedMath` answers for where it is the whole value), CSS Color 5's
 * `alpha()` and `color-layers()`, a `color-mix()` with a calculation in it, the `display` values no box here is, and
 * `font`'s system fonts.
 */
function unreadValue(prop: string, value: string): boolean {
  const v = value.toLowerCase();
  // an escape or a comment, which CSS reads past and the parsers here do
  // not
  if (v.includes('\\') || v.includes('/*')) return true;
  if (
    /(?<![\w-])(?:calc(?:-mix)?|min|max|clamp|sign|abs|round|mod|rem|progress)\(/.test(
      v,
    )
  ) {
    return true;
  }
  if (/(?<![\w-])(?:alpha|color-layers)\(/.test(v)) return true;
  if (v.includes('color-mix(') && !plainMixes(v)) return true;
  if (prop === 'display') {
    const words = v.split(/\s+/);
    if (words.some((w) => UNREAD_DISPLAYS.has(w))) {
      return (
        !words.some((w) => w === 'none' || w === 'contents') ||
        words.length === 1
      );
    }
    if (words.length > 1 && words.includes('list-item')) {
      return (
        words.every((w) => LIST_ITEM_WITH.has(w)) &&
        new Set(words).size === words.length
      );
    }
  }
  return false;
}

/** A word of `text-emphasis-style`, which `text-emphasis` tells from its
 *  colour by. */
const EMPHASIS_WORD =
  /^(?:none|filled|open|dot|circle|double-circle|triangle|sesame)$/i;

const UNREAD_DISPLAYS = new Set(['run-in', 'math']);

const LIST_ITEM_WITH = new Set([
  'list-item',
  'block',
  'inline',
  'flow',
  'flow-root',
  'run-in',
]);

/** Whether every `color-mix()` in a value mixes colours with no
 *  calculation, and percentages that come to more than nothing. */
function plainMixes(value: string): boolean {
  let at = value.indexOf('color-mix(');
  while (at >= 0) {
    let depth = 1;
    let i = at + 'color-mix('.length;
    const start = i;
    const parts: string[] = [];
    let from = start;
    for (; i < value.length && depth; i += 1) {
      const c = value[i];
      if (c === '(') depth += 1;
      else if (c === ')') depth -= 1;
      else if (c === ',' && depth === 1) {
        parts.push(value.slice(from, i).trim());
        from = i + 1;
      }
    }
    parts.push(value.slice(from, i - 1).trim());
    const colours = parts[0]?.startsWith('in ') ? parts.slice(1) : parts;
    const shares = colours.map((p) => /(-?[\d.]+)%$/.exec(p));
    if (shares.every(Boolean) && shares.every((m) => Number(m![1]) === 0)) {
      return false;
    }
    at = value.indexOf('color-mix(', i);
  }
  return true;
}

const PROBE_LOOK: RootLook = {
  color: '#000000',
  fontFamily: 'sans-serif',
  fontSize: 16,
  monoFamily: 'monospace',
  linkColor: '#0000ee',
  borderColor: '#000000',
  mutedColor: '#808080',
  background: '#ffffff',
  colorScheme: 'light',
  surface: '#ffffff',
  controlPadY: 1,
  controlBorder: 1,
  controlRadius: 0,
};

const PROBE_UNITS: UnitContext = {
  em: 16,
  rem: 16,
  vw: 800,
  vh: 600,
  scale: 1,
};

/**
 * A decoration's thickness or an underline's offset: a length, a
 * percentage of the font size, or null for `auto` (and `alsoAuto`, which is
 * `from-font` for a thickness); undefined for a value that is none.
 */
/** What `textDecorationThicknessPct` holds beside a null thickness for
 *  `from-font`, which a percentage cannot be: the face's own underline
 *  thickness, which only a run's font can say (`underlineFromFont`). */
export const THICKNESS_FROM_FONT = -1;

function decorationLength(
  value: string,
  ctx: UnitContext,
  alsoAuto?: string,
): { px: number; pct: number } | null | undefined {
  const v = value.trim().toLowerCase();
  if (v === 'auto' || v === alsoAuto) return null;
  const pct = /^(-?\d*\.?\d+)%$/.exec(v);
  if (pct) return { px: 0, pct: Number(pct[1]) || NOUGHT_PERCENT };
  const len = parseLength(v, ctx);
  if (typeof len === 'number') return { px: len, pct: 0 };
  // a percentage is of the font size, in a `calc()` as much as alone
  // (`calc(50% + 4px)`, WPT's text-decoration-thickness-calc), and kept
  // to be resolved against the box's own size
  if (len === null || !isPct(len)) return undefined;
  if (len.of) return { px: resolve(len, ctx.em), pct: 0 };
  return { px: len.px ?? 0, pct: len.pct || NOUGHT_PERCENT };
}

/** A percentage of nought beside a length, where a style holds the two apart
 *  and one of 0 is no percentage: `word-spacing: 0%` computes to `0%`. The
 *  least number there is, so that it is another value than 0 to whatever
 *  compares two styles, and comes to nothing of any font size. */
export const NOUGHT_PERCENT = Number.MIN_VALUE;

/** Whether a box takes no decoration from the elements around it: a float,
 *  one out of the flow, an atomic inline and a ruby's annotation
 *  (`decorate`). */
export function undecorated(style: ComputedStyle): boolean {
  return (
    style.float !== 'none' ||
    style.position === 'absolute' ||
    style.position === 'fixed' ||
    style.display === 'inline-block' ||
    style.display === 'inline-table' ||
    style.display === 'inline-flex' ||
    style.rubyKind === 'ruby-text' ||
    style.rubyKind === 'ruby-text-container'
  );
}

/**
 * The decorations a box's text is drawn with (CSS 2.1 16.3.1): those its
 * ancestors propagate to it, and its own, each in the colour of the box that
 * set it, so an underlined link's `<strong>` is underlined in the link's
 * colour. A float, an absolutely positioned box and an atomic inline box —
 * an inline block, table or flex box — take none from above, nor does a
 * ruby's annotation, whose base has the line (WPT's
 * ruby-text-decoration-01), and `none` takes none away. After `blockify`,
 * whose `float` and `position` it reads.
 * `display: contents` has no box to decorate, nor to stop what comes from
 * above: what it holds takes that as it comes, and none of its own.
 */
export function decorate(style: ComputedStyle, parent?: ComputedStyle): void {
  const display = style.display;
  if (display === 'contents') return;
  // An `auto` thickness taken from above is the decorating box's: an inline
  // box that set it draws one line through all it holds, and one a block
  // propagates is drawn on the anonymous inline box around the block's own
  // text (CSS Text Decoration 4, 2.9), in each case of the font of the box
  // an inline box is in, which is where it is resolved
  if (display === 'inline' && parent) {
    const auto = Math.max(1, parent.fontSize / 10);
    if (style.underline && style.underlineThickness === null) {
      style.underlineThickness = auto;
    }
    if (style.lineThrough && style.lineThroughThickness === null) {
      style.lineThroughThickness = auto;
    }
    if (style.overline && style.overlineThickness === null) {
      style.overlineThickness = auto;
    }
  }
  if (undecorated(style)) {
    style.underline = null;
    style.lineThrough = null;
    style.overline = null;
  }
  const own = style.textDecorationLine;
  if (own === 'none') return;
  const lines = own.split(' ');
  // `auto` is left to the user agent (CSS Text Decoration 4, 2.4.1), which
  // takes it from the font of the text it is drawn under, as Chromium,
  // Firefox and WebKit do: null here, for each run's own font
  // (`autoThickness`). A box of 80px that underlines a paragraph of 20px
  // drew its 8px rule under every line (WPT's
  // text-decoration-subelements-004)
  const thickness =
    style.textDecorationThickness === null &&
    style.textDecorationThicknessPct !== THICKNESS_FROM_FONT
      ? null
      : usedThickness(style);
  const error = ERROR_LINES.get(own);
  if (error) {
    style.underline = error;
    style.underlineStyle = 'wavy';
    style.underlineThickness = null;
    style.underlineOffset = null;
  }
  if (lines.includes('underline')) {
    style.underline = inkColor(
      style.textDecorationColor ?? 'currentColor',
      style.color,
    );
    style.underlineStyle = style.textDecorationStyle;
    style.underlineThickness = thickness;
    style.underlineOffset =
      style.textUnderlineOffset === null
        ? null
        : style.textUnderlineOffset +
          (style.textUnderlineOffsetPct / 100) * style.fontSize;
  }
  if (lines.includes('line-through')) {
    style.lineThrough = inkColor(
      style.textDecorationColor ?? 'currentColor',
      style.color,
    );
    style.lineThroughStyle = style.textDecorationStyle;
    style.lineThroughThickness = thickness;
  }
  if (lines.includes('overline')) {
    style.overline = inkColor(
      style.textDecorationColor ?? 'currentColor',
      style.color,
    );
    style.overlineStyle = style.textDecorationStyle;
    style.overlineThickness = thickness;
  }
}

/**
 * `text-decoration-inset: auto`'s length, once the style's font size and
 * thickness are known (`autoInset`): read with the declaration, it was of
 * whatever size the style had got to, which a frame of an animation is
 * worked out from before its font.
 */
export function settleDecorationInset(
  style: ComputedStyle,
  scale: number,
): void {
  if (isAutoInset(style.textDecorationInset)) {
    style.textDecorationInset = autoInset(usedThickness(style), scale);
  }
}

/**
 * How thick the lines a box decorates its text with are. `auto` leaves it
 * to the user agent, which is to take it from the font where the font says
 * (CSS Text Decoration 4, 2.4.1); neither text engine here reports a face's
 * underline, so it is a part of the font size, Blink's tenth — of the size
 * of the box that set the decoration, which draws one line of one thickness
 * through everything inside it (2.9). A pixel for every size drew the dots
 * under the `<abbr>` of a 140px title as a hairline. `from-font` is `auto`
 * for the same want of a metric, a length is itself on whole pixels, and
 * no line is thinner than one.
 */
function usedThickness(style: ComputedStyle): number {
  const own = style.textDecorationThickness;
  const length =
    own === null
      ? null
      : own + (style.textDecorationThicknessPct / 100) * style.fontSize;
  return Math.max(
    1,
    length === null ? style.fontSize / 10 : Math.round(length),
  );
}

/**
 * The absolutely positioned styles that were inline-level before they were
 * made blocks: where such a box would have been in flow is on its line,
 * where a block's is under it (CSS 2.1 10.3.7, `staticPositions`).
 */
export const INLINE_BEFORE_ABSOLUTE = new WeakSet<ComputedStyle>();

/**
 * `line-clamp`'s longhands and the legacy flexible box they are written
 * with, settled once the cascade is done, since each reads the others
 * (CSS Overflow 4, 5.1.1 and 5.3). `continue: collapse` makes a block
 * container a line-clamp container, and `-webkit-line-clamp`'s
 * `-webkit-legacy` does only in a `display: -webkit-box` whose
 * `-webkit-box-orient` is vertical — which is then a block of its own
 * formatting context, as Tailwind's `line-clamp-2` writes all four. Any
 * other `-webkit-box` is a flex box, in its orient's direction, packed and
 * aligned as it says, whose items grow and shrink by `-webkit-box-flex`
 * alone (as Blink lays one out). Before `blockify`, whose `display` this
 * decides.
 */
export function settleClamp(
  style: ComputedStyle,
  parent: ComputedStyle | null,
): void {
  const box = style.webkitBox;
  const vertical = style.webkitBoxOrient === 'vertical';
  // `discard` on what is no fragmentation container clamps it as
  // `collapse` does; on a multicol container it discards what overflows its
  // columns (`layoutDiscarded`)
  const collapses =
    style.clampContinue === 'collapse' ||
    style.clampContinue === 'discard' ||
    (style.clampContinue === 'legacy' && box !== null && vertical);
  if (box !== null) {
    if (collapses && vertical) {
      style.display = box === 'inline' ? 'inline-block' : 'block';
      style.flowRoot = box === 'block';
    } else {
      keepFlexRead(style);
      const reverse = style.webkitBoxDirection === 'reverse';
      style.flexDirection = vertical
        ? reverse
          ? 'column-reverse'
          : 'column'
        : reverse
          ? 'row-reverse'
          : 'row';
      style.flexWrap = 'nowrap';
      style.flexBalance = false;
      style.justifyContent = style.webkitBoxPack ?? 'flex-start';
      style.alignItems = style.webkitBoxAlign ?? 'stretch';
    }
  }
  if (
    parent?.webkitBox &&
    (parent.display === 'flex' || parent.display === 'inline-flex')
  ) {
    keepFlexRead(style);
    style.flexGrow = Math.max(0, style.webkitBoxFlex);
    style.flexShrink = style.flexGrow;
    // and aligned by `-webkit-box-align`, whatever it says for itself
    style.alignSelf = AUTO;
  }
  style.lineClamp =
    collapses && CLAMPS.has(style.display) && !style.columns
      ? (style.maxLines ?? Infinity)
      : null;
}

/** What a page reads of the flex properties `settleClamp` writes over. */
function keepFlexRead(style: ComputedStyle): void {
  style.flexRead ??= {
    flexDirection: style.flexDirection,
    flexWrap: style.flexWrap,
    flexBalance: style.flexBalance,
    flexGrow: style.flexGrow,
    flexShrink: style.flexShrink,
  };
}

/** The displays of a block container, which `continue` applies to. */
const CLAMPS = new Set<ComputedStyle['display']>([
  'block',
  'inline-block',
  'list-item',
  'table-cell',
  'table-caption',
]);

/**
 * The blockification the box tree depends on: a floated or absolutely
 * positioned element is a block whatever `display` said, and a flex item's
 * `display: inline` is a block too. Applied after the cascade rather than
 * during it, because it depends on the *final* `float` and `position`.
 */
export function blockify(style: ComputedStyle, inFlexContainer: boolean): void {
  const out = style.display;
  if (out === 'none') return;
  const isOutOfFlow =
    style.float !== 'none' ||
    style.position === 'absolute' ||
    style.position === 'fixed';
  if (!isOutOfFlow && !inFlexContainer) return;
  if (
    (style.position === 'absolute' || style.position === 'fixed') &&
    (out === 'inline' ||
      out === 'inline-block' ||
      out === 'inline-table' ||
      out === 'inline-flex')
  ) {
    INLINE_BEFORE_ABSOLUTE.add(style);
  }
  // a list item stays one: an `inline flow-root list-item` is the block one,
  // and an `inline list-item` a `list-item`
  if (style.flowRoot && (out === 'inline-block' || out === 'inline')) {
    style.display = 'list-item';
    style.flowRoot = out === 'inline-block';
    return;
  }
  switch (out) {
    case 'inline':
    case 'inline-block':
    case 'table-cell':
    case 'table-row':
    case 'table-row-group':
    case 'table-header-group':
    case 'table-footer-group':
    case 'table-caption':
    case 'table-column':
    case 'table-column-group':
      style.display = 'block';
      // a ruby is a `block ruby`, and what is inside one a block (CSS Ruby
      // 1, 2.1)
      if (style.rubyKind !== 'ruby') style.rubyKind = null;
      return;
    case 'inline-flex':
      style.display = 'flex';
      return;
    case 'inline-table':
      style.display = 'table';
      return;
    default:
      return;
  }
}

/**
 * The inline boxes that inlinify what they hold, as a ruby does (CSS Ruby
 * 1, 2.1): an inline box in a ruby passes it on to its own children, so a
 * block in a `<b>` in a ruby is inline-level too (WPT's
 * ruby-inlinize-recursive-simple).
 */
export const INLINIFYING = new WeakSet<ComputedStyle>();

/** Whether a style inlinifies the in-flow boxes its children make: a ruby
 *  container or an internal ruby box, or an inline box in one
 *  (`INLINIFYING`). */
export function inlinifiesChildren(parent: ComputedStyle): boolean {
  return parent.rubyKind !== null || INLINIFYING.has(parent);
}

/**
 * Make an in-flow box inline-level, as what a ruby holds is (CSS Display 3,
 * 2.7, "inlinify"): its outer display inline, and a flow inner display
 * `flow-root`, so a block is an inline-block, and a `block ruby`, a table
 * and a flex box their inline kinds. An inline box goes on inlinifying what it holds. An
 * out-of-flow box is left as `blockify` made it.
 */
export function inlinify(style: ComputedStyle): void {
  if (
    style.float !== 'none' ||
    style.position === 'absolute' ||
    style.position === 'fixed'
  ) {
    return;
  }
  switch (style.display) {
    case 'block':
      // a `block ruby` in a ruby is a `ruby`, whose inner display is no flow
      // for it to be an inline-block of (WPT's block-ruby-002, -003). An
      // inline-block is a formatting context whatever the block was, and
      // neither is a list item for having been a `flow-root` one
      // (`isItemStyle`)
      style.display = style.rubyKind === null ? 'inline-block' : 'inline';
      style.flowRoot = false;
      return;
    case 'inline':
    // and one with no box of its own, whose children are the ruby's
    case 'contents':
      INLINIFYING.add(style);
      return;
    case 'table':
      style.display = 'inline-table';
      return;
    case 'flex':
      style.display = 'inline-flex';
      return;
    default:
      return;
  }
}

/**
 * Whether what an element holds are flex or grid items: a grid is a flex
 * box to the box tree (`display`), and a `display: contents` element in one
 * has no box to hold them. Its `display` does not say so, which is why the
 * style does (`itemsThrough`), and a `::before` is styled from no more than
 * its element's style.
 */
export function holdsItems(style: ComputedStyle): boolean {
  return (
    style.display === 'flex' ||
    style.display === 'inline-flex' ||
    style.itemsThrough
  );
}

/**
 * The `display` a `<button>` is laid out with, which is not always the one
 * it was given (HTML's rendering section, button layout, 15.5.3): a flex
 * box or a grid is that, and of the rest, "a value such that the outer
 * display type is 'inline'" behaves as `inline-block` and anything else as
 * `flow-root`. Blink computes them so — `inline-block` for `inline` and
 * `inline-table`, `block` for `table` and `list-item` — and makes the one
 * block flow of each; the formatting context is the layout's to give every
 * button that is a block (`establishesBFC`).
 *
 * Left an inline box, a button around a block was broken in two around it,
 * as any inline box is: as wide as the line, its `height` applied to
 * nothing, and its border and padding drawn above and below the line it
 * opened. A table's part is an `inline-block` too, as in Blink and WebKit:
 * a layout-internal `display` on a replaced element is handled as `inline`
 * (CSS Display 3, 2.4), and a button's box is a widget's. Left a cell, two
 * buttons were the cells of one row of a table nobody wrote, each as tall
 * as the taller. After `blockify`, since a float, an absolute box and a
 * flex item are blocks first.
 */
export function settleButton(style: ComputedStyle): void {
  const written = style.display;
  style.displayAsWritten = null;
  // a ruby, or a part of one, is a box of its own as any other is
  if (style.rubyKind) {
    style.displayAsWritten =
      style.rubyKind === 'ruby' && written === 'block'
        ? 'block ruby'
        : style.rubyKind;
    style.rubyKind = null;
    if (written === 'inline') style.display = 'inline-block';
    return;
  }
  switch (style.display) {
    case 'inline':
    case 'inline-table':
    case 'table-cell':
    case 'table-row':
    case 'table-row-group':
    case 'table-header-group':
    case 'table-footer-group':
    case 'table-caption':
    case 'table-column':
    case 'table-column-group':
      style.displayAsWritten = written;
      style.display = 'inline-block';
      return;
    case 'list-item':
    case 'table':
      style.displayAsWritten = written;
      style.display = 'block';
      return;
    default:
      return;
  }
}

/**
 * The `display` a `<fieldset>` is laid out with (HTML's rendering section,
 * the fieldset and legend elements): its box is a block container whatever
 * it says. One whose outer display type is inline behaves as
 * `inline-block`, and anything else as `flow-root`, a part of a table
 * among them; a flex box or a grid is that. The formatting context is the
 * layout's to give every fieldset (`establishesBFC`).
 *
 * Left an inline box, a fieldset's `width` and `height` applied to nothing
 * and it drew nothing; left a table's cell, it was wrapped in a table and
 * a row nobody wrote.
 */
export function settleFieldset(style: ComputedStyle): void {
  const written = style.display;
  style.displayAsWritten = null;
  // nor is it a line-clamp container: what it holds is in a box of its own,
  // which no engine clamps (WPT's line-clamp-form-fieldset-001)
  style.lineClamp = null;
  // a ruby box too: no fix-up pairs what a fieldset holds
  if (style.rubyKind) {
    const block = style.display === 'block';
    style.displayAsWritten =
      style.rubyKind === 'ruby'
        ? block
          ? 'block ruby'
          : 'ruby'
        : style.rubyKind;
    style.rubyKind = null;
    style.display = block ? 'block' : 'inline-block';
    return;
  }
  // the legacy flexible box is no flex box to a fieldset: only `flex` and
  // `grid` reach its anonymous content box, and a `-webkit-box` is laid
  // out as a block, as Blink lays it out (WPT's compat/webkit-box-fieldset)
  if (style.webkitBox) {
    style.displayAsWritten =
      style.webkitBox === 'inline' ? '-webkit-inline-box' : '-webkit-box';
    style.display = style.webkitBox === 'inline' ? 'inline-block' : 'block';
    style.webkitBox = null;
    return;
  }
  switch (style.display) {
    case 'inline':
    case 'inline-table':
      style.displayAsWritten = written;
      style.display = 'inline-block';
      return;
    case 'list-item':
    case 'table':
    case 'table-cell':
    case 'table-row':
    case 'table-row-group':
    case 'table-header-group':
    case 'table-footer-group':
    case 'table-caption':
    case 'table-column':
    case 'table-column-group':
      style.displayAsWritten = written;
      style.display = 'block';
      return;
    default:
      return;
  }
}

/**
 * The `display` a fieldset's rendered legend is laid out with (HTML
 * 15.3.13): it is blockified, a ruby's part and a table's column, which are
 * no box of their own, a block container. A page reads what was written.
 */
export function settleLegend(style: ComputedStyle): void {
  const written = style.display;
  if (style.rubyKind) {
    style.displayAsWritten =
      style.rubyKind === 'ruby' && style.display === 'block'
        ? 'block ruby'
        : style.rubyKind;
    style.rubyKind = null;
  } else if (
    written === 'inline' ||
    written === 'table-column' ||
    written === 'table-column-group'
  ) {
    style.displayAsWritten = written;
  } else return;
  style.display = 'block';
}

/** The generic font families, which a list ending in one falls back
 *  through already, in the text engine (CSS Fonts 4, 4.2). */
const GENERIC_FAMILY = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'math',
  'emoji',
  'fangsong',
  '-apple-system',
  'blinkmacsystemfont',
]);

/** Structural equality for a computed value: a number, a string, or the
 *  plain objects, arrays and maps a length, a shadow list or a grid's
 *  areas are. */
export function sameValue(x: unknown, y: unknown): boolean {
  if (x === y) return true;
  if (typeof x === 'number' && typeof y === 'number') {
    return Number.isNaN(x) && Number.isNaN(y);
  }
  if (!x || !y || typeof x !== 'object' || typeof y !== 'object') return false;
  if (x instanceof CustomProps && y instanceof CustomProps) {
    return sameCustom(x, y);
  }
  // a tree a name was written in (`noteTree`) is itself or another: each
  // node of it leads back to it
  if (x instanceof Document || y instanceof Document) return false;
  // a map has no keys of its own to compare, and any two came out the same
  if (x instanceof Map || y instanceof Map) {
    if (!(x instanceof Map && y instanceof Map) || x.size !== y.size) {
      return false;
    }
    for (const [key, value] of x) {
      if (!y.has(key) || !sameValue(value, y.get(key))) return false;
    }
    return true;
  }
  if (Array.isArray(x) !== Array.isArray(y)) return false;
  const a = x as Record<string, unknown>;
  const b = y as Record<string, unknown>;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) if (!sameValue(a[key], b[key])) return false;
  // what a `content` keeps beside its items, its alternative text, which
  // `open-quote` and `open-quote / "x"` differ by alone (`CONTENT_ALT`)
  if (Array.isArray(x)) {
    const p = CONTENT_ALT.get(x as ContentItem[]);
    const q = CONTENT_ALT.get(y as ContentItem[]);
    if (p !== q && (!p || !q || !sameValue(p, q))) return false;
  }
  return true;
}

/**
 * Two custom property sets the same, link for link, remembered by the pair:
 * a set is made once and not changed after (`customProperties`), and the
 * sets of a page share their chains, which a compare of every restyled
 * element's style walked again and again — 150 ms of a load of Next.js's
 * blog, whose elements each carry Tailwind's thirty-five (`_changedOutOfFlow`).
 */
const SAME_CUSTOM = new WeakMap<CustomProps, WeakMap<CustomProps, boolean>>();

function sameCustom(a: CustomProps, b: CustomProps): boolean {
  if (a === b) return true;
  let row = SAME_CUSTOM.get(a);
  const known = row?.get(b);
  if (known !== undefined) return known;
  let same = a.own.size === b.own.size && a.depth === b.depth;
  if (same) {
    for (const [name, value] of a.own) {
      if (b.own.get(name) !== value || !b.own.has(name)) {
        same = false;
        break;
      }
    }
  }
  // and the values an `attr()` or an animation made are the same ones
  // (`CustomProps.taint`)
  if (same && (a.taint || b.taint)) {
    same = (a.taint?.size ?? 0) === (b.taint?.size ?? 0);
    if (same) {
      for (const [name, by] of a.taint ?? [])
        same &&= b.taint?.get(name) === by;
    }
  }
  if (same && a.parent !== b.parent) {
    same = !!a.parent && !!b.parent && sameCustom(a.parent, b.parent);
  }
  if (!row) SAME_CUSTOM.set(a, (row = new WeakMap()));
  row.set(b, same);
  return same;
}

/**
 * Whether two computed styles are the same, field for field: what tells an
 * element a change styled again to the same style from one it changed,
 * whose children's are then computed from another (`KeptStyles.follow`).
 * The custom properties go by identity, as the cascade shares one set where
 * they are the same (`Cascade._customFor`): a set's chain is long to walk.
 */
export function sameStyle(a: ComputedStyle, b: ComputedStyle): boolean {
  if (a === b) return true;
  if (a.custom !== b.custom) return false;
  const x = a as unknown as Record<string, unknown>;
  const y = b as unknown as Record<string, unknown>;
  for (const key in y) {
    if (key !== 'custom' && !sameValue(x[key], y[key])) return false;
  }
  // and what it holds is made inline-level or not by where it is, which no
  // field says (`inlinify`)
  return (
    sameComputedOverflow(a, b) &&
    sameVisited(a, b) &&
    INLINIFYING.has(a) === INLINIFYING.has(b) &&
    (!ownColors.any || OWN_COLOR.has(a) === OWN_COLOR.has(b))
  );
}

/** Whether two styles are drawn alike under a visited link, which is in no
 *  field: their visited styles, where either has one (`css/visited.ts`). */
export function sameVisited(a: ComputedStyle, b: ComputedStyle): boolean {
  if (!visitedSeen.any) return true;
  const va = VISITED_STYLE.get(a);
  const vb = VISITED_STYLE.get(b);
  if (va === vb) return true;
  return !!va && !!vb && sameStyle(va, vb);
}

/** `scroll-snap-type`: `none`, or an axis and maybe a strictness;
 *  undefined for no value of it. */
function parseSnapType(value: string): ScrollSnapType | null | undefined {
  const parts = splitValue(value.trim().toLowerCase());
  if (parts.length === 1 && parts[0] === 'none') return null;
  if (!parts.length || parts.length > 2) return undefined;
  const axis = parts[0];
  if (
    axis !== 'x' &&
    axis !== 'y' &&
    axis !== 'block' &&
    axis !== 'inline' &&
    axis !== 'both' &&
    axis !== 'pair'
  ) {
    return undefined;
  }
  const strict = parts[1] ?? 'proximity';
  if (strict !== 'mandatory' && strict !== 'proximity') return undefined;
  return { axis, mandatory: strict === 'mandatory' };
}

/** `scroll-snap-align`: one alignment for both axes, or the block axis's
 *  then the inline axis's. */
function parseSnapAlign(value: string): readonly [SnapAlign, SnapAlign] | null {
  const parts = splitValue(value.trim().toLowerCase());
  const ok = (v: string): v is SnapAlign =>
    v === 'none' || v === 'start' || v === 'end' || v === 'center';
  if (!parts.length || parts.length > 2 || !parts.every(ok)) return null;
  const block = parts[0] as SnapAlign;
  const inline = (parts[1] ?? parts[0]) as SnapAlign;
  return block === 'none' && inline === 'none'
    ? NO_SNAP_ALIGN
    : Object.freeze([block, inline] as [SnapAlign, SnapAlign]);
}

/** A `scroll-padding` or `scroll-margin` shorthand or physical longhand's
 *  values set on its sides. A logical one is the physical one it stands for
 *  by here (`LOGICAL`). */
function setScrollSides<T extends Len>(
  style: ComputedStyle,
  prefix: 'scrollPadding' | 'scrollMargin',
  side: string,
  parts: T[],
): void {
  const set = (name: string, v: T): void => {
    (style as unknown as Record<string, unknown>)[prefix + name] = v;
  };
  switch (side) {
    case '': {
      const [t, r, b, l] = fourSides(parts);
      set('Top', t as T);
      set('Right', r as T);
      set('Bottom', b as T);
      set('Left', l as T);
      return;
    }
    case '-top':
      set('Top', parts[0]);
      return;
    case '-bottom':
      set('Bottom', parts[0]);
      return;
    case '-left':
      set('Left', parts[0]);
      return;
    case '-right':
      set('Right', parts[0]);
      return;
  }
}

/** An animation's timeline (Scroll-driven Animations 1, 4.1): `auto`,
 *  `none`, a named one, or an anonymous `scroll()` or `view()`. */
export type TimelineRef =
  | { kind: 'auto' | 'none' }
  | { kind: 'name'; name: string }
  | { kind: 'scroll'; scroller: 'nearest' | 'root' | 'self'; axis: Axis }
  | { kind: 'view'; axis: Axis; inset: readonly [Len, Len] }
  // what a page's script set as a CSS animation's `timeline`, which no
  // style says: a `ScrollTimeline` of a source and a `ViewTimeline` of a
  // subject (`AnimationTimeline.timelineAnimation`)
  | { kind: 'source'; source: object; axis: Axis }
  | { kind: 'subject'; subject: object; axis: Axis };
type Axis = 'block' | 'inline' | 'x' | 'y';

const AUTO_TIMELINES: readonly TimelineRef[] = [{ kind: 'auto' }];
const AUTO_INSETS: readonly (readonly [Len, Len])[] = [['auto', 'auto']];
const AXES = /^(?:block|inline|x|y)$/i;
const TRY_ORDERS =
  /^(?:normal|most-width|most-height|most-block-size|most-inline-size)$/;
const DASHED = /^--(?:[\w\u0080-\uffff-]|\\.)+$/;

/** A list of `animation-timeline` values, or null for none. */
export function timelinesOf(
  value: string,
  ctx: UnitContext,
): TimelineRef[] | null {
  const out: TimelineRef[] = [];
  for (const part of splitCommas(value)) {
    const v = part.trim();
    const lower = v.toLowerCase();
    if (lower === 'auto' || lower === 'none') {
      out.push({ kind: lower });
      continue;
    }
    if (DASHED.test(v)) {
      out.push({ kind: 'name', name: v });
      continue;
    }
    const m = /^(scroll|view)\(([^]*)\)$/i.exec(v);
    if (!m) return null;
    const args = m[2].trim() ? splitValue(m[2].trim()) : [];
    if (m[1].toLowerCase() === 'scroll') {
      let scroller: 'nearest' | 'root' | 'self' | null = null;
      let axis: Axis | null = null;
      for (const arg of args) {
        const a = arg.toLowerCase();
        if (/^(?:nearest|root|self)$/.test(a) && !scroller) {
          scroller = a as 'nearest' | 'root' | 'self';
        } else if (AXES.test(a) && !axis) axis = a as Axis;
        else return null;
      }
      out.push({
        kind: 'scroll',
        scroller: scroller ?? 'nearest',
        axis: axis ?? 'block',
      });
      continue;
    }
    // an axis, and one or two insets, either first
    let axis: Axis | null = null;
    let rest = args;
    if (rest.length && AXES.test(rest[0])) {
      axis = rest[0].toLowerCase() as Axis;
      rest = rest.slice(1);
    } else if (rest.length && AXES.test(rest[rest.length - 1])) {
      axis = rest[rest.length - 1].toLowerCase() as Axis;
      rest = rest.slice(0, -1);
    }
    const inset: readonly [Len, Len] | null = rest.length
      ? insetOf(rest, ctx)
      : ['auto', 'auto'];
    if (!inset) return null;
    out.push({ kind: 'view', axis: axis ?? 'block', inset });
  }
  return out.length ? out : null;
}

/** One or two insets, each a length, a percentage or `auto`: the end
 *  the start where it is not given. Null for no inset. */
function insetOf(
  words: readonly string[],
  ctx: UnitContext,
): [Len, Len] | null {
  if (!words.length || words.length > 2) return null;
  const one = (w: string): Len | null => {
    if (/^auto$/i.test(w)) return 'auto';
    const len = parseLength(w, ctx);
    return len === null || len === 'auto' ? null : len;
  };
  const start = one(words[0]);
  const end = words.length > 1 ? one(words[1]) : start;
  return start === null || end === null ? null : [start, end];
}

/** A list of dashed names, `none` among them where `none` is allowed:
 *  as written, `none` lowercased. Null where one is neither. */
function dashedList(value: string, none: boolean): string | null {
  const out: string[] = [];
  for (const part of splitCommas(value)) {
    const v = part.trim();
    if (none && /^none$/i.test(v)) out.push('none');
    else if (DASHED.test(v)) out.push(v);
    else return null;
  }
  return out.length ? out.join(', ') : null;
}

/** A list of axes, lowercased; null where one is none. */
function axisList(value: string): string | null {
  const out: string[] = [];
  for (const part of splitCommas(value)) {
    const v = part.trim().toLowerCase();
    if (!AXES.test(v)) return null;
    out.push(v);
  }
  return out.length ? out.join(', ') : null;
}

/** A `touch-action` that parsed, its words in the order Chrome writes them:
 *  across, then down, then `pinch-zoom`. */
function touchActionText(value: string): string {
  const rank = (w: string): number =>
    /^pan-(?:x|left|right)$/.test(w)
      ? 0
      : /^pan-(?:y|up|down)$/.test(w)
        ? 1
        : 2;
  return value
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .sort((a, b) => rank(a) - rank(b))
    .join(' ');
}

/** `touch-action`'s value as the ways a finger may set off to scroll, `l`,
 *  `r`, `u` and `d`, or null where it is none of the property's: `auto |
 *  none | [pan-x | pan-left | pan-right] || [pan-y | pan-up | pan-down] ||
 *  pinch-zoom | manipulation`. */
function parseTouchAction(value: string): string | null {
  const words = value.trim().toLowerCase().split(/\s+/);
  if (words.length === 1) {
    if (words[0] === 'auto' || words[0] === 'manipulation') return 'lrud';
    if (words[0] === 'none' || words[0] === 'pinch-zoom') return '';
  }
  let x = '';
  let y = '';
  let zoom = false;
  for (const w of words) {
    if (/^pan-(?:x|left|right)$/.test(w) && !x) {
      x = w === 'pan-x' ? 'lr' : w[4];
    } else if (/^pan-(?:y|up|down)$/.test(w) && !y) {
      y = w === 'pan-y' ? 'ud' : w[4];
    } else if (w === 'pinch-zoom' && !zoom) zoom = true;
    else return null;
  }
  return x + y || null;
}

/** An alignment as `match-parent` takes it from a parent (CSS Text 3, 7.1):
 *  `start` and `end` as the side they are in the parent's direction. The
 *  root has no parent, and keeps them, to be read in its own direction, as
 *  the browsers have it (WPT text-align-match-parent-root-rtl). */
function sideInParent<T extends string>(
  value: T,
  parent: ComputedStyle,
  ctx: UnitContext,
): T | 'left' | 'right' {
  if (ctx.rootElement) return value;
  const rtl = parent.direction === 'rtl';
  if (value === 'start') return rtl ? 'right' : 'left';
  if (value === 'end') return rtl ? 'left' : 'right';
  return value;
}

/** The `overflow` an element computed to, by its style, where it went to
 *  the viewport and its style holds `visible` for the box's sake
 *  (`propagateOverflow`): what `getComputedStyle` answers, as the three
 *  engines answer the value the cascade gave (CSS Overflow 3, 3.3). */
const OVERFLOW_AS_COMPUTED = new WeakMap<
  ComputedStyle,
  [ComputedStyle['overflowX'], ComputedStyle['overflowY']]
>();

/** Keep what a style's `overflow` computed to before it went to the
 *  viewport. */
export function keepComputedOverflow(
  style: ComputedStyle,
  x: ComputedStyle['overflowX'],
  y: ComputedStyle['overflowY'],
): void {
  OVERFLOW_AS_COMPUTED.set(style, [x, y]);
}

/**
 * Whether two styles' `overflow` computed alike, what went to the viewport
 * included. A root's and a body's fields hold `visible` once their value
 * went to the viewport (`propagateOverflow`), and `clip` beside an axis
 * that scrolls holds `hidden` (`settleOverflow`), so their fields alone
 * take `html { overflow: scroll }` for `visible`: a sheet that came after a
 * head's scripts kept the `<html>`'s old style, and the viewport scrolled
 * and `scrollingElement` answered as though it had never come. What went
 * to the viewport is kept exactly where this is (`keepComputedOverflow`),
 * so this one comparison holds both. **Anything that asks whether a style
 * came out as it was asks this beside its fields**, as `sameStyle` and
 * `hoverChange` do.
 */
export function sameComputedOverflow(
  a: ComputedStyle,
  b: ComputedStyle,
): boolean {
  const [ax, ay] = computedOverflowOf(a);
  const [bx, by] = computedOverflowOf(b);
  return ax === bx && ay === by;
}

/** A style's `overflow` as it computed, before any of it went to the
 *  viewport. */
export function computedOverflowOf(
  style: ComputedStyle,
): [ComputedStyle['overflowX'], ComputedStyle['overflowY']] {
  const kept = OVERFLOW_AS_COMPUTED.get(style);
  if (kept) return kept;
  // `clip` beside an axis that scrolls is cut as `hidden` is, and computes
  // to `clip` still, as every engine reads it now (`settleOverflow`)
  const clipped = CLIPPED_AXIS.get(style);
  return [
    clipped === 'x' ? 'clip' : style.overflowX,
    clipped === 'y' ? 'clip' : style.overflowY,
  ];
}
