// SVG's properties as a page's CSSOM reads them (SVG 2, 6, 9, 13 and 15,
// and CSS Masking 1): `fill`, `stroke` and their kin, the geometry
// properties `cx` to `ry`, `stop-color`, the markers and the rendering
// hints. What draws a drawing reads them otherwise (`shapes.ts`, and the
// attributes `SvgView` reads); this is what `el.style` keeps of one and what
// `getComputedStyle` answers for it, for every element, a `<div>` as much as
// a `<circle>`, since each applies to some element and is inherited or not
// whatever it is on.
//
// Each property is its grammar, which says what text a declaration keeps
// (`specified`) or that the declaration is none; its initial value; whether
// it is inherited; and what its computed value reads as (`computed`), its
// lengths in pixels where they are absolute or relative to the font, a
// percentage as it is, and its colours as `rgb()`. Every answer is
// Chromium's, which WPT's `svg/*/parsing` tests hold it to.
import { serializeMath } from './calc-tree.js';
import { colorValid } from './color-syntax.js';
import { mathNumber } from './math.js';
import { pathSegments, pathText } from './shape-outside.js';
import { parseAlpha, parseColor, parseLength } from './values.js';
import type { UnitContext } from './values.js';
import {
  colorFormText,
  isModernColor,
  mixInOklab,
  rgbaOf,
  rgbaUnclipped,
  specifiedColorText,
} from './color.js';

/** What a computed value is worked out against: the element's font size and
 *  the root's, the viewport, in CSS pixels, and its `color`, already
 *  computed, for `currentcolor`. */
export interface SvgUnits {
  /** A relative URL resolved, as a computed `url()` is. */
  url(url: string): string;
  em: number;
  rem: number;
  vw: number;
  vh: number;
  ex: () => number;
  ch: () => number;
  color: string;
  /** A colour as `getComputedStyle` writes one (`cssomColor`). */
  colorText(value: string): string;
  /** A colour in the element's colour scheme: the system colours in it and
   *  the `light-dark()`s (`Cascade.inScheme`). */
  inScheme(value: string): string;
}

export interface SvgProperty {
  inherited: boolean;
  /** The initial value as it computes. */
  initial: string;
  /** A declaration's value as `el.style` keeps it, or null where it is no
   *  value of the property. */
  specified(value: string): string | null;
  /** A value `specified` kept, as `getComputedStyle` reads it. */
  computed(specified: string, units: SvgUnits): string;
  /** An attribute of the same name on an element this applies to is a
   *  declaration of it (SVG 2, 6.6): what it takes, which may be more than
   *  the property does, a bare number for a length. */
  attribute?(value: string): string | null;
  /** How an animation runs it (`animateSvgValue`); discretely, at the
   *  half-way point, where it says nothing. */
  kind?: SvgKind;
}

/** How a property's computed values run between two (Web Animations 1,
 *  5.3.3, by each property's animation type): an opacity's number, clamped
 *  to 0 and 1; a colour; a paint, which runs as a colour where both ends
 *  are one; a length or a percentage, one that is never under nought; a
 *  number; a dash array, a repeatable list; and a path's data. */
export type SvgKind =
  | 'alpha'
  | 'color'
  | 'paint'
  | 'length'
  | 'positive-length'
  | 'number'
  | 'dasharray'
  | 'path';

/** A number as CSS writes it: as short as it goes, `-0` as `0`. */
const numberText = (n: number): string => {
  const r = Number(n.toPrecision(6));
  return Object.is(r, -0) ? '0' : String(r);
};
/** Computed pixels as `getComputedStyle` writes them: six significant
 *  digits, and past a million, where those would drop whole pixels, to
 *  three places. */
const pxText = (n: number): string => {
  if (Math.abs(n) < 1e6) return `${Math.abs(n) < 1e-6 ? 0 : numberText(n)}px`;
  return `${Math.round(n * 1000) / 1000}px`;
};
const NUMBER = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i;
const DIMENSION = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)(%|[a-z]+)$/i;
const LENGTH_UNITS = new Set([
  'px',
  'em',
  'ex',
  'ch',
  'rem',
  'cap',
  'ic',
  'lh',
  'rlh',
  'rex',
  'rcap',
  'rch',
  'ric',
  'vw',
  'vh',
  'vi',
  'vb',
  'vmin',
  'vmax',
  'svw',
  'svh',
  'lvw',
  'lvh',
  'dvw',
  'dvh',
  'cqw',
  'cqh',
  'cqi',
  'cqb',
  'cqmin',
  'cqmax',
  'cm',
  'mm',
  'q',
  'in',
  'pt',
  'pc',
]);
const MATH = /^(?:calc(?:-mix)?|min|max|clamp)\(/i;
/** What a length is checked against where its value does not matter. */
const CHECK: UnitContext = { em: 16, rem: 16, vw: 1, vh: 1, scale: 1 };

/** A `<length-percentage>`, and a `<number>` where `numbers` lets one in,
 *  as a declaration keeps it; null for anything else. */
function lengthPercentage(
  value: string,
  numbers: boolean,
  positive: boolean,
): string | null {
  const v = value.trim();
  if (NUMBER.test(v)) {
    const n = Number(v);
    if (positive && n < 0) return null;
    if (numbers) return numberText(n);
    return n === 0 ? '0px' : null;
  }
  const m = DIMENSION.exec(v);
  if (m) {
    const n = Number(m[1]);
    const unit = m[2].toLowerCase();
    if (unit !== '%' && !LENGTH_UNITS.has(unit)) return null;
    if (positive && n < 0) return null;
    return numberText(n) + unit;
  }
  if (MATH.test(v)) {
    const out = serializeMath(v);
    if (!out) return null;
    // a calculation is a length, a percentage or a number, and only some
    // of those are taken: a number added to a length is none of them
    if (/^calc\([^a-z%]*\)$/i.test(out)) return numbers ? out : null;
    return parseLength(v, CHECK) === null ? null : out;
  }
  return null;
}

/** What a length is read against, in CSS pixels. */
const unitsContext = (units: SvgUnits): UnitContext => ({
  em: units.em,
  rem: units.rem,
  vw: units.vw,
  vh: units.vh,
  scale: 1,
  ex: units.ex,
  ch: units.ch,
});

/** A length's computed text: pixels where it is absolute or relative to
 *  the font, a percentage, and `calc()` of the two, as Chromium reads it. */
function lengthComputed(text: string, units: SvgUnits): string {
  if (text === 'auto' || text === 'none') return text;
  if (NUMBER.test(text)) return pxText(Number(text));
  const ctx = unitsContext(units);
  // a calculation with no unit in it is a number of pixels
  const plain = /^calc\(\s*([^a-z%()]*)\)$/i.exec(text);
  if (plain && NUMBER.test(plain[1].trim())) {
    return pxText(Number(plain[1].trim()));
  }
  const len = parseLength(text, ctx, true);
  if (typeof len === 'number') return pxText(len);
  if (len && typeof len === 'object' && !len.of) {
    const pct = `${numberText(len.pct)}%`;
    if (!len.px) return pct;
    const sign = len.px < 0 ? '-' : '+';
    return `calc(${pct} ${sign} ${pxText(Math.abs(len.px))})`;
  }
  return text;
}
/** A non-negative length is clamped where a calculation takes it under
 *  nought (CSS Values 4, 10.12). */
const clampedComputed = (text: string, units: SvgUnits): string => {
  const out = lengthComputed(text, units);
  return out.replace(/^-[\d.]+(px|%)$/, '0$1');
};

/** One of a set of keywords, as written in lower case. */
const keyword =
  (...words: string[]) =>
  (value: string): string | null => {
    const v = value.trim().toLowerCase();
    return words.includes(v) ? v : null;
  };
const asIs = (specified: string): string => specified;

/** A `url()` as it computes: absolute, but for a fragment of the document's
 *  own, which stays one (CSS Values 4, 4.5.1). */
function urlComputed(specified: string, units: SvgUnits): string {
  const m = /^url\("((?:[^"\\]|\\.)*)"\)$/.exec(specified);
  if (!m || m[1].startsWith('#')) return specified;
  const url = units.url(m[1].replace(/\\(.)/g, '$1'));
  return `url("${url.replace(/(["\\])/g, '\\$1')}")`;
}
/** A `url()` as a declaration keeps one: quoted. */
function urlOf(value: string): string | null {
  const m = /^url\(\s*(?:"([^"]*)"|'([^']*)'|([^"'()\s]*))\s*\)$/i.exec(value);
  if (!m) return null;
  const url = m[1] ?? m[2] ?? m[3] ?? '';
  return `url("${url.replace(/(["\\])/g, '\\$1')}")`;
}
/** A value's parts: what is in parentheses stays together. */
function partsOf(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let word = '';
  for (const c of value.trim()) {
    if (c === '(') depth += 1;
    if (c === ')') depth -= 1;
    if (/\s/.test(c) && depth === 0) {
      if (word) out.push(word);
      word = '';
    } else word += c;
  }
  if (word) out.push(word);
  return out;
}

/** A `<paint>` (SVG 2, 13.2): `none`, a colour, `context-fill`,
 *  `context-stroke`, or a `url()` with a fallback of `none` or a colour. */
function paint(value: string): string | null {
  const parts = partsOf(value);
  if (parts.length === 1) {
    const word = parts[0].toLowerCase();
    if (
      word === 'none' ||
      word === 'context-fill' ||
      word === 'context-stroke'
    ) {
      return word;
    }
    return urlOf(parts[0]) ?? color(parts[0]);
  }
  if (parts.length === 2) {
    const url = urlOf(parts[0]);
    if (!url) return null;
    const fallback =
      parts[1].toLowerCase() === 'none' ? 'none' : color(parts[1]);
    return fallback ? `${url} ${fallback}` : null;
  }
  return null;
}
function paintComputed(specified: string, units: SvgUnits): string {
  const parts = partsOf(specified);
  const one = (part: string): string =>
    /^(none|context-fill|context-stroke)$/.test(part)
      ? part
      : part.startsWith('url(')
        ? urlComputed(part, units)
        : colorComputed(part, units);
  return parts.map(one).join(' ');
}
function colorComputed(written: string, units: SvgUnits): string {
  const value = units.inScheme(written);
  // a colour in a space of its own keeps it, as every colour property's
  // computed value does (CSS Color 4, 15.1)
  if (isModernColor(value)) return colorFormText(value) ?? value;
  const parsed =
    value.toLowerCase() === 'currentcolor' ? units.color : parseColor(value);
  return parsed ? units.colorText(parsed) : value;
}
/** A `<color>` as a declaration keeps it, as Chromium does: a name as it
 *  is, in lower case, `currentcolor`, a hexadecimal colour as `rgb()`, and
 *  a function in its canonical form. */
function color(value: string): string | null {
  const v = value.trim();
  const word = v.toLowerCase();
  if (word === 'currentcolor') return 'currentcolor';
  if (/^[a-z-]+$/.test(word)) {
    // a system colour is a keyword of its own, whatever scheme it is read in
    return parseColor(word) !== null || colorValid(word) === true ? word : null;
  }
  // a hexadecimal colour and the legacy functions are `rgb()` (CSS Color 4,
  // 15.1), the rest canonical in their own form
  // but a relative one is a colour of its own space
  if (v.startsWith('#') || /^(?:rgba?|hsla?|hwb)\(\s*(?!from\b)/i.test(v)) {
    const rgba = parseColor(v) === null ? null : rgbaOf(v);
    if (!rgba) return null;
    const [r, g, b] = rgba.slice(0, 3).map((c) => Math.round(c * 255));
    const a = rgba[3];
    return a >= 1
      ? `rgb(${r}, ${g}, ${b})`
      : `rgba(${r}, ${g}, ${b}, ${numberText(Math.round(a * 1000) / 1000)})`;
  }
  // one a scheme has a say in is as it was written
  return (
    specifiedColorText(v) ??
    (parseColor(v) !== null || colorValid(v) === true ? v : null)
  );
}

/** A `<number>` or a `<percentage>` the opacities take (CSS Color 4,
 *  4.1), kept as a number: `50%` is `0.5`. */
function alpha(value: string): string | null {
  const v = value.trim();
  if (NUMBER.test(v)) return numberText(Number(v));
  const m = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)%$/i.exec(v);
  if (m) return numberText(Number(m[1]) / 100);
  if (MATH.test(v)) return serializeMath(v);
  return null;
}
const alphaComputed = (specified: string, units: SvgUnits): string => {
  // a calculation may hold a percentage and a length of the element's
  // both, `calc(50% * sign(10em - 1px))`
  const n =
    numberIn(specified, units) ??
    parseAlpha(specified, (token) => {
      const px = parseLength(token, unitsContext(units), true);
      return typeof px === 'number' ? px : null;
    });
  return n === null ? specified : numberText(Math.min(1, Math.max(0, n)));
};

/** What a specified `<number>` comes to: a calculation's own, or one a
 *  length of the element's decides (`sign(1em - 1px)`), read as so many
 *  pixels. Null where nothing here says. */
function numberIn(specified: string, units: SvgUnits): number | null {
  const plain = /^calc\((.*)\)$/i.exec(specified)?.[1] ?? specified;
  const pct = plain.endsWith('%');
  const n = Number(pct ? plain.slice(0, -1) : plain);
  if (Number.isFinite(n)) return pct ? n / 100 : n;
  const px = /^(-?[\d.]+)px$/.exec(
    lengthComputed(`calc(${specified} * 1px)`, units),
  );
  return px && Number(px[1]);
}

/** `paint-order` (SVG 2, 13.6), in its shortest form: what is left of the
 *  three after those written is in their usual order, so a word is left
 *  off where the order is that one. */
function paintOrder(value: string): string | null {
  const words = value.trim().toLowerCase().split(/\s+/);
  if (words.length === 1 && words[0] === 'normal') return 'normal';
  const all = ['fill', 'stroke', 'markers'];
  if (
    !words.length ||
    words.some((w) => !all.includes(w)) ||
    new Set(words).size !== words.length
  ) {
    return null;
  }
  const order = [...words, ...all.filter((w) => !words.includes(w))];
  // the order each word's absence would give, after the ones before it
  for (let n = 1; n <= 3; n += 1) {
    const head = order.slice(0, n);
    const rest = all.filter((w) => !head.includes(w));
    if (order.slice(n).join(' ') === rest.join(' ')) return head.join(' ');
  }
  return order.join(' ');
}

/** `stroke-dasharray` (SVG 2, 13.5.6): `none`, or lengths, percentages and
 *  numbers, kept apart by commas. */
function dashArray(value: string): string | null {
  const v = value.trim();
  if (v.toLowerCase() === 'none') return 'none';
  if (/,\s*$|^\s*,|,\s*,/.test(v)) return null;
  const items = partsOf(v.replace(/,/g, ' , ')).filter((part) => part !== ',');
  if (!items.length) return null;
  const out: string[] = [];
  for (const item of items) {
    const one = lengthPercentage(item, true, true);
    if (one === null) return null;
    out.push(one);
  }
  return out.join(', ');
}

const lengthProperty = (
  initial: string,
  inherited: boolean,
  opts: { positive?: boolean; auto?: boolean; numbers?: boolean } = {},
): SvgProperty => ({
  inherited,
  initial,
  specified: (value) => {
    if (opts.auto && value.trim().toLowerCase() === 'auto') return 'auto';
    return lengthPercentage(value, !!opts.numbers, !!opts.positive);
  },
  computed: opts.positive ? clampedComputed : lengthComputed,
  kind: opts.positive ? 'positive-length' : 'length',
  // an attribute takes a bare number for a length in user units
  attribute: (value) => {
    if (opts.auto && value.trim().toLowerCase() === 'auto') return 'auto';
    return lengthPercentage(value, true, !!opts.positive);
  },
});
const pathLengths = lengthProperty('0px', false, { positive: true });
const keywordProperty = (
  inherited: boolean,
  ...words: string[]
): SvgProperty => ({
  inherited,
  initial: words[0],
  specified: keyword(...words),
  computed: asIs,
});
const alphaProperty = (inherited: boolean): SvgProperty => ({
  inherited,
  initial: '1',
  specified: alpha,
  computed: alphaComputed,
  kind: 'alpha',
});
const colorProperty = (initial: string, inherited: boolean): SvgProperty => ({
  inherited,
  initial,
  specified: color,
  computed: colorComputed,
  kind: 'color',
});
const marker: SvgProperty = {
  inherited: true,
  initial: 'none',
  specified: (value) =>
    value.trim().toLowerCase() === 'none' ? 'none' : urlOf(value.trim()),
  computed: (specified, units) =>
    specified === 'none' ? 'none' : urlComputed(specified, units),
};

/** Each of SVG's properties this answers for, by name. */
export const SVG_PROPERTIES: Readonly<Record<string, SvgProperty>> = {
  fill: {
    inherited: true,
    initial: 'rgb(0, 0, 0)',
    specified: paint,
    computed: paintComputed,
    kind: 'paint',
  },
  'fill-opacity': alphaProperty(true),
  'fill-rule': keywordProperty(true, 'nonzero', 'evenodd'),
  stroke: {
    inherited: true,
    initial: 'none',
    specified: paint,
    computed: paintComputed,
    kind: 'paint',
  },
  'stroke-opacity': alphaProperty(true),
  'stroke-width': {
    ...lengthProperty('1px', true, { numbers: true, positive: true }),
  },
  'stroke-linecap': keywordProperty(true, 'butt', 'round', 'square'),
  'stroke-linejoin': keywordProperty(
    true,
    'miter',
    'miter-clip',
    'round',
    'bevel',
    'arcs',
  ),
  'stroke-miterlimit': {
    inherited: true,
    initial: '4',
    specified: (value) => {
      const v = value.trim();
      if (NUMBER.test(v)) return Number(v) < 0 ? null : numberText(Number(v));
      return MATH.test(v) ? (mathNumber(v) ?? null) : null;
    },
    // a calculation below nought comes to nought, as any does that its
    // property's range leaves out (CSS Values 4, 10.12)
    computed: (specified, units) => {
      const n = numberIn(specified, units);
      return n === null ? specified : numberText(Math.max(0, n));
    },
    kind: 'number',
  },
  'stroke-dasharray': {
    inherited: true,
    initial: 'none',
    specified: dashArray,
    computed: (specified, units) =>
      specified === 'none'
        ? 'none'
        : specified
            .split(', ')
            .map((item) => clampedComputed(item, units))
            .join(', '),
    kind: 'dasharray',
  },
  'stroke-dashoffset': lengthProperty('0px', true, { numbers: true }),
  'paint-order': {
    inherited: true,
    initial: 'normal',
    specified: paintOrder,
    computed: asIs,
  },
  'marker-start': marker,
  'marker-mid': marker,
  'marker-end': marker,
  'stop-color': colorProperty('rgb(0, 0, 0)', false),
  'stop-opacity': alphaProperty(false),
  'flood-color': colorProperty('rgb(0, 0, 0)', false),
  'flood-opacity': alphaProperty(false),
  'lighting-color': colorProperty('rgb(255, 255, 255)', false),
  'clip-rule': keywordProperty(true, 'nonzero', 'evenodd'),
  'color-interpolation': keywordProperty(true, 'srgb', 'auto', 'linearrgb'),
  'color-interpolation-filters': keywordProperty(
    true,
    'linearrgb',
    'auto',
    'srgb',
  ),
  'shape-rendering': keywordProperty(
    true,
    'auto',
    'optimizespeed',
    'crispedges',
    'geometricprecision',
  ),
  'text-rendering': keywordProperty(
    true,
    'auto',
    'optimizespeed',
    'optimizelegibility',
    'geometricprecision',
  ),
  'image-rendering': keywordProperty(
    true,
    'auto',
    'optimizespeed',
    'optimizequality',
    'smooth',
    'high-quality',
    'crisp-edges',
    'pixelated',
  ),
  'text-anchor': keywordProperty(true, 'start', 'middle', 'end'),
  'vector-effect': keywordProperty(false, 'none', 'non-scaling-stroke'),
  'mask-type': keywordProperty(false, 'luminance', 'alpha'),
  'buffered-rendering': keywordProperty(true, 'auto', 'dynamic', 'static'),
  // the property SVG 1.1 turned a vertical line's glyphs by, which CSS
  // Writing Modes 4, 9.1 keeps for its presentation attribute: `auto` or a
  // quarter turn, a bare number in degrees. Chromium has none, so this is
  // WebKit's reading of it
  'glyph-orientation-vertical': {
    inherited: true,
    initial: 'auto',
    specified(value) {
      const v = value.trim().toLowerCase();
      if (v === 'auto') return v;
      const m = /^(0|90)(?:deg)?$/.exec(v);
      return m ? `${m[1]}deg` : null;
    },
    computed: (specified) => specified,
  },
  cx: lengthProperty('0px', false),
  cy: lengthProperty('0px', false),
  x: lengthProperty('0px', false),
  y: lengthProperty('0px', false),
  r: lengthProperty('0px', false, { positive: true }),
  rx: lengthProperty('auto', false, { positive: true, auto: true }),
  ry: lengthProperty('auto', false, { positive: true, auto: true }),
  // how long a shape's outline is taken to be, which its dashes are of and
  // what the `pathLength` attribute presents (svgwg#773, WPT's
  // svg/path/parsing): `none` or a length, and no percentage
  'path-length': {
    ...pathLengths,
    initial: 'none',
    specified: (value) =>
      /^none$/i.test(value.trim())
        ? 'none'
        : value.includes('%')
          ? null
          : pathLengths.specified(value),
    computed: (said, units) =>
      said === 'none' ? said : pathLengths.computed(said, units),
  },
  // a path's geometry (SVG 2, 9.3.2): `path()` of the data, as Chromium
  // writes it, a command and each of its numbers apart by a space
  d: {
    inherited: false,
    initial: 'none',
    specified(value) {
      const v = value.trim();
      if (/^none$/i.test(v)) return 'none';
      const m = /^path\(\s*(["'])([^]*)\1\s*\)$/i.exec(v);
      if (!m) return null;
      const text = pathDataText(m[2], false);
      return text === null ? null : text ? `path("${text}")` : 'none';
    },
    // every command absolute, which is what an animation runs between too
    // (CSS Shapes 1, 4.1; WPT's svg/path/property/serialization.svg)
    computed(specified) {
      const m = /^path\("([^"]*)"\)$/.exec(specified);
      const segs = m && pathSegments(m[1]);
      return segs ? `path("${pathText(segs, true)}")` : specified;
    },
    kind: 'path',
    attribute(value) {
      // what is path data up to its first error is drawn (SVG 2, 9.5.4)
      const text = pathDataText(value, true);
      return text ? `path("${text}")` : 'none';
    },
  },
};

/** How many numbers each path command takes. */
const PATH_ARGS: Record<string, number> = {
  M: 2,
  L: 2,
  H: 1,
  V: 1,
  C: 6,
  S: 4,
  Q: 4,
  T: 2,
  A: 7,
  Z: 0,
};
/** A number of path data's, which `23.` is not (`path-data.ts`). */
const PATH_NUMBER = /[-+]?(?:\d*\.\d+|\d+(?![\d.]))(?:[eE][-+]?\d+)?/y;
/** Path data written as Chromium writes a specified `d`: every command
 *  spelled out, a repeated one too, `Z` for either close, and numbers to six
 *  figures. Null where it is not path data, or, with `prefix`, the data up
 *  to the first error. */
export function pathDataText(text: string, prefix: boolean): string | null {
  const out: string[] = [];
  let i = 0;
  const n = text.length;
  const space = (): void => {
    while (i < n && /[\s,]/.test(text[i])) i++;
  };
  const read = (flag: boolean): number | null => {
    space();
    if (flag) {
      if (text[i] === '0' || text[i] === '1') return +text[i++];
      return null;
    }
    PATH_NUMBER.lastIndex = i;
    const m = PATH_NUMBER.exec(text);
    if (!m) return null;
    i += m[0].length;
    return +m[0];
  };
  const fail = (): string | null => (prefix ? out.join(' ') : null);
  space();
  let cmd = '';
  while (i < n) {
    const ch = text[i];
    if (/[A-Za-z]/.test(ch)) {
      if (!(ch.toUpperCase() in PATH_ARGS)) return fail();
      if (!out.length && ch !== 'M' && ch !== 'm') return fail();
      cmd = ch;
      i++;
    } else if (!cmd || cmd === 'Z' || cmd === 'z') return fail();
    const up = cmd.toUpperCase();
    const args: string[] = [];
    for (let k = 0; k < PATH_ARGS[up]; k++) {
      const v = read(up === 'A' && (k === 3 || k === 4));
      if (v === null) return fail();
      args.push(numberText(v));
    }
    out.push(up === 'Z' ? 'Z' : [cmd, ...args].join(' '));
    if (cmd === 'M') cmd = 'L';
    else if (cmd === 'm') cmd = 'l';
    space();
  }
  return out.join(' ');
}

/** The shapes a `pathLength` measures. */
const PATHS = new Set([
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
]);

/** Which of the geometry properties an element's attribute stands for
 *  (SVG 2, 9.4): `cx` on a circle or an ellipse, `x` on a rectangle, an
 *  image, a `<foreignObject>`, an `<svg>` or a `<use>`. */
const GEOMETRY_ON: Record<string, ReadonlySet<string>> = {
  cx: new Set(['circle', 'ellipse']),
  cy: new Set(['circle', 'ellipse']),
  r: new Set(['circle']),
  rx: new Set(['rect', 'ellipse']),
  ry: new Set(['rect', 'ellipse']),
  x: new Set(['rect', 'image', 'foreignobject', 'svg', 'use', 'symbol']),
  y: new Set(['rect', 'image', 'foreignobject', 'svg', 'use', 'symbol']),
  d: new Set(['path']),
  'path-length': PATHS,
};

/** Each of an element's attributes by the property it presents, where that
 *  goes by another name. */
export const presentedAs = (attribute: string): string =>
  attribute === 'pathLength' ? 'path-length' : attribute;

/** Whether an SVG element's attribute of a property's name is a
 *  declaration of it: every presentation attribute but the geometry
 *  properties', which are each on the elements they size. */
export function presentsProperty(tag: string, prop: string): boolean {
  const on = GEOMETRY_ON[prop];
  if (on) return on.has(tag.toLowerCase());
  // an animation element's `fill` says what it holds at its end, and is no
  // paint of it (SVG 2, 6.6)
  if (prop === 'fill' && ANIMATIONS.has(tag.toLowerCase())) return false;
  return prop in SVG_PROPERTIES;
}

/** The animation elements, whose `fill` is SMIL's (`presentsProperty`). */
const ANIMATIONS = new Set([
  'animate',
  'animatemotion',
  'animatetransform',
  'set',
]);

/** The `marker` shorthand's three, each its value. */
export const MARKER_LONGHANDS = ['marker-start', 'marker-mid', 'marker-end'];

/** How a frame's value composites onto what is under it (Web Animations 1,
 *  5.4.4). */
export type SvgComposite = 'replace' | 'add' | 'accumulate';

/** A computed length as an animation runs it: its percentage and its
 *  pixels, from `lengthComputed`'s text; null for anything else. */
function lengthParts(text: string): { pct: number; px: number } | null {
  const t = text.trim();
  let m = /^([^%a-z]+)px$/i.exec(t);
  if (m && NUMBER.test(m[1])) return { pct: 0, px: Number(m[1]) };
  m = /^([^%a-z]+)%$/i.exec(t);
  if (m && NUMBER.test(m[1])) return { pct: Number(m[1]), px: NaN };
  m = /^calc\(\s*([^%\s]+)%\s*([+-])\s*([^a-z\s]+)px\s*\)$/i.exec(t);
  if (m && NUMBER.test(m[1]) && NUMBER.test(m[3])) {
    const px = Number(m[3]);
    return { pct: Number(m[1]), px: m[2] === '-' ? -px : px };
  }
  return null;
}
/** A length's parts as `lengthComputed` writes them: a percentage alone
 *  where it has no pixels (`NaN`, and so is one), else pixels where it has
 *  no percentage. */
function lengthText(pct: number, px: number): string {
  if (Number.isNaN(px)) return `${numberText(pct)}%`;
  if (!pct) return pxText(px);
  const sign = px < 0 ? '-' : '+';
  return `calc(${numberText(pct)}% ${sign} ${pxText(Math.abs(px))})`;
}
const lengthAdd = (
  a: { pct: number; px: number },
  b: { pct: number; px: number },
): { pct: number; px: number } => ({
  pct: a.pct + b.pct,
  px:
    Number.isNaN(a.px) && Number.isNaN(b.px)
      ? NaN
      : (Number.isNaN(a.px) ? 0 : a.px) + (Number.isNaN(b.px) ? 0 : b.px),
});
function lengthMix(
  a: { pct: number; px: number },
  b: { pct: number; px: number },
  q: number,
  positive: boolean,
): string {
  let pct = a.pct + (b.pct - a.pct) * q;
  const ax = Number.isNaN(a.px) ? 0 : a.px;
  const bx = Number.isNaN(b.px) ? 0 : b.px;
  const noPx = Number.isNaN(a.px) && Number.isNaN(b.px);
  let px = noPx ? NaN : ax + (bx - ax) * q;
  // one that is never under nought is clamped there (CSS Values 4, 10.12)
  if (positive && noPx) pct = Math.max(0, pct);
  else if (positive && !pct) px = Math.max(0, px);
  return lengthText(pct, px);
}

/** A path's data, from `d`'s computed text: its commands and numbers, or
 *  null where it is `none`. */
function pathTokens(text: string): (string | number)[] | null {
  const m = /^path\("([^"]*)"\)$/.exec(text.trim());
  if (!m) return null;
  return m[1]
    .split(' ')
    .filter(Boolean)
    .map((t) => (/^[A-Za-z]$/.test(t) ? t : Number(t)));
}

/** The least common multiple of two lengths of a list. */
function lcm(a: number, b: number): number {
  const gcd = (x: number, y: number): number => (y ? gcd(y, x % y) : x);
  return (a * b) / gcd(a, b);
}

/**
 * An SVG property's value where an animation is, as `getComputedStyle`
 * reads it (Web Animations 1, 5.3.3 and 5.4.4): `a` and `b` the computed
 * values of the frames around its progress `q` — `under`, the value under
 * the animation, where a frame leaves the property out — each added onto
 * `under` where its frame adds or accumulates, and the two interpolated as
 * the property's kind runs. What cannot run goes over at the half-way
 * point, and what does not add replaces what is under it. `colorText`
 * writes a colour as `getComputedStyle` does.
 */
export function animateSvgValue(
  name: string,
  under: string,
  a: string,
  aMode: SvgComposite,
  b: string,
  bMode: SvgComposite,
  q: number,
  colorText: (value: string) => string,
): string {
  const kind = SVG_PROPERTIES[name]?.kind;
  const over = (): string => (q < 0.5 ? a : b);
  switch (kind) {
    case 'alpha':
    case 'number': {
      const num = (t: string): number | null => {
        const n = Number(/^calc\((.*)\)$/i.exec(t)?.[1] ?? t);
        return t.trim() && Number.isFinite(n) ? n : null;
      };
      const u = num(under);
      let x = num(a);
      let y = num(b);
      if (x === null || y === null) return over();
      if (aMode !== 'replace' && u !== null) x += u;
      if (bMode !== 'replace' && u !== null) y += u;
      const v = x + (y - x) * q;
      return numberText(kind === 'alpha' ? Math.min(1, Math.max(0, v)) : v);
    }
    case 'color':
    case 'paint': {
      const u = rgbaUnclipped(under);
      const end = (t: string, mode: SvgComposite) => {
        const c = /^(?:url\(|none$|context-)/.test(t) ? null : rgbaUnclipped(t);
        if (!c || mode === 'replace' || !u) return c;
        // added premultiplied, and left past the gamut until interpolated
        const alpha = Math.min(1, c[3] + u[3]);
        if (!(alpha > 0)) return [0, 0, 0, 0] as typeof c;
        const sum = (i: number): number => (c[i] * c[3] + u[i] * u[3]) / alpha;
        return [sum(0), sum(1), sum(2), alpha] as typeof c;
      };
      const x = end(a, aMode);
      const y = end(b, bMode);
      if (!x || !y) return over();
      // in Oklab where either end is no legacy sRGB colour, and an
      // `oklab()` it comes to (CSS Color 4, 12.4)
      if (
        aMode === 'replace' &&
        bMode === 'replace' &&
        (isModernColor(a) || isModernColor(b))
      ) {
        const mixed = mixInOklab(a, b, q);
        if (mixed) return colorFormText(mixed) ?? mixed;
      }
      // premultiplied, as a colour is interpolated (CSS Color 4, 12.3)
      const alpha = x[3] + (y[3] - x[3]) * q;
      if (!(alpha > 0)) return colorText('rgba(0, 0, 0, 0)');
      const channel = (i: number): number => {
        const v = (x[i] * x[3] + (y[i] * y[3] - x[i] * x[3]) * q) / alpha;
        return Math.round(Math.min(1, Math.max(0, v)) * 255);
      };
      const al = Math.min(1, Math.max(0, alpha));
      return colorText(
        al >= 1
          ? `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`
          : `rgba(${channel(0)}, ${channel(1)}, ${channel(2)}, ${al})`,
      );
    }
    case 'length':
    case 'positive-length': {
      const u = lengthParts(under);
      let x = lengthParts(a);
      let y = lengthParts(b);
      if (!x || !y) return over();
      if (aMode !== 'replace' && u) x = lengthAdd(x, u);
      if (bMode !== 'replace' && u) y = lengthAdd(y, u);
      return lengthMix(x, y, q, kind === 'positive-length');
    }
    case 'dasharray': {
      // a repeatable list, each repeated to the length both divide (SVG 2,
      // 13.5.6), which nothing adds onto
      if (a === 'none' || b === 'none') return over();
      const xs = a.split(', ').map(lengthParts);
      const ys = b.split(', ').map(lengthParts);
      if (xs.some((x) => !x) || ys.some((y) => !y)) return over();
      const n = lcm(xs.length, ys.length);
      const out: string[] = [];
      for (let i = 0; i < n; i += 1) {
        out.push(lengthMix(xs[i % xs.length]!, ys[i % ys.length]!, q, true));
      }
      return out.join(', ');
    }
    case 'path': {
      // the same commands, each number run and an arc's flags as numbers,
      // one past 0 being set (SVG 2, 9.3.2)
      const xs = pathTokens(a);
      const ys = pathTokens(b);
      if (!xs || !ys || xs.length !== ys.length) return over();
      const out: string[] = [];
      let cmd = '';
      let arg = 0;
      for (let i = 0; i < xs.length; i += 1) {
        const x = xs[i];
        const y = ys[i];
        if (typeof x === 'string' || typeof y === 'string') {
          if (x !== y) return over();
          cmd = (x as string).toUpperCase();
          arg = 0;
          out.push(x as string);
          continue;
        }
        const flag = cmd === 'A' && (arg % 7 === 3 || arg % 7 === 4);
        arg += 1;
        const at = x + (y - x) * q;
        out.push(numberText(flag ? (at > 0 ? 1 : 0) : at));
      }
      return `path("${out.join(' ')}")`;
    }
    default:
      return over();
  }
}

/** The frames of an SVG property around an animation's progress, as the
 *  cascade found them in working out a style (`_animatedDeclarations`):
 *  each frame's value as written, or null where the animation makes the
 *  frame of what is under it, how it composites, and how far between the
 *  two the animation is, eased. No computed style keeps an SVG property,
 *  so what the frames come to is worked out where the property is read
 *  (`HtmlViewNode.svgComputed`), against the element's parent and units as
 *  they are then. */
export interface SvgStep {
  prop: string;
  from: string | null;
  fromMode: SvgComposite;
  to: string | null;
  toMode: SvgComposite;
  q: number;
}

const SVG_STEPS = new WeakMap<object, readonly SvgStep[]>();

/** The SVG properties an element's animations set, by the style they were
 *  worked out in, which is the element's alone (`sharedStyleFor`). */
export function noteSvgSteps(style: object, steps: readonly SvgStep[]): void {
  SVG_STEPS.set(style, steps);
}

export function svgStepsOf(style: object): readonly SvgStep[] | null {
  return SVG_STEPS.get(style) ?? null;
}
