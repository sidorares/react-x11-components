// A remote file a page's `<video>` or `<audio>` plays, handed to the
// platform's player from the loopback server (`scripts/loopback.ts`) rather
// than from the origin, so that it is read in the ranges a player reads in,
// whatever the origin answers.
//
// AVFoundation reads a progressive MP4 a byte range at a time, and gives up
// on a server that answers a `Range` with the whole file and a `200`
// ("Operation Stopped", with no picture): chrome.dev serves its videos so,
// and a browser plays them from the body it was sent. So the player asks
// here, under a token of its own (128 random bits, as a feed's), and:
//
//   - its first request goes to the origin with its `Range`;
//   - an origin that answers `206` is a server of ranges, and each request
//     after is passed to it as it came, its answer passed back;
//   - one that answers `200` sent the whole file, which is kept as it
//     arrives, and every range is answered from it, `206` and
//     `Content-Range`, once the bytes it asks for are in.
//
// Each request is the page's (`HtmlNetwork.request`): its cookies, its
// referrer and `Sec-Fetch-Dest: video`, as a browser's media request is,
// where the player's own carried none of them.
//
// A file kept whole is let go after `IDLE_MS` with no request, and no more
// than `KEPT_MOST` bytes are kept across them all: the least lately read
// goes first, and is read again from the origin if the player comes back.

import { serve } from './scripts/loopback.js';
import type { FeedReply } from './scripts/feeds.js';
import type {
  AbortControllerClass,
  AbortSignalLike,
  ClearTimeout,
  SetTimeout,
  UrlClass,
} from './scripts/platform.js';

declare const AbortController: AbortControllerClass;
declare const URL: UrlClass;
declare const setInterval: SetTimeout;
declare const clearInterval: ClearTimeout;
declare const crypto: { getRandomValues(array: Uint8Array): Uint8Array };

/** How the network makes the page's request (`HtmlNetwork.request`). */
export type RelayFetch = (
  url: string,
  range: string | null,
  page: string,
  kind: 'video' | 'audio',
  signal: AbortSignalLike,
) => Promise<{
  status: number;
  headers: [string, string][];
  chunks: AsyncIterable<Uint8Array>;
}>;

/** A file kept whole is let go after this long with no request. */
const IDLE_MS = 60_000;
/** The most bytes kept whole, across every file. */
export const KEPT_MOST = 512 * 1024 * 1024;

/** A file the origin sent whole, as far as it has arrived. */
class Whole {
  readonly pieces: Uint8Array[] = [];
  received = 0;
  done = false;
  failed = false;
  lastRead = Date.now();
  private _waiting: (() => void)[] = [];

  constructor(
    readonly total: number | null,
    readonly type: string | undefined,
  ) {}

  add(piece: Uint8Array): void {
    this.pieces.push(piece);
    this.received += piece.length;
    this._wake();
  }

  end(failed: boolean): void {
    this.done = true;
    this.failed = failed;
    this._wake();
  }

  /** Resolves once `bytes` are in, or the body ended. */
  async until(bytes: number, gone: Promise<void>): Promise<boolean> {
    while (this.received < bytes && !this.done) {
      let away = false;
      await Promise.race([
        new Promise<void>((resolve) => this._waiting.push(resolve)),
        gone.then(() => {
          away = true;
        }),
      ]);
      if (away) return false;
    }
    return this.received >= bytes;
  }

  /** The bytes from `start` up to `end`, exclusive, in one piece. */
  slice(start: number, end: number): Uint8Array {
    const out = new Uint8Array(end - start);
    let at = 0;
    let offset = 0;
    for (const piece of this.pieces) {
      const from = Math.max(start - at, 0);
      const to = Math.min(end - at, piece.length);
      if (to > from) {
        out.set(piece.subarray(from, to), offset);
        offset += to - from;
      }
      at += piece.length;
      if (at >= end) break;
    }
    return out;
  }

  private _wake(): void {
    const waiting = this._waiting;
    this._waiting = [];
    for (const resolve of waiting) resolve();
  }
}

/** One file's relay: how its origin answers ranges, and what is kept. */
class Relayed {
  ranges: boolean | null = null;
  whole: Whole | null = null;
  private _starting: Promise<void> | null = null;
  private _abort: InstanceType<AbortControllerClass> | null = null;

  constructor(
    readonly url: string,
    readonly page: string,
    readonly kind: 'video' | 'audio',
    private readonly _fetch: RelayFetch,
    private readonly _relay: MediaRelay,
  ) {}

  async answer(
    request: { method: string; headers: Map<string, string> },
    gone: Promise<void>,
  ): Promise<FeedReply> {
    const range = request.headers.get('range') ?? null;
    if (this.ranges !== true && !this.whole) {
      // the first request, or one after a kept file was let go: asked of
      // the origin as it came, which tells which kind of server it is
      if (!this._starting) {
        let passed: FeedReply | null = null;
        this._starting = this._first(range).then((reply) => {
          passed = reply;
        });
        await this._starting;
        this._starting = null;
        if (passed) return passed;
      } else await this._starting;
    }
    if (this.ranges === true) return this._pass(range);
    const whole = this.whole;
    if (!whole) return { status: 502 };
    return this._fromWhole(whole, range, request.method === 'HEAD', gone);
  }

  /** The first request: its answer passed back where the origin answers
   *  ranges, or kept whole where it sent the file. */
  private async _first(range: string | null): Promise<FeedReply | null> {
    this._abort = new AbortController();
    const response = await this._fetch(
      this.url,
      range,
      this.page,
      this.kind,
      this._abort.signal,
    );
    const header = headerOf(response.headers);
    if (response.status === 206) {
      this.ranges = true;
      return passed(response, header);
    }
    if (response.status !== 200) return passed(response, header);
    this.ranges = false;
    const length = Number(header('content-length'));
    const total = Number.isFinite(length) && length >= 0 ? length : null;
    if (total !== null && total > KEPT_MOST) {
      // too large to keep: the player has the whole body, as the origin
      // sent it, which is all there is to give
      return passed(response, header);
    }
    const whole = new Whole(total, header('content-type') ?? undefined);
    this.whole = whole;
    this._relay.kept(this);
    void (async () => {
      try {
        for await (const piece of response.chunks) {
          if (this.whole !== whole) return;
          whole.add(piece);
          if (whole.received > KEPT_MOST) throw new Error('too large');
          this._relay.grew();
        }
        whole.end(false);
      } catch {
        whole.end(true);
      }
    })();
    return null;
  }

  /** A request passed to an origin that answers ranges. */
  private async _pass(range: string | null): Promise<FeedReply> {
    const response = await this._fetch(
      this.url,
      range,
      this.page,
      this.kind,
      new AbortController().signal,
    );
    return passed(response, headerOf(response.headers));
  }

  /** A range of a file kept whole, once its bytes are in. */
  private async _fromWhole(
    whole: Whole,
    range: string | null,
    head: boolean,
    gone: Promise<void>,
  ): Promise<FeedReply> {
    whole.lastRead = Date.now();
    // a range's length is the total's, which a body with no length says
    // only once it has all arrived
    if (whole.total === null) await whole.until(Infinity, gone);
    const total = whole.total ?? whole.received;
    if (whole.failed && whole.received < total) return { status: 502 };
    const asked = parseRange(range, total);
    if (asked === 'unsatisfiable') {
      return { status: 416, headers: { 'content-range': `bytes */${total}` } };
    }
    const [start, end] = asked ?? [0, total];
    const headers: Record<string, string> = { 'accept-ranges': 'bytes' };
    if (asked) headers['content-range'] = `bytes ${start}-${end - 1}/${total}`;
    const status = asked ? 206 : 200;
    if (head) return { status, type: whole.type, headers, length: end - start };
    if (!(await whole.until(end, gone))) return { status: 502 };
    whole.lastRead = Date.now();
    return {
      status,
      type: whole.type,
      headers,
      body: [whole.slice(start, end)],
    };
  }

  /** What is kept whole is let go; the next request asks the origin. */
  letGo(): void {
    this.whole = null;
    this.ranges = null;
    this._abort?.abort();
    this._abort = null;
  }
}

/** The status, the type and a range's headers of an origin's answer, its
 *  body as it arrives. */
function passed(
  response: Awaited<ReturnType<RelayFetch>>,
  header: (name: string) => string | null,
): FeedReply {
  const headers: Record<string, string> = {};
  for (const name of ['content-range', 'accept-ranges']) {
    const value = header(name);
    if (value !== null) headers[name] = value;
  }
  const length = Number(header('content-length'));
  if (!Number.isFinite(length) || length < 0) {
    // a body of no stated length is gathered, since the loopback server
    // states one
    return {
      status: response.status,
      type: header('content-type') ?? undefined,
      headers,
      stream: gathered(response.chunks),
    };
  }
  return {
    status: response.status,
    type: header('content-type') ?? undefined,
    headers,
    stream: response.chunks,
    length,
  };
}

async function* gathered(
  chunks: AsyncIterable<Uint8Array>,
): AsyncIterable<Uint8Array> {
  for await (const piece of chunks) yield piece;
}

function headerOf(
  headers: [string, string][],
): (name: string) => string | null {
  return (name) => {
    for (const [key, value] of headers) {
      if (key.toLowerCase() === name) return value;
    }
    return null;
  };
}

/**
 * A `Range` header's one range of a file of `total` bytes, as start and
 * end (exclusive): null for no range or one this does not read (several
 * ranges, another unit), which is answered with the whole file, as RFC 9110
 * lets a server; `'unsatisfiable'` for one that starts past the end.
 */
export function parseRange(
  range: string | null,
  total: number,
): [number, number] | null | 'unsatisfiable' {
  if (!range) return null;
  const m = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(range);
  if (!m || (m[1] === '' && m[2] === '')) return null;
  if (m[1] === '') {
    // the last n bytes
    const n = Number(m[2]);
    if (n === 0) return 'unsatisfiable';
    return [Math.max(total - n, 0), total];
  }
  const start = Number(m[1]);
  if (start >= total) return 'unsatisfiable';
  const end = m[2] === '' ? total : Math.min(Number(m[2]) + 1, total);
  if (end <= start) return null;
  return [start, end];
}

/** A random token, 128 bits as hex. */
function token(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

/**
 * The relays of one network: a loopback URL for each remote file a page's
 * media plays (`url`), the same for the same file and page.
 */
export class MediaRelay {
  private readonly _relays = new Map<string, Promise<string>>();
  private readonly _kept = new Set<Relayed>();
  private _sweep: unknown = null;

  constructor(private readonly _fetch: RelayFetch) {}

  /** Where the player reads `url` from, for `page`. */
  url(url: string, page: string, kind: 'video' | 'audio'): Promise<string> {
    const key = `${kind} ${page} ${url}`;
    let made = this._relays.get(key);
    if (!made) {
      const relayed = new Relayed(url, page, kind, this._fetch, this);
      const id = token();
      const name = encodeURIComponent(
        new URL(url).pathname.split('/').pop() || 'media',
      );
      made = serve(id, (_path, _query, gone, request) =>
        relayed.answer(request, gone),
      ).then((origin) => `${origin}/${id}/${name}`);
      this._relays.set(key, made);
    }
    return made;
  }

  /** A file is kept whole: swept when idle, and counted. */
  kept(relayed: Relayed): void {
    this._kept.add(relayed);
    this._sweep ??= setInterval(() => this._idle(), IDLE_MS / 4);
    (this._sweep as { unref?(): void }).unref?.();
  }

  /** What is kept grew: the least lately read go, past `KEPT_MOST`. */
  grew(): void {
    let bytes = 0;
    for (const r of this._kept) bytes += r.whole?.received ?? 0;
    if (bytes <= KEPT_MOST) return;
    const byAge = [...this._kept].sort(
      (a, b) => (a.whole?.lastRead ?? 0) - (b.whole?.lastRead ?? 0),
    );
    for (const r of byAge) {
      if (bytes <= KEPT_MOST || byAge.length === 1) break;
      bytes -= r.whole?.received ?? 0;
      r.letGo();
      this._kept.delete(r);
    }
  }

  private _idle(): void {
    const now = Date.now();
    for (const r of this._kept) {
      if (!r.whole || now - r.whole.lastRead > IDLE_MS) {
        r.letGo();
        this._kept.delete(r);
      }
    }
    if (!this._kept.size && this._sweep) {
      clearInterval(this._sweep);
      this._sweep = null;
    }
  }
}
