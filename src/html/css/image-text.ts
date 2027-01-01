// A gradient as CSSOM serializes it (CSS Images 4, 3; Chromium's
// `CSSGradientValue::CustomCSSText`), for `el.style` and for
// `getComputedStyle` alike: what comes before the stops in the order the
// grammar writes it, a direction's, a shape's and a centre's defaults left
// out, a position's sides in the order across then down, a colour
// interpolation method after the rest and left out where it is the one the
// stops would have, and each stop its colour then its positions. A computed
// value has its centre as a percentage or a length on each axis, its
// lengths in pixels and its conic stops' angles in degrees; a specified one
// keeps the words it was written with.

import { serializeMath } from './calc-tree.js';
import { colorSpecified, legacyText } from './borders-specified.js';
import { rgbaOf } from './color.js';
import { specifiedMath } from './math.js';
import { modifiedUrlText, parseModifiedUrl } from './parse.js';
import { parseLength, splitCommas, splitValue } from './values.js';
import { parseAngle } from './transform.js';
import type { UnitContext } from './values.js';

const KIND = /^(?:repeating-)?(linear|radial|conic)-gradient$/;
const MATH =
  /^(?:calc(?:-mix)?|min|max|clamp|round|mod|rem|abs|sign|hypot|log|exp|pow|sqrt|sin|cos|tan|asin|acos|atan|atan2)\(/i;
const DIMENSION = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:%|[a-z]+)?$/i;
const SIDES_X = new Set(['left', 'right']);
const SIDES_Y = new Set(['top', 'bottom']);
const EXTENTS = new Set([
  'closest-side',
  'closest-corner',
  'farthest-side',
  'farthest-corner',
]);
const SPACES = new Set([
  'srgb',
  'srgb-linear',
  'display-p3',
  'display-p3-linear',
  'a98-rgb',
  'prophoto-rgb',
  'rec2020',
  'rec2100-linear',
  'lab',
  'oklab',
  'xyz',
  'xyz-d50',
  'xyz-d65',
  'hsl',
  'hwb',
  'lch',
  'oklch',
]);
const HUES = new Set(['shorter', 'longer', 'increasing', 'decreasing']);
/** Pixels in one of each absolute length unit. */
const PIXELS: Record<string, number> = {
  px: 1,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  q: 96 / 101.6,
  pt: 96 / 72,
  pc: 16,
};
const DEGREES: Record<string, number> = {
  deg: 1,
  grad: 0.9,
  rad: 180 / Math.PI,
  turn: 360,
};
/** Pixels for a length in absolute units, the only kind a computed value
 *  holds by the time it is read (`absoluteImageText`). */
const ABSOLUTE_CTX: UnitContext = { em: 16, rem: 16, vw: 1, vh: 1, scale: 1 };

/** How a gradient is serialized: a stop's colour, null to keep it as
 *  written, and whether it is a computed value. */
export interface GradientWords {
  colour: (word: string) => string | null;
  computed: boolean;
}

const num = (n: number): string => {
  const r = Number(n.toPrecision(6));
  return Object.is(r, -0) ? '0' : String(r);
};

/**
 * A gradient, `name` its function in lower case and `args` what it holds
 * split at its commas, as CSSOM serializes it; null where it is none this
 * reads — a prefixed gradient, whose grammar is another, a prelude it does
 * not know — which is then kept as it was.
 */
export function gradientText(
  name: string,
  args: readonly string[],
  words: GradientWords,
): string | null {
  const kind = KIND.exec(name)?.[1] as
    'linear' | 'radial' | 'conic' | undefined;
  if (!kind || !args.length) return null;
  let stops = args;
  let prelude = '';
  if (!startsWithStop(kind, args[0])) {
    const read = preludeText(kind, args[0], args.slice(1), words.computed);
    if (read === null) return null;
    prelude = read;
    stops = args.slice(1);
  }
  const out: string[] = [];
  for (const stop of stops) {
    const text = stopText(kind, stop, words);
    if (text === null) return null;
    out.push(text);
  }
  return `${name}(${[...(prelude ? [prelude] : []), ...out].join(', ')})`;
}

/** Whether a gradient's first argument is a stop rather than what comes
 *  before them: anything but the words a prelude is made of. */
function startsWithStop(kind: string, arg: string): boolean {
  const words = splitValue(arg.toLowerCase());
  const first = words[0] ?? '';
  // a stop holds no `in` or `at`
  if (words.includes('in') || words.includes('at') || first === 'to') {
    return false;
  }
  if (kind === 'conic') return first !== 'from';
  if (kind === 'linear') {
    return !(angleWord(first) || (MATH.test(first) && words.length === 1));
  }
  if (first === 'circle' || first === 'ellipse' || EXTENTS.has(first)) {
    return false;
  }
  return !words.every((w) => positionWord(w));
}

/** What comes before the stops, or null where this does not read it. */
function preludeText(
  kind: 'linear' | 'radial' | 'conic',
  arg: string,
  stops: readonly string[],
  computed: boolean,
): string | null {
  let rest = splitValue(arg).map((w) => (MATH.test(w) ? w : w.toLowerCase()));
  // the colour interpolation method, first or last
  let method: string[] = [];
  const at = rest[0] === 'in' ? 0 : rest.lastIndexOf('in');
  if (at >= 0) {
    const n = rest[at + 3] === 'hue' && HUES.has(rest[at + 2]) ? 4 : 2;
    if (at !== 0 && at + n !== rest.length) return null;
    method = rest.slice(at, at + n);
    rest = [...rest.slice(0, at), ...rest.slice(at + n)];
    if (!SPACES.has(method[1] ?? '')) return null;
  }
  let part: string | null;
  if (kind === 'linear') part = directionText(rest, computed);
  else if (kind === 'radial') part = radialText(rest, computed);
  else part = conicText(rest, computed);
  if (part === null) return null;
  const how = methodText(method, stops);
  return [part, how].filter(Boolean).join(' ');
}

/** A colour interpolation method as it serializes (CSS Color 4, 12.1):
 *  `xyz` as `xyz-d65`, a hue's `shorter` left out, and the whole left out
 *  where it is what the stops interpolate in by default, sRGB for legacy
 *  colours and Oklab where any is not (CSS Images 4, 3.4). */
function methodText(
  method: readonly string[],
  stops: readonly string[],
): string {
  if (!method.length) return '';
  const space = method[1] === 'xyz' ? 'xyz-d65' : method[1];
  const hue = method.length === 4 && method[2] !== 'shorter' ? method[2] : '';
  if (!hue) {
    const legacy = stops.every((stop) =>
      splitValue(stop).every((w) => positionWord(w) || legacyColour(w)),
    );
    if (space === (legacy ? 'srgb' : 'oklab')) return '';
  }
  return hue ? `in ${space} ${hue} hue` : `in ${space}`;
}

/** Whether a colour is written in a legacy syntax: a keyword, a hex, or an
 *  `rgb()`, `hsl()` or `hwb()` that is no relative colour. */
function legacyColour(word: string): boolean {
  const w = word.toLowerCase();
  if (w.startsWith('#') || /^[a-z-]+$/.test(w)) return true;
  return /^(?:rgba?|hsla?|hwb)\(/.test(w) && !/^[a-z]+\(\s*from\s/.test(w);
}

/** A linear gradient's direction: `to` a side or a corner, across first,
 *  or an angle; '' for `to bottom`, the default, and, computed, the angles
 *  that are it. */
function directionText(
  words: readonly string[],
  computed: boolean,
): string | null {
  if (!words.length) return '';
  if (words[0] === 'to') {
    const sides = words.slice(1);
    if (!sides.length || sides.length > 2) return null;
    if (!sides.every((s) => SIDES_X.has(s) || SIDES_Y.has(s))) return null;
    const ordered = [...sides].sort(
      (a, b) => Number(SIDES_Y.has(a)) - Number(SIDES_Y.has(b)),
    );
    if (ordered.length === 1 && ordered[0] === 'bottom') return '';
    return `to ${ordered.join(' ')}`;
  }
  if (words.length !== 1) return null;
  const angle = angleWord(words[0]) ?? mathAngle(words[0], computed);
  if (angle === null) return null;
  if (computed && /^(?:180deg|0\.5turn|200grad)$/i.test(angle)) return '';
  return angle;
}

/** A radial gradient's shape, size and centre: a circle said only where a
 *  size cannot say it, `farthest-corner` and an ellipse left out. */
function radialText(
  words: readonly string[],
  computed: boolean,
): string | null {
  const at = words.indexOf('at');
  const ending = at < 0 ? words : words.slice(0, at);
  let shape = '';
  const sizes: string[] = [];
  for (const w of ending) {
    if (w === 'circle' || w === 'ellipse') {
      if (shape) return null;
      shape = w;
    } else sizes.push(w);
  }
  const parts: string[] = [];
  const extent = sizes.length === 1 && EXTENTS.has(sizes[0]) ? sizes[0] : null;
  if (shape === 'circle' && (extent || !sizes.length)) parts.push('circle');
  if (extent) {
    if (extent !== 'farthest-corner') parts.push(extent);
  } else if (sizes.length) {
    if (sizes.length > 2 || sizes.some((s) => !positionWord(s))) return null;
    for (const s of sizes) {
      const text = lengthText(s, computed, true);
      if (text === null) return null;
      parts.push(text);
    }
  }
  if (at >= 0) {
    const centre = positionText(words.slice(at + 1), computed);
    if (centre === null) return null;
    if (centre) parts.push(`at ${centre}`);
  }
  return parts.join(' ');
}

/** A conic gradient's `from` and centre; computed, a turn of nought is
 *  left out. */
function conicText(words: readonly string[], computed: boolean): string | null {
  const parts: string[] = [];
  let rest = words;
  if (rest[0] === 'from') {
    const angle = rest[1];
    if (angle === undefined) return null;
    const read = angleWord(angle) ?? (MATH.test(angle) ? angle : null);
    if (read === null) return null;
    // computed, an angle is degrees (CSS Values 4, 7.1; WPT's
    // content-computed, cursor-computed, shape-outside-gradient-computed)
    const degrees = computed ? degreesOf(read) : null;
    if (degrees === null) parts.push(`from ${read}`);
    else if (degrees !== 0) parts.push(`from ${num(degrees)}deg`);
    rest = rest.slice(2);
  }
  if (rest.length) {
    if (rest[0] !== 'at') return null;
    const centre = positionText(rest.slice(1), computed);
    if (centre === null) return null;
    if (centre) parts.push(`at ${centre}`);
  }
  return parts.join(' ');
}

/**
 * A `<position>` (CSS Values 4, 9.2) as a gradient serializes it, '' for
 * the centre: specified, its words across then down; computed, a
 * percentage or a length on each axis, a side's offset from the far side
 * as one from the near.
 */
function positionText(
  words: readonly string[],
  computed: boolean,
): string | null {
  const w = [...words];
  if (!w.length || w.length === 3 || w.length > 4) return null;
  if (w.length === 2) {
    if (SIDES_Y.has(w[0]) || (w[0] === 'center' && SIDES_X.has(w[1]))) {
      w.reverse();
    }
  } else if (w.length === 4 && SIDES_Y.has(w[0])) {
    w.push(...w.splice(0, 2));
  }
  if (!computed) {
    const out: string[] = [];
    for (const word of w) {
      const text = keyword(word) ? word : lengthText(word, false, false);
      if (text === null) return null;
      out.push(text);
    }
    return out.every((x) => x === 'center') ? '' : out.join(' ');
  }
  let x: string | null;
  let y: string | null;
  if (w.length === 1) {
    const vertical = SIDES_Y.has(w[0]);
    x = vertical ? '50%' : axisText(w[0]);
    y = vertical ? axisText(w[0]) : '50%';
  } else if (w.length === 2) {
    x = axisText(w[0]);
    y = axisText(w[1]);
  } else {
    x = axisText(w[0], w[1]);
    y = axisText(w[2], w[3]);
  }
  if (x === null || y === null) return null;
  return x === '50%' && y === '50%' ? '' : `${x} ${y}`;
}

function keyword(word: string): boolean {
  return word === 'center' || SIDES_X.has(word) || SIDES_Y.has(word);
}

/** One axis of a computed position: a side as its percentage, a length as
 *  itself, and a side with an offset as the offset from the near side. */
function axisText(word: string, offset?: string): string | null {
  const side =
    word === 'left' || word === 'top'
      ? 0
      : word === 'right' || word === 'bottom'
        ? 100
        : word === 'center'
          ? 50
          : null;
  if (offset === undefined) {
    if (side !== null) return `${side}%`;
    return lengthText(word, true, false);
  }
  if (side === null || side === 50) return null;
  const off = lengthText(offset, true, false);
  if (off === null) return null;
  if (side === 0) return off;
  const pct = /^(-?[\d.e+-]+)%$/.exec(off);
  if (pct) return `${num(100 - Number(pct[1]))}%`;
  const px = /^(-?[\d.e+-]+)px$/.exec(off);
  if (px) return sumText(-Number(px[1]), 100);
  return `calc(100% - ${off})`;
}

/** A length or a percentage: `0` as `0px`; computed, in pixels, or the sum
 *  a calculation of both comes to, and with `nonNegative` none below
 *  nought; specified, a calculation simplified. Null for none. */
function lengthText(
  word: string,
  computed: boolean,
  nonNegative: boolean,
): string | null {
  if (word === '0') return '0px';
  if (MATH.test(word)) {
    if (!computed) return serializeMath(word) ?? word;
    const read = parseLength(word, ABSOLUTE_CTX);
    if (typeof read === 'number')
      return `${num(nonNegative ? Math.max(0, read) : read)}px`;
    if (read && typeof read === 'object' && !read.of) {
      // a sum of percentages alone is a percentage, nought or not
      if (percentagesOnly(word)) return `${num(read.pct)}%`;
      return sumText(read.px ?? 0, read.pct);
    }
    return serializeMath(word) ?? word;
  }
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|[a-z]+)$/i.exec(word);
  if (!m) return null;
  const unit = m[2].toLowerCase();
  if (unit === '%') return `${num(Number(m[1]))}%`;
  const per = PIXELS[unit];
  if (!computed || per === undefined) return `${m[1]}${unit}`;
  const px = Number(m[1]) * per;
  return `${num(nonNegative ? Math.max(0, px) : px)}px`;
}

/** A math function an angle is, as written, or in degrees as it computes
 *  (CSS Values 4, 10.1): `calc(0.1turn + 0.15turn)` is `90deg`. Null for
 *  a word that is no math function. */
function mathAngle(word: string, computed: boolean): string | null {
  if (!MATH.test(word)) return null;
  const deg = computed ? parseAngle(word, false) : null;
  return deg === null ? word : `${num(deg)}deg`;
}

/** Whether every dimension in a math function is a percentage, so that
 *  what it comes to is one, `calc(0%)` and `calc(50% + 10%)`, and not a
 *  length or an angle that is nought. */
function percentagesOnly(word: string): boolean {
  let any = false;
  for (const [, unit] of word
    .replace(/[a-z-]+\(/gi, '(')
    .matchAll(/\d(?:e[+-]?\d+)?([a-z]+|%)/gi)) {
    if (unit !== '%') return false;
    any = true;
  }
  return any;
}

/** An angle word, a bare nought as `0deg`; null for none. */
function angleWord(word: string): string | null {
  if (word === '0') return '0deg';
  const m =
    /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(deg|grad|rad|turn)$/i.exec(word);
  return m ? `${m[1]}${m[2].toLowerCase()}` : null;
}

/** An angle's degrees, or null for one that is no plain angle. */
function degreesOf(word: string): number | null {
  const m =
    /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(deg|grad|rad|turn)$/i.exec(word);
  return m ? Number(m[1]) * DEGREES[m[2].toLowerCase()] : null;
}

/** Whether a word is a stop's or a hint's position, or a size: a number
 *  with or without a unit, or a math function. */
function positionWord(word: string): boolean {
  return MATH.test(word) || DIMENSION.test(word);
}

/** A stop, its colour then its positions, or a hint. */
function stopText(
  kind: string,
  stop: string,
  words: GradientWords,
): string | null {
  const parts = splitValue(stop);
  const positions: string[] = [];
  let colour: string | null = null;
  for (const part of parts) {
    if (positionWord(part)) {
      const text =
        kind === 'conic'
          ? anglePercentageText(part, words.computed)
          : lengthText(part, words.computed, false);
      if (text === null) return null;
      positions.push(text);
    } else {
      if (colour !== null) return null;
      colour = words.colour(part) ?? part;
    }
  }
  if (colour === null) return positions.length === 1 ? positions[0] : null;
  if (positions.length > 2) return null;
  // two positions are two stops of the colour, as it computes (CSS Images 4,
  // 3.5.1), which every engine writes out
  if (words.computed && positions.length === 2) {
    return positions.map((at) => `${colour} ${at}`).join(', ');
  }
  return [colour, ...positions].join(' ');
}

/** A conic stop's or hint's position: an angle, degrees where computed, or
 *  a percentage. */
function anglePercentageText(word: string, computed: boolean): string | null {
  if (MATH.test(word)) {
    if (computed && percentagesOnly(word)) {
      const read = parseLength(word, ABSOLUTE_CTX);
      if (read && typeof read === 'object' && !read.of) {
        return `${num(read.pct)}%`;
      }
    }
    const deg = computed ? parseAngle(word, false) : null;
    return deg === null ? (serializeMath(word) ?? word) : `${num(deg)}deg`;
  }
  const pct = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)%$/.exec(word);
  if (pct) return `${num(Number(pct[1]))}%`;
  const angle = angleWord(word);
  if (angle === null) return null;
  return computed ? `${num(degreesOf(angle) ?? 0)}deg` : angle;
}

/** A length in a relative unit — the font's, the viewport's, a
 *  container's — that only the cascade can resolve. */
const RELATIVE_LENGTH =
  /(?:\d|\.)(?:r?em|r?ex|r?ch|r?cap|r?ic|r?lh|[sld]?v(?:w|h|i|b|min|max)|cq(?:w|h|i|b|min|max))(?![\w-])/i;

/** A length and a percentage added, as a computed value serializes the
 *  sum: the percentage first, and either alone where the other is nought. */
function sumText(px: number, pct: number): string {
  if (pct === 0) return `${num(px)}px`;
  if (px === 0) return `${num(pct)}%`;
  return `calc(${num(pct)}% ${px < 0 ? '-' : '+'} ${num(Math.abs(px))}px)`;
}

/**
 * `background-image` as written with each length in a relative unit in it
 * resolved to pixels, which is what its computed value holds and what only
 * the cascade can say; the text itself where it holds none, which is nearly
 * always, at the cost of one test of it.
 */
export function absoluteImageText(text: string, ctx: UnitContext): string {
  if (!RELATIVE_LENGTH.test(text)) return text;
  return splitCommas(text)
    .map((part) =>
      splitValue(part.trim())
        .map((word) => absoluteWord(word, ctx))
        .join(' '),
    )
    .join(', ');
}

/** A word of an image with its relative lengths resolved: a function's
 *  arguments, but a URL's, a length itself. */
function absoluteWord(word: string, ctx: UnitContext): string {
  if (!RELATIVE_LENGTH.test(word) || /^["']/.test(word)) return word;
  const open = word.indexOf('(');
  if (open > 0 && !MATH.test(word)) {
    if (/^(?:url|src)\(/i.test(word) || !word.endsWith(')')) return word;
    const inner = absoluteImageText(word.slice(open + 1, -1), ctx);
    return `${word.slice(0, open)}(${inner})`;
  }
  const read = parseLength(word, ctx);
  if (typeof read === 'number') return `${num(read / ctx.scale)}px`;
  if (read && typeof read === 'object' && !read.of) {
    return sumText((read.px ?? 0) / ctx.scale, read.pct);
  }
  return word;
}

/** A stop's colour as `el.style` keeps it (`colorSpecified`), and an
 *  `hwb()`, a legacy syntax, as the `rgb()` it is, as Chromium keeps it. */
function colourSpecified(word: string): string | null {
  if (/^hwb\(/i.test(word) && !/^hwb\(\s*from\s/i.test(word)) {
    const rgba = rgbaOf(word);
    return rgba ? legacyText(rgba) : null;
  }
  return colorSpecified(word);
}

const SPECIFIED: GradientWords = { colour: colourSpecified, computed: false };

/** A string at a value's start, and what follows it. */
const QUOTED_FIRST = /^("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')([\s\S]*)$/;

/** A string's text as a `url()` of a string, in double quotes. */
function stringUrl(quoted: string): string {
  const inner = quoted.slice(1, -1);
  const text =
    quoted[0] === "'"
      ? inner.replace(/\\'/g, "'").replace(/(^|[^\\])"/g, '$1\\"')
      : inner;
  return `url("${text}")`;
}

/** An `image-set()` option's `type()`, its string in double quotes. */
function typeWord(word: string): string {
  const m = /^type\(\s*('(?:[^'\\]|\\.)*')\s*\)$/i.exec(word);
  return m ? `type(${stringUrl(m[1]).slice(4, -1)})` : word;
}

/** One `image-set()` option as `el.style` keeps it: a string as the
 *  `url()` it names, a gradient canonical. */
function imageSetOptionSpecified(option: string): string {
  const quoted = QUOTED_FIRST.exec(option);
  const [first, ...rest] = quoted
    ? [quoted[1], ...splitValue(quoted[2])]
    : splitValue(option);
  if (!first) return option;
  const image = quoted ? stringUrl(first) : imageSpecified(first);
  // a resolution is said where none was, `1x`, before a `type()`, and a
  // calculation of one simplified
  const resolution = rest
    .filter((w) => !/^type\(/i.test(w))
    .map((w) =>
      MATH.test(w) ? (specifiedMath('image-resolution', w) ?? w) : w,
    );
  const types = rest.filter((w) => /^type\(/i.test(w)).map(typeWord);
  return [image, ...(resolution.length ? resolution : ['1x']), ...types].join(
    ' ',
  );
}

/** One image as `el.style` keeps it: a gradient canonical
 *  (`gradientText`), `-webkit-image-set()` as the `image-set()` it is an
 *  alias of, and anything else as written. */
function imageSpecified(text: string): string {
  const open = text.indexOf('(');
  if (open <= 0 || !text.endsWith(')')) return text;
  const name = text.slice(0, open).toLowerCase();
  // a `url()`'s request URL modifiers in the grammar's order (CSS Values
  // 5, 4.5.1.3)
  if (name === 'url') {
    const modified = parseModifiedUrl(text);
    return modified
      ? modifiedUrlText(modified.url ?? '', modified.modifiers)
      : text;
  }
  const args = splitCommas(text.slice(open + 1, -1)).map((a) => a.trim());
  if (name === 'image-set' || name === '-webkit-image-set') {
    return `image-set(${args.map(imageSetOptionSpecified).join(', ')})`;
  }
  if (KIND.test(name)) return gradientText(name, args, SPECIFIED) ?? text;
  if (name === 'cross-fade')
    return `cross-fade(${args.map(fadeText).join(', ')})`;
  if (name === 'image' && args.length === 1) {
    return `image(${colourSpecified(args[0]) ?? args[0]})`;
  }
  // and a `paint()` its painter's name and what it is handed
  if (name === 'paint') return `paint(${args.join(', ')})`;
  return text;
}

/** One of a `cross-fade()`'s images as `el.style` keeps it: the image,
 *  then its percentage (CSS Images 4, 2.6). */
function fadeText(arg: string): string {
  const words = splitValue(arg);
  const amounts = words.filter((w) => MATH.test(w) || DIMENSION.test(w));
  const images = words.filter((w) => !amounts.includes(w));
  if (images.length !== 1 || amounts.length > 1) return arg;
  const [image] = images;
  const text =
    /^[a-z-]+\(/i.test(image) &&
    !/^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i.test(image)
      ? imageSpecified(image)
      : (colourSpecified(image) ?? image);
  return [text, ...amounts].join(' ');
}

/** Whether an `image-set()`'s options' resolutions that are math
 *  functions come to resolutions: `calc(3 * 4)` is a number, and the
 *  declaration goes (CSS Images 4, 2.4). True of any other image. */
export function imageSetResolutionsOk(text: string): boolean {
  const open = text.indexOf('(');
  if (open <= 0 || !/^(?:-webkit-)?image-set\(/i.test(text)) return true;
  for (const option of splitCommas(text.slice(open + 1, -1))) {
    for (const word of splitValue(option.trim()).slice(1)) {
      if (MATH.test(word) && specifiedMath('image-resolution', word) === null) {
        return false;
      }
    }
  }
  return true;
}

/** `background-image` as `el.style` keeps it, a layer at a time
 *  (`imageSpecified`). */
export function backgroundImageSpecified(value: string): string {
  return splitCommas(value)
    .map((layer) => imageSpecified(layer.trim()))
    .join(', ');
}
