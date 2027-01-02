// Service workers as a page's scripts see them (Service Workers 1, 3 and 4):
// `navigator.serviceWorker` and the objects it hands out, and, in a worker's
// own realm, its global's `clients`, `registration` and events.
//
// **This function is source text**, as `installDom` is (`dom.ts`).
//
// Registrations and workers are the host's (`sw-registry.ts`), which outlive
// the realm: what a realm holds stands for one of them, the same object for
// the same thing for as long as the realm lives (`registrationOf`, `workerOf`).
// It asks by the `sw` op, as JSON, and hears by the `__sw` entry, in the order
// the registry tells it, so a registration's attributes change before a
// worker's `statechange` is fired, as "Update Worker State" has it.
//
// A worker is a thread that may not be running, so nothing that crosses is a
// page's object: a message is a string `serializeClone` made, a request and a
// response JSON with their bytes as base64, and a port a wire across whatever
// names its other end (`acrossTo`).

declare const queueMicrotask: (fn: () => void) => void;
declare const TextEncoder: new () => { encode(text: string): Uint8Array };
declare const TextDecoder: new () => { decode(bytes: Uint8Array): string };
declare const Blob: new (parts: unknown[]) => unknown;

/** What `installDom` hands this. */
export interface ServiceWorkerDeps {
  call(op: string, a?: unknown, b?: unknown, c?: unknown): unknown;
  entry(name: string, fn: () => unknown): void;
  input(): unknown;
  Event: unknown;
  EventTarget: unknown;
  MessageEvent: unknown;
  DOMException: unknown;
  Response: unknown;
  document: unknown;
  /** The global's own target, a worker's events' and a window's. */
  windowTarget: unknown;
  dispatch(target: unknown, event: unknown): boolean;
  report(error: unknown): void;
  /** A task of the page's, after what is under way. */
  later(fn: () => void): void;
  handlerProperty(proto: unknown, type: string): void;
  idlAttributes(target: unknown): void;
  idlOperations(
    target: unknown,
    required?: Record<string, number>,
    promised?: readonly string[],
  ): void;
  setHandler(target: unknown, type: string, fn: unknown): void;
  /** Whether something hears a type of event at a target. */
  heard(target: unknown, type: string): boolean;
  /** Put a global on the realm. */
  define(name: string, value: unknown): void;
  /** Whether the document is still in its frame. */
  fullyActive(): boolean;
  /** Where a URL is resolved from: the document's, or a worker's script's. */
  base(): string;
  /** A script's URL as Trusted Types let a sink take it (`trustedString`),
   *  throwing a `TypeError` where they refuse it. */
  trustedScriptURL?(value: unknown, sink: string): string;
  origin(): string;
  bytesOfBase64(text: string): Uint8Array;
  base64OfBytes(bytes: Uint8Array): string;
  serializeClone(value: unknown, moved: undefined, transfer: unknown): string;
  deserializeWith(
    text: string,
    across: unknown,
  ): {
    data: unknown;
    ports: unknown[];
  };
  transfersOf(list: unknown[]): unknown[];
  transferListOf(transfer: unknown, iface?: string): unknown[];
  giveUp(transfer: unknown): void;
  wireMessage(across: unknown, text: string): boolean;
  /** Notes the origin a trusted message came from, which `Origin.from`
   *  reads off its event. */
  messageOrigin(event: unknown, origin: string): void;
  /** A `CookieList` of a dictionary's member, as `CookieChangeEvent` takes
   *  one (Cookie Store API). */
  cookieList(list: unknown, what: string): unknown[];
  /** A `Request` as a `fetch` event hands it to a worker. */
  requestFrom(wire: unknown, signal: unknown): unknown;
  /** A response made of what the registry preloaded: its body's bytes, or
   *  the stream of one still arriving. */
  responseFrom(head: unknown, body: unknown): unknown;
  /** A body the registry sends in pieces, read as it is asked for. */
  fedBody(over: () => void): {
    stream: unknown;
    arrived(bytes: Uint8Array): void;
    end(error: unknown): void;
  };
  /** `background.ts`'s installer. */
  background: unknown;
  Request: unknown;
  NOTE: () => {
    showFor(registration: unknown, title: unknown, options: unknown): unknown;
    listFor(registration: unknown, filter: unknown): unknown;
    forget(registration: unknown): void;
  };
}

/** What `installDom` has of this. */
export interface ServiceWorkerInternals {
  /** The interfaces a page exposes where it has them, by name. */
  interfaces: Record<string, unknown>;
  container: unknown;
  /** Whether this realm is a service worker's. */
  inWorker(): boolean;
  /** The document's `DOMContentLoaded` has been dispatched, which opens its
   *  client message queue (HTML 13.2.7, "the end"). */
  contentLoaded(): void;
  /** Whether a registration has no worker to answer for a notification. */
  noWorker(registration: unknown): boolean;
  /** This realm is a service worker's (`__becomeWorker`). */
  become(service: unknown): void;
  /** A worker's script has run (`__serviceStarted`). */
  started(ran: boolean): void;
  /** A notification's event, for a worker's global. */
  workerEvent(type: string, notification: unknown, action: string): boolean;
}

export function installServiceWorkers(
  deps: ServiceWorkerDeps,
): ServiceWorkerInternals {
  'use strict';
  type Any = any;
  const D: Any = deps;
  const call: Any = D.call;
  const entry: Any = D.entry;
  const input: Any = D.input;
  const Event: Any = D.Event;
  const EventTarget: Any = D.EventTarget;
  const MessageEvent: Any = D.MessageEvent;
  const DOMException: Any = D.DOMException;
  const Response: Any = D.Response;
  const windowTarget: Any = D.windowTarget;
  const dispatch: Any = D.dispatch;
  const report: Any = D.report;
  const handlerProperty: Any = D.handlerProperty;
  const idlAttributes: Any = D.idlAttributes;
  const bytesOfBase64: Any = D.bytesOfBase64;
  const base64OfBytes: Any = D.base64OfBytes;

  // What is taken before any page code runs.
  const P: Any = Promise;
  const rejected: Any = P.reject.bind(P);
  const resolved: Any = P.resolve.bind(P);
  const stringify: Any = JSON.stringify;
  const parse: Any = JSON.parse;
  const freeze: Any = Object.freeze;
  const KEY: Any = Symbol('ServiceWorker');

  /** Where this realm is a service worker's: what its registry knows it by. */
  let self: { scope: string; worker: Any; registration: Any } | null = null;

  const pending = new Map<number, { resolve: Any; reject: Any }>();
  let nextAsk = 1;
  const send = (message: Any): Any => call('sw', stringify(message));
  /** Asks the registry, and what it answers. */
  const ask = (message: Any): Any =>
    new P((resolve: Any, reject: Any) => {
      // a document taken out of its frame asks nothing, whatever it kept
      if (!D.fullyActive()) {
        reject(
          new DOMException('The document is detached.', 'InvalidStateError'),
        );
        return;
      }
      const n = nextAsk;
      nextAsk += 1;
      pending.set(n, { resolve, reject });
      send({ ...message, n });
    });

  // --- what stands for a worker and a registration ------------------------------

  const workers = new Map<string, Any>();
  const registrations = new Map<string, Any>();

  class ServiceWorker extends EventTarget {
    _id = '';
    _url = '';
    _state = 'parsed';
    constructor(key?: Any) {
      if (key !== KEY) throw new TypeError('Illegal constructor');
      super();
    }
    get scriptURL(): string {
      return this._url;
    }
    get state(): string {
      return this._state;
    }
    postMessage(message: Any, transfer?: Any): void {
      if (!arguments.length) {
        throw new TypeError(
          "Failed to execute 'postMessage' on 'ServiceWorker': 1 argument required, but only 0 present.",
        );
      }
      // dropped, and nothing thrown (Service Workers 1, 3.1.3, step 2): it
      // threw once, and WPT's postmessage holds a browser to not throwing
      if (this._state === 'redundant') return;
      if (!D.fullyActive()) {
        throw new DOMException(
          "Failed to execute 'postMessage' on 'ServiceWorker': The document is detached.",
          'InvalidStateError',
        );
      }
      const list = D.transferListOf(transfer, 'ServiceWorker');
      const later: Array<() => void> = [];
      const across = acrossTo(`w${this._id}`);
      const text = D.serializeClone(message, undefined, {
        across,
        moving: D.transfersOf(list),
        later,
      });
      D.giveUp(list);
      across.send(text);
      for (const go of later) go();
    }
  }
  handlerProperty(ServiceWorker.prototype, 'statechange');
  handlerProperty(ServiceWorker.prototype, 'error');
  idlAttributes(ServiceWorker);

  const workerOf = (view: Any): Any => {
    if (!view) return null;
    let worker = workers.get(view.i);
    if (!worker) {
      worker = new ServiceWorker(KEY);
      worker._id = view.i;
      worker._url = view.u;
      workers.set(view.i, worker);
    }
    worker._state = view.s;
    return worker;
  };

  class NavigationPreloadManager {
    _registration: Any;
    constructor(key?: Any, registration?: Any) {
      if (key !== KEY) throw new TypeError('Illegal constructor');
      this._registration = registration;
    }
    _ask(what: string, value?: string): Any {
      return ask({
        op: 'preload',
        registration: this._registration._id,
        what,
        value,
      });
    }
    enable(): Any {
      return this._ask('enable').then(() => undefined);
    }
    disable(): Any {
      return this._ask('disable').then(() => undefined);
    }
    setHeaderValue(value: Any): Any {
      // a `ByteString` it has to be given (Web IDL), as a rejection, the
      // operation returning a promise
      if (!arguments.length) {
        return rejected(
          new TypeError(
            "Failed to execute 'setHeaderValue' on 'NavigationPreloadManager': 1 argument required, but only 0 present.",
          ),
        );
      }
      const text = `${value}`;
      if (!/^[\t -~\u0080-ÿ]*$/.test(text)) {
        return rejected(
          new TypeError(
            "Failed to execute 'setHeaderValue' on 'NavigationPreloadManager': The string provided is not a valid HTTP header field value.",
          ),
        );
      }
      return this._ask('header', text).then(() => undefined);
    }
    getState(): Any {
      return this._ask('get').then((answer: Any) => ({
        enabled: !!answer.state.enabled,
        headerValue: `${answer.state.header}`,
      }));
    }
  }
  idlAttributes(NavigationPreloadManager);

  /** A `sequence<CookieStoreGetOptions>` (Cookie Store API), as Web IDL
   *  converts one, each made the subscription it stands for: its name
   *  normalized, or null, and its URL parsed against the realm's base, or
   *  the registration's scope. */
  const subscriptionsOf = (list: Any, scope: string): Any[] => {
    if (
      list === null ||
      typeof list !== 'object' ||
      typeof list[Symbol.iterator] !== 'function'
    ) {
      throw new TypeError(
        'The subscriptions are not a sequence of CookieStoreGetOptions.',
      );
    }
    const out: Any[] = [];
    for (const entry of list) {
      if (entry !== undefined && entry !== null && typeof entry !== 'object') {
        throw new TypeError('A subscription is not a dictionary.');
      }
      const name = entry?.name;
      const url = entry?.url;
      let href = scope;
      if (url !== undefined) {
        try {
          href = new D.URL(`${url}`, D.base()).href;
        } catch {
          throw new TypeError(`'${url}' is not a URL.`);
        }
      }
      if (!href.startsWith(scope)) {
        throw new TypeError(
          "A subscription's URL is the registration's scope's.",
        );
      }
      out.push({
        // each without the tabs and spaces around it (Cookie Store API,
        // "normalize")
        name:
          name === undefined ? null : `${name}`.replace(/^[\t ]+|[\t ]+$/g, ''),
        url: href,
      });
    }
    return out;
  };

  /** `registration.cookies` (Cookie Store API): which cookie changes its
   *  worker is woken for, kept by the registry with the registration. */
  /** Whether an operation of the manager's is called on one: a promise's
   *  operation rejects where Web IDL's brand check fails. */
  const brandless = (it: Any): Any =>
    it instanceof CookieStoreManager
      ? null
      : rejected(new TypeError('Illegal invocation'));
  class CookieStoreManager {
    _registration: Any;
    constructor(...made: Any[]) {
      if (made[0] !== KEY) throw new TypeError('Illegal constructor');
      this._registration = made[1];
    }
    _ask(what: string, list?: Any[]): Any {
      return ask({
        op: 'cookieSubscriptions',
        registration: this._registration._id,
        what,
        list: list ?? [],
      });
    }
    subscribe(subscriptions: Any): Any {
      const refused = brandless(this);
      if (refused) return refused;
      let list: Any[];
      try {
        list = subscriptionsOf(subscriptions, this._registration._scope);
      } catch (error) {
        return rejected(error);
      }
      return this._ask('subscribe', list).then(() => undefined);
    }
    getSubscriptions(): Any {
      const refused = brandless(this);
      if (refused) return refused;
      return this._ask('get').then((answer: Any) =>
        (answer.list as Any[]).map((sub: Any) => {
          const made: Any = {};
          if (sub.name !== null) made.name = `${sub.name}`;
          made.url = `${sub.url}`;
          return made;
        }),
      );
    }
    unsubscribe(subscriptions: Any): Any {
      const refused = brandless(this);
      if (refused) return refused;
      let list: Any[];
      try {
        list = subscriptionsOf(subscriptions, this._registration._scope);
      } catch (error) {
        return rejected(error);
      }
      return this._ask('unsubscribe', list).then(() => undefined);
    }
  }

  const DELEGATIONS = [
    'shippingAddress',
    'payerName',
    'payerPhone',
    'payerEmail',
  ];
  /** `registration.paymentManager` (Web-based Payment Handler): what a payment
   *  app says of itself, which nothing here reads, since no payment handler
   *  is asked (`payment.ts`). */
  class PaymentManager {
    #hint = '';
    constructor(key: Any) {
      if (key !== KEY) throw new TypeError('Illegal constructor');
    }
    get userHint(): string {
      return this.#hint;
    }
    set userHint(hint: Any) {
      this.#hint = `${hint}`;
    }
    enableDelegations(delegations: Any): Any {
      try {
        void this.#hint;
        for (const d of [...delegations]) {
          if (!DELEGATIONS.includes(`${d}`)) {
            throw new TypeError(
              `Failed to execute 'enableDelegations' on 'PaymentManager': The provided value '${d}' is not a valid enum value of type PaymentDelegation.`,
            );
          }
        }
        return resolved(undefined);
      } catch (error) {
        return rejected(error);
      }
    }
  }
  idlAttributes(PaymentManager);

  class ServiceWorkerRegistration extends EventTarget {
    _id = '';
    _scope = '';
    _uvc = 'imports';
    _installing: Any = null;
    _waiting: Any = null;
    _active: Any = null;
    _preload: Any = null;
    _cookies: Any = null;
    _payments: Any = null;
    _push: Any = null;
    constructor(key?: Any) {
      if (key !== KEY) throw new TypeError('Illegal constructor');
      super();
    }
    get scope(): string {
      return this._scope;
    }
    get installing(): Any {
      return this._installing;
    }
    get waiting(): Any {
      return this._waiting;
    }
    get active(): Any {
      return this._active;
    }
    get updateViaCache(): string {
      return this._uvc;
    }
    get navigationPreload(): Any {
      return (this._preload ??= new NavigationPreloadManager(KEY, this));
    }
    get cookies(): Any {
      return (this._cookies ??= new CookieStoreManager(KEY, this));
    }
    get paymentManager(): Any {
      return (this._payments ??= new PaymentManager(KEY));
    }
    get pushManager(): Any {
      return (this._push ??= new PushManager(KEY, this));
    }
    update(): Any {
      // no worker updates itself while it installs (Service Workers 1,
      // 3.2.6, step 4)
      if (self !== null && self.worker._state === 'installing') {
        return rejected(
          new DOMException(
            "Failed to execute 'update' on 'ServiceWorkerRegistration': The worker is installing.",
            'InvalidStateError',
          ),
        );
      }
      return ask({ op: 'update', registration: this._id }).then((answer: Any) =>
        registrationOf(answer.registration),
      );
    }
    unregister(): Any {
      return ask({ op: 'unregister', registration: this._id }).then(
        (answer: Any) => {
          if (answer.value) D.NOTE().forget(this);
          return answer.value === true;
        },
      );
    }
    showNotification(title: Any, options?: Any): Any {
      return D.NOTE().showFor(this, title, options);
    }
    getNotifications(filter?: Any): Any {
      return D.NOTE().listFor(this, filter);
    }
  }
  handlerProperty(ServiceWorkerRegistration.prototype, 'updatefound');

  const registrationOf = (view: Any): Any => {
    if (!view) return undefined;
    let registration = registrations.get(view.i);
    if (!registration) {
      registration = new ServiceWorkerRegistration(KEY);
      registration._id = view.i;
      registration._scope = view.scope;
      registrations.set(view.i, registration);
    }
    registration._uvc = view.uvc;
    registration._installing = workerOf(view.installing);
    registration._waiting = workerOf(view.waiting);
    registration._active = workerOf(view.active);
    return registration;
  };

  /** What a message is from. A worker's view is of when it posted, and its
   *  state may have moved on while the message waited, so one there is
   *  already is left as it is. */
  const sourceOf = (from: Any): Any =>
    from.client ? clientOf(from) : (workers.get(from.i) ?? workerOf(from));

  // --- across: a message's way to what it is posted to ---------------------------

  const acrosses = new Map<string, Any>();
  /** What a worker posts to itself crosses to the realm it left, where both
   *  ends of a wire would be kept under one name. So the two directions are
   *  two names, and a message along a wire says which end it is for: `B`,
   *  the end the worker was handed, or `N`, the one it kept. Neither letter
   *  starts what `serializeClone` makes. */
  const loopback = (id: string, back: boolean): Any => ({
    key: back ? `sw w${id} back` : `sw w${id}`,
    send: (text: string) =>
      send({
        op: 'post',
        to: id,
        text: text.startsWith('{"q":') ? `${back ? 'N' : 'B'}${text}` : text,
      }),
  });
  /** How a port reaches what is at the other end of a thread, `w<id>` a worker
   *  and `c<id>` a client, the name a wire is kept under here. `back` is the
   *  end a worker hears its own posts at. */
  const acrossTo = (name: string, back = false): Any => {
    const key = back ? `${name} back` : name;
    let across = acrosses.get(key);
    if (!across && self !== null && name === `w${self.worker?._id}`) {
      across = loopback(name.slice(1), back);
      acrosses.set(key, across);
    }
    if (!across) {
      const id = name.slice(1);
      across = {
        key: `sw ${name}`,
        send:
          name[0] === 'w'
            ? (text: string) => send({ op: 'post', to: id, text })
            : (text: string) => send({ op: 'postClient', client: id, text }),
      };
      acrosses.set(key, across);
    }
    return across;
  };

  // --- a page's container ----------------------------------------------------------

  let controller: Any;
  let readyPromise: Any = null;
  /** Messages a page is not listening for yet (Service Workers 1, the client
   *  message queue): until its `DOMContentLoaded` has been dispatched, or it
   *  asks. */
  const held: Any[] = [];
  let messagesOn = false;
  /** A task under way hands the page the first of them. */
  let pumping = false;
  const deliver = (m: Any): void => {
    const source = sourceOf(m.from);
    const name = `${m.from.client ? 'c' : 'w'}${m.from.client ? m.from.id : m.from.i}`;
    const across = acrossTo(name);
    if (D.wireMessage(across, m.text)) return;
    let made: Any;
    try {
      made = D.deserializeWith(m.text, across);
    } catch {
      const ev = new MessageEvent('messageerror', {
        origin: D.origin(),
        source,
      });
      ev.isTrusted = true;
      dispatch(container, ev);
      return;
    }
    const ev = new MessageEvent('message', {
      data: made.data,
      origin: D.origin(),
      source,
      ports: made.ports,
    });
    // what was posted, `undefined` among it, which the init reads as none
    // and makes `null` (`deliveredMessage`)
    ev.data = made.data;
    ev.isTrusted = true;
    dispatch(container, ev);
  };
  // each in a task of its own, as a queue that opens hands them: a page's
  // reaction to one, and the microtasks of the script that asked, run before
  // the next
  const pump = (): void => {
    if (pumping || !held.length) return;
    pumping = true;
    D.later(() => {
      pumping = false;
      const m = held.shift();
      pump();
      if (m) deliver(m);
    });
  };
  const startMessages = (): void => {
    messagesOn = true;
    pump();
  };

  class ServiceWorkerContainer extends EventTarget {
    constructor(key?: Any) {
      if (key !== KEY) throw new TypeError('Illegal constructor');
      super();
    }
    get controller(): Any {
      // a frame that left its document has no client to be controlled
      if (!D.fullyActive()) return null;
      if (controller === undefined) {
        const said = send({ op: 'hello', n: 0 });
        controller = workerOf(said ? parse(`${said}`).controller : null);
      }
      return controller;
    }
    get ready(): Any {
      if (!readyPromise) {
        readyPromise = ask({ op: 'ready' }).then((answer: Any) =>
          registrationOf(answer.registration),
        );
      }
      return readyPromise;
    }
    /** Service Workers 1, "Start Register": the two URLs held to what a
     *  script and a scope may be, before any job is made of them. */
    register(url: Any, options: Any = {}): Any {
      // the URL is first what Trusted Types make of it, refused as the
      // argument's conversion is, by a rejection
      try {
        url = D.trustedScriptURL
          ? D.trustedScriptURL(url, 'ServiceWorkerContainer register')
          : url;
      } catch (e) {
        return rejected(e);
      }
      const base = D.base();
      let script: Any;
      let scope: Any;
      // as the page says it, which a policy's URL hash is of
      const written = `${url}`;
      const type = options?.type === undefined ? 'classic' : `${options.type}`;
      const via =
        options?.updateViaCache === undefined
          ? 'imports'
          : `${options.updateViaCache}`;
      if (type !== 'classic' && type !== 'module') {
        return rejected(
          new TypeError(
            `Failed to execute 'register' on 'ServiceWorkerContainer': The provided value '${type}' is not a valid enum value of type WorkerType.`,
          ),
        );
      }
      if (via !== 'imports' && via !== 'all' && via !== 'none') {
        return rejected(
          new TypeError(
            `Failed to execute 'register' on 'ServiceWorkerContainer': The provided value '${via}' is not a valid enum value of type ServiceWorkerUpdateViaCache.`,
          ),
        );
      }
      try {
        script = new D.URL(written, base);
        scope =
          options?.scope === undefined
            ? new D.URL('./', script.href)
            : new D.URL(`${options.scope}`, base);
      } catch {
        return rejected(
          new TypeError(
            "Failed to execute 'register' on 'ServiceWorkerContainer': Invalid URL",
          ),
        );
      }
      if (!/^https?:$/.test(script.protocol)) {
        return rejected(
          new TypeError(
            `Failed to register a ServiceWorker: The URL protocol of the script ('${script.href}') is not supported.`,
          ),
        );
      }
      if (script.origin !== D.origin()) {
        return rejected(
          new DOMException(
            `Failed to register a ServiceWorker: The origin of the provided scriptURL ('${script.origin}') does not match the current origin ('${D.origin()}').`,
            'SecurityError',
          ),
        );
      }
      if (!/^https?:$/.test(scope.protocol)) {
        return rejected(
          new TypeError(
            `Failed to register a ServiceWorker: The URL protocol of the scope ('${scope.href}') is not supported.`,
          ),
        );
      }
      if (scope.origin !== D.origin()) {
        return rejected(
          new DOMException(
            `Failed to register a ServiceWorker: The origin of the provided scope ('${scope.origin}') does not match the current origin ('${D.origin()}').`,
            'SecurityError',
          ),
        );
      }
      if (/%2f|%5c/i.test(script.pathname) || /%2f|%5c/i.test(scope.pathname)) {
        return rejected(
          new TypeError(
            "Failed to register a ServiceWorker: The provided scope or scriptURL includes an escaped '/' or '\\'.",
          ),
        );
      }
      script.hash = '';
      scope.hash = '';
      return ask({
        op: 'register',
        script: script.href,
        written,
        scope: scope.href,
        type,
        updateViaCache: via,
      }).then((answer: Any) => registrationOf(answer.registration));
    }
    getRegistration(url: Any = ''): Any {
      let target: Any;
      try {
        target = new D.URL(`${url}`, D.base());
      } catch {
        return rejected(
          new TypeError(
            "Failed to execute 'getRegistration' on 'ServiceWorkerContainer': The URL provided is invalid.",
          ),
        );
      }
      if (target.origin !== D.origin()) {
        return rejected(
          new DOMException(
            "Failed to execute 'getRegistration' on 'ServiceWorkerContainer': The origin of the provided documentURL does not match the current origin.",
            'SecurityError',
          ),
        );
      }
      target.hash = '';
      return ask({ op: 'getRegistration', url: target.href }).then(
        (answer: Any) => registrationOf(answer.registration),
      );
    }
    getRegistrations(): Any {
      return ask({ op: 'getRegistrations' }).then((answer: Any) =>
        freeze(answer.registrations.map(registrationOf)),
      );
    }
    startMessages(): void {
      startMessages();
    }
  }
  handlerProperty(ServiceWorkerContainer.prototype, 'controllerchange');
  handlerProperty(ServiceWorkerContainer.prototype, 'messageerror');
  // an `onmessage` is what a `startMessages()` is for (Service Workers 1,
  // 3.4, the handler's steps)
  handlerProperty(ServiceWorkerContainer.prototype, 'message');
  {
    const was: Any = Object.getOwnPropertyDescriptor(
      ServiceWorkerContainer.prototype,
      'onmessage',
    );
    Object.defineProperty(ServiceWorkerContainer.prototype, 'onmessage', {
      get: was.get,
      set(this: Any, fn: Any) {
        was.set.call(this, fn);
        startMessages();
      },
      enumerable: true,
      configurable: true,
    });
  }
  idlAttributes(ServiceWorkerContainer);
  const container = new ServiceWorkerContainer(KEY);

  // --- what a worker's realm has --------------------------------------------------

  /** Service Workers 1, 4.4: an event a worker may keep alive with
   *  `waitUntil`, until all it was handed has settled. */
  class ExtendableEvent extends Event {
    _pending = 0;
    _dispatching = false;
    _refused = false;
    _settled: Any = null;
    constructor(type: Any, init: Any = undefined) {
      super(type, init);
    }
    waitUntil(promise: Any): void {
      if (!this.isTrusted) {
        throw new DOMException(
          "Failed to execute 'waitUntil' on 'ExtendableEvent': The event is not trusted.",
          'InvalidStateError',
        );
      }
      if (!this._dispatching && this._pending === 0) {
        throw new DOMException(
          "Failed to execute 'waitUntil' on 'ExtendableEvent': The event handler is already finished and no extend lifetime promises are outstanding.",
          'InvalidStateError',
        );
      }
      this._pending += 1;
      const settled = (): void => {
        // a microtask later, so a reaction can still extend it (Service
        // Workers 1, "extend lifetime promises")
        queueMicrotask(() => {
          this._pending -= 1;
          if (this._pending === 0 && !this._dispatching) this._settled?.();
        });
      };
      resolved(promise).then(settled, () => {
        this._refused = true;
        settled();
      });
    }
  }
  idlAttributes(ExtendableEvent);

  // `registration.sync`, `periodicSync`, `backgroundFetch` and `index`
  const background: Any = D.background({
    KEY,
    EventTarget,
    ExtendableEvent,
    DOMException,
    Request: D.Request,
    URL: D.URL,
    base: D.base,
    ask,
    handlerProperty,
    idlAttributes,
    idlOperations: D.idlOperations,
  });
  background.attach(ServiceWorkerRegistration);
  idlAttributes(ServiceWorkerRegistration);

  // --- static routing -------------------------------------------------------------
  //
  // Service Workers 1, "addRoutes": the rules a worker adds while it installs,
  // which the registry asks before it hands a request to the worker's `fetch`
  // event. A rule's URL pattern crosses as what it was made of, the same JSON
  // the host's `URLPattern` makes it of again.

  const REQUEST_MODES = ['navigate', 'same-origin', 'no-cors', 'cors'];
  const REQUEST_DESTINATIONS = [
    '',
    'audio',
    'audioworklet',
    'compression-dictionary',
    'document',
    'embed',
    'font',
    'frame',
    'iframe',
    'image',
    'json',
    'manifest',
    'object',
    'paintworklet',
    'report',
    'script',
    'sharedworker',
    'style',
    'track',
    'video',
    'worker',
    'xslt',
  ];
  const RUNNING_STATUSES = ['running', 'not-running'];
  const ROUTER_SOURCES = [
    'cache',
    'fetch-event',
    'network',
    'race-network-and-fetch-handler',
  ];
  const METHOD_TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
  const NORMAL_METHODS = ['DELETE', 'GET', 'HEAD', 'OPTIONS', 'POST', 'PUT'];
  /** "Check Router Registration Limit": how deep and how many. */
  const ROUTER_DEPTH = 10;
  const ROUTER_CONDITIONS = 1024;
  /** How many conditions the worker has added so far. */
  let routerConditions = 0;
  const routerError = (message: string): Any =>
    new TypeError(
      `Failed to execute 'addRoutes' on 'InstallEvent': ${message}`,
    );
  /** A WebIDL enumeration's value, or a `TypeError`. */
  const routerEnum = (v: Any, values: string[], name: string): string => {
    const text = `${v}`;
    if (!values.includes(text)) {
      throw routerError(
        `The provided value '${text}' is not a valid enum value of type ${name}.`,
      );
    }
    return text;
  };
  /** A WebIDL dictionary member, read once. */
  const member = (dict: Any, key: string): Any =>
    dict === undefined || dict === null ? undefined : dict[key];
  /** `RouterCondition` converted and verified ("Verify Router Condition"):
   *  what it is as plain data, with its URL pattern made of what it was. */
  const routerCondition = (raw: Any, depth: number): Any => {
    if (raw !== undefined && raw !== null && typeof raw !== 'object') {
      throw routerError("The provided value is not of type 'RouterCondition'.");
    }
    if (depth > ROUTER_DEPTH) throw routerError('The condition is too deep.');
    routerConditions += 1;
    // WebIDL reads a dictionary's members in their order
    const not = member(raw, 'not');
    const or = member(raw, 'or');
    const requestDestination = member(raw, 'requestDestination');
    const requestMethod = member(raw, 'requestMethod');
    const requestMode = member(raw, 'requestMode');
    const runningStatus = member(raw, 'runningStatus');
    const urlPattern = member(raw, 'urlPattern');
    const condition: Any = {};
    if (urlPattern !== undefined) {
      const URLPattern = D.URLPattern;
      if (!URLPattern) throw routerError('URLPattern is not supported.');
      const pattern =
        urlPattern instanceof URLPattern
          ? urlPattern
          : typeof urlPattern === 'object' || typeof urlPattern === 'function'
            ? new URLPattern(urlPattern)
            : new URLPattern(`${urlPattern}`, D.base());
      if (pattern.hasRegExpGroups) {
        throw routerError(
          'A URL pattern may not have regular expression groups.',
        );
      }
      condition.urlPattern = pattern._made;
    }
    if (requestMethod !== undefined) {
      const method = `${requestMethod}`;
      // a ByteString
      for (let i = 0; i < method.length; i++) {
        if (method.charCodeAt(i) > 0xff) {
          throw routerError('The request method is not a ByteString.');
        }
      }
      if (!METHOD_TOKEN.test(method)) {
        throw routerError(`'${method}' is not a valid HTTP method.`);
      }
      const upper = method.toUpperCase();
      if (upper === 'CONNECT' || upper === 'TRACE' || upper === 'TRACK') {
        throw routerError(`'${method}' HTTP method is unsupported.`);
      }
      condition.requestMethod = NORMAL_METHODS.includes(upper) ? upper : method;
    }
    if (requestMode !== undefined) {
      condition.requestMode = routerEnum(
        requestMode,
        REQUEST_MODES,
        'RequestMode',
      );
    }
    if (requestDestination !== undefined) {
      condition.requestDestination = routerEnum(
        requestDestination,
        REQUEST_DESTINATIONS,
        'RequestDestination',
      );
    }
    if (runningStatus !== undefined) {
      condition.runningStatus = routerEnum(
        runningStatus,
        RUNNING_STATUSES,
        'RunningStatus',
      );
    }
    const has = Object.keys(condition).length > 0;
    if (or !== undefined) {
      if (has) throw routerError('`or` stands alone in a condition.');
      if (typeof or !== 'object' || or === null || !(Symbol.iterator in or)) {
        throw routerError("The provided value is not of type 'sequence'.");
      }
      condition.or = [...or].map((each: Any) =>
        routerCondition(each, depth + 1),
      );
      if (not !== undefined) {
        throw routerError('`not` stands alone in a condition.');
      }
    } else if (not !== undefined) {
      if (has) throw routerError('`not` stands alone in a condition.');
      condition.not = routerCondition(not, depth + 1);
    } else if (!has) {
      throw routerError('A condition has to say something.');
    }
    return condition;
  };
  /** `RouterSource`: one of its words, or a cache by name. */
  const routerSource = (raw: Any): Any => {
    if (raw === undefined) {
      throw routerError("Required member is undefined: 'source'.");
    }
    if (raw === null || typeof raw === 'object' || typeof raw === 'function') {
      const cacheName = member(raw, 'cacheName');
      return cacheName === undefined ? {} : { cacheName: `${cacheName}` };
    }
    return routerEnum(raw, ROUTER_SOURCES, 'RouterSourceEnum');
  };

  /** Service Workers 1, 4.5: `install`, whose listeners may add the routes
   *  the worker being installed is asked through. */
  class InstallEvent extends ExtendableEvent {
    constructor(type: Any, init: Any = undefined) {
      super(type, init);
    }
    addRoutes(rules: Any): Any {
      try {
        if (!this.isTrusted || (!this._dispatching && this._pending === 0)) {
          throw new DOMException(
            "Failed to execute 'addRoutes' on 'InstallEvent': The event is not being dispatched.",
            'InvalidStateError',
          );
        }
        const list =
          rules !== null &&
          typeof rules === 'object' &&
          Symbol.iterator in rules
            ? [...rules]
            : [rules];
        const before = routerConditions;
        const routes: Any[] = [];
        try {
          for (const rule of list) {
            if (
              rule !== undefined &&
              rule !== null &&
              typeof rule !== 'object'
            ) {
              throw routerError(
                "The provided value is not of type 'RouterRule'.",
              );
            }
            const condition = member(rule, 'condition');
            if (condition === undefined) {
              throw routerError("Required member is undefined: 'condition'.");
            }
            const routed = routerCondition(condition, 1);
            const source = routerSource(member(rule, 'source'));
            if (
              (source === 'fetch-event' ||
                source === 'race-network-and-fetch-handler') &&
              !D.heard(windowTarget, 'fetch')
            ) {
              throw routerError('The worker has no fetch handler.');
            }
            routes.push({ condition: routed, source });
          }
          if (routerConditions > ROUTER_CONDITIONS) {
            throw routerError('There are too many conditions.');
          }
        } catch (error) {
          routerConditions = before;
          throw error;
        }
        send({ op: 'routes', rules: routes });
        return resolved(undefined);
      } catch (error) {
        return rejected(error);
      }
    }
  }
  idlAttributes(InstallEvent);
  /** What is left of an event once its dispatch is over. A browser runs
   *  microtasks as each listener returns, with the event still dispatching,
   *  so `respondWith` from one is in time; here they run as the entry ends,
   *  so the dispatch is over only in the entry after (`__swDispatched`). */
  const afterDispatch: Any[] = [];
  /** An event a worker hears: dispatched, and whether it finished well once
   *  what it waited on settled. */
  const lifetime = (ev: Any, dispatched?: Any): Any =>
    new P((done: Any) => {
      ev.isTrusted = true;
      ev._dispatching = true;
      ev._settled = () => done(!ev._refused);
      dispatch(windowTarget, ev);
      afterDispatch.push(() => {
        ev._dispatching = false;
        dispatched?.();
        if (ev._pending === 0) done(!ev._refused);
      });
    });

  class ExtendableMessageEvent extends ExtendableEvent {
    _data: Any;
    _origin: string;
    _lastEventId: string;
    _source: Any;
    _ports: readonly Any[];
    constructor(type: string, init: Any = {}) {
      super(type, init);
      this._data = init?.data === undefined ? null : init.data;
      this._origin = init?.origin === undefined ? '' : `${init.origin}`;
      this._lastEventId =
        init?.lastEventId === undefined ? '' : `${init.lastEventId}`;
      const source = init?.source ?? null;
      if (
        source !== null &&
        !(source instanceof Client) &&
        !(source instanceof ServiceWorker) &&
        !(source instanceof D.MessagePort)
      ) {
        throw new TypeError(
          "Failed to construct 'ExtendableMessageEvent': The provided value is not of type '(Client or ServiceWorker or MessagePort)'.",
        );
      }
      this._source = source;
      if (init?.ports === null) {
        throw new TypeError(
          "Failed to construct 'ExtendableMessageEvent': The provided value cannot be converted to a sequence.",
        );
      }
      // a sequence is an object's (Web IDL 3.2.19), and '' is none
      if (init?.ports !== undefined && Object(init.ports) !== init.ports) {
        throw new TypeError(
          "Failed to construct 'ExtendableMessageEvent': The provided value cannot be converted to a sequence.",
        );
      }
      const ports = [...(init?.ports ?? [])];
      for (const port of ports) {
        if (!(port instanceof D.MessagePort)) {
          throw new TypeError(
            "Failed to construct 'ExtendableMessageEvent': Failed to convert value to 'MessagePort'.",
          );
        }
      }
      this._ports = freeze(ports);
    }
    get data(): Any {
      return this._data;
    }
    get origin(): string {
      return this._origin;
    }
    get lastEventId(): string {
      return this._lastEventId;
    }
    get source(): Any {
      return this._source;
    }
    get ports(): readonly Any[] {
      return this._ports;
    }
  }
  idlAttributes(ExtendableMessageEvent);

  // --- Push (Push API): there, and with no push service behind it -----------

  // A page that finds no `PushManager` takes a path no browser takes, so
  // it is there, as `Notification` is with no seam: a registration has
  // one, a key a subscription is asked for with is checked, and with no
  // push service to subscribe to it rejects with `AbortError`, as Chrome
  // does where it has none (Push API 3.3).
  let encodings: Any = null;

  /** A `BufferSource` as a copy of its bytes, or null for none. */
  const bytesOfSource = (value: Any): Uint8Array | null => {
    if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
    if (ArrayBuffer.isView(value)) {
      return new Uint8Array(
        value.buffer.slice(
          value.byteOffset,
          value.byteOffset + value.byteLength,
        ),
      );
    }
    return null;
  };

  /** Whether 65 bytes are an uncompressed point on the P-256 curve (SEC 1,
   *  2.3.4), which an application server key must be (Push API 7.2). */
  const onP256 = (bytes: Uint8Array): boolean => {
    if (bytes.length !== 65 || bytes[0] !== 4) return false;
    const big = (from: number): bigint => {
      let n = BigInt(0);
      for (let i = from; i < from + 32; i += 1) {
        n = (n << BigInt(8)) | BigInt(bytes[i]);
      }
      return n;
    };
    const p = BigInt(
      '0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff',
    );
    const b = BigInt(
      '0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b',
    );
    const x = big(1);
    const y = big(33);
    if (x >= p || y >= p) return false;
    const mod = (n: bigint): bigint => ((n % p) + p) % p;
    return mod(y * y) === mod(x * x * x - BigInt(3) * x + b);
  };

  /** A subscription's options as `PushSubscriptionOptionsInit` reads them,
   *  its key checked (Push API 3.3, the subscribe steps 3 to 5). */
  const pushOptions = (
    options: Any,
    what: string,
  ): { userVisibleOnly: boolean; key: Uint8Array | null } => {
    if (
      options !== undefined &&
      options !== null &&
      typeof options !== 'object'
    ) {
      throw new TypeError(
        `Failed to execute '${what}' on 'PushManager': The provided value is not of type 'PushSubscriptionOptionsInit'.`,
      );
    }
    const userVisibleOnly = !!options?.userVisibleOnly;
    const raw = options?.applicationServerKey ?? null;
    if (raw === null) return { userVisibleOnly, key: null };
    let key = bytesOfSource(raw);
    if (!key) {
      const text = `${raw}`;
      if (!/^[A-Za-z0-9_-]*={0,2}$/.test(text)) {
        throw new DOMException(
          `Failed to execute '${what}' on 'PushManager': The provided applicationServerKey is not encoded as base64url without padding.`,
          'InvalidCharacterError',
        );
      }
      const plain = text
        .replace(/=+$/, '')
        .replace(/-/g, '+')
        .replace(/_/g, '/');
      const padded = plain + '==='.slice((plain.length + 3) % 4);
      try {
        key = new Uint8Array(bytesOfBase64(padded));
      } catch {
        throw new DOMException(
          `Failed to execute '${what}' on 'PushManager': The provided applicationServerKey is not encoded as base64url without padding.`,
          'InvalidCharacterError',
        );
      }
    }
    if (!key.length || !onP256(key)) {
      throw new DOMException(
        `Failed to execute '${what}' on 'PushManager': The provided applicationServerKey is not valid.`,
        'InvalidAccessError',
      );
    }
    return { userVisibleOnly, key };
  };

  class PushManager {
    _registration: Any;
    // arguments as a rest, so that the interface's length is 0 (Web IDL)
    constructor(...args: Any[]) {
      if (args[0] !== KEY) throw new TypeError('Illegal constructor');
      this._registration = args[1];
    }
    static get supportedContentEncodings(): readonly string[] {
      return (encodings ??= freeze(['aes128gcm', 'aesgcm']));
    }
    subscribe(...args: Any[]): Any {
      const options = args[0];
      if (!(this instanceof PushManager)) {
        return rejected(new TypeError('Illegal invocation'));
      }
      try {
        pushOptions(options, 'subscribe');
      } catch (error) {
        return rejected(error);
      }
      const registration = this._registration;
      if (!registration._active) {
        return rejected(
          new DOMException(
            "Failed to execute 'subscribe' on 'PushManager': Subscription failed - no active Service Worker",
            'InvalidStateError',
          ),
        );
      }
      if (D.NOTE().Notification.permission !== 'granted') {
        return rejected(
          new DOMException(
            "Failed to execute 'subscribe' on 'PushManager': Registration failed - permission denied",
            'NotAllowedError',
          ),
        );
      }
      return rejected(
        new DOMException(
          "Failed to execute 'subscribe' on 'PushManager': Registration failed - push service not available",
          'AbortError',
        ),
      );
    }
    getSubscription(): Any {
      if (!(this instanceof PushManager)) {
        return rejected(new TypeError('Illegal invocation'));
      }
      return resolved(null);
    }
    permissionState(...args: Any[]): Any {
      const options = args[0];
      if (!(this instanceof PushManager)) {
        return rejected(new TypeError('Illegal invocation'));
      }
      try {
        pushOptions(options, 'permissionState');
      } catch (error) {
        return rejected(error);
      }
      const now = D.NOTE().Notification.permission;
      return resolved(now === 'default' ? 'prompt' : now);
    }
  }
  idlAttributes(PushManager);

  class PushSubscriptionOptions {
    _userVisibleOnly = false;
    _key: Any = null;
    constructor(...args: Any[]) {
      if (args[0] !== KEY) throw new TypeError('Illegal constructor');
    }
    get userVisibleOnly(): boolean {
      return this._userVisibleOnly;
    }
    get applicationServerKey(): Any {
      return this._key;
    }
  }
  idlAttributes(PushSubscriptionOptions);

  class PushSubscription {
    _endpoint = '';
    _options: Any = null;
    constructor(...args: Any[]) {
      if (args[0] !== KEY) throw new TypeError('Illegal constructor');
    }
    get endpoint(): string {
      return this._endpoint;
    }
    get expirationTime(): Any {
      return null;
    }
    get options(): Any {
      return (this._options ??= new PushSubscriptionOptions(KEY));
    }
    getKey(name: Any): Any {
      if (arguments.length < 1) {
        throw new TypeError(
          "Failed to execute 'getKey' on 'PushSubscription': 1 argument required, but only 0 present.",
        );
      }
      const which = `${name}`;
      if (which !== 'p256dh' && which !== 'auth') {
        throw new TypeError(
          `Failed to execute 'getKey' on 'PushSubscription': The provided value '${which}' is not a valid enum value of type PushEncryptionKeyName.`,
        );
      }
      return null;
    }
    unsubscribe(): Any {
      if (!(this instanceof PushSubscription)) {
        return rejected(new TypeError('Illegal invocation'));
      }
      return resolved(false);
    }
    toJSON(): Any {
      if (!(this instanceof PushSubscription)) {
        throw new TypeError('Illegal invocation');
      }
      return { endpoint: this._endpoint, expirationTime: null, keys: {} };
    }
  }
  idlAttributes(PushSubscription);

  /** Throws unless `of` is a `PushMessageData` (Web IDL's brand check). */
  const pushData = (of: Any): void => {
    if (!(of instanceof PushMessageData)) {
      throw new TypeError('Illegal invocation');
    }
  };

  class PushMessageData {
    _bytes: Uint8Array;
    constructor(...args: Any[]) {
      if (args[0] !== KEY) throw new TypeError('Illegal constructor');
      this._bytes = args[1] ?? new Uint8Array(0);
    }
    arrayBuffer(): ArrayBuffer {
      pushData(this);
      return this._bytes.slice().buffer;
    }
    blob(): Any {
      pushData(this);
      return new Blob([this._bytes.slice()]);
    }
    bytes(): Uint8Array {
      pushData(this);
      return this._bytes.slice();
    }
    json(): Any {
      pushData(this);
      return parse(this.text());
    }
    text(): string {
      pushData(this);
      return new TextDecoder().decode(this._bytes);
    }
  }

  class PushEvent extends ExtendableEvent {
    _data: Any;
    _notification: Any;
    constructor(type: string, init: Any = {}) {
      if (arguments.length < 1) {
        throw new TypeError(
          "Failed to construct 'PushEvent': 1 argument required, but only 0 present.",
        );
      }
      super(type, init);
      const data = init?.data ?? null;
      if (data === null) this._data = null;
      else {
        const bytes =
          bytesOfSource(data) ?? new TextEncoder().encode(`${data}`);
        this._data = new PushMessageData(KEY, bytes);
      }
      this._notification = init?.notification ?? null;
    }
    get data(): Any {
      return this._data;
    }
    get notification(): Any {
      return this._notification;
    }
  }
  idlAttributes(PushEvent);

  class PushSubscriptionChangeEvent extends ExtendableEvent {
    _new: Any;
    _old: Any;
    constructor(type: string, init: Any = {}) {
      if (arguments.length < 1) {
        throw new TypeError(
          "Failed to construct 'PushSubscriptionChangeEvent': 1 argument required, but only 0 present.",
        );
      }
      super(type, init);
      this._new = init?.newSubscription ?? null;
      this._old = init?.oldSubscription ?? null;
    }
    get newSubscription(): Any {
      return this._new;
    }
    get oldSubscription(): Any {
      return this._old;
    }
  }
  idlAttributes(PushSubscriptionChangeEvent);
  // what only a service worker has says its name to `toString` itself
  // (Web IDL 3.7.3), as `SW.interfaces`' have it said for them
  for (const [name, Kind] of [
    ['PushMessageData', PushMessageData],
    ['PushEvent', PushEvent],
    ['PushSubscriptionChangeEvent', PushSubscriptionChangeEvent],
  ] as const) {
    Object.defineProperty(Kind.prototype, Symbol.toStringTag, {
      value: name,
      configurable: true,
    });
  }

  /** `cookiechange` at a service worker (Cookie Store API): the cookies its
   *  registration's subscriptions match that were set, by name and value,
   *  and those gone, by name. */
  class ExtendableCookieChangeEvent extends ExtendableEvent {
    _changed: Any[];
    _deleted: Any[];
    constructor(type: string, init: Any = {}) {
      if (arguments.length < 1) {
        throw new TypeError(
          "Failed to construct 'ExtendableCookieChangeEvent': 1 argument required, but only 0 present.",
        );
      }
      super(type, init);
      this._changed = D.cookieList(init?.changed, 'changed') as Any[];
      this._deleted = D.cookieList(init?.deleted, 'deleted') as Any[];
    }
    get changed(): Any[] {
      return this._changed;
    }
    get deleted(): Any[] {
      return this._deleted;
    }
  }
  idlAttributes(ExtendableCookieChangeEvent);
  // a service worker's alone, so in no list of a window's interfaces that
  // says each one's name (Web IDL 3.7.3)
  Object.defineProperty(
    ExtendableCookieChangeEvent.prototype,
    Symbol.toStringTag,
    { value: 'ExtendableCookieChangeEvent', configurable: true },
  );

  class NotificationEvent extends ExtendableEvent {
    _init: Any;
    constructor(type: Any, init: Any) {
      super(type, init);
      if (typeof init?.notification !== 'object' || !init.notification) {
        throw new TypeError(
          "Failed to construct 'NotificationEvent': Required member is undefined.",
        );
      }
      this._init = init;
    }
    get notification(): Any {
      return this._init.notification;
    }
    get action(): string {
      return `${this._init.action ?? ''}`;
    }
  }
  idlAttributes(NotificationEvent);

  // --- a payment handler's events --------------------------------------------------
  //
  // Web-based Payment Handler: what a payment app's worker would hear. None
  // is ever sent one, so each is a script's own, and what it does beyond
  // being an event is refused as an untrusted one's is.

  // Made as a realm comes to be a service worker's, which no page's does.
  const paymentEvents = (): Record<string, Any> => {
    const untrusted = (): Any =>
      new DOMException('The event is not trusted.', 'InvalidStateError');

    class CanMakePaymentEvent extends ExtendableEvent {
      // a rest parameter keeps the constructor's length 1
      constructor(type: Any, ...rest: Any[]) {
        if (!arguments.length) {
          throw new TypeError(
            "Failed to construct 'CanMakePaymentEvent': 1 argument required, but only 0 present.",
          );
        }
        super(type, rest[0]);
      }
      respondWith(response: Any): void {
        void response;
        void this.type;
        throw untrusted();
      }
    }
    idlAttributes(CanMakePaymentEvent);

    class PaymentRequestEvent extends ExtendableEvent {
      #init: Any;
      constructor(type: Any, ...rest: Any[]) {
        if (!arguments.length) {
          throw new TypeError(
            "Failed to construct 'PaymentRequestEvent': 1 argument required, but only 0 present.",
          );
        }
        super(type, rest[0]);
        const d = rest[0] ?? {};
        const text = (v: Any): string =>
          v === undefined ? '' : (`${v}` as Any).toWellFormed();
        const list = (v: Any): Any => Object.freeze([...(v ?? [])]);
        this.#init = {
          topOrigin: text(d.topOrigin),
          paymentRequestOrigin: text(d.paymentRequestOrigin),
          paymentRequestId: text(d.paymentRequestId),
          methodData: list(d.methodData),
          total: d.total ?? {},
          modifiers: list(d.modifiers),
          paymentOptions: d.paymentOptions ?? null,
          shippingOptions: d.shippingOptions ? list(d.shippingOptions) : null,
        };
      }
      get topOrigin(): string {
        return this.#init.topOrigin;
      }
      get paymentRequestOrigin(): string {
        return this.#init.paymentRequestOrigin;
      }
      get paymentRequestId(): string {
        return this.#init.paymentRequestId;
      }
      get methodData(): Any {
        return this.#init.methodData;
      }
      get total(): Any {
        return this.#init.total;
      }
      get modifiers(): Any {
        return this.#init.modifiers;
      }
      get paymentOptions(): Any {
        return this.#init.paymentOptions;
      }
      get shippingOptions(): Any {
        return this.#init.shippingOptions;
      }
      openWindow(url: Any): Any {
        void url;
        return rejected(untrusted());
      }
      changePaymentMethod(methodName: Any): Any {
        void methodName;
        return rejected(untrusted());
      }
      changeShippingAddress(): Any {
        return rejected(untrusted());
      }
      changeShippingOption(shippingOption: Any): Any {
        void shippingOption;
        return rejected(untrusted());
      }
      respondWith(response: Any): void {
        void response;
        void this.#init;
        throw untrusted();
      }
    }
    idlAttributes(PaymentRequestEvent);
    operations(CanMakePaymentEvent, { respondWith: 1 });
    operations(
      PaymentRequestEvent,
      {
        openWindow: 1,
        changePaymentMethod: 1,
        changeShippingOption: 1,
        respondWith: 1,
      },
      [
        'openWindow',
        'changePaymentMethod',
        'changeShippingAddress',
        'changeShippingOption',
      ],
    );
    return { CanMakePaymentEvent, PaymentRequestEvent };
  };

  /** Service Workers 1, 4.5: what a worker hears of a request. */
  class FetchEvent extends ExtendableEvent {
    _request: Any;
    _clientId: string;
    _resultingClientId: string;
    _replacesClientId: string;
    _f = 0;
    _entered = false;
    _handled: Any;
    _preload: Any;
    _handledDone: Any = null;
    _handledFailed: Any = null;
    constructor(type: Any, init: Any) {
      super(type, init);
      if (!init || typeof init.request !== 'object' || !init.request) {
        throw new TypeError(
          "Failed to construct 'FetchEvent': required member request is undefined.",
        );
      }
      this._request = init.request;
      this._clientId = `${init.clientId ?? ''}`;
      this._resultingClientId = `${init.resultingClientId ?? ''}`;
      this._replacesClientId = `${init.replacesClientId ?? ''}`;
      this._preload =
        init.preloadResponse === undefined
          ? resolved(undefined)
          : resolved(init.preloadResponse);
      this._handled = new P((done: Any, failed: Any) => {
        this._handledDone = done;
        this._handledFailed = failed;
      });
      this._handled.catch(() => {});
    }
    get request(): Any {
      return this._request;
    }
    get clientId(): string {
      return this._clientId;
    }
    get resultingClientId(): string {
      return this._resultingClientId;
    }
    get replacesClientId(): string {
      return this._replacesClientId;
    }
    get handled(): Any {
      return this._handled;
    }
    get preloadResponse(): Any {
      return this._preload;
    }
    /** Service Workers 1, `respondWith`: what the page gets instead of the
     *  network's answer, from whatever the promise comes to. */
    respondWith(answer: Any): void {
      if (!this._dispatching) {
        throw new DOMException(
          "Failed to execute 'respondWith' on 'FetchEvent': The event has already been responded to.",
          'InvalidStateError',
        );
      }
      if (this._entered) {
        throw new DOMException(
          "Failed to execute 'respondWith' on 'FetchEvent': The event has already been responded to.",
          'InvalidStateError',
        );
      }
      this._entered = true;
      this.stopImmediatePropagation();
      const f = this._f;
      const refuse = (): void => {
        if (f) send({ op: 'refused', f });
        this._handledFailed(
          new DOMException('The fetch failed.', 'NetworkError'),
        );
      };
      const made = resolved(answer).then(
        (response: Any) => {
          if (
            !(response instanceof Response) ||
            response.bodyUsed ||
            response._stream?.locked
          ) {
            refuse();
            return;
          }
          if (f) sendResponse(f, response);
          this._handledDone(undefined);
        },
        () => refuse(),
      );
      this.waitUntil(made);
    }
  }
  idlAttributes(FetchEvent);

  /** A worker's response on its way to what asked. */
  const bodies = new Map<number, Any>();
  const sendResponse = (f: number, response: Any): void => {
    const head = {
      status: response.status,
      statusText: response.statusText,
      headers: [...response.headers._map.entries()],
      url: response.url,
      type: response.type,
      redirected: response.redirected,
    };
    if (response._held !== null && response._held !== undefined) {
      send({ op: 'respond', f, head, held: response._held });
      return;
    }
    // a body that is a stream is read as it comes; one that is only a source
    // goes whole
    if (response._stream !== null && response._stream !== undefined) {
      response._bodyUsed = true;
      const reader = response._stream.getReader();
      bodies.set(f, reader);
      send({ op: 'respond', f, head, streaming: true });
      const pump = (): void => {
        reader.read().then(
          (step: Any) => {
            if (!bodies.has(f)) return;
            if (step.done) {
              bodies.delete(f);
              send({ op: 'end', f });
              return;
            }
            if (!(step.value instanceof Uint8Array)) {
              bodies.delete(f);
              send({ op: 'end', f, error: 'The body held no bytes.' });
              return;
            }
            send({ op: 'chunk', f, base64: base64OfBytes(step.value) });
            pump();
          },
          () => {
            if (bodies.delete(f))
              send({ op: 'end', f, error: 'Network error' });
          },
        );
      };
      pump();
      return;
    }
    const bytes = response.bodyUsed
      ? new Uint8Array(0)
      : ((response._bodyUsed = true),
        response._raw ?? new TextEncoder().encode(response._text ?? ''));
    send({ op: 'respond', f, head, base64: base64OfBytes(bytes) });
  };

  /** Service Workers 1, 4.2: a client as a worker reads one. */
  class Client {
    _view: Any;
    constructor(key?: Any, view?: Any) {
      if (key !== KEY) throw new TypeError('Illegal constructor');
      this._view = view;
    }
    get url(): string {
      return this._view.url;
    }
    get id(): string {
      return this._view.id;
    }
    get type(): string {
      return this._view.type;
    }
    get frameType(): string {
      return this._view.frameType;
    }
    postMessage(message: Any, transfer?: Any): void {
      if (!arguments.length) {
        throw new TypeError(
          "Failed to execute 'postMessage' on 'Client': 1 argument required, but only 0 present.",
        );
      }
      const list = D.transferListOf(transfer, 'Client');
      const later: Array<() => void> = [];
      const across = acrossTo(`c${this._view.id}`);
      const text = D.serializeClone(message, undefined, {
        across,
        moving: D.transfersOf(list),
        later,
      });
      D.giveUp(list);
      across.send(text);
      for (const go of later) go();
    }
  }
  idlAttributes(Client);
  class WindowClient extends Client {
    get focused(): boolean {
      return !!this._view.focused;
    }
    get visibilityState(): string {
      return this._view.visibility;
    }
    get ancestorOrigins(): readonly string[] {
      return freeze([]);
    }
    focus(): Any {
      return windowAllowed > 0
        ? resolved(this)
        : rejected(
            new DOMException(
              'Not allowed to focus a window.',
              'InvalidAccessError',
            ),
          );
    }
    navigate(url: Any): Any {
      return ask({
        op: 'clients',
        what: 'navigate',
        id: this._view.id,
        url: `${url}`,
      }).then((answer: Any) => clientOf(answer.client) ?? null);
    }
  }
  idlAttributes(WindowClient);
  const clientOf = (view: Any): Any => {
    if (!view) return undefined;
    return view.type === 'window'
      ? new WindowClient(KEY, view)
      : new Client(KEY, view);
  };
  /** How many events are under way that let a worker open a window: a
   *  notification's click, the one user gesture a worker hears. */
  let windowAllowed = 0;

  /** Service Workers 1, 4.3: what a worker reaches its clients through. */
  class Clients {
    constructor(key?: Any) {
      if (key !== KEY) throw new TypeError('Illegal constructor');
    }
    get(id: Any): Any {
      return ask({ op: 'clients', what: 'get', id: `${id}` }).then(
        (answer: Any) => clientOf(answer.client),
      );
    }
    matchAll(options: Any = {}): Any {
      return ask({
        op: 'clients',
        what: 'matchAll',
        type: options?.type === undefined ? 'window' : `${options.type}`,
        includeUncontrolled: !!options?.includeUncontrolled,
      }).then((answer: Any) => freeze(answer.clients.map(clientOf)));
    }
    openWindow(url: Any): Any {
      let target: Any;
      try {
        target = new D.URL(`${url}`, D.base());
      } catch {
        return rejected(
          new TypeError(
            "Failed to execute 'openWindow' on 'Clients': The URL provided is invalid.",
          ),
        );
      }
      // nothing a window could be opened at (Service Workers 1, 4.3.3)
      if (!/^https?:$/.test(target.protocol)) {
        return rejected(
          new TypeError(
            `Failed to execute 'openWindow' on 'Clients': '${target.href}' cannot be opened.`,
          ),
        );
      }
      // after its URL is read (Service Workers 1, 4.2.8, steps 1 to 4)
      // held to the worker's `Connection-Allowlist` before it is asked
      // whether it may open one at all, as Chromium asks
      if (call('csp', 'connects', target.href) !== true) {
        return rejected(
          new DOMException(
            `Failed to open '${target.href}': a Connection-Allowlist refuses it.`,
            'SecurityError',
          ),
        );
      }
      if (windowAllowed < 1) {
        return rejected(
          new DOMException(
            'Not allowed to open a window.',
            'InvalidAccessError',
          ),
        );
      }
      return ask({ op: 'clients', what: 'openWindow', url: target.href }).then(
        () => null,
      );
    }
    claim(): Any {
      return ask({ op: 'clients', what: 'claim' }).then(() => undefined);
    }
  }
  idlAttributes(Clients);

  const preloads = new Map<number, Any>();
  /** The bodies of the preloads whose responses a script has, still
   *  arriving, by their events. */
  const preloadBodies = new Map<number, Any>();
  const fetchEvents = new Map<number, Any>();

  /** What a worker hears from its registry. */
  const heardEvent = (m: Any): void => {
    if (m.event === 'fetch') {
      const controller = new D.AbortController();
      const preload = m.preload
        ? new P((resolve: Any, reject: Any) => {
            preloads.set(m.f, { resolve, reject });
          })
        : undefined;
      preload?.catch(() => {});
      const ev = new FetchEvent('fetch', {
        cancelable: true,
        request: D.requestFrom(m.request, controller.signal),
        clientId: m.clientId,
        resultingClientId: m.resultingClientId,
        preloadResponse: preload,
      });
      ev._f = m.f;
      fetchEvents.set(m.f, controller);
      void lifetime(ev, () => {
        if (ev._entered) return;
        // a default prevented is a network error (Service Workers 1, "Handle
        // Fetch"), and anything else goes on to the network
        send({ op: ev.defaultPrevented ? 'refused' : 'fallback', f: m.f });
        if (!ev.defaultPrevented) ev._handledDone(undefined);
        else {
          ev._handledFailed(
            new DOMException('The event was not responded to.', 'NetworkError'),
          );
        }
      }).then(() => fetchEvents.delete(m.f));
      return;
    }
    if (m.event === 'message') {
      const source = sourceOf(m.from);
      const name = `${m.from.client ? 'c' : 'w'}${m.from.client ? m.from.id : m.from.i}`;
      const looped = self !== null && name === `w${self.worker?._id}`;
      const near = looped && m.text[0] === 'N';
      const across = acrossTo(name, looped && !near);
      const done = (ok: boolean): void => {
        send({ op: 'done', e: m.n, ok });
      };
      if (
        D.wireMessage(
          across,
          near || (looped && m.text[0] === 'B') ? m.text.slice(1) : m.text,
        )
      ) {
        done(true);
        return;
      }
      const origin = new D.URL(m.from.url ?? m.from.u).origin;
      let made: Any;
      try {
        made = D.deserializeWith(m.text, across);
      } catch {
        void lifetime(
          new ExtendableMessageEvent('messageerror', { origin, source }),
        ).then(done);
        return;
      }
      const ev = new ExtendableMessageEvent('message', {
        data: made.data,
        origin,
        source,
        ports: made.ports,
      });
      // and here: an `undefined` posted is `undefined` heard
      ev._data = made.data;
      D.messageOrigin(ev, origin);
      void lifetime(ev).then(done);
      return;
    }
    if (m.event === 'cookiechange') {
      const ev = new ExtendableCookieChangeEvent('cookiechange', {
        changed: m.changed,
        deleted: m.deleted,
      });
      void lifetime(ev).then((ok: boolean) => {
        send({ op: 'done', e: m.n, ok });
      });
      return;
    }
    // `install` and `activate`, and a one-off sync
    const ev =
      m.event === 'install'
        ? new InstallEvent('install')
        : m.event === 'sync'
          ? background.sync(m.tag, m.lastChance)
          : new ExtendableEvent(m.event);
    void lifetime(ev).then((ok: boolean) => {
      send({ op: 'done', e: m.n, ok });
    });
  };

  // --- what the registry says ------------------------------------------------------

  const heardRegistry = (text: string): void => {
    const m = parse(text);
    if (typeof m.a === 'number') {
      const waiting = pending.get(m.a);
      if (!waiting) return;
      pending.delete(m.a);
      if (m.error) {
        waiting.reject(
          m.error.name === 'TypeError'
            ? new TypeError(m.error.message)
            : new DOMException(m.error.message, m.error.name),
        );
      } else waiting.resolve(m);
      return;
    }
    if (m.reg) {
      if (registrations.has(m.reg.i)) registrationOf(m.reg);
      return;
    }
    if (m.worker !== undefined) {
      const worker = workers.get(m.worker);
      if (!worker) return;
      worker._state = m.state;
      const ev = new Event('statechange');
      ev.isTrusted = true;
      dispatch(worker, ev);
      return;
    }
    if (m.found !== undefined) {
      const registration = registrations.get(m.found);
      if (!registration) return;
      const ev = new Event('updatefound');
      ev.isTrusted = true;
      dispatch(registration, ev);
      return;
    }
    if ('controller' in m) {
      controller = workerOf(m.controller);
      const ev = new Event('controllerchange');
      ev.isTrusted = true;
      dispatch(container, ev);
      return;
    }
    if (m.message) {
      // what comes along a wire is its port's, which has a queue of its own:
      // it waits here only where the message that brings its port does
      // a document parsed before anything listened for its end is open too
      const open = messagesOn || D.document.readyState === 'complete';
      if (!held.length && (open || m.text.startsWith('{"q":'))) deliver(m);
      else {
        held.push(m);
        if (open) pump();
      }
      return;
    }
    if (m.event) {
      heardEvent(m);
      return;
    }
    if (m.preloaded !== undefined) {
      const waiting = preloads.get(m.preloaded);
      if (waiting && m.head) {
        preloads.delete(m.preloaded);
        // a redirect's is opaque, and has no body a script reads; any other's
        // body comes after its head
        if (m.head.held) waiting.resolve(D.responseFrom(m.head, null));
        else {
          const body = D.fedBody(() => preloadBodies.delete(m.preloaded));
          preloadBodies.set(m.preloaded, body);
          waiting.resolve(D.responseFrom(m.head, body.stream));
        }
      } else if (waiting && m.failed) {
        preloads.delete(m.preloaded);
        waiting.reject(new TypeError('Failed to fetch'));
      } else {
        const body = preloadBodies.get(m.preloaded);
        if (!body) return;
        if (m.chunk !== undefined) body.arrived(bytesOfBase64(m.chunk));
        if (m.end) body.end(m.failed ? new TypeError('network error') : null);
      }
      return;
    }
    if (m.abort !== undefined) {
      fetchEvents.get(m.abort)?.abort();
      return;
    }
    if (m.cancel !== undefined) {
      const reader = bodies.get(m.cancel);
      bodies.delete(m.cancel);
      reader?.cancel().catch(() => {});
    }
  };
  entry('__swDispatched', () => {
    for (const go of afterDispatch.splice(0)) go();
    return true;
  });
  entry('__sw', () => {
    const [text] = input() as Any[];
    try {
      heardRegistry(`${text}`);
    } catch (error) {
      report(error);
    }
    return true;
  });

  // Each interface's operations as Web IDL has them (3.7.6): enumerable,
  // held to their interface and their arguments, and those that return a
  // promise a rejection where they would have thrown
  const operations: Any = D.idlOperations;
  operations(ServiceWorker, { postMessage: 1 });
  operations(
    NavigationPreloadManager,
    { enable: 0, disable: 0, setHeaderValue: 1, getState: 0 },
    ['enable', 'disable', 'setHeaderValue', 'getState'],
  );
  operations(CookieStoreManager, { subscribe: 1, unsubscribe: 1 }, [
    'subscribe',
    'getSubscriptions',
    'unsubscribe',
  ]);
  operations(ServiceWorkerRegistration, { showNotification: 1 }, [
    'update',
    'unregister',
    'showNotification',
    'getNotifications',
  ]);
  operations(ServiceWorkerContainer, { register: 1, getRegistration: 0 }, [
    'register',
    'getRegistration',
    'getRegistrations',
  ]);
  operations(ExtendableEvent, { waitUntil: 1 });
  operations(InstallEvent, { addRoutes: 1 }, ['addRoutes']);
  operations(ExtendableMessageEvent);
  operations(ExtendableCookieChangeEvent);
  operations(NotificationEvent);
  operations(PaymentManager, { enableDelegations: 1 }, ['enableDelegations']);
  operations(PushManager, {}, [
    'subscribe',
    'getSubscription',
    'permissionState',
  ]);
  operations(PushSubscription, { getKey: 1 }, ['unsubscribe']);
  operations(PushMessageData);
  operations(PushEvent);
  operations(PushSubscriptionChangeEvent);
  operations(FetchEvent, { respondWith: 1 });
  operations(Client, { postMessage: 1 });
  operations(WindowClient, { navigate: 1 }, ['focus', 'navigate']);
  operations(Clients, { get: 1, matchAll: 0, openWindow: 1 }, [
    'get',
    'matchAll',
    'openWindow',
    'claim',
  ]);
  // an attribute that is a promise is a rejection too, read off anything else
  for (const [Kind, key] of [
    [ServiceWorkerContainer, 'ready'],
    [FetchEvent, 'handled'],
    [FetchEvent, 'preloadResponse'],
  ] as const) {
    const was: Any = Object.getOwnPropertyDescriptor(Kind.prototype, key);
    const get = {
      get [key](): Any {
        try {
          return was.get.call(this);
        } catch (error) {
          return rejected(error);
        }
      },
    };
    Object.defineProperty(Kind.prototype, key, {
      ...was,
      get: Object.getOwnPropertyDescriptor(get, key)!.get,
    });
  }
  // and an interface no script constructs is a function of no arguments
  for (const Kind of [
    ServiceWorker,
    NavigationPreloadManager,
    PaymentManager,
    ServiceWorkerRegistration,
    ServiceWorkerContainer,
    Client,
    WindowClient,
    Clients,
  ]) {
    Object.defineProperty(Kind, 'length', { value: 0 });
  }
  for (const [name, Kind] of [
    ['Clients', Clients],
    ['ExtendableEvent', ExtendableEvent],
    ['InstallEvent', InstallEvent],
    ['FetchEvent', FetchEvent],
  ] as const) {
    Object.defineProperty(Kind.prototype, Symbol.toStringTag, {
      value: name,
      configurable: true,
    });
  }

  return {
    interfaces: {
      ServiceWorker,
      ServiceWorkerRegistration,
      ServiceWorkerContainer,
      NavigationPreloadManager,
      CookieStoreManager,
      PaymentManager,
      PushManager,
      PushSubscription,
      PushSubscriptionOptions,
      ...background.interfaces,
    },
    container,
    inWorker: () => self !== null,
    contentLoaded: startMessages,
    noWorker: (registration: Any) =>
      !self && !registration._active && !registration._waiting,
    become(service: Any): void {
      self = {
        scope: `${service.scope}`,
        worker: workerOf(service.worker),
        registration: registrationOf(service.registration),
      };
      const define = D.define;
      define('ExtendableEvent', ExtendableEvent);
      define('InstallEvent', InstallEvent);
      define('ExtendableMessageEvent', ExtendableMessageEvent);
      define('ExtendableCookieChangeEvent', ExtendableCookieChangeEvent);
      define('FetchEvent', FetchEvent);
      define('Client', Client);
      define('WindowClient', WindowClient);
      define('Clients', Clients);
      define('NotificationEvent', NotificationEvent);
      for (const [name, Kind] of Object.entries(paymentEvents())) {
        define(name, Kind);
      }
      define('PushEvent', PushEvent);
      define('PushMessageData', PushMessageData);
      define('PushSubscriptionChangeEvent', PushSubscriptionChangeEvent);
      for (const name of Object.keys(background.events)) {
        define(name, background.events[name]);
      }
      // `[SameObject] readonly attribute`s of the global (Service Workers 1,
      // 4.1): read, and not written (WPT's `global-serviceworker`)
      for (const [name, value] of [
        ['clients', new Clients(KEY)],
        ['registration', self.registration],
        ['serviceWorker', self.worker],
      ] as const) {
        Object.defineProperty(globalThis, name, {
          get: () => value,
          enumerable: true,
          configurable: true,
        });
      }
      define('skipWaiting', function skipWaiting(): Any {
        return ask({ op: 'skipWaiting' }).then(() => undefined);
      });
      for (const type of [
        'install',
        'activate',
        'message',
        'messageerror',
        'fetch',
        'notificationclick',
        'notificationclose',
        'cookiechange',
        'push',
        'pushsubscriptionchange',
        ...background.types,
        'canmakepayment',
        'paymentrequest',
      ]) {
        Object.defineProperty(globalThis, `on${type}`, {
          get: () => windowTarget._handlers?.[type] ?? null,
          set: (fn: Any) => {
            D.setHandler(
              windowTarget,
              type,
              typeof fn === 'function' ? fn : null,
            );
          },
          enumerable: true,
          configurable: true,
        });
      }
    },
    started(ran: boolean): void {
      send({ op: 'started', ran, fetch: D.heard(windowTarget, 'fetch') });
    },
    workerEvent(type: string, notification: Any, action: string): boolean {
      if (!self) return false;
      windowAllowed += type === 'notificationclick' ? 1 : 0;
      const ev = new NotificationEvent(type, { notification, action });
      void lifetime(ev).then(() => {
        windowAllowed -= type === 'notificationclick' ? 1 : 0;
      });
      return true;
    },
  };
}
