// An element's style as CSSOM's `getComputedStyle` resolves it (CSSOM 9),
// for the properties a page's script reads — where a box is, how big, what
// colour, whether it shows — and not the few hundred a `ComputedStyle`
// holds, most of which no script asks for and some of which are this
// engine's own bookkeeping.
//
// Three things about the values, each CSSOM's: a length is CSS pixels where
// the style holds device ones, so a script on a 2x display reads what it
// would at 1x; the box's own sizes — `width`, `height`, the margins and the
// padding — are the used values a layout came to, where the element has a
// box, and the computed ones where it has none; and a colour is `rgb()` or
// `rgba()`, as a browser serializes every one.
import { parseWhiteSpace, whiteSpaceText } from './css/white-space.js';
import { corsOfKey } from './url.js';
import {
  PAGE_BREAKS,
  pageBreakText,
  PASSIVE,
  passiveValue,
} from './css/passive-properties.js';
import { BROWSER_PROPERTIES } from './css/property-names.js';

/** The passive properties, in the order a computed style lists them. */
const PASSIVE_NAMES = Object.keys(PASSIVE);
/** The passive properties whose value is a colour, which read as one. */
const PASSIVE_COLORS = new Set(['accent-color', 'text-emphasis-color']);
import { paintOf } from './css/paint-image.js';
import { fadeOf } from './css/cross-fade.js';
import { mathPercentage } from './css/math.js';
import { insetEdges } from './css/basic-shape.js';
import { madeSizeText } from './css/calc-size.js';
import type { BasicShape, Radius } from './css/basic-shape.js';
import type { ObjectViewBox } from './css/object-view-box.js';
import { pathSegments, pathText } from './css/shape-outside.js';
import { isAutoInset } from './css/decoration-inset.js';
import { textBoxText } from './css/text-box.js';
import { pathDataOf } from './css/shape-function.js';
import type { Coord, ShapeFunction } from './css/shape-function.js';
import { positionAreaComputed } from './css/anchor.js';
import {
  easingText,
  secondsText,
  transitionItemText,
} from './css/animation.js';
import type { Animations } from './css/animation.js';
import { RANGE_END, RANGE_START } from './css/triggers.js';
import type { RangeEdge } from './css/triggers.js';
import {
  composeShorthand,
  serializeIdent,
  specifiedValue,
} from './css/specified.js';
import { lineText } from './css/grid-specified.js';
import {
  fixedTrack,
  runsRtl,
  CONTAIN_INLINE_SIZE,
  CONTAIN_LAYOUT,
  CONTAIN_PAINT,
  CONTAIN_SIZE,
  CONTAIN_STYLE,
  SCOPE_READS,
  computedOverflowOf,
  flexWrapText,
  fontVariantPartText,
  fontVariantText,
  physicalSide,
  positionCountsOf,
  shapeAsClip,
  listGradientOf,
  onBaseline,
  OUTLINE_INSET,
  THICKNESS_FROM_FONT,
  urlOf,
  variationSettingsText,
} from './css/style.js';
import type { ContentItem, CounterChange } from './css/content.js';
import { CONTENT_ALT, matchesParent } from './css/content.js';
import type { FilterFunction } from './css/filter.js';
import type {
  BackgroundRepeat,
  BorderShape,
  BorderShapePart,
  ClipPath,
  ShapeBox,
  ComputedStyle,
  ContentSize,
  GridAreas,
  GridLine,
  GridTemplate,
  GridTrack,
  SizeOf,
  SubgridNames,
  TimelineRef,
  WrittenPart,
  WrittenTrack,
} from './css/style.js';
import type { GridTracks } from './layout/boxes.js';
import { subgridNames } from './layout/grid-lines.js';
import { serializeLinear } from './css/calc-tree.js';
import type { Primitive, TransformFunction } from './css/transform.js';
import { matrix4Of, matrixOf } from './css/transform.js';
import type { Len } from './css/values.js';
import {
  currentColorIn,
  inkColor,
  isMathFunction,
  keptColorText,
  liveSource,
  parseColor,
  splitCommas,
  splitValue,
  stretchKeyword,
  STRETCHES,
} from './css/values.js';
import { colorFormText, rgbaOf } from './css/color.js';
import {
  modifiedUrlText,
  parseModifiedUrl,
  parseUrl,
  writtenFamilyText,
  resolutionOf,
} from './css/parse.js';
import { closingParen } from './css/vars.js';
import {
  GAP_RULE_SHORTHANDS,
  RULE_INSET_LONGHANDS,
  gapRuleComposed,
} from './css/gap-rule-specified.js';
import { CORNER_SIDE_NAMES, cornerSideComposed } from './css/corner-sides.js';
import { listText, mapList } from './css/gap-rule.js';
import { gradientText } from './css/image-text.js';
import { listStyleText } from './css/list-specified.js';
import {
  borderImageText,
  legacyAlpha,
  webkitRadiusText,
} from './css/borders-specified.js';

/** What a layout made of an element's principal box, in device pixels:
 *  its border box's size, and its margins, borders and padding. */
export interface UsedBox {
  width: number;
  height: number;
  margin: [number, number, number, number];
  border: [number, number, number, number];
  padding: [number, number, number, number];
  /** The insets, top first, where the box is positioned: device pixels,
   *  `auto`, or null for the computed value (`resolvedInsets`). */
  insets?: readonly (number | 'auto' | null)[] | null;
  /** Whether it is an inline box, whose margins and padding read as they
   *  compute, a percentage as a percentage: what Chrome answers, having
   *  resolved them only for a box with a rectangle of its own. */
  inline?: boolean;
  /** Whether it is replaced: an `<img>` or a `<video>` that is inline
   *  still has a size of its own, which reads as layout used it. */
  replaced?: boolean;
  /** Whether only its margins and padding are to be read, by what otherwise
   *  takes the computed value (`HtmlViewNode._edgesOf`). */
  edgesOnly?: boolean;
  /** The border widths a page reads where they are not those laid out: a
   *  control the palette draws, which reads the web's (`edgesAsRead`). */
  borderRead?: [number, number, number, number];
  /** A grid container's tracks as its layout left them, which its
   *  templates read as (CSS Grid 1, 7.2.6). */
  grid?: GridTracks;
  /** On each axis of a grid container that is a subgrid of its parent's,
   *  how many of the parent's tracks it spans; null on an axis it is no
   *  subgrid on. */
  subgrid?: { cols: number | 'none' | null; rows: number | 'none' | null };
}

const SIDES = ['top', 'right', 'bottom', 'left'] as const;

/** A number as CSSOM writes it: no more than three decimals, and none it
 *  does not need. */
/** An oblique's angle as `font-style` computes it: of nought, `normal`
 *  (CSS Fonts 4, 2.4), which an animation between it and an oblique
 *  passes through. */
function obliqueText(angle: number): string {
  return angle === 0 ? 'normal' : `oblique ${num(angle)}deg`;
}

function num(n: number): string {
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
}

/** A `<number>` as Chrome serializes one it keeps, C's `%.6g`: six
 *  significant digits, where an opacity an animation is part way through
 *  needs more than `num`'s three places, and an exponent of its own where
 *  the digits would not say where the point is: `1e+06`, `1e-05`. */
function float6(n: number): string {
  if (Number.isInteger(n) && Math.abs(n) < 1e6) return String(n + 0);
  const [digits, exponent] = n.toExponential(5).split('e');
  const power = Number(exponent);
  if (power >= -4 && power < 6) return String(Number(n.toPrecision(6)));
  const sign = power < 0 ? '-' : '+';
  const size = String(Math.abs(power)).padStart(2, '0');
  return `${digits.replace(/\.?0+$/, '')}e${sign}${size}`;
}

/** `aspect-ratio`'s computed value (CSS Sizing 4, 7.1): `auto`, a ratio
 *  of both its numbers, a lone one over 1, or both, `auto` first. */
function aspectRatioText(
  ratio: { auto: boolean; width: number; height: number } | null,
): string {
  if (!ratio) return 'auto';
  const text = `${float6(ratio.width)} / ${float6(ratio.height)}`;
  return ratio.auto ? `auto ${text}` : text;
}

/** CSS pixels from device ones. */
/** `letter-spacing` or `word-spacing` as its computed value keeps it (CSS
 *  Text 4, 7.2 and 7.3): a length, a percentage of the font's size, or
 *  both as a `calc()`. */
function spacingText(
  pct: number,
  fixed: number,
  used: number,
  fontSize: number,
  scale: number,
): string {
  // a length alone is the length it came to, which a transition runs on
  if (!pct) return px(used, scale);
  // and a percentage alone the share of the font its length is, where a
  // transition has moved the length from what the percentage comes to
  if (!fixed && fontSize > 0 && Math.abs(used - pct * fontSize) > 1e-6) {
    pct = used / fontSize;
  }
  const percent = `${num(pct * 100)}%`;
  if (!fixed) return percent;
  return `calc(${percent} ${fixed < 0 ? '-' : '+'} ${px(Math.abs(fixed), scale)})`;
}

export function px(device: number, scale: number): string {
  return `${digits6(device / scale)}px`;
}

/** A length as Chrome writes one: six significant digits, so a quarter of
 *  a sixteenth of a pixel is kept (`10.4375px`), and a fraction of float
 *  noise is not. Past a million it goes by `num`, where `%.6g` would write
 *  an exponent no page expects of a length. */
function digits6(n: number): string {
  if (!Number.isFinite(n) || Math.abs(n) >= 1e6) return num(n);
  if (Math.abs(n) < 1e-6) return '0';
  const r = Number(n.toPrecision(6));
  return Object.is(r, -0) || r === 0 ? '0' : String(r);
}

/** A computed length: pixels, a percentage, `calc()` of the two, a
 *  comparison with a percentage among its arguments, `auto`. */
function len(value: Len | 'none', scale: number): string {
  if (value === 'auto' || value === 'none') return value;
  if (typeof value === 'number') return px(value, scale);
  if (value.of) return comparedText(value.of, scale);
  const sum = sumText(value, scale);
  return value.px ? `calc(${sum})` : sum;
}

/** A percentage with pixels added, as the inside of a `calc()` writes it:
 *  `10% + 30px`. */
function sumText(value: { pct: number; px?: number }, scale: number): string {
  const pct = `${num(value.pct)}%`;
  if (!value.px) return pct;
  const sign = value.px < 0 ? '-' : '+';
  return `${pct} ${sign} ${px(Math.abs(value.px), scale)}`;
}

/** A `min()` or a `max()` that a percentage keeps for layout (`Pct.of`),
 *  as CSS Values 4 serializes a computed one, each argument a sum or a
 *  comparison of its own: `min(20px, 10%)`. */
function comparedText(
  of: NonNullable<Exclude<Len, number | 'auto'>['of']>,
  scale: number,
): string {
  const inner = of.clamp && of.args[1];
  if (inner && typeof inner === 'object' && inner.of?.args.length === 2) {
    const [value, most] = inner.of.args;
    // its three, each as an argument of any comparison is
    const three = comparedText(
      { max: true, args: [of.args[0], value, most] },
      scale,
    );
    return `clamp${three.slice('max'.length)}`;
  }
  const args = of.args.map((arg) =>
    typeof arg === 'number'
      ? px(arg, scale)
      : arg === 'auto'
        ? arg
        : arg.of
          ? comparedText(arg.of, scale)
          : sumText(arg, scale),
  );
  // a calculation a percentage made a number in, as it was written
  if (of.text !== undefined) return of.text;
  // a weighted sum an interpolation made, as Chromium serializes one
  if (of.weights) {
    return `calc(${args
      .map((arg, i) => `${+(of.weights![i] ?? 0).toFixed(6)} * ${arg}`)
      .join(' + ')})`;
  }
  return `${of.max ? 'max' : 'min'}(${args.join(', ')})`;
}

/** `text-decoration-inset` as it computes: `auto`, or its start and its
 *  end, one where they are the same. */
function decorationInsetText(
  inset: ComputedStyle['textDecorationInset'],
  scale: number,
): string {
  if (isAutoInset(inset)) return 'auto';
  const start = len(inset[0], scale);
  const end = len(inset[1], scale);
  return start === end ? start : `${start} ${end}`;
}

/** `translate` as it computes: across, then down where it is not 0px,
 *  then the depth where it is not 0. */
function translateText(t: ComputedStyle['translate'], scale: number): string {
  if (!t) return 'none';
  const [x, y, z] = t;
  if (z) return `${len(x, scale)} ${len(y, scale)} ${px(z, scale)}`;
  return y === 0 ? len(x, scale) : `${len(x, scale)} ${len(y, scale)}`;
}

/** `rotate` as it computes: an angle in the plane, or about an axis
 *  named where it is one of the page's. */
function rotateText(t: ComputedStyle['rotate']): string {
  if (!t) return 'none';
  if (t.kind === 'rotate') return `${num(t.angle)}deg`;
  const angle = `${num(t.angle)}deg`;
  // an axis along x or y is that axis, whatever its length, and one the
  // other way round is it with the angle turned back (CSS Transforms 2,
  // 4.1, as Chromium and WebKit serialize it)
  if (t.x && !t.y && !t.z) {
    return `x ${num(Math.sign(t.x) * t.angle)}deg`;
  }
  if (!t.x && t.y && !t.z) {
    return `y ${num(Math.sign(t.y) * t.angle)}deg`;
  }
  if (!t.x && !t.y && t.z === 1) return `z ${angle}`;
  return `${num(t.x)} ${num(t.y)} ${num(t.z)} ${angle}`;
}

/** `scale` as it computes: one factor where all are the same and none is
 *  in depth, two where none is, three otherwise. */
function scaleText(t: ComputedStyle['scale']): string {
  if (!t) return 'none';
  const [x, y, z] = t;
  if (z !== 1) return `${float6(x)} ${float6(y)} ${float6(z)}`;
  return x === y ? float6(x) : `${float6(x)} ${float6(y)}`;
}

/** An alignment as it computes: `flex-start` and `flex-end` are the older
 *  names of `flow-start` and `flow-end` (CSS Box Alignment 3, 4.1). */
function flowAligned(text: string): string {
  return text.replace(/\bflex-(start|end)$/, 'flow-$1');
}

/** A size as it computes: its `calc-size()`, or its keyword where it is
 *  one, which the length beside it stands in for. */
export function sizeText(
  value: Len | 'none' | 'content',
  keyword: ContentSize | null,
  sized: SizeOf | null,
  scale: number,
): string {
  if (sized?.stretch !== undefined) {
    return `stretch(${len(sized.stretch, scale)})`;
  }
  if (sized) return calcSizeText(sized, keyword, value, scale);
  if (typeof keyword === 'string') return keyword;
  if (keyword) return `fit-content(${len(keyword.fit, scale)})`;
  return value === 'content' ? value : len(value, scale);
}

/** A `calc-size()` as it was written, or the sum an interpolation made of
 *  two, from the keyword it runs on. */
function calcSizeText(
  sized: SizeOf,
  keyword: ContentSize | null,
  value: Len | 'none' | 'content',
  scale: number,
): string {
  if (sized.text) return sized.text;
  const made = madeSizeText(sized, scale);
  const of = typeof sized.plus === 'object' ? sized.plus : null;
  const px = of ? (of.px ?? 0) : (sized.plus as number);
  const pct = of ? of.pct : 0;
  const basis =
    typeof keyword === 'string'
      ? keyword
      : value === 'content'
        ? value
        : 'auto';
  if (made !== null) return `calc-size(${basis}, ${made})`;
  // the sum an interpolation made has both its terms, as Chrome writes
  // one, a size of none or all of the keyword's among them: `150px +
  // (0 * size)`, `0px + size` (WPT's interpolate-size-*-interpolation)
  const plus = serializeLinear(0, px / scale, pct);
  const times = sized.size === 1 ? 'size' : `(${num(sized.size)} * size)`;
  return `calc-size(${basis}, ${plus} + ${times})`;
}

/** `min-width` or `min-height` as a page reads it: `auto` resolves to zero
 *  but where it means something (CSS Sizing 3, 3.2), so what a page works
 *  out from the two is a number on every box it did before flexbox. */
function minSizeText(
  value: Len,
  keyword: ContentSize | null,
  sized: SizeOf | null,
  scale: number,
  keepsAuto: boolean,
): string {
  const text = sizeText(value, keyword, sized, scale);
  return text === 'auto' && !keepsAuto ? '0px' : text;
}

/** An inset pair, the end left out where it is the start; null where
 *  both are `auto`. */
function insetText(inset: readonly [Len, Len], scale: number): string | null {
  const [a, b] = inset.map((v) => len(v, scale));
  if (a === 'auto' && b === 'auto') return null;
  return a === b ? a : `${a} ${b}`;
}

/** `position-visibility` as it computes: `always`, or its keywords. */
function positionVisibilityText(bits: number): string {
  if (!bits) return 'always';
  return [
    bits & 4 ? 'anchor-valid' : '',
    bits & 1 ? 'anchor-visible' : '',
    bits & 2 ? 'no-overflow' : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/** `position-try-fallbacks` as it computes: each option a name before
 *  its tactics, or a `position-area` as one computes. */
function tryFallbacksText(
  options: ComputedStyle['positionTryFallbacks'],
): string {
  if (!options) return 'none';
  return options
    .map((o) =>
      o.area
        ? positionAreaComputed(o.area.text ?? o.text)
        : [o.name, ...o.tactics].filter(Boolean).join(' '),
    )
    .join(', ');
}

/** An `animation-timeline` value as it is serialized, its defaults left
 *  out: `scroll()` names its scroller before its axis. */
function timelineText(t: TimelineRef, scale: number): string {
  if (t.kind === 'auto' || t.kind === 'none') return t.kind;
  if (t.kind === 'name') return t.name;
  const parts: string[] = [];
  if (t.kind === 'scroll') {
    if (t.scroller !== 'nearest') parts.push(t.scroller);
    if (t.axis !== 'block') parts.push(t.axis);
    return `scroll(${parts.join(' ')})`;
  }
  const view = t as Extract<TimelineRef, { kind: 'view' }>;
  if (view.axis !== 'block') parts.push(view.axis);
  const inset = insetText(view.inset, scale);
  if (inset) parts.push(inset);
  return `view(${parts.join(' ')})`;
}

/** One end of an `animation-range`: `normal`, an offset, or a range's name
 *  with its offset where it is not the one the name alone means. */
function rangeEdgeText(edge: RangeEdge, end: boolean, scale: number): string {
  if (edge === (end ? RANGE_END : RANGE_START)) return 'normal';
  const offset = len(edge.offset, scale);
  if (edge.name === null) return offset;
  return offset === (end ? '100%' : '0%')
    ? edge.name
    : `${edge.name} ${offset}`;
}

/**
 * The trigger properties as they compute (CSS Animation Triggers 1), each
 * a list as Chromium writes it: `timeline-trigger` and its longhands, an
 * active range's `auto` end as `auto`, `trigger-scope` and
 * `animation-trigger`. A source is its canonical form as written.
 */
function triggerTexts(
  style: ComputedStyle,
  scale: number,
): Record<string, string> {
  const t = style.timelineTriggers;
  const edge = (e: RangeEdge | null, end: boolean) =>
    e === null ? 'auto' : rangeEdgeText(e, end, scale);
  const sources = t.sourceText.map(
    (text) => specifiedValue('timeline-trigger-source', text) ?? text,
  );
  const names = t.names.map((n) => n || 'none');
  // the shorthand, an item a name: its source where it is not `auto`, its
  // activation range where it is not all of the timeline, and its active
  // range after a `/` where it is not the activation range's
  const items = (names.length ? names : ['none']).map((name, i) => {
    const source = sources[i % sources.length];
    const words = name === 'none' ? [] : [name];
    if (source !== 'auto' || !words.length) words.push(source);
    const [a, b] = t.activation[i % t.activation.length];
    if (a !== RANGE_START || b !== RANGE_END) {
      words.push(animationRangeText(a, b, scale));
    }
    const [c, d] = t.active[i % t.active.length];
    if (c !== null || d !== null) {
      const start = edge(c, false);
      const end = edge(d, true);
      const named = c !== null && c.name !== null ? c.name : null;
      words.push('/', end === (named ?? 'auto') ? start : `${start} ${end}`);
    }
    return words.join(' ');
  });
  const scope = style.triggerScope;
  const triggers = style.animations.triggers;
  return {
    // with nothing set of it, a source of `auto` alone
    'timeline-trigger':
      !names.length && items[0] === 'auto' ? 'none' : items.join(', '),
    'timeline-trigger-name': names.length ? names.join(', ') : 'none',
    'timeline-trigger-source': sources.join(', '),
    'timeline-trigger-activation-range-start': t.activation
      .map(([a]) => edge(a, false))
      .join(', '),
    'timeline-trigger-activation-range-end': t.activation
      .map(([, b]) => edge(b, true))
      .join(', '),
    'timeline-trigger-active-range-start': t.active
      .map(([c]) => edge(c, false))
      .join(', '),
    'timeline-trigger-active-range-end': t.active
      .map(([, d]) => edge(d, true))
      .join(', '),
    'trigger-scope': typeof scope === 'string' ? scope : scope.join(', '),
    'animation-trigger': triggers
      .map((list) =>
        list === null
          ? 'none'
          : list.map((x) => [x.name, ...x.actions].join(' ')).join(' '),
      )
      .join(', '),
  };
}

/** `animation-range` from its ends, the end left out where leaving it out
 *  means it: `normal` after an offset, and the end of the start's range
 *  after a name. */
function animationRangeText(
  start: RangeEdge,
  end: RangeEdge,
  scale: number,
): string {
  const a = rangeEdgeText(start, false, scale);
  const b = rangeEdgeText(end, true, scale);
  if (start.name === null ? b === 'normal' : b === start.name) return a;
  return `${a} ${b}`;
}

/** Each `animation-*` longhand as it is resolved. An `auto` duration reads
 *  `0s` where the timeline is the clock's, and `auto` where it may not be. */
/** What a name that is a string serializes as a string for: what would
 *  otherwise read as `none` or a keyword every property takes. */
const NAME_KEYWORDS =
  /^(?:none|initial|inherit|unset|revert|revert-layer|revert-rule|default)$/i;

function animationProperties(
  out: Record<string, string>,
  style: ComputedStyle,
  scale: number,
): void {
  const a: Animations = style.animations;
  const timelines = style.animationTimeline;
  const onClock = timelines.length === 1 && timelines[0].kind === 'auto';
  const durations = a.durations.map((d) =>
    d === 'auto' ? (onClock ? '0s' : 'auto') : secondsText(d),
  );
  const easings = a.easings.map(easingText);
  const delays = a.delays.map(secondsText);
  const iterations = a.iterations.map((n) =>
    n === Infinity ? 'infinite' : num(n),
  );
  // each as an identifier, but where it would read as a keyword, which is
  // a string (CSS Animations 1, 3.2: a name written `"none"` is a name)
  const names = a.names.map((n) =>
    n === null
      ? 'none'
      : NAME_KEYWORDS.test(n)
        ? `"${n.replace(/["\\]/g, '\\$&')}"`
        : serializeIdent(n),
  );
  const starts = style.animationRangeStart;
  const ends = style.animationRangeEnd;
  out['animation-name'] = names.join(', ');
  out['animation-duration'] = durations.join(', ');
  out['animation-timing-function'] = easings.join(', ');
  out['animation-delay'] = delays.join(', ');
  out['animation-iteration-count'] = iterations.join(', ');
  out['animation-direction'] = a.directions.join(', ');
  out['animation-fill-mode'] = a.fillModes.join(', ');
  out['animation-play-state'] = a.playStates.join(', ');
  out['animation-range-start'] = starts
    .map((e) => rangeEdgeText(e, false, scale))
    .join(', ');
  out['animation-range-end'] = ends
    .map((e) => rangeEdgeText(e, true, scale))
    .join(', ');
}

/**
 * A computed `transform` as a list of functions CSS reads back, in CSS
 * pixels: what a typed value of it is, every translation, scale and turn
 * the general function of its kind, and with `written` what `commitStyles`
 * writes into a `style` attribute, each the function it was written as. A
 * matrix that is no function's is `matrix()`, or `matrix3d()` out of the
 * plane.
 */
export function cssomTransform(
  list: readonly TransformFunction[] | null,
  scale: number,
  written = false,
): string {
  if (!list?.length) return 'none';
  const n = (v: number) => num(v);
  return list
    .map((fn) => {
      if ('by' in fn) {
        const [x, y] = fn.by.map((v) => len(v, scale));
        const z = fn.z === undefined ? null : px(fn.z, scale);
        if (written && fn.along) {
          const by = fn.along === 'x' ? x : fn.along === 'y' ? y : z;
          return `translate${fn.along.toUpperCase()}(${by})`;
        }
        if (z !== null) return `translate3d(${x}, ${y}, ${z})`;
        // the second length left out at nothing, as a specified value's is
        return written && fn.by[1] === 0
          ? `translate(${x})`
          : `translate(${x}, ${y})`;
      }
      if (fn.fn) return primitiveText(fn.fn, scale, written);
      if ('matrix' in fn) {
        const [a, b, c, d, e, f] = fn.matrix;
        return `matrix(${[a, b, c, d, e / scale, f / scale].map(n).join(', ')})`;
      }
      // a 4×4's translation is a length, and the row a perspective
      // divides by a length's reciprocal (`parseTransform`)
      const m = fn.solid.map((v, i) =>
        i === 12 || i === 13 || i === 14
          ? v / scale
          : i === 3 || i === 7 || i === 11
            ? v * scale
            : v,
      );
      return `matrix3d(${m.map(n).join(', ')})`;
    })
    .join(' ');
}

/** A `transform` list as the matrix it comes to for a box, in CSS pixels:
 *  `matrix()`, or `matrix3d()` where it is no matrix of the plane. */
function transformMatrixText(
  list: TransformFunction[],
  box: { width: number; height: number },
  scale: number,
): string {
  const only = {
    transform: list,
    translate: null,
    rotate: null,
    scale: null,
    perspective: null,
    motion: null,
  };
  const solid = matrix4Of(only, box.width, box.height);
  const planar =
    !solid ||
    ([2, 3, 6, 7, 8, 9, 11, 14].every((i) => Math.abs(solid[i]) < 1e-12) &&
      solid[10] === 1 &&
      solid[15] === 1);
  if (solid && !planar) {
    const m = solid.map((v, i) =>
      i === 12 || i === 13 || i === 14
        ? v / scale
        : i === 3 || i === 7 || i === 11
          ? v * scale
          : v,
    );
    return `matrix3d(${m.map(float6).join(', ')})`;
  }
  const [a, b, c, d, e, f] = matrixOf(only, box.width, box.height);
  return `matrix(${[a, b, c, d, e / scale, f / scale].map(float6).join(', ')})`;
}

/** The size of a transform's reference box (`transformFrame` in layout):
 *  the content box for `content-box` and `fill-box`, the border box for the
 *  rest. */
function referenceBoxOf(
  box: UsedBox,
  which: string | undefined,
): { width: number; height: number } {
  if (which !== 'content-box' && which !== 'fill-box') return box;
  const [bt, br, bb, bl] = box.border;
  const [pt, pr, pb, pl] = box.padding;
  return {
    width: Math.max(0, box.width - bl - br - pl - pr),
    height: Math.max(0, box.height - bt - bb - pt - pb),
  };
}

function primitiveText(fn: Primitive, scale: number, written: boolean): string {
  switch (fn.kind) {
    case 'scale':
      if (written && fn.along) {
        const by = fn.along === 'x' ? fn.x : fn.along === 'y' ? fn.y : fn.z!;
        return `scale${fn.along.toUpperCase()}(${num(by)})`;
      }
      if (fn.z !== undefined) {
        return `scale3d(${num(fn.x)}, ${num(fn.y)}, ${num(fn.z)})`;
      }
      return written && fn.x === fn.y
        ? `scale(${num(fn.x)})`
        : `scale(${num(fn.x)}, ${num(fn.y)})`;
    case 'rotate':
    case 'rotate3d':
      if (written && fn.along) {
        return `rotate${fn.along.toUpperCase()}(${num(fn.angle)}deg)`;
      }
      if (fn.kind === 'rotate3d') {
        return `rotate3d(${num(fn.x)}, ${num(fn.y)}, ${num(fn.z)}, ${num(fn.angle)}deg)`;
      }
      return fn.solid
        ? `rotate3d(0, 0, 1, ${num(fn.angle)}deg)`
        : `rotate(${num(fn.angle)}deg)`;
    case 'skew':
      if (fn.along) {
        const by = fn.along === 'x' ? fn.x : fn.y;
        return `skew${fn.along.toUpperCase()}(${num(by)}deg)`;
      }
      return `skew(${num(fn.x)}deg, ${num(fn.y)}deg)`;
    case 'perspective':
      return fn.depth === null
        ? 'perspective(none)'
        : `perspective(${px(fn.depth, scale)})`;
  }
}

/**
 * A colour as CSSOM serializes it (CSS Color 4, 15): in the space its
 * computed value keeps (`colorFormText`) — `color(srgb …)` for a mix in
 * sRGB or a relative `rgb()`, `oklch()` and `lab()` as themselves — and a
 * legacy sRGB colour as `rgb()` opaque and `rgba()` not. `source` is what
 * the field keeps beside its sRGB value (`keptColorText`), and `color` and
 * `colorSource` the element's colour, which `currentColor` is.
 */
export function cssomColor(
  value: string | null,
  source: string | null,
  color: string,
  colorSource: string | null,
): string {
  if (value === null) return 'rgba(0, 0, 0, 0)';
  if (value === 'currentColor') {
    value = color;
    source = colorSource;
  }
  // a mix or a relative colour of `currentColor` is kept as written until
  // it is used, and is worked out with the element's colour as its own
  // computed value keeps it
  let text = liveSource(value, source);
  if (text === null && value.endsWith(')')) {
    text = currentColorIn(value, liveSource(color, colorSource) ?? color);
  }
  const kept = text === null ? null : colorFormText(text);
  if (kept !== null) return kept;
  // `currentColor` itself, or in a mix or a contrast, is the element's
  const read = rgbaOf(inkColor(value, color));
  if (!read) return value;
  const [r, g, b] = read.slice(0, 3).map((c) => Math.round(c * 255));
  const a = read[3];
  if (a >= 1) return `rgb(${r}, ${g}, ${b})`;
  // a byte's alpha is the hundredth that names it, `#00800080` at `0.5`, and
  // any other is what it is: half way from 0.5 to 0.75 is 0.625, which is
  // between two bytes
  const byte = a * 255;
  const alpha =
    Math.abs(byte - Math.round(byte)) < 1e-6 ? legacyAlpha(a) : num(a);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * `background-image` as it computes, from the layers as they were written
 * (`ComputedStyle.backgroundImageText`), as Chrome serializes it: a URL
 * as a `url()` of a string, and so the string an `image()` or an
 * `image-set()` names one by, and a `src()` as the `url()` it names; a gradient's colours as computed colours,
 * its direction left out where it is the one it would have, `to bottom`;
 * an `image-set()` option's resolution in `dppx`, `1dppx` where it gives
 * none. What none of that reads is as written.
 */
export function backgroundImageText(
  text: string | null,
  /** What a gradient's `currentcolor` stop computes to, as Chrome and
   *  Firefox read one in `border-image-source`; kept as the keyword where
   *  none is given. */
  current: string | null = null,
  /** What `currentcolor` in a `cross-fade()` is, a mix of it among them. */
  ink: string | null = null,
): string {
  if (text === null) return 'none';
  return splitCommas(text)
    .map((layer) => imageText(layer.trim(), current, ink))
    .join(', ');
}

/**
 * `cursor` as it computes: each image as `background-image` writes one, a
 * `url()` with nothing in it a string of nothing, with its hot spot after
 * it, and then the keyword (CSS UI 4, 5.1).
 */
/** A `url()` with nothing in it, which `parseUrl` reads as none. */
const EMPTY_URL = /^url\(\s*(?:""|'')?\s*\)$/i;

function cursorText(cursor: string | null): string {
  if (cursor === null) return 'auto';
  return splitCommas(cursor)
    .map((item) => {
      const text = item.trim();
      const open = text.indexOf('(');
      const close = open > 0 ? closingParen(text, open + 1) : -1;
      if (close < 0) return text;
      const image = text.slice(0, close + 1);
      const spot = text.slice(close + 1).trim();
      const url = !/^url\(/i.test(image)
        ? null
        : EMPTY_URL.test(image)
          ? ''
          : parseUrl(image);
      const written =
        url !== null && url !== undefined ? urlText(url) : imageText(image);
      return spot ? `${written} ${spot}` : written;
    })
    .join(', ');
}

/** A percentage, or a calculation that comes to one; null for none. */
function percentageOf(word: string): number | null {
  const plain = word.includes('(')
    ? mathPercentage(word)?.replace(/^calc\((.*)\)$/, '$1')
    : word;
  const read = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)%$/i.exec(plain ?? '');
  return read ? Number(read[1]) : null;
}

function imageText(
  text: string,
  current: string | null = null,
  ink: string | null = null,
): string {
  const lower = text.toLowerCase();
  if (lower === 'none') return 'none';
  if (lower.startsWith('url(')) {
    // and its request URL modifiers, in the grammar's order
    const modified = parseModifiedUrl(text);
    if (modified)
      return modifiedUrlText(modified.url ?? '', modified.modifiers);
    const url = parseUrl(text);
    if (url) return urlText(url);
    // a `url()` with nothing in it is a string of nothing
    return EMPTY_URL.test(text) ? urlText('') : text;
  }
  const open = text.indexOf('(');
  if (open <= 0 || closingParen(text, open + 1) !== text.length - 1) {
    return text;
  }
  const name = lower.slice(0, open);
  const inner = text.slice(open + 1, -1).trim();
  if (name === 'src') {
    const quoted = QUOTED_FIRST.exec(inner);
    if (!quoted) return text;
    const url = parseUrl(quoted[1]) ?? '';
    const rest = quoted[2].trim();
    // a `src()` computes to the `url()` it names (CSS Values 5, 4.5.1),
    // its request URL modifiers with it
    if (!rest) return urlText(url);
    const modified = parseModifiedUrl(`url(${quoted[1]} ${rest})`);
    if (modified) return modifiedUrlText(url, modified.modifiers);
    return `src(${urlText(url)} ${rest})`;
  }
  const args = splitCommas(inner).map((arg) => arg.trim());
  if (name === 'image') {
    return `image(${args
      .map((arg, k) => {
        const quoted = k === 0 ? QUOTED_FIRST.exec(arg) : null;
        if (quoted && !quoted[2].trim()) {
          return urlText(parseUrl(quoted[1]) ?? '');
        }
        return imageWords(arg);
      })
      .join(', ')})`;
  }
  // `-webkit-image-set()` is an alias of `image-set()`, and serializes
  // as it (CSS Images 4, 2.4)
  if (name === 'image-set' || name === '-webkit-image-set') {
    return `image-set(${args.map(imageSetOptionText).join(', ')})`;
  }
  // each image as it computes, and then its percentage
  if (name === 'cross-fade') {
    const parts = args.map((arg) => {
      const words = splitValue(arg);
      const share = words.find((w) => percentageOf(w) !== null);
      const image = words.filter((w) => w !== share).join(' ');
      const written =
        parseColor(image) === null
          ? imageText(image, current, ink)
          : (colorText(
              ink ? image.replace(/\bcurrentcolor\b/gi, ink) : image,
            ) ?? image);
      if (share === undefined) return written;
      const n = Math.min(100, Math.max(0, percentageOf(share)!));
      return `${written} ${num(n)}%`;
    });
    return `cross-fade(${parts.join(', ')})`;
  }
  if (GRADIENT.test(name)) {
    const canonical = gradientText(name, args, {
      colour:
        current === null
          ? colorText
          : (word) =>
              /^currentcolor$/i.test(word) ? current : colorText(word),
      computed: true,
    });
    if (canonical !== null) return canonical;
    // the line a linear gradient runs along by default is left out
    if (
      name.endsWith('linear-gradient') &&
      args.length > 2 &&
      DOWNWARD.test(args[0])
    ) {
      args.shift();
    }
    return `${name}(${args.map(imageWords).join(', ')})`;
  }
  return text;
}

/** A gradient's function names, which are serialized a word at a time. */
const GRADIENT =
  /^(?:-(?:webkit|moz|o)-)?(?:repeating-)?(?:linear|radial|conic)-gradient$/;

/** A linear gradient's direction that is its default one. */
const DOWNWARD = /^(?:to\s+bottom|180deg|0\.5turn|200grad)$/i;

/** A string at a value's start, and what follows it. */
const QUOTED_FIRST = /^("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')([\s\S]*)$/;

/** An `image-set()` option's resolution: a number and its unit. */
const RESOLUTION_WORD =
  /^\+?(\d+(?:\.\d+)?(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)(x|dppx|dpi|dpcm)$/i;

/** Dots per CSS pixel in each unit (CSS Values 4, 7.4). */
const DPPX: Record<string, number> = {
  x: 1,
  dppx: 1,
  dpi: 1 / 96,
  dpcm: 2.54 / 96,
};

/** One of an `image-set()`'s options: its image, its resolution in
 *  `dppx`, and its `type()`. */
function imageSetOptionText(option: string): string {
  const quoted = QUOTED_FIRST.exec(option);
  const [first, ...rest] = quoted
    ? [quoted[1], ...splitValue(quoted[2])]
    : splitValue(option);
  if (!first) return option;
  const image = quoted ? urlText(parseUrl(first) ?? '') : imageText(first);
  let resolution = '1dppx';
  const types: string[] = [];
  for (const word of rest) {
    const m = RESOLUTION_WORD.exec(word);
    // a calculation is what it comes to
    const calculated =
      m || !isMathFunction(word) ? null : resolutionOf(word, false);
    if (m) {
      resolution = `${num(Number(m[1]) * DPPX[m[2].toLowerCase()])}dppx`;
    } else if (calculated !== null) {
      resolution = `${num(calculated)}dppx`;
    } else types.push(typeText(word));
  }
  return [image, resolution, ...types].join(' ');
}

/** An `image-set()` option's `type()`, its string in double quotes, as
 *  every string serializes. */
function typeText(word: string): string {
  const m = /^type\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')\s*\)$/i.exec(
    word,
  );
  if (!m) return word;
  const text = m[1] ?? m[2].replace(/\\'/g, "'").replace(/"/g, '\\"');
  return `type("${text}")`;
}

/** A part of an image function, a word at a time: a colour computed, a
 *  keyword and a unit in lowercase, and anything else as written. */
function imageWords(text: string): string {
  return splitValue(text)
    .map((word) => {
      const color = colorText(word);
      if (color !== null) return color;
      if (/^[a-z-]+$/i.test(word)) return word.toLowerCase();
      return word.replace(
        /^([+-]?(?:\d*\.)?\d+(?:e[+-]?\d+)?)([a-z]+)$/i,
        (_, n: string, unit: string) => n + unit.toLowerCase(),
      );
    })
    .join(' ');
}

/** A colour as a computed value serializes it, `currentcolor` as itself;
 *  null for a word that is no colour. */
export function computedColorText(word: string): string | null {
  return colorText(word);
}

function colorText(word: string): string | null {
  const parsed = parseColor(word);
  if (parsed === null) return null;
  if (parsed === 'currentColor') return 'currentcolor';
  return cssomColor(parsed, keptColorText(word, parsed), parsed, null);
}

/** `text-emphasis-style` as it computes (CSS Text Decoration 3, 3.1): a
 *  fill said alone takes the shape of the writing mode, a circle across and
 *  a sesame down, and `filled` is left out where there is a shape. */
function emphasisStyleText(value: string, style: ComputedStyle): string {
  if (value !== 'filled' && value !== 'open') return value;
  const shape = style.writingMode === 'horizontal-tb' ? 'circle' : 'sesame';
  return value === 'open' ? `open ${shape}` : shape;
}

/** A URL as CSSOM serializes one: a `url()` of a string. */
function urlText(url: string): string {
  const paint = paintOf(url);
  if (paint) return `paint(${[paint.name, ...paint.args].join(', ')})`;
  const fade = fadeOf(url);
  if (fade) return imageText(fade.text);
  const escaped = url
    .replace(/[\\"]/g, '\\$&')
    .replace(/[\n\r\f]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `);
  return `url("${escaped}")`;
}

/** The lists read so far, by what was written: a document has few, and an
 *  element of a page read in a loop is rarely in a list of its own.
 *  Tailwind's stack of seven was a third of a whole style's read. */
const FAMILY_TEXTS = new Map<string, string>();

/**
 * `font-family` as it computes: the list as the sheets wrote it
 * (`ComputedStyle.fontFamilyText`), as Chrome serializes it, and neither
 * `fontFamily`, where a document's faces go by names of ours and a family
 * not loaded yet is left out, nor what a list goes on to. Where no sheet
 * named one it is the host's, which stands where a browser answers its
 * standard font, and is no less a list.
 */
function fontFamilyText(style: ComputedStyle): string {
  const written = style.fontFamilyText || style.fontFamily;
  let text = FAMILY_TEXTS.get(written);
  if (text === undefined) {
    text = splitCommas(written).map(writtenFamilyText).join(', ');
    // a page can write as many as it likes
    if (FAMILY_TEXTS.size >= 256) FAMILY_TEXTS.clear();
    FAMILY_TEXTS.set(written, text);
  }
  return text;
}

/** A canvas's `font` as its context reads it back, whose style is in CSS
 *  pixels (`Cascade.canvasFont`). */
export function canvasFontText(style: ComputedStyle): string {
  return fontText(style, px(style.fontSize, 1), fontFamilyText(style), 1);
}

/**
 * `font` as the longhands it is set from come to, in the order Chrome, Firefox
 * and WebKit all write them: '' where one has a value the shorthand has no way
 * to say (CSSOM 6.7.2), as all three read, which is a width that is no
 * keyword, capitals other than `small-caps`, and anything but the initial
 * value of what it only sets back. `size` and `family` are what those
 * properties answer, so a list never reads as the names a document's faces go
 * by here.
 */
function fontText(
  style: ComputedStyle,
  size: string,
  family: string,
  scale: number,
): string {
  const width = stretchKeyword(style.fontStretch);
  if (
    width === null ||
    style.fontUnsaid ||
    style.fontVariantNumeric ||
    style.fontVariantLigatures ||
    style.fontVariantPosition ||
    style.fontKerning ||
    style.fontFeatureSettings ||
    (style.fontVariantCaps && style.fontVariantCaps !== 'smcp=1')
  ) {
    return '';
  }
  let text =
    style.fontStyle === 'normal'
      ? ''
      : style.fontStyle === 'oblique' && style.fontStyleAngle !== null
        ? obliqueText(style.fontStyleAngle) + ' '
        : `${style.fontStyle} `;
  if (style.fontVariantCaps) text += 'small-caps ';
  if (style.fontWeight !== 400) text += `${float6(style.fontWeight)} `;
  if (width !== 'normal') text += `${width} `;
  text += size;
  if (style.lineHeight !== 'normal') {
    const height = style.lineHeightIsLength
      ? style.lineHeight
      : style.lineHeight * style.fontSize;
    text += ` / ${px(height, scale)}`;
  }
  return `${text} ${family}`;
}

/** A `list-style-type`, whose string a style holds with its opening quote
 *  alone, to tell it from a counter style's name. */
function listStyleTypeText(type: string): string {
  return type.startsWith('"')
    ? `"${type.slice(1).replace(/[\\"]/g, '\\$&')}"`
    : counterStyleText(type);
}

/** A counter style's name as it computes: a `symbols()` as its type and
 *  strings, written as CSS writes them, its default `symbolic` left out
 *  (CSS Counter Styles 3, 6.1), where its name keeps them as JSON
 *  (`symbolsFunction`). */
function counterStyleText(name: string): string {
  const m = /^symbols\((\w+) (\[.*\])\)$/.exec(name);
  if (!m) return name;
  let strings: string[];
  try {
    strings = JSON.parse(m[2]) as string[];
  } catch {
    return name;
  }
  const type = m[1] === 'symbolic' ? '' : `${m[1]} `;
  return `symbols(${type}${strings.map(stringText).join(' ')})`;
}

/** `white-space` of its three longhands, `white-space-trim` of them. */
function whiteSpaceRead(style: ComputedStyle): string {
  const trims = style.passive['white-space-trim'];
  const text =
    style.breakSpaces && style.whiteSpace === 'pre-wrap'
      ? 'break-spaces'
      : style.whiteSpace;
  if (trims === undefined || trims === 'none') return text;
  const parts = parseWhiteSpace(text)!;
  return whiteSpaceText({ ...parts, trims: trims.split(' ') });
}

/** `display` as the author wrote it, where the box tree reads it as
 *  another: a grid and a `flow-root` are kept apart from what they lay
 *  out as. */
function display(style: ComputedStyle): string {
  // a fieldset laid out as a block container whatever it was given
  if (style.displayAsWritten) {
    return style.flowRoot && style.displayAsWritten === 'list-item'
      ? 'flow-root list-item'
      : style.displayAsWritten;
  }
  if (style.math) return style.display === 'block' ? 'block math' : 'math';
  if (style.grid) {
    const kind = style.gridLanes ? 'grid-lanes' : 'grid';
    return style.display === 'inline-flex' ? `inline-${kind}` : kind;
  }
  if (style.flowRoot) {
    if (style.display === 'inline') return 'inline list-item';
    if (style.display === 'inline-block') return 'inline flow-root list-item';
    return style.display === 'list-item' ? 'flow-root list-item' : 'flow-root';
  }
  if (style.webkitBox === 'block') return '-webkit-box';
  if (style.webkitBox === 'inline') {
    // a line clamp makes it an inline block, and being floated or positioned
    // the block kind of whichever it is
    if (style.display === 'inline-flex') return '-webkit-inline-box';
    return style.display === 'flex' ? '-webkit-box' : style.display;
  }
  if (style.rubyKind === 'ruby') {
    return style.display === 'block' ? 'block ruby' : 'ruby';
  }
  if (style.rubyKind) return style.rubyKind;
  return style.display;
}

/** The four sides' properties a shorthand of them stands for, in CSS's
 *  top-right-bottom-left order. */
const FOUR_SIDES: Record<string, readonly string[]> = {
  margin: SIDES.map((s) => `margin-${s}`),
  padding: SIDES.map((s) => `padding-${s}`),
  'border-width': SIDES.map((s) => `border-${s}-width`),
  'border-style': SIDES.map((s) => `border-${s}-style`),
  'border-color': SIDES.map((s) => `border-${s}-color`),
  inset: SIDES,
};

const CORNERS = [
  'border-top-left-radius',
  'border-top-right-radius',
  'border-bottom-right-radius',
  'border-bottom-left-radius',
];

/** Four sides' values as CSSOM writes their shorthand: as few as say all
 *  four, the last left off where it is the second, and so on. */
function shortest(parts: readonly string[]): string {
  const [t, r, b, l] = parts;
  if (r === l && t === b && t === r) return t;
  if (r === l && t === b) return `${t} ${r}`;
  if (r === l) return `${t} ${r} ${b}`;
  return parts.join(' ');
}

/** A start and an end as a shorthand of the two writes them. */
/** A computed `contain-intrinsic-width` or `-height` (CSS Sizing 4, 5.3):
 *  `none` or a length, after `auto` where it said so. */
function intrinsicSizeText(
  auto: boolean,
  size: number | null,
  scale: number,
): string {
  const value = size === null ? 'none' : px(size, scale);
  return auto ? `auto ${value}` : value;
}

function pair(start: string, end: string): string {
  return start === end ? start : `${start} ${end}`;
}

/**
 * A computed `clip-path` (CSS Masking 1, 5.1): `none`, a box, a shape with
 * its box where that is not the border box, or the `url()` it names. A
 * shape's positions are its lengths and percentages from the box's corner,
 * as CSS Shapes 2 computes them.
 */
/** What a `polygon()` says ahead of its vertices: a fill rule that is not
 *  the initial one, and how far its corners are rounded. */
function polygonLead({ fillRule, round }: ClipPath, scale: number): string {
  const lead = [
    ...(fillRule === 'evenodd' ? ['evenodd'] : []),
    ...(round ? [`round ${len(round, scale)}`] : []),
  ];
  return lead.length ? `${lead.join(' ')}, ` : '';
}

export function clipPathText(path: ClipPath | null, scale: number): string {
  if (!path) return 'none';
  if (path.shape === 'url' && path.url) {
    const { doc, id } = path.url;
    return id ? `url("${doc ?? ''}#${id}")` : `url("${doc}")`;
  }
  const L = (v: Len) => len(v, scale);
  let shape: string | null = null;
  if (path.shape === 'basic' && path.basic) {
    shape = basicShapeText(path.basic, scale, path.atGiven !== false);
  } else if (path.shape === 'polygon' && path.points) {
    const points: string[] = [];
    for (let i = 0; i + 1 < path.points.length; i += 2) {
      points.push(`${L(path.points[i])} ${L(path.points[i + 1])}`);
    }
    shape = `polygon(${polygonLead(path, scale)}${points.join(', ')})`;
  } else if (
    path.shape === 'inset' ||
    path.shape === 'rect' ||
    path.shape === 'xywh'
  ) {
    // `rect()` and `xywh()` are the `inset()` they come to, with their
    // corners, as Chromium computes them (CSS Shapes 1, 3.1)
    shape = shapeOutsideText({ ...path, box: 'margin-box' }, scale);
  } else if (path.shape) {
    shape = `${path.shape}(${path.lengths.map(L).join(' ')})`;
  }
  const box = path.named ?? path.box;
  if (!shape) return box;
  return box === 'border-box' ? shape : `${shape} ${box}`;
}

/** A computed `border-shape` (CSS Borders 4, 7): `none`, or each shape with
 *  its box where that is not the one it is in by default. */
export function borderShapeText(
  value: BorderShape | null,
  scale: number,
): string {
  if (!value) return 'none';
  const text = (part: BorderShapePart, box: ShapeBox): string => {
    const shape = clipPathText(shapeAsClip(part), scale);
    return part.box === box ? shape : `${shape} ${part.box}`;
  };
  const { outer, inner } = value;
  return inner
    ? `${text(outer, 'border-box')} ${text(inner, 'padding-box')}`
    : text(outer, 'half-border-box');
}

/**
 * A computed `shape-outside` (CSS Shapes 1, 6.1): `none`, an image as
 * written, a box, or a shape and its box where that is not the margin box.
 * Radii left at `closest-side` are left out, a circle's centre is said only
 * where the value said it, and `rect()` and `xywh()` are the `inset()` they
 * come to, as Chromium writes them.
 */
export function shapeOutsideText(
  shape: ClipPath | string | null,
  scale: number,
): string {
  if (shape === null) return 'none';
  // an image, as `background-image` reads one (WPT's
  // shape-outside-gradient-computed)
  if (typeof shape === 'string') return backgroundImageText(shape);
  const L = (v: Len) => len(v, scale);
  // a radius is no less than nought, which an interpolation past its end
  // can come to, and corners all square are left out
  const nonNegative = (v: Len): Len =>
    typeof v === 'number'
      ? Math.max(0, v)
      : typeof v === 'object' && !v.px && v.pct < 0
        ? { pct: 0 }
        : v;
  const square = (v: Len): boolean =>
    v === 0 || (typeof v === 'object' && !v.px && v.pct === 0);
  const corners = (): string => {
    if (!shape.radii) return '';
    const across = shape.radii.map(nonNegative);
    const down = (shape.radiiY ?? shape.radii).map(nonNegative);
    if ([...across, ...down].every(square)) return '';
    const a = shortest(across.map(L));
    const d = shape.radiiY ? shortest(down.map(L)) : a;
    return ` round ${a === d ? a : `${a} / ${d}`}`;
  };
  let text: string | null = null;
  if (
    shape.shape === 'inset' ||
    shape.shape === 'rect' ||
    shape.shape === 'xywh'
  ) {
    const sides = insetEdges(shape.shape, shape.lengths).map(L);
    text = `inset(${shortest(sides)}${corners()})`;
  } else if (shape.shape === 'polygon' && shape.points) {
    const points: string[] = [];
    for (let i = 0; i + 1 < shape.points.length; i += 2) {
      points.push(`${L(shape.points[i])} ${L(shape.points[i + 1])}`);
    }
    text = `polygon(${polygonLead(shape, scale)}${points.join(', ')})`;
  } else if (shape.shape === 'basic' && shape.basic) {
    const basic = shape.basic;
    const at = (c: readonly [Len, Len]): string[] =>
      shape.atGiven ? ['at', `${L(c[0])} ${L(c[1])}`] : [];
    const radius = (r: Radius): string =>
      typeof r === 'string' ? r : L(typeof r === 'number' ? Math.max(0, r) : r);
    if (basic.kind === 'circle') {
      const r = basic.r === 'closest-side' ? [] : [radius(basic.r)];
      text = `circle(${[...r, ...at(basic.at)].join(' ')})`;
    } else if (basic.kind === 'ellipse') {
      const r =
        basic.rx === 'closest-side' && basic.ry === 'closest-side'
          ? []
          : [radius(basic.rx), radius(basic.ry)];
      text = `ellipse(${[...r, ...at(basic.at)].join(' ')})`;
    } else if (basic.kind === 'path') {
      const segs = pathSegments(basic.d);
      const rule = basic.rule === 'evenodd' ? 'evenodd, ' : '';
      text = segs ? `path(${rule}"${pathText(segs, true)}")` : null;
    } else if (basic.kind === 'shape') {
      text = basic.path
        ? pathShapeText(basic.shape, scale, true)
        : shapeText(basic.shape, scale);
    }
  }
  if (!text) return shape.box;
  return shape.box === 'margin-box' ? text : `${text} ${shape.box}`;
}

/** `object-view-box`'s computed value: its function as written, a length
 *  a length and a percentage a percentage, `inset()` as short as its
 *  sides allow. */
function objectViewBoxText(view: ObjectViewBox | null, scale: number): string {
  if (!view) return 'none';
  const sides = view.lengths.map((v) => len(v, scale));
  return view.shape === 'inset'
    ? `inset(${shortest(sides)})`
    : `${view.shape}(${sides.join(' ')})`;
}

/** A basic shape's computed value: `shape()` command by command, the rest
 *  by their lengths and positions. */
function basicShapeText(
  basic: BasicShape,
  scale: number,
  /** Whether the value said where a circle or an ellipse is. */
  said = true,
): string | null {
  const L = (v: Len) => len(v, scale);
  const at = (c: Coord) => `${L(c[0])} ${L(c[1])}`;
  if (!said && (basic.kind === 'circle' || basic.kind === 'ellipse')) {
    const radius = (r: Radius) => (typeof r === 'string' ? r : L(r));
    if (basic.kind === 'circle') {
      return basic.r === 'closest-side'
        ? 'circle()'
        : `circle(${radius(basic.r)})`;
    }
    return basic.rx === 'closest-side' && basic.ry === 'closest-side'
      ? 'ellipse()'
      : `ellipse(${radius(basic.rx)} ${radius(basic.ry)})`;
  }
  const radius = (r: Radius) => (typeof r === 'string' ? r : L(r));
  switch (basic.kind) {
    case 'shape':
      return basic.path
        ? pathShapeText(basic.shape, scale, false)
        : shapeText(basic.shape, scale);
    case 'path':
      // its commands as they are written, in Chromium's spacing
      return `path(${basic.rule === 'evenodd' ? 'evenodd, ' : ''}"${pathText(pathSegments(basic.d) ?? [], false)}")`;
    case 'circle':
      return `circle(${radius(basic.r)} at ${at(basic.at)})`;
    case 'ellipse':
      // radii that are the sides it reaches by default are left out
      return basic.rx === 'closest-side' && basic.ry === 'closest-side'
        ? `ellipse(at ${at(basic.at)})`
        : `ellipse(${radius(basic.rx)} ${radius(basic.ry)} at ${at(basic.at)})`;
    default:
      return null;
  }
}

/** The `path()` a shape between two of them is, its commands absolute as
 *  `shape-outside` reads one, or as they were written. */
function pathShapeText(
  shape: ShapeFunction,
  scale: number,
  absolute: boolean,
): string | null {
  const segs = pathSegments(pathDataOf(shape, scale));
  const rule = shape.rule === 'evenodd' ? 'evenodd, ' : '';
  return segs && `path(${rule}"${pathText(segs, absolute)}")`;
}

/** `shape()`'s computed value (CSS Shapes 2, 4.2): its commands with their
 *  lengths and percentages, a control point's anchor where it is not the
 *  command's own, and an arc's defaults left out. */
function shapeText(fn: ShapeFunction, scale: number): string {
  const L = (v: Len) => len(v, scale);
  const pair = (c: Coord) => `${L(c[0])} ${L(c[1])}`;
  const parts = [
    `${fn.rule === 'evenodd' ? 'evenodd ' : ''}from ${pair(fn.from)}`,
  ];
  for (const c of fn.commands) {
    if (c.op === 'close') {
      parts.push('close');
      continue;
    }
    const how = c.by ? 'by' : 'to';
    switch (c.op) {
      case 'move':
      case 'line':
        parts.push(`${c.op} ${how} ${pair(c.to)}`);
        break;
      case 'hline':
      case 'vline':
        parts.push(`${c.op} ${how} ${L(c.to)}`);
        break;
      case 'curve':
      case 'smooth': {
        const own = c.by ? 'start' : 'origin';
        const controls = c.with.map(
          (p) => `${pair(p.at)}${p.from === own ? '' : ` from ${p.from}`}`,
        );
        parts.push(
          `${c.op} ${how} ${pair(c.to)}${controls.length ? ` with ${controls.join(' / ')}` : ''}`,
        );
        break;
      }
      case 'arc':
        parts.push(
          `arc ${how} ${pair(c.to)} of ${c.radii.map(L).join(' ')}` +
            (c.cw ? ' cw' : '') +
            (c.large ? ' large' : '') +
            (c.rotate ? ` rotate ${num(c.rotate)}deg` : ''),
        );
        break;
    }
  }
  return `shape(${parts.join(', ')})`;
}

/**
 * A property's computed value as a declaration reads it back, for
 * `inherit()` (CSS Values 5, 7.6): what `cssomStyle` answers, with no box
 * and so its computed sizes, and its shorthands, as CSSOM serializes them.
 * Undefined for a property none of that serializes.
 */
export function computedText(
  style: ComputedStyle,
  name: string,
  scale: number,
): string | undefined {
  // a style's lengths are zoomed, and a declaration reads them unzoomed
  scale *= style.effectiveZoom;
  const prop = name.toLowerCase();
  // a computed value, which a `min-width: auto` is whatever box it is on
  return cssomAt(style, scale, null, true)[prop];
}

/** The sides a flow-relative property names (`logicalProperties`). */
const LOGICAL_SIDES = [
  'block-start',
  'block-end',
  'inline-start',
  'inline-end',
];

/** The two axes a flow-relative shorthand names. */
const FLOWS = ['block', 'inline'];

/** `scroll-snap-type`: its strictness left out where it is the initial
 *  one. */
function scrollSnapTypeText(type: ComputedStyle['scrollSnapType']): string {
  if (!type) return 'none';
  return type.mandatory ? `${type.axis} mandatory` : type.axis;
}

/** `container-type`, of what the style keeps of it apart. */
function containerTypeText(style: ComputedStyle): string {
  const kinds: string[] = [];
  if (style.containerType !== 'normal') kinds.push(style.containerType);
  if (style.scrollStateContainer) kinds.push('scroll-state');
  if (style.anchoredContainer) kinds.push('anchored');
  return kinds.length ? kinds.join(' ') : 'normal';
}

/** Each `transition-*` longhand as it is resolved. */
function transitionProperties(
  out: Record<string, string>,
  style: ComputedStyle,
): void {
  out['transition-property'] =
    style.transitions.properties.join(', ') || 'none';
  out['transition-duration'] = style.transitions.durations
    .map(secondsText)
    .join(', ');
  out['transition-timing-function'] = style.transitions.easings
    .map(easingText)
    .join(', ');
  out['transition-delay'] = style.transitions.delays
    .map(secondsText)
    .join(', ');
  out['transition-behavior'] = style.transitions.behaviors.join(', ');
}

/** What is read of the rules in a box's gaps and of its scrolling. */
function ruleAndScrollProperties(
  out: Record<string, string>,
  style: ComputedStyle,
  scale: number,
): void {
  const color = style.color;
  for (const [name, rule] of [
    ['column-rule', style.columnRule],
    ['row-rule', style.rowRule],
  ] as const) {
    const ink = (c: string): string =>
      cssomColor(c, rule.colorTexts?.[c] ?? null, color, style.colorSource);
    const width = (w: number): string => px(w, scale);
    // each a list of the gaps' where it says more than one
    out[`${name}-width`] = rule.widths
      ? listText(mapList(rule.widths, width))
      : width(rule.width);
    out[`${name}-style`] = rule.styles ? listText(rule.styles) : rule.style;
    out[`${name}-color`] = rule.colors
      ? listText(mapList(rule.colors, ink))
      : ink(rule.color);
  }
  out['rule-overlap'] = style.ruleOverlap;
  out['scrollbar-width'] = style.scrollbarWidth;
  out['scroll-snap-type'] = scrollSnapTypeText(style.scrollSnapType);
  out['scroll-snap-align'] = pair(...style.scrollSnapAlign);
  out['scroll-snap-stop'] = style.scrollSnapStop;
  out['scroll-initial-target'] = style.scrollInitialTarget;
  out['scroll-margin-top'] = px(style.scrollMarginTop, scale);
  out['scroll-margin-right'] = px(style.scrollMarginRight, scale);
  out['scroll-margin-bottom'] = px(style.scrollMarginBottom, scale);
  out['scroll-margin-left'] = px(style.scrollMarginLeft, scale);
  out['scroll-padding-top'] = len(style.scrollPaddingTop, scale);
  out['scroll-padding-right'] = len(style.scrollPaddingRight, scale);
  out['scroll-padding-bottom'] = len(style.scrollPaddingBottom, scale);
  out['scroll-padding-left'] = len(style.scrollPaddingLeft, scale);
  const offset = style.outlineRead ? style.outlineRead[1] : style.outlineOffset;
  out['outline-offset'] =
    offset === OUTLINE_INSET ? 'inset' : px(offset, scale);
  // its box first, left out where it is the padding box, and its length,
  // left out where it is nothing beside another box (CSS Overflow 4, 3.2),
  // as Chromium writes it
  {
    const margin = px(style.overflowClipMargin, scale);
    const box = style.overflowClipBox;
    out['overflow-clip-margin'] =
      box === 'padding-box'
        ? margin
        : style.overflowClipMargin === 0
          ? box
          : `${box} ${margin}`;
  }
}

/** What `cssomAt` reads from a box rather than from a style, or a shorthand
 *  composes from what it does, by name and in camel case, as a page reads
 *  it. */
const FROM_A_BOX: ReadonlySet<string> = new Set(
  [
    'width',
    'height',
    'grid-template-columns',
    'grid-template-rows',
    'grid-template',
    'grid-lanes',
    'inline-size',
    'block-size',
    'transform',
    'transform-origin',
    'perspective-origin',
    ...SIDES,
    'margin',
    'padding',
    'inset',
    'border',
    'border-width',
    ...LOGICAL_SIDES.map((side) => `inset-${side}`),
    ...[...SIDES, ...LOGICAL_SIDES].flatMap((side) => [
      `margin-${side}`,
      `padding-${side}`,
      `border-${side}`,
      `border-${side}-width`,
    ]),
    ...FLOWS.flatMap((flow) => [
      `margin-${flow}`,
      `padding-${flow}`,
      `inset-${flow}`,
      `border-${flow}`,
      `border-${flow}-width`,
    ]),
  ].flatMap((name) => [
    name,
    name.replace(/-(.)/g, (_, letter: string) => letter.toUpperCase()),
  ]),
);

/** Whether a page reading `property` of a computed style reads what a
 *  layout made of the box. Anything new `cssomAt` reads from a box joins
 *  `FROM_A_BOX`, or a script reads it as the text still to be set again
 *  left it (`HtmlViewNode.computedStyle`). */
export function comesFromBox(property: string): boolean {
  return FROM_A_BOX.has(property);
}

/**
 * An element's style as `getComputedStyle` answers it, by property name:
 * `box` where a layout gave the element one, for the used values of its
 * size and its edges. `scale` is device pixels to the CSS pixel. Its
 * lengths are as an unzoomed element's (CSS Viewport 1, 5): the style's
 * and the box's are divided by its effective zoom, as Chrome answers.
 * `keepsAuto` has a `min-width: auto` read as itself: on a flex or a grid
 * item, which a `::before` is with no `box` handed in, and for what takes
 * the computed value, as `getKeyframes()` and `commitStyles()` do.
 * `unrendered` says there is no box to be had, which a `box` of null does
 * not: what takes the computed value hands in none either, and a `transform`
 * goes on reading its list there.
 */
export function cssomStyle(
  style: ComputedStyle,
  scale: number,
  box: UsedBox | null,
  keepsAuto = false,
  unrendered = false,
  reference: Size | null = null,
): Record<string, string> {
  const at = scale * style.effectiveZoom;
  return cssomAt(
    style,
    at,
    box,
    keepsAuto,
    unrendered,
    reference && { width: reference.width * at, height: reference.height * at },
  );
}

/**
 * Computed values where `getComputedStyle` answers others, over what
 * `cssomStyle` came to for an element with no box handed in: what Typed OM
 * reads (`computedStyleMap()`, CSS Typed OM 1, 4.1). A number's line height
 * stays the number, a border's width is what it says whatever its style, and
 * a duration of `auto` is `auto` on the document's clock too.
 */
export function computedOver(
  out: Record<string, string>,
  style: ComputedStyle,
  scale: number,
): Record<string, string> {
  if (style.lineHeight !== 'normal' && !style.lineHeightIsLength) {
    out['line-height'] = num(style.lineHeight);
  }
  const at = scale * style.effectiveZoom;
  out['border-top-width'] = px(style.borderTopWidth, at);
  out['border-right-width'] = px(style.borderRightWidth, at);
  out['border-bottom-width'] = px(style.borderBottomWidth, at);
  out['border-left-width'] = px(style.borderLeftWidth, at);
  // some are read through what the record inherits, and composes
  const set = (name: string, value: string): void => {
    Object.defineProperty(out, name, {
      value,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  };
  // a colour that is `currentcolor` computes to the keyword (CSS Color 4,
  // 14.4), and a `caret-color` of `auto` to that, where `getComputedStyle`
  // answers the colour each is used as
  const colors: [string, string | null][] = [
    ['background-color', style.backgroundColor],
    ['border-top-color', style.borderTopColor],
    ['border-right-color', style.borderRightColor],
    ['border-bottom-color', style.borderBottomColor],
    ['border-left-color', style.borderLeftColor],
    ['outline-color', style.outlineColor],
    ['column-rule-color', style.columnRule.color],
    ['text-decoration-color', style.textDecorationColor ?? 'currentColor'],
    ['caret-color', style.caretTextColor === null ? style.caretColor : ''],
    ['accent-color', passiveValue(style.passiveInherited, 'accent-color')],
    [
      'text-emphasis-color',
      passiveValue(style.passiveInherited, 'text-emphasis-color'),
    ],
  ];
  for (const [name, color] of colors) {
    if (color && /^currentcolor$/i.test(color)) set(name, 'currentcolor');
  }
  if (style.caretColor === null && style.caretTextColor === null) {
    set('caret-color', 'auto');
  }
  set(
    'column-height',
    style.columnHeight === null ? 'auto' : px(style.columnHeight, at),
  );
  // as far as it was worked out, which a page's text rounds
  const turn = style.passive['offset-rotate'];
  if (turn) set('offset-rotate', turn);
  const stretch = Object.keys(STRETCHES).find(
    (name) => STRETCHES[name] === style.fontStretch,
  );
  if (stretch) set('font-stretch', stretch);
  logicalProperties(out, style);
  out['animation-duration'] = style.animations.durations
    .map((d) => (d === 'auto' ? 'auto' : secondsText(d)))
    .join(', ');
  return out;
}

/** A reference box's size: a drawing's element's, in CSS pixels to
 *  `cssomStyle` and device ones past it. */
interface Size {
  width: number;
  height: number;
}

function cssomAt(
  style: ComputedStyle,
  scale: number,
  given: UsedBox | null,
  keepsAuto: boolean,
  unrendered = false,
  reference: Size | null = null,
): Record<string, string> {
  const box = given?.edgesOnly ? null : given;
  const color = style.color;
  const flex = style.flexRead ?? style;
  const overflowXY = computedOverflowOf(style);
  // Under 128 keys, past which V8 makes a literal a dictionary, and as near
  // them as it goes: an object is held to as many keys added by a name
  // worked out, as `SIDES` and `logicalProperties` do, as its literal has.
  // A page's `getComputedStyle` comes through here, tens of thousands of
  // times a load on Apple's pages, and a dictionary is three times as long
  // to make and to send. What does not fit is added after it, by name.
  const out: Record<string, string> = {
    display: display(style),
    position: style.position,
    // `none` on a box positioned out of the flow (CSS 2.1 9.7), with a box
    // or without one
    float:
      style.position === 'absolute' || style.position === 'fixed'
        ? 'none'
        : style.floatLogical || style.float,
    clear: style.clearLogical || style.clear,
    visibility: style.visibility,
    opacity: float6(style.opacity),
    zoom: num(style.zoom),
    'z-index': String(style.zIndex),
    'clip-path': clipPathText(style.clipPath, scale),
    'box-sizing': style.boxSizing,
    // as it computed, where it went to the viewport (`propagateOverflow`)
    'overflow-x': overflowXY[0],
    'overflow-y': overflowXY[1],
    overflow:
      overflowXY[0] === overflowXY[1]
        ? overflowXY[0]
        : `${overflowXY[0]} ${overflowXY[1]}`,
    cursor: cursorText(style.cursor),
    'pointer-events':
      style.passiveInherited['pointer-events'] ?? style.pointerEvents,
    // `auto` whatever its parent's makes it do
    'user-select': style.userSelect.startsWith('auto')
      ? 'auto'
      : style.userSelect,
    isolation: style.isolation,
    'mix-blend-mode': style.mixBlendMode,
    'will-change': style.willChangeNames,
    'animation-timeline': style.animationTimeline
      .map((t) => timelineText(t, scale))
      .join(', '),
    'timeline-scope': style.timelineScope,
    'scroll-timeline-name': style.scrollTimelineName,
    'scroll-timeline-axis': style.scrollTimelineAxis,
    'view-timeline-name': style.viewTimelineName,
    'view-timeline-axis': style.viewTimelineAxis,
    'view-timeline-inset': style.viewTimelineInset
      .map((inset) => insetText(inset, scale) ?? 'auto')
      .join(', '),
    'anchor-name': style.anchorNames ? style.anchorNames.join(', ') : 'none',
    'anchor-scope': style.anchorScope,
    'position-anchor': style.positionAnchorText,
    'position-area': style.positionArea?.text
      ? positionAreaComputed(style.positionArea.text)
      : 'none',
    'position-try-order': style.positionTryOrder,
    'position-visibility': positionVisibilityText(style.positionVisibility),
    'position-try-fallbacks': tryFallbacksText(style.positionTryFallbacks),
    'justify-self': flowAligned(style.justifySelfText),
    'align-self': flowAligned(style.alignSelfText),
    'justify-items':
      style.justifyItemsText === 'legacy'
        ? 'normal'
        : flowAligned(style.justifyItemsText),
    'align-items': flowAligned(style.alignItemsText),
    'justify-content': flowAligned(style.justifyContentText),
    'align-content': flowAligned(style.alignContentText),
    'flex-grow': float6(flex.flexGrow),
    'flex-shrink': float6(flex.flexShrink),
    'flex-direction': flex.flexDirection,
    'flex-wrap': flexWrapText(flex),
    // an <integer>, which serializes as one however large (CSS Values 4,
    // 5.1; WPT's `order-computed`), where a <number> takes six figures
    order: String(style.order + 0),
    'row-gap': style.rowGapNormal ? 'normal' : len(style.rowGap, scale),
    'column-gap': style.columnGapNormal
      ? 'normal'
      : len(style.columnGap, scale),
    'grid-auto-flow':
      style.gridAutoFlow === 'row dense' ? 'dense' : style.gridAutoFlow,
    'reading-flow': style.readingFlow,
    'reading-order': String(style.readingOrder),
    '-webkit-box-orient': style.webkitBoxOrient,
    '-webkit-box-direction': style.webkitBoxDirection,
    '-webkit-box-flex': float6(style.webkitBoxFlex),
    'backface-visibility': style.backfaceVisibility,
    perspective:
      style.perspective === null ? 'none' : px(style.perspective, scale),
    'column-count':
      style.columnCount === null ? 'auto' : String(style.columnCount),
    'column-width':
      style.columnWidth === null ? 'auto' : px(style.columnWidth, scale),
    'column-fill': style.columnFill,
    'column-span': style.columnSpan ? 'all' : 'none',
    orphans: String(style.orphans),
    'math-depth': String(style.mathDepth),
    widows: String(style.widows),
    'content-visibility': style.contentVisibility,
    'container-name': style.containerName || 'none',
    'contain-intrinsic-width': intrinsicSizeText(
      (SCOPE_READS.get(style) ?? style).containIntrinsicAutoWidth,
      (SCOPE_READS.get(style) ?? style).containIntrinsicWidth,
      scale,
    ),
    'contain-intrinsic-height': intrinsicSizeText(
      (SCOPE_READS.get(style) ?? style).containIntrinsicAutoHeight,
      (SCOPE_READS.get(style) ?? style).containIntrinsicHeight,
      scale,
    ),
    'container-type': containerTypeText(style),
    'interpolate-size': style.interpolateSize,
    'border-collapse': style.borderCollapse,
    'box-decoration-break': style.boxDecorationBreak,
    'caption-side': style.captionSide,
    'empty-cells': style.emptyCells,
    'table-layout': style.tableLayout,
    'list-style-position': style.listStylePosition,
    'word-break': style.wordBreak,
    'object-fit': style.objectFit,
    'aspect-ratio': aspectRatioText(style.aspectRatioWritten),
    'object-position': `${len(style.objectPositionX, scale)} ${len(style.objectPositionY, scale)}`,
    'text-align-last': style.textAlignLast,
    'text-indent':
      len(style.textIndent, scale) +
      (style.textIndentHanging ? ' hanging' : '') +
      (style.textIndentEachLine ? ' each-line' : ''),
    'text-justify': style.textJustify,
    'text-overflow':
      style.textOverflowMark === '\u2026'
        ? style.textOverflow
        : `"${style.textOverflowMark.replace(/["\\]/g, '\\$&')}"`,
    'tab-size': style.tabSizeIsLength
      ? px(style.tabSize, scale)
      : num(style.tabSize),
    'unicode-bidi': style.unicodeBidi,
    'alignment-baseline': alignmentBaselineText(style),
    'baseline-shift': baselineShiftText(style, scale),
    'vertical-align': verticalAlignText(style, scale),
    // the longhand, which `font-stretch` is a legacy name of (CSS Fonts 4,
    // 3.3): the alias reads it and is no item of the list
    'font-width': `${num(style.fontStretch)}%`,
    'view-transition-name': style.viewTransitionName,
    'view-transition-class': style.viewTransitionClass,
    'view-transition-scope': style.viewTransitionScope,
    'view-transition-group': style.viewTransitionGroup || 'normal',
    color: cssomColor(color, style.colorSource, color, style.colorSource),
    'color-scheme': style.colorSchemeKeywords,
    'background-color': cssomColor(
      style.backgroundColor,
      style.backgroundColorSource,
      color,
      style.colorSource,
    ),
    'background-image': backgroundImageText(
      style.backgroundImageText,
      null,
      style.color,
    ),
    'font-family': fontFamilyText(style),
    'font-size': px(style.fontSize, scale),
    'font-weight': float6(style.fontWeight),
    'font-style':
      style.fontStyle === 'oblique' && style.fontStyleAngle !== null
        ? obliqueText(style.fontStyleAngle)
        : style.fontStyle,
    'line-height':
      style.lineHeight === 'normal'
        ? 'normal'
        : style.lineHeightIsLength
          ? px(style.lineHeight, scale)
          : given?.edgesOnly
            ? // a keyframe is made up of computed values, which keep the number
              num(style.lineHeight)
            : // a style is read as the length a number comes to, as all three
              // engines answer (CSSOM 7.1, the used value): rida.dev sizes its
              // selection's bands from it
              px(style.lineHeight * style.fontSize, scale),
    'letter-spacing':
      style.letterSpacing || style.letterSpacingPct
        ? spacingText(
            style.letterSpacingPct,
            style.letterSpacingFixed,
            style.letterSpacing,
            style.fontSize,
            scale,
          )
        : 'normal',
    'word-spacing': spacingText(
      style.wordSpacingPct,
      style.wordSpacingFixed,
      style.wordSpacing,
      style.fontSize,
      scale,
    ),
    'text-align': style.textAlign,
    'text-transform': style.textTransform,
    'text-autospace': style.textAutospace,
    'text-autospace-size': String(style.textAutospaceSize),
    'font-variant': fontVariantText(style),
    'text-decoration-line': style.textDecorationLine || 'none',
    'text-decoration-color': cssomColor(
      style.textDecorationColor ?? 'currentColor',
      null,
      color,
      style.colorSource,
    ),
    'text-decoration-style': style.textDecorationStyle,
    'text-decoration-thickness':
      style.textDecorationThickness === null
        ? style.textDecorationThicknessPct === THICKNESS_FROM_FONT
          ? 'from-font'
          : 'auto'
        : lengthPercentText(
            style.textDecorationThickness,
            style.textDecorationThicknessPct,
            scale,
          ),
    'text-underline-offset':
      style.textUnderlineOffset === null
        ? 'auto'
        : lengthPercentText(
            style.textUnderlineOffset,
            style.textUnderlineOffsetPct,
            scale,
          ),
    'text-shadow': style.textShadow
      ? style.textShadow
          .map(
            (s) =>
              `${cssomColor(s.color, null, color, style.colorSource)} ${px(s.x, scale)} ${px(s.y, scale)} ${px(s.blur, scale)}`,
          )
          .join(', ')
      : 'none',
    'white-space': whiteSpaceRead(style),
    direction: style.direction,
    'writing-mode': style.writingMode,
    'text-orientation': style.textOrientation,
    'text-combine-upright': style.textCombineUpright,
    'list-style-type': listStyleTypeText(style.listStyleType),
    'min-width': minSizeText(
      style.minWidth,
      style.minWidthKeyword,
      style.minWidthSize,
      scale,
      keepsAuto,
    ),
    'max-width': sizeText(
      style.maxWidth,
      style.maxWidthKeyword,
      style.maxWidthSize,
      scale,
    ),
    'min-height': minSizeText(
      style.minHeight,
      style.minHeightKeyword,
      style.minHeightSize,
      scale,
      keepsAuto,
    ),
    'max-height': sizeText(
      style.maxHeight,
      style.maxHeightKeyword,
      style.maxHeightSize,
      scale,
    ),
    'flex-basis': sizeText(
      style.flexBasis,
      style.flexBasisKeyword,
      style.flexBasisSize,
      scale,
    ),
    top: len(style.top, scale),
    right: len(style.right, scale),
    bottom: len(style.bottom, scale),
    left: len(style.left, scale),
    'outline-style': style.outlineStyle,
    'outline-width': px(style.outlineRead?.[0] ?? style.outlineWidth, scale),
    // `auto` is the ring's own colour, and the text's to any other style
    'outline-color':
      style.outlineStyle === 'auto' && style.outlineColorSource === 'auto'
        ? 'auto'
        : cssomColor(
            style.outlineRead?.[2] ?? style.outlineColor,
            style.outlineRead ? style.outlineRead[3] : style.outlineColorSource,
            color,
            style.colorSource,
          ),
    // `auto` resolves to the text's colour, as Chrome answers it
    'caret-color':
      cssomColor(
        style.caretColor ?? 'currentColor',
        null,
        color,
        style.colorSource,
      ) +
      (style.caretTextColor === null
        ? ''
        : ` ${cssomColor(style.caretTextColor, null, color, style.colorSource)}`),
  };
  animationProperties(out, style, scale);
  transitionProperties(out, style);
  ruleAndScrollProperties(out, style, scale);
  // the keyword as declared: `avoid-page` and `avoid-region` among them,
  // which avoid nothing in columns (`style.ts`)
  out['break-inside'] =
    style.breakInside === 'avoid'
      ? (style.passive['break-inside'] ?? 'avoid')
      : 'auto';
  out.font = fontText(style, out['font-size'], out['font-family'], scale);
  out['text-decoration'] = textDecorationText(out, style);
  // the trigger properties, each by its name
  const trig = triggerTexts(style, scale);
  out['timeline-trigger'] = trig['timeline-trigger'];
  out['timeline-trigger-name'] = trig['timeline-trigger-name'];
  out['timeline-trigger-source'] = trig['timeline-trigger-source'];
  out['timeline-trigger-activation-range-start'] =
    trig['timeline-trigger-activation-range-start'];
  out['timeline-trigger-activation-range-end'] =
    trig['timeline-trigger-activation-range-end'];
  out['timeline-trigger-active-range-start'] =
    trig['timeline-trigger-active-range-start'];
  out['timeline-trigger-active-range-end'] =
    trig['timeline-trigger-active-range-end'];
  out['trigger-scope'] = trig['trigger-scope'];
  out['animation-trigger'] = trig['animation-trigger'];
  const xs = style.borderRadius;
  const ys = style.borderRadiusY ?? xs;
  CORNERS.forEach((corner, i) => {
    out[corner] = pair(len(xs[i], scale), len(ys[i], scale));
  });
  // a transform resolves to the matrix its list comes to for the box
  // (CSSOM 9, "resolved value"), with none to be had is `none`, and with
  // none handed in is the list it computes to
  // A drawing's element has no box, and resolves against the reference box
  // `transform-box` names, its fill box or its viewport (`reference`)
  out.transform =
    !style.transform || unrendered
      ? 'none'
      : box
        ? transformMatrixText(
            style.transform,
            referenceBoxOf(box, style.passive['transform-box']),
            scale,
          )
        : reference
          ? transformMatrixText(style.transform, reference, scale)
          : cssomTransform(style.transform, scale);
  // and the transforms of their own, as they compute (CSS Transforms 2,
  // 5): what is left at its initial value at the end left out
  // an origin resolves against the box where there is one, as Chrome
  // answers it in pixels, and is its lengths as computed where not
  out['transform-origin'] =
    originText(style.transformOrigin, box ?? reference, scale) +
    (style.transformOriginZ ? ` ${px(style.transformOriginZ, scale)}` : '');
  out['perspective-origin'] = originText(style.perspectiveOrigin, box, scale);
  out.translate = translateText(style.translate, scale);
  out.rotate = rotateText(style.rotate);
  out.scale = scaleText(style.scale);
  // `auto` for what is in the top layer, and `none` for all else: the user
  // agent's own, which no page sets (CSS Position 4, 3.2)
  out.overlay = style.overlay;
  out['word-space-transform'] = style.wordSpaceTransform;
  out['text-decoration-inset'] = decorationInsetText(
    style.textDecorationInset,
    scale,
  );
  out['text-box-trim'] = style.textBoxTrim;
  out['text-box-edge'] = style.textBoxEdge;
  const said = SCOPE_READS.get(style) ?? style;
  out.contain = containText(said.contain & ~said.containFromVisibility);
  // each shadow as Chrome writes it, its colour first and `inset` last
  out['box-shadow'] = style.boxShadow
    ? style.boxShadow
        .map(
          (s) =>
            `${cssomColor(s.color, null, color, style.colorSource)} ${px(s.x, scale)} ${px(s.y, scale)} ${px(s.blur, scale)} ${px(s.spread, scale)}${s.inset ? ' inset' : ''}`,
        )
        .join(', ')
    : 'none';
  // `rect()` with its sides as computed, `auto` for a side left so
  out.clip = style.clip
    ? `rect(${[
        style.clip.top,
        style.clip.right,
        style.clip.bottom,
        style.clip.left,
      ]
        .map((v) => (v === null ? 'auto' : px(v, scale)))
        .join(', ')})`
    : 'auto';
  out['object-view-box'] = objectViewBoxText(style.objectViewBox, scale);
  // grid lanes' own (CSS Grid 3): the direction as it serializes, and the
  // tolerance a length at its computed value or a keyword
  // a grid container's track lists are its tracks as laid out, and any
  // other element's as they compute (CSS Grid 1, 7.2.6)
  const tracks = box?.grid;
  const lanesRows = lanesAreRows(style);
  out['grid-template-columns'] =
    tracks && resolves(style, style.gridColumns, false, lanesRows, tracks)
      ? resolvedTracks(tracks.cols, tracks.colLines.names, scale)
      : style.gridColumns?.subgrid && box?.subgrid
        ? subgridAxisText(style.gridColumns.subgrid, box.subgrid.cols)
        : unlaidText(style.gridColumns, scale);
  out['grid-template-rows'] =
    tracks && resolves(style, style.gridRows, true, lanesRows, tracks)
      ? resolvedTracks(tracks.rows, tracks.rowLines.names, scale)
      : style.gridRows?.subgrid && box?.subgrid
        ? subgridAxisText(style.gridRows.subgrid, box.subgrid.rows)
        : unlaidText(style.gridRows, scale);
  out['grid-lanes-direction'] = style.gridLanesDirection;
  out['grid-lanes-pack'] = style.gridLanesPack;
  out['fit-tolerance'] =
    style.fitTolerance === 'normal' || style.fitTolerance === 'infinite'
      ? style.fitTolerance
      : len(style.fitTolerance, scale);
  // CSS Shapes 1, 6 (`shape-outside.ts`): a shape written out from what the
  // cascade read, a margin at nought or more
  out['shape-outside'] = shapeOutsideText(style.shapeOutside, scale);
  out['shape-margin'] = len(
    typeof style.shapeMargin === 'number'
      ? Math.max(0, style.shapeMargin)
      : style.shapeMargin,
    scale,
  );
  out['shape-image-threshold'] = num(style.shapeImageThreshold);
  const widths = [
    style.borderTopWidth,
    style.borderRightWidth,
    style.borderBottomWidth,
    style.borderLeftWidth,
  ];
  const styles = [
    style.borderTopStyle,
    style.borderRightStyle,
    style.borderBottomStyle,
    style.borderLeftStyle,
  ];
  const colors = [
    style.borderTopColor,
    style.borderRightColor,
    style.borderBottomColor,
    style.borderLeftColor,
  ];
  const sources = [
    style.borderTopColorSource,
    style.borderRightColorSource,
    style.borderBottomColorSource,
    style.borderLeftColorSource,
  ];
  const margins = [
    style.marginTop,
    style.marginRight,
    style.marginBottom,
    style.marginLeft,
  ];
  const paddings = [
    style.paddingTop,
    style.paddingRight,
    style.paddingBottom,
    style.paddingLeft,
  ];
  const edges = given?.inline ? null : given;
  SIDES.forEach((side, i) => {
    out[`border-${side}-style`] = styles[i];
    // a side with no style has no width (CSS Backgrounds 3, 4.3)
    out[`border-${side}-width`] =
      styles[i] === 'none' || styles[i] === 'hidden'
        ? '0px'
        : px(box ? (box.borderRead ?? box.border)[i] : widths[i], scale);
    out[`border-${side}-color`] = cssomColor(
      colors[i],
      sources[i],
      color,
      style.colorSource,
    );
    out[`margin-${side}`] = edges
      ? px(edges.margin[i], scale)
      : len(margins[i], scale);
    out[`padding-${side}`] = edges
      ? px(edges.padding[i], scale)
      : len(paddings[i], scale);
  });
  // a positioned box's insets are the ones layout used (CSSOM 9.1)
  const insets = box?.insets;
  if (insets) {
    SIDES.forEach((side, i) => {
      const v = insets[i];
      if (v !== null) out[side] = v === 'auto' ? 'auto' : px(v, scale);
    });
  }
  if (box && (style.display !== 'inline' || box.replaced)) {
    // the used size, of the box `box-sizing` says (CSSOM 9.1, the resolved
    // value of `width` and `height`)
    const content = style.boxSizing === 'content-box';
    const across =
      box.border[1] + box.border[3] + box.padding[1] + box.padding[3];
    const down =
      box.border[0] + box.border[2] + box.padding[0] + box.padding[2];
    out.width = px(Math.max(0, box.width - (content ? across : 0)), scale);
    out.height = px(Math.max(0, box.height - (content ? down : 0)), scale);
  } else {
    out.width = sizeText(
      style.width,
      style.widthKeyword,
      style.widthSize,
      scale,
    );
    out.height = sizeText(
      style.height,
      style.heightKeyword,
      style.heightSize,
      scale,
    );
  }
  logicalProperties(out, style);
  return fastRecord(out, [style, scale]);
}

type MakeRecord = new (
  from: Record<string, string>,
  read: [ComputedStyle, number],
  key: symbol,
) => Record<string, string>;

/** A constructor for each list of keys a record has. */
const RECORDS = new Map<string, MakeRecord>();

/**
 * The record, copied into an object V8 keeps fast. An object made from a
 * literal is a dictionary past some 250 keys whatever the literal holds:
 * V8 holds what is added after a literal to as many keys as the literal
 * has, and a literal of 128 keys is a dictionary itself. A constructor that
 * sets every key on `this` is laid out with room for some 250 in the
 * object and as many again after, so `cssomAt` writes into what it likes,
 * and what a page reads is made here. There is a constructor for each list
 * of keys, which comes to one, since every record has the same keys.
 */
function fastRecord(
  out: Record<string, string>,
  read: [ComputedStyle, number],
): Record<string, string> {
  const keys = Object.keys(out);
  const list = keys.join('\n');
  let Make = RECORDS.get(list);
  if (!Make) {
    Make = new Function(
      'from',
      'read',
      'key',
      keys
        .map((k) => `this[${JSON.stringify(k)}] = from[${JSON.stringify(k)}];`)
        .join('\n') + '\nthis[key] = read;',
    ) as unknown as MakeRecord;
    Make.prototype = COMPOSED;
    RECORDS.set(list, Make);
  }
  return new Make(out, read, READ_FROM);
}

/** The physical sides a style's flow puts at `LOGICAL_SIDES`' four. */
function flowSides(style: ComputedStyle): readonly string[] {
  const mode = style.writingMode;
  const vertical = mode !== 'horizontal-tb';
  const ltr = !runsRtl(style);
  const [blockStart, blockEnd] =
    mode === 'vertical-rl' || mode === 'sideways-rl'
      ? ['right', 'left']
      : vertical
        ? ['left', 'right']
        : ['top', 'bottom'];
  // a sideways-lr line runs from the bottom up
  const [inlineStart, inlineEnd] = !vertical
    ? ltr
      ? ['left', 'right']
      : ['right', 'left']
    : ltr !== (mode === 'sideways-lr')
      ? ['top', 'bottom']
      : ['bottom', 'top'];
  return [blockStart, blockEnd, inlineStart, inlineEnd];
}

/**
 * The flow-relative properties, each its physical side's resolved value
 * (CSSOM 9, CSS Logical 1, 4), as the element's writing mode and
 * direction map them. Apple's galleries read
 * `parseInt(getComputedStyle(button).marginInlineEnd)` and built a scroll
 * keyframe of the NaN that nothing answered.
 */
function logicalProperties(
  out: Record<string, string>,
  style: ComputedStyle,
): void {
  const physical = flowSides(style);
  LOGICAL_SIDES.forEach((logical, i) => {
    out[`margin-${logical}`] = out[`margin-${physical[i]}`];
    out[`padding-${logical}`] = out[`padding-${physical[i]}`];
    out[`inset-${logical}`] = out[physical[i]];
    for (const part of ['width', 'style', 'color']) {
      out[`border-${logical}-${part}`] = out[`border-${physical[i]}-${part}`];
    }
    out[`scroll-margin-${logical}`] = out[`scroll-margin-${physical[i]}`];
    out[`scroll-padding-${logical}`] = out[`scroll-padding-${physical[i]}`];
  });
  const vertical = style.writingMode !== 'horizontal-tb';
  const [inline, block] = vertical ? ['height', 'width'] : ['width', 'height'];
  out['inline-size'] = out[inline];
  out['block-size'] = out[block];
  out['min-inline-size'] = out[`min-${inline}`];
  out['min-block-size'] = out[`min-${block}`];
  out['max-inline-size'] = out[`max-${inline}`];
  out['max-block-size'] = out[`max-${block}`];
  out['contain-intrinsic-inline-size'] = out[`contain-intrinsic-${inline}`];
  out['contain-intrinsic-block-size'] = out[`contain-intrinsic-${block}`];
}

// --- shorthands ------------------------------------------------------------

/** What a record of longhands was read from, and at what scale: a symbol, so
 *  that a walk of its keys and `JSON.stringify` pass over it. */
const READ_FROM = Symbol('read from');

/** A record `cssomAt` makes, whose shorthands are composed as they are read. */
type Longhands = Record<string, string> & {
  [READ_FROM]: [ComputedStyle, number];
};

/** How a shorthand reads, from the longhands as a page reads them where the
 *  record has them, and the style where it does not. */
type Composer = (
  all: Record<string, string>,
  style: ComputedStyle,
  scale: number,
) => string;

/** One side's border, as `border-top` and its kin write it. */
function edgeText(all: Record<string, string>, side: string): string {
  return `${all[`border-${side}-width`]} ${all[`border-${side}-style`]} ${all[`border-${side}-color`]}`;
}

/** `border`, `border-block` or `border-inline`, which say one edge for all
 *  of `sides`, and so nothing where they differ. */
function everyEdge(sides: readonly string[]): Composer {
  return (all) => {
    const [first, ...rest] = sides.map((side) => edgeText(all, side));
    return rest.every((edge) => edge === first) ? first : '';
  };
}

/** A flow's two of four sides' values, top first. */
function flowPair(
  values: readonly string[],
  style: ComputedStyle,
  flow: string,
): string {
  const at = LOGICAL_SIDES.indexOf(`${flow}-start`);
  const physical = flowSides(style);
  const sides: readonly string[] = SIDES;
  return pair(
    values[sides.indexOf(physical[at])],
    values[sides.indexOf(physical[at + 1])],
  );
}

function scrollMargins(style: ComputedStyle, scale: number): string[] {
  return [
    style.scrollMarginTop,
    style.scrollMarginRight,
    style.scrollMarginBottom,
    style.scrollMarginLeft,
  ].map((v) => px(v, scale));
}

function scrollPaddings(style: ComputedStyle, scale: number): string[] {
  return [
    style.scrollPaddingTop,
    style.scrollPaddingRight,
    style.scrollPaddingBottom,
    style.scrollPaddingLeft,
  ].map((v) => len(v, scale));
}

/** A corner's shape as it computes, whichever keyword it was written as. */
/** A `transform-origin` or a `perspective-origin`: each length against the
 *  box's border box where it has one. */
function originText(
  [x, y]: readonly [Len, Len],
  box: Size | null,
  scale: number,
): string {
  if (!box) return `${len(x, scale)} ${len(y, scale)}`;
  const at = (l: Len, base: number): string =>
    typeof l === 'object'
      ? px((l.pct / 100) * base + (l.px ?? 0), scale)
      : len(l, scale);
  return `${at(x, box.width)} ${at(y, box.height)}`;
}

/** A `filter`'s `url()`, with the request URL modifiers it says. */
function filterUrlText(key: string): string {
  const { url, mode, integrity, referrerPolicy } = corsOfKey(key);
  return url === key
    ? urlText(url)
    : modifiedUrlText(url, {
        ...(mode && { crossOrigin: mode }),
        ...(integrity !== undefined && { integrity }),
        ...(referrerPolicy && { referrerPolicy }),
      });
}

/** A `filter` list as Chrome writes it: an amount as a number, a turn in
 *  degrees, a shadow's colour first. */
export function filterText(
  list: readonly FilterFunction[] | null,
  style: ComputedStyle,
  scale: number,
): string {
  if (!list) return 'none';
  return list
    .map((f) => {
      switch (f.fn) {
        case 'hue-rotate':
          return `hue-rotate(${num(f.angle)}deg)`;
        case 'blur':
          return `blur(${px(f.radius, scale)})`;
        case 'drop-shadow':
          return `drop-shadow(${cssomColor(f.color, null, style.color, style.colorSource)} ${px(f.x, scale)} ${px(f.y, scale)} ${px(f.blur, scale)})`;
        case 'url':
          return filterUrlText(f.url);
        default:
          return `${f.fn}(${num(f.amount)})`;
      }
    })
    .join(' ');
}

/** `grid-template-areas`' strings again, a `.` for each cell no area has. */
function areasText(areas: GridAreas | null): string {
  if (!areas) return 'none';
  const cells = Array.from({ length: areas.rows }, () =>
    Array.from({ length: areas.columns }, () => '.'),
  );
  for (const [name, { rows, columns }] of areas.areas) {
    for (let r = rows[0]; r < rows[1]; r++) {
      for (let c = columns[0]; c < columns[1]; c++) cells[r][c] = name;
    }
  }
  return cells.map((row) => `"${row.join(' ')}"`).join(' ');
}

/** A `content` value as it computes: its keyword, or each part as written,
 *  a string quoted, a URL a quoted `url()` and a counter's style left out
 *  where it is the default. What a page reads of a `::before` it put a
 *  breakpoint's name in, or of an icon's. */
function contentText(content: ComputedStyle['content']): string {
  if (typeof content === 'string') return content;
  const alt = CONTENT_ALT.get(content);
  const shown = contentItemsText(content);
  return alt ? `${shown} / ${contentItemsText(alt)}` : shown;
}

function contentItemsText(content: ContentItem[]): string {
  return content
    .map((item) => {
      switch (item.kind) {
        case 'string':
          return item.written
            ? backgroundImageText(item.written)
            : stringText(item.text);
        case 'url':
          return item.written
            ? backgroundImageText(item.written)
            : urlText(item.url);
        case 'gradient':
          return backgroundImageText(item.image.text);
        case 'attr':
          return `attr(${item.name})`;
        case 'counter':
          return item.style === 'decimal'
            ? `counter(${item.name})`
            : `counter(${item.name}, ${counterStyleText(item.style)})`;
        case 'counters':
          return `counters(${item.name}, ${stringText(item.separator)}${
            item.style === 'decimal' ? '' : `, ${counterStyleText(item.style)}`
          })`;
        default:
          return item.kind;
      }
    })
    .join(' ');
}

/** A `counter-reset`, `-increment` or `-set`: each name and its number. */
function countersText(list: readonly CounterChange[] | null): string {
  if (!list) return 'none';
  return list
    .map((c) => {
      const name = c.reversed ? `reversed(${c.name})` : c.name;
      return c.counted ? name : `${name} ${c.value}`;
    })
    .join(' ');
}

/** `max-lines` as it computes (CSS Overflow 4, 5.3): `auto`, a count, or
 *  both. */
function maxLinesText(style: ComputedStyle): string {
  if (style.maxLines === null) return 'auto';
  return style.maxLinesAuto ? `${style.maxLines} auto` : String(style.maxLines);
}

/** `continue` as it computes (5.2): `auto` is its initial `normal`. */
function continueText(style: ComputedStyle): string {
  const value = style.clampContinue;
  return value === 'legacy'
    ? '-webkit-legacy'
    : value === 'auto'
      ? 'normal'
      : value;
}

/** `line-clamp` from its longhands (CSS Overflow 4, 5.1): `none` where each
 *  is initial, else its count, `auto` or both, the ellipsis where it is not
 *  `ellipsis`, and `-webkit-legacy`; '' where `continue` is what it cannot
 *  say. */
function lineClampText(style: ComputedStyle): string {
  const ellipsis = style.blockEllipsisText;
  if (style.clampContinue === 'auto') {
    return style.maxLines === null &&
      !style.maxLinesAuto &&
      ellipsis === 'no-ellipsis'
      ? 'none'
      : '';
  }
  if (style.clampContinue === 'discard') return '';
  const parts = [maxLinesText(style)];
  if (ellipsis !== 'ellipsis') parts.push(ellipsis);
  if (style.clampContinue === 'legacy') parts.push('-webkit-legacy');
  return parts.join(' ');
}

/** `-webkit-line-clamp` from the same longhands (5.1.1): `none` where they
 *  are `line-clamp: none`'s, a count where they are what a count sets —
 *  the count alone, `ellipsis` and `-webkit-legacy` — and '' otherwise. */
function webkitLineClampText(style: ComputedStyle): string {
  if (lineClampText(style) === 'none') return 'none';
  return style.clampContinue === 'legacy' &&
    style.maxLines !== null &&
    !style.maxLinesAuto &&
    style.blockEllipsisText === 'ellipsis'
    ? String(style.maxLines)
    : '';
}

/** A string as CSSOM serializes one. */
function stringText(text: string): string {
  return `"${text.replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\a ')}"`;
}

/** `font-feature-settings` from the features a style holds, as Chrome
 *  writes it: each tag once, the last it was given, in the tags' order,
 *  and its number where it is not 1. */
function featureSettingsText(held: string): string {
  if (!held) return 'normal';
  const last = new Map<string, string>();
  for (const pair of held.split(',')) {
    const [tag, n] = pair.split('=');
    last.set(tag, n);
  }
  return [...last.keys()]
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((tag) => {
      const n = last.get(tag);
      return n === '1' ? stringText(tag) : `${stringText(tag)} ${n}`;
    })
    .join(', ');
}

/** Two corners' shapes, in `border-radius`'s order of corners, as a side's
 *  shorthand reads them: one where they are the same. */
function cornerPair(style: ComputedStyle, a: number, b: number): string {
  return pair(
    cornerShapeText(style.cornerShape[a]),
    cornerShapeText(style.cornerShape[b]),
  );
}

/** The physical corner a logical one is, in `border-radius`'s order: named
 *  by its side across the page and then its side down it, whichever of them
 *  is the block axis's, as the cascade maps it (`LOGICAL`). */
function cornerAt(
  style: ComputedStyle,
  block: 'start' | 'end',
  inline: 'start' | 'end',
): number {
  const rtl = runsRtl(style);
  const b = physicalSide(`block-${block}`, rtl, style.writingMode);
  const i = physicalSide(`inline-${inline}`, rtl, style.writingMode);
  const across = b === 'top' || b === 'bottom';
  const y = across ? b : i;
  const x = across ? i : b;
  return y === 'top' ? (x === 'left' ? 0 : 1) : x === 'right' ? 2 : 3;
}

function cornerShapeText(k: number): string {
  if (k === Infinity) return 'superellipse(infinity)';
  if (k === -Infinity) return 'superellipse(-infinity)';
  return `superellipse(${num(k)})`;
}

/** Whether a grid placement can leave `next` out after `first`: what it
 *  would stand for then is `first` where that is a name and `auto` where
 *  not (CSS Grid 2, 8.4). */
function followsFrom(first: GridLine, next: GridLine): boolean {
  const named = first !== null && !('span' in first) && !('line' in first);
  return named ? lineText(next) === lineText(first) : next === null;
}

/** Whether a grid lanes container's lanes are rows: `row`, or at `normal`
 *  a row template and no column one (CSS Grid 3, 2.3), as
 *  `layout/grid-lanes.ts` reads it. */
function lanesAreRows(style: ComputedStyle): boolean {
  const direction = style.gridLanesDirection;
  if (direction.startsWith('row')) return true;
  if (direction.startsWith('column')) return false;
  return style.gridColumns === null && style.gridRows !== null;
}

/** Whether a grid container's axis reads as the tracks it was laid out
 *  with: a grid's, but for a subgrid's axis, which reads as its template;
 *  and grid lanes' lanes, but not their stacking axis, which has none. */
function resolves(
  style: ComputedStyle,
  template: GridTemplate | null,
  rows: boolean,
  lanesRows: boolean,
  tracks: GridTracks,
): boolean {
  if (template?.subgrid) return false;
  // a grid with no explicit grid and nothing in it has no tracks, and
  // reads `none`, as its template does, where its layout made one
  if (!template && !style.gridAreas && !tracks.lanes.items.length) {
    return false;
  }
  return !style.gridLanes || lanesRows === rows;
}

/** A track list as a grid's layout left it (7.2.6): every track, implicit
 *  ones too, in pixels, an `auto-fit` one collapsed as nought, and the
 *  names of the explicit grid's lines between them. `none` for none. */
function resolvedTracks(
  tracks: readonly (readonly [number, number])[],
  names: readonly (readonly string[])[],
  scale: number,
): string {
  if (!tracks.length) return 'none';
  const out: string[] = [];
  const group = (line: number) => {
    const list = names[line];
    if (list?.length) out.push(`[${list.join(' ')}]`);
  };
  tracks.forEach(([start, end], t) => {
    group(t);
    out.push(px(Math.max(0, end - start), scale));
  });
  group(tracks.length);
  return out.join(' ');
}

/** A track's least or greatest size as it computes: a length in pixels,
 *  never below nought, a percentage, a flex, `fit-content()` or a
 *  keyword. */
function trackSizeText(
  size: GridTrack['min'] | GridTrack['max'],
  scale: number,
): string {
  if (typeof size === 'number') return px(Math.max(0, size), scale);
  if (typeof size === 'string') return size;
  if ('fr' in size) return `${num(size.fr)}fr`;
  if ('fit' in size) return `fit-content(${trackSizeText(size.fit, scale)})`;
  return len(size, scale);
}

/** A track as it was written, as it computes. */
function writtenTrackText(
  { track, form }: WrittenTrack,
  scale: number,
): string {
  if (form === 'minmax') {
    return `minmax(${trackSizeText(track.min, scale)}, ${trackSizeText(track.max, scale)})`;
  }
  return trackSizeText(track.max, scale);
}

/** A track list's parts as they compute: names, tracks and `repeat()`s
 *  kept as written, their lengths in pixels. */
function writtenText(parts: readonly WrittenPart[], scale: number): string {
  return parts
    .map((part) =>
      'names' in part
        ? `[${part.names.join(' ')}]`
        : 'repeat' in part
          ? `repeat(${part.repeat}, ${writtenText(part.parts, scale)})`
          : writtenTrackText(part, scale),
    )
    .join(' ');
}

/** `subgrid` and the names it gives its lines, a group a line, with its
 *  `repeat(auto-fill, …)` where it has one. */
function subgridText(names: SubgridNames): string {
  return names.text ? `subgrid ${names.text}` : 'subgrid';
}

/**
 * `subgrid` on an axis of a grid container (CSS Grid 2, 7.2.6 and 9): where
 * it subgrids its parent there, `subgrid` and its own names for each of the
 * lines it spans, a `repeat(auto-fill, …)` among them repeated to fill them
 * and none past the last; where it does not — no grid around it, or one
 * whose layout it keeps apart from — `none`, which is what it computes to;
 * and where the layout does not say (`_subgridSpans`), its groups with
 * each count's repetitions said out.
 */
function subgridAxisText(
  names: SubgridNames,
  span: number | 'none' | null,
): string {
  if (span === null) {
    // its groups, a count's repetitions said out, as near as there is to
    // the lines it spans
    const group = (list: readonly string[]) => `[${list.join(' ')}]`;
    const parts = ['subgrid', ...names.names.map(group)];
    if (names.fill) {
      parts.push(`repeat(auto-fill, ${names.fill.names.map(group).join(' ')})`);
      parts.push(...names.fill.after.map(group));
    }
    return parts.join(' ');
  }
  if (span === 'none') return 'none';
  const groups = subgridNames(names, span + 1).map(
    (list) => `[${list.join(' ')}]`,
  );
  return ['subgrid', ...groups].join(' ');
}

/** A template of an element that is no grid as a page reads it: one that
 *  repeats tracks its content sizes as often as they fit counts nothing
 *  with no content, and is `none` (WPT's
 *  grid-template-columns-intrinsic-auto-repeat-computed-nogrid). */
function unlaidText(template: GridTemplate | null, scale: number): string {
  return template?.repeat && !template.repeat.tracks.every(fixedTrack)
    ? 'none'
    : templateText(template, scale);
}

/** A template as it computes, where no layout's tracks stand for it. */
function templateText(template: GridTemplate | null, scale: number): string {
  if (!template) return 'none';
  if (template.subgrid) return subgridText(template.subgrid);
  if (template.written) return writtenText(template.written, scale);
  return template.tracks
    .map((track) => writtenTrackText({ track, form: 'size' }, scale))
    .join(' ');
}

/**
 * `grid-template` as Chromium reads it off a computed style: `none` where
 * the templates and the areas all are; where neither template says a track,
 * the two lists as they read on their own, a grid's tracks as laid out, with
 * a slash between; and otherwise the templates as they compute, the areas'
 * strings each with its row's size after it, but for `auto`, and its line's
 * names before it. '' where the rows cannot be written beside the strings:
 * a `repeat()` or a `subgrid` among them, or other than a row a string.
 */
function gridTemplateText(
  all: Record<string, string>,
  style: ComputedStyle,
  scale: number,
): string {
  const { gridRows: rows, gridColumns: columns, gridAreas: areas } = style;
  if (!rows && !columns && !areas) {
    const down = all['grid-template-rows'];
    const across = all['grid-template-columns'];
    return down === 'none' && across === 'none'
      ? 'none'
      : `${down} / ${across}`;
  }
  const after = templateText(columns, scale);
  if (!areas) return `${templateText(rows, scale)} / ${after}`;
  if (
    !rows ||
    rows.repeat ||
    rows.subgrid ||
    rows.tracks.length !== areas.rows
  ) {
    return '';
  }
  // each track as written, where the rows were written as a list
  const written = rows.written?.filter(
    (part): part is WrittenTrack => 'track' in part,
  );
  const strings = areasText(areas).match(/"[^"]*"/g) ?? [];
  const names = (line: string[] | undefined) =>
    line?.length ? `[${line.join(' ')}]` : '';
  const parts: string[] = [];
  rows.tracks.forEach((track, r) => {
    const before = names(rows.names[r]);
    if (before) parts.push(before);
    parts.push(strings[r]);
    const size = writtenTrackText(
      written?.[r] ?? { track, form: 'size' },
      scale,
    );
    if (size !== 'auto') parts.push(size);
  });
  const last = names(rows.names[rows.tracks.length]);
  if (last) parts.push(last);
  return `${parts.join(' ')} / ${after}`;
}

/** `grid-lanes` (CSS Grid 3): the area string along the lanes, the lanes'
 *  template and the direction; the other axis's template is none of it.
 *  `''` where the areas are no one string along the lanes. */
function lanesText(all: Record<string, string>, style: ComputedStyle): string {
  const direction = style.gridLanesDirection;
  const rows = direction.startsWith('row');
  const template = rows
    ? all['grid-template-rows']
    : all['grid-template-columns'];
  const parts: string[] = [];
  const areas = style.gridAreas;
  if (areas) {
    if (rows ? areas.columns !== 1 : areas.rows !== 1) return '';
    const words = new Array<string>(rows ? areas.rows : areas.columns).fill(
      '.',
    );
    for (const [name, area] of areas.areas) {
      const [from, to] = rows ? area.rows : area.columns;
      for (let i = from; i < to; i += 1) words[i] = name;
    }
    parts.push(`"${words.join(' ')}"`);
  }
  if (template !== 'none') parts.push(template);
  parts.push(direction);
  return parts.join(' ');
}

/** `grid-auto-rows` or `grid-auto-columns`: its tracks as written. */
function autoTracksText(
  written: readonly WrittenTrack[] | null,
  scale: number,
): string {
  if (!written) return 'auto';
  return written.map((one) => writtenTrackText(one, scale)).join(' ');
}

function gridAxisText(start: GridLine, end: GridLine): string {
  return followsFrom(start, end)
    ? lineText(start)
    : `${lineText(start)} / ${lineText(end)}`;
}

/** `grid-area`, its last value left off where it can be, then the one
 *  before it, and so on. */
function gridAreaText(style: ComputedStyle): string {
  const {
    gridRowStart: rowStart,
    gridColumnStart: columnStart,
    gridRowEnd: rowEnd,
    gridColumnEnd: columnEnd,
  } = style;
  const parts = [rowStart, columnStart, rowEnd, columnEnd].map(lineText);
  let count = 4;
  if (followsFrom(columnStart, columnEnd)) {
    count = 3;
    if (followsFrom(rowStart, rowEnd)) {
      count = 2;
      if (followsFrom(rowStart, columnStart)) count = 1;
    }
  }
  return parts.slice(0, count).join(' / ');
}

/**
 * The `mask` shorthand as Chrome writes a computed one (CSS Masking 1,
 * 7.10): a layer a comma group, each longhand left out where it has its
 * initial value — but a position before a size that is not `auto` — the
 * origin and the clip written once where they are one box, and the origin
 * left out beside `no-clip` where it is the border box. A layer of nothing
 * but initial values is `none`.
 */
function maskText(style: ComputedStyle, scale: number): string {
  const mask = style.mask;
  const nth = <T>(list: readonly T[], i: number): T => list[i % list.length];
  const layers: string[] = [];
  for (let i = 0; i < mask.images.length; i += 1) {
    const parts: string[] = [];
    const image = mask.imageTexts[i] ?? null;
    if (image !== null) parts.push(backgroundImageText(image));
    const [x, y] = nth(mask.positions, i);
    const at = `${len(x, scale)} ${len(y, scale)}`;
    const size = backgroundSizeText(nth(mask.sizes, i), scale);
    const sized = size !== 'auto' && size !== 'auto auto';
    if (sized || !/^0(?:px|%)? 0(?:px|%)?$/.test(at)) {
      parts.push(/^0(?:px|%)? 0(?:px|%)?$/.test(at) ? '0% 0%' : at);
      if (sized) parts.push('/', size);
    }
    const repeat = repeatText(nth(mask.repeats, i));
    if (repeat !== 'repeat') parts.push(repeat);
    const origin = nth(mask.origins, i);
    const clip = nth(mask.clips, i);
    if (clip === 'no-clip') {
      if (origin !== 'border-box') parts.push(origin);
      parts.push(clip);
    } else if (origin !== clip) parts.push(origin, clip);
    else if (origin !== 'border-box') parts.push(origin);
    const composite = nth(mask.composites, i);
    if (composite !== 'add') parts.push(composite);
    const mode = nth(mask.modes, i);
    if (mode !== 'match-source') parts.push(mode);
    layers.push(parts.join(' ') || 'none');
  }
  return layers.join(', ');
}

function repeatText([x, y]: BackgroundRepeat): string {
  if (x === y) return x;
  if (x === 'repeat' && y === 'no-repeat') return 'repeat-x';
  if (x === 'no-repeat' && y === 'repeat') return 'repeat-y';
  return `${x} ${y}`;
}

function backgroundSizeText(
  size: ComputedStyle['backgroundSize'],
  scale: number,
): string {
  return typeof size === 'string'
    ? size
    : `${len(size[0], scale)} ${len(size[1], scale)}`;
}

/** A background longhand's values, as many as it was given: its computed
 *  value is its own list, however many layers `background-image` makes
 *  (CSS Backgrounds 3, 2.2), as Firefox and Safari read it. */
function eachLayer<T>(
  _all: Record<string, string>,
  list: readonly T[] | null,
  one: T,
  text: (value: T) => string = String,
): string {
  return (list ?? [one]).map(text).join(', ');
}

/** The layers' positions as long as one axis was given. */
function axisList(
  style: ComputedStyle,
  axis: 0 | 1,
): readonly (readonly [Len, Len])[] | null {
  const pairs = style.backgroundPositions;
  if (!pairs) return pairs;
  const n = positionCountsOf(pairs)[axis];
  return n < pairs.length ? pairs.slice(0, n) : pairs;
}

/** The first layer's position, which a style keeps apart from the list. */
function positionOf(style: ComputedStyle): readonly [Len, Len] {
  return [style.backgroundPositionX, style.backgroundPositionY];
}

/** The logical corners, start-start first: the block side, then the
 *  inline one. */
const LOGICAL_CORNERS = ['start-start', 'start-end', 'end-start', 'end-end'];

/** The physical corner one of `LOGICAL_CORNERS` is in a style's flow, by its
 *  index (CSS Backgrounds 4, 5.2), as its radius reads. */
function physicalCorner(style: ComputedStyle, i: number): string {
  const [blockStart, blockEnd, inlineStart, inlineEnd] = flowSides(style);
  const block = i < 2 ? blockStart : blockEnd;
  const inline = i % 2 === 0 ? inlineStart : inlineEnd;
  const upright = block === 'top' || block === 'bottom';
  return upright
    ? `border-${block}-${inline}-radius`
    : `border-${inline}-${block}-radius`;
}

/** `background`, a layer for each image, each list taken in turn and over
 *  again as a layer's image does, and the colour in the last. */
function backgroundText(
  all: Record<string, string>,
  style: ComputedStyle,
  scale: number,
): string {
  const images = splitCommas(all['background-image']);
  const nth = <T>(list: readonly T[] | null, one: T, i: number): T =>
    list ? list[i % list.length] : one;
  return images
    .map((image, i) => {
      const [x, y] = nth<readonly [Len, Len]>(
        style.backgroundPositions,
        [style.backgroundPositionX, style.backgroundPositionY],
        i,
      );
      return [
        i === images.length - 1 ? all['background-color'] : '',
        image.trim(),
        repeatText(nth(style.backgroundRepeats, style.backgroundRepeat, i)),
        nth(style.backgroundAttachments, style.backgroundAttachment, i),
        `${len(x, scale)} ${len(y, scale)} /`,
        backgroundSizeText(
          nth(style.backgroundSizes, style.backgroundSize, i),
          scale,
        ),
        nth(style.backgroundOrigins, style.backgroundOrigin, i),
        style.backgroundClipText
          ? 'text'
          : nth(style.backgroundClips, style.backgroundClip, i),
      ]
        .filter(Boolean)
        .join(' ');
    })
    .join(', ');
}

/** `transition`, an item for each property, the other lists taken in turn
 *  and over again as a transition does. */
function transitionText(style: ComputedStyle): string {
  const t = style.transitions;
  const nth = <T>(list: readonly T[], i: number): T => list[i % list.length];
  return (t.properties.length ? t.properties : ['none'])
    .map((property, i) =>
      transitionItemText([
        property,
        secondsText(nth(t.durations, i)),
        easingText(nth(t.easings, i)),
        secondsText(nth(t.delays, i)),
        nth(t.behaviors, i),
      ]),
    )
    .join(', ');
}

/** `text-decoration`, each part left out at its initial value. Its colour's
 *  is `currentcolor`, which reads as the text's and is still left out. */
function textDecorationText(
  all: Record<string, string>,
  style: ComputedStyle,
): string {
  const { textDecorationColor: color } = style;
  const parts = [
    all['text-decoration-line'] === 'none' ? '' : all['text-decoration-line'],
    all['text-decoration-thickness'] === 'auto'
      ? ''
      : all['text-decoration-thickness'],
    all['text-decoration-style'] === 'solid'
      ? ''
      : all['text-decoration-style'],
    color === null || color === 'currentColor'
      ? ''
      : all['text-decoration-color'],
  ];
  return parts.filter(Boolean).join(' ') || 'none';
}

/**
 * Every shorthand a page reads off a computed style, but for `font` and
 * `overflow`, which `cssomAt` writes with the longhands, since a page reads
 * them as it reads those: on the way to a text measure, and up a tree for what
 * scrolls. Each is composed from its longhands as they resolve, so `margin`
 * reads used values where `margin-top` does, and reads '' where those cannot
 * be said in it (CSSOM 6.7.2).
 *
 * Not here, and so read as a browser with no such property reads them:
 * `border-image`, whose image a style keeps in no form a page can read,
 * `grid`, whose tracks resolve to what a layout came to, and what a style
 * holds nothing of.
 */
/** `border-radius` as it computes: its corners across, and down after a
 *  slash where they differ. */
function radiusText(style: ComputedStyle, scale: number): string {
  const across = style.borderRadius.map((r) => len(r, scale));
  if (!style.borderRadiusY) return shortest(across);
  const down = style.borderRadiusY.map((r) => len(r, scale));
  // radii down that are the radii across say nothing (CSSOM 6.7.2), as an
  // animation from `20px` makes them where it runs them as numbers (WPT's
  // group-children-animations)
  if (down.every((d, i) => d === across[i])) return shortest(across);
  return `${shortest(across)} / ${shortest(down)}`;
}

/** `list-style-image` as it computes: a url's, or a gradient as
 *  `background-image` writes one. */
function listImageText(style: ComputedStyle): string {
  const gradient = listGradientOf(style.listStyleImage);
  if (gradient) return backgroundImageText(gradient.text);
  const url = style.listStyleImage ? urlOf(style.listStyleImage) : null;
  return url === null ? 'none' : urlText(url);
}

/** How a page reads a `border-image`'s or a `mask-border`'s longhands. */
function borderImageReads(
  name: 'border-image' | 'mask-border',
  field: 'borderImage' | 'maskBorder',
): Record<string, Composer> {
  return {
    [`${name}-source`]: (_, style) => {
      const { source, sourceText } = style[field];
      if (!source) return 'none';
      const url = urlOf(source);
      // a mask's is kept by its CORS mode, which no page reads
      if (url !== null && field === 'borderImage') return urlText(url);
      return sourceText === null
        ? ''
        : backgroundImageText(
            sourceText,
            cssomColor('currentColor', null, style.color, style.colorSource),
          );
    },
    [`${name}-slice`]: (_, style) =>
      shortest(
        style[field].slice.map((s) =>
          typeof s === 'number' ? num(s) : `${num(s.pct)}%`,
        ),
      ) + (style[field].fill ? ' fill' : ''),
    [`${name}-width`]: (_, style, scale) =>
      shortest(
        style[field].width.map((w) =>
          typeof w === 'object' && 'times' in w ? num(w.times) : len(w, scale),
        ),
      ),
    [`${name}-outset`]: (_, style, scale) =>
      shortest(
        style[field].outset.map((o) =>
          typeof o !== 'number' ? num(o.times) : px(o, scale),
        ),
      ),
    [`${name}-repeat`]: (_, style) => pair(...style[field].repeat),
  };
}

const SHORTHANDS: Record<string, Composer> = {
  'border-image': (all) =>
    all['border-image-source'] === ''
      ? ''
      : borderImageText(
          all['border-image-source'],
          all['border-image-slice'],
          all['border-image-width'],
          all['border-image-outset'] === '0px'
            ? '0'
            : all['border-image-outset'],
          all['border-image-repeat'],
        ),
  // CSS Overflow 4's line clamp and flow-relative overflow, which no box
  // reads from here and few pages ask for, composed as they are read
  // rather than kept in every record
  'overflow-block': (all, style) =>
    all[style.writingMode === 'horizontal-tb' ? 'overflow-y' : 'overflow-x'],
  'overflow-inline': (all, style) =>
    all[style.writingMode === 'horizontal-tb' ? 'overflow-x' : 'overflow-y'],
  // and what a scroll does past an edge, of an axis by the same turn and
  // of both, which two that say the same say once (CSS Overscroll
  // Behavior 1, 3)
  'overscroll-behavior-block': (all, style) =>
    all[
      style.writingMode === 'horizontal-tb'
        ? 'overscroll-behavior-y'
        : 'overscroll-behavior-x'
    ],
  'overscroll-behavior-inline': (all, style) =>
    all[
      style.writingMode === 'horizontal-tb'
        ? 'overscroll-behavior-x'
        : 'overscroll-behavior-y'
    ],
  'overscroll-behavior': (all) => {
    const x = all['overscroll-behavior-x'];
    const y = all['overscroll-behavior-y'];
    return x === y ? x : `${x} ${y}`;
  },
  ...Object.fromEntries(
    Object.entries(PAGE_BREAKS).map(([name, { of }]): [string, Composer] => [
      name,
      (all) => pageBreakText(name, all[of]),
    ]),
  ),
  'max-lines': (_, style) => maxLinesText(style),
  'block-ellipsis': (_, style) => style.blockEllipsisText,
  continue: (_, style) => continueText(style),
  'line-clamp': (_, style) => lineClampText(style),
  '-webkit-line-clamp': (_, style) => webkitLineClampText(style),
  ...Object.fromEntries(
    Object.entries(FOUR_SIDES).map(([name, sides]): [string, Composer] => [
      name,
      (all) => shortest(sides.map((side) => all[side])),
    ]),
  ),
  ...Object.fromEntries(
    FLOWS.flatMap((flow): [string, Composer][] => [
      ...['margin', 'padding', 'inset'].map((prop): [string, Composer] => [
        `${prop}-${flow}`,
        (all) => pair(all[`${prop}-${flow}-start`], all[`${prop}-${flow}-end`]),
      ]),
      ...['width', 'style', 'color'].map((part): [string, Composer] => [
        `border-${flow}-${part}`,
        (all) =>
          pair(
            all[`border-${flow}-start-${part}`],
            all[`border-${flow}-end-${part}`],
          ),
      ]),
      [`border-${flow}`, everyEdge([`${flow}-start`, `${flow}-end`])],
      [
        `scroll-margin-${flow}`,
        (_, style, scale) => flowPair(scrollMargins(style, scale), style, flow),
      ],
      [
        `scroll-padding-${flow}`,
        (_, style, scale) =>
          flowPair(scrollPaddings(style, scale), style, flow),
      ],
    ]),
  ),
  ...Object.fromEntries(
    [...SIDES, ...LOGICAL_SIDES].map((side): [string, Composer] => [
      `border-${side}`,
      (all) => edgeText(all, side),
    ]),
  ),
  // what `el.style` composes, from the same strings
  ...Object.fromEntries(
    ['position-try', 'scroll-timeline', 'view-timeline'].map(
      (name): [string, Composer] => [
        name,
        (all) => composeShorthand(name, (part) => all[part] ?? null) ?? '',
      ],
    ),
  ),
  // and here each list is as long as the names, as an animation takes them
  animation: (all) => {
    const count = splitCommas(all['animation-name']).length;
    return (
      composeShorthand('animation', (part) => {
        if (/^animation-(?:timeline|range)/.test(part)) return all[part];
        const list = splitCommas(all[part]);
        const delays = splitCommas(all['animation-delay']);
        return Array.from({ length: count }, (_, i) => {
          const value = list[i % list.length];
          // an `auto` duration computes to `0s`, which is left out where no
          // delay follows it, as the initial one is
          return part === 'animation-duration' &&
            value === '0s' &&
            delays[i % delays.length] === '0s'
            ? 'auto'
            : value;
        }).join(', ');
      }) ?? ''
    );
  },
  border: everyEdge(SIDES),
  'border-radius': (_, style, scale) => radiusText(style, scale),
  // which says two circular corners in three, its two being one ellipse
  '-webkit-border-radius': (_, style, scale) =>
    webkitRadiusText(radiusText(style, scale)),
  'border-spacing': (_, style, scale) =>
    pair(px(style.borderSpacing, scale), px(style.borderSpacingY, scale)),
  'border-shape': (_, style, scale) =>
    borderShapeText(style.borderShape, scale),
  'corner-shape': (_, style) =>
    shortest(style.cornerShape.map(cornerShapeText)),
  // and each corner's, in `border-radius`'s order, which a `border-shape`
  // leaves as they were, drawing none of them (CSS Borders 4, 7)
  'corner-top-left-shape': (_, style) => cornerShapeText(style.cornerShape[0]),
  'corner-top-right-shape': (_, style) => cornerShapeText(style.cornerShape[1]),
  'corner-bottom-right-shape': (_, style) =>
    cornerShapeText(style.cornerShape[2]),
  'corner-bottom-left-shape': (_, style) =>
    cornerShapeText(style.cornerShape[3]),
  // and a side's two, one where they are the same (3.9.1), a logical side's
  // by the writing mode and the direction
  'corner-top-shape': (_, style) => cornerPair(style, 0, 1),
  'corner-right-shape': (_, style) => cornerPair(style, 1, 2),
  'corner-bottom-shape': (_, style) => cornerPair(style, 3, 2),
  'corner-left-shape': (_, style) => cornerPair(style, 0, 3),
  'corner-block-start-shape': (_, style) =>
    cornerPair(
      style,
      cornerAt(style, 'start', 'start'),
      cornerAt(style, 'start', 'end'),
    ),
  'corner-block-end-shape': (_, style) =>
    cornerPair(
      style,
      cornerAt(style, 'end', 'start'),
      cornerAt(style, 'end', 'end'),
    ),
  'corner-inline-start-shape': (_, style) =>
    cornerPair(
      style,
      cornerAt(style, 'start', 'start'),
      cornerAt(style, 'end', 'start'),
    ),
  'corner-inline-end-shape': (_, style) =>
    cornerPair(
      style,
      cornerAt(style, 'start', 'end'),
      cornerAt(style, 'end', 'end'),
    ),
  outline: (all) =>
    `${all['outline-width']} ${all['outline-style']} ${all['outline-color']}`,
  'scroll-margin': (_, style, scale) => shortest(scrollMargins(style, scale)),
  'scroll-padding': (_, style, scale) => shortest(scrollPaddings(style, scale)),
  background: backgroundText,
  // Longhands read as the shorthands are, by name and composed as they are
  // read, which keeps them out of the record every read makes: a page
  // seldom asks for them, and a test of CSS UI 4's list writes back what it
  // reads of each, where '' set nothing and kept a control's native look.
  // They are no item of the list a page walks, which a browser's has.
  'background-attachment': (all, style) =>
    eachLayer(all, style.backgroundAttachments, style.backgroundAttachment),
  // the first layer's `text`, with its `border-area` where it has one, and
  // the rest of the list as it is (CSS Backgrounds 4, 2.1)
  'background-clip': (all, style) => {
    const clips = eachLayer(all, style.backgroundClips, style.backgroundClip);
    if (!style.backgroundClipText) return clips;
    const [first, ...rest] = clips.split(', ');
    const text = first === 'border-area' ? 'border-area text' : 'text';
    return [text, ...rest].join(', ');
  },
  'background-origin': (all, style) =>
    eachLayer(all, style.backgroundOrigins, style.backgroundOrigin),
  'background-repeat': (all, style) =>
    eachLayer(all, style.backgroundRepeats, style.backgroundRepeat, repeatText),
  // a width with no height reads with its `auto`, as the property's own
  // grammar keeps both (CSS Backgrounds 3, 3.9)
  'background-size': (all, style, scale) =>
    eachLayer(all, style.backgroundSizes, style.backgroundSize, (size) =>
      backgroundSizeText(size, scale),
    ),
  'background-position': (all, style, scale) =>
    eachLayer(
      all,
      style.backgroundPositions,
      positionOf(style),
      ([x, y]) => `${len(x, scale)} ${len(y, scale)}`,
    ),
  // each axis as long as it was written, which the list of pairs is not
  // where the other was given more (`positionCountsOf`)
  'background-position-x': (all, style, scale) =>
    eachLayer(all, axisList(style, 0), positionOf(style), ([x]) =>
      len(x, scale),
    ),
  'background-position-y': (all, style, scale) =>
    eachLayer(all, axisList(style, 1), positionOf(style), ([, y]) =>
      len(y, scale),
    ),
  // a mask layer's longhands (CSS Masking 1, 7), a value a layer, composed
  // as a background's are
  'mask-image': (_, style) =>
    style.mask.imageTexts
      .map((text) => (text === null ? 'none' : backgroundImageText(text)))
      .join(', '),
  'mask-repeat': (_, style) => style.mask.repeats.map(repeatText).join(', '),
  // with its height, `auto` too, as Chrome writes a mask's and not a
  // background's
  'mask-size': (_, style, scale) =>
    style.mask.sizes
      .map((size) => {
        const text = backgroundSizeText(size, scale);
        return /^\S+$/.test(text) && !/^(?:auto|cover|contain)$/.test(text)
          ? `${text} auto`
          : text;
      })
      .join(', '),
  'mask-position': (_, style, scale) =>
    style.mask.positions
      .map(([x, y]) => `${len(x, scale)} ${len(y, scale)}`)
      .join(', '),
  mask: (_, style, scale) => maskText(style, scale),
  'mask-origin': (_, style) => style.mask.origins.join(', '),
  'mask-clip': (_, style) => style.mask.clips.join(', '),
  'mask-composite': (_, style) => style.mask.composites.join(', '),
  'mask-mode': (_, style) => style.mask.modes.join(', '),
  // a URL as it was resolved, anything else, a gradient say, as
  // `background-image` reads one (`backgroundImageText`)
  ...borderImageReads('border-image', 'borderImage'),
  ...borderImageReads('mask-border', 'maskBorder'),
  'mask-border-mode': (_, style) => style.maskBorder.mode ?? 'alpha',
  ...Object.fromEntries(
    LOGICAL_CORNERS.map((corner, i): [string, Composer] => [
      `border-${corner}-radius`,
      (all, style) => all[physicalCorner(style, i)],
    ]),
  ),
  // what is not initial, as `el.style` writes it
  'list-style': (all, style) =>
    listStyleText({
      position: style.listStylePosition,
      image: listImageText(style),
      type: all['list-style-type'],
    }),
  gap: (all) => pair(all['row-gap'], all['column-gap']),
  'contain-intrinsic-size': (all) =>
    pair(all['contain-intrinsic-width'], all['contain-intrinsic-height']),
  'grid-gap': (all) => pair(all['row-gap'], all['column-gap']),
  flex: (all) =>
    `${all['flex-grow']} ${all['flex-shrink']} ${all['flex-basis']}`,
  'flex-flow': (all) => `${all['flex-direction']} ${all['flex-wrap']}`,
  'place-content': (all) => pair(all['align-content'], all['justify-content']),
  'place-items': (all) => pair(all['align-items'], all['justify-items']),
  'place-self': (all) => pair(all['align-self'], all['justify-self']),
  'grid-row': (_, style) => gridAxisText(style.gridRowStart, style.gridRowEnd),
  'grid-column': (_, style) =>
    gridAxisText(style.gridColumnStart, style.gridColumnEnd),
  'grid-area': (_, style) => gridAreaText(style),
  // and the longhands a style holds that a page seldom reads, composed as
  // they are read (the background longhands' comment above says why)
  'grid-row-start': (_, style) => lineText(style.gridRowStart),
  'grid-row-end': (_, style) => lineText(style.gridRowEnd),
  'grid-column-start': (_, style) => lineText(style.gridColumnStart),
  'grid-column-end': (_, style) => lineText(style.gridColumnEnd),
  'grid-auto-rows': (_, style, scale) =>
    autoTracksText(style.gridAutoRowsWritten, scale),
  'grid-auto-columns': (_, style, scale) =>
    autoTracksText(style.gridAutoColumnsWritten, scale),
  'grid-template-areas': (_, style) => areasText(style.gridAreas),
  'grid-template': (all, style, scale) => gridTemplateText(all, style, scale),
  'grid-row-gap': (all) => all['row-gap'],
  'grid-column-gap': (all) => all['column-gap'],
  filter: (_, style, scale) => filterText(style.filter, style, scale),
  'backdrop-filter': (_, style, scale) =>
    filterText(style.backdropFilter, style, scale),
  content: (_, style) => contentText(style.content),
  'counter-reset': (_, style) => countersText(style.counterReset),
  'counter-increment': (_, style) => countersText(style.counterIncrement),
  'counter-set': (_, style) => countersText(style.counterSet),
  quotes: (_, style) =>
    typeof style.quotes === 'string'
      ? style.quotes
      : matchesParent(style.quotes)
        ? 'match-parent'
        : style.quotes.map(stringText).join(' '),
  'overflow-wrap': (_, style) => style.overflowWrap,
  'word-wrap': (_, style) => style.overflowWrap,
  'white-space-collapse': (_, style) =>
    style.breakSpaces &&
    (style.whiteSpace === 'pre' || style.whiteSpace === 'pre-wrap')
      ? 'break-spaces'
      : style.whiteSpace === 'pre' || style.whiteSpace === 'pre-wrap'
        ? 'preserve'
        : style.whiteSpace === 'pre-line'
          ? 'preserve-breaks'
          : 'collapse',
  'font-kerning': (_, style) =>
    style.fontKerning === 'kern=1'
      ? 'normal'
      : style.fontKerning === 'kern=0'
        ? 'none'
        : 'auto',
  'font-feature-settings': (_, style) =>
    featureSettingsText(style.fontFeatureSettings),
  'font-variant-ligatures': (_, style) =>
    fontVariantPartText(style, 'ligatures'),
  'font-variant-caps': (_, style) => fontVariantPartText(style, 'caps'),
  'font-variant-numeric': (_, style) => fontVariantPartText(style, 'numeric'),
  'font-variant-position': (_, style) => fontVariantPartText(style, 'position'),
  // the longhands `font` sets that no text is set by here, at what they
  // computed to (`unsaidText`) or their initial values
  'font-variant-east-asian': (_, style) =>
    style.fontUnsaidText['font-variant-east-asian'] ?? 'normal',
  'font-variant-alternates': (_, style) =>
    style.fontUnsaidText['font-variant-alternates'] ?? 'normal',
  'font-variant-emoji': (_, style) =>
    style.fontUnsaidText['font-variant-emoji'] ?? 'normal',
  // from what the text is set by, where a `from-font` has come to the
  // font's own aspect (`Cascade._settleAdjust`)
  'font-size-adjust': (_, style) => {
    const adjust = style.fontSizeAdjust;
    if (!adjust) return 'none';
    const said =
      typeof adjust.value === 'number' ? num(adjust.value) : 'from-font';
    return adjust.metric === 'ex-height' ? said : `${adjust.metric} ${said}`;
  },
  'font-variation-settings': (_, style) => variationSettingsText(style),
  'font-optical-sizing': (_, style) =>
    style.fontUnsaidText['font-optical-sizing'] ?? 'auto',
  'font-language-override': (_, style) =>
    style.fontUnsaidText['font-language-override'] ?? 'normal',
  'list-style-image': (_, style) => listImageText(style),
  'touch-action': (_, style) => style.touchActionText,
  appearance: (_, style) => style.appearanceText,
  'scrollbar-color': (_, style) =>
    style.scrollbarThumbColor === null || style.scrollbarTrackColor === null
      ? 'auto'
      : `${cssomColor(style.scrollbarThumbColor, null, style.color, style.colorSource)} ${cssomColor(style.scrollbarTrackColor, null, style.color, style.colorSource)}`,
  'grid-lanes': (all, style) => lanesText(all, style),
  columns: (all, style, scale) => {
    // none of them says `column-wrap`, which the shorthand sets back
    if (all['column-wrap'] !== 'auto') return '';
    const head =
      [
        style.columnWidth === null ? '' : px(style.columnWidth, scale),
        style.columnCount === null ? '' : String(style.columnCount),
      ]
        .filter(Boolean)
        .join(' ') || 'auto';
    const height = all['column-height'];
    return height === 'auto' ? head : `${head} / ${height}`;
  },
  // each kind whose longhand is `auto`, in the order CSS Fonts 4, 7.6
  // lists them, and `oblique-only` for the style's own
  'font-synthesis': (all) => {
    const words: string[] = [];
    if (all['font-synthesis-weight'] === 'auto') words.push('weight');
    const style = all['font-synthesis-style'];
    if (style === 'auto') words.push('style');
    else if (style === 'oblique-only') words.push('oblique-only');
    if (all['font-synthesis-small-caps'] === 'auto') words.push('small-caps');
    if (all['font-synthesis-position'] === 'auto') words.push('position');
    return words.join(' ') || 'none';
  },
  'column-rule-break': (_, style) => style.columnRule.break,
  'row-rule-break': (_, style) => style.rowRule.break,
  'column-rule-visibility-items': (_, style) => style.columnRule.visibility,
  'row-rule-visibility-items': (_, style) => style.rowRule.visibility,
  transition: (_, style) => transitionText(style),
  'animation-range': (_, style, scale) => {
    const starts = style.animationRangeStart;
    const ends = style.animationRangeEnd;
    return starts.length === ends.length
      ? starts.map((e, i) => animationRangeText(e, ends[i], scale)).join(', ')
      : '';
  },
  container: (all) =>
    all['container-type'] === 'normal'
      ? all['container-name']
      : `${all['container-name']} / ${all['container-type']}`,
  'text-box': (_, style) => textBoxText(style.textBoxTrim, style.textBoxEdge),
  // read as the shorthands are too, though two are longhands, for the
  // record's sake (`fastRecord`)
  '-webkit-text-stroke-width': (_, style, scale) =>
    px(style.textStrokeWidth, scale),
  '-webkit-text-stroke-color': (_, style) => textStrokeColorText(style),
  '-webkit-text-stroke': (_, style, scale) =>
    `${px(style.textStrokeWidth, scale)} ${textStrokeColorText(style)}`,
  // its style and its colour, each as it computes (CSS Text Decoration 3,
  // 3.3)
  'text-emphasis': (_, style) => {
    const mark = emphasisStyleText(
      passiveValue(style.passiveInherited, 'text-emphasis-style'),
      style,
    );
    const said = parseColor(
      passiveValue(style.passiveInherited, 'text-emphasis-color'),
    );
    return `${mark} ${cssomColor(said ?? 'currentColor', null, style.color, style.colorSource)}`;
  },
  // three longhands read as the shorthands are, since the record has as
  // many keys added by name as it can take and stay a fast object
  'line-break': (_, style) =>
    style.lineBreakAnywhere ? 'anywhere' : style.lineBreak,
  'text-wrap-mode': (_, style) =>
    style.whiteSpace === 'nowrap' || style.whiteSpace === 'pre'
      ? 'nowrap'
      : 'wrap',
  'text-wrap-style': (_, style) => style.textWrapStyle,
  'text-wrap': (_, style) => {
    const nowrap = style.whiteSpace === 'nowrap' || style.whiteSpace === 'pre';
    const kind = style.textWrapStyle;
    if (kind === 'auto') return nowrap ? 'nowrap' : 'wrap';
    return nowrap ? `nowrap ${kind}` : kind;
  },
};

for (const [name, axis, slot] of RULE_INSET_LONGHANDS) {
  SHORTHANDS[name] = (_, style, scale) => {
    const inset = (axis ? style.rowRule : style.columnRule).inset[slot];
    return inset === 'join' ? 'overlap-join' : len(inset, scale);
  };
}
// a logical corner's shape, by the writing mode and the direction
for (const block of ['start', 'end'] as const) {
  for (const inline of ['start', 'end'] as const) {
    SHORTHANDS[`corner-${block}-${inline}-shape`] = (_, style) =>
      cornerShapeText(style.cornerShape[cornerAt(style, block, inline)]);
  }
}
for (const name of CORNER_SIDE_NAMES) {
  SHORTHANDS[name] = (all) => cornerSideComposed(name, (n) => all[n] ?? null)!;
}
for (const name of GAP_RULE_SHORTHANDS) {
  SHORTHANDS[name] = (all) => gapRuleComposed(name, (n) => all[n] ?? null)!;
}

/**
 * What a record of `cssomAt`'s inherits: each shorthand as a getter. A page
 * that reads `display` pays for no shorthand, where a hundred more strings in
 * every record would be half as much again on a read Apple's pages make tens
 * of thousands of times a load. So `JSON.stringify` and `Object.keys` see the
 * longhands, and a read by name sees the shorthands too.
 */
const COMPOSED: object = Object.create(
  null,
  Object.fromEntries([
    ...Object.entries(SHORTHANDS).map(([name, compose]) => [
      name,
      {
        get(this: Longhands): string {
          const [style, scale] = this[READ_FROM];
          return compose(this, style, scale);
        },
      },
    ]),
    // and what is held and read back and nothing here draws yet, at what
    // its record has or its initial value (`passive-properties.ts`): read
    // as a shorthand is, since thirty keys more in the record would make
    // it a dictionary
    ...PASSIVE_NAMES.map((name) => [
      name,
      {
        get(this: Longhands): string {
          const [style, scale] = this[READ_FROM];
          // the two with a field of their own, which an animation of
          // `columns` runs and the record knows nothing of
          if (name === 'column-wrap') return style.columnWrap;
          if (name === 'column-height') {
            return style.columnHeight === null
              ? 'auto'
              : px(style.columnHeight, scale);
          }
          const value = passiveValue(
            PASSIVE[name].inherited ? style.passiveInherited : style.passive,
            name,
          );
          if (name === 'text-emphasis-style') {
            return emphasisStyleText(value, style);
          }
          // a colour computes to one, which reads as `rgb()` as every
          // colour field does (`cssomColor`): `accent-color: black` is
          // `rgb(0, 0, 0)`
          if (PASSIVE_COLORS.has(name) && value !== 'auto') {
            const parsed = parseColor(value);
            if (parsed !== null) {
              return cssomColor(parsed, value, style.color, style.colorSource);
            }
          }
          if (name === 'offset-rotate') {
            return value.replace(/[\d.e+-]+(?=deg$)/, (d) => num(Number(d)));
          }
          return value;
        },
      },
    ]),
  ]),
);

/** The shorthands a computed style answers by name, and that are no item of
 *  its list, which is of longhands: a page that copies a style item by item,
 *  as html2canvas does, would set them over those. */
export const SHORTHAND_NAMES: readonly string[] = Object.keys(SHORTHANDS);

/** What a computed style answers by name and composes as it is read: its
 *  shorthands, and the passive properties, which a page's realm asks for
 *  with them. */
export const COMPOSED_NAMES: readonly string[] = [
  ...SHORTHAND_NAMES,
  ...PASSIVE_NAMES,
];

/** The passive properties a computed style's list has beside what its record
 *  holds: longhands, as every browser lists them, though a page's realm asks
 *  for their values only as it reads one. */
export const LISTED_PASSIVE: readonly string[] = PASSIVE_NAMES.filter(
  (name) => BROWSER_PROPERTIES.includes(name) && !(name in SHORTHANDS),
);

/** A record's shorthands as they compose, all of them, for a page's realm. */
export function cssomShorthands(
  all: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of COMPOSED_NAMES) out[name] = all[name];
  return out;
}

/**
 * `contain` as it computes (CSS Containment 2, 3): what the declaration
 * set, without what `content-visibility` brings, which is no part of its
 * value. `strict` and `content` where the bits are theirs, and otherwise
 * the keywords in the grammar's order, as all three engines write them.
 */
function containText(bits: number): string {
  const all = CONTAIN_LAYOUT | CONTAIN_STYLE | CONTAIN_PAINT;
  if (bits === 0) return 'none';
  if (bits === (all | CONTAIN_SIZE)) return 'strict';
  if (bits === all) return 'content';
  const words: string[] = [];
  if (bits & CONTAIN_SIZE) words.push('size');
  if (bits & CONTAIN_INLINE_SIZE) words.push('inline-size');
  if (bits & CONTAIN_LAYOUT) words.push('layout');
  if (bits & CONTAIN_STYLE) words.push('style');
  if (bits & CONTAIN_PAINT) words.push('paint');
  return words.join(' ');
}

/** A length and a percentage added to it, as a computed value is written
 *  (CSS Values 4, 10.12): the length alone, the percentage alone where the
 *  length is nothing, else a `calc()` of the percentage first. */
function lengthPercentText(length: number, pct: number, scale: number): string {
  if (!pct) return px(length, scale);
  const percent = `${Number(pct.toFixed(6))}%`;
  if (!length) return percent;
  const tail = px(Math.abs(length), scale);
  return `calc(${percent} ${length < 0 ? '-' : '+'} ${tail})`;
}

/** A computed `-webkit-text-stroke-color`. */
function textStrokeColorText(style: ComputedStyle): string {
  return cssomColor(
    style.textStrokeColor ?? 'currentColor',
    null,
    style.color,
    style.colorSource,
  );
}

/** A computed `alignment-baseline`. */
function alignmentBaselineText(style: ComputedStyle): string {
  const to = style.alignmentBaseline;
  return to === 'box-middle' ? 'middle' : to;
}

/** A computed `baseline-shift`. */
function baselineShiftText(style: ComputedStyle, scale: number): string {
  const shift = style.baselineShift;
  return typeof shift === 'string' ? shift : len(shift, scale);
}

/** `vertical-align`, a shorthand of three longhands, each left out at its
 *  initial value (CSS Inline 3, 4.2). */
function verticalAlignText(style: ComputedStyle, scale: number): string {
  if (onBaseline(style) && !style.passive['baseline-source']) return 'baseline';
  const source = passiveValue(style.passive, 'baseline-source');
  const parts: string[] = [];
  if (source !== 'auto') parts.push(source);
  if (style.alignmentBaseline !== 'baseline') {
    parts.push(alignmentBaselineText(style));
  }
  if (style.baselineShift !== 0) parts.push(baselineShiftText(style, scale));
  return parts.join(' ') || 'baseline';
}
