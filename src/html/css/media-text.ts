// A media query list as CSSOM serializes one (CSSOM 4.2, "serialize a media
// query list"; Media Queries 4, 3): each query read by Media Queries 4's
// grammar and written back in its canonical form, and one that is none of
// it — `color)`, `only (orientation)`, `not and`, a media type that is a
// keyword — as `not all`. A feature is `(name: value)`, its name in lower
// case and a ratio `a / b`; a range has a space either side of each
// operator; `all and` before a condition is left out, as Chrome leaves it.
// What is in parentheses and is no feature and no condition is
// `<general-enclosed>`, kept as written. Nothing here evaluates a query.

import { parseMath } from './calc.js';

/** A component at a query's top level: a word, a parenthesized block or a
 *  function, each with its text as written. Null in a list of them where
 *  the query holds anything else. */
type Item =
  | { kind: 'word'; text: string }
  | { kind: 'block'; inner: string }
  | { kind: 'function'; text: string };

/** The media types' keywords no media type may be (Media Queries 5, 3.1). */
const RESERVED = new Set(['only', 'not', 'and', 'or', 'layer']);

const IDENT = /^-?(?:[_a-zA-Z]|[^\x00-\x7f]|\\.)(?:[\w-]|[^\x00-\x7f]|\\.)*$/;

/** A media query list's queries, each canonical: none for a list of no
 *  queries, and `not all` for each that is no query. */
export function mediaListItems(text: string): string[] {
  if (text.trim() === '') return [];
  return splitTop(text).map((query) => mediaQueryText(query) ?? 'not all');
}

/** A media query list's text, canonical: `''` for one of no queries. */
export function mediaListText(text: string): string {
  return mediaListItems(text).join(', ');
}

/** The queries of a list's text, at its commas outside any bracket or
 *  string. */
function splitTop(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\\') i += 1;
    else if (c === '"' || c === "'") i = stringEnd(text, i) - 1;
    else if (c === '(' || c === '[' || c === '{') depth += 1;
    else if ((c === ')' || c === ']' || c === '}') && depth > 0) depth -= 1;
    else if (c === ',' && depth === 0) {
      out.push(text.slice(from, i));
      from = i + 1;
    }
  }
  out.push(text.slice(from));
  return out;
}

function stringEnd(text: string, at: number): number {
  const quote = text[at];
  for (let i = at + 1; i < text.length; i += 1) {
    if (text[i] === '\\') i += 1;
    else if (text[i] === quote || text[i] === '\n') return i + 1;
  }
  return text.length;
}

/** Where a bracket opened at `at` closes, past its closer, or the end of
 *  the text, which closes what is open. */
function blockEnd(text: string, at: number): number {
  let depth = 0;
  for (let i = at; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\\') i += 1;
    else if (c === '"' || c === "'") i = stringEnd(text, i) - 1;
    else if (c === '(' || c === '[' || c === '{') depth += 1;
    else if (c === ')' || c === ']' || c === '}') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return text.length;
}

/** A query's top-level components; null where it holds one that is none of
 *  a word, a block or a function — a stray `)`, a number. */
function itemsOf(text: string): Item[] | null {
  const out: Item[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (/\s/.test(c)) {
      i += 1;
      continue;
    }
    if (c === '(') {
      const end = blockEnd(text, i);
      const closed = text[end - 1] === ')' && end - 1 > i;
      out.push({
        kind: 'block',
        inner: text.slice(i + 1, closed ? end - 1 : end),
      });
      i = end;
      continue;
    }
    const word =
      /^-?(?:[_a-zA-Z]|[^\x00-\x7f]|\\.)(?:[\w-]|[^\x00-\x7f]|\\.)*/.exec(
        text.slice(i),
      );
    if (!word) return null;
    const after = i + word[0].length;
    if (text[after] === '(') {
      const end = blockEnd(text, after);
      out.push({ kind: 'function', text: closeOpen(text.slice(i, end)) });
      i = end;
      continue;
    }
    out.push({ kind: 'word', text: word[0] });
    i = after;
  }
  return out;
}

/** A function's text with what the end of the text left open closed. */
function closeOpen(text: string): string {
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\\') i += 1;
    else if (c === '"' || c === "'") i = stringEnd(text, i) - 1;
    else if (c === '(') depth += 1;
    else if (c === ')') depth -= 1;
  }
  return text + ')'.repeat(Math.max(0, depth));
}

const isWord = (item: Item | undefined, word?: string): boolean =>
  item?.kind === 'word' &&
  (word === undefined || item.text.toLowerCase() === word);

/** One media query, canonical; null where it is none. */
function mediaQueryText(query: string): string | null {
  const items = itemsOf(query);
  if (!items || !items.length) return null;
  const first = items[0];
  if (first.kind === 'word') {
    const lower = first.text.toLowerCase();
    // `not (…)` is a condition, `not screen` a negated type
    if (lower === 'not' && !isWord(items[1])) return conditionText(items, true);
    const modifier = lower === 'not' || lower === 'only' ? lower : null;
    const at = modifier ? 1 : 0;
    const type = items[at];
    if (type?.kind !== 'word' || !IDENT.test(type.text)) return null;
    const name = type.text.toLowerCase();
    if (RESERVED.has(name)) return null;
    const rest = items.slice(at + 1);
    const head = modifier ? `${modifier} ${name}` : name;
    if (!rest.length) return head;
    if (!isWord(rest[0], 'and')) return null;
    const condition = conditionText(rest.slice(1), false);
    if (condition === null) return null;
    // `all and (…)` is the condition alone
    return !modifier && name === 'all' ? condition : `${head} and ${condition}`;
  }
  return conditionText(items, true);
}

/** A media condition (`<media-condition>`, or without `or` where
 *  `orAllowed` is false), canonical; null where it is none. */
function conditionText(items: Item[], orAllowed: boolean): string | null {
  if (!items.length) return null;
  if (isWord(items[0], 'not')) {
    if (items.length !== 2) return null;
    const inner = inParensText(items[1]);
    return inner === null ? null : `not ${inner}`;
  }
  const head = inParensText(items[0]);
  if (head === null) return null;
  let out = head;
  let joiner: string | null = null;
  for (let i = 1; i < items.length; i += 2) {
    const op = items[i];
    if (op.kind !== 'word') return null;
    const word = op.text.toLowerCase();
    if (word !== 'and' && (word !== 'or' || !orAllowed)) return null;
    if (joiner !== null && joiner !== word) return null;
    joiner = word;
    const next = items[i + 1];
    const text = next ? inParensText(next) : null;
    if (text === null) return null;
    out += ` ${word} ${text}`;
  }
  return out;
}

/** A `<media-in-parens>`: a condition in parentheses, a feature, or what
 *  is enclosed and is neither, kept as written. */
function inParensText(item: Item): string | null {
  if (item.kind === 'function') return item.text;
  if (item.kind !== 'block') return null;
  const inner = item.inner.trim();
  const items = itemsOf(inner);
  if (
    items &&
    items.length &&
    (items[0].kind === 'block' || isWord(items[0], 'not'))
  ) {
    const condition = conditionText(items, true);
    if (condition !== null) return `(${condition})`;
  }
  return `(${featureText(inner) ?? item.inner})`;
}

const RANGE = /\s*(<=|>=|<|>|=)\s*/;

/** A media feature's text, canonical: `name: value`, a name alone, or a
 *  range; null where it is none of them. */
function featureText(inner: string): string | null {
  if (IDENT.test(inner)) return inner.toLowerCase();
  const colon = topLevel(inner, ':');
  if (colon >= 0) {
    const name = inner.slice(0, colon).trim();
    const value = inner.slice(colon + 1).trim();
    if (!IDENT.test(name) || !value) return null;
    return `${name.toLowerCase()}: ${valueText(value)}`;
  }
  if (!RANGE.test(inner)) return null;
  const parts = inner.split(RANGE);
  // a name and a value, or a value, a name and a value
  if (parts.length !== 3 && parts.length !== 5) return null;
  const out: string[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i].trim();
    if (!part) return null;
    out.push(
      i % 2 ? part : IDENT.test(part) ? part.toLowerCase() : valueText(part),
    );
  }
  return out.join(' ');
}

/** Where `char` first stands outside any bracket or string, or -1. */
function topLevel(text: string, char: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\\') i += 1;
    else if (c === '"' || c === "'") i = stringEnd(text, i) - 1;
    else if (c === '(' || c === '[' || c === '{') depth += 1;
    else if (c === ')' || c === ']' || c === '}') depth -= 1;
    else if (c === char && depth === 0) return i;
  }
  return -1;
}

const NUMBER = '[+-]?(?:\\d*\\.\\d+|\\d+)(?:e[+-]?\\d+)?';
const RATIO = new RegExp(`^(${NUMBER})\\s*/\\s*(${NUMBER})$`, 'i');
const RESOLUTION = /^([+-]?(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?)(dppx|x|dpi|dpcm)$/i;
const DPPX: Record<string, number> = {
  dppx: 1,
  x: 1,
  dpi: 1 / 96,
  dpcm: 2.54 / 96,
};

/** A feature's value, canonical: a ratio with a space either side of its
 *  `/`, a calculation of resolutions done in `dppx`, white space one
 *  space, and anything else as written. */
function valueText(value: string): string {
  const v = value.replace(/\s+/g, ' ').trim();
  if (IDENT.test(v)) return v.toLowerCase();
  const ratio = RATIO.exec(v);
  if (ratio) return `${ratio[1]} / ${ratio[2]}`;
  if (/^calc\(/i.test(v) && /\d(?:dppx|x|dpi|dpcm)\b/i.test(v)) {
    const sum = parseMath(v.toLowerCase(), (token) => {
      const unit = RESOLUTION.exec(token);
      return unit ? Number(unit[1]) * DPPX[unit[2].toLowerCase()] : null;
    });
    if (typeof sum === 'number') {
      const n = Math.round(sum * 1e6) / 1e6;
      return `calc(${Object.is(n, -0) ? 0 : n}dppx)`;
    }
  }
  return v;
}
