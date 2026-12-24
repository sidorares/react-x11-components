// What a label names, and which encoding a document is in. Light on purpose:
// `<Html>` and `form.ts` import it whether or not anything here is ever other
// than UTF-8, so its tables are in `encoding-codecs.ts`, which this reaches by
// a dynamic `import()` that an app showing only UTF-8 never makes.
import type { LegacyDecoder } from './encoding-codecs.js';
import { ENCODING_LABELS } from './encoding-labels.js';

declare const TextDecoder: new (
  label?: string,
  options?: { fatal?: boolean },
) => { decode(bytes?: Uint8Array, options?: { stream?: boolean }): string };

let labels: Map<string, string> | null = null;

/**
 * Encoding's "get an encoding": the name of the encoding a label stands for,
 * or null. ASCII case only, so that no other script's letter folds into a
 * label (`Koi8-r` is none).
 */
export function encodingOf(label: string): string | null {
  if (!labels) {
    labels = new Map();
    for (const [name, list] of Object.entries(ENCODING_LABELS)) {
      for (const each of list.split(' ')) labels.set(each, name);
    }
  }
  const key = label
    .replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '')
    .replace(/[A-Z]/g, (c) => c.toLowerCase());
  return labels.get(key) ?? null;
}

/** Encoding's "get an output encoding": what a form or a URL is written in,
 *  which no encoding that does not leave ASCII alone can be. */
export function outputEncoding(name: string): string {
  return name === 'replacement' || name === 'UTF-16BE' || name === 'UTF-16LE'
    ? 'UTF-8'
    : name;
}

/** Encoding's "BOM sniff". */
export function bomEncoding(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return 'UTF-8';
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'UTF-16BE';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'UTF-16LE';
  return null;
}

/** HTML's "algorithm for extracting a character encoding from a `meta`
 *  element": the label a `content` attribute's value names, or null. */
export function charsetInContent(content: string): string | null {
  const lower = content.toLowerCase();
  for (let at = 0; ;) {
    const found = lower.indexOf('charset', at);
    if (found < 0) return null;
    let i = found + 7;
    while (SPACE.includes(lower[i] ?? 'x')) i += 1;
    if (lower[i] !== '=') {
      at = i;
      continue;
    }
    i += 1;
    while (SPACE.includes(lower[i] ?? 'x')) i += 1;
    const quote = content[i];
    if (quote === '"' || quote === "'") {
      const end = content.indexOf(quote, i + 1);
      return end < 0 ? null : content.slice(i + 1, end);
    }
    if (i >= content.length) return null;
    let end = i;
    while (end < content.length && !STOPS.includes(content[end])) end += 1;
    return content.slice(i, end);
  }
}

const SPACE = '\t\n\f\r ';
const STOPS = '\t\n\f\r ;';

/** The tags that leave a prescan in a document's head, as start tags; as
 *  end tags, all but the last two. */
const HEAD_TAGS = [
  'script',
  'noscript',
  'style',
  'link',
  'meta',
  'object',
  'title',
  'base',
  'html',
  'head',
];

/** What the tokenizer reads as text until its end tag, by the start tag. */
const TEXT_ELEMENTS = new Set([
  'script',
  'style',
  'title',
  'textarea',
  'xmp',
  'iframe',
  'noembed',
  'noframes',
]);

/** The named character references an attribute's value is read with here. */
const NAMED_REFERENCES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

/** An attribute's value with its character references read, as the
 *  tokenizer reads them. */
function referencesRead(value: string): string {
  if (!value.includes('&')) return value;
  return value.replace(
    /&(?:#[xX]([0-9a-fA-F]+);?|#([0-9]+);?|([a-zA-Z]+);)/g,
    (whole, hex?: string, decimal?: string, name?: string) => {
      if (name !== undefined) return NAMED_REFERENCES[name] ?? whole;
      const code = hex !== undefined ? parseInt(hex, 16) : Number(decimal);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code < 0xe000)
        ? String.fromCodePoint(code)
        : '�';
    },
  );
}

const isSpace = (c: number): boolean =>
  c === 0x09 || c === 0x0a || c === 0x0c || c === 0x0d || c === 0x20;
const isLetter = (c: number): boolean =>
  (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);

/**
 * The encoding a document's `<meta>` names, as Blink, WebKit and Gecko find
 * it (`html/syntax/charset/`, whose README says which: HTML's "prescan a
 * byte stream" is whatwg/html#6962's to change). Where the spec reads the
 * first kilobyte's bytes, this reads tokens, as the tokenizer would: no
 * `<meta>` in a `<script>`, a `<style>`, a `<title>` or anything else read
 * as text, a character reference in an attribute's value read, and every
 * token that starts in the first kilobyte read whole. And it goes on past
 * the kilobyte for as long as nothing but head content has come, so a
 * `<meta>` a kilobyte down a head still counts. A `<meta>` naming UTF-16
 * is read as UTF-8, since it was read at all, and `x-user-defined` as
 * windows-1252. Bytes are read one to a character, so the label is ASCII
 * where it names anything.
 */
export function metaEncoding(bytes: Uint8Array): string | null {
  const length = bytes.length;
  let i = 0;
  let inHead = true;
  const nameAt = (from: number): string => {
    let name = '';
    for (let at = from; at < length; at += 1) {
      const c = bytes[at];
      if (isSpace(c) || c === 0x2f || c === 0x3e) break;
      name += String.fromCharCode(c >= 0x41 && c <= 0x5a ? c + 0x20 : c);
    }
    return name;
  };
  /** The tag's next attribute from `i`, or null at its `>`, its end. */
  const attribute = (): [string, string] | null => {
    while (i < length && (isSpace(bytes[i]) || bytes[i] === 0x2f)) i += 1;
    if (i >= length || bytes[i] === 0x3e) return null;
    let name = '';
    // a name takes its first character whatever it is, an `=` among them
    do {
      const c = bytes[i];
      name += String.fromCharCode(c >= 0x41 && c <= 0x5a ? c + 0x20 : c);
      i += 1;
    } while (
      i < length &&
      !isSpace(bytes[i]) &&
      bytes[i] !== 0x2f &&
      bytes[i] !== 0x3e &&
      bytes[i] !== 0x3d
    );
    while (i < length && isSpace(bytes[i])) i += 1;
    if (bytes[i] !== 0x3d) return [name, ''];
    i += 1;
    while (i < length && isSpace(bytes[i])) i += 1;
    const quote = bytes[i];
    let value = '';
    if (quote === 0x22 || quote === 0x27) {
      i += 1;
      while (i < length && bytes[i] !== quote) {
        value += String.fromCharCode(bytes[i]);
        i += 1;
      }
      i += 1;
    } else {
      while (i < length && !isSpace(bytes[i]) && bytes[i] !== 0x3e) {
        value += String.fromCharCode(bytes[i]);
        i += 1;
      }
    }
    return [name, referencesRead(value)];
  };
  /** Past the rest of a tag, to after its `>`. */
  const tagEnd = (): [string, string][] => {
    const attributes: [string, string][] = [];
    for (let at = attribute(); at; at = attribute()) attributes.push(at);
    i += 1;
    return attributes;
  };
  /** Where `</name` ends text read as text, from `from`, or the end. */
  const textEnd = (from: number, name: string): number => {
    for (let at = from; at < length; at += 1) {
      if (bytes[at] !== 0x3c || bytes[at + 1] !== 0x2f) continue;
      if (nameAt(at + 2) === name) return at;
    }
    return length;
  };
  while (i < length) {
    if (bytes[i] !== 0x3c) {
      // text, as far as the next `<`
      while (i < length && bytes[i] !== 0x3c) i += 1;
    } else if (
      bytes[i + 1] === 0x21 &&
      bytes[i + 2] === 0x2d &&
      bytes[i + 3] === 0x2d
    ) {
      // a comment, which `<!-->` ends at once
      let end = i + 2;
      while (
        end < length &&
        !(
          bytes[end] === 0x2d &&
          bytes[end + 1] === 0x2d &&
          bytes[end + 2] === 0x3e
        )
      ) {
        end += 1;
      }
      i = end + 3;
    } else if (bytes[i + 1] === 0x2f && isLetter(bytes[i + 2] ?? 0)) {
      const name = nameAt(i + 2);
      i += 2 + name.length;
      tagEnd();
      if (!HEAD_TAGS.slice(0, -2).includes(name)) inHead = false;
    } else if (isLetter(bytes[i + 1] ?? 0)) {
      const name = nameAt(i + 1);
      i += 1 + name.length;
      const attributes = tagEnd();
      if (name === 'meta') {
        const found = metaOf(attributes);
        if (found) return found;
      }
      if (!HEAD_TAGS.includes(name)) inHead = false;
      // what the tokenizer reads as text holds no tag, and after a
      // `<plaintext>` nothing does
      if (name === 'plaintext') return null;
      if (TEXT_ELEMENTS.has(name)) i = textEnd(i, name);
    } else if (
      bytes[i + 1] === 0x21 ||
      bytes[i + 1] === 0x3f ||
      bytes[i + 1] === 0x2f
    ) {
      // a doctype, or a bogus comment: as far as the next `>`
      let end = i + 2;
      while (end < length && bytes[end] !== 0x3e) end += 1;
      i = end + 1;
    } else {
      i += 1;
    }
    if (!inHead && i >= 1024) return null;
  }
  return null;
}

/** The encoding a `<meta>`'s attributes name, or null: its first `charset`,
 *  or else a `content`'s with `http-equiv="content-type"`, of what the
 *  attributes say first of each name (HTML's "prescan", the `<meta>` part). */
function metaOf(attributes: [string, string][]): string | null {
  const seen = new Set<string>();
  let pragma = false;
  let need: boolean | null = null;
  let charset: string | null = null;
  for (const [name, value] of attributes) {
    if (seen.has(name)) continue;
    seen.add(name);
    if (name === 'http-equiv') {
      if (value.toLowerCase() === 'content-type') pragma = true;
    } else if (name === 'content') {
      const found = charsetInContent(value);
      if (found !== null && charset === null) {
        charset = encodingOf(found);
        need = true;
      }
    } else if (name === 'charset') {
      // a `charset` names the encoding whatever a `content` before it said
      charset = encodingOf(value);
      need = false;
    }
  }
  if (need === null || (need && !pragma) || charset === null) return null;
  if (charset === 'UTF-16BE' || charset === 'UTF-16LE') return 'UTF-8';
  return charset === 'x-user-defined' ? 'windows-1252' : charset;
}

/** The encoding an XML document's declaration names, in its first bytes. */
export function xmlEncoding(bytes: Uint8Array): string | null {
  const head = String.fromCharCode(...bytes.subarray(0, 256));
  const named = /^<\?xml[^>]*?\sencoding\s*=\s*["']([^"']+)["']/.exec(head);
  return named ? encodingOf(named[1]) : null;
}

/**
 * UTF-16 where an HTML document starts `<?x` in it, as Blink and WebKit
 * read one with no byte order mark (`html/syntax/xmldecl/`), or null.
 */
function utf16Declared(bytes: Uint8Array): string | null {
  const at = (...codes: number[]) => codes.every((c, n) => bytes[n] === c);
  if (at(0x3c, 0, 0x3f, 0, 0x78, 0)) return 'UTF-16LE';
  if (at(0, 0x3c, 0, 0x3f, 0, 0x78)) return 'UTF-16BE';
  return null;
}

/**
 * The encoding an XML declaration at the very start of an HTML document
 * names, as Blink and WebKit read one, which a `<meta>` names another over
 * (`html/syntax/xmldecl/`): the first `encoding` before the first `>`, then
 * an `=` and a quoted label, with nothing but bytes up to a space around
 * the `=`. The label is taken as written, white space and all, and UTF-16
 * is read as UTF-8, as a `<meta>`'s is.
 */
export function xmlDeclarationInHtml(bytes: Uint8Array): string | null {
  if (!'<?xml'.split('').every((c, n) => bytes[n] === c.charCodeAt(0))) {
    return null;
  }
  const end = bytes.indexOf(0x3e);
  if (end < 0) return null;
  let head = '';
  for (let at = 0; at < end; at += 4096) {
    const part = bytes.subarray(at, Math.min(end, at + 4096));
    head += String.fromCharCode.apply(null, [...part]);
  }
  let i = head.indexOf('encoding');
  if (i < 0) return null;
  i += 8;
  while (i < head.length && head.charCodeAt(i) <= 0x20) i += 1;
  if (head[i] !== '=') return null;
  i += 1;
  while (i < head.length && head.charCodeAt(i) <= 0x20) i += 1;
  const quote = head[i];
  if (quote !== '"' && quote !== "'") return null;
  const close = head.indexOf(quote, i + 1);
  if (close < 0) return null;
  const label = head.slice(i + 1, close);
  if (/^[\t\n\f\r ]|[\t\n\f\r ]$/.test(label)) return null;
  const named = encodingOf(label);
  return named === 'UTF-16BE' || named === 'UTF-16LE' ? 'UTF-8' : named;
}

/** What a document names of its own encoding, or null: a byte order mark,
 *  what the transport said, UTF-16 by how it starts, a `<meta>`, an XML
 *  declaration. */
function declaredEncoding(
  bytes: Uint8Array,
  transport?: string | null,
): string | null {
  return (
    bomEncoding(bytes) ??
    (transport ? encodingOf(transport) : null) ??
    utf16Declared(bytes) ??
    metaEncoding(bytes) ??
    xmlDeclarationInHtml(bytes)
  );
}

/**
 * HTML's "encoding sniffing algorithm", as a document's bytes are first
 * looked at: a byte order mark, then what the transport named, then UTF-16
 * by its first bytes, a `<meta>` and an XML declaration, as the browsers
 * read them (`declaredEncoding`), then the encoding of the document that framed it where there is
 * one, then what the bytes read best in (`detectEncoding`, step 8, which
 * answers UTF-8 only for a page ASCII through its first kilobyte, or a local
 * file's, `localUtf8`), and windows-1252, as a browser falls back. The
 * detection runs only where the codecs are loaded: `sniffDocumentEncoding`
 * loads them where it would.
 *
 * `url` is where the document is from, and says only whether it is a local
 * file: a host that knows it hands it on.
 */
export function sniffEncoding(
  bytes: Uint8Array,
  transport?: string | null,
  parent?: string | null,
  url?: string | null,
): string {
  return (
    declaredEncoding(bytes, transport) ??
    inherited(parent) ??
    localUtf8(bytes, url) ??
    codecs?.detectEncoding(bytes) ??
    'windows-1252'
  );
}

/** The encoding a frame's document takes of its parent's, where it names
 *  none: not UTF-16, which a document that does not say so is not in
 *  (HTML's "encoding sniffing algorithm", step 6), nor `replacement`. */
function inherited(parent: string | null | undefined): string | null {
  return parent &&
    parent !== 'replacement' &&
    parent !== 'UTF-16BE' &&
    parent !== 'UTF-16LE'
    ? parent
    : null;
}

/**
 * UTF-8 for a local file that is valid UTF-8 and not all ASCII, wherever its
 * first byte past ASCII is, or null. Chrome and Firefox both detect UTF-8 in
 * a `file:` document, where one from the network is UTF-8 only where a
 * kilobyte of ASCII came first (`detectEncoding`): a page saved or written
 * by hand with no `<meta charset>` is UTF-8 nearly always, and read as
 * windows-1252 its every arrow was `â†'`. The bytes may be the head of the
 * file, so a character cut at their end is no fault, but it takes a whole
 * one before it to say UTF-8.
 */
function localUtf8(bytes: Uint8Array, url?: string | null): string | null {
  if (!url || !/^file:/i.test(url)) return null;
  if (!bytes.some((byte) => byte >= 0x80)) return null;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes, {
      stream: true,
    });
    // a whole character past ASCII, and not only a lead byte at the end,
    // which a byte of a legacy encoding looks like there
    return /[^\0-\x7f]/.test(text) ? 'UTF-8' : null;
  } catch {
    return null;
  }
}

/** `sniffEncoding`, with the codecs loaded first where a document names no
 *  encoding and has a byte past ASCII for it to detect from:
 *  one that names its own, or is ASCII, waits for nothing. */
export async function sniffDocumentEncoding(
  bytes: Uint8Array,
  transport?: string | null,
  parent?: string | null,
  url?: string | null,
): Promise<string> {
  if (
    !codecs &&
    !inherited(parent) &&
    declaredEncoding(bytes, transport) === null &&
    localUtf8(bytes, url) === null &&
    bytes.some((byte) => byte >= 0x80)
  ) {
    await loadEncodings();
  }
  return sniffEncoding(bytes, transport, parent, url);
}

/** The same of an XML document: its declaration where HTML reads a `<meta>`,
 *  and UTF-8 where it says nothing (XML 1.0, 4.3.3). */
export function sniffXmlEncoding(
  bytes: Uint8Array,
  transport?: string | null,
): string {
  return (
    bomEncoding(bytes) ??
    (transport ? encodingOf(transport) : null) ??
    xmlEncoding(bytes) ??
    'UTF-8'
  );
}

type Codecs = typeof import('./encoding-codecs.js');

let codecs: Codecs | null = null;
let loading: Promise<Codecs> | null = null;

/** The legacy decoders and encoders, loaded the first time anything asks. */
export function loadEncodings(): Promise<Codecs> {
  return (loading ??= import('./encoding-codecs.js').then((loaded) => {
    codecs = loaded;
    return loaded;
  }));
}

/** The codecs, where something has loaded them: a page's scripts' chunk does
 *  as it comes in, and a document's host before it decodes. */
export function loadedEncodings(): Codecs | null {
  return codecs;
}

/** Hand over the codecs from what imports them outright, which is the script
 *  runtime's chunk: its ops are synchronous, and have nothing to wait in. */
export function adoptEncodings(loaded: Codecs): void {
  codecs = loaded;
}

/** What has to be loaded before bytes in an encoding can be decoded: nothing
 *  for UTF-8, which the runtime has. */
export function readyFor(charset: string | null | undefined): Promise<unknown> {
  const name = charset ? encodingOf(charset) : null;
  return name && name !== 'UTF-8' ? loadEncodings() : Promise.resolve();
}

/**
 * Bytes as text in an encoding by its label, or as UTF-8 where it names none:
 * the standard's "decode", whose byte order mark wins over the label. Where
 * the label is a legacy encoding and `readyFor` has not been awaited this
 * falls to the runtime's decoder, which is close to the standard's and not
 * the same, or a `RangeError` where it has none, and never UTF-8 in its place.
 */
export function decodeInEncoding(
  bytes: Uint8Array,
  charset: string | null | undefined,
): string {
  const name =
    bomEncoding(bytes) ?? (charset ? encodingOf(charset) : null) ?? 'UTF-8';
  if (name === 'UTF-8') return new TextDecoder('utf-8').decode(bytes);
  const decoder = codecs?.decoderFor(name);
  if (decoder) {
    const start = bomEncoding(bytes) ? 2 : 0;
    return decoder.decode(bytes.subarray(start), false, false) as string;
  }
  return new TextDecoder(name).decode(bytes);
}

/** A decoder a chunk at a time, by the label a document's bytes are in, with
 *  what `decodeInEncoding` does at the start of them. */
export interface HtmlTextDecoder {
  decode(bytes?: Uint8Array, options?: { stream?: boolean }): string;
}

/** A decoder for bytes in `charset` that arrive in pieces, loading what it
 *  needs. Throws a `RangeError` for a label that names no encoding. */
export async function htmlTextDecoder(
  charset: string,
): Promise<HtmlTextDecoder> {
  const name = encodingOf(charset);
  if (!name) throw new RangeError(`${charset} names no encoding.`);
  if (name === 'UTF-8') return new TextDecoder('utf-8');
  const legacy: LegacyDecoder = (await loadEncodings()).decoderFor(
    name,
  ) as LegacyDecoder;
  return {
    decode: (bytes, options) =>
      legacy.decode(
        bytes ?? new Uint8Array(0),
        options?.stream ?? false,
        false,
      ) as string,
  };
}
