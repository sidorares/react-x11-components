// What a `@font-face` rule's descriptors are, as its `style` reads them
// back (CSS Fonts 4, 4; CSS Fonts 5, 4.11 and 4.12): the grammar of each,
// and the form a browser serializes it in. A descriptor that is none of its
// grammar is dropped, as a declaration is, and the one before it stands;
// one this knows no grammar for is kept as written.
//
// It is the grammar a page reads, and the cascade loads faces by its own
// reading of the rule (`parseFontFace` in `parse.ts`), which takes less.
import { parseMathChannel, parseMathNumber } from './calc.js';
import { readFamilyName } from './parse.js';
import {
  isMathFunction,
  parseNumber,
  splitCommas,
  splitValue,
} from './values.js';

/** The name a descriptor is kept under: `font-width` is `font-stretch`'s
 *  CSS Fonts 4 name, and one descriptor with it. */
export function faceDescriptorName(name: string): string {
  const lower = name.toLowerCase();
  return lower === 'font-width' ? 'font-stretch' : lower;
}

/**
 * A descriptor's value in the form a browser writes it back, null where it
 * is none of its grammar, and undefined for a descriptor this has no
 * grammar for, which is kept as written.
 */
export function faceDescriptor(
  name: string,
  value: string,
): string | null | undefined {
  const v = value.trim();
  if (!v) return null;
  switch (faceDescriptorName(name)) {
    case 'src':
      return sourcesOf(v);
    case 'font-family':
      return familyOf(v);
    case 'font-weight':
      return rangeOf(v, weightOf, ['auto', 'normal', 'bold']);
    case 'font-stretch':
      return rangeOf(v, stretchOf, ['auto', ...STRETCH_KEYWORDS]);
    case 'font-style':
      return styleOf(v);
    case 'size-adjust':
      return percentageOf(v);
    case 'ascent-override':
    case 'descent-override':
    case 'line-gap-override':
      return v.toLowerCase() === 'normal' ? 'normal' : percentageOf(v);
    case 'unicode-range':
      return urangesOf(v);
    case 'font-display': {
      const word = v.toLowerCase();
      return /^(?:auto|block|swap|fallback|optional)$/.test(word) ? word : null;
    }
    case 'font-feature-settings':
      return settingsOf(v, featureOf);
    case 'font-variation-settings':
      return settingsOf(v, variationOf);
    default:
      return undefined;
  }
}

const STRETCH_KEYWORDS = [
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

/** A number as CSSOM writes it. */
function numberText(n: number): string {
  return String(Object.is(n, -0) ? 0 : Math.round(n * 1e6) / 1e6);
}

/** One bound of a range: its text, and its value where it is no
 *  calculation, which a range's ends are held to its limits by. */
interface Bound {
  text: string;
  value: number | null;
}

/** A keyword alone, or one or two bounds, the second dropped where it is
 *  the first again (CSS Fonts 4, 4.3 and 4.4). */
function rangeOf(
  value: string,
  bound: (word: string) => Bound | null,
  keywords: readonly string[],
): string | null {
  const words = splitValue(value);
  if (words.length === 1 && keywords.includes(words[0].toLowerCase())) {
    return words[0].toLowerCase();
  }
  if (words.length > 2) return null;
  const bounds: Bound[] = [];
  for (const word of words) {
    const b = bound(word);
    if (!b) return null;
    bounds.push(b);
  }
  if (bounds.length === 2 && bounds[0].text === bounds[1].text) {
    bounds.pop();
  }
  return bounds.map((b) => b.text).join(' ');
}

/** A weight: a number from 1 to 1000, or a calculation, which is held to
 *  them later, written as the number it comes to. */
function weightOf(word: string): Bound | null {
  if (isMathFunction(word)) {
    const n = parseMathNumber(word);
    return n === null ? null : { text: `calc(${numberText(n)})`, value: null };
  }
  const n = parseNumber(word);
  if (n === null || n < 1 || n > 1000) return null;
  return { text: numberText(n), value: n };
}

/** A width: a keyword, a percentage no less than nought, or a calculation
 *  of percentages, written as the percentage it comes to. */
function stretchOf(word: string): Bound | null {
  const keyword = word.toLowerCase();
  if (STRETCH_KEYWORDS.includes(keyword)) return { text: keyword, value: null };
  if (isMathFunction(word)) {
    const channel = parseMathChannel(word);
    return channel && channel.unit === '%'
      ? { text: `calc(${numberText(channel.value)}%)`, value: null }
      : null;
  }
  const m = /^([+-]?(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?)%$/i.exec(word);
  if (!m || Number(m[1]) < 0) return null;
  return { text: `${numberText(Number(m[1]))}%`, value: Number(m[1]) };
}

/** Degrees in each angle unit. */
const DEGREES: Readonly<Record<string, number>> = {
  deg: 1,
  grad: 0.9,
  rad: 180 / Math.PI,
  turn: 360,
};

/** An angle of `oblique`: from -90deg to 90deg, or a calculation, which is
 *  held to them later and is written as it was. */
function angleOf(word: string): Bound | null {
  if (isMathFunction(word)) {
    const channel = parseMathChannel(word);
    if (!channel || channel.unit !== 'deg') return null;
    return { text: word.replace(/\s+/g, ' '), value: channel.value };
  }
  const m = /^([+-]?(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?)(deg|grad|rad|turn)$/i.exec(
    word,
  );
  if (!m) return null;
  const deg = Number(m[1]) * DEGREES[m[2].toLowerCase()];
  if (deg < -90 || deg > 90) return null;
  return { text: `${numberText(deg)}deg`, value: deg };
}

/** `font-style`: a keyword, or `oblique` and one or two angles, where an
 *  oblique of nought is `normal`. */
function styleOf(value: string): string | null {
  const words = splitValue(value);
  const first = words[0].toLowerCase();
  if (words.length === 1) {
    return /^(?:auto|normal|italic|oblique)$/.test(first) ? first : null;
  }
  if (first !== 'oblique' || words.length > 3) return null;
  const angles: Bound[] = [];
  for (const word of words.slice(1)) {
    const angle = angleOf(word);
    if (!angle) return null;
    angles.push(angle);
  }
  if (angles.length === 2 && angles[0].text === angles[1].text) angles.pop();
  if (angles.length === 1 && angles[0].value === 0) return 'normal';
  return `oblique ${angles.map((a) => a.text).join(' ')}`;
}

/** A percentage no less than nought, or a calculation of one. */
function percentageOf(value: string): string | null {
  if (isMathFunction(value)) {
    const channel = parseMathChannel(value);
    return channel && channel.unit === '%' && channel.value >= 0
      ? `calc(${numberText(channel.value)}%)`
      : null;
  }
  const m = /^(\+?(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?)%$/i.exec(value);
  return m ? value.toLowerCase() : null;
}

/** `font-feature-settings` and `font-variation-settings` (CSS Fonts 4,
 *  4.8 and 4.9): `normal`, or a list of a tag of four printable ASCII
 *  characters each, a string, and the value that goes with it, written
 *  with double quotes whichever the rule wrote. */
function settingsOf(
  value: string,
  item: (tag: string, rest: string) => string | null,
): string | null {
  if (value.toLowerCase() === 'normal') return 'normal';
  const out: string[] = [];
  for (const part of splitCommas(value)) {
    const m = /^(["'])((?:\\[\s\S]|(?!\1)[^\\])*)\1\s*([\s\S]*)$/.exec(
      part.trim(),
    );
    if (!m) return null;
    const tag = unescapeText(m[2]);
    if (!/^[\x20-\x7e]{4}$/.test(tag)) return null;
    const said = item(tag, m[3].trim());
    if (said === null) return null;
    out.push(said);
  }
  return out.length ? out.join(', ') : null;
}

/** A feature and its value: `on` or none is 1, written as the tag alone,
 *  and `off` is 0. */
function featureOf(tag: string, rest: string): string | null {
  const lower = rest.toLowerCase();
  let n: number | null;
  if (!rest || lower === 'on') n = 1;
  else if (lower === 'off') n = 0;
  else if (isMathFunction(rest)) n = parseMathNumber(rest);
  else n = /^\+?\d+$/.test(rest) ? Number(rest) : null;
  if (n === null || n < 0 || !Number.isInteger(n)) return null;
  return n === 1 ? stringText(tag) : `${stringText(tag)} ${numberText(n)}`;
}

/** An axis and the number it is set at. */
function variationOf(tag: string, rest: string): string | null {
  const n = isMathFunction(rest) ? parseMathNumber(rest) : parseNumber(rest);
  return n === null ? null : `${stringText(tag)} ${numberText(n)}`;
}

/** A face's family: one name, as `font-family` writes a name it has to
 *  quote, or null for a list or none. */
function familyOf(value: string): string | null {
  const read = readFamilyName(value);
  if (!read || read.name.includes(',')) return null;
  return value;
}

/** A string as CSSOM serializes it (CSSOM 2.1). */
function stringText(text: string): string {
  let out = '"';
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (ch === '"' || ch === '\\') out += `\\${ch}`;
    else if (code < 0x20 || code === 0x7f) out += `\\${code.toString(16)} `;
    else out += ch;
  }
  return `${out}"`;
}

/** What a quoted string says, its escapes read, or null where it is no
 *  string. */
function stringOf(token: string): string | null {
  // one string, which ends at its first unescaped quote of its kind
  const m = /^(["'])((?:\\[\s\S]|(?!\1)[^\\])*)\1$/.exec(token);
  if (!m) return null;
  return unescapeText(m[2]);
}

/** Text with its CSS escapes read (CSS Syntax 3, 4.3.7). */
function unescapeText(text: string): string {
  return text.replace(
    /\\(?:([0-9a-f]{1,6})\s?|([\s\S]))/gi,
    (_, hex: string | undefined, ch: string | undefined) => {
      if (hex) {
        const code = parseInt(hex, 16);
        return code === 0 ||
          code > 0x10ffff ||
          (code >= 0xd800 && code <= 0xdfff)
          ? '�'
          : String.fromCodePoint(code);
      }
      return ch === '\n' ? '' : (ch ?? '');
    },
  );
}

/** The words `format()` takes as keywords (CSS Fonts 4, 11.1). */
const FORMATS = new Set([
  'collection',
  'embedded-opentype',
  'opentype',
  'svg',
  'truetype',
  'woff',
  'woff2',
]);

/** The words `tech()` takes. */
const TECHS = new Set([
  'features-opentype',
  'features-aat',
  'features-graphite',
  'color-colrv0',
  'color-colrv1',
  'color-svg',
  'color-sbix',
  'color-cbdt',
  'variations',
  'palettes',
  'incremental',
]);

/** A function's name and what is between its brackets, or null where the
 *  text is no one function. */
function functionOf(token: string): { name: string; inner: string } | null {
  const m = /^([a-z-]+)\(([\s\S]*)\)$/i.exec(token);
  return m ? { name: m[1].toLowerCase(), inner: m[2].trim() } : null;
}

/** The `src` entries that are of its grammar, written as a browser writes
 *  them, or null where none is (CSS Fonts 4, 4.3.1): an entry that is none
 *  is dropped and the rest stand. */
function sourcesOf(value: string): string | null {
  const out: string[] = [];
  for (const part of splitCommas(value.replace(/\/\*[\s\S]*?\*\//g, ''))) {
    const entry = sourceOf(part.trim());
    if (entry !== null) out.push(entry);
  }
  return out.length ? out.join(', ') : null;
}

/** One `src` entry: `local(<family-name>)`, or a URL and a format and
 *  technologies after it, each at most once and in that order. */
function sourceOf(entry: string): string | null {
  if (!entry) return null;
  const parts = splitValue(entry);
  const head = functionOf(parts[0]);
  if (!head) return null;
  if (head.name === 'local') {
    if (parts.length !== 1) return null;
    const name = localName(head.inner);
    return name === null ? null : `local(${stringText(name)})`;
  }
  if (head.name !== 'url') return null;
  const url = stringOf(head.inner) ?? bareUrl(head.inner);
  if (url === null) return null;
  let text = `url(${stringText(url)})`;
  let at = 1;
  const format = parts[at] ? functionOf(parts[at]) : null;
  if (format?.name === 'format') {
    const said = formatOf(format.inner);
    if (said === null) return null;
    text += ` format(${said})`;
    at += 1;
  }
  const tech = parts[at] ? functionOf(parts[at]) : null;
  if (tech?.name === 'tech') {
    const said = techOf(tech.inner);
    if (said === null) return null;
    text += ` tech(${said})`;
    at += 1;
  }
  return at === parts.length ? text : null;
}

/** A `url()` written without quotes: no white space, quote or bracket in
 *  it (CSS Syntax 3, 4.3.6). */
function bareUrl(inner: string): string | null {
  return /^[^\s"'()]*$/.test(inner) ? unescapeText(inner) : null;
}

/** What `local()` names: a string, or identifiers, no CSS-wide keyword
 *  and not `default` alone. */
function localName(inner: string): string | null {
  const quoted = stringOf(inner);
  if (quoted !== null) return quoted;
  const words = inner.split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  if (
    !words.every((w) =>
      /^-?(?:[a-z_]|[^\x00-\x7f]|\\.)(?:[\w-]|[^\x00-\x7f]|\\.)*$/i.test(w),
    )
  ) {
    return null;
  }
  if (
    words.length === 1 &&
    /^(?:inherit|initial|unset|revert|revert-layer|revert-rule|default)$/i.test(
      words[0],
    )
  ) {
    return null;
  }
  return words.map(unescapeText).join(' ');
}

/** The strings `format()` takes beside them, for a variable font (CSS Fonts
 *  4, 11.1). */
const VARIATION_FORMATS = /^(?:woff|woff2|truetype|opentype)-variations$/i;

/** `format()`'s one string or keyword. A string that names no format is of
 *  none that is supported, which its source is left out of the list for, and
 *  a list with none left is no `src` (CSS Fonts 4, 4.3.4). */
function formatOf(inner: string): string | null {
  const quoted = stringOf(inner);
  if (quoted !== null) {
    return FORMATS.has(quoted.toLowerCase()) || VARIATION_FORMATS.test(quoted)
      ? stringText(quoted)
      : null;
  }
  const word = inner.toLowerCase();
  return FORMATS.has(word) ? word : null;
}

/** `tech()`'s list of keywords, each lower case. */
function techOf(inner: string): string | null {
  const words = inner.split(',').map((w) => w.trim().toLowerCase());
  return words.length && words.every((w) => TECHS.has(w))
    ? words.join(', ')
    : null;
}

/**
 * `unicode-range`: a list of `<urange>`s, each read as CSS Syntax 3, 7.1
 * has it, from the tokens a tokenizer makes of it — `u+a` is an identifier,
 * a delimiter and an identifier, `u+0a` an identifier and a dimension — and
 * written `U+` and its hex, `-` and the end's where the end is another.
 */
function urangesOf(value: string): string | null {
  const tokens = urangeTokens(value);
  if (!tokens) return null;
  const out: string[] = [];
  let item: UrangeToken[] = [];
  for (const token of [...tokens, COMMA]) {
    if (token.kind !== 'comma') {
      item.push(token);
      continue;
    }
    // white space around a `<urange>` and none in it
    while (item[0]?.kind === 'space') item.shift();
    while (item[item.length - 1]?.kind === 'space') item.pop();
    const range = urangeOf(item);
    if (!range) return null;
    const [start, end] = range;
    const hex = (n: number): string => n.toString(16).toUpperCase();
    out.push(start === end ? `U+${hex(start)}` : `U+${hex(start)}-${hex(end)}`);
    item = [];
  }
  return out.join(', ');
}

/** A token as a `<urange>` is read from: the text it was read from, and of
 *  an identifier, a number and a dimension their kind. */
interface UrangeToken {
  kind: 'ident' | 'number' | 'dimension' | 'delim' | 'space' | 'comma';
  text: string;
}

const COMMA: UrangeToken = { kind: 'comma', text: ',' };

/**
 * The tokens of a value as CSS Syntax 3, 4.3 makes them, as far as a
 * `<urange>` needs: comments go, and what is no identifier, number,
 * dimension, delimiter, white space or comma makes it null.
 */
function urangeTokens(value: string): UrangeToken[] | null {
  const n = value.length;
  const out: UrangeToken[] = [];
  const digit = (i: number): boolean => i < n && /[0-9]/.test(value[i]);
  const nameStart = (i: number): boolean =>
    i < n && (/[A-Za-z_]/.test(value[i]) || value.charCodeAt(i) >= 0x80);
  const escape = (i: number): boolean =>
    value[i] === '\\' && i + 1 < n && value[i + 1] !== '\n';
  const startsIdent = (i: number): boolean =>
    nameStart(i) ||
    escape(i) ||
    (value[i] === '-' &&
      (nameStart(i + 1) || value[i + 1] === '-' || escape(i + 1)));
  const startsNumber = (i: number): boolean => {
    const at = value[i] === '+' || value[i] === '-' ? i + 1 : i;
    return digit(at) || (value[at] === '.' && digit(at + 1));
  };
  // a name, its escapes in it, from `i`; where it ends
  const name = (i: number): number => {
    while (i < n) {
      if (nameStart(i) || digit(i) || value[i] === '-') i += 1;
      else if (escape(i)) {
        const hex = /^[0-9a-fA-F]{1,6}[ \t\n\r\f]?/.exec(value.slice(i + 1));
        i += 1 + (hex ? hex[0].length : 1);
      } else break;
    }
    return i;
  };
  let i = 0;
  while (i < n) {
    const c = value[i];
    const from = i;
    if (c === '/' && value[i + 1] === '*') {
      const end = value.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
    } else if (/[ \t\n\r\f]/.test(c)) {
      while (i < n && /[ \t\n\r\f]/.test(value[i])) i += 1;
      out.push({ kind: 'space', text: ' ' });
    } else if (c === ',') {
      i += 1;
      out.push(COMMA);
    } else if (startsNumber(i)) {
      if (c === '+' || c === '-') i += 1;
      while (digit(i)) i += 1;
      if (value[i] === '.' && digit(i + 1)) {
        i += 1;
        while (digit(i)) i += 1;
      }
      if (
        (value[i] === 'e' || value[i] === 'E') &&
        (digit(i + 1) ||
          ((value[i + 1] === '+' || value[i + 1] === '-') && digit(i + 2)))
      ) {
        i += 2;
        while (digit(i)) i += 1;
      }
      if (value[i] === '%') return null;
      const unit = startsIdent(i);
      if (unit) i = name(i);
      out.push({
        kind: unit ? 'dimension' : 'number',
        text: value.slice(from, i),
      });
    } else if (startsIdent(i)) {
      i = name(i);
      // a function, a `url()`, is none of a `<urange>`'s
      if (value[i] === '(') return null;
      out.push({ kind: 'ident', text: value.slice(from, i) });
    } else if (/["'()[\]{};\\]/.test(c)) {
      return null;
    } else {
      i += 1;
      out.push({ kind: 'delim', text: c });
    }
  }
  return out;
}

/**
 * A `<urange>`'s start and end, or null where it is none (CSS Syntax 3,
 * 7.1): `u` and one of its six shapes of tokens, and the text they were
 * read from after the `u` a `+`, one to six hex digits and `?`s, and with
 * no `?` maybe a `-` and one to six more; no more than U+10FFFF, and no
 * end before its start.
 */
function urangeOf(tokens: readonly UrangeToken[]): [number, number] | null {
  const [u, ...rest] = tokens;
  if (u?.kind !== 'ident' || unescapeText(u.text).toLowerCase() !== 'u') {
    return null;
  }
  const shape = rest
    .map((t) => (t.kind === 'delim' ? t.text : t.kind))
    .join(' ');
  if (!URANGE_SHAPE.test(shape)) return null;
  const text = rest.map((t) => t.text).join('');
  const hex = /^\+([0-9a-fA-F]*)(\?*)(?:-([0-9a-fA-F]*))?$/.exec(text);
  if (!hex) return null;
  const [, digits, wild, after] = hex;
  const first = digits + wild;
  if (!first || first.length > 6) return null;
  let start: number;
  let end: number;
  if (wild) {
    if (after !== undefined) return null;
    start = parseInt(first.replace(/\?/g, '0'), 16);
    end = parseInt(first.replace(/\?/g, 'F'), 16);
  } else {
    start = parseInt(digits, 16);
    if (after === undefined) end = start;
    else if (!after || after.length > 6) return null;
    else end = parseInt(after, 16);
  }
  return start > 0x10ffff || end > 0x10ffff || start > end
    ? null
    : [start, end];
}

/** The six shapes of a `<urange>`'s tokens after its `u`. */
const URANGE_SHAPE =
  /^(?:\+ ident(?: \?)*|dimension(?: \?)*|number(?: \?)*|number dimension|number number|\+(?: \?)+)$/;
