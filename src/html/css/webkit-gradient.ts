// `-webkit-linear-gradient()` and `-webkit-radial-gradient()`, and their
// repeating forms, as the Compat Standard has them (3.1–3.4): written again
// as the unprefixed gradient they draw, so that one grammar and one parse
// read both. Their grammar is the old draft's: a linear gradient's keywords
// name where it starts, not where it goes, and its angle runs from the right
// against the clock; a radial gradient puts its centre first, then its shape
// and size, with `contain` and `cover` among the sizes.

import { splitCommas, splitValue } from './values.js';

const PREFIXED =
  /^-webkit-(repeating-)?(linear|radial)-gradient\(([\s\S]*)\)$/i;

const OPPOSITE: Record<string, string> = {
  top: 'bottom',
  bottom: 'top',
  left: 'right',
  right: 'left',
};

const SHAPES = new Set(['circle', 'ellipse']);
const SIZES: Record<string, string> = {
  'closest-side': 'closest-side',
  'closest-corner': 'closest-corner',
  'farthest-side': 'farthest-side',
  'farthest-corner': 'farthest-corner',
  contain: 'closest-side',
  cover: 'farthest-corner',
};

const ANGLE = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(deg|grad|rad|turn)$/i;
const DEGREES: Record<string, number> = {
  deg: 1,
  grad: 0.9,
  rad: 180 / Math.PI,
  turn: 360,
};
const MATH = /^(?:calc(?:-mix)?|min|max|clamp)\(/i;
const LENGTH = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)([a-z%]*)$/i;

/** The unprefixed gradient a prefixed one draws; null for one that is no
 *  gradient, undefined for a value that is not one of these. */
export function unprefixedGradient(value: string): string | null | undefined {
  const m = PREFIXED.exec(value.trim());
  if (!m) return undefined;
  const repeating = m[1] ? 'repeating-' : '';
  const args = splitCommas(m[3]).map((a) => a.trim());
  if (args.some((a) => !a)) return null;
  const rest = m[2].toLowerCase() === 'linear' ? linear(args) : radial(args);
  if (rest === null) return null;
  return `${repeating}${m[2].toLowerCase()}-gradient(${rest.join(', ')})`;
}

function linear(args: string[]): string[] | null {
  const first = args[0].toLowerCase();
  const words = splitValue(first);
  if (words.every((w) => w in OPPOSITE)) {
    if (words.length > 2) return null;
    const vertical = words.filter((w) => w === 'top' || w === 'bottom');
    const horizontal = words.filter((w) => w === 'left' || w === 'right');
    if (vertical.length > 1 || horizontal.length > 1) return null;
    const to = words.map((w) => OPPOSITE[w]).join(' ');
    return stopsOr([`to ${to}`], args.slice(1));
  }
  const angle = ANGLE.exec(first);
  if (angle) {
    const deg = Number(angle[1]) * DEGREES[angle[2].toLowerCase()];
    return stopsOr([`${round(90 - deg)}deg`], args.slice(1));
  }
  if (first === '0') return stopsOr(['90deg'], args.slice(1));
  if (MATH.test(first) && words.length === 1) {
    return stopsOr([`calc(90deg - ${first})`], args.slice(1));
  }
  return stopsOr([], args);
}

function radial(args: string[]): string[] | null {
  let at: string | null = null;
  let i = 0;
  // a centre comes first where there is one, and two lengths there are
  // one: only a shape's keywords, or a stop, are not
  const keywords = shapeOf(args[0]) !== undefined && !/\d/.test(args[0]);
  if (!keywords && !isStop(args[0])) {
    at = args[0];
    i = 1;
  }
  const shape = args[i] === undefined ? undefined : shapeOf(args[i]);
  if (shape === null) return null;
  let ending: string | null = null;
  if (shape !== undefined) {
    ending = shape;
    i += 1;
  }
  const prelude = [ending, at && `at ${at}`].filter(Boolean).join(' ');
  return stopsOr(prelude ? [prelude] : [], args.slice(i));
}

/** The arguments before the stops and the stops, or null where a stop is
 *  none the old draft has. */
function stopsOr(before: string[], stops: string[]): string[] | null {
  return stops.every(legacyStop) ? [...before, ...stops] : null;
}

/** Whether an argument is a stop as the old draft has one: a colour, and
 *  one position after it. */
function legacyStop(arg: string): boolean {
  const words = splitValue(arg.toLowerCase());
  return words.length <= 2 && !isLengthPercentage(words[0]);
}

/** The ending shape an argument names, as the unprefixed grammar writes
 *  it; null for two radii of which one is negative, undefined for an
 *  argument that is no shape. */
function shapeOf(arg: string): string | null | undefined {
  const words = splitValue(arg.toLowerCase());
  if (words.length === 2 && words.every(isLengthPercentage)) {
    return words.some((w) => w.startsWith('-')) ? null : words.join(' ');
  }
  if (!words.length || words.length > 2) return undefined;
  let shape: string | undefined;
  let size: string | undefined;
  for (const w of words) {
    if (SHAPES.has(w) && shape === undefined) shape = w;
    else if (w in SIZES && size === undefined) size = SIZES[w];
    else return undefined;
  }
  return [shape, size].filter(Boolean).join(' ');
}

/** Whether an argument reads as a colour stop rather than a centre: a
 *  centre is lengths, percentages and the sides, and `center`. */
function isStop(arg: string): boolean {
  return !splitValue(arg.toLowerCase()).every(
    (w) =>
      w in OPPOSITE || w === 'center' || isLengthPercentage(w) || MATH.test(w),
  );
}

function isLengthPercentage(word: string): boolean {
  if (MATH.test(word)) return true;
  const m = LENGTH.exec(word);
  return !!m && (m[2] !== '' || Number(m[1]) === 0);
}

function round(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}
