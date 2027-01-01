// `random()` (CSS Values 5, 8.2): a value between a minimum and a maximum,
// stepped where it is given a step, that is the same wherever its random
// caching key is the same. The key is what its sharing names — a dashed
// ident, `element-scoped`, the property, or the property and the call's
// place among the declaration's calls, `property-index-scoped`, which is
// what a call that names none shares by, with `element-scoped` — or a
// number of its own, `fixed`.
//
// A call is worked out where the declaration is applied, as a `var()` is
// (`resolveRandoms`), into a number or a dimension where its arguments are
// numbers or dimensions of one unit, and into a calculation of its
// arguments elsewhere, which the property's own math reads: so a
// percentage in one is resolved where layout resolves any.

import { mathNumberRaw } from './calc.js';
import { closingParen } from './vars.js';

/** A `random(` that is a call of its own, and not the end of a name. */
const RANDOM_CALL = /(?<![\w-])random\(/i;

/** Whether a value has a `random()` in it. */
export function hasRandom(value: string): boolean {
  return RANDOM_CALL.test(value);
}

/** What a call's first argument says it shares its value by. */
interface Sharing {
  /** `fixed`'s number, as written: the value's own base. */
  fixed?: string;
  dashed?: string;
  element: boolean;
  /** `property-scoped` or `property-index-scoped`, or the `ua-` ident
   *  either comes to, as written. */
  scope?: 'property' | 'index';
  ua?: string;
  /** Nothing but `auto`, or nothing at all: the property and the call's
   *  place, on this element. */
  auto: boolean;
}

const DASHED = /^--(?:[\w-]|[^\x00-\x7f]|\\[\s\S])*$/;
const UA_IDENT = /^ua-(?:[\w-]|[^\x00-\x7f]|\\[\s\S])+$/i;
const FIXED_NUMBER = /^(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?$/i;
const MATH_FUNCTION =
  /^(?:calc(?:-mix)?|min|max|clamp|round|mod|rem|abs|sign|random|progress|sin|cos|tan|asin|acos|atan|atan2|pow|sqrt|hypot|log|exp)\(/i;

/** The words a sharing is made of, past which an argument is a value. */
const SHARING_WORD =
  /^(?:auto|element-scoped|property-scoped|property-index-scoped|--\S*|ua-\S+)$/i;

/**
 * A call's first argument as a sharing (`<random-value-sharing>`), or
 * undefined where it is no sharing and so the call's minimum, or null
 * where it is one and not well formed: a sharing that is not one makes
 * the call none (`random(--foo --bar, 1px, 2px)`).
 */
function sharingOf(text: string): Sharing | null | undefined {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return undefined;
  if (words[0].toLowerCase() === 'fixed') {
    if (words.length < 2) return null;
    const rest = text.trim().slice(5).trim();
    // a number from 0 to 1, or a math function that comes to one
    if (MATH_FUNCTION.test(rest))
      return { fixed: rest, element: false, auto: false };
    if (words.length !== 2 || !FIXED_NUMBER.test(rest) || Number(rest) > 1) {
      return null;
    }
    return { fixed: rest, element: false, auto: false };
  }
  if (!words.every((w) => SHARING_WORD.test(w))) return undefined;
  const out: Sharing = { element: false, auto: false };
  let named = false;
  for (const word of words) {
    const lower = word.toLowerCase();
    if (lower === 'auto' || DASHED.test(word)) {
      if (named) return null;
      named = true;
      if (lower !== 'auto') out.dashed = word;
    } else if (lower === 'element-scoped') {
      if (out.element) return null;
      out.element = true;
    } else if (
      lower === 'property-scoped' ||
      lower === 'property-index-scoped'
    ) {
      if (out.scope || out.ua) return null;
      out.scope = lower === 'property-scoped' ? 'property' : 'index';
    } else if (UA_IDENT.test(word)) {
      if (out.scope || out.ua) return null;
      out.ua = word;
    } else {
      return null;
    }
  }
  out.auto = !out.dashed && !out.element && !out.scope && !out.ua;
  return out;
}

/** A call's arguments apart at its top-level commas. */
function argumentsOf(inner: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i += 1) {
    const c = inner[i];
    if (c === '\\') i += 1;
    else if (c === '(' || c === '[' || c === '{') depth += 1;
    else if (c === ')' || c === ']' || c === '}') depth -= 1;
    else if (c === ',' && depth === 0) {
      out.push(inner.slice(start, i));
      start = i + 1;
    }
  }
  out.push(inner.slice(start));
  return out;
}

/** A call read: its sharing, and its minimum, maximum and step, as written;
 *  null where it is none. */
interface Call {
  sharing: Sharing;
  min: string;
  max: string;
  step: string | null;
}

/** The words a calculation has of its own, and a relative colour's
 *  channels, which its `random()`s may be of: `random(b, 150 + b)`. */
const CALC_WORD = /^(?:pi|e|[+-]?infinity|nan|r|g|b|h|s|l|w|c|x|y|z|a|alpha)$/i;
const OPERAND = /^[+-]?(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?(?:[a-z]+|%)?$/i;

/** Whether an argument is a calculation (`<calc-sum>`): operands, each a
 *  number, a dimension, a word a calculation has, a function or a bracket
 *  of one, with an operator between each two. `random(foo, 1px, 2px)` and
 *  `random(1px, 2px, 1px foo)` have arguments that are not. */
function isCalcSum(text: string): boolean {
  let t = text;
  // a function call is an operand, whatever is in it
  for (;;) {
    const next = t.replace(/[\w-]+\([^()]*\)/g, ' 0 ');
    if (next === t) break;
    t = next;
  }
  for (;;) {
    let ok = true;
    const next = t.replace(/\(([^()]*)\)/g, (_, inner: string) => {
      if (!flatSum(inner)) ok = false;
      return ' 0 ';
    });
    if (!ok) return false;
    if (next === t) break;
    t = next;
  }
  return flatSum(t);
}

function flatSum(text: string): boolean {
  const tokens = text
    .replace(/([*/])/g, ' $1 ')
    .trim()
    .split(/\s+/);
  if (!tokens[0]) return false;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (i % 2) {
      if (!/^[-+*/]$/.test(token)) return false;
    } else if (!OPERAND.test(token) && !CALC_WORD.test(token)) {
      return false;
    }
  }
  return tokens.length % 2 === 1;
}

function callOf(inner: string): Call | null {
  const args = argumentsOf(inner).map((a) => a.trim());
  if (args.some((a) => !a)) return null;
  let sharing: Sharing = { element: false, auto: true };
  // a sharing comes first, and only where two or three values follow it
  if (args.length === 3 || args.length === 4) {
    const shared = sharingOf(args[0]);
    if (shared === null) return null;
    if (shared !== undefined) {
      sharing = shared;
      args.shift();
    } else if (args.length === 4) {
      return null;
    }
  }
  if (args.length !== 2 && args.length !== 3) return null;
  if (!args.every(isCalcSum)) return null;
  return { sharing, min: args[0], max: args[1], step: args[2] ?? null };
}

/** The `random()` calls of a value: where each starts and the `(` that
 *  opens it and the `)` that closes it, in the order they open. */
function callsOf(value: string): { at: number; open: number; close: number }[] {
  const out: { at: number; open: number; close: number }[] = [];
  const re = /(?<![\w-])random\(/gi;
  for (let m = re.exec(value); m; m = re.exec(value)) {
    const open = m.index + m[0].length;
    out.push({ at: m.index, open, close: closingParen(value, open) });
  }
  return out;
}

/**
 * Whether each `random()` in a value is one: a sharing that is well formed
 * where there is one, and a minimum, a maximum and a step at most, none of
 * them empty. What its arguments are is the property's to say
 * (`representative`).
 */
export function validRandoms(value: string): boolean {
  for (const call of callsOf(value)) {
    if (call.close < 0) return false;
    if (!callOf(value.slice(call.open, call.close))) return false;
  }
  return true;
}

/**
 * A value with each `random()` a calculation of its arguments that is of
 * their type, the minimum's: what a property checks a call's arguments by,
 * since `random(10deg, 20deg)` is no width, and `random(1px, 2deg)` is
 * nothing. Null where a call is none.
 */
export function representative(value: string): string | null {
  return rewrite(value, (call) => {
    const parts = [`(${call.min})`, `0 * (${call.max})`];
    if (call.step !== null) parts.push(`0 * (${call.step})`);
    return `calc(${parts.join(' + ')})`;
  });
}

/** `value` with each call replaced by what `replace` makes of it, the
 *  calls inside a call's arguments first; null where a call is none. */
function rewrite(
  value: string,
  replace: (call: Call, index: number) => string | null,
  counter = { n: 0 },
): string | null {
  const found = RANDOM_CALL.exec(value);
  if (!found) return value;
  let out = '';
  let i = 0;
  const re = /(?<![\w-])random\(/gi;
  re.lastIndex = 0;
  for (let m = re.exec(value); m; m = re.exec(value)) {
    if (m.index < i) continue;
    const open = m.index + m[0].length;
    const close = closingParen(value, open);
    if (close < 0) return null;
    // its place among the declaration's calls is where it opens
    counter.n += 1;
    const index = counter.n;
    const inner = rewrite(value.slice(open, close), replace, counter);
    if (inner === null) return null;
    const call = callOf(inner);
    if (!call) return null;
    const made = replace(call, index);
    if (made === null) return null;
    out += value.slice(i, m.index) + made;
    i = close + 1;
    re.lastIndex = i;
  }
  return out + value.slice(i);
}

/**
 * What an attribute brings into a typed `attr()` with each `random()` in
 * it keyed early (CSS Values 5, 7.7.1): one that shares by the property, or
 * by its place, as `ua-early-` and the property, its place counted across
 * the declaration's `attr()`s by `counter`; any other as it was written.
 * Null where a call is none. In an `ident()`, whose integers they are, each
 * is in a `calc()` (`integer`), which rounds what it comes to.
 */
export function earlyRandoms(
  value: string,
  property: string,
  counter: { n: number },
  integer = false,
): string | null {
  const name = property.toLowerCase();
  return rewrite(
    value,
    (call, index) => {
      const { sharing } = call;
      let head: string;
      if (sharing.fixed !== undefined) {
        head = `fixed ${sharing.fixed}`;
      } else {
        const words: string[] = [];
        if (sharing.dashed) words.push(sharing.dashed);
        if (sharing.element || sharing.auto) words.push('element-scoped');
        // one that says neither the property nor a place shares by its name
        // or its element alone
        if (sharing.ua) words.push(sharing.ua);
        else if (sharing.scope === 'property') words.push(`ua-early-${name}`);
        else if (sharing.scope || sharing.auto)
          words.push(`ua-early-${name}-${index}`);
        head = words.join(' ');
      }
      const step = call.step === null ? '' : `, ${call.step}`;
      const made = `random(${head}, ${call.min}, ${call.max}${step})`;
      return integer ? `calc(${made})` : made;
    },
    counter,
  );
}

/** The units a `fixed` call is worked out in as it is specified: those a
 *  value simplifies to that need nothing of an element (CSS Values 5,
 *  8.2.3). */
const ABSOLUTE_UNIT = /^(?:|px|deg|s|dppx|hz)$/;

/**
 * A value with each `random()` as a declaration of `property` specifies it
 * (CSS Values 5, 8.2.3): its sharing written out — the property and its
 * place as `ua-` keys, `element-scoped` before them and a dashed ident
 * first, nothing but `auto` the two together — its arguments simplified
 * by `simplify`, and a call with a `fixed` number and arguments of one
 * absolute unit the `calc()` it comes to. Null where a call is none.
 */
export function canonicalRandoms(
  value: string,
  property: string,
  simplify: (arg: string) => string,
): string | null {
  const name = property.toLowerCase();
  return rewrite(value, (call, index) => {
    const { sharing } = call;
    const min = simplify(call.min);
    const max = simplify(call.max);
    const step = call.step === null ? null : simplify(call.step);
    let head: string;
    if (sharing.fixed !== undefined) {
      const written = sharing.fixed.trim();
      const n = MATH_FUNCTION.test(written) ? mathNumberRaw(written) : null;
      const fixed = n !== null ? `calc(${n})` : written;
      const base = plain(fixed);
      const lo = plain(min);
      const hi = plain(max);
      const by = step === null ? null : plain(step);
      if (
        base &&
        !base.unit &&
        Number.isFinite(base.n) &&
        lo &&
        hi &&
        (step === null || by) &&
        ABSOLUTE_UNIT.test(lo.unit) &&
        hi.unit === lo.unit &&
        (!by || by.unit === lo.unit)
      ) {
        const r = Math.min(Math.max(base.n, 0), BELOW_ONE);
        const v = randomValue(r, lo.n, hi.n, by?.n ?? null);
        if (Number.isFinite(v)) return `calc(${v}${lo.unit})`;
      }
      head = `fixed ${fixed}`;
    } else {
      const words: string[] = [];
      if (sharing.dashed) words.push(sharing.dashed);
      if (sharing.element || sharing.auto) words.push('element-scoped');
      const ua =
        sharing.ua ??
        (sharing.scope === 'property'
          ? `ua-${name}`
          : sharing.scope === 'index' || sharing.auto
            ? `ua-${name}-${index}`
            : null);
      if (ua) words.push(ua);
      head = words.join(' ');
    }
    const tail = step === null ? '' : `, ${step}`;
    return `random(${head}, ${min}, ${max}${tail})`;
  });
}

/** The largest base below 1: a `fixed` of 1 or more is held below it, so
 *  the maximum is never reached (CSS Values 5, 8.2.1). */
const BELOW_ONE = 1 - 2 ** -53;

/** A number or a dimension as written, its unit lower-cased: the
 *  keywords a calculation has for what is no finite number as numbers
 *  too. Null for anything else. */
function plain(text: string): { n: number; unit: string } | null {
  const t = text.trim();
  const m = /^([+-]?(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?)([a-z%]*)$/i.exec(t);
  if (m) return { n: Number(m[1]), unit: m[2].toLowerCase() };
  if (MATH_FUNCTION.test(t)) {
    const n = mathNumberRaw(t);
    return n === null ? null : { n, unit: '' };
  }
  const word = t.toLowerCase();
  if (word === 'infinity' || word === '+infinity')
    return { n: Infinity, unit: '' };
  if (word === '-infinity') return { n: -Infinity, unit: '' };
  if (word === 'nan') return { n: NaN, unit: '' };
  return null;
}

/** What a call with numbers for its arguments comes to (CSS Values 5,
 *  8.2.2): its minimum where its maximum is no more than it, nothing where
 *  either is no finite number, and a multiple of its step from its
 *  minimum where its step is more than nought. */
export function randomValue(
  r: number,
  min: number,
  max: number,
  step: number | null,
): number {
  if (Number.isNaN(min) || Number.isNaN(max)) return NaN;
  if (step !== null && Number.isNaN(step)) return NaN;
  if (max <= min) return min;
  if (!Number.isFinite(min) || !Number.isFinite(max)) return NaN;
  if (step === null || !(step > 0)) return min + r * (max - min);
  if (step === Infinity) return min;
  const steps = Math.floor((max - min) / step);
  return min + step * Math.floor(r * (steps + 1));
}

/** A number as a value: one that is no finite number as the calculation
 *  that is the only way to write it. */
function numberText(n: number, unit: string): string {
  // a number that is no whole one is a calculation too, which an integer
  // rounds where it takes one (CSS Values 4, 10.9.2)
  if (Number.isFinite(n)) {
    return unit || Number.isInteger(n) ? `${n}${unit}` : `calc(${n})`;
  }
  const word = Number.isNaN(n) ? 'NaN' : n > 0 ? 'infinity' : '-infinity';
  return unit ? `calc(${word} * 1${unit})` : `calc(${word})`;
}

/**
 * A value with each `random()` worked out, for a declaration of `property`
 * on an element: `base(key, element)` is the random base value of a key,
 * the element's own where `element` is true. Null where a call is none.
 */
export function resolveRandoms(
  value: string,
  property: string,
  base: (key: string, element: boolean) => number,
): string | null {
  const name = property.toLowerCase();
  return rewrite(value, (call, index) => {
    const r = baseOf(call.sharing, `ua-${name}`, `ua-${name}-${index}`, base);
    if (r === null) return null;
    const min = plain(call.min);
    const max = plain(call.max);
    const step = call.step === null ? null : plain(call.step);
    if (
      min &&
      max &&
      (call.step === null || step) &&
      max.unit === min.unit &&
      (!step || step.unit === min.unit)
    ) {
      return numberText(
        randomValue(r, min.n, max.n, step?.n ?? null),
        min.unit,
      );
    }
    // anything else as a calculation of its arguments, which the property
    // reads as its math, a percentage in them among it
    const lo = `(${call.min})`;
    const hi = `(${call.max})`;
    if (call.step === null)
      return `max(${lo}, calc(${lo} + ${r} * (${hi} - ${lo})))`;
    const s = `(${call.step})`;
    return (
      `max(${lo}, calc(${lo} + ${s} * ` +
      `round(down, ${r} * (round(down, (${hi} - ${lo}) / ${s}, 1) + 1), 1)))`
    );
  });
}

/**
 * A sharing's random base value: `fixed`'s number, held below 1, or the
 * base value of the key it names — `property` its `ua-` ident where it is
 * `property-scoped`, and `indexed` where it is `property-index-scoped` or
 * names nothing. Null where `fixed`'s is no number.
 */
function baseOf(
  sharing: Sharing,
  property: string,
  indexed: string,
  base: (key: string, element: boolean) => number,
): number | null {
  if (sharing.fixed !== undefined) {
    const fixed = plain(sharing.fixed);
    if (!fixed || fixed.unit) return null;
    return Number.isNaN(fixed.n)
      ? 0
      : Math.min(Math.max(fixed.n, 0), BELOW_ONE);
  }
  const ua =
    sharing.ua ??
    (sharing.scope === 'property'
      ? property
      : sharing.scope === 'index' || sharing.auto
        ? indexed
        : '');
  return base(`${sharing.dashed ?? ''} ${ua}`, sharing.element || sharing.auto);
}

/**
 * A `random-item()`'s random base value (CSS Values 5, 8.3), from its first
 * argument once it is substituted, the property it is of and its place
 * among the declaration's `random-item()`s, which its key is where it names
 * no other: a `random()` of the same key shares it, and one that names
 * nothing is no `random()`'s, whose places are counted apart. Null where
 * the argument is no key.
 */
export function itemBase(
  text: string,
  property: string,
  index: number,
  base: (key: string, element: boolean) => number,
): number | null {
  const sharing = sharingOf(text);
  if (!sharing) return null;
  const name = property.toLowerCase();
  return baseOf(sharing, `ua-${name}`, `ua-item-${name}-${index}`, base);
}

/** A document's own seed, so that two documents' keys come to two values
 *  (CSS Values 5, 8.2.1). */
const SEEDS = new WeakMap<object, number>();
/** Each element's own name in a key. */
const ELEMENTS = new WeakMap<object, number>();
let elements = 0;

/** A random base value in [0, 1) for a key, in a document, on an element
 *  where one is given: the same for the same three, whenever it is
 *  asked. */
export function randomBase(
  document: object,
  key: string,
  element: object | null,
): number {
  let seed = SEEDS.get(document);
  if (seed === undefined) {
    seed = Math.floor(Math.random() * 2 ** 32);
    SEEDS.set(document, seed);
  }
  let own = '';
  if (element) {
    let id = ELEMENTS.get(element);
    if (id === undefined) {
      elements += 1;
      id = elements;
      ELEMENTS.set(element, id);
    }
    own = String(id);
  }
  return hashUnit(`${seed}\u0000${key}\u0000${own}`);
}

/** A string to a number in [0, 1), cyrb53's. */
function hashUnit(text: string): number {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)) / 2 ** 53;
}
