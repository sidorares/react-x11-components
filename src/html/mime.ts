// A response's MIME type, as the host reads it: MIME Sniffing's parser (4.4)
// and Fetch's "extract a MIME type" (3.1.7), over a `Content-Type` that may
// be several values. The page's own realm has a parser of its own
// (`parseMime` in `scripts/dom.ts`), which is source text and cannot import
// this one.

/** A MIME type, its type and subtype lower-cased, and its parameters by
 *  their lower-cased names. */
export interface MimeType {
  type: string;
  subtype: string;
  params: Map<string, string>;
}

const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const QUOTED = /^[\t -~\u0080-ÿ]*$/;
const WHITESPACE = /[\t\n\r ]/;

/** The rest of an HTTP quoted string from `at`, which is its opening quote
 *  (Fetch 2.2, "collect an HTTP quoted string"): its value where `extract`,
 *  else the string as written. */
function quotedString(
  input: string,
  at: number,
  extract: boolean,
): { value: string; end: number } {
  const start = at;
  let value = '';
  at += 1;
  for (;;) {
    while (at < input.length && input[at] !== '"' && input[at] !== '\\') {
      value += input[at];
      at += 1;
    }
    if (at >= input.length) break;
    const c = input[at];
    at += 1;
    if (c === '\\') {
      if (at >= input.length) {
        value += '\\';
        break;
      }
      value += input[at];
      at += 1;
    } else {
      break;
    }
  }
  return { value: extract ? value : input.slice(start, at), end: at };
}

/** A MIME type, or null where `input` is none (MIME Sniffing 4.4, "parse a
 *  MIME type"). */
export function parseMimeType(input: string): MimeType | null {
  const s = input.replace(/^[\t\n\r ]+|[\t\n\r ]+$/g, '');
  let at = s.indexOf('/');
  if (at < 0) return null;
  const type = s.slice(0, at);
  if (!TOKEN.test(type)) return null;
  at += 1;
  let end = s.indexOf(';', at);
  if (end < 0) end = s.length;
  const subtype = s.slice(at, end).replace(/[\t\n\r ]+$/, '');
  if (!TOKEN.test(subtype)) return null;
  const params = new Map<string, string>();
  at = end;
  while (at < s.length) {
    at += 1; // the ';'
    while (at < s.length && WHITESPACE.test(s[at])) at += 1;
    let nameEnd = at;
    while (nameEnd < s.length && s[nameEnd] !== ';' && s[nameEnd] !== '=') {
      nameEnd += 1;
    }
    const name = s.slice(at, nameEnd).toLowerCase();
    at = nameEnd;
    if (at < s.length) {
      if (s[at] === ';') continue;
      at += 1; // the '='
    }
    if (at >= s.length) break;
    let value: string;
    if (s[at] === '"') {
      const quoted = quotedString(s, at, true);
      value = quoted.value;
      at = quoted.end;
      while (at < s.length && s[at] !== ';') at += 1;
    } else {
      let valueEnd = s.indexOf(';', at);
      if (valueEnd < 0) valueEnd = s.length;
      value = s.slice(at, valueEnd).replace(/[\t\n\r ]+$/, '');
      at = valueEnd;
      if (!value) continue;
    }
    if (TOKEN.test(name) && QUOTED.test(value) && !params.has(name)) {
      params.set(name, value);
    }
  }
  return { type: type.toLowerCase(), subtype: subtype.toLowerCase(), params };
}

/** A header's value split at the commas outside its quoted strings, each
 *  trimmed of space and tab (Fetch 2.2, "get, decode, and split"). */
export function splitHeaderValue(value: string): string[] {
  const values: string[] = [];
  let at = 0;
  let temporary = '';
  for (;;) {
    while (at < value.length && value[at] !== '"' && value[at] !== ',') {
      temporary += value[at];
      at += 1;
    }
    if (at < value.length && value[at] === '"') {
      const quoted = quotedString(value, at, false);
      temporary += quoted.value;
      at = quoted.end;
      if (at < value.length) continue;
    }
    values.push(temporary.replace(/^[\t ]+|[\t ]+$/g, ''));
    temporary = '';
    if (at >= value.length) return values;
    at += 1; // the ','
  }
}

/**
 * Whether a response says not to sniff it (Fetch 3.5.4, "determine
 * nosniff"): the first of its `X-Content-Type-Options` values, all of them
 * combined and split as Fetch splits a header value, is `nosniff`. Only a
 * space and a tab are trimmed, so `nosniff` followed by a form feed or a
 * vertical tab is some other value, as WPT's `parsing-nosniff` holds it.
 */
export function determineNosniff(
  headers: readonly [string, string][],
): boolean {
  const values = headers
    .filter(([name]) => name.toLowerCase() === 'x-content-type-options')
    .map(([, value]) => value);
  if (!values.length) return false;
  return splitHeaderValue(values.join(', '))[0].toLowerCase() === 'nosniff';
}

/**
 * The MIME type a response's `Content-Type` says, its values combined as one
 * (Fetch 3.1.7, "extract a MIME type"): the last that parses and is not
 * `*\/*`, with the charset an earlier one of the same essence gave where it
 * gives none. Null where none parses.
 */
export function extractMimeType(
  value: string | null,
): { essence: string; charset: string | null } | null {
  if (value === null) return null;
  let charset: string | null = null;
  let essence: string | null = null;
  let mime: { essence: string; charset: string | null } | null = null;
  for (const one of splitHeaderValue(value)) {
    const parsed = parseMimeType(one);
    if (!parsed) continue;
    const its = `${parsed.type}/${parsed.subtype}`;
    if (its === '*/*') continue;
    const own = parsed.params.get('charset') ?? null;
    if (its !== essence) {
      charset = own;
      essence = its;
      mime = { essence: its, charset: own };
    } else {
      mime = { essence: its, charset: own ?? charset };
    }
  }
  return mime;
}
