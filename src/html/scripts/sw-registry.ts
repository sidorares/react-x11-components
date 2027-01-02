// A process's service workers (Service Workers 1, 3): registrations by scope,
// the jobs that change them one at a time, the workers' threads, and what a
// `fetch` event comes to. One for each `HtmlServiceWorkers`, and so for every
// document the process shows: a worker outlives the document that registered
// it, and the next document in its scope hears from it before it has a realm.
//
// This is the spec's half that a browser keeps outside any page. A realm
// holds objects that stand for what is here (`serviceworkers.ts`), asks by
// the `sw` op and is told by `__sw`, as JSON; a worker's realm the same, over
// its thread.
//
// **A process has its own worker.** Each tab of the example browser is a
// process, so a site open in two tabs runs its worker twice, over one store:
// the registration, the scripts, `caches` and IndexedDB are the profile's, and
// a worker is a thread that can be stopped at any moment, which is what the
// standard asks a site to expect of one. `clients.matchAll()` lists the
// clients of the process. Another process's change to a registration is read
// as the next request asks about the scope (`_sync`).
import { connectionAllowed } from '../connection-allowlist.js';
import { policiesOfHeaders } from '../csp.js';
import type { CspRequest } from '../csp.js';
import {
  determineReferrer,
  referrerPolicyOf,
  referrerPolicyOfHeaders,
} from '../referrer.js';
import type {
  AbortSignalLike,
  AbortControllerClass,
  UrlClass,
} from './platform.js';
import { PageWorkers } from './workers.js';
import {
  MODULE_ACCEPT,
  moduleTypeAllows,
  type ValueModule,
} from './script-origin.js';
import type { PageWorkersSeams } from './workers.js';
import type { FetchRequest, FetchResponse } from './host.js';
import type { Primitive } from './dom.js';
import { inScope, keepRegistry, registryKept } from '../service-workers.js';
import type {
  CookieSubscription,
  HtmlServiceWorkerRecord,
  HtmlServiceWorkerRegistry,
  HtmlServiceWorkerRequest,
  HtmlServiceWorkerScript,
  HtmlServiceWorkerUpdateViaCache,
  HtmlServiceWorkerVersion,
  HtmlServiceWorkers,
} from '../service-workers.js';
import {
  ACCEPT,
  contentType,
  readDataUrl,
  resourceResult,
} from '../network.js';
import type { ResourceKind } from '../network.js';
import type { ResourceResult } from '../resources.js';
import type { CorsMode } from '../url.js';
import { trustworthy } from '../fetch-metadata.js';
import { joinBytes, wholeBytes } from './host.js';
import {
  corpBlocked,
  corsAllows,
  isRedirectStatus,
  nextHop,
  redirectOf,
} from './fetch-hops.js';
import { registrableSite } from './agent-cluster.js';
import type { OpaqueCorp } from '../cache-storage.js';
import { resourceEntry } from '../resource-timing.js';
import type { ResourceClock } from '../resource-timing.js';
import { askCaches, memoryCaches, paddedSize } from '../cache-storage.js';
import { embedderPolicyOf } from './coop.js';
import type { EmbedderPolicy } from './coop.js';
import type {
  HtmlCacheAnswer,
  HtmlCacheAsk,
  HtmlCacheStore,
} from '../cache-storage.js';
import { MemoryIndexedDB } from './idb-memory.js';
import { defaultStorage } from '../storage.js';
import type { HtmlIndexedDB } from '../storage.js';
import type { CookieListItem } from '../cookies.js';

declare const URL: UrlClass;
declare const AbortController: AbortControllerClass;
declare const Buffer: {
  from(
    data: string | Uint8Array,
    encoding?: string,
  ): Uint8Array & {
    toString(encoding: string): string;
  };
};
declare const setTimeout: (fn: () => void, ms?: number) => { unref?(): void };
declare const clearTimeout: (id: unknown) => void;
declare const queueMicrotask: (fn: () => void) => void;
declare const crypto: { randomUUID(): string };
declare const performance: { now(): number };

/** How many workers a process may have running at once. */
const MAX_THREADS = 64;
/** How long a worker's script may take to come up before it is given up on,
 *  and what was waiting on it goes to the network. */
const START_MS = 30_000;
/** How long after a navigation its worker's script is asked about (Service
 *  Workers 1, "Soft Update"): the page first. */
const SOFT_UPDATE_MS = 1000;
/** How long a `WindowClient.navigate()` waits to hear of the document it
 *  went to. */
const NAVIGATE_MS = 10_000;

/** What a `fetch` event says a subresource is for. */
const DESTINATIONS: Record<ResourceKind, string> = {
  image: 'image',
  stylesheet: 'style',
  font: 'font',
  script: 'script',
};

/** A navigation's headers: what the document asks for, and that it would
 *  rather be sent securely (Upgrade Insecure Requests, 3.2.1), where the
 *  request says neither. */
function navigationHeaders(headers: [string, string][]): [string, string][] {
  const said = new Set(headers.map(([name]) => name.toLowerCase()));
  const more: [string, string][] = [];
  if (!said.has('accept')) more.push(['accept', ACCEPT.document]);
  if (!said.has('upgrade-insecure-requests')) {
    more.push(['upgrade-insecure-requests', '1']);
  }
  return [...more, ...headers];
}

/** What a response's type comes to for a canvas an image of it is drawn on
 *  (HTML's "CORS-same-origin"): another origin's that no CORS let through
 *  taints it, and anything the worker made, or had of its own origin, does
 *  not. */
function tainting(type: FetchResponse['type']): 'basic' | 'cors' | 'opaque' {
  return type === 'opaque' || type === 'opaqueredirect'
    ? 'opaque'
    : type === 'cors'
      ? 'cors'
      : 'basic';
}

/** How long a registration goes without its scripts asked for past the HTTP
 *  cache (Service Workers 1, "stale"). */
const UPDATE_EVERY_MS = 86_400_000;
const JS_MIME =
  /^(?:application\/(?:javascript|x-javascript|ecmascript|x-ecmascript)|text\/(?:javascript|ecmascript|jscript|livescript|x-javascript|x-ecmascript|javascript1\.[0-5]))$/;

/** The destination a module of each type that is no script is asked for as
 *  (HTML 8.1.5.2, "fetch a single module script"). */
const MODULE_DESTINATIONS: Record<ValueModule, string> = {
  json: 'json',
  css: 'style',
  text: 'text',
};

/** What a subresource's request says that its URL and its kind do not. */
export interface ResourceAsked {
  /** A module's type, where it is no script. */
  module?: ValueModule;
  /** Its destination where it is not its kind's: a worklet's module's. */
  destination?: string;
  /** Its element's integrity metadata, as written. */
  integrity?: string;
  /** What refers it where that is not the document: the stylesheet that
   *  names it, or the module that imports it. */
  referrer?: string;
  /** The policy its referrer is made under. */
  referrerPolicy?: string;
  /** What each address a redirect names comes to under its document's
   *  policies, null where they refuse it (`ResourceRequest.nextHop`). */
  allowed?: (url: string) => string | null;
  /** A stylesheet's that a quirks-mode document asks for
   *  (`ResourceRequest.quirks`). */
  quirks?: boolean;
}

/** A registry's side of a document or a worker that is one of its clients. */
export interface ServiceClientSeams {
  /** The address it was created at, which a worker's scope is held to and
   *  `Client.url` answers, whatever a fragment or `pushState` did since. */
  url(): string;
  type: 'window' | 'worker' | 'sharedworker';
  frameType(): 'top-level' | 'nested' | 'auxiliary' | 'none';
  /** Its origin, where its address does not say: the `about:blank` a window
   *  opened with is of what opened it. */
  origin?(): string;
  /** Its storage key (`DomHost.storageKey`). Absent, its origin. */
  storageKey?(): string;
  focused(): boolean;
  /** When it last had the focus, a later one the larger; 0 for never. */
  focusedSince?(): number;
  visibility(): string;
  /** Whether it is in the back-forward cache: no client a worker can reach. */
  frozen(): boolean;
  /** It is let go of from the back-forward cache, as a worker reached for
   *  it: a message posted to it, or a claim (`_evict`). */
  evict?(): void;
  /** Told, a task from now, as `__sw`. */
  tell(text: string): void;
  fetch(request: FetchRequest, signal: AbortSignalLike): Promise<FetchResponse>;
  navigate(url: string, how: 'here' | 'tab'): void;
  /** What a worker started while it is the latest is given of the page. */
  workerSeams(): Partial<PageWorkersSeams> & {
    keySecrets?: Uint8Array[];
    /** `WorkerInit.mayIsolate`. */
    mayIsolate?: boolean;
  };
  caches(origin: string, ask: HtmlCacheAsk): HtmlCacheAnswer;
  /** Where its host keeps IndexedDB databases past the document, or null
   *  for nowhere. */
  databases?(): HtmlIndexedDB | null;
  /** A blob URL its realm made, for a worker of its origin that reads it. */
  blob?(url: string): { type: string; base64: string } | null;
  /** Whether its policies let a module service worker it registers import
   *  `url`, telling the violation where they do not: the graph is fetched
   *  under the job's client (Service Workers 1, "Update", its fetch of a
   *  module worker script graph), each request a `serviceworker`'s. */
  workerAllowed?(
    url: string,
    written?: CspRequest['written'],
    type?: ValueModule,
  ): boolean;
  /** Whether its `Connection-Allowlist`s let it be sent to `url`. */
  mayConnect?(url: string): boolean;
  /** Whether another origin's `no-cors` response is kept from it
   *  (`DomHost.corpRefuses`). */
  corpRefuses?(corp: OpaqueCorp, destination: string, asked: string): boolean;
}

/** What a job comes to whose registration its origin's `Clear-Site-Data`
 *  took meanwhile (Clear Site Data 4.2.3), an `unregister()` being a job of
 *  its own, after it. */
function clearedError(registration: Registration): JobError {
  return new JobError(
    'AbortError',
    `Failed to register a ServiceWorker for scope ('${registration.scope}'): its origin's storage was cleared.`,
  );
}

interface Version {
  id: string;
  url: string;
  type: 'classic' | 'module';
  state:
    | 'parsed'
    | 'installing'
    | 'installed'
    | 'activating'
    | 'activated'
    | 'redundant';
  registration: Registration;
  scripts: Map<string, HtmlServiceWorkerScript>;
  /** Where those a redirect took elsewhere landed, by their URLs. */
  landed: Map<string, string>;
  /** What its main script's response said of its referrers
   *  (`Referrer-Policy`), which its thread's requests are made under. */
  referrerPolicy: string;
  /** What its main script's response said in `Content-Security-Policy`
   *  and its report-only kin, as the headers: its realm's policies. */
  csp: [string, string][];
  /** What its main script's response said in `Cross-Origin-Embedder-Policy`:
   *  its realm's embedder policy, as a worker fetched has its response's. */
  embedder: EmbedderPolicy;
  /** Null until its script has run once. */
  handlesFetch: boolean | null;
  skipWaiting: boolean;
  thread: number | null;
  starting: Promise<boolean> | null;
  started: ((ran: boolean) => void) | null;
  /** What is under way in it: its thread stays while any is. */
  busy: number;
  idle: unknown;
  /** Fetches waiting for it to be activated. */
  activated: (() => void)[];
  /** Its `skipWaiting()` promises, kept as `activate` goes to it. */
  skipped: (() => void)[];
  /** The rules it added as it installed (`addRoutes`), in their order. */
  routes: RouterRule[];
  /** While the job that made it runs, what its client's policies say of a
   *  module it imports (`ServiceClientSeams.workerAllowed`). */
  allows?: NonNullable<ServiceClientSeams['workerAllowed']>;
}

interface Registration {
  id: string;
  scope: string;
  origin: string;
  /** The storage key of the clients that registered it (`DomHost.storageKey`):
   *  its origin for a first party's, which the store keeps, and the origin
   *  and the top-level site for a third party's, which this process keeps
   *  alone and no client of another key finds. */
  key: string;
  updateViaCache: HtmlServiceWorkerUpdateViaCache;
  preload: { enabled: boolean; header: string };
  /** Its cookie change subscription list (Cookie Store API): the changes
   *  its worker is woken for, each a name or null and a URL. */
  cookies: CookieSubscription[];
  /** What its site says can be read with no network (Content Index), each
   *  entry's text by its id. */
  index: Map<string, string>;
  lastCheck: number;
  installing: Version | null;
  waiting: Version | null;
  active: Version | null;
  uninstalling: boolean;
  softUpdate: unknown;
  /** Whether the store has it. */
  stored: boolean;
}

/** One step of a scope's queue (Service Workers 1, 8, "Job"). */
interface Job {
  kind: 'register' | 'update' | 'unregister';
  scope: string;
  script: string;
  type: 'classic' | 'module';
  updateViaCache: HtmlServiceWorkerUpdateViaCache;
  /** The storage key of the registration it is for: its scope's origin
   *  where it says none. */
  key?: string;
  /** The address of the client that asked for it, which its script's
   *  `Referer` is made from (Service Workers 1, "Register" and `update()`:
   *  the job's referrer). Absent for a soft update, which no client asked
   *  for. */
  referrer?: string;
  /** What the client that asked for it lets a module worker import, for
   *  the graph its update fetches (`ServiceClientSeams.workerAllowed`). */
  allows?: NonNullable<ServiceClientSeams['workerAllowed']>;
  /** Those waiting on it: an equivalent job joins the one queued. */
  answers: {
    resolve(registration: Registration | boolean): void;
    reject(error: JobError): void;
  }[];
}

/** What a job failed with, as a realm rejects with it. */
class JobError extends Error {
  constructor(
    readonly kind: string,
    message: string,
  ) {
    super(message);
  }
}

/** A worker as a realm's objects read it. */
interface WorkerView {
  i: string;
  u: string;
  s: string;
}

/** A body a worker hands on a piece at a time. */
class BodyQueue implements AsyncIterable<Uint8Array> {
  private _chunks: Uint8Array[] = [];
  private _waiting: ((r: IteratorResult<Uint8Array>) => void) | null = null;
  private _failing: ((e: Error) => void) | null = null;
  private _ended = false;
  private _error: Error | null = null;
  constructor(private readonly _cancelled: () => void) {}
  push(bytes: Uint8Array): void {
    if (this._waiting) {
      const resolve = this._waiting;
      this._waiting = this._failing = null;
      resolve({ done: false, value: bytes });
    } else this._chunks.push(bytes);
  }
  end(error: string | null): void {
    this._ended = true;
    if (error) this._error = new TypeError(error);
    const resolve = this._waiting;
    const reject = this._failing;
    this._waiting = this._failing = null;
    if (this._error) reject?.(this._error);
    else resolve?.({ done: true, value: undefined });
  }
  [Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
    return {
      next: () => {
        const chunk = this._chunks.shift();
        if (chunk) return Promise.resolve({ done: false, value: chunk });
        if (this._error) return Promise.reject(this._error);
        if (this._ended) {
          return Promise.resolve({ done: true, value: undefined });
        }
        return new Promise((resolve, reject) => {
          this._waiting = resolve;
          this._failing = reject;
        });
      },
      return: () => {
        this._cancelled();
        this.end(null);
        return Promise.resolve({ done: true, value: undefined });
      },
    };
  }
}

const originOf = (url: string): string => {
  try {
    return new URL(url).origin;
  } catch {
    return 'null';
  }
};

const uuid = (): string => crypto.randomUUID();

/** What a registration is found by: its scope, and its storage key too where
 *  that is a third party's, so a first party's and a third party's of one
 *  scope are two. */
function slot(key: string, scope: string): string {
  return key === originOf(scope) ? scope : `${key}\u0001${scope}`;
}
const slotOf = (registration: Registration): string =>
  slot(registration.key, registration.scope);

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
};

const utf8 = (text: string): Uint8Array => Buffer.from(text, 'utf8');
const textOf = (bytes: Uint8Array): string =>
  Buffer.from(bytes).toString('utf8');
const base64Of = (bytes: Uint8Array): string =>
  Buffer.from(bytes).toString('base64');
const bytesOf = (base64: string): Uint8Array => Buffer.from(base64, 'base64');

const headerIn = (headers: [string, string][], name: string): string | null => {
  for (const [k, v] of headers) if (k.toLowerCase() === name) return v;
  return null;
};

/** The bytes of a response a network answered whole. */
function responseBytes(response: FetchResponse): Uint8Array {
  return response.bytes ?? utf8(response.body ?? '');
}

/** A document, or a worker of a page's, that a service worker can have in its
 *  `clients`, and that asks the registry for what its realm is asked. */
export class ServiceClient {
  controller: Version | null = null;
  /** Answers `navigator.serviceWorker.ready`, once something does. */
  readyAsked: number | null = null;
  constructor(
    private readonly _registry: ServiceWorkerRegistry,
    readonly id: string,
    readonly seams: ServiceClientSeams,
    /** The client that made it: a worker's document, a frame's page. */
    readonly creator: ServiceClient | null = null,
  ) {}
  get url(): string {
    return this.seams.url();
  }
  /** The address a scope is matched against: its own, or its creator's where
   *  that is no registration's to hold, as a worker's made of a blob URL is
   *  not, so that a claim reaches such a worker as every browser's does. */
  get scopeUrl(): string {
    const { url } = this;
    return /^https?:/i.test(url) ? url : (this.creator?.scopeUrl ?? url);
  }
  get origin(): string {
    return this.seams.origin?.() ?? originOf(this.seams.url());
  }
  /** Its storage key: the registrations it finds and the worker that may
   *  control it are of this key alone. */
  get key(): string {
    return this.seams.storageKey?.() ?? this.origin;
  }
  /** Whether a worker answers what this asks for. */
  get controlled(): boolean {
    return this.controller !== null;
  }
  /** What a storage key's registrations keep, in bytes, for
   *  `navigator.storage.estimate()`. */
  registrationUsage(key: string): number {
    return this._registry.usage(key);
  }
  /** What the realm asked: said at once where the realm needs it at once. */
  heard(text: string): string | null {
    return this._registry.fromClient(this, text);
  }
  /** A subresource: what the controller answered, or null for the network. */
  fetch(
    request: HtmlServiceWorkerRequest,
    signal: AbortSignalLike,
    /** Whether it is the script of the worker this is the client for. */
    own = false,
  ): Promise<FetchResponse | null> {
    return this._registry
      .subresource(this, request, signal, own)
      .then((response) => {
        // another origin's, which the worker could have and this client may
        // not (Fetch 4.3, "HTTP fetch", the cross-origin resource policy
        // check of a response a service worker answered with)
        const corp = response?.type === 'opaque' ? response.corp : undefined;
        if (
          corp &&
          this.seams.corpRefuses?.(corp, request.destination ?? '', request.url)
        ) {
          void response!.chunks?.[Symbol.asyncIterator]().return?.();
          throw new TypeError('Failed to fetch: Cross-Origin-Resource-Policy.');
        }
        return response;
      });
  }
  /**
   * A request answered by the workers it goes through (Fetch 4.3 and 4.4): a
   * redirect one answers with sends the request on, and where it goes is a
   * worker's to hear again, until one answers it or lets it go to the
   * network, which hears it at the address it had come to (`request`, by way
   * of `urls`). A worker's own script (`own`) is the worker's whose scope
   * holds each address, and the last of them controls the worker. `allowed`
   * holds each address a redirect names to what the client's policies say.
   */
  async follow(
    request: HtmlServiceWorkerRequest,
    signal: AbortSignalLike,
    own = false,
    allowed: (url: string) => string | null = (url) => url,
  ): Promise<{
    response: FetchResponse | null;
    request: HtmlServiceWorkerRequest;
    urls: string[];
  }> {
    const urls: string[] = [];
    const origin = (own ? this.creator : null)?.origin ?? this.origin;
    let at = request;
    for (;;) {
      const response = this.controlled
        ? await this.fetch(at, signal, own)
        : null;
      const mode = at.redirect ?? 'follow';
      if (
        !response ||
        response.type === 'opaque' ||
        response.type === 'opaqueredirect' ||
        !isRedirectStatus(response.status)
      ) {
        return { response, request: at, urls };
      }
      const said = redirectOf(response.status, response.headers);
      if (mode === 'follow' && said === null) {
        return { response, request: at, urls };
      }
      void response.chunks?.[Symbol.asyncIterator]().return?.();
      if (mode === 'error') throw new TypeError('Failed to fetch');
      const policy = referrerPolicyOf(
        headerIn(response.headers, 'referrer-policy') ?? '',
      );
      if (mode === 'manual') {
        const redirect: FetchResponse = {
          ...response,
          type: 'opaqueredirect',
          url: response.url || at.url,
          location: said,
          redirectStatus: response.status,
          ...(policy && { redirectPolicy: policy }),
          chunks: undefined,
        };
        return { response: redirect, request: at, urls };
      }
      // against the response's own address, which one a worker made has none
      // of (Fetch 2.2.6, "location URL")
      let location = said!;
      if (!response.url) {
        try {
          location = new URL(location).href;
        } catch {
          throw new TypeError('Failed to fetch');
        }
      }
      const tainted = urls.some((url) => originOf(url) !== origin);
      const next = nextHop(
        {
          url: response.url || at.url,
          method: at.method,
          headers: at.headers,
          body: at.body,
          ...(at.bytes ? { bytes: at.bytes } : {}),
          ...(at.streamedBody ? { streamedBody: true } : {}),
        },
        location,
        response.status,
        urls.length,
        at.mode === 'cors' ? { origin, tainting: tainted } : null,
      );
      const url = allowed(next.url);
      if (url === null) throw new TypeError('Failed to fetch');
      if ((own || at.mode === 'same-origin') && originOf(url) !== origin) {
        throw new TypeError('Failed to fetch');
      }
      urls.push(at.url);
      const under = policy || at.referrerPolicy;
      const { body: _body, bytes: _bytes, ...rest } = at;
      at = {
        ...rest,
        ...next,
        url,
        ...(under ? { referrerPolicy: under } : {}),
        ...(at.referrer
          ? {
              referrer:
                determineReferrer(
                  at.referrer,
                  url,
                  referrerPolicyOf(under) || 'strict-origin-when-cross-origin',
                ) ?? '',
            }
          : {}),
      };
      // the worker of the last scope it was in controls a script that landed
      // out of any, whose own request is the network's
      if (own && !this._registry.controlledBy(this, url)) {
        return { response: null, request: at, urls };
      }
    }
  }

  /** The network's answer to a subresource a worker's redirect sent on, which
   *  is not the request `<Html>` would make of it: its own origin's, one it
   *  may read by CORS, or one it draws and may not read. */
  private async _redirected(
    { request, urls }: { request: HtmlServiceWorkerRequest; urls: string[] },
    signal: AbortSignalLike,
  ): Promise<FetchResponse> {
    const response = await this.seams.fetch(request, signal);
    const url = response.url || request.url;
    const crossed = [...urls, url].some((at) => originOf(at) !== this.origin);
    if (!crossed) return { ...response, type: 'basic', redirected: true };
    if (request.mode === 'cors') {
      const { headers } = response;
      if (!corsAllows(headers, request.credentials ?? '', this.origin)) {
        void response.chunks?.[Symbol.asyncIterator]().return?.();
        throw new TypeError('Failed to fetch');
      }
      return { ...response, type: 'cors', redirected: true };
    }
    const policy = headerIn(response.headers, 'cross-origin-resource-policy');
    const credentialed = request.credentials === 'include';
    if (
      this.seams.corpRefuses?.(
        { url, policy, credentialed },
        request.destination,
        urls[0],
      )
    ) {
      void response.chunks?.[Symbol.asyncIterator]().return?.();
      throw new TypeError('Failed to fetch: Cross-Origin-Resource-Policy.');
    }
    return response.status >= 200 && response.status <= 299
      ? { ...response, type: 'opaque', redirected: true }
      : { ...response, type: 'cors' };
  }

  /** A subresource `<Html>` asked for, as it takes one back: undefined where
   *  the network is to answer, and null for nothing there. `cors` is the
   *  mode its element asks by CORS in, where it does. What it answers says
   *  what type of response the worker gave (`ScriptOrigin`): a canvas an
   *  image is drawn on is tainted by it, and a font's or a script's CORS
   *  is judged by it. */
  async resource(
    url: string,
    kind: ResourceKind,
    cors: CorsMode | null,
    asked: ResourceAsked = {},
  ): Promise<ResourceResult | null | undefined> {
    const controller = new AbortController();
    // a font is asked for by CORS whatever its element says (CSS Fonts 4.9)
    const mode = cors ?? (kind === 'font' ? 'anonymous' : null);
    const { module, integrity } = asked;
    // referred by what named it, its document or a stylesheet, under its
    // policy, both as main fetch has them before a worker hears of it
    // (Fetch 4.1, steps 8 and 9)
    const referrerPolicy =
      referrerPolicyOf(asked.referrerPolicy) ||
      'strict-origin-when-cross-origin';
    let response: FetchResponse | null;
    let landed = url;
    try {
      const went = await this.follow(
        {
          url,
          method: 'GET',
          // in its header list before a worker hears of it (Fetch, "fetch",
          // step 12)
          headers: [['accept', ACCEPT[module ?? kind]]],
          body: null,
          mode: mode ? 'cors' : 'no-cors',
          credentials: mode === 'anonymous' ? 'same-origin' : 'include',
          destination: module
            ? MODULE_DESTINATIONS[module]
            : (asked.destination ?? DESTINATIONS[kind]),
          referrer:
            determineReferrer(
              asked.referrer ?? this.url,
              url,
              referrerPolicy,
            ) ?? '',
          referrerPolicy,
          ...(integrity ? { integrity } : {}),
        },
        controller.signal,
        false,
        asked.allowed,
      );
      response = went.response;
      landed = went.request.url;
      if (!response && went.urls.length) {
        response = await this._redirected(went, controller.signal);
      }
    } catch {
      return null;
    }
    if (!response) return undefined;
    // an opaque answer a ranged request had is no answer to an element's
    // request, which has no `Range` (Fetch 4.3, "HTTP fetch", step 5.5)
    if (response.type === 'opaque' && response.rangeRequested) {
      void response.chunks?.[Symbol.asyncIterator]().return?.();
      return null;
    }
    // an opaque response has no status to read, and is drawn as it is
    const opaque = response.type === 'opaque';
    // and is no answer to a CORS request (Fetch 4.4, "HTTP fetch")
    if (opaque && mode) {
      void response.chunks?.[Symbol.asyncIterator]().return?.();
      return null;
    }
    if (!opaque && (response.status < 200 || response.status > 299)) {
      void response.chunks?.[Symbol.asyncIterator]().return?.();
      return null;
    }
    const { type, charset } = contentType(
      headerIn(response.headers, 'content-type'),
    );
    const result = resourceResult(
      {
        // an opaque one's own address, which its document's policies ask
        url: response.url || response.corp?.url || landed,
        status: response.status,
        type,
        charset,
        bytes: await wholeBytes(response),
        headers: response.headers,
      },
      kind,
      asked.quirks ? this.url : null,
    );
    // what it is, which its headers no longer say: a CORS answer's are cut
    // to what a page may read, and `Access-Control-Allow-Origin` is not one
    return result?.kind === 'image' ||
      result?.kind === 'stylesheet' ||
      result?.kind === 'font' ||
      result?.kind === 'script'
      ? { ...result, type: tainting(response.type) }
      : result;
  }
  /** The document is gone. */
  detach(): void {
    this._registry.detach(this);
  }
}

/** The registry a keeper of service workers has, made the first time one is
 *  asked for. */
export function registryOf(workers: HtmlServiceWorkers): ServiceWorkerRegistry {
  let registry = registryKept(workers) as ServiceWorkerRegistry | undefined;
  if (!registry) {
    registry = new ServiceWorkerRegistry(workers);
    keepRegistry(workers, registry);
  }
  return registry;
}

export class ServiceWorkerRegistry implements HtmlServiceWorkerRegistry {
  private _registrations = new Map<string, Registration>();
  private _versions = new Map<string, Version>();
  private _byThread = new Map<number, Version>();
  private _clients = new Map<string, ServiceClient>();
  private _queues = new Map<string, Job[]>();
  private _threads: PageWorkers | null = null;
  /** Whose seams a worker is started with: the client last attached. */
  private _latest: ServiceClient | null = null;
  /** The ids navigations reserved, by the address the document arrives at. */
  private _reserved = new Map<string, string>();
  /** Fetches and extendable events a worker has yet to answer, by number. */
  private _fetches = new Map<number, PendingFetch>();
  private _events = new Map<number, PendingEvent>();
  private _serial = 0;
  /** Those who navigated somewhere and wait to hear of the document. */
  private _navigating = new Map<string, (client: ServiceClient) => void>();
  /** The memory `caches` where no client's host hands a store. */
  private _ownCaches: HtmlCacheStore | null = null;

  /** Where a worker's IndexedDB databases are kept: where the host of the
   *  client that came last keeps its own, which is the origin's store, or a
   *  memory the workers have to themselves where none keeps any past its
   *  document. */
  private _databases: HtmlIndexedDB | null = null;

  constructor(private readonly _keeper: HtmlServiceWorkers) {}

  // --- clients ---------------------------------------------------------------

  /**
   * A document in a secure context, or a worker of one, as its realm starts.
   * What controls it is what controlled the navigation that made it: the
   * active worker whose scope holds its address, unless a hard reload asked
   * past it. A local document (`about:blank`, a `blob:`, an `about:srcdoc`) is
   * its parent's, as its origin is.
   */
  attach(
    seams: ServiceClientSeams,
    parent: ServiceClient | null,
  ): ServiceClient {
    const url = seams.url();
    const key = url.split('#')[0];
    const reserved = this._reserved.get(key);
    if (reserved) this._reserved.delete(key);
    const client = new ServiceClient(this, reserved ?? uuid(), seams, parent);
    this._clients.set(client.id, client);
    this._latest = client;
    this._databases = seams.databases?.() ?? this._databases;
    if (!/^https?:/i.test(url)) client.controller = parent?.controller ?? null;
    else if (!this._keeper.bypassing.delete(key)) {
      client.controller = this._match(url, client.key)?.active ?? null;
    }
    for (const [address, told] of this._navigating) {
      if (address === key) {
        this._navigating.delete(address);
        told(client);
      }
    }
    return client;
  }

  /** The worker whose scope holds where a redirect sent a client's own
   *  script controls it from then on: whether there is one. */
  controlledBy(client: ServiceClient, url: string): boolean {
    const version = this._match(url, client.key)?.active;
    if (version) client.controller = version;
    return !!version;
  }

  /** A navigation that a worker heard of landed at `url`, whose document is
   *  the client `id` it was told it would make. */
  reserve(url: string, id: string): void {
    for (const [at, kept] of this._reserved) {
      if (kept === id) this._reserved.delete(at);
    }
    this._reserved.set(url.split('#')[0], id);
  }

  /** Service Workers 1, "Handle Service Worker Client Unload". */
  detach(client: ServiceClient): void {
    if (!this._clients.delete(client.id)) return;
    if (this._latest === client) {
      this._latest = [...this._clients.values()].at(-1) ?? null;
    }
    const registration = client.controller?.registration;
    client.controller = null;
    if (!registration) return;
    if (registration.uninstalling) this._tryClear(registration);
    else void this._tryActivate(registration);
  }

  private _inUse(registration: Registration): boolean {
    for (const client of this._clients.values()) {
      if (client.controller?.registration === registration) return true;
    }
    return false;
  }

  // --- the store -------------------------------------------------------------

  /** What the store holds of an origin that this process does not know, or
   *  knows an older worker of. A registration another process took away goes
   *  as its clients do. */
  private _sync(origin: string): void {
    const kept = new Set<string>();
    for (const { scope, active } of this._keeper.store.scopes(origin)) {
      kept.add(scope);
      const known = this._registrations.get(scope);
      if (known && (!active || known.active?.id === active)) continue;
      if (known && (known.installing || known.waiting)) continue;
      const record = this._keeper.store.load(scope);
      if (record) this._restore(record, known);
    }
    for (const registration of [...this._registrations.values()]) {
      if (
        registration.origin === origin &&
        registration.stored &&
        !kept.has(registration.scope)
      ) {
        this._registrations.delete(registration.scope);
        registration.uninstalling = true;
        this._tryClear(registration);
      }
    }
  }

  /** A registration from the store, its worker's thread not started. */
  private _restore(
    record: HtmlServiceWorkerRecord,
    known: Registration | undefined,
  ): void {
    const registration: Registration = known ?? {
      id: uuid(),
      scope: record.scope,
      origin: record.origin,
      key: record.origin,
      updateViaCache: record.updateViaCache,
      preload: record.preload,
      cookies: record.cookies ?? [],
      index: new Map(),
      lastCheck: record.lastCheck,
      installing: null,
      waiting: null,
      active: null,
      uninstalling: false,
      softUpdate: null,
      stored: true,
    };
    registration.preload = record.preload;
    registration.cookies = record.cookies ?? [];
    registration.index = new Map(record.index ?? []);
    this._watchCookies(registration);
    registration.lastCheck = record.lastCheck;
    if (record.active) {
      const was = registration.active;
      registration.active = this._version(record.active, registration);
      registration.active.state = 'activated';
      if (was) this._redundant(was);
    }
    if (record.waiting) {
      registration.waiting = this._version(record.waiting, registration);
      registration.waiting.state = 'installed';
    }
    this._registrations.set(record.scope, registration);
    if (registration.waiting) void this._tryActivate(registration);
  }

  private _version(
    record: HtmlServiceWorkerVersion,
    registration: Registration,
  ): Version {
    const version = this._makeVersion(
      record.url,
      record.type,
      registration,
      record.id,
    );
    version.handlesFetch = record.handlesFetch;
    version.referrerPolicy = record.referrerPolicy ?? '';
    version.csp = record.csp ?? [];
    version.embedder = record.embedder ?? 'unsafe-none';
    version.landed = new Map(record.landed ?? []);
    version.routes = (record.routes as RouterRule[] | undefined) ?? [];
    for (const script of record.scripts) {
      version.scripts.set(script.url, script);
    }
    return version;
  }

  private _makeVersion(
    url: string,
    type: 'classic' | 'module',
    registration: Registration,
    id: string = uuid(),
  ): Version {
    const version: Version = {
      id,
      url,
      type,
      state: 'parsed',
      registration,
      scripts: new Map(),
      landed: new Map(),
      referrerPolicy: '',
      csp: [],
      embedder: 'unsafe-none',
      handlesFetch: null,
      skipWaiting: false,
      thread: null,
      starting: null,
      started: null,
      busy: 0,
      idle: null,
      activated: [],
      skipped: [],
      routes: [],
    };
    this._versions.set(id, version);
    return version;
  }

  /** A registration kept past the process, where it has a worker that
   *  finished installing. */
  private _persist(registration: Registration): void {
    const { scope, origin, active, waiting } = registration;
    // a third party's is this process's alone: the store keeps a scope once
    if (registration.uninstalling || registration.key !== origin) return;
    if (!active && !waiting) {
      this._keeper.store.delete(scope);
      registration.stored = false;
      return;
    }
    const record = (v: Version | null): HtmlServiceWorkerVersion | null =>
      v && {
        id: v.id,
        url: v.url,
        type: v.type,
        handlesFetch: v.handlesFetch ?? true,
        scripts: [...v.scripts.values()],
        ...(v.landed.size ? { landed: [...v.landed] } : {}),
        ...(v.referrerPolicy ? { referrerPolicy: v.referrerPolicy } : {}),
        ...(v.csp.length ? { csp: v.csp } : {}),
        ...(v.embedder !== 'unsafe-none' ? { embedder: v.embedder } : {}),
        ...(v.routes.length ? { routes: v.routes } : {}),
      };
    this._keeper.store.save({
      scope,
      origin,
      updateViaCache: registration.updateViaCache,
      preload: registration.preload,
      ...(registration.cookies.length ? { cookies: registration.cookies } : {}),
      ...(registration.index.size ? { index: [...registration.index] } : {}),
      lastCheck: registration.lastCheck,
      active: record(active),
      waiting: record(waiting),
    });
    registration.stored = true;
  }

  /** Service Workers 1, "Match Service Worker Registration": the longest
   *  scope that holds the URL. */
  private _match(url: string, key = originOf(url)): Registration | null {
    this._sync(originOf(url));
    let best: Registration | null = null;
    for (const registration of this._registrations.values()) {
      if (
        !registration.uninstalling &&
        registration.key === key &&
        inScope(url, registration.scope) &&
        (!best || registration.scope.length > best.scope.length)
      ) {
        best = registration;
      }
    }
    return best;
  }

  // --- what clients and workers are told ------------------------------------

  private _workerView(version: Version | null): WorkerView | null {
    return version && { i: version.id, u: version.url, s: version.state };
  }

  private _view(registration: Registration): unknown {
    return {
      i: registration.id,
      scope: registration.scope,
      uvc: registration.updateViaCache,
      installing: this._workerView(registration.installing),
      waiting: this._workerView(registration.waiting),
      active: this._workerView(registration.active),
    };
  }

  /** Told to every realm of an origin that may hold an object for it. */
  private _tellOrigin(origin: string, message: unknown): void {
    const text = JSON.stringify(message);
    for (const client of this._clients.values()) {
      if (client.key === origin) client.seams.tell(text);
    }
    for (const version of this._byThread.values()) {
      if (version.registration.key === origin) this._post(version, text);
    }
  }

  private _setRegistration(
    registration: Registration,
    which: 'installing' | 'waiting' | 'active',
    version: Version | null,
  ): void {
    registration[which] = version;
    this._tellOrigin(registration.key, {
      reg: this._view(registration),
    });
  }

  private _setState(version: Version, state: Version['state']): void {
    version.state = state;
    this._tellOrigin(version.registration.key, {
      worker: version.id,
      state,
    });
    if (state === 'activated') {
      for (const go of version.activated.splice(0)) go();
    }
  }

  // --- threads ---------------------------------------------------------------

  private _threadsOf(): PageWorkers {
    if (this._threads) return this._threads;
    const registry = this;
    const latest = (): ReturnType<ServiceClientSeams['workerSeams']> =>
      registry._latest?.seams.workerSeams() ?? {};
    const seams: PageWorkersSeams = {
      fetch: (request, signal, thread) => {
        const version =
          thread === undefined ? null : this._byThread.get(thread);
        // a navigation a worker passes on as it came is still that
        // navigation, of whom it was (Fetch 2.2.5, a request's origin and
        // its client): said to be the worker's, one another site made was
        // the worker's own to its server
        const { event, ...asked } = request;
        const held = event === undefined ? null : this._fetches.get(event);
        return this._network(
          version?.registration.scope ?? '',
          held && held.version === version && held.request.mode === 'navigate'
            ? { ...asked, ...navigating(held.request) }
            : asked,
          signal,
        );
      },
      get webTransport() {
        return latest().webTransport;
      },
      get webSocket() {
        return latest().webSocket;
      },
      get webgl() {
        return latest().webgl;
      },
      get notifications() {
        return latest().notifications;
      },
      get deviceMemory() {
        return latest().deviceMemory;
      },
      permissions: () => latest().permissions?.() ?? {},
      log: (level, text) => latest().log?.(level, text),
      get userAgent() {
        return latest().userAgent ?? registry._keeper.network?.userAgent ?? '';
      },
      get language() {
        return latest().language ?? 'en-US';
      },
      get globalPrivacyControl() {
        return (
          latest().globalPrivacyControl ??
          registry._keeper.network?.globalPrivacyControl ??
          false
        );
      },
      letGo() {},
      message() {},
      // what its script threw that nothing there caught, reported and no
      // more: a worker whose microtask threw as its script ran has started
      // all the same (Service Workers 1, "Run Service Worker", step 14),
      // and whether the script itself came to an end is `started`'s to say,
      // or the thread's going (`exited`), where it died before it ran any
      error: (_id, message, filename, line, column) => {
        latest().log?.(
          'error',
          `A service worker threw: ${message} (${filename}:${line}:${column})`,
        );
      },
      // what a page's worker says never takes the process with it
      service: (id, text, bytes) => {
        try {
          this._fromWorker(id, text, bytes);
        } catch (error) {
          latest().log?.(
            'error',
            `A service worker's message failed: ${String(error)}`,
          );
        }
      },
      script: (id, url, type, written) =>
        this._importScript(id, url, type, written),
      exited: (id) => this._threadGone(id),
      caches: (origin, ask) => Promise.resolve(this.caches(origin, ask)),
      databases: () => (this._databases ??= new MemoryIndexedDB()),
      cookie: (thread, op, url, arg) => this._cookie(thread, op, url, arg),
      // a blob URL one of its origin's clients made: the store is the
      // agent's, and a worker has no page of its own to ask (File API 8.3)
      blob: (thread, url) => {
        const key = this._byThread.get(thread)?.registration.key;
        if (!key) return null;
        for (const client of this._clients.values()) {
          if (client.key !== key || client.seams.frozen()) continue;
          const blob = client.seams.blob?.(url);
          if (blob) return blob;
        }
        return null;
      },
    };
    this._threads = new PageWorkers(seams, MAX_THREADS, true);
    return this._threads;
  }

  /**
   * A service worker's `cookieStore` (Cookie Store API), through the jar the
   * network sends with: held here to the worker's registration's origin,
   * whatever URL its thread names, and read as its own site's, the site for
   * cookies of a service worker being its storage key's.
   */
  private _cookie(
    thread: number,
    op: string,
    url: string,
    arg: string,
  ): Primitive {
    const none = op === 'list' ? '[]' : false;
    const version = this._byThread.get(thread);
    const jar = this._keeper.network?.cookies;
    if (!version || !jar) return none;
    const { origin, scope } = version.registration;
    if (!/^https?:/i.test(url) || originOf(url) !== origin) return none;
    if (op === 'list') {
      const name = arg ? (JSON.parse(arg) as string) : undefined;
      return JSON.stringify(jar.list(url, scope, name));
    }
    if (op === 'store') return jar.setFromInit(url, JSON.parse(arg), scope);
    return none;
  }

  /** What stops the jar telling each registration of the changes its
   *  subscriptions match. */
  private readonly _cookieWatches = new Map<Registration, () => void>();
  /** The changes one change of the jar's told a registration, by each URL
   *  it watches, gathered for one `cookiechange`. */
  private readonly _cookieBatches = new Map<
    Registration,
    {
      changed: Map<string, CookieListItem>;
      deleted: Map<string, CookieListItem>;
    }
  >();

  /**
   * A registration's subscriptions watched (Cookie Store API, "process
   * cookie changes"): the jar is asked, for each URL they name, for the
   * changes a script there would read, and those whose name a subscription
   * of the URL names are its worker's `cookiechange`. Watched again whenever
   * the list changes or the registration is read from the store.
   */
  private _watchCookies(registration: Registration): void {
    this._cookieWatches.get(registration)?.();
    this._cookieWatches.delete(registration);
    const jar = this._keeper.network?.cookies;
    if (!jar?.watchFor || !registration.cookies.length) return;
    const urls = [...new Set(registration.cookies.map((sub) => sub.url))];
    const stops = urls.map((url) =>
      jar.watchFor!(url, registration.scope, (changed, deleted) =>
        this._cookiesChanged(registration, url, changed, deleted),
      ),
    );
    this._cookieWatches.set(registration, () => {
      for (const stop of stops) stop();
    });
  }

  private _cookiesChanged(
    registration: Registration,
    url: string,
    changed: CookieListItem[],
    deleted: CookieListItem[],
  ): void {
    if (
      registration.uninstalling ||
      this._registrations.get(slotOf(registration)) !== registration
    ) {
      this._cookieWatches.get(registration)?.();
      this._cookieWatches.delete(registration);
      return;
    }
    const names = registration.cookies
      .filter((sub) => sub.url === url)
      .map((sub) => sub.name);
    const wanted = (c: CookieListItem) =>
      names.some((name) => name === null || name === c.name);
    let batch = this._cookieBatches.get(registration);
    if (!batch) {
      batch = { changed: new Map(), deleted: new Map() };
      this._cookieBatches.set(registration, batch);
      // every URL's watch is told of one change at once: the event is sent
      // as they are done, each cookie in it once
      queueMicrotask(() => this._sendCookieChange(registration));
    }
    for (const c of changed.filter(wanted)) batch.changed.set(c.name, c);
    for (const c of deleted.filter(wanted)) batch.deleted.set(c.name, c);
  }

  private _sendCookieChange(registration: Registration): void {
    const batch = this._cookieBatches.get(registration);
    this._cookieBatches.delete(registration);
    const version = registration.active;
    if (!batch || !version) return;
    if (!batch.changed.size && !batch.deleted.size) return;
    void this._extendable(version, 'cookiechange', {
      changed: [...batch.changed.values()]
        .filter((c) => !batch.deleted.has(c.name))
        .map((c) => ({ name: c.name, value: c.value })),
      deleted: [...batch.deleted.values()].map((c) => ({ name: c.name })),
    });
  }

  /** The one-off syncs of each registration that are still to come to
   *  something, by tag. */
  private readonly _syncs = new Map<Registration, Map<string, SyncState>>();

  /**
   * A one-off sync asked for (Web Background Synchronization, 3.3): its
   * worker hears `sync` at once, the application having a network while it
   * runs, and where what the event waited on failed, twice more, later each
   * time. One asked for again while it is told is told once more after.
   */
  private _askSync(registration: Registration, tag: string): void {
    let tags = this._syncs.get(registration);
    if (!tags) this._syncs.set(registration, (tags = new Map()));
    const had = tags.get(tag);
    if (had?.firing) {
      had.again = true;
      return;
    }
    clearTimeout(had?.timer);
    const sync: SyncState = { tries: 0, firing: false, again: false };
    tags.set(tag, sync);
    void this._fireSync(registration, tag, sync);
  }

  private async _fireSync(
    registration: Registration,
    tag: string,
    sync: SyncState,
  ): Promise<void> {
    const over = () => {
      const tags = this._syncs.get(registration);
      tags?.delete(tag);
      if (!tags?.size) this._syncs.delete(registration);
    };
    const version = registration.active;
    if (
      !version ||
      registration.uninstalling ||
      this._registrations.get(slotOf(registration)) !== registration
    ) {
      over();
      return;
    }
    sync.firing = true;
    sync.tries += 1;
    const ok = await this._extendable(version, 'sync', {
      tag,
      lastChance: sync.tries >= SYNC_TRIES,
    });
    sync.firing = false;
    if (sync.again) {
      sync.again = false;
      sync.tries = 0;
      void this._fireSync(registration, tag, sync);
      return;
    }
    if (ok || sync.tries >= SYNC_TRIES) {
      over();
      return;
    }
    const timer = setTimeout(
      () => void this._fireSync(registration, tag, sync),
      SYNC_RETRY_MS * 3 ** (sync.tries - 1),
    );
    timer.unref?.();
    sync.timer = timer;
  }

  /** The scripts a storage key's registrations keep, in bytes, and their
   *  addresses: an empty script is a registration all the same. */
  usage(key: string): number {
    // the store keeps a first party's alone, whose key is its origin
    this._sync(key.split('^')[0]);
    let size = 0;
    for (const registration of this._registrations.values()) {
      if (registration.key !== key || registration.uninstalling) continue;
      const { scope, installing, waiting, active } = registration;
      size += scope.length;
      for (const version of [installing, waiting, active]) {
        for (const { url, body } of version?.scripts.values() ?? []) {
          // one of another origin's says nothing of its size, as its errors
          // say nothing of it
          const own = [url, version!.landed.get(url) ?? url].every(
            (at) => originOf(at) === registration.origin,
          );
          size += url.length + (own ? body.length : paddedSize(body.length));
        }
      }
    }
    return size;
  }

  /** `caches`, for a worker with a page to go by or none. */
  caches(origin: string, ask: HtmlCacheAsk): HtmlCacheAnswer {
    const answer = this._askCaches(origin, ask);
    if (answer.usage) {
      answer.usage.serviceWorkerRegistrations = this.usage(origin);
    }
    return answer;
  }
  private _askCaches(origin: string, ask: HtmlCacheAsk): HtmlCacheAnswer {
    const kept = this._keeper.store.caches;
    if (kept) return askCaches(kept, origin, ask);
    const client = this._latest;
    if (client) return client.seams.caches(origin, ask);
    this._ownCaches ??= defaultStorage().caches ?? memoryCaches();
    return askCaches(this._ownCaches, origin, ask);
  }

  private _network(
    scope: string,
    request: FetchRequest,
    signal: AbortSignalLike,
  ): Promise<FetchResponse> {
    const network = this._keeper.network;
    if (network) return network.fetch(scope, request, signal);
    const client = this._latest;
    if (client) return client.seams.fetch(request, signal);
    return Promise.reject(new TypeError('Failed to fetch'));
  }

  /**
   * Service Workers 1, "Run Service Worker": its thread, its script run from
   * what the store has of it, and whether that went. Asked by whatever needs
   * it to hear something, and answered at once where it is running.
   */
  private _start(version: Version): Promise<boolean> {
    if (version.thread !== null && !version.started) {
      this._touch(version);
      return Promise.resolve(true);
    }
    if (version.starting) return version.starting;
    const main = version.scripts.get(version.url);
    if (!main || version.state === 'redundant') return Promise.resolve(false);
    const started = new Promise<boolean>((resolve) => {
      const threads = this._threadsOf();
      const { registration } = version;
      const id = threads.start({
        url: version.url,
        type: version.type,
        name: '',
        source: textOf(main.body),
        origin: registration.origin,
        storage: registration.key,
        secure: true,
        keySecrets: this._latest?.seams.workerSeams().keySecrets ?? [],
        ...(this._latest?.seams.workerSeams().mayIsolate && {
          mayIsolate: true,
        }),
        referrerPolicy: version.referrerPolicy,
        csp: version.csp,
        embedder: version.embedder,
        service: {
          scope: registration.scope,
          worker: this._workerView(version),
          registration: this._view(registration),
        },
      });
      version.thread = id;
      this._byThread.set(id, version);
      // what asked to start it is waiting on it
      threads.hold(id, true);
      const timer = setTimeout(() => {
        if (!version.started) return;
        version.started = null;
        resolve(false);
      }, START_MS);
      timer.unref?.();
      version.started = (ran) => {
        clearTimeout(timer);
        if (version.busy === 0) threads.hold(id, false);
        resolve(ran);
      };
    });
    version.starting = started.then((ran) => {
      version.starting = null;
      version.started = null;
      if (!ran) this._stop(version);
      else this._touch(version);
      return ran;
    });
    return version.starting;
  }

  /** A worker with nothing to do gives its thread up after a while. */
  private _touch(version: Version): void {
    if (version.idle !== null) clearTimeout(version.idle);
    version.idle = null;
    if (version.busy > 0 || version.thread === null) return;
    const timer = setTimeout(() => {
      version.idle = null;
      if (version.busy === 0) this._stop(version);
    }, this._keeper.idleMs);
    timer.unref?.();
    version.idle = timer;
  }

  private _stop(version: Version): void {
    const { thread } = version;
    if (thread === null) return;
    version.thread = null;
    this._byThread.delete(thread);
    this._threads?.end(thread);
    this._finishAll(version);
  }

  private _threadGone(thread: number): void {
    const version = this._byThread.get(thread);
    if (!version) return;
    version.thread = null;
    this._byThread.delete(thread);
    if (version.started) {
      const started = version.started;
      version.started = null;
      started(false);
    }
    this._finishAll(version);
  }

  /** What was waiting on a thread that went hears it went: a fetch goes to
   *  the network, as one to a worker that cannot run does. */
  private _finishAll(version: Version): void {
    for (const [n, pending] of this._events) {
      if (pending.version !== version) continue;
      this._events.delete(n);
      pending.done(false);
    }
    for (const [f, pending] of this._fetches) {
      if (pending.version !== version) continue;
      this._fetches.delete(f);
      if (pending.body) pending.body.end('The worker stopped.');
      else pending.resolve(null);
    }
    version.busy = 0;
  }

  private _post(version: Version, text: string): void {
    if (version.thread !== null) this._threads?.service(version.thread, text);
  }

  /** Something is under way in a worker. */
  private _begin(version: Version): void {
    version.busy += 1;
    if (version.idle !== null) clearTimeout(version.idle);
    version.idle = null;
    if (version.thread !== null) this._threads?.hold(version.thread, true);
  }

  private _end(version: Version): void {
    version.busy = Math.max(0, version.busy - 1);
    if (version.busy > 0) return;
    if (version.thread !== null) this._threads?.hold(version.thread, false);
    this._touch(version);
    const { registration } = version;
    if (registration.uninstalling) this._tryClear(registration);
    else if (registration.active === version) {
      void this._tryActivate(registration);
    }
  }

  /** An event a worker can keep alive (`ExtendableEvent`), and whether what
   *  it waited on came to anything. */
  private async _extendable(
    version: Version,
    type: string,
    fields: Record<string, unknown> = {},
    posted?: () => void,
  ): Promise<boolean> {
    if (!(await this._start(version))) return false;
    const n = ++this._serial;
    this._begin(version);
    return new Promise<boolean>((resolve) => {
      this._events.set(n, {
        version,
        done: (ok) => {
          this._end(version);
          resolve(ok);
        },
      });
      this._post(version, JSON.stringify({ event: type, n, ...fields }));
      posted?.();
    });
  }

  /** Each script a worker imports: the one the store has, or, while it
   *  installs, the network's, kept for the next time it runs (Service Workers
   *  1, "importScripts"). Past that, one it did not import is no script. A
   *  JSON or a text module it imports is held to what that is (`type`). */
  private async _importScript(
    thread: number,
    url: string,
    type?: ValueModule,
    written?: CspRequest['written'],
  ): Promise<string | null | { source: string; url: string }> {
    const version = this._byThread.get(thread);
    if (!version) return null;
    // with where it landed, which says whose it is: what another origin's
    // throws is a `NetworkError`, as one a page's worker imports is
    const answer = (body: Uint8Array) => ({
      source: textOf(body),
      url: version.landed.get(url) ?? url,
    });
    const kept = version.scripts.get(url);
    if (kept) return answer(kept.body);
    if (version.state !== 'parsed' && version.state !== 'installing') {
      return null;
    }
    // a module's import is its graph's, fetched under the job's client
    if (
      version.type === 'module' &&
      version.allows &&
      !version.allows(url, written, type)
    ) {
      return null;
    }
    try {
      const script = await this._fetchScript(
        url,
        version.registration,
        false,
        type,
        undefined,
        false,
        version.type === 'classic' ? version.embedder : null,
        version.type === 'module',
      );
      const {
        referrerPolicy: _policy,
        csp: _csp,
        embedder: _embedder,
        landed,
        ...kept
      } = script;
      version.scripts.set(url, kept);
      if (landed) version.landed.set(url, landed);
      return answer(script.body);
    } catch {
      return null;
    }
  }

  // --- jobs ------------------------------------------------------------------

  private _enqueue(job: Job): void {
    const queue = this._queues.get(job.scope) ?? [];
    this._queues.set(job.scope, queue);
    const last = queue.at(-1);
    // a job the same as the one queued last shares its result, unless that
    // one has begun (Service Workers 1, "Schedule Job")
    if (
      last &&
      queue.length > 1 &&
      last.kind === job.kind &&
      last.key === job.key &&
      last.script === job.script &&
      last.type === job.type &&
      last.updateViaCache === job.updateViaCache
    ) {
      last.answers.push(...job.answers);
      return;
    }
    queue.push(job);
    // begun in a task of its own: what it tells is never told inside the op
    // that asked
    if (queue.length === 1) setTimeout(() => void this._next(job.scope), 0);
  }

  private async _next(scope: string): Promise<void> {
    const queue = this._queues.get(scope);
    const job = queue?.[0];
    if (!job) {
      this._queues.delete(scope);
      return;
    }
    try {
      if (job.kind === 'unregister') this._unregister(job);
      else if (job.kind === 'register') await this._register(job);
      else {
        await this._update(
          job,
          this._registrations.get(slot(job.key ?? originOf(scope), scope)) ??
            null,
        );
      }
    } catch (error) {
      for (const answer of job.answers.splice(0)) {
        answer.reject(
          error instanceof JobError
            ? error
            : new JobError('TypeError', String(error)),
        );
      }
    }
    queue!.shift();
    if (queue!.length) void this._next(scope);
    else this._queues.delete(scope);
  }

  private _resolve(job: Job, value: Registration | boolean): void {
    for (const answer of job.answers.splice(0)) answer.resolve(value);
  }

  /** Service Workers 1, "Register". */
  private async _register(job: Job): Promise<void> {
    this._sync(originOf(job.scope));
    const key = job.key ?? originOf(job.scope);
    let registration = this._registrations.get(slot(key, job.scope));
    if (registration) {
      const newest =
        registration.installing ?? registration.waiting ?? registration.active;
      if (
        newest &&
        newest.url === job.script &&
        newest.type === job.type &&
        registration.updateViaCache === job.updateViaCache
      ) {
        this._resolve(job, registration);
        return;
      }
      if (registration.updateViaCache !== job.updateViaCache) {
        // told whether or not a new worker comes of it, or another document's
        // object for the registration reads the mode it had
        registration.updateViaCache = job.updateViaCache;
        this._tellOrigin(registration.key, { reg: this._view(registration) });
      }
    } else {
      registration = {
        id: uuid(),
        scope: job.scope,
        origin: originOf(job.scope),
        key,
        updateViaCache: job.updateViaCache,
        preload: { enabled: false, header: 'true' },
        cookies: [],
        index: new Map(),
        lastCheck: 0,
        installing: null,
        waiting: null,
        active: null,
        uninstalling: false,
        softUpdate: null,
        stored: false,
      };
      this._registrations.set(slot(key, job.scope), registration);
    }
    await this._update(job, registration);
  }

  /** Whether a registration goes with the job that failed to give it a
   *  worker (Service Workers 1, "Clear Registration"). */
  private _dropEmpty(registration: Registration): void {
    if (
      registration.installing ||
      registration.waiting ||
      registration.active
    ) {
      return;
    }
    if (this._registrations.get(slotOf(registration)) === registration) {
      this._registrations.delete(slotOf(registration));
    }
    if (registration.key === registration.origin) {
      this._keeper.store.delete(registration.scope);
    }
  }

  /** Service Workers 1, "Update": its script asked for, compared with what
   *  it has, and a new worker made of what is new. */
  private async _update(
    job: Job,
    registration: Registration | null,
  ): Promise<void> {
    if (!registration || registration.uninstalling) {
      throw new JobError(
        'TypeError',
        'Failed to update a ServiceWorker: the registration is gone.',
      );
    }
    const newest =
      registration.installing ?? registration.waiting ?? registration.active;
    if (job.kind === 'update' && newest && newest.url !== job.script) {
      throw new JobError(
        'TypeError',
        'Failed to update a ServiceWorker: its script changed.',
      );
    }
    const type = job.kind === 'update' && newest ? newest.type : job.type;
    let main: HtmlServiceWorkerScript & {
      referrerPolicy?: string;
      csp?: [string, string][];
      embedder?: EmbedderPolicy;
    };
    try {
      main = await this._fetchScript(
        job.script,
        registration,
        true,
        undefined,
        job.referrer,
        job.kind === 'update',
        null,
        job.type === 'module',
      );
    } catch (error) {
      if (job.kind === 'register') this._dropEmpty(registration);
      throw error;
    }
    if (registration.uninstalling) throw clearedError(registration);
    registration.lastCheck = Date.now();
    if (
      newest &&
      newest.url === job.script &&
      newest.type === type &&
      (await this._sameAs(newest, main))
    ) {
      this._persist(registration);
      this._resolve(job, registration);
      return;
    }
    const version = this._makeVersion(job.script, type, registration);
    // its policy container is its main script's response's (Service
    // Workers 1, "Run Service Worker"), and its script what is kept
    const { referrerPolicy, csp, embedder, ...script } = main;
    version.referrerPolicy = referrerPolicy ?? '';
    version.csp = csp ?? [];
    version.embedder = embedder ?? 'unsafe-none';
    version.scripts.set(job.script, script);
    version.allows = job.allows;
    const ran = await this._start(version);
    // the graph is fetched by the time it has run once: its imports past
    // that are no job's, and the client is not held
    version.allows = undefined;
    if (!ran) {
      this._forget(version);
      this._dropEmpty(registration);
      if (registration.uninstalling) throw clearedError(registration);
      throw new JobError(
        'TypeError',
        `Failed to register a ServiceWorker for scope ('${registration.scope}') with script ('${job.script}'): ServiceWorker script evaluation failed`,
      );
    }
    await this._install(job, registration, version);
  }

  /** Whether a worker's scripts are what the network has now: its main
   *  script, and each it imported (Service Workers 1, "hasUpdatedResources"). */
  private async _sameAs(
    version: Version,
    main: HtmlServiceWorkerScript,
  ): Promise<boolean> {
    const held = version.scripts.get(version.url);
    if (!held || !sameBytes(held.body, main.body)) return false;
    for (const script of version.scripts.values()) {
      if (script.url === version.url) continue;
      try {
        const now = await this._fetchScript(
          script.url,
          version.registration,
          false,
          undefined,
          undefined,
          false,
          null,
          version.type === 'module',
        );
        if (!sameBytes(now.body, script.body)) return false;
      } catch {
        // one that is there no more is no change (Service Workers 1,
        // "Update", a bad import script response is passed over)
      }
    }
    return true;
  }

  /** A script, from the network, held to what a worker's script is held to
   *  (Service Workers 1, "Update", its fetch's steps). */
  private async _fetchScript(
    url: string,
    registration: Registration,
    main: boolean,
    module?: ValueModule,
    /** The job's referrer, for its main script. */
    referrer?: string,
    /** That the job is an update's and no `register()`'s. */
    updating = false,
    /** For a classic worker's import, a `no-cors` request, the worker's
     *  embedder policy, which another origin's script is held to. */
    embedder: EmbedderPolicy | null = null,
    /** For a module worker's graph, whose requests carry no credentials
     *  (Service Workers 1, "Update", step 8.8). */
    graph = false,
  ): Promise<
    HtmlServiceWorkerScript & {
      referrerPolicy: string;
      csp: [string, string][];
      embedder: EmbedderPolicy;
      /** Where a redirect took it. */
      landed?: string;
    }
  > {
    // a `data:` URL's is its own response, as any script's is (Fetch,
    // "scheme fetch"), which no network is asked for
    if (!main && /^data:/i.test(url)) {
      const read = readDataUrl(url);
      const type = read?.type ?? '';
      if (
        !read ||
        !(module ? moduleTypeAllows(type, module) : JS_MIME.test(type))
      ) {
        throw new JobError('TypeError', `The script '${url}' is no script.`);
      }
      return {
        url,
        type,
        body: read.bytes,
        referrerPolicy: '',
        csp: [],
        embedder: 'unsafe-none',
      };
    }
    let response: FetchResponse;
    try {
      response = await this._network(
        registration.scope,
        {
          url,
          method: 'GET',
          // the HTTP cache's word is asked again of the server for the main
          // script but under `all`, for an import under `none` alone, and for
          // either once a day has gone by (Service Workers 1, "Update", and
          // "importScripts")
          ...((main
            ? registration.updateViaCache !== 'all'
            : registration.updateViaCache === 'none') ||
          (registration.lastCheck > 0 &&
            Date.now() - registration.lastCheck > UPDATE_EVERY_MS)
            ? { cache: 'no-cache' }
            : {}),
          // the main script's alone: an import is any other script, or the
          // JSON or text module it names
          headers: main
            ? [['service-worker', 'script']]
            : module
              ? [['accept', MODULE_ACCEPT[module]]]
              : [],
          body: null,
          credentials: graph ? 'omit' : 'same-origin',
          // a worker's script, and what it imports a script's
          mode: main ? 'same-origin' : 'no-cors',
          destination: main ? 'serviceworker' : (module ?? 'script'),
          ...(referrer !== undefined && {
            referrer: determineReferrer(
              referrer,
              url,
              'strict-origin-when-cross-origin',
            ),
          }),
        },
        new AbortController().signal,
      );
    } catch {
      throw new JobError(
        'TypeError',
        `Failed to register a ServiceWorker for scope ('${registration.scope}') with script ('${url}'): An unknown error occurred when fetching the script.`,
      );
    }
    if (
      embedder &&
      corpBlocked(
        originOf(registration.scope),
        response.url || url,
        response.headers,
        registrableSite,
        embedder,
      )
    ) {
      throw new JobError(
        'TypeError',
        `The script '${url}' is kept from the worker by a Cross-Origin-Resource-Policy.`,
      );
    }
    // the main script's alone: what it imports may be redirected, whatever
    // its scope (WPT's registration-scope-module-static-import). A
    // `register()` is refused by a `SecurityError`, and an update fails as
    // any script that did not come does (WPT's registration-security-error
    // and update)
    if (main && response.redirected) {
      throw new JobError(
        updating ? 'TypeError' : 'SecurityError',
        `Failed to ${updating ? 'update' : 'register'} a ServiceWorker for scope ('${registration.scope}') with script ('${url}'): The script resource is behind a redirect, which is disallowed.`,
      );
    }
    if (response.status < 200 || response.status > 299) {
      throw new JobError(
        'TypeError',
        `Failed to register a ServiceWorker for scope ('${registration.scope}') with script ('${url}'): A bad HTTP response code (${response.status}) was received when fetching the script.`,
      );
    }
    const type = headerIn(response.headers, 'content-type') ?? '';
    if (
      module
        ? !moduleTypeAllows(type, module)
        : !JS_MIME.test(type.split(';')[0].trim().toLowerCase())
    ) {
      throw new JobError(
        'SecurityError',
        `Failed to register a ServiceWorker for scope ('${registration.scope}') with script ('${url}'): The script has an unsupported MIME type ('${type}').`,
      );
    }
    if (main) {
      const allowed = headerIn(response.headers, 'service-worker-allowed');
      const script = new URL(url);
      let max: string | null;
      if (allowed === null) max = script.pathname.replace(/[^/]*$/, '');
      else {
        // another origin's path allows nothing, nor does what is no URL
        // (Service Workers 1, "Update", the max scope string null)
        let limit: { origin: string; pathname: string } | null = null;
        try {
          limit = new URL(allowed, script);
        } catch {}
        max = limit?.origin === script.origin ? limit.pathname : null;
      }
      const path = new URL(registration.scope).pathname;
      if (max === null || !path.startsWith(max)) {
        throw new JobError(
          'SecurityError',
          `Failed to register a ServiceWorker for scope ('${registration.scope}') with script ('${url}'): The path of the provided scope ('${path}') is not under the max scope allowed ('${max ?? allowed}'). Adjust the scope, move the Service Worker script, or use the Service-Worker-Allowed HTTP header to allow the scope.`,
        );
      }
    }
    return {
      url,
      type,
      body: responseBytes(response),
      referrerPolicy: referrerPolicyOfHeaders(response.headers),
      // its Content Security Policies, which its realm is held to as one
      // fetched from its response is
      csp: cspHeadersOf(response.headers),
      // and its embedder policy, which a service worker's realm is under
      embedder: embedderPolicyOf(response.headers, true),
      ...(response.url && response.url !== url ? { landed: response.url } : {}),
    };
  }

  /** A worker that came to nothing. */
  private _forget(version: Version): void {
    this._stop(version);
    version.state = 'redundant';
    this._versions.delete(version.id);
  }

  /** Service Workers 1, "Install". The job's promise is kept as it starts,
   *  and the job is over once it has finished. */
  private async _install(
    job: Job,
    registration: Registration,
    version: Version,
  ): Promise<void> {
    this._setRegistration(registration, 'installing', version);
    this._setState(version, 'installing');
    this._resolve(job, registration);
    this._tellOrigin(registration.key, { found: registration.id });
    const installed = await this._extendable(version, 'install');
    if (!installed || registration.installing !== version) {
      if (registration.installing === version) {
        this._setRegistration(registration, 'installing', null);
      }
      this._redundant(version);
      this._dropEmpty(registration);
      return;
    }
    const was = registration.waiting;
    if (was) this._redundant(was);
    registration.installing = null;
    this._setRegistration(registration, 'waiting', version);
    this._setState(version, 'installed');
    this._persist(registration);
    // the job's over: what comes after it waits on the clients, and a page
    // that does not leave would hold every later job of the scope
    setTimeout(() => void this._tryActivate(registration), 0);
  }

  /** A worker that will do nothing more. */
  private _redundant(version: Version): void {
    if (version.state === 'redundant') return;
    this._stop(version);
    const { registration } = version;
    for (const which of ['installing', 'waiting', 'active'] as const) {
      if (registration[which] === version) {
        this._setRegistration(registration, which, null);
      }
    }
    this._setState(version, 'redundant');
    for (const go of version.activated.splice(0)) go();
    this._versions.delete(version.id);
  }

  /** Service Workers 1, "Try Activate". */
  private async _tryActivate(registration: Registration): Promise<void> {
    const { waiting, active } = registration;
    if (!waiting) return;
    if (active?.state === 'activating') return;
    if (
      !active ||
      (active.busy === 0 && (!this._inUse(registration) || waiting.skipWaiting))
    ) {
      await this._activate(registration);
    }
  }

  /** Service Workers 1, "Activate". */
  private async _activate(registration: Registration): Promise<void> {
    const next = registration.waiting;
    if (!next) return;
    const was = registration.active;
    registration.waiting = null;
    if (was) this._redundant(was);
    registration.active = next;
    this._tellOrigin(registration.key, {
      reg: this._view(registration),
    });
    this._setState(next, 'activating');
    this._persist(registration);
    for (const client of this._clients.values()) {
      if (client.controller?.registration === registration) {
        this._control(client, next);
      }
      if (client.readyAsked !== null) this._ready(client);
    }
    await this._extendable(next, 'activate', {}, () => {
      for (const go of next.skipped.splice(0)) go();
    });
    if (next.state === 'activating') this._setState(next, 'activated');
    if (registration.uninstalling) this._tryClear(registration);
  }

  private _control(client: ServiceClient, version: Version): void {
    client.controller = version;
    client.seams.tell(
      JSON.stringify({ controller: this._workerView(version) }),
    );
  }

  /** `navigator.serviceWorker.ready`, where the scope that holds its client
   *  has an active worker. */
  private _ready(client: ServiceClient): void {
    if (client.readyAsked === null) return;
    const registration = this._match(client.scopeUrl, client.key);
    if (!registration?.active) return;
    const n = client.readyAsked;
    client.readyAsked = null;
    client.seams.tell(
      JSON.stringify({ a: n, registration: this._view(registration) }),
    );
  }

  /** Service Workers 1, "Unregister". */
  private _unregister(job: Job): void {
    const at = slot(job.key ?? originOf(job.scope), job.scope);
    const registration = this._registrations.get(at);
    if (!registration) {
      this._resolve(job, false);
      return;
    }
    this._registrations.delete(at);
    registration.uninstalling = true;
    if (registration.key === registration.origin) {
      this._keeper.store.delete(job.scope);
    }
    this._resolve(job, true);
    // a document of its in the back-forward cache is not brought back with a
    // controller that is gone: it is let go, as Firefox does (WPT's
    // back-forward-cache/service-worker-unregister)
    for (const client of [...this._clients.values()]) {
      if (client.controller?.registration === registration) {
        this._evicted(client);
      }
    }
    this._tryClear(registration);
  }

  /** Service Workers 1, "Try Clear Registration": nothing uses it, and its
   *  workers are finished. */
  private _tryClear(registration: Registration): void {
    if (!registration.uninstalling || this._inUse(registration)) return;
    for (const which of ['installing', 'waiting', 'active'] as const) {
      const version = registration[which];
      if (version?.busy) return;
    }
    for (const which of ['installing', 'waiting', 'active'] as const) {
      const version = registration[which];
      if (version) this._redundant(version);
    }
  }

  /**
   * An origin's own registrations cleared without waiting for the documents
   * they control (Service Workers 1, "Clear Registration", as Clear Site Data
   * 4.2.3 runs it): each worker redundant, whatever it is doing, each client
   * with no controller and told so. One unregistered already, which waits for
   * its clients or its worker to be done, goes with the rest.
   */
  clear(origin: string): void {
    const going = new Set<Registration>();
    for (const { registration } of this._versions.values()) {
      if (registration.key === origin) going.add(registration);
    }
    for (const registration of this._registrations.values()) {
      if (registration.key === origin) going.add(registration);
    }
    for (const registration of going) {
      const at = slot(registration.key, registration.scope);
      if (this._registrations.get(at) === registration) {
        this._registrations.delete(at);
      }
      registration.uninstalling = true;
      if (registration.softUpdate !== null) {
        clearTimeout(registration.softUpdate);
        registration.softUpdate = null;
      }
      for (const client of this._clients.values()) {
        if (client.controller?.registration !== registration) continue;
        client.controller = null;
        client.seams.tell(JSON.stringify({ controller: null }));
      }
      for (const which of ['installing', 'waiting', 'active'] as const) {
        const version = registration[which];
        if (version) this._redundant(version);
      }
    }
    // and one whose script is still to run is no worker of a registration
    // yet: its thread ends, and the job that made it with it
    for (const version of [...this._versions.values()]) {
      if (!going.has(version.registration) || version.state !== 'parsed') {
        continue;
      }
      const { started } = version;
      version.started = null;
      this._stop(version);
      started?.(false);
    }
  }

  /** Service Workers 1, "Soft Update": a navigation asks about its worker's
   *  script, a moment after the page has what it asked for. */
  private _softUpdate(registration: Registration): void {
    if (registration.softUpdate !== null) return;
    const timer = setTimeout(() => {
      registration.softUpdate = null;
      const newest =
        registration.installing ?? registration.waiting ?? registration.active;
      if (!newest || registration.uninstalling) return;
      this._enqueue({
        kind: 'update',
        scope: registration.scope,
        script: newest.url,
        type: newest.type,
        updateViaCache: registration.updateViaCache,
        key: registration.key,
        answers: [{ resolve() {}, reject() {} }],
      });
    }, SOFT_UPDATE_MS);
    timer.unref?.();
    registration.softUpdate = timer;
  }

  // --- fetch -----------------------------------------------------------------

  /** Whether a third party's registration of `key` holds `url`
   *  (`HtmlServiceWorkers.controls`). */
  controlsKeyed(url: string, key: string): boolean {
    return this._match(url, key) !== null;
  }

  /** A navigation (`HtmlServiceWorkers.navigation`). */
  async navigation(
    request: HtmlServiceWorkerRequest,
    signal: AbortSignalLike,
  ): Promise<FetchResponse | null> {
    const registration = this._match(request.url, request.storageKey);
    const version = registration?.active;
    if (!registration || !version) return null;
    // a prefetch makes no client, and says none (WICG/nav-speculation#346)
    const { resultingId, ...asked } = request;
    const resulting = request.prefetch ? '' : (resultingId ?? uuid());
    if (resulting) this.reserve(request.url, resulting);
    // and its worker's script is asked about after, one that answered with an
    // error above all: a worker that breaks its pages is mended so (Service
    // Workers 1, "Handle Fetch", its soft update)
    return this._dispatch(
      version,
      // a navigation follows its redirects itself, so its request's mode is
      // `manual` (HTML 7.4.5, "create navigation params by fetching"), and a
      // worker's `fetch(event.request)` answers one with an opaque redirect
      {
        ...asked,
        redirect: 'manual',
        // what a browser's navigation says of itself, and a worker tells one
        // by: developer.chrome.com's sends a request with this `Accept` and
        // `Upgrade-Insecure-Requests` to the network, and answers any other
        // for a page from its cache, with a shell that has no scripts
        headers: navigationHeaders(request.headers),
        // no client's: a navigation's is the one it makes, which is its
        // `resultingClientId` (WPT's fetch-event)
        clientId: '',
      },
      signal,
      resulting,
      registration.preload.enabled,
    ).finally(() => this._softUpdate(registration));
  }

  /** A subresource of a controlled client, or a worker's own script
   *  (`own`): that is its creator's request, and the worker is the client it
   *  results in (Service Workers 1, "Handle Fetch", its reserved client). */
  subresource(
    client: ServiceClient,
    request: HtmlServiceWorkerRequest,
    signal: AbortSignalLike,
    own = false,
  ): Promise<FetchResponse | null> {
    const version = client.controller;
    if (!version) return Promise.resolve(null);
    const creator = own ? client.creator : null;
    return this._dispatch(
      version,
      { ...request, clientId: (creator ?? client).id },
      signal,
      creator ? client.id : '',
      false,
    );
  }

  /**
   * Service Workers 1, "Handle Fetch": what a worker's `fetch` event comes to.
   * Null where the network is to answer: no handler, no `respondWith`, or a
   * worker that could not be run. A rejection is a network error, which is
   * what a `respondWith` that came to nothing is.
   */
  private async _dispatch(
    version: Version,
    request: HtmlServiceWorkerRequest,
    signal: AbortSignalLike,
    resultingClientId: string,
    preload: boolean,
  ): Promise<FetchResponse | null> {
    // a worker with no handler and no routes has nothing to say of it, so
    // nothing waits for it to be activated
    if (version.handlesFetch === false && !version.routes.length) return null;
    if (version.state === 'activating') {
      await new Promise<void>((go) => version.activated.push(go));
    }
    if (version.state !== 'activated') return null;
    // its routes first (Service Workers 1, "Get Router Source")
    const source = this._routeOf(version, request);
    if (source === 'network') return null;
    if (source !== null && typeof source === 'object') {
      return this._fromCache(version, request, source.cacheName ?? null);
    }
    if (source === 'cache') return this._fromCache(version, request, null);
    const event = (): Promise<FetchResponse | null> =>
      this._fetchEvent(version, request, signal, resultingClientId, preload);
    if (source === 'race-network-and-fetch-handler') {
      return this._race(version, request, signal, event);
    }
    return event();
  }

  /** The first of a worker's routes whose condition the request meets, and
   *  where it says to go, or null where none does. */
  private _routeOf(
    version: Version,
    request: HtmlServiceWorkerRequest,
  ): RouterSource | null {
    if (!version.routes.length) return null;
    const running = version.thread !== null && !version.starting;
    for (const rule of version.routes) {
      if (this._meets(rule.condition, request, running)) return rule.source;
    }
    return null;
  }

  /** "Match Router Condition". */
  private _meets(
    condition: RouterCondition,
    request: HtmlServiceWorkerRequest,
    running: boolean,
  ): boolean {
    if (condition.or) {
      return condition.or.some((each) => this._meets(each, request, running));
    }
    if (condition.not) return !this._meets(condition.not, request, running);
    if (
      condition.urlPattern !== undefined &&
      !routerPattern(condition.urlPattern)?.test(request.url)
    ) {
      return false;
    }
    if (
      condition.requestMethod !== undefined &&
      condition.requestMethod !== request.method
    ) {
      return false;
    }
    if (
      condition.requestMode !== undefined &&
      condition.requestMode !== request.mode
    ) {
      return false;
    }
    if (
      condition.requestDestination !== undefined &&
      condition.requestDestination !== (request.destination ?? '')
    ) {
      return false;
    }
    if (
      condition.runningStatus !== undefined &&
      (condition.runningStatus === 'running') !== running
    ) {
      return false;
    }
    return true;
  }

  /** A route to the cache: what the worker's origin keeps for the request,
   *  in the cache named or in any, or null for the network where nothing
   *  is kept. */
  private _fromCache(
    version: Version,
    request: HtmlServiceWorkerRequest,
    name: string | null,
  ): FetchResponse | null {
    const answer = this.caches(version.registration.key, {
      op: 'match',
      name,
      request: {
        url: request.url,
        method: request.method,
        headers: request.headers,
        mode: request.mode,
        credentials: request.credentials ?? 'same-origin',
        destination: request.destination,
      },
      options: {},
    });
    const found = answer.responses?.[0];
    if (!found) return null;
    return {
      url: found.url || request.url,
      status: found.status,
      statusText: found.statusText,
      redirected: found.redirected,
      headers: found.headers,
      body: textOf(found.bytes),
      bytes: found.bytes,
      type: found.type as FetchResponse['type'],
    };
  }

  /** `race-network-and-fetch-handler`: the network and the worker's `fetch`
   *  event at once, and whichever answers first; the network's where the
   *  worker falls back. */
  private _race(
    version: Version,
    request: HtmlServiceWorkerRequest,
    signal: AbortSignalLike,
    event: () => Promise<FetchResponse | null>,
  ): Promise<FetchResponse | null> {
    const network = this._network(version.registration.scope, request, signal);
    // a network error is the worker's turn to answer, and nobody's to hear
    network.catch(() => {});
    return new Promise<FetchResponse | null>((resolve, reject) => {
      let settled = false;
      const settle = (answer: FetchResponse | null): void => {
        if (settled) return;
        settled = true;
        resolve(answer);
      };
      network.then(settle, () => {});
      event().then(
        (answer) => {
          if (answer) settle(answer);
          else network.then(settle, (error) => !settled && reject(error));
        },
        () => network.then(settle, (error) => !settled && reject(error)),
      );
    });
  }

  /**
   * The worker's `fetch` event itself, where its routes send a request to it
   * or say nothing of one.
   */
  private async _fetchEvent(
    version: Version,
    request: HtmlServiceWorkerRequest,
    signal: AbortSignalLike,
    resultingClientId: string,
    preload: boolean,
  ): Promise<FetchResponse | null> {
    if (version.handlesFetch === false) return null;
    if (!(await this._start(version))) return null;
    if (!version.handlesFetch) return null;
    if (signal.aborted) throw new TypeError('The fetch was aborted.');
    const f = ++this._serial;
    this._begin(version);
    const wire = {
      url: request.url,
      method: request.method,
      headers: request.headers,
      base64: request.bytes
        ? base64Of(request.bytes)
        : request.body
          ? base64Of(utf8(request.body))
          : null,
      mode: request.mode,
      credentials: request.credentials ?? 'same-origin',
      // a reload's is asked of the server again (HTML 7.4.5)
      cache: request.cache ?? (request.reload ? 'no-cache' : 'default'),
      redirect: request.redirect ?? 'follow',
      referrer: request.referrer ?? '',
      referrerPolicy: request.referrerPolicy ?? '',
      integrity: request.integrity ?? '',
      destination: request.destination,
      reload: !!request.reload,
      history: !!request.history,
      keepalive: !!request.keepalive,
    };
    return new Promise<FetchResponse | null>((resolve, reject) => {
      this._fetches.set(f, {
        version,
        request,
        resolve: (answer) => {
          this._end(version);
          resolve(answer);
        },
        reject: (error) => {
          this._end(version);
          reject(error);
        },
        body: null,
      });
      signal.addEventListener(
        'abort',
        () => {
          const pending = this._fetches.get(f);
          // a fetch the worker has answered, body and all, is over: its
          // request's signal is not aborted after it (Fetch 4.1, a fetch
          // controller aborts only a fetch under way), and a worker that
          // fetches `event.request` again once it responded goes on
          if (!pending) return;
          this._post(version, JSON.stringify({ abort: f }));
          if (pending?.body) {
            this._fetches.delete(f);
            pending.body.end('The fetch was aborted.');
            this._end(version);
          } else if (pending) {
            this._fetches.delete(f);
            pending.reject(new TypeError('The fetch was aborted.'));
          }
        },
        { once: true },
      );
      this._post(
        version,
        JSON.stringify({
          event: 'fetch',
          f,
          request: request.mode === 'navigate' ? { ...wire, event: f } : wire,
          clientId: request.clientId ?? '',
          resultingClientId,
          preload,
        }),
      );
      if (preload) void this._preload(version, f, request);
    });
  }

  /** `navigationPreload`: the navigation's request made as the worker starts
   *  on it, so a worker that wants it does not wait for itself. Its response
   *  is the worker's at its head, and its body follows as it comes: a page
   *  whose body breaks off has a response, whose body errors. A redirect is
   *  not followed, as the navigation's own is not (Service Workers 1,
   *  "Handle Fetch", and HTML 7.4.5): the worker has it opaque. */
  private async _preload(
    version: Version,
    f: number,
    request: HtmlServiceWorkerRequest,
  ): Promise<void> {
    const { registration } = version;
    const said = (message: Record<string, unknown>): void =>
      this._post(version, JSON.stringify({ preloaded: f, ...message }));
    const clock: ResourceClock = { start: performance.now(), hops: [] };
    // the worker's entry for it, told before what a script hears of its end,
    // with how long ago its times are measured from: the two threads' clocks
    // have origins of their own
    const timed = (failed = false): Record<string, unknown> => {
      clock.end = performance.now();
      if (failed) clock.failed = true;
      const timing = resourceEntry(clock, {
        name: request.url.split('#')[0],
        initiatorType: 'navigation',
        origin: originOf(registration.scope),
        mode: 'navigate',
      });
      return timing ? { timing, now: performance.now() } : {};
    };
    // held to the worker's `Connection-Allowlist`, whose request it is
    if (outsideAllowlist(version, request.url)) {
      said({ ...timed(true), failed: true });
      return;
    }
    let response: FetchResponse;
    try {
      response = await this._network(
        registration.scope,
        {
          ...navigating(request),
          destination: request.destination,
          url: request.url,
          method: request.method,
          headers: [
            ...request.headers,
            ['service-worker-navigation-preload', registration.preload.header],
          ],
          body: request.body,
          ...(request.bytes ? { bytes: request.bytes } : {}),
          credentials: 'include',
          redirect: 'manual',
          stream: true,
        },
        new AbortController().signal,
      );
    } catch {
      said({ ...timed(true), failed: true });
      return;
    }
    clock.hops.push({
      url: response.url || request.url,
      sent: clock.start,
      answered: performance.now(),
      status: response.status,
      headers: response.headers,
    });
    const chunks: AsyncIterable<Uint8Array> | Uint8Array[] =
      response.chunks ?? [responseBytes(response)];
    if (isRedirectStatus(response.status)) {
      // one that says nowhere to go is what the navigation shows, whose body
      // is kept with it where no script reads it
      const pieces: Uint8Array[] = [];
      try {
        for await (const piece of chunks) pieces.push(piece);
      } catch {
        // as much of it as came
      }
      said({
        ...timed(),
        redirect: {
          url: response.url || request.url,
          location: redirectOf(response.status, response.headers),
          status: response.status,
        },
        base64: base64Of(joinBytes(pieces)),
      });
      return;
    }
    said({
      head: {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
        url: response.url,
        redirected: response.redirected,
        type: 'basic',
      },
    });
    let failed = false;
    try {
      for await (const piece of chunks) {
        clock.bytes = (clock.bytes ?? 0) + piece.length;
        if (piece.length) said({ chunk: base64Of(piece) });
      }
    } catch {
      failed = true;
    }
    said({ ...timed(), end: true, failed });
  }

  // --- what a realm asks ------------------------------------------------------

  /** What a client's realm asked, by the `sw` op. */
  fromClient(client: ServiceClient, text: string): string | null {
    const m = JSON.parse(text) as ClientAsk;
    const answer = (fields: Record<string, unknown>): void =>
      client.seams.tell(JSON.stringify({ a: m.n, ...fields }));
    switch (m.op) {
      case 'hello':
        return JSON.stringify({
          controller: this._workerView(client.controller),
        });
      case 'register':
        // held here as well as in the realm, whose `URL` a page can reach
        if (
          originOf(m.script) !== client.origin ||
          originOf(m.scope) !== client.origin
        ) {
          answer({
            error: {
              name: 'SecurityError',
              message: 'Failed to register a ServiceWorker: another origin.',
            },
          });
          return null;
        }
        this._enqueue({
          kind: 'register',
          scope: m.scope,
          script: m.script,
          type: m.type === 'module' ? 'module' : 'classic',
          updateViaCache: m.updateViaCache ?? 'imports',
          key: client.key,
          referrer: client.url,
          allows: client.seams.workerAllowed?.bind(client.seams),
          answers: [this._answers(answer)],
        });
        return null;
      case 'ready':
        client.readyAsked = m.n;
        this._ready(client);
        return null;
      case 'getRegistration': {
        const registration = this._match(m.url, client.key);
        answer({
          registration: registration ? this._view(registration) : null,
        });
        return null;
      }
      case 'getRegistrations': {
        this._sync(client.origin);
        const all: unknown[] = [];
        for (const registration of this._registrations.values()) {
          if (registration.key === client.key) {
            all.push(this._view(registration));
          }
        }
        answer({ registrations: all });
        return null;
      }
      case 'post':
        this._postTo(m.to, m.text, this._clientView(client), client.key);
        return null;
      default:
        return this._common(m, answer, client.key, client.url);
    }
  }

  /** What a worker's own realm asked, over its thread. */
  private _fromWorker(
    thread: number,
    text: string,
    bytes: Uint8Array | undefined,
  ): void {
    const version = this._byThread.get(thread);
    if (!version) return;
    const m = JSON.parse(text) as WorkerSaid;
    const answer = (fields: Record<string, unknown>): void =>
      this._post(
        version,
        JSON.stringify({ a: (m as { n?: number }).n, ...fields }),
      );
    switch (m.op) {
      case 'routes':
        if (version.state === 'installing') version.routes.push(...m.rules);
        return;
      case 'started':
        version.handlesFetch = m.fetch;
        version.started?.(m.ran);
        return;
      case 'done': {
        const pending = this._events.get(m.e);
        if (pending) {
          this._events.delete(m.e);
          pending.done(m.ok);
        }
        return;
      }
      case 'skipWaiting': {
        // a waiting worker hears its promise kept once `activate` is on its
        // way to it, with its state still `activating`
        version.skipWaiting = true;
        const { registration } = version;
        if (registration.waiting !== version) {
          answer({});
          return;
        }
        version.skipped.push(() => answer({}));
        void this._tryActivate(registration).then(() => {
          for (const go of version.skipped.splice(0)) go();
        });
        return;
      }
      case 'clients':
        this._clientsAsk(version, m, answer);
        return;
      case 'postClient': {
        const client = this._clients.get(m.client);
        if (client?.key !== version.registration.key) return;
        if (this._evicted(client)) return;
        client.seams.tell(
          JSON.stringify({
            message: true,
            from: this._workerView(version),
            text: m.text,
          }),
        );
        return;
      }
      case 'post':
        this._postTo(
          m.to,
          m.text,
          this._workerView(version),
          version.registration.key,
        );
        return;
      case 'respond':
      case 'fallback':
      case 'refused':
      case 'chunk':
      case 'end':
        this._fetchSaid(version, m, bytes);
        return;
      default:
        void this._common(m, answer, version.registration.key, version.url);
    }
  }

  /** What a page and a worker can both ask of a registration. */
  private _common(
    m: CommonAsk,
    answer: (fields: Record<string, unknown>) => void,
    origin: string,
    /** The address of what asked, which an `update()`'s script is referred
     *  by: a client's, or a worker's script's. */
    referrer: string,
  ): null {
    switch (m.op) {
      case 'update': {
        const registration = this._byId(m.registration, origin);
        const newest =
          registration &&
          (registration.installing ??
            registration.waiting ??
            registration.active);
        if (!registration || !newest) {
          answer({
            error: {
              name: 'InvalidStateError',
              message:
                'Failed to update a ServiceWorker: the registration has no worker.',
            },
          });
          return null;
        }
        this._enqueue({
          kind: 'update',
          scope: registration.scope,
          script: newest.url,
          type: newest.type,
          updateViaCache: registration.updateViaCache,
          key: registration.key,
          referrer,
          answers: [this._answers(answer)],
        });
        return null;
      }
      case 'unregister': {
        const registration = this._byId(m.registration, origin);
        if (!registration || registration.uninstalling) {
          answer({ value: false });
          return null;
        }
        this._enqueue({
          kind: 'unregister',
          scope: registration.scope,
          script: '',
          type: 'classic',
          updateViaCache: 'imports',
          key: registration.key,
          answers: [this._answers(answer)],
        });
        return null;
      }
      case 'preload': {
        const registration = this._byId(m.registration, origin);
        if (!registration || (m.what !== 'get' && !registration.active)) {
          answer({
            error: {
              name: 'InvalidStateError',
              message: 'The registration does not have an active worker.',
            },
          });
          return null;
        }
        if (m.what === 'enable') registration.preload.enabled = true;
        else if (m.what === 'disable') registration.preload.enabled = false;
        else if (m.what === 'header') registration.preload.header = m.value!;
        if (m.what !== 'get') this._persist(registration);
        answer({ state: registration.preload });
        return null;
      }
      // `registration.sync` (Web Background Synchronization)
      case 'sync': {
        const registration = this._byId(m.registration, origin);
        if (m.what === 'tags') {
          const tags = registration && this._syncs.get(registration);
          answer({ tags: tags ? [...tags.keys()] : [] });
          return null;
        }
        if (!registration?.active) {
          answer({
            error: {
              name: 'InvalidStateError',
              message:
                "Failed to execute 'register' on 'SyncManager': Registration failed - no active Service Worker",
            },
          });
          return null;
        }
        this._askSync(registration, String(m.tag));
        answer({});
        return null;
      }
      // `registration.cookies` (Cookie Store API): the realm parsed each
      // subscription, and its URL is held here to the scope again
      case 'cookieSubscriptions': {
        const registration = this._byId(m.registration, origin);
        if (!registration) {
          answer({
            error: {
              name: 'InvalidStateError',
              message: 'The registration is gone.',
            },
          });
          return null;
        }
        const asked = (Array.isArray(m.list) ? m.list : []).map(
          (sub): CookieSubscription => ({
            name: sub?.name === null ? null : String(sub?.name ?? ''),
            url: String(sub?.url ?? ''),
          }),
        );
        if (asked.some((sub) => !sub.url.startsWith(registration.scope))) {
          answer({
            error: {
              name: 'TypeError',
              message: "A subscription's URL is the registration's scope's.",
            },
          });
          return null;
        }
        const same = (a: CookieSubscription, b: CookieSubscription) =>
          a.name === b.name && a.url === b.url;
        if (m.what === 'subscribe') {
          for (const sub of asked) {
            if (!registration.cookies.some((had) => same(had, sub))) {
              registration.cookies.push(sub);
            }
          }
        } else if (m.what === 'unsubscribe') {
          registration.cookies = registration.cookies.filter(
            (had) => !asked.some((sub) => same(had, sub)),
          );
        }
        if (m.what !== 'get') {
          this._persist(registration);
          this._watchCookies(registration);
        }
        answer({ list: registration.cookies });
        return null;
      }
      // `registration.index`: the realm checked the entry, and it is kept
      // as the text it is handed back as
      case 'contentIndex': {
        const registration = this._byId(m.registration, origin);
        if (registration && m.what !== 'get') {
          const id = String(m.id);
          if (m.what === 'add') registration.index.set(id, String(m.entry));
          else registration.index.delete(id);
          this._persist(registration);
        }
        answer({ list: [...(registration?.index.values() ?? [])] });
        return null;
      }
    }
    return null;
  }

  private _byId(id: string, origin: string): Registration | null {
    for (const registration of this._registrations.values()) {
      if (registration.id === id && registration.key === origin) {
        return registration;
      }
    }
    return null;
  }

  private _answers(
    answer: (fields: Record<string, unknown>) => void,
  ): Job['answers'][number] {
    return {
      resolve: (value) =>
        answer(
          typeof value === 'boolean'
            ? { value }
            : { registration: this._view(value) },
        ),
      reject: (error) =>
        answer({ error: { name: error.kind, message: error.message } }),
    };
  }

  private _clientView(client: ServiceClient): unknown {
    return {
      id: client.id,
      url: client.url,
      type: client.seams.type,
      frameType: client.seams.frameType(),
      focused: client.seams.focused(),
      visibility: client.seams.visibility(),
      client: true,
    };
  }

  /**
   * Whether a client is in the back-forward cache, and so let go of from it
   * as a worker reaches for it (HTML 7.4.2.4; Service Workers 1, 4.2.6 and
   * 4.3.4: `Client.postMessage` and `clients.claim()` evict a document that
   * is not fully active, which WPT's `back-forward-cache/service-worker-*`
   * holds a browser to). What it was asked is never told.
   */
  private _evicted(client: ServiceClient): boolean {
    if (!client.seams.frozen()) return false;
    client.seams.evict?.();
    return true;
  }

  /** A message to a worker, which is started to hear it. */
  private _postTo(
    to: string,
    text: string,
    from: unknown,
    origin: string,
  ): void {
    const version = this._versions.get(to);
    if (version?.registration.key !== origin) return;
    void this._extendable(version, 'message', { text, from });
  }

  /** `clients` (Service Workers 1, 4.3). */
  private _clientsAsk(
    version: Version,
    m: ClientsAsk,
    answer: (fields: Record<string, unknown>) => void,
  ): void {
    const { registration } = version;
    const reachable = (): ServiceClient[] =>
      [...this._clients.values()].filter(
        (client) => client.key === registration.key && !client.seams.frozen(),
      );
    switch (m.what) {
      case 'get': {
        const client = reachable().find((c) => c.id === m.id);
        answer({ client: client ? this._clientView(client) : null });
        return;
      }
      case 'matchAll': {
        const type = m.type ?? 'window';
        // this worker's own clients, and none of another version's of the
        // registration: a waiting worker has none (Service Workers 1, 4.3.2)
        const list = reachable().filter(
          (client) =>
            (type === 'all' || client.seams.type === type) &&
            (m.includeUncontrolled || client.controller === version),
        );
        // the windows that had the focus first, the last to have it ahead,
        // and the rest in the order they were made (4.3.2, step 2.5)
        const since = (client: ServiceClient): number =>
          client.seams.focusedSince?.() ?? 0;
        list.sort((a, b) => since(b) - since(a));
        answer({ clients: list.map((c) => this._clientView(c)) });
        return;
      }
      case 'claim': {
        if (registration.active !== version) {
          answer({
            error: {
              name: 'InvalidStateError',
              message: 'Only the active worker can claim clients.',
            },
          });
          return;
        }
        // a client in the back-forward cache would be claimed once it is
        // shown, by a worker it never heard of: it is let go of instead
        for (const client of this._clients.values()) {
          if (
            client.key === registration.key &&
            client.controller !== version &&
            this._match(client.scopeUrl, client.key) === registration
          ) {
            this._evicted(client);
          }
        }
        for (const client of reachable()) {
          if (
            client.controller !== version &&
            this._match(client.scopeUrl, client.key) === registration
          ) {
            const was = client.controller?.registration;
            this._control(client, version);
            // the registration it leaves may have been waiting for it
            if (was?.uninstalling) this._tryClear(was);
            else if (was && was !== registration) void this._tryActivate(was);
          }
        }
        answer({});
        return;
      }
      case 'navigate': {
        const client = this._clients.get(m.id!);
        if (!client || client.controller !== version) {
          answer({
            error: {
              name: 'TypeError',
              message: 'This worker does not control that client.',
            },
          });
          return;
        }
        // against the worker's own address, and nowhere a navigation would
        // fail: `about:blank`, what no network has, and for a frame what its
        // secure page may not hold (Service Workers 1, 4.2.10; Mixed
        // Content 2, 4.3)
        let to = '';
        try {
          to = new URL(m.url!, version.url).href;
        } catch {
          // no URL
        }
        if (
          !/^https?:/i.test(to) ||
          (client.seams.frameType() === 'nested' &&
            /^http:/i.test(to) &&
            !trustworthy(to) &&
            trustworthy(client.url))
        ) {
          answer({
            error: {
              name: 'TypeError',
              message: `The client cannot be navigated to '${m.url}'.`,
            },
          });
          return;
        }
        // held to the worker's `Connection-Allowlist` and to the client's
        if (
          outsideAllowlist(version, to) ||
          client.seams.mayConnect?.(to) === false
        ) {
          answer({
            error: {
              name: 'TypeError',
              message: `The navigation to '${to}' is refused by a Connection-Allowlist.`,
            },
          });
          return;
        }
        const key = to.split('#')[0];
        const timer = setTimeout(() => {
          if (this._navigating.delete(key)) answer({ client: null });
        }, NAVIGATE_MS);
        timer.unref?.();
        this._navigating.set(key, (arrived) => {
          clearTimeout(timer);
          answer({ client: this._clientView(arrived) });
        });
        client.seams.navigate(to, 'here');
        return;
      }
      case 'openWindow': {
        const client = reachable().at(-1) ?? this._latest;
        if (!client) {
          answer({ client: null });
          return;
        }
        client.seams.navigate(m.url!, 'tab');
        answer({ client: null });
      }
    }
  }

  /** What a worker said of a `fetch` event it heard. */
  private _fetchSaid(
    version: Version,
    m: FetchSaid,
    bytes: Uint8Array | undefined,
  ): void {
    const pending = this._fetches.get(m.f);
    if (!pending) return;
    switch (m.op) {
      case 'fallback':
        this._fetches.delete(m.f);
        pending.resolve(null);
        return;
      case 'refused':
        this._fetches.delete(m.f);
        pending.reject(new TypeError('Failed to fetch'));
        return;
      case 'respond': {
        const { head } = m;
        if (head.type === 'error') {
          this._fetches.delete(m.f);
          pending.reject(new TypeError('Failed to fetch'));
          return;
        }
        const response: FetchResponse = {
          url: head.url,
          status: head.status,
          statusText: head.statusText,
          redirected: head.redirected,
          headers: head.headers,
          body: '',
          type: head.type as FetchResponse['type'],
          // where an opaque redirect goes, which only the host says
          // (`DomHost._heldHead`)
          ...(head.location !== undefined
            ? {
                location: head.location,
                redirectStatus: head.redirectStatus,
                ...(head.redirectPolicy && {
                  redirectPolicy: head.redirectPolicy,
                }),
              }
            : {}),
          // an opaque answer a ranged request had (`DomHost._heldHead`)
          ...(head.type === 'opaque' && head.rangeRequested
            ? { rangeRequested: true }
            : {}),
          ...(head.type === 'opaque' && head.corp ? { corp: head.corp } : {}),
        };
        if (m.streaming) {
          const body = new BodyQueue(() => {
            this._post(version, JSON.stringify({ cancel: m.f }));
            if (this._fetches.delete(m.f)) this._end(version);
          });
          pending.body = body;
          // the event is answered: what keeps the worker is the body
          this._begin(version);
          pending.resolve({ ...response, chunks: body });
          return;
        }
        this._fetches.delete(m.f);
        pending.resolve({
          ...response,
          bytes: bytes ?? (m.base64 ? bytesOf(m.base64) : new Uint8Array(0)),
        });
        return;
      }
      case 'chunk':
        pending.body?.push(bytesOf(m.base64));
        return;
      case 'end':
        this._fetches.delete(m.f);
        pending.body?.end(m.error ?? null);
        this._end(version);
    }
  }

  /** How many threads run, which a test asks. */
  get running(): number {
    return this._byThread.size;
  }

  /** Every thread let go, as the keeper's host goes. */
  dispose(): void {
    for (const tags of this._syncs.values()) {
      for (const sync of tags.values()) clearTimeout(sync.timer);
    }
    this._syncs.clear();
    this._threads?.dispose();
    this._threads = null;
    this._byThread.clear();
  }
}

/** How often a one-off sync is tried, and how long after the first failure
 *  it is tried again: three times that after the second, as Chrome has it. */
const SYNC_TRIES = 3;
const SYNC_RETRY_MS = 5 * 60 * 1000;

/** A one-off sync under way. */
interface SyncState {
  tries: number;
  firing: boolean;
  /** Asked for again while it was being told. */
  again: boolean;
  timer?: unknown;
}

/** What a request on a navigation's behalf says of whose it is, as the
 *  navigation would itself: its mode, its origin, its referrer, and what its
 *  cookies are held to. */
const navigating = ({
  client,
  opaqueOrigin,
  through,
  user,
  sameSiteCookies,
  storageAccess,
  referrer,
  referrerPolicy,
}: HtmlServiceWorkerRequest): Partial<FetchRequest> => ({
  mode: 'navigate',
  ...(client !== undefined && { client }),
  ...(opaqueOrigin && { opaqueOrigin }),
  ...(through && { through }),
  ...(user !== undefined && { user }),
  ...(sameSiteCookies && { sameSiteCookies }),
  ...(storageAccess && { storageAccess }),
  referrer: referrer || null,
  ...(referrerPolicy && {
    referrerPolicy: referrerPolicyOf(referrerPolicy) || undefined,
  }),
});

interface PendingFetch {
  version: Version;
  request: HtmlServiceWorkerRequest;
  resolve(answer: FetchResponse | null): void;
  reject(error: Error): void;
  body: BodyQueue | null;
}

interface PendingEvent {
  version: Version;
  done(ok: boolean): void;
}

type CommonAsk =
  | { op: 'update'; n: number; registration: string }
  | { op: 'unregister'; n: number; registration: string }
  | {
      op: 'preload';
      n: number;
      registration: string;
      what: 'get' | 'enable' | 'disable' | 'header';
      value?: string;
    }
  | {
      op: 'sync';
      n: number;
      registration: string;
      what: 'register' | 'tags';
      tag: string;
    }
  | {
      op: 'cookieSubscriptions';
      n: number;
      registration: string;
      what: 'get' | 'subscribe' | 'unsubscribe';
      list: { name: string | null; url: string }[];
    }
  | {
      op: 'contentIndex';
      n: number;
      registration: string;
      what: 'get' | 'add' | 'delete';
      id: string;
      entry?: string;
    };

type ClientAsk =
  | CommonAsk
  | { op: 'hello'; n: number }
  | {
      op: 'register';
      n: number;
      scope: string;
      script: string;
      type: string;
      updateViaCache?: HtmlServiceWorkerUpdateViaCache;
    }
  | { op: 'ready'; n: number }
  | { op: 'getRegistration'; n: number; url: string }
  | { op: 'getRegistrations'; n: number }
  | { op: 'post'; n?: number; to: string; text: string };

/** Whether a worker's `Connection-Allowlist` leaves a URL out. */
const outsideAllowlist = (version: Version, url: string): boolean =>
  policiesOfHeaders(version.csp, originOf(version.url)).some(
    (p) =>
      p.allowlist &&
      p.disposition === 'enforce' &&
      !connectionAllowed(p.allowlist, url),
  );

interface ClientsAsk {
  op: 'clients';
  n: number;
  what: 'get' | 'matchAll' | 'claim' | 'navigate' | 'openWindow';
  id?: string;
  url?: string;
  type?: string;
  includeUncontrolled?: boolean;
}

type FetchSaid =
  | { op: 'fallback'; f: number }
  | { op: 'refused'; f: number }
  | {
      op: 'respond';
      f: number;
      head: {
        url: string;
        status: number;
        statusText: string;
        redirected: boolean;
        headers: [string, string][];
        type: string;
        location?: string | null;
        redirectStatus?: number;
        redirectPolicy?: string;
        rangeRequested?: boolean;
        corp?: OpaqueCorp;
      };
      base64?: string;
      streaming?: boolean;
    }
  | { op: 'chunk'; f: number; base64: string }
  | { op: 'end'; f: number; error?: string };

type WorkerSaid =
  | CommonAsk
  | ClientsAsk
  | FetchSaid
  | { op: 'started'; ran: boolean; fetch: boolean; n?: number }
  | { op: 'routes'; rules: RouterRule[]; n?: number }
  | { op: 'done'; e: number; ok: boolean; n?: number }
  | { op: 'skipWaiting'; n: number }
  | { op: 'postClient'; client: string; text: string; n?: number }
  | { op: 'post'; to: string; text: string; n?: number };

/** What a worker's route asks of a request (`RouterCondition`), as its
 *  realm verified it: a URL pattern as what it was made of. */
interface RouterCondition {
  urlPattern?: string;
  requestMethod?: string;
  requestMode?: string;
  requestDestination?: string;
  runningStatus?: 'running' | 'not-running';
  or?: RouterCondition[];
  not?: RouterCondition;
}
type RouterSource = string | { cacheName?: string };
interface RouterRule {
  condition: RouterCondition;
  source: RouterSource;
}

/** The runtime's `URLPattern`, as much of it as a route asks. */
type RouterPattern = { test(input: string): boolean };
type RouterPatternClass = new (...args: unknown[]) => RouterPattern;
const ROUTER_PATTERNS = new Map<string, RouterPattern | null>();
/** A route's pattern made again of what it was made of, the input, the
 *  base and `ignoreCase` a realm's `URLPattern` sends, or null where it
 *  cannot be. Kept, as a route's are made once and asked of every request. */
function routerPattern(made: string): RouterPattern | null {
  const kept = ROUTER_PATTERNS.get(made);
  if (kept !== undefined) return kept;
  const Pattern = (globalThis as { URLPattern?: RouterPatternClass })
    .URLPattern;
  let pattern: RouterPattern | null = null;
  try {
    const [input, base, ignoreCase] = JSON.parse(made) as [
      unknown,
      string | null,
      boolean,
    ];
    if (Pattern) {
      pattern =
        base === null
          ? new Pattern(input, { ignoreCase })
          : new Pattern(input, base, { ignoreCase });
    }
  } catch {
    pattern = null;
  }
  if (ROUTER_PATTERNS.size >= 1024) ROUTER_PATTERNS.clear();
  ROUTER_PATTERNS.set(made, pattern);
  return pattern;
}

/** What a response says its worker may load and connect to: its Content
 *  Security Policy headers and its `Connection-Allowlist`s, enforced and
 *  reported, and where they report to. */
function cspHeadersOf(
  headers: Iterable<readonly [string, string]>,
): [string, string][] {
  const out: [string, string][] = [];
  for (const [name, value] of headers) {
    const key = name.toLowerCase();
    if (
      key === 'content-security-policy' ||
      key === 'content-security-policy-report-only' ||
      key === 'connection-allowlist' ||
      key === 'connection-allowlist-report-only' ||
      key === 'reporting-endpoints' ||
      key === 'report-to'
    ) {
      out.push([key, value]);
    }
  }
  return out;
}
