// `calc()`, `min()`, `max()` and `clamp()` (CSS Values 4 10), read down to
// what a length here can hold: device pixels, or a percentage of what
// layout knows with pixels added (`Pct.px`) — every `calc()` that adds and
// scales, which is what documents write: `calc(100% - 2em)`. A comparison
// with a percentage in it, `min(100%, 600px)`, is a different sum at every
// width, and is kept as one (`Pct.of`) for layout to resolve; sums and
// scales distribute into it, so `calc(min(100%, 600px) - 2rem)` is
// `min(100% - 2rem, 600px - 2rem)`.
//
// The other math functions (10.4–10.8) — the stepped values, the
// trigonometric and exponential functions, and the signs — are worked out
// where their arguments are, and none of them where a percentage is in one,
// which is a different value at every width. Apple turns a length into a
// number with `tan(atan2(var(--w), 1px))`, the way a page does that has
// no typed division, and sized its hero by the ratio of two.
//
// A term has the type CSS Values 4 gives it (10.8.1): powers of the
// caller's dimension, of an angle and of a length where the caller's is
// none, so `2px * 3px / 1px` is a length and `sign(1em - 1px)` is a number
// in a time's calculation. A percentage is a share of the caller's
// dimension, and only ever to the first power.

import type { Len } from './values.js';
import { hypotOf, logOf, mixWeights, powOf, progressOf } from './math.js';

/** A sum: a number, or a length as pixels plus a percentage. */
interface Linear {
  kind: 'linear';
  /** The power of the caller's dimension in its type: 1 for a length, 0
   *  for a number, 2 for a length times a length. */
  length: number;
  px: number;
  pct: number;
  /** A percentage was written, even where the sum cancels it: against a
   *  height nothing sets, `calc(40px + 10% - 20% / 2)` is still `auto`. */
  hasPct: boolean;
  /** The power of an angle, in degrees, where the caller's dimension is not
   *  one: what a trigonometric function takes and an inverse one gives. */
  angle?: number;
  /** The power of a length where the caller's dimension is not one, read
   *  by the caller's `lengths`: `sign(1em - 16px)` in a time. */
  other?: number;
}

/** `min()` or `max()` of lengths, a percentage among them. */
interface Compare {
  kind: 'compare';
  max: boolean;
  args: Term[];
  /** Whether it is a `clamp()`, as `max(least, min(value, most))`, which
   *  serializes as written (CSS Values 4, 10.12). */
  clamp?: boolean;
}

type Term = Linear | Compare;

type Token =
  | { t: 'num'; value: number; unit: string }
  | { t: 'op'; value: '+' | '-' | '*' | '/' }
  | { t: 'open'; fn: string }
  | { t: 'close' }
  | { t: 'comma' }
  | { t: 'space' }
  | { t: 'word'; value: string };

/**
 * A math function's value as a length, or null where it is none — a
 * number, a type that does not add up, a division by zero. `dimension`
 * reads one `10px` or `2em` as this package's lengths do.
 */
export function parseMath(
  value: string,
  dimension: (token: string) => number | null,
  /** How many of what `dimension` reads a degree is, where it reads
   *  angles: a transform's, so that `rotate(atan2(1, 1))` and
   *  `sin(30deg)` are worked out in its unit. */
  angular: number | null = null,
  /** How a length is read where the caller's dimension is not one, as a
   *  time's is: `calc(1s * sign(1em - 16px))`. */
  lengths?: (token: string) => number | null,
  /** What an infinity comes to: the largest length, or the caller's, as a
   *  time's is (`TIME_LARGEST`). */
  largest = LARGEST,
): Len | null {
  const term = parseTerm(value, dimension, false, angular, lengths);
  if (!term || !isLength(term)) return null;
  return toLen(term, largest);
}

/**
 * A calculation a percentage is in where a number is made of it, `calc(100%
 * / round(100% / 100px))`, as it comes to against `base`: which no sum of a
 * percentage and a length says, so it is kept as its text (`Pct.of.text`),
 * every other length in it already pixels, and worked out where layout
 * knows the base (CSS Values 4, 10.9). Null where it is no length.
 */
export function resolveDeferred(text: string, base: number): number | null {
  const term = parseTerm(
    text,
    (token) => {
      const m = /^([+-]?(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?)(px|%)$/i.exec(token);
      if (!m) return null;
      const n = Number(m[1]);
      return m[2] === '%' ? (base * n) / 100 : n;
    },
    true,
  );
  if (!term || !isLength(term)) return null;
  return pixelsOf(term);
}

/** A term every percentage of which is pixels already, as pixels. */
function pixelsOf(term: Term): number {
  if (term.kind === 'linear') return censor(term.px);
  const values = term.args.map(pixelsOf);
  return term.max ? Math.max(...values) : Math.min(...values);
}

/** What a time's infinity comes to, in milliseconds: past a million
 *  seconds, as the engines hold one (WPT's calc-infinity-nan-computed),
 *  where the largest length, 33,554 seconds, cut it short. */
export const TIME_LARGEST = 1e12;

/** A math function's value as a number (`calc(1 + 0.5)`), or null. A
 *  length in it in an absolute unit is one over another such
 *  (`calc(22px / 192px)`); a relative one has nothing here to resolve it
 *  against, and makes the value none. */
export function parseMathNumber(
  value: string,
  largest = LARGEST,
): number | null {
  const term = parseTerm(value, absoluteLength);
  if (!term || !isNumber(term)) return null;
  return censor(term.px, largest);
}

/** A math function's value as a number as it comes out, NaN and the
 *  infinities as they are, where `parseMathNumber` makes them a number a
 *  property holds: what `random()` decides its range by (`random.ts`).
 *  Null where it is no number. */
export function mathNumberRaw(value: string): number | null {
  const term = parseTerm(value, absoluteLength);
  return term && isNumber(term) ? term.px : null;
}

/** A math function's value as a number, where a length in it is read by
 *  `dimension` — the element's units, so `sign(1em - 1px)` is a number —
 *  or null where it is none. */
export function parseMathNumberWith(
  value: string,
  dimension: (token: string) => number | null,
  largest = LARGEST,
): number | null {
  const term = parseTerm(value, dimension);
  if (!term || !isNumber(term)) return null;
  return censor(term.px, largest);
}

/**
 * A math function's value as a factor, a number or a percentage of one —
 * a scale's, a zoom's — a percentage being a hundredth, where a length in
 * it is read by `lengths`, the element's units: `calc(sign(1em - 1px) *
 * 2)`, or one in an absolute unit where none is given. A percentage is no share of anything here, so `min(50%, 80%)` is
 * 0.5. Null where it is neither, or adds a number to a percentage.
 */
export function parseMathFactor(
  value: string,
  lengths?: (token: string) => number | null,
  largest = LARGEST,
): number | null {
  const term = parseTerm(
    value,
    (token) => (/%$/.test(token) ? Number(token.slice(0, -1)) : null),
    true,
    null,
    lengths ?? absoluteLength,
  );
  if (!term || term.kind !== 'linear') return null;
  const px = term.px;
  if (isNumber(term)) return censor(px, largest);
  return isLength(term) ? censor(px / 100, largest) : null;
}

/** A math function's value as an angle, in degrees, where a length in it is
 *  read by `dimension` — so `calc(sign(1rem - 1px) * 10deg)` is an angle —
 *  or null where it is none. */
export function parseMathAngleWith(
  value: string,
  dimension: (token: string) => number | null,
): number | null {
  const term = parseTerm(value, dimension);
  if (!term || term.kind !== 'linear' || term.length || term.other) {
    return null;
  }
  return term.angle === 1 ? censor(term.px) : null;
}

/**
 * A math function standing for a colour's channel (CSS Color 4, 4.1): a
 * number, a percentage or an angle, and one of them throughout —
 * `hsl(140 clamp(30%, 45%, 60%) 42%)`. A percentage here is a value of a
 * type of its own, not a share of something layout knows, so `min(30%,
 * 45%)` comes to 30% where a length's waits for what it is a share of.
 * An angle comes to degrees. Null where it is none of the three.
 */
export function parseMathChannel(
  value: string,
  /** How a length in it is read, where a number is made of one:
   *  `calc(50% + sign(1em - 10px) * 10%)`. */
  lengths?: (token: string) => number | null,
): { value: number; unit: '' | '%' | 'deg' } | null {
  let kind: '%' | 'deg' | null = null;
  const term = parseTerm(
    value,
    (token) => {
      const m = /^(.*?)(%|deg|grad|rad|turn)$/i.exec(token);
      if (!m) return null;
      const unit = m[2].toLowerCase();
      const of = unit === '%' ? '%' : 'deg';
      if (kind !== null && kind !== of) return null;
      kind = of;
      const n = Number(m[1]);
      return unit === 'grad'
        ? n * 0.9
        : unit === 'rad'
          ? (n * 180) / Math.PI
          : unit === 'turn'
            ? n * 360
            : n;
    },
    true,
    null,
    lengths,
  );
  if (!term || term.kind !== 'linear' || term.hasPct || term.other) {
    return null;
  }
  // an inverse trigonometric function's angle, which it gives in degrees
  if (term.angle) {
    return kind === '%' || term.angle !== 1 || term.length
      ? null
      : { value: censor(term.px), unit: 'deg' };
  }
  if (!term.length) return { value: censor(term.px), unit: '' };
  return kind === null || term.length !== 1
    ? null
    : { value: censor(term.px), unit: kind };
}

function parseTerm(
  value: string,
  dimension: (token: string) => number | null,
  /** Whether a percentage is a dimension `dimension` reads, as it is in a
   *  colour's channel, rather than a share of a length. */
  percentages = false,
  angular: number | null = null,
  lengths?: (token: string) => number | null,
): Term | null {
  const tokens = tokenize(value);
  if (!tokens) return null;
  const parser = new Parser(tokens, dimension, percentages, angular, lengths);
  const term = parser.value();
  return term && parser.pos === tokens.length ? term : null;
}

/** Whether a term is of the caller's dimension: a comparison is, since
 *  only a percentage of it is kept as one. */
function isLength(term: Term): boolean {
  return term.kind === 'linear'
    ? term.length === 1 && !term.angle && !term.other
    : true;
}

function toLen(term: Term, largest = LARGEST): Len | null {
  if (term.kind === 'compare') {
    const args: Len[] = [];
    for (const arg of term.args) {
      const len = toLen(arg, largest);
      if (len === null) return null;
      args.push(len);
    }
    return {
      pct: 0,
      of: term.clamp
        ? { max: term.max, args, clamp: true }
        : { max: term.max, args },
    };
  }
  if (!term.hasPct) return censor(term.px, largest);
  return { pct: censor(term.pct, largest), px: censor(term.px, largest) };
}

const NUMBER = /^[+-]?(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?/;

// ASCII case-insensitive, as every keyword is: `calc(NaN)` as written
const CONSTANT = /^(?:-?infinity|nan|pi|e)(?![a-z0-9_(-])/i;

/** A `round()`'s rounding strategy (CSS Values 4, 10.4.1). */
const STRATEGY = /^(?:nearest|up|down|to-zero|none|no-clamp)(?![a-z0-9_(-])/i;

/** Degrees in one of each angle unit. */
const DEGREES: Record<string, number> = {
  deg: 1,
  grad: 0.9,
  rad: 180 / Math.PI,
  turn: 360,
};

const CONSTANTS: Record<string, number> = {
  infinity: Infinity,
  '-infinity': -Infinity,
  nan: NaN,
  pi: Math.PI,
  e: Math.E,
};

/**
 * What a calculation that is no finite number comes to (CSS Values 4,
 * 10.9): NaN is 0, and an infinity the largest length there is — which,
 * as in a browser, is still a length: a radius of it is a pill.
 */
function censor(n: number, largest = LARGEST): number {
  if (Number.isNaN(n)) return 0;
  if (n === Infinity) return largest;
  if (n === -Infinity) return -largest;
  return n;
}

/** The largest length a browser holds, 2^25 pixels less a little: what a
 *  calculation's infinity comes to, and what any length is kept within
 *  (`parseLength`, `resolve`). */
export const LARGEST = 33554428;

function tokenize(text: string): Token[] | null {
  const out: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f') {
      while (i < text.length && /[ \t\n\r\f]/.test(text[i])) i += 1;
      if (out.length && out[out.length - 1].t !== 'space') {
        out.push({ t: 'space' });
      }
      continue;
    }
    if (c === '(') {
      out.push({ t: 'open', fn: '' });
      i += 1;
      continue;
    }
    if (c === ')' || c === ',') {
      if (out.length && out[out.length - 1].t === 'space') out.pop();
      out.push(c === ')' ? { t: 'close' } : { t: 'comma' });
      i += 1;
      continue;
    }
    if (c === '*' || c === '/') {
      out.push({ t: 'op', value: c });
      i += 1;
      continue;
    }
    // a sign belongs to the number after it, as the tokenizer reads it:
    // `1px -2px` is two values, and `1px - 2px` a difference
    const m = NUMBER.exec(text.slice(i));
    if (m) {
      i += m[0].length;
      const unit = /^(?:%|[a-z]+)/.exec(text.slice(i))?.[0] ?? '';
      i += unit.length;
      out.push({ t: 'num', value: Number(m[0]), unit });
      continue;
    }
    const name = /^-?[a-z][a-z0-9-]*\(/.exec(text.slice(i))?.[0];
    if (name) {
      out.push({ t: 'open', fn: name.slice(0, -1) });
      i += name.length;
      continue;
    }
    // the numbers CSS Values 4 names (10.7.1): Tailwind 4 writes a pill's
    // radius as `calc(infinity * 1px)`
    const strategy = STRATEGY.exec(text.slice(i))?.[0];
    if (strategy) {
      out.push({ t: 'word', value: strategy.toLowerCase() });
      i += strategy.length;
      continue;
    }
    const constant = CONSTANT.exec(text.slice(i))?.[0];
    if (constant) {
      out.push({
        t: 'num',
        value: CONSTANTS[constant.toLowerCase()],
        unit: '',
      });
      i += constant.length;
      continue;
    }
    if (c === '+' || c === '-') {
      out.push({ t: 'op', value: c });
      i += 1;
      continue;
    }
    return null;
  }
  return out;
}

class Parser {
  pos = 0;
  constructor(
    private tokens: Token[],
    private dimension: (token: string) => number | null,
    private percentages = false,
    private angular: number | null = null,
    private lengths?: (token: string) => number | null,
  ) {}

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private skipSpace(): void {
    if (this.peek()?.t === 'space') this.pos += 1;
  }

  /** Whether `none` alone is the argument here, which it is taken as. */
  private none(): boolean {
    let at = this.pos;
    if (this.tokens[at]?.t === 'space') at += 1;
    const word = this.tokens[at];
    if (word?.t !== 'word' || word.value.toLowerCase() !== 'none') return false;
    const after = this.tokens[at + 1]?.t;
    if (after !== 'comma' && after !== 'close') return false;
    this.pos = at + 1;
    return true;
  }

  /** A `calc-mix()`'s weight after an item, a percentage from 0 to 100, one
   *  that is worked out held to that (CSS Values 5, 6.3): null where there is
   *  none, and undefined where what is there is no weight. */
  private weight(): number | null | undefined {
    const next = this.peek();
    if (next?.t === 'comma' || next?.t === 'close') return null;
    if (next?.t === 'num') {
      if (next.unit !== '%' || !(next.value >= 0 && next.value <= 100)) {
        return undefined;
      }
      this.pos += 1;
      this.skipSpace();
      return next.value;
    }
    if (next?.t !== 'open' || !next.fn) return undefined;
    // its percentages are of nothing, where the items' may be of a length
    const { dimension, percentages, angular, lengths } = this;
    this.dimension = (token) =>
      token.endsWith('%') ? Number(token.slice(0, -1)) : null;
    this.percentages = true;
    this.angular = null;
    this.lengths = lengths ?? dimension;
    const term = this.fn();
    Object.assign(this, { dimension, percentages, angular, lengths });
    this.skipSpace();
    if (!term || term.kind !== 'linear' || !isLength(term)) return undefined;
    return Math.max(0, Math.min(100, censor(term.px)));
  }

  /** A whole math function, `calc(…)` and the rest. */
  value(): Term | null {
    this.skipSpace();
    const open = this.peek();
    if (open?.t !== 'open' || !open.fn) return null;
    const term = this.fn();
    this.skipSpace();
    return term;
  }

  private fn(): Term | null {
    const open = this.tokens[this.pos] as { t: 'open'; fn: string };
    this.pos += 1;
    const fn = open.fn.replace(/^-webkit-/, '').toLowerCase();
    // a `round()`'s strategy, before its first argument
    let strategy = 'nearest';
    const first = this.tokens[this.pos]?.t === 'space' ? 1 : 0;
    const word = this.tokens[this.pos + first];
    if (fn === 'round' && word?.t === 'word') {
      if (/^(?:none|no-clamp)$/i.test(word.value)) return null;
      strategy = word.value;
      this.pos += first + 1;
      this.skipSpace();
      if (this.peek()?.t !== 'comma') return null;
      this.pos += 1;
    }
    // a `progress()` held to no span says so before its value, a space and
    // no comma after it (CSS Values 5, 10.1)
    if (fn === 'progress' && word?.t === 'word') {
      if (word.value !== 'no-clamp') return null;
      strategy = word.value;
      this.pos += first + 1;
      if (this.peek()?.t !== 'space') return null;
      this.skipSpace();
    }
    const args: Term[] = [];
    // a `clamp()`'s bound of `none`, which bounds nothing (CSS Values 5,
    // 9.2): `clamp(none, A, B)` is `min(A, B)`
    const unbounded = new Set<number>();
    /** A `calc-mix()`'s weights, null where an item has none. */
    const weights: (number | null)[] = [];
    for (;;) {
      if (fn === 'clamp' && this.none()) {
        unbounded.add(args.length);
        args.push(number(NaN));
      } else {
        const sum = this.sum();
        if (!sum) return null;
        args.push(sum);
        if (fn === 'calc-mix') {
          const weight = this.weight();
          if (weight === undefined) return null;
          weights.push(weight);
        }
      }
      const next = this.peek();
      if (next?.t === 'comma') {
        this.pos += 1;
        continue;
      }
      if (next?.t !== 'close') return null;
      this.pos += 1;
      break;
    }
    switch (fn) {
      case '':
      case 'calc':
        return args.length === 1 ? args[0] : null;
      case 'calc-mix':
        return mix(args, mixWeights(weights));
      case 'min':
      case 'max':
        return compare(args, fn === 'max');
      case 'clamp': {
        if (args.length !== 3 || unbounded.has(1)) return null;
        const upper = unbounded.has(2)
          ? args[1]
          : compare([args[1], args[2]], false);
        if (!upper || unbounded.has(0)) return upper;
        const held = compare([args[0], upper], true);
        return held?.kind === 'compare' &&
          upper.kind === 'compare' &&
          !unbounded.has(2)
          ? { ...held, clamp: true }
          : held;
      }
      case 'sin':
      case 'cos':
      case 'tan': {
        const rad = args.length === 1 ? this.radians(args[0]) : null;
        if (rad === null) return null;
        return number(
          fn === 'sin'
            ? Math.sin(rad)
            : fn === 'cos'
              ? Math.cos(rad)
              : tan(rad),
        );
      }
      case 'asin':
      case 'acos':
      case 'atan': {
        if (args.length !== 1 || !isNumber(args[0])) return null;
        const x = args[0].px;
        const rad =
          fn === 'asin'
            ? Math.asin(x)
            : fn === 'acos'
              ? Math.acos(x)
              : Math.atan(x);
        return this.angle((rad * 180) / Math.PI);
      }
      case 'atan2': {
        const [y, x] = args.length === 2 ? (resolved(args) ?? []) : [];
        if (!y) return null;
        return this.angle((Math.atan2(y.px, x.px) * 180) / Math.PI);
      }
      case 'pow':
      case 'sqrt':
      case 'exp':
      case 'log': {
        const arity = fn === 'pow' ? [2] : fn === 'log' ? [1, 2] : [1];
        if (!arity.includes(args.length) || !args.every(isNumber)) return null;
        const [a, b] = (args as Linear[]).map((arg) => arg.px);
        if (fn === 'pow') return number(powOf(a, b));
        if (fn === 'sqrt') return number(Math.sqrt(a));
        if (fn === 'exp') return number(Math.exp(a));
        return number(logOf(a, b));
      }
      case 'hypot': {
        const all = resolved(args);
        if (!all) return null;
        return like(all[0], hypotOf(all.map((arg) => arg.px)));
      }
      case 'abs':
      case 'sign': {
        const [a] = args.length === 1 ? (resolved(args) ?? []) : [];
        if (!a) return null;
        return fn === 'abs' ? like(a, Math.abs(a.px)) : number(Math.sign(a.px));
      }
      case 'round':
      case 'mod':
      case 'rem': {
        // the step a number is rounded to is 1 where none is given, and
        // anything else has to say its own
        const both =
          fn === 'round' && args.length === 1 && isNumber(args[0])
            ? [args[0], number(1)]
            : args;
        const [a, b] = both.length === 2 ? (resolved(both) ?? []) : [];
        if (!a) return null;
        return like(a, stepped(fn, strategy, a.px, b.px));
      }
      case 'progress': {
        // where the first is between the other two (CSS Values 5, 10.1),
        // held to that span but where `no-clamp` says (`progressOf`)
        const [v, from, to] = args.length === 3 ? (resolved(args) ?? []) : [];
        if (!v) return null;
        return number(progressOf(v.px, from.px, to.px, strategy));
      }
      default:
        return null;
    }
  }

  /** What a trigonometric function takes, in radians: a number, which is
   *  one, or an angle — its own, or the caller's dimension where that is
   *  angles (`angular`). */
  private radians(term: Term): number | null {
    if (term.kind !== 'linear' || term.hasPct || term.other) return null;
    if (term.angle) {
      return term.angle === 1 && !term.length
        ? (term.px * Math.PI) / 180
        : null;
    }
    if (!term.length) return term.px;
    if (this.angular === null || term.length !== 1) return null;
    return (term.px / this.angular) * (Math.PI / 180);
  }

  /** An angle of `deg` degrees, as the caller reads one where it does. */
  private angle(deg: number): Term {
    if (this.angular !== null) return linear(1, deg * this.angular, 0, false);
    return linear(0, deg, 0, false, 1);
  }

  private sum(): Term | null {
    this.skipSpace();
    let left = this.product();
    if (!left) return null;
    for (;;) {
      const at = this.pos;
      // `+` and `-` need white space on both sides
      if (this.peek()?.t !== 'space') break;
      this.pos += 1;
      const op = this.peek();
      if (op?.t !== 'op' || (op.value !== '+' && op.value !== '-')) {
        this.pos = at;
        break;
      }
      this.pos += 1;
      if (this.peek()?.t !== 'space') return null;
      this.pos += 1;
      const right = this.product();
      if (!right) return null;
      left = add(left, right, op.value === '+' ? 1 : -1);
      if (!left) return null;
    }
    this.skipSpace();
    return left;
  }

  private product(): Term | null {
    let left = this.unit();
    if (!left) return null;
    for (;;) {
      const at = this.pos;
      this.skipSpace();
      const op = this.peek();
      if (op?.t !== 'op' || (op.value !== '*' && op.value !== '/')) {
        this.pos = at;
        return left;
      }
      this.pos += 1;
      this.skipSpace();
      const right = this.unit();
      if (!right) return null;
      if (op.value === '*') {
        // one side a number, which scales the other
        if (isNumber(left)) left = scale(right, left.px);
        else if (isNumber(right)) left = scale(left, right.px);
        else {
          const product = multiply(left, right, 1);
          if (!product) return null;
          left = product;
        }
      } else if (isNumber(right)) {
        // and a division by nought is an infinity, or NaN of nought (CSS
        // Values 4, 10.9), which the value comes to as one does
        left = scale(left, 1 / right.px);
      } else {
        // a length over a length is a number (CSS Values 4, 10.9.1):
        // `scale(calc(var(--icon, 22px) / 192px))` shrinks a drawing made
        // at 192px to the size of an icon
        const quotient = multiply(left, right, -1);
        if (!quotient) return null;
        left = quotient;
      }
    }
  }

  private unit(): Term | null {
    const token = this.peek();
    if (!token) return null;
    if (token.t === 'open') return this.fn();
    if (token.t !== 'num') return null;
    this.pos += 1;
    if (token.unit === '') return linear(0, token.value, 0, false);
    if (token.unit === '%' && !this.percentages) {
      return linear(1, 0, token.value, true);
    }
    // a value written as it was, `-0` as `-0`, which a template writes as
    // `0`: `sign(-0em)` is -0, and `1 / sign(-0em)` an infinity below nought
    const text = `${Object.is(token.value, -0) ? '-0' : token.value}${token.unit}`;
    const px = this.dimension(text);
    if (px !== null) return linear(1, px, 0, false);
    // an angle the caller does not read, which a trigonometric function
    // takes, and a ratio of two, and nothing else
    const deg = DEGREES[token.unit.toLowerCase()];
    if (deg !== undefined) return linear(0, token.value * deg, 0, false, 1);
    // and a length where the caller's dimension is none, as the element
    // reads it
    if (token.unit === '%' || !this.lengths) return null;
    const other = this.lengths(text);
    return other === null ? null : linear(0, other, 0, false, 0, 1);
  }
}

function linear(
  length: number,
  px: number,
  pct: number,
  hasPct: boolean,
  angle = 0,
  other = 0,
): Linear {
  const out: Linear = { kind: 'linear', length, px, pct, hasPct };
  if (angle) out.angle = angle;
  if (other) out.other = other;
  return out;
}

/** Whether a term is a number: of no dimension, and no share of one, which
 *  a percentage over a length is (`20% / 1px`). */
function isNumber(term: Term): term is Linear {
  return (
    term.kind === 'linear' &&
    !term.length &&
    !term.angle &&
    !term.other &&
    !term.hasPct
  );
}

function number(n: number): Linear {
  return linear(0, n, 0, false);
}

/** A value of `term`'s type: a number, a length or an angle. */
function like(term: Linear, n: number): Linear {
  return linear(term.length, n, 0, false, term.angle, term.other);
}

/** Whether two terms are of one type (CSS Values 4, 10.8.1): the same
 *  powers of each dimension, a comparison being of the caller's. */
function sameType(a: Term, b: Term): boolean {
  if (a.kind === 'compare' || b.kind === 'compare') {
    return isLength(a) && isLength(b);
  }
  return (
    a.length === b.length &&
    (a.angle ?? 0) === (b.angle ?? 0) &&
    (a.other ?? 0) === (b.other ?? 0)
  );
}

/**
 * `a * b`, or `a / b` for a sign of -1, where neither is a number: the
 * powers of their dimensions added (CSS Values 4, 10.8.1), so `2px * 3px /
 * 1px` is a length. A percentage on one side is scaled as its pixels are,
 * since the value is still that share of what it is a percentage of, and
 * layout resolves it: `calc(20% * 0.5em / 1px)` is `160%` in a 16px font.
 * One on both sides, or one divided by, is a different value at every
 * width, and none here; a division by nought is an infinity.
 */
function multiply(a: Term, b: Term, sign: 1 | -1): Linear | null {
  if (a.kind !== 'linear' || b.kind !== 'linear') return null;
  if (b.hasPct) {
    // a product commutes, and a quotient by a percentage is no share
    if (sign === -1 || a.hasPct) return null;
    [a, b] = [b, a];
  }
  const by = (n: number): number => (sign === 1 ? n * b.px : n / b.px);
  return linear(
    a.length + sign * b.length,
    by(a.px),
    a.hasPct ? by(a.pct) : 0,
    a.hasPct,
    (a.angle ?? 0) + sign * (b.angle ?? 0),
    (a.other ?? 0) + sign * (b.other ?? 0),
  );
}

/** Arguments of one type, each worked out to a value with no percentage
 *  in it — what a function that is not linear in them takes — or null. */
function resolved(args: Term[]): Linear[] | null {
  for (const arg of args) {
    if (arg.kind !== 'linear' || arg.hasPct) return null;
    if (!sameType(arg, args[0])) return null;
  }
  return args as Linear[];
}

/** `tan()`, which is infinite at the odd multiples of 90° (CSS Values 4,
 *  10.6.1), where floating point comes a little short. */
function tan(rad: number): number {
  const quarters = rad / (Math.PI / 2);
  const nearest = Math.round(quarters);
  if (Math.abs(quarters - nearest) < 1e-12 && Math.abs(nearest % 2) === 1) {
    return ((nearest - 1) / 2) % 2 === 0 ? Infinity : -Infinity;
  }
  return Math.tan(rad);
}

/** `round()`, `mod()` and `rem()` of `a` by `b` (CSS Values 4, 10.4). */
function stepped(fn: string, strategy: string, a: number, b: number): number {
  if (b === 0) return NaN;
  // a nought of the step's sign, and of the value's (CSS Values 4, 10.3.1)
  if (fn === 'mod') return a - b * Math.floor(a / b) || (b < 0 ? -0 : 0);
  if (fn === 'rem') {
    return a - b * Math.trunc(a / b) || (a < 0 || Object.is(a, -0) ? -0 : 0);
  }
  // the multiples of `b` and of `-b` are one set
  const step = Math.abs(b);
  if (!Number.isFinite(a)) return a;
  if (!Number.isFinite(step)) {
    // what an infinite step rounds a finite value to
    if (strategy === 'up') return a > 0 ? Infinity : a < 0 ? -0 : a;
    if (strategy === 'down') return a < 0 ? -Infinity : a > 0 ? 0 : a;
    return a < 0 || Object.is(a, -0) ? -0 : 0;
  }
  const q = a / step;
  const n =
    strategy === 'up'
      ? Math.ceil(q)
      : strategy === 'down'
        ? Math.floor(q)
        : strategy === 'to-zero'
          ? Math.trunc(q)
          : Math.floor(q + 0.5);
  return n * step;
}

/** CSS pixels per one of each absolute length unit: what a length is in a
 *  calculation that comes to a number (`parseMathNumber`), where a length
 *  is only ever over another, and nothing says what an em is. */
const ABSOLUTE_PX: Record<string, number> = {
  px: 1,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  q: 96 / 101.6,
  pt: 96 / 72,
  pc: 16,
};

function absoluteLength(token: string): number | null {
  const m = /^([+-]?(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?)([a-z]+)$/i.exec(token);
  const per = m ? ABSOLUTE_PX[m[2].toLowerCase()] : undefined;
  return per === undefined ? null : Number(m![1]) * per;
}

/** `a + b`, or `a - b` for a sign of -1, distributed into a comparison. */
function add(a: Term, b: Term, sign: 1 | -1): Term | null {
  if (!sameType(a, b)) return null;
  if (a.kind === 'compare') {
    const args: Term[] = [];
    for (const arg of a.args) {
      const sum = add(arg, b, sign);
      if (!sum) return null;
      args.push(sum);
    }
    return { kind: 'compare', max: a.max, args };
  }
  if (b.kind === 'compare') {
    // `a - min(x, y)` is `max(a - x, a - y)`
    const args: Term[] = [];
    for (const arg of b.args) {
      const sum = add(a, arg, sign);
      if (!sum) return null;
      args.push(sum);
    }
    return { kind: 'compare', max: sign === 1 ? b.max : !b.max, args };
  }
  return linear(
    a.length,
    a.px + sign * b.px,
    a.pct + sign * b.pct,
    a.hasPct || b.hasPct,
    a.angle,
    a.other,
  );
}

/** `term * k`, distributed into a comparison, which a negative `k` turns
 *  over. */
function scale(term: Term, k: number): Term {
  if (term.kind === 'compare') {
    return {
      kind: 'compare',
      max: k < 0 ? !term.max : term.max,
      args: term.args.map((arg) => scale(arg, k)),
    };
  }
  // a part it has none of stays nought, so that an infinity scaling a length
  // is not also a NaN of the percentage, or of the length beside one
  return linear(
    term.length,
    term.px === 0 && term.hasPct ? 0 : term.px * k,
    term.pct === 0 ? 0 : term.pct * k,
    term.hasPct,
    term.angle,
    term.other,
  );
}

/** A `calc-mix()` of terms of one type, each by its weight: nothing, of the
 *  first one's type, where none has any (CSS Values 5, 6.2). */
function mix(args: Term[], weights: number[]): Term | null {
  if (args.some((a) => !sameType(a, args[0]))) return null;
  let out: Term | null = null;
  for (let i = 0; i < args.length; i += 1) {
    if (weights[i] === 0) continue;
    const share = scale(args[i], weights[i]);
    out = out ? add(out, share, 1) : share;
    if (!out) return null;
  }
  if (out) return out;
  let first = args[0];
  while (first.kind === 'compare') first = first.args[0];
  return linear(
    first.length,
    0,
    0,
    first.hasPct && first.px === 0,
    first.angle,
    first.other,
  );
}

/** `min()` or `max()` of terms of one type: a number where no percentage
 *  is among them, and a comparison for layout where one is. */
function compare(args: Term[], max: boolean): Term | null {
  if (args.some((a) => !sameType(a, args[0]))) return null;
  // NaN among them is what the comparison comes to, a percentage beside it
  // or not (CSS Values 4, 10.9): `max(50%, NaN * 1px)` is 0 as it is used,
  // where the NaN was taken for nothing and the percentage won
  const nan = args.find(
    (a) => a.kind === 'linear' && !a.hasPct && Number.isNaN(a.px),
  );
  if (nan) return nan;
  if (args.every((a) => a.kind === 'linear' && !a.hasPct)) {
    const values = args.map((a) => (a as Linear).px);
    return like(
      args[0] as Linear,
      max ? Math.max(...values) : Math.min(...values),
    );
  }
  return { kind: 'compare', max, args };
}
