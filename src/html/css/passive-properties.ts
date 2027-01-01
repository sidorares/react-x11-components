// Properties a style holds and reads back that nothing here lays out or
// paints by yet: a page sets them, `el.style` keeps them as their grammars
// have them, `getComputedStyle` and Typed OM read them, and an inherited one
// passes to the children, as a browser has them all. What each draws —
// a resize handle, a palette, a hyphen — is a change to the layout or the
// paint of its own, and these leave every box as it was.
//
// A style holds what was set of them in two records, the inherited ones'
// and the rest's (`passiveInherited` and `passive`), a property missing
// from its record being at its initial value. Both are kept as they were
// set, and a change makes a new record, so a style that shares one with
// its parent or the initial style changes neither.

import { WRAP_INSIDE } from '../layout/wrap-inside.js';
import {
  GRAMMARS,
  hangingPunctuation,
  readString,
  scrollMarkerGroup,
} from './grammars.js';
import { parseMathFactor, parseMathNumberWith } from './calc.js';
import { AUTO, parseLength } from './values.js';
import type { Len, UnitContext } from './values.js';
import { mathAngle } from './math.js';
import { fontPaletteComputed, fontPaletteText } from './palette-mix.js';
import { linkParametersText } from './link-params.js';
import { lengthIn, parseAngle } from './transform.js';
import { basicShapeSpecified, shapeOutsideSpecified } from './shape-outside.js';

/** Whether any style in the process has set `interactivity`: what asks
 *  whether an element is inert reads no style until one has. */
export const INTERACTIVITY = { set: false };

/** A value of a property in its canonical form, or null for none. */
type Take = (value: string) => string | null;

/** A value's parts at its top level: split at white space outside any
 *  function, so `calc(20% + 10px)` is one. */
function topLevel(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let part = '';
  for (const c of value.trim()) {
    if (c === '(') depth += 1;
    else if (c === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && /\s/.test(c)) {
      if (part) out.push(part);
      part = '';
    } else part += c;
  }
  if (part) out.push(part);
  return out;
}

const EDGES_ACROSS = new Set(['left', 'right']);
const EDGES_DOWN = new Set(['top', 'bottom']);
const PLACE: Record<string, number> = {
  left: 0,
  top: 0,
  center: 50,
  right: 100,
  bottom: 100,
};

/** A `<position>` as CSS Values 4, 9.4 has it — one value, two, or four
 *  (each edge with its offset) — its parts across then down, or null. */
function positionParts(
  value: string,
): { across: [string, string | null]; down: [string, string | null] } | null {
  const words = topLevel(value).map((w) =>
    /\(/.test(w) ? w : w.toLowerCase(),
  );
  const isWord = (w: string) => w in PLACE;
  const isLength = (w: string) => !isWord(w) && lengthOf(w, true) !== null;
  if (words.length === 1) {
    const [w] = words;
    if (EDGES_DOWN.has(w)) return { across: ['center', null], down: [w, null] };
    if (isWord(w) || isLength(w)) {
      return { across: [w, null], down: ['center', null] };
    }
    return null;
  }
  if (words.length === 2) {
    const [a, b] = words;
    if (isWord(a) && isWord(b)) {
      // two keywords, in either order
      if (EDGES_DOWN.has(a) || EDGES_ACROSS.has(b)) {
        if (EDGES_DOWN.has(b) || EDGES_ACROSS.has(a)) return null;
        return { across: [b, null], down: [a, null] };
      }
      return { across: [a, null], down: [b, null] };
    }
    const across = isWord(a) ? !EDGES_DOWN.has(a) : isLength(a);
    const down = isWord(b) ? !EDGES_ACROSS.has(b) : isLength(b);
    return across && down ? { across: [a, null], down: [b, null] } : null;
  }
  if (words.length === 4) {
    const [k1, o1, k2, o2] = words;
    if (!isLength(o1) || !isLength(o2)) return null;
    if (EDGES_ACROSS.has(k1) && EDGES_DOWN.has(k2)) {
      return { across: [k1, o1], down: [k2, o2] };
    }
    if (EDGES_DOWN.has(k1) && EDGES_ACROSS.has(k2)) {
      return { across: [k2, o2], down: [k1, o1] };
    }
  }
  return null;
}

/** A `<position>` as written, in lower case, or null. */
const positionTake = (value: string): string | null =>
  positionParts(value) ? topLevel(value).map(normalWord).join(' ') : null;

/** A `<position>` across then down, as `el.style` keeps `offset-position`
 *  and `offset-anchor`: the pair Chromium parses it to, `center` for an
 *  axis one value leaves out and two keywords across first, so `top
 *  right` is `right top` and `100px` is `100px center`; or null. */
function positionOrdered(value: string): string | null {
  const parts = positionParts(value);
  if (!parts) return null;
  return [...parts.across, ...parts.down]
    .filter((w): w is string => w !== null)
    .map(normalWord)
    .join(' ');
}

function normalWord(w: string): string {
  if (/\(/.test(w)) return w;
  return lengthOf(w, true) ?? w.toLowerCase();
}

/** A number as a computed value says it: three places at most. */
function num(n: number): string {
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
}

/** A length's or a percentage's computed value: pixels, a percentage, or
 *  `calc()` of the two; null where it reads as neither. */
function lengthText(len: Len | null, scale: number): string | null {
  if (len === null || len === AUTO) return null;
  if (typeof len === 'number') return `${num(len / scale)}px`;
  if (len.of) return null;
  const pct = `${num(len.pct)}%`;
  if (!len.px) return pct;
  const sign = len.px < 0 ? '-' : '+';
  return `calc(${pct} ${sign} ${num(Math.abs(len.px) / scale)}px)`;
}

/** One axis of a `<position>`, computed (CSS Values 4, 9.4): a keyword as
 *  its percentage, and an offset from the far edge as 100% less it. */
function axisText(
  [word, offset]: [string, string | null],
  ctx: UnitContext,
): string | null {
  if (!(word in PLACE)) return lengthText(parseLength(word, ctx), ctx.scale);
  const at = PLACE[word];
  if (offset === null) return `${at}%`;
  const len = parseLength(offset, ctx);
  if (len === null || len === AUTO) return null;
  if (at === 0) return lengthText(len, ctx.scale);
  if (typeof len === 'number') {
    return lengthText({ pct: 100, px: -len }, ctx.scale);
  }
  if (len.of) return null;
  return lengthText({ pct: 100 - len.pct, px: -(len.px ?? 0) }, ctx.scale);
}

/** A `<position>` computed, or as taken where a part reads as nothing. */
function positionComputed(taken: string, ctx: UnitContext): string {
  const parts = positionParts(taken);
  if (!parts) return taken;
  const x = axisText(parts.across, ctx);
  const y = axisText(parts.down, ctx);
  return x === null || y === null ? taken : `${x} ${y}`;
}

/** A `<length-percentage>` computed, or as taken. */
function lengthComputed(taken: string, ctx: UnitContext): string {
  return lengthText(parseLength(taken, ctx), ctx.scale) ?? taken;
}

/** An angle: a dimension of an angle's units, or a math function, as
 *  written; a bare zero is none here. */
const ANGLE_TOKEN =
  /^(?:[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?(?:deg|grad|rad|turn)|(?:calc(?:-mix)?|min|max|clamp)\(.*\))$/i;

/** `offset-rotate` computed (CSS Motion Path 1, 3.5): its angle in
 *  degrees, after `auto` where it says one — `reverse` is `auto` and half
 *  a turn more — and `auto` alone where that is all. */
function rotateComputed(taken: string, ctx: UnitContext): string {
  let auto = false;
  let angle = 0;
  for (const w of topLevel(taken)) {
    if (w === 'auto') auto = true;
    else if (w === 'reverse') {
      auto = true;
      angle += 180;
    } else {
      const a = parseAngle(w, true, ctx);
      if (a === null) return taken;
      angle += a;
    }
  }
  if (auto)
    return angle === 0 && !/reverse/.test(taken)
      ? 'auto'
      : `auto ${num(angle)}deg`;
  return `${num(angle)}deg`;
}

const COORD_BOXES = /^(?:content|padding|border|margin|fill|stroke|view)-box$/i;
const RAY_SIZES =
  /^(?:closest-side|closest-corner|farthest-side|farthest-corner|sides)$/i;

/** `ray()`'s arguments in their canonical order (CSS Motion Path 1,
 *  2.1.1) — the angle, a size but the default `closest-side`, `contain`,
 *  and `at` its position — each once, or null. */
function rayParts(inner: string): {
  angle: string;
  size: string | null;
  contain: boolean;
  at: string | null;
} | null {
  const parts = topLevel(inner);
  let angle: string | null = null;
  let size: string | null = null;
  let contain = false;
  let at: string | null = null;
  for (let i = 0; i < parts.length; i += 1) {
    const w = parts[i];
    const lower = w.toLowerCase();
    if (lower === 'at') {
      if (at !== null) return null;
      // the position runs to the next part it cannot hold
      let end = parts.length;
      for (let j = i + 1; j < parts.length; j += 1) {
        const p = parts[j].toLowerCase();
        if (
          p === 'contain' ||
          RAY_SIZES.test(p) ||
          ANGLE_TOKEN.test(parts[j])
        ) {
          end = j;
          break;
        }
      }
      at = parts.slice(i + 1, end).join(' ');
      if (!positionTake(at)) return null;
      at = positionTake(at);
      i = end - 1;
    } else if (lower === 'contain') {
      if (contain) return null;
      contain = true;
    } else if (RAY_SIZES.test(lower)) {
      if (size !== null) return null;
      size = lower;
    } else if (ANGLE_TOKEN.test(w)) {
      if (angle !== null) return null;
      // a math function simplified as `el.style` keeps one:
      // `calc(180deg - 45deg)` is `calc(135deg)`
      const math = /\(/.test(w) ? mathAngle(w) : undefined;
      if (math === null) return null;
      angle = math ?? (/\(/.test(w) ? w : lower);
    } else return null;
  }
  if (angle === null) return null;
  return { angle, size: size === 'closest-side' ? null : size, contain, at };
}

const rayText = (r: NonNullable<ReturnType<typeof rayParts>>): string =>
  `ray(${[r.angle, r.size, r.contain ? 'contain' : null, r.at && `at ${r.at}`]
    .filter(Boolean)
    .join(' ')})`;

/** `offset-path` as `el.style` keeps it: `none`; a path, a `<coord-box>`,
 *  or both, the path first and the default `border-box` beside one left
 *  out; or null. */
function offsetPathTake(value: string): string | null {
  const v = value.trim();
  if (/^none$/i.test(v)) return 'none';
  const parts = topLevel(v);
  if (!parts.length || parts.length > 2) return null;
  let box: string | null = null;
  let path: string | null = null;
  for (const part of parts) {
    if (COORD_BOXES.test(part)) {
      if (box) return null;
      box = part.toLowerCase();
      continue;
    }
    if (path) return null;
    const fn = /^([a-z-]+)\(([\s\S]*)\)$/i.exec(part);
    if (!fn) return null;
    const name = fn[1].toLowerCase();
    if (name === 'ray') {
      const ray = rayParts(fn[2]);
      if (!ray) return null;
      path = rayText(ray);
    } else if (name === 'url') {
      // one with modifiers stays as it was written
      const url = /^\s*(["']?)([^"'\s]*)\1\s*$/.exec(fn[2]);
      path = url ? `url("${url[2]}")` : part;
    } else if (name === 'shape') {
      const shape = shapeOutsideSpecified(part);
      if (!shape) return null;
      path = shape;
    } else {
      const shape = basicShapeSpecified(part);
      if (!shape) return null;
      path = shape;
    }
  }
  if (!path) return box;
  return box && box !== 'border-box' ? `${path} ${box}` : path;
}

/** `offset-path` computed: a ray's angle in degrees and its position
 *  computed (CSS Motion Path 1, 2.1); the rest as taken. */
function offsetPathComputed(taken: string, ctx: UnitContext): string {
  const m = /^ray\(([\s\S]*)\)(\s+[a-z-]+)?$/i.exec(taken);
  if (!m) return taken;
  const ray = rayParts(m[1]);
  if (!ray) return taken;
  const angle = parseAngle(ray.angle, true, ctx);
  if (angle === null) return taken;
  const at = ray.at === null ? null : positionComputed(ray.at, ctx);
  return rayText({ ...ray, angle: `${num(angle)}deg`, at }) + (m[2] ?? '');
}

/** One keyword of a list, in lower case. */
const keyword =
  (...words: string[]): Take =>
  (value) => {
    const v = value.trim().toLowerCase();
    return words.includes(v) ? v : null;
  };

/** The words of a value, in lower case. */
const wordsOf = (value: string): string[] =>
  value.trim().toLowerCase().split(/\s+/).filter(Boolean);

/** Words taken in any order, each from one of the groups and each group
 *  at most once, at least one, said in the groups' order. */
const anyOrder =
  (...groups: string[][]): Take =>
  (value) => {
    const words = wordsOf(value);
    const picked: (string | null)[] = groups.map(() => null);
    for (const w of words) {
      const g = groups.findIndex((group, i) => group.includes(w) && !picked[i]);
      if (g < 0) return null;
      picked[g] = w;
    }
    return words.length ? picked.filter(Boolean).join(' ') : null;
  };

const LENGTH_UNIT =
  /^(?:px|cm|mm|q|in|pt|pc|em|rem|ex|rex|ch|rch|ic|ric|cap|rcap|lh|rlh|[sld]?v(?:w|h|i|b|min|max)|cq(?:w|h|i|b|min|max))$/;

/** A length, a percentage where `percent`, or a unitless zero as `0px`;
 *  a math function as written. */
/** Whether a text that starts as a function ends where that one does:
 *  `calc(2em), 0` is a function and more. */
const isOneFunction = (text: string): boolean => {
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')' && (depth -= 1) === 0) {
      return i === text.length - 1;
    }
  }
  return false;
};

const lengthOf = (
  token: string,
  percent: boolean,
  nonNegative = false,
): string | null => {
  if (/^(?:calc(?:-mix)?|min|max|clamp)\(/i.test(token)) {
    return isOneFunction(token) ? token : null;
  }
  const m = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)([a-z%]*)$/i.exec(
    token,
  );
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  if (nonNegative && n < 0) return null;
  if (!unit) return n === 0 ? '0px' : null;
  if (unit === '%' ? !percent : !LENGTH_UNIT.test(unit)) return null;
  return `${Object.is(n, -0) ? 0 : n}${unit}`;
};

/** A count of `hyphenate-limit-chars`: `auto`, a whole number of 1 or
 *  more, or a `calc()` of a number, rounded as an integer is. */
const limitCount = (word: string): string | null => {
  if (word === 'auto') return word;
  const calc = calcInteger(word);
  if (calc !== null) return String(Math.max(1, calc));
  return /^\+?\d+$/.test(word) && Number(word) >= 1
    ? String(Number(word))
    : null;
};

/** The <integer> a math function comes to, rounded half up (CSS Values 4,
 *  10.9; WPT's calc-rounds-to-integer), `calc(1e1)` among them; null for
 *  what is no math function or no number. */
const calcInteger = (word: string): number | null => {
  if (!MATH_FUNCTION.test(word)) return null;
  const n = parseMathNumberWith(word, () => null);
  return n === null || !Number.isFinite(n) ? null : Math.floor(n + 0.5);
};

/** A math function that may stand for a number (CSS Values 4, 10). */
const MATH_FUNCTION =
  /^(?:calc(?:-mix)?|min|max|clamp|round|mod|rem|abs|sign|pow|sqrt|exp|log|hypot)\(/i;

/** `<integer [1,∞]>`: a whole number of 1 or more, or a math function that
 *  comes to a number, kept as written for what it computes to. */
const countFromOne = (v: string): string | null => {
  const w = v.trim();
  if (/^\+?\d+$/.test(w)) return Number(w) >= 1 ? String(Number(w)) : null;
  // its lengths are the element's, so any will do to say it is a number
  return MATH_FUNCTION.test(w) && parseMathNumberWith(w, () => 1) !== null
    ? w
    : null;
};

/** What `countFromOne` kept computes to: a math function's number rounded
 *  to an integer and held to 1 or more, NaN coming to 1 (CSS Values 4,
 *  10.9 and 10.12). */
const countFromOneComputed = (v: string, ctx: UnitContext): string => {
  if (!MATH_FUNCTION.test(v)) return v;
  const n = parseMathNumberWith(v, (token) => {
    const len = parseLength(token, ctx);
    return typeof len === 'number' ? len / ctx.scale : null;
  });
  return String(Math.max(1, Math.round(n ?? 1)));
};

/** `initial-letter` computed: a math function the number it comes to, the
 *  size at least 1 and the sink a whole number of 1 or more, rounded as an
 *  integer is (CSS Inline 3, 7.2; WPT's initial-letter-computed). */
const initialLetterComputed = (v: string, ctx: UnitContext): string => {
  if (!v.includes('(')) return v;
  const words = v.split(/\s+(?![^(]*\))/);
  let count = 0;
  return words
    .map((w) => {
      if (w === 'drop' || w === 'raise') return w;
      count += 1;
      if (!MATH_FUNCTION.test(w)) return w;
      const n =
        parseMathNumberWith(w, (token) => {
          const len = parseLength(token, ctx);
          return typeof len === 'number' ? len / ctx.scale : null;
        }) ?? 1;
      return count === 1
        ? String(Math.max(1, n))
        : String(Math.max(1, Math.floor(n + 0.5)));
    })
    .join(' ');
};

/**
 * `text-fit` (CSS Text 5, 2): `[ none | grow | shrink ] [ consistent |
 * per-line | per-line-all ]? <percentage>?`, in that order, the percentage
 * not below nought and a math function of percentages kept as the one it
 * comes to, `calc(150%)`, as Chrome 158 keeps it.
 */
const textFitOf = (v: string): string | null => {
  const words = v
    .trim()
    .toLowerCase()
    .split(/\s+(?![^(]*\))/);
  const out: string[] = [];
  let i = 0;
  if (!/^(?:none|grow|shrink)$/.test(words[i] ?? '')) return null;
  out.push(words[i++]);
  if (/^(?:consistent|per-line|per-line-all)$/.test(words[i] ?? '')) {
    out.push(words[i++]);
  }
  if (i < words.length) {
    const pct = percentWord(words[i++]);
    if (pct === null) return null;
    out.push(pct);
  }
  return i === words.length ? out.join(' ') : null;
};

/** A percentage not below nought, or a math function of percentages kept
 *  as `calc()` of what it comes to; null for any other. */
function percentWord(word: string): string | null {
  const plain = /^\+?(\d+(?:\.\d+)?|\.\d+)%$/.exec(word);
  if (plain) return `${Number(plain[1])}%`;
  if (!MATH_FUNCTION.test(word) || !word.includes('%')) return null;
  const n = parseMathNumberWith(word.replace(/%/g, ''), () => null);
  return n === null || n < 0 ? null : `calc(${n}%)`;
}

/** A math function's percentage, a length in it read by `lengths`, or null
 *  where it is none. */
function sizePercent(
  word: string,
  lengths: (token: string) => number | null,
): number | null {
  if (!MATH_FUNCTION.test(word) || !word.includes('%')) return null;
  return parseMathNumberWith(word.replace(/%/g, ''), lengths);
}

/** What `textFitOf` kept computes to: nothing after `none`, no
 *  `consistent`, which is what a fit with no mode does, and a calculation
 *  as its percentage. */
const textFitComputed = (v: string): string => {
  const words = v.split(' ');
  if (words[0] === 'none') return 'none';
  return words
    .filter((w) => w !== 'consistent')
    .map((w) => w.replace(/^calc\((.*)\)$/, '$1'))
    .join(' ');
};

/** What an axis of `overscroll-behavior` takes (CSS Overscroll Behavior
 *  1, 3), its logical longhands and its shorthand included. */
export const OVERSCROLL_KEYWORDS = ['contain', 'none', 'auto', 'chain'];

const BLEND_MODES = [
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
];

const BREAKS = keyword(
  'auto',
  'avoid',
  'avoid-page',
  'page',
  'left',
  'right',
  'recto',
  'verso',
  'avoid-column',
  'column',
  'avoid-region',
  'region',
);

/** A colour as written, in lower case where it is a keyword: what the
 *  cascade's colours would compute it to is no record's. */
const colorOf: Take = (value) => {
  const v = value.trim();
  if (!v) return null;
  if (/^[a-z-]+$/i.test(v)) return v.toLowerCase();
  if (/^#[0-9a-f]{3,8}$/i.test(v)) return v.toLowerCase();
  return /^[a-z-]+\(.*\)$/is.test(v) ? v : null;
};

/** What a passive property is: its initial value, whether it inherits,
 *  and what it takes. */
export interface PassiveProperty {
  initial: string;
  inherited: boolean;
  take: Take;
  /** What a value `take` kept computes to, which is what the record keeps
   *  and `getComputedStyle` reads: as taken where this is absent. */
  computed?: (taken: string, ctx: UnitContext) => string;
}

const own = (initial: string, take: Take): PassiveProperty => ({
  initial,
  inherited: false,
  take,
});
const inherited = (initial: string, take: Take): PassiveProperty => ({
  initial,
  inherited: true,
  take,
});

/** `dynamic-range-limit`'s keywords, in the order a computed mix names
 *  them (CSS Color HDR 1, 5.1). */
const RANGE_LIMITS = ['standard', 'constrained', 'no-limit'] as const;

/**
 * `dynamic-range-limit` (CSS Color HDR 1, 5.1): a keyword, or
 * `dynamic-range-limit-mix()` of two or more limits — a keyword or another
 * mix — each with a percentage from 0% to 100%, a math function of one
 * among them, and not all of them 0%. Kept as written, its keywords in
 * lower case; null where it is none. `weigh` reads a percentage, which
 * `take` has no element's units for and asks only to be one.
 */
function rangeLimit(
  value: string,
  weigh: (w: string) => number | null,
): { text: string; weights: number[] } | null {
  const v = value.trim();
  const word = RANGE_LIMITS.indexOf(v.toLowerCase() as never);
  if (word >= 0) {
    const weights = [0, 0, 0];
    weights[word] = 1;
    return { text: RANGE_LIMITS[word], weights };
  }
  const m = /^dynamic-range-limit-mix\(([\s\S]*)\)$/i.exec(v);
  if (!m) return null;
  // its arguments, at the commas outside any function
  const args: string[] = [];
  let depth = 0;
  let arg = '';
  for (const c of m[1]) {
    if (c === '(') depth += 1;
    else if (c === ')') depth -= 1;
    if (c === ',' && depth === 0) {
      args.push(arg);
      arg = '';
    } else arg += c;
  }
  args.push(arg);
  if (args.length < 2) return null;
  const texts: string[] = [];
  const sum = [0, 0, 0];
  let total = 0;
  for (const a of args) {
    const parts = topLevel(a);
    if (parts.length !== 2) return null;
    const limit = rangeLimit(parts[0], weigh);
    const p = weigh(parts[1]);
    if (!limit || p === null || !(p >= 0 && p <= 100)) return null;
    texts.push(
      `${limit.text} ${/\(/.test(parts[1]) ? parts[1] : parts[1].toLowerCase()}`,
    );
    for (let i = 0; i < 3; i += 1) sum[i] += limit.weights[i] * p;
    total += p;
  }
  if (!(total > 0)) return null;
  return {
    text: `dynamic-range-limit-mix(${texts.join(', ')})`,
    weights: sum.map((w) => w / total),
  };
}

/** A percentage of a mix: a percentage token, or a math function of one,
 *  in percent; null where it is neither. */
function rangeWeight(w: string, lengths?: (t: string) => number | null) {
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?%$/i.test(w)) {
    return Number(w.slice(0, -1));
  }
  if (!/^[a-z-]+\(/i.test(w) || !w.includes('%')) return null;
  const f = parseMathFactor(w, lengths);
  return f === null ? null : f * 100;
}

/** A percentage as `rangeWeight` reads one, its lengths the element's. */
function percentIn(w: string, ctx: UnitContext): number | null {
  return rangeWeight(w, (token) => {
    const len = parseLength(token, ctx);
    return typeof len === 'number' ? len / ctx.scale : null;
  });
}

/** What a `dynamic-range-limit` computes to: its weights, each keyword's
 *  share of the whole, a keyword alone where it has all of it, and a mix of
 *  those with any share in the order `RANGE_LIMITS` has them. */
function rangeLimitComputed(taken: string, ctx: UnitContext): string {
  const read = rangeLimit(taken, (w) => percentIn(w, ctx));
  if (!read) return taken;
  const kept = RANGE_LIMITS.map((name, i) => ({
    name,
    share: Math.round(read.weights[i] * 1e6) / 1e4,
  })).filter((k) => k.share > 0);
  if (kept.length === 1) return kept[0].name;
  return `dynamic-range-limit-mix(${kept
    .map((k) => `${k.name} ${num(k.share)}%`)
    .join(', ')})`;
}

/** Each passive property by name. */
export const PASSIVE: Record<string, PassiveProperty> = Object.assign(
  Object.create(null),
  {
    'accent-color': inherited('auto', (v) =>
      /^auto$/i.test(v.trim()) ? 'auto' : colorOf(v),
    ),
    // how a CSS animation's frames composite onto what is under them, where
    // a frame says nothing of its own (CSS Animations 2, 4): read by the
    // cascade as it samples them (`Cascade` hands `timeline.sample` it)
    'animation-composition': own('replace', (v) => {
      const items = v.split(',').map((x) => x.trim().toLowerCase());
      return items.every((x) => /^(?:replace|add|accumulate)$/.test(x))
        ? items.join(', ')
        : null;
    }),
    // what an editing host's caret is drawn as, and whether it blinks (CSS
    // UI 4, 6.2), which the view reads (`HtmlViewNode._caretPlace`)
    'caret-animation': inherited('auto', keyword('auto', 'manual')),
    'caret-shape': inherited(
      'auto',
      keyword('auto', 'bar', 'block', 'underscore'),
    ),
    // whether an element and what it holds is inert (CSS UI 4, 6.3): what
    // is set of it alone, which `interactivityOf` carries down the tree
    // with the `inert` attribute
    interactivity: own('auto', (v) => {
      const value = keyword('auto', 'inert')(v);
      if (value !== null) INTERACTIVITY.set = true;
      return value;
    }),
    'background-blend-mode': own('normal', (v) => {
      const items = v.split(',').map((x) => x.trim().toLowerCase());
      return items.every((x) => BLEND_MODES.includes(x))
        ? items.join(', ')
        : null;
    }),
    // which baseline an inline-level box sits on (CSS Inline 3, 4.1):
    // read by an atomic's own baseline (`ownBaseline` in layout/inline.ts)
    'baseline-source': own('auto', keyword('auto', 'first', 'last')),
    // CSS Text 4, 7.4: a block's lines aligned as one (`groupAligned`)
    'text-group-align': own(
      'none',
      keyword('none', 'start', 'end', 'left', 'right', 'center'),
    ),
    'wrap-inside': own('auto', (value) => {
      const word = keyword('auto', 'avoid')(value);
      if (word === 'avoid') WRAP_INSIDE.seen = true;
      return word;
    }),
    // read by the columns as well, for a forced break (`forces` in
    // layout/multicol.ts): a change of one is a change of the style, which
    // lays the columns out again as any other does
    'break-after': own('auto', BREAKS),
    'break-before': own('auto', BREAKS),
    'column-height': own('auto', (v) =>
      /^auto$/i.test(v.trim()) ? 'auto' : lengthOf(v.trim(), false, true),
    ),
    'column-wrap': own('auto', keyword('auto', 'nowrap', 'wrap')),
    // CSS Flexbox 2, 6.1: how many lines `flex-wrap: balance` makes at
    // least
    // CSS Text 5, 2: what a line's text is scaled by to fit it, read by the
    // block's lines (`fitLines` in layout/inline.ts)
    'text-fit': { ...inherited('none', textFitOf), computed: textFitComputed },
    // what an SVG image the element shows is handed (CSS Linked Parameters
    // 1), read as it is drawn (`linkedImage` in node.ts)
    'link-parameters': own('none', linkParametersText),
    'flex-line-count': {
      ...own('1', countFromOne),
      computed: countFromOneComputed,
    },
    // whether a form control is sized by what it holds (CSS Basic UI 4,
    // 5.1): read as its box is built (`measureControl`), and again as what
    // it holds changes (`HtmlViewNode.fieldChanged`); a change of it builds
    // the box again, as a change of any passive property does
    'field-sizing': own('fixed', keyword('fixed', 'content')),
    // which of an `<iframe>`'s sizes is its document's own (CSS Sizing 4,
    // 5.3), read as its box is built (`frameSizingIntrinsic`) and again as
    // that document says what it is (`HtmlViewNode.frameSized`)
    'frame-sizing': own(
      'auto',
      keyword(
        'auto',
        'content-width',
        'content-height',
        'content-block-size',
        'content-inline-size',
      ),
    ),
    // where a scroll container's `::scroll-marker-group` goes and the mode
    // it is in (CSS Overflow 5, 3.1.3), as written; computed with the mode
    // said, `links` where none is, as WPT's scroll-markers-computed has it
    'scroll-marker-group': {
      ...own('none', scrollMarkerGroup),
      computed: (v: string) =>
        v === 'before' || v === 'after' ? `${v} links` : v,
    },
    // whether an element is a scroll marker group container, whose links
    // to what is in the document are its scroll markers (CSS Overflow 5,
    // 3.1.2): read by the element view as it works out the active one
    // (`noteScrollMarkers`)
    'scroll-target-group': own('none', keyword('none', 'auto')),
    'font-palette': {
      ...inherited('normal', fontPaletteText),
      computed: (v: string, ctx: UnitContext) =>
        fontPaletteComputed(v, (math) => percentIn(math, ctx)),
    },
    'font-synthesis-weight': inherited('auto', keyword('auto', 'none')),
    'font-synthesis-style': inherited(
      'auto',
      keyword('auto', 'none', 'oblique-only'),
    ),
    'font-synthesis-small-caps': inherited('auto', keyword('auto', 'none')),
    'font-synthesis-position': inherited('auto', keyword('auto', 'none')),
    // `none` is read as the boxes are built, and takes a soft hyphen's
    // break away (`heldText`)
    hyphens: inherited('manual', keyword('none', 'manual', 'auto')),
    // what a line shows where it wraps at a soft hyphen: the engine's own
    // pick, or the string said, which a run hands on (`DocumentRun.hyphen`)
    // a string with its escapes read: `"\2022"` is a bullet
    // nothing forces colours here, so it adjusts nothing (CSS Color
    // Adjustment 1, 3.1)
    'forced-color-adjust': inherited(
      'auto',
      keyword('auto', 'none', 'preserve-parent-color'),
    ),
    // nothing prints here, so nothing economizes: read and inherited
    // alone (CSS Color Adjustment 1, 4)
    'print-color-adjust': inherited('economy', keyword('economy', 'exact')),
    'hyphenate-character': inherited('auto', (v) => {
      const t = v.trim();
      if (t.toLowerCase() === 'auto') return 'auto';
      const read = readString(t);
      return read && read.end === t.length ? JSON.stringify(read.value) : null;
    }),
    // read where an image is sized and drawn (`storedAsWritten`): `none`
    // is the image as its file stores it, with no EXIF turn (CSS Images
    // 3, 5.3)
    'image-orientation': inherited('from-image', keyword('from-image', 'none')),
    // a `::first-letter`'s is read by the cascade (`_sizeInitialLetter`) and
    // where its block's lines are laid out (CSS Inline 3, 7)
    'initial-letter': {
      ...own('normal', (v) => GRAMMARS['initial-letter'](v.trim()) ?? null),
      computed: initialLetterComputed,
    },
    // read where MathML lays a formula out (`layout/math.ts`): `compact`
    // sets fractions and limits tighter and keeps a large operator its own
    // size, and `math-shift: compact` raises a superscript less (MathML
    // Core, 4.3 and 4.4)
    'math-style': inherited('normal', keyword('normal', 'compact')),
    'math-shift': inherited('normal', keyword('normal', 'compact')),
    // how long an interest invoker waits (HTML's interest invokers,
    // tentative): `normal` or a time, nothing negative
    'interest-delay-start': {
      ...own('normal', interestDelayTake),
      computed: interestDelayComputed,
    },
    'interest-delay-end': {
      ...own('normal', interestDelayTake),
      computed: interestDelayComputed,
    },
    'offset-anchor': {
      ...own('auto', (v) =>
        /^auto$/i.test(v.trim()) ? 'auto' : positionOrdered(v),
      ),
      computed: (v: string, ctx: UnitContext) =>
        v === 'auto' ? v : positionComputed(v, ctx),
    },
    'offset-distance': {
      ...own('0px', (v) => lengthOf(v.trim(), true)),
      computed: lengthComputed,
    },
    'offset-path': {
      ...own('none', offsetPathTake),
      computed: offsetPathComputed,
    },
    'offset-position': {
      ...own('normal', (v) =>
        /^(?:normal|auto)$/i.test(v.trim())
          ? v.trim().toLowerCase()
          : positionOrdered(v),
      ),
      computed: (v: string, ctx: UnitContext) =>
        v === 'normal' || v === 'auto' ? v : positionComputed(v, ctx),
    },
    // how bright what is drawn may be past SDR white (CSS Color HDR 1, 5.1),
    // which nothing here draws past
    'dynamic-range-limit': {
      ...inherited(
        'no-limit',
        // its lengths are the element's, so any will do to say a math
        // function is a percentage
        (v) => rangeLimit(v, (w) => rangeWeight(w, () => 16))?.text ?? null,
      ),
      computed: rangeLimitComputed,
    },
    'offset-rotate': {
      ...own('auto', (v) => {
        const words = topLevel(v);
        if (!words.length || words.length > 2) return null;
        let mode: string | null = null;
        let angle: string | null = null;
        for (const w of words) {
          const lower = w.toLowerCase();
          if (!mode && (lower === 'auto' || lower === 'reverse')) mode = lower;
          else if (!angle && ANGLE_TOKEN.test(w)) {
            // a math function's is an angle, with no percentage in it to
            // be a share of nothing (CSS Values 4, 10.7)
            if (/\(/.test(w) && mathAngle(w) === null) return null;
            angle = /\(/.test(w) ? w : lower;
          } else return null;
        }
        return [mode, angle].filter(Boolean).join(' ');
      }),
      computed: rotateComputed,
    },
    // which edges of a container trim the margins of what it holds (CSS
    // Box 4, 3.3): read by layout (`marginTrimOf`), which is why it is no
    // longer only passive. Both block edges are written `block`, as WPT's
    // parsing tests hold. The inline values stay, though Chromium refuses
    // them: Tailwind 4 asks `not (margin-trim: inline)` to tell Safari,
    // and refused, a page took the fallbacks it keeps for engines with no
    // `@property`
    'margin-trim': own('none', (v) => {
      const words = wordsOf(v);
      if (words.length === 1 && words[0] === 'none') return 'none';
      const pair = anyOrder(['block'], ['inline'])(v);
      if (pair) return pair;
      const edges = anyOrder(
        ['block-start'],
        ['inline-start'],
        ['block-end'],
        ['inline-end'],
      )(v);
      return edges === 'block-start block-end' ? 'block' : edges;
    }),
    'overflow-anchor': own('auto', keyword('auto', 'none')),
    // what a scroll that reaches the edge does past it (CSS Overscroll
    // Behavior 1, 3): `chain` is a value of its own, which Chromium takes
    'overscroll-behavior-x': own('auto', keyword(...OVERSCROLL_KEYWORDS)),
    'overscroll-behavior-y': own('auto', keyword(...OVERSCROLL_KEYWORDS)),
    // whether a scroll that is mostly along one axis keeps to it (CSS
    // Overflow 5, "scroll axis locking"), which the wheel over a scroll
    // container reads (`HtmlViewNode.defaultWheel`)
    'scroll-axis-lock': own('auto', keyword('auto', 'none')),
    page: own('auto', (v) => {
      const w = v.trim();
      if (/^auto$/i.test(w)) return 'auto';
      return /^-?[a-z_][\w-]*$/i.test(w) &&
        !/^(?:inherit|initial|unset|revert|revert-layer|revert-rule|default)$/i.test(
          w,
        )
        ? w
        : null;
    }),
    resize: own(
      'none',
      keyword('none', 'both', 'horizontal', 'vertical', 'block', 'inline'),
    ),
    'scroll-behavior': own('auto', keyword('auto', 'smooth')),
    'scrollbar-gutter': own('auto', (v) => {
      const words = wordsOf(v);
      if (
        words.length === 1 &&
        (words[0] === 'auto' || words[0] === 'stable')
      ) {
        return words[0];
      }
      return words.length === 2 &&
        words.includes('stable') &&
        words.includes('both-edges')
        ? 'stable both-edges'
        : null;
    }),
    // ruby (CSS Ruby 1), which `fixUpRuby` and `placeRuby` lay out by
    'ruby-align': inherited(
      'space-around',
      keyword('start', 'center', 'space-between', 'space-around'),
    ),
    // whether an annotation wider than its base may hang over the spaces
    // beside its ruby (CSS Ruby 1, 4.2), which `rubyOverhang` reads
    // and `none` is an old name of `spaces`
    'ruby-overhang': inherited('auto', (value) => {
      const v = keyword('auto', 'none', 'spaces')(value);
      return v === 'none' ? 'spaces' : v;
    }),
    'ruby-position': inherited('alternate', (v) => {
      const words = wordsOf(v);
      if (words.length === 1 && words[0] === 'inter-character') {
        return words[0];
      }
      return anyOrder(['alternate'], ['over', 'under'])(v);
    }),
    speak: inherited('auto', keyword('auto', 'never', 'always')),
    'text-decoration-skip': inherited('auto', keyword('none', 'auto')),
    // where an underline or a line through leaves a space out (CSS Text
    // Decoration 4, 2.4): at a line's start and end, or every one;
    // `paintRules` reads it, written back `start end` in that order
    'text-decoration-skip-spaces': inherited('start end', (v) => {
      const words = wordsOf(v);
      if (words.length === 1 && (words[0] === 'none' || words[0] === 'all')) {
        return words[0];
      }
      return anyOrder(['start'], ['end'])(v);
    }),
    'text-decoration-skip-ink': inherited(
      'auto',
      keyword('auto', 'none', 'all'),
    ),
    // which baseline a line sets its boxes by (CSS Inline 3, 4.1): read by
    // each box's own (`alignmentOf` in layout/inline.ts)
    'dominant-baseline': inherited(
      'auto',
      keyword(
        'auto',
        'text-bottom',
        'alphabetic',
        'ideographic',
        'middle',
        'central',
        'mathematical',
        'hanging',
        'text-top',
      ),
    ),
    'text-emphasis-color': inherited('currentcolor', colorOf),
    // the marks `paintEmphasis` draws: `none`, a fill and a shape, either
    // left out where the other is said, or a string of one character
    'text-emphasis-style': inherited('none', (v) => {
      const t = v.trim();
      const quoted = /^(["'])(.*)\1$/s.exec(t);
      if (quoted) return JSON.stringify(quoted[2]);
      const words = wordsOf(t);
      if (words.length === 1 && words[0] === 'none') return 'none';
      const fill = words.filter((w) => w === 'filled' || w === 'open');
      const shape = words.filter((w) =>
        ['dot', 'circle', 'double-circle', 'triangle', 'sesame'].includes(w),
      );
      if (
        fill.length > 1 ||
        shape.length > 1 ||
        fill.length + shape.length !== words.length ||
        !words.length
      ) {
        return null;
      }
      // `filled` is the default fill, and is said only where no shape is
      // (CSS Text Decoration 3, 3.1)
      return (
        [fill[0] === 'filled' && shape[0] ? null : fill[0], shape[0]]
          .filter(Boolean)
          .join(' ') || 'filled'
      );
    }),
    // CSS Text Decoration 4, 3.5, whose initial value is `auto`: over the
    // text, and under it where it is Chinese set across (`emphasisOf`)
    'text-emphasis-position': inherited('auto', (v) => {
      const words = wordsOf(v);
      if (words.length === 1 && words[0] === 'auto') return 'auto';
      const side = words.find((w) => w === 'over' || w === 'under');
      const edge = words.find((w) => w === 'right' || w === 'left');
      if (!side || words.length > 2 || (words.length === 2 && !edge))
        return null;
      // `right` is the default side, and is left out (CSS Text Decoration
      // 4, 3.5)
      return edge === 'left' ? `${side} left` : side;
    }),
    // CSS Text 4, 6.3: how many letters a word has at least for a line to
    // break it with a hyphen, and how many are before the hyphen and after
    // (`hyphenLimits`). A third the same as the second, and a second the
    // same as the first with no third, are left out as Chrome writes it
    'hyphenate-limit-chars': inherited('auto', (v) => {
      const parts = wordsOf(v).map(limitCount);
      if (!parts.length || parts.length > 3 || parts.includes(null)) {
        return null;
      }
      if (parts.length === 3 && parts[2] === parts[1]) parts.pop();
      if (parts.length === 2 && parts[1] === parts[0]) parts.pop();
      return parts.join(' ');
    }),
    // CSS Text 4, 6.4: how many lines in a row may end in a hyphen
    'hyphenate-limit-lines': inherited('no-limit', (v) => {
      const w = v.trim().toLowerCase();
      if (w === 'no-limit') return w;
      const calc = calcInteger(w);
      if (calc !== null) return String(Math.max(0, calc));
      return /^\+?\d+$/.test(w) ? String(Number(w)) : null;
    }),
    // CSS Text 3, 8.2: what hangs past a line's edges, read by the lines
    // (`hungPunctuation` in layout/inline.ts)
    'hanging-punctuation': inherited('none', hangingPunctuation),
    // CSS Text 4, 8.2: how CJK punctuation's half of blank is trimmed,
    // one keyword
    'text-spacing-trim': inherited(
      'normal',
      keyword(
        'normal',
        'auto',
        'space-all',
        'space-first',
        'trim-start',
        'trim-both',
        'trim-all',
      ),
    ),
    // `none` computes to 100%, and a calculation to its percentage
    'text-size-adjust': {
      ...inherited('auto', (v) => {
        const w = v.trim().toLowerCase();
        if (w === 'auto' || w === 'none') return w;
        // or one with a length in it, which only the element's units say
        return percentWord(w) ?? (sizePercent(w, () => 1) === null ? null : w);
      }),
      computed: (v: string, ctx: UnitContext) => {
        if (v === 'none') return '100%';
        const n = sizePercent(v, lengthIn(ctx));
        return n === null
          ? v.replace(/^calc\((.*)\)$/, '$1')
          : `${Math.max(0, n)}%`;
      },
    },
    'text-underline-position': inherited('auto', (v) => {
      const words = wordsOf(v);
      if (
        words.length === 1 &&
        (words[0] === 'auto' || words[0] === 'from-font')
      ) {
        return words[0];
      }
      return anyOrder(['under', 'from-font'], ['left', 'right'])(v);
    }),
    'transform-box': own(
      'view-box',
      keyword(
        'content-box',
        'border-box',
        'fill-box',
        'stroke-box',
        'view-box',
      ),
    ),
    'transform-style': own('flat', keyword('flat', 'preserve-3d')),
    'white-space-trim': own('none', (v) =>
      /^none$/i.test(v.trim())
        ? 'none'
        : anyOrder(['discard-before'], ['discard-after'], ['discard-inner'])(v),
    ),
  },
);

/** A record of passive properties, of none of them. */
export const NO_PASSIVE: Readonly<Record<string, string>> = Object.freeze(
  Object.create(null),
);

/** A passive property's value in a style's record, or its initial value. */
export function passiveValue(
  record: Readonly<Record<string, string>>,
  name: string,
): string {
  return record[name] ?? PASSIVE[name].initial;
}

/** Whether a style draws its images as their files store them, with no
 *  turn for their EXIF orientation: `image-orientation: none`. */
export function storedAsWritten(style: {
  passiveInherited: Readonly<Record<string, string>>;
}): boolean {
  return style.passiveInherited['image-orientation'] === 'none';
}

/** A box's `margin-trim` as which of its edges trim: block-start (1),
 *  block-end (2), inline-start (4) and inline-end (8). */
export function marginTrimOf(
  passive: Readonly<Record<string, string>>,
): number {
  const v = passive['margin-trim'];
  if (v === undefined || v === 'none') return 0;
  let bits = 0;
  for (const w of v.split(' ')) {
    if (w === 'block') bits |= 3;
    else if (w === 'inline') bits |= 12;
    else if (w === 'block-start') bits |= 1;
    else if (w === 'block-end') bits |= 2;
    else if (w === 'inline-start') bits |= 4;
    else if (w === 'inline-end') bits |= 8;
  }
  return bits;
}

/** An `interest-delay-start` or `-end`: `normal`, or a time that is not
 *  negative, its unit in lower case. */
function interestDelayTake(value: string): string | null {
  const v = value.trim();
  if (/^normal$/i.test(v)) return 'normal';
  const m = /^\+?(\d*\.?\d+(?:e[+-]?\d+)?)(s|ms)$/i.exec(v);
  return m ? `${m[1]}${m[2].toLowerCase()}` : null;
}

/** An `interest-delay-start` or `-end` as it computes: a time in seconds. */
function interestDelayComputed(value: string): string {
  const m = /^(.*[\d.])ms$/.exec(value);
  const seconds = m ? Number(m[1]) / 1000 : Number(value.slice(0, -1));
  return value === 'normal' ? value : `${Number(seconds.toFixed(6))}s`;
}

/**
 * The legacy shorthands of CSS 2.1's page breaks (CSS Fragmentation 3, 3.4),
 * each of one longhand, with the values it takes: CSS 2.1's own, `always`
 * the longhand's `page`.
 */
export const PAGE_BREAKS: Readonly<
  Record<string, { of: string; takes: RegExp }>
> = Object.assign(Object.create(null), {
  'page-break-before': {
    of: 'break-before',
    takes: /^(?:auto|always|avoid|left|right)$/,
  },
  'page-break-after': {
    of: 'break-after',
    takes: /^(?:auto|always|avoid|left|right)$/,
  },
  'page-break-inside': { of: 'break-inside', takes: /^(?:auto|avoid)$/ },
});

/** A legacy page break as its longhand: null for a value it does not take. */
export function pageBreakLonghand(
  name: string,
  value: string,
): [string, string] | null {
  const { of, takes } = PAGE_BREAKS[name];
  const v = value.trim().toLowerCase();
  if (!takes.test(v)) return null;
  return [of, v === 'always' ? 'page' : v];
}

/** A legacy page break written back from its longhand's value, and '' for
 *  one it cannot say. */
export function pageBreakText(name: string, value: string): string {
  if (value === 'page') return name === 'page-break-inside' ? '' : 'always';
  return value !== 'always' && PAGE_BREAKS[name].takes.test(value) ? value : '';
}

/** `interest-delay` as its two longhands, the end the start where it says
 *  one: null for a value the shorthand does not take. */
export function interestDelayLonghands(
  value: string,
): [string, string][] | null {
  const parts = value.trim().split(/\s+/);
  if (!parts[0] || parts.length > 2) return null;
  const start = interestDelayTake(parts[0]);
  const end = parts.length > 1 ? interestDelayTake(parts[1]) : start;
  if (start === null || end === null) return null;
  return [
    ['interest-delay-start', start],
    ['interest-delay-end', end],
  ];
}

/** `interest-delay` written back from its longhands: one value where they
 *  are the same. */
export function interestDelayComposed(
  longhand: (name: string) => string | null,
): string {
  const start = longhand('interest-delay-start');
  const end = longhand('interest-delay-end');
  if (start === null || end === null) return '';
  return start === end ? start : `${start} ${end}`;
}

/** `offset`'s longhands, in the order the shorthand says them. */
export const OFFSET_LONGHANDS = [
  'offset-position',
  'offset-path',
  'offset-distance',
  'offset-rotate',
  'offset-anchor',
] as const;

/** A math function whose units are an angle's, which `offset-rotate`
 *  takes where `offset-distance` takes any other. */
const ANGLE_UNIT_IN = /\d(?:deg|grad|rad|turn)\b/i;
const PATH_FUNCTION =
  /^(?:ray|url|path|shape|circle|ellipse|inset|polygon|rect|xywh)\(/i;
const POSITION_WORD = /^(?:left|right|top|bottom|center)$/i;

/** `offset`'s parts at its top level, a `/` outside any function one of
 *  its own. */
function offsetParts(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let part = '';
  const end = () => {
    if (part) out.push(part);
    part = '';
  };
  for (const c of value.trim()) {
    if (c === '(') depth += 1;
    else if (c === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && /\s/.test(c)) end();
    else if (depth === 0 && c === '/') {
      end();
      out.push('/');
    } else part += c;
  }
  end();
  return out;
}

const isMath = (w: string): boolean => /^[a-z-]+\(/i.test(w);
/** A part `offset-rotate` may hold: `auto`, `reverse` or an angle. */
const rotatePart = (w: string): boolean =>
  /^(?:auto|reverse)$/i.test(w) ||
  (ANGLE_TOKEN.test(w) && (!isMath(w) || ANGLE_UNIT_IN.test(w)));
/** A `<length-percentage>`, which is a position before the path and a
 *  distance after it. */
const lengthPart = (w: string): boolean =>
  lengthOf(w, true) !== null && !(isMath(w) && ANGLE_UNIT_IN.test(w));

/**
 * `offset` (CSS Motion Path 1, 4) as its five longhands, each as `el.style`
 * keeps it: `[ <'offset-position'>? [ <'offset-path'> [ <'offset-distance'>
 * || <'offset-rotate'> ]? ]? ]! [ / <'offset-anchor'> ]?`, what it does not
 * say at its initial value. A distance and a rotation come only after a
 * path, each in one piece; a position runs to the path, which a length
 * cannot start. Null for a value the shorthand does not take.
 */
export function offsetLonghands(value: string): [string, string][] | null {
  const parts = offsetParts(value);
  const slash = parts.indexOf('/');
  if (slash >= 0 && parts.lastIndexOf('/') !== slash) return null;
  const before = slash < 0 ? parts : parts.slice(0, slash);
  let anchor = 'auto';
  if (slash >= 0) {
    const taken = PASSIVE['offset-anchor'].take(
      parts.slice(slash + 1).join(' '),
    );
    if (slash === parts.length - 1 || taken === null) return null;
    anchor = taken;
  }
  let i = 0;
  let position: string | null = null;
  const first = before[0]?.toLowerCase();
  if (first === 'normal' || first === 'auto') {
    position = first;
    i = 1;
  } else {
    while (
      i < before.length &&
      (POSITION_WORD.test(before[i]) || lengthPart(before[i]))
    ) {
      i += 1;
    }
    if (i) {
      position = positionOrdered(before.slice(0, i).join(' '));
      if (position === null) return null;
    }
  }
  let path: string | null = null;
  const from = i;
  while (
    i < before.length &&
    i - from < 2 &&
    (/^none$/i.test(before[i]) ||
      COORD_BOXES.test(before[i]) ||
      PATH_FUNCTION.test(before[i]))
  ) {
    i += 1;
  }
  if (i > from) {
    path = offsetPathTake(before.slice(from, i).join(' '));
    if (path === null) return null;
  }
  if (position === null && path === null) return null;
  let distance: string | null = null;
  let rotate: string | null = null;
  while (i < before.length) {
    if (path === null) return null;
    if (rotatePart(before[i])) {
      if (rotate !== null) return null;
      const at = i;
      i += 1;
      if (i < before.length && rotatePart(before[i])) i += 1;
      rotate = PASSIVE['offset-rotate'].take(before.slice(at, i).join(' '));
      if (rotate === null) return null;
    } else if (lengthPart(before[i])) {
      if (distance !== null) return null;
      distance = PASSIVE['offset-distance'].take(before[i]);
      i += 1;
    } else return null;
  }
  return [
    ['offset-position', position ?? 'normal'],
    ['offset-path', path ?? 'none'],
    ['offset-distance', distance ?? '0px'],
    ['offset-rotate', rotate ?? 'auto'],
    ['offset-anchor', anchor],
  ];
}

/** Whether an `offset-rotate` is its initial value: `auto` at no angle. */
function rotateInitial(rotate: string): boolean {
  const [mode, angle] = rotate.split(' ');
  return mode === 'auto' && (angle === undefined || parseFloat(angle) === 0);
}

/**
 * `offset` from its longhands as `el.style` keeps them, as Chromium writes
 * it: the position where it is not `normal`, the path where it or what
 * follows it is said, the distance and the rotation where they are not
 * their initial values, and the anchor after a `/` where it is not
 * `auto`; '' where they are no value of the shorthand's.
 */
export function offsetComposed(
  longhand: (name: string) => string | null,
): string {
  const values = OFFSET_LONGHANDS.map(longhand);
  if (values.some((v) => v === null || /var\(/i.test(v))) return '';
  const [position, path, distance, rotate, anchor] = values as string[];
  const wide = /^(?:inherit|initial|unset|revert|revert-layer|revert-rule)$/i;
  if (values.some((v) => wide.test(v!))) {
    return values.every((v) => v === position) ? position : '';
  }
  const out: string[] = [];
  if (position !== 'normal') out.push(position);
  const distanceSaid = distance !== '0px';
  const rotateSaid = !rotateInitial(rotate);
  if (path !== 'none' || distanceSaid || rotateSaid) out.push(path);
  if (distanceSaid) out.push(distance);
  if (rotateSaid) out.push(rotate);
  if (!out.length) out.push(position);
  if (anchor !== 'auto') out.push('/', anchor);
  return out.join(' ');
}
