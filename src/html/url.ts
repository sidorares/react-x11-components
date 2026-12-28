// URLs, resolved against a base — when there is one.
//
// A document has no base of its own: `<Html>` is handed a string, not a
// response. The host knows where the string came from, and says so with the
// `baseUrl` prop; a `<base href>` in the document moves it, as HTML's does.
// Without either every URL goes to `onResource` and `onLink` exactly as the
// document wrote it, which is what a host rendering mail or a help page wants
// and what this component did before it had a base to resolve against.
//
// A stylesheet is the other base. `url(../img/a.png)` in `/css/site.css`
// names `/img/a.png` whichever page linked the sheet, and nothing downstream
// of the parse knows which sheet a computed value came from — so a sheet
// whose own URL is known has its `url()`s made absolute as it is parsed
// (`absoluteUrls` in css/parse.ts), and everything after sees an absolute URL
// that resolving again leaves as it is.
//
// The resolving is WHATWG's, through the runtime's own `URL`: Node, Bun and
// every browser have one. `types: []` keeps node's declarations out of the
// build, so it is reached structurally, as `TextDecoder` is in svg.ts.

import { loadedEncodings, outputEncoding } from './encoding.js';

interface UrlLike {
  readonly href: string;
  readonly origin: string;
}

type UrlConstructor = new (url: string, base?: string) => UrlLike;

/**
 * `url` against `base`, or `url` untouched where there is no base, the
 * runtime has no `URL`, or the pair makes no URL. A `data:` URL is returned
 * as it is rather than put through the parser: it can be a font or an image
 * hundreds of kilobytes long, and it is absolute already.
 *
 * `encoding` is the document's, by its name: HTML's "encoding-parse a URL",
 * whose query is written in it (`inEncoding`).
 */
export function resolveUrl(
  url: string,
  base: string | null | undefined,
  encoding?: string | null,
): string {
  if (!base) return url;
  // read when asked rather than at import: nothing here runs on load
  const URLClass = (globalThis as { URL?: UrlConstructor }).URL;
  if (!URLClass) return url;
  // HTML strips an attribute's URL of the ASCII white space around it
  const trimmed = url.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '');
  if (/^data:/i.test(trimmed)) return trimmed;
  try {
    return (
      inEncoding(trimmed, base, encoding) ?? new URLClass(trimmed, base).href
    );
  } catch {
    return url;
  }
}

/**
 * HTML's "encoding-parse a URL" where it differs from the URL parser: a query
 * with something past ASCII in it, in a document of an encoding that is no
 * UTF-8, is written in that encoding (URL's basic parser, with an encoding).
 * Null where the URL parser's own answer is the one, which is nearly always;
 * the codecs are loaded with any document of a legacy encoding (`readyFor`),
 * and where they are not, the answer is UTF-8's. Throws where the pair makes
 * no URL, as `new URL` does.
 */
export function inEncoding(
  url: string,
  base: string | null | undefined,
  encoding: string | null | undefined,
): string | null {
  // ISO-2022-JP cannot hold three of ASCII's either (`urlInEncoding`)
  if (!encoding || !/[^\x00-\x7f]|[\x0e\x0f\x1b]/.test(url)) return null;
  const name = outputEncoding(encoding);
  if (name === 'UTF-8') return null;
  const codecs = loadedEncodings();
  return codecs ? codecs.urlInEncoding(name, url, base ?? undefined) : null;
}

/**
 * Resolutions against one base, remembered. The paint asks for every image
 * it draws by the URL the markup wrote, on every frame, and a WHATWG parse
 * per image per frame is work for nothing: the answer changes only when the
 * base does, and then the whole memo goes.
 */
export class UrlResolver {
  private _base: string | null = null;
  private _encoding: string | null = null;
  private _memo = new Map<string, string>();

  get base(): string | null {
    return this._base;
  }

  /** Set the base. True when it changed — everything resolved before is
   *  stale then, and so is anything keyed by what it resolved to. */
  setBase(base: string | null): boolean {
    if (base === this._base) return false;
    this._base = base;
    this._memo.clear();
    return true;
  }

  /** The document's encoding, by its name, which a query is written in. True
   *  when it changed, as `setBase` says. */
  setEncoding(encoding: string | null): boolean {
    if (encoding === this._encoding) return false;
    this._encoding = encoding;
    this._memo.clear();
    return true;
  }

  get encoding(): string | null {
    return this._encoding;
  }

  resolve(url: string): string {
    if (this._base === null) return url;
    let out = this._memo.get(url);
    if (out === undefined) {
      out = resolveUrl(url, this._base, this._encoding);
      // a document names a bounded number of URLs; a stream of generated
      // ones (a cache-busting query per frame) must not grow this forever
      if (this._memo.size > 4096) this._memo.clear();
      this._memo.set(url, out);
    }
    return out;
  }
}

/**
 * A document's origin as its view holds it: `scheme://host:port`; `null`, an
 * opaque one, which is no other's and no address's; `file:`, a `file:` page's
 * that no sandbox took it from, whose files are its own to read here where a
 * browser has them opaque; or `''`, where nobody said where the document is,
 * which is no address's either, and whose URLs stay as it wrote them: a
 * relative one can only be its own.
 */
export type DocumentOrigin = string;
const FILES: DocumentOrigin = 'file:';
/** The origin of a document nobody gave an address. */
export const NO_ADDRESS: DocumentOrigin = '';

/** An address's origin, `null` for an opaque one's; undefined for what is no
 *  absolute address. */
function parsedOrigin(url: string): string | undefined {
  if (/^file:/i.test(url)) return FILES;
  const URLClass = (globalThis as { URL?: UrlConstructor }).URL;
  if (!URLClass) return 'null';
  try {
    return new URLClass(url).origin;
  } catch {
    return undefined;
  }
}

/** The origin a document at `url` has by its address alone. */
export function originAt(url: string | null | undefined): DocumentOrigin {
  return url ? (parsedOrigin(url) ?? 'null') : NO_ADDRESS;
}

/** Whether an address is of a document's origin. */
export function isOwnAddress(url: string, origin: DocumentOrigin): boolean {
  if (origin === 'null') return false;
  const at = parsedOrigin(url);
  if (origin !== NO_ADDRESS) return at === origin;
  // a page's `<base>` makes its URLs absolute, and `//host` names a host
  return at === undefined && !/^[\s\u0000-\u001f]*[\\/]{2}/.test(url);
}

/** An origin as a request says it (HTML 7.1.1, "ASCII serialization of an
 *  origin"): `null` for whatever is opaque to a server. */
export function serializedOrigin(origin: DocumentOrigin): string {
  return origin === FILES || origin === NO_ADDRESS ? 'null' : origin;
}

/** A CORS settings attribute's mode (HTML 2.5.4). */
export type CorsMode = 'anonymous' | 'use-credentials';

/** What separates a URL from the CORS mode it is asked in, in a store's key:
 *  a character no URL holds. */
export const CORS_MARK = '\u0000';

/**
 * Where a store keeps what an element asks for by CORS: the URL, with the mode
 * after it. HTML keys its list of available images by the mode as well as the
 * URL, since another origin's answer to a request without an `Origin` is no
 * answer to one with, nor one without credentials to one with: an `<img>` and
 * an `<img crossorigin>` of one URL are two requests, as in a browser. A
 * `mode` of null is the URL as it is.
 */
export function corsKeyed(url: string, mode: CorsMode | null): string {
  return mode ? url + CORS_MARK + mode : url;
}

/** What a `url()`'s request URL modifiers say of the request its image is
 *  fetched by (CSS Values 5, 4.5.1.3): its CORS mode, the integrity metadata
 *  its body is held to, and the policy its `Referer` is made under. */
export interface UrlRequest {
  mode: CorsMode | null;
  integrity?: string;
  referrerPolicy?: string;
}

/**
 * Where a store keeps an image a `url()` asks for with request URL
 * modifiers: as `corsKeyed`'s key, the mode followed by the referrer policy
 * and the integrity metadata, each after a mark of its own. Two `url()`s of
 * one URL under other modifiers are two requests, as an `<img>` and an `<img
 * crossorigin>` are, and the store asks the host as the key says
 * (`corsOfKey`). The URL alone where there are none.
 */
export function requestKeyed(url: string, request: UrlRequest): string {
  const { mode, integrity, referrerPolicy } = request;
  if (integrity === undefined && !referrerPolicy) return corsKeyed(url, mode);
  return (
    url +
    CORS_MARK +
    (mode ?? '') +
    CORS_MARK +
    (referrerPolicy ?? '') +
    (integrity === undefined ? '' : CORS_MARK + integrity)
  );
}

/** A key's URL, and the CORS mode it is asked in (`corsKeyed`), with the
 *  referrer policy and integrity a `url()` said where it said them
 *  (`requestKeyed`). */
export function corsOfKey(key: string): UrlRequest & { url: string } {
  const at = key.indexOf(CORS_MARK);
  if (at < 0) return { url: key, mode: null };
  const parts = key.slice(at + 1).split(CORS_MARK);
  const out: UrlRequest & { url: string } = {
    url: key.slice(0, at),
    mode: (parts[0] || null) as CorsMode | null,
  };
  if (parts[1]) out.referrerPolicy = parts[1];
  if (parts.length > 2) out.integrity = parts[2];
  return out;
}
