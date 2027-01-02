// A network for `<Html>`: everything `<Html>` deliberately does not do, for
// a host that wants the web's answers without writing its own fetching.
//
// `<Html>` asks for each resource a document needs through `onResource`,
// and a page's scripts for theirs through `scripts.fetch`, and fetches
// nothing itself (docs/components/html.md, "The seams"). This is one host's
// side of those seams — the example browser's, which it was written for —
// and it is where a policy lives, which an application takes or leaves:
//
//   - **An HTTP cache**, as a browser's is (RFC 9111, `http-cache.ts`): a
//     page's images, stylesheets, fonts and scripts are used again for as
//     long as their server says they are fresh, and a stale one is asked
//     about by its validators, so a 304 costs no body. It is this network's
//     memory, bounded by bytes, and a store the application hands in
//     (`httpCache`) — `HtmlProfile`'s, on disk, which every process of a
//     browser shares. Keyed by the site of the document that asked, as
//     browsers key theirs. A document, a page's own `fetch` and a redirect
//     are not kept.
//   - **A few requests at a time**, six per host, the way browsers pace a
//     page's hundred images, rather than a burst the server throttles.
//   - **`file:` only for `file:` pages.** A page from the web naming
//     `file:///etc/passwd` as an image gets nothing; a local page gets its
//     local images.
//   - **No mixed content.** A secure page's stylesheets, fonts and scripts
//     come over a secure connection or not at all, and its images are
//     asked for over one (`mixedContent`), as a browser has it.
//   - **Cookies only where the application hands in a jar** (`cookies`, a
//     `CookieJar`): then every request carries what RFC 6265bis lets it,
//     and every response's `Set-Cookie` is stored — on each redirect too,
//     which is why such a network follows redirects itself. Without one
//     nothing is stored between requests, as before.
//   - **No download by itself.** Anything that is not a document, an image,
//     a stylesheet, a font or a script is not fetched at all — but a script's
//     own `fetch`, of the page's own origin, or of another where CORS lets
//     the page read it (the engine keeps to that; this keeps the host's
//     headers on it). A host that saves files asks `download`, and a
//     response that should be saved says so (`DocumentResponse.disposition`):
//     what it does about it is the host's.
//   - **A form's POST says where it came from.** Its `Origin` and `Referer`
//     are the page's, as a browser's are, because a server tells a form's
//     POST from a forged one by them.
//
// The transport is the runtime's `fetch` — Node's and Bun's — unless the
// application hands it another, or, over https, undici's, which offers
// HTTP/2, where the optional peer is installed (`undici.ts`). `file:` is
// read through `node:fs`, reached as `src/embed/host.ts` reaches it.
// Nothing happens as this module is imported: an application that does not
// make an `HtmlNetwork` pays for none of it.
import { originAt, serializedOrigin } from './url.js';
import { useEffect, useMemo } from 'react';
import { useSupports } from 'react-x11';

import {
  bomEncoding,
  decodeInEncoding,
  metaEncoding,
  readyFor,
  sniffDocumentEncoding,
  sniffXmlEncoding,
} from './encoding.js';
import type {
  CookieJar,
  CookieJarOptions,
  CookiePartition,
} from './cookies.js';
import type { HtmlClientHints, HtmlClientHintValues } from './client-hints.js';
import { NetworkErrorLog } from './network-error-logging.js';
import type { NetworkOutcome } from './network-error-logging.js';
import { determineNosniff, extractMimeType } from './mime.js';
import {
  authEntryFor,
  basicAuthorization,
  keepAuthEntry,
  urlCredentials,
} from './auth-entries.js';
import type { HtmlServiceWorkers } from './service-workers.js';
import { downloadName } from './download.js';
import {
  DictionaryStore,
  dictionaryResponse,
  withDictionary,
} from './compression-dictionary.js';
import type { HtmlDownloadRequest, HtmlDownloadSource } from './download.js';
import {
  byteRange,
  cacheControl,
  cachedResponse,
  conditionalHeaders,
  freshFor,
  revalidatesBehind,
  freshened,
  headerOf,
  isFresh,
  memoryHttpCache,
  rangeOfKept,
  varyMatches,
} from './http-cache.js';
import type { HtmlCachedResponse, HtmlHttpCacheStore } from './http-cache.js';
import type {
  ResourceAsker,
  ResourceCors,
  ResourceRequest,
  ResourceResult,
} from './resources.js';
import type { ResourceClock, ResourceHop } from './resource-timing.js';

declare const performance: { now(): number };
/** A URL's fragment, `#` and all, or '' for none. */
const hashOf = (url: string): string => {
  const at = url.indexOf('#');
  return at < 0 ? '' : url.slice(at);
};

/** The clock a page reads, which a resource's timing is stamped on. */
const timingNow = (): number => performance.now();
import { NO_WEBRTC, deferredConnection } from './rtc.js';
import type { HtmlWebRTC } from './rtc.js';
import { offeredCapabilities } from './rtc-codecs.js';
import { NO_WEBTRANSPORT, deferredSession } from './transport.js';
import type { HtmlWebTransport } from './transport.js';
import { NO_WEBSOCKET, REFUSED_SOCKET } from './socket.js';
import type {
  HtmlWebSocket,
  WebSocketConnectRequest,
  WebSocketConnectionLike,
  WebSocketEvents,
} from './socket.js';
import {
  isMetadataHeader,
  metadataHeaders,
  plainSite,
  trustworthy,
  DOCUMENT_ACCEPT,
} from './fetch-metadata.js';
import type { FetchMetadata, FetchMode } from './fetch-metadata.js';
import type { HtmlNavigationSource } from './popups.js';
import { parseNoVarySearch, sameModuloSearch } from './no-vary-search.js';
import type { SearchVariance } from './no-vary-search.js';
import type { FetchRequest, FetchResponse } from './scripts/host.js';
import {
  corpBlocked,
  corsCheck,
  locationText,
  redirectTainted,
} from './scripts/fetch-hops.js';
import { linksOf } from './link-header.js';
import { nodeModule } from './scripts/platform.js';
import { originSite } from './scripts/agent-cluster.js';
import { clearStorage } from './storage.js';
import type { HtmlStorage } from './storage.js';
import { signedKeys } from './sri-signatures.js';
import { MediaRelay } from './media-relay.js';
import { lenientFetch, parseFailed, unsendable } from './lenient-http.js';
import {
  fetchIsRuntimes,
  fetchModeOf,
  type InterimHeaders,
  keepingFetchMode,
  loadHttp2Fetch,
  loadHttp2WebSocket,
  runtimeDispatcher,
  webSocketIsRuntimes,
} from './undici.js';
import {
  MODULE_ACCEPT,
  isValueModule,
  type ValueModule,
} from './scripts/script-origin.js';
import {
  determineReferrer,
  referrerPolicyOf,
  referrerPolicyOfHeaders,
} from './referrer.js';
import type { ReferrerPolicy } from './referrer.js';
import { isXmlType } from './xml-prolog.js';
import type {
  AbortControllerClass,
  AbortSignalLike,
  ClearTimeout,
  SetTimeout,
  UrlClass,
} from './scripts/platform.js';

declare const setTimeout: SetTimeout;
declare const clearTimeout: ClearTimeout;
declare const URL: UrlClass;
declare const AbortController: AbortControllerClass;
declare const AbortSignal: {
  timeout(ms: number): AbortSignalLike & { readonly aborted: boolean };
  any(signals: AbortSignalLike[]): AbortSignalLike;
};
declare const TextEncoder: new () => { encode(text: string): Uint8Array };
declare const ReadableStream: new (source: {
  start(controller: { enqueue(chunk: Uint8Array): void; close(): void }): void;
}) => object;
declare const TextDecoder: new (
  label?: string,
  options?: { fatal?: boolean; ignoreBOM?: boolean },
) => {
  decode(bytes: Uint8Array): string;
};
declare const atob: (data: string) => string;
declare const DOMException: new (message: string, name: string) => Error;

/** The slice of a `fetch` response read here. */
interface ResponseLike {
  readonly url: string;
  readonly status: number;
  readonly statusText: string;
  readonly redirected: boolean;
  readonly headers: {
    get(name: string): string | null;
    entries(): IterableIterator<[string, string]>;
    /** Each `Set-Cookie` field apart, which `get` joins with commas a
     *  date's own comma cannot be told from. Node's and Bun's have it. */
    getSetCookie?(): string[];
  };
  readonly body: {
    getReader(): {
      read(): Promise<{ done: boolean; value?: Uint8Array }>;
      cancel(): Promise<void>;
    };
  } | null;
}

/**
 * A response with its header values as HTTP parses a field (RFC 9110, 5.5):
 * no space or tab before or after one. llhttp, under the runtime's `fetch`,
 * strips what comes before a value and keeps what comes after, so an
 * `Access-Control-Allow-Origin: *` with a space or a tab after it was no
 * `*` (WPT's cors/remote-origin). The response as it is where nothing needs
 * trimming, which is nearly every one.
 */
function trimmedHeaders(response: ResponseLike): ResponseLike {
  const raw = response.headers;
  const padded = /^[\t ]|[\t ]$/;
  let any = false;
  for (const [, value] of raw.entries()) {
    if (padded.test(value)) {
      any = true;
      break;
    }
  }
  if (!any) return response;
  // what follows a comma is the runtime's own `, ` before an empty field it
  // joined, which getAllResponseHeaders() reads as it is (WPT's
  // headers-double-empty)
  const trim = (value: string) =>
    value.replace(/^[\t ]+/, '').replace(/(?<!,)[\t ]+$/, '');
  const entries = [...raw.entries()].map(([name, value]): [string, string] => [
    name,
    trim(value),
  ]);
  const setCookies = raw.getSetCookie?.bind(raw);
  return {
    url: response.url,
    status: response.status,
    statusText: response.statusText,
    redirected: response.redirected,
    headers: {
      get(name: string): string | null {
        const wanted = name.toLowerCase();
        const values = entries
          .filter(([key]) => key.toLowerCase() === wanted)
          .map(([, value]) => value);
        return values.length ? values.join(', ') : null;
      },
      entries: () => entries[Symbol.iterator](),
      ...(setCookies && { getSetCookie: () => setCookies().map(trim) }),
    },
    get body() {
      return response.body;
    },
  };
}

/** A transport: the runtime's `fetch`, or one that goes somewhere else — a
 *  proxy, a cache on disk, a test's answers. */
export type HtmlTransport = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string | Uint8Array;
    /** Whether `body` was a page's stream (`FetchRequest.streamedBody`),
     *  which the request sends once: a transport that would send a request
     *  again — on a 421, or to a redirect but a 303's — does not send this
     *  one. The runtime's `fetch` is handed it as a stream, which it sends
     *  once. */
    streamedBody?: boolean;
    signal: AbortSignalLike;
    /** `manual` where the network follows redirects itself, as it does
     *  with a cookie jar and for what a request says of itself at each hop
     *  (`Sec-Fetch-*`): a redirect is answered as it came, its `Location`
     *  and `Set-Cookie` read. A transport that follows it anyway loses the
     *  cookies set on the way, and sends the first hop's `Sec-Fetch-*` to
     *  the rest. */
    redirect: 'follow' | 'manual';
    /** Told each informational response the request is answered with
     *  before its response, a 103's `Link` among them (Early Hints,
     *  RFC 8297). A transport that hears none says nothing. */
    onInterim?: InterimHeaders;
  },
) => Promise<ResponseLike>;

/** What an `HtmlNetwork` is made with. Every field has a default. */
export interface HtmlNetworkOptions {
  /** The `User-Agent` every request carries. Default `HTML_USER_AGENT`. */
  userAgent?: string;
  /** Global Privacy Control: whether every request carries `Sec-GPC: 1`,
   *  the user's ask that a site not sell or share what it learns of them.
   *  Default false. The documents' `navigator.globalPrivacyControl` is
   *  `<Html scripts>`'s `globalPrivacyControl`, which a host sets the same. */
  globalPrivacyControl?: boolean;
  /**
   * Whether servers are sent the reports they ask for of the requests made
   * of them (Network Error Logging): that one was made, how long it took and
   * what came of it, to the endpoint the server's `Report-To` names. Default
   * false: nothing is reported, and a `NEL` header is not read.
   */
  networkErrorLogging?: boolean;
  /**
   * What servers may be told of the browser and its machine where they ask
   * (`Accept-CH`, `Critical-CH`), and which site asked for what. The same
   * one goes to `<Html scripts={{ clientHints }}>`, whose documents say
   * which origins their policies let be told. Default none: no request
   * carries a hint.
   */
  clientHints?: HtmlClientHints;
  /**
   * What keeps the service workers of the documents this network loads: a
   * navigation the scope of one holds is that worker's to answer first. The
   * same one goes to `<Html scripts={{ serviceWorkers }}>`. Default none.
   */
  serviceWorkers?: HtmlServiceWorkers;
  /**
   * Where the documents this network loads keep what they store, which a
   * server's `Clear-Site-Data: "storage"` empties for its origin. The same
   * one goes to `<Html scripts={{ storage }}>`. Absent, a server clears
   * only its service workers and their caches.
   */
  storage?: HtmlStorage;
  /** How many bytes the cache keeps in memory before it forgets the
   *  oldest. Default 256 MB. */
  cacheBytes?: number;
  /**
   * The largest body held whole: a script, a stylesheet, an image, a font,
   * or a page's request for all of a response at once. Past it the request
   * fails, with `ERR_FILE_TOO_BIG`, and no part of the body is handed on. A
   * body a page reads as it arrives is not held here, and has no limit.
   * Default 256 MB.
   */
  resourceBytes?: number;
  /**
   * Where the HTTP cache keeps responses past this network's memory, for
   * the next network that opens it to find: `HtmlProfile`'s `httpCache`,
   * on disk, which every process of a browser shares. Default none: what
   * the cache keeps is this network's, and goes with it.
   */
  httpCache?: HtmlHttpCacheStore;
  /** What makes the requests. Default the runtime's `fetch`. */
  fetch?: HtmlTransport;
  /**
   * Whether a request over https offers HTTP/2, which the server takes or
   * not as the connection is made. It needs the optional peer `undici`
   * (`npm install undici`), whose `fetch` makes such requests in place of
   * the runtime's; without it, or on Bun, or with a `fetch` of the host's,
   * every request is HTTP/1.1. A page's `wss:` sockets go over it as well
   * (RFC 8441), where undici is 8.11.2 or later: false keeps them to the
   * runtime's `WebSocket`, over HTTP/1.1. Default true.
   */
  http2?: boolean;
  /** Whether a `file:` page may read its own `file:` resources, and a
   *  `file:` URL be opened as a document. Default true. */
  files?: boolean;
  /**
   * How long Node gives each address family to connect, in milliseconds
   * (`net.setDefaultAutoSelectFamilyAttemptTimeout`), set the first time
   * this network makes a request — a setting of the process, which is why
   * it is an option. Node's own 250 ms is shorter than a long layout holds
   * the event loop, and a connection whose handshake came back meanwhile
   * is counted as timed out: every stylesheet Wikipedia's article asked
   * for failed with ETIMEDOUT while the article was laying itself out.
   * Default 2500; null leaves Node's alone.
   */
  connectTimeout?: number | null;
  /**
   * How long a request waits with nothing arriving, in milliseconds: no
   * answer yet, or no more of a document's or a resource's body. A body
   * that keeps arriving is read to its end however long that takes, as a
   * browser reads it. It is counted from when the request is sent, so one
   * waiting for a slot behind the six its host has on their way is not
   * waiting on the server. Default 30 000.
   */
  timeout?: number;
  /** Where each request and what came of it is told: a line of words a
   *  request. Default nowhere. */
  log?: (...parts: unknown[]) => void;
  /**
   * A module to import on the thread a page's synchronous requests are made
   * on, as a URL, before it makes one: whatever a host has changed about this
   * thread that requests depend on, such as a resolver. Default none.
   */
  threadSetup?: string;
  /**
   * How a page's WebTransport sessions are opened (`webTransport`): over
   * `quico`, an optional peer — pure JavaScript QUIC, HTTP/3 and
   * WebTransport — with the server's certificate verified against `ca`,
   * by default the runtime's own roots and `NODE_EXTRA_CA_CERTS`, the
   * ones its `fetch` trusts. False: no session is opened, as with no
   * network.
   */
  webTransport?: { ca?: string[] } | false;
  /**
   * How a page's peer connections are made (`webRTC`): over `werift`, an
   * optional peer — ICE, DTLS, SCTP and SRTP in TypeScript — loaded the
   * first time a page makes one. False: none is made, as with no network.
   */
  webRTC?: false;
  /**
   * How a page's WebSockets are opened (`webSockets(page)`): over the
   * runtime's own `WebSocket`, Node's from 22 and Bun's. False: none is
   * opened, as with no network.
   */
  webSocket?: false;
  /**
   * The cookie jar every request is sent and answered through, and a
   * page's `document.cookie` reads (`cookies`). Default none: no request
   * carries a cookie, and none is kept.
   */
  cookies?: CookieJar;
}

/**
 * What makes a network again on another thread, for a page's synchronous
 * requests (`<Html scripts={{ syncNetwork }}>`). It is data, since a function
 * cannot cross: what `HtmlNetwork.syncNetwork` answers.
 */
export interface HtmlSyncNetwork {
  /** What it is made with there. */
  options: Partial<HtmlNetworkOptions>;
  /** The jar that goes over with each request and hears what became of it. */
  cookies: CookieJar | null;
  /** Whether the jar has the Public Suffix List. */
  publicSuffix: boolean;
  /** What else the jar there is made with (`CookieJar.policy`). */
  jar?: Partial<CookieJarOptions>;
  /** A module to import on that thread first. */
  setup?: string;
}

/** Whose cookies a request carries (Fetch, a request's credentials mode),
 *  and what decides whether they are held back from another site. */
interface CookieRequest {
  credentials: 'omit' | 'same-origin' | 'include';
  /** The origin `same-origin` is reckoned from: the document's. */
  origin: string;
  /** The top-level document, whose site is the site for cookies; for a
   *  top-level navigation, its destination. */
  site: string | null;
  /** Whether the request navigates a top-level document. */
  topLevel: boolean;
  /** The document that started a navigation, or null for the browser —
   *  an address typed, a bookmark — which is same-site with anything. */
  initiator: string | null;
  /** The origin its document has storage access at, where it has it: a
   *  request there carries the cookies another site's request would not
   *  (Storage Access API 3.1). The document's own origin, or for a
   *  navigation the one it goes to. */
  storageAccess?: string;
  /** Whether it is held to be of another site whatever its site is: a shared
   *  worker's that has `SameSite=None` cookies alone. */
  crossSite?: boolean;
  /** `CookieContext.crossAncestor`. */
  crossAncestor?: boolean;
}

/** The header fields that make a request conditional: a page that sends
 *  one asks the server itself, and the cache keeps out of it (Fetch 4.6). */
/**
 * The case a page gave each of its request's header names in, which the
 * request's record — keyed by the lower-case name, as everything here reads
 * it — carries to the wire under this key, where a spread copies it and no
 * walk of the names sees it. A name the page did not give goes as HTTP
 * writes it, `User-Agent` and `Referer`. HTTP/1.1 keeps the case it is sent
 * in, and a server that reads raw headers sees it, as WPT's do.
 */
const HEADER_CASE = Symbol('headerCase');
/** A header's name as it is sent: the case its page gave it, else each word
 *  capitalized. */
const sentName = (name: string, given: Map<string, string> | undefined) =>
  given?.get(name) ??
  name.replace(
    /(^|-)([a-z])/g,
    (_, dash: string, c: string) => dash + c.toUpperCase(),
  );
/** A request's record with no symbol on it, as a transport takes one. */
const plainHeaders = (
  headers: Record<string, string>,
): Record<string, string> => Object.fromEntries(Object.entries(headers));
/** A request's record as the runtime's `fetch` is handed it, its names in
 *  the case they go in. */
const casedHeaders = (headers: Record<string, string>): [string, string][] => {
  const given = (headers as { [HEADER_CASE]?: Map<string, string> })[
    HEADER_CASE
  ];
  return Object.entries(headers).map(([name, value]) => [
    sentName(name.toLowerCase(), given),
    value,
  ]);
};

/** The methods a request may be sent again with (RFC 9110, 9.2.1). */
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

const CONDITIONAL = [
  'if-modified-since',
  'if-none-match',
  'if-unmodified-since',
  'if-match',
  'if-range',
];

/** The statuses whose responses have no body (Fetch, "null body status"). */
const NULL_BODY = new Set([101, 103, 204, 205, 304]);
/** How many responses a URL with no query keeps listed by the queries they
 *  were asked with (`_searchVariants`). */
const SEARCH_VARIANTS = 16;

/** The reason phrases of a response kept without one (RFC 9110, 15). */
const REASONS: Record<number, string> = {
  200: 'OK',
  203: 'Non-Authoritative Information',
  204: 'No Content',
  301: 'Moved Permanently',
  308: 'Permanent Redirect',
  404: 'Not Found',
  410: 'Gone',
};

/** The methods that change nothing a cache keeps (RFC 9110, 9.2.1). */
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS', 'TRACE']);

/** A body that does not say it is longer than this, and may be kept, is read
 *  as it comes whether or not the page reads it (`readAhead`), this far ahead
 *  of its reader: it fits what a browser holds of a response. */
const READ_AHEAD = 512 * 1024;
/** How long a request waits for one of the same URL whose body is on its
 *  way to be kept, as long as Chrome waits on its cache. */
const ARRIVING_MS = 20_000;

/** The chunks of `body`, read as they come and handed over as they are asked
 *  for, and a promise that `body` is over, whole or not, or that it ran
 *  further ahead of its reader than `READ_AHEAD`: from there it comes only
 *  as it is read, and nobody waits for it. */
function readAhead(body: AsyncIterable<Uint8Array>): {
  chunks: AsyncIterable<Uint8Array>;
  over: Promise<void>;
} {
  const source = body[Symbol.asyncIterator]();
  const read: Uint8Array[] = [];
  let ended = false;
  let failed: { error: unknown } | null = null;
  const waiting: { go: (() => void) | null } = { go: null };
  let ahead = 0;
  const room: { go: (() => void) | null } = { go: null };
  let settle!: () => void;
  const over = new Promise<void>((done) => (settle = done));
  void (async () => {
    try {
      for (;;) {
        const { done, value } = await source.next();
        if (done) break;
        read.push(value);
        ahead += value.length;
        waiting.go?.();
        if (ahead > READ_AHEAD) {
          settle();
          await new Promise<void>((go) => (room.go = go));
          room.go = null;
        }
      }
    } catch (error) {
      failed = { error };
    }
    ended = true;
    settle();
    waiting.go?.();
  })();
  const chunks = async function* (): AsyncGenerator<Uint8Array> {
    try {
      for (;;) {
        for (let next = read.shift(); next; next = read.shift()) {
          ahead -= next.length;
          if (ahead <= READ_AHEAD) room.go?.();
          yield next;
        }
        if (failed) throw (failed as { error: unknown }).error;
        if (ended) return;
        await new Promise<void>((go) => (waiting.go = go));
        waiting.go = null;
      }
    } finally {
      // a reader that lets go of it lets the rest go too
      if (!ended) void source.return?.()?.catch?.(() => {});
      room.go?.();
    }
  };
  return { chunks: chunks(), over };
}

/** A body handed on as it arrives, kept whole as it goes and handed to
 *  `done` once all of it has, unless it ran past `limit` or stopped. */
async function* keptAsItGoes(
  body: AsyncIterable<Uint8Array>,
  limit: number,
  done: (bytes: Uint8Array) => void,
): AsyncIterable<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.length;
    if (size <= limit) chunks.push(chunk);
    yield chunk;
  }
  if (size <= limit) done(concat(chunks));
}

/** What each kind of resource is to Fetch (Fetch, "request destination"). */
const RESOURCE_DESTINATIONS: Record<ResourceKind, string> = {
  image: 'image',
  stylesheet: 'style',
  font: 'font',
  script: 'script',
};

/** A resource's request mode: a font's is `cors` whoever serves it (CSS
 *  Fonts 4, 4.8.2), and anything else's where its element asks for CORS,
 *  `no-cors` where not. */
function resourceMode(kind: ResourceKind, cors?: ResourceCors): FetchMode {
  return cors || kind === 'font' ? 'cors' : 'no-cors';
}

/** A redirect's statuses (Fetch, "redirect status"). */
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
/** How many a request follows (Fetch 4.4, "HTTP-redirect fetch"). */
const MAX_REDIRECTS = 20;

/**
 * The User-Agent an `HtmlNetwork` sends, and `<Html scripts>`' pages read
 * as `navigator.userAgent`, unless told another. It says what this is.
 * Sites that sniff for a browser they know send what they send to an
 * unknown one, which is usually the simpler page — and it is why Google
 * Fonts answers with TrueType, one file a weight, which the text engines of
 * every backend read.
 */
export const HTML_USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) react-x11-components ' +
  '(+https://github.com/sidorares/react-x11-components)';

export const ACCEPT = {
  document: DOCUMENT_ACCEPT,
  // no AVIF: under Node nothing here decodes it, and a server that
  // negotiates sends WebP, PNG or JPEG to a client that does not ask
  image:
    'image/webp,image/png,image/jpeg,image/gif,image/svg+xml,image/*;q=0.5,*/*;q=0.1',
  stylesheet: 'text/css,*/*;q=0.1',
  font: 'font/woff2,font/woff,font/ttf,font/otf,*/*;q=0.5',
  script: '*/*',
  ...MODULE_ACCEPT,
} as const;

/** What a page asks for. A script is asked for only where the page's
 *  scripts run, and is blocked on a secure page over an insecure
 *  connection, as a stylesheet is. */
export type ResourceKind = 'image' | 'stylesheet' | 'font' | 'script';

/** What a request is for, as an observer of a network is told: a
 *  document, what a document asked for, or a page's own fetch. */
export type HtmlRequestKind = 'document' | ResourceKind | 'fetch';

/**
 * What an observer of a network is told (`HtmlNetwork.observe`): each
 * request it makes — a document, a resource a document asked for, a page's
 * own fetch — as it goes, by an `id` the request keeps from its first event
 * to its last, with the time of each in milliseconds since the epoch.
 *
 * - `request`: asked for, with the header fields known then — those the
 *   network adds on the wire, a cookie, are not among them — and a body.
 *   `page` is the document it is for, null for a navigation.
 * - `sent`: on its way, once the network's pacing let it go: a request
 *   that waits for a connection to a busy host is `request` long before.
 *   Absent for one the cache answers.
 * - `response`: its status and header fields, where it was answered from
 *   — `memory` or `disk` where a cache answered with nothing sent — and
 *   whether a redirect led there.
 * - `data`, a chunk of the body as it arrives; then `end`, or `failed`
 *   where it did not come, or the one who asked stopped reading.
 */
export type HtmlNetworkActivity =
  | {
      type: 'request';
      id: number;
      kind: HtmlRequestKind;
      url: string;
      method: string;
      headers: Record<string, string>;
      body: string | Uint8Array | null;
      page: string | null;
      time: number;
    }
  | { type: 'sent'; id: number; time: number }
  | {
      type: 'response';
      id: number;
      url: string;
      status: number;
      statusText: string;
      headers: [string, string][];
      redirected: boolean;
      cache?: 'memory' | 'disk';
      time: number;
    }
  | { type: 'data'; id: number; chunk: Uint8Array; time: number }
  | { type: 'end'; id: number; time: number }
  | { type: 'failed'; id: number; error: string; time: number };

/** A response's body, and what the server said about it. */
export interface Fetched {
  /** Where it came from in the end, after redirects. */
  url: string;
  status: number;
  /** The media type, lowercased, without its parameters. */
  type: string;
  /** The `charset` parameter, when the server named one. */
  charset: string | null;
  bytes: Uint8Array;
  /** Its response's headers, where it came over HTTP. */
  headers?: [string, string][];
  /** The addresses it was asked for at before the last, where redirects
   *  took it on: whose origins say whether the last was asked for in the
   *  page's name. */
  through?: string[];
}

/**
 * What came of asking for a resource: its body, or why there is none. A
 * page needs only the body (`resource`); something that keeps what it is
 * given — the Zen Garden bench's cache on disk — has to tell a server that
 * has nothing there from a request that never got an answer, a 200 whose
 * body timed out among them.
 */
export type Loaded =
  /** A 2xx, and its body. */
  | { fetched: Fetched }
  /** Nothing asked for, and nothing to ask again: a URL the page may not
   *  have — a secure page's insecure stylesheet or font, a `file:` URL
   *  from the web, a scheme this does not fetch — or one with nothing in
   *  it to read, a `data:` URL that is not one or a local path that is not
   *  a file. */
  | { refused: true }
  /** The server answered, with a status that is not a 2xx. */
  | { status: number }
  /** No answer: the connection failed, the server took too long, the body
   *  was cut short, or the page went away before the request was made. */
  | { failed: unknown };

/** A response on the way to a document, that redirected it: where it came
 *  from, and what it said. */
export interface HtmlDocumentHop {
  url: string;
  headers: [string, string][];
}

/** A document on its way: the head of the response, and the body as it
 *  arrives. */
/**
 * The Early Hints a navigation keeps, of the hops it made (HTML 7.4.6, "process
 * early hint headers"): the first 103 response's headers, which a redirect to
 * another origin drops, and past which no later 103 is read. Null where none
 * is kept.
 */
export function earlyHintsOf(
  hops: readonly ResourceHop[],
): [string, string][] | null {
  let kept: [string, string][] | null = null;
  let origin: string | null = null;
  for (const hop of hops) {
    if (hop.preflight) continue;
    const at = originOf(hop.url);
    if (origin !== null && at !== origin) kept = null;
    origin = at;
    if (!kept && hop.earlyHints) kept = hop.earlyHints;
  }
  return kept;
}

/** The first 103 response of a request heard as it arrives: its headers, and
 *  the URL of the hop it answered. */
type EarlyHintsHeard = (headers: [string, string][], url: string) => void;

/** What a header's preload is fetched as, by its `as`: what the document that
 *  asks for it asks this network for (`preloadKind`). `fetch` and `track` are
 *  its page's requests, which `request` answers. */
const HINTED_KINDS: Readonly<Record<string, ResourceKind>> = {
  script: 'script',
  style: 'stylesheet',
  font: 'font',
  image: 'image',
};
/** How long what a 103 had fetched waits for its document, in ms. */
const HINT_KEPT_MS = 60_000;

export interface DocumentResponse {
  url: string;
  /** Whether a redirect brought it — after a POST, the GET that the
   *  redirect made of it. */
  redirected: boolean;
  status: number;
  type: string;
  charset: string | null;
  body: AsyncIterable<Uint8Array>;
  /** Its `Content-Disposition`, which may say it is to be saved, not shown. */
  disposition?: string | null;
  /** Its `Content-Length`, where it said. */
  size?: number | null;
  /** Its response's headers, for what a document says of itself
   *  (`HtmlScripts.headers`). */
  headers?: [string, string][];
  /** The responses that redirected it here, first first
   *  (`HtmlScripts.redirects`). */
  redirects?: HtmlDocumentHop[];
  /** Its body with no limit on it, for a host that saves it: read this or
   *  `body`, and never both. */
  whole?: AsyncIterable<Uint8Array>;
  /** Stop the clock on a stalled response, for a host that will not read it
   *  yet: one asking its user where to save it. The clock starts again as
   *  the body is first read. */
  hold?: () => void;
  /** It is a prefetch's response (`HtmlNetwork.prefetch`), which a page's
   *  navigation timing says (`deliveryType`). */
  prefetched?: boolean;
  /** The headers of the Early Hints its navigation keeps (`earlyHintsOf`,
   *  `HtmlScripts.earlyHints`), where a 103 came before it. */
  earlyHints?: [string, string][];
  /** What its fetch was timed at, on the clock a page reads, for the
   *  document's navigation entry (`HtmlScripts.navigationTiming`): each hop
   *  as it was sent and answered, and the end of its body as that is read.
   *  Absent where it went to no network. */
  timing?: ResourceClock;
}

/** What a page's speculation rules ask to be prefetched
 *  (`HtmlScripts.prefetch`, `HtmlNetwork.prefetch`). */
export interface HtmlPrefetchRequest {
  /** Absolute. */
  url: string;
  /** The `Referer` it is sent with, worked out under the rule's policy, or
   *  null for none. */
  referrer: string | null;
  /** The address of the document that asked, which its `Sec-Fetch-Site`
   *  is reckoned from. */
  initiator: string;
  /** The rule's `expects_no_vary_search`, a `No-Vary-Search` value. */
  noVarySearchHint?: string | null;
  /** Its `Sec-Speculation-Tags`, where a rule set or a rule has a tag. */
  tags?: string | null;
  /** Where a redirect is followed to, or null where the document that asked
   *  may not connect there (`Connection-Allowlist`). */
  nextHop?: (url: string) => string | null;
}

/** How long a prefetch is kept for a navigation to use: Chrome's five
 *  minutes. */
const PREFETCH_KEPT_MS = 5 * 60 * 1000;

/** A prefetch's clock as the navigation it answers reads it: what was over
 *  before the navigation began was over as it did. */
function clockFrom(clock: ResourceClock, began: number): ResourceClock {
  const at = (time: number) => Math.max(time, began);
  return {
    ...clock,
    start: began,
    hops: clock.hops.map((hop) => ({
      ...hop,
      sent: at(hop.sent),
      ...(hop.answered !== undefined && { answered: at(hop.answered) }),
      ...(hop.interimAt !== undefined && { interimAt: at(hop.interimAt) }),
    })),
    ...(clock.end !== undefined && { end: at(clock.end) }),
  };
}

interface Prefetch {
  url: string;
  /** The origin of the document that asked for it. */
  origin: string;
  hint: SearchVariance;
  variance: SearchVariance | null;
  done: boolean;
  until: number;
  response: Promise<{ response: DocumentResponse; bytes: Uint8Array } | null>;
  /** It went through the service worker that controls its URL, so a
   *  navigation there, which that worker would have heard, may take it. */
  throughWorker: boolean;
}

/** What a form sends with a POST: its body as `<Html>` encoded it, the type
 *  that says how, and the page the form was on — which a server that
 *  checks where a POST came from reads as its `Origin` and `Referer`. */
export interface PostData {
  /** Bytes where a file is in it. */
  body: string | Uint8Array;
  contentType: string;
  from: string;
}

/** Why a navigation failed, in words a page can show. */
export class NetworkError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

const MAX_DOCUMENT = 32 * 1024 * 1024;
/** vscode.dev's workbench is one script past 16 MiB, and an application
 *  compiled to WebAssembly can be ten times that. */
const MAX_RESOURCE = 256 * 1024 * 1024;
const TIMEOUT = 30_000;

/** What the network keeps of a resource in its memory. */
interface Kept {
  /** What came of asking for it, or comes. */
  loaded: Promise<Loaded>;
  /**
   * Once it is here, the response as the HTTP cache keeps it, which says
   * whether it may answer again; null for one that may not. Undefined while
   * it is on its way, and every request for it shares the one.
   */
  response?: HtmlCachedResponse | null;
  /** A body no server sent — a `data:` URL, a local file, a document
   *  seeded — which answers for as long as the memory keeps it. */
  forever?: boolean;
}

/** What asking for a resource came to: its body, and where the HTTP cache
 *  keeps the response, that, and whether it came from the cache
 *  (`cached`) or a server's 304 (`revalidated`) — what the log says. */
interface Obtained {
  fetched: Fetched | null;
  response?: HtmlCachedResponse | null;
  via?: 'cached' | 'revalidated';
}

/** A server's answer to a request for a resource: its body, and what the
 *  HTTP cache reads of it. */
interface Answer {
  fetched: Fetched;
  redirected: boolean;
  headers: [string, string][];
  /** When it was asked for and when its head came (RFC 9111, 4.2.3). */
  requestTime: number;
  responseTime: number;
}

/** What a request past every cache says, to a cache on the way too
 *  (Fetch, cache mode `reload`). */
const RELOAD = { 'cache-control': 'no-cache', pragma: 'no-cache' };

/** A kept response as a page has it. */
function fetchedOf(url: string, response: HtmlCachedResponse): Fetched {
  const { type, charset } = contentType(
    headerOf(response.headers, 'content-type'),
  );
  return {
    url,
    status: response.status,
    type,
    charset,
    bytes: response.bytes,
    headers: response.headers,
  };
}

interface Queued {
  host: string;
  start: () => void;
}

/**
 * A network for `<Html>`: a cache, a pace, and a browser's rules about what
 * a page may have (see the top). `resources(page)` is an `onResource` for
 * the document at `page`, `fetcher(page)` its scripts' `fetch`, and
 * `useHtmlNetwork` both, for a component. One is enough for an application:
 * every document it shows shares the cache.
 */
export class HtmlNetwork {
  private _cache = new Map<string, Kept>();
  /** What a 103 had fetched ahead of its document (`_preloadHints`), by where
   *  the memory keeps it: the first request of the same key takes it, whatever
   *  the cache may keep, and its timing is that one's. */
  private readonly _hinted = new Map<
    string,
    { loaded: Promise<Loaded>; clock: ResourceClock; until: number }
  >();
  private readonly _store: HtmlHttpCacheStore | null;
  private readonly _storage: HtmlStorage | null;
  /** When `clear()` was last called: a response asked for before it is
   *  not used again, nor asked about. */
  private _clearedAt = -Infinity;
  /** When a secure response's `Clear-Site-Data` cleared the cache of its
   *  origin, in the site its request was made under (`_cacheKey`'s site):
   *  by that site and the origin. */
  private _cacheCleared = new Map<string, number>();

  /**
   * A response that clears its origin's cache (Clear Site Data 4.2.1,
   * `"cache"` or `"*"`, from a secure origin): nothing kept of the origin
   * under the site its request was made under, before now, is used again.
   * Partitioned as the cache is, so another site's frame clears its own
   * partition and not the origin's first-party one.
   */
  private _clearsCache(got: ResponseLike, url: string, page: string): void {
    const field = got.headers.get('clear-site-data');
    const siteOf = (at: string) => this._cookies?.site(at) ?? originOf(at);
    // and what its documents prefetched, which `"prefetchCache"` names alone
    // (Speculation Rules, "clear prefetch cache")
    if (
      field &&
      this._prefetches.size &&
      /"(?:cache|prefetchCache|\*)"/.test(field) &&
      trustworthy(url) &&
      // another site's frame has a partition of its own, with none of them
      siteOf(page) === siteOf(url)
    ) {
      for (const [key, record] of this._prefetches) {
        if (record.origin === originOf(url)) this._prefetches.delete(key);
      }
    }
    if (!field || !/"(?:cache|\*)"/.test(field) || !trustworthy(url)) return;
    const site = siteOf(page);
    // a millisecond on, so that what was asked for in the millisecond it
    // came, the clearing response itself among it, is before it
    this._cacheCleared.set(`${site} ${originOf(url)}`, Date.now() + 1);
  }

  /** A secure response that clears its origin's storage (Clear Site Data
   *  4.2.3, `"storage"` or `"*"`), in the partition its request was made in,
   *  as a page's frame of its origin keeps it: another site's page clears
   *  what it sees of the origin, and nothing its own pages keep. The service
   *  workers go for the origin's own site alone. */
  private _clearsStorage(got: ResponseLike, url: string, page: string): void {
    const field = got.headers.get('clear-site-data');
    if (!field || !/"(?:storage|\*)"/.test(field) || !trustworthy(url)) return;
    const site = (at: string): string =>
      this._cookies?.site(at) ?? originOf(at);
    const origin = originOf(url);
    const own = site(page) === site(url);
    if (own) this._serviceWorkers?.clear(origin);
    if (!this._storage) return;
    clearStorage(
      this._storage,
      // as `DomHost.storageKey` has it
      own ? origin : `${origin}^${originSite(originOf(page))}^x`,
    );
  }

  /** What servers may be told of the browser (`clientHints`). */
  get clientHints(): HtmlClientHints | null {
    return this._hints;
  }

  /** The client hints a top-level navigation is sent with, and what its
   *  responses say of them. */
  private _navigationHints(
    viewport: HtmlClientHintValues['viewport'],
  ): Pick<FetchMetadata, 'hints' | 'learn'> {
    const hints = this._hints!;
    const say = (at: string) => hints.navigation(at, this._userAgent, viewport);
    return {
      hints: say,
      learn: (at, field, sent) =>
        hints.learn(at, field, true, sent, () => say(at)),
    };
  }

  /** When what is kept under `key` was last cleared: by a hard reload, or
   *  by its origin's `Clear-Site-Data` in its site. */
  private _clearedBefore(key: string): number {
    if (!this._cacheCleared.size) return this._clearedAt;
    const [site, url] = key.split(' ');
    if (!url) return this._clearedAt;
    const cleared = this._cacheCleared.get(`${site} ${originOf(url)}`);
    return cleared === undefined
      ? this._clearedAt
      : Math.max(cleared, this._clearedAt);
  }
  /** The bodies on their way to be kept, by the key each will be under: a
   *  request for the same waits for it, as a browser's waits on its cache. */
  private readonly _arriving = new Map<string, Promise<void>>();

  /** Until what is on its way to `key` has been kept, or `signal` says the
   *  request that waits is over. */
  private async _arrived(key: string, signal: AbortSignalLike): Promise<void> {
    const arriving = this._arriving.get(key);
    if (!arriving || signal.aborted) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ARRIVING_MS);
      const go = (): void => {
        clearTimeout(timer);
        resolve();
      };
      signal.addEventListener('abort', go, { once: true });
      void arriving.then(go);
    });
  }

  /** The keys a `stale-while-revalidate` revalidation is under way for. */
  private readonly _revalidating = new Set<string>();
  /** The page's requests kept with a `No-Vary-Search`, by the key their URL
   *  has with no query, each under its own key with the URL it was asked
   *  for: where one answers a request whose query differs only in what it
   *  says does not vary it (`_pageVariant`). This network's memory, beside a
   *  store that is a profile's. */
  private readonly _searchVariants = new Map<string, Map<string, string>>();
  private _sizes = new Map<string, number>();
  private _bytes = 0;
  private _limit: number;
  private readonly _resourceLimit: number;
  private _running = 0;
  private _perHost = new Map<string, number>();
  private _queue: Queued[] = [];
  private _language: string;
  private _userAgent: string;
  private _gpc: boolean;
  private readonly _transport: HtmlTransport | null;
  /** The compression dictionaries responses registered (RFC 9842). */
  private readonly _dictionaries = new DictionaryStore();
  private readonly _http2: boolean;
  private readonly _threadSetup: string | null;
  private readonly _files: boolean;
  private _connectTimeout: number | null;
  private readonly _timeout: number;
  private readonly _log: (...parts: unknown[]) => void;
  private readonly _webTransport: { ca?: string[] } | false;
  private _sessions: HtmlWebTransport | null = null;
  private readonly _webRTC: boolean;
  private _peers: HtmlWebRTC | null = null;
  private readonly _webSocket: boolean;
  /** Whose opening handshake each host and port waits for. */
  private readonly _socketTurns = new Map<string, Promise<void>>();
  private readonly _cookies: CookieJar | null;
  /** What servers are told of the requests made of them, where a host has
   *  them told (`networkErrorLogging`). */
  private readonly _nel: NetworkErrorLog | null;
  private readonly _hints: HtmlClientHints | null;
  private readonly _serviceWorkers: HtmlServiceWorkers | null;
  /** Who is told of each request (`observe`), and the last id handed out. */
  private readonly _observers = new Set<
    (activity: HtmlNetworkActivity) => void
  >();
  private _activities = 0;

  constructor(options: HtmlNetworkOptions = {}) {
    this._limit = options.cacheBytes ?? 256 * 1024 * 1024;
    this._resourceLimit = options.resourceBytes ?? MAX_RESOURCE;
    this._store = options.httpCache ?? null;
    this._storage = options.storage ?? null;
    this._language = acceptLanguage();
    this._userAgent = options.userAgent ?? HTML_USER_AGENT;
    this._gpc = options.globalPrivacyControl === true;
    this._transport = options.fetch ?? null;
    this._http2 = options.http2 ?? true;
    this._files = options.files ?? true;
    this._connectTimeout =
      options.connectTimeout === undefined ? 2500 : options.connectTimeout;
    this._timeout = options.timeout ?? TIMEOUT;
    this._log = options.log ?? (() => {});
    this._threadSetup = options.threadSetup ?? null;
    this._webTransport = options.webTransport ?? {};
    this._webRTC = options.webRTC !== false;
    this._webSocket = options.webSocket !== false;
    this._cookies = options.cookies ?? null;
    this._hints = options.clientHints ?? null;
    // what a site was granted goes as its cookies do
    if (this._hints) this._cookies?.onClear(this._hints);
    this._nel = options.networkErrorLogging
      ? new NetworkErrorLog(
          (url, init) =>
            this._sendNow(url, {
              ...init,
              headers: { ...init.headers, 'user-agent': this._userAgent },
              signal: new AbortController().signal,
              redirect: 'manual',
            }),
          () => this._userAgent,
        )
      : null;
    this._serviceWorkers = options.serviceWorkers ?? null;
    if (this._serviceWorkers) {
      const network = this;
      this._serviceWorkers.network = {
        fetch: (scope, request, signal) =>
          network.fetcher(scope)(request, signal),
        get userAgent() {
          return network.userAgent;
        },
        get globalPrivacyControl() {
          return network.globalPrivacyControl;
        },
        // a service worker's `cookieStore` is this jar, as its page's is
        get cookies() {
          return network.cookies;
        },
      };
    }
  }

  /** What keeps the service workers of the documents this network loads, for
   *  `<Html scripts={{ serviceWorkers }}>`, or null for none. */
  get serviceWorkers(): HtmlServiceWorkers | null {
    return this._serviceWorkers;
  }

  /** The cookie jar this network sends and stores cookies through, and a
   *  page's `document.cookie` reads (`<Html scripts={{ cookies }}>`), or
   *  null for none. */
  get cookies(): CookieJar | null {
    return this._cookies;
  }

  /**
   * A page's peer connections (`<Html scripts={{ webRTC }}>`), through
   * `werift` where it is installed — loaded the first time a page makes a
   * connection — and with every operation refused where it is not. What a
   * connection may offer is answered at once, from the codecs it will be
   * configured with, before werift is loaded.
   */
  get webRTC(): HtmlWebRTC {
    if (this._peers) return this._peers;
    if (!this._webRTC) return (this._peers = NO_WEBRTC);
    let made: Promise<HtmlWebRTC> | null = null;
    const log = this._log;
    // the adapter is a chunk of its own, reached once a page asks
    const adapter = (): Promise<HtmlWebRTC> =>
      (made ??= import('./werift.js').then((m) => m.weriftWebRTC()));
    this._peers = {
      connect(request, events) {
        log('webrtc', request.origin);
        return deferredConnection(adapter(), request, events);
      },
      generateCertificate: (keygen, expires) =>
        adapter().then((s) => s.generateCertificate(keygen, expires)),
      capabilities: (kind, side) => offeredCapabilities(kind, side),
    };
    return this._peers;
  }

  /**
   * A page's WebTransport sessions (`<Html scripts={{ webTransport }}>`):
   * each over QUIC and HTTP/3 to the server the page names, through
   * `quico` where it is installed — loaded the first time a page opens a
   * session — and failed, as with no network, where it is not.
   */
  get webTransport(): HtmlWebTransport {
    if (this._sessions) return this._sessions;
    const options = this._webTransport;
    if (options === false) return (this._sessions = NO_WEBTRANSPORT);
    let made: Promise<HtmlWebTransport> | null = null;
    const log = this._log;
    // the adapter is a chunk of its own, reached once a page asks
    const adapter = (): Promise<HtmlWebTransport> =>
      (made ??= import('./quico.js').then((m) =>
        m.quicoWebTransport({ ca: options.ca }),
      ));
    this._sessions = {
      connect(request, events) {
        log('webtransport', request.url);
        return deferredSession(adapter(), request, events);
      },
    };
    return this._sessions;
  }

  /**
   * A page's WebSockets (`<Html scripts={{ webSocket }}>`), for the document
   * at `page`, over the runtime's own `WebSocket` — Node's from 22, Bun's.
   * Each opening handshake carries the `Origin` of the document or worker
   * that opened it, this network's `User-Agent` and language, and the jar's
   * cookies for the URL, its credentials included and its site for cookies
   * `page`'s (Fetch, "establish a WebSocket connection"). Where the runtime
   * says what the handshake was answered with — Node's, from 24, through
   * undici's `undici:websocket:open` channel — its `Set-Cookie` is stored;
   * Bun says nothing of it. A runtime with no `WebSocket`, Node 20, fails
   * every socket, as with no network. One opening handshake to a host and
   * port goes at a time (RFC 6455, 4.1), each waiting for the one before to
   * be answered or to fail, or for `HANDSHAKE_TURN_MS`. A `wss:` socket
   * goes over undici's `WebSocket` where `http2` lets it and the package is
   * installed (`loadHttp2WebSocket`): an extended CONNECT over HTTP/2 where
   * the server takes one (RFC 8441), and HTTP/1.1 where it does not, so a
   * server that speaks HTTP/2 alone is reached.
   */
  /**
   * Where the platform's player reads a page's remote video or audio from:
   * a loopback URL that answers in byte ranges whatever the origin does
   * (`media-relay.ts`), each request the page's — its cookies, its referrer
   * and `Sec-Fetch-Dest: video` — or `url` itself where it is no `http:` or
   * `https:` one. AVFoundation plays nothing from a server that answers a
   * range with the whole file, which chrome.dev's does.
   */
  playerUrl(
    url: string,
    page: string,
    kind: 'video' | 'audio' = 'video',
  ): Promise<string> {
    const scheme = schemeOf(url);
    if (scheme !== 'http' && scheme !== 'https') return Promise.resolve(url);
    this._mediaRelay ??= new MediaRelay(
      async (target, range, from, as, signal) => {
        const response = await this.request(
          {
            url: target,
            method: 'GET',
            headers: [
              ...(range ? ([['Range', range]] as [string, string][]) : []),
              ['Accept-Encoding', 'identity'],
            ],
            body: null,
            stream: true,
            credentials: 'include',
            mode: 'no-cors',
            destination: as,
            cache: 'no-store',
          },
          from,
          signal,
        );
        return {
          status: response.status,
          headers: response.headers,
          chunks: response.chunks ?? single(response.bytes),
        };
      },
    );
    return this._mediaRelay.url(url, page, kind);
  }

  private _mediaRelay: MediaRelay | null = null;

  webSockets(page: string): HtmlWebSocket {
    if (!this._webSocket) return NO_WEBSOCKET;
    const site = page.split('#')[0];
    return {
      connect: (request, events) => {
        this._log('websocket', request.url);
        return runtimeSocket(request, events, {
          userAgent: this._userAgent,
          gpc: this._gpc,
          language: this._language,
          cookies: this._cookies,
          // no document of no origin is same-site with anything
          site: request.origin === 'null' ? null : site,
          turns: this._socketTurns,
          http2: this._http2,
        });
      },
    };
  }

  /**
   * What a page's synchronous requests are made through (`<Html scripts={{
   * syncNetwork }}>`), which is a network like this one on a thread of its
   * own, since a page that waits has stopped this one. It sends this one's
   * cookies, and they are this one's again once it has its answer. Null where
   * nothing here can be had on a thread: with a `fetch` transport of the
   * host's. It keeps no cache, and hears nothing of what this one has kept.
   */
  syncNetwork(): HtmlSyncNetwork | null {
    if (this._transport) return null;
    return {
      options: {
        userAgent: this._userAgent,
        globalPrivacyControl: this._gpc,
        resourceBytes: this._resourceLimit,
        files: this._files,
        connectTimeout: this._connectTimeout,
        timeout: this._timeout,
        http2: this._http2,
      },
      cookies: this._cookies,
      publicSuffix: this._cookies?.hasPublicSuffix ?? false,
      ...(this._cookies && { jar: this._cookies.policy }),
      ...(this._threadSetup && { setup: this._threadSetup }),
    };
  }

  /** The User-Agent this network's requests carry. It can be set, so a host
   *  that lets a reader switch agents (a browser's UA override) changes what
   *  the next request sends without rebuilding the network; a page sees the
   *  new one on its next navigation, the way such an override applies on the
   *  next load. */
  get userAgent(): string {
    return this._userAgent;
  }
  set userAgent(value: string) {
    this._userAgent = value || HTML_USER_AGENT;
  }

  /** Whether requests carry `Sec-GPC: 1`, from the next one on. */
  get globalPrivacyControl(): boolean {
    return this._gpc;
  }
  set globalPrivacyControl(value: boolean) {
    this._gpc = value === true;
  }

  /** What makes a request: the transport this was given, or the runtime's
   *  `fetch`, Node's told how long a connection may take first. */
  private async _send(
    url: string,
    timed: Parameters<HtmlTransport>[1] & {
      clock?: ResourceClock;
      onEarlyHints?: EarlyHintsHeard;
    },
  ): Promise<ResponseLike> {
    const { clock, onEarlyHints, ...asked } = timed;
    // a dictionary kept for the URL is said, and a response coded against
    // it decoded with it (`compression-dictionary.ts`)
    const dictionary = this._dictionaries.forRequest(url, asked.headers);
    const init = dictionary
      ? { ...asked, headers: withDictionary(asked.headers, dictionary) }
      : asked;
    const requestTime = Date.now();
    const answered = async (response: ResponseLike) => {
      // one signed for its integrity by a key that did not sign it is a
      // network error, whoever asked (`sri-signatures.ts`)
      if (
        response.headers.get('signature-input') &&
        !(await signedKeys({
          headers: [...response.headers.entries()],
          status: response.status,
          method: init.method ?? 'GET',
          url,
        }))
      ) {
        response.body
          ?.getReader()
          .cancel()
          .catch(() => {});
        throw new TypeError('The response is not signed by the key it names.');
      }
      return dictionaryResponse(
        this._dictionaries,
        url,
        init.headers,
        response,
        dictionary,
        requestTime,
      );
    };
    if (!clock) {
      return answered(trimmedHeaders(await this._sendNoted(url, init)));
    }
    const hop: ResourceHop = { url, sent: timingNow() };
    clock.hops.push(hop);
    // the first informational response of the hop, a 103's Early Hints
    const onInterim: InterimHeaders = (status, headers) => {
      if (hop.interimAt === undefined) hop.interimAt = timingNow();
      if (status === 103 && !hop.earlyHints) {
        hop.earlyHints = headers;
        onEarlyHints?.(headers, url);
      }
    };
    const response = trimmedHeaders(
      await this._sendNoted(url, { ...init, onInterim }),
    );
    hop.answered = timingNow();
    hop.status = response.status;
    hop.headers = [...response.headers.entries()];
    return answered(response);
  }

  /** A hop sent, and what came of it noted for the reports its server asks
   *  for (`networkErrorLogging`). */
  private async _sendNoted(
    url: string,
    init: Parameters<HtmlTransport>[1],
  ): Promise<ResponseLike> {
    if (!this._nel) return this._sendNow(url, init);
    const started = Date.now();
    const note = (outcome: Pick<NetworkOutcome, 'response' | 'error'>) =>
      this._nel!.note({
        url,
        method: init.method ?? 'GET',
        referrer: init.headers.referer ?? '',
        elapsed: Date.now() - started,
        ...outcome,
      });
    try {
      const response = await this._sendNow(url, init);
      note({
        response: {
          status: response.status,
          headers: [...response.headers.entries()],
        },
      });
      return response;
    } catch (error) {
      // one the page let go of is no failure of the network's
      if (!init.signal?.aborted) note({ response: null, error });
      throw error;
    }
  }

  private async _sendNow(
    url: string,
    init: Parameters<HtmlTransport>[1],
  ): Promise<ResponseLike> {
    // the case rides on the record under a symbol, which nothing past here
    // may see: Web IDL's record conversion, `new Request`'s, throws on one
    if (this._transport) {
      return this._transport(url, {
        ...init,
        headers: plainHeaders(init.headers),
      });
    }
    if (this._connectTimeout !== null) {
      const ms = this._connectTimeout;
      this._connectTimeout = null;
      try {
        const net = await nodeModule<{
          setDefaultAutoSelectFamilyAttemptTimeout?(ms: number): void;
        }>('net');
        net.setDefaultAutoSelectFamilyAttemptTimeout?.(ms);
      } catch {
        // a runtime with no `node:net` connects as it does
      }
    }
    // over https, HTTP/2 where the server takes it and undici is here to
    // offer it (`undici.ts`), else the runtime's, which speaks HTTP/1.1 —
    // or whatever was put on the global in its place, which is asked
    const http2 =
      this._http2 && /^https:/i.test(url) && fetchIsRuntimes()
        ? await loadHttp2Fetch()
        : null;
    const runtimeFetch =
      (http2 as
        ((url: string, init: object) => Promise<ResponseLike>) | null) ??
      (
        globalThis as unknown as {
          fetch?: (url: string, init: object) => Promise<ResponseLike>;
        }
      ).fetch;
    if (!runtimeFetch) {
      throw new NetworkError('This runtime has no fetch.', 'ERR_FAILED');
    }
    // the runtime's `fetch` writes its own `Sec-Fetch-Mode` over this one,
    // `cors` whatever the request is and to insecure URLs as well
    // (nodejs/undici#1305), so it is handed a dispatcher that puts this
    // one's back, or takes it out, as the request leaves (`keepingFetchMode`)
    //
    // and it adds `Pragma` and `Cache-Control: no-cache` to a request with a
    // validator, as Fetch has a browser do (4.6, "HTTP-network-or-cache
    // fetch"), where this network did all of that and sent the validator as
    // its own cache's: `force-cache`, which no `fetch` without a cache reads
    // past that step, leaves the request as it is
    const { streamedBody, onInterim, ...sent } = init;
    const cached = CONDITIONAL.some((name) => name in sent.headers)
      ? { ...sent, cache: 'force-cache' as const }
      : sent;
    // so the runtime's is handed a dispatcher that puts this one's back
    const own = !http2 && fetchIsRuntimes() ? runtimeDispatcher() : null;
    const rest = own
      ? {
          ...cached,
          dispatcher: keepingFetchMode(
            own,
            fetchModeOf(sent.headers),
            onInterim,
          ),
        }
      : http2 && onInterim
        ? { ...cached, onInterim }
        : cached;
    // HTTP/1.1 sends names as written, and HTTP/2 in lower case, which
    // node's own `http2` makes of them: the fetch that may speak HTTP/2 asks
    // for it, and a server that offers none, as WPT's is, is spoken to in
    // HTTP/1.1 all the same, where lower-cased names lost the page's case
    const written = (headers: Record<string, string>) => casedHeaders(headers);
    // what the runtime's `fetch` will not send, or could not read, a
    // browser does: such a request goes to `lenient-http.ts` instead, and a
    // safe one whose response failed to parse goes there again
    const lenient = fetchIsRuntimes() && /^https?:/i.test(url);
    const leniently = () =>
      lenientFetch(url, {
        method: sent.method,
        headers: casedHeaders(sent.headers),
        ...(sent.body !== undefined && { body: sent.body }),
        signal: sent.signal,
        redirect: sent.redirect,
        ...(onInterim && { onInterim }),
      });
    if (lenient && unsendable(Object.entries(sent.headers))) {
      return leniently();
    }
    if (!streamedBody || rest.body === undefined) {
      try {
        return await runtimeFetch(url, {
          ...rest,
          headers: written(rest.headers),
        });
      } catch (error) {
        if (lenient && SAFE.has(sent.method) && parseFailed(error)) {
          return leniently();
        }
        throw error;
      }
    }
    // a page's stream goes as a stream, a body with no source to the
    // runtime as to the page: Node's fetch sends bytes again on a new
    // connection when a 421 answers them, as Fetch lets it, and a stream
    // never. Its length is known, so it goes with it, as its bytes did,
    // rather than chunked.
    const bytes =
      typeof rest.body === 'string'
        ? new TextEncoder().encode(rest.body)
        : rest.body;
    return runtimeFetch(url, {
      ...rest,
      headers: written({
        ...rest.headers,
        'content-length': String(bytes.length),
      }),
      body: new ReadableStream({
        start(controller) {
          if (bytes.length) controller.enqueue(bytes);
          controller.close();
        },
      }),
      duplex: 'half',
    });
  }

  /**
   * A request sent with its cookies, where this network has a jar and the
   * request's credentials mode lets it carry them: each redirect followed
   * here, the `Set-Cookie` of every response on the way stored and the
   * cookies of every URL on the way sent (Fetch 4.4, 4.5), and what the
   * request says of itself (`metadata`) worked out again for each URL. With
   * none of that to do, the transport follows redirects, as it always did,
   * but where the caller asks for the responses on the way in `hops`, which
   * it cannot see.
   */
  /**
   * An `<object>`'s or an `<embed>`'s request, shared once between the two
   * that make it: the resource store asks for what it holds as an image,
   * and a host that runs its document's scripts loads it as a frame, where
   * a browser fetches it once. The first is buffered and kept, and the
   * second asker of the same URL takes a copy of it rather than the server
   * hearing the request twice, which a server that records it, as WPT's
   * `record-header.py` does, answers with an error. Kept a few seconds at
   * most (`OBJECT_SHARED_MS`), and only for a GET.
   */
  private _objectFetches = new Map<
    string,
    {
      held: Promise<(HeldObject & { stamps: ResourceHop[] }) | null>;
      timer: ReturnType<typeof setTimeout>;
    }
  >();

  private _exchange(
    url: string,
    init: Omit<Parameters<HtmlTransport>[1], 'redirect'> & {
      clock?: ResourceClock;
      onEarlyHints?: EarlyHintsHeard;
    },
    cookies: CookieRequest | null,
    manual = false,
    hops: HtmlDocumentHop[] | null = null,
    cors: { origin: string; credentials: string } | null = null,
    metadata: FetchMetadata | null = null,
    nextHop: FetchRequest['nextHop'] | null = null,
    authenticate = false,
  ): Promise<ResponseLike> {
    const once = () =>
      this._exchangeOnce(
        url,
        init,
        cookies,
        manual,
        hops,
        cors,
        metadata,
        nextHop,
        authenticate,
      );
    if (
      !metadata ||
      !OBJECT_DESTINATIONS.has(metadata.destination) ||
      manual ||
      init.body !== undefined ||
      (init.method ?? 'GET').toUpperCase() !== 'GET'
    ) {
      return once();
    }
    const kept = this._objectFetches.get(url);
    if (kept) {
      this._objectFetches.delete(url);
      clearTimeout(kept.timer);
      return kept.held.then((held) => {
        if (!held) return once();
        if (hops) hops.push(...held.hops);
        // and its timing, each hop as the first asker's was stamped, so that
        // its entry tells of the redirects it went through (Resource Timing
        // 2): stamped with the final hop alone, an `<object>` redirected
        // through another origin said its status where it is 0
        init.clock?.hops.push(...held.stamps.map((hop) => ({ ...hop })));
        // and a caller that times the redirects itself is told of each,
        // as `_exchangeOnce` tells it as it follows them
        for (const hop of held.stamps.slice(1)) nextHop?.(hop.url);
        return held.copy();
      });
    }
    const own: HtmlDocumentHop[] = hops ?? [];
    // stamped on a clock of its own where its asker keeps none, for the
    // asker who takes the copy
    const stamping = init.clock ?? { start: timingNow(), hops: [] };
    const from = stamping.hops.length;
    const made = this._exchangeOnce(
      url,
      init.clock ? init : { ...init, clock: stamping },
      cookies,
      manual,
      hops ? own : null,
      cors,
      metadata,
      nextHop,
      authenticate,
    );
    // a download is no resource to share, and is read as it is cancelled
    // or not: read whole, a sandbox's refusal came after the server had
    // sent all of it (WPT's iframe_sandbox_navigation_download_block_downloads)
    const held = made.then(
      async (response) =>
        /^\s*attachment/i.test(
          response.headers.get('content-disposition') ?? '',
        )
          ? null
          : {
              ...(await holdObject(response, own)),
              stamps: stamping.hops.slice(from),
            },
      () => null,
    );
    const timer = setTimeout(() => {
      if (this._objectFetches.get(url)?.held === held) {
        this._objectFetches.delete(url);
      }
    }, OBJECT_SHARED_MS);
    (timer as { unref?(): void }).unref?.();
    this._objectFetches.set(url, { held, timer });
    return held.then((h) => (h ? h.copy() : made));
  }

  private async _exchangeOnce(
    url: string,
    init: Omit<Parameters<HtmlTransport>[1], 'redirect'> & {
      clock?: ResourceClock;
      onEarlyHints?: EarlyHintsHeard;
    },
    cookies: CookieRequest | null,
    /** Whether a redirect is answered as it is, for whoever takes the next
     *  hop to take it (`FetchRequest.redirect`). */
    manual = false,
    hops: HtmlDocumentHop[] | null = null,
    /** A CORS request's, in whose name and with what credentials: each
     *  redirect is an answer to it too, and is held to CORS as one is (Fetch
     *  4.3, "HTTP fetch"), and a way that left the origin through another
     *  asks the next in nobody's name. */
    cors: { origin: string; credentials: string } | null = null,
    /** What it says of how it was made (`Sec-Fetch-*`), worked out again at
     *  each hop, since a redirect may leave the site or a secure URL. */
    metadata: FetchMetadata | null = null,
    /** Where a redirect is followed to, or null where it may not be, asked
     *  before the next hop is sent (`FetchRequest.nextHop`). */
    nextHop: FetchRequest['nextHop'] | null = null,
    /** Whether it is an HTTP-network-or-cache fetch of a document's
     *  subresource (Fetch 4.5): a credential in its URL goes as Basic where a
     *  401 asks for it, and an authentication entry for where a hop goes is
     *  sent from the start where it has none. A page's own request has both
     *  from its host, which asked with the credentials apart. */
    authenticate = false,
  ): Promise<ResponseLike> {
    const jar =
      cookies?.credentials === 'omit' ? null : (metadata?.jar ?? this._cookies);
    const carrying = jar && cookies ? { jar, cookies } : null;
    if (!carrying && !hops && !cors && !metadata && !nextHop && !authenticate) {
      return this._send(url, {
        ...init,
        redirect: manual ? 'manual' : 'follow',
      });
    }
    let at = url;
    // a URL's credentials are never in the URL a transport is handed, and go
    // as an `Authorization` only where a 401 asks for them (Fetch 2.2.5, the
    // use-URL-credentials flag; 4.5, step 14)
    const userinfo = authenticate ? urlCredentials(url) : null;
    if (userinfo) at = userinfo.url;
    const authored = Object.keys(init.headers ?? {}).some(
      (name) => name.toLowerCase() === 'authorization',
    );
    let method = init.method;
    let body = init.body;
    let headers = { ...init.headers };
    const tags = headers['sec-speculation-tags'];
    /** The URLs before this one, which a request that left the site on
     *  its way is held to as not same-site (6265bis 5.2). */
    const before: string[] = [];
    /** The client hints the last hop was sent with. */
    let hints: Record<string, string> = metadata?.hints?.(url) ?? {};
    /** The origins asked again for a `Critical-CH`: each once a way. */
    const again = new Set<string>();
    // its referrer, worked out at each hop from what the one before came
    // to, under a policy a redirect may change (Fetch 4.1, "main fetch",
    // step 8; 4.4, "HTTP-redirect fetch")
    let referrer = metadata?.referrer;
    let policy = metadata?.referrerPolicy ?? '';
    // the fragment the request carries on: a redirect's own, where its
    // `Location` has one, else the one it had (Fetch 4.4, "HTTP-redirect
    // fetch", step 13), which a navigation lands at, and an image's
    // `:target` is, and a response's URL never says
    let fragment = hashOf(url);
    for (let hop = 0; ; hop += 1) {
      const sending =
        carrying &&
        (carrying.cookies.credentials === 'include' ||
          // a `same-origin` request's while its way has not left its origin
          // (Fetch 4.1, "main fetch": its response tainting stays `opaque`)
          [...before, at].every((b) => originOf(b) === carrying.cookies.origin))
          ? {
              jar: carrying.jar,
              context: {
                http: true,
                sameSite: this._sameSite(at, carrying.cookies, before),
                topLevel: carrying.cookies.topLevel,
                method,
                top: carrying.cookies.site,
                crossAncestor: carrying.cookies.crossAncestor,
                storageAccess:
                  !!carrying.cookies.storageAccess &&
                  [...before, at].every(
                    (b) => originOf(b) === carrying.cookies.storageAccess,
                  ),
              },
            }
          : null;
      delete headers.cookie;
      // what a prefetch was asked for by is its own site's to read, not
      // another's a redirect took it to, and its own site's again where one
      // brings it home (Speculation Rules, `Sec-Speculation-Tags`)
      if (tags) {
        if (this._crossSite(at, cookies?.initiator ?? null, [])) {
          delete headers['sec-speculation-tags'];
        } else headers['sec-speculation-tags'] = tags;
      }
      const hinting = (): void => {
        for (const name of Object.keys(hints)) delete headers[name];
        hints = metadata!.hints!(at);
        Object.assign(headers, hints);
      };
      if (metadata?.hints) hinting();
      if (metadata) {
        for (const name of Object.keys(headers)) {
          if (isMetadataHeader(name)) delete headers[name];
        }
        Object.assign(
          headers,
          metadataHeaders(at, metadata, before, this._siteOf),
        );
        // and whether a cross-site request that carries its cookies may use
        // unpartitioned storage (Storage Access Headers, "set the
        // `Sec-Fetch-Storage-Access` header"): `active` where its document
        // has storage access and it goes to that document's origin, else
        // `none`. Not for a
        // top-level navigation, whose cookies are its own site's
        if (
          cookies?.credentials === 'include' &&
          !cookies.topLevel &&
          trustworthy(at) &&
          this._crossSite(at, cookies.site, before)
        ) {
          headers['sec-fetch-storage-access'] = sending?.context.storageAccess
            ? 'active'
            : 'none';
        }
      }
      if (referrer !== undefined) {
        delete headers.referer;
        referrer =
          referrer === null ? null : determineReferrer(referrer, at, policy);
        if (referrer) headers.referer = referrer;
      }
      if (sending) {
        const header = sending.jar.header(at, sending.context);
        if (header) headers.cookie = utf8Bytes(header);
      }
      // whether it carries credentials, as the cookies say (Fetch 4.5): a
      // `same-origin` request's while its way has not left its origin
      const including =
        authenticate &&
        !authored &&
        !!cookies &&
        (cookies.credentials === 'include' ||
          (cookies.credentials === 'same-origin' &&
            [...before, at].every((u) => originOf(u) === cookies.origin)));
      if (authenticate && !authored) {
        delete headers.authorization;
        // an entry where the URL it goes to has no credentials of its own,
        // which only the first hop's may
        const entry =
          including && !(userinfo && hop === 0) ? authEntryFor(at) : null;
        if (entry) headers.authorization = entry;
      }
      const send = (sent: Record<string, string>) =>
        this._send(at, {
          ...init,
          method,
          body,
          headers: sent,
          ...(body !== undefined && init.streamedBody
            ? { streamedBody: true }
            : { streamedBody: undefined }),
          redirect: 'manual',
        });
      const keep = (got: ResponseLike) => {
        this._clearsCache(got, at, cookies?.site ?? at);
        this._clearsStorage(got, at, cookies?.site ?? at);
        // a document's own site alone clears what the site was granted
        if (this._hints && !metadata?.learn) {
          const field = (name: string) => got.headers.get(name);
          const own =
            !!cookies && this._siteOf(cookies.site ?? '') === this._siteOf(at);
          this._hints.learn(at, field, own, null, () => ({}));
        }
        if (!sending) return;
        // a secure response that clears its site's cookies keeps none it
        // set either (Clear Site Data, 3.1 and 4.2.2)
        if (
          /"(?:cookies|\*)"/.test(got.headers.get('clear-site-data') ?? '') &&
          trustworthy(at)
        ) {
          sending.jar.clearSite(at);
        } else {
          sending.jar.store(at, setCookies(got.headers), sending.context);
        }
      };
      let response = await send(headers);
      keep(response);
      if (
        metadata?.learn?.(at, (name) => response.headers.get(name), hints) &&
        SAFE_METHODS.has(method) &&
        !again.has(originOf(at))
      ) {
        // the hint it cannot do without is sent, and what came without it is
        // no response at all (Client Hints Reliability, "Critical-CH")
        again.add(originOf(at));
        response.body
          ?.getReader()
          .cancel()
          .catch(() => {});
        if (init.clock) {
          init.clock.restarted = timingNow();
          init.clock.hops.length = 0;
        }
        hinting();
        // whose fetch is the second, and starts after it
        if (init.clock) init.clock.start = timingNow();
        response = await send(headers);
        keep(response);
      }
      // a 401 asks for the URL's credentials, which go again as an
      // `Authorization` once and are kept for where they got past it (Fetch
      // 4.5, step 14, an authentication fetch): never where the response's
      // tainting is CORS, nor for a body with no source to send again
      if (
        response.status === 401 &&
        userinfo &&
        hop === 0 &&
        including &&
        (!cors || originOf(at) === cors.origin) &&
        !(body !== undefined && init.streamedBody) &&
        response.headers.get('www-authenticate') !== null
      ) {
        response.body
          ?.getReader()
          .cancel()
          .catch(() => {});
        const authorization = basicAuthorization(userinfo);
        response = await send({ ...headers, authorization });
        keep(response);
        if (response.status !== 401) keepAuthEntry(at, authorization);
      }
      const field = response.headers.get('location');
      const location = field === null ? null : locationText(field);
      if (manual || !REDIRECTS.has(response.status) || location === null) {
        const landed = response.url || at;
        return answered(
          response,
          (metadata?.mode === 'navigate' ||
            metadata?.destination === 'image') &&
            fragment &&
            hop > 0
            ? landed.split('#')[0] + fragment
            : landed,
          hop > 0 || response.redirected,
        );
      }
      const entries = [...response.headers.entries()];
      hops?.push({ url: at, headers: entries });
      policy = referrerPolicyOfHeaders(entries) || policy;
      // throws why it may not go on: a `CorsError`, which fails the load —
      // once the way has left the origin, since until then the response's
      // tainting is "basic" and no CORS check is made of it (Fetch 4.1,
      // "main fetch", step 12; 4.3, "HTTP fetch", step 4.5): a module the
      // page's own origin redirects within it needs no CORS of the redirect
      if (cors && [...before, at].some((u) => originOf(u) !== cors.origin)) {
        const asked = redirectTainted([...before, at], cors.origin);
        corsCheck(entries, cors.credentials, asked ? 'null' : cors.origin);
      }
      response.body
        ?.getReader()
        .cancel()
        .catch(() => {});
      if (hop >= MAX_REDIRECTS) {
        throw new TypeError('Failed to fetch: too many redirects.');
      }
      let next: string;
      try {
        next = new URL(location, at).href;
      } catch {
        throw new TypeError('Failed to fetch: a redirect to no URL.');
      }
      const scheme = schemeOf(next);
      if (scheme !== 'http' && scheme !== 'https') {
        throw new TypeError(`Failed to fetch: a redirect to ${scheme}:.`);
      }
      // what the page's policies refuse is never asked for (Fetch 4.1,
      // "main fetch", step 7, for each request a redirect makes)
      const to = nextHop ? nextHop(next, { url: at, headers: entries }) : next;
      if (to === null) {
        throw new TypeError('Failed to fetch: a redirect the page refuses.');
      }
      next = to;
      const named = hashOf(next);
      if (named) fragment = named;
      const asked = new URL(next);
      const credentialed = !!(asked.username || asked.password);
      if (cors) {
        const tainted = redirectTainted([...before, at, next], cors.origin);
        // a name in a URL is sent only where the page could have sent it
        if (credentialed && (tainted || asked.origin !== cors.origin)) {
          throw new TypeError('Failed to fetch: a redirect to a named URL.');
        }
        headers.origin = tainted ? 'null' : cors.origin;
      } else if (
        headers.origin !== undefined &&
        metadata?.origin &&
        metadata.origin !== 'null' &&
        redirectTainted([...before, at, next], metadata.origin)
      ) {
        // a request outside CORS that says its origin — a form's POST — is
        // asked of the next in nobody's name the same way, once its way has
        // come through an origin not its own (Fetch 3.1, "serializing a
        // request origin")
        headers.origin = 'null';
      }
      // and goes on with no name in it: a URL's credentials are for an
      // authentication fetch (Fetch 4.5, step 13), which no transport here
      // makes, and the runtime's `fetch` takes no URL that has them
      if (credentialed) {
        asked.username = '';
        asked.password = '';
        next = asked.href;
      }
      // a page's stream is sent once, and a redirect but a 303's sends it
      // again (Fetch 4.4, step 11)
      if (init.streamedBody && body !== undefined && response.status !== 303) {
        throw new TypeError('Failed to fetch: a redirect of a streamed body.');
      }
      if (
        ((response.status === 301 || response.status === 302) &&
          method === 'POST') ||
        (response.status === 303 && method !== 'GET' && method !== 'HEAD')
      ) {
        method = 'GET';
        body = undefined;
        headers = Object.fromEntries(
          Object.entries(headers).filter(
            ([name]) =>
              !/^content-(type|length|encoding|language|location)$/i.test(name),
          ),
        );
      }
      if (originOf(next) !== originOf(at)) delete headers.authorization;
      before.push(at);
      at = next;
    }
  }

  /** The site of a URL, by the jar's public suffix list where there is one
   *  (`Sec-Fetch-Site`). */
  private readonly _siteOf = (url: string): string | null =>
    this._cookies ? this._cookies.site(url) : plainSite(url);

  /** Whether a request to `url`, which came through `before`, is
   *  cross-site with the top-level document at `site` (Storage Access
   *  Headers): any URL on its way of another site, or a document of no
   *  origin, which is same-site with nothing. */
  private _crossSite(
    url: string,
    site: string | null,
    before: readonly string[],
  ): boolean {
    const top = site === null ? null : this._siteOf(site);
    if (top === null) return true;
    return [...before, url].some((at) => this._siteOf(at) !== top);
  }

  /** Whether a frame's navigation was started by another site's document
   *  than the one it goes to, or one of no origin. */
  private _otherSites(
    request: { url: string; opaqueOrigin?: boolean },
    client: string,
  ): boolean {
    if (!this._cookies) return false;
    return (
      !!request.opaqueOrigin || !this._cookies.sameSite(request.url, client)
    );
  }

  /** Whether a request to `url` is same-site for its cookies (6265bis
   *  5.2): with its top-level document, or for a navigation with the
   *  document that started it, every URL on its way included. */
  private _sameSite(
    url: string,
    cookies: CookieRequest,
    before: readonly string[],
  ): boolean {
    if (cookies.crossSite) return false;
    const jar = this._cookies!;
    const against = cookies.topLevel ? cookies.initiator : cookies.site;
    if (cookies.topLevel && against === null) {
      return before.every((b) => jar.sameSite(b, url));
    }
    if (!jar.sameSite(url, against)) return false;
    return before.every((b) => jar.sameSite(b, against));
  }

  /** How many requests are waiting or running. */
  get busy(): number {
    return this._running + this._queue.length;
  }

  /**
   * Be told of each request this network makes from now on, as it goes
   * (`HtmlNetworkActivity`): what a developer's tools draw a network log
   * from. Answers what stops it. With no observer, nothing is told and
   * nothing is kept; a body is handed over a chunk at a time as it
   * arrives, and kept by none of this.
   */
  observe(listener: (activity: HtmlNetworkActivity) => void): () => void {
    this._observers.add(listener);
    return () => {
      this._observers.delete(listener);
    };
  }

  /** Tell every observer: one that throws is its own trouble. */
  private _tell(activity: HtmlNetworkActivity): void {
    for (const listener of this._observers) {
      try {
        listener(activity);
      } catch {
        // nothing of the request's depends on it
      }
    }
  }

  /** A request begun, told to the observers: its id, or 0 where nothing
   *  observes, which every later event of it then skips. */
  private _begin(
    kind: HtmlRequestKind,
    url: string,
    method: string,
    headers: Record<string, string>,
    body: string | Uint8Array | null,
    page: string | null,
  ): number {
    if (!this._observers.size) return 0;
    const id = ++this._activities;
    this._tell({
      type: 'request',
      id,
      kind,
      url,
      method,
      headers: { ...headers },
      body,
      page,
      time: Date.now(),
    });
    return id;
  }

  private _sent(id: number): void {
    if (id) this._tell({ type: 'sent', id, time: Date.now() });
  }

  private _responded(
    id: number,
    response: ResponseLike,
    url: string,
    redirected = response.redirected,
  ): void {
    if (!id) return;
    this._tell({
      type: 'response',
      id,
      url: response.url || url,
      status: response.status,
      statusText: response.statusText ?? '',
      headers: [...response.headers.entries()],
      redirected,
      time: Date.now(),
    });
  }

  private _failed(id: number, error: unknown): void {
    if (!id) return;
    this._tell({
      type: 'failed',
      id,
      error: String((error as Error)?.message ?? error),
      time: Date.now(),
    });
  }

  /** A whole answer known at once — one a cache had, a `data:` URL, a
   *  local file — told as a response, its body and its end. */
  private _whole(
    id: number,
    fetched: Fetched,
    headers: [string, string][],
    cache?: 'memory' | 'disk',
  ): void {
    if (!id) return;
    const time = Date.now();
    this._tell({
      type: 'response',
      id,
      url: fetched.url,
      status: fetched.status,
      statusText: '',
      headers,
      redirected: false,
      ...(cache && { cache }),
      time,
    });
    if (fetched.bytes.length) {
      this._tell({ type: 'data', id, chunk: fetched.bytes, time });
    }
    this._tell({ type: 'end', id, time });
  }

  /**
   * A body handed on as it arrives, each chunk told to the observers and
   * its end, or why it stopped. Its `return()` is the body's own, called as
   * soon as it is: a body a caller lets go unread still lets its
   * connection go (`bodyChunks`).
   */
  private _observed(
    id: number,
    body: AsyncIterable<Uint8Array>,
  ): AsyncIterable<Uint8Array> {
    if (!id) return body;
    const network = this;
    let over = false;
    const finish = (error?: unknown): void => {
      if (over) return;
      over = true;
      if (error === undefined)
        network._tell({ type: 'end', id, time: Date.now() });
      else network._failed(id, error);
    };
    return {
      [Symbol.asyncIterator]() {
        const inner = body[Symbol.asyncIterator]();
        return {
          async next() {
            try {
              const read = await inner.next();
              if (read.done) finish();
              else {
                network._tell({
                  type: 'data',
                  id,
                  chunk: read.value,
                  time: Date.now(),
                });
              }
              return read;
            } catch (error) {
              finish(error);
              throw error;
            }
          },
          async return(value?: unknown) {
            finish('canceled');
            return (
              (await inner.return?.(value)) ?? {
                done: true as const,
                value: undefined,
              }
            );
          },
        };
      },
    };
  }

  /**
   * Forget everything cached: a hard reload. What the store kept from
   * before is not used by this network again: the next time a page asks
   * for one it goes past every cache (Fetch's cache mode `reload`), and
   * what comes back is kept in its place.
   */
  clear(): void {
    this._cache.clear();
    this._sizes.clear();
    this._bytes = 0;
    this._clearedAt = Date.now();
  }

  /** Where a page's own requests are kept where this network was handed no
   *  store: its memory, made the first time one is. */
  private _pageMemory: HtmlHttpCacheStore | null = null;

  private get _pageCache(): HtmlHttpCacheStore {
    return this._store ?? (this._pageMemory ??= memoryHttpCache(this._limit));
  }

  /** What is kept of a page's request under `key` that answers one with
   *  these header fields, or null: nothing from before a hard reload. */
  private async _pageStored(
    key: string,
    headers: Record<string, string>,
  ): Promise<HtmlCachedResponse | null> {
    let kept: HtmlCachedResponse | null;
    try {
      kept = (await this._pageCache.get(key)) ?? null;
    } catch (error) {
      this._log('cache', 'unread', key, (error as Error)?.message);
      return null;
    }
    if (!kept || kept.requestTime < this._clearedBefore(key)) return null;
    return varyMatches(kept, headers) ? kept : null;
  }

  /** A kept response a request with no response of its own under `key` is
   *  answered with, or null: the latest of those its URL has with no query
   *  whose `No-Vary-Search` makes its URL the same as `url`. */
  private async _pageVariant(
    searchless: string,
    key: string,
    url: string,
    headers: Record<string, string>,
  ): Promise<HtmlCachedResponse | null> {
    const variants = this._searchVariants.get(searchless);
    if (!variants) return null;
    for (const [other, at] of [...variants].reverse()) {
      if (other === key) continue;
      const kept = await this._pageStored(other, headers);
      if (!kept) {
        variants.delete(other);
        continue;
      }
      const variance = parseNoVarySearch(
        headerOf(kept.headers, 'no-vary-search'),
      );
      if (sameModuloSearch(url, at, variance)) return kept;
    }
    return null;
  }

  /** A write to where a page's requests are kept, whose failure keeps
   *  nothing. */
  private async _pageKeep(
    write: (store: HtmlHttpCacheStore) => void | Promise<void>,
  ): Promise<void> {
    try {
      await write(this._pageCache);
    } catch (error) {
      this._log('cache', 'not kept', (error as Error)?.message);
    }
  }

  /** What an unsafe method's answer leaves stale (RFC 9111, 4.4): its URL,
   *  and the URLs its `Location` and `Content-Location` name on its
   *  origin. */
  private async _invalidate(
    url: string,
    headers: [string, string][],
    page: string,
    opaque?: boolean,
  ): Promise<void> {
    const urls = [url];
    for (const name of ['location', 'content-location']) {
      const named = headerOf(headers, name);
      if (named === null) continue;
      try {
        const at = new URL(named, url).href;
        if (originOf(at) === originOf(url)) urls.push(at);
      } catch {
        // a field that names no URL leaves nothing
      }
    }
    for (const at of urls) {
      const key = this._cacheKey(at, page) + (opaque ? ' opaque' : '');
      await this._pageKeep((store) => store.delete(key));
      const memory = this._cache.get(key);
      if (memory) this._forget(key, memory);
    }
  }

  /** A page's request answered with what was kept, as `request` answers. */
  private _fromCache(
    id: number,
    request: { url: string; stream?: boolean },
    kept: HtmlCachedResponse,
    via: 'disk' | 'memory' | 'revalidated',
  ): {
    url: string;
    status: number;
    statusText: string;
    redirected: boolean;
    headers: [string, string][];
    charset: string | null;
    bytes: Uint8Array;
    chunks?: AsyncIterable<Uint8Array>;
    cached: 'memory' | 'disk' | 'revalidated';
  } {
    this._whole(
      id,
      fetchedOf(request.url, kept),
      kept.headers,
      via === 'revalidated' ? undefined : via,
    );
    const { charset } = contentType(headerOf(kept.headers, 'content-type'));
    const answer = {
      url: request.url,
      status: kept.status,
      statusText: kept.statusText ?? REASONS[kept.status] ?? '',
      redirected: false,
      headers: kept.headers,
      charset,
      cached: via,
    };
    return request.stream
      ? { ...answer, bytes: new Uint8Array(0), chunks: once(kept.bytes) }
      : { ...answer, bytes: kept.bytes };
  }

  /**
   * A page's image, stylesheet or font. Cached by URL, so every page asking
   * for it shares one request; null for anything that did not come back as
   * a 200 with a body, or that the page may not have. `module` is what a
   * script was imported as, where it is a JSON or a text module.
   */
  resource(
    url: string,
    kind: ResourceKind,
    page: string,
    signal?: AbortSignalLike,
    cors?: ResourceCors,
    module?: ValueModule,
    asker: ResourceAsker = {},
  ): Promise<Fetched | null> {
    return this.load(url, kind, page, signal, cors, module, asker).then(
      (loaded) => ('fetched' in loaded ? loaded.fetched : null),
    );
  }

  /** A resource as `resource` has it, and when there is none, why. */
  load(
    url: string,
    kind: ResourceKind,
    page: string,
    signal?: AbortSignalLike,
    cors?: ResourceCors,
    module?: ValueModule,
    /** Who asked, where that is a frame's document, or one of no origin:
     *  what its `Referer` says, and whether it is same-site with anything. */
    asker: ResourceAsker = {},
  ): Promise<Loaded> {
    const refused = Promise.resolve<Loaded>({ refused: true });
    // an `<object>`'s or an `<embed>`'s image is asked for as the element's,
    // which no upgrade reaches (Mixed Content 2, 3.1: its destination is
    // neither an image's nor a media element's)
    const tag = asker.element?.name;
    // and is a navigation of what the element holds, whatever it turns out
    // to be (Fetch, "request destination": `embed` and `object`)
    const frames = !!tag && FRAMES_DOCUMENTS.has(tag);
    const allowed = mixedContent(url, kind, page, tag);
    if (allowed === null) return refused;
    if (allowed !== url) {
      return this.load(allowed, kind, page, signal, cors, module, asker);
    }
    // and each hop a redirect makes is held to it as the first is (Fetch
    // 4.1, "main fetch", step 7, which every redirect goes through again):
    // a secure image redirected to an insecure URL is asked for securely,
    // and an `<object>`'s not at all. A hop Mixed Content would block goes
    // to the asker first, whose `upgrade-insecure-requests` comes before
    // Mixed Content (Fetch 4.1, main fetch, steps 4 and 7): a worklet's
    // script redirected to `http:` is sent securely under the page's
    // policy, where it was blocked
    if (schemeOf(page) === 'https') {
      const then = asker.nextHop;
      asker = {
        ...asker,
        nextHop: (to) => {
          const held = mixedContent(to, kind, page, tag);
          if (held !== null) return then ? then(held) : held;
          const asked = then ? then(to) : null;
          return asked === null ? null : mixedContent(asked, kind, page, tag);
        },
      };
    }
    const scheme = schemeOf(url);
    if (scheme === 'file' && (!this._files || schemeOf(page) !== 'file')) {
      return refused;
    }
    if (!['http', 'https', 'data', 'file'].includes(scheme)) return refused;
    const http = scheme === 'http' || scheme === 'https';
    // what a CORS request is answered is its own: another origin's answer to
    // a request with an `Origin` is no answer to one with none
    const opaque = !!asker.opaqueOrigin;
    // and it is made in the name of the document that asks and no other
    // (Fetch 3.1, a request's origin): the other site's own name let its
    // answer be read as its own document's, its cookies sent with it
    const own = clientOriginOf(asker, page);
    if (cors && cors.origin !== own) {
      this._log(kind, `refused: asked as ${cors.origin}, by ${own}`, url);
      return refused;
    }
    // nor is a sandbox's the site's: what it was answered with, cookies and
    // all, is kept apart, and what the site's own pages were is none of it
    const apart = asker.cookiePartition;
    const key =
      this._keyOf(url, page, cors, opaque, !!asker.credentialless) +
      (apart ? ` partition ${apart.nonce}` : '');
    // only what goes to a server is sent with header fields, and a
    // `data:` URL of megabytes is not parsed again to make them
    // under the policy its element or its document says (Referrer Policy)
    const policy = referrerPolicyOf(asker.referrerPolicy);
    // made from the module that imports it, where one does
    const referrer = asker.referrer ?? asker.client ?? page;
    const headers = http
      ? this._headers(kind, url, referrer, cors, module, policy)
      : null;
    // in them from the start, since a kept response may vary by one
    if (headers) Object.assign(headers, asker.clientHints?.(url));
    if (headers && asker.acceptSignature) {
      headers['accept-signature'] = asker.acceptSignature;
    }
    const clock = asker.timing;
    // what the document's 103 had asked for already is this request, on its
    // way or in, and tells of itself as the fetch it was
    const hinted = this._hinted.get(key);
    if (hinted) {
      this._hinted.delete(key);
      const loaded = hinted.loaded.then((answer) => {
        if (clock) Object.assign(clock, hinted.clock);
        return answer;
      });
      return this._corp(loaded, cors, asker, page);
    }
    const id = this._begin(kind, url, 'GET', headers ?? {}, null, page);
    const kept = this._cache.get(key);
    if (kept && this._answers(kept, headers, key)) {
      if (clock) clock.cache = 'memory';
      // most recently used goes to the end, oldest is evicted first
      this._cache.delete(key);
      this._cache.set(key, kept);
      if (id) {
        void kept.loaded.then((loaded) => {
          if ('fetched' in loaded) {
            this._whole(
              id,
              loaded.fetched,
              kept.response?.headers ?? [],
              'memory',
            );
          } else
            this._failed(id, 'status' in loaded ? loaded.status : 'refused');
        });
      }
      return this._corp(kept.loaded, cors, asker, page);
    }
    // a `data:` URL is its own body, read here rather than asked of a
    // network it never goes to (`readDataUrl`)
    const made: Promise<Obtained> =
      scheme === 'data'
        ? Promise.resolve({ fetched: readDataUrl(url) })
        : scheme === 'file'
          ? this._paced(url, signal, () =>
              readLocal(url, this._resourceLimit),
            ).then((fetched) => ({ fetched }))
          : this._http(
              key,
              url,
              page,
              headers!,
              signal,
              kept?.response ?? null,
              id,
              cors,
              opaque,
              {
                mode: frames ? 'navigate' : resourceMode(kind, cors),
                destination:
                  asker.destination ??
                  (frames ? tag! : (module ?? RESOURCE_DESTINATIONS[kind])),
                origin: opaque ? 'null' : originOf(asker.client ?? page),
                referrer,
                referrerPolicy: policy,
                ...(asker.credentialless && !cors
                  ? { credentialless: true }
                  : null),
                ...(asker.clientHints && { hints: asker.clientHints }),
                ...(apart && { jar: apart.jar as CookieJar }),
              },
              asker.nextHop,
              clock,
            );
    // what the memory holds of it until it is here, and after if it is
    // kept: what a later answer is checked against, so that one made after
    // a `clear()`, or after it was asked for again, is not forgotten for it
    const mine = {} as Kept;
    mine.loaded = made.then(
      ({ fetched, response = null, via }): Loaded => {
        // what went to no server is told here, whole; what did, as it went
        if (!http) {
          if (fetched) {
            this._whole(id, fetched, [['content-type', fetched.type]]);
          } else this._failed(id, 'nothing to read');
        }
        if (!fetched || fetched.status < 200 || fetched.status >= 300) {
          this._log(kind, fetched ? fetched.status : 'nothing to read', url);
          this._forget(key, mine);
          // an image is decoded from whatever body it came with, a 404's
          // among them, as every engine draws one (HTML 4.8.4.3.4): what is
          // a picture by its signature is the image, kept by nothing
          if (fetched && kind === 'image' && startsAsRaster(fetched.bytes)) {
            return { fetched };
          }
          return fetched ? { status: fetched.status } : { refused: true };
        }
        this._log(
          kind,
          via ?? fetched.status,
          fetched.type,
          fetched.bytes.length,
          url,
        );
        mine.response = response;
        mine.forever = !http;
        // a response the cache may not use again is not kept to be
        if (http && !response) this._forget(key, mine);
        else if (this._cache.get(key) === mine) {
          this._remember(key, fetched.bytes.length);
        }
        return { fetched };
      },
      (error): Loaded => {
        this._failed(id, error);
        this._log(
          kind,
          'failed',
          url,
          (error as Error)?.message,
          (error as { cause?: unknown })?.cause,
        );
        this._forget(key, mine);
        return { failed: error };
      },
    );
    this._cache.set(key, mine);
    return this._corp(mine.loaded, cors, asker, page);
  }

  /**
   * What a navigation's 103 preloads in its `Link` header, asked for as it
   * arrives (HTML 7.4.6): a server may be holding its final response back
   * until it has been (WPT's `preload-finished-before-final-response`). The
   * document asks for each again once it is in (`HtmlViewNode._headerLinks`)
   * and takes it from `_hinted`; what it does not ask for is let go.
   *
   * Only what it is sure to ask for the same way: a policy of the 103's own is
   * the document's to hold it to, and what turns on its viewport or a `type`
   * is the document's to choose. What was asked for answers the keys, for
   * `document` to let go of where a redirect leaves the origin.
   */
  private _preloadHints(headers: [string, string][], page: string): string[] {
    const now = Date.now();
    for (const [key, { until }] of this._hinted) {
      if (until < now) this._hinted.delete(key);
    }
    if (
      headers.some(([name]) =>
        /^(?:content-security|cross-origin-embedder)-policy$/i.test(name),
      )
    ) {
      return [];
    }
    const keys: string[] = [];
    for (const { href, params } of linksOf(headers)) {
      const rel = (params.rel ?? '').toLowerCase().split(/[\t\n\f\r ]+/);
      const as = (params.as ?? '').trim().toLowerCase();
      if (
        !rel.includes('preload') ||
        rel.includes('stylesheet') ||
        !Object.hasOwn(HINTED_KINDS, as) ||
        !href ||
        params.media !== undefined ||
        params.type !== undefined ||
        params.imagesrcset !== undefined
      ) {
        continue;
      }
      let url: string;
      try {
        url = new URL(href, page).href;
      } catch {
        continue;
      }
      const mode = params.crossorigin;
      const cors: ResourceCors | undefined =
        mode === undefined
          ? undefined
          : {
              origin: originOf(page),
              mode:
                mode.toLowerCase() === 'use-credentials'
                  ? 'use-credentials'
                  : 'anonymous',
            };
      const key = this._keyOf(url, page, cors);
      if (this._hinted.has(key)) continue;
      const clock: ResourceClock = { start: timingNow(), hops: [] };
      const loaded = this.load(
        url,
        HINTED_KINDS[as],
        page,
        undefined,
        cors,
        undefined,
        {
          timing: clock,
          referrerPolicy:
            referrerPolicyOf(params.referrerpolicy) ||
            referrerPolicyOfHeaders(headers),
        },
      );
      void loaded.then(() => (clock.end ??= timingNow()));
      this._hinted.set(key, { loaded, clock, until: now + HINT_KEPT_MS });
      keys.push(key);
    }
    return keys;
  }

  /** Where the memory keeps what `page` asks for, by the CORS it asks in and
   *  what it asks as. */
  private _keyOf(
    url: string,
    page: string,
    cors: ResourceCors | undefined,
    opaque = false,
    credentialless = false,
  ): string {
    return (
      this._cacheKey(url, page) +
      (cors ? ` cors ${cors.origin} ${cors.mode}` : '') +
      (opaque ? ' opaque' : '') +
      (credentialless && !cors ? ' credentialless' : '')
    );
  }

  /**
   * What a document asked for with no CORS, held to the
   * `Cross-Origin-Resource-Policy` its response came with (Fetch 3.7, "cross-
   * origin resource policy check"): another origin's that names only its own
   * origin or its own site is no answer to this document's request, as it
   * is none to its script's `fetch` (`DomHost._hops`). Asked of what the
   * memory keeps as well, since it keeps a response for every document of a
   * site.
   */
  private _corp(
    loaded: Promise<Loaded>,
    cors: ResourceCors | undefined,
    asker: ResourceAsker,
    page: string,
  ): Promise<Loaded> {
    if (cors) return loaded;
    const origin = asker.opaqueOrigin ? 'null' : originOf(asker.client ?? page);
    return loaded.then((answer) => {
      if (!('fetched' in answer) || !answer.fetched.headers) return answer;
      const { url, headers } = answer.fetched;
      if (asker.onOpaque && originOf(url) !== origin) {
        const policy = headers.find(
          ([name]) => name.toLowerCase() === 'cross-origin-resource-policy',
        );
        asker.onOpaque(url, policy?.[1] ?? null);
      }
      return corpBlocked(
        origin,
        url,
        headers,
        (host) => this._siteOf(`https://${host}/`) ?? host,
        // the document's embedder policy stands in where the response
        // names none (Fetch 3.7, step 4)
        asker.requireCorp ? 'require-corp' : 'unsafe-none',
      )
        ? { refused: true }
        : answer;
    });
  }

  /** Put a body in the cache that arrived some other way — a document that
   *  turned out to be an image, which its page then asks for. */
  seed(fetched: Fetched): void {
    const key = this._cacheKey(fetched.url, fetched.url);
    this._cache.set(key, {
      loaded: Promise.resolve({ fetched }),
      forever: true,
    });
    this._remember(key, fetched.bytes.length);
  }

  /** Where a resource is kept: a URL not on the web by itself, one on the
   *  web without its fragment and under the site of the document that
   *  asked — the HTTP cache keyed by site, as browsers key theirs, so a
   *  page cannot tell by how soon a resource came what another site's
   *  pages loaded. */
  private _cacheKey(url: string, page: string): string {
    const scheme = schemeOf(url);
    if (scheme !== 'http' && scheme !== 'https') return url;
    const site = this._cookies?.site(page) ?? originOf(page);
    return `${site} ${url.split('#')[0]}`;
  }

  /** The header fields a page's request for a resource carries, before
   *  the cookies `_exchange` adds: what a kept response's `Vary` is
   *  compared with. */
  private _headers(
    kind: ResourceKind,
    url: string,
    page: string,
    cors?: ResourceCors,
    module?: ValueModule,
    policy: ReferrerPolicy = '',
  ): Record<string, string> {
    const headers: Record<string, string> = {
      'user-agent': this._userAgent,
      accept: ACCEPT[module ?? kind],
      'accept-language': this._language,
      ...(this._gpc && { 'sec-gpc': '1' }),
    };
    const referrer = determineReferrer(page, url, policy);
    if (referrer) headers.referer = referrer;
    if (cors) headers.origin = cors.origin;
    return headers;
  }

  /** Whether what the memory keeps answers a request: one on its way, a
   *  body that is no server's, or a response still fresh for it. */
  private _answers(
    kept: Kept,
    headers: Record<string, string> | null,
    key: string,
  ): boolean {
    if (kept.response === undefined || kept.forever) return true;
    const response = kept.response;
    return (
      !!response &&
      !!headers &&
      response.requestTime >= this._clearedBefore(key) &&
      varyMatches(response, headers) &&
      isFresh(response, Date.now())
    );
  }

  /** Let a resource go from the memory, unless something newer took its
   *  place there. */
  private _forget(key: string, kept: Kept): void {
    if (this._cache.get(key) !== kept) return;
    this._cache.delete(key);
    this._bytes -= this._sizes.get(key) ?? 0;
    this._sizes.delete(key);
  }

  /**
   * A resource over HTTP, through the cache (RFC 9111, 4): a response kept
   * — `candidate`, from the memory, or the store's — that is still fresh
   * answers at once; a stale one with a validator is asked about, and a
   * 304 answers with its body; anything else is asked for whole, and kept
   * where it may be.
   */
  private async _http(
    key: string,
    url: string,
    page: string,
    headers: Record<string, string>,
    signal: AbortSignalLike | undefined,
    candidate: HtmlCachedResponse | null,
    /** Its observers' id for it (`observe`), 0 for none. */
    id = 0,
    cors?: ResourceCors,
    opaque = false,
    metadata?: FetchMetadata,
    /** Where a redirect is followed to (`ResourceRequest.nextHop`). */
    nextHop?: (url: string) => string | null,
    /** What it is timed on (`ResourceRequest.timing`). */
    clock?: ResourceClock,
    /** The revalidation a `stale-while-revalidate` set going behind a
     *  stale response: the server is asked, whatever is kept. */
    background = false,
  ): Promise<Obtained> {
    const had = candidate ?? (await this._stored(key));
    // asked for before a hard reload: neither used nor asked about, and
    // the request goes past every cache on its way too
    const reload = !!had && had.requestTime < this._clearedBefore(key);
    const stored = had && !reload && varyMatches(had, headers) ? had : null;
    const behind =
      !!stored &&
      !background &&
      !isFresh(stored, Date.now()) &&
      revalidatesBehind(stored, Date.now(), headers);
    if (behind && !this._revalidating.has(key)) {
      // stale, inside its `stale-while-revalidate`: it answers, and the
      // server is asked about it behind it, once at a time (RFC 5861, 3)
      this._revalidating.add(key);
      void this._http(
        key,
        url,
        page,
        headers,
        undefined,
        stored,
        0,
        cors,
        opaque,
        metadata,
        nextHop,
        undefined,
        true,
      )
        .then(({ fetched, response }) => {
          // what it brought answers next from the memory too, in place of
          // the stale one there; one asked for again since is its own
          const there = this._cache.get(key);
          if (!fetched || !response || !there || there.response === undefined) {
            return;
          }
          this._forget(key, there);
          this._cache.set(key, {
            loaded: Promise.resolve({ fetched }),
            response,
          });
          this._remember(key, fetched.bytes.length);
        })
        .catch(() => {})
        .finally(() => this._revalidating.delete(key));
    }
    if (stored && (behind || isFresh(stored, Date.now()))) {
      this._dictionaries.registerKept(url, stored, headers);
      const fetched = fetchedOf(url, stored);
      if (clock) {
        clock.cache = 'disk';
        clock.bytes = fetched.bytes.length;
      }
      this._whole(id, fetched, stored.headers, 'disk');
      return { fetched, response: stored, via: 'cached' };
    }
    const validators = stored && conditionalHeaders(stored);
    const answer = await this._paced(url, signal, () =>
      this._fetch(url, {
        headers: { ...headers, ...validators, ...(reload ? RELOAD : null) },
        limit: this._resourceLimit,
        page,
        id,
        cors,
        opaque,
        metadata,
        nextHop,
        clock,
      }),
    );
    if (answer.fetched.status === 304 && stored && validators) {
      if (clock) {
        clock.revalidated = true;
        clock.bytes = stored.bytes.length;
      }
      const head = freshened(
        stored,
        answer.headers,
        answer.requestTime,
        answer.responseTime,
      );
      const response = { ...head, bytes: stored.bytes };
      await this._keep((store) => store.refresh(key, head));
      return {
        fetched: fetchedOf(url, response),
        response,
        via: 'revalidated',
      };
    }
    const { fetched } = answer;
    if (fetched.status < 200 || fetched.status >= 300) return { fetched };
    const response = cachedResponse(
      {
        status: fetched.status,
        headers: answer.headers,
        bytes: fetched.bytes,
        requestTime: answer.requestTime,
        responseTime: answer.responseTime,
      },
      headers,
    );
    if (answer.redirected) {
      // a redirect is asked for each time; where it led is kept under the
      // URL it led to, which a page may name too
      if (response && /^https?:/i.test(fetched.url)) {
        const there = this._cacheKey(fetched.url, page);
        await this._keep((store) => store.put(there, response));
      }
      return { fetched };
    }
    if (response) await this._keep((store) => store.put(key, response));
    else if (had) await this._keep((store) => store.delete(key));
    return { fetched, response };
  }

  /** What the store kept for `key`, or null — for a store that answers
   *  nothing, or fails to. */
  private async _stored(key: string): Promise<HtmlCachedResponse | null> {
    if (!this._store) return null;
    try {
      return (await this._store.get(key)) ?? null;
    } catch (error) {
      this._log('cache', 'unread', key, (error as Error)?.message);
      return null;
    }
  }

  /** A write to the store, whose failure is a response not kept: the page
   *  has it all the same. */
  private async _keep(
    write: (store: HtmlHttpCacheStore) => void | Promise<void>,
  ): Promise<void> {
    if (!this._store) return;
    try {
      await write(this._store);
    } catch (error) {
      this._log('cache', 'not kept', (error as Error)?.message);
    }
  }

  /**
   * Open a document for a navigation: the response's head as soon as it is
   * here, and its body as it arrives. Throws a `NetworkError` when there is
   * no response at all — no such host, a refused connection, a certificate
   * that does not verify; an HTTP error status is a response, and its page
   * is shown the way a browser shows it.
   *
   * With `post`, a form's POST: its body, its type, and the `Origin` and
   * `Referer` of the page it was on, which is how a server tells a form's
   * POST from one made up elsewhere. Only over HTTP — anything else has no
   * method to send it by. A redirect after it is followed as a GET, as
   * `fetch` does for a 303, and for a 301 or 302 after a POST.
   */
  async document(
    url: string,
    signal: AbortSignalLike,
    post: PostData | null = null,
    options: {
      /** The document that started the navigation — a link's, a
       *  script's — or null for the browser, whose own navigations are
       *  same-site with anything (6265bis 5.2.2). A form's POST is started
       *  by its `from`. */
      initiator?: string | null;
      /** Whether a service worker hears it: not where the site's scripts
       *  are off (`false`), and not on a hard reload (`'bypass'`), which
       *  leaves the document it brings uncontrolled. */
      serviceWorkers?: boolean | 'bypass';
      /** Whether a reload asked for it, which a worker reads. */
      reload?: boolean;
      /** Whether the user's activation made it — a link clicked, a form
       *  sent, an address typed — which a server hears as
       *  `Sec-Fetch-User`. */
      user?: boolean;
      /** Where its `Referer` is worked out from, and under what policy
       *  (`HtmlNavigationSource.referrer`): absent, none is sent. */
      referrer?: string | null;
      referrerPolicy?: ReferrerPolicy;
      /** The prefetches the document that started it holds
       *  (`HtmlNavigationSource.prefetched`), one of which may answer it. */
      prefetched?: readonly number[];
      /** It is a prefetch (`prefetch`): its `Referer`, and the tags of the
       *  rules that asked for it. */
      prefetch?: {
        referrer: string | null;
        tags: string | null;
        nextHop?: (url: string) => string | null;
      };
      /** What a `blob:` URL named as the navigation began
       *  (`HtmlNavigationSource.blob`), which answers it. */
      blob?: { type: string; bytes: Uint8Array };
      /** Where the document will be shown, for the client hints that say:
       *  absent, what `HtmlNetworkOptions.clientHints` says of it. */
      viewport?: HtmlClientHintValues['viewport'];
    } = {},
  ): Promise<DocumentResponse> {
    // a prefetch is of a page nobody has gone to yet, and says nothing
    const clientHints =
      this._hints && !options.prefetch
        ? this._navigationHints(options.viewport)
        : null;
    // not where a service worker would hear the navigation now, which the
    // prefetch went past (`serviceWorkers: false`)
    if (!post && options.prefetched?.length) {
      // under a worker, only what went through it (`Prefetch.throughWorker`)
      const kept = await this._takePrefetched(
        url,
        options.prefetched,
        !!this._serviceWorkers?.controls(url),
      );
      if (kept) return kept;
    }
    const scheme = schemeOf(url);
    if (scheme === 'file') {
      if (!this._files) {
        throw new NetworkError(
          'This network opens no file: URLs.',
          'ERR_ACCESS_DENIED',
        );
      }
      return localDocument(url);
    }
    if (scheme === 'data') {
      const read = readDataUrl(url);
      if (!read) {
        throw new NetworkError(
          'That data: URL has nothing in it a browser can read.',
          'ERR_INVALID_URL',
        );
      }
      return { ...read, redirected: false, body: once(read.bytes) };
    }
    // a `blob:` URL is answered by what it named in the store of the
    // document that sent the window there, which that document handed over
    // (Fetch 4.3, "scheme fetch": a GET of the blob URL entry's object)
    if (scheme === 'blob' && options.blob && !post) {
      const { type, charset } = contentType(options.blob.type);
      return {
        url,
        status: 200,
        type,
        charset,
        redirected: false,
        headers: [
          ['content-type', options.blob.type],
          ['content-length', String(options.blob.bytes.length)],
        ],
        body: once(options.blob.bytes),
      };
    }
    if (scheme !== 'http' && scheme !== 'https') {
      throw new NetworkError(
        `The ${scheme}: scheme is not something this browser opens.`,
        'ERR_UNKNOWN_URL_SCHEME',
      );
    }
    const workers = this._serviceWorkers;
    if (workers && options.serviceWorkers !== false && workers.controls(url)) {
      if (options.serviceWorkers === 'bypass') {
        workers.bypassing.add(url.split('#')[0]);
      } else {
        const hints = clientHints?.hints!(url) ?? {};
        const ask = (hints: Record<string, string>) =>
          workers.navigation(
            {
              url,
              method: post ? 'POST' : 'GET',
              headers: [
                ...Object.entries(hints),
                ...(post
                  ? ([['content-type', post.contentType]] as const)
                  : options.prefetch
                    ? ([['sec-purpose', 'prefetch']] as const)
                    : []),
              ].map(([name, value]): [string, string] => [name, value]),
              body: typeof post?.body === 'string' ? post.body : null,
              ...(post && typeof post.body !== 'string'
                ? { bytes: post.body }
                : {}),
              mode: 'navigate',
              destination: 'document',
              credentials: 'include',
              referrer: options.initiator ?? post?.from ?? '',
              reload: !!options.reload,
              ...(options.prefetch && { prefetch: true }),
            },
            signal,
          );
        let answered = await ask(hints);
        // what its worker's `navigationPreload` brought may name a hint it
        // cannot do without, as the network's own answer may
        const said = answered?.headers;
        const field = (name: string) =>
          said
            ?.filter(([key]) => key.toLowerCase() === name)
            .map(([, value]) => value)
            .join(', ') || null;
        if (answered && clientHints?.learn!(url, field, hints) && !post) {
          void answered!.chunks?.[Symbol.asyncIterator]().return?.();
          answered = await ask(clientHints.hints!(url));
        }
        if (answered) return this._fromWorker(answered, url, signal, options);
      }
    }
    const stall = stallTimer(this._timeout);
    const headers: Record<string, string> = {
      'user-agent': this._userAgent,
      accept: ACCEPT.document,
      'accept-language': this._language,
      ...(this._gpc && { 'sec-gpc': '1' }),
    };
    const posting = post && (scheme === 'http' || scheme === 'https');
    if (options.prefetch) {
      headers['sec-purpose'] = 'prefetch';
      if (options.prefetch.referrer) {
        headers.referer = options.prefetch.referrer;
      }
      if (options.prefetch.tags) {
        headers['sec-speculation-tags'] = options.prefetch.tags;
      }
    }
    if (posting) {
      headers['content-type'] = post.contentType;
      headers.origin = originOf(post.from);
      const referrer = referrerFor(post.from, url);
      if (referrer) headers.referer = referrer;
      this._log('POST', url, post.contentType, post.body.length);
    }
    const id = this._begin(
      'document',
      url,
      posting ? 'POST' : 'GET',
      headers,
      posting ? post.body : null,
      null,
    );
    this._sent(id);
    let response: ResponseLike;
    const redirects: HtmlDocumentHop[] = [];
    const clock: ResourceClock = { start: timingNow(), hops: [] };
    // what its first 103 preloads, which a redirect to another origin drops
    // with it (`earlyHintsOf`); a prefetch's waits for its document
    const hinted: {
      headers: [string, string][] | null;
      origin: string;
      keys: string[];
    } = { headers: null, origin: '', keys: [] };
    const letGo = () => {
      for (const key of hinted.keys) this._hinted.delete(key);
      hinted.keys = [];
    };
    const onEarlyHints: EarlyHintsHeard | undefined = options.prefetch
      ? undefined
      : (said, at) => {
          const origin = originOf(at);
          if (hinted.headers && hinted.origin === origin) return;
          letGo();
          hinted.headers = said;
          hinted.origin = origin;
          hinted.keys = this._preloadHints(said, at);
        };
    const initiator =
      options.initiator !== undefined
        ? options.initiator
        : posting
          ? post.from
          : null;
    try {
      response = await this._exchange(
        url,
        {
          method: posting ? 'POST' : 'GET',
          body: posting ? post.body : undefined,
          signal: AbortSignal.any([signal, stall.signal]),
          headers,
          clock,
          onEarlyHints,
        },
        {
          credentials: 'include',
          origin: originOf(url),
          site: url,
          topLevel: true,
          // a reload is the document's own, whatever sent the window there
          initiator: options.reload ? null : initiator,
        },
        false,
        redirects,
        null,
        {
          mode: 'navigate',
          destination: 'document',
          // the browser's own navigation is no site's
          origin: initiator === null ? null : originOf(initiator),
          user: options.user ?? initiator === null,
          // the document that started it refers it, at each hop
          ...(options.referrer !== undefined &&
            !posting && {
              referrer: options.referrer,
              referrerPolicy: options.referrerPolicy,
            }),
          ...clientHints,
        },
        options.prefetch?.nextHop,
      );
    } catch (error) {
      stall.stop();
      letGo();
      this._failed(id, error);
      if (signal.aborted) throw error;
      throw networkError(error, stall.signal.aborted);
    }
    this._responded(id, response, url);
    stall.progress();
    const { type, charset } = contentType(response.headers.get('content-type'));
    const hints = earlyHintsOf(clock.hops);
    if (hints !== hinted.headers) letGo();
    return {
      url: response.url || url,
      redirected: response.redirected,
      status: response.status,
      type,
      charset,
      disposition: response.headers.get('content-disposition'),
      size: Number(response.headers.get('content-length')) || null,
      headers: [...response.headers.entries()],
      redirects,
      body: timedBody(
        this._observed(id, arriving(bodyOf(response, MAX_DOCUMENT), stall)),
        clock,
      ),
      whole: timedBody(
        this._observed(id, arriving(bodyOf(response, Infinity), stall)),
        clock,
      ),
      hold: stall.hold,
      timing: clock,
      ...(hints && { earlyHints: hints }),
    };
  }

  /** What has been prefetched (`prefetch`), by the number the document that
   *  asked holds it by. */
  private _prefetches = new Map<number, Prefetch>();
  private _prefetchCount = 0;

  /**
   * Prefetch a document for a navigation the page expects to make
   * (Speculation Rules, "prefetch"): it is asked for now, as a navigation
   * is, with `Sec-Purpose: prefetch`, and kept, whole, for a navigation
   * that names the number this answers in `HtmlNavigationSource.prefetched`
   * — the document that asked, and no other. Its response is used for a
   * navigation to its URL, or to one its `No-Vary-Search` says is the same,
   * once, within five minutes; a navigation while it is on its way waits
   * for it where the URL is its own or the rule's hint says it will be the
   * same. One that fails, or answers other than 2xx, answers nothing.
   */
  prefetch(request: HtmlPrefetchRequest): number {
    const key = ++this._prefetchCount;
    const controller = new AbortController();
    // where a service worker controls the URL, a prefetch of the
    // initiator's own origin goes through it, `Sec-Purpose` and all, and
    // one of another is not made, as Chromium has it (WPT's tentative
    // speculation-rules/prefetch/tentative/service-worker/)
    const controlled = !!this._serviceWorkers?.controls(request.url);
    const own =
      request.initiator !== null &&
      originOf(request.initiator) === originOf(request.url);
    const record: Prefetch = {
      url: request.url.split('#')[0],
      origin: originOf(request.initiator ?? request.url),
      hint: parseNoVarySearch(request.noVarySearchHint ?? null),
      variance: null,
      done: false,
      until: Date.now() + PREFETCH_KEPT_MS,
      throughWorker: controlled,
      response: (controlled && !own
        ? Promise.reject(new NetworkError('A worker holds it.', 'ERR_FAILED'))
        : this.document(request.url, controller.signal, null, {
            initiator: request.initiator,
            serviceWorkers: controlled,
            prefetch: {
              referrer: request.referrer,
              tags: request.tags ?? null,
              nextHop: request.nextHop,
            },
          })
      )
        .then(async (response) => {
          if (response.status < 200 || response.status > 299) return null;
          const chunks: Uint8Array[] = [];
          for await (const chunk of response.body) chunks.push(chunk);
          const bytes = concat(chunks);
          const nvs =
            response.headers?.find(
              ([k]) => k.toLowerCase() === 'no-vary-search',
            )?.[1] ?? null;
          record.variance = parseNoVarySearch(nvs);
          return { response, bytes };
        })
        .catch(() => null)
        .finally(() => {
          record.done = true;
        }),
    };
    this._prefetches.set(key, record);
    void record.response.then((kept) => {
      if (!kept) this._prefetches.delete(key);
    });
    return key;
  }

  /** Whether a prefetch is in, or failed, by its number: a host that tells
   *  a page of its status (`'ready'`, `'failure'`, or `'pending'`). */
  async prefetchStatus(key: number): Promise<'ready' | 'failure'> {
    const record = this._prefetches.get(key);
    if (!record) return 'failure';
    return (await record.response) ? 'ready' : 'failure';
  }

  /** The prefetch among `keys` that answers a navigation to `url`, taken
   *  (HTML's "find a matching complete prefetch record" and its waiting
   *  counterpart): its own URL first, then what its `No-Vary-Search` says
   *  is the same, waiting for one still on its way where its URL or its
   *  hint says it may be. */
  private async _takePrefetched(
    url: string,
    keys: readonly number[],
    /** A worker controls the URL: a prefetch that went past it is none. */
    controlled = false,
  ): Promise<DocumentResponse | null> {
    const at = url.split('#')[0];
    const now = Date.now();
    const began = timingNow();
    const live: [number, Prefetch][] = [];
    for (const key of keys) {
      const record = this._prefetches.get(key);
      if (!record || (controlled && !record.throughWorker)) continue;
      if (record.until < now) {
        this._prefetches.delete(key);
        continue;
      }
      live.push([key, record]);
    }
    const fits = (record: Prefetch): boolean =>
      record.url === at ||
      (!!record.variance && sameModuloSearch(record.url, at, record.variance));
    // what is in first, then what is on its way and may be the one
    const order = [
      ...live.filter(([, r]) => r.done && fits(r)),
      ...live.filter(
        ([, r]) =>
          !r.done && (r.url === at || sameModuloSearch(r.url, at, r.hint)),
      ),
    ];
    for (const [key, record] of order) {
      const kept = await record.response;
      if (!kept || !fits(record) || !this._prefetches.has(key)) continue;
      this._prefetches.delete(key);
      const { response, bytes } = kept;
      return {
        ...response,
        // at the address navigated to, which `No-Vary-Search` may have
        // said is the prefetch's under another query, where no redirect
        // took it elsewhere
        url: response.redirected ? response.url : at,
        body: once(bytes),
        whole: once(bytes),
        hold: undefined,
        prefetched: true,
        ...(response.timing && { timing: clockFrom(response.timing, began) }),
      };
    }
    return null;
  }

  /**
   * A document a service worker answered with. It is at the address that was
   * asked for, whatever URL the response was made from, which is how an
   * application's shell answers every route of it; a redirect the worker
   * handed back is followed as a server's is.
   */
  private async _fromWorker(
    response: FetchResponse,
    url: string,
    signal: AbortSignalLike,
    options: Parameters<HtmlNetwork['document']>[3],
  ): Promise<DocumentResponse> {
    const header = (name: string): string | null =>
      response.headers.find(([k]) => k.toLowerCase() === name)?.[1] ?? null;
    // a redirect it answered with, an opaque one its own `fetch` saw among
    // them, is followed from where it was (Fetch 4.4, a navigation's manual
    // redirect)
    const opaque = response.type === 'opaqueredirect';
    const status = opaque ? (response.redirectStatus ?? 0) : response.status;
    if (status >= 300 && status < 400) {
      const location = opaque ? response.location : header('location');
      if (location) {
        const moved = await this.document(
          new URL(location, response.url || url).href,
          signal,
          null,
          options,
        );
        return { ...moved, redirected: true };
      }
    }
    const { type, charset } = contentType(header('content-type'));
    const chunks =
      response.chunks ??
      once(response.bytes ?? new TextEncoder().encode(response.body ?? ''));
    return {
      url: response.redirected ? response.url : url,
      redirected: response.redirected,
      status: response.status,
      type,
      charset,
      disposition: header('content-disposition'),
      size: Number(header('content-length')) || null,
      headers: response.headers,
      body: chunks,
      whole: chunks,
    };
  }

  /**
   * What a page asked to have saved, as it arrives, for a host to write:
   * from the bytes a page already has, or through the network as a document
   * is, with the page's cookies. A document's limit is no limit here.
   */
  async download(
    request: HtmlDownloadRequest,
    signal: AbortSignalLike,
    from: string | null = null,
  ): Promise<HtmlDownloadSource> {
    if (request.bytes) {
      const type = request.type ?? '';
      return {
        url: request.url,
        filename: downloadName(request.url, request.filename, null, type),
        type,
        size: request.bytes.length,
        body: once(request.bytes),
      };
    }
    const response = await this.document(request.url, signal, null, {
      initiator: from,
      referrer: request.referrer,
      referrerPolicy: request.referrerPolicy,
    });
    return downloadSource(response, request.filename);
  }

  /**
   * A page's `fetch`: any method, its headers and body, and the response's
   * status, headers and body, whatever the status — a 404 is an answer. Not
   * cached, and over HTTP alone. The caller has kept it to the page's
   * origin; this keeps the browser's own headers on it.
   */
  async request(
    request: {
      url: string;
      method: string;
      headers: [string, string][];
      body: string | null;
      bytes?: Uint8Array;
      stream?: boolean;
      streamedBody?: boolean;
      /** Whose cookies it carries (Fetch, credentials mode). Default
       *  `same-origin`, a page's `fetch`'s. */
      credentials?: 'omit' | 'same-origin' | 'include';
      /** The document it is made from, where that is not `page`: a
       *  frame's (`FetchRequest.client`). */
      client?: string;
      /** A redirect answered as it is (`FetchRequest.redirect`). */
      redirect?: 'follow' | 'error' | 'manual';
      /** An `Origin` of `null` (`FetchRequest.opaqueOrigin`). */
      opaqueOrigin?: boolean;
      /** The address whose site is its site for cookies, where `page` is
       *  not it (`FetchRequest.site`). */
      site?: string;
      /** `FetchRequest.crossAncestor`. */
      crossAncestor?: boolean;
      /** Whether its document has storage access
       *  (`FetchRequest.storageAccess`). */
      storageAccess?: boolean;
      /** The jar its cookies are in, in place of the network's
       *  (`FetchRequest.cookiePartition`). */
      cookiePartition?: CookiePartition;
      /** A shared worker's that has only `SameSite=None` cookies
       *  (`FetchRequest.sameSiteCookies`). */
      sameSiteCookies?: 'none';
      /** What `Sec-Fetch-*` says of it (`FetchRequest.mode` and the rest). */
      mode?: FetchMode;
      destination?: string;
      through?: string[];
      user?: boolean;
      origin?: string;
      /** Its cache mode (`FetchRequest.cache`). */
      cache?: string;
      /** Its `Referer`, worked out (`FetchRequest.referrer`): null for none,
       *  absent for the client's under the default policy. */
      referrer?: string | null;
      /** The policy it is worked out under, which a redirect followed here
       *  works it out again under (`FetchRequest.referrerPolicy`). */
      referrerPolicy?: string;
      /** Where a redirect is followed to (`FetchRequest.nextHop`). */
      nextHop?: FetchRequest['nextHop'];
      /** The client hints it carries (`FetchRequest.clientHints`). */
      clientHints?: FetchRequest['clientHints'];
      /** The revalidation a stale response's `stale-while-revalidate` set
       *  going behind it: the server is asked, whatever is kept. */
      revalidating?: boolean;
    },
    page: string,
    signal: AbortSignalLike,
  ): Promise<{
    url: string;
    status: number;
    statusText: string;
    redirected: boolean;
    headers: [string, string][];
    charset: string | null;
    bytes: Uint8Array;
    /** The body as it arrives, where the request asked for it so; `bytes`
     *  is then empty. */
    chunks?: AsyncIterable<Uint8Array>;
    /** Where it was answered from, where that is a cache
     *  (`FetchResponse.cached`). */
    cached?: 'memory' | 'disk' | 'revalidated';
    /** When its first informational response came
     *  (`FetchResponse.interimAt`). */
    interimAt?: number;
  }> {
    const scheme = schemeOf(request.url);
    if (scheme !== 'http' && scheme !== 'https') {
      throw new NetworkError(
        `A script cannot fetch ${scheme}: URLs.`,
        'ERR_FAILED',
      );
    }
    const headers: Record<string, string> = {};
    const caseGiven = new Map<string, string>();
    for (const [name, value] of request.headers) {
      // what a browser sets itself, and a page may not (Fetch 2.2.2); a
      // `User-Agent` is the page's to set
      if (
        /^(host|origin|referer|cookie|content-length|connection)$/i.test(name)
      ) {
        continue;
      }
      headers[name.toLowerCase()] = value;
      if (!caseGiven.has(name.toLowerCase())) {
        caseGiven.set(name.toLowerCase(), name);
      }
    }
    (headers as { [HEADER_CASE]?: Map<string, string> })[HEADER_CASE] =
      caseGiven;
    headers['user-agent'] ??= this._userAgent;
    if (this._gpc) headers['sec-gpc'] = '1';
    headers['accept-language'] ??= this._language;
    headers.accept ??= '*/*';
    // a frame's request is the frame's, and its site for cookies the page's
    const client = request.client ?? page;
    // the method as the page normalized it: `patch` is not `PATCH`
    // (Fetch 2.2.1), and only the six standard names were upper-cased
    const method = request.method;
    // what the host worked out for this hop, or the client's under the
    // policy it names, else the default one
    const referrerPolicy = referrerPolicyOf(request.referrerPolicy);
    const origin = requestOrigin(request, client, referrerPolicy);
    if (origin !== null) headers.origin = origin;
    const bodiless = /^(GET|HEAD)$/i.test(method);
    const referrer =
      request.referrer !== undefined
        ? request.referrer
        : determineReferrer(client, request.url, referrerPolicy);
    if (referrer) headers.referer = referrer;
    Object.assign(headers, request.clientHints?.(request.url));
    // what the HTTP cache may do with it (Fetch 4.6, "HTTP-network-or-cache
    // fetch"): a page that asks a server itself whether what it has holds
    // is answered by the server
    let cache = request.cache ?? 'default';
    if (cache === 'default' && CONDITIONAL.some((name) => name in headers)) {
      cache = 'no-store';
    }
    if (cache === 'no-cache' && !('cache-control' in headers)) {
      headers['cache-control'] = 'max-age=0';
    }
    if (cache === 'no-store' || cache === 'reload') {
      headers.pragma ??= 'no-cache';
      headers['cache-control'] ??= 'no-cache';
    }
    // the wait for an answer is bounded, and its body is not: a page reads
    // a stream of events, or a model's reply, for as long as it goes on
    const timer = new AbortController();
    let timeout: unknown = null;
    this._log('fetch', method, request.url);
    // text goes as its bytes: handed to the runtime as a string, it would
    // be sent with a `Content-Type: text/plain` the page never asked for
    // (Fetch 5, "extract a body" gives a buffer none)
    const given = bodiless
      ? undefined
      : (request.bytes ?? request.body ?? undefined);
    const body =
      typeof given === 'string' ? new TextEncoder().encode(given) : given;
    const id = this._begin(
      'fetch',
      request.url,
      method,
      headers,
      given ?? null,
      client,
    );
    // a GET's answer may be one kept from before, and may be kept for later
    // (RFC 9111): under the site of the page, as `load` keeps a resource
    const caching = method === 'GET';
    // what was answered to a request with cookies is no answer to one
    // without, and the other way round, as Chrome keeps them apart
    const key =
      this._cacheKey(request.url, page) +
      (request.opaqueOrigin ? ' opaque' : '') +
      (request.credentials === 'omit' ? ' anonymous' : '');
    const asked = cacheControl(headers['cache-control'] ?? null);
    // the key its URL has with no query, where a response kept with a
    // `No-Vary-Search` is listed (`_searchVariants`)
    const searchless =
      this._cacheKey(request.url.replace(/\?[^#]*/, ''), page) +
      (request.opaqueOrigin ? ' opaque' : '') +
      (request.credentials === 'omit' ? ' anonymous' : '');
    const mayAnswer = caching && cache !== 'no-store' && cache !== 'reload';
    if (mayAnswer) await this._arrived(key, signal);
    let kept = mayAnswer
      ? ((await this._pageStored(key, headers)) ??
        (await this._pageVariant(searchless, key, request.url, headers)))
      : null;
    const now = Date.now();
    const servable =
      kept &&
      (cache === 'force-cache' ||
        cache === 'only-if-cached' ||
        (cache === 'default' && freshFor(kept, now, headers)));
    if (kept && servable && headers.range === undefined) {
      this._dictionaries.registerKept(request.url, kept, headers);
      return this._fromCache(id, request, kept, 'disk');
    }
    if (headers.range !== undefined) {
      // one range of a complete response kept is answered from it, as a
      // 206 of those bytes (RFC 9111, 3.3), as Chrome answers it; anything
      // else a range asks of what is kept — a response stale, partial, or a
      // range it cannot satisfy — goes to the server, and what is kept is
      // neither revalidated nor changed by its answer
      const range =
        kept && servable && kept.status === 200
          ? byteRange(headers.range, kept.bytes.length)
          : null;
      if (kept && range) {
        return this._fromCache(id, request, rangeOfKept(kept, range), 'disk');
      }
      kept = null;
    }
    if (
      kept &&
      cache === 'default' &&
      !request.revalidating &&
      revalidatesBehind(kept, now, headers)
    ) {
      // stale, inside its `stale-while-revalidate`: it answers, and the
      // server is asked about it behind it, once at a time (RFC 5861, 3)
      if (!this._revalidating.has(key)) {
        this._revalidating.add(key);
        void this.request(
          { ...request, revalidating: true, stream: false },
          page,
          new AbortController().signal,
        )
          .catch(() => {})
          .finally(() => this._revalidating.delete(key));
      }
      this._dictionaries.registerKept(request.url, kept, headers);
      return this._fromCache(id, request, kept, 'disk');
    }
    if (caching && cache === 'only-if-cached') {
      this._failed(id, 'only-if-cached');
      throw new TypeError('Failed to fetch: nothing kept for only-if-cached.');
    }
    if (caching && asked.has('only-if-cached')) {
      // a request that says it takes only what is kept, and nothing is
      // (RFC 9111, 5.2.1.7)
      return this._fromCache(
        id,
        request,
        {
          requestTime: now,
          responseTime: now,
          status: 504,
          headers: [],
          vary: [],
          bytes: new Uint8Array(0),
        },
        'memory',
      );
    }
    // a stale one is asked about by its validators, where the page asked
    // nothing of the kind itself
    const validators = kept && conditionalHeaders(kept);
    const sent = validators ? { ...headers, ...validators } : headers;
    const requestTime = Date.now();
    /** Its hops here, of which the page is told when the last one's first
     *  informational response came. */
    const clock: ResourceClock = { start: timingNow(), hops: [] };
    let response: ResponseLike;
    try {
      response = await this._paced(request.url, signal, () => {
        this._sent(id);
        // counted from here, as it goes: one waiting for a slot behind the
        // six its host has on their way is waiting on no server, and
        // vscode.dev's service worker, caching 2,194 files from one host in
        // one `addAll`, had its 620th given up before it was ever sent
        timeout = stallClock.arm(
          () =>
            timer.abort(
              new DOMException(
                'The operation was aborted due to timeout',
                'TimeoutError',
              ),
            ),
          this._timeout,
        );
        return this._exchange(
          request.url,
          {
            method,
            headers: sent,
            body,
            // a page's stream, which nothing sends again
            ...(body !== undefined && request.streamedBody
              ? { streamedBody: true }
              : {}),
            signal: AbortSignal.any([signal, timer.signal]),
            clock,
          },
          {
            credentials: request.credentials ?? 'same-origin',
            origin: request.opaqueOrigin ? 'null' : originOf(client),
            // no document of no origin is same-site with anything, and a
            // top-level `about:blank`'s site is its creator's, which the host
            // says (`FetchRequest.site`)
            site: request.opaqueOrigin ? null : (request.site ?? page),
            crossAncestor: request.crossAncestor,
            topLevel: false,
            initiator: null,
            // a frame's navigation is same-site only where what started it is
            // too (6265bis 5.2.1, HTML's "initiator")
            ...((request.sameSiteCookies === 'none' ||
              (request.mode === 'navigate' &&
                this._otherSites(request, client))) && { crossSite: true }),
            ...(request.storageAccess && !request.opaqueOrigin
              ? {
                  storageAccess:
                    request.mode === 'navigate'
                      ? originOf(request.url)
                      : originOf(client),
                }
              : {}),
          },
          request.redirect === 'manual',
          null,
          null,
          {
            mode: request.mode ?? 'cors',
            destination: request.destination ?? '',
            origin:
              request.origin ??
              (request.opaqueOrigin ? 'null' : originOf(client)),
            ...(request.through?.length ? { through: request.through } : {}),
            ...(request.user ? { user: true } : {}),
            // worked out again at each redirect followed here, where the
            // request says the policy its referrer is made under
            ...(request.referrerPolicy !== undefined
              ? { referrer, referrerPolicy }
              : {}),
            ...(request.clientHints && { hints: request.clientHints }),
            ...(request.cookiePartition && {
              jar: request.cookiePartition.jar as CookieJar,
            }),
          },
          request.nextHop ?? null,
        );
      });
    } catch (error) {
      this._failed(id, error);
      throw error;
    } finally {
      if (timeout !== null) stallClock.disarm(timeout);
    }
    const responseTime = Date.now();
    const interimAt = clock.hops.at(-1)?.interimAt;
    const entries = [...response.headers.entries()];
    // an unsafe method that worked leaves what was kept of its URL, and of
    // the URLs its answer names on its origin, stale (RFC 9111, 4.4)
    if (
      !SAFE_METHODS.has(method.toUpperCase()) &&
      response.status >= 200 &&
      response.status < 400
    ) {
      await this._invalidate(request.url, entries, page, request.opaqueOrigin);
    }
    if (kept && validators && response.status === 304) {
      // still what was kept, with what the 304 says of it now (4.3.4)
      response.body
        ?.getReader()
        .cancel()
        .catch(() => {});
      const head = freshened(kept, entries, requestTime, responseTime);
      await this._pageKeep((store) => store.refresh(key, head));
      return this._fromCache(
        id,
        request,
        { ...head, bytes: kept.bytes },
        'revalidated',
      );
    }
    this._responded(id, response, request.url);
    const { charset } = contentType(response.headers.get('content-type'));
    const answer = {
      url: response.url || request.url,
      status: response.status,
      statusText: response.statusText,
      redirected: response.redirected,
      headers: entries,
      charset,
      ...(interimAt !== undefined && { interimAt }),
    };
    // whether what comes may be kept: a GET's own answer, where neither the
    // page nor its cache mode said not to
    const keep =
      caching &&
      cache !== 'no-store' &&
      !asked.has('no-store') &&
      !response.redirected &&
      cachedResponse(
        {
          status: response.status,
          statusText: response.statusText,
          headers: entries,
          bytes: new Uint8Array(0),
          requestTime,
          responseTime,
        },
        headers,
      ) !== null;
    const store = (bytes: Uint8Array): void => {
      const response = cachedResponse(
        {
          status: answer.status,
          statusText: answer.statusText,
          headers: entries,
          bytes,
          requestTime,
          responseTime,
        },
        headers,
      );
      if (!response) return;
      void this._pageKeep((store) => store.put(key, response));
      // listed under its URL with no query where it says what of the query
      // does not vary it (HTML's "URL search variance")
      if (headerOf(entries, 'no-vary-search') !== null) {
        let variants = this._searchVariants.get(searchless);
        if (!variants) {
          variants = new Map();
          this._searchVariants.set(searchless, variants);
        }
        variants.delete(key);
        variants.set(key, request.url);
        // the latest few, as a browser keeps a handful of variants a URL
        while (variants.size > SEARCH_VARIANTS) {
          variants.delete(variants.keys().next().value as string);
        }
      }
    };
    // a body of nothing is kept as it comes: a page reads none of a 204's
    const empty = response.body === null || NULL_BODY.has(response.status);
    if (keep && empty) store(new Uint8Array(0));
    // nor is a redirect's, which its follower lets go: one that may be kept
    // is read whole here first, as small as it is
    if (request.stream && !(keep && !empty && REDIRECTS.has(response.status))) {
      const body = this._observed(id, bodyChunks(response));
      if (!keep || empty) {
        return { ...answer, bytes: new Uint8Array(0), chunks: body };
      }
      const going = keptAsItGoes(body, this._resourceLimit, store);
      const length = Number(headerOf(entries, 'content-length') ?? NaN);
      if (length > READ_AHEAD) {
        return { ...answer, bytes: new Uint8Array(0), chunks: going };
      }
      // a small one, or one that does not say, is kept though the page reads none of it: a page that
      // asks twice and looks at the headers alone is answered from the
      // cache the second time (WPT's accept-ch/cache-revalidation)
      const { chunks, over } = readAhead(going);
      this._arriving.set(key, over);
      void over.then(() => {
        if (this._arriving.get(key) === over) this._arriving.delete(key);
      });
      return { ...answer, bytes: new Uint8Array(0), chunks };
    }
    const chunks: Uint8Array[] = [];
    for await (const chunk of this._observed(
      id,
      bodyOf(response, this._resourceLimit),
    )) {
      chunks.push(chunk);
    }
    const bytes = concat(chunks);
    if (keep && !empty) store(bytes);
    return request.stream
      ? { ...answer, bytes: new Uint8Array(0), chunks: once(bytes) }
      : { ...answer, bytes };
  }

  /**
   * An `onResource` for the document at `page`: each image, stylesheet,
   * font and script it asks for through this network, under the rules at
   * the top, and handed back as `<Html>` takes it (`resourceResult`). A
   * `<video>`'s source, and an `<audio>`'s, is handed to the platform's
   * player where `video` says there is one (`videoSource`), and declined
   * where not. `signal` stops what the document asked for, for a host that
   * lets it go.
   */
  resources(
    page: string,
    options: {
      signal?: AbortSignalLike;
      video?: boolean;
      /** What the platform's player says of a source's `type`, its codecs
       *  counted (`videoSource`): core's `canPlayMediaType`. */
      canPlayType?: PlatformPlays;
    } = {},
  ): (request: ResourceRequest) => Promise<ResourceResult | null> | null {
    return (request) => {
      if (request.kind === 'video' || request.kind === 'audio') {
        const src = options.video
          ? videoSource(request.url, request.type, page, options.canPlayType)
          : null;
        if (!src) return null;
        const kind = request.kind;
        return this.playerUrl(src, page, kind).then((at) =>
          kind === 'audio'
            ? { kind: 'audio', src: at }
            : { kind: 'video', src: at },
        );
      }
      const kind = request.kind;
      const module =
        kind === 'script' && isValueModule(request.type)
          ? request.type
          : undefined;
      return this.resource(
        request.url,
        kind,
        page,
        options.signal,
        request.cors,
        module,
        request,
      ).then((fetched) => {
        if (!fetched) return null;
        // only an `<object>` or an `<embed>` holds a document
        const sniffed = !FRAMES_DOCUMENTS.has(request.element.name);
        // and a response CORB keeps from a page is no image of it
        if (
          sniffed &&
          kind === 'image' &&
          corbBlocks(fetched, page, !!request.cors)
        ) {
          // a broken image, as one that failed to load
          return null;
        }
        const result = resourceResult(
          fetched,
          kind,
          request.quirks ? page : null,
          sniffed,
          !!request.markup,
          // a sheet's request says nothing of CORS: its link's `crossorigin`
          // is its mode (HTML 4.6.7.4)
          !!request.cors ||
            (kind === 'stylesheet' &&
              request.element.attribs.crossorigin !== undefined),
        );
        // what a `<style>` imports that is no sheet by its type is one with
        // no rules, and the element loads all the same, as Blink has it
        // (WPT's style-load-after-mutate)
        return !result &&
          kind === 'stylesheet' &&
          request.element.name === 'style'
          ? { kind, text: '' }
          : result;
      });
    };
  }

  /**
   * The `fetch` a page's scripts make their requests through, for the
   * document at `page` (`<Html scripts={{ fetch }}>`): a page's `fetch` and
   * `XMLHttpRequest`, a frame's document, a worker's script. The engine
   * keeps a page to what its origin and CORS let it read; this sends the
   * request as the page's, with its `Origin` and `Referer`.
   */
  fetcher(
    page: string,
  ): (
    request: FetchRequest,
    signal: AbortSignalLike,
  ) => Promise<FetchResponse> {
    return async (request, signal) => {
      const { charset, ...answer } = await this.request(request, page, signal);
      if (answer.chunks) {
        const { bytes: _none, ...streamed } = answer;
        return { ...streamed, body: '' };
      }
      await readyFor(charset);
      return { ...answer, body: decodeText(answer.bytes, charset) };
    };
  }

  /**
   * A document, all of it, as text: where the address ended up after
   * redirects, its status, its type and the name of the encoding it was
   * decoded from (`sniffEncoding`). What a host that shows one page hands
   * `<Html source baseUrl charset>`; one that wants
   * a page to appear as it arrives streams it from `document`. Throws a
   * `NetworkError` where there is no response at all; an HTTP error is a
   * response, and its page is answered.
   */
  async html(
    url: string,
    options: {
      signal?: AbortSignalLike;
      post?: PostData | null;
      /** The document that sent the window there, and whether a user's
       *  activation is behind it (`HtmlNavigationSource`): absent, the
       *  browser's own navigation. */
      source?: HtmlNavigationSource | null;
      /** Asked of the response as its head arrives: true gives it up, the
       *  rest of it never read, and throws a `NetworkError`. A window that may
       *  save nothing (`HtmlPopup.downloads`) refuses what is to be saved. */
      refuse?: (response: DocumentResponse) => boolean;
      /** Where it will be shown, for the client hints that say. */
      viewport?: HtmlClientHintValues['viewport'];
    } = {},
  ): Promise<{
    url: string;
    status: number;
    type: string;
    charset: string;
    source: string;
    headers: [string, string][];
    redirects: HtmlDocumentHop[];
    /** It came from a prefetch (`HtmlScripts.prefetched`). */
    prefetched: boolean;
    /** What its fetch was timed at (`HtmlScripts.navigationTiming`). */
    timing?: ResourceClock;
    /** Its navigation's Early Hints (`HtmlScripts.earlyHints`). */
    earlyHints?: [string, string][];
  }> {
    const refused = options.refuse ? new AbortController() : null;
    const signal =
      options.signal && refused
        ? AbortSignal.any([options.signal, refused.signal])
        : (options.signal ?? refused?.signal ?? new AbortController().signal);
    const from = options.source;
    const response = await this.document(url, signal, options.post ?? null, {
      viewport: options.viewport,
      ...(from && {
        initiator: from.origin,
        user: from.user,
        prefetched: from.prefetched,
        referrer: from.referrer,
        referrerPolicy: from.referrerPolicy,
        reload: from.reload,
        ...(from.blob && { blob: from.blob }),
      }),
    });
    if (refused && options.refuse!(response)) {
      refused.abort();
      throw new NetworkError(`${response.url} was refused.`, 'ERR_ABORTED');
    }
    const chunks: Uint8Array[] = [];
    for await (const chunk of response.body) chunks.push(chunk);
    const bytes = concat(chunks);
    const charset = isXmlType(response.type)
      ? sniffXmlEncoding(bytes, response.charset)
      : await sniffDocumentEncoding(
          bytes,
          response.charset,
          null,
          response.url,
        );
    await readyFor(charset);
    return {
      url: response.url,
      status: response.status,
      type: response.type,
      charset,
      source: decodeText(bytes, charset),
      headers: response.headers ?? [],
      redirects: response.redirects ?? [],
      prefetched: response.prefetched === true,
      ...(response.timing && { timing: response.timing }),
      ...(response.earlyHints && { earlyHints: response.earlyHints }),
    };
  }

  private _remember(kept: string, size: number): void {
    const before = this._sizes.get(kept) ?? 0;
    this._sizes.set(kept, size);
    this._bytes += size - before;
    for (const key of this._cache.keys()) {
      if (this._bytes <= this._limit) break;
      // one still on its way has no size yet, and is not what fills this
      if (key === kept || !this._sizes.has(key)) continue;
      this._bytes -= this._sizes.get(key) ?? 0;
      this._sizes.delete(key);
      this._cache.delete(key);
    }
  }

  /** Run a request when its host has a slot: six at a time a host, twenty
   *  four in all. A request whose page went away before it started is not
   *  made, and fails with the page's reason. */
  private _paced<T>(
    url: string,
    signal: AbortSignalLike | undefined,
    run: () => Promise<T>,
  ): Promise<T> {
    const host = hostOf(url);
    return new Promise<T>((resolve, reject) => {
      const start = (): void => {
        if (signal?.aborted) {
          reject(signal.reason);
          this._next();
          return;
        }
        this._running += 1;
        this._perHost.set(host, (this._perHost.get(host) ?? 0) + 1);
        run()
          .then(resolve, reject)
          .finally(() => {
            this._running -= 1;
            this._perHost.set(host, (this._perHost.get(host) ?? 1) - 1);
            this._next();
          });
      };
      this._queue.push({ host, start });
      this._next();
    });
  }

  private _next(): void {
    for (let i = 0; i < this._queue.length && this._running < 24;) {
      const item = this._queue[i];
      if ((this._perHost.get(item.host) ?? 0) >= 6) {
        i += 1;
        continue;
      }
      this._queue.splice(i, 1);
      item.start();
    }
  }

  /** A resource, asked for again once when the connection failed rather
   *  than the server: a reset, a timeout, a refused socket. */
  private async _fetch(
    url: string,
    options: {
      headers: Record<string, string>;
      limit: number;
      page: string;
      id: number;
      cors?: ResourceCors;
      opaque?: boolean;
      metadata?: FetchMetadata;
      nextHop?: FetchRequest['nextHop'];
      clock?: ResourceClock;
    },
  ): Promise<Answer> {
    try {
      return await this._fetchOnce(url, options);
    } catch (error) {
      if (!transient(error)) throw error;
      this._log('retrying', url);
      await new Promise((resolve) => setTimeout(resolve, 250));
      return this._fetchOnce(url, options);
    }
  }

  private async _fetchOnce(
    url: string,
    options: {
      headers: Record<string, string>;
      limit: number;
      page: string;
      id: number;
      cors?: ResourceCors;
      opaque?: boolean;
      metadata?: FetchMetadata;
      nextHop?: FetchRequest['nextHop'];
      clock?: ResourceClock;
    },
  ): Promise<Answer> {
    const stall = stallTimer(this._timeout);
    const id = options.id;
    try {
      const requestTime = Date.now();
      this._sent(id);
      // a page's subresource carries its cookies, as a browser's `no-cors`
      // request does (credentials mode `include`); one asked for by CORS, as
      // a module is, only as far as it says, at every hop of its way
      const { cors } = options;
      // and under a `credentialless` embedder policy a `no-cors` one only
      // while it has not left the page's origin, as `same-origin` has it
      const credentials =
        cors?.mode === 'anonymous' ||
        (!cors && options.metadata?.credentialless)
          ? 'same-origin'
          : 'include';
      const hops: HtmlDocumentHop[] = [];
      const response = await this._exchange(
        url,
        {
          method: 'GET',
          headers: options.headers,
          signal: stall.signal,
          ...(options.clock ? { clock: options.clock } : {}),
        },
        {
          credentials,
          // a document of no origin is same-site with nothing
          origin: options.opaque
            ? 'null'
            : (cors?.origin ?? originOf(options.page)),
          site: options.opaque ? null : options.page,
          topLevel: false,
          initiator: null,
        },
        false,
        // the way it came, which a CORS request reads its tainting from and
        // a canvas an image is drawn on is tainted by (`resourceResult`)
        hops,
        cors ? { origin: cors.origin, credentials } : null,
        options.metadata ?? null,
        options.nextHop ?? null,
        true,
      );
      const responseTime = Date.now();
      this._responded(id, response, url);
      stall.progress();
      const { type, charset } = contentType(
        response.headers.get('content-type'),
      );
      const chunks: Uint8Array[] = [];
      for await (const chunk of bodyOf(response, options.limit)) {
        stall.progress();
        chunks.push(chunk);
        if (id) this._tell({ type: 'data', id, chunk, time: Date.now() });
      }
      if (id) this._tell({ type: 'end', id, time: Date.now() });
      const bytes = concat(chunks);
      if (options.clock) {
        options.clock.end = timingNow();
        options.clock.bytes = bytes.length;
      }
      return {
        fetched: {
          url: response.url || url,
          status: response.status,
          type,
          charset,
          bytes,
          headers: [...response.headers.entries()],
          ...(hops.length && { through: hops.map((hop) => hop.url) }),
        },
        redirected: response.redirected,
        headers: [...response.headers.entries()],
        requestTime,
        responseTime,
      };
    } finally {
      stall.stop();
    }
  }
}

/** Whether a failed fetch failed on the way to the server, and may go
 *  through a second time. */
function transient(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string; errors?: unknown[] } })
    ?.cause;
  const code = cause?.code ?? '';
  return (
    code === 'ETIMEDOUT' ||
    code === 'ECONNRESET' ||
    code === 'ECONNREFUSED' ||
    code === 'UND_ERR_SOCKET' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    Array.isArray(cause?.errors)
  );
}

/** A response's `Set-Cookie` fields, each apart, read as UTF-8. */
function setCookies(headers: ResponseLike['headers']): string[] {
  const fields = headers.getSetCookie
    ? headers.getSetCookie()
    : splitSetCookie(headers.get('set-cookie'));
  return fields.map(utf8Field);
}

/** A field's text as the UTF-8 bytes it is sent in, a byte a character,
 *  which is what `fetch` takes a header's value as. */
function utf8Bytes(field: string): string {
  if (!/[^\x00-\x7f]/.test(field)) return field;
  let out = '';
  for (const byte of new TextEncoder().encode(field)) {
    out += String.fromCharCode(byte);
  }
  return out;
}

/** A header field as the bytes it came in, which `fetch` hands over a
 *  byte a character, read as UTF-8 where they are, as a browser reads a
 *  cookie's name and value (RFC 6265bis, 5.6: a user agent stores them as
 *  their octets, and `document.cookie` is their UTF-8 decoding). Bytes
 *  that are no UTF-8 are left as they came. */
function utf8Field(field: string): string {
  let high = false;
  for (let i = 0; i < field.length; i += 1) {
    const code = field.charCodeAt(i);
    if (code > 0xff) return field;
    if (code > 0x7f) high = true;
  }
  if (!high) return field;
  const bytes = new Uint8Array(field.length);
  for (let i = 0; i < field.length; i += 1) bytes[i] = field.charCodeAt(i);
  try {
    // a byte order mark a field starts with is the name's first character,
    // which a decoder takes off unless told to keep it
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    return field;
  }
}

/** `Set-Cookie` fields joined with commas, apart: an `Expires` date has a
 *  comma of its own, so a comma followed by what starts a cookie's name
 *  and its `=` is what starts another. */
function splitSetCookie(joined: string | null | undefined): string[] {
  return joined ? joined.split(/,(?=\s*[^;,=\s]+=)/) : [];
}

// --- WebSockets --------------------------------------------------------------

/** The slice of the runtime's `WebSocket` read here: the WHATWG API, and
 *  the `{ protocols, headers }` its constructor takes in Node's undici and
 *  in Bun, which a browser's does not. */
interface RuntimeWebSocket {
  readonly readyState: number;
  binaryType: string;
  readonly protocol: string;
  readonly extensions: string;
  readonly bufferedAmount: number;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: { message?: unknown; error?: unknown }) => void) | null;
  onclose:
    | ((event: { code: number; reason: string; wasClean: boolean }) => void)
    | null;
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
}
type RuntimeWebSocketClass = new (
  url: string,
  init: { protocols: string[]; headers: Record<string, string> },
) => RuntimeWebSocket;

/** What undici said each socket's opening handshake was answered with
 *  (`undici:websocket:open`, from Node 24), by the socket. */
let handshakes: WeakMap<object, Record<string, unknown>> | null = null;
let watchingHandshakes: Promise<void> | null = null;
function watchHandshakes(): Promise<void> {
  return (watchingHandshakes ??= nodeModule<{
    subscribe?(name: string, fn: (message: unknown) => void): void;
  }>('diagnostics_channel').then(
    (channels) => {
      const kept = (handshakes = new WeakMap());
      channels.subscribe?.('undici:websocket:open', (message) => {
        const m = message as {
          websocket?: object;
          handshakeResponse?: { headers?: Record<string, unknown> };
        };
        const headers = m?.handshakeResponse?.headers;
        if (m?.websocket && headers) kept.set(m.websocket, headers);
      });
    },
    () => {},
  ));
}

/** How long a socket waits for the handshake before it to the same host and
 *  port. A server that never answers holds its own socket, which has no
 *  bound here, and not every socket after it. */
const HANDSHAKE_TURN_MS = 30000;

/**
 * A place in the line of opening handshakes to `url`'s host and port (RFC
 * 6455, 4.1, step 2): `ready` settles when the one before is done, and
 * `done` is called once this one is. Keyed by name where the RFC has the
 * address: a name is what the runtime's socket hands over, and two names of
 * one server run side by side, which no server minds.
 */
function socketTurn(
  turns: Map<string, Promise<void>>,
  url: string,
): { ready: Promise<void>; done(): void } {
  const { host } = new URL(url);
  const ready = turns.get(host) ?? Promise.resolve();
  let finish = (): void => {};
  const mine = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const last = ready.then(() => mine);
  turns.set(host, last);
  let timer: unknown = null;
  const done = (): void => {
    if (timer !== null) stallClock.disarm(timer);
    timer = null;
    finish();
  };
  void ready.then(() => {
    timer = stallClock.arm(done, HANDSHAKE_TURN_MS);
  });
  void last.then(() => {
    if (turns.get(host) === last) turns.delete(host);
  });
  return { ready, done };
}

/** A connection over the runtime's `WebSocket`, its events told in the
 *  order they came. */
/**
 * The address space a URL's host resolves into (Local Network Access): a
 * loopback address, a private or link-local one, which is `local`, or any
 * other, which is `public`. Null where it does not resolve, or the runtime
 * cannot ask.
 */
async function addressSpaceOfHost(
  url: string,
): Promise<'local' | 'loopback' | 'public' | null> {
  let host: string;
  try {
    host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  } catch {
    return null;
  }
  let address = host;
  if (!/^[\d.]+$/.test(host) && !host.includes(':')) {
    try {
      // through `dns.lookup`, which is what the runtime's own connections
      // ask, and what a host that maps names of its own patches
      type Lookup = {
        lookup(
          host: string,
          done: (error: unknown, address: string) => void,
        ): void;
      };
      // the module object, whose `lookup` a patch replaces, and not the
      // namespace's binding, which keeps the first one
      const ns = await nodeModule<Lookup & { default?: Lookup }>('dns');
      const dns = ns.default ?? ns;
      address = await new Promise<string>((resolve, reject) =>
        dns.lookup(host, (error, found) =>
          error ? reject(error) : resolve(found),
        ),
      );
    } catch {
      return null;
    }
  }
  return addressSpaceOf(address);
}

/** An IP address's space, IPv4 or IPv6. */
export function addressSpaceOf(
  address: string,
): 'local' | 'loopback' | 'public' {
  const v4 = /^(?:::ffff:)?(\d+)\.(\d+)\.(\d+)\.(\d+)$/i.exec(address);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 127) return 'loopback';
    if (
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return 'local';
    }
    return 'public';
  }
  const v6 = address.toLowerCase();
  if (v6 === '::1') return 'loopback';
  if (/^f[cd]/.test(v6) || /^fe[89ab]/.test(v6)) return 'local';
  return 'public';
}

/** The bytes a string is in UTF-8. */
function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** A runtime's socket in its closing handshake (`readyState`). */
const CLOSING = 2;

function runtimeSocket(
  request: WebSocketConnectRequest,
  events: WebSocketEvents,
  options: {
    userAgent: string;
    gpc: boolean;
    language: string;
    cookies: CookieJar | null;
    site: string | null;
    turns: Map<string, Promise<void>>;
    http2: boolean;
  },
): WebSocketConnectionLike {
  const Native = (globalThis as { WebSocket?: RuntimeWebSocketClass })
    .WebSocket;
  if (typeof Native !== 'function') {
    setTimeout(
      () =>
        events.failed(
          `${request.url} was not opened: this runtime has no WebSocket.`,
        ),
      0,
    );
    return REFUSED_SOCKET;
  }
  const jar = options.cookies;
  const context = {
    http: true,
    sameSite: jar ? jar.sameSite(request.url, options.site) : false,
    method: 'GET',
    top: options.site,
    // a document with storage access carries its unpartitioned cookies on
    // a handshake to its own site
    storageAccess:
      !!request.storageAccess &&
      !!jar &&
      request.origin !== 'null' &&
      jar.sameSite(request.url, request.origin),
  };
  const headers: Record<string, string> = {
    origin: request.origin,
    'user-agent': options.userAgent,
    'accept-language': options.language,
    ...(options.gpc && { 'sec-gpc': '1' }),
  };
  const cookie = jar?.header(request.url, context);
  if (cookie) headers.cookie = utf8Bytes(cookie);
  // the URL's credentials are the handshake's (WebSockets, "establish a
  // WebSocket connection": the request's use-URL-credentials flag), as
  // Basic, as a subresource's go, and no part of the URL the runtime is
  // handed
  const credentials = urlCredentials(request.url);
  if (credentials) headers.authorization = basicAuthorization(credentials);
  const address = credentials?.url ?? request.url;

  const turn = socketTurn(options.turns, request.url);
  let ws: RuntimeWebSocket | null = null;
  /** The page has heard it open. */
  let opened = false;
  /** The page has closed it. */
  let closed = false;
  /** What was waiting to go as the server closed, which reads no more of it:
   *  the runtime goes on writing it, and says nothing of it. Such a close is
   *  not clean, and none of this is sent. */
  let cut = 0;
  /** Abandoned before the runtime's socket was made. */
  let abandoned = false;
  let done = false;
  /** What came after `open` and before it was told, which waits for it. */
  let held: (() => void)[] | null = null;
  const inOrder = (fn: () => void): void => {
    if (done) return;
    if (held) held.push(fn);
    else fn();
  };
  const make = (
    open: (url: string, init: object) => RuntimeWebSocket,
  ): void => {
    if (abandoned) {
      turn.done();
      return;
    }
    let socket: RuntimeWebSocket;
    try {
      socket = open(address, { protocols: request.protocols, headers });
    } catch (error) {
      done = true;
      turn.done();
      events.failed(String((error as Error)?.message ?? error));
      return;
    }
    ws = socket;
    socket.binaryType = 'arraybuffer';
    socket.onopen = () => {
      turn.done();
      // undici publishes the handshake's answer just after `open`, and reads
      // what came in the packet with it after that: a close frame there is
      // the server's, and answered as one, before a page that closes as it
      // hears `open` says a word
      held = [];
      setTimeout(() => {
        const answered = handshakes?.get(socket)?.['set-cookie'];
        if (jar && answered) {
          const fields = Array.isArray(answered)
            ? answered.map(String)
            : splitSetCookie(String(answered));
          jar.store(request.url, fields, context);
        }
        const waiting = held ?? [];
        held = null;
        if (done) return;
        opened = true;
        events.open({
          protocol: String(socket.protocol ?? ''),
          extensions: String(socket.extensions ?? ''),
        });
        for (const fn of waiting) {
          if (done) break;
          fn();
        }
      }, 0);
    };
    socket.onmessage = (event) =>
      inOrder(() => {
        const data = event.data;
        if (typeof data === 'string') events.message(data);
        else if (data instanceof ArrayBuffer) {
          events.message(new Uint8Array(data));
        } else if (ArrayBuffer.isView(data)) {
          events.message(
            new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
          );
        }
      });
    // an error is a failed connection, which is all the page hears of it
    // and whatever `close` follows it: Node 22's undici fires none after a
    // refused handshake, and leaves the socket CONNECTING
    socket.onerror = (event) =>
      inOrder(() => {
        done = true;
        turn.done();
        // one that went before the server's close frame, once the page had
        // closed it, is a close and not a clean one: no connection was
        // failed (WebSockets 4, "the WebSocket connection is closed")
        if (closed && opened) {
          events.closed(1006, '', false);
          return;
        }
        const message = event?.message ?? (event?.error as Error)?.message;
        events.failed(message ? String(message) : 'the connection failed.');
      });
    socket.onclose = (event) =>
      inOrder(() => {
        done = true;
        turn.done();
        const code = Number(event?.code ?? 1006);
        // the same of a runtime that says it by its `close` alone, as Node 22
        // does of a connection the server dropped
        if (code === 1006 && !(closed && opened)) {
          events.failed('the connection dropped.');
          return;
        }
        events.closed(
          code,
          String(event?.reason ?? ''),
          event?.wasClean === true && !cut,
        );
      });
  };
  // the handshake's answer is watched for where there is a jar to keep its
  // cookies in, before the first socket is made; and a host the page named
  // an address space for is in that one, or the connection fails (Local
  // Network Access, `targetAddressSpace`)
  const space = request.targetAddressSpace;
  // over TLS, undici's socket where it is here to offer HTTP/2 (RFC 8441),
  // else the runtime's — or what was put on the global in its place
  const h2 =
    options.http2 && /^wss:/i.test(request.url) && webSocketIsRuntimes()
      ? loadHttp2WebSocket()
      : null;
  void Promise.all([
    turn.ready,
    jar && watchHandshakes(),
    space ? addressSpaceOfHost(request.url) : null,
    h2,
  ]).then(([, , found, overH2]) => {
    if (space && found !== space) {
      done = true;
      turn.done();
      events.failed(
        `the host is in the ${found ?? 'unknown'} address space, not the ${space} one the page named.`,
      );
      return;
    }
    make(
      (overH2 as ((url: string, init: object) => RuntimeWebSocket) | null) ??
        ((url, init) =>
          new Native(url, init as ConstructorParameters<typeof Native>[1])),
    );
  });
  return {
    send(data) {
      // one the server has closed drops it with no word: it waits for good
      if (!closed && ws && ws.readyState >= CLOSING) {
        cut += typeof data === 'string' ? utf8Length(data) : data.byteLength;
      }
      ws?.send(data);
    },
    bufferedAmount() {
      const waiting = ws?.bufferedAmount ?? 0;
      if (!closed && waiting && ws!.readyState === CLOSING) cut ||= waiting;
      return cut || waiting;
    },
    close(code, reason) {
      if (!ws) {
        abandoned = true;
        return;
      }
      closed = true;
      try {
        if (code === null) ws.close();
        else ws.close(code, reason);
      } catch {
        // a code the API does not take, 1001 as a document goes: the
        // closing handshake with no status
        ws.close();
      }
    },
  };
}

/** A response as the network answers it after following its redirects:
 *  the last one's, with where it ended and whether it was redirected. */
function answered(
  response: ResponseLike,
  url: string,
  redirected: boolean,
): ResponseLike {
  return {
    url,
    redirected,
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
    body: response.body,
  };
}

/**
 * Whether a response is a stylesheet by its type (HTML 4.2.4, "process the
 * linked resource"; Fetch 3.5, nosniff): `text/css`, or no type at all —
 * one that is no MIME type, `oops`, being none — but under `nosniff`, which
 * takes only `text/css`; and any type where a quirks-mode document asked
 * for a sheet of its own origin (`quirksPage`): where it landed, for one
 * asked for by CORS, and every hop of it for one that was not. A sheet
 * served as anything else is none: Acid3 links a page served as text/html,
 * and its heading went red.
 */
function sheetTypeAllowed(
  fetched: Fetched,
  quirksPage: string | null,
  cors: boolean,
): boolean {
  const type = MIME_TYPE.test(fetched.type) ? fetched.type : '';
  if (type === 'text/css') return true;
  if (determineNosniff(fetched.headers ?? [])) return false;
  if (!type) return true;
  if (!quirksPage) return false;
  const origin = originOf(quirksPage);
  const way = cors ? [fetched.url] : [...(fetched.through ?? []), fetched.url];
  return way.every((url) => originOf(url) === origin);
}

/** A MIME type's essence, as `contentType` lowercases it (MIME Sniffing,
 *  "parse a MIME type"): a type and a subtype of token code points. */
const MIME_TYPE = /^[!#$%&'*+.^_`|~0-9a-z-]+\/[!#$%&'*+.^_`|~0-9a-z-]+$/;

/** What an `<object>` shows as a document of its own, with any XML that is
 *  no drawing: a drawing is an image as well. */
const DOCUMENT_TYPES = /^(?:text\/html|text\/plain)$/;

/** The elements an image request is made for that may hold a document
 *  instead (HTML 4.8.7): an `<img>` or a style's image is sniffed. */
const FRAMES_DOCUMENTS = new Set(['object', 'embed']);

/** The types CORB protects (HTML, JSON and XML but a drawing), which a
 *  response another origin labels so under `nosniff` is no image of a page
 *  that did not ask for it by CORS (CORB; ORB's "opaque-response
 *  safelisted check" for these types). */
function corbProtected(type: string): boolean {
  return (
    type === 'text/html' ||
    type === 'text/json' ||
    type === 'application/json' ||
    /^[^/]+\/[^/]*\+json$/.test(type) ||
    (isXmlType(type) && type !== 'image/svg+xml' && !DASH.test(type))
  );
}

/** A video format's type, which ORB lets through whatever it ends in. */
const DASH = /^application\/dash\+xml$/;

/**
 * Whether CORB keeps a response from the page that asked for it with no
 * CORS (`cors` false): one whose way left the page's origin, served under
 * `nosniff` as a type it protects. Same-origin responses, and those a CORS
 * request let through, are the page's to read already.
 */
export function corbBlocks(
  fetched: Fetched,
  page: string,
  cors: boolean,
): boolean {
  if (cors || !corbProtected(fetched.type)) return false;
  if (!determineNosniff(fetched.headers ?? [])) return false;
  const origin = originOf(page);
  return ![...(fetched.through ?? []), fetched.url].every(
    (url) => originOf(url) === origin,
  );
}

/** Whether a body is markup, which no raster format starts with: a drawing
 *  is an image only under its own type, since an image is sniffed by its
 *  raster signatures alone (MIME Sniffing 6.1). */
/** Whether bytes start as a raster image does, by the signatures MIME
 *  Sniffing gives PNG, JPEG, GIF, WebP and BMP (6.1). */
function startsAsRaster(bytes: Uint8Array): boolean {
  const at = (i: number, ...want: number[]): boolean =>
    want.every((b, k) => bytes[i + k] === b);
  return (
    at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) ||
    at(0, 0xff, 0xd8, 0xff) ||
    at(0, 0x47, 0x49, 0x46, 0x38) ||
    (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) ||
    at(0, 0x42, 0x4d)
  );
}

function startsAsMarkup(bytes: Uint8Array): boolean {
  let i = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  while (
    bytes[i] === 0x20 ||
    bytes[i] === 0x09 ||
    bytes[i] === 0x0a ||
    bytes[i] === 0x0d
  ) {
    i += 1;
  }
  return bytes[i] === 0x3c;
}

/**
 * A fetched subresource as `<Html>` takes it back from `onResource`: a
 * stylesheet's bytes with the charset the server named, a font's bytes, an
 * image's, whatever its format — `<Html>` decodes what core's `<image>`
 * does, and an image it cannot read keeps its box as a declined one does.
 * The page's and the Zen Garden bench's (`scripts/zengarden/`) one
 * conversion.
 */
export function resourceResult(
  fetched: Fetched,
  kind: ResourceKind,
  /** For a sheet a quirks-mode document asked for, the document's address
   *  (`ResourceRequest.quirks`): one of its origin is a sheet whatever its
   *  type. */
  quirksPage: string | null = null,
  /** Whether what is asked for is an image whatever its type says, as an
   *  `<img>`'s and a style's are (HTML 4.8.4.3: an image is sniffed), where
   *  only an `<object>` or an `<embed>` holds a document. */
  sniffed = false,
  /** Whether markup is read as a document whatever its type says, as the
   *  one a `<use>` names an element of is (`ResourceRequest.markup`). */
  markup = false,
  /** Whether it was asked for by CORS. */
  cors = false,
): ResourceResult | null {
  if (kind === 'stylesheet') {
    if (!sheetTypeAllowed(fetched, quirksPage, cors)) return null;
    return {
      kind: 'stylesheet',
      bytes: fetched.bytes,
      charset: fetched.charset ?? undefined,
      url: fetched.url,
      // its `Referrer-Policy`, which what its rules ask for goes under
      headers: fetched.headers,
      // the way it came, which a page reads its rules by
      ...(fetched.through && { redirects: fetched.through }),
    };
  }
  // what says where a font or a script came from, for what CORS lets
  // a page have of it
  const origin = {
    url: fetched.url,
    headers: fetched.headers,
    ...(fetched.through && { redirects: fetched.through }),
  };
  if (kind === 'font') return { kind: 'font', bytes: fetched.bytes, ...origin };
  if (kind === 'script') {
    return {
      kind: 'script',
      bytes: fetched.bytes,
      charset: fetched.charset ?? undefined,
      ...origin,
    };
  }
  // a page or text where an image was asked for is a document, which an
  // `<object>` shows as a frame and not its fallback: Acid3's second object
  // holds a page, and its third a picture it must not show
  // a sniffed image is one only by a raster's signature, or under a
  // drawing's own type: markup served as anything else is a broken image
  if (
    sniffed &&
    !markup &&
    fetched.type !== 'image/svg+xml' &&
    startsAsMarkup(fetched.bytes)
  ) {
    return null;
  }
  if (
    !sniffed &&
    (DOCUMENT_TYPES.test(fetched.type) ||
      (isXmlType(fetched.type) && fetched.type !== 'image/svg+xml'))
  ) {
    return { kind: 'document' };
  }
  // where it came from, which a canvas it is drawn on is tainted by, and
  // the headers a CORS request for it is held to
  return {
    kind: 'image',
    bytes: fetched.bytes,
    url: fetched.url,
    ...(fetched.headers && { headers: fetched.headers }),
    // the way it came, which a canvas is tainted by where it left the
    // page's origin, wherever it ended up
    ...(fetched.through && { redirects: fetched.through }),
  };
}

/**
 * What a secure page may ask an insecure origin for (W3C Mixed Content,
 * Level 2): the URL to ask for, or null for nothing. An image or a video is
 * upgradeable, asked for over `https:` instead, as Chrome does; a
 * stylesheet or a font is blockable, and not asked for at all. So a page
 * served over `https:` that imports Google Fonts over `http:`, as the Zen
 * Garden's older designs do, is drawn in its fallback faces, as it is in a
 * browser. A loopback host is potentially trustworthy (Secure Contexts,
 * 3.2), and an insecure page asks for what it names.
 */
export function mixedContent(
  url: string,
  kind: ResourceKind | 'video',
  page: string,
  /** The element that asks, whose name an `<object>`'s or an `<embed>`'s
   *  image is blockable by. */
  element?: string,
): string | null {
  if (schemeOf(page) !== 'https' || schemeOf(url) !== 'http') return url;
  try {
    const host = new URL(url).hostname;
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host === '[::1]' ||
      /^127\./.test(host)
    ) {
      return url;
    }
  } catch {
    return null;
  }
  return (kind === 'image' && element !== 'object' && element !== 'embed') ||
    kind === 'video'
    ? `https:${url.slice('http:'.length)}`
    : null;
}

/**
 * Containers the platform's player has no reader for — AVFoundation opens
 * MP4 and QuickTime, and neither WebM nor Ogg — so a `<source>` of one is
 * declined and the next asked for, rather than handed to a player that
 * fails on it.
 */
const UNPLAYABLE = new Set([
  'video/webm',
  'video/ogg',
  'audio/webm',
  'audio/ogg',
  'application/ogg',
]);

/** What the platform's player opens, by MIME type: AVFoundation's MP4 and
 *  QuickTime readers, its audio, and HTTP Live Streaming's playlists, which
 *  it plays from their URL as Safari does. */
const PLAYABLE = new Set([
  'video/mp4',
  'video/quicktime',
  'video/x-m4v',
  'video/3gpp',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'application/vnd.apple.mpegurl',
  'application/x-mpegurl',
  'audio/mpegurl',
  'audio/x-mpegurl',
]);

/**
 * Whether the platform's player plays a MIME type, its `codecs` parameter
 * counted: react-x11's `canPlayMediaType(app, type)`, handed in by a host.
 * Null where the player cannot say, which leaves the container to decide.
 */
export type PlatformPlays = (type: string) => boolean | null;

/** The codecs a MIME type names in its `codecs` parameter (RFC 6381), which
 *  a player's yes to makes `'probably'` rather than `'maybe'`. */
function codecsNamed(type: string): string[] {
  const m = /;\s*codecs\s*=\s*(?:"([^"]*)"|([^;\s]*))/i.exec(type);
  return (m?.[1] ?? m?.[2] ?? '')
    .split(',')
    .map((codec) => codec.trim())
    .filter(Boolean);
}

/** The codecs macOS's player decodes on every Mac, by how each starts: H.264,
 *  HEVC, MPEG-4 Part 2, AAC and MP3, AC-3 and its like, ALAC, FLAC, AMR and a
 *  WAV's PCM. */
const DECODED =
  /^(?:avc[13]\.|hvc1|hev1|mp4v\.20|mp4a\.(?:40|67|69|6b)|mp3$|ac-3|ec-3|alac|flac|samr|sawb|1$)/i;
/** And those that depend on the Mac, AV1, VP9 and Dolby Vision, or that
 *  name no profile. */
const DECODED_BY_SOME =
  /^(?:av01\.|vp09\.|vp9|dvh[1e]|dva[1v]|avc[13]$|mp4[av]$)/i;

/**
 * What a media element's `canPlayType` answers where the platform's player
 * plays what the page's `<video>` asks for (`videoSource`). Where the host
 * hands in what the player says (`platform`, core's `canPlayMediaType`),
 * that decides: `''` where it cannot play the type, `'probably'` where it
 * can and the type names its codecs, `'maybe'` where it names none.
 * Otherwise by its container and its codecs, as every Mac has them: `''`
 * for a container it has no reader for, or a codec none decodes,
 * `'probably'` where every one decodes all it names, and `'maybe'` where it
 * names none or one only some do. A page asks before it loads a stream (an HLS
 * player `MediaSource` supports no type for sets the playlist as the `src`
 * only where this is not `''`), and before it picks one of its sources.
 */
export function canPlayMedia(
  type: string,
  platform?: PlatformPlays,
): '' | 'maybe' | 'probably' {
  const media = type.split(';')[0].trim().toLowerCase();
  if (!media) return '';
  const plays = platform?.(type) ?? null;
  if (plays === false) return '';
  const codecs = codecsNamed(type);
  if (plays === true) return codecs.length ? 'probably' : 'maybe';
  if (!PLAYABLE.has(media)) return '';
  if (!codecs.length) return 'maybe';
  if (codecs.every((codec) => DECODED.test(codec))) return 'probably';
  return codecs.every((c) => DECODED.test(c) || DECODED_BY_SOME.test(c))
    ? 'maybe'
    : '';
}

/**
 * What a page's `<video>` plays, where the platform has a player (core's
 * `useSupports('mediaPlayback')`), and its `<audio>` the same: the URL
 * itself, for the player to open —
 * nothing here fetches it — under the rules a subresource is: upgraded on a
 * secure page, `file:` only for a `file:` page, and no other scheme. Null
 * where none of that holds, or its `<source type>` is a container the
 * player does not read, or one the player says it cannot play (`platform`,
 * core's `canPlayMediaType`, its codecs counted: AV1 on a Mac with no AV1
 * decoder), which leaves the video to its next source or its poster. A
 * source with no `type` goes to the player, as a browser tries it.
 */
export function videoSource(
  url: string,
  type: string | undefined,
  page: string,
  platform?: PlatformPlays,
): string | null {
  const media = (type ?? '').split(';')[0].trim().toLowerCase();
  if (UNPLAYABLE.has(media)) return null;
  if (media && platform?.(type!) === false) return null;
  const allowed = mixedContent(url, 'video', page);
  if (allowed === null) return null;
  const scheme = schemeOf(allowed);
  if (scheme === 'file') return schemeOf(page) === 'file' ? allowed : null;
  return scheme === 'http' || scheme === 'https' ? allowed : null;
}

/** What a request from `page` to `target` says in its `Referer` under the
 *  default policy, `strict-origin-when-cross-origin`. */
function referrerFor(page: string, target: string): string | null {
  return determineReferrer(page, target, '');
}

/**
 * A request's `Origin` header, or null for none (Fetch 3.1, "append a
 * request `Origin` header"): a request CORS reads, whose response tainting
 * is `cors` because it is, or went by, another origin, says its origin; any
 * other says it only where its method is no GET or HEAD, and then, outside
 * CORS, `null` where its referrer policy would send no referrer of it there.
 */
function requestOrigin(
  request: FetchRequest,
  client: string,
  policy: string,
): string | null {
  // the request's origin, which a redirect through another origin does not
  // change, or none for a sandbox's
  const own =
    request.origin ?? (request.opaqueOrigin ? null : originOf(client));
  const serialized = request.opaqueOrigin || own === null ? 'null' : own;
  const elsewhere = (url: string): boolean =>
    own === null || originOf(url) !== own;
  const mode = request.mode ?? 'cors';
  const crossed = [...(request.through ?? []), request.url].some(elsewhere);
  if ((mode === 'cors' && crossed) || mode === 'websocket') return serialized;
  if (/^(GET|HEAD)$/i.test(request.method)) return null;
  if (mode === 'cors' || serialized === 'null') return serialized;
  switch (policy || 'strict-origin-when-cross-origin') {
    case 'no-referrer':
      return 'null';
    case 'no-referrer-when-downgrade':
    case 'strict-origin':
    case 'strict-origin-when-cross-origin':
      return /^https:/i.test(serialized) && !/^https:/i.test(request.url)
        ? 'null'
        : serialized;
    case 'same-origin':
      return elsewhere(request.url) ? 'null' : serialized;
    default:
      return serialized;
  }
}

/** A page's origin as an `Origin` header says it: `null` for one that is
 *  not on the web, a `file:` page's among them. */
/** The origin of the document that asks for a resource: none for a sandbox,
 *  what it says where its address does not (`clientOrigin`), else its
 *  address's, a blob's being its maker's. */
function clientOriginOf(asker: ResourceAsker, page: string): string {
  if (asker.opaqueOrigin) return 'null';
  if (asker.clientOrigin !== undefined) return asker.clientOrigin;
  const client = asker.client ?? page;
  return serializedOrigin(originAt(client));
}

function originOf(page: string): string {
  try {
    const { protocol, origin } = new URL(page);
    return protocol === 'http:' || protocol === 'https:' ? origin : 'null';
  } catch {
    return 'null';
  }
}

function acceptLanguage(): string {
  const locale = Intl.DateTimeFormat().resolvedOptions().locale || 'en-US';
  const language = locale.split('-')[0];
  return language === locale
    ? `${locale},*;q=0.5`
    : `${locale},${language};q=0.9,*;q=0.5`;
}

export function schemeOf(url: string): string {
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(url);
  return m ? m[1].toLowerCase() : '';
}

function hostOf(url: string): string {
  try {
    return new URL(url).host || schemeOf(url);
  } catch {
    return '';
  }
}

/**
 * A `data:` URL's body and type, as Fetch's data: URL processor reads them
 * (Fetch, 4.6 "data: URLs"): the type before the comma, the body after it
 * percent-decoded, and decoded again from base64 where the type ends in
 * `;base64` — forgiving-base64, which drops ASCII white space first. Null
 * for no data: URL, or a base64 body that is not base64.
 *
 * Read here rather than handed to `fetch`, which reads one too, because
 * Bun's does not read it as a browser does: it refuses a base64 body with
 * white space in it and names no type. Zen Garden 215 writes its robot and
 * the starburst behind it as `data:image/svg+xml;base64, PD94…`, a space
 * after the comma, and under Bun neither was drawn.
 */
export function readDataUrl(url: string): Fetched | null {
  let input: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'data:') return null;
    // the URL serialized without its fragment: a `#` ends the body
    parsed.hash = '';
    input = parsed.href.slice('data:'.length);
  } catch {
    return null;
  }
  const comma = input.indexOf(',');
  if (comma < 0) return null;
  let mime = input.slice(0, comma).replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '');
  let bytes = percentDecode(input.slice(comma + 1));
  const base64 = /; *base64$/i.exec(mime);
  if (base64) {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    try {
      binary = atob(binary);
    } catch {
      return null;
    }
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    mime = mime.slice(0, base64.index);
  }
  if (mime.startsWith(';')) mime = `text/plain${mime}`;
  const token = "[!#$%&'*+.^_`|~0-9A-Za-z-]+";
  const essence = new RegExp(
    `^[\\t\\n\\r ]*${token}/${token}[\\t\\n\\r ]*(;|$)`,
  );
  const { type, charset } = contentType(
    essence.test(mime) ? mime : 'text/plain;charset=US-ASCII',
  );
  return { url, status: 200, type, charset, bytes };
}

/** A string's UTF-8 bytes with each `%` and two hex digits the byte they
 *  name (URL, "percent-decode"). */
function percentDecode(input: string): Uint8Array {
  const bytes = new TextEncoder().encode(input);
  const out = new Uint8Array(bytes.length);
  const hex = (b: number) =>
    (b >= 0x30 && b <= 0x39) ||
    (b >= 0x41 && b <= 0x46) ||
    (b >= 0x61 && b <= 0x66);
  let n = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] === 0x25 && hex(bytes[i + 1]) && hex(bytes[i + 2])) {
      out[n++] = parseInt(String.fromCharCode(bytes[i + 1], bytes[i + 2]), 16);
      i += 2;
    } else {
      out[n++] = bytes[i];
    }
  }
  return out.subarray(0, n);
}

/** `text/html; charset=UTF-8` → `text/html` and `utf-8`: what a
 *  `Content-Type` of one value or several says (Fetch 3.1.7, "extract a MIME
 *  type", `mime.ts`), and no type where none of it parses. */
export function contentType(header: string | null): {
  type: string;
  charset: string | null;
} {
  const mime = extractMimeType(header);
  if (!mime) return { type: '', charset: null };
  return { type: mime.essence, charset: mime.charset?.toLowerCase() ?? null };
}

/**
 * A response's body, a chunk at a time, for a caller that holds all of it.
 * Past `limit` bytes it throws: part of a script is a `SyntaxError` at its
 * end, far from the cause, and part of anything else is a body that says
 * nothing of having been cut.
 */
async function* bodyOf(
  response: ResponseLike,
  limit: number,
): AsyncIterable<Uint8Array> {
  if (!response.body) return;
  const reader = response.body.getReader();
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done || !value) return;
      total += value.length;
      if (total > limit) {
        throw new NetworkError(
          `The response is larger than ${limit} bytes.`,
          'ERR_FILE_TOO_BIG',
        );
      }
      yield value;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

/** A response as a host saves it, called what it should be. */
export function downloadSource(
  response: DocumentResponse,
  suggested: string,
): HtmlDownloadSource {
  return {
    url: response.url,
    filename: downloadName(
      response.url,
      suggested,
      response.disposition,
      response.type,
    ),
    type: response.type,
    size: response.size ?? null,
    body: response.whole ?? response.body,
    hold: response.hold,
  };
}

/**
 * The clock a stall is timed on. One object, exported from this module
 * though not from the package, so a test can hold it (`test/held-clock.ts`):
 * a thread held up past the limit wakes with it due, whatever arrived in the
 * meantime, and the limit runs before the socket is read.
 */
export const stallClock = {
  arm(step: () => void, ms: number): unknown {
    const handle = setTimeout(step, ms);
    // as `AbortSignal.timeout`'s, it keeps no process alive
    (handle as { unref?(): void }).unref?.();
    return handle;
  },
  disarm(handle: unknown): void {
    clearTimeout(handle);
  },
};

/**
 * A signal that aborts once `ms` go by with nothing arriving: no answer
 * yet, or no chunk of its body since the last one (`progress`). A body that
 * keeps coming is never cut off, as a browser cuts none off: bounded whole,
 * a webmail's 575 KB script, read a chunk at a time by a process kept busy
 * by the page, was still arriving at the bound and failed, and the frame it
 * was for never ran.
 */
function stallTimer(ms: number): {
  signal: InstanceType<typeof AbortController>['signal'];
  progress(): void;
  /** Disarmed until the next `progress()`: nobody is reading. */
  hold(): void;
  stop(): void;
} {
  const controller = new AbortController();
  let timer: unknown = null;
  const arm = (): void => {
    timer = stallClock.arm(
      () =>
        controller.abort(
          new DOMException(
            'The operation was aborted due to timeout',
            'TimeoutError',
          ),
        ),
      ms,
    );
  };
  arm();
  return {
    signal: controller.signal,
    progress() {
      if (timer === null) return;
      stallClock.disarm(timer);
      arm();
    },
    hold() {
      if (timer !== null) stallClock.disarm(timer);
    },
    stop() {
      if (timer !== null) stallClock.disarm(timer);
      timer = null;
    },
  };
}

/** A body, its end stamped on `clock` as it is read to there, with how many
 *  bytes it came to. */
async function* timedBody(
  body: AsyncIterable<Uint8Array>,
  clock: ResourceClock,
): AsyncIterable<Uint8Array> {
  let bytes = 0;
  try {
    for await (const chunk of body) {
      bytes += chunk.length;
      yield chunk;
    }
  } finally {
    clock.end ??= timingNow();
    clock.bytes = bytes;
  }
}

/** A body, each chunk of it telling `stall` that something arrived, and
 *  its end that nothing more will. */
async function* arriving(
  body: AsyncIterable<Uint8Array>,
  stall: ReturnType<typeof stallTimer>,
): AsyncIterable<Uint8Array> {
  try {
    stall.progress();
    for await (const chunk of body) {
      stall.progress();
      yield chunk;
    }
  } finally {
    stall.stop();
  }
}

/**
 * A response's body as it arrives, for a caller that hands it on a chunk at
 * a time: `bodyOf`, but with its reader taken at once, so `return()` lets
 * the connection go whether or not a chunk was ever asked for — a no-cors
 * answer and one CORS refuses are dropped unread. Nothing here holds what
 * it hands on, so nothing bounds it: a stream of events goes on for as long
 * as the server sends it.
 */
function bodyChunks(response: ResponseLike): AsyncIterable<Uint8Array> {
  const reader = response.body?.getReader() ?? null;
  let done = !reader;
  const finish = (): void => {
    if (done) return;
    done = true;
    reader?.cancel().catch(() => {});
  };
  const iterator: AsyncIterator<Uint8Array> = {
    async next() {
      if (done || !reader) return { done: true, value: undefined };
      let read: Awaited<ReturnType<typeof reader.read>>;
      try {
        read = await reader.read();
      } catch (error) {
        finish();
        throw error;
      }
      if (read.done || !read.value) {
        done = true;
        return { done: true, value: undefined };
      }
      return { done: false, value: read.value };
    },
    async return() {
      finish();
      return { done: true, value: undefined };
    },
  };
  return { [Symbol.asyncIterator]: () => iterator };
}

function concat(chunks: Uint8Array[]): Uint8Array {
  if (chunks.length === 1) return chunks[0];
  let length = 0;
  for (const chunk of chunks) length += chunk.length;
  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/** What `fetch` threw, as something to tell the person who typed the URL. */
function networkError(error: unknown, timedOut: boolean): NetworkError {
  if (timedOut) {
    return new NetworkError(
      'The server took too long to answer.',
      'ERR_TIMED_OUT',
    );
  }
  const cause = (error as { cause?: { code?: string; message?: string } })
    ?.cause;
  const code = cause?.code ?? 'ERR_FAILED';
  const messages: Record<string, string> = {
    ENOTFOUND: 'The server’s address could not be found.',
    EAI_AGAIN: 'The server’s address could not be looked up just now.',
    ECONNREFUSED: 'The server refused the connection.',
    ECONNRESET: 'The connection was reset.',
    ETIMEDOUT: 'The connection timed out.',
    EHOSTUNREACH: 'There is no route to the server.',
    ENETUNREACH: 'The network is unreachable.',
    CERT_HAS_EXPIRED: 'The server’s certificate has expired.',
    DEPTH_ZERO_SELF_SIGNED_CERT: 'The server’s certificate is self-signed.',
    ERR_TLS_CERT_ALTNAME_INVALID:
      'The server’s certificate is for another name.',
    UNABLE_TO_VERIFY_LEAF_SIGNATURE:
      'The server’s certificate could not be verified.',
  };
  return new NetworkError(
    messages[code] ??
      cause?.message ??
      (error as Error)?.message ??
      'The page could not be loaded.',
    code,
  );
}

// --- file: -------------------------------------------------------------------

const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.htm': 'text/html',
  '.xhtml': 'application/xhtml+xml',
  '.xht': 'application/xhtml+xml',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.css': 'text/css',
  '.json': 'application/json',
  '.xml': 'application/xml',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.m4v': 'video/x-m4v',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.aif': 'audio/aiff',
  '.aiff': 'audio/aiff',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};

const TEXT = new Set([
  '.txt',
  '.md',
  '.js',
  '.mjs',
  '.ts',
  '.tsx',
  '.yml',
  '.yaml',
  '.sh',
  '.c',
  '.h',
  '.py',
]);

/** The slice of `node:fs/promises` and `node:url` read here. */
interface FileSystem {
  stat(path: string): Promise<{
    isFile(): boolean;
    isDirectory(): boolean;
    size: number;
  }>;
  readFile(path: string): Promise<Uint8Array>;
  open(path: string): Promise<{
    read(
      buffer: Uint8Array,
      offset: number,
      length: number,
      position: null,
    ): Promise<{ bytesRead: number }>;
    close(): Promise<void>;
  }>;
  readdir(
    path: string,
    options: { withFileTypes: true },
  ): Promise<{ name: string; isDirectory(): boolean }[]>;
}
interface UrlModule {
  fileURLToPath(url: string): string;
  pathToFileURL(path: string): { href: string };
}

const fileSystem = (): Promise<FileSystem> =>
  nodeModule<FileSystem>('fs/promises');
const urlModule = (): Promise<UrlModule> => nodeModule<UrlModule>('url');

function localType(path: string): string {
  const dot = path.lastIndexOf('.');
  const ext = dot > path.lastIndexOf('/') ? path.slice(dot).toLowerCase() : '';
  return (
    TYPES[ext] ?? (TEXT.has(ext) ? 'text/plain' : 'application/octet-stream')
  );
}

async function readLocal(url: string, limit: number): Promise<Fetched | null> {
  const [fs, { fileURLToPath }] = await Promise.all([
    fileSystem(),
    urlModule(),
  ]);
  const path = fileURLToPath(url);
  const info = await fs.stat(path);
  if (!info.isFile() || info.size > limit) return null;
  return {
    url,
    status: 200,
    type: localType(path),
    charset: null,
    bytes: new Uint8Array(await fs.readFile(path)),
  };
}

async function localDocument(url: string): Promise<DocumentResponse> {
  const [fs, { fileURLToPath }] = await Promise.all([
    fileSystem(),
    urlModule(),
  ]);
  let path: string;
  try {
    path = fileURLToPath(url);
  } catch {
    throw new NetworkError('That is not a path on this machine.', 'ERR_FILE');
  }
  let info;
  try {
    info = await fs.stat(path);
  } catch {
    throw new NetworkError(
      `There is no file at ${path}.`,
      'ERR_FILE_NOT_FOUND',
    );
  }
  if (info.isDirectory()) {
    const listing = await directoryPage(path);
    return {
      url: url.endsWith('/') ? url : `${url}/`,
      redirected: false,
      status: 200,
      type: 'text/html',
      charset: 'utf-8',
      body: once(new TextEncoder().encode(listing)),
    };
  }
  if (!info.isFile()) {
    throw new NetworkError(`${path} is no file to open.`, 'ERR_FILE');
  }
  return {
    url,
    redirected: false,
    status: 200,
    type: localType(path),
    charset: null,
    size: info.size,
    body: localBody(path, MAX_DOCUMENT),
    whole: localBody(path, Infinity),
  };
}

/** How much of a file is read at a time. */
const FILE_CHUNK = 256 * 1024;

/**
 * A file a piece at a time, read only as it is asked for: a video is not read
 * here at all, since its player opens it, and one saved has no limit on it.
 * Past `limit` bytes it throws, as `bodyOf` does for a response.
 */
async function* localBody(
  path: string,
  limit: number,
): AsyncIterable<Uint8Array> {
  const file = await (await fileSystem()).open(path);
  try {
    let total = 0;
    for (;;) {
      const chunk = new Uint8Array(FILE_CHUNK);
      const { bytesRead } = await file.read(chunk, 0, FILE_CHUNK, null);
      if (!bytesRead) return;
      total += bytesRead;
      if (total > limit) {
        throw new NetworkError(
          `${path} is too large to open.`,
          'ERR_FILE_TOO_BIG',
        );
      }
      yield chunk.subarray(0, bytesRead);
    }
  } finally {
    await file.close();
  }
}

async function* once(bytes: Uint8Array): AsyncIterable<Uint8Array> {
  yield bytes;
}

/** A directory, as the page a browser makes of one. */
async function directoryPage(path: string): Promise<string> {
  const [fs, { pathToFileURL }] = await Promise.all([
    fileSystem(),
    urlModule(),
  ]);
  const entries = await fs.readdir(path, { withFileTypes: true });
  entries.sort(
    (a, b) =>
      Number(b.isDirectory()) - Number(a.isDirectory()) ||
      a.name.localeCompare(b.name),
  );
  const base = pathToFileURL(path.endsWith('/') ? path : `${path}/`).href;
  const rows = entries
    .filter((e) => !e.name.startsWith('.'))
    .map((e) => {
      const name = e.isDirectory() ? `${e.name}/` : e.name;
      const href = new URL(encodeURIComponent(e.name), base).href;
      return `<li><a href="${escapeHtml(href)}">${escapeHtml(name)}</a></li>`;
    })
    .join('\n');
  const up = new URL('..', base).href;
  return `<!doctype html><html><head><meta charset="utf-8">
<title>Index of ${escapeHtml(path)}</title>
<style>
  body { font: 14px sans-serif; margin: 24px 32px; }
  h1 { font-size: 20px; font-weight: normal; }
  ul { list-style: none; padding: 0; columns: 2; }
  li { padding: 3px 0; }
</style></head><body>
<h1>Index of ${escapeHtml(path)}</h1>
<p><a href="${escapeHtml(up)}">Parent directory</a></p>
<ul>${rows}</ul>
</body></html>`;
}

export function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );
}

/** The encoding a document names in its first kilobyte: a byte order mark,
 *  or a `<meta charset>` or its `http-equiv` spelling (HTML 13.2.3.2). */
export function sniffCharset(bytes: Uint8Array): string | null {
  return bomEncoding(bytes) ?? metaEncoding(bytes);
}

/** Bytes as text in an encoding by its label, or UTF-8 where the label names
 *  none. A legacy encoding wants `readyFor` awaited first: see
 *  `decodeInEncoding`. */
export function decodeText(bytes: Uint8Array, charset: string | null): string {
  return decodeInEncoding(bytes, charset);
}

// --- for a component -----------------------------------------------------------

let shared: HtmlNetwork | null = null;

/** The network `useHtmlNetwork` uses where it is handed none: one a
 *  process, made the first time it is asked for. */
export function defaultHtmlNetwork(): HtmlNetwork {
  return (shared ??= new HtmlNetwork());
}

/** What `useHtmlNetwork` hands a component: `<Html onResource>`, and
 *  `<Html scripts={{ fetch, webTransport, webSocket }}>`. */
export interface HtmlNetworkSeams {
  onResource: (
    request: ResourceRequest,
  ) => Promise<ResourceResult | null> | null;
  fetch: (
    request: FetchRequest,
    signal: AbortSignalLike,
  ) => Promise<FetchResponse>;
  webTransport: HtmlWebTransport;
  webSocket: HtmlWebSocket;
  webRTC: HtmlWebRTC;
  /** What a page's synchronous requests are made through, where this network
   *  can be had on a thread. */
  syncNetwork: HtmlSyncNetwork | null;
  /** The network's cookie jar, for `<Html scripts={{ cookies }}>`, where it
   *  has one. */
  cookies?: CookieJar;
}

/**
 * A document's network, for a component: `onResource` and a scripts'
 * `fetch` for the document at `page`, through `network` or the process's
 * (`defaultHtmlNetwork`). What the document asked for is let go when
 * `page` changes or the component unmounts. A `<video>`, and an
 * `<audio>`, is played by the platform's player where it has one
 * (`useSupports('mediaPlayback')`).
 *
 * ```tsx
 * const net = useHtmlNetwork(url);
 * <Html source={source} baseUrl={url} onResource={net.onResource}
 *   scripts={{ fetch: net.fetch }} />
 * ```
 */
export function useHtmlNetwork(
  page: string | null | undefined,
  network?: HtmlNetwork,
): HtmlNetworkSeams {
  const net = network ?? defaultHtmlNetwork();
  const plays = useSupports('mediaPlayback');
  const address = (page ?? '').split('#')[0];
  const controller = useMemo(() => new AbortController(), [net, address]);
  useEffect(() => () => controller.abort(), [controller]);
  return useMemo(
    () => ({
      onResource: net.resources(address, {
        signal: controller.signal,
        video: plays,
      }),
      fetch: net.fetcher(address),
      webTransport: net.webTransport,
      webSocket: net.webSockets(address),
      syncNetwork: net.syncNetwork(),
      webRTC: net.webRTC,
      ...(net.cookies ? { cookies: net.cookies } : {}),
    }),
    [net, address, plays, controller],
  );
}

/** A body read whole, as the chunks a relay passes on. */
async function* single(bytes: Uint8Array): AsyncIterable<Uint8Array> {
  if (bytes.length) yield bytes;
}

/** The destinations whose request a frame load and the resource store
 *  share (`HtmlNetwork._objectFetches`). */
const OBJECT_DESTINATIONS = new Set(['object', 'embed']);
/** How long an `<object>`'s response is kept for the second asker. */
const OBJECT_SHARED_MS = 5000;

/** A response read whole, which hands out copies of itself. */
interface HeldObject {
  hops: HtmlDocumentHop[];
  copy(): ResponseLike;
}

async function holdObject(
  response: ResponseLike,
  hops: HtmlDocumentHop[],
): Promise<HeldObject> {
  const parts: Uint8Array[] = [];
  const reader = response.body?.getReader();
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) parts.push(value);
    }
  }
  const bytes = concat(parts);
  const at = [...hops];
  return {
    hops: at,
    copy: () => ({
      url: response.url,
      status: response.status,
      statusText: response.statusText,
      redirected: response.redirected,
      headers: response.headers,
      body: response.body
        ? {
            getReader() {
              let read = false;
              return {
                read: async () => {
                  if (read || !bytes.length) return { done: true };
                  read = true;
                  return { done: false, value: bytes };
                },
                cancel: async () => {
                  read = true;
                },
              };
            },
          }
        : null,
    }),
  };
}
