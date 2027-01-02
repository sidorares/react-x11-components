// A page's worklets as its page sees them (HTML 8.1.5, Worklets): `Worklet`
// and `AudioWorklet`, `CSS.paintWorklet`, and what `addModule` answers.
//
// **This function is source text**, as `installDom` is (`dom.ts`): the
// engine hands it to the context through `Function.prototype.toString()`,
// so it closes over nothing.
//
// What a module of a worklet's does is the host's (`worklet-host.ts`): its
// graph is fetched there, as the document's, and run in a global scope of
// its own that no page code reaches. Here a worklet is a number the host
// knows its scope by, and `addModule` a promise the host settles a task
// after the graph has run or failed (`added`), with the names its scope has
// registered since, which an `AudioWorkletNode` is made by.

declare const URL: new (url: string, base?: string) => { href: string };

/** What `installDom` hands this. */
export interface WorkletDeps {
  /** A bridge call. */
  host(op: string, a?: unknown): unknown;
  DOMException: unknown;
  /** The document's base URL, which a module's address is parsed against. */
  base(): string;
  /** A port of the page's whose messages are handed to `post` as they are
   *  posted, and which is told a message by its `_deliver` (`dom.ts`). */
  port?(post: (data: unknown) => void): unknown;
  /** A value as `serializeClone` writes it, and made again. */
  serialize?(value: unknown): string;
  deserialize?(text: string): unknown;
}

export function installWorklets(deps: WorkletDeps) {
  'use strict';
  type Any = any;
  const { host } = deps;
  const DOMException = deps.DOMException as Any;
  const P: Any = Promise;
  const TOKEN = Object.freeze(Object.create(null));

  /** Each worklet's number, kind and what its scope has registered. */
  const SCOPES = new WeakMap<object, Any>();
  /** The `addModule`s the host has yet to settle, by their number. */
  const pending = new Map<number, Any>();
  let scopes = 0;
  let asks = 0;

  const CREDENTIALS = ['omit', 'same-origin', 'include'];

  class Worklet {
    constructor(token: Any = undefined) {
      if (token !== TOKEN) throw new TypeError('Illegal constructor');
    }
    addModule(moduleURL: Any, options: Any = undefined): Promise<void> {
      const scope = SCOPES.get(this);
      if (!scope) return P.reject(new TypeError('Illegal invocation'));
      if (arguments.length === 0) {
        return P.reject(
          new TypeError(
            "Failed to execute 'addModule' on 'Worklet': 1 argument required, but only 0 present.",
          ),
        );
      }
      let url: string;
      try {
        url = new URL(String(moduleURL), deps.base()).href;
      } catch {
        return P.reject(
          new DOMException(
            `Failed to execute 'addModule' on 'Worklet': The URL '${String(moduleURL)}' is invalid.`,
            'SyntaxError',
          ),
        );
      }
      const given =
        options === undefined || options === null
          ? undefined
          : options.credentials;
      const credentials = given === undefined ? 'same-origin' : String(given);
      if (!CREDENTIALS.includes(credentials)) {
        return P.reject(
          new TypeError(
            `Failed to execute 'addModule' on 'Worklet': The provided value '${credentials}' is not a valid enum value of type RequestCredentials.`,
          ),
        );
      }
      const ask = (asks += 1);
      return new P((resolve: Any, reject: Any) => {
        pending.set(ask, { resolve, reject, scope });
        host(
          'worklet',
          JSON.stringify({
            ask,
            scope: scope.id,
            kind: scope.kind,
            url,
            credentials,
            sampleRate: scope.sampleRate,
            quantum: scope.quantum,
          }),
        );
      });
    }
  }
  Object.defineProperty(Worklet.prototype, Symbol.toStringTag, {
    value: 'Worklet',
    configurable: true,
  });
  class AudioWorklet extends Worklet {
    /** Its port, whose other end is its scope's own `port` (Web Audio 1,
     *  1.32.1), there before any module is. */
    get port(): Any {
      const scope = SCOPES.get(this);
      if (!scope || scope.kind !== 'audio') {
        throw new TypeError('Illegal invocation');
      }
      return scope.port;
    }
  }
  Object.defineProperty(AudioWorklet.prototype, Symbol.toStringTag, {
    value: 'AudioWorklet',
    configurable: true,
  });

  /** Each worklet's scope by its number, which the host tells messages
   *  by (`messages`). */
  const BY_ID = new Map<number, Any>();
  let portSeq = 0;
  /** A message from the page's end of a port of a scope's to the scope. */
  const post = (scope: Any, port: number, data: Any): void => {
    let text: string;
    try {
      text = deps.serialize ? deps.serialize(data) : JSON.stringify(data);
    } catch {
      return;
    }
    host(
      'workletPost',
      JSON.stringify({
        scope: scope.id,
        sampleRate: scope.sampleRate,
        quantum: scope.quantum,
        port,
        text,
      }),
    );
  };
  /** A port of the page's whose other end is a scope's port `id`. */
  const portTo = (scope: Any, id: number): Any => {
    const port = deps.port?.((data) => post(scope, id, data)) ?? null;
    if (port) scope.ports.set(id, port);
    return port;
  };

  /** A worklet of a kind, with a scope of its own. */
  const make = (
    kind: 'audio' | 'paint',
    sampleRate = 0,
    quantum = 128,
  ): Any => {
    const worklet =
      kind === 'audio' ? new AudioWorklet(TOKEN) : new Worklet(TOKEN);
    const scope: Any = {
      id: (scopes += 1),
      kind,
      sampleRate,
      quantum,
      /** Each name its scope has registered, and a processor's
       *  parameter descriptors. */
      names: new Map<string, Any[]>(),
      /** The page's end of each port of the scope's, by its number. */
      ports: new Map<number, Any>(),
      /** What a processor whose constructor throws calls, by its port. */
      failed: new Map<number, (message: string) => void>(),
      port: null,
    };
    SCOPES.set(worklet, scope);
    BY_ID.set(scope.id, scope);
    if (kind === 'audio') scope.port = portTo(scope, 0);
    return worklet;
  };

  /** Names and parameter descriptors as the host writes them, into a
   *  scope's. */
  const takeNames = (scope: Any, names: string): void => {
    try {
      for (const entry of JSON.parse(names)) {
        if (typeof entry === 'string') scope.names.set(entry, []);
        else if (Array.isArray(entry)) {
          scope.names.set(
            String(entry[0]),
            Array.isArray(entry[1]) ? entry[1] : [],
          );
        }
      }
    } catch {}
  };

  /**
   * A processor made for a node in a worklet's scope (Web Audio 1,
   * 1.32.4.2): the page's end of the port the processor has, its options as
   * `serializeClone` wrote them, and `failed` called where its constructor
   * throws.
   */
  const processor = (
    worklet: Any,
    name: string,
    options: string,
    frame: number,
    failed: (message: string) => void,
  ): Any => {
    const scope = SCOPES.get(worklet);
    if (!scope || scope.kind !== 'audio') return null;
    const id = (portSeq += 1);
    const port = portTo(scope, id);
    scope.failed.set(id, failed);
    const text = String(options);
    host(
      'workletConstruct',
      JSON.stringify({
        scope: scope.id,
        sampleRate: scope.sampleRate,
        quantum: scope.quantum,
        port: id,
        name,
        options: text,
        frame,
      }),
    );
    PORT_IDS.set(port, id);
    return port;
  };
  /** Each processor's port's number, by the page's end of its port. */
  const PORT_IDS = new WeakMap<object, number>();
  /** A quantum of the processor behind a node's port, as `__process`
   *  answers it, or null. */
  const process = (
    worklet: Any,
    port: Any,
    frame: number,
    given: string,
  ): string | null => {
    const scope = SCOPES.get(worklet);
    const id = port ? PORT_IDS.get(port) : undefined;
    if (!scope || id === undefined) return null;
    const said = host(
      'workletProcess',
      JSON.stringify({
        scope: scope.id,
        sampleRate: scope.sampleRate,
        quantum: scope.quantum,
        port: id,
        frame,
        given,
      }),
    );
    return typeof said === 'string' ? said : null;
  };

  /** What the host says a scope posted, and has registered, and a
   *  processor whose constructor threw (`__workletMessages`). */
  const messages = (
    id: number,
    posted: string,
    names: string,
    failed: number,
    message: string,
  ): void => {
    const scope = BY_ID.get(id);
    if (!scope) return;
    takeNames(scope, names);
    let list: Any = [];
    try {
      list = JSON.parse(posted);
    } catch {}
    for (const [port, text] of Array.isArray(list) ? list : []) {
      const end = scope.ports.get(Number(port));
      if (!end) continue;
      let data: Any;
      try {
        data = deps.deserialize
          ? deps.deserialize(String(text))
          : JSON.parse(text);
      } catch {
        continue;
      }
      end._deliver(data, []);
    }
    if (failed >= 0) scope.failed.get(failed)?.(message);
  };

  /** What the host says of an `addModule` (`__workletAdded`). */
  const added = (ask: number, status: string, names: string): void => {
    const waiting = pending.get(ask);
    if (!waiting) return;
    pending.delete(ask);
    takeNames(waiting.scope, names);
    if (status === 'ok') waiting.resolve(undefined);
    else if (status === 'type') {
      waiting.reject(
        new TypeError("A worklet's module imports what is no URL."),
      );
    } else if (status === 'syntax') {
      waiting.reject(new SyntaxError("A worklet's module did not compile."));
    } else {
      waiting.reject(
        new DOMException(
          "Failed to execute 'addModule' on 'Worklet': The module did not load.",
          'AbortError',
        ),
      );
    }
  };

  /** A worklet's scope's number, where it has registered a name; else 0. */
  const scopeOf = (worklet: Any, name: string): number => {
    const scope = SCOPES.get(worklet);
    return scope?.names.has(name) ? scope.id : 0;
  };
  /** Whether a worklet's scope has registered a name. */
  const registered = (worklet: Any, name: string): boolean =>
    !!SCOPES.get(worklet)?.names.has(name);
  /** The parameter descriptors a processor of a name registered with,
   *  each `{ name, defaultValue, minValue, maxValue, automationRate }`. */
  const params = (worklet: Any, name: string): Any[] =>
    SCOPES.get(worklet)?.names.get(name) ?? [];

  return {
    interfaces: { Worklet, AudioWorklet },
    make,
    added,
    scopeOf,
    registered,
    params,
    processor,
    process,
    messages,
  };
}
