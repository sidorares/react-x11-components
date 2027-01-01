// A math function as a specified value has it (CSS Values 4, 10): parsed
// into a calculation tree, type-checked (10.7), simplified as far as values
// that need no layout go (10.10), and serialized (10.12). Every math function
// is read — `calc()`, the comparisons, the stepped value functions, the
// trigonometric, exponential and sign-related ones — with the constants `e`,
// `pi`, `infinity`, `-infinity` and `NaN`. What is wrong with one, its syntax
// or its types against the property's, makes the declaration invalid, which
// `el.style` keeps nothing of; what this cannot judge — a function it does
// not know, `anchor()` or `size` — leaves the value as it was written.

/** The base types of a calculation (10.7.1). */
type Base =
  'length' | 'angle' | 'time' | 'frequency' | 'resolution' | 'flex' | 'percent';

/** A calculation's type: each base type's power. */
type MathType = Partial<Record<Base, number>>;

/** A calculation's node. */
type Node =
  | { t: 'num'; value: number; unit: string }
  | { t: 'sum'; of: Node[] }
  | { t: 'product'; of: Node[] }
  | { t: 'negate'; of: Node }
  | { t: 'invert'; of: Node }
  | {
      t: 'fn';
      name: string;
      args: Node[];
      strategy?: string;
      /** A `calc-mix()`'s weights, each item's or null where it has none. */
      weights?: (Node | null)[];
    }
  | { t: 'opaque'; text: string }
  /** A tree-counting function (CSS Values 5, 9), a number only the
   *  element it is applied to says. */
  | { t: 'tree'; name: 'sibling-index' | 'sibling-count' };

const LENGTH_UNITS = new Set(
  (
    'px cm mm q in pt pc em rem ex rex cap rcap ch rch ic ric lh rlh vw vh vi vb vmin vmax ' +
    'svw svh svi svb svmin svmax lvw lvh lvi lvb lvmin lvmax dvw dvh dvi dvb dvmin dvmax ' +
    'cqw cqh cqi cqb cqmin cqmax'
  ).split(' '),
);
const UNIT_BASE: Record<string, Base> = {
  deg: 'angle',
  grad: 'angle',
  rad: 'angle',
  turn: 'angle',
  s: 'time',
  ms: 'time',
  hz: 'frequency',
  khz: 'frequency',
  dpi: 'resolution',
  dpcm: 'resolution',
  dppx: 'resolution',
  x: 'resolution',
  fr: 'flex',
  '%': 'percent',
};

/** Each unit that converts to its base's canonical unit, and by what. */
const CANONICAL: Record<string, [string, number]> = {
  px: ['px', 1],
  in: ['px', 96],
  cm: ['px', 96 / 2.54],
  mm: ['px', 96 / 25.4],
  q: ['px', 96 / 101.6],
  pt: ['px', 96 / 72],
  pc: ['px', 16],
  deg: ['deg', 1],
  grad: ['deg', 0.9],
  rad: ['deg', 180 / Math.PI],
  turn: ['deg', 360],
  s: ['s', 1],
  ms: ['s', 0.001],
  hz: ['hz', 1],
  khz: ['hz', 1000],
  dppx: ['dppx', 1],
  x: ['dppx', 1],
  dpi: ['dppx', 1 / 96],
  dpcm: ['dppx', 2.54 / 96],
  fr: ['fr', 1],
};

const MATH_NAMES =
  /^(?:-webkit-)?(calc(?:-mix)?|min|max|clamp|round|mod|rem|sin|cos|tan|asin|acos|atan2|atan|pow|sqrt|hypot|log|exp|abs|sign|progress)\($/i;

/** Whether a value starts with a math function. */
export const STARTS_WITH_MATH =
  /^\s*(?:-webkit-)?(?:calc(?:-mix)?|min|max|clamp|round|mod|rem|sin|cos|tan|asin|acos|atan2|atan|pow|sqrt|hypot|log|exp|abs|sign|progress|sibling-index|sibling-count)\(/i;

/** A tree-counting function's name and its bracket. */
const TREE_NAMES = /^sibling-(index|count)\($/i;

/** Why a parse gave up: a syntax error, or something it cannot judge. */
class Unknown extends Error {}

class Parser {
  at = 0;
  /** How many `progress()`s the text read is in, where a word no
   *  calculation reads is an error and not a keyword of something else. */
  inProgress = 0;
  /** Whether a word no calculation reads is an error wherever it is: a
   *  property's value of one math function, which holds no keyword of
   *  another's (`mathAs`; WPT's calc-invalid-parsing, `calc(7px * up)`). */
  wordsAreErrors = false;
  constructor(readonly text: string) {}

  space(): void {
    while (this.at < this.text.length && /\s/.test(this.text[this.at]))
      this.at += 1;
  }

  done(): boolean {
    this.space();
    return this.at === this.text.length;
  }

  /** A math function at the start, or null for bad syntax. */
  math(): Node | null {
    this.space();
    const fn = /^-?[a-z][\w-]*\(/i.exec(this.text.slice(this.at));
    if (!fn || !(MATH_NAMES.test(fn[0]) || TREE_NAMES.test(fn[0]))) {
      return null;
    }
    return this.value();
  }

  sum(): Node | null {
    const first = this.product();
    if (!first) return null;
    const of = [first];
    for (;;) {
      const back = this.at;
      if (!/\s/.test(this.text[this.at] ?? '')) break;
      this.space();
      const op = this.text[this.at];
      if (op !== '+' && op !== '-') {
        this.at = back;
        break;
      }
      // an operator of a sum has white space on either side
      if (!/\s/.test(this.text[this.at + 1] ?? '')) return null;
      this.at += 1;
      const next = this.product();
      if (!next) return null;
      of.push(op === '-' ? { t: 'negate', of: next } : next);
    }
    return of.length === 1 ? of[0] : { t: 'sum', of };
  }

  product(): Node | null {
    const first = this.value();
    if (!first) return null;
    const of = [first];
    for (;;) {
      const back = this.at;
      this.space();
      const op = this.text[this.at];
      if (op !== '*' && op !== '/') {
        this.at = back;
        break;
      }
      this.at += 1;
      const next = this.value();
      if (!next) return null;
      of.push(op === '/' ? { t: 'invert', of: next } : next);
    }
    return of.length === 1 ? of[0] : { t: 'product', of };
  }

  value(): Node | null {
    this.space();
    const rest = this.text.slice(this.at);
    const num = /^[+-]?(?:\d*\.\d+|\d+\.?)(?:e[+-]?\d+)?(%|[a-z]+)?/i.exec(
      rest,
    );
    if (num) {
      this.at += num[0].length;
      const unit = (num[1] ?? '').toLowerCase();
      const value = Number(num[0].slice(0, num[0].length - unit.length));
      if (unit && unit !== '%' && !LENGTH_UNITS.has(unit) && !UNIT_BASE[unit]) {
        return null;
      }
      return { t: 'num', value, unit };
    }
    if (rest[0] === '(') {
      this.at += 1;
      const inner = this.sum();
      this.space();
      if (!inner || this.text[this.at] !== ')') return null;
      this.at += 1;
      return inner;
    }
    const fn = /^-?[a-z][\w-]*\(/i.exec(rest);
    // `sibling-index()` and `sibling-count()` take no argument
    const tree = fn && TREE_NAMES.exec(fn[0]);
    if (tree) {
      this.at += fn[0].length;
      this.space();
      if (this.text[this.at] !== ')') return null;
      this.at += 1;
      return {
        t: 'tree',
        name:
          tree[1].toLowerCase() === 'index' ? 'sibling-index' : 'sibling-count',
      };
    }
    if (fn) {
      const math = MATH_NAMES.exec(fn[0]);
      if (!math) {
        // a function no calculation sees into
        throw new Unknown(fn[0]);
      }
      this.at += fn[0].length;
      const name = math[1].toLowerCase();
      let strategy: string | undefined;
      const args: Node[] = [];
      const weights: (Node | null)[] = [];
      this.space();
      if (name === 'round') {
        const word = /^(nearest|up|down|to-zero)(?![\w-])/i.exec(
          this.text.slice(this.at),
        );
        if (word) {
          strategy = word[1].toLowerCase();
          this.at += word[0].length;
          this.space();
          if (this.text[this.at] !== ',') return null;
          this.at += 1;
        }
      }
      // a `progress()` may hold to no span, and says so before its value,
      // with no comma after it (CSS Values 5, 10.1)
      if (name === 'progress') {
        const word = /^no-clamp(?![\w-])/i.exec(this.text.slice(this.at));
        if (word) {
          strategy = 'no-clamp';
          this.at += word[0].length;
          if (!/^\s/.test(this.text.slice(this.at))) return null;
          this.space();
        }
      }
      // a `clamp()`'s bound may be `none`, which bounds nothing (CSS
      // Values 5, 9.2)
      const unbounded = new Set<number>();
      if (name === 'progress') this.inProgress += 1;
      for (;;) {
        this.space();
        const none =
          name === 'clamp' &&
          /^none(?=\s*[,)])/i.exec(this.text.slice(this.at));
        if (none) {
          this.at += none[0].length;
          unbounded.add(args.length);
          args.push({ t: 'num', value: NaN, unit: '' });
        } else {
          const arg = this.sum();
          if (!arg) return null;
          args.push(arg);
        }
        this.space();
        // a `calc-mix()`'s item may have its weight after it, a percentage
        // from 0 to 100 (CSS Values 5, 6.3)
        if (name === 'calc-mix') {
          let weight: Node | null = null;
          if (!/^[,)]/.test(this.text.slice(this.at))) {
            weight = this.value();
            if (!weight) return null;
            if (
              weight.t === 'num' &&
              (weight.unit !== '%' ||
                !(weight.value >= 0 && weight.value <= 100))
            ) {
              return null;
            }
            this.space();
          }
          weights.push(weight);
        }
        const c = this.text[this.at];
        this.at += 1;
        if (c === ')') break;
        if (c !== ',') return null;
      }
      if (name === 'progress') this.inProgress -= 1;
      if (unbounded.size) {
        // the other two of a comparison, or the value alone: `clamp(none,
        // 2px, 3em)` is `min(2px, 3em)`
        if (args.length !== 3 || unbounded.has(1)) return null;
        if (unbounded.size === 2)
          return { t: 'fn', name: 'calc', args: [args[1]] };
        return unbounded.has(0)
          ? { t: 'fn', name: 'min', args: [args[1], args[2]] }
          : { t: 'fn', name: 'max', args: [args[0], args[1]] };
      }
      if (name === 'calc-mix') return { t: 'fn', name, args, weights };
      return strategy
        ? { t: 'fn', name, args, strategy }
        : { t: 'fn', name, args };
    }
    const word = /^-?[a-z][\w-]*/i.exec(rest);
    if (!word) return null;
    this.at += word[0].length;
    switch (word[0].toLowerCase()) {
      case 'pi':
        return { t: 'num', value: Math.PI, unit: '' };
      case 'e':
        return { t: 'num', value: Math.E, unit: '' };
      case 'infinity':
        return { t: 'num', value: Infinity, unit: '' };
      case '-infinity':
        return { t: 'num', value: -Infinity, unit: '' };
      case 'nan':
        return { t: 'num', value: NaN, unit: '' };
      // no calculation's value, but a `clamp()`'s bound (`value`)
      case 'none':
      case '-none':
        return null;
      default:
        // a keyword of a function (`size`, an `anchor()`'s side), or
        // nothing: in a `progress()`, which takes none, nothing
        if (this.inProgress || this.wordsAreErrors) return null;
        throw new Unknown(word[0]);
    }
  }
}

/**
 * A calculation's text with each `clamp()` a bound of `none` leaves
 * unbounded on a side written as what it is (CSS Values 5, 9.2): `clamp(none,
 * A, B)` as `min(A, B)`, `clamp(A, B, none)` as `max(A, B)` and `clamp(none,
 * A, none)` as `calc(A)`. What reads a calculation's text for its words — a
 * colour's channels — reads it so, and finds no `none` that is a bound.
 */
export function unboundedClamps(text: string): string {
  if (!/clamp\(/i.test(text) || !/none/i.test(text)) return text;
  let out = '';
  let i = 0;
  for (;;) {
    const m = /(?<![\w-])clamp\(/gi;
    m.lastIndex = i;
    const found = m.exec(text);
    if (!found) break;
    const open = found.index + found[0].length;
    // the arguments at the clamp's own commas
    const args: string[] = [];
    let depth = 0;
    let from = open;
    let end = -1;
    for (let k = open; k < text.length; k += 1) {
      const c = text[k];
      if (c === '(') depth += 1;
      else if (c === ')') {
        if (depth === 0) {
          args.push(text.slice(from, k));
          end = k;
          break;
        }
        depth -= 1;
      } else if (c === ',' && depth === 0) {
        args.push(text.slice(from, k));
        from = k + 1;
      }
    }
    if (end < 0) break;
    const parts = args.map((a) => unboundedClamps(a).trim());
    const none = parts.map((a) => /^none$/i.test(a));
    let written: string;
    if (parts.length !== 3 || none[1] || (!none[0] && !none[2])) {
      written = `${found[0]}${parts.join(', ')})`;
    } else if (none[0] && none[2]) written = `calc(${parts[1]})`;
    else if (none[0]) written = `min(${parts[1]}, ${parts[2]})`;
    else written = `max(${parts[0]}, ${parts[1]})`;
    out += text.slice(i, found.index) + written;
    i = end + 1;
  }
  return out + text.slice(i);
}

/** How many arguments each function takes, least and most. */
const ARITY: Record<string, [number, number]> = {
  calc: [1, 1],
  'calc-mix': [1, Infinity],
  min: [1, Infinity],
  max: [1, Infinity],
  clamp: [3, 3],
  round: [1, 2],
  mod: [2, 2],
  rem: [2, 2],
  sin: [1, 1],
  cos: [1, 1],
  tan: [1, 1],
  asin: [1, 1],
  acos: [1, 1],
  atan: [1, 1],
  atan2: [2, 2],
  pow: [2, 2],
  sqrt: [1, 1],
  hypot: [1, Infinity],
  log: [1, 2],
  exp: [1, 1],
  abs: [1, 1],
  sign: [1, 1],
  progress: [3, 3],
};

const NUMBER: MathType = {};

function same(a: MathType, b: MathType): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<Base>;
  for (const k of keys) if ((a[k] ?? 0) !== (b[k] ?? 0)) return false;
  return true;
}

function clean(t: MathType): MathType {
  const out: MathType = {};
  for (const [k, v] of Object.entries(t) as [Base, number][]) if (v) out[k] = v;
  return out;
}

/** Whether a type is a number, where a percentage stands for the base the
 *  property's percentages are of: `100% / 100px` in a length is one (CSS
 *  Values 4, 10.7.2, the percent hint), which a `round()`, a `pow()` or a
 *  `sqrt()` takes (WPT's calc-percentage-in-number-functions). */
function numberType(t: MathType, pct: Base | null): boolean {
  if (same(t, NUMBER)) return true;
  if (!pct || !t.percent) return false;
  const out = { ...t, [pct]: (t[pct] ?? 0) + t.percent };
  delete out.percent;
  return same(clean(out), NUMBER);
}

/** Two types added (10.7.2): alike, or a percentage that stands for the
 *  other's base where the property's percentages are of it. */
function addTypes(a: MathType, b: MathType, pct: Base | null): MathType | null {
  if (same(a, b)) return a;
  if (pct) {
    const swap = (t: MathType): MathType => {
      if (!t.percent) return t;
      const out = { ...t, [pct]: (t[pct] ?? 0) + t.percent };
      delete out.percent;
      return clean(out);
    };
    if (same(swap(a), swap(b))) return swap(a);
  }
  return null;
}

/** A node's type, or null where its types do not go together. */
function typeOf(
  node: Node,
  pct: Base | null,
  noPercent = false,
): MathType | null {
  switch (node.t) {
    case 'num': {
      if (!node.unit) return NUMBER;
      // a percentage where the property has nothing it is of is no value,
      // even under a `sign()` (CSS Values 4, 10.7.4)
      if (node.unit === '%' && noPercent) return null;
      if (LENGTH_UNITS.has(node.unit)) return { length: 1 };
      return { [UNIT_BASE[node.unit]]: 1 };
    }
    case 'opaque':
      throw new Unknown(node.text);
    case 'tree':
      return NUMBER;
    case 'negate':
      return typeOf(node.of, pct, noPercent);
    case 'invert': {
      const t = typeOf(node.of, pct, noPercent);
      if (!t) return null;
      const out: MathType = {};
      for (const [k, v] of Object.entries(t) as [Base, number][]) out[k] = -v;
      return out;
    }
    case 'sum': {
      let t: MathType | null = typeOf(node.of[0], pct, noPercent);
      for (const child of node.of.slice(1)) {
        const c = typeOf(child, pct, noPercent);
        if (!t || !c) return null;
        t = addTypes(t, c, pct);
      }
      return t;
    }
    case 'product': {
      const out: MathType = {};
      for (const child of node.of) {
        const c = typeOf(child, pct, noPercent);
        if (!c) return null;
        for (const [k, v] of Object.entries(c) as [Base, number][]) {
          out[k] = (out[k] ?? 0) + v;
        }
      }
      return clean(out);
    }
    case 'fn': {
      const [least, most] = ARITY[node.name];
      if (node.args.length < least || node.args.length > most) return null;
      const types = node.args.map((a) => typeOf(a, pct, noPercent));
      if (types.some((t) => !t)) return null;
      const all = types as MathType[];
      const alike = (): MathType | null => {
        let t: MathType | null = all[0];
        for (const c of all.slice(1)) t = t && addTypes(t, c, pct);
        return t;
      };
      switch (node.name) {
        case 'calc-mix':
          // its weights are percentages of nothing, whatever its items are
          for (const weight of node.weights ?? []) {
            if (!weight) continue;
            const t = typeOf(weight, null);
            if (!t || !same(t, { percent: 1 })) return null;
          }
          return alike();
        case 'calc':
        case 'min':
        case 'max':
        case 'clamp':
        case 'hypot':
        case 'mod':
        case 'rem':
          return alike();
        case 'round':
          // a step left out is 1, which only a number is a step of
          if (all.length === 1) return numberType(all[0], pct) ? NUMBER : null;
          return alike();
        case 'abs':
          return all[0];
        case 'sign':
          return NUMBER;
        case 'sin':
        case 'cos':
        case 'tan':
          return same(all[0], NUMBER) || same(all[0], { angle: 1 })
            ? NUMBER
            : null;
        case 'asin':
        case 'acos':
        case 'atan':
          return same(all[0], NUMBER) ? { angle: 1 } : null;
        case 'atan2':
          return alike() ? { angle: 1 } : null;
        case 'pow':
        case 'log':
          return all.every((t) => numberType(t, pct)) ? NUMBER : null;
        case 'sqrt':
        case 'exp':
          return numberType(all[0], pct) ? NUMBER : null;
        case 'progress': {
          // a number of where the first is between the other two, which
          // are of one type, and of one dimension at most: a length times
          // a length is none (CSS Values 5, 10.1)
          const t = alike();
          if (!t) return null;
          const powers = Object.values(t);
          return powers.length <= 1 && powers.every((p) => p === 1)
            ? NUMBER
            : null;
        }
      }
      return null;
    }
  }
}

/** A numeric value in its base's canonical unit, where it has one. */
function canonical(node: Node): Node {
  if (node.t !== 'num' || !node.unit) return node;
  const c = CANONICAL[node.unit];
  return c ? { t: 'num', value: node.value * c[1], unit: c[0] } : node;
}

const DEG = Math.PI / 180;

/**
 * `progress()` of a value from a start to an end (CSS Values 5, 10.1): how
 * far between them it is, held to 0 and 1 but where `no-clamp` says, and 0
 * of a span of nothing, which with `no-clamp` is an infinity the way the
 * value lies from it.
 */
export function progressOf(
  value: number,
  from: number,
  to: number,
  strategy?: string,
): number {
  const span = to - from;
  const free = strategy === 'no-clamp';
  if (span === 0) {
    if (!free || value === from) return Number.isNaN(value) ? NaN : 0;
    return value > from ? Infinity : -Infinity;
  }
  const at = (value - from) / span;
  if (free || Number.isNaN(at)) return at;
  return Math.max(0, Math.min(1, at));
}

/** `pow()`, `hypot()` and `log()` (CSS Values 4, 10.6) where JavaScript's
 *  differ: NaN to the power of nought is NaN, and so are the length of an
 *  infinity beside NaN and a logarithm to the base 1. */
export function powOf(a: number, b: number): number {
  return Number.isNaN(a) ? NaN : a ** b;
}
export function hypotOf(v: readonly number[]): number {
  return v.some(Number.isNaN) ? NaN : Math.hypot(...v);
}
export function logOf(a: number, base?: number): number {
  if (base === undefined) return Math.log(a);
  // the logarithm of 1 is nought and not less, whatever the base
  return base === 1 ? NaN : Math.log(a) / Math.log(base) + 0;
}

/** A function of numbers of one unit worked out, or null where it cannot be. */
function evaluate(
  name: string,
  v: number[],
  unit: string,
  strategy?: string,
): { value: number; unit: string } | null {
  switch (name) {
    case 'min':
      return { value: Math.min(...v), unit };
    case 'max':
      return { value: Math.max(...v), unit };
    case 'clamp':
      return { value: Math.max(v[0], Math.min(v[1], v[2])), unit };
    case 'hypot':
      return { value: hypotOf(v), unit };
    case 'abs':
      return { value: Math.abs(v[0]), unit };
    case 'sign':
      return { value: Number.isNaN(v[0]) ? NaN : Math.sign(v[0]), unit: '' };
    case 'mod': {
      const [a, b] = v;
      if (b === 0 || !Number.isFinite(a)) return { value: NaN, unit };
      if (!Number.isFinite(b))
        return {
          value: Math.sign(a) === Math.sign(b) || a === 0 ? a : NaN,
          unit,
        };
      // a nought has the step's sign, or the value's (CSS Values 4, 10.3.1)
      return { value: a - b * Math.floor(a / b) || (b < 0 ? -0 : 0), unit };
    }
    case 'rem': {
      const [a, b] = v;
      if (b === 0 || !Number.isFinite(a)) return { value: NaN, unit };
      if (!Number.isFinite(b)) return { value: a, unit };
      return {
        value:
          a - b * Math.trunc(a / b) || (a < 0 || Object.is(a, -0) ? -0 : 0),
        unit,
      };
    }
    case 'round': {
      const a = v[0];
      const b = v.length > 1 ? v[1] : 1;
      if (b === 0 || (!Number.isFinite(a) && !Number.isFinite(b)))
        return { value: NaN, unit };
      if (!Number.isFinite(a)) return { value: a, unit };
      if (!Number.isFinite(b)) {
        const zero = a < 0 || Object.is(a, -0) ? -0 : 0;
        if (strategy === 'up') return { value: a > 0 ? Infinity : zero, unit };
        if (strategy === 'down')
          return { value: a < 0 ? -Infinity : zero, unit };
        return { value: zero, unit };
      }
      const step = Math.abs(b);
      const lower = Math.floor(a / step) * step;
      const upper = lower + step;
      let value: number;
      switch (strategy ?? 'nearest') {
        case 'up':
          value = a === lower ? lower : upper;
          break;
        case 'down':
          value = lower;
          break;
        case 'to-zero':
          value = a < 0 ? (a === lower ? lower : upper) : lower;
          break;
        default:
          value = a - lower < upper - a ? lower : upper;
      }
      return { value, unit };
    }
    case 'sin':
    case 'cos':
    case 'tan': {
      const x = unit === 'deg' ? v[0] * DEG : v[0];
      const f =
        name === 'sin' ? Math.sin : name === 'cos' ? Math.cos : Math.tan;
      return { value: f(x), unit: '' };
    }
    case 'asin':
      return { value: Math.asin(v[0]) / DEG, unit: 'deg' };
    case 'acos':
      return { value: Math.acos(v[0]) / DEG, unit: 'deg' };
    case 'atan':
      return { value: Math.atan(v[0]) / DEG, unit: 'deg' };
    case 'atan2':
      return { value: Math.atan2(v[0], v[1]) / DEG, unit: 'deg' };
    case 'pow':
      return { value: powOf(v[0], v[1]), unit: '' };
    case 'sqrt':
      return { value: Math.sqrt(v[0]), unit: '' };
    case 'exp':
      return { value: Math.exp(v[0]), unit: '' };
    case 'log':
      return { value: logOf(v[0], v[1]), unit: '' };
    case 'progress':
      return { value: progressOf(v[0], v[1], v[2], strategy), unit: '' };
  }
  return null;
}

/**
 * The weights of a mix made whole (CSS Values 5, 6.1, "normalize mix
 * percentages"), as fractions: one left out is an even share of what the
 * others leave of 100%, and those past 100% in all are brought down to it.
 * Less than 100% in all stays less.
 */
export function mixWeights(written: readonly (number | null)[]): number[] {
  let sum = 0;
  let missing = 0;
  for (const w of written) {
    if (w === null) missing += 1;
    else sum += w;
  }
  const rest = Math.max(0, 100 - sum) / (missing || 1);
  const whole = Math.max(100, sum);
  return written.map((w) => (w ?? rest) / whole);
}

/** What a value of a node's type that is nothing is in, by its first
 *  dimension: `1% * sibling-index()` is in `%`. */
function unitIn(node: Node): string {
  switch (node.t) {
    case 'num':
      return LENGTH_UNITS.has(node.unit) ? 'px' : node.unit;
    case 'negate':
    case 'invert':
      return unitIn(node.of);
    case 'sum':
    case 'product':
      return node.of.map(unitIn).find(Boolean) ?? '';
    case 'fn':
      return node.name === 'sign' || node.name === 'progress'
        ? ''
        : (node.args.map(unitIn).find(Boolean) ?? '');
    default:
      return '';
  }
}

/**
 * A `calc-mix()` of simplified items: its weights made whole where each is
 * written out, and its items of no weight left out, which is its value where
 * the rest are of one unit. A weight that is a calculation is the element's
 * to say, and leaves the mix as it was written.
 */
function simplifyMix(items: Node[], written: readonly (Node | null)[]): Node {
  if (written.some((w) => w && w.t !== 'num')) {
    return {
      t: 'fn',
      name: 'calc-mix',
      args: items,
      weights: written.map((w) =>
        w && w.t === 'fn' && w.name === 'calc'
          ? { ...w, args: w.args.map(simplify) }
          : w,
      ),
    };
  }
  const weights = mixWeights(
    written.map((w) => (w ? (w as NumNode).value : null)),
  );
  const kept = items
    .map((item, i) => ({ item, weight: weights[i] }))
    .filter(({ weight }) => weight > 0);
  if (!kept.length) {
    return canonical({ t: 'num', value: 0, unit: unitIn(items[0]) });
  }
  const unit = kept[0].item.t === 'num' ? kept[0].item.unit : null;
  if (kept.every(({ item }) => item.t === 'num' && item.unit === unit)) {
    return {
      t: 'num',
      value: kept.reduce(
        (sum, { item, weight }) => sum + (item as NumNode).value * weight,
        0,
      ),
      unit: unit!,
    };
  }
  return {
    t: 'fn',
    name: 'calc-mix',
    args: kept.map(({ item }) => item),
    weights: kept.map(({ weight }) => ({
      t: 'num',
      value: weight * 100,
      unit: '%',
    })),
  };
}

/** CSS Values 4, 10.10, as far as values that need no layout go. */
/** Whether a percentage is a fraction of nothing, as `opacity`'s is, so
 *  that percentages compare as numbers do (`mathAs`): of a length, one is
 *  of a base that may be negative, which turns a comparison round. */
let percentsCompare = false;

function simplify(node: Node): Node {
  switch (node.t) {
    case 'num':
      return canonical(node);
    case 'opaque':
    case 'tree':
      return node;
    case 'negate': {
      const of = simplify(node.of);
      if (of.t === 'num') return { ...of, value: -of.value };
      if (of.t === 'negate') return of.of;
      if (of.t === 'sum')
        return simplify({
          t: 'sum',
          of: of.of.map((c) => ({ t: 'negate', of: c })),
        });
      return { t: 'negate', of };
    }
    case 'invert': {
      const of = simplify(node.of);
      if (of.t === 'num' && of.unit === '')
        return { t: 'num', value: 1 / of.value, unit: '' };
      if (of.t === 'invert') return of.of;
      return { t: 'invert', of };
    }
    case 'fn': {
      const args = node.args.map(simplify);
      if (node.name === 'calc') return args[0];
      if (node.weights) return simplifyMix(args, node.weights);
      if (args.length === 1 && (node.name === 'min' || node.name === 'max'))
        return args[0];
      if (args.every((a) => a.t === 'num')) {
        const nums = args as NumNode[];
        const unit = nums[0].unit;
        // a trigonometric function of a turn, which is the same in any unit
        const angles = ['sin', 'cos', 'tan'].includes(node.name);
        // and a progress of percentages, the same whatever they are of
        const share =
          (node.name === 'progress' || percentsCompare) && unit === '%';
        if (
          (unit !== '%' || share) &&
          nums.every((a) => a.unit === unit) &&
          (unit === '' || CANONICAL[unit] || angles || share)
        ) {
          const out = evaluate(
            node.name,
            nums.map((a) => a.value),
            unit,
            node.strategy,
          );
          if (out) return { t: 'num', value: out.value, unit: out.unit };
        }
      }
      return { ...node, args };
    }
    case 'sum': {
      const of: Node[] = [];
      for (const child of node.of.map(simplify)) {
        if (child.t === 'sum') of.push(...child.of);
        else of.push(child);
      }
      const out: Node[] = [];
      for (const child of of) {
        const sameUnit =
          child.t === 'num'
            ? out.find(
                (n): n is NumNode => n.t === 'num' && n.unit === child.unit,
              )
            : undefined;
        if (sameUnit && child.t === 'num') sameUnit.value += child.value;
        else out.push(child.t === 'num' ? { ...child } : child);
      }
      return out.length === 1 ? out[0] : { t: 'sum', of: out };
    }
    case 'product': {
      const of: Node[] = [];
      for (const child of node.of.map(simplify)) {
        if (child.t === 'product') of.push(...child.of);
        else of.push(child);
      }
      let factor = 1;
      let numbers = 0;
      const rest: Node[] = [];
      for (const child of of) {
        if (child.t === 'num' && child.unit === '') {
          factor *= child.value;
          numbers += 1;
        } else rest.push(child);
      }
      // a value of a unit over a value of that unit, which is a number
      if (
        rest.length === 2 &&
        rest[0].t === 'num' &&
        rest[1].t === 'invert' &&
        rest[1].of.t === 'num' &&
        rest[1].of.unit === rest[0].unit
      ) {
        return {
          t: 'num',
          value: (factor * rest[0].value) / rest[1].of.value,
          unit: '',
        };
      }
      if (!rest.length) return { t: 'num', value: factor, unit: '' };
      // numbers beside one dimension and what only the element says go
      // into the dimension, as Chrome writes them: `sibling-index() * 2rad
      // * pi` is `360deg * sibling-index()`
      const dimensions = rest.filter((n) => n.t === 'num');
      if (
        numbers &&
        dimensions.length === 1 &&
        rest.some((n) => n.t === 'tree') &&
        rest.every((n) => n.t === 'num' || n.t === 'tree')
      ) {
        const only = dimensions[0] as NumNode;
        return {
          t: 'product',
          of: rest.map((n) =>
            n === only ? canonical({ ...only, value: only.value * factor }) : n,
          ),
        };
      }
      if (rest.length === 1 && numbers) {
        const only = rest[0];
        if (only.t === 'num') return { ...only, value: only.value * factor };
        if (only.t === 'sum' && only.of.every((n) => n.t === 'num')) {
          return {
            t: 'sum',
            of: (only.of as NumNode[]).map((n) => ({
              ...n,
              value: n.value * factor,
            })),
          };
        }
      }
      if (!numbers)
        return rest.length === 1 ? rest[0] : { t: 'product', of: rest };
      return {
        t: 'product',
        of: [{ t: 'num', value: factor, unit: '' }, ...rest],
      };
    }
  }
}

type NumNode = Extract<Node, { t: 'num' }>;

function sorted(of: readonly Node[]): Node[] {
  const rank = (n: Node): number =>
    n.t === 'num' ? (n.unit === '' ? 0 : n.unit === '%' ? 1 : 2) : 3;
  return of
    .map((n, i) => ({ n, i }))
    .sort((a, b) => {
      const ra = rank(a.n);
      const rb = rank(b.n);
      if (ra !== rb) return ra - rb;
      if (
        ra === 2 &&
        a.n.t === 'num' &&
        b.n.t === 'num' &&
        a.n.unit !== b.n.unit
      ) {
        return a.n.unit < b.n.unit ? -1 : 1;
      }
      return a.i - b.i;
    })
    .map(({ n }) => n);
}

/** A number to six significant figures, as C's `%g` writes it. */
function numberText(n: number): string {
  const r = Number(n.toPrecision(6));
  if (r === 0) return '0';
  const size = Math.abs(r);
  if (size < 1e6 && size >= 1e-6) return String(r);
  const [mantissa, exponent] = r.toExponential().split('e');
  return `${mantissa}e${exponent[0]}${exponent.slice(1).padStart(2, '0')}`;
}

/** A numeric value as it serializes in a calculation: an infinity or a NaN
 *  as the product that is the only way to write one (10.12). */
function numText(node: NumNode): string {
  // a zero below nought in a unit the cascade resolves keeps its sign,
  // which `sign(-0em)` and `1 / -0em` read
  if (Object.is(node.value, -0) && node.unit) return `-0${node.unit}`;
  if (Number.isFinite(node.value))
    return `${numberText(node.value)}${node.unit}`;
  const word = Number.isNaN(node.value)
    ? 'NaN'
    : node.value > 0
      ? 'infinity'
      : '-infinity';
  return node.unit ? `${word} * 1${node.unit}` : word;
}

function serialize(node: Node, root = false): string {
  switch (node.t) {
    case 'num': {
      const text = numText(node);
      return !root && !Number.isFinite(node.value) && node.unit
        ? `(${text})`
        : text;
    }
    case 'opaque':
      return node.text;
    case 'tree':
      return `${node.name}()`;
    case 'fn': {
      const args = node.args.map((a, i) => {
        const weight = node.weights?.[i];
        return weight
          ? `${serialize(a, true)} ${serialize(weight)}`
          : serialize(a, true);
      });
      // `no-clamp` before a progress's value, with no comma after it
      if (node.strategy === 'no-clamp') args[0] = `no-clamp ${args[0]}`;
      else if (node.strategy && node.strategy !== 'nearest')
        args.unshift(node.strategy);
      return `${node.name}(${args.join(', ')})`;
    }
    case 'negate':
      return `(-1 * ${serialize(node.of)})`;
    case 'invert':
      return `(1 / ${serialize(node.of)})`;
    case 'sum': {
      const [first, ...rest] = sorted(node.of);
      let s = serialize(first);
      for (const child of rest) {
        if (child.t === 'negate') s += ` - ${serialize(child.of)}`;
        else if (
          child.t === 'num' &&
          child.value < 0 &&
          Number.isFinite(child.value)
        ) {
          s += ` - ${serialize({ ...child, value: -child.value })}`;
        } else s += ` + ${serialize(child)}`;
      }
      return root ? s : `(${s})`;
    }
    case 'product': {
      // a division is kept where it was written, which the cascade reads
      // left to right
      const order = node.of.some((c) => c.t === 'invert')
        ? node.of
        : sorted(node.of);
      const [first, ...rest] = order;
      let s = serialize(first);
      for (const child of rest) {
        s +=
          child.t === 'invert'
            ? ` / ${serialize(child.of)}`
            : ` * ${serialize(child)}`;
      }
      return root ? s : `(${s})`;
    }
  }
}

/** The root of a calculation as it serializes: a numeric value or an
 *  operation in `calc()`, a function as itself. */
function serializeRoot(node: Node): string {
  if (node.t === 'fn' || node.t === 'tree') return serialize(node);
  return `calc(${serialize(node, true)})`;
}

/** What a property's value is, where a math function may be all of it: the
 *  type it takes, the base its percentages are of, and whether a number
 *  stands for a percentage of nothing. */
interface Expected {
  type: MathType;
  pct: Base | null;
  /** A number is taken where `type` is not one, as `scale` takes one. */
  number?: boolean;
  /** A percentage is a type of its own, of no base (`font-width`). */
  percent?: boolean;
  /** A number is taken where `type` is not one, and a percentage is not,
   *  as `tab-size` takes a number of spaces or a length. */
  orNumber?: boolean;
}

const LENGTH_PCT: Expected = { type: { length: 1 }, pct: 'length' };
const LENGTH_ONLY: Expected = { type: { length: 1 }, pct: null };
const NUMBER_ONLY: Expected = { type: NUMBER, pct: null };
const NUMBER_PCT: Expected = { type: NUMBER, pct: null, number: true };
const PERCENT_ONLY: Expected = {
  type: { percent: 1 },
  pct: null,
  percent: true,
};

/** The properties whose value a math function may be all of, by what it
 *  must come to. */
const EXPECTED: Record<string, Expected> = {
  opacity: NUMBER_PCT,
  'fill-opacity': NUMBER_PCT,
  'stroke-opacity': NUMBER_PCT,
  'flood-opacity': NUMBER_PCT,
  'stop-opacity': NUMBER_PCT,
  scale: NUMBER_PCT,
  'z-index': NUMBER_ONLY,
  order: NUMBER_ONLY,
  'flex-grow': NUMBER_ONLY,
  'text-autospace-size': NUMBER_ONLY,
  'flex-shrink': NUMBER_ONLY,
  'math-depth': NUMBER_ONLY,
  'font-weight': NUMBER_ONLY,
  'font-width': PERCENT_ONLY,
  'font-stretch': PERCENT_ONLY,
  // a number, a length, or a percentage of the font's size (CSS Inline 3,
  // 4.2)
  'line-height': { ...LENGTH_PCT, orNumber: true },
  orphans: NUMBER_ONLY,
  widows: NUMBER_ONLY,
  'column-count': NUMBER_ONLY,
  'tab-size': { type: { length: 1 }, pct: null, orNumber: true },
  rotate: { type: { angle: 1 }, pct: null },
  'transition-delay': { type: { time: 1 }, pct: null },
  'transition-duration': { type: { time: 1 }, pct: null },
  'animation-delay': { type: { time: 1 }, pct: null },
  'animation-duration': { type: { time: 1 }, pct: null },
  'image-resolution': { type: { resolution: 1 }, pct: null },
  'border-top-width': LENGTH_ONLY,
  'border-right-width': LENGTH_ONLY,
  'border-bottom-width': LENGTH_ONLY,
  'border-left-width': LENGTH_ONLY,
  'outline-width': LENGTH_ONLY,
  'outline-offset': LENGTH_ONLY,
  'overflow-clip-margin': LENGTH_ONLY,
  'border-spacing': LENGTH_ONLY,
  'column-width': LENGTH_ONLY,
  perspective: LENGTH_ONLY,
  ...Object.fromEntries(
    [
      'width',
      'height',
      'min-width',
      'min-height',
      'max-width',
      'max-height',
      'inline-size',
      'block-size',
      'top',
      'right',
      'bottom',
      'left',
      'margin-top',
      'margin-right',
      'margin-bottom',
      'margin-left',
      'padding-top',
      'padding-right',
      'padding-bottom',
      'padding-left',
      // and their logical twins (CSS Logical Properties 1, 4), where a
      // calculation of another type, `calc(20deg)`, was kept as written
      // (WPT's `css-position/parsing/inset-invalid`)
      'inset-block-start',
      'inset-block-end',
      'inset-inline-start',
      'inset-inline-end',
      'margin-block-start',
      'margin-block-end',
      'margin-inline-start',
      'margin-inline-end',
      'padding-block-start',
      'padding-block-end',
      'padding-inline-start',
      'padding-inline-end',
      'min-inline-size',
      'min-block-size',
      'max-inline-size',
      'max-block-size',
      'flex-basis',
      'font-size',
      'text-indent',
      'letter-spacing',
      'word-spacing',
      'row-gap',
      'column-gap',
    ].map((p) => [p, LENGTH_PCT]),
  ),
};

/**
 * A property's value that is one math function, as `el.style` keeps it:
 * simplified and serialized; null where it is invalid, its syntax or its
 * types; undefined where this cannot say — no math function all of it, a
 * function in it this does not know, or a property whose type it does not
 * know and nothing else wrong with it. A `transform`'s functions are read
 * for the math functions in their arguments (`specifiedTransform`).
 */
export function specifiedMath(
  prop: string,
  value: string,
): string | null | undefined {
  const name = prop.toLowerCase();
  if (name === 'transform') return specifiedTransform(value);
  const expected = EXPECTED[name];
  // a property that takes one value takes nothing after the function, and
  // a value with more is no value of it: `calc(10px) bla`, `calc(2 / 4) *
  // 1px`, whatever the function in it reads
  if (
    expected &&
    !MORE_THAN_ONE.has(name) &&
    STARTS_WITH_MATH.test(value) &&
    moreAfter(value)
  ) {
    return null;
  }
  return mathAs(expected, value);
}

/** The properties of `EXPECTED` whose value may be more than the math
 *  function: an axis or numbers beside a rotation's angle, a scale's other
 *  factors, a list of times, `snap` after a resolution, a box after a clip
 *  margin, the rows' spacing after the columns', `hanging` after an indent. */
const MORE_THAN_ONE = new Set([
  'rotate',
  'scale',
  'transition-delay',
  'transition-duration',
  'animation-delay',
  'animation-duration',
  'image-resolution',
  'overflow-clip-margin',
  'border-spacing',
  'text-indent',
]);

/** Whether anything but a comment follows the first function of a value
 *  that starts with one. */
function moreAfter(value: string): boolean {
  const text = value.replace(/\/\*[\s\S]*?\*\//g, ' ');
  let depth = 0;
  for (let i = text.indexOf('('); i < text.length; i += 1) {
    const c = text[i];
    if (c === '(') depth += 1;
    else if (c === ')' && (depth -= 1) === 0) {
      return text.slice(i + 1).trim() !== '';
    }
  }
  return false;
}

/** What a value that is one math function comes to, a percentage being a
 *  type of its own, as a colour's channel reads one: null where its types
 *  do not go together, undefined where it is no math function or this
 *  cannot say (a keyword in it this does not know). */
export function mathKind(
  value: string,
): 'number' | 'percent' | 'angle' | 'other' | null | undefined {
  if (!STARTS_WITH_MATH.test(value)) return undefined;
  const parser = new Parser(value.trim());
  let node: Node | null;
  let type: MathType | null;
  try {
    node = parser.math();
    if (node && !parser.done()) return undefined;
    if (!node) return null;
    type = typeOf(node, null);
  } catch (e) {
    if (e instanceof Unknown) return undefined;
    throw e;
  }
  if (!type) return null;
  if (same(type, NUMBER)) return 'number';
  if (same(type, { percent: 1 })) return 'percent';
  if (same(type, { angle: 1 })) return 'angle';
  return 'other';
}

/** A value that is one math function, typed against `expected`, or against
 *  nothing where none is given (`specifiedMath`). */
function mathAs(
  expected: Expected | undefined,
  value: string,
): string | null | undefined {
  if (!STARTS_WITH_MATH.test(value)) return undefined;
  const text = value.replace(/\/\*[\s\S]*?\*\//g, ' ').trim();
  const parser = new Parser(text);
  parser.wordsAreErrors = !!expected;
  let node: Node | null;
  try {
    node = parser.math();
    // a value of more than the one function is the property's to read
    if (node && !parser.done()) return undefined;
  } catch (e) {
    if (e instanceof Unknown) return undefined;
    throw e;
  }
  if (!node) return null;
  let type: MathType | null;
  try {
    type = typeOf(
      node,
      expected ? expected.pct : 'length',
      !!expected && !expected.pct && !expected.number && !expected.percent,
    );
  } catch (e) {
    if (e instanceof Unknown) return undefined;
    throw e;
  }
  if (!type) return null;
  if (!expected) return undefined;
  // a percentage, alone or added to its base, is of the property's base
  let pctType = type;
  if (expected.pct && type.percent) {
    pctType = {
      ...type,
      [expected.pct]: (type[expected.pct] ?? 0) + type.percent,
    };
    delete pctType.percent;
    pctType = clean(pctType);
  }
  const fits =
    same(pctType, expected.type) ||
    (expected.number && (same(type, NUMBER) || same(type, { percent: 1 }))) ||
    (expected.orNumber && numberType(type, expected.pct));
  if (!fits) return null;
  // a function no comparison is, unresolved, keeps the `calc()` around it
  percentsCompare = !expected.pct;
  let simplified: Node;
  try {
    simplified = simplify(node);
  } finally {
    percentsCompare = false;
  }
  if (
    simplified.t === 'fn' &&
    node.t === 'fn' &&
    node.name === 'calc' &&
    !['min', 'max', 'clamp'].includes(simplified.name)
  ) {
    return `calc(${serialize(simplified)})`;
  }
  return serializeRoot(simplified);
}

/** A `calc-mix()` as a specified value has it, of whatever type it is that
 *  a property takes one of: null where it is of none. */
export function mixSpecified(value: string): string | null {
  return (
    mathAs(LENGTH_PCT, value) ??
    mathAs(NUMBER_PCT, value) ??
    mathAs(ANGLE, value) ??
    null
  );
}

const ANGLE: Expected = { type: { angle: 1 }, pct: null };

/** What each transform function's arguments are (CSS Transforms 1, 9 and
 *  2, 12), the last repeated for those that take more. */
const TRANSFORM_ARGS: Record<string, Expected[]> = {
  rotate: [ANGLE],
  rotatex: [ANGLE],
  rotatey: [ANGLE],
  rotatez: [ANGLE],
  rotate3d: [NUMBER_ONLY, NUMBER_ONLY, NUMBER_ONLY, ANGLE],
  skew: [ANGLE, ANGLE],
  skewx: [ANGLE],
  skewy: [ANGLE],
  translate: [LENGTH_PCT, LENGTH_PCT],
  translatex: [LENGTH_PCT],
  translatey: [LENGTH_PCT],
  translatez: [LENGTH_ONLY],
  translate3d: [LENGTH_PCT, LENGTH_PCT, LENGTH_ONLY],
  scale: [NUMBER_PCT, NUMBER_PCT],
  scalex: [NUMBER_PCT],
  scaley: [NUMBER_PCT],
  scalez: [NUMBER_PCT],
  scale3d: [NUMBER_PCT, NUMBER_PCT, NUMBER_PCT],
  perspective: [LENGTH_ONLY],
  matrix: [NUMBER_ONLY],
  matrix3d: [NUMBER_ONLY],
};

/** A value's arguments at its top level, split at its commas. */
function topLevelArgs(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '(') depth += 1;
    else if (c === ')') depth -= 1;
    else if (c === ',' && depth === 0) {
      out.push(text.slice(from, i));
      from = i + 1;
    }
  }
  out.push(text.slice(from));
  return out.map((a) => a.trim());
}

/**
 * A `transform` with a math function in an argument of one of its
 * functions: each such argument typed against what its function takes and
 * simplified, the rest as written; null where one is invalid, and
 * undefined where no argument is a math function or a function in it is
 * none this knows.
 */
function specifiedTransform(value: string): string | null | undefined {
  if (
    !/(?:calc(?:-mix)?|min|max|clamp|round|mod|rem|sin|cos|tan|asin|acos|atan2?|pow|sqrt|hypot|log|exp|abs|sign|progress)\(/i.test(
      value,
    )
  ) {
    return undefined;
  }
  const text = value.replace(/\/\*[\s\S]*?\*\//g, ' ').trim();
  const fns: string[] = [];
  let at = 0;
  while (at < text.length) {
    while (/\s/.test(text[at] ?? '')) at += 1;
    if (at >= text.length) break;
    const head = /^([a-z][\w-]*)\(/i.exec(text.slice(at));
    if (!head) return undefined;
    let depth = 0;
    let end = at;
    for (; end < text.length; end += 1) {
      if (text[end] === '(') depth += 1;
      else if (text[end] === ')' && (depth -= 1) === 0) break;
    }
    if (depth !== 0) return null;
    const name = head[1].toLowerCase();
    const kinds = TRANSFORM_ARGS[name];
    if (!kinds) return undefined;
    const args = topLevelArgs(text.slice(at + head[0].length, end));
    const outArgs: string[] = [];
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i];
      if (!STARTS_WITH_MATH.test(arg)) {
        outArgs.push(arg);
        continue;
      }
      const expected = kinds[Math.min(i, kinds.length - 1)];
      const out = mathAs(expected, arg);
      if (out === null) return null;
      if (out === undefined) return undefined;
      outArgs.push(out);
    }
    fns.push(`${head[1]}(${outArgs.join(', ')})`);
    at = end + 1;
  }
  return fns.join(' ');
}

/** A value that is one math function coming to a number, simplified as
 *  `el.style` keeps it, or null where it comes to anything else; undefined
 *  where it is no math function or this cannot say. */
export function mathNumber(value: string): string | null | undefined {
  return mathAs(NUMBER_ONLY, value);
}

/** A value that is one math function coming to an angle, simplified as
 *  `el.style` keeps it (`font-style`'s slant); null where it comes to
 *  anything else, undefined where it is no math function or this cannot
 *  say. */
export function mathAngle(value: string): string | null | undefined {
  return mathAs(ANGLE, value);
}

/** The same of a length or a percentage of one (a linear or a radial
 *  gradient's stop). */
export function mathLengthPercentage(value: string): string | null | undefined {
  return mathAs(LENGTH_PCT, value);
}

/** The same of an angle or a percentage of one (a conic gradient's stop,
 *  CSS Images 4, 3.3). */
export function mathAnglePercentage(value: string): string | null | undefined {
  return mathAs({ type: { angle: 1 }, pct: 'angle' }, value);
}

/** The same of a percentage, which is no length's (`font-width`). */
export function mathPercentage(value: string): string | null | undefined {
  return mathAs(PERCENT_ONLY, value);
}
