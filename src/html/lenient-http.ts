// HTTP/1.1 as a browser reads it, for the responses the runtime's `fetch`
// turns down.
//
// Node's `fetch` and Bun's parse a response with llhttp in its strict mode:
// a line that ends in a bare LF, a control byte in a header's value, and a
// `Content-Length` given twice are each a parse error, and the request fails
// as `TypeError: fetch failed`. Every browser reads all three, and Fetch has
// a header's value be any bytes but NUL, CR and LF (Fetch 2.2.2), so the
// runtime's `fetch` also refuses to send a value with a control byte in it
// that a page may send. llhttp's lenient flags are not reachable through
// either `fetch` (Node's `insecureHTTPParser` reaches them for `node:http`,
// which still refuses such a request header and a repeated length).
//
// So `HtmlNetwork` sends such a request here, and sends here again a safe
// request whose response the runtime could not parse (`parseFailed`). This
// is one request on a connection of its own, closed after it: no pool, no
// HTTP/2, which is all a fallback has to be. It reads a status line and
// header fields ending in CRLF or LF, a body framed by chunks, a length or
// the connection's end, and decodes gzip, deflate and Brotli.
//
// Node's modules are reached by `nodeModule` and written out structurally
// here, as `src/embed/host.ts` does (`types: []`).

import type { AbortSignalLike } from './scripts/platform.js';
import { nodeModule } from './scripts/platform.js';

declare const URL: new (
  url: string,
  base?: string,
) => {
  protocol: string;
  hostname: string;
  port: string;
  host: string;
  pathname: string;
  search: string;
  href: string;
};
declare const ReadableStream: new (source: {
  start(controller: LenientController): void;
  cancel?(): void;
}) => LenientBody;
declare const queueMicrotask: (fn: () => void) => void;

interface LenientController {
  enqueue(chunk: Uint8Array): void;
  close(): void;
  error(error: unknown): void;
}

interface LenientBody {
  getReader(): {
    read(): Promise<{ done: boolean; value?: Uint8Array }>;
    cancel(): Promise<void>;
  };
}

/** A socket, the slice used here: `node:net`'s and `node:tls`'s alike. */
interface Socket {
  write(data: Uint8Array): void;
  end(): void;
  destroy(error?: unknown): void;
  on(event: 'data', listener: (chunk: Uint8Array) => void): void;
  on(event: 'end' | 'close', listener: () => void): void;
  on(event: 'error', listener: (error: unknown) => void): void;
  on(event: string, listener: (...args: never[]) => void): void;
  pause(): void;
  resume(): void;
}

interface NetModule {
  connect(options: { host: string; port: number }): Socket;
}
interface TlsModule {
  connect(options: {
    host: string;
    port: number;
    servername?: string;
    ALPNProtocols?: string[];
  }): Socket;
}
/** A zlib decompressor: a Node transform stream, the slice used here. */
interface Decompressor {
  write(chunk: Uint8Array): void;
  end(): void;
  on(event: 'data', listener: (chunk: Uint8Array) => void): void;
  on(event: 'end', listener: () => void): void;
  on(event: 'error', listener: (error: unknown) => void): void;
  destroy(): void;
}
interface ZlibModule {
  createGunzip(): Decompressor;
  createInflate(): Decompressor;
  createBrotliDecompress(): Decompressor;
}
interface BufferClass {
  from(text: string, encoding: 'latin1' | 'utf8'): Uint8Array;
  concat(chunks: Uint8Array[]): Uint8Array;
}
declare const Buffer: BufferClass;

/** The headers of a response read here, shaped as `fetch`'s are read. */
export class LenientHeaders {
  /** Each field as it came, its name in lower case. */
  constructor(readonly list: [string, string][]) {}

  get(name: string): string | null {
    const lower = name.toLowerCase();
    const values = this.list.filter(([n]) => n === lower).map(([, v]) => v);
    return values.length ? values.join(', ') : null;
  }

  getSetCookie(): string[] {
    return this.list.filter(([n]) => n === 'set-cookie').map(([, v]) => v);
  }

  /** Sorted and combined, `Set-Cookie` each apart (Fetch 5.2, "sort and
   *  combine"). */
  *entries(): IterableIterator<[string, string]> {
    const names = [...new Set(this.list.map(([n]) => n))].sort();
    for (const name of names) {
      if (name === 'set-cookie') {
        for (const value of this.getSetCookie()) yield [name, value];
      } else {
        yield [name, this.get(name)!];
      }
    }
  }
}

export interface LenientHead {
  status: number;
  statusText: string;
  headers: LenientHeaders;
}

const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

/**
 * A response's head — its status line and header fields, up to and with the
 * blank line that ends it, or all there was where the connection ended
 * first — read leniently: lines end in LF as well as CRLF, a line that
 * starts with white space continues the field before it, and a value loses
 * the spaces and tabs around it and keeps every other byte, control bytes
 * among them.
 *
 * And no more leniently than that, since what the runtime's parser refused
 * comes here: null, a network error, for a NUL anywhere (RFC 9110, 5.5), a
 * CR that ends no line in the status line or a field's name (RFC 9112,
 * 2.2), a status line with anything but one space either
 * side of its code, white space before the first field, and a field line
 * with no colon or a name that is no token. Each was llhttp's network error
 * before this reader took over, and WPT's h1-parsing tests hold a browser to
 * it. A CR that ends no line in a field's value is a space, as RFC 9110,
 * 5.5 allows and Chrome and Firefox read it: WPT's trusted-types tests
 * serve CSP headers with one, and h1-parsing's lone-cr gives up its cases
 * of one in a value for it. A head whose status line ends in CRLF may end
 * its other lines in LF:
 * every browser reads one so, and WPT's CORS tests serve one
 * (`cors-headers.asis`), where h1-parsing's tentative cases of an LF among
 * CRLFs are a network error in none of them.
 */
export function parseResponseHead(text: string): LenientHead | null {
  if (text.includes('\0')) return null;
  const first = text.indexOf('\n');
  const crlf = first > 0 && text[first - 1] === '\r';
  const lines = text.split(crlf ? /\r?\n/ : '\n');
  // a CR left in a line ends none: in the status line a network error, as
  // in a field's name, and in a field's value a space (RFC 9110, 5.5, which
  // lets a recipient replace it with SP, as Chrome and Firefox do)
  if (lines[0]?.includes('\r')) return null;
  const status = /^HTTP\/\d(?:\.\d)? (\d{1,3})(?: (.*))?$/.exec(lines[0] ?? '');
  if (!status) return null;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.includes('\r')) continue;
    const colon = line.indexOf(':');
    const folded = line[0] === ' ' || line[0] === '\t';
    if (!folded && (colon <= 0 || line.slice(0, colon).includes('\r'))) {
      return null;
    }
    lines[i] = folded
      ? line.replace(/\r/g, ' ')
      : line.slice(0, colon + 1) + line.slice(colon + 1).replace(/\r/g, ' ');
  }
  const fields: [string, string][] = [];
  for (const line of lines.slice(1)) {
    if (line === '') break;
    if (line[0] === ' ' || line[0] === '\t') {
      if (!fields.length) return null;
      const last = fields[fields.length - 1]!;
      last[1] = (last[1] + ' ' + line.replace(/^[ \t]+|[ \t]+$/g, '')).replace(
        /^[ \t]+|[ \t]+$/g,
        '',
      );
      continue;
    }
    const colon = line.indexOf(':');
    if (colon <= 0) return null;
    const name = line.slice(0, colon);
    if (!TOKEN.test(name)) return null;
    fields.push([
      name.toLowerCase(),
      line.slice(colon + 1).replace(/^[ \t]+|[ \t]+$/g, ''),
    ]);
  }
  return {
    status: Number(status[1]),
    statusText: status[2] ?? '',
    headers: new LenientHeaders(fields),
  };
}

/**
 * The length a response's `Content-Length` says (Fetch 5.3, "extract a
 * length"): every value given, split at commas, the same, or the response is
 * a network error (`'invalid'`); null where there is none, or where the one
 * given is empty or no number, which leaves the body to end with the
 * connection, as a browser reads it.
 */
export function contentLength(
  headers: LenientHeaders,
): number | null | 'invalid' {
  const value = headers.get('content-length');
  if (value === null) return null;
  let length: string | null = null;
  for (const part of value.split(',')) {
    const one = part.replace(/^[ \t]+|[ \t]+$/g, '');
    if (length !== null && one !== length) return 'invalid';
    length = one;
  }
  if (length === null || !/^\d+$/.test(length)) return null;
  return Number(length);
}

/** Whether the runtime's `fetch` failed parsing the response, which a
 *  browser may well have read. Node 22's undici reads a `Content-Length`
 *  given twice as the two joined, and fails the body as no match for that
 *  length rather than the head as unparsed: asked again, a body really cut
 *  short fails here as well (`lenientFetch`). */
export function parseFailed(error: unknown): boolean {
  const cause = (error as { cause?: { name?: string; code?: unknown } })?.cause;
  return (
    cause?.name === 'HTTPParserError' ||
    // a 101 to a request that asked for no upgrade, which undici's client
    // asserts it never meets (`assert(upgrade)`), and a browser reads.
    // Node 24's assertion says only `false == true`, so its stack, which
    // names the parser's `onUpgrade`, is read as well
    (cause?.code === 'ERR_ASSERTION' &&
      /\bupgrade\b|\bonUpgrade\b/i.test(
        `${String((cause as { message?: unknown }).message)}\n${String(
          (cause as { stack?: unknown }).stack,
        )}`,
      )) ||
    // a 100 to a request that expected none, at which undici's client drops
    // the connection, and a browser reads on
    (cause?.code === 'UND_ERR_SOCKET' &&
      (cause as { message?: unknown }).message === 'bad response') ||
    cause?.code === 'UND_ERR_RES_CONTENT_LENGTH_MISMATCH' ||
    (typeof cause?.code === 'string' && cause.code.startsWith('HPE_'))
  );
}

/** Whether a request's headers hold what the runtime's `fetch` will not
 *  send as it is and Fetch lets a page send: a control byte but NUL, CR and
 *  LF, or DEL; or white space a value starts or ends with, which `Headers`
 *  trims there, and a combined one keeps (XHR's `setRequestHeader`, a value
 *  combined with an empty one after it, `x, `). */
export function unsendable(headers: Iterable<[string, string]>): boolean {
  for (const [, value] of headers) {
    if (/[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]|^[ \t]|[ \t]$/.test(value)) {
      return true;
    }
  }
  return false;
}

/** What a response's head ends at: a blank line, after CRLF or LF. */
function headEnd(text: string): { head: number; body: number } | null {
  const match = /\r?\n\r?\n/.exec(text);
  return match
    ? { head: match.index, body: match.index + match[0].length }
    : null;
}

const latin1 = (bytes: Uint8Array): string => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return out;
};

/** A chunked body's decoder (RFC 9112, 7.1), fed bytes as they come. */
export class ChunkedDecoder {
  private _state: 'size' | 'data' | 'crlf' | 'trailer' | 'done' = 'size';
  private _left = 0;
  private _line = '';

  constructor(
    private readonly _emit: (chunk: Uint8Array) => void,
    private readonly _end: () => void,
  ) {}

  get done(): boolean {
    return this._state === 'done';
  }

  /** Feeds bytes; throws where the framing is not chunks. */
  write(bytes: Uint8Array): void {
    let at = 0;
    while (at < bytes.length && this._state !== 'done') {
      if (this._state === 'data') {
        const take = Math.min(this._left, bytes.length - at);
        if (take) this._emit(bytes.subarray(at, at + take));
        at += take;
        this._left -= take;
        if (!this._left) this._state = 'crlf';
        continue;
      }
      const lf = bytes.indexOf(0x0a, at);
      if (lf < 0) {
        this._line += latin1(bytes.subarray(at));
        if (this._line.length > 4096) throw new Error('chunk line too long');
        return;
      }
      const line = (this._line + latin1(bytes.subarray(at, lf))).replace(
        /\r$/,
        '',
      );
      this._line = '';
      at = lf + 1;
      if (this._state === 'crlf') {
        if (line !== '') throw new Error('chunk data not terminated');
        this._state = 'size';
      } else if (this._state === 'size') {
        const size = /^([0-9a-fA-F]+)[ \t]*(?:;.*)?$/.exec(line);
        if (!size) throw new Error('bad chunk size');
        this._left = parseInt(size[1]!, 16);
        this._state = this._left ? 'data' : 'trailer';
      } else if (line === '') {
        this._state = 'done';
        this._end();
      }
    }
  }
}

export interface LenientInit {
  method: string;
  headers: [string, string][];
  body?: string | Uint8Array;
  signal?: AbortSignalLike;
  redirect: 'follow' | 'manual';
  /** Told each informational (1xx) response, which is passed over. */
  onInterim?: (status: number, headers: [string, string][]) => void;
}

export interface LenientResponse {
  url: string;
  status: number;
  statusText: string;
  redirected: boolean;
  headers: LenientHeaders;
  body: LenientBody | null;
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/** `fetch` over this reader: redirects followed where `init.redirect` says,
 *  as Fetch follows them (4.4), at most 20. */
export async function lenientFetch(
  url: string,
  init: LenientInit,
): Promise<LenientResponse> {
  let at = url;
  let { method, body } = init;
  let headers = init.headers;
  for (let hop = 0; ; hop++) {
    const response = await exchange(at, { ...init, method, headers, body });
    if (
      init.redirect === 'manual' ||
      !REDIRECTS.has(response.status) ||
      response.headers.get('location') === null
    ) {
      return { ...response, redirected: hop > 0 };
    }
    if (hop === 20) throw networkError('too many redirects');
    await response.body?.getReader().cancel();
    at = new URL(response.headers.get('location')!, at).href;
    if (
      response.status === 303
        ? method !== 'HEAD'
        : (response.status === 301 || response.status === 302) &&
          method === 'POST'
    ) {
      method = response.status === 303 && method === 'HEAD' ? method : 'GET';
      body = undefined;
      headers = headers.filter(
        ([name]) =>
          !/^(content-type|content-length|content-encoding|content-language|content-location)$/i.test(
            name,
          ),
      );
    }
  }
}

function networkError(message: string, cause?: unknown): TypeError {
  const error = new TypeError('fetch failed');
  (error as { cause?: unknown }).cause = cause ?? new Error(message);
  return error;
}

const toBytes = (text: string): Uint8Array =>
  Buffer.from(text, /[^\x00-\xff]/.test(text) ? 'utf8' : 'latin1');

/** One request on a connection of its own. */
async function exchange(
  url: string,
  init: LenientInit,
): Promise<Omit<LenientResponse, 'redirected'>> {
  const target = new URL(url);
  const secure = target.protocol === 'https:';
  if (!secure && target.protocol !== 'http:') {
    throw networkError(`${target.protocol} is not HTTP`);
  }
  const signal = init.signal;
  if (signal?.aborted) throw signal.reason;
  const host = target.hostname.replace(/^\[|\]$/g, '');
  const port = Number(target.port) || (secure ? 443 : 80);
  const socket = secure
    ? (await nodeModule<TlsModule>('tls')).connect({
        host,
        port,
        ...(!/^[\d.]+$|:/.test(host) && { servername: host }),
        ALPNProtocols: ['http/1.1'],
      })
    : (await nodeModule<NetModule>('net')).connect({ host, port });
  const zlib = await nodeModule<ZlibModule>('zlib');

  const body =
    init.body === undefined
      ? null
      : typeof init.body === 'string'
        ? Buffer.from(init.body, 'utf8')
        : init.body;
  let head = `${init.method} ${target.pathname || '/'}${target.search} HTTP/1.1\r\n`;
  const names = new Set(init.headers.map(([n]) => n.toLowerCase()));
  if (!names.has('host')) head += `Host: ${target.host}\r\n`;
  for (const [name, value] of init.headers) {
    if (/^(connection|content-length|transfer-encoding|host)$/i.test(name)) {
      if (!/^host$/i.test(name)) continue;
    }
    head += `${name}: ${value}\r\n`;
  }
  if (!names.has('accept-encoding')) {
    head += 'Accept-Encoding: gzip, deflate, br\r\n';
  }
  if (body) head += `Content-Length: ${body.length}\r\n`;
  head += 'Connection: close\r\n\r\n';
  socket.write(toBytes(head));
  if (body?.length) socket.write(body);

  return new Promise((resolve, reject) => {
    let settled = false;
    let controller: LenientController | null = null;
    let finished = false;
    let pending: Uint8Array[] = [];
    let headText = '';
    let framing: ((bytes: Uint8Array) => void) | null = null;
    let atEnd: (() => void) | null = null;

    const fail = (error: unknown) => {
      socket.destroy();
      if (!settled) {
        settled = true;
        reject(error);
      } else if (controller && !finished) {
        finished = true;
        controller.error(error);
      }
    };
    const onAbort = () =>
      fail(
        signal?.reason ??
          Object.assign(new Error('The operation was aborted.'), {
            name: 'AbortError',
          }),
      );
    signal?.addEventListener('abort', onAbort, { once: true });

    // the body's bytes, decoded, to the page's stream
    const deliver = (chunk: Uint8Array) => {
      if (finished || !chunk.length) return;
      if (controller) controller.enqueue(chunk);
      else pending.push(chunk);
    };
    const close = () => {
      if (finished) return;
      finished = true;
      signal?.removeEventListener('abort', onAbort);
      socket.destroy();
      if (controller) controller.close();
    };

    const start = (parsed: LenientHead, rest: Uint8Array) => {
      const { status, headers } = parsed;
      const length = contentLength(headers);
      if (length === 'invalid') {
        fail(networkError('Content-Length differs'));
        return;
      }
      const noBody =
        init.method === 'HEAD' ||
        // a 101 to a request that asked for no upgrade is the response,
        // with its body taken away, as Chrome has it (whatwg/fetch#1397,
        // WPT's fetch/security/1xx-response)
        status === 101 ||
        status === 204 ||
        status === 304 ||
        length === 0;
      const encoding = (headers.get('content-encoding') ?? '')
        .toLowerCase()
        .trim();
      let decode: Decompressor | null = null;
      if (!noBody) {
        if (encoding === 'gzip' || encoding === 'x-gzip') {
          decode = zlib.createGunzip();
        } else if (encoding === 'deflate') {
          decode = zlib.createInflate();
        } else if (encoding === 'br') {
          decode = zlib.createBrotliDecompress();
        }
      }
      const out = decode ? (chunk: Uint8Array) => decode.write(chunk) : deliver;
      const done = decode ? () => decode.end() : close;
      if (decode) {
        decode.on('data', deliver);
        decode.on('end', close);
        decode.on('error', (error) => fail(networkError('decoding', error)));
      }
      settled = true;
      resolve({
        url,
        status,
        statusText: parsed.statusText,
        headers,
        body: noBody
          ? null
          : new ReadableStream({
              start(c) {
                controller = c;
                for (const chunk of pending) c.enqueue(chunk);
                pending = [];
                if (finished) queueMicrotask(() => c.close());
              },
              cancel() {
                finished = true;
                socket.destroy();
              },
            }),
      });
      if (noBody) {
        close();
        return;
      }
      if (/chunked/i.test(headers.get('transfer-encoding') ?? '')) {
        const chunks = new ChunkedDecoder(out, done);
        framing = (bytes) => chunks.write(bytes);
        atEnd = () => {
          if (!chunks.done) fail(networkError('chunked body cut short'));
        };
      } else if (typeof length === 'number') {
        let left = length;
        framing = (bytes) => {
          if (left <= 0) return;
          const take = bytes.subarray(0, left);
          left -= take.length;
          out(take);
          if (!left) done();
        };
        atEnd = () => {
          if (left > 0) fail(networkError('body cut short'));
        };
      } else {
        framing = out;
        atEnd = done;
      }
      try {
        if (rest.length) framing(rest);
      } catch (error) {
        fail(networkError('framing', error));
      }
    };

    // the head, a byte a character, until its blank line; an informational
    // response (1xx) is passed over, as the next head follows it
    const readHead = (chunk: Uint8Array | null) => {
      if (chunk) headText += latin1(chunk);
      const end = headEnd(headText);
      if (!end && chunk) {
        if (headText.length > 256 * 1024) fail(networkError('head too long'));
        return;
      }
      // with the blank line, whose line ends are the head's as well
      const parsed = parseResponseHead(
        end ? headText.slice(0, end.body) : headText,
      );
      if (!parsed) {
        fail(networkError('not an HTTP response'));
        return;
      }
      const rest = end
        ? Buffer.from(headText.slice(end.body), 'latin1')
        : new Uint8Array(0);
      headText = '';
      if (
        parsed.status >= 100 &&
        parsed.status < 200 &&
        parsed.status !== 101
      ) {
        init.onInterim?.(parsed.status, [...parsed.headers.entries()]);
        if (rest.length) readHead(rest);
        return;
      }
      start(parsed, rest);
    };

    socket.on('data', (chunk: Uint8Array) => {
      if (settled && finished) return;
      if (!framing) {
        readHead(chunk);
        return;
      }
      try {
        framing(chunk);
      } catch (error) {
        fail(networkError('framing', error));
      }
    });
    socket.on('end', () => {
      if (!framing && !settled) {
        if (headText) readHead(null);
        else fail(networkError('empty response'));
      }
      if (!finished) atEnd?.();
    });
    socket.on('error', (error) => fail(networkError('socket', error)));
  });
}
