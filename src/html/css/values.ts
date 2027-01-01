// CSS values: the length model, and the small parsers every property needs.
//
// The one decision worth stating is **when a unit resolves**. `em`, `rem`,
// `pt`, `pc`, `in`, `cm`, `mm`, `ex`, `ch`, `vw` and `vh` all resolve at
// *computed-style* time — they depend on the element's own font, the root
// font or the viewport, and all three are known before layout runs. `%` and
// `auto` do not: they need the containing block, which is layout's to know.
//
// That split is what makes a resize cheap. Restyling is the expensive half of
// the pipeline (selector matching, inheritance, shorthand expansion) and a
// resize does not need it: nothing in a computed style depends on the width
// except the percentages, and those were deliberately left unresolved so
// layout can resolve them against a new containing block on its own.
//
// Colours are the other half of that decision, from the other side: they are
// kept as **strings**, never parsed into components, since the only
// questions this renderer asks about a colour are "is it `transparent`" and
// "is it `currentColor`", both string comparisons. A named or hex colour
// goes to the context as written. A functional one is read once, in
// `color.ts`, and written back in the form every context reads the same.

import type { ComputedStyle, GapRule } from './style.js';
import { functionalColor, isModernColor, mixInOklab } from './color.js';
import {
  LARGEST,
  parseMath,
  parseMathFactor,
  parseMathNumber,
  resolveDeferred,
} from './calc.js';

/** A length that layout may still have to resolve. */
export type Len = number | Pct | 'auto';

/** A percentage of something layout knows and computed style does not. */
export interface Pct {
  pct: number;
  /** A length added to it: `calc(100% - 20px)`, or a background position
   *  written from its far edge, `right 10px`. */
  px?: number;
  /** In place of the two: `min()` or `max()` with a percentage among its
   *  arguments, which is a different sum at every base (`calc.ts`). */
  of?: {
    max: boolean;
    args: Len[];
    weights?: number[];
    text?: string;
    /** Whether it was a `clamp()`: `max(least, min(value, most))`, which a
     *  page reads as it was written (`comparedText`). */
    clamp?: boolean;
  };
}

/**
 * A calculation with a percentage in a number it makes, `calc(100% /
 * round(100% / 100px))`, kept as its text with every other length written
 * in device pixels (`resolveDeferred`), where it comes to a length against
 * a base: null where it does not.
 */
function deferredLength(
  value: string,
  px: (token: string) => number | null,
): Len | null {
  let failed = false;
  const text = value.replace(
    /([+-]?(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?)([a-z]+)(?![\w(])/gi,
    (token) => {
      const n = px(token);
      if (n === null) failed = true;
      return `${n}px`;
    },
  );
  if (failed) return null;
  return resolveDeferred(text, 400) !== null &&
    resolveDeferred(text, 100) !== null
    ? { pct: 0, of: { max: false, args: [], text } }
    : null;
}

export const AUTO = 'auto';

export function isPct(len: Len): len is Pct {
  return typeof len === 'object';
}

/**
 * A length against a base. `auto` and a percentage of an indefinite base
 * (`NaN`, which is what an unresolved containing block is) both answer
 * `fallback` — the caller's "then I decide", which for a width is
 * shrink-to-fit and for a margin is zero.
 */
export function resolve(len: Len, base: number, fallback = 0): number {
  if (typeof len === 'number') return len;
  if (len === AUTO) return fallback;
  if (!Number.isFinite(base)) {
    // A percentage of nothing known is nothing, and what a `calc()` adds
    // to it is still there: `calc(0% + 30px)` of an inline box's margin is
    // 30px in its block's intrinsic width, where the percentage is of the
    // width being found (CSS Sizing 3, 5.2.1). All of it came to nothing
    return fallback === 0 && !len.of ? (len.px ?? 0) : fallback;
  }
  const px = len.of ? compared(len.of, base) : ofBase(len, base);
  return px > LARGEST ? LARGEST : px < -LARGEST ? -LARGEST : px;
}

/** A gap between flex items or grid tracks: a length, or a percentage of
 *  the content box's size along it — of nothing where that is not known,
 *  as a gap in an intrinsic size is (CSS Box Alignment 3, 8.3). */
export function gapOf(len: Len, base: number): number {
  return Math.max(0, resolve(len, Number.isFinite(base) ? base : 0));
}

/** Resolve, but keep "indefinite" distinguishable from zero — what a height
 *  needs, since `height: 50%` of an auto-height parent is not `0`, it is
 *  "there is no height here". */
export function resolveOrNull(len: Len, base: number): number | null {
  if (typeof len === 'number') return len;
  if (len === AUTO || !Number.isFinite(base)) return null;
  return len.of ? compared(len.of, base) : ofBase(len, base);
}

function ofBase(len: Pct, base: number): number {
  return (len.pct / 100) * base + (len.px ?? 0);
}

function compared(
  of: { max: boolean; args: Len[]; weights?: number[]; text?: string },
  base: number,
): number {
  // a calculation a percentage made a number in, against the base
  if (of.text !== undefined) return resolveDeferred(of.text, base) ?? 0;
  // a weighted sum, which an interpolation makes of two (`mix`)
  if (of.weights) {
    let sum = 0;
    for (let i = 0; i < of.args.length; i += 1) {
      sum += (of.weights[i] ?? 0) * resolve(of.args[i], base);
    }
    return sum;
  }
  let out = of.max ? -Infinity : Infinity;
  for (const arg of of.args) {
    const v = resolve(arg, base);
    out = of.max ? Math.max(out, v) : Math.min(out, v);
  }
  return out;
}

/**
 * The context a length parses against.
 *
 * Every length that comes out of `parseLength` is in **device pixels** —
 * the unit the box tree, the paint and the hit tests all share. `em`, `rem`,
 * `vw` and `vh` are already device (the root font size and the viewport are
 * handed over that way); the absolute units are CSS pixels the author wrote,
 * and `scale` is how many device pixels one of those is (core's
 * `docs/scale.md`). At 1x it is the identity, which is how a renderer that
 * never multiplied passed every test and drew a `16px` heading eight logical
 * pixels tall on a retina panel.
 */
export interface UnitContext {
  /** The element's own `font-size`, already computed. */
  em: number;
  /** The root element's `font-size`. */
  rem: number;
  /** Viewport, for `vw`/`vh`/`vmin`/`vmax` and their kin (`viewportUnit`). */
  vw: number;
  vh: number;
  /** Told as a length in one of those is resolved — `vmin` and `vmax`
   *  read both sides — so the cascade knows which styles hold one, where
   *  a sheet that only mentions one, in a rule nothing matches, holds
   *  none (`Cascade.readsViewportWidth`). */
  viewport?: (unit: 'vw' | 'vh' | 'vmin' | 'vmax') => void;
  /** Whether the element's writing mode is vertical, where `vi` is the
   *  viewport's height and `vb` its width (`viewportUnit`). Absent, it is
   *  horizontal. */
  vertical?: () => boolean;
  /** Told as a length in `rem` is resolved, so the cascade knows a style
   *  holds one, which a change of the root's `font-size` reaches wherever
   *  the element is (`Cascade._remRead`). */
  remRead?: () => void;
  /** The content box of the element's nearest size container of an axis,
   *  in device pixels, for `cqw`, `cqh` and their kin (CSS Conditional 5,
   *  3.4) — the viewport's where there is none. Absent, the viewport's. The
   *  axis is physical: `inline` is the width and `block` the height, which
   *  `cqi` and `cqb` take by the element's writing mode. */
  cq?: (axis: 'inline' | 'block') => number;
  /** Device pixels per CSS pixel — the display scale, times the
   *  element's `zoom`s (`zoom`). */
  scale: number;
  /** The element's effective zoom, the `zoom`s from the root down to it
   *  multiplied, which `scale` and the viewport carry already; read where a
   *  length comes of something unzoomed, as `font-size: medium` does. */
  zoom?: number;
  /** The x-height of the font the lengths are in, asked only for a length
   *  in `ex`; half an em where it is missing. */
  ex?: () => number;
  /** The height of that font's capitals, asked only for a length in `cap`;
   *  seven tenths of an em where it is missing. */
  cap?: () => number;
  /** The advance of that font's "0", asked only for a length in `ch`; half
   *  an em where it is missing. */
  ch?: () => number;
  /** The advance of that font's "水", asked only for a length in `ic`; an
   *  em where it is missing. */
  ic?: () => number;
  /** A computed `font-family` list with the families the document loads
   *  itself, with `@font-face`, put as the text engine knows them — see
   *  `fonts.ts`. Absent, the list is the one the author wrote. */
  families?: (list: string) => string;
  /** The family a `font-family` list with no generic family at its end
   *  goes on to: the document's own, for a list an author wrote, and none
   *  for the UA sheet's, which names the host's faces. */
  fallbackFamily?: () => string | null;
  /** The list the UA sheet names the host's code face by (`monoFamily`),
   *  which stands for the generic `monospace` there — the face a browser
   *  sets that generic in is its own, a setting a reader can change — and
   *  null for a list an author wrote, which is that generic only where it
   *  says `monospace`. */
  codeFamily?: () => string | null;
  /** The element's line height and the root's, for `lh` and `rlh`, asked
   *  only for a length in them; 1.2em where they are missing. */
  lh?: () => number;
  rlh?: () => number;
  /** The root element's font's x-height, capital height, "0" and "水",
   *  for `rex`, `rcap`, `rch` and `ric` (CSS Values 4, 6.1.2), asked only
   *  for a length in them; what the root's font size comes to by the
   *  fractions above where they are missing. */
  rex?: () => number;
  rcap?: () => number;
  rch?: () => number;
  ric?: () => number;
  /** Every property at its initial value, which `initial` sets one to. */
  initial?: ComputedStyle;
  /** Whether the element is the root, whose parent style is no element's:
   *  `match-parent` has no parent's direction to read it in. */
  rootElement?: boolean;
  /** Whether the user agent's sheet sets a property, a longhand of it or
   *  a shorthand over it: where it does not, `revert` is `unset`. */
  uaSets?: (name: string) => boolean;
  /** The element's style from the user agent's rules alone, which an
   *  author's `revert` rolls a property back to (CSS Cascade 5, 7.3.3);
   *  null where the declaration being applied is the user agent's, whose
   *  `revert` is `unset`. */
  reverted?: () => ComputedStyle | null;
  /** The element's style from the layers under the one the declaration
   *  being applied is in, which an author's `revert-layer` rolls a
   *  property back to (CSS Cascade 5, 7.3.6); null where the declaration is
   *  the user agent's, whose `revert-layer` is `unset`, as it is in one
   *  layer. */
  revertedLayer?: () => ComputedStyle | null;
  /** The element's style from the candidates before the declaration's own
   *  in cascade order, its rule left out, which a `revert-rule` rolls a
   *  property back to (CSS Cascade 6, 7.4): as though the rule were not
   *  there. */
  revertedRule?: () => ComputedStyle | null;
  /** The palette's focus ring, which `-webkit-focus-ring-color` is. */
  focusRing?: string;
  /** The scheme the palette is, the reader's preference, which a
   *  `color-scheme` that names it takes (`usedColorScheme`); `initial`'s,
   *  which is `normal`'s, where it is missing. */
  paletteScheme?: 'light' | 'dark';
  /** The scheme the page's supported colour schemes come to, its `<meta
   *  name="color-scheme">`'s (HTML 4.2.5.4), which `normal` uses where the
   *  page has one; `initial`'s where it is missing. */
  pageScheme?: 'light' | 'dark';
  /** Each system colour as the `light-dark()` it is, the palette's in the
   *  palette's scheme (`systemColorTable`); Chrome's where it is missing. */
  systemColors?: Map<string, string>;
}

/** A CSS number (CSS Syntax 3 4.3.12): a sign, digits with at most one
 *  point and a digit after it, and an exponent — `1e1px` is ten pixels, and
 *  `1.px` is no length. */
const NUMBER_SRC = '[+-]?(?:\\d*\\.\\d+|\\d+)(?:e[+-]?\\d+)?';

const LENGTH_RE = new RegExp(
  `^(${NUMBER_SRC})(px|em|rem|pt|pc|in|cm|mm|ex|cap|ch|ic|lh|rlh|rex|rcap|rch|ric|[sld]?v(?:w|h|i|b|min|max)|cq(?:w|h|i|b|min|max)|q|%)?$`,
);

/**
 * The viewport unit a viewport-percentage length is (CSS Values 4, 6.1.2),
 * or null for another unit. The small, large and dynamic viewports —
 * `svh`, `lvh`, `dvh` and their kin — are the one viewport here, as they
 * are on a desktop, where no toolbar comes and goes over the page; and the
 * inline and block axes, `vi` and `vb`, are the element's own (CSS Values
 * 4, 6.1.2): the width and the height in a horizontal writing mode, and
 * the other way round in a vertical one.
 */
export function viewportUnit(
  unit: string,
  vertical = false,
): 'vw' | 'vh' | 'vmin' | 'vmax' | null {
  const u = unit.toLowerCase();
  const bare = /^[sld]v/.test(u) ? u.slice(1) : u;
  switch (bare) {
    case 'vw':
      return 'vw';
    case 'vi':
      return vertical ? 'vh' : 'vw';
    case 'vh':
      return 'vh';
    case 'vb':
      return vertical ? 'vw' : 'vh';
    case 'vmin':
    case 'vmax':
      return bare;
    default:
      return null;
  }
}

const NUMBER_RE = new RegExp(`^${NUMBER_SRC}$`, 'i');

/** A math function (CSS Values 4, 10): `calc()`, the comparisons, the
 *  stepped values, the trigonometric and exponential functions, the
 *  signs, and `progress()` (CSS Values 5, 10.1). */
const MATH =
  /^(?:-webkit-)?calc(?:-mix)?\(|^(?:min|max|clamp|round|mod|rem|sin|cos|tan|asin|acos|atan2?|pow|sqrt|hypot|log|exp|abs|sign|progress)\(/i;

/**
 * Parse a length. Returns `null` for anything that is not one, which is how
 * every caller tells "the author wrote something else" from "the author wrote
 * zero" — a distinction `0` cannot carry and which decides whether a
 * declaration is applied at all.
 *
 * A bare number is a length only when `bareIsPx` says so: it is right for a
 * `width="600"` presentation attribute and wrong for `line-height: 1.5`.
 */
export function parseLength(
  value: string,
  ctx: UnitContext,
  bareIsPx = false,
): Len | null {
  const v = value.trim().toLowerCase();
  if (v === 'auto') return AUTO;
  if (v === '0') return 0;
  const m = LENGTH_RE.exec(v);
  if (!m) {
    // `calc()` and its kin, down to pixels and a percentage (CSS Values 4 10)
    if (!MATH.test(v)) return null;
    const px = (token: string): number | null => {
      const len = parseLength(token, ctx);
      return typeof len === 'number' ? len : null;
    };
    return parseMath(v, px) ?? (v.includes('%') ? deferredLength(v, px) : null);
  }
  const n = Number(m[1]);
  const unit =
    m[2] &&
    (viewportUnit(m[2], /^[sld]?v[ib]$/.test(m[2]) && !!ctx.vertical?.()) ??
      m[2]);
  // a zero needs no unit however it is written — `-0`, `+0`, `0.0`
  if (!unit) return n === 0 ? 0 : bareIsPx ? n * ctx.scale : null;
  if (unit === '%') return { pct: n };
  // Kept to what a browser holds: a `1e308px` height or margin, which a
  // hostile or broken page writes, added up past what a number holds, and
  // the document's height came to infinity
  const px = n * unitScale(unit, ctx);
  return px > LARGEST ? LARGEST : px < -LARGEST ? -LARGEST : px;
}

/** Device pixels per one of `unit`. The absolute units are CSS pixels and
 *  multiples of them, so they carry the display scale; the relative ones
 *  resolve against values that are device already. */
function unitScale(unit: string, ctx: UnitContext): number {
  switch (unit) {
    case 'px':
      return ctx.scale;
    case 'em':
      return ctx.em;
    case 'rem':
      ctx.remRead?.();
      return ctx.rem;
    case 'pt':
      return (96 / 72) * ctx.scale;
    case 'pc':
      return 16 * ctx.scale;
    case 'in':
      return 96 * ctx.scale;
    case 'cm':
      return (96 / 2.54) * ctx.scale;
    case 'mm':
      return (96 / 25.4) * ctx.scale;
    case 'q':
      return (96 / 101.6) * ctx.scale;
    // The font's own x-height where the cascade was handed a way to ask
    // for it, and half an em where it was not, which is within a few
    // percent for most text faces — and for Ahem, whose x-height is 0.8em,
    // is not.
    case 'ex':
      return ctx.ex ? ctx.ex() : ctx.em * 0.5;
    // the height of its capitals, or its ascent where it states none, and
    // seven tenths of an em, about what most faces' are, where the cascade
    // cannot ask
    case 'cap':
      return ctx.cap ? ctx.cap() : ctx.em * 0.7;
    // the advance of the font's "0" (CSS Values 4, 6.1.1), where the
    // cascade can ask for it: half an em is Times's, a little under
    // Arial's, and half of Ahem's and a monospace font's
    case 'ch':
      return ctx.ch ? ctx.ch() : ctx.em * 0.5;
    // the advance of the font's "水", the ideograph CSS Values 4, 6.1.1
    // names, where the cascade can ask for it: an em, as an ideograph is
    // across, where it cannot
    case 'ic':
      return ctx.ic ? ctx.ic() : ctx.em;
    // the computed `line-height`, `normal` as the font's own (CSS Values
    // 4, 6.1.1)
    case 'lh':
      return ctx.lh ? ctx.lh() : ctx.em * 1.2;
    case 'rlh':
      return ctx.rlh ? ctx.rlh() : ctx.rem * 1.2;
    // the root element's font's, whatever font the element is in
    case 'rex':
      ctx.remRead?.();
      return ctx.rex ? ctx.rex() : ctx.rem * 0.5;
    case 'rcap':
      ctx.remRead?.();
      return ctx.rcap ? ctx.rcap() : ctx.rem * 0.7;
    case 'rch':
      ctx.remRead?.();
      return ctx.rch ? ctx.rch() : ctx.rem * 0.5;
    case 'ric':
      ctx.remRead?.();
      return ctx.ric ? ctx.ric() : ctx.rem;
    case 'vw':
      ctx.viewport?.('vw');
      return ctx.vw / 100;
    case 'vh':
      ctx.viewport?.('vh');
      return ctx.vh / 100;
    case 'vmin':
      ctx.viewport?.('vmin');
      return Math.min(ctx.vw, ctx.vh) / 100;
    case 'vmax':
      ctx.viewport?.('vmax');
      return Math.max(ctx.vw, ctx.vh) / 100;
    // a hundredth of the nearest size container's content box in an axis:
    // `cqw` and `cqh` its width and height, `cqi` and `cqb` the element's
    // own inline and block axes, which are its height and width in a
    // vertical writing mode (CSS Conditional 5, 3.4)
    case 'cqw':
      return containerAxis(ctx, 'inline') / 100;
    case 'cqh':
      return containerAxis(ctx, 'block') / 100;
    case 'cqi':
      return containerAxis(ctx, ctx.vertical?.() ? 'block' : 'inline') / 100;
    case 'cqb':
      return containerAxis(ctx, ctx.vertical?.() ? 'inline' : 'block') / 100;
    case 'cqmin':
      return (
        Math.min(containerAxis(ctx, 'inline'), containerAxis(ctx, 'block')) /
        100
      );
    case 'cqmax':
      return (
        Math.max(containerAxis(ctx, 'inline'), containerAxis(ctx, 'block')) /
        100
      );
    default:
      return 1;
  }
}

/** A size container's content box in an axis, or the viewport's where
 *  the context knows of none. */
function containerAxis(ctx: UnitContext, axis: 'inline' | 'block'): number {
  if (ctx.cq) return ctx.cq(axis);
  ctx.viewport?.(axis === 'inline' ? 'vw' : 'vh');
  return axis === 'inline' ? ctx.vw : ctx.vh;
}

/** Whether a value is a math function, which a property's range limits
 *  rather than refuses (CSS Values 4, 10.12). */
export function isMathFunction(value: string): boolean {
  return MATH.test(value.trim());
}

/** A plain number — `flex-grow`, `opacity`, `z-index`, `line-height`.
 *  `largest` is what a calculation's infinity comes to in a property that
 *  keeps more than a length does. */
export function parseNumber(value: string, largest?: number): number | null {
  // `Number()` alone reads `0x10`, `1.` and white space as numbers
  const v = value.trim();
  if (!NUMBER_RE.test(v)) {
    return MATH.test(v) ? parseMathNumber(v, largest) : null;
  }
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** `opacity: 50%` is as legal as `opacity: .5`, and `calc(90%)` as
 *  `calc(0.9)`. A length in a calculation is read by `lengths`, the
 *  element's units. */
export function parseAlpha(
  value: string,
  lengths?: (token: string) => number | null,
): number | null {
  const v = value.trim();
  if (MATH.test(v)) {
    const n = parseMathFactor(v, lengths);
    return n === null ? null : Math.max(0, Math.min(1, n));
  }
  const pct = v.endsWith('%');
  const n = parseNumber(pct ? v.slice(0, -1) : v);
  if (n === null) return null;
  return Math.max(0, Math.min(1, pct ? n / 100 : n));
}

/** `zoom` (CSS Viewport 1, 5): a number or a percentage, neither below
 *  nought, or `normal`; and 0 is 1, as a zoom that drew nothing would. A
 *  length in a calculation is read by `lengths`, the element's units. */
export function parseZoom(
  value: string,
  lengths?: (token: string) => number | null,
): number | null {
  const v = value.trim().toLowerCase();
  if (v === 'normal') return 1;
  let z: number | null;
  if (MATH.test(v)) {
    const n = parseMathFactor(v, lengths);
    z = n === null || n < 0 ? null : n;
  } else {
    const pct = v.endsWith('%');
    const n = parseNumber(pct ? v.slice(0, -1) : v);
    z = n === null || n < 0 ? null : pct ? n / 100 : n;
  }
  if (z === null) return null;
  return z === 0 ? 1 : z;
}

/** What may follow a function's `)` in the part it ends (`splitValue`). */
const JOINED = /[\s,/)]/;

/** An escape of hex digits, with the white space that ends it. */
const HEX_ESCAPE = /\\[\da-f]{1,6}[ \t\n\r\f]?/iy;

/**
 * Split a value on top-level whitespace, keeping `rgb(1, 2, 3)` and
 * `url(a b.png)` whole. Every shorthand starts here.
 *
 * A function is a component value of its own, ended by its `)` (CSS Syntax
 * 3, 5.4.9), so what follows it straight after is the next one: a minified
 * sheet writes `translate(2px,0)rotate(0)` and `calc(100% - 7px)0`, and
 * read as one part, Tailwind's every transform was no transform. A comma
 * or a slash after it is left where it is, for the callers that find them.
 */
export function splitValue(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < value.length; i += 1) {
    const c = value[i];
    if (c === '\\') {
      // and the white space that ends an escape of hex digits, `\31 st`, is
      // the escape's (CSS Syntax 3, 4.3.7)
      HEX_ESCAPE.lastIndex = i;
      i += HEX_ESCAPE.exec(value)?.[0].length ?? 2;
      i -= 1;
      continue;
    }
    if (quote) {
      if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '(') {
      depth += 1;
    } else if (c === ')') {
      if (depth === 1 && i + 1 < value.length && !JOINED.test(value[i + 1])) {
        out.push(value.slice(start, i + 1));
        start = i + 1;
      }
      depth = Math.max(0, depth - 1);
    } else if (
      depth === 0 &&
      (c === ' ' || c === '\t' || c === '\n' || c === '\r')
    ) {
      if (i > start) out.push(value.slice(start, i));
      start = i + 1;
    }
  }
  if (value.length > start) out.push(value.slice(start));
  return out;
}

/** Split on top-level commas — `font-family`, `background`'s layer list. */
export function splitCommas(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < value.length; i += 1) {
    const c = value[i];
    if (c === '\\') {
      i += 1;
      continue;
    }
    if (quote) {
      if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth += 1;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (c === ',' && depth === 0) {
      out.push(trimValue(value.slice(start, i)));
      start = i + 1;
    }
  }
  out.push(trimValue(value.slice(start)));
  return out;
}

/** A value with the white space round it taken off, but for a space an
 *  escape holds: `Foo\ ` ends in a space. */
export function trimValue(value: string): string {
  const out = value.trim();
  if (out.charCodeAt(out.length - 1) !== 0x5c) return out;
  let backslashes = 1;
  while (out[out.length - 1 - backslashes] === '\\') backslashes += 1;
  if (backslashes % 2 === 0) return out;
  return value.slice(0, value.trimEnd().length + 1).trimStart();
}

/** The four sides a `margin`/`padding`/`border-width` shorthand expands to,
 *  in CSS's top-right-bottom-left order. */
export function fourSides<T>(parts: T[]): [T, T, T, T] {
  const [a, b = a, c = a, d = b] = parts;
  return [a, b, c, d];
}

/** A colour as it is about to be used: `currentColor` resolved against the
 *  element's own ink, everything else passed through. */
/**
 * The keyword a computed `cursor` ends on, which is what is shown where none
 * of its images is (`cursor-picture.ts`), by the name a window is handed:
 * `-webkit-grab` is `grab`. `auto` where it says nothing.
 */
export function cursorKeyword(list: string | null): string {
  if (!list) return 'auto';
  const keyword = list.slice(list.lastIndexOf(',') + 1).trim();
  return keyword.startsWith('-webkit-') ? keyword.slice(8) : keyword;
}

export function inkColor(color: string, current: string): string {
  if (color === 'currentColor') return current;
  // a `color-mix()` or a relative colour with `currentColor` in it waits
  // for the colour too; every other functional colour was read when it was
  // parsed, to `#rrggbb` or `rgba()` with no letters in it
  const text = currentColorIn(color, current);
  return text === null ? color : (functionalColor(text) ?? current);
}

/** A colour `parseColor` kept as written to be worked out where it is
 *  used — a mix, a contrast or a relative colour with `currentColor` in it
 *  — with `current` in its place; null for any other. */
export function currentColorIn(color: string, current: string): string | null {
  return waitsForColor(color) ? color.replace(CURRENT, current) : null;
}

/** Whether `parseColor` kept a colour as written, to be worked out with
 *  the colour of the element it is used on (`currentColorIn`). */
export function waitsForColor(color: string): boolean {
  return color.charCodeAt(color.length - 1) === 41 && HAS_CURRENT.test(color);
}

/** A colour field's source (`keptColorText`) while it is the field's —
 *  while it reads to the field's value — and null once something wrote the
 *  field alone, as an animation does, or where it has none. */
export function liveSource(
  value: string | null,
  source: string | null,
): string | null {
  return source !== null && value !== null && parseColor(source) === value
    ? source
    : null;
}

/** The field each colour field `getComputedStyle` answers for keeps its
 *  source in (`ComputedStyle.colorSource`). */
export const COLOR_SOURCES: Partial<
  Record<keyof ComputedStyle, keyof ComputedStyle>
> = {
  color: 'colorSource',
  backgroundColor: 'backgroundColorSource',
  borderTopColor: 'borderTopColorSource',
  borderRightColor: 'borderRightColorSource',
  borderBottomColor: 'borderBottomColorSource',
  borderLeftColor: 'borderLeftColorSource',
  outlineColor: 'outlineColorSource',
};

/**
 * A colour field as an animation or a transition runs it: as an
 * `oklab()` where it is no legacy sRGB colour (CSS Color 4, 12.4) — its
 * source while that is the field's (`liveSource`), or a mix or a relative
 * colour waiting for `currentColor` worked out with the style's colour —
 * so that an interpolation with it runs in Oklab; the field otherwise.
 * `colorFieldsOf` puts what comes of it back in the two fields.
 */
export function colorEnd(style: Record<string, unknown>, key: string): unknown {
  const value = style[key];
  // a background that paints no colour is transparent black, which runs as
  // any colour does (CSS Color 4, 12.3): kept as null, its initial value,
  // it ran to nothing and no transition started from it
  if (value === null && key === 'backgroundColor') return 'rgba(0, 0, 0, 0)';
  // a corner's radii down are its radii across where it says none, which
  // runs against an elliptical corner as those numbers (WPT's
  // border-radius-interpolation: `20px` to `10px 30px`)
  if (value === null && key === 'borderRadiusY') return style.borderRadius;
  // a shadow in `currentColor` runs as the colour it is on the element,
  // against a shadow of any other (WPT's box-shadow-interpolation): kept
  // as the keyword, no colour mixed with it and the list went over whole
  // — a filter's `drop-shadow()` as well (filter-interpolation-002)
  if (
    (key === 'boxShadow' ||
      key === 'textShadow' ||
      key === 'filter' ||
      key === 'backdropFilter') &&
    Array.isArray(value) &&
    value.some((s: { color?: string }) => s.color === 'currentColor')
  ) {
    const ink = colorEnd(style, 'color');
    return value.map((s: { color: string }) =>
      s.color === 'currentColor' ? { ...s, color: ink } : s,
    );
  }
  // `currentColor` runs as the colour it is on the element, the initial
  // value of a border's colour among it: kept as the keyword it ran to
  // nothing, and went over at the half-way point (WPT's
  // border-color-interpolation)
  if (value === 'currentColor' && key !== 'color') {
    return colorEnd(style, 'color');
  }
  // and so does a gap's rule in it, its initial colour, and each of a list
  if ((key === 'columnRule' || key === 'rowRule') && value) {
    return ruleInInk(value as GapRule, style.color as string);
  }
  // a shadow whose colour is no legacy sRGB colour runs in Oklab, as a
  // colour field's does (CSS Color 4, 12.4; WPT's box-shadow-
  // interpolation, `color(srgb 0 0 0)` to white)
  if (
    (key === 'boxShadow' || key === 'textShadow') &&
    Array.isArray(value) &&
    value.some((s: { source?: string }) => s.source)
  ) {
    return value.map((s: { color: string; source?: string }) =>
      s.source && isModernColor(s.source)
        ? { ...s, color: mixInOklab(s.source, s.source, 0) ?? s.color }
        : s,
    );
  }
  const sourceKey = COLOR_SOURCES[key as keyof ComputedStyle];
  if (!sourceKey || typeof value !== 'string') return value;
  let text = liveSource(value, style[sourceKey] as string | null);
  if (text === null && key !== 'color' && typeof style.color === 'string') {
    text = currentColorIn(value, style.color);
  }
  return text !== null && isModernColor(text)
    ? (mixInOklab(text, text, 0) ?? value)
    : value;
}

/** A gap's rule with the element's colour for `currentColor` (`colorEnd`). */
function ruleInInk(rule: GapRule, ink: string): GapRule {
  const inked = (c: string): string => (c === 'currentColor' ? ink : c);
  const { color, colors } = rule;
  if (color !== 'currentColor' && !colors) return rule;
  return {
    ...rule,
    color: inked(color),
    colors: colors && {
      lead: colors.lead.map(inked),
      auto: colors.auto && colors.auto.map(inked),
      trail: colors.trail.map(inked),
    },
  };
}

/** What a colour an animation or a transition came to (`colorEnd`) sets
 *  of a style: the field, as `parseColor` reads it, and its source beside
 *  it. Nothing for a field with no source. */
export function colorFieldsOf(
  key: string,
  value: unknown,
): Record<string, unknown> | null {
  const sourceKey = COLOR_SOURCES[key as keyof ComputedStyle];
  if (!sourceKey || typeof value !== 'string') return null;
  if (waitsForColor(value)) return { [key]: value, [sourceKey]: null };
  const parsed = parseColor(value);
  if (parsed === null) return null;
  return { [key]: parsed, [sourceKey]: keptColorText(value, parsed) };
}

const CURRENT = /currentcolor/gi;
const HAS_CURRENT = /currentcolor/i;
const RELATIVE_COLOR = /^[a-z]+\(\s*from\s/i;

/** Whether a colour paints anything at all. Two string tests rather than a
 *  parse, for the reason at the top of the file. */
export function isTransparent(color: string | null | undefined): boolean {
  if (!color) return true;
  const c = color.trim().toLowerCase();
  if (c === 'transparent' || c === 'none') return true;
  // `rgba(…, 0)` / `hsla(…, 0)` — the zero-alpha forms, which pages really
  // do write for a "no background" that inherits nothing.
  return /^(?:rgba|hsla)\([^)]*[,/]\s*0*(?:\.0+)?\s*\)$/.test(c);
}

/**
 * A colour's opacity, 0 to 1, as `parseColor` leaves it: a hex colour's
 * fourth or eighth digits, an `rgba()`'s last number, and nothing for
 * `transparent`; every other colour, `currentColor` among them, is taken
 * for opaque.
 */
export function alphaOf(color: string): number {
  if (color === 'transparent') return 0;
  if (color.charCodeAt(0) === 35) {
    // `#rgba` and `#rrggbbaa`
    if (color.length === 5) return parseInt(color[4], 16) / 15;
    if (color.length === 9) return parseInt(color.slice(7), 16) / 255;
    return 1;
  }
  const m = /^rgba\([^)]*,\s*([\d.]+)\s*\)$/.exec(color);
  return m ? Number(m[1]) : 1;
}

/**
 * A colour token. `null` means the value was not a colour, which is what a
 * shorthand parser branches on.
 *
 * `currentColor` survives as the literal token rather than being substituted:
 * it means "this element's `color`" at *use* time, and substituting at parse
 * time freezes whatever the colour happened to be mid-cascade — a rule
 * writing `border-bottom: 1px solid` and then `color: red` would keep the
 * inherited ink on its border. `inkColor` is the other half.
 */
export function parseColor(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  const lower = v.toLowerCase();
  if (lower === 'currentcolor') return 'currentColor';
  if (lower === 'transparent') return 'transparent';
  if (lower === 'inherit' || lower === 'initial' || lower === 'unset')
    return null;
  // three, four, six or eight digits: ntk's context throws from paint on
  // five or seven, and a typo'd `#ff000` took the application down
  if (v.startsWith('#')) return HEX_COLOR.test(v) ? v : null;
  if (
    /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|contrast-color|alpha)\(/i.test(
      v,
    )
  ) {
    // a mix, a contrast or a relative colour with `currentColor` in it is
    // kept to be worked out where it is used (`inkColor`), once it is known
    // to be one: so it inherits as itself, and an element under one with
    // another colour works it out again
    if (HAS_CURRENT.test(v)) {
      const fn = /^(color-mix|contrast-color)\(/i.exec(v);
      if (fn) {
        return functionalColor(v.replace(CURRENT, '#000')) === null
          ? null
          : `${fn[1].toLowerCase()}(${v.slice(v.indexOf('(') + 1)}`;
      }
      if (RELATIVE_COLOR.test(v)) {
        return functionalColor(v.replace(CURRENT, '#000')) === null
          ? null
          : `${v.slice(0, v.indexOf('(')).toLowerCase()}${v.slice(v.indexOf('('))}`;
      }
    }
    return functionalColor(v);
  }
  return NAMED_COLORS.has(lower) ? lower : null;
}

const HEX_COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/**
 * What a colour field keeps beside the sRGB value `parseColor` read
 * `value` to (`parsed`), for `getComputedStyle` to read it in the space it
 * was written or mixed in (`colorFormText`): the colour as written, where
 * its computed value is no legacy sRGB colour — an `oklch()`, a `lab()`, a
 * `color()`, a mix, a relative colour, a `none` — and null where `rgb()`
 * says what it is: a hex colour, a name, a legacy function, a contrast,
 * and a value `parseColor` kept as written to be worked out where it is
 * used, which is its own. Two string tests for a hex colour or a name,
 * which is what nearly every declaration is, and no allocation.
 */
export function keptColorText(value: string, parsed: string): string | null {
  if (value.charCodeAt(value.length - 1) !== 41) return null;
  if (parsed.charCodeAt(0) !== 35 && !parsed.startsWith('rgba(')) return null;
  const legacy = LEGACY_FUNCTION.exec(value);
  if (!legacy) return value;
  // white or black, whatever it is of
  if (legacy[1]) return null;
  // a legacy function's relative form and its `none` are not legacy
  return RELATIVE_COLOR.test(value) || HAS_NONE.test(value) ? value : null;
}

const LEGACY_FUNCTION = /^(?:rgba?|hsla?|hwb|(contrast-color))\(/i;
const HAS_NONE = /(?<![\w-])none(?![\w-])/i;

/**
 * The CSS named colours. The list is here rather than reached through ntk's
 * `parse-color` because the only question asked of it is "is this token a
 * colour or is it the next keyword in a shorthand" — `border: 1px solid red`
 * has to tell `solid` from `red` before anything is parsed, and a parser that
 * answers by throwing is not a predicate.
 */
const NAMED_COLORS = new Set(
  (
    'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue ' +
    'blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk ' +
    'crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki ' +
    'darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen ' +
    'darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue ' +
    'dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite ' +
    'gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki ' +
    'lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan ' +
    'lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen ' +
    'lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen ' +
    'magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen ' +
    'mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream ' +
    'mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid ' +
    'palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum ' +
    'powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown ' +
    'seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen ' +
    'steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow ' +
    'yellowgreen'
  ).split(' '),
);

/**
 * A colour an attribute names, `<font color>`, `bgcolor` and their kin, as
 * HTML parses a legacy colour value (2.3.6): a named colour, `#rgb`, or any
 * other text read as hex digits three ways, each letter that is none a 0,
 * so `0000ff` is blue and `chucknorris` is a red. A `#rrggbb`, a name, or
 * null for nothing, and `transparent` is nothing.
 */
export function legacyColor(value: string): string | null {
  let input = value.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '');
  if (!input || input.toLowerCase() === 'transparent') return null;
  if (NAMED_COLORS.has(input.toLowerCase())) return input.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(input)) {
    return `#${input[1]}${input[1]}${input[2]}${input[2]}${input[3]}${input[3]}`;
  }
  input = [...input]
    .map((c) => (c.codePointAt(0)! > 0xffff ? '00' : c))
    .join('')
    .slice(0, 128);
  if (input[0] === '#') input = input.slice(1);
  input = input.replace(/[^0-9a-f]/gi, '0');
  while (!input.length || input.length % 3) input += '0';
  let length = input.length / 3;
  let parts = [0, 1, 2].map((i) => input.slice(i * length, (i + 1) * length));
  if (length > 8) {
    parts = parts.map((p) => p.slice(length - 8));
    length = 8;
  }
  while (length > 2 && parts.every((p) => p[0] === '0')) {
    parts = parts.map((p) => p.slice(1));
    length -= 1;
  }
  const hex = parts.map((p) => p.slice(0, 2).padStart(2, '0'));
  return `#${hex.join('')}`;
}

/** `font-weight`, as the number ntk's font matcher wants. */
export function parseWeight(value: string, inherited: number): number {
  const v = value.trim().toLowerCase();
  switch (v) {
    case 'normal':
      return 400;
    case 'bold':
      return 700;
    // Relative weights are relative to the *parent's* computed weight, which
    // is why this takes it rather than reading a constant.
    // CSS Fonts 4, 2.2's table, which keeps a weight past either end as
    // it is
    case 'bolder':
      return inherited < 350
        ? 400
        : inherited < 550
          ? 700
          : inherited < 900
            ? 900
            : inherited;
    case 'lighter':
      return inherited < 100
        ? inherited
        : inherited < 550
          ? 100
          : inherited < 750
            ? 400
            : 700;
    default: {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(1, Math.min(1000, n)) : inherited;
    }
  }
}

/** `font-stretch`'s keywords, as the percentages they are (CSS Fonts 4,
 *  2.3). */
export const STRETCHES: Readonly<Record<string, number>> = {
  'ultra-condensed': 50,
  'extra-condensed': 62.5,
  condensed: 75,
  'semi-condensed': 87.5,
  normal: 100,
  'semi-expanded': 112.5,
  expanded: 125,
  'extra-expanded': 150,
  'ultra-expanded': 200,
};

/**
 * `font-stretch` (CSS Fonts 4, 2.3), the width text is set at as a
 * percentage of its face's normal width: a keyword, or a percentage that is
 * not below 0%. Null for anything else, and the declaration is dropped.
 * `keywordsOnly` is the `font` shorthand's case, which takes the keywords
 * alone: there `75%` would be read as a size.
 */
export function parseStretch(
  value: string,
  keywordsOnly = false,
  /** The element's units, which a length in a calculation is read in:
   *  `calc(1% * tan(atan2(1em, 1px)))`. */
  ctx?: UnitContext,
): number | null {
  const v = value.trim().toLowerCase();
  if (Object.hasOwn(STRETCHES, v)) return STRETCHES[v];
  if (keywordsOnly) return null;
  let pct: number | null = null;
  if (v.endsWith('%') && NUMBER_RE.test(v.slice(0, -1))) {
    pct = Number(v.slice(0, -1));
  } else if (MATH.test(v)) {
    // `calc(50% + 25%)`, which comes to a percentage and nothing more,
    // and below nought comes to nought, as a math function in a range
    // does (CSS Values 4, 10.12)
    const len = parseMath(
      v,
      () => null,
      null,
      ctx &&
        ((token) => {
          const l = parseLength(token, ctx);
          return typeof l === 'number' ? l / ctx.scale : null;
        }),
    );
    if (len !== null && isPct(len) && !len.of && !len.px) {
      pct = Math.max(0, len.pct);
    }
  }
  return pct !== null && Number.isFinite(pct) && pct >= 0 ? pct : null;
}

/** The keyword a `font-stretch` percentage is, or null: a `font` can say no
 *  other width (CSS Fonts 4, 2.7's `<font-width-css3>`). */
export function stretchKeyword(pct: number): string | null {
  for (const keyword in STRETCHES) {
    if (STRETCHES[keyword] === pct) return keyword;
  }
  return null;
}

/** The generic fixed-width family's size to everyone else's: 13 to 16, the
 *  two default sizes every browser keeps. */
export const FIXED_SIZE = 13 / 16;

/**
 * The absolute-size keywords as fractions of `medium`: a browser's table
 * for its 16px default, 9, 10, 13, 16, 18, 24, 32 and 48 pixels, and the
 * row for its 13px fixed-width default the generic `monospace` is read
 * from, 9, 10, 12, 13, 16, 20, 26 and 39 — a `<pre>` at `large` is 16px in
 * Blink, Gecko and WebKit alike. `xxx-large` is CSS Fonts 4's, three times
 * `medium`, and `<font size=7>`'s.
 */
const KEYWORD_SIZES = new Map<string, readonly [number, number]>([
  ['xx-small', [9 / 16, 9 / 16]],
  ['x-small', [10 / 16, 10 / 16]],
  ['small', [13 / 16, 12 / 16]],
  ['medium', [1, FIXED_SIZE]],
  ['large', [18 / 16, 1]],
  ['x-large', [24 / 16, 20 / 16]],
  ['xx-large', [2, 26 / 16]],
  ['xxx-large', [3, 39 / 16]],
]);

/** Absolute and relative `font-size` keywords, against the CSS scale, or
 *  the generic `monospace`'s where `fixed`. */
export function keywordFontSize(
  value: string,
  parentSize: number,
  rootSize: number,
  fixed = false,
): number | null {
  const v = value.trim().toLowerCase();
  const sizes = KEYWORD_SIZES.get(v);
  if (sizes) return rootSize * sizes[fixed ? 1 : 0];
  if (v === 'smaller') return parentSize / 1.2;
  if (v === 'larger') return parentSize * 1.2;
  return null;
}

/**
 * What a font size is worked out from (`ComputedStyle.fontSizeBasis`): an
 * absolute-size keyword; `relative`, a length in a unit of the font's, a
 * percentage, `smaller` or `larger` of a size that is a keyword or relative
 * itself, all the way up to the root's `medium`; or `absolute`, any other
 * length or a size under one.
 */
export type FontSizeBasis =
  | 'absolute'
  | 'relative'
  | 'xx-small'
  | 'x-small'
  | 'small'
  | 'medium'
  | 'large'
  | 'x-large'
  | 'xx-large'
  | 'xxx-large';

/**
 * The basis of a `font-size` an element sets itself, under a parent's
 * size of `parent`'s basis. Blink's `ConvertFontSize`: a length in a unit
 * of the font's, `em`, `ex`, `ch`, `lh` and `rlh` but not `rem`, and a
 * percentage, `smaller` and `larger` are relative where the parent's size
 * is, and any other length is absolute, as is a `calc()` whatever is in
 * it. WebKit has the same rule, but takes an `rlh` as a length.
 */
export function fontSizeBasis(
  value: string,
  parent: FontSizeBasis,
): FontSizeBasis {
  const v = value.trim().toLowerCase();
  if (KEYWORD_SIZES.has(v)) return v as FontSizeBasis;
  if (v !== 'smaller' && v !== 'larger' && !RELATIVE_SIZE.test(v)) {
    return 'absolute';
  }
  return parent === 'absolute' ? 'absolute' : 'relative';
}

// relative to the parent's size: a root-relative unit — an `rem`, an
// `rlh` — is the root's whatever the parent's family, as Blink has it
const RELATIVE_SIZE = new RegExp(`^${NUMBER_SRC}(?:em|ex|cap|ch|lh|%)$`);

/**
 * A border's or an outline's width in whole device pixels, as it computes
 * (CSS Values 4, "snap as a border width"): down to the pixel, and a
 * hairline narrower than one pixel up to it — so two borders of 49.75px
 * leave the box between them its two pixels, and a 0.5px rule is drawn.
 * The fraction a length in `em` comes to beside a whole number is not
 * taken for less than it.
 */
export function snapBorderWidth(width: number): number {
  if (width > 0 && width < 1) return 1;
  return Math.floor(width + 1e-6);
}
