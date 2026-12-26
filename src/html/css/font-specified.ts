// The font properties as `el.style` keeps them (CSS Fonts 4, CSSOM 6.7):
// each longhand held to its grammar and kept in its canonical form, and
// `font` and `font-variant` expanded into their longhands and written back
// from them, '' where the longhands make no value of the shorthand. What
// each answers is Chromium's, Firefox's and WebKit's where they agree, from
// WPT's `css/css-fonts/parsing/` and the shorthand serialization tests.
//
// A `font` names no longhand but the ones it says, and sets every other to
// its initial value, so every one of them is in a block that set it:
// `font: medium serif` reads back as itself only while all of them are.
// A system font (`caption`, `menu`, …) sets every longhand to a value no
// longhand reads back (`SYSTEM_FONT`), as browsers keep it pending, and
// the shorthand reads back as the keyword while all of them say it.

import { familyNameText, readFamilies } from './parse.js';
import {
  mathAngle,
  mathNumber,
  mathPercentage,
  specifiedMath,
} from './math.js';
import { splitCommas, splitValue } from './values.js';
import { readString } from './grammars.js';

const CSS_WIDE = /^(?:inherit|initial|unset|revert|revert-layer|revert-rule)$/i;

const NUMBER = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i;
const MATH = /^[a-z-]+\(/i;

/** A number as CSSOM serializes one. */
function numberText(word: string): string {
  return String(Number(word));
}

/** `font-variant`'s longhands, in the order a block keeps them. */
export const FONT_VARIANT_LONGHANDS = [
  'font-variant-ligatures',
  'font-variant-caps',
  'font-variant-alternates',
  'font-variant-numeric',
  'font-variant-east-asian',
  'font-variant-position',
  'font-variant-emoji',
] as const;

/** `font`'s longhands, in the order a block keeps them: those it says and
 *  those it only sets back (CSS Fonts 4, 2.8). */
export const FONT_LONGHANDS = [
  'font-style',
  ...FONT_VARIANT_LONGHANDS,
  'font-weight',
  'font-width',
  'font-size',
  'line-height',
  'font-family',
  'font-optical-sizing',
  'font-size-adjust',
  'font-kerning',
  'font-feature-settings',
  'font-variation-settings',
  'font-language-override',
] as const;

/** What `font` sets each longhand to where it does not say it. */
const FONT_INITIAL: Record<string, string> = {
  'font-style': 'normal',
  'font-variant-ligatures': 'normal',
  'font-variant-caps': 'normal',
  'font-variant-alternates': 'normal',
  'font-variant-numeric': 'normal',
  'font-variant-east-asian': 'normal',
  'font-variant-position': 'normal',
  'font-variant-emoji': 'normal',
  'font-weight': 'normal',
  'font-width': 'normal',
  'line-height': 'normal',
  'font-optical-sizing': 'auto',
  'font-size-adjust': 'none',
  'font-kerning': 'auto',
  'font-feature-settings': 'normal',
  'font-variation-settings': 'normal',
  'font-language-override': 'normal',
};

/** The legacy name of a font property, and the one a block keeps it by
 *  (CSS Fonts 4, 2.7: `font-stretch` is `font-width`'s). */
export const FONT_LEGACY_NAMES: Readonly<Record<string, string>> = {
  'font-stretch': 'font-width',
};

/** The system fonts `font` names (CSS Fonts 4, 2.8), and the three control
 *  sizes Blink and WebKit take besides. */
const SYSTEM_FONTS =
  /^(?:caption|icon|menu|message-box|small-caption|status-bar|-webkit-(?:mini-|small-)?control)$/i;

/** The system font a `font` is, in lower case, or null for any other. */
export function systemFontKeyword(value: string): string | null {
  const text = value.trim();
  return SYSTEM_FONTS.test(text) ? text.toLowerCase() : null;
}

/** The value a system font sets each longhand to, which no longhand
 *  reads back, and the cascade takes the system font's for
 *  (`systemLonghand`). */
const SYSTEM_PREFIX = '-rx-system-font(';
function systemFontValue(keyword: string): string {
  return `${SYSTEM_PREFIX}${keyword.toLowerCase()})`;
}
/** The system font a longhand's value says, or null. */
export function systemFontOf(value: string | null): string | null {
  if (!value || !value.startsWith(SYSTEM_PREFIX)) return null;
  return value.slice(SYSTEM_PREFIX.length, -1);
}
/** Whether a value is one a system font set, which reads back as ''. */
export function isSystemFontValue(value: string): boolean {
  return value.startsWith(SYSTEM_PREFIX);
}

// --- the longhands -----------------------------------------------------

const WIDTHS = [
  'ultra-condensed',
  'extra-condensed',
  'condensed',
  'semi-condensed',
  'normal',
  'semi-expanded',
  'expanded',
  'extra-expanded',
  'ultra-expanded',
];
const WIDTH_PERCENT: Record<string, string> = {
  '50': 'ultra-condensed',
  '62.5': 'extra-condensed',
  '75': 'condensed',
  '87.5': 'semi-condensed',
  '100': 'normal',
  '112.5': 'semi-expanded',
  '125': 'expanded',
  '150': 'extra-expanded',
  '200': 'ultra-expanded',
};

/** A `font-width` as the keyword `font` writes it: its own, or the one a
 *  percentage is, written or in a calculation that is only it (as every
 *  engine has `calc(50%)`); null where it is no keyword's. */
function widthKeyword(width: string): string | null {
  if (WIDTHS.includes(width)) return width;
  const pct = /^(?:calc\(\s*)?([+-]?[\d.]+(?:e[+-]?\d+)?)%(?:\s*\))?$/i.exec(
    width,
  );
  if (!pct) return null;
  if (width.startsWith('calc') !== width.endsWith(')')) return null;
  return WIDTH_PERCENT[numberText(pct[1])] ?? null;
}

/** `font-weight`: a keyword, a number from 1 to 1000, or a calculation
 *  coming to a number, which is clamped as it computes. */
function fontWeight(word: string): string | null | undefined {
  const lower = word.toLowerCase();
  if (/^(?:normal|bold|bolder|lighter)$/.test(lower)) return lower;
  if (NUMBER.test(word)) {
    const n = Number(word);
    return n >= 1 && n <= 1000 ? numberText(word) : null;
  }
  if (MATH.test(word)) return mathNumber(word);
  return null;
}

/** `font-width`: a keyword, a percentage of nought or more, or a
 *  calculation coming to one. */
function fontWidth(word: string): string | null | undefined {
  const lower = word.toLowerCase();
  if (WIDTHS.includes(lower)) return lower;
  if (/%$/.test(word) && NUMBER.test(word.slice(0, -1))) {
    const n = Number(word.slice(0, -1));
    return n >= 0 ? `${numberText(word.slice(0, -1))}%` : null;
  }
  if (MATH.test(word)) return mathPercentage(word);
  return null;
}

const ANGLE =
  /^([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)(deg|grad|rad|turn)$/i;
const TO_DEGREES: Record<string, number> = {
  deg: 1,
  grad: 0.9,
  rad: 180 / Math.PI,
  turn: 360,
};

/** An oblique's angle: a literal from -90deg to 90deg as written, its
 *  number canonical, or a calculation coming to an angle. */
function obliqueAngle(word: string): string | null | undefined {
  const m = ANGLE.exec(word);
  if (m) {
    const degrees = Number(m[1]) * TO_DEGREES[m[2].toLowerCase()];
    if (degrees < -90 || degrees > 90) return null;
    return `${numberText(m[1])}${m[2].toLowerCase()}`;
  }
  if (MATH.test(word)) return mathAngle(word);
  return null;
}

/** `font-style`: `normal`, `italic`, or `oblique` and perhaps an angle,
 *  an oblique of nought being `normal`. */
function fontStyle(value: string): string | null | undefined {
  const words = splitValue(value);
  const first = words[0]?.toLowerCase();
  if (words.length === 1) {
    return first === 'normal' || first === 'italic' || first === 'oblique'
      ? first
      : null;
  }
  if (words.length !== 2 || first !== 'oblique') return null;
  const angle = obliqueAngle(words[1]);
  if (angle == null) return angle;
  if (/^[+-]?0*(?:\.0+)?(?:deg|grad|rad|turn)$/i.test(angle)) return 'normal';
  return `oblique ${angle}`;
}

/** `font-family`: names, each a string or identifiers, as they serialize
 *  (`familyNameText`), a bare generic family in lower case. */
function fontFamily(value: string): string | null {
  const names = readFamilies(value);
  if (!names || !names.length) return null;
  return names
    .map((family) =>
      !family.quoted &&
      /^(?:serif|sans-serif|cursive|fantasy|monospace|system-ui|math|-webkit-body)$/.test(
        family.name,
      )
        ? family.name
        : familyNameText(family.name),
    )
    .join(', ');
}

const SIZE_KEYWORDS =
  /^(?:xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|larger|smaller|math)$/i;
const LENGTH = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)([a-z]+|%)?$/i;

/** `font-size`: a keyword, a length or percentage of nought or more, or a
 *  calculation, as written but its number canonical. */
function fontSize(word: string): string | null | undefined {
  if (SIZE_KEYWORDS.test(word)) return word.toLowerCase();
  if (MATH.test(word)) return specifiedMath('font-size', word);
  const m = LENGTH.exec(word);
  if (!m) return null;
  const n = Number(m[1]);
  if (n < 0) return null;
  if (!m[2]) return n === 0 ? '0px' : null;
  return `${numberText(m[1])}${m[2].toLowerCase()}`;
}

/** `line-height`: `normal`, a number, a length or a percentage, none
 *  below nought, or a calculation, as written but its number canonical. */
function lineHeight(word: string): string | null | undefined {
  const lower = word.toLowerCase();
  if (lower === 'normal') return lower;
  if (MATH.test(word)) return undefined;
  const m = LENGTH.exec(word);
  if (!m) return null;
  if (Number(m[1]) < 0) return null;
  return `${numberText(m[1])}${m[2] ? m[2].toLowerCase() : ''}`;
}

/** Keywords each at most once, in groups of which at most one is taken,
 *  written back in the order the groups are listed. */
function keywordGroups(
  value: string,
  groups: readonly (readonly string[])[],
): string | null {
  const words = splitValue(value.toLowerCase());
  if (!words.length) return null;
  const taken: (string | null)[] = groups.map(() => null);
  for (const w of words) {
    const g = groups.findIndex((group) => group.includes(w));
    if (g < 0 || taken[g] !== null) return null;
    taken[g] = w;
  }
  return taken.filter(Boolean).join(' ');
}

const LIGATURE_GROUPS = [
  ['common-ligatures', 'no-common-ligatures'],
  ['discretionary-ligatures', 'no-discretionary-ligatures'],
  ['historical-ligatures', 'no-historical-ligatures'],
  ['contextual', 'no-contextual'],
];
const NUMERIC_GROUPS = [
  ['lining-nums', 'oldstyle-nums'],
  ['proportional-nums', 'tabular-nums'],
  ['diagonal-fractions', 'stacked-fractions'],
  ['ordinal'],
  ['slashed-zero'],
];
const EAST_ASIAN_GROUPS = [
  ['jis78', 'jis83', 'jis90', 'jis04', 'simplified', 'traditional'],
  ['full-width', 'proportional-width'],
  ['ruby'],
];
const CAPS = [
  'normal',
  'small-caps',
  'all-small-caps',
  'petite-caps',
  'all-petite-caps',
  'unicase',
  'titling-caps',
];

function withNormal(
  groups: readonly (readonly string[])[],
  none = false,
): (value: string) => string | null {
  return (value) => {
    const lower = value.trim().toLowerCase();
    if (lower === 'normal' || (none && lower === 'none')) return lower;
    return keywordGroups(value, groups);
  };
}

const ALTERNATE_ORDER = [
  'stylistic',
  'historical-forms',
  'styleset',
  'character-variant',
  'swash',
  'ornaments',
  'annotation',
];
const ONE_NAME = new Set(['stylistic', 'swash', 'ornaments', 'annotation']);

/** `font-variant-alternates`: `normal`, or each of its forms at most once,
 *  written back in the order CSS lists them. */
function fontVariantAlternates(value: string): string | null {
  const lower = value.trim().toLowerCase();
  if (lower === 'normal') return lower;
  const words = splitValue(value);
  const out: (string | null)[] = ALTERNATE_ORDER.map(() => null);
  for (const w of words) {
    if (w.toLowerCase() === 'historical-forms') {
      if (out[1] !== null) return null;
      out[1] = 'historical-forms';
      continue;
    }
    const m = /^([a-z-]+)\((.*)\)$/i.exec(w);
    if (!m) return null;
    const fn = m[1].toLowerCase();
    const at = ALTERNATE_ORDER.indexOf(fn);
    if (at < 0 || fn === 'historical-forms' || out[at] !== null) return null;
    const args = splitCommas(m[2]);
    if (!args.every((a) => /^-?[a-z_][\w-]*$/i.test(a))) return null;
    if (ONE_NAME.has(fn) && args.length !== 1) return null;
    out[at] = `${fn}(${args.join(', ')})`;
  }
  return out.filter(Boolean).join(' ') || null;
}

const SIZE_ADJUST_METRICS =
  /^(?:ex-height|cap-height|ch-width|ic-width|ic-height)$/;

/** `font-size-adjust`: `none`, or perhaps a metric and then `from-font`
 *  or a number of nought or more, `ex-height` left out. */
function fontSizeAdjust(value: string): string | null | undefined {
  const words = splitValue(value);
  const lower = words.map((w) => w.toLowerCase());
  if (words.length === 1 && lower[0] === 'none') return 'none';
  let metric = 'ex-height';
  let i = 0;
  if (words.length === 2) {
    if (!SIZE_ADJUST_METRICS.test(lower[0])) return null;
    metric = lower[0];
    i = 1;
  } else if (words.length !== 1) return null;
  const w = words[i];
  let amount: string | null | undefined;
  if (lower[i] === 'from-font') amount = 'from-font';
  else if (NUMBER.test(w)) amount = Number(w) >= 0 ? numberText(w) : null;
  else if (MATH.test(w)) amount = mathNumber(w);
  else amount = null;
  if (amount == null) return amount;
  return metric === 'ex-height' ? amount : `${metric} ${amount}`;
}

/** A string as CSSOM serializes one. */
function stringText(text: string): string {
  return `"${text
    .replace(/[\\"]/g, '\\$&')
    .replace(
      /[\x01-\x1f\x7f]/g,
      (c) => `\\${c.charCodeAt(0).toString(16)} `,
    )}"`;
}

/** `font-feature-settings`: `normal`, or tags of four printable ASCII
 *  characters, each with a value of nought or more or `on` or `off`, a
 *  value of 1 left out. */
function fontFeatureSettings(value: string): string | null | undefined {
  if (value.trim().toLowerCase() === 'normal') return 'normal';
  const out: string[] = [];
  for (const item of splitCommas(value)) {
    const s = readString(item);
    if (!s) return null;
    if (!/^[\x20-\x7e]{4}$/.test(s.value)) return null;
    const rest = item.slice(s.end).trim();
    let v = '1';
    if (rest) {
      const lower = rest.toLowerCase();
      if (lower === 'on') v = '1';
      else if (lower === 'off') v = '0';
      else if (/^\+?\d+$/.test(rest)) v = numberText(rest);
      else if (MATH.test(rest)) return undefined;
      else return null;
    }
    out.push(v === '1' ? stringText(s.value) : `${stringText(s.value)} ${v}`);
  }
  return out.join(', ');
}

/** `font-language-override`: `normal`, or a string of one to four
 *  printable ASCII characters, an OpenType language tag (CSS Fonts 4,
 *  3.8), its trailing spaces left out — as the cascade's grammar reads it
 *  (`applyDeclaration`). */
function fontLanguageOverride(value: string): string | null {
  const v = value.trim();
  if (v.toLowerCase() === 'normal') return 'normal';
  const s = readString(v);
  if (!s || s.end !== v.length || !/^[\x20-\x7e]{1,4}$/.test(s.value)) {
    return null;
  }
  return stringText(s.value.replace(/ +$/, ''));
}

/** `font-palette`: a keyword or a dashed identifier, `--` among them. */
function fontPalette(value: string): string | null | undefined {
  const v = value.trim();
  const lower = v.toLowerCase();
  if (lower === 'normal' || lower === 'light' || lower === 'dark') return lower;
  if (/^--[\w-]*$/.test(v)) return v;
  if (/^palette-mix\(/i.test(v)) return undefined;
  return null;
}

const oneOf =
  (...words: string[]) =>
  (value: string): string | null => {
    const lower = value.trim().toLowerCase();
    return words.includes(lower) ? lower : null;
  };

/** The font longhands read here, by name. */
export const FONT_GRAMMARS: Readonly<
  Record<string, (word: string) => string | null | undefined>
> = {
  'font-style': fontStyle,
  'font-weight': (w) => fontWeight(w.trim()),
  'font-width': (w) => fontWidth(w.trim()),
  'font-stretch': (w) => fontWidth(w.trim()),
  'font-size': (w) => fontSize(w.trim()),
  'font-family': fontFamily,
  'font-variant-caps': oneOf(...CAPS),
  'font-variant-ligatures': withNormal(LIGATURE_GROUPS, true),
  'font-variant-numeric': withNormal(NUMERIC_GROUPS),
  'font-variant-east-asian': withNormal(EAST_ASIAN_GROUPS),
  'font-variant-position': oneOf('normal', 'sub', 'super'),
  'font-variant-emoji': oneOf('normal', 'text', 'emoji', 'unicode'),
  'font-variant-alternates': fontVariantAlternates,
  'font-size-adjust': fontSizeAdjust,
  'font-kerning': oneOf('auto', 'normal', 'none'),
  'font-optical-sizing': oneOf('auto', 'none'),
  'font-feature-settings': fontFeatureSettings,
  'font-language-override': fontLanguageOverride,
  'font-palette': fontPalette,
};

// --- font-variant ------------------------------------------------------

/** `font-variant`'s longhands of a value: `normal` and `none`, or what of
 *  each it says, in any order, each longhand at most once. */
function fontVariantParts(value: string): Record<string, string> | null {
  const lower = value.trim().toLowerCase();
  const out: Record<string, string> = Object.fromEntries(
    FONT_VARIANT_LONGHANDS.map((n) => [n, 'normal']),
  );
  if (lower === 'normal') return out;
  if (lower === 'none') {
    out['font-variant-ligatures'] = 'none';
    return out;
  }
  const said: Record<string, string[]> = {};
  const say = (name: string, word: string): void => {
    (said[name] ??= []).push(word);
  };
  for (const w of splitValue(value)) {
    const l = w.toLowerCase();
    if (l === 'normal' || l === 'none') return null;
    if (LIGATURE_GROUPS.some((g) => g.includes(l))) {
      say('font-variant-ligatures', l);
    } else if (CAPS.includes(l)) say('font-variant-caps', l);
    else if (NUMERIC_GROUPS.some((g) => g.includes(l))) {
      say('font-variant-numeric', l);
    } else if (EAST_ASIAN_GROUPS.some((g) => g.includes(l))) {
      say('font-variant-east-asian', l);
    } else if (l === 'sub' || l === 'super') say('font-variant-position', l);
    else if (l === 'text' || l === 'emoji' || l === 'unicode') {
      say('font-variant-emoji', l);
    } else if (l === 'historical-forms' || /^[a-z-]+\(/.test(l)) {
      say('font-variant-alternates', w);
    } else return null;
  }
  for (const [name, words] of Object.entries(said)) {
    const v = FONT_GRAMMARS[name](words.join(' '));
    if (!v || v === 'normal') return null;
    out[name] = v;
  }
  return out;
}

/** `font-variant` from its longhands: `normal` where all are, `none`
 *  where all but its ligatures, which are `none`, are, and otherwise what
 *  is not `normal` of each, '' where the ligatures are `none` with more. */
function fontVariantComposed(
  longhand: (name: string) => string | null,
): string {
  const values = FONT_VARIANT_LONGHANDS.map((n) => {
    const v = longhand(n);
    return systemFontOf(v) !== null ? 'normal' : v;
  });
  if (values.some((v) => v === null)) return '';
  const v = values as string[];
  if (v.some((x) => CSS_WIDE.test(x))) {
    return v.every((x) => x === v[0]) ? v[0] : '';
  }
  if (v.some((x) => /\(/.test(x) && !/^[a-z-]+\(/i.test(x))) return '';
  const rest = v.filter((x, i) => i > 0 && x !== 'normal');
  if (v[0] === 'none') return rest.length ? '' : 'none';
  const said = v.filter((x) => x !== 'normal');
  return said.length ? said.join(' ') : 'normal';
}

// --- font --------------------------------------------------------------

/** What a `font` says: its longhands, each canonical, or null where it is
 *  no `font` (CSS Fonts 4, 2.8). */
function fontParts(value: string): Record<string, string> | null {
  const text = value.trim();
  if (SYSTEM_FONTS.test(text)) {
    const keyword = systemFontValue(text);
    return Object.fromEntries(FONT_LONGHANDS.map((n) => [n, keyword]));
  }
  // the words before the family, each with where it starts, a slash a
  // word of its own
  const words: { word: string; at: number }[] = [];
  let i = 0;
  let depth = 0;
  let start = -1;
  const push = (end: number): void => {
    if (start >= 0) words.push({ word: text.slice(start, end), at: start });
    start = -1;
  };
  for (; i < text.length; i += 1) {
    const c = text[i];
    if (depth === 0 && (c === '"' || c === "'")) break;
    if (c === '(') depth += 1;
    else if (c === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && /\s/.test(c)) {
      push(i);
      continue;
    }
    if (depth === 0 && c === '/') {
      push(i);
      words.push({ word: '/', at: i });
      continue;
    }
    if (start < 0) start = i;
  }
  push(i);
  const parts: Record<string, string> = { ...FONT_INITIAL };
  let style: string | null = null;
  let variant: string | null = null;
  let weight: string | null = null;
  let width: string | null = null;
  let normals = 0;
  let w = 0;
  for (; w < words.length; w += 1) {
    const word = words[w].word;
    const lower = word.toLowerCase();
    if (normals + [style, variant, weight, width].filter(Boolean).length >= 4) {
      break;
    }
    if (lower === 'normal') {
      normals += 1;
      continue;
    }
    if (style === null && (lower === 'italic' || lower === 'oblique')) {
      style = lower;
      if (lower === 'oblique' && words[w + 1]) {
        const angle = obliqueAngle(words[w + 1].word);
        if (angle) {
          style = fontStyle(`oblique ${angle}`) ?? style;
          w += 1;
        }
      }
      continue;
    }
    if (variant === null && lower === 'small-caps') {
      variant = lower;
      continue;
    }
    if (weight === null) {
      const v = fontWeight(word);
      if (v) {
        weight = v;
        continue;
      }
    }
    if (width === null && WIDTHS.includes(lower)) {
      width = lower;
      continue;
    }
    break;
  }
  const sizeWord = words[w]?.word;
  if (!sizeWord) return null;
  const size = fontSize(sizeWord);
  if (!size) return null;
  w += 1;
  let height: string | null = null;
  if (words[w]?.word === '/') {
    const h = words[w + 1]?.word;
    if (!h) return null;
    const v = lineHeight(h);
    if (v === null) return null;
    height = v ?? h;
    w += 2;
  }
  const familyAt = w < words.length ? words[w].at : i;
  const family = fontFamily(text.slice(familyAt));
  if (!family) return null;
  if (style) parts['font-style'] = style;
  if (variant) parts['font-variant-caps'] = variant;
  if (weight) parts['font-weight'] = weight;
  if (width) parts['font-width'] = width;
  parts['font-size'] = size;
  if (height) parts['line-height'] = height;
  parts['font-family'] = family;
  return parts;
}

/** `font` from its longhands, or '' where they make none. */
function fontComposed(longhand: (name: string) => string | null): string {
  const values = FONT_LONGHANDS.map(longhand);
  if (values.some((v) => v === null)) return '';
  const v = Object.fromEntries(
    FONT_LONGHANDS.map((n, i) => [n, values[i] as string]),
  );
  const first = values[0] as string;
  const system = systemFontOf(first);
  if (system !== null || CSS_WIDE.test(first)) {
    return values.every((x) => x === first) ? (system ?? first) : '';
  }
  if (values.some((x) => CSS_WIDE.test(x!) || systemFontOf(x) !== null)) {
    return '';
  }
  for (const [name, initial] of Object.entries(FONT_INITIAL)) {
    if (
      name === 'font-style' ||
      name === 'font-variant-caps' ||
      name === 'font-weight' ||
      name === 'font-width' ||
      name === 'line-height'
    ) {
      continue;
    }
    if (v[name] !== initial) return '';
  }
  const caps = v['font-variant-caps'];
  if (caps !== 'normal' && caps !== 'small-caps') return '';
  const width = widthKeyword(v['font-width']);
  if (!width) return '';
  const out: string[] = [];
  if (v['font-style'] !== 'normal') out.push(v['font-style']);
  if (caps !== 'normal') out.push(caps);
  if (v['font-weight'] !== 'normal') out.push(v['font-weight']);
  if (width !== 'normal') out.push(width);
  out.push(
    v['line-height'] === 'normal'
      ? v['font-size']
      : `${v['font-size']} / ${v['line-height']}`,
  );
  out.push(v['font-family']);
  return out.join(' ');
}

// --- what `specified.ts` asks ----------------------------------------------

/** A font property's value as `el.style` keeps it: canonical, null where
 *  the property does not take it, undefined where this cannot say or the
 *  property is none of these. */
export function fontSpecified(
  name: string,
  value: string,
): string | null | undefined {
  if (name === 'font') {
    const parts = fontParts(value);
    if (!parts) return null;
    const system = systemFontOf(parts['font-style']);
    return system ?? fontComposed((n) => parts[n] ?? null) ?? null;
  }
  if (name === 'font-variant') {
    const parts = fontVariantParts(value);
    return parts ? fontVariantComposed((n) => parts[n]) : null;
  }
  const grammar = FONT_GRAMMARS[name];
  return grammar ? grammar(value) : undefined;
}

/** `font`'s or `font-variant`'s longhands for a value, or null for any
 *  other property or a value it does not take. A CSS-wide keyword sets
 *  each longhand to it. */
export function fontLonghands(
  name: string,
  value: string,
): [string, string][] | null {
  const names =
    name === 'font'
      ? FONT_LONGHANDS
      : name === 'font-variant'
        ? FONT_VARIANT_LONGHANDS
        : null;
  if (!names) return null;
  const v = value.trim();
  if (CSS_WIDE.test(v) || (v === 'none' && name === 'font')) {
    return names.map((n) => [n, v.toLowerCase()]);
  }
  const parts = name === 'font' ? fontParts(v) : fontVariantParts(v);
  return parts ? names.map((n) => [n, parts[n]]) : null;
}

/** `font` or `font-variant` from its longhands, '' where they make none;
 *  null for any other property. */
export function fontShorthandComposed(
  name: string,
  longhand: (name: string) => string | null,
): string | null {
  if (name === 'font') {
    // a longhand a system font set does not answer, but the shorthand does
    return fontComposed(longhand);
  }
  if (name === 'font-variant') return fontVariantComposed(longhand);
  return null;
}

/** The longhands of each font shorthand, the larger first. */
export const FONT_SHORTHANDS: Readonly<Record<string, readonly string[]>> = {
  font: FONT_LONGHANDS,
  'font-variant': FONT_VARIANT_LONGHANDS,
};

/**
 * A block's font longhands as the shorthands they make (CSSOM 6.7.2): at
 * the place of the first longhand of `font`, or else of `font-variant`,
 * every one of whose longhands the block declares, of one priority, and
 * which composes, the shorthand, and the longhands it says no more.
 */
export function collapseFonts<
  D extends { prop: string; value: string; important: boolean },
>(
  declarations: readonly D[],
): (D | { prop: string; value: string; important: boolean })[] {
  if (!declarations.some((d) => d.prop === 'font-variant-caps')) {
    return declarations as D[];
  }
  const last = new Map<string, D>();
  for (const d of declarations) last.set(d.prop, d);
  const done = new Set<string>();
  const out: (D | { prop: string; value: string; important: boolean })[] = [];
  for (const d of declarations) {
    if (done.has(d.prop) || last.get(d.prop) !== d) continue;
    let placed = false;
    for (const [name, names] of Object.entries(FONT_SHORTHANDS)) {
      if (!names.includes(d.prop)) continue;
      if (names.some((n) => !last.has(n) || done.has(n))) continue;
      if (names.some((n) => last.get(n)!.important !== d.important)) continue;
      // and a width `font` writes as a keyword only where it is one: a
      // percentage kept in the shorthand would read back as the keyword
      // (WPT's font-shorthand-serialization-font-stretch)
      const width = last.get('font-width')?.value;
      if (
        name === 'font' &&
        width !== undefined &&
        systemFontOf(width) === null &&
        !CSS_WIDE.test(width.trim()) &&
        !WIDTHS.includes(width.trim().toLowerCase())
      ) {
        continue;
      }
      const value = fontShorthandComposed(
        name,
        (n) => last.get(n)?.value ?? null,
      );
      if (!value) continue;
      out.push({ prop: name, value, important: d.important });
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
