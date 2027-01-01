// `filter` (CSS Filter Effects 1): its functions as computed, the colour
// matrices the colour functions come to, how two lists interpolate, and the
// pass that runs the matrices over a group's pixels.
//
// The colour functions are what a page writes most — a logo `grayscale()`
// until it is hovered, a dark theme's `invert(1) hue-rotate(180deg)` — and
// each is a matrix over straight RGB with an offset, which leaves alpha as
// it is (13, "Shorthands defined in terms of SVG filter primitives"):
// `feColorMatrix`'s `saturate` and `hueRotate`, the matrices `grayscale()`
// and `sepia()` spell out, and `feComponentTransfer`'s `linear` for
// `brightness()`, `contrast()` and `invert()`. `opacity()` is the one that
// changes alpha, and a scale of it commutes with every other function here,
// so it is taken out and multiplied into the group's opacity
// (`colourFilter`). `blur()` is a Gaussian over the group's pixels
// (`blurPixels`), and reaches past what the box draws by three of its
// standard deviations (`filterOutsets`). A `drop-shadow()` is cast from
// what the functions before it made, and the functions after it run over
// the shadow as well, so a list with one is run in steps, in the order
// written (`ColourFilter.steps`, `runSteps`).

import { parseAngle, parseFactor } from './transform.js';
import { rgbaOf } from './color.js';
import { parseColor, parseLength } from './values.js';
import type { UnitContext } from './values.js';
import { splitValue } from './values.js';
import { parseModifiedUrl } from './parse.js';
import { corsOfKey, requestKeyed } from '../url.js';
import { bandFor, runFilter } from './svg-filter.js';
import type { CompiledFilter, StraightPixels } from './svg-filter.js';

/** A function of a `filter` list, as computed: an amount a number (a
 *  percentage as its fraction), a turn in degrees, and lengths in device
 *  pixels. */
export type FilterFunction =
  | {
      fn:
        | 'brightness'
        | 'contrast'
        | 'grayscale'
        | 'invert'
        | 'opacity'
        | 'saturate'
        | 'sepia';
      amount: number;
    }
  | { fn: 'hue-rotate'; angle: number }
  | { fn: 'blur'; radius: number }
  | {
      fn: 'drop-shadow';
      x: number;
      y: number;
      blur: number;
      /** A colour as `parseColor` leaves it, `currentColor` included. */
      color: string;
    }
  /** A reference to an SVG `<filter>`, with the request URL modifiers of
   *  one in another document after it (`requestKeyed`), and the device pixels
   *  a CSS pixel is where it was computed, which its user units are drawn
   *  at. */
  | { fn: 'url'; url: string; scale: number };

/** What an amount is with none written: what leaves the image as it is,
 *  but for the four whose argument says how much of the effect to take,
 *  which take all of it (Filter Effects 1, 13). */
const DEFAULT_AMOUNT: Record<string, number> = {
  brightness: 1,
  contrast: 1,
  grayscale: 1,
  invert: 1,
  opacity: 1,
  saturate: 1,
  sepia: 1,
};

/**
 * A `filter`'s value: its functions in the order written, null for `none`,
 * and undefined for what is no filter list, which drops the declaration. A
 * list whose `var()`s were all empty — Tailwind's `filter: var(--tw-blur,)
 * var(--tw-brightness,) …` with none of them set — is no list.
 */
/** The functions whose amount is a share of the effect, no more than all. */
const UNIT_AMOUNTS = new Set(['grayscale', 'invert', 'opacity', 'sepia']);

export function parseFilter(
  value: string,
  ctx: UnitContext,
): FilterFunction[] | null | undefined {
  const v = value.trim();
  if (v.toLowerCase() === 'none') return null;
  const parts = splitValue(v);
  if (!parts.length) return undefined;
  const out: FilterFunction[] = [];
  for (const part of parts) {
    const fn = filterFunction(part.trim(), ctx);
    if (!fn) return undefined;
    out.push(fn);
  }
  return out;
}

/** The document a `filter`'s `url()` names a `<filter>` of by a URL of its
 *  own, as a store keeps it, and the id of the `<filter>`; null for one of
 *  the document it is in, or of a `data:` URL. */
export function filterDocument(
  url: string,
): { url: string; id: string } | null {
  if (/^(?:#|data:)/i.test(url)) return null;
  const { url: at, ...request } = corsOfKey(url);
  const hash = at.indexOf('#');
  return {
    // asked for by CORS, as what a drawing names is (`urlDocuments`)
    url: requestKeyed(hash < 0 ? at : at.slice(0, hash), {
      ...request,
      mode: request.mode ?? 'anonymous',
    }),
    id: hash < 0 ? '' : at.slice(hash + 1),
  };
}

function filterFunction(
  part: string,
  ctx: UnitContext,
): FilterFunction | undefined {
  const modified = parseModifiedUrl(part);
  if (modified === undefined) return undefined;
  if (modified) {
    const at = modified.url ?? '';
    const { crossOrigin, integrity, referrerPolicy } = modified.modifiers;
    // one in the document, or written out in its URL, makes no request
    const url = /^(?:#|data:|$)/i.test(at)
      ? at
      : requestKeyed(at, {
          mode: crossOrigin ?? null,
          integrity,
          referrerPolicy,
        });
    return { fn: 'url', url, scale: ctx.scale };
  }
  const url = /^url\(\s*(['"]?)(.*?)\1\s*\)$/is.exec(part);
  if (url) return { fn: 'url', url: url[2], scale: ctx.scale };
  const m = /^([a-z-]+)\((.*)\)$/is.exec(part);
  if (!m) return undefined;
  const name = m[1].toLowerCase();
  const arg = m[2].trim();
  if (name in DEFAULT_AMOUNT) {
    if (!arg) return { fn: name as 'grayscale', amount: DEFAULT_AMOUNT[name] };
    // a length in a calculation, `sign(1em - 1px)`, of the element's units
    const read = parseFactor(arg, ctx);
    // none of them takes a negative amount, which a math function is
    // clamped from (CSS Values 4, 10.12); and one that is a share of the
    // effect is all of it past 100% (Filter Effects 1, 13.1)
    if (read === null || (read < 0 && !arg.includes('('))) return undefined;
    const amount = UNIT_AMOUNTS.has(name)
      ? Math.min(1, Math.max(0, read))
      : Math.max(0, read);
    return { fn: name as 'grayscale', amount };
  }
  switch (name) {
    case 'hue-rotate': {
      if (!arg) return { fn: 'hue-rotate', angle: 0 };
      const angle = parseAngle(arg, true, ctx);
      return angle === null ? undefined : { fn: 'hue-rotate', angle };
    }
    case 'blur': {
      if (!arg) return { fn: 'blur', radius: 0 };
      const radius = parseLength(arg, ctx);
      // a length, and not a percentage of anything
      if (typeof radius !== 'number' || radius < 0) return undefined;
      return { fn: 'blur', radius };
    }
    case 'drop-shadow':
      return dropShadow(arg, ctx);
  }
  return undefined;
}

/** `drop-shadow()`'s argument: a colour, before or after two or three
 *  lengths written together — the offset across, down and a blur that is
 *  not negative — and no spread, which a shadow of an image's alpha does
 *  not have (Filter Effects 1, 13). */
function dropShadow(arg: string, ctx: UnitContext): FilterFunction | undefined {
  let color: string | null = null;
  const lengths: number[] = [];
  let closed = false;
  for (const token of splitValue(arg)) {
    const len = parseLength(token, ctx);
    if (typeof len === 'number') {
      if (closed || lengths.length === 3) return undefined;
      lengths.push(len);
      continue;
    }
    const c = parseColor(token);
    if (c === null || color !== null) return undefined;
    color = c;
    closed = lengths.length > 0;
  }
  if (lengths.length < 2) return undefined;
  const [x, y, blur = 0] = lengths;
  if (blur < 0) return undefined;
  return { fn: 'drop-shadow', x, y, blur, color: color ?? 'currentColor' };
}

/**
 * What a function is at nothing — its "initial value for interpolation"
 * (Filter Effects 1, 10.4): the function that leaves the image as it is,
 * which `none` at one end of an interpolation is a list of, and a shorter
 * list is filled out with.
 */
function atNothing(f: FilterFunction): FilterFunction {
  switch (f.fn) {
    case 'hue-rotate':
      return { fn: 'hue-rotate', angle: 0 };
    case 'blur':
      return { fn: 'blur', radius: 0 };
    case 'drop-shadow':
      return { fn: 'drop-shadow', x: 0, y: 0, blur: 0, color: 'transparent' };
    case 'url':
      return f;
    case 'grayscale':
    case 'invert':
    case 'sepia':
      return { fn: f.fn, amount: 0 };
    default:
      return { fn: f.fn, amount: 1 };
  }
}

/**
 * Whether what a list is run over comes out as opaque as it went in, so that
 * it hides what is under it where it did: no colour function changes alpha,
 * and a `drop-shadow()` draws what it is cast from over the shadow. A
 * `blur()` fades the edges, an `opacity()` below 1 all of it, and a `url()`
 * may do anything.
 */
export function keepsOpaque(
  filters: readonly FilterFunction[] | null,
): boolean {
  return (
    !filters ||
    filters.every((f) =>
      f.fn === 'opacity' ? f.amount >= 1 : f.fn !== 'blur' && f.fn !== 'url',
    )
  );
}

/**
 * The list `q` of the way from `a` to `b` (Filter Effects 1, 10.4): function
 * by function where the two are alike in the order they are written, the
 * shorter filled out with the longer's functions at nothing, and `none` a
 * list of the other's at nothing. Undefined where they are not alike, or
 * either refers to a `<filter>`, and the property goes over at half-way.
 * `mix` is the interpolation of one function's fields, a colour's among
 * them, which is the caller's.
 */
export function interpolateFilters(
  a: readonly FilterFunction[] | null,
  b: readonly FilterFunction[] | null,
  q: number,
  mix: (x: unknown, y: unknown, q: number) => unknown,
): FilterFunction[] | null | undefined {
  if (!a && !b) return null;
  const from = a ?? [];
  const to = b ?? [];
  const n = Math.max(from.length, to.length);
  const out: FilterFunction[] = [];
  for (let i = 0; i < n; i += 1) {
    const x = from[i] ?? atNothing(to[i]);
    const y = to[i] ?? atNothing(from[i]);
    if (x.fn !== y.fn || x.fn === 'url') return undefined;
    const value = mix(x, y, q);
    if (value === undefined) return undefined;
    out.push(value as FilterFunction);
  }
  return out;
}

/**
 * Two lists accumulated (Filter Effects 1, 15.4): function by function where
 * they are alike in the order written, the shorter filled out with the
 * longer's functions at nothing, each amount added onto the other's less
 * the function's value at nothing — `brightness(0.5)` onto
 * `brightness(0.25)` is `brightness(-0.25)`, which the interpolation after
 * it brings back into range. Undefined where they are not alike, or a
 * function is a shadow or a `<filter>`, and the value replaces what is
 * under it.
 */
export function accumulateFilters(
  under: readonly FilterFunction[],
  value: readonly FilterFunction[],
): FilterFunction[] | undefined {
  const n = Math.max(under.length, value.length);
  const out: FilterFunction[] = [];
  for (let i = 0; i < n; i += 1) {
    const x = under[i] ?? atNothing(value[i]);
    const y = value[i] ?? atNothing(under[i]);
    if (x.fn !== y.fn) return undefined;
    if (x.fn === 'hue-rotate' && y.fn === 'hue-rotate') {
      out.push({ fn: 'hue-rotate', angle: x.angle + y.angle });
    } else if (x.fn === 'blur' && y.fn === 'blur') {
      out.push({ fn: 'blur', radius: x.radius + y.radius });
    } else if ('amount' in x && 'amount' in y) {
      const zero = (atNothing(x) as { amount: number }).amount;
      out.push({ fn: x.fn, amount: x.amount + y.amount - zero });
    } else return undefined;
  }
  return out;
}

/** A colour function as a matrix over straight RGB in 0–255: three rows,
 *  each the weights of red, green and blue and an offset. Alpha is left
 *  as it is. */
export type ColourMatrix = Float64Array;

/** What a `filter` list does that the pass can do: its colour matrices in
 *  the order written, each one's result clamped before the next, as each
 *  function's is; the blur; the shadows; and what alpha is multiplied by. */
export interface ColourFilter {
  matrices: ColourMatrix[];
  /** The standard deviation of the blur its `blur()`s come to, in device
   *  pixels: the root of the sum of their squares, as two Gaussians make
   *  one. 0 for none. Each colour function is a linear map on
   *  premultiplied colour, which a blur, a weighted sum of premultiplied
   *  pixels, commutes with, so where in the list a blur is written changes
   *  nothing but where the clamps fall, and it is run after them. */
  blur: number;
  /** What two filters with one key do the same (`matricesKey`, the blur
   *  and the shadows, their colours as written). */
  key: string;
  /** The colour functions and the blur as a filter list a 2d context takes
   *  — canvas's `filter`, which react-x11's native context runs
   *  (`FilterStore`'s `through`) — without `opacity()`, which is the box's
   *  opacity. */
  css: string;
  alpha: number;
  /**
   * Where the list has a `drop-shadow()`, all of it but `opacity()` as the
   * steps it is run in, in the order written: a shadow is cast from what
   * the functions before it made, and the functions after it run over the
   * shadow too, so the matrices, the blur and `css` above no longer say
   * what it does. Null where it has none.
   */
  steps: FilterStep[] | null;
}

/** One step of a list with a `drop-shadow()` in it (`ColourFilter.steps`):
 *  the colour functions and the blurs written together, as `ColourFilter`
 *  takes a whole list without one; or a shadow. */
export type FilterStep =
  | {
      kind: 'colour';
      matrices: ColourMatrix[];
      blur: number;
      css: string;
    }
  | {
      kind: 'shadow';
      /** The offset across and down, and the standard deviation of the
       *  blur, in device pixels. */
      x: number;
      y: number;
      blur: number;
      /** As `parseColor` left it, `currentColor` included: the caller's
       *  to resolve against the box's colour (`inkColor`). */
      color: string;
    }
  /** A `url()`'s `<filter>`, by the id it names, as the list has it: the
   *  caller's to compile for the box (`compileFilter`) into a `graph` step,
   *  or to drop the list for where it names no `<filter>`. */
  | { kind: 'svg'; url: string; scale: number }
  /** A `<filter>` compiled for the box and the surface it is run on: its
   *  region and subregions in the surface's pixels. */
  | { kind: 'graph'; filter: CompiledFilter; key: string }
  /** What was made, as the luminance it is in a `<mask>`: its luminance
   *  times its alpha for an alpha, in black (CSS Masking 1, 8.2). */
  | { kind: 'luminance' };

/** The colour functions, the blur and the shadows of a `filter` list
 *  (`ColourFilter`); null where there are none and alpha is left as it is,
 *  and only what the colour functions leave as they are is in the list. */
export function colourFilter(
  list: readonly FilterFunction[] | null,
): ColourFilter | null {
  if (!list) return null;
  const all: ColourMatrix[] = [];
  const steps: FilterStep[] = [];
  let matrices: ColourMatrix[] = [];
  let css: string[] = [];
  let alpha = 1;
  let blur2 = 0;
  let total2 = 0;
  let shadows = false;
  const close = () => {
    if (!matrices.length && !(blur2 > 0)) return;
    const blur = Math.sqrt(blur2);
    if (blur > 0) css.push(`blur(${blur}px)`);
    steps.push({ kind: 'colour', matrices, blur, css: css.join(' ') });
    matrices = [];
    css = [];
    blur2 = 0;
  };
  for (const f of list) {
    if (f.fn === 'url') {
      // a step of its own, run over the pixels in its place in the list;
      // one that names no `<filter>` has the whole list ignored (Filter
      // Effects 1, 4), which only the caller can tell
      close();
      shadows = true;
      steps.push({ kind: 'svg', url: f.url, scale: f.scale });
      continue;
    }
    if (f.fn === 'opacity') {
      alpha *= unit(f.amount);
      continue;
    }
    if (f.fn === 'blur') {
      blur2 += f.radius * f.radius;
      total2 += f.radius * f.radius;
      continue;
    }
    if (f.fn === 'drop-shadow') {
      close();
      shadows = true;
      steps.push({
        kind: 'shadow',
        x: f.x,
        y: f.y,
        blur: f.blur,
        color: f.color,
      });
      continue;
    }
    const m = matrixOf(f);
    if (!m) continue;
    matrices.push(m);
    all.push(m);
    css.push(
      f.fn === 'hue-rotate'
        ? `hue-rotate(${f.angle}deg)`
        : `${f.fn}(${f.amount})`,
    );
  }
  const blur = Math.sqrt(total2);
  if (shadows) {
    close();
    return {
      matrices: all,
      blur,
      key: stepsKey(steps),
      css: '',
      alpha,
      steps,
    };
  }
  if (!all.length && alpha === 1 && !(blur > 0)) return null;
  if (blur > 0) css.push(`blur(${blur}px)`);
  return {
    matrices: all,
    blur,
    key: blur > 0 ? `${matricesKey(all)} blur ${blur}` : matricesKey(all),
    css: css.join(' '),
    alpha,
    steps: null,
  };
}

/** A key for a list of steps, its shadows' colours as they are given:
 *  two lists with one key do the same. */
export function stepsKey(steps: readonly FilterStep[]): string {
  let key = '';
  for (const step of steps) {
    key +=
      step.kind === 'colour'
        ? `${matricesKey(step.matrices)} blur ${step.blur}|`
        : step.kind === 'shadow'
          ? `shadow ${step.x} ${step.y} ${step.blur} ${step.color}|`
          : step.kind === 'svg'
            ? `svg ${step.url}|`
            : step.kind === 'graph'
              ? `graph ${step.key}|`
              : 'luminance|';
  }
  return key;
}

/** Whether a filter has anything the pass runs over a group's pixels: a
 *  colour matrix, a blur or a shadow. */
export function runsOverPixels(colour: ColourFilter | null): boolean {
  return (
    !!colour &&
    (colour.matrices.length > 0 || colour.blur > 0 || !!colour.steps)
  );
}

/** How far past what a box draws its filter's output reaches, each side. */
export interface FilterOutsets {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * How far past what a box and all it holds draw a `filter` list draws, in
 * the order written: each `blur()` three of its standard deviations
 * further, as far as a Gaussian shows (Skia's blur, and so Chrome's ink
 * overflow, is outset by 3σ), and each `drop-shadow()` as far as what came
 * before it reaches, moved by its offset and grown by three of its
 * deviations. Null where it reaches no further — neither, or a `url()`,
 * which has the whole list ignored (Filter Effects 1, 4). It is ink, and no
 * scrollable overflow.
 */
export function filterOutsets(
  list: readonly FilterFunction[] | null,
): FilterOutsets | null {
  if (!list) return null;
  let left = 0;
  let top = 0;
  let right = 0;
  let bottom = 0;
  for (const f of list) {
    // a `<filter>`'s region is the caller's to add, for the box
    if (f.fn === 'url') continue;
    if (f.fn === 'blur' && f.radius > 0) {
      const reach = Math.ceil(3 * f.radius);
      left += reach;
      top += reach;
      right += reach;
      bottom += reach;
    } else if (f.fn === 'drop-shadow') {
      const reach = Math.ceil(3 * f.blur);
      left = Math.max(left, left + reach - f.x);
      top = Math.max(top, top + reach - f.y);
      right = Math.max(right, right + reach + f.x);
      bottom = Math.max(bottom, bottom + reach + f.y);
    }
  }
  return left > 0 || top > 0 || right > 0 || bottom > 0
    ? {
        left: Math.ceil(left),
        top: Math.ceil(top),
        right: Math.ceil(right),
        bottom: Math.ceil(bottom),
      }
    : null;
}

/**
 * A `backdrop-filter` list as what a 2d context's `filter` takes — canvas's,
 * which react-x11's native context runs, `blur()` among it: the standard
 * deviation of the blur the list's blurs come to, the root of the sum of
 * their squares, in device pixels, and the rest of it, its colour functions
 * and an `opacity()`, as a list (`colours`). Null for a list that draws
 * nothing, or names a `url()`, which has the whole list ignored (Filter
 * Effects 1, 4). A `drop-shadow()` in it, of what the backdrop itself has
 * under it, no context's `filter` runs: such a list has its `steps` too, to
 * run over the backdrop read back.
 */
export function backdropFilter(
  list: readonly FilterFunction[],
): { colours: string; blur: number; steps?: FilterStep[] } | null {
  if (list.some((f) => f.fn === 'url')) return null;
  const colour = colourFilter(
    list.filter((f) => f.fn !== 'blur' && f.fn !== 'drop-shadow'),
  );
  let blur2 = 0;
  for (const f of list) if (f.fn === 'blur') blur2 += f.radius * f.radius;
  const blur = Math.sqrt(blur2);
  const parts: string[] = [];
  if (colour?.css) parts.push(colour.css);
  if (colour && colour.alpha < 1) parts.push(`opacity(${colour.alpha})`);
  const steps = list.some((f) => f.fn === 'drop-shadow')
    ? colourFilter(list)?.steps
    : null;
  if (!(blur > 0) && !parts.length && !steps) return null;
  const made = { colours: parts.join(' '), blur };
  return steps ? { ...made, steps } : made;
}

/** One colour function's matrix, null where it leaves every colour as it
 *  is (Filter Effects 1, 13). */
function matrixOf(f: FilterFunction): ColourMatrix | null {
  switch (f.fn) {
    case 'grayscale': {
      const a = unit(f.amount);
      if (a === 0) return null;
      const k = 1 - a;
      return rows(
        [0.2126 + 0.7874 * k, 0.7152 - 0.7152 * k, 0.0722 - 0.0722 * k],
        [0.2126 - 0.2126 * k, 0.7152 + 0.2848 * k, 0.0722 - 0.0722 * k],
        [0.2126 - 0.2126 * k, 0.7152 - 0.7152 * k, 0.0722 + 0.9278 * k],
      );
    }
    case 'sepia': {
      const a = unit(f.amount);
      if (a === 0) return null;
      const k = 1 - a;
      return rows(
        [0.393 + 0.607 * k, 0.769 - 0.769 * k, 0.189 - 0.189 * k],
        [0.349 - 0.349 * k, 0.686 + 0.314 * k, 0.168 - 0.168 * k],
        [0.272 - 0.272 * k, 0.534 - 0.534 * k, 0.131 + 0.869 * k],
      );
    }
    case 'saturate': {
      const s = Math.max(0, f.amount);
      if (s === 1) return null;
      return rows(
        [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s],
        [0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s],
        [0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s],
      );
    }
    case 'hue-rotate': {
      if (f.angle % 360 === 0) return null;
      const t = (f.angle * Math.PI) / 180;
      const c = Math.cos(t);
      const s = Math.sin(t);
      return rows(
        [
          0.213 + c * 0.787 - s * 0.213,
          0.715 - c * 0.715 - s * 0.715,
          0.072 - c * 0.072 + s * 0.928,
        ],
        [
          0.213 - c * 0.213 + s * 0.143,
          0.715 + c * 0.285 + s * 0.14,
          0.072 - c * 0.072 - s * 0.283,
        ],
        [
          0.213 - c * 0.213 - s * 0.787,
          0.715 - c * 0.715 + s * 0.715,
          0.072 + c * 0.928 + s * 0.072,
        ],
      );
    }
    // `feComponentTransfer`'s `linear`: each channel times a slope, plus
    // an intercept
    case 'brightness': {
      const b = Math.max(0, f.amount);
      return b === 1 ? null : linear(b, 0);
    }
    case 'contrast': {
      const c = Math.max(0, f.amount);
      return c === 1 ? null : linear(c, 0.5 - 0.5 * c);
    }
    case 'invert': {
      const a = unit(f.amount);
      return a === 0 ? null : linear(1 - 2 * a, a);
    }
  }
  return null;
}

/** An amount that is a share of the effect: more than all of it is all of
 *  it (Filter Effects 1, 13), and an easing that overshoots below none of
 *  it is none. */
function unit(amount: number): number {
  return amount < 0 ? 0 : amount > 1 ? 1 : amount;
}

function rows(r: number[], g: number[], b: number[]): ColourMatrix {
  return Float64Array.of(...r, 0, ...g, 0, ...b, 0);
}

/** A slope and an intercept, the intercept a fraction of full. */
function linear(slope: number, intercept: number): ColourMatrix {
  const at = intercept * 255;
  return Float64Array.of(slope, 0, 0, at, 0, slope, 0, at, 0, 0, slope, at);
}

/** A key for a list of matrices: two lists with one key do the same. */
export function matricesKey(matrices: readonly ColourMatrix[]): string {
  let key = '';
  for (const m of matrices) key += `${m.join(',')};`;
  return key;
}

/**
 * The matrices run over straight RGBA pixels, `src` into `dst` — the two
 * the same length, and as `getImageData` hands them over and
 * `putImageData` takes them — each function's result clamped to what a
 * channel holds before the next, as Filter Effects 1 has it. A pixel with
 * no alpha is left with none: its colour is no colour.
 */
export function applyMatrices(
  src: Uint8ClampedArray | Uint8Array,
  dst: Uint8ClampedArray,
  matrices: readonly ColourMatrix[],
): void {
  const n = src.length;
  if (matrices.length === 1) {
    // one function, which is nearly every list: no clamping between, and
    // the store into a clamped array clamps and rounds the result
    const [m0, m1, m2, m3, m4, m5, m6, m7, m8, m9, m10, m11] = matrices[0];
    for (let i = 0; i < n; i += 4) {
      const a = src[i + 3];
      dst[i + 3] = a;
      if (a === 0) {
        dst[i] = 0;
        dst[i + 1] = 0;
        dst[i + 2] = 0;
        continue;
      }
      const r = src[i];
      const g = src[i + 1];
      const b = src[i + 2];
      dst[i] = m0 * r + m1 * g + m2 * b + m3;
      dst[i + 1] = m4 * r + m5 * g + m6 * b + m7;
      dst[i + 2] = m8 * r + m9 * g + m10 * b + m11;
    }
    return;
  }
  for (let i = 0; i < n; i += 4) {
    const a = src[i + 3];
    dst[i + 3] = a;
    if (a === 0) {
      dst[i] = 0;
      dst[i + 1] = 0;
      dst[i + 2] = 0;
      continue;
    }
    let r = src[i];
    let g = src[i + 1];
    let b = src[i + 2];
    for (const m of matrices) {
      const r1 = m[0] * r + m[1] * g + m[2] * b + m[3];
      const g1 = m[4] * r + m[5] * g + m[6] * b + m[7];
      const b1 = m[8] * r + m[9] * g + m[10] * b + m[11];
      r = r1 < 0 ? 0 : r1 > 255 ? 255 : r1;
      g = g1 < 0 ? 0 : g1 > 255 ? 255 : g1;
      b = b1 < 0 ? 0 : b1 > 255 ? 255 : b1;
    }
    dst[i] = r;
    dst[i + 1] = g;
    dst[i + 2] = b;
  }
}

/**
 * A Gaussian of standard deviation `sigma` run over straight RGBA pixels in
 * place — on premultiplied colour, as a filter primitive works, with
 * nothing past the edges — the way `feGaussianBlur` has it (Filter Effects
 * 1, 9.15): from a deviation of 2 up, three box blurs one after the other
 * across and three down, which come to within a few percent of the
 * Gaussian; under it, the Gaussian itself, a kernel three deviations each
 * side. Run where no context runs a filter itself, over the pixels read
 * back for a box (`FilterStore.filtered`).
 */
export function blurPixels(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  sigma: number,
): void {
  if (!(sigma > 0) || width <= 0 || height <= 0) return;
  const n = width * height;
  const planes = [
    new Float32Array(n),
    new Float32Array(n),
    new Float32Array(n),
    new Float32Array(n),
  ];
  const [r, g, b, alpha] = planes;
  for (let p = 0, i = 0; p < n; p += 1, i += 4) {
    const a = data[i + 3];
    if (a === 0) continue;
    const k = a / 255;
    r[p] = data[i] * k;
    g[p] = data[i + 1] * k;
    b[p] = data[i + 2] * k;
    alpha[p] = a;
  }
  blurPlanes(planes, width, height, sigma);
  for (let p = 0, i = 0; p < n; p += 1, i += 4) {
    const a = alpha[p];
    if (!(a > 0.5)) {
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
      data[i + 3] = 0;
      continue;
    }
    const k = 255 / a;
    data[i] = r[p] * k;
    data[i + 1] = g[p] * k;
    data[i + 2] = b[p] * k;
    data[i + 3] = a;
  }
}

/** `blurPixels`' Gaussian over planes of one value a pixel, each in
 *  place. */
function blurPlanes(
  planes: readonly Float32Array[],
  width: number,
  height: number,
  sigma: number,
): void {
  const pass = blurPass(sigma);
  const long = Math.max(width, height);
  const line = new Float64Array(long);
  const spare = new Float64Array(long);
  for (const plane of planes) {
    for (let y = 0; y < height; y += 1) {
      const at = y * width;
      for (let x = 0; x < width; x += 1) line[x] = plane[at + x];
      const out = pass(line, spare, width);
      for (let x = 0; x < width; x += 1) plane[at + x] = out[x];
    }
    for (let x = 0; x < width; x += 1) {
      for (let y = 0; y < height; y += 1) line[y] = plane[y * width + x];
      const out = pass(line, spare, height);
      for (let y = 0; y < height; y += 1) plane[y * width + x] = out[y];
    }
  }
}

/**
 * The steps of a list with a `drop-shadow()` in it run over straight RGBA
 * pixels in place, in the order written (`ColourFilter.steps`), each
 * shadow's colour resolved: the colour functions and the blurs as
 * `applyMatrices` and `blurPixels` run them, and each shadow cast from
 * what is there so far (`castShadow`).
 */
export function runSteps(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  steps: readonly FilterStep[],
): void {
  // what the `feImage`s show is below the source, and is none of what the
  // functions before their `<filter>` are run over
  const stacks =
    steps.length > 1
      ? steps.map((step) =>
          step.kind === 'graph' && step.filter.stacked?.length
            ? stackedImages(data, width, height, step.filter, true)
            : null,
        )
      : null;
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    if (step.kind === 'colour') {
      if (step.matrices.length) applyMatrices(data, data, step.matrices);
      if (step.blur > 0) blurPixels(data, width, height, step.blur);
    } else if (step.kind === 'shadow') {
      castShadow(data, width, height, step);
    } else if (step.kind === 'graph') {
      runGraph(data, width, height, step.filter, stacks?.[i] ?? null);
    } else if (step.kind === 'luminance') {
      for (let j = 0; j < data.length; j += 4) {
        const light =
          0.2125 * data[j] + 0.7154 * data[j + 1] + 0.0721 * data[j + 2];
        data[j + 3] = Math.round((light / 255) * data[j + 3]);
        data[j] = data[j + 1] = data[j + 2] = 0;
      }
    }
  }
}

/** What each `feImage` of an element shows, read off the rows below the
 *  source, a region's height apart (`CompiledFilter.stacked`), by the name
 *  it goes by there; `taken` off them, where something else is run over the
 *  pixels before the filter. */
function stackedImages(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  filter: CompiledFilter,
  taken = false,
): Map<string, StraightPixels> {
  const { x: rx, y: ry, width: rw, height: rh } = filter.region;
  const from = filter.stackTop ?? ry + rh;
  const images = new Map<string, StraightPixels>();
  filter.stacked?.forEach((id, at) => {
    const out = new Uint8ClampedArray(rw * rh * 4);
    const x0 = Math.max(0, rx);
    const x1 = Math.min(width, rx + rw);
    for (let y = 0; y < rh; y += 1) {
      const sy = from + at * rh + y;
      if (sy < 0 || sy >= height || x1 <= x0) continue;
      const row = data.subarray((sy * width + x0) * 4, (sy * width + x1) * 4);
      out.set(row, (y * rw + x0 - rx) * 4);
      if (taken) row.fill(0);
    }
    images.set(id, { width: rw, height: rh, data: out });
  });
  return images;
}

/**
 * A `<filter>` compiled for the pixels it is run over, in place: what is
 * in its region is the source graphic, and what it makes there is all
 * there is, past the region nothing (Filter Effects 1, 9.5).
 */
function runGraph(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  filter: CompiledFilter,
  stacked: ReadonlyMap<string, StraightPixels> | null,
): void {
  const { x: rx, y: ry, width: rw, height: rh } = filter.region;
  const source = new Uint8ClampedArray(rw * rh * 4);
  for (let y = 0; y < rh; y += 1) {
    const sy = ry + y;
    if (sy < 0 || sy >= height) continue;
    for (let x = 0; x < rw; x += 1) {
      const sx = rx + x;
      if (sx < 0 || sx >= width) continue;
      const i = (y * rw + x) * 4;
      const j = (sy * width + sx) * 4;
      source[i] = data[j];
      source[i + 1] = data[j + 1];
      source[i + 2] = data[j + 2];
      source[i + 3] = data[j + 3];
    }
  }
  const images =
    stacked ??
    (filter.stacked?.length
      ? stackedImages(data, width, height, filter)
      : null);
  const out = runFilter(
    filter,
    { width: rw, height: rh, data: source },
    {
      image: (prim) => {
        const href = String(prim.params.href ?? '');
        const named = filter.images?.get(href);
        if (named) return named;
        return images?.get(href.startsWith('#') ? href.slice(1) : href) ?? null;
      },
    },
  );
  data.fill(0);
  for (let y = 0; y < rh; y += 1) {
    const sy = ry + y;
    if (sy < 0 || sy >= height) continue;
    for (let x = 0; x < rw; x += 1) {
      const sx = rx + x;
      if (sx < 0 || sx >= width) continue;
      const i = (y * rw + x) * 4;
      const j = (sy * width + sx) * 4;
      data[j] = out.data[i];
      data[j + 1] = out.data[i + 1];
      data[j + 2] = out.data[i + 2];
      data[j + 3] = out.data[i + 3];
    }
  }
}

/**
 * `runGraph` again where rows `r0` to `r1` of the pixels it is run over
 * changed, and nothing else of them since `out` was what it made of them:
 * the rows of `out` the change can reach are made again, from `data`, and
 * the rest kept. It runs the filter over the rows `bandFor` says those read,
 * which come out as a run over all of the region makes them. A hover in glisse's sidebar changes a
 * few rows between the two bands its scroll edges blur, and ran all 46 of
 * the filter's primitives over all of its height. False where it cannot
 * say, and the caller runs all of it: a primitive `bandFor` does not know,
 * an `feImage` of an element, or a band most of the region tall.
 */
export function runGraphRows(
  out: Uint8ClampedArray,
  data: Uint8ClampedArray,
  width: number,
  height: number,
  filter: CompiledFilter,
  r0: number,
  r1: number,
): boolean {
  if (filter.stacked?.length || filter.images?.size) return false;
  const { x: rx, y: ry, width: rw, height: rh } = filter.region;
  const o0 = Math.max(0, r0 - ry);
  const o1 = Math.min(rh, r1 - ry);
  // what changed is outside what the filter reads: nothing it makes moves
  if (o1 <= o0) return true;
  const reach = bandFor(filter, o0, o1);
  if (!reach) return false;
  const [m0, m1] = reach.rows;
  // nothing it makes can move
  if (m0 >= m1) return true;
  const [b0, b1] = reach.band;
  if ((b1 - b0) * 2 > rh) return false;
  const band = { y0: b0, y1: b1 };
  const bh = band.y1 - band.y0;
  const source = new Uint8ClampedArray(rw * bh * 4);
  for (let y = 0; y < bh; y += 1) {
    const sy = ry + band.y0 + y;
    if (sy < 0 || sy >= height) continue;
    for (let x = 0; x < rw; x += 1) {
      const sx = rx + x;
      if (sx < 0 || sx >= width) continue;
      const i = (y * rw + x) * 4;
      const j = (sy * width + sx) * 4;
      source[i] = data[j];
      source[i + 1] = data[j + 1];
      source[i + 2] = data[j + 2];
      source[i + 3] = data[j + 3];
    }
  }
  const made = runFilter(
    { ...filter, region: { ...filter.region, y: ry + band.y0, height: bh } },
    { width: rw, height: bh, data: source },
  );
  for (let y = m0; y < m1; y += 1) {
    const sy = ry + y;
    if (sy < 0 || sy >= height) continue;
    for (let x = 0; x < rw; x += 1) {
      const sx = rx + x;
      if (sx < 0 || sx >= width) continue;
      const i = ((y - band.y0) * rw + x) * 4;
      const j = (sy * width + sx) * 4;
      out[j] = made.data[i];
      out[j + 1] = made.data[i + 1];
      out[j + 2] = made.data[i + 2];
      out[j + 3] = made.data[i + 3];
    }
  }
  return true;
}

/** The blurred casts of `castShadow`, newest last, by what they were cast
 *  from. Read-only once made. */
const CAST_KEPT = new Map<string, Float32Array>();
const CAST_KEPT_BYTES = 32 << 20;

/**
 * `drop-shadow()` over straight RGBA pixels in place (Filter Effects 1,
 * 13): what is there, over its alpha moved by the offset, blurred by the
 * shadow's deviation — Chrome takes the length as the deviation, where a
 * `box-shadow`'s is twice it — and filled with the shadow's colour, on
 * premultiplied colour. The offset is taken to the nearest pixel; nothing
 * past the edges casts anything.
 */
export function castShadow(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  shadow: { x: number; y: number; blur: number; color: string },
): void {
  const rgba = rgbaOf(shadow.color);
  if (!rgba || !(rgba[3] > 0)) return;
  const [sr, sg, sb, sa] = rgba;
  const dx = Math.round(shadow.x);
  const dy = Math.round(shadow.y);
  const n = width * height;
  // The blurred cast is a function of the alpha plane alone, and a group
  // that repaints inside an opaque window (a canvas drawn on, a chart
  // ticking) leaves its alpha as it was: kept by a hash of it, so the
  // blur, nearly all of this, is done when the silhouette changes.
  let h1 = 0x811c9dc5;
  let h2 = 0x9747b28c;
  for (let i = 3; i < n * 4; i += 4) {
    const a = data[i];
    h1 = Math.imul(h1 ^ a, 0x01000193);
    h2 = Math.imul(h2 + a, 0x85ebca6b) ^ (h2 >>> 13);
  }
  const key = `${width}x${height}/${dx},${dy}/${shadow.blur}/${sa}/${h1}/${h2}`;
  let cast = CAST_KEPT.get(key);
  if (cast) {
    CAST_KEPT.delete(key);
  } else {
    cast = new Float32Array(n);
    for (let y = Math.max(0, dy); y < Math.min(height, height + dy); y += 1) {
      const from = (y - dy) * width;
      const to = y * width;
      for (let x = Math.max(0, dx); x < Math.min(width, width + dx); x += 1) {
        cast[to + x] = (data[(from + x - dx) * 4 + 3] / 255) * sa;
      }
    }
    if (shadow.blur > 0) blurPlanes([cast], width, height, shadow.blur);
  }
  CAST_KEPT.set(key, cast);
  let bytes = 0;
  for (const kept of CAST_KEPT.values()) bytes += kept.byteLength;
  while (CAST_KEPT.size > 1 && bytes > CAST_KEPT_BYTES) {
    const [oldest, plane] = CAST_KEPT.entries().next().value as [
      string,
      Float32Array,
    ];
    CAST_KEPT.delete(oldest);
    bytes -= plane.byteLength;
  }
  const r = sr * 255;
  const g = sg * 255;
  const b = sb * 255;
  for (let p = 0, i = 0; p < n; p += 1, i += 4) {
    // a pixel nothing shows through has nothing cast under it
    if (data[i + 3] === 255) continue;
    const s = cast[p];
    if (!(s > 0)) continue;
    const a = data[i + 3] / 255;
    const under = s * (1 - a);
    const out = a + under;
    if (!(out > 0)) continue;
    data[i] = (data[i] * a + r * under) / out;
    data[i + 1] = (data[i + 1] * a + g * under) / out;
    data[i + 2] = (data[i + 2] * a + b * under) / out;
    data[i + 3] = out * 255;
  }
}

/**
 * One line's blur, `feGaussianBlur`'s: `line` and `spare` the two buffers
 * it moves between, the result in whichever it ends in. Three box blurs of
 * `d` where `d` is odd, each centred on the pixel; where it is even, two of
 * `d` centred on the boundaries either side of the pixel and one of `d + 1`
 * centred on it.
 */
/** How far a pass of `blurPass(sigma)` reaches along its line, each way:
 *  what a pixel of what it makes is read from. */
export function blurReach(sigma: number): number {
  if (!(sigma > 0)) return 0;
  if (sigma >= 2) {
    const d = Math.floor((sigma * 3 * Math.sqrt(2 * Math.PI)) / 4 + 0.5);
    // three box passes, each at most half the box past the pixel
    return 3 * ((d >> 1) + 1);
  }
  return Math.ceil(3 * sigma);
}

export function blurPass(
  sigma: number,
): (line: Float64Array, spare: Float64Array, len: number) => Float64Array {
  if (sigma >= 2) {
    const d = Math.floor((sigma * 3 * Math.sqrt(2 * Math.PI)) / 4 + 0.5);
    const half = d >> 1;
    const windows: [number, number][] =
      d % 2 === 1
        ? [
            [-half, half],
            [-half, half],
            [-half, half],
          ]
        : [
            [-half, half - 1],
            [-half + 1, half],
            [-half, half],
          ];
    return (line, spare, len) => {
      let from = line;
      let to = spare;
      for (const [lo, hi] of windows) {
        boxBlur(from, to, len, lo, hi);
        [from, to] = [to, from];
      }
      return from;
    };
  }
  const reach = Math.ceil(3 * sigma);
  const weights = new Float64Array(2 * reach + 1);
  let total = 0;
  for (let k = -reach; k <= reach; k += 1) {
    const w = Math.exp(-(k * k) / (2 * sigma * sigma));
    weights[k + reach] = w;
    total += w;
  }
  for (let k = 0; k < weights.length; k += 1) weights[k] /= total;
  return (line, spare, len) => {
    for (let i = 0; i < len; i += 1) {
      let sum = 0;
      const lo = Math.max(0, i - reach);
      const hi = Math.min(len - 1, i + reach);
      for (let j = lo; j <= hi; j += 1) sum += line[j] * weights[j - i + reach];
      spare[i] = sum;
    }
    return spare;
  };
}

/** The mean of `src` over the window from `i + lo` to `i + hi` into each
 *  `dst[i]`, what is past either end counting as nothing. */
function boxBlur(
  src: Float64Array,
  dst: Float64Array,
  len: number,
  lo: number,
  hi: number,
): void {
  const size = hi - lo + 1;
  let sum = 0;
  for (let k = Math.max(0, lo); k <= Math.min(len - 1, hi); k += 1) {
    sum += src[k];
  }
  for (let i = 0; i < len; i += 1) {
    dst[i] = sum / size;
    const enter = i + hi + 1;
    const leave = i + lo;
    if (enter < len) sum += src[enter];
    if (leave >= 0 && leave < len) sum -= src[leave];
  }
}
