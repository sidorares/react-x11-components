// The interfaces a page asks of hardware this engine has none of: each one
// answers what its specification has a user agent answer with no such thing
// behind it, and none makes a device up.
//
// **This function is source text**, as `installDom` is (`dom.ts`).
//
// - **Presentation API** (W3C): `navigator.presentation` and
//   `PresentationRequest`. There is no presentation display, so a request's
//   availability is `false` and `start()` and `reconnect()` find none
//   (`NotFoundError`), after every check before them: the URLs, mixed
//   content, the `allow-presentation` sandbox flag, the user's gesture.
// - **Web MIDI** (W3C): `navigator.requestMIDIAccess()`, behind the `midi`
//   permission and policy feature, resolving with maps of no ports.
// - **Ink API** (WICG, tentative): `navigator.ink.requestPresenter()`. A
//   delegated trail is the compositor's to draw ahead of the pointer, and
//   this engine draws none, so a presenter checks what it is handed and
//   draws nothing.
// - **Web Serial** (WICG): `navigator.serial`, in a window and a dedicated
//   worker of a secure context, behind the `serial` policy feature, with no
//   ports: `getPorts()` answers none, and `requestPort()`, once its filters
//   and the user's activation are checked, finds none to pick.
// - **WebHID** (WICG): `navigator.hid`, in a window, a dedicated worker and a
//   service worker, behind the `hid` policy feature, with no devices:
//   `getDevices()` answers none, and `requestDevice()`, once its filters and
//   the user's activation are checked, a chooser closed with none picked.
// - **WebUSB** (WICG): `navigator.usb`, in a window and a dedicated worker,
//   behind the `usb` policy feature, with no devices: `getDevices()` answers
//   none, and `requestDevice()`, once its filters and the user's activation
//   are checked, finds none to pick. What a transfer comes to can be made by
//   a page, which is all of a device's there is without one.
// - **Region Capture** (W3C): `CropTarget.fromElement()`, an opaque token
//   that only a captured tab's track would crop to.
// - **Capture Handle** (W3C): `navigator.mediaDevices.setCaptureHandleConfig()`,
//   checked and kept, for a capturer that nothing here is.
//
// Periodic Background Sync is not here: a page that finds
// `registration.periodicSync` registers tags it then waits on, and nothing
// here would ever fire one (`service-workers.test.ts` holds it absent).

// the page's realm's, by name, as `installDom` reaches its built-ins
declare const URL: new (url: string) => { origin: string };

/** What `installDom` hands this. */
export interface PeripheralApiDeps {
  call(op: string, a?: unknown, b?: unknown, c?: unknown): unknown;
  EventTarget: unknown;
  Event: unknown;
  DOMException: unknown;
  idlAttributes(Interface: unknown): void;
  handlerProperty(proto: unknown, type: string): void;
  /** Queue a task. */
  task(fn: () => void): void;
  hasTransientActivation(): boolean;
  consumeActivation(): void;
  /** Where a permission stands for the realm's document. */
  permission(name: string): string;
  /** Ask the host for a permission, and be told where it stands after. */
  askPermission(name: string, answer: (state: string) => void): void;
  /** The document a navigator is that of, or undefined for what is none. */
  docOf(navigator: unknown): unknown;
  /** Whether a document is fully active. */
  active(doc: unknown): boolean;
  /** Whether a document may use a policy-controlled feature. */
  allowed(feature: string, doc: unknown): boolean;
  /** A URL against a document's base, or null where it does not parse. */
  resolve(url: string, doc: unknown): string | null;
  /** The realm's own navigator, whose document a request is made in. */
  navigator(): unknown;
  isElement(value: unknown): boolean;
  isPointerEvent(value: unknown): boolean;
  /** Whether an element is in a document, for an ink presentation area. */
  connected(element: unknown): boolean;
  isTrustedPointerEvent(value: unknown): boolean;
  /** A CSS colour's straight RGBA bytes, or '' where it is none. */
  color(text: string): string;
}

/** What `installDom` has of this. */
export interface PeripheralApiInternals {
  /** Put the navigator's attributes on its prototype. */
  place(
    proto: object,
    worker: boolean,
    secure: boolean,
    service?: boolean,
  ): void;
  /** The interfaces this global has, by name. */
  interfaces(
    worker: boolean,
    secure: boolean,
    service: boolean,
  ): Record<string, unknown>;
  /** The names of those made only as a page touches one, those of them this
   *  global has, and all of them, made. */
  lateNames: readonly string[];
  late(worker: boolean, secure: boolean, service: boolean): string[];
  lateClasses(): Record<string, unknown>;
  /** Every interface name this may define. */
  names: readonly string[];
  /** `setCaptureHandleConfig()`, put on `MediaDevices.prototype`. */
  setCaptureHandleConfig: unknown;
}

export function installPeripheralApis(
  deps: PeripheralApiDeps,
): PeripheralApiInternals {
  'use strict';
  type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const D: Any = deps;
  const call: Any = D.call;
  const EventTarget: Any = D.EventTarget;
  const Event: Any = D.Event;
  const DOMException: Any = D.DOMException;
  const idlAttributes: Any = D.idlAttributes;
  const handlerProperty: Any = D.handlerProperty;
  const task: Any = D.task;
  const docOf: Any = D.docOf;
  const active: Any = D.active;
  const allowed: Any = D.allowed;
  const resolve: Any = D.resolve;
  const P: Any = Promise;
  const freeze: Any = Object.freeze;

  let making = false;
  const make = (Kind: Any, ...args: Any[]): Any => {
    making = true;
    try {
      return new Kind(...args);
    } finally {
      making = false;
    }
  };
  const illegal = (): void => {
    if (!making) throw new TypeError('Illegal constructor');
  };
  const slots = new WeakMap<object, Any>();
  const slot = (self: Any, kind: string): Any => {
    const s = slots.get(self);
    if (!s || s.kind !== kind) throw new TypeError('Illegal invocation');
    return s;
  };
  const rejecting = (fn: () => Any): Any => {
    try {
      return fn();
    } catch (error) {
      return P.reject(error);
    }
  };
  const docId = (doc: Any): Any =>
    doc && doc._id !== undefined ? doc._id : null;
  /** A dictionary argument: undefined and null are an empty one, and what
   *  is no object a `TypeError` (Web IDL 3.2.18). */
  const dictionary = (value: Any, type: string): Any => {
    if (value === undefined || value === null) return {};
    if (typeof value !== 'object' && typeof value !== 'function') {
      throw new TypeError(`The provided value is not of type '${type}'.`);
    }
    return value;
  };
  const sequenceOf = (value: Any, each: (v: Any) => Any): Any[] => {
    if (
      value === null ||
      typeof value !== 'object' ||
      typeof value[Symbol.iterator] !== 'function'
    ) {
      throw new TypeError(
        'The provided value cannot be converted to a sequence.',
      );
    }
    return Array.from(value as Iterable<Any>, each);
  };

  type Exposure = {
    window: boolean;
    worker: boolean;
    service?: boolean;
    secure: boolean;
  };
  const exposed = new Map<string, [Any, Exposure]>();
  const expose = (Kind: Any, e: Exposure): void => {
    idlShape(Kind);
    exposed.set(Kind.name, [Kind, e]);
  };
  /** An interface's class string, and its operations enumerable. */
  const idlShape = (Kind: Any): void => {
    Object.defineProperty(Kind.prototype, Symbol.toStringTag, {
      value: Kind.name,
      configurable: true,
    });
    for (const key of Object.getOwnPropertyNames(Kind.prototype)) {
      if (key === 'constructor' || key.startsWith('_')) continue;
      const d = Object.getOwnPropertyDescriptor(Kind.prototype, key)!;
      if ('value' in d && typeof d.value === 'function') {
        Object.defineProperty(Kind.prototype, key, { ...d, enumerable: true });
      }
    }
  };
  const WINDOW_SECURE = { window: true, worker: false, secure: true };
  const ANY_SECURE = { window: true, worker: true, secure: true };
  const WINDOW = { window: true, worker: false, secure: false };

  /** One object a navigator and document, for `[SameObject]`. */
  const madeFor = new WeakMap<object, Map<Any, Map<string, Any>>>();
  const once = (nav: Any, name: string, makeOne: (doc: Any) => Any): Any => {
    const doc = docOf(nav);
    let byDoc = madeFor.get(nav);
    if (!byDoc) {
      byDoc = new Map();
      madeFor.set(nav, byDoc);
    }
    let made = byDoc.get(doc);
    if (!made) {
      made = new Map();
      byDoc.set(doc, made);
    }
    if (!made.has(name)) made.set(name, makeOne(doc));
    return made.get(name);
  };

  // --- Presentation API ------------------------------------------------------

  /** The document a page's script runs in: what a request is made in. */
  const currentDoc = (): Any => docOf(D.navigator());
  const presentationSandboxed = (doc: Any): boolean =>
    call('navigatorApi', 'presentationSandboxed', docId(doc)) === true;
  /** Whether a URL's scheme is one a presentation display could show:
   *  HTTP's, as a second screen loads a page (Presentation API 6.4.1). */
  const supported = (url: string): boolean => /^https?:/i.test(url);

  class Presentation {
    constructor() {
      illegal();
      slots.set(this, { kind: 'presentation', defaultRequest: null });
    }
    get defaultRequest(): Any {
      return slot(this, 'presentation').defaultRequest;
    }
    set defaultRequest(value: Any) {
      const s = slot(this, 'presentation');
      if (value !== null && !slots.has(value)) {
        throw new TypeError(
          "Failed to set the 'defaultRequest' property on 'Presentation': The provided value is not of type 'PresentationRequest'.",
        );
      }
      if (value !== null) slot(value, 'request');
      s.defaultRequest = value;
    }
    /** A controlling user agent has no receiving side. */
    get receiver(): Any {
      slot(this, 'presentation');
      return null;
    }
  }
  idlAttributes(Presentation);
  expose(Presentation, WINDOW_SECURE);

  class PresentationAvailability extends EventTarget {
    constructor() {
      super();
      illegal();
      slots.set(this, { kind: 'availability' });
    }
    /** No presentation display is there, or ever will be. */
    get value(): boolean {
      slot(this, 'availability');
      return false;
    }
  }
  handlerProperty(PresentationAvailability.prototype, 'change');
  idlAttributes(PresentationAvailability);
  expose(PresentationAvailability, WINDOW_SECURE);

  class PresentationRequest extends EventTarget {
    constructor(urls: Any) {
      super();
      if (arguments.length === 0) {
        throw new TypeError(
          "Failed to construct 'PresentationRequest': 1 argument required, but only 0 present.",
        );
      }
      // `(USVString or sequence<USVString>)`: an object that can be
      // iterated is a sequence (Web IDL 3.2.24)
      const given =
        urls !== null &&
        typeof urls === 'object' &&
        typeof urls[Symbol.iterator] === 'function'
          ? Array.from(urls as Iterable<Any>, (u) => `${u}`)
          : [`${urls}`];
      if (!given.length) {
        throw new DOMException(
          "Failed to construct 'PresentationRequest': An empty sequence of URLs is not supported.",
          'NotSupportedError',
        );
      }
      const doc = currentDoc();
      // a document whose sandbox has no `allow-presentation` makes none
      // (Presentation API 6.3.1, step 1)
      if (doc && presentationSandboxed(doc)) {
        throw new DOMException(
          "Failed to construct 'PresentationRequest': The document is sandboxed and lacks the 'allow-presentation' flag.",
          'SecurityError',
        );
      }
      const parsed: string[] = [];
      for (const url of given) {
        const at = resolve(url, doc);
        if (at === null) {
          throw new DOMException(
            `Failed to construct 'PresentationRequest': '${url}' can't be resolved to a valid URL.`,
            'SyntaxError',
          );
        }
        parsed.push(at);
      }
      // a secure context presents nothing over a connection that is not
      // (Mixed Content, "a priori unauthenticated")
      if (
        call('secureContext') === true &&
        parsed.some((u) => /^http:/i.test(u))
      ) {
        throw new DOMException(
          "Failed to construct 'PresentationRequest': Presentation of an insecure document is prohibited from a secure context.",
          'SecurityError',
        );
      }
      const urlsKept = parsed.filter(supported);
      if (!urlsKept.length) {
        throw new DOMException(
          "Failed to construct 'PresentationRequest': An unsupported presentation URL was given.",
          'NotSupportedError',
        );
      }
      slots.set(this, {
        kind: 'request',
        urls: freeze(urlsKept),
        doc,
        availability: null,
      });
    }
    start(): Any {
      return rejecting(() => {
        const s = slot(this, 'request');
        return new P((_ok: Any, fail: Any) => {
          if (s.doc && presentationSandboxed(s.doc)) {
            throw new DOMException(
              "Failed to execute 'start' on 'PresentationRequest': The document is sandboxed and lacks the 'allow-presentation' flag.",
              'SecurityError',
            );
          }
          if (!s.doc || !active(s.doc)) {
            throw new DOMException(
              "Failed to execute 'start' on 'PresentationRequest': The document is not fully active.",
              'InvalidStateError',
            );
          }
          if (!D.hasTransientActivation()) {
            throw new DOMException(
              "Failed to execute 'start' on 'PresentationRequest': PresentationRequest::start() requires user gesture.",
              'InvalidAccessError',
            );
          }
          D.consumeActivation();
          // there is no presentation display to choose (6.3.2, step 7)
          task(() =>
            fail(
              new DOMException(
                "Failed to execute 'start' on 'PresentationRequest': No screens found.",
                'NotFoundError',
              ),
            ),
          );
        });
      });
    }
    reconnect(presentationId: Any): Any {
      return rejecting(() => {
        const s = slot(this, 'request');
        if (arguments.length === 0) {
          throw new TypeError(
            "Failed to execute 'reconnect' on 'PresentationRequest': 1 argument required, but only 0 present.",
          );
        }
        `${presentationId}`;
        return new P((_ok: Any, fail: Any) => {
          if (s.doc && presentationSandboxed(s.doc)) {
            throw new DOMException(
              "Failed to execute 'reconnect' on 'PresentationRequest': The document is sandboxed and lacks the 'allow-presentation' flag.",
              'SecurityError',
            );
          }
          if (!s.doc || !active(s.doc)) {
            throw new DOMException(
              "Failed to execute 'reconnect' on 'PresentationRequest': The document is not fully active.",
              'InvalidStateError',
            );
          }
          // no presentation was ever started here to rejoin
          task(() =>
            fail(
              new DOMException(
                "Failed to execute 'reconnect' on 'PresentationRequest': Unknown presentation ID.",
                'NotFoundError',
              ),
            ),
          );
        });
      });
    }
    /** A new promise each call, resolved with one availability a request
     *  (6.4.2). */
    getAvailability(): Any {
      return rejecting(() => {
        const s = slot(this, 'request');
        return new P((ok: Any) => {
          if (s.doc && presentationSandboxed(s.doc)) {
            throw new DOMException(
              "Failed to execute 'getAvailability' on 'PresentationRequest': The document is sandboxed and lacks the 'allow-presentation' flag.",
              'SecurityError',
            );
          }
          if (!s.availability) s.availability = make(PresentationAvailability);
          const made = s.availability;
          task(() => ok(made));
        });
      });
    }
  }
  handlerProperty(PresentationRequest.prototype, 'connectionavailable');
  expose(PresentationRequest, WINDOW_SECURE);

  const CONNECTION_STATES = ['connecting', 'connected', 'closed', 'terminated'];
  void CONNECTION_STATES;
  /** A connection to a presentation, which none here ever is. */
  class PresentationConnection extends EventTarget {
    constructor() {
      super();
      illegal();
      slots.set(this, { kind: 'connection', binaryType: 'arraybuffer' });
    }
    get id(): string {
      slot(this, 'connection');
      return '';
    }
    get url(): string {
      slot(this, 'connection');
      return '';
    }
    get state(): string {
      slot(this, 'connection');
      return 'closed';
    }
    get binaryType(): string {
      return slot(this, 'connection').binaryType;
    }
    set binaryType(value: Any) {
      const t = `${value}`;
      if (t === 'blob' || t === 'arraybuffer') {
        slot(this, 'connection').binaryType = t;
      }
    }
    close(): void {
      slot(this, 'connection');
    }
    terminate(): void {
      slot(this, 'connection');
    }
    send(data: Any): void {
      slot(this, 'connection');
      void data;
      throw new DOMException(
        "Failed to execute 'send' on 'PresentationConnection': Presentation connection is disconnected.",
        'InvalidStateError',
      );
    }
  }
  for (const type of ['connect', 'close', 'terminate', 'message']) {
    handlerProperty(PresentationConnection.prototype, type);
  }
  idlAttributes(PresentationConnection);
  expose(PresentationConnection, WINDOW_SECURE);

  class PresentationConnectionAvailableEvent extends Event {
    constructor(type: Any, init: Any) {
      if (arguments.length < 2) {
        throw new TypeError(
          `Failed to construct 'PresentationConnectionAvailableEvent': 2 arguments required, but only ${arguments.length} present.`,
        );
      }
      const dict = dictionary(init, 'PresentationConnectionAvailableEventInit');
      const connection = dict.connection;
      if (connection === undefined) {
        throw new TypeError(
          "Failed to construct 'PresentationConnectionAvailableEvent': Failed to read the 'connection' property from 'PresentationConnectionAvailableEventInit': Required member is undefined.",
        );
      }
      if (slots.get(connection)?.kind !== 'connection') {
        throw new TypeError(
          "Failed to construct 'PresentationConnectionAvailableEvent': Failed to read the 'connection' property from 'PresentationConnectionAvailableEventInit': Failed to convert value to 'PresentationConnection'.",
        );
      }
      super(type, dict);
      slots.set(this, { kind: 'connectionEvent', connection });
    }
    get connection(): Any {
      return slot(this, 'connectionEvent').connection;
    }
  }
  idlAttributes(PresentationConnectionAvailableEvent);
  expose(PresentationConnectionAvailableEvent, WINDOW_SECURE);

  const CLOSE_REASONS = ['error', 'closed', 'wentaway'];
  class PresentationConnectionCloseEvent extends Event {
    constructor(type: Any, init: Any) {
      if (arguments.length < 2) {
        throw new TypeError(
          `Failed to construct 'PresentationConnectionCloseEvent': 2 arguments required, but only ${arguments.length} present.`,
        );
      }
      const dict = dictionary(init, 'PresentationConnectionCloseEventInit');
      const message = dict.message === undefined ? '' : `${dict.message}`;
      if (dict.reason === undefined) {
        throw new TypeError(
          "Failed to construct 'PresentationConnectionCloseEvent': Failed to read the 'reason' property from 'PresentationConnectionCloseEventInit': Required member is undefined.",
        );
      }
      const reason = `${dict.reason}`;
      if (!CLOSE_REASONS.includes(reason)) {
        throw new TypeError(
          `Failed to construct 'PresentationConnectionCloseEvent': The provided value '${reason}' is not a valid enum value of type PresentationConnectionCloseReason.`,
        );
      }
      super(type, dict);
      slots.set(this, { kind: 'closeEvent', reason, message });
    }
    get reason(): string {
      return slot(this, 'closeEvent').reason;
    }
    get message(): string {
      return slot(this, 'closeEvent').message;
    }
  }
  idlAttributes(PresentationConnectionCloseEvent);
  expose(PresentationConnectionCloseEvent, WINDOW_SECURE);

  // --- Web MIDI ----------------------------------------------------------------

  /** A read-only maplike of no ports (Web MIDI 4.2, 4.3). */
  const portMap = (name: string): Any => {
    const Kind = {
      [name]: class {
        constructor() {
          illegal();
          slots.set(this, { kind: name, map: new Map() });
        }
        get size(): number {
          return slot(this, name).map.size;
        }
        get(key: Any): Any {
          return slot(this, name).map.get(`${key}`);
        }
        has(key: Any): boolean {
          return slot(this, name).map.has(`${key}`);
        }
        entries(): Any {
          return slot(this, name).map.entries();
        }
        keys(): Any {
          return slot(this, name).map.keys();
        }
        values(): Any {
          return slot(this, name).map.values();
        }
        forEach(callback: Any, thisArg: Any = undefined): void {
          const map = slot(this, name).map;
          if (typeof callback !== 'function') {
            throw new TypeError(
              `Failed to execute 'forEach' on '${name}': The callback provided as parameter 1 is not a function.`,
            );
          }
          for (const [k, v] of map)
            Reflect.apply(callback, thisArg, [v, k, this]);
        }
      },
    }[name];
    Object.defineProperty(Kind.prototype, Symbol.iterator, {
      value: Kind.prototype.entries,
      writable: true,
      configurable: true,
    });
    idlAttributes(Kind);
    expose(Kind, ANY_SECURE);
    return Kind;
  };
  const MIDIInputMap = portMap('MIDIInputMap');
  const MIDIOutputMap = portMap('MIDIOutputMap');

  class MIDIAccess extends EventTarget {
    constructor() {
      super();
      illegal();
      slots.set(this, {
        kind: 'midi',
        inputs: make(MIDIInputMap),
        outputs: make(MIDIOutputMap),
        sysex: false,
      });
    }
    get inputs(): Any {
      return slot(this, 'midi').inputs;
    }
    get outputs(): Any {
      return slot(this, 'midi').outputs;
    }
    get sysexEnabled(): boolean {
      return slot(this, 'midi').sysex;
    }
  }
  handlerProperty(MIDIAccess.prototype, 'statechange');
  idlAttributes(MIDIAccess);
  expose(MIDIAccess, ANY_SECURE);

  /** A port, which no device here ever makes. */
  class MIDIPort extends EventTarget {
    constructor() {
      super();
      illegal();
    }
    get id(): string {
      return slot(this, 'port').id;
    }
    get manufacturer(): Any {
      return slot(this, 'port').manufacturer;
    }
    get name(): Any {
      return slot(this, 'port').name;
    }
    get type(): string {
      return slot(this, 'port').type;
    }
    get version(): Any {
      return slot(this, 'port').version;
    }
    get state(): string {
      return slot(this, 'port').state;
    }
    get connection(): string {
      return slot(this, 'port').connection;
    }
    open(): Any {
      return rejecting(() => P.resolve(slot(this, 'port') && this));
    }
    close(): Any {
      return rejecting(() => P.resolve(slot(this, 'port') && this));
    }
  }
  handlerProperty(MIDIPort.prototype, 'statechange');
  idlAttributes(MIDIPort);
  expose(MIDIPort, ANY_SECURE);
  class MIDIInput extends MIDIPort {}
  handlerProperty(MIDIInput.prototype, 'midimessage');
  expose(MIDIInput, ANY_SECURE);
  class MIDIOutput extends MIDIPort {
    send(data: Any, timestamp: Any = 0): void {
      slot(this, 'port');
      sequenceOf(data, (v) => Number(v) & 0xff);
      void timestamp;
    }
    clear(): void {
      slot(this, 'port');
    }
  }
  expose(MIDIOutput, ANY_SECURE);

  class MIDIMessageEvent extends Event {
    constructor(type: Any, init: Any = undefined) {
      if (arguments.length === 0) {
        throw new TypeError(
          "Failed to construct 'MIDIMessageEvent': 1 argument required, but only 0 present.",
        );
      }
      const dict = dictionary(init, 'MIDIMessageEventInit');
      const data = dict.data;
      if (data !== undefined && !(data instanceof Uint8Array)) {
        throw new TypeError(
          "Failed to construct 'MIDIMessageEvent': Failed to read the 'data' property from 'MIDIMessageEventInit': The provided value is not of type 'Uint8Array'.",
        );
      }
      super(type, dict);
      slots.set(this, { kind: 'midiMessage', data: data ?? null });
    }
    get data(): Any {
      return slot(this, 'midiMessage').data;
    }
  }
  idlAttributes(MIDIMessageEvent);
  expose(MIDIMessageEvent, ANY_SECURE);

  class MIDIConnectionEvent extends Event {
    constructor(type: Any, init: Any = undefined) {
      if (arguments.length === 0) {
        throw new TypeError(
          "Failed to construct 'MIDIConnectionEvent': 1 argument required, but only 0 present.",
        );
      }
      const dict = dictionary(init, 'MIDIConnectionEventInit');
      const port = dict.port;
      if (port !== undefined && slots.get(port)?.kind !== 'port') {
        throw new TypeError(
          "Failed to construct 'MIDIConnectionEvent': Failed to read the 'port' property from 'MIDIConnectionEventInit': Failed to convert value to 'MIDIPort'.",
        );
      }
      super(type, dict);
      slots.set(this, { kind: 'midiConnection', port: port ?? null });
    }
    get port(): Any {
      return slot(this, 'midiConnection').port;
    }
  }
  idlAttributes(MIDIConnectionEvent);
  expose(MIDIConnectionEvent, ANY_SECURE);

  /** `navigator.requestMIDIAccess()` (Web MIDI 4.1): the `midi` feature and
   *  permission, then access to the ports there are, which are none. */
  function requestMIDIAccess(this: Any, options: Any = undefined): Any {
    return rejecting(() => {
      const doc = docOf(this);
      if (doc === undefined) {
        throw new TypeError(
          "Failed to execute 'requestMIDIAccess' on 'Navigator': Illegal invocation",
        );
      }
      const o = dictionary(options, 'MIDIOptions');
      const sysex = !!o.sysex;
      void o.software;
      return new P((ok: Any, fail: Any) => {
        if (!doc || !active(doc)) {
          throw new DOMException(
            "Failed to execute 'requestMIDIAccess' on 'Navigator': The document is not fully active.",
            'InvalidStateError',
          );
        }
        const refused = (): Any =>
          new DOMException(
            "Failed to execute 'requestMIDIAccess' on 'Navigator': Permission denied.",
            'SecurityError',
          );
        if (!allowed('midi', doc)) throw refused();
        const decided = (state: string): void => {
          if (state !== 'granted') {
            fail(refused());
            return;
          }
          task(() => {
            const access = make(MIDIAccess);
            slot(access, 'midi').sysex = sysex;
            ok(access);
          });
        };
        const state = D.permission('midi');
        if (state === 'prompt') D.askPermission('midi', decided);
        else decided(state);
      });
    });
  }

  // --- Ink API ---------------------------------------------------------------

  class DelegatedInkTrailPresenter {
    constructor() {
      illegal();
    }
    get presentationArea(): Any {
      return slot(this, 'presenter').area;
    }
    /** Checks what it is handed (Ink API, 2.1) and draws no trail: that is
     *  the compositor's, ahead of the pointer, and this engine has none. */
    updateInkTrailStartPoint(event: Any, style: Any): void {
      slot(this, 'presenter');
      if (arguments.length < 2) {
        throw new TypeError(
          `Failed to execute 'updateInkTrailStartPoint' on 'DelegatedInkTrailPresenter': 2 arguments required, but only ${arguments.length} present.`,
        );
      }
      if (!D.isPointerEvent(event)) {
        throw new TypeError(
          "Failed to execute 'updateInkTrailStartPoint' on 'DelegatedInkTrailPresenter': parameter 1 is not of type 'PointerEvent'.",
        );
      }
      const s = dictionary(style, 'InkTrailStyle');
      if (s.color === undefined || s.diameter === undefined) {
        throw new TypeError(
          "Failed to execute 'updateInkTrailStartPoint' on 'DelegatedInkTrailPresenter': Required member is undefined.",
        );
      }
      const color = `${s.color}`;
      const diameter = Number(s.diameter);
      if (!D.isTrustedPointerEvent(event)) {
        throw new DOMException(
          "Failed to execute 'updateInkTrailStartPoint' on 'DelegatedInkTrailPresenter': Only trusted pointerevents are accepted.",
          'NotAllowedError',
        );
      }
      if (!D.color(color)) {
        throw new TypeError(
          "Failed to execute 'updateInkTrailStartPoint' on 'DelegatedInkTrailPresenter': Unknown color.",
        );
      }
      if (!(diameter > 0)) {
        throw new DOMException(
          "Failed to execute 'updateInkTrailStartPoint' on 'DelegatedInkTrailPresenter': Delegated ink trail diameter must be greater than zero.",
          'NotSupportedError',
        );
      }
    }
  }
  idlAttributes(DelegatedInkTrailPresenter);
  expose(DelegatedInkTrailPresenter, WINDOW);

  class Ink {
    constructor() {
      illegal();
      slots.set(this, { kind: 'ink' });
    }
    requestPresenter(param: Any = undefined): Any {
      return rejecting(() => {
        slot(this, 'ink');
        const p = dictionary(param, 'InkPresenterParam');
        const area = p.presentationArea ?? null;
        if (area !== null && !D.isElement(area)) {
          throw new TypeError(
            "Failed to execute 'requestPresenter' on 'Ink': Failed to read the 'presentationArea' property from 'InkPresenterParam': Failed to convert value to 'Element'.",
          );
        }
        return new P((ok: Any) => {
          if (area !== null && !D.connected(area)) {
            throw new DOMException(
              "Failed to execute 'requestPresenter' on 'Ink': Presentation area is not in the document.",
              'NotAllowedError',
            );
          }
          const presenter = make(DelegatedInkTrailPresenter);
          slots.set(presenter, { kind: 'presenter', area });
          task(() => ok(presenter));
        });
      });
    }
  }
  expose(Ink, WINDOW);

  // --- Region Capture --------------------------------------------------------

  class CropTarget {
    constructor() {
      illegal();
    }
    /** A token for the element (Region Capture, 3.1): distinct for each
     *  element, and what only a captured tab's track would crop to. */
    static fromElement(element: Any): Any {
      return rejecting(() => {
        if (arguments.length === 0 || !D.isElement(element)) {
          throw new TypeError(
            "Failed to execute 'fromElement' on 'CropTarget': parameter 1 is not of type 'Element'.",
          );
        }
        let made = cropTargets.get(element);
        if (!made) {
          made = make(CropTarget);
          slots.set(made, { kind: 'cropTarget' });
          cropTargets.set(element, made);
        }
        const target = made;
        return new P((ok: Any) => task(() => ok(target)));
      });
    }
  }
  const cropTargets = new WeakMap<object, Any>();
  Object.defineProperty(CropTarget, 'fromElement', { enumerable: true });
  expose(CropTarget, ANY_SECURE);

  // --- Capture Handle --------------------------------------------------------

  const captureConfigs = new WeakMap<object, Any>();
  /** `setCaptureHandleConfig()` (Capture Handle, 4.1): a top-level
   *  document's configuration, checked and kept for a capturer. */
  function setCaptureHandleConfig(this: Any, config: Any = undefined): void {
    const c = dictionary(config, 'CaptureHandleConfig');
    const exposeOrigin = !!c.exposeOrigin;
    const handle = c.handle === undefined ? '' : `${c.handle}`;
    const permitted =
      c.permittedOrigins === undefined
        ? []
        : sequenceOf(c.permittedOrigins, (v) => `${v}`);
    if (handle.length > 1024) {
      throw new TypeError(
        "Failed to execute 'setCaptureHandleConfig' on 'MediaDevices': Handle length exceeds 1024 16-bit characters.",
      );
    }
    const invalid = (): Any =>
      new DOMException(
        "Failed to execute 'setCaptureHandleConfig' on 'MediaDevices': Invalid permittedOrigins.",
        'NotSupportedError',
      );
    if (permitted.includes('*') && permitted.length > 1) throw invalid();
    const origins: string[] = [];
    for (const origin of permitted) {
      if (origin === '*') continue;
      let o: string;
      try {
        o = new URL(origin).origin;
      } catch {
        throw invalid();
      }
      if (o === 'null') throw invalid();
      origins.push(o);
    }
    if (call('navigatorApi', 'topLevel') !== true) {
      throw new DOMException(
        "Failed to execute 'setCaptureHandleConfig' on 'MediaDevices': Can only be called from the top-level document.",
        'InvalidStateError',
      );
    }
    captureConfigs.set(this, {
      exposeOrigin,
      handle,
      permittedOrigins: permitted.includes('*') ? ['*'] : origins,
    });
  }
  Object.defineProperty(setCaptureHandleConfig, 'length', { value: 0 });

  // --- Web Serial -----------------------------------------------------------

  /** `navigator.serial` (Web Serial, 3): no port is ever found. */
  class Serial extends EventTarget {
    constructor() {
      illegal();
      super();
      slots.set(this, { kind: 'serial', nav: serialNav });
    }
    /** `getPorts()` (3.2): none, where the policy lets the document ask. */
    getPorts(): Any {
      return rejecting(() => {
        const s = slot(this, 'serial');
        const doc = docOf(s.nav);
        if (!allowed('serial', doc)) {
          throw new DOMException(
            "Failed to execute 'getPorts' on 'Serial': Access to the feature \"serial\" is disallowed by permissions policy.",
            'SecurityError',
          );
        }
        if (doc && !active(doc)) {
          throw new DOMException(
            "Failed to execute 'getPorts' on 'Serial': The document is not fully active.",
            'InvalidStateError',
          );
        }
        return P.resolve([]);
      });
    }
    /** `requestPort()` (3.1): its filters checked, then the policy and the
     *  user's activation, then a chooser with nothing in it. */
    requestPort(): Any {
      const options = arguments[0];
      return rejecting(() => {
        const s = slot(this, 'serial');
        const doc = docOf(s.nav);
        const where = "Failed to execute 'requestPort' on 'Serial': ";
        const o = dictionary(options, 'SerialPortRequestOptions');
        const filters =
          o.filters === undefined
            ? []
            : sequenceOf(o.filters, (f) => dictionary(f, 'SerialPortFilter'));
        for (const f of filters) {
          const vendor = f.usbVendorId !== undefined;
          const product = f.usbProductId !== undefined;
          const service = f.bluetoothServiceClassId !== undefined;
          if (!vendor && !service) {
            throw new TypeError(
              `${where}A filter must provide a property to filter by.`,
            );
          }
          if (product && !vendor) {
            throw new TypeError(
              `${where}A filter containing a usbProductId must also contain a usbVendorId.`,
            );
          }
        }
        if (!allowed('serial', doc)) {
          throw new DOMException(
            `${where}Access to the feature "serial" is disallowed by permissions policy.`,
            'SecurityError',
          );
        }
        if (doc && !active(doc)) {
          throw new DOMException(
            `${where}The document is not fully active.`,
            'InvalidStateError',
          );
        }
        if (!D.hasTransientActivation()) {
          throw new DOMException(
            `${where}Must be handling a user gesture to show a permission request.`,
            'SecurityError',
          );
        }
        D.consumeActivation();
        return P.reject(
          new DOMException(
            `${where}No port selected by the user.`,
            'NotFoundError',
          ),
        );
      });
    }
  }
  let serialNav: Any = null;
  handlerProperty(Serial.prototype, 'connect');
  handlerProperty(Serial.prototype, 'disconnect');
  expose(Serial, ANY_SECURE);
  /** A port, of which none is ever made here (Web Serial, 4). */
  class SerialPort extends EventTarget {
    constructor() {
      illegal();
      super();
    }
    get connected(): boolean {
      slot(this, 'port');
      return false;
    }
    get readable(): null {
      slot(this, 'port');
      return null;
    }
    get writable(): null {
      slot(this, 'port');
      return null;
    }
    getInfo(): Any {
      slot(this, 'port');
      return {};
    }
    open(options: Any): Any {
      void options;
      return gonePort(this);
    }
    setSignals(): Any {
      return gonePort(this);
    }
    getSignals(): Any {
      return gonePort(this);
    }
    close(): Any {
      return gonePort(this);
    }
    forget(): Any {
      return rejecting(() => {
        slot(this, 'port');
        return P.resolve(undefined);
      });
    }
  }
  /** What every port method comes to: there is no port. */
  const gonePort = (self: Any): Any =>
    rejecting(() => {
      slot(self, 'port');
      throw new DOMException('The port is gone.', 'NetworkError');
    });
  handlerProperty(SerialPort.prototype, 'connect');
  handlerProperty(SerialPort.prototype, 'disconnect');
  idlAttributes(SerialPort);
  expose(SerialPort, ANY_SECURE);

  // --- WebHID and WebUSB ------------------------------------------------------

  const HID_SECURE = {
    window: true,
    worker: true,
    service: true,
    secure: true,
  };
  /** WebUSB's, which a service worker has none of. */
  const USB_SECURE = { ...ANY_SECURE, service: false };
  /** The interfaces of both, which are made the first time a page touches one
   *  (`lateInterfaces` in `dom.ts`): some ten a realm would pay for. */
  const LATE: Record<string, Exposure> = {
    HID: HID_SECURE,
    HIDDevice: HID_SECURE,
    HIDConnectionEvent: HID_SECURE,
    HIDInputReportEvent: HID_SECURE,
    USB: USB_SECURE,
    USBInTransferResult: USB_SECURE,
    USBOutTransferResult: USB_SECURE,
    USBIsochronousInTransferPacket: USB_SECURE,
    USBIsochronousOutTransferPacket: USB_SECURE,
    USBIsochronousInTransferResult: USB_SECURE,
    USBIsochronousOutTransferResult: USB_SECURE,
  };
  let inWorker = false;
  let wired: Any = null;
  const wiredApis = (): Any => (wired ??= makeWired());
  function makeWired(): Any {
    const classes: Record<string, Any> = {};
    const late = (Kind: Any): void => {
      idlShape(Kind);
      classes[Kind.name] = Kind;
    };

    // --- WebHID ---------------------------------------------------------------

    let hidNav: Any = null;
    /** `navigator.hid` (WebHID, 4): no device is ever found. */
    class HID extends EventTarget {
      constructor() {
        illegal();
        super();
        slots.set(this, { kind: 'hid', nav: hidNav });
      }
      getDevices(): Any {
        return rejecting(() => {
          hidAllowed(slot(this, 'hid').nav);
          return P.resolve([]);
        });
      }
      requestDevice(options: Any): Any {
        const count = arguments.length;
        return rejecting(() => {
          const s = slot(this, 'hid');
          const o = dictionary(options, 'HIDDeviceRequestOptions');
          if (!count || o.filters === undefined) {
            throw new TypeError(
              "Failed to execute 'requestDevice' on 'HID': required member filters is undefined.",
            );
          }
          const read = (list: Any): Any[] =>
            sequenceOf(list, (f) => dictionary(f, 'HIDDeviceFilter'));
          const filters = read(o.filters);
          const out = o.exclusionFilters;
          const excluded = out === undefined ? [] : read(out);
          hidAllowed(s.nav);
          if (!D.hasTransientActivation()) {
            throw new DOMException(
              "Failed to execute 'requestDevice' on 'HID': Must be handling a user gesture to show a permission request.",
              'SecurityError',
            );
          }
          if (out !== undefined && !excluded.length) {
            throw new TypeError(
              "'exclusionFilters', if present, must contain at least one filter.",
            );
          }
          for (const f of [...filters, ...excluded]) {
            const has = (name: string): boolean => f[name] !== undefined;
            if (!has('vendorId') && !has('usagePage')) {
              throw new TypeError(
                has('productId')
                  ? 'A filter containing a productId must also contain a vendorId.'
                  : has('usage')
                    ? 'A filter containing a usage must also contain a usagePage.'
                    : 'A filter must provide a property to filter by.',
              );
            }
            if (has('productId') && !has('vendorId')) {
              throw new TypeError(
                'A filter containing a productId must also contain a vendorId.',
              );
            }
            if (has('usage') && !has('usagePage')) {
              throw new TypeError(
                'A filter containing a usage must also contain a usagePage.',
              );
            }
          }
          D.consumeActivation();
          return P.resolve([]);
        });
      }
    }
    const hidAllowed = (nav: Any): void => {
      const doc = docOf(nav);
      if (doc && !active(doc)) {
        throw new DOMException(
          'The document is not fully active.',
          'InvalidStateError',
        );
      }
      if (!allowed('hid', doc)) {
        throw new DOMException(
          'Access to the feature "hid" is disallowed by permissions policy.',
          'SecurityError',
        );
      }
    };
    handlerProperty(HID.prototype, 'connect');
    handlerProperty(HID.prototype, 'disconnect');
    late(HID);
    /** A device, of which none is ever made here (WebHID, 5): each member
     *  finds that it is called on none. */
    class HIDDevice extends EventTarget {
      constructor() {
        illegal();
        super();
      }
      get opened(): boolean {
        return slot(this, 'hid device').opened;
      }
      get vendorId(): number {
        return slot(this, 'hid device').vendorId;
      }
      get productId(): number {
        return slot(this, 'hid device').productId;
      }
      get productName(): string {
        return slot(this, 'hid device').productName;
      }
      get collections(): Any {
        return slot(this, 'hid device').collections;
      }
      open(): Any {
        return noHidDevice(this);
      }
      close(): Any {
        return noHidDevice(this);
      }
      forget(): Any {
        return noHidDevice(this);
      }
      sendReport(reportId: Any, data: Any): Any {
        return noHidDevice(this, reportId, data);
      }
      sendFeatureReport(reportId: Any, data: Any): Any {
        return noHidDevice(this, reportId, data);
      }
      receiveFeatureReport(reportId: Any): Any {
        return noHidDevice(this, reportId);
      }
    }
    const noHidDevice = (self: Any, ..._given: Any[]): Any =>
      rejecting(() => slot(self, 'hid device'));
    handlerProperty(HIDDevice.prototype, 'inputreport');
    idlAttributes(HIDDevice);
    late(HIDDevice);
    /** The two events' dictionary, whose device is required and is none. */
    const hidEvent = (init: Any, name: string): Any => {
      const d = dictionary(init, `${name}Init`);
      if (!(d.device instanceof HIDDevice)) {
        throw new TypeError(
          `Failed to construct '${name}': Failed to read the 'device' property from '${name}Init': Required member is undefined.`,
        );
      }
      return d;
    };
    class HIDConnectionEvent extends Event {
      constructor(type: Any, init: Any) {
        const d = hidEvent(init, 'HIDConnectionEvent');
        super(type, d);
        slots.set(this, { kind: 'hid connection', device: d.device });
      }
      get device(): Any {
        return slot(this, 'hid connection').device;
      }
    }
    idlAttributes(HIDConnectionEvent);
    late(HIDConnectionEvent);
    class HIDInputReportEvent extends Event {
      constructor(type: Any, init: Any) {
        const d = hidEvent(init, 'HIDInputReportEvent');
        super(type, d);
        const { device, reportId, data } = d;
        slots.set(this, { kind: 'hid report', device, reportId, data });
      }
      get device(): Any {
        return slot(this, 'hid report').device;
      }
      get reportId(): number {
        return slot(this, 'hid report').reportId & 0xff;
      }
      get data(): Any {
        return slot(this, 'hid report').data;
      }
    }
    idlAttributes(HIDInputReportEvent);
    late(HIDInputReportEvent);

    // --- WebUSB ---------------------------------------------------------------

    let usbNav: Any = null;
    const usbAllowed = (nav: Any): void => {
      const doc = docOf(nav);
      if (doc && !active(doc)) {
        throw new DOMException(
          'The document is not fully active.',
          'InvalidStateError',
        );
      }
      // a page that is itself of no origin has nobody's devices, where a
      // sandboxed frame has its page's to go by
      const opaque =
        doc &&
        call('navigatorApi', 'topLevel', docId(doc)) === true &&
        call('originOfDocument', docId(doc)) === 'null';
      if (opaque || !allowed('usb', doc)) {
        throw new DOMException(
          opaque
            ? 'Access to the WebUSB API is denied from contexts where the top-level document has an opaque origin.'
            : 'Access to the feature "usb" is disallowed by permissions policy.',
          'SecurityError',
        );
      }
    };
    /** `navigator.usb` (WebUSB, 4): no device is ever found. */
    class USB extends EventTarget {
      constructor() {
        illegal();
        super();
        slots.set(this, { kind: 'usb', nav: usbNav });
      }
      getDevices(): Any {
        return rejecting(() => {
          usbAllowed(slot(this, 'usb').nav);
          return P.resolve([]);
        });
      }
      requestDevice(options: Any): Any {
        return rejecting(() => {
          const s = slot(this, 'usb');
          const o = dictionary(options, 'USBDeviceRequestOptions');
          const read = (list: Any): Any[] =>
            sequenceOf(list, (f) => dictionary(f, 'USBDeviceFilter'));
          const excluded = read(o.exclusionFilters ?? []);
          if (o.filters === undefined) {
            throw new TypeError(
              "Failed to execute 'requestDevice' on 'USB': required member filters is undefined.",
            );
          }
          const filters = [...read(o.filters), ...excluded];
          usbAllowed(s.nav);
          if (!D.hasTransientActivation()) {
            throw new DOMException(
              "Failed to execute 'requestDevice' on 'USB': Must be handling a user gesture to show a permission request.",
              'SecurityError',
            );
          }
          for (const f of filters) {
            for (const [name, needs] of [
              ['productId', 'vendorId'],
              ['subclassCode', 'classCode'],
              ['protocolCode', 'subclassCode'],
            ]) {
              if (f[name] !== undefined && f[needs] === undefined) {
                throw new TypeError(
                  `A filter containing a ${name} must also contain a ${needs}.`,
                );
              }
            }
          }
          return P.reject(
            new DOMException(
              "Failed to execute 'requestDevice' on 'USB': No device selected.",
              'NotFoundError',
            ),
          );
        });
      }
    }
    handlerProperty(USB.prototype, 'connect');
    handlerProperty(USB.prototype, 'disconnect');
    late(USB);

    /** An interface whose attributes are its slot's, by the constructor `read`
     *  makes the slot with. */
    const valueInterface = (
      name: string,
      attributes: string[],
      required: number,
      read: (...args: Any[]) => Any,
    ): Any => {
      const Kind: Any = {
        [name]: class {
          constructor(...args: Any[]) {
            if (args.length < required) {
              throw new TypeError(
                `Failed to construct '${name}': ${required} argument${required > 1 ? 's' : ''} required, but only ${args.length} present.`,
              );
            }
            slots.set(this, { ...read(...args), kind: name });
          }
        },
      }[name];
      Object.defineProperty(Kind, 'length', { value: required });
      for (const key of attributes) {
        const own = {
          get [key](): Any {
            return slot(this, name)[key];
          },
        };
        Object.defineProperty(
          Kind.prototype,
          key,
          Object.getOwnPropertyDescriptor(own, key)!,
        );
      }
      idlAttributes(Kind);
      late(Kind);
      return Kind;
    };
    const usbStatus = (value: Any): string => {
      const status = `${value}`;
      if (!['ok', 'stall', 'babble'].includes(status)) {
        throw new TypeError(
          `The provided value '${status}' is not a valid enum value of type USBTransferStatus.`,
        );
      }
      return status;
    };
    const viewOrNull = (value: Any): Any => {
      if (value === undefined || value === null) return null;
      if (Object.prototype.toString.call(value) !== '[object DataView]') {
        throw new TypeError("The provided value is not of type 'DataView'.");
      }
      return value;
    };
    const received = (status: Any, data: Any): Any => ({
      status: usbStatus(status),
      data: viewOrNull(data),
    });
    const sent = (status: Any, bytes: Any): Any => ({
      status: usbStatus(status),
      bytesWritten: Number(bytes) >>> 0,
    });
    const packetsOf = (value: Any, Packet: Any): Any =>
      freeze(
        sequenceOf(value, (p) => {
          if (p instanceof Packet) return p;
          throw new TypeError(
            `The provided value is not of type '${Packet.name}'.`,
          );
        }),
      );
    valueInterface('USBInTransferResult', ['data', 'status'], 1, received);
    valueInterface('USBOutTransferResult', ['bytesWritten', 'status'], 1, sent);
    const InPacket = valueInterface(
      'USBIsochronousInTransferPacket',
      ['data', 'status'],
      1,
      received,
    );
    const OutPacket = valueInterface(
      'USBIsochronousOutTransferPacket',
      ['bytesWritten', 'status'],
      1,
      sent,
    );
    valueInterface(
      'USBIsochronousInTransferResult',
      ['data', 'packets'],
      1,
      (packets, data) => ({
        packets: packetsOf(packets, InPacket),
        data: viewOrNull(data),
      }),
    );
    valueInterface('USBIsochronousOutTransferResult', ['packets'], 1, (p) => ({
      packets: packetsOf(p, OutPacket),
    }));

    // `[Exposed=Window] requestDevice()`
    if (inWorker) {
      delete (HID.prototype as Any).requestDevice;
      delete (USB.prototype as Any).requestDevice;
    }
    return {
      classes,
      hid: (nav: Any): Any => {
        hidNav = nav;
        try {
          return make(HID);
        } finally {
          hidNav = null;
        }
      },
      usb: (nav: Any): Any => {
        usbNav = nav;
        try {
          return make(USB);
        } finally {
          usbNav = null;
        }
      },
    };
  }

  // --- the navigator's members -----------------------------------------------

  type Member = { e: Exposure; get?: (nav: Any) => Any; value?: Any };
  const members: Record<string, Member> = {
    presentation: {
      e: WINDOW_SECURE,
      get: (nav) => once(nav, 'presentation', () => make(Presentation)),
    },
    requestMIDIAccess: { e: WINDOW_SECURE, value: requestMIDIAccess },
    serial: {
      e: ANY_SECURE,
      get: (nav) =>
        once(nav, 'serial', () => {
          serialNav = nav;
          try {
            return make(Serial);
          } finally {
            serialNav = null;
          }
        }),
    },
    hid: {
      e: HID_SECURE,
      get: (nav) => once(nav, 'hid', () => wiredApis().hid(nav)),
    },
    usb: {
      e: USB_SECURE,
      get: (nav) => once(nav, 'usb', () => wiredApis().usb(nav)),
    },
    ink: { e: WINDOW, get: (nav) => once(nav, 'ink', () => make(Ink)) },
  };
  Object.defineProperty(requestMIDIAccess, 'length', { value: 0 });
  const memberNames = Object.keys(members);
  const shows = (
    e: Exposure,
    worker: boolean,
    secure: boolean,
    service = false,
  ): boolean =>
    (worker ? ((service ? e.service : undefined) ?? e.worker) : e.window) &&
    (!e.secure || secure);

  return {
    names: [...exposed.keys()],
    place(
      proto: object,
      worker: boolean,
      secure: boolean,
      service = false,
    ): void {
      const target = proto as Any;
      // `[Exposed=Window] requestPort()`
      if (worker) delete (Serial.prototype as Any).requestPort;
      inWorker = worker;
      const parent = worker ? Object.getPrototypeOf(target) : null;
      for (const name of memberNames) {
        delete target[name];
        if (parent && parent !== Object.prototype) delete parent[name];
      }
      for (const name of memberNames) {
        const m = members[name];
        if (!shows(m.e, worker, secure, service)) continue;
        if (m.get) {
          const own = m.get;
          const get = function (this: Any) {
            if (docOf(this) === undefined) {
              throw new TypeError('Illegal invocation');
            }
            return own(this);
          };
          Object.defineProperty(get, 'name', { value: `get ${name}` });
          Object.defineProperty(target, name, {
            get,
            enumerable: true,
            configurable: true,
          });
        } else {
          Object.defineProperty(target, name, {
            value: m.value,
            writable: true,
            enumerable: true,
            configurable: true,
          });
        }
      }
    },
    interfaces(
      worker: boolean,
      secure: boolean,
      service: boolean,
    ): Record<string, unknown> {
      const out: Record<string, unknown> = {};
      for (const [name, [Kind, e]] of exposed) {
        if (shows(e, worker, secure, service)) out[name] = Kind;
      }
      return out;
    },
    lateNames: Object.keys(LATE),
    late: (worker, secure, service) =>
      Object.keys(LATE).filter((name) =>
        shows(LATE[name], worker, secure, service),
      ),
    lateClasses: () => wiredApis().classes,
    setCaptureHandleConfig,
  };
}
