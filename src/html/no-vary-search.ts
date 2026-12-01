/**
 * `No-Vary-Search` (RFC 9727-shaped, HTML's "URL search variance"): which
 * parts of a URL's query a response says it does not vary by, and whether two
 * URLs are the same under that. A prefetch's response is used for a
 * navigation to a URL it says is the same (`HtmlNetwork.prefetch`), and a
 * rule's `expects_no_vary_search` is the same grammar, a hint read before the
 * response is in.
 *
 * No DOM and no dependency: the header is a Structured Field Dictionary
 * (RFC 9651) of three members, read here by a parser of that much.
 */

import type { UrlClass } from './scripts/platform.js';

declare const URL: UrlClass;
declare const URLSearchParams: new (
  init: string,
) => Iterable<[string, string]> & { keys(): Iterator<string> };

/** What a response says of its query: by default it varies by all of it. */
export interface SearchVariance {
  /** The names it does not vary by, or `true` for every name. */
  noVary: readonly string[] | true;
  /** Where `noVary` is `true`, the names it varies by all the same. */
  vary: readonly string[];
  /** Whether the order the names come in says nothing. */
  ignoreOrder: boolean;
}

/** A response that says nothing, or what cannot be read. */
export const DEFAULT_VARIANCE: SearchVariance = {
  noVary: [],
  vary: [],
  ignoreOrder: false,
};

type Item = boolean | string | number | { token: string } | Item[];

/** A Structured Field Dictionary's members, with their parameters dropped,
 *  or null where the text is not one. */
function parseDictionary(text: string): Map<string, Item> | null {
  const s = text;
  let i = 0;
  const ws = (): void => {
    while (i < s.length && (s[i] === ' ' || s[i] === '\t')) i += 1;
  };
  const sp = (): void => {
    while (i < s.length && s[i] === ' ') i += 1;
  };
  const key = (): string | null => {
    if (!/[a-z*]/.test(s[i] ?? '')) return null;
    let k = '';
    while (i < s.length && /[a-z0-9_\-.*]/.test(s[i])) k += s[i++];
    return k;
  };
  const string = (): string | null => {
    // at the opening quote
    i += 1;
    let out = '';
    while (i < s.length) {
      const c = s[i++];
      if (c === '\\') {
        const n = s[i++];
        if (n !== '"' && n !== '\\') return null;
        out += n;
      } else if (c === '"') return out;
      else if (c < ' ' || c > '~') return null;
      else out += c;
    }
    return null;
  };
  const bare = (): Item | null => {
    const c = s[i] ?? '';
    if (c === '"') return string();
    if (c === '?') {
      const b = s[i + 1];
      if (b !== '0' && b !== '1') return null;
      i += 2;
      return b === '1';
    }
    if (c === '-' || /[0-9]/.test(c)) {
      const m = /^-?[0-9]+(\.[0-9]+)?/.exec(s.slice(i));
      if (!m) return null;
      i += m[0].length;
      return Number(m[0]);
    }
    if (/[A-Za-z*]/.test(c)) {
      let t = '';
      while (i < s.length && /[!#$%&'*+\-.^_`|~0-9A-Za-z:/]/.test(s[i])) {
        t += s[i++];
      }
      return { token: t };
    }
    if (c === ':') {
      const end = s.indexOf(':', i + 1);
      if (end < 0) return null;
      i = end + 1;
      return { token: '' };
    }
    return null;
  };
  const params = (): boolean => {
    while (s[i] === ';') {
      i += 1;
      sp();
      if (key() === null) return false;
      if (s[i] === '=') {
        i += 1;
        if (bare() === null) return false;
      }
    }
    return true;
  };
  const item = (): Item | null => {
    if (s[i] === '(') {
      i += 1;
      const list: Item[] = [];
      for (;;) {
        sp();
        if (s[i] === ')') {
          i += 1;
          break;
        }
        const v = bare();
        if (v === null || !params()) return null;
        list.push(v);
        if (s[i] !== ' ' && s[i] !== ')') return null;
      }
      return params() ? list : null;
    }
    const v = bare();
    return v !== null && params() ? v : null;
  };
  const out = new Map<string, Item>();
  sp();
  if (i >= s.length) return out;
  for (;;) {
    const k = key();
    if (k === null) return null;
    let v: Item | null = true;
    if (s[i] === '=') {
      i += 1;
      v = item();
    } else if (!params()) return null;
    if (v === null) return null;
    out.set(k, v);
    ws();
    if (i >= s.length) return out;
    if (s[i] !== ',') return null;
    i += 1;
    ws();
    if (i >= s.length) return null;
  }
}

/** A list of strings, or null where any member is something else. */
function strings(v: Item | undefined): string[] | null {
  if (!Array.isArray(v)) return null;
  const out: string[] = [];
  for (const m of v) {
    if (typeof m !== 'string') return null;
    out.push(m);
  }
  return out;
}

/** What a `No-Vary-Search` value says (HTML 7.6.3, "obtain a URL search
 *  variance"), the default where it is absent or cannot be read. A name is
 *  compared as `URLSearchParams` decodes it, so `params=("a%20b")` names
 *  `a b`. */
export function parseNoVarySearch(
  value: string | null | undefined,
): SearchVariance {
  if (value == null) return DEFAULT_VARIANCE;
  const dict = parseDictionary(value.trim());
  if (!dict || dict.size === 0) return DEFAULT_VARIANCE;
  for (const k of dict.keys()) {
    if (k !== 'params' && k !== 'except' && k !== 'key-order') {
      return DEFAULT_VARIANCE;
    }
  }
  const decode = (name: string): string =>
    (new URLSearchParams(`${name}=`).keys().next().value as string) ?? '';
  let noVary: string[] | true = [];
  let vary: string[] = [];
  let ignoreOrder = false;
  if (dict.has('key-order')) {
    const k = dict.get('key-order');
    if (typeof k !== 'boolean') return DEFAULT_VARIANCE;
    ignoreOrder = k;
  }
  if (dict.has('params')) {
    const p = dict.get('params');
    if (typeof p === 'boolean') noVary = p ? true : [];
    else {
      const names = strings(p);
      if (!names) return DEFAULT_VARIANCE;
      noVary = names.map(decode);
    }
  }
  if (dict.has('except')) {
    const names = strings(dict.get('except'));
    if (!names || noVary !== true) return DEFAULT_VARIANCE;
    vary = names.map(decode);
  }
  return { noVary, vary, ignoreOrder };
}

/** The query's pairs that count under a variance, in the order that counts
 *  (HTML 7.6.3, "equivalent modulo search variance"). */
function counted(
  url: InstanceType<UrlClass>,
  variance: SearchVariance,
): [string, string][] {
  let pairs = [...new URLSearchParams(url.search)];
  if (variance.noVary === true) {
    const vary = new Set(variance.vary);
    pairs = pairs.filter(([k]) => vary.has(k));
  } else if (variance.noVary.length) {
    const noVary = new Set(variance.noVary);
    pairs = pairs.filter(([k]) => !noVary.has(k));
  }
  if (variance.ignoreOrder) {
    // a stable sort by the name's code units, so a name's values keep their
    // order among themselves
    pairs = pairs
      .map((p, n) => [p, n] as const)
      .sort(([a, i], [b, j]) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : i - j))
      .map(([p]) => p);
  }
  return pairs;
}

/** Whether two URLs are the same under a variance: all but their queries
 *  and fragments alike, and what counts of their queries alike. */
export function sameModuloSearch(
  a: string,
  b: string,
  variance: SearchVariance,
): boolean {
  let x: InstanceType<UrlClass>;
  let y: InstanceType<UrlClass>;
  try {
    x = new URL(a);
    y = new URL(b);
  } catch {
    return false;
  }
  x.hash = '';
  y.hash = '';
  if (x.href === y.href) return true;
  const xs = counted(x, variance);
  const ys = counted(y, variance);
  x.search = '';
  y.search = '';
  if (x.href !== y.href || xs.length !== ys.length) return false;
  return xs.every(([k, v], n) => k === ys[n][0] && v === ys[n][1]);
}
