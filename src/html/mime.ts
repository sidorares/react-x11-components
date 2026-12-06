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

/** The types MIME Sniffing reads as saying nothing, and sniffs past
 *  (7, "determining the computed MIME type of a resource", step 3). */
const UNKNOWN_TYPES = new Set([
  'unknown/unknown',
  'application/unknown',
  '*/*',
]);

/** A pattern of MIME Sniffing's tables (6): its bytes, its mask (each byte
 *  of the resource ANDed with it before comparing), and whether white
 *  space may come before it. */
interface Pattern {
  bytes: number[];
  mask?: number[];
  leadingSpace?: boolean;
  /** Followed by a tag-terminating byte, a space or `>`. */
  tagEnd?: boolean;
  type: string;
}

const ascii = (s: string): number[] => Array.from(s, (c) => c.charCodeAt(0));
/** A tag's pattern: case folded, then a tag-terminating byte (a space or
 *  `>`), white space before it (6.1, step 1 of the scriptable rows). */
const tag = (s: string): Pattern => ({
  bytes: ascii(s),
  mask: Array.from(s, (c) => (/[A-Za-z]/.test(c) ? 0xdf : 0xff)),
  leadingSpace: true,
  tagEnd: true,
  type: 'text/html',
});

/** What a document may be found to be only where scripts may be sniffed
 *  in (7.1, the first table). */
const SCRIPTABLE: Pattern[] = [
  ...[
    '<!DOCTYPE HTML',
    '<HTML',
    '<HEAD',
    '<SCRIPT',
    '<IFRAME',
    '<H1',
    '<DIV',
    '<FONT',
    '<TABLE',
    '<A',
    '<STYLE',
    '<TITLE',
    '<B',
    '<BODY',
    '<BR',
    '<P',
    '<!--',
  ].map(tag),
  { bytes: ascii('<?xml'), leadingSpace: true, type: 'text/xml' },
  { bytes: ascii('%PDF-'), type: 'application/pdf' },
];

/** What it may be found to be anywhere (7.1, the second table, then the
 *  image, audio and video, and archive tables of 6.1 to 6.3). */
const NOT_SCRIPTABLE: Pattern[] = [
  { bytes: ascii('%!PS-Adobe-'), type: 'application/postscript' },
  { bytes: [0xfe, 0xff, 0, 0], mask: [0xff, 0xff, 0, 0], type: 'text/plain' },
  { bytes: [0xff, 0xfe, 0, 0], mask: [0xff, 0xff, 0, 0], type: 'text/plain' },
  {
    bytes: [0xef, 0xbb, 0xbf, 0],
    mask: [0xff, 0xff, 0xff, 0],
    type: 'text/plain',
  },
  { bytes: [0, 0, 1, 0], type: 'image/x-icon' },
  { bytes: [0, 0, 2, 0], type: 'image/x-icon' },
  { bytes: ascii('BM'), type: 'image/bmp' },
  { bytes: ascii('GIF87a'), type: 'image/gif' },
  { bytes: ascii('GIF89a'), type: 'image/gif' },
  {
    bytes: [...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBPVP')],
    mask: [
      0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
    ],
    type: 'image/webp',
  },
  { bytes: [0x89, ...ascii('PNG'), 0x0d, 0x0a, 0x1a, 0x0a], type: 'image/png' },
  { bytes: [0xff, 0xd8, 0xff], type: 'image/jpeg' },
  {
    bytes: [...ascii('FORM'), 0, 0, 0, 0, ...ascii('AIFF')],
    mask: [0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0, 0xff, 0xff, 0xff, 0xff],
    type: 'audio/aiff',
  },
  { bytes: ascii('ID3'), type: 'audio/mpeg' },
  { bytes: [...ascii('OggS'), 0], type: 'application/ogg' },
  { bytes: [...ascii('MThd'), 0, 0, 0, 6], type: 'audio/midi' },
  {
    bytes: [...ascii('RIFF'), 0, 0, 0, 0, ...ascii('AVI ')],
    mask: [0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0, 0xff, 0xff, 0xff, 0xff],
    type: 'video/avi',
  },
  {
    bytes: [...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WAVE')],
    mask: [0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0, 0xff, 0xff, 0xff, 0xff],
    type: 'audio/wave',
  },
  { bytes: [0x1f, 0x8b, 0x08], type: 'application/x-gzip' },
  { bytes: [...ascii('PK'), 3, 4], type: 'application/zip' },
  {
    bytes: [...ascii('Rar!'), 0x1a, 0x07, 0],
    type: 'application/x-rar-compressed',
  },
];

/** Whether the resource's head matches a pattern (6, "pattern matching
 *  algorithm"). */
function matches(head: Uint8Array, p: Pattern): boolean {
  let at = 0;
  if (p.leadingSpace) {
    while (
      at < head.length &&
      (head[at] === 0x09 ||
        head[at] === 0x0a ||
        head[at] === 0x0c ||
        head[at] === 0x0d ||
        head[at] === 0x20)
    ) {
      at += 1;
    }
  }
  if (head.length - at < p.bytes.length) return false;
  for (let i = 0; i < p.bytes.length; i += 1) {
    if ((head[at + i] & (p.mask?.[i] ?? 0xff)) !== p.bytes[i]) return false;
  }
  if (!p.tagEnd) return true;
  const end = head[at + p.bytes.length];
  return end === 0x20 || end === 0x3e;
}

/** Whether the head is an MP4 file (6.2.1, "signature for MP4"). */
function isMp4(head: Uint8Array): boolean {
  if (head.length < 12) return false;
  const size =
    ((head[0] << 24) | (head[1] << 16) | (head[2] << 8) | head[3]) >>> 0;
  if (head.length < size || size % 4 !== 0) return false;
  if (String.fromCharCode(head[4], head[5], head[6], head[7]) !== 'ftyp') {
    return false;
  }
  const brand = (at: number): boolean =>
    head[at] === 0x6d && head[at + 1] === 0x70 && head[at + 2] === 0x34;
  if (brand(8)) return true;
  for (let at = 16; at < size; at += 4) if (brand(at)) return true;
  return false;
}

/** What MIME Sniffing's rules for identifying an unknown type find a
 *  resource's head to be (7.1), scripts sniffed where `scriptable`. */
export function identifyUnknownType(
  head: Uint8Array,
  scriptable: boolean,
): string {
  if (head.length > 1445) head = head.subarray(0, 1445);
  if (scriptable) {
    for (const p of SCRIPTABLE) if (matches(head, p)) return p.type;
  }
  for (const p of NOT_SCRIPTABLE) if (matches(head, p)) return p.type;
  if (isMp4(head)) return 'video/mp4';
  // no binary data byte (6, "binary data byte") is text
  for (const b of head) {
    if (
      b <= 0x08 ||
      b === 0x0b ||
      (b >= 0x0e && b <= 0x1a) ||
      (b >= 0x1c && b <= 0x1f)
    ) {
      return 'application/octet-stream';
    }
  }
  return 'text/plain';
}

/**
 * A navigation's response's computed MIME type (MIME Sniffing 7): the type
 * its `Content-Type` says, where it says one other than the types that say
 * nothing (`*\/*`, `unknown/unknown`, `application/unknown`), else what its
 * bytes are found to be, scripts and all where `X-Content-Type-Options`
 * does not say `nosniff`. Its essence, lower-cased.
 */
export function computedMimeType(
  headers: readonly [string, string][],
  head: Uint8Array,
): string {
  const contentType = headers
    .filter(([name]) => name.toLowerCase() === 'content-type')
    .map(([, value]) => value);
  const supplied = contentType.length
    ? (extractMimeType(contentType.join(', '))?.essence ?? null)
    : null;
  const nosniff = determineNosniff(headers);
  if (supplied && !UNKNOWN_TYPES.has(supplied)) return supplied;
  return identifyUnknownType(head, !nosniff);
}
