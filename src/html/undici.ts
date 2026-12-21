// HTTP/2 for `HtmlNetwork`, over `undici`: the package Node's own `fetch`
// is built on, newer, with a dispatcher that offers `h2` as a connection
// is made (ALPN) and speaks it where the server takes it.
//
// Why not the runtime's. Node's `fetch` is undici too, and before Node 26
// speaks HTTP/1.1 unless it is handed a dispatcher with `allowH2`; the only one it can be
// handed that it will take is its own, reached through undici's global
// dispatcher symbol, which is reaching into the runtime. The package's
// `Agent` handed to the runtime's `fetch` fails as it is used (`invalid
// onRequestStart method`: the two undicis' handler APIs differ by a major),
// so the package's `Agent` goes with the package's `fetch`. Bun's `fetch`
// speaks HTTP/1.1 alone, and Bun answers `undici` with a module of its
// own, so on Bun nothing here is loaded.
//
// It is an optional peer, as `quico` is: never installed for anyone, and an
// application that wants HTTP/2 installs it. It is reached by a dynamic
// `import()` whose specifier the compiler cannot see, and its types are
// written out here, structurally, so an application without it
// type-checks. Absent, `load` answers null and the network goes on with
// the runtime's `fetch`, over HTTP/1.1, as before.
//
// A page's `wss:` sockets go over it too (`loadHttp2WebSocket`). The
// runtime's `WebSocket` (Node's undici 7) offers HTTP/1.1 alone, so a socket
// to a server that speaks only HTTP/2 — WPT's h2 port — never opened. The
// package's speaks RFC 8441's extended CONNECT where the server says it
// takes one (`SETTINGS_ENABLE_CONNECT_PROTOCOL`), and where it does not — an
// HTTP/2 server with no WebSocket of its own — asks again over a connection
// of HTTP/1.1 alone, as a browser does. It says once a process that
// WebSocket over HTTP/2 is experimental (an `ExperimentalWarning`).
//
// Each socket has a connection of its own, as one over HTTP/1.1 has, and not
// the page's: an HTTP/2 connection's flow-control window is one for every
// stream on it, and undici compresses nothing it sends, so a socket that
// streams to a server holds back every request beside it while the server
// takes its time to give the window back, and a server that never gives it
// back stops all of them at 64 KB. WPT's h2 server is one (it never
// acknowledges what a stream received), which browsers stay under by
// compressing: on one connection for the process, every socket after
// `Send-65K-data`'s stalled.

/** undici's `fetch`, the slice the network hands it. */
type UndiciFetch = (url: string, init: object) => Promise<unknown>;

/** undici's `Agent`, the slice read here. */
interface UndiciAgent {
  destroy(): Promise<void>;
}

/** undici's `WebSocket`, the slice read here: an `EventTarget`. */
interface UndiciWebSocket {
  addEventListener(type: string, listener: () => void): void;
}

interface UndiciModule {
  fetch: UndiciFetch;
  Agent: new (options: { allowH2: boolean }) => UndiciAgent;
  WebSocket?: new (url: string, init: object) => UndiciWebSocket;
}

/** A `fetch` that offers HTTP/2. */
export type Http2Fetch = (url: string, init: object) => Promise<unknown>;

/** The optional peer's name. */
export const UNDICI_MODULE = 'undici';

/**
 * Whether an undici's `fetch` over HTTP/2 ends a request whose body it
 * knows is empty: from 8.3.0 (nodejs/undici#5169), and no 7.x. Before it
 * the request is left open, and the server waits for the rest of it for
 * good, so an older undici, which the peer range warns of and does not
 * stop, is not used at all.
 */
export function fixedVersion(version: unknown): boolean {
  const m = /^(\d+)\.(\d+)\./.exec(typeof version === 'string' ? version : '');
  if (!m) return false;
  const major = Number(m[1]);
  return major > 8 || (major === 8 && Number(m[2]) >= 3);
}

/**
 * Whether an undici's `WebSocket` over HTTP/2 is one a page's sockets can
 * go over: from 8.11.2. It speaks RFC 8441 from 8.0.0 (nodejs/undici#4540)
 * and asks again over HTTP/1.1 where the server takes no extended CONNECT
 * from 8.1.0 (#4966), but before 8.10.2 a socket whose extended CONNECT
 * was answered with anything but a 200 hung in CONNECTING for good
 * (#5751), and before 8.11.2 the stream of a refused one was left open
 * (#5873). An older undici's sockets are the runtime's, over HTTP/1.1.
 */
export function socketsVersion(version: unknown): boolean {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(
    typeof version === 'string' ? version : '',
  );
  if (!m) return false;
  const [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (major !== 8) return major > 8;
  return minor > 11 || (minor === 11 && patch >= 2);
}

/** The global `fetch` as this module found it. undici stands in for the
 *  runtime's own alone: a `fetch` put on the global after — an
 *  application's instrumentation, a test's answers — is asked as it always
 *  was, over whatever it speaks. */
const RUNTIME_FETCH = (globalThis as { fetch?: unknown }).fetch;

/** Whether the global `fetch` is still the one this module found. */
export function fetchIsRuntimes(): boolean {
  return (globalThis as { fetch?: unknown }).fetch === RUNTIME_FETCH;
}

/** The global `WebSocket` as this module found it, which the package's
 *  stands in for alone, as its `fetch` does for the global `fetch`: one put
 *  on the global after is asked as it always was. Where the runtime has
 *  none — Node 20, which undici 8 does not run on — none stands in. */
const RUNTIME_WEBSOCKET = (globalThis as { WebSocket?: unknown }).WebSocket;

/** Whether the global `WebSocket` is still the runtime's own, which this
 *  module found. */
export function webSocketIsRuntimes(): boolean {
  return (
    typeof RUNTIME_WEBSOCKET === 'function' &&
    (globalThis as { WebSocket?: unknown }).WebSocket === RUNTIME_WEBSOCKET
  );
}

/** The package and the one `Agent` its `fetch` goes over. */
interface Loaded {
  module: UndiciModule;
  version: unknown;
  dispatcher: UndiciAgent;
}

let loadingModule: Promise<Loaded | null> | null = null;

/**
 * undici and one `Agent` that offers HTTP/2, where undici is installed and
 * the runtime is Node, or null. One agent for the process: its connections
 * are a pool by origin, as a browser's are, and a request carries what it
 * carries in its own headers. The specifier is a variable on purpose
 * (`src/terminal/vt/pty.ts`'s shape): a literal would put the package in
 * the type graph, where it is not installed, and ask a bundler to resolve
 * it.
 */
function loadUndici(): Promise<Loaded | null> {
  if (!loadingModule) {
    if ('Bun' in globalThis) loadingModule = Promise.resolve(null);
    else {
      const specifier = UNDICI_MODULE;
      const manifest = `${UNDICI_MODULE}/package.json`;
      loadingModule = Promise.all([
        import(/* @vite-ignore */ specifier) as Promise<UndiciModule>,
        import(/* @vite-ignore */ manifest, { with: { type: 'json' } }).then(
          (m: { default?: { version?: unknown } }) => m.default?.version,
        ),
      ])
        .then(([module, version]) => {
          if (typeof module?.Agent !== 'function') return null;
          const dispatcher = new module.Agent({ allowH2: true });
          return { module, version, dispatcher };
        })
        .catch(() => null);
    }
  }
  return loadingModule;
}

/** A dispatcher, the slice an undici's `fetch` calls on the one it is
 *  handed: the request's options and a handler, passed on as they came. */
export interface FetchDispatcher {
  dispatch(options: { headers?: unknown }, handler: unknown): unknown;
}

/**
 * A dispatcher in front of `inner` that sends the request with the
 * `Sec-Fetch-Mode` it was given, or none: an undici's `fetch` writes its own
 * over it, the request's mode, which is `cors` for whatever a `fetch` is not
 * told otherwise, and sends it to insecure URLs as well (nodejs/undici#1305).
 * It cannot be told `navigate`, and told `no-cors` it drops the headers that
 * mode does not safelist, so the field is put back as the request leaves.
 * `inner` is asked as the request is sent, since the runtime makes its own
 * dispatcher only as its `fetch` is first called.
 */
export function keepingFetchMode(
  inner: () => FetchDispatcher | undefined,
  mode: string | undefined,
  /** Told the headers of each informational response, which a `fetch`
   *  drops (`InterimHeaders`). */
  onInterim?: InterimHeaders,
): FetchDispatcher {
  return {
    dispatch(options, handler) {
      if (onInterim) handler = hearingInterim(handler, onInterim);
      const headers = options.headers;
      if (Array.isArray(headers)) {
        // the flat form, a name then its value
        for (let i = headers.length - 2; i >= 0; i -= 2) {
          if (String(headers[i]).toLowerCase() === 'sec-fetch-mode') {
            headers.splice(i, 2);
          }
        }
        if (mode) headers.push('sec-fetch-mode', mode);
      } else if (headers && typeof headers === 'object') {
        const record = headers as Record<string, unknown>;
        for (const name of Object.keys(record)) {
          if (name.toLowerCase() === 'sec-fetch-mode') delete record[name];
        }
        if (mode) record['sec-fetch-mode'] = mode;
      }
      const to = inner();
      if (!to) throw new TypeError('This runtime has no dispatcher.');
      return to.dispatch(options, handler);
    },
  };
}

/** Told an informational (1xx) response's status and headers, which an
 *  undici's `fetch` hands its handler and goes past: a 103's `Link` is the
 *  page's Early Hints (RFC 8297). */
export type InterimHeaders = (
  status: number,
  headers: [string, string][],
) => void;

/** The pairs of a handler's headers: undici's record of a name to a value
 *  or a list of them, or the flat raw list of buffers. */
function headerPairs(headers: unknown): [string, string][] {
  const pairs: [string, string][] = [];
  if (Array.isArray(headers)) {
    for (let i = 0; i + 1 < headers.length; i += 2) {
      pairs.push([String(headers[i]).toLowerCase(), String(headers[i + 1])]);
    }
  } else if (headers && typeof headers === 'object') {
    for (const [name, value] of Object.entries(headers)) {
      for (const one of Array.isArray(value) ? value : [value]) {
        pairs.push([name.toLowerCase(), String(one)]);
      }
    }
  }
  return pairs;
}

/** A handler that tells `onInterim` of each informational response before
 *  handing it on, under undici's handler API of either generation:
 *  `onResponseStart(controller, status, headers)` and `onHeaders(status,
 *  rawHeaders)`. Everything else is the handler's own. */
function hearingInterim(handler: unknown, onInterim: InterimHeaders): unknown {
  if (!handler || typeof handler !== 'object') return handler;
  const target = handler as Record<string, unknown>;
  const tell = (status: unknown, headers: unknown): void => {
    const code = Number(status);
    if (code >= 100 && code < 200 && code !== 101) {
      try {
        onInterim(code, headerPairs(headers));
      } catch {
        // what hears it does not hold the response up
      }
    }
  };
  return new Proxy(target, {
    get(object, name, receiver) {
      const value = Reflect.get(object, name, receiver);
      if (typeof value !== 'function') return value;
      if (name === 'onResponseStart') {
        return (...args: unknown[]) => {
          tell(args[1], args[2]);
          return (value as (...a: unknown[]) => unknown).apply(object, args);
        };
      }
      if (name === 'onHeaders') {
        return (...args: unknown[]) => {
          tell(args[0], args[1]);
          return (value as (...a: unknown[]) => unknown).apply(object, args);
        };
      }
      return value;
    },
  });
}

/** The `Sec-Fetch-Mode` a request's headers carry, whatever its case: a
 *  record, or the `[name, value]` pairs a `fetch` is handed where names keep
 *  the case a page gave them (`casedHeaders`). */
export function fetchModeOf(
  headers: Record<string, string> | readonly (readonly [string, string])[],
): string | undefined {
  const entries = Array.isArray(headers)
    ? (headers as readonly (readonly [string, string])[])
    : Object.entries(headers);
  for (const [name, value] of entries) {
    if (name.toLowerCase() === 'sec-fetch-mode') return value;
  }
  return undefined;
}

/**
 * The runtime's own dispatcher, the one its `fetch` uses where it is handed
 * none: by the symbol of its undici's dispatcher API (2 from undici 8, Node
 * 26; 1 before), where the runtime is Node. Undefined elsewhere — Bun's
 * `fetch` writes no `Sec-Fetch-Mode` of its own, and takes no dispatcher.
 */
export function runtimeDispatcher():
  (() => FetchDispatcher | undefined) | null {
  const version = (
    globalThis as { process?: { versions?: { undici?: unknown } } }
  ).process?.versions?.undici;
  if (typeof version !== 'string') return null;
  const major = Number(version.split('.')[0]);
  if (!(major >= 1)) return null;
  const key = Symbol.for(
    major >= 8 ? 'undici.globalDispatcher.2' : 'undici.globalDispatcher.1',
  );
  return () =>
    (globalThis as unknown as Record<symbol, FetchDispatcher | undefined>)[key];
}

let loading: Promise<Http2Fetch | null> | null = null;

/**
 * undici's `fetch` over the `Agent` that offers HTTP/2 (`loadUndici`),
 * where undici is installed, is one whose requests end (`fixedVersion`), and
 * the runtime is Node, or null.
 */
export function loadHttp2Fetch(): Promise<Http2Fetch | null> {
  if (!loading) {
    loading = loadUndici().then((loaded) => {
      if (!loaded || !fixedVersion(loaded.version)) return null;
      const { module, dispatcher } = loaded;
      if (typeof module.fetch !== 'function') return null;
      const fetch = module.fetch;
      // its own `Sec-Fetch-Mode` is put back as the request leaves, as the
      // runtime's is (`keepingFetchMode`)
      const own = dispatcher as unknown as FetchDispatcher;
      return (url: string, init: object) => {
        const { onInterim, ...rest } = init as { onInterim?: InterimHeaders };
        return fetch(url, {
          ...rest,
          dispatcher: keepingFetchMode(
            () => own,
            fetchModeOf(
              (rest as { headers?: Parameters<typeof fetchModeOf>[0] })
                .headers ?? {},
            ),
            onInterim,
          ),
        });
      };
    });
  }
  return loading;
}

/** A `WebSocket` made as the runtime's is, `{ protocols, headers }` and
 *  all, that offers HTTP/2. */
export type Http2WebSocket = (url: string, init: object) => unknown;

let loadingSockets: Promise<Http2WebSocket | null> | null = null;

/**
 * undici's `WebSocket`, each over an `Agent` of its own that offers HTTP/2
 * and goes as the socket closes, where undici is installed and new enough
 * (`socketsVersion`), the runtime is Node and has a `WebSocket` of its own for
 * it to stand in for, or null.
 */
export function loadHttp2WebSocket(): Promise<Http2WebSocket | null> {
  if (!loadingSockets) {
    loadingSockets =
      typeof RUNTIME_WEBSOCKET === 'function'
        ? loadUndici().then((loaded) => {
            if (!loaded || !socketsVersion(loaded.version)) return null;
            const { module } = loaded;
            const Socket = module.WebSocket;
            if (typeof Socket !== 'function') return null;
            return (url: string, init: object) => {
              // a connection of its own, as over HTTP/1.1, which goes with
              // the socket: its close is told after its error, if any
              const dispatcher = new module.Agent({ allowH2: true });
              const end = (): void => void dispatcher.destroy().catch(() => {});
              let socket: UndiciWebSocket;
              try {
                socket = new Socket(url, { ...init, dispatcher });
              } catch (error) {
                end();
                throw error;
              }
              socket.addEventListener('close', end);
              return socket;
            };
          })
        : Promise.resolve(null);
  }
  return loadingSockets;
}
