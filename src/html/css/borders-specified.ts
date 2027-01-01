// The borders' properties as `el.style` keeps them (CSS Backgrounds 3, 3 and
// 5; CSSOM 6.7): each longhand's value in its canonical form, or none for
// what is no value of it; each shorthand — `border`, a side's, `border-width`,
// `border-style`, `border-color` and `border-radius` — set as its longhands,
// and read back from them as short as they go. And `background-color`, which
// is a colour as a border's is.

import { rgbaOf, specifiedColorText, SYSTEM_COLOR } from './color.js';
import { colorValid } from './color-syntax.js';
import { serializeMath } from './calc-tree.js';
import { parseLength, splitValue } from './values.js';
import type { UnitContext } from './values.js';

/** What a value is read against where it is only checked. */
const CHECK: UnitContext = { em: 16, rem: 16, vw: 1, vh: 1, scale: 1 };
const CSS_WIDE = /^(?:inherit|initial|unset|revert|revert-layer|revert-rule)$/i;
const MATH = /^(?:calc(?:-mix)?|min|max|clamp|round|mod|rem|abs|sign)\(/i;
const SIDES = ['top', 'right', 'bottom', 'left'] as const;
const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];
const STYLES = new Set([
  'none',
  'hidden',
  'dotted',
  'dashed',
  'solid',
  'double',
  'groove',
  'ridge',
  'inset',
  'outset',
]);
const DIMENSION = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|[a-z]+)?$/i;

/** A number as CSS writes one. */
const num = (n: number): string => {
  const r = Number(n.toPrecision(6));
  return Object.is(r, -0) ? '0' : String(r);
};

/** A colour in sRGB's legacy form, as Chrome keeps a hex and an `rgb()`
 *  or an `hsl()` of either syntax: its alpha to the eighth bit. */
export function legacyText(rgba: readonly number[]): string {
  // a byte half way between two is the one above, whatever a conversion's
  // last bit says: `hwb(120 30% 50%)` is 127.49999… green
  const [r, g, b] = rgba.slice(0, 3).map((c) => Math.round(c * 255 + 1e-9));
  const a = rgba[3];
  if (a >= 1) return `rgb(${r}, ${g}, ${b})`;
  return `rgba(${r}, ${g}, ${b}, ${legacyAlpha(a)})`;
}

/** The alpha of a colour in that form, below 1: to
 *  the hundredth where that says which byte it is, and to the thousandth
 *  where it does not (CSSOM 1, 6.7.2). `#00800080` is at `0.5`. */
export function legacyAlpha(a: number): string {
  const byte = Math.round(a * 255);
  const text = Math.round((byte / 255) * 100) / 100;
  if (Math.round(text * 255) === byte) return String(text);
  return String(Math.round((byte / 255) * 1000) / 1000);
}
const COLOR_FUNCTIONS = new Set([
  'color',
  'lab',
  'lch',
  'oklab',
  'oklch',
  'hwb',
  'color-mix',
  'light-dark',
  'contrast-color',
  'device-cmyk',
  'alpha',
]);
const LEGACY = /^(?:rgba?|hsla?)\(/i;
const HWB = /^hwb\(/i;
const NONE = /(?<![\w-])none(?![\w-])/i;
const RELATIVE = /^[a-z]+\(\s*from\s/i;

/** A colour as `el.style` keeps it: a keyword in lower case, a hex as the
 *  `rgb()` it is, a function in its canonical form; null for none. */
export function colorSpecified(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  if (/^[a-z]+$/i.test(v)) {
    const lower = v.toLowerCase();
    if (lower === 'currentcolor' || lower === 'transparent') return lower;
    // a system colour is a colour (CSS Color 4, 6.2): `Highlight` is what a
    // page that paints a selection asks of `el.style.backgroundColor`
    if (SYSTEM_COLOR.test(v)) return lower;
    return rgbaOf(lower) ? lower : null;
  }
  // a relative colour of a legacy function's is none of its legacy forms:
  // its origin may be one only the cascade works out, `currentColor` or a
  // `contrast-color()`, and it is kept as written, as `color`'s is
  const relative = RELATIVE.test(v);
  if (relative) return relativeSpecified(v) ?? v;
  if (/^color-mix\(/i.test(v)) return mixSpecified(v) ?? v;
  // an `hwb()` is an sRGB colour of the legacy form too (CSS Color 4,
  // 15.2), and one with a `none` in it keeps it: an `rgb()`'s in the
  // `color(srgb …)` it reads as, an `hsl()`'s and an `hwb()`'s in its own
  if (v[0] === '#' || ((LEGACY.test(v) || HWB.test(v)) && !relative)) {
    const kept = v[0] !== '#' && NONE.test(v) ? specifiedColorText(v) : null;
    if (kept) return kept;
    const rgba = rgbaOf(v);
    // a channel a calculation only the cascade works out, `sign(1em -
    // 10px)`, is kept in its canonical form, the rest of it as Chrome
    // keeps a legacy colour's
    if (!rgba) {
      if (v[0] === '#' || !MATH_ANY.test(v)) return null;
      return HWB.test(v) ? specifiedColorText(v) : legacyMath(v);
    }
    return legacyText(rgba);
  }
  if (!v.endsWith(')')) return null;
  const canonical = specifiedColorText(v);
  if (canonical) return canonical;
  // a colour function this reads no canonical form of is kept as written:
  // a relative colour, a mix, `light-dark()`, `contrast-color()`
  const fn = /^([a-z-]+)\(/i.exec(v)?.[1].toLowerCase();
  if (relative && fn && LEGACY.test(v)) return v;
  return fn && COLOR_FUNCTIONS.has(fn) ? v : null;
}

const MATH_ANY =
  /(?:calc(?:-mix)?|min|max|clamp|round|mod|rem|abs|sign|sibling-index|sibling-count)\(/i;
/** A count of the element's siblings, a number of its own (CSS Values 5,
 *  9). */
const COUNTED = /^sibling-(?:index|count)\(\s*\)$/i;
/** What such a count is written as. */
const countedText = (t: string): string => t.toLowerCase().replace(/\s/g, '');

/** A list's parts at the top level, split at `sep`: not inside a
 *  function's parentheses. */
function topParts(text: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    else if (depth === 0 && (sep === ' ' ? /\s/.test(ch) : ch === sep)) {
      out.push(text.slice(from, i));
      from = i + 1;
    }
  }
  out.push(text.slice(from));
  return out.map((part) => part.trim()).filter((part) => part !== '');
}

/**
 * A colour inside another colour's function, as `colorSpecified` keeps it,
 * but for a legacy sRGB colour, whose bytes are not rounded: what the
 * declaration is kept as is what the cascade computes from, and a relative
 * colour of `hsl(180 0% 50%)` is of 127.5 grey, not 128's (WPT's
 * color-computed-powerless), where `el.style` reads it as an `rgb()`
 * either way.
 */
function nestedColor(text: string): string | null {
  const v = text.trim();
  const legacy =
    v[0] === '#' ||
    ((LEGACY.test(v) || HWB.test(v)) && !RELATIVE.test(v) && !NONE.test(v));
  // a function's numbers to more digits than CSSOM writes, which the
  // cascade computes from: `color(display-p3 0.18932064 …)`
  if (!legacy) {
    return /^[a-z]+\(/i.test(v) && !RELATIVE.test(v)
      ? (specifiedColorText(v, 12) ?? colorSpecified(v))
      : colorSpecified(v);
  }
  const rgba = rgbaOf(v);
  if (!rgba) return colorSpecified(v);
  const [r, g, b] = rgba.slice(0, 3).map((c) => num(c * 255));
  const a = rgba[3];
  return a >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${num(a)})`;
}

/** A legacy colour inside a mix or a relative colour, up to its alpha. */
const NESTED_RGB =
  /(rgba?)\((\d+(?:\.\d+)?), (\d+(?:\.\d+)?), (\d+(?:\.\d+)?)/g;

/**
 * A declaration's value as a page reads it, from the value it is kept as: a
 * legacy colour inside another, kept with the channels the cascade computes
 * from (`nestedColor`), has them rounded to the bytes an `rgb()` is written
 * in, as every engine writes it (WPT's color-valid-color-mix-function).
 */
export function colorRead(value: string): string {
  if (!value.includes('.') || !/color-mix\(|\(from rgb/.test(value)) {
    return value;
  }
  return value.replace(
    NESTED_RGB,
    (_, name: string, r: string, g: string, b: string) =>
      `${name}(${[r, g, b].map((c) => Math.round(Number(c))).join(', ')}`,
  );
}

/** Whether a text's first `(` is closed by its last `)`. */
function closesAtEnd(text: string): boolean {
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')' && --depth === 0) return i === text.length - 1;
  }
  return false;
}

/** A channel's calculation in its canonical form, its channel keywords
 *  standing in for values (`calc(g * 2)` as `calc(2 * g)`); as written
 *  where it reads no form. */
function channelMath(token: string): string {
  const keys: string[] = [];
  const masked = token.replace(
    /(?<![\w.-])(alpha|[a-z])(?![\w(-])/gi,
    (word) => {
      keys.push(word.toLowerCase());
      return `var(--rx-channel-${keys.length - 1})`;
    },
  );
  let text = serializeMath(masked);
  if (!text) return token;
  // a `calc()` of a keyword alone is still one: `calc(r)`
  if (/^calc\(/i.test(token) && !/^calc\(/i.test(text)) {
    // and what it holds is no group of its own: `calc(1 / l)`
    const bare = /^\(([\s\S]*)\)$/.exec(text);
    text = `calc(${bare && closesAtEnd(text) ? bare[1] : text})`;
  }
  // a product or a quotient alone in its `calc()` takes no group there
  const inner = /^calc\((\([\s\S]*\))\)$/i.exec(text);
  if (inner && closesAtEnd(inner[1])) text = `calc(${inner[1].slice(1, -1)})`;
  return text.replace(/var\(--rx-channel-(\d+)\)/g, (_, i) => keys[+i]);
}

/**
 * A relative colour as `el.style` keeps it (CSS Color 5, 4; WPT's
 * color-valid-relative-color): `rgba()` and `hsla()` as `rgb()` and
 * `hsl()`, its origin colour in the form a colour is kept in, and each
 * channel's calculation in its canonical form; the channels themselves as
 * written. Null where it is no relative colour this reads.
 */
function relativeSpecified(v: string): string | null {
  const m = /^([a-z]+)\(\s*from\s+([\s\S]*)\)$/i.exec(v);
  if (!m) return null;
  const lower = m[1].toLowerCase();
  const name = lower === 'rgba' ? 'rgb' : lower === 'hsla' ? 'hsl' : lower;
  const tokens = topParts(m[2], ' ');
  if (tokens.length < 2) return null;
  const origin = nestedColor(tokens[0]);
  if (!origin) return null;
  const rest: string[] = [];
  const after = tokens.slice(1);
  // `color()`'s space after its origin, `xyz` as the `xyz-d65` it is
  if (name === 'color' && after.length) {
    const space = after.shift()!.toLowerCase();
    rest.push(space === 'xyz' ? 'xyz-d65' : space);
  }
  for (const token of after) {
    if (token !== '/' && token.includes('/') && !token.includes('(')) {
      return null;
    }
    rest.push(MATH_ANY.test(token) ? channelMath(token) : token);
  }
  return `${name}(from ${origin} ${rest.join(' ')})`;
}

/**
 * A `color-mix()` as `el.style` keeps it (CSS Color 5, 3.2): the method
 * left out where it is the default, `in oklab`, and a hue's where it is
 * `shorter`; each colour in the form a colour is kept in, its percentage
 * after it; and the percentages written where they are not both 50%, the
 * one left out the rest of 100% (WPT's color-valid-color-mix-function).
 * Null where it is none this reads.
 */
function mixSpecified(v: string): string | null {
  const m = /^color-mix\(([\s\S]*)\)$/i.exec(v);
  if (!m) return null;
  const parts = topParts(m[1], ',');
  let method = '';
  if (parts.length && /^in\s/i.test(parts[0])) {
    const words = parts.shift()!.toLowerCase().split(/\s+/);
    let space = words[1];
    if (!space) return null;
    if (space === 'xyz') space = 'xyz-d65';
    let hue = '';
    if (words.length === 4 && words[3] === 'hue') {
      if (words[2] !== 'shorter') hue = ` ${words[2]} hue`;
    } else if (words.length !== 2) {
      return null;
    }
    method = space === 'oklab' && !hue ? '' : `in ${space}${hue}`;
  }
  if (parts.length < 1) return null;
  const read: { colour: string; pct: number | string | null }[] = [];
  for (const part of parts) {
    let pct: number | string | null = null;
    let colour: string | null = null;
    for (const token of topParts(part, ' ')) {
      const lit = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)%$/i.exec(token);
      if (lit && pct === null) pct = Number(lit[1]);
      else if (MATH.test(token) && pct === null && /%/.test(token)) {
        pct = /var\(/i.test(token) ? token : (serializeMath(token) ?? token);
      } else if (colour === null) colour = token;
      else return null;
    }
    if (colour === null) return null;
    const kept = nestedColor(colour);
    if (!kept) return null;
    read.push({ colour: kept, pct });
  }
  const pcts: (string | null)[] = read.map((r) =>
    r.pct === null
      ? null
      : typeof r.pct === 'number'
        ? `${num(r.pct)}%`
        : r.pct,
  );
  if (read.length === 1) {
    // one colour at all of it is the colour alone
    if (read[0].pct === 100) pcts[0] = null;
  } else if (read.length > 2) {
    // those left out share what the rest leave of 100% (CSS Color 5, 3.1)
    const given = read.map((r) => r.pct);
    if (given.every((p) => p === null || typeof p === 'number')) {
      const missing = given.filter((p) => p === null).length;
      // none written is none to write: an even share each
      if (missing && missing < given.length) {
        const sum = given.reduce<number>(
          (t, p) => t + (typeof p === 'number' ? p : 0),
          0,
        );
        const share = Math.max(0, 100 - sum) / missing;
        for (let i = 0; i < given.length; i += 1) {
          if (given[i] === null) pcts[i] = `${num(share)}%`;
        }
      }
    }
  } else if (read.length === 2) {
    const [a, b] = read.map((r) => r.pct);
    if (typeof a === 'number' && b === null) {
      pcts[1] = a === 50 ? null : `${num(100 - a)}%`;
      if (a === 50) pcts[0] = null;
    } else if (typeof b === 'number' && a === null) {
      pcts[0] = b === 50 ? null : `${num(100 - b)}%`;
      if (b === 50) pcts[1] = null;
    } else if (a === 50 && b === 50) {
      pcts[0] = pcts[1] = null;
    }
  }
  const items = read.map((r, i) =>
    pcts[i] === null ? r.colour : `${r.colour} ${pcts[i]}`,
  );
  return `color-mix(${[method, ...items].filter(Boolean).join(', ')})`;
}

/**
 * An `rgb()` or an `hsl()` with a channel a calculation only the cascade
 * works out, as `el.style` keeps it: in the modern syntax, `rgba()` and
 * `hsla()` as `rgb()` and `hsl()`, the calculation in its canonical form,
 * an `rgb()`'s other channels as numbers clamped to 0 to 255, an `hsl()`'s
 * hue in degrees and its saturation no less than 0, and the alpha a number
 * from 0 to 1 left out where it is 1 (WPT's color-valid-rgb, -hsl).
 */
function legacyMath(v: string): string | null {
  const m = /^(rgba?|hsla?)\(([\s\S]*)\)$/i.exec(v);
  if (!m) return null;
  const hsl = m[1].toLowerCase().startsWith('hsl');
  let channels: string[];
  let alpha: string | undefined;
  if (topParts(m[2], ',').length > 1) {
    const parts = topParts(m[2], ',');
    if (parts.length !== 3 && parts.length !== 4) return null;
    channels = parts.slice(0, 3);
    alpha = parts[3];
  } else {
    const slash = topParts(m[2], '/');
    if (slash.length > 2) return null;
    channels = topParts(slash[0], ' ');
    alpha = slash[1];
  }
  if (channels.length !== 3) return null;
  const out: string[] = [];
  for (let i = 0; i < 3; i += 1) {
    const t = channels[i];
    if (COUNTED.test(t)) {
      out.push(countedText(t));
      continue;
    }
    if (MATH.test(t)) {
      const text = serializeMath(t);
      if (!text) return null;
      out.push(text);
      continue;
    }
    if (/^none$/i.test(t)) {
      out.push('none');
      continue;
    }
    const d = DIMENSION.exec(t);
    if (!d) return null;
    let n = Number(d[1]);
    const unit = (d[2] ?? '').toLowerCase();
    if (!hsl) {
      if (unit === '%') n *= 2.55;
      else if (unit) return null;
      out.push(num(Math.min(255, Math.max(0, n))));
    } else if (i === 0) {
      const k: Record<string, number> = {
        '': 1,
        deg: 1,
        grad: 0.9,
        rad: 180 / Math.PI,
        turn: 360,
      };
      if (!(unit in k)) return null;
      out.push(num(n * k[unit]));
    } else {
      if (unit && unit !== '%') return null;
      out.push(num(i === 1 ? Math.max(0, n) : n));
    }
  }
  let a = '';
  if (alpha !== undefined) {
    if (COUNTED.test(alpha)) {
      a = ` / ${countedText(alpha)}`;
    } else if (MATH.test(alpha)) {
      const text = serializeMath(alpha);
      if (!text) return null;
      a = ` / ${text}`;
    } else if (/^none$/i.test(alpha)) {
      a = ' / none';
    } else {
      const d = DIMENSION.exec(alpha);
      if (!d || (d[2] && d[2] !== '%')) return null;
      const n = Math.min(1, Math.max(0, Number(d[1]) / (d[2] ? 100 : 1)));
      if (n !== 1) a = ` / ${num(n)}`;
    }
  }
  return `${hsl ? 'hsl' : 'rgb'}(${out.join(' ')}${a})`;
}

/** A colour property's value as `el.style` keeps it (`colorSpecified`),
 *  where it is one this reads a canonical form of; undefined — kept as
 *  written — for one it has none for, which its grammar has already taken
 *  (`colorValid`): a mix, a relative colour, `light-dark()`. */
export function colorPropertySpecified(value: string): string | undefined {
  const c = colorLonghand(value.trim());
  return c ?? undefined;
}

/** A length not below nought, as kept: `0` is `0px`; null for none. With
 *  `percent`, a percentage too. */
export function lengthSpecified(
  token: string,
  percent: boolean,
): string | null {
  const t = token.trim();
  if (MATH.test(t)) {
    const v = parseLength(t, CHECK);
    if (v === null || v === 'auto') return null;
    if (!percent && typeof v === 'object') return null;
    return serializeMath(t) ?? null;
  }
  const m = DIMENSION.exec(t);
  if (!m) return null;
  const n = Number(m[1]);
  if (n < 0) return null;
  const unit = (m[2] ?? '').toLowerCase();
  if (!unit) return n === 0 ? '0px' : null;
  if (unit === '%') return percent ? `${num(n)}%` : null;
  if (parseLength(`1${unit}`, CHECK) === null) return null;
  return num(n) + unit;
}

/** A `<line-width>` (3.2, and CSS Borders 4's `hairline`): a keyword or a
 *  length not below nought. */
export function widthSpecified(token: string): string | null {
  const w = token.trim().toLowerCase();
  if (w === 'thin' || w === 'medium' || w === 'thick' || w === 'hairline')
    return w;
  return lengthSpecified(token, false);
}
export const styleSpecified = (token: string): string | null => {
  const w = token.trim().toLowerCase();
  return STYLES.has(w) ? w : null;
};

/** One to four values of a box's sides, each read by `read`. */
function sidesOf(
  value: string,
  read: (t: string) => string | null,
): string[] | null {
  const words = splitValue(value.trim()).filter(Boolean);
  if (!words.length || words.length > 4) return null;
  const v = words.map(read);
  if (v.some((w) => w === null)) return null;
  const [t, r = t, b = t, l = r] = v as string[];
  return [t, r, b, l];
}
/** Four sides as few as say them (CSSOM's shortest serialization). */
function shortest(v: readonly string[]): string {
  const [t, r, b, l] = v;
  if (l !== r) return `${t} ${r} ${b} ${l}`;
  if (b !== t) return `${t} ${r} ${b}`;
  if (r !== t) return `${t} ${r}`;
  return t;
}

/** `border` or a side's: a width, a style and a colour in any order, each
 *  once, each left at its initial value where it is not said. */
export function lineOf(value: string): [string, string, string] | null {
  const words = splitValue(value.trim()).filter(Boolean);
  if (!words.length || words.length > 3) return null;
  let width: string | null = null;
  let style: string | null = null;
  let color: string | null = null;
  for (const w of words) {
    const s: string | null = style === null ? styleSpecified(w) : null;
    if (s !== null) {
      style = s;
      continue;
    }
    const wd: string | null = width === null ? widthSpecified(w) : null;
    if (wd !== null) {
      width = wd;
      continue;
    }
    const c: string | null = color === null ? colorSpecified(w) : null;
    if (c !== null && colorValid(w) !== false) {
      color = c;
      continue;
    }
    return null;
  }
  return [width ?? 'medium', style ?? 'none', color ?? 'currentcolor'];
}
export const lineText = ([w, s, c]: readonly string[]): string => {
  const parts = [
    w === 'medium' ? '' : w,
    s === 'none' ? '' : s,
    c === 'currentcolor' ? '' : c,
  ].filter(Boolean);
  return parts.length ? parts.join(' ') : 'medium';
};

/** `outline-style` (CSS UI 4, 5.2): a border style but `hidden`, or
 *  `auto`, the platform's ring. */
const outlineStyleSpecified = (token: string): string | null => {
  const w = token.trim().toLowerCase();
  return w === 'auto' || (w !== 'hidden' && STYLES.has(w)) ? w : null;
};

/** `outline-color` (5.3): `auto` or a colour, `-webkit-focus-ring-color`
 *  among them, which normalize.css writes. No `invert`, which no engine
 *  takes. */
function outlineColorSpecified(token: string): string | null {
  const w = token.trim().toLowerCase();
  if (w === 'auto' || w === '-webkit-focus-ring-color') return w;
  if (w === 'invert') return null;
  return colorSpecified(token);
}

/** `outline` (5.1): a width, a style and a colour in any order, each once,
 *  each left at its initial value where it is not said. `auto` is the
 *  style's, as the cascade reads it. */
function outlineOf(value: string): [string, string, string] | null {
  const words = splitValue(value.trim()).filter(Boolean);
  if (!words.length || words.length > 3) return null;
  let width: string | null = null;
  let style: string | null = null;
  let color: string | null = null;
  for (const w of words) {
    const s: string | null = style === null ? outlineStyleSpecified(w) : null;
    if (s !== null) {
      style = s;
      continue;
    }
    const wd: string | null = width === null ? widthSpecified(w) : null;
    if (wd !== null) {
      width = wd;
      continue;
    }
    const c: string | null = color === null ? outlineColorSpecified(w) : null;
    if (c !== null) {
      color = c;
      continue;
    }
    return null;
  }
  return [width ?? 'medium', style ?? 'none', color ?? 'currentcolor'];
}

/** `outline-offset` (5.4): a length, of either sign, or `inset`. */
function offsetSpecified(token: string): string | null {
  const t = token.trim();
  if (t.toLowerCase() === 'inset') return 'inset';
  if (MATH.test(t)) return lengthSpecified(t, false);
  const negative = /^-/.test(t);
  const length = lengthSpecified(negative ? t.slice(1) : t, false);
  if (length === null) return null;
  return negative && !/^0(?:\.0*)?[a-z]*$/i.test(length)
    ? `-${length}`
    : length;
}

/** A corner's radius (5.1): one or two length-percentages, not below
 *  nought, the second the first where it is left out. */
function cornerOf(value: string): [string, string] | null {
  const words = splitValue(value.trim()).filter(Boolean);
  if (!words.length || words.length > 2) return null;
  const v = words.map((w) => lengthSpecified(w, true));
  if (v.some((w) => w === null)) return null;
  return [v[0]!, v[1] ?? v[0]!];
}
export const cornerText = ([h, v]: readonly string[]): string =>
  h === v ? h : `${h} ${v}`;
/** `border-radius`: up to four across, then `/` and up to four down. */
function radiiOf(value: string): [string[], string[]] | null {
  const read = radiiIn(value, 4);
  const four = ([a, b = a, c = a, d = b]: string[]) => [a, b, c, d];
  return read && [four(read[0]), four(read[1])];
}

/** The radii across and down of a value of up to `most` corners, each as
 *  many as it says; null where it is none. */
export function radiiIn(
  value: string,
  most: number,
): [string[], string[]] | null {
  const words = splitValue(value.trim()).filter(Boolean);
  const slash = words.indexOf('/');
  if (slash >= 0 && words.indexOf('/', slash + 1) >= 0) return null;
  const across = slash < 0 ? words : words.slice(0, slash);
  const down = slash < 0 ? across : words.slice(slash + 1);
  const read = (part: string[]): string[] | null => {
    if (!part.length || part.length > most) return null;
    const v = part.map((w) => lengthSpecified(w, true));
    return v.some((w) => w === null) ? null : (v as string[]);
  };
  const h = read(across);
  const v = read(down);
  return h && v ? [h, v] : null;
}

/** A colour longhand: as `colorSpecified` has it, but undefined — kept as
 *  written — for a colour function it reads no canonical form of. */
function colorLonghand(value: string): string | null | undefined {
  const c = colorSpecified(value);
  return c !== null &&
    c === value &&
    c.includes('(') &&
    !LEGACY.test(c) &&
    !specifiedColorText(c)
    ? undefined
    : c;
}

const LONGHAND =
  /^border-(top|right|bottom|left|block-start|block-end|inline-start|inline-end)-(width|style|color)$/;
/** A flow-relative axis's border, or one of its kinds: `border-block`,
 *  `border-inline-width` (CSS Logical Properties 1, 4.4), each its start's
 *  and its end's. */
const AXIS = /^border-(block|inline)(?:-(width|style|color))?$/;
/** A flow-relative side's border: `border-block-start`. */
const LOGICAL_SIDE = /^border-(?:block|inline)-(?:start|end)$/;
/** How a kind of border is read. */
const READ = {
  width: (t: string) => widthSpecified(t),
  style: (t: string) => styleSpecified(t),
  color: (t: string) => colorSpecified(t),
} as const;
type Kind = keyof typeof READ;
/** An axis's two values, the end the start where it is left out. */
function pairOf(
  value: string,
  read: (t: string) => string | null,
): [string, string] | null {
  const words = splitValue(value.trim()).filter(Boolean);
  if (!words.length || words.length > 2) return null;
  const v = words.map(read);
  if (v.some((w) => w === null)) return null;
  return [v[0]!, v[1] ?? v[0]!];
}
/** Two sides as few as say them. */
const pairText = ([a, b]: readonly string[]): string =>
  a === b ? a : `${a} ${b}`;
const CORNER = /^border-(top|bottom)-(left|right)-radius$/;

/** A border property as `el.style` keeps it; undefined for a name this is
 *  not, or a value every property takes. */
export function borderSpecified(
  name: string,
  value: string,
): string | null | undefined {
  const v = value.trim();
  if (CSS_WIDE.test(v)) return undefined;
  if (name === 'background-color') return colorLonghand(v);
  const long = LONGHAND.exec(name);
  if (long) {
    if (splitValue(v).filter(Boolean).length !== 1) return null;
    return long[2] === 'width'
      ? widthSpecified(v)
      : long[2] === 'style'
        ? styleSpecified(v)
        : colorLonghand(v);
  }
  if (CORNER.test(name)) {
    const c = cornerOf(v);
    return c && cornerText(c);
  }
  // an outline's, read as a border's are (CSS UI 4, 5)
  if (name.startsWith('outline')) {
    const one = (read: (t: string) => string | null): string | null =>
      splitValue(v).filter(Boolean).length === 1 ? read(v) : null;
    switch (name) {
      case 'outline': {
        const l = outlineOf(v);
        return l && lineText(l);
      }
      case 'outline-width':
        return one(widthSpecified);
      case 'outline-style':
        return one(outlineStyleSpecified);
      case 'outline-color': {
        const c = one(outlineColorSpecified);
        return c === null || c === 'auto' || c.startsWith('-webkit-')
          ? c
          : colorLonghand(v);
      }
      case 'outline-offset':
        return one(offsetSpecified);
    }
  }
  const axis = AXIS.exec(name);
  if (axis && axis[2]) {
    const p = pairOf(v, READ[axis[2] as Kind]);
    return p && pairText(p);
  }
  if (axis || LOGICAL_SIDE.test(name)) {
    const l = lineOf(v);
    return l && lineText(l);
  }
  // a border image's longhands as its shorthand sets them; a math function,
  // and what this does not read, kept as written for the cascade to judge
  const image = IMAGE_LONGHANDS[name];
  if (image) {
    if (MATH_IN.test(v) || /\b(?:var|env|attr|random-item)\(/i.test(v)) {
      return undefined;
    }
    return image(splitValue(v).filter(Boolean)) ?? undefined;
  }
  switch (name) {
    case 'border-width': {
      const s = sidesOf(v, widthSpecified);
      return s && shortest(s);
    }
    case 'border-style': {
      const s = sidesOf(v, styleSpecified);
      return s && shortest(s);
    }
    case 'border-color': {
      const s = sidesOf(v, colorSpecified);
      return s && shortest(s);
    }
    case 'border':
    case 'border-top':
    case 'border-right':
    case 'border-bottom':
    case 'border-left': {
      const l = lineOf(v);
      return l && lineText(l);
    }
    case 'border-radius':
    case '-webkit-border-radius': {
      // `-webkit-border-radius: 1px 2px` is a corner of both, as it was
      const r =
        name === '-webkit-border-radius' &&
        !v.includes('/') &&
        splitValue(v).filter(Boolean).length === 2
          ? radiiOf(splitValue(v).filter(Boolean).join(' / '))
          : radiiOf(v);
      if (!r) return null;
      const h = shortest(r[0]);
      const d = shortest(r[1]);
      const text = h === d ? h : `${h} / ${d}`;
      return name === '-webkit-border-radius' ? webkitRadiusText(text) : text;
    }
  }
  return undefined;
}

/** How `el.style` reads each of a border image's longhands but its
 *  source. */
const IMAGE_LONGHANDS: Record<
  string,
  (words: readonly string[]) => string | null
> = {
  'border-image-slice': imageSliceText,
  'border-image-width': (words) => sidesText(words, imageWidthText),
  'border-image-outset': (words) => sidesText(words, outsetText),
  'border-image-repeat': imageRepeatText,
};

/** `border-radius`'s value as `-webkit-border-radius` says it, as
 *  Chromium writes it: two values and no slash are one ellipse there, both
 *  the across and the down of every corner, so two circular pairs are
 *  written as three. */
export function webkitRadiusText(text: string): string {
  if (text.includes('/')) return text;
  const words = splitValue(text).filter(Boolean);
  return words.length === 2 ? `${text} ${words[0]}` : text;
}

/** The border-image longhands `border` sets back to their initial
 *  values (3.6). */
const IMAGE_RESET: [string, string][] = [
  ['border-image-source', 'none'],
  ['border-image-slice', '100%'],
  ['border-image-width', '1'],
  ['border-image-outset', '0'],
  ['border-image-repeat', 'stretch'],
];

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const MATH_IN =
  /(?:^|[\s(,/])(?:-webkit-)?(?:calc(?:-mix)?|min|max|clamp|round|mod|rem|abs|sign)\(/i;
const IMAGE_REPEATS = new Set(['stretch', 'repeat', 'round', 'space']);

/** A number not below nought, as kept; null for none. */
function countText(token: string): string | null {
  if (!NUMBER.test(token)) return null;
  const n = Number(token);
  return n >= 0 ? num(n) : null;
}
/** A `border-image-slice` part: a number or a percentage, neither below
 *  nought. */
function sliceText(token: string): string | null {
  const n = countText(token);
  if (n !== null) return n;
  const m = DIMENSION.exec(token);
  return m && m[2] === '%' && Number(m[1]) >= 0
    ? `${num(Number(m[1]))}%`
    : null;
}
/** A `border-image-width` part: a number, a length, a percentage or
 *  `auto`. */
function imageWidthText(token: string): string | null {
  if (token.toLowerCase() === 'auto') return 'auto';
  return countText(token) ?? lengthSpecified(token, true);
}
/** A `border-image-outset` part: a number or a length. */
const outsetText = (token: string): string | null =>
  countText(token) ?? lengthSpecified(token, false);

/** `border-image-slice`: one to four depths, and `fill` after them,
 *  wherever it was written. */
function imageSliceText(tokens: readonly string[]): string | null {
  const words = tokens.map((p) => p.toLowerCase());
  const at = words.indexOf('fill');
  if (at > 0 && at !== words.length - 1) return null;
  if (at >= 0) words.splice(at, 1);
  const slice = sidesText(words, sliceText);
  return slice === null || at < 0 ? slice : `${slice} fill`;
}
/** `border-image-repeat`: a keyword across and one down, one where they
 *  are one. */
function imageRepeatText(tokens: readonly string[]): string | null {
  const words = tokens.map((p) => p.toLowerCase());
  if (!words.length || words.length > 2) return null;
  if (!words.every((w) => IMAGE_REPEATS.has(w))) return null;
  const [x, y = x] = words;
  return x === y ? x : `${x} ${y}`;
}

/** One to four sides of `read`'s, as few as say them. */
function sidesText(
  tokens: readonly string[],
  read: (t: string) => string | null,
): string | null {
  if (!tokens.length || tokens.length > 4) return null;
  const v = tokens.map(read);
  if (v.some((w) => w === null)) return null;
  const [t, r = t, b = t, l = r] = v as string[];
  return shortest([t, r, b, l]);
}

/**
 * `border-image` (CSS Backgrounds 3, 6.8) as its five longhands, each in its
 * canonical form: the image, the slices — with a width after a slash and an
 * outset after a second — and the repeat, in any order and each at most
 * once, what it does not say at its initial value. `image` is the
 * canonical form of `border-image-source`'s, which `el.style` keeps. Null
 * for a value the shorthand does not take, and for one with a math
 * function, which is the cascade's to judge.
 */
function borderImageLonghands(
  value: string,
  image: (token: string) => string | null,
): [string, string][] | null {
  if (MATH_IN.test(value)) return null;
  const parts = splitValue(value.trim())
    .filter(Boolean)
    .flatMap((p) =>
      !p.includes('/') || p.includes('(')
        ? [p]
        : p.split(/(\/)/).filter(Boolean),
    );
  const out = new Map(IMAGE_RESET);
  const said = new Set<string>();
  const once = (name: string): boolean => {
    if (said.has(name)) return false;
    said.add(name);
    return true;
  };
  const isSlice = (p: string): boolean =>
    p.toLowerCase() === 'fill' || sliceText(p) !== null;
  for (let i = 0; i < parts.length;) {
    const part = parts[i];
    const word = part.toLowerCase();
    if (word === 'none' || /^[a-z-]+\(/i.test(part)) {
      const source = word === 'none' ? 'none' : image(part);
      if (source === null || !once('source')) return null;
      out.set('border-image-source', source);
      i += 1;
    } else if (IMAGE_REPEATS.has(word)) {
      const next = parts[i + 1]?.toLowerCase();
      const end = next !== undefined && IMAGE_REPEATS.has(next) ? i + 2 : i + 1;
      const repeat = imageRepeatText(parts.slice(i, end));
      if (repeat === null || !once('repeat')) return null;
      out.set('border-image-repeat', repeat);
      i = end;
    } else if (isSlice(part)) {
      let end = i;
      while (end < parts.length && isSlice(parts[end])) end += 1;
      const slice = imageSliceText(parts.slice(i, end));
      if (slice === null || !once('slice')) return null;
      out.set('border-image-slice', slice);
      i = end;
      if (parts[i] !== '/') continue;
      // `/ width`, `/ width / outset` or `/ / outset`
      i += 1;
      end = i;
      while (end < parts.length && imageWidthText(parts[end]) !== null) {
        end += 1;
      }
      if (end > i) {
        const width = sidesText(parts.slice(i, end), imageWidthText);
        if (width === null) return null;
        out.set('border-image-width', width);
      }
      const widened = end > i;
      i = end;
      if (parts[i] !== '/') {
        if (!widened) return null;
        continue;
      }
      i += 1;
      end = i;
      while (end < parts.length && outsetText(parts[end]) !== null) end += 1;
      const outset = sidesText(parts.slice(i, end), outsetText);
      if (outset === null) return null;
      out.set('border-image-outset', outset);
      i = end;
    } else {
      return null;
    }
  }
  return said.size ? [...out] : null;
}

/** A border shorthand's longhands, from its canonical value; null for a
 *  name this does not expand. */
export function borderLonghands(
  name: string,
  value: string,
): [string, string][] | null {
  const out = longhandsOf(name, value);
  if (out || !SHORTHANDS.has(name)) return out;
  // what it would set, for a value it does not take: the names a
  // declaration of it replaces
  return namesOf(name).map((n) => [n, value]);
}
/** A border shorthand's longhands, in the order it sets them. */
function namesOf(name: string): string[] {
  const sides = (kind: string): string[] =>
    SIDES.map((side) => `border-${side}-${kind}`);
  switch (name) {
    case 'border':
      return [
        ...sides('width'),
        ...sides('style'),
        ...sides('color'),
        ...IMAGE_RESET.map(([n]) => n),
      ];
    case 'border-width':
    case 'border-style':
    case 'border-color':
      return sides(name.slice(7));
    case 'border-radius':
    case '-webkit-border-radius':
      return CORNERS.map((c) => `border-${c}-radius`);
    case 'border-image':
      return IMAGE_RESET.map(([n]) => n);
  }
  const axis = AXIS.exec(name);
  if (axis) {
    const ends = (kind: string) =>
      ['start', 'end'].map((end) => `border-${axis[1]}-${end}-${kind}`);
    return axis[2]
      ? ends(axis[2])
      : [...ends('width'), ...ends('style'), ...ends('color')];
  }
  return ['width', 'style', 'color'].map((k) => `${name}-${k}`);
}
const SHORTHANDS = new Set([
  'outline',
  'border',
  'border-top',
  'border-right',
  'border-bottom',
  'border-left',
  'border-width',
  'border-style',
  'border-color',
  'border-radius',
  '-webkit-border-radius',
  ...['block', 'inline'].flatMap((axis) => [
    `border-${axis}`,
    `border-${axis}-start`,
    `border-${axis}-end`,
    `border-${axis}-width`,
    `border-${axis}-style`,
    `border-${axis}-color`,
  ]),
]);
function longhandsOf(name: string, value: string): [string, string][] | null {
  const four = (
    kind: string,
    read: (t: string) => string | null,
  ): [string, string][] | null => {
    const s = sidesOf(value, read);
    return s && SIDES.map((side, i) => [`border-${side}-${kind}`, s[i]]);
  };
  switch (name) {
    case 'border-width':
      return four('width', widthSpecified);
    case 'border-style':
      return four('style', styleSpecified);
    case 'border-color':
      return four('color', colorSpecified);
    case 'border': {
      const l = lineOf(value);
      if (!l) return null;
      const out: [string, string][] = [];
      for (const [k, kind] of ['width', 'style', 'color'].entries()) {
        for (const side of SIDES) out.push([`border-${side}-${kind}`, l[k]]);
      }
      return [...out, ...IMAGE_RESET];
    }
    case 'border-top':
    case 'border-right':
    case 'border-bottom':
    case 'border-left': {
      const l = lineOf(value);
      return (
        l && [
          [`${name}-width`, l[0]],
          [`${name}-style`, l[1]],
          [`${name}-color`, l[2]],
        ]
      );
    }
    case 'outline': {
      const l = outlineOf(value);
      return (
        l && [
          ['outline-width', l[0]],
          ['outline-style', l[1]],
          ['outline-color', l[2]],
        ]
      );
    }
    case 'border-block':
    case 'border-inline': {
      const l = lineOf(value);
      if (!l) return null;
      const names = namesOf(name);
      return names.map((n, i) => [n, l[Math.floor(i / 2)]]);
    }
    case 'border-block-start':
    case 'border-block-end':
    case 'border-inline-start':
    case 'border-inline-end': {
      const l = lineOf(value);
      return (
        l && [
          [`${name}-width`, l[0]],
          [`${name}-style`, l[1]],
          [`${name}-color`, l[2]],
        ]
      );
    }
    case 'border-block-width':
    case 'border-block-style':
    case 'border-block-color':
    case 'border-inline-width':
    case 'border-inline-style':
    case 'border-inline-color': {
      const kind = name.slice(name.lastIndexOf('-') + 1) as Kind;
      const p = pairOf(value, READ[kind]);
      const [start, end] = namesOf(name);
      return (
        p && [
          [start, p[0]],
          [end, p[1]],
        ]
      );
    }
    case 'border-radius':
    case '-webkit-border-radius': {
      const canonical = borderSpecified(name, value);
      if (!canonical) return null;
      const r = radiiOf(canonical);
      return (
        r &&
        CORNERS.map((c, i) => [
          `border-${c}-radius`,
          cornerText([r[0][i], r[1][i]]),
        ])
      );
    }
  }
  return null;
}

/** A border shorthand read back from its longhands, '' where they make
 *  none; null for a name this does not compose. */
export function borderComposed(
  name: string,
  longhand: (name: string) => string | null,
): string | null {
  const names = LONGHANDS_OF[name];
  if (!names) return null;
  // a keyword every property takes is the shorthand's only where every
  // longhand has it, and a value still to be substituted is none of it
  const values = names.map(longhand);
  const wide = values.filter(
    (v) =>
      v !== null &&
      (CSS_WIDE.test(v) || /\b(?:var|env|attr|random-item)\(/i.test(v)),
  );
  if (wide.length) {
    return wide.length === names.length &&
      values.every((v) => v === values[0]) &&
      CSS_WIDE.test(values[0]!)
      ? values[0]!
      : '';
  }
  return composed(name, longhand);
}

function composed(
  name: string,
  longhand: (name: string) => string | null,
): string {
  const four = (kind: string): string[] | null => {
    const v = SIDES.map((side) => longhand(`border-${side}-${kind}`));
    return v.some((x) => x === null) ? null : (v as string[]);
  };
  switch (name) {
    case 'border-width':
    case 'border-style':
    case 'border-color': {
      const v = four(name.slice(7));
      return v ? shortest(v) : '';
    }
    case 'outline':
    case 'border-top':
    case 'border-right':
    case 'border-bottom':
    case 'border-left':
    case 'border-block-start':
    case 'border-block-end':
    case 'border-inline-start':
    case 'border-inline-end': {
      const v = ['width', 'style', 'color'].map((k) =>
        longhand(`${name}-${k}`),
      );
      return v.some((x) => x === null) ? '' : lineText(v as string[]);
    }
    case 'border-block-width':
    case 'border-block-style':
    case 'border-block-color':
    case 'border-inline-width':
    case 'border-inline-style':
    case 'border-inline-color': {
      const v = namesOf(name).map(longhand);
      return v.some((x) => x === null) ? '' : pairText(v as string[]);
    }
    case 'border-block':
    case 'border-inline': {
      // one line for both ends, or none
      const v = namesOf(name).map(longhand);
      if (v.some((x) => x === null)) return '';
      for (let i = 0; i < v.length; i += 2) {
        if (v[i] !== v[i + 1]) return '';
      }
      return lineText([v[0]!, v[2]!, v[4]!]);
    }
    case 'border': {
      const sides = ['width', 'style', 'color'].map((k) => four(k));
      if (sides.some((s) => !s || s.some((x) => x !== s[0]))) return '';
      // the image is no part of what `border` can say otherwise, and one
      // the block does not declare is not reset by it (WPT's
      // border-shorthand-serialization)
      for (const [n, v] of IMAGE_RESET) {
        if (longhand(n) !== v) return '';
      }
      return lineText(sides.map((s) => s![0]));
    }
    case 'border-radius':
    case '-webkit-border-radius': {
      const corners = CORNERS.map((c) => longhand(`border-${c}-radius`));
      if (corners.some((c) => c === null)) return '';
      const pairs = corners.map((c) => {
        const [h, v = h] = splitValue(c!).filter(Boolean);
        return [h, v];
      });
      const h = shortest(pairs.map((p) => p[0]));
      const d = shortest(pairs.map((p) => p[1]));
      const text = h === d ? h : `${h} / ${d}`;
      return name === '-webkit-border-radius' ? webkitRadiusText(text) : text;
    }
    case 'border-image': {
      const [source, slice, width, outset, repeat] = IMAGE_RESET.map(([n]) =>
        longhand(n),
      );
      if ([source, slice, width, outset, repeat].some((v) => v === null))
        return '';
      return borderImageText(source!, slice!, width!, outset!, repeat!);
    }
  }
  return '';
}

/** A `border-image` from its longhands, as short as it goes: what is at its
 *  initial value left out, but a slice before a width or an outset, which
 *  only one comes after. */
export function borderImageText(
  source: string,
  slice: string,
  width: string,
  outset: string,
  repeat: string,
): string {
  const out: string[] = [];
  if (source !== 'none') out.push(source);
  const widened = width !== '1';
  const outward = outset !== '0';
  if (slice !== '100%' || widened || outward) out.push(slice);
  if (outward) out.push(widened ? `/ ${width} / ${outset}` : `/ / ${outset}`);
  else if (widened) out.push(`/ ${width}`);
  if (repeat !== 'stretch') out.push(repeat);
  return out.length ? out.join(' ') : 'none';
}

/** Each border shorthand's longhands, in the order it sets them. */
const LONGHANDS_OF: Record<string, readonly string[]> = Object.fromEntries(
  [...SHORTHANDS, 'border-image'].map((name) => [name, namesOf(name)]),
);

/** Shorthands in CSSOM's preferred order: those of more longhands first,
 *  then by name, a prefixed one last. */
const PREFERRED = Object.keys(LONGHANDS_OF).sort((a, b) => {
  const d = LONGHANDS_OF[b].length - LONGHANDS_OF[a].length;
  if (d) return d;
  if (a.startsWith('-') !== b.startsWith('-'))
    return a.startsWith('-') ? 1 : -1;
  return a < b ? -1 : a > b ? 1 : 0;
});

/**
 * A declaration block's border longhands as the shorthands they make
 * (CSSOM 6.7.2, "serialize a CSS declaration block"): at the place of the
 * first longhand of a shorthand every one of whose longhands the block
 * declares, of one priority, and which composes, the shorthand, and the
 * longhands it says no more.
 */
export function collapseBorders<
  D extends { prop: string; value: string; important: boolean },
>(
  declarations: readonly D[],
): (D | { prop: string; value: string; important: boolean })[] {
  if (
    !declarations.some(
      (d) => d.prop.startsWith('border-') || d.prop.startsWith('outline-'),
    )
  ) {
    return declarations as D[];
  }
  const last = new Map<string, D>();
  for (const d of declarations) last.set(d.prop, d);
  const done = new Set<string>();
  const out: (D | { prop: string; value: string; important: boolean })[] = [];
  for (const d of declarations) {
    if (done.has(d.prop)) continue;
    if (last.get(d.prop) !== d) continue;
    let placed = false;
    for (const name of PREFERRED) {
      const names = LONGHANDS_OF[name];
      if (!names.includes(d.prop)) continue;
      if (names.some((n) => !last.has(n) || done.has(n))) continue;
      const important = d.important;
      if (names.some((n) => last.get(n)!.important !== important)) continue;
      const value = borderComposed(name, (n) => last.get(n)?.value ?? null);
      if (!value) continue;
      out.push({ prop: name, value, important });
      for (const n of names) done.add(n);
      placed = true;
      break;
    }
    if (!placed) {
      out.push(d);
      done.add(d.prop);
    }
  }
  return out;
}

/** A declaration of a border shorthand as the longhands it sets; null for
 *  any other, and for a value the shorthand does not take or that is no
 *  value yet. `image` reads `border-image`'s image as `el.style` keeps
 *  `border-image-source`, null for none. */
export function borderDeclared(
  name: string,
  value: string,
  image: (token: string) => string | null = () => null,
): [string, string][] | null {
  const prop = name.toLowerCase();
  if (!SHORTHANDS.has(prop) && prop !== 'border-image') return null;
  if (/\b(?:var|env|attr|random-item)\(/i.test(value)) return null;
  const v = value.trim();
  if (CSS_WIDE.test(v)) return namesOf(prop).map((n) => [n, v.toLowerCase()]);
  if (prop === 'border-image') return borderImageLonghands(v, image);
  const canonical = borderSpecified(prop, v);
  return canonical ? borderLonghands(prop, canonical) : null;
}
