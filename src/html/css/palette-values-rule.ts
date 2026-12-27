// An `@font-palette-values` rule (CSS Fonts 4, 9.2 and 11.3): the dashed name
// it gives a palette, and its three descriptors, each the last of its
// declarations its grammar takes. `CSSFontPaletteValuesRule` reads it as
// text, and a style whose `font-palette` names it as the palette its text is
// drawn in (`paletteOfRule`), by an engine that draws a colour font.
import { colorPropertySpecified } from './borders-specified.js';
import { parseMathFactor } from './calc.js';
import { SYSTEM_COLOR } from './color.js';
import { mathNumber } from './math.js';
import type { Declaration } from './parse.js';
import {
  GENERIC_KEYWORDS,
  keyedFamily,
  readFamilyName,
  readIdent,
  startsIdent,
} from './parse.js';
import { serializeIdent } from './specified.js';
import type { FontPalette } from './style.js';
import { lengthIn } from './transform.js';
import { parseColor, splitCommas, splitValue } from './values.js';
import type { UnitContext } from './values.js';

/** What a rule says: each descriptor as it serializes, `''` where none of
 *  its declarations was taken. */
export interface PaletteValuesParts {
  name: string;
  fontFamily: string;
  basePalette: string;
  overrideColors: string;
}

/** The palette's name, a `<dashed-ident>` and nothing else, escapes read;
 *  null for a prelude that is none, which drops the rule. */
export function paletteValuesName(prelude: string): string | null {
  const text = prelude.trim();
  if (!text.startsWith('--') || !startsIdent(text, 0)) return null;
  const { value, end } = readIdent(text, 0);
  return end === text.length ? value : null;
}

/** A `font-family` descriptor: family names, and no generic family. */
function familyText(value: string): string | null {
  const names: string[] = [];
  for (const written of splitCommas(value)) {
    const family = readFamilyName(written.trim());
    // an empty string is a family's name like any (WPT's
    // font-palette-values-invalid keeps `font-family: ""`)
    if (!family || (!family.quoted && !family.name)) return null;
    if (!family.quoted && GENERIC_KEYWORDS.has(family.name)) return null;
    names.push(
      family.quoted
        ? `"${family.name.replace(/[\\"]/g, '\\$&')}"`
        : family.name,
    );
  }
  return names.length ? names.join(', ') : null;
}

/** What a length in a rule's math function is measured in: no element's, so
 *  the initial font's. */
const CHECK: UnitContext = { em: 16, rem: 16, vw: 1, vh: 1, scale: 1 };

/** A palette's or a colour's index, an integer not below 0: written so, or
 *  a math function of a number, rounded to one and held at 0 (CSS Values 4,
 *  10.12); null where it is none. */
function indexOf(word: string): number | null {
  if (/^\+?\d+$/.test(word)) return Number(word);
  if (!/^[a-z-]+\(/i.test(word) || !mathNumber(word)) return null;
  const n = parseMathFactor(word.toLowerCase(), lengthIn(CHECK));
  return n === null ? null : Math.max(0, Math.floor(n + 0.5));
}

/** `base-palette`: `light`, `dark` or an integer not below 0. */
function basePaletteText(value: string): string | null {
  const v = value.trim();
  if (/^(?:light|dark)$/i.test(v)) return v.toLowerCase();
  const index = indexOf(v);
  return index === null ? null : String(index);
}

/** A colour of `override-colors`: an absolute colour, which no
 *  `currentcolor`, system colour or `light-dark()` is, anywhere in it. */
function absoluteColorText(value: string): string | null {
  const v = value.trim();
  if (!v || parseColor(v) === null) return null;
  if (/currentcolor|light-dark\(/i.test(v) || SYSTEM_COLOR.test(v)) {
    return null;
  }
  return colorPropertySpecified(v) ?? v;
}

/** `override-colors`: a list of an index not below 0 and a colour. */
function overrideColorsText(value: string): string | null {
  const out: string[] = [];
  for (const entry of splitCommas(value)) {
    const [at, colourText, ...more] = splitValue(entry.trim());
    const index = at === undefined ? null : indexOf(at);
    if (index === null || colourText === undefined || more.length) return null;
    const colour = absoluteColorText(colourText);
    if (colour === null) return null;
    out.push(`${index} ${colour}`);
  }
  return out.length ? out.join(', ') : null;
}

const DESCRIPTORS: Record<
  string,
  [keyof PaletteValuesParts, (value: string) => string | null]
> = {
  'font-family': ['fontFamily', familyText],
  'base-palette': ['basePalette', basePaletteText],
  'override-colors': ['overrideColors', overrideColorsText],
};

/** What a rule's prelude and declarations come to; null where its prelude
 *  names no palette. */
export function paletteValuesParts(
  prelude: string,
  declarations: readonly Declaration[],
): PaletteValuesParts | null {
  const name = paletteValuesName(prelude);
  if (name === null) return null;
  const parts: PaletteValuesParts = {
    name,
    fontFamily: '',
    basePalette: '',
    overrideColors: '',
  };
  for (const d of declarations) {
    if (d.important) continue;
    const descriptor = DESCRIPTORS[d.prop.toLowerCase()];
    if (!descriptor) continue;
    const text = descriptor[1](d.value);
    if (text !== null) parts[descriptor[0]] = text;
  }
  return parts;
}

/** The rule as the CSSOM serializes it. */
export function paletteValuesText(parts: PaletteValuesParts): string {
  let out = `@font-palette-values ${serializeIdent(parts.name)} { `;
  if (parts.fontFamily) out += `font-family: ${parts.fontFamily}; `;
  if (parts.basePalette) out += `base-palette: ${parts.basePalette}; `;
  if (parts.overrideColors) {
    out += `override-colors: ${parts.overrideColors}; `;
  }
  return `${out}}`;
}

/** What a rule comes to for text in one of its families: the families as a
 *  style's list keys them (`keyedFamily`), and the palette. */
export function paletteOfRule(parts: PaletteValuesParts): {
  families: string[];
  palette: FontPalette;
} {
  const palette: FontPalette = {};
  const { basePalette: base, overrideColors } = parts;
  if (base === 'light' || base === 'dark') palette.base = base;
  else if (base) palette.base = Number(base);
  for (const entry of overrideColors ? splitCommas(overrideColors) : []) {
    const text = entry.trim();
    const space = text.indexOf(' ');
    const color = parseColor(text.slice(space + 1));
    if (color === null) continue;
    (palette.colors ??= {})[Number(text.slice(0, space))] = color;
  }
  return {
    families: splitCommas(parts.fontFamily)
      .map((name) => readFamilyName(name.trim()))
      .filter((family) => family !== null)
      .map((family) => keyedFamily(family).toLowerCase()),
    palette,
  };
}
