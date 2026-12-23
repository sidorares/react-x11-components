// What a registered custom property comes to between two of its values
// (CSS Properties and Values 1, 2.6): a property registered with a syntax
// whose type interpolates — a number, an integer, a length, a percentage,
// a length-percentage, an angle, a time, a resolution or a colour, or a
// list of one of them — is interpolated as that type, and added as it,
// where an unregistered one goes over half-way. Values are read as their
// computed forms are written (`100px`, `150deg`, `rgb(…)`), and written
// back so.
import {
  IDENTITY4,
  interpolateMatrix4,
  isPlanar,
  multiply4,
  perspective4,
  rotate4,
  scale4,
  translate4,
} from './transform3d.js';
import type { Mat4 } from './transform3d.js';
import { parseColor } from './values.js';

/** One value of a type, as numbers: a dimension's in its canonical unit,
 *  a length-percentage's as its length and its percentage, a colour's
 *  premultiplied channels and its alpha. */
type Part =
  | { type: 'number' | 'integer'; n: number }
  | { type: 'dimension'; n: number; unit: string }
  | { type: 'length-percentage'; px: number; pct: number }
  | { type: 'color'; r: number; g: number; b: number; a: number };

/** Each dimension type's units, as the factor to its canonical one, which
 *  its computed value is written in. */
const UNITS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  length: { px: 1 },
  percentage: { '%': 1 },
  angle: { deg: 1, rad: 180 / Math.PI, grad: 0.9, turn: 360 },
  time: { s: 1, ms: 0.001 },
  resolution: { dppx: 1, x: 1, dpi: 1 / 96, dpcm: 2.54 / 96 },
};
const CANONICAL: Readonly<Record<string, string>> = {
  length: 'px',
  percentage: '%',
  angle: 'deg',
  time: 's',
  resolution: 'dppx',
};

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/i;

/** One value of `type`, or null where it is none. */
function readPart(type: string, text: string): Part | null {
  const v = text.trim();
  if (type === 'number' || type === 'integer') {
    const m = NUMBER.exec(v);
    if (!m || m[0].length !== v.length) return null;
    const n = Number(m[0]);
    if (type === 'integer' && !Number.isInteger(n)) return null;
    return { type, n };
  }
  if (type === 'color') {
    const color = parseColor(v);
    const rgba = color === null ? null : channels(color);
    if (!rgba) return null;
    const [r, g, b, a] = rgba;
    return { type, r: r * a, g: g * a, b: b * a, a };
  }
  if (type === 'length-percentage') {
    const one = readPart('length', v) ?? readPart('percentage', v);
    if (one && one.type === 'dimension') {
      return one.unit === '%'
        ? { type, px: 0, pct: one.n }
        : { type, px: one.n, pct: 0 };
    }
    // `calc(P% + Lpx)`, as one is written back
    const m =
      /^calc\(\s*([+-]?[\d.e+-]+)%\s*([+-])\s*([\d.e+-]+)px\s*\)$/i.exec(v);
    if (!m) return null;
    const px = Number(m[3]) * (m[2] === '-' ? -1 : 1);
    const pct = Number(m[1]);
    return Number.isFinite(px) && Number.isFinite(pct)
      ? { type, px, pct }
      : null;
  }
  const units = UNITS[type];
  if (!units) return null;
  const m = NUMBER.exec(v);
  if (!m) return null;
  const unit = v.slice(m[0].length).toLowerCase();
  const factor = units[unit];
  if (factor === undefined) return null;
  return { type: 'dimension', n: Number(m[0]) * factor, unit: CANONICAL[type] };
}

/** A colour as `parseColor` writes it, its channels 0–255 and its alpha. */
function channels(color: string): [number, number, number, number] | null {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const fn = /^rgba?\(([^)]*)\)$/i.exec(color);
  if (!fn) return null;
  const parts = fn[1]
    .split(/[\s,/]+/)
    .filter(Boolean)
    .map(Number);
  if (parts.length < 3 || parts.some((n) => !Number.isFinite(n))) return null;
  return [parts[0], parts[1], parts[2], parts[3] ?? 1];
}

/** A number as CSS serializes it, to six decimal places. */
function num(n: number): string {
  const r = Math.round(n * 1e6) / 1e6;
  return String(Object.is(r, -0) ? 0 : r);
}

function writePart(part: Part): string {
  switch (part.type) {
    case 'number':
      return num(part.n);
    case 'integer':
      return String(Math.round(part.n));
    case 'dimension':
      return `${num(part.n)}${part.unit}`;
    case 'length-percentage': {
      if (part.pct === 0) return `${num(part.px)}px`;
      if (part.px === 0) return `${num(part.pct)}%`;
      const sign = part.px < 0 ? '-' : '+';
      return `calc(${num(part.pct)}% ${sign} ${num(Math.abs(part.px))}px)`;
    }
    case 'color': {
      const a = Math.max(0, Math.min(1, part.a));
      const un = (c: number) =>
        Math.round(Math.max(0, Math.min(255, a ? c / a : 0)));
      const rgb = `${un(part.r)}, ${un(part.g)}, ${un(part.b)}`;
      return a === 1 ? `rgb(${rgb})` : `rgba(${rgb}, ${num(a)})`;
    }
  }
}

/** `a` and `b` of one type, `wa` and `wb` of each: a mix (weights summing
 *  to 1) or a sum (both 1). Null where they are not of one kind. */
function combine(a: Part, b: Part, wa: number, wb: number): Part | null {
  if (a.type !== b.type) return null;
  if (a.type === 'number' || a.type === 'integer') {
    return { type: a.type, n: a.n * wa + (b as typeof a).n * wb };
  }
  if (a.type === 'dimension') {
    const other = b as typeof a;
    if (other.unit !== a.unit) return null;
    return { type: a.type, n: a.n * wa + other.n * wb, unit: a.unit };
  }
  if (a.type === 'length-percentage') {
    const other = b as typeof a;
    return {
      type: a.type,
      px: a.px * wa + other.px * wb,
      pct: a.pct * wa + other.pct * wb,
    };
  }
  const own = a as Extract<Part, { type: 'color' }>;
  const other = b as Extract<Part, { type: 'color' }>;
  return {
    type: 'color',
    r: own.r * wa + other.r * wb,
    g: own.g * wa + other.g * wb,
    b: own.b * wa + other.b * wb,
    a: own.a * wa + other.a * wb,
  };
}

/** A syntax's interpolable shape: one type, alone or in a list. Null for
 *  a syntax that does not interpolate (`*`, an ident, an image, a
 *  transform, a combination). */
function shapeOf(
  syntax: string,
): { type: string; list: '' | ' ' | ',' } | null {
  const m = /^\s*<([a-z-]+)>\s*([+#]?)\s*$/.exec(syntax);
  if (!m) return null;
  const type = m[1];
  if (
    !/^(?:number|integer|length|percentage|length-percentage|angle|time|resolution|color)$/.test(
      type,
    )
  ) {
    return null;
  }
  return { type, list: m[2] === '+' ? ' ' : m[2] === '#' ? ',' : '' };
}

function readList(
  shape: { type: string; list: '' | ' ' | ',' },
  text: string,
): Part[] | null {
  const items = shape.list
    ? text
        .trim()
        .split(shape.list === ',' ? /\s*,\s*(?![^(]*\))/ : /\s+(?![^(]*\))/)
        .filter(Boolean)
    : [text];
  const out: Part[] = [];
  for (const item of items) {
    const part = readPart(shape.type, item);
    if (!part) return null;
    out.push(part);
  }
  return out;
}

function zip(
  syntax: string,
  a: string,
  b: string,
  wa: number,
  wb: number,
): string | null {
  const shape = shapeOf(syntax);
  if (!shape) return null;
  const x = readList(shape, a);
  const y = readList(shape, b);
  if (!x || !y || x.length !== y.length) return null;
  const out: string[] = [];
  for (let i = 0; i < x.length; i += 1) {
    const part = combine(x[i], y[i], wa, wb);
    if (!part) return null;
    out.push(writePart(part));
  }
  return out.join(shape.list === ',' ? ', ' : ' ');
}

/** A registered property's value `q` of the way from `a` to `b`, or null
 *  where its syntax does not interpolate or the two are not alike. */
export function mixRegistered(
  syntax: string,
  a: string,
  b: string,
  q: number,
): string | null {
  // a combination, `<number>+ | <transform-list>`, runs as the type both
  // ends are of: each the first alternative it is (CSS Properties and
  // Values 1, 2.6), so a `<transform-function>` and a `<transform-list>`
  // of two functions, or a keyword and a list, go over
  const alternatives = typedAlternatives(syntax);
  if (alternatives) {
    const alt = sameAlternative(alternatives, a, b);
    return alt === null ? null : mixRegistered(alt, a, b, q);
  }
  const transform = transformShapeOf(syntax);
  if (transform) return mixTransforms(transform, a, b, q);
  return zip(syntax, a, b, 1 - q, q);
}

/** `value` added onto `under` (Web Animations 1, 5.4.4): the sum, where
 *  the syntax interpolates and the two are alike, and null otherwise. A
 *  `<transform-list>` is added as the two lists one after the other, and
 *  accumulated (`accumulate`) function by function. */
export function addRegistered(
  syntax: string,
  under: string,
  value: string,
  accumulate = false,
): string | null {
  const alternatives = typedAlternatives(syntax);
  if (alternatives) {
    const alt = sameAlternative(alternatives, under, value);
    return alt === null ? null : addRegistered(alt, under, value, accumulate);
  }
  const transform = transformShapeOf(syntax);
  if (transform) {
    if (transform.type === 'list' && !accumulate) {
      if (
        !readTransforms(transform, under) ||
        !readTransforms(transform, value)
      ) {
        return null;
      }
      return `${under.trim()} ${value.trim()}`;
    }
    return accumulateTransforms(transform, under, value);
  }
  return zip(syntax, under, value, 1, 1);
}

/** Whether a syntax is one `mixRegistered` interpolates. */
export function mixesRegistered(syntax: string): boolean {
  const alternatives = typedAlternatives(syntax);
  if (alternatives) return alternatives.some(mixesRegistered);
  return shapeOf(syntax) !== null || transformShapeOf(syntax) !== null;
}

/** The types a combination syntax names, its keywords left out, or null
 *  for a syntax of one alternative. */
function typedAlternatives(syntax: string): string[] | null {
  if (!syntax.includes('|')) return null;
  return syntax
    .split('|')
    .map((alt) => alt.trim())
    .filter((alt) => alt.startsWith('<'));
}

/** The alternative two values are each first of, or null where they are
 *  of two, or of none that is a type: a keyword is none. */
function sameAlternative(
  alternatives: readonly string[],
  a: string,
  b: string,
): string | null {
  const of = (value: string): string | null =>
    alternatives.find((alt) => isOf(alt, value)) ?? null;
  const alt = of(a);
  return alt !== null && alt === of(b) ? alt : null;
}

/** Whether a value is one of a syntax of one type, alone or listed. */
function isOf(syntax: string, value: string): boolean {
  const transform = transformShapeOf(syntax);
  if (transform) return readTransforms(transform, value) !== null;
  const shape = shapeOf(syntax);
  return shape !== null && readList(shape, value) !== null;
}

// Transforms: a `<transform-function>` or a list of them, as the computed
// value writes them, each function's arguments numbers in a canonical unit
// (CSS Transforms 1, 9 and 2, 11): two lists of the same functions run
// argument by argument, and any others as their matrices, decomposed and
// written back as a `matrix()` or a `matrix3d()`.

/** A transform syntax's shape: one function, a list (`<transform-list>`),
 *  or a list of functions (`<transform-function>+` or `#`). */
interface TransformShape {
  type: 'function' | 'list';
  separator: '' | ' ' | ',';
}

function transformShapeOf(syntax: string): TransformShape | null {
  const m = /^\s*<(transform-function|transform-list)>\s*([+#]?)\s*$/.exec(
    syntax,
  );
  if (!m) return null;
  if (m[1] === 'transform-list') {
    return m[2] ? null : { type: 'list', separator: '' };
  }
  return {
    type: 'function',
    separator: m[2] === '+' ? ' ' : m[2] === '#' ? ',' : '',
  };
}

interface Arg {
  n: number;
  unit: string;
}

interface Fn {
  name: string;
  args: Arg[];
}

const ANGLE: Readonly<Record<string, number>> = UNITS.angle;

/** The functions of a transform as its text writes them, or null where it
 *  is no list of functions. */
function readFns(text: string): Fn[] | null {
  const out: Fn[] = [];
  const re = /\s*([a-z0-9]+)\(([^()]*)\)\s*/giy;
  let at = 0;
  const v = text.trim();
  while (at < v.length) {
    re.lastIndex = at;
    const m = re.exec(v);
    if (!m) return null;
    at = re.lastIndex;
    const args: Arg[] = [];
    for (const raw of m[2].split(/\s*,\s*|\s+/).filter(Boolean)) {
      const n = NUMBER.exec(raw);
      if (!n) return null;
      const unit = raw.slice(n[0].length).toLowerCase();
      const factor = unit ? ANGLE[unit] : undefined;
      if (factor !== undefined) {
        args.push({ n: Number(n[0]) * factor, unit: 'deg' });
      } else if (unit === '' || unit === 'px' || unit === '%') {
        args.push({ n: Number(n[0]), unit });
      } else return null;
    }
    out.push({ name: m[1], args });
  }
  return out.length ? out : null;
}

function writeFns(fns: readonly Fn[]): string {
  return fns
    .map(
      (fn) =>
        `${fn.name}(${fn.args.map((a) => `${num(a.n)}${a.unit}`).join(', ')})`,
    )
    .join(' ');
}

/** Whether two functions are of one kind, argument for argument. */
function alike(a: Fn, b: Fn): boolean {
  return (
    a.name.toLowerCase() === b.name.toLowerCase() &&
    a.args.length === b.args.length &&
    a.args.every((x, i) => x.unit === b.args[i].unit)
  );
}

/** A transform's text as one function a list item, or one list. */
function itemsOf(shape: TransformShape, text: string): string[] {
  if (shape.separator !== ',') return [text];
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
  return out.map((t) => t.trim());
}

/** One item's functions, or null where it is not what the shape holds. */
function itemFns(shape: TransformShape, text: string): Fn[][] | null {
  const fns = readFns(text);
  if (!fns) return null;
  if (shape.type === 'list') return [fns];
  // a function each, or a space-separated list of them
  if (shape.separator === ' ') return fns.map((fn) => [fn]);
  return fns.length === 1 ? [fns] : null;
}

function readTransforms(shape: TransformShape, text: string): Fn[][] | null {
  const out: Fn[][] = [];
  for (const item of itemsOf(shape, text)) {
    const fns = itemFns(shape, item);
    if (!fns) return null;
    out.push(...fns);
  }
  return out;
}

function writeTransforms(shape: TransformShape, items: string[]): string {
  return items.join(shape.separator === ',' ? ', ' : ' ');
}

function mixTransforms(
  shape: TransformShape,
  a: string,
  b: string,
  q: number,
): string | null {
  const x = readTransforms(shape, a);
  const y = readTransforms(shape, b);
  if (!x || !y || x.length !== y.length) return null;
  const out: string[] = [];
  for (let i = 0; i < x.length; i += 1) {
    const [f, g] = padded(x[i], y[i]);
    if (f.length === g.length && f.every((fn, j) => alike(fn, g[j]))) {
      out.push(
        writeFns(
          f.map((fn, j) => ({
            name: fn.name,
            args: fn.args.map((arg, k) => ({
              n: arg.n + (g[j].args[k].n - arg.n) * q,
              unit: arg.unit,
            })),
          })),
        ),
      );
      continue;
    }
    const m = matrixOf(f);
    const n = matrixOf(g);
    if (!m || !n) return null;
    out.push(writeMatrix(interpolateMatrix4(m, n, q)));
  }
  return writeTransforms(shape, out);
}

/**
 * Two lists of functions, the shorter made as long as the other with the
 * identity functions of what the other has there, where what both have
 * is alike pair for pair (CSS Transforms 1, 9): `translateX(100px)
 * scale(2)` runs to `translateX(100px) scale(2) translateX(300px)
 * scale(3)` function by function, where as matrices it turned. As given
 * where they are not.
 */
function padded(f: readonly Fn[], g: readonly Fn[]): [Fn[], Fn[]] {
  if (f.length === g.length) return [[...f], [...g]];
  const [short, long] = f.length < g.length ? [f, g] : [g, f];
  if (!short.every((fn, i) => alike(fn, long[i]))) return [[...f], [...g]];
  const extra: Fn[] = [];
  for (const fn of long.slice(short.length)) {
    const name = fn.name.toLowerCase();
    if (name.startsWith('matrix') || name === 'perspective') {
      return [[...f], [...g]];
    }
    const one = name.startsWith('scale');
    extra.push({
      name: fn.name,
      args: fn.args.map((arg) => ({ n: one ? 1 : 0, unit: arg.unit })),
    });
  }
  const filled = [...short, ...extra];
  return f.length < g.length ? [filled, [...g]] : [[...f], filled];
}

/** `value` accumulated onto `under`, function by function (CSS
 *  Transforms 2, 16): a scale's factors less one added, every other
 *  argument added. */
function accumulateTransforms(
  shape: TransformShape,
  under: string,
  value: string,
): string | null {
  const x = readTransforms(shape, under);
  const y = readTransforms(shape, value);
  if (!x || !y || x.length !== y.length) return null;
  const out: string[] = [];
  for (let i = 0; i < x.length; i += 1) {
    const f = x[i];
    const g = y[i];
    if (f.length !== g.length || !f.every((fn, j) => alike(fn, g[j]))) {
      return null;
    }
    if (f.some((fn) => /^matrix/i.test(fn.name))) return null;
    out.push(
      writeFns(
        f.map((fn, j) => {
          const scale = /^scale/i.test(fn.name);
          return {
            name: fn.name,
            args: fn.args.map((arg, k) => ({
              n: arg.n + g[j].args[k].n - (scale ? 1 : 0),
              unit: arg.unit,
            })),
          };
        }),
      ),
    );
  }
  return writeTransforms(shape, out);
}

/** The matrix a list of functions comes to, or null where one of them is
 *  none this knows, or a length is a percentage, which has no box here. */
function matrixOf(fns: readonly Fn[]): Mat4 | null {
  let m: Mat4 = IDENTITY4;
  for (const fn of fns) {
    if (fn.args.some((a) => a.unit === '%')) return null;
    const v = fn.args.map((a) => a.n);
    let n: Mat4 | null;
    const name = fn.name.toLowerCase();
    switch (name) {
      case 'translate':
        n = translate4(v[0] ?? 0, v[1] ?? 0, 0);
        break;
      case 'translatex':
        n = translate4(v[0] ?? 0, 0, 0);
        break;
      case 'translatey':
        n = translate4(0, v[0] ?? 0, 0);
        break;
      case 'translatez':
        n = translate4(0, 0, v[0] ?? 0);
        break;
      case 'translate3d':
        n = translate4(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0);
        break;
      case 'scale':
        n = scale4(v[0] ?? 1, v[1] ?? v[0] ?? 1, 1);
        break;
      case 'scalex':
        n = scale4(v[0] ?? 1, 1, 1);
        break;
      case 'scaley':
        n = scale4(1, v[0] ?? 1, 1);
        break;
      case 'scalez':
        n = scale4(1, 1, v[0] ?? 1);
        break;
      case 'scale3d':
        n = scale4(v[0] ?? 1, v[1] ?? 1, v[2] ?? 1);
        break;
      case 'rotate':
      case 'rotatez':
        n = rotate4(0, 0, 1, v[0] ?? 0);
        break;
      case 'rotatex':
        n = rotate4(1, 0, 0, v[0] ?? 0);
        break;
      case 'rotatey':
        n = rotate4(0, 1, 0, v[0] ?? 0);
        break;
      case 'rotate3d':
        n = rotate4(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0, v[3] ?? 0);
        break;
      case 'skew':
      case 'skewx':
      case 'skewy': {
        const x = name === 'skewy' ? 0 : (v[0] ?? 0);
        const y = name === 'skewy' ? (v[0] ?? 0) : (v[1] ?? 0);
        const t = (d: number) => Math.tan((d * Math.PI) / 180);
        n = [1, t(y), 0, 0, t(x), 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
        break;
      }
      case 'perspective':
        n = v.length ? perspective4(v[0]) : IDENTITY4;
        break;
      case 'matrix':
        n =
          v.length === 6
            ? [v[0], v[1], 0, 0, v[2], v[3], 0, 0, 0, 0, 1, 0, v[4], v[5], 0, 1]
            : null;
        break;
      case 'matrix3d':
        n = v.length === 16 ? v : null;
        break;
      default:
        n = null;
    }
    if (!n) return null;
    m = multiply4(m, n);
  }
  return m;
}

function writeMatrix(m: Mat4): string {
  if (isPlanar(m)) {
    return `matrix(${[m[0], m[1], m[4], m[5], m[12], m[13]].map(num).join(', ')})`;
  }
  return `matrix3d(${m.map(num).join(', ')})`;
}
