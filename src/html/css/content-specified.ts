// `content` as a page's script is answered by it (CSS Generated Content 3,
// 1.1): what `el.style`'s setter, `setProperty`, `cssText` and
// `CSS.supports()` take, and its canonical text, as Chromium, Firefox and
// WebKit write it back. The cascade reads `content` itself (`content.ts`)
// and is not asked, since it drops forms the property takes, the
// alternative text after a `/` among them.
import { counterStyleName } from './counter-styles.js';
import { readString } from './grammars.js';
import { splitValue } from './values.js';

/** What `specifiedValue` answers. */
type Specify = (prop: string, value: string) => string | null | undefined;
/** What `declarationTaken` answers. */
type Takes = (prop: string, value: string) => boolean | undefined;

const IMAGE =
  /^(?:url|(?:-webkit-|-moz-)?(?:repeating-)?(?:linear|radial|conic)-gradient|-webkit-gradient|image|image-set|-webkit-image-set|cross-fade|-webkit-cross-fade|element|paint)\(/i;

const QUOTES = /^(?:open-quote|close-quote|no-open-quote|no-close-quote)$/i;

/** A `<custom-ident>`, escapes and all. */
const IDENT =
  /^(?:-?(?:[a-z_]|[^\x00-\x7f]|\\[^\n])|--)(?:[\w-]|[^\x00-\x7f]|\\[^\n])*$/i;

/** What no counter or counter style is named. */
const RESERVED =
  /^(?:none|default|inherit|initial|unset|revert|revert-layer|revert-rule)$/i;

/** A string as CSSOM serializes one. */
function stringText(value: string): string {
  return `"${value.replace(/["\\]/g, '\\$&')}"`;
}

/** One whole CSS string, as it serializes; null where `word` is none. */
function stringOf(word: string): string | null {
  const read = readString(word);
  return read && read.end === word.length ? stringText(read.value) : null;
}

/** A value split at its top-level `sep`, outside strings and brackets;
 *  each part trimmed. */
function splitAt(text: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  let quote = '';
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\\') {
      i += 1;
    } else if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth += 1;
    else if (c === ')') depth -= 1;
    else if (c === sep && depth === 0) {
      out.push(text.slice(from, i));
      from = i + 1;
    }
  }
  out.push(text.slice(from));
  return out.map((part) => part.trim());
}

/** The arguments of `name(…)`, or null where `word` is no such call. */
function argsOf(word: string, name: string): string[] | null {
  const m = new RegExp(`^${name}\\(([\\s\\S]*)\\)$`, 'i').exec(word);
  return m ? splitAt(m[1], ',') : null;
}

/** `symbols()` (CSS Counter Styles 3, 6.1): a type and symbols, strings
 *  or images, two at least for `numeric` and `alphabetic`; `symbolic`,
 *  the default, is left out. */
export function symbolsText(word: string, takes: Takes): string | null {
  const m = /^symbols\(([\s\S]*)\)$/i.exec(word);
  if (!m) return null;
  const words = splitValue(m[1].trim());
  let type = 'symbolic';
  if (words.length && /^[a-z]+$/i.test(words[0])) {
    type = words.shift()!.toLowerCase();
    if (!/^(?:cyclic|numeric|alphabetic|symbolic|fixed)$/.test(type)) {
      return null;
    }
  }
  if (!words.length) return null;
  if ((type === 'numeric' || type === 'alphabetic') && words.length < 2) {
    return null;
  }
  const symbols: string[] = [];
  for (const w of words) {
    const text = stringOf(w);
    if (text) symbols.push(text);
    else if (IMAGE.test(w) && takes('background-image', w) !== false) {
      symbols.push(w);
    } else return null;
  }
  return `symbols(${type === 'symbolic' ? '' : `${type} `}${symbols.join(' ')})`;
}

/** A counter style as `counter()` takes one, its text, '' for `decimal`,
 *  which is left out; null for `none` and what is no style. */
function counterStyleText(word: string, takes: Takes): string | null {
  if (/^symbols\(/i.test(word)) return symbolsText(word, takes);
  if (!IDENT.test(word) || RESERVED.test(word)) return null;
  const name = counterStyleName(word);
  return name === 'decimal' ? '' : name;
}

/** `counter()` and `counters()`; null where the call is malformed,
 *  undefined where `word` is neither. */
function counterText(word: string, takes: Takes): string | null | undefined {
  const one = argsOf(word, 'counter');
  const many = one ? null : argsOf(word, 'counters');
  const args = one ?? many;
  if (!args) return undefined;
  const [name] = args;
  if (!IDENT.test(name) || RESERVED.test(name)) return null;
  const parts = [name];
  let rest = args.slice(1);
  if (many) {
    const separator = rest.length ? stringOf(rest[0]) : null;
    if (!separator) return null;
    parts.push(separator);
    rest = rest.slice(1);
  }
  if (rest.length > 1) return null;
  if (rest.length) {
    const style = counterStyleText(rest[0], takes);
    if (style === null) return null;
    if (style) parts.push(style);
  }
  return `${one ? 'counter' : 'counters'}(${parts.join(', ')})`;
}

/** One item of the content list, or of its alternative text (`alt`),
 *  which takes strings, counters and `attr()` alone; null where it is no
 *  such item, undefined where this cannot say. */
function itemText(
  word: string,
  alt: boolean,
  specify: Specify,
  takes: Takes,
): string | null | undefined {
  const text = stringOf(word);
  if (text) return text;
  const counter = counterText(word, takes);
  if (counter !== undefined) return counter;
  if (/^attr\(/i.test(word)) {
    return /^attr\(\s*\)$/i.test(word) ? null : undefined;
  }
  if (alt) return null;
  if (QUOTES.test(word)) return word.toLowerCase();
  if (IMAGE.test(word)) {
    if (takes('background-image', word) === false) return null;
    return specify('background-image', word) ?? word;
  }
  // `leader()`, `target-counter()`, `content()` and their kin, which
  // nothing here reads
  if (/^[a-z-]+\(/i.test(word)) return undefined;
  return null;
}

/** The items a list is, as they serialize; null where one is no item,
 *  undefined where this cannot say. */
function listText(
  list: string,
  alt: boolean,
  specify: Specify,
  takes: Takes,
): string | null | undefined {
  const words = splitValue(list);
  if (!words.length) return null;
  const out: string[] = [];
  let unsure = false;
  for (const word of words) {
    const text = itemText(word, alt, specify, takes);
    if (text === null) return null;
    if (text === undefined) unsure = true;
    else out.push(text);
  }
  return unsure ? undefined : out.join(' ');
}

/**
 * `content`: `normal`, `none`, or a list of strings, images, counters,
 * quotes and `attr()`, then, after a `/`, its alternative text — strings,
 * counters and `attr()`. A predefined `decimal` style is left out of a
 * counter, and `symbolic` out of `symbols()`.
 */
export function contentSpecified(
  value: string,
  specify: Specify,
  takes: Takes,
): string | null | undefined {
  const lower = value.toLowerCase();
  if (lower === 'normal' || lower === 'none') return lower;
  const parts = splitAt(value, '/');
  if (parts.length > 2) return null;
  const main = listText(parts[0], false, specify, takes);
  if (main === null) return null;
  if (parts.length === 1) return main;
  const alt = listText(parts[1], true, specify, takes);
  if (alt === null) return null;
  return main === undefined || alt === undefined
    ? undefined
    : `${main} / ${alt}`;
}
