// An `@font-feature-values` rule as the CSSOM reads it (CSS Fonts 4, 6.9 and
// 11.2): the families it is for, its `font-display`, and the names each
// feature type's blocks give numbers to, merged across blocks of one type,
// each name where it first came and with the value it last had. The cascade
// reads the same rule more leniently (`parseFeatureValues`), for the values
// a document's text is set with; this is what `CSSFontFeatureValuesRule`
// says of it, and what the rule serializes as.
import {
  GENERIC_KEYWORDS,
  readFamilyName,
  readIdent,
  startsIdent,
} from './parse.js';
import { serializeIdent } from './specified.js';
import { splitCommas } from './values.js';

/** The feature types a rule holds a block of, in the order the CSSOM
 *  serializes them (csswg-drafts#14658), with how many numbers a name of
 *  each takes. */
export const FEATURE_VALUE_TYPES: readonly [
  type: string,
  least: number,
  most: number,
][] = [
  ['swash', 1, 1],
  ['stylistic', 1, 1],
  ['ornaments', 1, 1],
  ['annotation', 1, 1],
  ['character-variant', 1, 2],
  ['styleset', 1, Infinity],
  ['historical-forms', 1, 1],
];

/** A rule's parts, as the facade is handed them: its families written as a
 *  list is serialized, its `font-display`, and each type's names, in order,
 *  with their numbers. */
export interface FeatureValuesParts {
  families: string;
  display: string | null;
  blocks: [type: string, values: [name: string, numbers: number[]][]][];
}

const DISPLAY = /^(?:auto|block|swap|fallback|optional)$/i;

/**
 * Where what starts at `at` ends: an escape, a string or a block of any
 * bracket, read whole, or the one character there. The end of the text
 * closes what is open, as it closes a rule (CSS Syntax 3, 5.4).
 */
function skip(text: string, at: number): number {
  const c = text[at];
  if (c === '\\') return Math.min(text.length, at + 2);
  if (c === '"' || c === "'") {
    let i = at + 1;
    while (i < text.length && text[i] !== c && text[i] !== '\n') {
      i += text[i] === '\\' ? 2 : 1;
    }
    return Math.min(text.length, i + 1);
  }
  const close = c === '{' ? '}' : c === '(' ? ')' : c === '[' ? ']' : null;
  if (!close) return at + 1;
  let i = at + 1;
  while (i < text.length && text[i] !== close) i = skip(text, i);
  return Math.min(text.length, i + 1);
}

/** Where the first of `stops` at the top level of `text` is from `at` on,
 *  or its length. */
function topLevel(text: string, at: number, stops: string): number {
  let i = at;
  while (i < text.length && !stops.includes(text[i])) i = skip(text, i);
  return i;
}

/** A `@font-feature-values` prelude's families, each as a list serializes
 *  it, or null where one is no family name: a generic family unquoted, a
 *  dashed identifier, or no name at all. */
export function featureValuesFamilies(prelude: string): string | null {
  const names: string[] = [];
  for (const written of splitCommas(prelude.trim())) {
    const family = readFamilyName(written.trim());
    if (!family) return null;
    if (!family.quoted) {
      const first = family.name.split(' ')[0].toLowerCase();
      if (GENERIC_KEYWORDS.has(first) || first.startsWith('--')) return null;
    }
    names.push(familyText(family.name));
  }
  return names.length ? names.join(', ') : null;
}

/** A family's name as the rule serializes it: identifiers where every word
 *  reads back as one, else a string. */
function familyText(name: string): string {
  const words = name.split(' ');
  const bare = words.every(
    (w) =>
      w !== '' &&
      startsIdent(w, 0) &&
      readIdent(w, 0).end === w.length &&
      readIdent(w, 0).value === w,
  );
  return bare && !GENERIC_KEYWORDS.has(words[0].toLowerCase())
    ? name
    : `"${name.replace(/[\\"]/g, '\\$&')}"`;
}

/** A name a block gives numbers to: one identifier, its escapes read, or
 *  null. */
function valueName(written: string): string | null {
  const name = written.trim();
  if (!name || !startsIdent(name, 0)) return null;
  const ident = readIdent(name, 0);
  return ident.end === name.length ? ident.value : null;
}

/** A declaration's numbers: whole numbers not below nought, as many as the
 *  type takes, or null. */
function valueNumbers(
  written: string,
  least: number,
  most: number,
): number[] | null {
  const words = written.trim().split(/[ \t\n\r\f]+/);
  if (!words[0]) return null;
  const numbers: number[] = [];
  for (const word of words) {
    if (!/^\+?\d+$/.test(word)) return null;
    numbers.push(Number(word));
  }
  return numbers.length >= least && numbers.length <= most ? numbers : null;
}

/**
 * A `@font-feature-values` rule's parts, or null where it is no rule: its
 * prelude names no families, or it has no block. A block of a type the
 * rule does not know, or one with a prelude, is passed over, and so is a
 * declaration in a block that is not one name and the numbers its type
 * takes, without what is around it.
 */
export function featureValuesParts(text: string): FeatureValuesParts | null {
  const head = /^@font-feature-values(?![\w-])/i.exec(text);
  if (!head) return null;
  const open = topLevel(text, head[0].length, '{;');
  if (text[open] !== '{') return null;
  const families = featureValuesFamilies(text.slice(head[0].length, open));
  if (families === null) return null;
  const end = topLevel(text, open + 1, '}');
  const body = text.slice(open + 1, end);
  let display: string | null = null;
  const blocks = new Map<string, Map<string, number[]>>();
  let i = 0;
  while (i < body.length) {
    const c = body[i];
    if (c === ';' || /[ \t\n\r\f]/.test(c)) {
      i += 1;
      continue;
    }
    if (c === '@') {
      const name = startsIdent(body, i + 1) ? readIdent(body, i + 1) : null;
      const stop = topLevel(body, name ? name.end : i + 1, '{;');
      if (body[stop] !== '{') {
        i = stop + 1;
        continue;
      }
      const close = topLevel(body, stop + 1, '}');
      const type = name?.value.toLowerCase() ?? '';
      const limits = FEATURE_VALUE_TYPES.find(([t]) => t === type);
      if (limits && body.slice(name!.end, stop).trim() === '') {
        let values = blocks.get(type);
        if (!values) blocks.set(type, (values = new Map()));
        readDeclarations(body.slice(stop + 1, close), limits, values);
      }
      i = close + 1;
      continue;
    }
    // a declaration, or where a block comes before any colon, a qualified
    // rule, which ends with its block (CSS Syntax 3, 5.4.4): `styleset {
    // a: 1 }` takes nothing after it with it
    const stop = topLevel(body, i, ';{');
    if (
      body[stop] === '{' &&
      topLevel(body.slice(i, stop), 0, ':') >= stop - i
    ) {
      i = skip(body, stop);
      continue;
    }
    const end = topLevel(body, i, ';');
    const declaration = body.slice(i, end);
    const colon = topLevel(declaration, 0, ':');
    if (
      colon < declaration.length &&
      declaration.slice(0, colon).trim().toLowerCase() === 'font-display'
    ) {
      const value = declaration.slice(colon + 1).trim();
      if (DISPLAY.test(value)) display = value.toLowerCase();
    }
    i = end + 1;
  }
  return {
    families,
    display,
    blocks: FEATURE_VALUE_TYPES.filter(([type]) => blocks.has(type)).map(
      ([type]) => [type, [...blocks.get(type)!]],
    ),
  };
}

function readDeclarations(
  block: string,
  [, least, most]: readonly [string, number, number],
  into: Map<string, number[]>,
): void {
  let i = 0;
  while (i < block.length) {
    const stop = topLevel(block, i, ';');
    const declaration = block.slice(i, stop);
    i = stop + 1;
    const colon = topLevel(declaration, 0, ':');
    if (colon >= declaration.length) continue;
    const name = valueName(declaration.slice(0, colon));
    const numbers =
      name === null
        ? null
        : valueNumbers(declaration.slice(colon + 1), least, most);
    if (name !== null && numbers) into.set(name, numbers);
  }
}

/** Whether a feature type takes as many numbers (CSS Fonts 4, 11.2). */
export function featureValuesCount(type: string, count: number): boolean {
  const limits = FEATURE_VALUE_TYPES.find(([t]) => t === type);
  return !!limits && count >= limits[1] && count <= limits[2];
}

/** A rule's parts as its text: the CSSOM's serialization (CSS Fonts 4,
 *  11.2), its `font-display` first, then each type with a name in the
 *  order `FEATURE_VALUE_TYPES` has them. */
export function featureValuesText(parts: FeatureValuesParts): string {
  const items: string[] = [];
  if (parts.display) items.push(`font-display: ${parts.display};`);
  for (const [type, values] of parts.blocks) {
    if (!values.length) continue;
    const declarations = values
      .map(
        ([name, numbers]) => `${serializeIdent(name)}: ${numbers.join(' ')};`,
      )
      .join(' ');
    items.push(`@${type} { ${declarations} }`);
  }
  return `@font-feature-values ${parts.families} { ${items.length ? `${items.join(' ')} ` : ''}}`;
}
