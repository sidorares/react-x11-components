// The page process's network, watched and held for a remote debugging
// client: the CDP's `Network` events and `Fetch` interception, made at the
// transport `HtmlNetwork` sends every request through (`fetch`), so nothing
// in `<Html>` or the network has to know about it.
//
// At the transport means a request is seen as it goes out, a hop at a time,
// with the headers the network gave it — `Sec-Fetch-Dest` among them, which
// is what says what kind of resource it is — and it means what the HTTP
// cache answers is never seen, as it never reaches the wire. A client that
// has to intercept everything says `Network.setCacheDisabled`, which the
// agent hands on to the network as a fresh load.
import type { HtmlTransport } from '../../../src/html/index.js';

type ResponseLike = Awaited<ReturnType<HtmlTransport>>;

/** A request as the CDP's `Network.Request` describes it. */
export interface TappedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  postData?: string;
  hasPostData?: boolean;
}

/** One of `Fetch.enable`'s patterns. */
export interface RequestPattern {
  urlPattern?: string;
  resourceType?: string;
  requestStage?: 'Request' | 'Response';
}

/** What a client said of a paused request. */
export type Decision =
  | {
      kind: 'continue';
      url?: string;
      method?: string;
      headers?: Record<string, string>;
      postData?: Uint8Array;
    }
  | {
      kind: 'fulfill';
      status: number;
      statusText?: string;
      headers: [string, string][];
      body: Uint8Array;
    }
  | { kind: 'fail'; reason: string };

/** What the tap tells of what goes over the wire. */
export interface NetworkWatcher {
  sent(id: string, request: TappedRequest, type: string): void;
  received(
    id: string,
    response: {
      url: string;
      status: number;
      statusText: string;
      headers: Record<string, string>;
      mimeType: string;
    },
    type: string,
  ): void;
  finished(id: string, bytes: number): void;
  failed(id: string, error: string, type: string, canceled: boolean): void;
  /** A request matched `Fetch.enable`'s patterns and waits for `decide`. */
  paused(id: string, request: TappedRequest, type: string): void;
}

/** The CDP's resource type for what `Sec-Fetch-Dest` says a request is. */
export function resourceTypeOf(headers: Record<string, string>): string {
  const dest = Object.entries(headers)
    .find(([k]) => k.toLowerCase() === 'sec-fetch-dest')?.[1]
    ?.toLowerCase();
  switch (dest) {
    case 'document':
    case 'iframe':
    case 'frame':
      return 'Document';
    case 'script':
    case 'worker':
    case 'sharedworker':
    case 'serviceworker':
      return 'Script';
    case 'style':
      return 'Stylesheet';
    case 'image':
      return 'Image';
    case 'font':
      return 'Font';
    case 'audio':
    case 'video':
    case 'track':
      return 'Media';
    case 'manifest':
      return 'Manifest';
    case 'empty':
      return 'Fetch';
    default:
      return 'Other';
  }
}

/** A CDP URL pattern — `*` any run, `?` one character, `\` escaping the
 *  next — as a regular expression. */
export function patternRegExp(pattern: string): RegExp {
  let out = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '\\' && i + 1 < pattern.length) {
      out += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    } else if (c === '*') out += '.*';
    else if (c === '?') out += '.';
    else out += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`, 's');
}

function textOf(body: string | Uint8Array | undefined): string | undefined {
  if (body === undefined) return undefined;
  return typeof body === 'string' ? body : new TextDecoder().decode(body);
}

/** A response a client wrote whole (`Fetch.fulfillRequest`). */
function madeResponse(url: string, decision: Decision): ResponseLike {
  if (decision.kind !== 'fulfill') throw new Error('not a fulfilment');
  const nullBody = [101, 103, 204, 205, 304].includes(decision.status);
  const response = new Response(
    nullBody ? null : (decision.body as Uint8Array<ArrayBuffer>),
    {
      status: decision.status,
      statusText: decision.statusText ?? '',
      headers: decision.headers,
    },
  );
  return {
    url,
    status: response.status,
    statusText: response.statusText,
    redirected: false,
    headers: response.headers,
    get body() {
      return response.body;
    },
  } as unknown as ResponseLike;
}

/**
 * What sits between `HtmlNetwork` and the transport it would use: watched
 * where a client asked for `Network` events, held where it asked to
 * intercept. With neither, a request goes straight through and pays a
 * check of two fields.
 */
export class NetworkTap {
  /** Told what goes over the wire, while a client listens. */
  watcher: NetworkWatcher | null = null;
  /** Whether `Network.enable` asked for events. */
  watching = false;
  /** `Fetch.enable`'s patterns, or null where nothing is intercepted. */
  private _patterns: { url: RegExp; type: string | null }[] | null = null;
  private _next = 0;
  private readonly _paused = new Map<string, (d: Decision) => void>();
  /** Headers every request carries besides its own
   *  (`Network.setExtraHTTPHeaders`). */
  extraHeaders: Record<string, string> = {};
  /** Whether a request is held off the wire (`Network.emulateNetworkConditions`
   *  with `offline`). */
  offline = false;

  intercept(patterns: RequestPattern[] | null): void {
    // a pending request goes on as it was when interception ends
    if (!patterns) {
      for (const resolve of this._paused.values()) {
        resolve({ kind: 'continue' });
      }
      this._paused.clear();
      this._patterns = null;
      return;
    }
    this._patterns = (patterns.length ? patterns : [{}])
      .filter((p) => (p.requestStage ?? 'Request') === 'Request')
      .map((p) => ({
        url: patternRegExp(p.urlPattern ?? '*'),
        type: p.resourceType ?? null,
      }));
  }

  /** A client's word on a request `paused` told of. False where no such
   *  request waits. */
  decide(id: string, decision: Decision): boolean {
    const resolve = this._paused.get(id);
    if (!resolve) return false;
    this._paused.delete(id);
    resolve(decision);
    return true;
  }

  private _matches(url: string, type: string): boolean {
    return !!this._patterns?.some(
      (p) => p.url.test(url) && (!p.type || p.type === type),
    );
  }

  /** The transport, watched and held. */
  wrap(inner: HtmlTransport): HtmlTransport {
    return async (url, init) => {
      if (!this.watcher && !this._patterns && !this.offline) {
        return Object.keys(this.extraHeaders).length
          ? inner(url, {
              ...init,
              headers: { ...init.headers, ...this.extraHeaders },
            })
          : inner(url, init);
      }
      const id = `rx.${++this._next}`;
      const type = resourceTypeOf(init.headers);
      let request: TappedRequest = {
        url,
        method: init.method,
        headers: { ...init.headers, ...this.extraHeaders },
        ...(init.body !== undefined && {
          postData: textOf(init.body),
          hasPostData: true,
        }),
      };
      let send = { ...init, headers: request.headers };
      let to = url;
      const watcher = this.watcher;
      if (this._patterns && watcher && this._matches(url, type)) {
        const decision = await new Promise<Decision>((resolve) => {
          this._paused.set(id, resolve);
          watcher.paused(id, request, type);
          // a request the page gave up on waits for nobody
          init.signal.addEventListener('abort', () => {
            if (this._paused.delete(id)) resolve({ kind: 'continue' });
          });
        });
        if (decision.kind === 'fail') {
          watcher.failed(id, decision.reason, type, false);
          throw new TypeError(`net::ERR_${decision.reason.toUpperCase()}`);
        }
        if (decision.kind === 'fulfill') {
          const response = madeResponse(url, decision);
          if (this.watching) {
            watcher.sent(id, request, type);
            watcher.received(id, describe(response), type);
            watcher.finished(id, decision.body.length);
          }
          return response;
        }
        to = decision.url ?? url;
        request = {
          ...request,
          url: to,
          method: decision.method ?? request.method,
          headers: decision.headers ?? request.headers,
        };
        send = {
          ...send,
          method: request.method,
          headers: request.headers,
          ...(decision.postData && { body: decision.postData }),
        };
      }
      if (this.watching) watcher?.sent(id, request, type);
      if (this.offline) {
        if (this.watching) {
          watcher?.failed(id, 'net::ERR_INTERNET_DISCONNECTED', type, false);
        }
        throw new TypeError('net::ERR_INTERNET_DISCONNECTED');
      }
      try {
        const response = await inner(to, send);
        if (this.watching) {
          watcher?.received(id, describe(response), type);
          watcher?.finished(
            id,
            Number(response.headers.get('content-length') ?? 0),
          );
        }
        return response;
      } catch (error) {
        if (this.watching) {
          const aborted = init.signal.aborted;
          watcher?.failed(id, String(error), type, !!aborted);
        }
        throw error;
      }
    };
  }
}

function describe(response: ResponseLike) {
  const headers: Record<string, string> = {};
  for (const [k, v] of response.headers.entries()) headers[k] = v;
  const type = response.headers.get('content-type') ?? '';
  return {
    url: response.url,
    status: response.status,
    statusText: response.statusText,
    headers,
    mimeType: type.split(';')[0].trim(),
  };
}
