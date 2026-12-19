// An `@font-palette-values` rule as the CSSOM reads it (CSS Fonts 4, 9.2 and
// 11.3): the dashed name it gives a palette, and its three descriptors,
// each the last of its declarations its grammar takes. No text here is set
// in a palette, since no engine draws a colour glyph's layers yet, so this
// is all the rule is: what `CSSFontPaletteValuesRule` says of it.
import { colorPropertySpecified } from './borders-specified.js';
import { SYSTEM_COLOR } from './color.js';
import type { Declaration } from './parse.js';
import {
  GENERIC_KEYWORDS,
  readFamilyName,
  readIdent,
  startsIdent,
} from './parse.js';
import { serializeIdent } from './specified.js';
import { parseColor, splitCommas } from './values.js';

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

/** `base-palette`: `light`, `dark` or an integer not below 0. */
function basePaletteText(value: string): string | null {
  const v = value.trim();
  if (/^(?:light|dark)$/i.test(v)) return v.toLowerCase();
  if (/^\+?\d+$/.test(v)) return String(Number(v));
  return null;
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
    const m = /^\s*(\+?\d+)\s+([\s\S]+)$/.exec(entry);
    if (!m) return null;
    const colour = absoluteColorText(m[2]);
    if (colour === null) return null;
    out.push(`${Number(m[1])} ${colour}`);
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
