// Compression Dictionary Transport (RFC 9842) for `HtmlNetwork`: a response
// with `Use-As-Dictionary` is kept as a dictionary, a later request its
// pattern matches says it has it (`Available-Dictionary`, `Dictionary-ID`),
// and a response coded `dcb` (Brotli) or `dcz` (Zstandard) against it is
// decoded with it.
//
// What a dictionary is matched by is a `URLPattern`, the runtime's: where it
// has none (Node before 23.8) nothing is kept, and every request goes as it
// did. Brotli and Zstandard with a dictionary are `node:zlib`'s, reached by
// `nodeModule`, and a runtime whose zlib has no Zstandard decodes `dcz` to
// nothing a page can read, as a coding it does not know.
//
// The store is the network's memory, as a browser keeps it beside its
// cache, and `Clear-Site-Data` naming `"cache"` or `"cookies"` empties it
// for the origin that said so.

import { cacheControl, currentAge, freshnessLifetime } from './http-cache.js';
import { nodeModule } from './scripts/platform.js';

declare const URL: new (url: string) => {
  origin: string;
  protocol: string;
};

/** The runtime's `URLPattern`, as much of it as a dictionary asks. */
interface UrlPatternLike {
  readonly hasRegExpGroups?: boolean;
  test(input: string): boolean;
}
type UrlPatternClass = new (input: string, base: string) => UrlPatternLike;

/** What `Use-As-Dictionary` says (RFC 9842, 2.1), or null where it
 *  registers nothing. */
export interface DictionaryOptions {
  match: string;
  dests: string[];
  id: string;
}

/** One kept dictionary. */
export interface Dictionary {
  origin: string;
  match: string;
  dests: string[];
  id: string;
  pattern: UrlPatternLike;
  /** Its SHA-256, and that as a Structured Field byte sequence. */
  hash: Uint8Array;
  field: string;
  bytes: Uint8Array;
  /** When it stops being fresh, in ms since the epoch. */
  expires: number;
  added: number;
}

type Item = (
  | { kind: 'string'; value: string }
  | { kind: 'token'; value: string }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'list'; value: Item[] }
  | { kind: 'other' }
) & {
  /** The parameters of a member that are strings or tokens. */
  params?: Record<string, string>;
};

/**
 * A Structured Field dictionary (RFC 9651, 4.2.2), the parts a dictionary's
 * header uses: strings, tokens, booleans, integers and inner lists, each
 * with what of its parameters is text. Null where it does not parse.
 */
export function parseSfDictionary(text: string): Map<string, Item> | null {
  const out = new Map<string, Item>();
  let at = 0;
  const ws = () => {
    while (text[at] === ' ' || text[at] === '\t') at++;
  };
  const key = (): string | null => {
    const m = /^[a-z*][a-z0-9_\-.*]*/.exec(text.slice(at));
    if (!m) return null;
    at += m[0].length;
    return m[0];
  };
  const bare = (): Item | null => {
    const c = text[at];
    if (c === '"') {
      let value = '';
      at++;
      for (;;) {
        const ch = text[at++];
        if (ch === undefined) return null;
        if (ch === '\\') {
          const next = text[at++];
          if (next !== '"' && next !== '\\') return null;
          value += next;
        } else if (ch === '"') {
          return { kind: 'string', value };
        } else if (ch < ' ' || ch > '~') {
          return null;
        } else {
          value += ch;
        }
      }
    }
    if (c === '?') {
      const b = text[at + 1];
      if (b !== '0' && b !== '1') return null;
      at += 2;
      return { kind: 'boolean', value: b === '1' };
    }
    const token = /^[A-Za-z*][!#$%&'*+\-.^_`|~0-9A-Za-z:/]*/.exec(
      text.slice(at),
    );
    if (token) {
      at += token[0].length;
      return { kind: 'token', value: token[0] };
    }
    const other = /^-?[0-9][0-9.]*|^:[A-Za-z0-9+/=]*:|^@-?\d+/.exec(
      text.slice(at),
    );
    if (other) {
      at += other[0].length;
      return { kind: 'other' };
    }
    return null;
  };
  const params = (of: Item): boolean => {
    while (text[at] === ';') {
      at++;
      ws();
      const name = key();
      if (name === null) return false;
      if (text[at] === '=') {
        at++;
        const value = bare();
        if (value === null) return false;
        if (value.kind === 'string' || value.kind === 'token') {
          (of.params ??= {})[name] = value.value;
        }
      }
    }
    return true;
  };
  const item = (): Item | null => {
    if (text[at] === '(') {
      at++;
      const value: Item[] = [];
      for (;;) {
        ws();
        if (text[at] === ')') {
          at++;
          break;
        }
        const one = bare();
        if (!one || !params(one)) return null;
        value.push(one);
        if (text[at] !== ' ' && text[at] !== ')') return null;
      }
      const list: Item = { kind: 'list', value };
      return params(list) ? list : null;
    }
    const one = bare();
    return one && params(one) ? one : null;
  };
  ws();
  while (at < text.length) {
    const name = key();
    if (name === null) return null;
    let value: Item;
    if (text[at] === '=') {
      at++;
      const one = item();
      if (!one) return null;
      value = one;
    } else {
      value = { kind: 'boolean', value: true };
      if (!params(value)) return null;
    }
    out.set(name, value);
    ws();
    if (at >= text.length) break;
    if (text[at] !== ',') return null;
    at++;
    ws();
    if (at >= text.length) return null;
  }
  return out;
}

/** What a `Use-As-Dictionary` field registers (RFC 9842, 2.1): a `match`
 *  string, any `match-dest` strings, an `id` of 1024 characters at most and
 *  a `type` of `raw`. */
export function useAsDictionary(field: string): DictionaryOptions | null {
  const members = parseSfDictionary(field);
  const match = members?.get('match');
  if (!members || match?.kind !== 'string') return null;
  const type = members.get('type');
  if (type && (type.kind !== 'token' || type.value !== 'raw')) return null;
  const id = members.get('id');
  if (id && id.kind !== 'string') return null;
  if (id && id.kind === 'string' && id.value.length > 1024) return null;
  const dest = members.get('match-dest');
  if (dest && dest.kind !== 'list') return null;
  const dests: string[] = [];
  for (const one of dest?.kind === 'list' ? dest.value : []) {
    if (one.kind === 'string') dests.push(one.value);
  }
  return {
    match: match.value,
    dests,
    id: id?.kind === 'string' ? id.value : '',
  };
}

/** Whether `Clear-Site-Data` asks for dictionaries to go: `"cache"`,
 *  `"cookies"` or `"*"`. */
export function clearsDictionaries(field: string | null): boolean {
  return /"(?:cache|cookies|\*)"/.test(field ?? '');
}

interface ZlibDictionaries {
  brotliCompressSync(data: Uint8Array, options?: object): Uint8Array;
  brotliDecompressSync(
    data: Uint8Array,
    options: { dictionary: Uint8Array },
  ): Uint8Array;
  zstdDecompressSync?(
    data: Uint8Array,
    options: { dictionary: Uint8Array },
  ): Uint8Array;
}

/** The dictionary codings this runtime reads, once a dictionary has been
 *  kept and the probe has run. */
let readable: { dcb: boolean; dcz: boolean } | null = null;

/** Which of `dcb` and `dcz` this runtime's zlib reads: Brotli only where
 *  text coded with a dictionary comes out other than without one. */
async function codings(): Promise<{ dcb: boolean; dcz: boolean }> {
  if (readable) return readable;
  try {
    const zlib = await nodeModule<ZlibDictionaries>('zlib');
    const text = new TextEncoder().encode('dictionary dictionary dictionary');
    const dictionary = new TextEncoder().encode('dictionary ');
    const plain = zlib.brotliCompressSync(text);
    const coded = zlib.brotliCompressSync(text, { dictionary });
    readable = {
      dcb:
        plain.length !== coded.length || plain.some((b, i) => b !== coded[i]),
      dcz: typeof zlib.zstdDecompressSync === 'function',
    };
  } catch {
    readable = { dcb: false, dcz: false };
  }
  return readable;
}
declare const TextEncoder: new () => { encode(text: string): Uint8Array };

const base64 = (bytes: Uint8Array): string => {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
};
declare const btoa: (text: string) => string;

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  const subtle = (
    globalThis as {
      crypto?: {
        subtle?: {
          digest(name: string, data: Uint8Array): Promise<ArrayBuffer>;
        };
      };
    }
  ).crypto?.subtle;
  if (subtle) return new Uint8Array(await subtle.digest('SHA-256', bytes));
  const crypto = await nodeModule<{
    createHash(name: string): {
      update(data: Uint8Array): { digest(): Uint8Array };
    };
  }>('crypto');
  return new Uint8Array(crypto.createHash('SHA-256').update(bytes).digest());
}

/** The headers of a response, as the network has them. */
interface HeadersLike {
  get(name: string): string | null;
  entries(): IterableIterator<[string, string]>;
}

/** A kept response's fields read as a response's headers are. */
function keptHeadersLike(fields: [string, string][]): HeadersLike {
  return {
    get: (name) => {
      const lower = name.toLowerCase();
      const values = fields.filter(([n]) => n === lower).map(([, v]) => v);
      return values.length ? values.join(', ') : null;
    },
    entries: () => fields[Symbol.iterator](),
  };
}

/** The dictionaries a network keeps. */
export class DictionaryStore {
  private _kept: Dictionary[] = [];

  /** How many are kept, for a test. */
  get size(): number {
    return this._kept.length;
  }

  /**
   * The dictionary a request says it has: of the request's origin, its
   * pattern matching the URL, its `match-dest` naming the request's
   * destination where it names any, fresh; one that names a destination
   * ahead of one that names none, then the longest `match`, then the
   * newest (RFC 9842, 2.2.3). Only over https, and not for another origin's `no-cors`
   * request, whose response a page could not read.
   */
  forRequest(
    url: string,
    headers: Readonly<Record<string, string>>,
    now = Date.now(),
  ): Dictionary | null {
    if (!this._kept.length || !/^https:/i.test(url)) return null;
    const mode = headers['sec-fetch-mode'];
    const site = headers['sec-fetch-site'];
    if (mode === 'no-cors' && site !== undefined && site !== 'same-origin') {
      return null;
    }
    let origin: string;
    try {
      origin = new URL(url).origin;
    } catch {
      return null;
    }
    const dest = headers['sec-fetch-dest'];
    const destination = dest === undefined || dest === 'empty' ? '' : dest;
    let best: Dictionary | null = null;
    this._kept = this._kept.filter((one) => one.expires > now);
    for (const one of this._kept) {
      if (one.origin !== origin) continue;
      if (one.dests.length && !one.dests.includes(destination)) continue;
      if (!one.pattern.test(url)) continue;
      const over = best
        ? +!!one.dests.length - +!!best.dests.length ||
          one.match.length - best.match.length ||
          one.added - best.added
        : 0;
      if (over >= 0) best = one;
    }
    return best;
  }

  /** The options a response registers a dictionary with, where it does:
   *  a `Use-As-Dictionary` that parses, over https, from a response a page
   *  could read. */
  static optionsOf(
    url: string,
    status: number,
    headers: HeadersLike,
    sent: Readonly<Record<string, string>>,
  ): DictionaryOptions | null {
    if (!/^https:/i.test(url) || status < 200 || status > 299) return null;
    // a host's transport may answer `undefined` for a field it has not
    const field = headers.get('use-as-dictionary') ?? null;
    if (field === null) return null;
    const mode = sent['sec-fetch-mode'];
    const site = sent['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin') {
      if (mode === 'no-cors') return null;
      if (
        mode === 'cors' &&
        (headers.get('access-control-allow-origin') ?? null) === null
      ) {
        return null;
      }
    }
    return useAsDictionary(field);
  }

  /** Keeps a dictionary a response registered, once its body is in,
   *  replacing one of the same origin, `match` and `match-dest`. */
  async register(
    url: string,
    options: DictionaryOptions,
    headers: HeadersLike,
    bytes: Uint8Array,
    requestTime: number,
    responseTime: number,
  ): Promise<void> {
    const Pattern = (globalThis as { URLPattern?: UrlPatternClass }).URLPattern;
    if (!Pattern) return;
    let pattern: UrlPatternLike;
    let origin: string;
    try {
      pattern = new Pattern(options.match, url);
      origin = new URL(url).origin;
    } catch {
      return;
    }
    if (pattern.hasRegExpGroups) return;
    const p = pattern as unknown as {
      protocol?: string;
      hostname?: string;
      port?: string;
    };
    const at = new URL(url) as unknown as {
      protocol: string;
      hostname: string;
      port: string;
    };
    if (
      (p.protocol !== undefined && p.protocol !== at.protocol.slice(0, -1)) ||
      (p.hostname !== undefined && p.hostname !== at.hostname) ||
      (p.port !== undefined && p.port !== at.port)
    ) {
      return;
    }
    const head = {
      requestTime,
      responseTime,
      status: 200,
      headers: [...headers.entries()],
      vary: [],
    };
    // a dictionary is a cache entry, and lives as long as one may be used:
    // fresh, or stale within its `stale-while-revalidate` (RFC 5861) where
    // `must-revalidate` does not forbid that (RFC 9111, 5.2.2.2); one that
    // may not be kept is not one
    const directives = cacheControl(headers.get('cache-control') ?? null);
    if (directives.has('no-store')) return;
    const revalidate = Number(directives.get('stale-while-revalidate') ?? 0);
    const left =
      freshnessLifetime(head) +
      (Number.isFinite(revalidate) &&
      revalidate > 0 &&
      !directives.has('must-revalidate')
        ? revalidate
        : 0) -
      currentAge(head, responseTime);
    if (!(left > 0)) return;
    const can = await codings();
    if (!can.dcb && !can.dcz) return;
    const hash = await sha256(bytes);
    this._kept = this._kept.filter(
      (one) =>
        !(
          one.origin === origin &&
          one.match === options.match &&
          one.dests.join('\u0000') === options.dests.join('\u0000')
        ),
    );
    this._kept.push({
      origin,
      match: options.match,
      dests: options.dests,
      id: options.id,
      pattern,
      hash,
      field: `:${base64(hash)}:`,
      bytes,
      expires: responseTime + left * 1000,
      added: responseTime,
    });
  }

  /** Registers again what a kept response registers, as it answers a
   *  request from the HTTP cache: a browser reads a dictionary from its
   *  cache as from the network, and one a `Clear-Site-Data` let go comes
   *  back with the next use of its response. */
  registerKept(
    url: string,
    kept: {
      status: number;
      headers: [string, string][];
      bytes: Uint8Array;
      requestTime: number;
      responseTime: number;
    },
    sent: Readonly<Record<string, string>>,
  ): void {
    const headers = keptHeadersLike(kept.headers);
    const options = DictionaryStore.optionsOf(url, kept.status, headers, sent);
    if (!options) return;
    void this.register(
      url,
      options,
      headers,
      kept.bytes,
      kept.requestTime,
      kept.responseTime,
    ).catch(() => {});
  }

  /** Lets every dictionary of an origin go. */
  clear(origin: string): void {
    this._kept = this._kept.filter((one) => one.origin !== origin);
  }
}

/** A `dcb` or `dcz` body's header (RFC 9842, 4): a magic number, then the
 *  dictionary's SHA-256. */
const MAGIC = {
  dcb: [0xff, 0x44, 0x43, 0x42],
  dcz: [0x5e, 0x2a, 0x4d, 0x18, 0x20, 0x00, 0x00, 0x00],
} as const;

/** A body coded against a dictionary, decoded; throws where its header
 *  names another dictionary, or it does not decode. */
export async function decodeWithDictionary(
  coding: 'dcb' | 'dcz',
  bytes: Uint8Array,
  dictionary: Dictionary,
): Promise<Uint8Array> {
  const magic = MAGIC[coding];
  const start = magic.length + 32;
  if (bytes.length < start) throw new TypeError('A dictionary body is short.');
  for (let i = 0; i < magic.length; i++) {
    if (bytes[i] !== magic[i]) throw new TypeError('Not a dictionary body.');
  }
  for (let i = 0; i < 32; i++) {
    if (bytes[magic.length + i] !== dictionary.hash[i]) {
      throw new TypeError('A dictionary body names another dictionary.');
    }
  }
  const zlib = await nodeModule<ZlibDictionaries>('zlib');
  if (!(await codings())[coding]) {
    throw new TypeError(`This runtime does not read ${coding}.`);
  }
  const rest = bytes.subarray(start);
  const options = { dictionary: dictionary.bytes };
  if (coding === 'dcb') return zlib.brotliDecompressSync(rest, options);
  return zlib.zstdDecompressSync!(rest, options);
}

declare const ReadableStream: new (source: {
  pull(controller: {
    enqueue(chunk: Uint8Array): void;
    close(): void;
    error(error: unknown): void;
  }): Promise<void>;
  cancel(reason?: unknown): Promise<void>;
}) => ResponseBody;

interface ResponseBody {
  getReader(): {
    read(): Promise<{ done: boolean; value?: Uint8Array }>;
    cancel(reason?: unknown): Promise<void>;
  };
}

/** A response as the network has it, the slice a dictionary reads. */
export interface DictionaryResponse {
  readonly url: string;
  readonly status: number;
  readonly statusText: string;
  readonly redirected: boolean;
  readonly headers: HeadersLike & { getSetCookie?(): string[] };
  readonly body: ResponseBody | null;
}

/** A request's record with the dictionary it has said (RFC 9842, 2.2):
 *  `Available-Dictionary`, its `Dictionary-ID`, and the two codings in
 *  `Accept-Encoding`. A spread keeps the case the record carries. */
export function withDictionary(
  headers: Record<string, string>,
  dictionary: Dictionary,
): Record<string, string> {
  return {
    ...headers,
    'accept-encoding': [
      'gzip, deflate, br',
      ...(readable?.dcb ? ['dcb'] : []),
      ...(readable?.dcz ? ['dcz'] : []),
    ].join(', '),
    'available-dictionary': dictionary.field,
    ...(dictionary.id && {
      'dictionary-id': `"${dictionary.id.replace(/["\\]/g, '\\$&')}"`,
    }),
  };
}

/** A response whose body is all of it, handed on as `done` makes it: the
 *  same head, a body read whole and then answered with what `done` came
 *  to, or failed with what it threw. */
function wholeBody<T extends DictionaryResponse>(
  response: T,
  done: (bytes: Uint8Array) => Promise<Uint8Array>,
): T {
  const source = response.body!.getReader();
  let answered = false;
  const body = new ReadableStream({
    async pull(controller) {
      if (answered) return;
      answered = true;
      const chunks: Uint8Array[] = [];
      let length = 0;
      try {
        for (;;) {
          const { done: end, value } = await source.read();
          if (end) break;
          if (value) {
            chunks.push(value);
            length += value.length;
          }
        }
        const all = new Uint8Array(length);
        let at = 0;
        for (const chunk of chunks) {
          all.set(chunk, at);
          at += chunk.length;
        }
        const out = await done(all);
        if (out.length) controller.enqueue(out);
        controller.close();
      } catch (error) {
        controller.error(
          error instanceof TypeError ? error : new TypeError(String(error)),
        );
      }
    },
    cancel: (reason) => source.cancel(reason),
  });
  return headed(response, body);
}

/** The response with another body, its head read off it as it is. */
function headed<T extends DictionaryResponse>(
  response: T,
  body: ResponseBody,
): T {
  return {
    url: response.url,
    status: response.status,
    statusText: response.statusText,
    redirected: response.redirected,
    headers: response.headers,
    body,
  } as T;
}

/**
 * What a response does with the dictionaries: `Clear-Site-Data` lets its
 * origin's go, a body coded against the dictionary the request said it had
 * is decoded with it, and a response that registers one has its body kept
 * as it is read, and registered once it is all in.
 */
export function dictionaryResponse<T extends DictionaryResponse>(
  store: DictionaryStore,
  url: string,
  sent: Readonly<Record<string, string>>,
  response: T,
  dictionary: Dictionary | null,
  requestTime: number,
): T {
  if (clearsDictionaries(response.headers.get('clear-site-data') ?? null)) {
    try {
      store.clear(new URL(response.url || url).origin);
    } catch {
      // no origin to clear
    }
  }
  if (!response.body) return response;
  const coding = (response.headers.get('content-encoding') ?? '')
    .trim()
    .toLowerCase();
  let out = response;
  if ((coding === 'dcb' || coding === 'dcz') && dictionary) {
    out = wholeBody(out, (bytes) =>
      decodeWithDictionary(coding, bytes, dictionary),
    );
  }
  const at = response.url || url;
  const options = DictionaryStore.optionsOf(
    at,
    response.status,
    response.headers,
    sent,
  );
  if (options) {
    const responseTime = Date.now();
    out = wholeBody(out, async (bytes) => {
      void store
        .register(
          at,
          options,
          response.headers,
          bytes,
          requestTime,
          responseTime,
        )
        .catch(() => {});
      return bytes;
    });
  }
  return out;
}
