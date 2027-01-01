// What a computed value is part of the way to another (CSS Values 4, 3;
// CSS Transforms 1 and 2, 9; CSS Color 4, 12): the values an animation
// passes through between two frames.
//
// It works on computed styles, field by field, so that a length is the
// device pixels or the percentage it came to, whatever unit a frame wrote
// it in, and a colour is the one `parseColor` read. A number goes the
// straight way, a length that is a percentage at one end and pixels at the
// other is a percentage with pixels added (`Pct.px`), and a colour mixes
// in premultiplied sRGB, as a gradient's stops do (`blend`). Two
// `transform` lists go function by function where their functions are
// alike — which is why each keeps what it was (`Primitive`) — and the rest
// of them as matrices, taken apart into a translation, a turn, a scale and
// a skew and put together again: in space where either is out of the
// plane, the turn as a quaternion the short way round
// (`interpolateMatrix4`). `translate` and `scale` go by their values, a
// depth with them, and `rotate` as a `rotate3d()` of a list goes. What none
// of that reads goes over at the half-way point, as CSS has a discrete
// value go.

import {
  blend,
  clippedColor,
  inOklab,
  mixInOklab,
  rgbaOf,
  rgbaUnclipped,
} from './color.js';
import { madeSize } from './calc-size.js';
import { accumulateFilters, interpolateFilters } from './filter.js';
import { isAutoInset } from './decoration-inset.js';
import type { AutoInset } from './decoration-inset.js';
import type { FilterFunction } from './filter.js';
import type {
  BoxShadow,
  BorderShape,
  BorderShapePart,
  ClipPath,
  ComputedStyle,
  CornerShapes,
  GapRule,
  GridTemplate,
  GridTrack,
  SizeOf,
  WrittenPart,
  WrittenTrack,
} from './style.js';
import { insetEdges } from './basic-shape.js';
import type { ShapeCommand, ShapeFunction } from './shape-function.js';
import { halfCorner, shapeAtHalfCorner } from './corner-shape.js';
import { firstOf, single } from './gap-rule.js';
import type { RuleList } from './gap-rule.js';
import {
  IDENTITY,
  multiply,
  primitive,
  rotation,
  solidOf,
  turnAbout,
} from './transform.js';
import type {
  Axis,
  Matrix,
  Primitive,
  TransformFunction,
  Turn,
} from './transform.js';
import {
  IDENTITY4,
  flatten4,
  accumulateMatrix4,
  betweenMatrices4,
  isPlanar,
  multiply4,
  slerpQuaternions,
} from './transform3d.js';
import type { Mat4 } from './transform3d.js';
import { snapBorderWidth } from './values.js';
import type { Len, Pct } from './values.js';
import { addPassive, mixPassive } from './passive-mix.js';
import type { ShapeMix } from './passive-mix.js';
import {
  NOUGHT_PERCENT,
  OUTLINE_INSET,
  clipAsShape,
  computedShapeOf,
  shapeAsClip,
  snapOffset,
} from './style.js';
import { shapeOutsideText } from '../computed.js';

/**
 * The value of the computed style field `key` that is `q` of the way from
 * `a` to `b` — 0 is `a`, 1 is `b`, and an easing that overshoots goes past
 * either — or undefined where the two cannot be interpolated, and the
 * property they belong to goes over at the half-way point (`discrete`).
 */
export function interpolateField(
  key: string,
  a: unknown,
  b: unknown,
  q: number,
): unknown {
  // `auto` runs as its length beside a length, at either end as well
  if (key === 'textDecorationInset') return interpolateInsets(a, b, q);
  // `none` beside a list is that list's functions at nothing, at either end
  // as well, so `contrast(0)` run to `none` is `contrast(1)` at its end
  // (Filter Effects 1, 10.4), and a shorter list has the longer's at nothing
  if (
    (key === 'filter' || key === 'backdropFilter') &&
    (q === 0 || q === 1) &&
    ((a as unknown[] | null)?.length ?? 0) !==
      ((b as unknown[] | null)?.length ?? 0)
  ) {
    const list = interpolateFilters(
      a as FilterFunction[] | null,
      b as FilterFunction[] | null,
      q,
      mix,
    );
    if (list !== undefined) return list;
  }
  // and a shorter list of shadows has shadows of nothing for the longer's, at
  // its end as anywhere (CSS Backgrounds 3, 7.2; WPT's box-shadow-
  // interpolation and box-shadow-composition)
  if (key === 'boxShadow' && (q === 0 || q === 1)) {
    const [from, to] = [a, b] as (readonly BoxShadow[] | null)[];
    if ((from?.length ?? 0) !== (to?.length ?? 0)) {
      return interpolateShadows(from, to, q) ?? (q ? b : a);
    }
  }
  // a repeatable list is repeated to the length both divide at its ends
  // too, where an animation between two of other lengths is at either
  if (key === 'backgroundPositions') {
    return repeatedLists(a, b, (x, y) => mix(x, y, q));
  }
  if (key === 'backgroundSizes') {
    return repeatedLists(a, b, (x, y) => sizeInRange(mix(x, y, q)));
  }
  // a colour that is no legacy sRGB colour, which `colorEnd` hands over
  // as an `oklab()`, runs in Oklab, and is one at either end as well (CSS
  // Color 4, 12.4)
  if (
    typeof a === 'string' &&
    typeof b === 'string' &&
    (inOklab(a) || inOklab(b))
  ) {
    return mixInOklab(a, b, q) ?? undefined;
  }
  // a ratio runs as a number over 1, which it is at either end as well,
  // and one that cannot run goes over as any value does
  if (key === 'aspectRatio' || key === 'aspectRatioWritten') {
    return (
      interpolateRatios(key, a, b, q) ??
      (q === 0 || same(a, b) ? a : q === 1 ? b : undefined)
    );
  }
  if (same(a, b)) return a;
  // a mask's positions are such a list, in the one field its layers are
  if (key === 'mask') return maskPositions(a, b, (x, y) => mix(x, y, q));
  // a border image's width run between a length and a percentage is a sum
  // of both at either end as well; one that cannot run is its end
  if ((key === 'borderImage' || key === 'maskBorder') && (q === 0 || q === 1)) {
    return interpolateBorderImage(a, b, q) ?? (q === 0 ? a : b);
  }
  // a `stretch()` of a length run to one of a percentage is one of a sum
  const stretches =
    (a as SizeOf | null)?.stretch !== undefined &&
    (b as SizeOf | null)?.stretch !== undefined;
  if (!MIXED_AT_ENDS.has(key) && !stretches && !addedAtEnd(key, a, b)) {
    if (q === 0) return a;
    if (q === 1) return b;
  }
  if (DISCRETE_RECORDS.has(key)) return undefined;
  switch (key) {
    // the offset properties a passive record keeps, an entry at a time
    // (`passive-mix.ts`)
    case 'passive':
    case 'passiveInherited':
      return mixPassive(
        a as Record<string, string> | undefined,
        b as Record<string, string> | undefined,
        q,
        mixOffsetShapes,
      );
    // `normal` is an oblique of nought, and runs to an oblique as one, the
    // angle beside it doing the running; `italic` goes over at the half
    // (CSS Fonts 4, 2.4)
    case 'fontStyle':
      return (a === 'normal' && b === 'oblique') ||
        (a === 'oblique' && b === 'normal')
        ? 'oblique'
        : undefined;
    // an oblique that says no angle is 14deg, and one past either end of
    // its range, as an easing that overshoots takes it, stops there
    case 'fontStyleAngle': {
      const from = (a ?? OBLIQUE) as number;
      const to = (b ?? OBLIQUE) as number;
      return clamp(from + (to - from) * q, -90, 90);
    }
    // a weight is from 1 to 1000, as an easing that overshoots or a sum
    // takes one (CSS Fonts 4, 2.2.1)
    case 'fontWeight': {
      const weight = mix(a, b, q);
      return typeof weight === 'number' ? clamp(weight, 1, 1000) : weight;
    }
    case 'visibility':
      // visible all the way between, where either end is, and the nearer
      // end past either and at either: `collapse` as `hidden` does (CSS
      // Web Animations 1, "visibility"; WPT's visibility-interpolation)
      if (a !== 'visible' && b !== 'visible') return undefined;
      return q < 0 ? a : q > 1 ? b : 'visible';
    case 'textDecorationThicknessPct':
      // `from-font` is no percentage, and runs to nothing (`THICKNESS_FROM_FONT`)
      if (a === -1 || b === -1) return q === 0 ? a : q === 1 ? b : undefined;
      return mixShares(a, b, q);
    case 'textUnderlineOffsetPct':
    case 'letterSpacingPct':
    case 'wordSpacingPct':
      return mixShares(a, b, q);
    // a pen is no thinner than nothing
    case 'textStrokeWidth':
      return typeof a === 'number' && typeof b === 'number'
        ? Math.max(0, a + (b - a) * q)
        : undefined;
    case 'opacity':
      return typeof a === 'number' && typeof b === 'number'
        ? clamp(a + (b - a) * q, 0, 1)
        : undefined;
    // snapped as the length it comes to is where it is declared, and
    // `inset` is no length (csswg-drafts#12906)
    case 'outlineOffset':
      if (a === OUTLINE_INSET || b === OUTLINE_INSET) return undefined;
      return typeof a === 'number' && typeof b === 'number'
        ? snapOffset(a + (b - a) * q)
        : undefined;
    case 'zoom': {
      // one of nothing or less is `normal`, as every engine has `zoom: 0`
      // (CSS Viewport 1, 3; WPT's zoom-interpolation)
      const zoom = mix(a, b, q);
      return typeof zoom === 'number' && !(zoom > 0) ? 1 : zoom;
    }
    case 'fontSizeAdjust': {
      const adjust = mix(a, b, q) as { value?: unknown } | null | undefined;
      return adjust && typeof adjust.value === 'number' && adjust.value < 0
        ? { ...adjust, value: 0 }
        : adjust;
    }
    case 'widthSize':
    case 'heightSize':
    case 'minWidthSize':
    case 'maxWidthSize':
    case 'minHeightSize':
    case 'maxHeightSize':
    case 'flexBasisSize':
      return mixSizes(a as SizeOf | null, b as SizeOf | null, q);
    case 'filter':
    case 'backdropFilter': {
      // an amount past the ends of its range, as an easing that overshoots
      // takes one, stops at them (CSS Filter Effects 1, 13)
      const list = interpolateFilters(
        a as FilterFunction[] | null,
        b as FilterFunction[] | null,
        q,
        mix,
      );
      return list ? list.map(inRange) : list;
    }
    case 'borderImage':
    case 'maskBorder':
      return interpolateBorderImage(a, b, q);
    case 'backgroundSize':
      return sizeInRange(mix(a, b, q));
    case 'columnRule':
    case 'rowRule':
      return interpolateGapRule(
        a as GapRule,
        b as GapRule,
        (x, y) => mix(x, y, q),
        true,
      );
    case 'transform':
      return interpolateTransforms(
        a as TransformFunction[] | null,
        b as TransformFunction[] | null,
        q,
      );
    // `none` at one end is the other's at nothing (CSS Transforms 2, 5):
    // a move by nothing, a turn of none, a scale by one, in depth as well
    case 'translate':
      return mix(a ?? NO_MOVE, b ?? NO_MOVE, q);
    case 'rotate':
      return interpolateRotate(a as Turn | null, b as Turn | null, q);
    case 'scale':
      return mix(a ?? NO_SCALE, b ?? NO_SCALE, q);
    // a distance is no shorter than nothing, as an easing that overshoots
    // takes one (CSS Transforms 2, 7.1: negative values are invalid)
    case 'perspective':
      return typeof a === 'number' && typeof b === 'number'
        ? Math.max(0, a + (b - a) * q)
        : undefined;
    case 'boxShadow':
    case 'textShadow':
      return interpolateShadows(
        a as readonly BoxShadow[] | null,
        b as readonly BoxShadow[] | null,
        q,
      );
    case 'cornerShape':
      return interpolateCornerShapes(a as CornerShapes, b as CornerShapes, q);
    case 'clipPath': {
      // where a circle is said where either end said it, as `shapeOutside`
      if (!a || !b || typeof a !== 'object' || typeof b !== 'object') {
        return interpolateClipPaths(
          a as ClipPath | null,
          b as ClipPath | null,
          q,
        );
      }
      const { atGiven: givenX, ...x } = a as ClipPath;
      const { atGiven: givenY, ...y } = b as ClipPath;
      const out = interpolateClipPaths(x, y, q) as ClipPath | undefined;
      return out && givenX === false && givenY === false
        ? { ...out, atGiven: false }
        : out;
    }
    // each shape as a `clip-path`'s goes, in one box at both ends
    case 'borderShape':
      return interpolateBorderShapes(
        a as BorderShape | null,
        b as BorderShape | null,
        q,
      );
    // a shape as `clip-path`'s goes, an image over at the middle, and
    // where a circle is said where either end said it
    case 'shapeOutside': {
      if (!a || !b || typeof a !== 'object' || typeof b !== 'object') {
        return undefined;
      }
      // without it, since a field of nothing runs to nothing (`mix`)
      const { atGiven: givenX, ...x } = a as ClipPath;
      const { atGiven: givenY, ...y } = b as ClipPath;
      const out = interpolateClipPaths(x, y, q) as ClipPath | undefined;
      return out && { ...out, atGiven: !!(givenX || givenY) };
    }
    case 'shapeImageThreshold':
      return typeof a === 'number' && typeof b === 'number'
        ? clamp(a + (b - a) * q, 0, 1)
        : undefined;
    // no less than nothing (CSS Grid 3), where an easing overshoots
    case 'fitTolerance': {
      const len = mix(a, b, q);
      return typeof len === 'number' ? Math.max(0, len) : len;
    }
    case 'gridColumns':
    case 'gridRows':
      return interpolateTemplates(
        a as GridTemplate | null,
        b as GridTemplate | null,
        q,
      );
    // a corner's radius is no less than nothing, as an easing that
    // overshoots takes one (CSS Backgrounds 3, 5.1): a length beside a
    // percentage is held to nothing where it is drawn
    case 'borderRadius':
    case 'borderRadiusY': {
      const radii = mix(a, b, q);
      return Array.isArray(radii)
        ? radii.map((r) =>
            typeof r === 'number'
              ? Math.max(0, r)
              : notBelowNothing('width', r),
          )
        : radii;
    }
    case 'fontSizeBasis':
      // a size part of the way between two is the length it comes to,
      // which no family scales, as Blink has an animated size; and the
      // size runs between its ends whatever they were worked out from,
      // where a field that did not mix would hold the whole property
      return 'absolute';
  }
  const value = mix(a, b, q);
  if (typeof value !== 'number') return notBelowNothing(key, value);
  if (INTEGERS.has(key)) {
    return Math.max(AT_LEAST_ONE.has(key) ? 1 : -Infinity, Math.round(value));
  }
  // a border's and an outline's width computes to whole device pixels, as
  // it is run as much as where it is declared (CSS Values 4, 6.1.3)
  if (BORDER_WIDTHS.has(key)) return snapBorderWidth(Math.max(0, value));
  return NOT_NEGATIVE.has(key) ? Math.max(0, value) : value;
}

/** A background's size no smaller than nothing, as an easing that overshoots
 *  takes one (CSS Backgrounds 3, 2.9: negative values are invalid; WPT's
 *  background-size-interpolation). */
function sizeInRange(size: unknown): unknown {
  if (!Array.isArray(size)) return size;
  return size.map((side) =>
    typeof side === 'number'
      ? Math.max(0, side)
      : notBelowNothing('width', side),
  );
}

/**
 * A percentage a field of `NOT_NEGATIVE` came to, at no less than nothing,
 * as a length is: an easing that overshoots runs `0%` to `100%` to `0%` at
 * -0.3, where it ran to `-30%` (WPT's css-flexbox flex-basis-interpolation).
 * One with a length beside it is a `calc()`, held to nothing where it is
 * used, as browsers keep one, and stays as it is.
 */
function notBelowNothing(key: string, value: unknown): unknown {
  if (
    NOT_NEGATIVE.has(key) &&
    isRecord(value) &&
    typeof value.pct === 'number' &&
    value.pct < 0 &&
    Object.keys(value).length === 1
  ) {
    return { pct: 0 };
  }
  return value;
}

// --- grid track lists ---------------------------------------------------------

/**
 * Two track lists `q` of the way between (CSS Grid 1, 7.2: "if the list
 * lengths match, by computed value type on each item in the list; discrete
 * otherwise"). They match where they have the same tracks in the same
 * `repeat()`s, of the same counts. Each pair of tracks then runs between
 * its ends where both are lengths, `fr`s or `fit-content()`s of lengths,
 * two `minmax()`s side by side, and goes over at the half-way point where
 * they are not — that track alone. The line names go over at the half-way
 * point, all of them. Undefined for lists that do not match, which go over
 * whole.
 */
function interpolateTemplates(
  a: GridTemplate | null,
  b: GridTemplate | null,
  q: number,
): GridTemplate | undefined {
  if (!a?.written || !b?.written || a.subgrid || b.subgrid) return undefined;
  if (!sameShape(a.written, b.written)) return undefined;
  if (!autoRepeatsRun(a.written, b.written)) return undefined;
  const ta = writtenTracks(a.written);
  const tb = writtenTracks(b.written);
  const mixed = ta.map((track, i) => mixTrack(track, tb[i], q));
  return rebuilt(q < 0.5 ? a : b, mixed);
}

/** A track list with another added onto it (Web Animations 1, 5.4.4): a
 *  track to each track, where the two lists match, as a length onto a
 *  length and an `fr` onto an `fr`, and the one on top where a pair does
 *  not add; the one on top, and its names, where the lists do not match. */
function addTemplates(
  under: GridTemplate | null,
  value: GridTemplate | null,
): GridTemplate | null {
  if (
    !under?.written ||
    !value?.written ||
    under.subgrid ||
    value.subgrid ||
    !sameShape(under.written, value.written)
  ) {
    return value;
  }
  const tu = writtenTracks(under.written);
  const tv = writtenTracks(value.written);
  return rebuilt(
    value,
    tv.map((track, i) => addTrack(tu[i], track)),
  );
}

/** Whether two written track lists have the same tracks in the same
 *  `repeat()`s, whatever names are between them. */
function sameShape(
  a: readonly WrittenPart[],
  b: readonly WrittenPart[],
): boolean {
  const x = a.filter((part) => !('names' in part));
  const y = b.filter((part) => !('names' in part));
  if (x.length !== y.length) return false;
  return x.every((part, i) => {
    const other = y[i];
    if ('repeat' in part) {
      return (
        'repeat' in other &&
        part.repeat === other.repeat &&
        sameShape(part.parts, other.parts)
      );
    }
    return !('repeat' in other);
  });
}

/** Whether each `repeat(auto-fill)` or `repeat(auto-fit)` of two lists of
 *  the same shape runs between its ends, every track of it: one with a
 *  track that only goes over makes the whole list go over, as in every
 *  engine, since its count of tracks turns on their sizes. */
function autoRepeatsRun(
  a: readonly WrittenPart[],
  b: readonly WrittenPart[],
): boolean {
  const x = a.filter((part) => !('names' in part));
  const y = b.filter((part) => !('names' in part));
  return x.every((part, i) => {
    const other = y[i];
    if (!('repeat' in part) || !('repeat' in other)) return true;
    if (typeof part.repeat === 'number') {
      return autoRepeatsRun(part.parts, other.parts);
    }
    const ta = writtenTracks(part.parts);
    const tb = writtenTracks(other.parts);
    return ta.every((track, j) => tracksRun(track, tb[j]));
  });
}

/** Whether a track runs between two ends rather than going over, all of
 *  it (`mixTrack`). */
function tracksRun(a: WrittenTrack, b: WrittenTrack): boolean {
  if (a.form !== b.form) return false;
  if (a.form === 'minmax') {
    return (
      mixSizing(a.track.min, b.track.min, 0.5) !== undefined &&
      mixSizing(a.track.max, b.track.max, 0.5) !== undefined
    );
  }
  const max = mixSizing(a.track.max, b.track.max, 0.5);
  if (max === undefined) return false;
  return Boolean(linear(max)) || same(a.track.min, b.track.min);
}

/** A written list's tracks in order, each `repeat()`'s once. */
function writtenTracks(parts: readonly WrittenPart[]): WrittenTrack[] {
  const out: WrittenTrack[] = [];
  for (const part of parts) {
    if ('names' in part) continue;
    if ('repeat' in part) out.push(...writtenTracks(part.parts));
    else out.push(part);
  }
  return out;
}

/** `side`'s list with its tracks, in order, replaced by `tracks`: its
 *  names and its `repeat()`s, each counted out again into the tracks it
 *  stands for and the auto repetition it is. */
function rebuilt(
  side: GridTemplate,
  tracks: readonly WrittenTrack[],
): GridTemplate {
  let next = 0;
  const swap = (parts: readonly WrittenPart[]): WrittenPart[] =>
    parts.map((part) => {
      if ('names' in part) return part;
      if ('repeat' in part) return { ...part, parts: swap(part.parts) };
      return tracks[next++];
    });
  const written = swap(side.written!);
  const expanded: GridTrack[] = [];
  let repeat = side.repeat;
  for (const part of written) {
    if ('names' in part) continue;
    if (!('repeat' in part)) {
      expanded.push(part.track);
      continue;
    }
    const inner = writtenTracks(part.parts).map((one) => one.track);
    if (typeof part.repeat === 'number') {
      for (let i = 0; i < part.repeat; i += 1) expanded.push(...inner);
    } else if (repeat) {
      repeat = { ...repeat, tracks: inner };
    }
  }
  return { ...side, tracks: expanded, repeat, written };
}

/** A track's size kinds that run between two of them: a length or a
 *  percentage, and an `fr` or a `fit-content()` of one. */
function mixSizing(
  a: GridTrack['max'],
  b: GridTrack['max'],
  q: number,
): GridTrack['max'] | undefined {
  if (same(a, b)) return a;
  const x = linear(a);
  const y = linear(b);
  if (x && y) {
    const out = mix(a, b, q) as Len;
    // a track is no less than nothing
    return typeof out === 'number' ? Math.max(0, out) : out;
  }
  if (isRecord(a) && isRecord(b)) {
    if ('fr' in a && 'fr' in b) {
      return {
        fr: Math.max(
          0,
          (a.fr as number) + ((b.fr as number) - (a.fr as number)) * q,
        ),
      };
    }
    if ('fit' in a && 'fit' in b) {
      const fit = mixSizing(a.fit as Len, b.fit as Len, q);
      return fit === undefined ? undefined : { fit: fit as Len };
    }
  }
  return undefined;
}

/** One track `q` of the way between two written as the same form, or over
 *  at the half-way point (`interpolateTemplates`). */
function mixTrack(a: WrittenTrack, b: WrittenTrack, q: number): WrittenTrack {
  const over = q < 0.5 ? a : b;
  if (a.form !== b.form) return over;
  if (a.form === 'minmax') {
    // each side runs, or goes over, on its own
    const min =
      mixSizing(a.track.min, b.track.min, q) ??
      discrete(a.track.min, b.track.min, q);
    const max =
      mixSizing(a.track.max, b.track.max, q) ??
      discrete(a.track.max, b.track.max, q);
    return { form: 'minmax', track: { min: min as GridTrack['min'], max } };
  }
  const max = mixSizing(a.track.max, b.track.max, q);
  if (max === undefined) return over;
  // a length is its own least size, and anything else's is `auto`
  const min = linear(max) ? (max as GridTrack['min']) : a.track.min;
  if (!same(a.track.min, b.track.min) && !linear(max)) return over;
  return { form: a.form, track: { min, max } };
}

/** A track's sizes added, where they add, and the one on top's where they
 *  do not (`addTemplates`). */
function addSizing(
  under: GridTrack['max'],
  value: GridTrack['max'],
): GridTrack['max'] {
  if (linear(under) && linear(value)) return sum(under, value) as Len;
  if (isRecord(under) && isRecord(value)) {
    if ('fr' in under && 'fr' in value) {
      return { fr: (under.fr as number) + (value.fr as number) };
    }
    if ('fit' in under && 'fit' in value) {
      return { fit: addSizing(under.fit as Len, value.fit as Len) as Len };
    }
  }
  return value;
}

function addTrack(under: WrittenTrack, value: WrittenTrack): WrittenTrack {
  if (under.form !== value.form) return value;
  if (value.form === 'minmax') {
    return {
      form: 'minmax',
      track: {
        min: addSizing(under.track.min, value.track.min) as GridTrack['min'],
        max: addSizing(under.track.max, value.track.max),
      },
    };
  }
  const max = addSizing(under.track.max, value.track.max);
  if (max === value.track.max && !same(under.track.max, value.track.max)) {
    return value;
  }
  return {
    form: value.form,
    track: {
      min: linear(max) ? (max as GridTrack['min']) : value.track.min,
      max,
    },
  };
}

/**
 * Two `text-decoration-inset`s `q` of the way between: `auto` runs as the
 * length it comes to (`autoInset`) where the other end is lengths, so it
 * reads back as that length from the first frame on, and stays `auto` where
 * both are, going over at the half-way point.
 */
function interpolateInsets(a: unknown, b: unknown, q: number): unknown {
  const x = a as readonly [Len, Len] | AutoInset;
  const y = b as readonly [Len, Len] | AutoInset;
  if (isAutoInset(x) && isAutoInset(y)) return q < 0.5 ? x : y;
  const lens = (v: readonly [Len, Len] | AutoInset): readonly [Len, Len] =>
    isAutoInset(v) ? [v.auto, v.auto] : v;
  // mixed at its ends too, where a percentage and a length come to a
  // `calc()` of both, as Chrome reads `10%` run to `auto` back at its end
  return mix(lens(x), lens(y), q);
}

/**
 * Two `clip-path`s `q` of the way between (CSS Shapes 2, 4.3): a `shape()`
 * and a `path()`, or two of either, command by command where their
 * commands are alike — a `path()` read as the `shape()` it is — and as one
 * record of lengths where both are another shape of one kind. Undefined
 * where they cannot be, and the value goes over at the half-way point.
 */
function interpolateBorderShapes(
  a: BorderShape | null,
  b: BorderShape | null,
  q: number,
): BorderShape | undefined {
  if (!a || !b || !a.inner !== !b.inner) return undefined;
  const part = (
    x: BorderShapePart,
    y: BorderShapePart,
  ): BorderShapePart | null => {
    if (x.box !== y.box) return null;
    const clip = (p: BorderShapePart) => shapeAsClip({ ...p, atGiven: true });
    const out = interpolateClipPaths(clip(x), clip(y), q);
    const shape = out ? clipAsShape(out as ClipPath) : null;
    return shape && { shape, box: x.box, atGiven: x.atGiven || y.atGiven };
  };
  const outer = part(a.outer, b.outer);
  const inner = a.inner && b.inner ? part(a.inner, b.inner) : null;
  return outer && (inner || !a.inner) ? { outer, inner } : undefined;
}
function interpolateClipPaths(
  a: ClipPath | null,
  b: ClipPath | null,
  q: number,
): unknown {
  const asShape = (c: ClipPath | null): ShapeFunction | null => {
    const basic = c?.shape === 'basic' ? c.basic : null;
    if (basic?.kind === 'shape') return basic.shape;
    if (basic?.kind === 'path') return basic.asShape;
    return null;
  };
  const x = asShape(a);
  const y = asShape(b);
  if (x && y && a!.box === b!.box) {
    // two `path()`s are the paths they are at either end, and one between
    const path = isPath(a!) && isPath(b!);
    if (path && (q === 0 || q === 1)) return q ? b : a;
    const shape = mixShapes(x, y, q);
    if (shape === undefined) return undefined;
    return { ...a!, basic: { kind: 'shape', shape, ...(path && { path }) } };
  }
  if (a && b && a.box === b.box && reachesASide(a) + reachesASide(b)) {
    return undefined;
  }
  // `rect()` and `xywh()` run as the `inset()` they are, with an `inset()`
  // or with one another, and square corners as corners of nothing
  const inA = insetOf(a);
  const inB = insetOf(b);
  if (inA && inB && inA.box === inB.box) {
    const none = [0, 0, 0, 0] as const;
    const round = inA.radii || inB.radii;
    const down = inA.radiiY || inB.radiiY;
    const edges = mix(inA.lengths, inB.lengths, q);
    const radii = round && mix(inA.radii ?? none, inB.radii ?? none, q);
    const radiiY =
      down &&
      mix(inA.radiiY ?? inA.radii ?? none, inB.radiiY ?? inB.radii ?? none, q);
    if (!edges || radii === undefined || radiiY === undefined) return undefined;
    return { ...inA, lengths: edges, radii, radiiY };
  }
  // square corners as corners rounded by nothing, and no less than that
  if (a && b && (a.round || b.round)) {
    const out = mix(
      { ...a, round: a.round ?? 0 },
      { ...b, round: b.round ?? 0 },
      q,
    ) as ClipPath | undefined;
    return out && { ...out, round: Math.max(0, out.round ?? 0) };
  }
  return clampRadii(mix(a, b, q));
}

/** Whether a clip path is a `path()`, or one between two. */
function isPath({ basic }: ClipPath): boolean {
  return basic?.kind === 'path' || (basic?.kind === 'shape' && !!basic.path);
}

/** An `inset()`, or what a `rect()` or an `xywh()` is as one; null for any
 *  other shape. */
function insetOf(c: ClipPath | null): ClipPath | null {
  if (c?.shape !== 'inset' && c?.shape !== 'rect' && c?.shape !== 'xywh') {
    return null;
  }
  return { ...c, shape: 'inset', lengths: insetEdges(c.shape, c.lengths) };
}

/** 1 for a circle or an ellipse with a radius that is a side it reaches,
 *  said or by default, which runs with nothing but itself (CSS Shapes 1,
 *  4.1); 0 for any other. */
function reachesASide(c: ClipPath): number {
  const basic = c.shape === 'basic' ? c.basic : null;
  const radii =
    basic?.kind === 'circle'
      ? [basic.r]
      : basic?.kind === 'ellipse'
        ? [basic.rx, basic.ry]
        : [];
  return radii.some((r) => typeof r === 'string') ? 1 : 0;
}

/**
 * Two `shape()`s command by command (CSS Shapes 2, 4.3), as any record of
 * lengths but for an arc: one size and sweep to another is a number between
 * nothing and all of it, which is the `large` or the `cw` for anything past
 * nothing, and a radius beside two is a circle's, where it is a length.
 */
function mixShapes(
  x: ShapeFunction,
  y: ShapeFunction,
  q: number,
): ShapeFunction | undefined {
  if (x.commands.length !== y.commands.length) return undefined;
  const set = (a: boolean, b: boolean): boolean =>
    a === b ? a : (a ? 1 - q : q) > 0;
  const flags: { cw: boolean; large: boolean }[] = [];
  const plain = (c: ShapeCommand, other: ShapeCommand): unknown => {
    if (c.op !== 'arc' || other.op !== 'arc') return c;
    const { cw: _cw, large: _large, ...rest } = c;
    const [r] = c.radii;
    const two =
      c.radii.length === 1 && other.radii.length === 2 && typeof r === 'number';
    return two ? { ...rest, radii: [r, r] } : rest;
  };
  const from: unknown[] = [];
  const to: unknown[] = [];
  for (let i = 0; i < x.commands.length; i += 1) {
    const a = x.commands[i];
    const b = y.commands[i];
    from.push(plain(a, b));
    to.push(plain(b, a));
    flags.push(
      a.op === 'arc' && b.op === 'arc'
        ? { cw: set(a.cw, b.cw), large: set(a.large, b.large) }
        : { cw: false, large: false },
    );
  }
  const mixed = mix({ ...x, commands: from }, { ...y, commands: to }, q) as
    ShapeFunction | undefined;
  return (
    mixed && {
      ...mixed,
      commands: mixed.commands.map((c, i) =>
        c.op === 'arc' ? { ...c, ...flags[i] } : c,
      ),
    }
  );
}

/** A circle's or an ellipse's radius run past either end, by an easing that
 *  overshoots, is no less than nought (CSS Shapes 1, 4.1): a length that
 *  comes to less is nought, and one with a percentage in it is left to its
 *  used value, which is clamped where it is drawn. */
function clampRadii(value: unknown): unknown {
  const clip = value as ClipPath | undefined;
  const basic = clip?.shape === 'basic' ? (clip.basic as unknown) : null;
  const shape = basic as {
    kind: string;
    r?: unknown;
    rx?: unknown;
    ry?: unknown;
  } | null;
  if (!shape || (shape.kind !== 'circle' && shape.kind !== 'ellipse')) {
    return value;
  }
  const floor = (r: unknown): unknown => {
    const sum = linear(r);
    if (!sum || sum.pct > 0 || sum.px > 0) return r;
    return typeof r === 'number' ? 0 : { pct: 0 };
  };
  const next =
    shape.kind === 'circle'
      ? { ...shape, r: floor(shape.r) }
      : { ...shape, rx: floor(shape.rx), ry: floor(shape.ry) };
  return { ...clip, basic: next };
}

/** Two basic shapes of `offset-path` between, as `shape-outside` runs
 *  them, written as its computed value writes them (`passive-mix.ts`). */
const mixOffsetShapes: ShapeMix = (a, b, q) => {
  const x = computedShapeOf(a);
  const y = computedShapeOf(b);
  if (!x || !y) return undefined;
  const out = interpolateField('shapeOutside', x, y, q);
  return out && typeof out === 'object'
    ? shapeOutsideText(out as ClipPath, 1)
    : undefined;
};

/**
 * A `clip-path` added onto another (CSS Shapes 1, 4.1, "basic shape
 * addition"): two shapes of one kind, in one box, each length added onto
 * the other's — a circle's and an ellipse's radii where both are lengths
 * and their centres, an inset's, a `rect()`'s and an `xywh()`'s edges and
 * its corners, a square corner as one of nothing, a polygon's vertices
 * where it has as many and fills by the same rule. Undefined for any other
 * pair, and the value replaces what is under it.
 */
function addClipPaths(a: ClipPath | null, b: ClipPath | null): unknown {
  if (!a || !b || a.box !== b.box || a.shape !== b.shape) return undefined;
  const add = <T>(x: T, y: T): T | undefined => sum(x, y) as T | undefined;
  const corners = (
    r: readonly [Len, Len, Len, Len] | null,
  ): readonly [Len, Len, Len, Len] => r ?? [0, 0, 0, 0];
  switch (a.shape) {
    case 'inset':
    case 'rect':
    case 'xywh': {
      const lengths = add(a.lengths, b.lengths);
      if (!lengths) return undefined;
      const round = a.radii || b.radii;
      const radii = round ? add(corners(a.radii), corners(b.radii)) : null;
      const radiiY =
        a.radiiY || b.radiiY
          ? add(corners(a.radiiY ?? a.radii), corners(b.radiiY ?? b.radii))
          : null;
      if (radii === undefined || radiiY === undefined) return undefined;
      return { ...b, lengths, radii, radiiY };
    }
    case 'polygon': {
      if (a.fillRule !== b.fillRule || !a.points || !b.points) return undefined;
      const points = add(a.points, b.points);
      const round = (a.round ?? 0) + (b.round ?? 0);
      return points
        ? { ...b, points, ...(round ? { round } : null) }
        : undefined;
    }
    case 'basic': {
      const x = a.basic;
      const y = b.basic;
      if (!x || !y || x.kind !== y.kind) return undefined;
      if (x.kind !== 'circle' && x.kind !== 'ellipse') return undefined;
      const lengthsOnly = (shape: object): boolean =>
        Object.values(shape).every(
          (v) => typeof v !== 'string' || v === x.kind,
        );
      if (!lengthsOnly(x) || !lengthsOnly(y)) return undefined;
      const basic = add(x, y);
      return basic ? { ...b, basic } : undefined;
    }
  }
  return undefined;
}

/**
 * Two lists of shadows `q` of the way between (CSS Backgrounds 3, 7.2): the
 * shorter padded with shadows of nothing — no offset, blur or spread, in
 * transparent, inset as the other end's is — and each pair by its parts,
 * the colours as `color` mixes them, so a glow that comes from nothing
 * keeps its hue as it fades in. Undefined where a pair is one inset and
 * one not, or a colour cannot be read, and the list goes over whole.
 * `none` is the empty list.
 */
function interpolateShadows(
  a: readonly BoxShadow[] | null,
  b: readonly BoxShadow[] | null,
  q: number,
): BoxShadow[] | null | undefined {
  const from = a ?? [];
  const to = b ?? [];
  const n = Math.max(from.length, to.length);
  if (!n) return null;
  const out: BoxShadow[] = [];
  for (let i = 0; i < n; i += 1) {
    const s = from[i] ?? nothingLike(to[i]);
    const t = to[i] ?? nothingLike(from[i]);
    if (s.inset !== t.inset) return undefined;
    // in Oklab where an end is no legacy colour (`colorEnd`), else in sRGB
    const mixed =
      s.color === t.color
        ? s.color
        : inOklab(s.color) || inOklab(t.color)
          ? mixInOklab(s.color, t.color, q)
          : blend(s.color, t.color, q);
    if (mixed === null) return undefined;
    // one run in Oklab is drawn and read as the sRGB colour it comes to
    const color = /^oklab\(/i.test(mixed)
      ? (clippedColor(mixed) ?? mixed)
      : mixed;
    out.push({
      x: s.x + (t.x - s.x) * q,
      y: s.y + (t.y - s.y) * q,
      blur: Math.max(0, s.blur + (t.blur - s.blur) * q),
      spread: s.spread + (t.spread - s.spread) * q,
      color,
      inset: s.inset,
    });
  }
  return out;
}

/** Two `calc-size()`s `q` of the way between (`madeSize`). */
function mixSizes(
  a: SizeOf | null,
  b: SizeOf | null,
  q: number,
): SizeOf | undefined {
  if (!a || !b) return undefined;
  // a `stretch()` runs with another by its argument, and with nothing else
  if (a.stretch !== undefined || b.stretch !== undefined) {
    if (a.stretch === undefined || b.stretch === undefined) return undefined;
    const stretch = mix(a.stretch, b.stretch, q);
    return stretch === undefined
      ? undefined
      : { size: 0, plus: 0, stretch: stretch as Len };
  }
  // a percentage basis runs with no keyword's size (`sizesMeet`)
  const ofBox = (s: SizeOf) => !!s.calc || s.size !== 0;
  if (!a.percent !== !b.percent && ofBox(a.percent ? b : a)) return undefined;
  const plus = mix(a.plus, b.plus, q);
  return plus === undefined ? undefined : madeSize(a, b, q, plus as Len);
}

/** The sizes `interpolate-size: allow-keywords` lets a keyword run in,
 *  each with the fields its keyword and its `calc-size()` are kept in. */
const KEYWORD_SIZE_FIELDS = [
  ['width', 'widthKeyword', 'widthSize'],
  ['height', 'heightKeyword', 'heightSize'],
  ['minWidth', 'minWidthKeyword', 'minWidthSize'],
  ['minHeight', 'minHeightKeyword', 'minHeightSize'],
  ['maxWidth', 'maxWidthKeyword', 'maxWidthSize'],
  ['maxHeight', 'maxHeightKeyword', 'maxHeightSize'],
] as const;

/** A size of a style as an interpolation takes it: what it is of the size its
 *  keyword gives — none of it for a length, all of it for the keyword alone —
 *  and that keyword, null for `auto`, undefined for what runs with any. */
interface SizeEnd {
  keyword: ComputedStyle['widthKeyword'] | undefined;
  size: SizeOf;
  /** Whether it was written as a `calc-size()`. */
  calc: boolean;
  len: boolean;
}

function sizeEnd(
  s: ComputedStyle,
  [axis, keyField, sizeField]: (typeof KEYWORD_SIZE_FIELDS)[number],
): SizeEnd | null {
  // a limit keeps its keyword, and its `calc-size()`, beside `none`,
  // where a size keeps them beside `auto` (WPT's interpolate-size-max-
  // height-interpolation); `none` alone is no size a keyword stands for
  const max = axis === 'maxWidth' || axis === 'maxHeight';
  const value = s[axis];
  const keyword = s[keyField];
  const sized = s[sizeField];
  if (value === 'none' && !(max && (keyword || sized))) return null;
  if (value !== (max ? 'none' : 'auto')) {
    const size: SizeOf = { size: 0, plus: value as Len };
    // as it was written, where that needs no box
    if (sized?.flat !== undefined) size.flat = sized.flat;
    if (sized?.percent) size.percent = true;
    if (sized?.stretch !== undefined) size.stretch = sized.stretch;
    return { keyword: undefined, size, calc: !!sized, len: true };
  }
  // one that is a percentage of a height that is not there has none of any
  const free = !keyword && !!sized && !sized.calc && sized.size === 0;
  return {
    keyword: free ? undefined : keyword,
    size: sized ?? { size: 1, plus: 0 },
    calc: !!sized,
    len: false,
  };
}

/** Whether two sizes are of one keyword, or one of them of none, and may run
 *  or add: a keyword and a length where `interpolate-size` lets them, and a
 *  `calc-size()` with either in any case (CSS Values 5, 9.3 and 12.1), but
 *  not one of a percentage with a keyword, each a basis of its own. */
const sizesMeet = (a: SizeEnd, b: SizeEnd, keywords: boolean): boolean =>
  (keywords || a.calc || b.calc) &&
  (a.keyword === undefined ||
    b.keyword === undefined ||
    a.keyword === b.keyword) &&
  !(a.size.percent && b.keyword !== undefined) &&
  !(b.size.percent && a.keyword !== undefined);

/**
 * The fields of a size written so that a size between a
 * length and a keyword runs, as `interpolate-size: allow-keywords` lets it
 * (CSS Values 5, 12.1), and one between either and a `calc-size()` whatever
 * that says: both ends as a `calc-size()` of the keyword — the
 * length as none of the keyword's size and the length added, the keyword
 * as all of it, a `calc-size()` already as it is — so that its `calc-size()`
 * field runs between the two as any record of numbers does,
 * and `width`, `height` and their keywords are the same at both ends. A
 * size the two ends give the same way, two lengths or one keyword, is
 * left as it is, and so are two keywords, which do not run. Null where
 * nothing was written so.
 */
export function keywordSizes(
  was: ComputedStyle,
  now: ComputedStyle,
  /** Whether `interpolate-size` lets a keyword run. */
  keywords: boolean,
): { was: Partial<ComputedStyle>; now: Partial<ComputedStyle> } | null {
  let out: { was: Partial<ComputedStyle>; now: Partial<ComputedStyle> } | null =
    null;
  for (const fields of KEYWORD_SIZE_FIELDS) {
    const [axis, keyField, sizeField] = fields;
    // most styles give a size the same way, and pay three comparisons
    if (
      was[sizeField] === now[sizeField] &&
      was[keyField] === now[keyField] &&
      (was[axis] === now[axis] ||
        (typeof was[axis] !== 'string' && typeof now[axis] !== 'string'))
    ) {
      continue;
    }
    const a = sizeEnd(was, fields);
    const b = sizeEnd(now, fields);
    if (!a || !b) continue;
    if (a.size.stretch !== undefined || b.size.stretch !== undefined) continue;
    if (a.len && b.len) {
      // two lengths run as lengths, however one was written
      if (a.calc === b.calc) continue;
      out ??= { was: {}, now: {} };
      Object.assign(out.was, { [sizeField]: null });
      Object.assign(out.now, { [sizeField]: null });
      continue;
    }
    if (!sizesMeet(a, b, keywords)) continue;
    const as = (end: SizeEnd): Partial<ComputedStyle> => ({
      [axis]: axis.startsWith('max') ? 'none' : 'auto',
      [keyField]: a.keyword ?? b.keyword ?? null,
      [sizeField]: end.size,
    });
    out ??= { was: {}, now: {} };
    Object.assign(out.was, as(a));
    Object.assign(out.now, as(b));
  }
  return out;
}

/**
 * A size added onto the one under it where one of them is no length (Web
 * Animations 1, 5.4.4): `100px` onto `fit-content` is `calc-size(fit-content,
 * size + 100px)`. Null where the two do not add, two keywords among them, and
 * the value replaces what is under it; undefined where both are lengths,
 * which add as any do.
 */
export function addedSize(
  prop: keyof ComputedStyle,
  under: ComputedStyle,
  value: ComputedStyle,
  keywords: boolean,
): Partial<ComputedStyle> | null | undefined {
  const fields = KEYWORD_SIZE_FIELDS.find(([axis]) => axis === prop);
  if (!fields) return undefined;
  const [axis, keyField, sizeField] = fields;
  const a = sizeEnd(under, fields);
  const b = sizeEnd(value, fields);
  if (!a || !b) return null;
  if (a.len && b.len && !a.calc && !b.calc) return undefined;
  const plus = sum(a.size.plus, b.size.plus);
  if (plus === undefined) return null;
  if (a.len && b.len) return { [axis]: plus, [sizeField]: null };
  if (!sizesMeet(a, b, keywords)) return null;
  return {
    [axis]: axis.startsWith('max') ? 'none' : 'auto',
    [keyField]: a.keyword ?? b.keyword ?? null,
    [sizeField]: madeSize(a.size, b.size, null, plus as Len),
  };
}

/**
 * Corners' shapes `q` of the way between (CSS Borders 4, 3.9.6): each by
 * the point its curve crosses its diagonal at, which runs from a notch to
 * a square corner through a bevel, and back to the parameter that crosses
 * there — so a bevel half way to `round` is the curve half way between the
 * two, and the infinities are ends a corner can run to and from. The four
 * round corners of `ROUND_CORNERS` stay that array, which paint tells round
 * corners by.
 */
function interpolateCornerShapes(
  a: CornerShapes,
  b: CornerShapes,
  q: number,
): CornerShapes {
  const out = a.map((k, i) => {
    // a corner the same at both ends is that shape between them, exactly
    if (k === b[i]) return k;
    const from = halfCorner(k);
    const h = from + (halfCorner(b[i]) - from) * q;
    return shapeAtHalfCorner(Math.max(0, Math.min(1, h)));
  });
  if (out.every((k) => k === 1)) return q < 0.5 ? a : b;
  return out as unknown as CornerShapes;
}

/** A shadow of nothing, inset as `like` is: what a shorter list of
 *  shadows is padded with. */
const nothingLike = (like: BoxShadow): BoxShadow => ({
  x: 0,
  y: 0,
  blur: 0,
  spread: 0,
  color: 'transparent',
  inset: like.inset,
});

/** The value a discrete property has `q` of the way between two. */
export function discrete<T>(a: T, b: T, q: number): T {
  return q < 0.5 ? a : b;
}

/**
 * A field's value `q` of the way along a transition that runs it though it
 * does not interpolate, as `allow-discrete` has one run (CSS Transitions
 * 2): over half-way — but `content-visibility`, which is the end that is
 * not `hidden` all the time it runs (CSS Containment 2, 4), so content an
 * accordion shuts is there to draw while its height closes, and is there
 * from its first frame as it opens; and `display` likewise.
 */
export function discreteField(
  field: string,
  a: unknown,
  b: unknown,
  q: number,
): unknown {
  // and `display`, the end that is not `none` (CSS Display 4, 2.8), and
  // `overlay`, the end that is `auto` (CSS Position 4, 3.2)
  const off =
    field === 'contentVisibility'
      ? 'hidden'
      : field === 'display' || field === 'overlay'
        ? 'none'
        : undefined;
  if (off !== undefined && (a === off) !== (b === off)) {
    // before its start, where an easing takes it, it is the start
    return q >= 1 ? b : q < 0 || a !== off ? a : b;
  }
  return discrete(a, b, q);
}

/** The angle of an `oblique` that says none (CSS Fonts 4, 2.4). */
const OBLIQUE = 14;

/** `translate` and `scale` at nothing: what `none` is at one end of an
 *  interpolation of them, across, down and in depth. */
const NO_MOVE = Object.freeze([0, 0, 0]);
const NO_SCALE = Object.freeze([1, 1, 1]);

const addedAtEnd = (key: string, a: unknown, b: unknown): boolean =>
  // a size added to reads as the two terms it runs between, the other times
  // 0, as Chromium writes one
  key.endsWith('Size') &&
  !!((a as SizeOf | null)?.of ?? (b as SizeOf | null)?.of);

/**
 * The fields an interpolation is worked out for at either end too, where
 * every other field is the end itself: what the two ends run as is not
 * always what either end is (Web Animations 1, 5.3.4, which interpolates
 * at an interval distance of 0 and 1 as at any other). `none` beside a
 * list of functions is that list's functions at nothing, so `none` run to
 * `rotate(90deg)` is `rotate(0deg)` at its start, a matrix and no `none`;
 * a length beside a percentage is a sum of both, `calc(0% + 10px)`; a
 * turn about an axis of its own has an axis of length one.
 */
const MIXED_AT_ENDS: ReadonlySet<string> = new Set([
  'transform',
  'translate',
  'rotate',
  'scale',
  'passive',
  // `hyphenate-limit-chars: 5` is `5 auto` once it runs
  'passiveInherited',
  // a length run to a percentage is `calc(0% + 10px)` at its start
  'borderRadius',
  'borderRadiusY',
  'gridColumns',
  'gridRows',
  'fitTolerance',
  'textDecorationThicknessPct',
  'textUnderlineOffsetPct',
  'letterSpacingPct',
  'wordSpacingPct',
  'textIndent',
  // so is one of a shape's, and a `path()` run with a `shape()` is one
  'clipPath',
  'shapeOutside',
  // `10px` run to `20px, 30px` is `10px, 10px` at its start
  'columnRule',
  'rowRule',
  // the shorter of two lists of shadows is as long as the other from its
  // start, by shadows of nothing (WPT's text-shadow-composition)
  'textShadow',
]);

/** The percentage beside a length of one field, where a style holds the two
 *  apart: a length run to a percentage has one all the way, `calc(0% + 16px)`
 *  at its start, so one of nothing is `NOUGHT_PERCENT` and not 0, which is
 *  none. */
function mixShares(a: unknown, b: unknown, q: number): number | undefined {
  if (typeof a !== 'number' || typeof b !== 'number') return undefined;
  const share = a + (b - a) * q;
  return (a || b) && Math.abs(share) < 1e-300 ? NOUGHT_PERCENT : share;
}

/** The fields that hold numbers and still do not interpolate: a grid line,
 *  a counter's change and the template's areas go over at the half-way
 *  point (CSS Grid 1, 8.3 and 7.3; CSS Lists 3, 4), where the numbers in
 *  them would mix, and replace what is under them where they would add. */
/**
 * Two `aspect-ratio`s `q` of the way between, as the field `key` holds
 * them (`aspectRatio`, which layout reads, or `aspectRatioWritten`, which a
 * page does): the logarithm of the ratio runs, and what it comes to is a
 * number over 1, `auto` kept where both have it (CSS Values 4, 5.9.1,
 * "combination of <ratio>"; CSS Sizing 4, 7.1). Undefined, and the value
 * goes over at the half-way point, where either is `auto` alone, only one
 * has `auto`, or either is degenerate, a number of it 0 or infinite. Run
 * number by number, `0.5` to `2` read `-0.25 / 1` at -0.5, and `0 / 1` to
 * `1 / 0` `0.25 / 0.75` at a quarter.
 */
function interpolateRatios(
  key: 'aspectRatio' | 'aspectRatioWritten',
  a: unknown,
  b: unknown,
  q: number,
): unknown {
  if (!isRecord(a) || !isRecord(b) || a.auto !== b.auto) return undefined;
  const ratioOf = (r: Record<string, unknown>): number | null => {
    const [w, h] =
      key === 'aspectRatio'
        ? [r.ratio as number, 1]
        : [r.width as number, r.height as number];
    return w > 0 && h > 0 && Number.isFinite(w) && Number.isFinite(h)
      ? w / h
      : null;
  };
  const from = ratioOf(a);
  const to = ratioOf(b);
  if (from === null || to === null) return undefined;
  const ratio = Math.exp(Math.log(from) + (Math.log(to) - Math.log(from)) * q);
  return key === 'aspectRatio'
    ? { ratio, auto: a.auto }
    : { auto: a.auto, width: ratio, height: 1 };
}

const DISCRETE_RECORDS = new Set([
  // what `font`'s longhands that a page reads and nothing draws are set to
  'fontUnsaidText',
  // `overflow-clip-margin`'s length goes over with its box, as every engine
  // has it (WPT's css-overflow/overflow-no-interpolation, which passed while
  // `getComputedStyle` read the property as nothing)
  'overflowClipMargin',
  'gridRowStart',
  'gridRowEnd',
  'gridColumnStart',
  'gridColumnEnd',
  'gridAreas',
  'counterReset',
  'counterIncrement',
  'counterSet',
]);

/** The fields whose values are whole numbers, rounded between. */
const INTEGERS = new Set([
  'zIndex',
  'orphans',
  'widows',
  'columnCount',
  'order',
]);

/** The integers no value below one is one of: an easing that overshoots
 *  stops at a line, and at a column (CSS Fragmentation 3, 4.3; CSS
 *  Multi-column 1, 3.2). */
const AT_LEAST_ONE = new Set(['orphans', 'widows', 'columnCount']);

/** The widths snapped as a border's is (`snapBorderWidth`). */
const BORDER_WIDTHS = new Set([
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'outlineWidth',
]);

/** The fields that are lengths and numbers no negative value is one of:
 *  an easing that overshoots stops at nothing. */
const NOT_NEGATIVE = new Set([
  'fontSize',
  'fontStretch',
  'lineHeight',
  'tabSize',
  'width',
  'height',
  'minWidth',
  'minHeight',
  'maxWidth',
  'maxHeight',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'outlineWidth',
  'columnWidth',
  'columnHeight',
  'columnGap',
  'rowGap',
  'flexGrow',
  'flexShrink',
  // and `flex-basis`, which ran from 0px to 100px at -0.3 to -30px (CSS
  // Flexbox 1, 7.3.3)
  'flexBasis',
  // `contain-intrinsic-size` can be no less than nothing either (CSS
  // Sizing 4, 5.1): it ran to -15px, which WPT's contain-intrinsic-size-
  // interpolation saw once #2451 had the property compute
  'containIntrinsicWidth',
  'containIntrinsicHeight',
  // and the rest whose grammars take nothing below it: `border-spacing`
  // ran from 0px to 20px at -0.3 to -6px, which drew a table's cells over
  // one another (WPT's border-spacing-interpolation)
  'borderSpacing',
  'borderSpacingY',
  'scrollPaddingTop',
  'scrollPaddingRight',
  'scrollPaddingBottom',
  'scrollPaddingLeft',
  'shapeMargin',
]);

/**
 * Two values of the same shape, `q` of the way between: numbers, lengths
 * (pixels and percentages mixed), colours, and arrays and records of them
 * whose every member is one; undefined for anything else.
 */
function mix(a: unknown, b: unknown, q: number): unknown {
  if (same(a, b)) return a;
  if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * q;
  const x = linear(a);
  const y = linear(b);
  if (x && y) {
    const pct = x.pct + (y.pct - x.pct) * q;
    const px = x.px + (y.px - x.px) * q;
    const out: Pct = { pct };
    if (px !== 0) out.px = px;
    return out;
  }
  // a `min()` or a `max()` with a percentage in it, which is no sum of a
  // percentage and a length, runs as the weighted sum of the two ends,
  // resolved where layout knows the base (CSS Values 4, 10.11): it went
  // over at the half-way point
  if (comparedLength(a) || comparedLength(b)) {
    if (!lengthLike(a) || !lengthLike(b)) return undefined;
    const out: Pct = {
      pct: 0,
      of: { max: false, args: [a, b], weights: [1 - q, q] },
    };
    return out;
  }
  if (typeof a === 'string' && typeof b === 'string') {
    if (inOklab(a) || inOklab(b)) {
      return mixInOklab(a, b, q) ?? undefined;
    }
    return blend(a, b, q) ?? undefined;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return undefined;
    const out: unknown[] = [];
    for (let i = 0; i < a.length; i += 1) {
      const v = mix(a[i], b[i], q);
      if (v === undefined) return undefined;
      out.push(v);
    }
    return out;
  }
  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return undefined;
    const out: Record<string, unknown> = {};
    for (const k of keys) {
      if (!(k in b)) return undefined;
      const v = mix(a[k], b[k], q);
      if (v === undefined) return undefined;
      out[k] = v;
    }
    return out;
  }
  return undefined;
}

/**
 * A mask's layers with their positions run between two (CSS Masking 1,
 * 7.4: `mask-position` is a repeatable list), the lists repeated to the
 * least length both divide; undefined where anything else in them differs,
 * and the property goes over at the half-way point as before.
 */
function maskPositions(
  a: unknown,
  b: unknown,
  run: (x: unknown, y: unknown) => unknown,
): unknown {
  if (!isRecord(a) || !isRecord(b)) return undefined;
  for (const k of Object.keys(a)) {
    if (k !== 'positions' && !same(a[k], b[k])) return undefined;
  }
  const x = a.positions as unknown[];
  const y = b.positions as unknown[];
  if (!Array.isArray(x) || !Array.isArray(y) || !x.length || !y.length) {
    return undefined;
  }
  const gcd = (m: number, n: number): number => (n ? gcd(n, m % n) : m);
  const n = (x.length * y.length) / gcd(x.length, y.length);
  if (n > 64) return undefined;
  const positions: unknown[] = [];
  for (let i = 0; i < n; i += 1) {
    const v = run(x[i % x.length], y[i % y.length]);
    if (v === undefined) return undefined;
    positions.push(v);
  }
  return { ...a, positions };
}

/**
 * Two of a background's repeatable lists run between, or added, item by
 * item, each repeated to the least length both divide (CSS Backgrounds 3,
 * 2.2; Web Animations 1, "repeatable list"); undefined where an item does
 * not run, a size of `cover` beside a length.
 */
function repeatedLists(
  a: unknown,
  b: unknown,
  run: (x: unknown, y: unknown) => unknown,
): unknown {
  if (!Array.isArray(a) || !Array.isArray(b) || !a.length || !b.length) {
    return undefined;
  }
  const gcd = (m: number, n: number): number => (n ? gcd(n, m % n) : m);
  const n = (a.length * b.length) / gcd(a.length, b.length);
  if (n > 64) return undefined;
  const out: unknown[] = [];
  for (let i = 0; i < n; i += 1) {
    const v = run(a[i % a.length], b[i % b.length]);
    if (v === undefined) return undefined;
    out.push(v);
  }
  return out;
}

/**
 * A gap's rule run between two, or added, by `run` (CSS Gap Decorations 1,
 * 4.6): its widths, its colours and its insets, each width and colour a list
 * of the gaps' (`ruleListsRun`). Undefined where a list does not run, or
 * where anything else of the rule differs, and it goes over whole. Taken as
 * one record, a rule that had been set never ran against the initial one,
 * nor against another: each said it has no list, which is no value `mix`
 * runs.
 */
function interpolateGapRule(
  a: GapRule,
  b: GapRule,
  run: (x: unknown, y: unknown) => unknown,
  /** Whether a width is held to what it computes to, no less than nothing
   *  and whole pixels: a sum is only once it has been interpolated. */
  held: boolean,
): GapRule | undefined {
  if (
    a.style !== b.style ||
    !same(a.styles ?? null, b.styles ?? null) ||
    a.break !== b.break ||
    a.visibility !== b.visibility
  ) {
    return undefined;
  }
  const widths = ruleListsRun(
    a.widths ?? listOfOne(a.width),
    b.widths ?? listOfOne(b.width),
    (x, y) => {
      const w = run(x, y);
      if (typeof w !== 'number') return undefined;
      return held ? snapBorderWidth(Math.max(0, w)) : w;
    },
  );
  const colors = ruleListsRun(
    a.colors ?? listOfOne(a.color),
    b.colors ?? listOfOne(b.color),
    (x, y) => run(x, y) as string | undefined,
  );
  const inset = run(a.inset, b.inset) as GapRule['inset'] | undefined;
  if (!widths || !colors || !inset) return undefined;
  return {
    ...b,
    width: firstOf(widths),
    widths: single(widths) ? undefined : widths,
    color: firstOf(colors),
    colors: single(colors) ? undefined : colors,
    inset,
  };
}

const listOfOne = <T>(value: T): RuleList<T> => ({
  lead: [value],
  auto: null,
  trail: [],
});

/**
 * Two lists of a gap rule's values run between, or added, value by value.
 * With no `repeat(auto, …)` in either each is a repeatable list, repeated to
 * the length both divide. With one in both, its values are one, and the
 * values before it and after it go one to one, so there have to be as many
 * in each. Undefined with one in only one of them.
 */
function ruleListsRun<T>(
  a: RuleList<T>,
  b: RuleList<T>,
  run: (x: T, y: T) => T | undefined,
): RuleList<T> | undefined {
  const over = (x: readonly T[], y: readonly T[]) =>
    repeatedLists(x, y, run as (x: unknown, y: unknown) => unknown) as
      T[] | undefined;
  if (!a.auto !== !b.auto) return undefined;
  if (!a.auto || !b.auto) {
    const lead = over(a.lead, b.lead);
    return lead && { lead, auto: null, trail: [] };
  }
  const beside = (x: readonly T[], y: readonly T[]) =>
    x.length !== y.length ? undefined : x.length ? over(x, y) : [];
  const lead = beside(a.lead, b.lead);
  const auto = over(a.auto, b.auto);
  const trail = beside(a.trail, b.trail);
  return lead && auto && trail && { lead, auto, trail };
}

/**
 * A border image `q` of the way between two, a longhand at a time (CSS
 * Backgrounds 3, 6): each of `border-image-slice`, `-width` and `-outset`
 * runs where its sides are of one type each — a number beside a number, a
 * percentage beside a percentage, a length or a percentage beside a length
 * or a percentage — and `fill` matches, and goes over at the half-way point
 * otherwise, that longhand alone. Taken as one record, `50%` to `100` ran
 * as though the number were pixels.
 */
function interpolateBorderImage(a: unknown, b: unknown, q: number): unknown {
  if (!isRecord(a) || !isRecord(b)) return undefined;
  const out: Record<string, unknown> = {};
  let discrete = false;
  let runs = false;
  const kind = (v: unknown): string =>
    typeof v === 'number'
      ? 'n'
      : isRecord(v) && typeof v.times === 'number'
        ? 't'
        : isRecord(v) && typeof v.pct === 'number' && !('px' in v)
          ? 'p'
          : 'l';
  for (const k of Object.keys(a)) {
    if (!(k in b)) return undefined;
    const x = a[k];
    const y = b[k];
    // what a page reads of the image goes with the image
    if (k === 'fill' || k === 'sourceText') continue;
    if (k === 'slice' || k === 'width' || k === 'outset') {
      const xs = x as unknown[];
      const ys = y as unknown[];
      // a slice's sides are numbers or percentages, and match by kind
      const matches = xs.every((v, i) => {
        const p = kind(v);
        const r = kind(ys[i]);
        if (k === 'slice') return p === r;
        // a multiple of the border's width beside a multiple, and a length
        // or a percentage beside either
        return (p === 't') === (r === 't');
      });
      const filled = k !== 'slice' || a.fill === b.fill;
      const v = matches && filled ? mix(x, y, q) : undefined;
      if (v === undefined) discrete = true;
      else if (!same(x, y)) runs = true;
      out[k] = v === undefined ? (q < 0.5 ? x : y) : clampSides(k, v);
      if (k === 'slice')
        out.fill = v === undefined && q >= 0.5 ? b.fill : a.fill;
      continue;
    }
    // no image runs into another: it goes over at the half-way point, and
    // what a page reads of it with it, as in Firefox (CSS Backgrounds 3, 5)
    if (k === 'source') {
      const other = !same(x, y) || !same(a.sourceText, b.sourceText);
      if (other) discrete = true;
      out[k] = q < 0.5 ? x : y;
      out.sourceText = q < 0.5 ? a.sourceText : b.sourceText;
      continue;
    }
    const v = mix(x, y, q);
    if (v === undefined) return undefined;
    if (!same(x, y)) runs = true;
    out[k] = v;
  }
  // where nothing that differs runs, the property goes over whole, as one
  // a transition does not run on
  return discrete && !runs ? undefined : out;
}

/** No side of a border image's slice, width or outset is below nought. */
function clampSides(key: string, sides: unknown): unknown {
  if (!Array.isArray(sides)) return sides;
  return sides.map((v) => {
    if (typeof v === 'number') return Math.max(0, v);
    if (isRecord(v) && typeof v.times === 'number') {
      return { ...v, times: Math.max(0, v.times) };
    }
    if (isRecord(v) && typeof v.pct === 'number' && !('px' in v)) {
      return { ...v, pct: Math.max(0, v.pct) };
    }
    return v;
  });
}

/** A length as a percentage and pixels: a number is pixels, a `Pct` with
 *  no `min()` or `max()` in it is its sum; null for anything else. */
/** Whether a value is a length a comparison function holds a percentage
 *  in (`Pct.of`). */
function comparedLength(v: unknown): v is Pct {
  return isRecord(v) && typeof v.pct === 'number' && 'of' in v;
}

/** Whether a value is a length of any kind a style holds as a `Len`. */
function lengthLike(v: unknown): v is number | Pct {
  return typeof v === 'number' || (isRecord(v) && typeof v.pct === 'number');
}

function linear(v: unknown): { pct: number; px: number } | null {
  if (typeof v === 'number') return { pct: 0, px: v };
  if (!isRecord(v) || typeof v.pct !== 'number' || 'of' in v) return null;
  for (const k of Object.keys(v)) if (k !== 'pct' && k !== 'px') return null;
  return { pct: v.pct, px: typeof v.px === 'number' ? v.px : 0 };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Whether two values are the same, member by member. */
/** Structural equality for a computed value: a number, a string, or the
 *  plain objects and arrays a length or a transform list is. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') {
    return Number.isNaN(a) && Number.isNaN(b);
  }
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  if (keys.length !== Object.keys(y).length) return false;
  for (const k of keys) if (!same(x[k], y[k])) return false;
  return true;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** A filter function with its amount in the range it takes: none below
 *  nothing, and no more than all of it for those whose amount is a share. */
function inRange(fn: FilterFunction): FilterFunction {
  switch (fn.fn) {
    case 'grayscale':
    case 'invert':
    case 'opacity':
    case 'sepia':
      return { ...fn, amount: clamp(fn.amount, 0, 1) };
    case 'brightness':
    case 'contrast':
    case 'saturate':
      return { ...fn, amount: Math.max(0, fn.amount) };
    case 'blur':
      return { ...fn, radius: Math.max(0, fn.radius) };
    case 'drop-shadow':
      return { ...fn, blur: Math.max(0, fn.blur) };
  }
  return fn;
}

// --- transforms --------------------------------------------------------------

/**
 * Two `transform` lists `q` of the way between (CSS Transforms 2, 9): `none`
 * is the other's functions at nothing, a shorter list is padded with them,
 * and the functions are interpolated pair by pair — a translation by its
 * lengths, a scale, a turn, a skew or a perspective by its arguments, a
 * `matrix()` taken apart — up to the first pair that are not alike, from
 * which the rest of each list is one matrix, taken apart: of the plane
 * where both rests are in it, and in space where either is not. Undefined
 * where that rest moves by a percentage, which no matrix can hold before
 * the box's size is known.
 */
export function interpolateTransforms(
  a: readonly TransformFunction[] | null,
  b: readonly TransformFunction[] | null,
  q: number,
): TransformFunction[] | null | undefined {
  if (!a && !b) return null;
  const x = a ?? b!.map(identityOf);
  const y = b ?? a!.map(identityOf);
  const n = Math.max(x.length, y.length);
  const out: TransformFunction[] = [];
  let i = 0;
  for (; i < n; i += 1) {
    const f = x[i] ?? identityOf(y[i]);
    const g = y[i] ?? identityOf(x[i]);
    const one = interpolateFunction(f, g, q);
    // a matrix that cannot be taken apart makes all of it a step
    if (one === undefined) return undefined;
    if (!one) break;
    out.push(one);
  }
  if (i < n) {
    const from = x.slice(i);
    const to = y.slice(i);
    if (from.some(isSolid) || to.some(isSolid)) {
      const m = flatten3(from);
      const n3 = flatten3(to);
      const between = m && n3 && betweenMatrices4(m, n3, q);
      if (!between) return undefined;
      out.push(solidFunction(between));
    } else {
      const m = flatten(from);
      const n2 = flatten(to);
      if (!m || !n2 || !invertible(m) || !invertible(n2)) return undefined;
      out.push({ matrix: interpolateMatrix(m, n2, q) });
    }
  }
  return out;
}

/** Whether a function is out of the plane. */
function isSolid(fn: TransformFunction): boolean {
  return 'solid' in fn || ('by' in fn && !!fn.z);
}

/** A 4×4 as the function it is: of the plane where it is one. */
function solidFunction(m: Mat4): TransformFunction {
  return isPlanar(m) ? { matrix: flatten4(m) } : { solid: m };
}

/** A function at nothing, of the kind `fn` is. */
function identityOf(fn: TransformFunction): TransformFunction {
  if ('by' in fn) {
    return fn.z === undefined
      ? { ...fn, by: [0, 0] }
      : { ...fn, by: [0, 0], z: 0 };
  }
  if (!fn.fn)
    return 'solid' in fn ? { solid: IDENTITY4 } : { matrix: IDENTITY };
  switch (fn.fn.kind) {
    case 'scale':
      return primitive(
        fn.fn.z === undefined
          ? { ...fn.fn, x: 1, y: 1 }
          : { ...fn.fn, x: 1, y: 1, z: 1 },
      );
    case 'rotate':
    case 'rotate3d':
      return primitive({ ...fn.fn, angle: 0 });
    case 'skew':
      return primitive({ kind: 'skew', x: 0, y: 0, along: fn.fn.along });
    case 'perspective':
      return primitive({ kind: 'perspective', depth: null });
  }
}

/** Two functions of a kind between, or null where they are not alike;
 *  undefined for two matrices one of which cannot be taken apart, which
 *  no list interpolates but as a step. */
function interpolateFunction(
  f: TransformFunction,
  g: TransformFunction,
  q: number,
): TransformFunction | null | undefined {
  if ('by' in f || 'by' in g) {
    if (!('by' in f) || !('by' in g)) return null;
    const by = mix(f.by, g.by, q) as [Len, Len] | undefined;
    if (by === undefined) return null;
    // two lengths of nothing are the second, a percentage or not, as Blink
    // blends them
    for (const i of [0, 1] as const) {
      if (nothing(f.by[i]) && nothing(g.by[i])) by[i] = g.by[i];
    }
    const z = (f.z ?? 0) + ((g.z ?? 0) - (f.z ?? 0)) * q;
    return translation(f, g, by, z);
  }
  if (!f.fn || !g.fn) {
    if (f.fn || g.fn) return null;
    if ('matrix' in f && 'matrix' in g) {
      if (!invertible(f.matrix) || !invertible(g.matrix)) return undefined;
      return { matrix: interpolateMatrix(f.matrix, g.matrix, q) };
    }
    // `matrix3d()` at either end: taken apart in space
    const between = betweenMatrices4(solidOf(f, 0, 0), solidOf(g, 0, 0), q);
    return between ? solidFunction(between) : undefined;
  }
  const s = f.fn;
  const t = g.fn;
  const at = (u: number, v: number) => u + (v - u) * q;
  let fn: Primitive;
  if (s.kind === 'rotate' && t.kind === 'rotate') {
    fn = writtenAlong(s, t, { kind: 'rotate', angle: at(s.angle, t.angle) });
    if (s.solid || t.solid) fn = { ...fn, solid: true };
  } else if (turns(s) && turns(t)) {
    // two turns about axes of their own are matrices, taken apart
    const turn = turnBetween(s, t, q);
    if (!turn) {
      const between = betweenMatrices4(solidOf(f, 0, 0), solidOf(g, 0, 0), q);
      return between ? solidFunction(between) : undefined;
    }
    fn = writtenAlong(s, t, turn);
  } else if (s.kind === 'scale' && t.kind === 'scale') {
    fn = writtenAlong(
      s,
      t,
      s.z === undefined && t.z === undefined
        ? { kind: 'scale', x: at(s.x, t.x), y: at(s.y, t.y) }
        : {
            kind: 'scale',
            x: at(s.x, t.x),
            y: at(s.y, t.y),
            z: at(s.z ?? 1, t.z ?? 1),
          },
    );
  } else if (s.kind === 'skew' && t.kind === 'skew' && s.along === t.along) {
    fn = { kind: 'skew', x: at(s.x, t.x), y: at(s.y, t.y), along: s.along };
  } else if (s.kind === 'perspective' && t.kind === 'perspective') {
    // by how much it divides, where `none` divides by nothing, as Blink
    // has it: a distance halfway to none is twice as far. A distance is
    // a pixel at least, as `perspective4` draws it, before it is run, so
    // `perspective(0px)` runs from where `perspective(1px)` does (WPT's
    // css-transforms transform-interpolation-perspective)
    const by = (d: number | null) => (d === null ? 0 : 1 / Math.max(1, d));
    const r = at(by(s.depth), by(t.depth));
    fn = { kind: 'perspective', depth: r > 0 ? 1 / r : null };
  } else {
    return null;
  }
  return primitive(fn);
}

/** Whether a length is nothing, a percentage of it or not. */
function nothing(v: Len): boolean {
  if (typeof v === 'number') return v === 0;
  return v !== 'auto' && !v.of && v.pct === 0 && !v.px;
}

/** What two functions of a kind come to, as the function they both were:
 *  `translateX()` between two of them, and the general one of the kind
 *  between any other two (CSS Transforms 2, 14). */
function writtenAlong<T extends Primitive>(
  s: { along?: Axis },
  t: { along?: Axis },
  fn: T,
): T {
  return s.along && s.along === t.along ? { ...fn, along: s.along } : fn;
}

/** A translation two of them come to: in space where either was written
 *  so, though it moves nothing toward the viewer. */
function translation(
  f: { z?: number; along?: Axis },
  g: { z?: number; along?: Axis },
  by: [Len, Len],
  z: number,
): TransformFunction {
  const out: TransformFunction =
    f.z === undefined && g.z === undefined ? { by } : { by, z };
  if (f.along && f.along === g.along) out.along = f.along;
  return out;
}

/** Whether a primitive is a turn, in the plane or in space. */
function turns(fn: Primitive): fn is Turn {
  return fn.kind === 'rotate' || fn.kind === 'rotate3d';
}

/**
 * Two turns `q` of the way between where they are about one axis (CSS
 * Transforms 2, 14, `rotate3d()`): the axis they share, or the one of the
 * two that turns at all — a turn of none is none about any axis — by the
 * angle. Null for two about axes of their own, which go as matrices.
 */
function turnBetween(s: Turn, t: Turn, q: number): Turn | null {
  const u = axisOf(s);
  const v = axisOf(t);
  const axis = !u[3] ? v : !v[3] ? u : sameAxis(u, v) ? u : null;
  if (!axis) return null;
  return turnAbout(axis[0], axis[1], axis[2], u[3] + (v[3] - u[3]) * q);
}

/** A turn of none: `none`, at one end of an interpolation of `rotate`. */
const NO_TURN: Turn = Object.freeze({ kind: 'rotate', angle: 0 });

/**
 * Two values of `rotate` `q` of the way between, as two `rotate3d()` of a
 * list go: about one axis by the angle (`turnBetween`), and about axes of
 * their own as their matrices, taken apart and put together again — the
 * turn as a quaternion (`interpolateMatrix4`) — which is a turn about an
 * axis of its own, between theirs. Undefined where that cannot be taken
 * apart.
 */
function interpolateRotate(
  a: Turn | null,
  b: Turn | null,
  q: number,
): Turn | undefined {
  const s = a ?? NO_TURN;
  const t = b ?? NO_TURN;
  const turn = turnBetween(s, t, q);
  if (turn) return turn;
  return turnOfQuaternion(
    slerpTurns(quaternionOfTurn(s), quaternionOfTurn(t), q),
  );
}

type Quaternion = [number, number, number, number];

/**
 * Two values of `rotate` added, as Chromium adds them (`Rotation::Add`):
 * about the axis they share, or the one of the two that turns at all, by
 * their angles added, kept as they come to, and about axes of their own as
 * the one turn and then the other, their quaternions multiplied. Summed as
 * records, their axes were added too, and a turn of none about x added to
 * a quarter turn about x and y was a turn about neither.
 */
function addRotate(a: Turn | null, b: Turn | null): Turn | null {
  if (!a && !b) return null;
  const s = a ?? NO_TURN;
  const t = b ?? NO_TURN;
  const u = axisOf(s);
  const v = axisOf(t);
  const axis = !u[3] ? v : !v[3] ? u : sameAxis(u, v) ? u : null;
  if (axis) return turnAbout(axis[0], axis[1], axis[2], u[3] + v[3]);
  const [ax, ay, az, aw] = quaternionOfTurn(s);
  const [bx, by, bz, bw] = quaternionOfTurn(t);
  const product: Quaternion = [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
  // the turn of the two the shorter way round
  return turnOfQuaternion(
    product[3] < 0 ? (product.map((n) => -n) as Quaternion) : product,
  );
}

/** A turn as a quaternion: its axis of length one by the sine of half its
 *  angle, and the cosine of half its angle. */
function quaternionOfTurn(fn: Turn): Quaternion {
  const [x, y, z, angle] = axisOf(fn);
  const half = (angle * Math.PI) / 360;
  const sin = Math.sin(half);
  return [x * sin, y * sin, z * sin, Math.cos(half)];
}

/**
 * Two turns' quaternions `q` of the way between, the first taken the other
 * way round where the two are more than a half turn apart, so the way
 * between is the shorter — as Blink slerps `rotate` (`Quaternion::Slerp`),
 * and with it Firefox and WebKit. Past either end that decides which of a
 * quaternion and its opposite comes out, which is the same turn about the
 * axis the other way, and which a page reads: from `1 1 0 90deg` to
 * `0 1 1 135deg` at 2 is `-0.52 0.29 0.81 208.96deg`, where the matrix of
 * it, taken apart again, is `0.52 -0.29 -0.81 151.04deg`.
 */
function slerpTurns(a: Quaternion, b: Quaternion, q: number): Quaternion {
  let from = a;
  let cos = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  if (cos < 0) {
    from = [-a[0], -a[1], -a[2], -a[3]];
    cos = -cos;
  }
  cos = Math.min(1, cos);
  const sin = Math.sqrt(1 - cos * cos);
  if (sin < 1e-5) return a;
  const half = Math.acos(cos);
  const p = Math.sin((1 - q) * half) / sin;
  const r = Math.sin(q * half) / sin;
  return [0, 1, 2, 3].map((i) => p * from[i] + r * b[i]) as Quaternion;
}

/** The turn a quaternion is: about its axis, of length one, by twice the
 *  angle its cosine is — more than a half turn where that is negative. */
function turnOfQuaternion([x, y, z, w]: Quaternion): Turn {
  const angle = (2 * Math.acos(Math.max(-1, Math.min(1, w))) * 180) / Math.PI;
  const length = Math.hypot(x, y, z);
  if (!(length > 1e-9)) return turnAbout(0, 0, 1, angle);
  return turnAbout(x / length, y / length, z / length, angle);
}

/** A turn's axis, of length one, and its angle: no angle where the axis
 *  has no length, which is no turn. */
function axisOf(fn: Turn): [number, number, number, number] {
  if (fn.kind === 'rotate') return [0, 0, 1, fn.angle];
  const length = Math.hypot(fn.x, fn.y, fn.z);
  if (!(length > 0)) return [0, 0, 1, 0];
  return [fn.x / length, fn.y / length, fn.z / length, fn.angle];
}

function sameAxis(u: readonly number[], v: readonly number[]): boolean {
  return (
    Math.abs(u[0] - v[0]) < 1e-9 &&
    Math.abs(u[1] - v[1]) < 1e-9 &&
    Math.abs(u[2] - v[2]) < 1e-9
  );
}

/** A list as one matrix of the plane, its translations in pixels; null
 *  where one is a percentage of the box. */
function flatten(list: readonly TransformFunction[]): Matrix | null {
  let m = IDENTITY;
  for (const fn of list) {
    if ('by' in fn) {
      const [x, y] = fn.by;
      if (typeof x !== 'number' || typeof y !== 'number') return null;
      m = multiply(m, [1, 0, 0, 1, x, y]);
    } else {
      m = multiply(m, 'matrix' in fn ? fn.matrix : flatten4(fn.solid));
    }
  }
  return m;
}

/** `flatten` in space. */
function flatten3(list: readonly TransformFunction[]): Mat4 | null {
  let m: Mat4 = IDENTITY4;
  for (const fn of list) {
    if ('by' in fn) {
      const [x, y] = fn.by;
      if (typeof x !== 'number' || typeof y !== 'number') return null;
    }
    m = multiply4(m, solidOf(fn, 0, 0));
  }
  return m;
}

/**
 * A matrix of the plane taken apart as Chromium takes it (its `Decompose2d`,
 * after CSS Transforms 1, 9.2): what it moves by, turns by, in degrees,
 * skews across by and scales by, put together in that order. One that flips
 * the plane has a negative scale on the axis it flips least. The browsers'
 * interpolations are of these parts: CSS Transforms 1's matrix left over
 * once the turn and the scale are out of it is no skew Chromium runs, and
 * `scaleY(7)` to `skewX(45deg) scaleX(7)` came out a level off at every
 * point between.
 */
export interface Decomposed {
  tx: number;
  ty: number;
  sx: number;
  sy: number;
  skew: number;
  angle: number;
}

/** Whether a matrix of the plane can be taken apart (CSS Transforms 1,
 *  9.2): one that takes the plane to a line or a point cannot, and is
 *  interpolated as a step and accumulated as the value it is added to's
 *  replacement (CSS Transforms 2, 16). */
export function invertible(m: Matrix): boolean {
  return m[0] * m[3] - m[1] * m[2] !== 0;
}

export function decompose(m: Matrix): Decomposed {
  let [m11, m12, m21, m22] = m;
  let sx = 1;
  let sy = 1;
  if (m11 * m22 - m12 * m21 < 0) {
    if (m11 < m22) sx = -1;
    else sy = -1;
  }
  sx *= Math.hypot(m11, m12);
  if (sx) {
    m11 /= sx;
    m12 /= sx;
  }
  // the skew across, scaled by the scale down: the second column less
  // what of the first it holds
  const shear = m11 * m21 + m12 * m22;
  m21 -= m11 * shear;
  m22 -= m12 * shear;
  sy *= Math.hypot(m21, m22);
  return {
    tx: m[4],
    ty: m[5],
    sx,
    sy,
    skew: sy ? shear / sy : 0,
    angle: (Math.atan2(m12, m11) * 180) / Math.PI,
  };
}

/** A matrix put together from its parts: the translation, the turn, the
 *  skew across and the scale — what `decompose` took apart. */
export function recompose(d: Decomposed): Matrix {
  // a quarter turn is whole numbers, as `rotate()` is
  const [c, s] = rotation(d.angle);
  return [
    d.sx * c,
    d.sx * s,
    d.sy * (d.skew * c - s),
    d.sy * (d.skew * s + c),
    d.tx,
    d.ty,
  ];
}

/** A turn of the plane as the quaternion about z it is. */
const turnQuaternion = (deg: number): [number, number, number, number] => {
  const h = (deg * Math.PI) / 360;
  return [0, 0, Math.sin(h), Math.cos(h)];
};

/**
 * Two matrices `q` of the way between, as Chromium runs them: their moves,
 * scales and skews interpolated, and their turns as quaternions about z,
 * slerped as a matrix in space turns (`slerpQuaternions`).
 */
export function interpolateMatrix(a: Matrix, b: Matrix, q: number): Matrix {
  const x = decompose(a);
  const y = decompose(b);
  const at = (u: number, v: number) => u + (v - u) * q;
  const turn = slerpQuaternions(
    turnQuaternion(x.angle),
    turnQuaternion(y.angle),
    q,
  );
  return recompose({
    tx: at(x.tx, y.tx),
    ty: at(x.ty, y.ty),
    sx: at(x.sx, y.sx),
    sy: at(x.sy, y.sy),
    skew: at(x.skew, y.skew),
    angle: (Math.atan2(turn[2], turn[3]) * 360) / Math.PI,
  });
}

/** The least change anyone sees in where something is drawn, in device
 *  pixels: what an animation's next frame waits for (`visibleSpan`). */
export const SEEN_PX = 1 / 8;

/**
 * How far apart two values of a field are in what is drawn, counted in the
 * least changes anyone sees: the most a point it moves goes, in
 * `SEEN_PX`, and the most a colour or an opacity goes, in levels of 255.
 * Between the two the field runs as `interpolateField` mixes it, evenly
 * near enough — a turn by its angle, a scale by its factors, a move by its
 * lengths — so a span `q` of the way across is that part of it. `reach` is
 * how far from the point a transform turns or scales about anything it
 * moves can be. Infinity for a field this does not measure, and for one
 * that goes over at once rather than running between; 0 for two the same.
 */
export function visibleSpan(
  key: string,
  a: unknown,
  b: unknown,
  reach: number,
): number {
  if (same(a, b)) return 0;
  switch (key) {
    case 'opacity':
      return typeof a === 'number' && typeof b === 'number'
        ? Math.abs(b - a) * 255
        : Infinity;
    case 'transform':
      return (
        transformsApart(
          a as readonly TransformFunction[] | null,
          b as readonly TransformFunction[] | null,
          reach,
        ) / SEEN_PX
      );
    case 'translate': {
      const x = (a ?? NO_MOVE) as readonly Len[];
      const y = (b ?? NO_MOVE) as readonly Len[];
      let px = 0;
      for (let i = 0; i < 3; i += 1) {
        px += lengthsApart(x[i] ?? 0, y[i] ?? 0, reach);
      }
      return px / SEEN_PX;
    }
    case 'scale': {
      const x = (a ?? NO_SCALE) as readonly number[];
      const y = (b ?? NO_SCALE) as readonly number[];
      let by = 0;
      for (let i = 0; i < 3; i += 1) by += Math.abs((y[i] ?? 1) - (x[i] ?? 1));
      return (by * reach) / SEEN_PX;
    }
    case 'rotate': {
      const turn = turnsApart(
        (a as Turn | null) ?? NO_TURN,
        (b as Turn | null) ?? NO_TURN,
      );
      return (turn * reach) / SEEN_PX;
    }
  }
  // a colour: the most a channel or its alpha goes
  if (typeof a === 'string' && typeof b === 'string') {
    const x = rgbaOf(a);
    const y = rgbaOf(b);
    if (!x || !y) return Infinity;
    let most = 0;
    for (let i = 0; i < 4; i += 1) most = Math.max(most, Math.abs(y[i] - x[i]));
    return most * 255;
  }
  return Infinity;
}

/** How far two lists of transform functions move a point `reach` from
 *  where they turn or scale about, in device pixels, paired as
 *  `interpolateTransforms` pairs them; Infinity where it interpolates
 *  them as matrices, or out of the plane. */
function transformsApart(
  a: readonly TransformFunction[] | null,
  b: readonly TransformFunction[] | null,
  reach: number,
): number {
  if (!a && !b) return 0;
  const x = a ?? b!.map(identityOf);
  const y = b ?? a!.map(identityOf);
  if (x.length !== y.length) return Infinity;
  let px = 0;
  for (let i = 0; i < x.length; i += 1) {
    const f = x[i];
    const g = y[i];
    if ('by' in f && 'by' in g) {
      px +=
        lengthsApart(f.by[0], g.by[0], reach) +
        lengthsApart(f.by[1], g.by[1], reach) +
        Math.abs((g.z ?? 0) - (f.z ?? 0));
      continue;
    }
    const p = 'matrix' in f ? f.fn : undefined;
    const q = 'matrix' in g ? g.fn : undefined;
    if (!p || !q || p.kind !== q.kind) return Infinity;
    if (p.kind === 'scale' && q.kind === 'scale') {
      px +=
        (Math.abs(q.x - p.x) +
          Math.abs(q.y - p.y) +
          Math.abs((q.z ?? 1) - (p.z ?? 1))) *
        reach;
    } else if (
      (p.kind === 'rotate' || p.kind === 'rotate3d') &&
      (q.kind === 'rotate' || q.kind === 'rotate3d')
    ) {
      px += turnsApart(p, q) * reach;
    } else {
      return Infinity;
    }
  }
  return px;
}

/** Two lengths' distance in device pixels, a percentage of `reach`. */
function lengthsApart(a: Len | 'auto', b: Len | 'auto', reach: number): number {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(b - a);
  const x = linear(a);
  const y = linear(b);
  if (!x || !y) return Infinity;
  return (Math.abs(y.pct - x.pct) / 100) * reach + Math.abs(y.px - x.px);
}

/** How far apart two turns are, in radians: by their angles about one
 *  axis, as `turnBetween` runs them, every whole turn counted. */
function turnsApart(a: Turn, b: Turn): number {
  const u = axisOf(a);
  const v = axisOf(b);
  if (u[3] !== 0 && v[3] !== 0 && !sameAxis(u, v)) return Infinity;
  return (Math.abs(v[3] - u[3]) * Math.PI) / 180;
}

/**
 * A computed style field's value composited onto the value under it (Web
 * Animations 1, 5.4.4): `add` puts it on top — a transform list after the
 * one under it, a list of shadows or filters after those — and `accumulate`
 * sums each part where the two are alike, a scale by what it scales past
 * one. Numbers, lengths and colours add part by part, a colour's channels
 * clamped. Undefined where the two cannot be composited, and the value
 * replaces the one under it.
 */
export function addField(
  key: string,
  under: unknown,
  value: unknown,
  accumulate: boolean,
  /** The property being composited, where a field holds more than one:
   *  the passive record's entry that adds (`addPassive`). */
  prop?: string,
): unknown {
  if (under === undefined) return value;
  if (DISCRETE_RECORDS.has(key)) return undefined;
  switch (key) {
    case 'passive':
    case 'passiveInherited':
      return prop
        ? addPassive(
            under as Record<string, string>,
            value as Record<string, string>,
            prop,
          )
        : undefined;
    // a ratio adds nothing: what is under it stands (CSS Values 4, 5.9.1,
    // "addition of <ratio>s is not possible"; Web Animations 1, "not
    // additive")
    case 'aspectRatio':
    case 'aspectRatioWritten':
      return under;
    case 'visibility':
    case 'widthSize':
    case 'heightSize':
    case 'minWidthSize':
    case 'maxWidthSize':
    case 'minHeightSize':
    case 'maxHeightSize':
    case 'flexBasisSize':
    case 'fontSizeBasis':
    case 'cornerShape':
      return undefined;
    case 'clipPath':
      return addClipPaths(under as ClipPath | null, value as ClipPath | null);
    case 'opacity':
      return typeof under === 'number' && typeof value === 'number'
        ? clamp(under + value, 0, 1)
        : undefined;
    case 'transform': {
      const u = (under as TransformFunction[] | null) ?? [];
      const v = (value as TransformFunction[] | null) ?? [];
      if (accumulate) return accumulateTransforms(u, v);
      const list = [...u, ...v];
      return list.length ? list : null;
    }
    case 'translate':
      return sum(under ?? NO_MOVE, value ?? NO_MOVE);
    case 'rotate':
      return addRotate(under as Turn | null, value as Turn | null);
    case 'scale': {
      const u = (under ?? NO_SCALE) as number[];
      const v = (value ?? NO_SCALE) as number[];
      if (!Array.isArray(u) || !Array.isArray(v) || u.length !== v.length) {
        return undefined;
      }
      return u.map((n, i) => (accumulate ? n + v[i] - 1 : n * v[i]));
    }
    case 'textDecorationInset': {
      // `auto` adds as the length it comes to, as it runs as one
      const u = under as readonly [Len, Len] | AutoInset;
      const v = value as readonly [Len, Len] | AutoInset;
      if (isAutoInset(u) && isAutoInset(v)) return undefined;
      const lens = (w: readonly [Len, Len] | AutoInset) =>
        isAutoInset(w) ? [w.auto, w.auto] : w;
      return sum(lens(u), lens(v));
    }
    case 'gridColumns':
    case 'gridRows':
      return addTemplates(
        under as GridTemplate | null,
        value as GridTemplate | null,
      );
    case 'mask':
      return maskPositions(under, value, sum);
    case 'columnRule':
    case 'rowRule':
      return interpolateGapRule(under as GapRule, value as GapRule, sum, false);
    case 'backgroundPositions':
    case 'backgroundSizes':
      return repeatedLists(under, value, sum);
    case 'boxShadow':
    case 'textShadow':
    case 'filter':
    case 'backdropFilter': {
      const shadows = key === 'boxShadow' || key === 'textShadow';
      const u = (under as unknown[] | null) ?? [];
      const v = (value as unknown[] | null) ?? [];
      // filter lists accumulate function by function, and where they do not
      // the value's alone is the result (Filter Effects 1, 15.4)
      if (accumulate && !shadows) {
        if (!u.length) return v.length ? v : null;
        const out = accumulateFilters(
          u as FilterFunction[],
          v as FilterFunction[],
        );
        if (out) return out;
      }
      // shadows add field by field, a filter's `drop-shadow()` as well
      if (accumulate && u.length === v.length && u.length) {
        const out = sum(u, v);
        if (out !== undefined) return out;
      }
      if (accumulate && !shadows) return v.length ? v : null;
      const list = [...u, ...v];
      return list.length ? list : null;
    }
  }
  // what does not interpolate does not add either: a property that goes
  // over at the half-way point replaces what is under it (5.4.4), a grid
  // line or a counter as much as a keyword, numbers in it or not
  if (
    !same(under, value) &&
    interpolateField(key, under, value, 0.5) === undefined
  ) {
    return undefined;
  }
  const out = sum(under, value);
  if (typeof out !== 'number') return notBelowNothing(key, out);
  if (INTEGERS.has(key)) {
    return Math.max(AT_LEAST_ONE.has(key) ? 1 : -Infinity, Math.round(out));
  }
  return NOT_NEGATIVE.has(key) ? Math.max(0, out) : out;
}

/**
 * A composited value as a style field holds it: a colour `sum` left past
 * the gamut clipped back into it as legacy sRGB, wherever it is in the
 * value. Nothing a cascade makes is a `color(srgb …)` but such a sum, since
 * a colour field keeps legacy sRGB and its text apart.
 */
export function settleSums(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.startsWith('color(srgb ')
      ? (clippedColor(value) ?? value)
      : value;
  }
  if (Array.isArray(value)) {
    const out = value.map(settleSums);
    return out.every((v, i) => v === value[i]) ? value : out;
  }
  // a plain record, and no tree a name was written in (`noteTree`), whose
  // every node leads back to it; and itself where nothing in it is one, since
  // some of what is kept of a value is kept by it
  if (isRecord(value) && Object.getPrototypeOf(value) === Object.prototype) {
    let out: Record<string, unknown> | null = null;
    for (const k of Object.keys(value)) {
      const v = settleSums(value[k]);
      if (v !== value[k]) (out ??= { ...value })[k] = v;
    }
    return out ?? value;
  }
  return value;
}

/**
 * Two transform lists accumulated (CSS Transforms 2, 16): the shorter
 * padded with functions at nothing, as an interpolation pads it, each pair
 * of a kind summed — a move and a turn by their lengths and angles, a scale
 * by what it scales past one — and from the first pair that is not alike,
 * what is left of each as one matrix, its parts accumulated
 * (`accumulateMatrix`). Undefined where neither can be, and the value
 * replaces the one under it.
 */
function accumulateTransforms(
  u: readonly TransformFunction[],
  v: readonly TransformFunction[],
): TransformFunction[] | null | undefined {
  const n = Math.max(u.length, v.length);
  if (!n) return null;
  const out: TransformFunction[] = [];
  let i = 0;
  for (; i < n; i += 1) {
    const f = u[i] ?? identityOf(v[i]);
    const g = v[i] ?? identityOf(u[i]);
    const one = accumulateFunction(f, g);
    if (!one) break;
    out.push(one);
  }
  if (i < n) {
    const pad = (
      list: readonly TransformFunction[],
      other: readonly TransformFunction[],
    ) =>
      Array.from(
        { length: n - i },
        (_, k) => list[i + k] ?? identityOf(other[i + k]),
      );
    let from = pad(u, v);
    let to = pad(v, u);
    // a translation at the head of either list, a percentage that no box
    // is there to flatten among them, adds to the translation the matrices
    // accumulate (CSS Transforms 2, 16): it is kept as it is, in front of
    // what the rest accumulates to (WPT's translate-matrix-zoom-anim-
    // accumulated-computed)
    if (!flatten3(from) || !flatten3(to)) {
      const lead = (list: readonly TransformFunction[]) => {
        let k = 0;
        while (k < list.length && 'by' in list[k]) k += 1;
        return k;
      };
      const ka = lead(from);
      const kb = lead(to);
      out.push(...from.slice(0, ka), ...to.slice(0, kb));
      from = from.slice(ka);
      to = to.slice(kb);
      if (!from.length && !to.length) return out;
    }
    if (from.some(isSolid) || to.some(isSolid)) {
      const m = flatten3(from);
      const n3 = flatten3(to);
      if (!m || !n3) return undefined;
      out.push(solidFunction(accumulateMatrix4(m, n3)));
    } else {
      const m = flatten(from);
      const n2 = flatten(to);
      if (!m || !n2) return undefined;
      out.push({ matrix: accumulateMatrix(m, n2) });
    }
  }
  return out;
}

/** Two functions of a kind accumulated, or null where they are not. */
function accumulateFunction(
  f: TransformFunction,
  g: TransformFunction,
): TransformFunction | null {
  if ('by' in f || 'by' in g) {
    if (!('by' in f) || !('by' in g)) return null;
    const x = sum(f.by[0], g.by[0]);
    const y = sum(f.by[1], g.by[1]);
    if (x === undefined || y === undefined) return null;
    const z = (f.z ?? 0) + (g.z ?? 0);
    return translation(f, g, [x, y] as [Len, Len], z);
  }
  if (!f.fn || !g.fn) {
    if (f.fn || g.fn) return null;
    if ('matrix' in f && 'matrix' in g) {
      return { matrix: accumulateMatrix(f.matrix, g.matrix) };
    }
    // `matrix3d()` at either end: accumulated in space
    return solidFunction(accumulateMatrix4(solidOf(f, 0, 0), solidOf(g, 0, 0)));
  }
  const s = f.fn;
  const t = g.fn;
  let fn: Primitive;
  if (s.kind === 'rotate' && t.kind === 'rotate') {
    fn = writtenAlong(s, t, { kind: 'rotate', angle: s.angle + t.angle });
    if (s.solid || t.solid) fn = { ...fn, solid: true };
  } else if (
    s.kind === 'rotate3d' &&
    t.kind === 'rotate3d' &&
    s.x === t.x &&
    s.y === t.y &&
    s.z === t.z
  ) {
    fn = { ...s, angle: s.angle + t.angle };
    if (s.along !== t.along) delete fn.along;
  } else if (s.kind === 'scale' && t.kind === 'scale') {
    fn = writtenAlong(
      s,
      t,
      s.z === undefined && t.z === undefined
        ? { kind: 'scale', x: s.x + t.x - 1, y: s.y + t.y - 1 }
        : {
            kind: 'scale',
            x: s.x + t.x - 1,
            y: s.y + t.y - 1,
            z: (s.z ?? 1) + (t.z ?? 1) - 1,
          },
    );
  } else if (s.kind === 'skew' && t.kind === 'skew' && s.along === t.along) {
    fn = { kind: 'skew', x: s.x + t.x, y: s.y + t.y, along: s.along };
  } else {
    return null;
  }
  return primitive(fn);
}

/** Two matrices accumulated through their parts (CSS Transforms 2, 16,
 *  "Accumulating decomposed 2D matrix values"): the moves, the skews and
 *  the turns added, and a scale by what each is past one. */
export function accumulateMatrix(a: Matrix, b: Matrix): Matrix {
  if (!invertible(a) || !invertible(b)) return b;
  const x = decompose(a);
  const y = decompose(b);
  return recompose({
    tx: x.tx + y.tx,
    ty: x.ty + y.ty,
    sx: x.sx + y.sx - 1,
    sy: x.sy + y.sy - 1,
    skew: x.skew + y.skew,
    angle: x.angle + y.angle,
  });
}

/** Two values added part by part, as `mix` interpolates them: numbers,
 *  lengths, colours and the arrays and records of them a field holds. */
function sum(a: unknown, b: unknown): unknown {
  if (typeof a === 'number' && typeof b === 'number') return a + b;
  const x = linear(a);
  const y = linear(b);
  if (x && y) {
    const out: Pct = { pct: x.pct + y.pct };
    const px = x.px + y.px;
    if (px !== 0) out.px = px;
    return x.pct || y.pct ? out : px;
  }
  if (typeof a === 'string' && typeof b === 'string') {
    if (a === b && !rgbaOf(a)) return a;
    const p = rgbaUnclipped(a);
    const q = rgbaUnclipped(b);
    if (!p || !q) return undefined;
    // premultiplied, and left past the gamut: a sum is clipped only once
    // it has been interpolated (`settleSums`), so red added onto grey and
    // blue onto grey come half way to a pink no clipped end has
    const alpha = Math.min(1, p[3] + q[3]);
    if (!(alpha > 0)) return 'transparent';
    const c = (i: number): number =>
      Number(((p[i] * p[3] + q[i] * q[3]) / alpha).toFixed(6));
    const tail = alpha === 1 ? '' : ` / ${alpha}`;
    return `color(srgb ${c(0)} ${c(1)} ${c(2)}${tail})`;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return undefined;
    const out: unknown[] = [];
    for (let i = 0; i < a.length; i += 1) {
      const v = sum(a[i], b[i]);
      if (v === undefined) return undefined;
      out.push(v);
    }
    return out;
  }
  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return undefined;
    const out: Record<string, unknown> = {};
    for (const k of keys) {
      if (!(k in b)) return undefined;
      // what is not a quantity — an `inset` flag, a function's name —
      // is the one on top where the two differ
      const v =
        typeof a[k] === 'boolean' ||
        (typeof a[k] === 'string' && !rgbaOf(a[k] as string))
          ? b[k]
          : sum(a[k], b[k]);
      if (v === undefined) return undefined;
      out[k] = v;
    }
    return out;
  }
  if (a === b) return a;
  return undefined;
}
