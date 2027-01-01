// The small navigator interfaces a machine answers for whether or not it has
// what they are about: each one, with no host to ask, answers what a user
// agent with nothing behind it answers, as its specification has it.
//
// **This function is source text**, as `installDom` is (`dom.ts`).
//
// - `navigator.cpuPerformance` (CPU Performance, WICG): 0, the tier that
//   says nothing is known of the processor.
// - `navigator.deviceMemory` (Device Memory API): the host's to say
//   (`HtmlDevices.deviceMemory`), and with nothing said there is no such
//   attribute, as in Firefox and Safari.
// - `navigator.getInstalledRelatedApps()` (WICG): nothing installs here, so
//   a top-level document is told of none.
// - `navigator.vibrate()` (Vibration API): there is no vibration mechanism,
//   so a pattern that is one is taken and `true` answered (step 4).
// - `navigator.getAutoplayPolicy()` (Autoplay Policy Detection): `allowed`,
//   since a media element and an audio context here start with no gesture.
// - `navigator.audioSession` (Audio Session, W3C draft): the default
//   session, `auto` and `inactive`, a type a page sets being kept.
// - `navigator.virtualKeyboard` (VirtualKeyboard API, tentative): no
//   on-screen keyboard, so its rect is empty and `show()` and `hide()` do
//   nothing.
// - `navigator.scheduling.isInputPending()` (WICG, tentative): `false`, as
//   the engine hears input only once a page's task has ended.
// - `navigator.connection` (Network Information, WICG): `unknown`, with no
//   estimate, so the fastest bucket and an unbounded maximum.
// - `navigator.userAgentData` (User-Agent Client Hints, WICG): the products
//   the user agent string names, with the GREASE brand, and the machine's
//   architecture where a page asks for it.
// - `navigator.keyboard` (Keyboard Lock, Keyboard Map, WICG): a lock is
//   registered and comes to nothing outside full screen; the layout is the
//   host's to name (`HtmlScripts.keyboardLayout`), else an empty map.
// - `navigator.devicePosture` (Device Posture API): the host's
//   (`HtmlScripts.devicePosture`), else `continuous`, a screen that does not
//   fold.
// - `navigator.preferences` (Media Queries 5, 13): what the reader prefers,
//   which a page may set for its own document alone; kept nowhere.
// - `navigator.getBattery()` (Battery Status API): the host's
//   (`HtmlScripts.battery`), else the default values, which are what a user
//   agent that cannot tell answers (4.1).
// - `navigator.share()` and `canShare()` (Web Share API): the host's share
//   target (`HtmlScripts.share`), else none, and a share is aborted.
// - `navigator.install()` (Web Install, tentative): nothing installs here,
//   so a call its checks let through is aborted.
// - `navigator.getGamepads()` (Gamepad): no gamepad is read here, so the
//   list is empty, no `gamepadconnected` is told, and a `GamepadEvent` a
//   page makes carries none.
// - `window.viewport` (CSS Viewport 1): one segment, the viewport whole.
//
// What crosses is primitives and JSON, as everywhere in the facade: the
// host's half is the `navigatorApi` op and the `__navigatorApi` entry.

/** What `installDom` hands this. */
export interface NavigatorApiDeps {
  call(op: string, a?: unknown, b?: unknown, c?: unknown): unknown;
  entry(name: string, fn: () => unknown): void;
  input(): unknown;
  EventTarget: unknown;
  Event: unknown;
  DOMException: unknown;
  DOMRect: unknown;
  idlAttributes(Interface: unknown): void;
  handlerProperty(proto: unknown, type: string): void;
  /** Dispatch a trusted event at a target. */
  fire(target: unknown, event: unknown): void;
  /** Queue a task. */
  task(fn: () => void): void;
  hasTransientActivation(): boolean;
  /** Whether the page is hidden, and a way to hear that it is shown. */
  hidden(): boolean;
  onVisible(fn: () => void): void;
  consumeActivation(): void;
  /** Where a permission stands for the realm's document. */
  permission(name: string): string;
  /** The document a navigator is that of, or null where it is none. */
  docOf(navigator: unknown): unknown;
  /** Whether a document is fully active. */
  active(doc: unknown): boolean;
  /** Whether a document may use a policy-controlled feature. */
  allowed(feature: string, doc: unknown, quiet?: boolean): boolean;
  /** A URL against a document's base, or null where it is none. */
  resolve(url: string, doc: unknown): string | null;
  isMediaElement(value: unknown): boolean;
  isFile(value: unknown): boolean;
  /** Bytes as base64, which is how they cross. */
  base64OfBytes(bytes: Uint8Array): string;
  isAudioContext(value: unknown): boolean;
}

/** Where each lives: a window's, a worker's or both, and whether only a
 *  secure context has it. */
interface Exposure {
  window: boolean;
  worker: boolean;
  secure: boolean;
}

/** What `installDom` has of this. */
export interface NavigatorApiInternals {
  /** Put the navigator's attributes on its prototype, and take away those
   *  this global has none of. */
  place(proto: object, worker: boolean, secure: boolean): void;
  /** The interfaces this global has, by name. */
  interfaces(worker: boolean, secure: boolean): Record<string, unknown>;
  /** Every interface name this may define, for taking them away. */
  names: readonly string[];
  /** A window's `viewport` (CSS Viewport 1), whose segments are the
   *  viewport whole while `size` answers it, and null in a frame. */
  viewport(size: () => { width: number; height: number } | null): unknown;
  /** What the reader prefers may have moved: a `change` at each preference
   *  a page has that did. */
  preferencesMoved(): void;
  /** A headset controller's `Gamepad` (WebXR Gamepads Module, 4), and what
   *  sets what it reads as each frame starts, or null once it is gone. */
  gamepad(): {
    gamepad: unknown;
    set(
      state: {
        time: number;
        buttons: { pressed: boolean; touched: boolean; value: number }[];
        axes: number[];
      } | null,
    ): void;
  };
}

export function installNavigatorApis(
  deps: NavigatorApiDeps,
): NavigatorApiInternals {
  'use strict';
  type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const D: Any = deps;
  const call: Any = D.call;
  const EventTarget: Any = D.EventTarget;
  const Event: Any = D.Event;
  const DOMException: Any = D.DOMException;
  const DOMRect: Any = D.DOMRect;
  const idlAttributes: Any = D.idlAttributes;
  const handlerProperty: Any = D.handlerProperty;
  const fire: Any = D.fire;
  const task: Any = D.task;
  const hasTransientActivation: Any = D.hasTransientActivation;
  const consumeActivation: Any = D.consumeActivation;
  const docOf: Any = D.docOf;
  const active: Any = D.active;
  const allowed: Any = D.allowed;
  const resolve: Any = D.resolve;

  const P: Any = Promise;
  const freeze: Any = Object.freeze;
  const parse: Any = JSON.parse;
  const stringify: Any = JSON.stringify;

  /** Whether a constructor is being called by this file, which a page's
   *  `new` never is. */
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
  const rejectIllegal = (what: string, on: string): Any =>
    P.reject(
      new TypeError(
        `Failed to execute '${what}' on '${on}': Illegal invocation`,
      ),
    );
  /** What a navigator method is called on is a navigator: answered with its
   *  document, which may be null where its window has gone. */
  const navDoc = (self: Any, what: string): Any => {
    const doc = docOf(self);
    if (doc === undefined) {
      throw new TypeError(
        `Failed to execute '${what}' on 'Navigator': Illegal invocation`,
      );
    }
    return doc;
  };
  const docId = (doc: Any): Any =>
    doc && doc._id !== undefined ? doc._id : null;
  /** An enum's value, or a `TypeError` naming it (Web IDL 3.2.20). */
  const enumOf = (
    value: Any,
    allowedValues: string[],
    type: string,
  ): string => {
    const s = `${value}`;
    if (!allowedValues.includes(s)) {
      throw new TypeError(
        `The provided value '${s}' is not a valid enum value of type ${type}.`,
      );
    }
    return s;
  };
  /** Web IDL's `unsigned long` (3.2.4.7), with no `[EnforceRange]`. */
  const unsignedLong = (value: Any): number => {
    const n = Number(value);
    if (!Number.isFinite(n)) return 0;
    const t = Math.trunc(n) % 2 ** 32;
    return t < 0 ? t + 2 ** 32 : t;
  };
  /** Each interface this makes, and where it is. */
  const exposed = new Map<string, [Any, Exposure]>();
  const expose = (Kind: Any, e: Exposure): void => {
    Object.defineProperty(Kind.prototype, Symbol.toStringTag, {
      value: Kind.name,
      configurable: true,
    });
    // operations enumerable, as Web IDL has them (3.7.7)
    for (const key of Object.getOwnPropertyNames(Kind.prototype)) {
      if (key === 'constructor' || key.startsWith('_')) continue;
      const d = Object.getOwnPropertyDescriptor(Kind.prototype, key)!;
      if ('value' in d && typeof d.value === 'function') {
        Object.defineProperty(Kind.prototype, key, { ...d, enumerable: true });
      }
    }
    exposed.set(Kind.name, [Kind, e]);
  };
  const WINDOW = { window: true, worker: false, secure: false };
  const WINDOW_SECURE = { window: true, worker: false, secure: true };
  const ANY = { window: true, worker: true, secure: false };
  const ANY_SECURE = { window: true, worker: true, secure: true };

  /** What one navigator has made, by document: `[SameObject]` attributes
   *  are one object a navigator, and a frame's navigator, kept across its
   *  documents, has one for each. */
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

  /** What the host says of a seam: JSON, or null where it has none. */
  const ask = (what: string, a?: Any, b?: Any): Any => {
    const answer = call('navigatorApi', what, a, b);
    if (typeof answer !== 'string') return null;
    try {
      return parse(answer);
    } catch {
      return null;
    }
  };

  // --- Audio Session ---------------------------------------------------------

  const SESSION_TYPES = [
    'auto',
    'playback',
    'transient',
    'transient-solo',
    'ambient',
    'play-and-record',
  ];
  class AudioSession extends EventTarget {
    constructor() {
      super();
      illegal();
      slots.set(this, { kind: 'session', type: 'auto' });
    }
    get type(): string {
      return slot(this, 'session').type;
    }
    set type(value: Any) {
      const s = slot(this, 'session');
      const t = `${value}`;
      // an enum attribute ignores what is none of its values (Web IDL 3.7.6)
      if (SESSION_TYPES.includes(t)) s.type = t;
    }
    /** Nothing plays through the platform's session, so it is never
     *  active. */
    get state(): string {
      slot(this, 'session');
      return 'inactive';
    }
  }
  handlerProperty(AudioSession.prototype, 'statechange');
  idlAttributes(AudioSession);
  expose(AudioSession, WINDOW);

  // --- VirtualKeyboard -------------------------------------------------------

  class VirtualKeyboard extends EventTarget {
    constructor() {
      super();
      illegal();
      slots.set(this, { kind: 'vk', overlays: false });
    }
    show(): void {
      slot(this, 'vk');
    }
    hide(): void {
      slot(this, 'vk');
    }
    /** There is no keyboard on the screen, so it covers nothing. */
    get boundingRect(): Any {
      slot(this, 'vk');
      return new DOMRect(0, 0, 0, 0);
    }
    get overlaysContent(): boolean {
      return slot(this, 'vk').overlays;
    }
    set overlaysContent(value: Any) {
      slot(this, 'vk').overlays = !!value;
    }
  }
  handlerProperty(VirtualKeyboard.prototype, 'geometrychange');
  idlAttributes(VirtualKeyboard);
  expose(VirtualKeyboard, WINDOW_SECURE);

  // --- Scheduling ------------------------------------------------------------

  class Scheduling {
    constructor() {
      illegal();
      slots.set(this, { kind: 'scheduling' });
    }
    /** Input reaches a page only between its tasks, so none is ever known
     *  to be waiting while one runs. */
    isInputPending(options: Any = undefined): boolean {
      slot(this, 'scheduling');
      if (
        options !== undefined &&
        options !== null &&
        typeof options !== 'object' &&
        typeof options !== 'function'
      ) {
        throw new TypeError(
          "Failed to execute 'isInputPending' on 'Scheduling': The provided value is not of type 'IsInputPendingOptions'.",
        );
      }
      return false;
    }
  }
  expose(Scheduling, WINDOW);

  // --- Network Information ---------------------------------------------------

  class NetworkInformation extends EventTarget {
    constructor() {
      super();
      illegal();
      slots.set(this, { kind: 'netinfo' });
    }
    get type(): string {
      slot(this, 'netinfo');
      return 'unknown';
    }
    get effectiveType(): string {
      slot(this, 'netinfo');
      return '4g';
    }
    /** Nothing is known of the link, which is +Infinity (3.1.3). */
    get downlinkMax(): number {
      slot(this, 'netinfo');
      return Infinity;
    }
    get downlink(): number {
      slot(this, 'netinfo');
      return 10;
    }
    get rtt(): number {
      slot(this, 'netinfo');
      return 0;
    }
    get saveData(): boolean {
      slot(this, 'netinfo');
      return false;
    }
  }
  handlerProperty(NetworkInformation.prototype, 'change');
  idlAttributes(NetworkInformation);
  expose(NetworkInformation, ANY);

  // --- User-Agent Client Hints -----------------------------------------------

  /** What the user agent string says, as the host reads it for a request's
   *  `Sec-CH-UA` as well (`client-hints.ts`), asked for once. */
  let saidOfAgent: Any = null;
  const agent = (): Any => (saidOfAgent ??= ask('uaHints') ?? {});
  const lowEntropy = (s: Any): Any => ({
    brands: s.brands.map((b: Any) => ({ brand: b.brand, version: b.version })),
    mobile: agent().mobile,
    platform: agent().platform,
  });
  class NavigatorUAData {
    constructor() {
      illegal();
      slots.set(this, {
        kind: 'uadata',
        brands: freeze(agent().brands.map((b: Any) => freeze(b))),
      });
    }
    get brands(): Any {
      return slot(this, 'uadata').brands;
    }
    get mobile(): boolean {
      slot(this, 'uadata');
      return agent().mobile;
    }
    get platform(): string {
      slot(this, 'uadata');
      return agent().platform;
    }
    getHighEntropyValues(hints: Any): Any {
      let s: Any;
      try {
        s = slot(this, 'uadata');
      } catch (error) {
        return P.reject(error);
      }
      return new P((ok: Any) => {
        if (arguments.length === 0) {
          throw new TypeError(
            "Failed to execute 'getHighEntropyValues' on 'NavigatorUAData': 1 argument required, but only 0 present.",
          );
        }
        if (
          hints === null ||
          typeof hints !== 'object' ||
          typeof hints[Symbol.iterator] !== 'function'
        ) {
          throw new TypeError(
            "Failed to execute 'getHighEntropyValues' on 'NavigatorUAData': The provided value cannot be converted to a sequence.",
          );
        }
        const asked = Array.from(hints as Iterable<Any>, (h) => `${h}`);
        // what the host knows of the machine the page runs on, where the
        // document's policy lets it be told (User-Agent Client Hints, 4.1.6)
        const machine = agent();
        const values: Any = lowEntropy(s);
        for (const hint of machine.high ? asked : []) {
          switch (hint) {
            case 'architecture':
              values.architecture = `${machine.architecture ?? ''}`;
              break;
            case 'bitness':
              values.bitness = `${machine.bitness ?? ''}`;
              break;
            case 'formFactors':
              values.formFactors = [machine.mobile ? 'Mobile' : 'Desktop'];
              break;
            case 'fullVersionList':
              values.fullVersionList = machine.fullVersionList.map(
                (b: Any) => ({
                  brand: b.brand,
                  version: b.version,
                }),
              );
              break;
            case 'model':
              values.model = '';
              break;
            case 'platformVersion':
              // what the host does not say is unknown, which is empty
              values.platformVersion = `${machine.platformVersion ?? ''}`;
              break;
            case 'uaFullVersion':
              values.uaFullVersion = machine.fullVersion;
              break;
            case 'wow64':
              values.wow64 = false;
              break;
          }
        }
        ok(values);
      });
    }
    toJSON(): Any {
      return lowEntropy(slot(this, 'uadata'));
    }
  }
  idlAttributes(NavigatorUAData);
  expose(NavigatorUAData, ANY_SECURE);

  // --- Keyboard Lock and Keyboard Map ----------------------------------------

  class KeyboardLayoutMap {
    constructor() {
      illegal();
      slots.set(this, { kind: 'layout', map: new Map() });
    }
    get size(): number {
      return slot(this, 'layout').map.size;
    }
    get(key: Any): Any {
      return slot(this, 'layout').map.get(`${key}`);
    }
    has(key: Any): boolean {
      return slot(this, 'layout').map.has(`${key}`);
    }
    entries(): Any {
      return slot(this, 'layout').map.entries();
    }
    keys(): Any {
      return slot(this, 'layout').map.keys();
    }
    values(): Any {
      return slot(this, 'layout').map.values();
    }
    forEach(callback: Any, thisArg: Any = undefined): void {
      const map = slot(this, 'layout').map;
      if (typeof callback !== 'function') {
        throw new TypeError(
          "Failed to execute 'forEach' on 'KeyboardLayoutMap': The callback provided as parameter 1 is not a function.",
        );
      }
      for (const [key, value] of map) {
        Reflect.apply(callback, thisArg, [value, key, this]);
      }
    }
  }
  Object.defineProperty(KeyboardLayoutMap.prototype, Symbol.iterator, {
    value: KeyboardLayoutMap.prototype.entries,
    writable: true,
    configurable: true,
  });
  idlAttributes(KeyboardLayoutMap);
  expose(KeyboardLayoutMap, WINDOW);

  class Keyboard extends EventTarget {
    constructor() {
      super();
      illegal();
      slots.set(this, {
        kind: 'keyboard',
        doc: null,
        pending: null,
        map: null,
      });
    }
    lock(keyCodes: Any = undefined): Any {
      let s: Any;
      try {
        s = slot(this, 'keyboard');
      } catch {
        return rejectIllegal('lock', 'Keyboard');
      }
      return new P((ok: Any, fail: Any) => {
        if (keyCodes !== undefined) {
          if (
            keyCodes === null ||
            typeof keyCodes !== 'object' ||
            typeof keyCodes[Symbol.iterator] !== 'function'
          ) {
            throw new TypeError(
              "Failed to execute 'lock' on 'Keyboard': The provided value cannot be converted to a sequence.",
            );
          }
          Array.from(keyCodes as Iterable<Any>, (k) => `${k}`);
        }
        const doc = s.doc;
        if (!doc || !active(doc)) {
          throw new DOMException(
            "Failed to execute 'lock' on 'Keyboard': The document is not fully active.",
            'InvalidStateError',
          );
        }
        // a lock is the top-level browsing context's (Keyboard Lock, 3.1)
        if (call('navigatorApi', 'topLevel', docId(doc)) !== true) {
          throw new DOMException(
            "Failed to execute 'lock' on 'Keyboard': lock() must be called from a top-level browsing context.",
            'InvalidStateError',
          );
        }
        // one request at a time: the one before is aborted
        if (s.pending) {
          s.pending.fail(
            new DOMException(
              "Failed to execute 'lock' on 'Keyboard': Superseded by another call to lock().",
              'AbortError',
            ),
          );
        }
        const request = { fail };
        s.pending = request;
        // the lock is registered, and holds keys only in full screen, which
        // takes them from nothing here
        task(() => {
          if (s.pending !== request) return;
          s.pending = null;
          ok(undefined);
        });
      });
    }
    unlock(): void {
      const s = slot(this, 'keyboard');
      if (s.pending) {
        s.pending.fail(
          new DOMException(
            "Failed to execute 'lock' on 'Keyboard': Cancelled by unlock().",
            'AbortError',
          ),
        );
        s.pending = null;
      }
    }
    getLayoutMap(): Any {
      let s: Any;
      try {
        s = slot(this, 'keyboard');
      } catch {
        return rejectIllegal('getLayoutMap', 'Keyboard');
      }
      // one promise while one is unsettled (Keyboard Map, 3.1)
      if (s.map) return s.map;
      const made = new P((ok: Any) => {
        const doc = s.doc;
        if (!doc || !active(doc)) {
          throw new DOMException(
            "Failed to execute 'getLayoutMap' on 'Keyboard': The document is not fully active.",
            'InvalidStateError',
          );
        }
        if (!allowed('keyboard-map', doc)) {
          throw new DOMException(
            "Failed to execute 'getLayoutMap' on 'Keyboard': getLayoutMap() must be called from a top-level browsing context or allowed by the permission policy.",
            'SecurityError',
          );
        }
        const layout = ask('keyboardLayout') ?? {};
        task(() => {
          const map = make(KeyboardLayoutMap);
          const into = slot(map, 'layout').map;
          for (const key of Object.keys(layout)) {
            const value = layout[key];
            if (key && typeof value === 'string' && value) into.set(key, value);
          }
          ok(map);
        });
      });
      s.map = made;
      const done = (): void => {
        if (s.map === made) s.map = null;
      };
      made.then(done, done);
      return made;
    }
  }
  handlerProperty(Keyboard.prototype, 'layoutchange');
  expose(Keyboard, WINDOW_SECURE);

  // --- Device Posture --------------------------------------------------------

  /** Each posture object, to be told when the host's posture moves. */
  const postures = new Set<Any>();
  const postureNow = (): string => {
    const told = ask('posture');
    return told === 'folded' ? 'folded' : 'continuous';
  };
  class DevicePosture extends EventTarget {
    constructor() {
      super();
      illegal();
      slots.set(this, { kind: 'posture', type: postureNow() });
      postures.add(this);
    }
    get type(): string {
      return slot(this, 'posture').type;
    }
  }
  handlerProperty(DevicePosture.prototype, 'change');
  idlAttributes(DevicePosture);
  expose(DevicePosture, WINDOW_SECURE);
  D.entry('__devicePosture', (): void => {
    const type = postureNow();
    for (const p of postures) {
      const s = slots.get(p);
      if (!s || s.type === type) continue;
      s.type = type;
      fire(p, new Event('change'));
    }
  });

  // --- Preferences -----------------------------------------------------------

  const PREFERENCES: Record<string, readonly string[]> = {
    colorScheme: ['light', 'dark'],
    contrast: ['more', 'less', 'no-preference'],
    reducedMotion: ['reduce', 'no-preference'],
    reducedTransparency: ['reduce', 'no-preference'],
    reducedData: ['reduce', 'no-preference'],
  };
  /** Each made, to be told when what the reader prefers moves. */
  const preferences = new Set<Any>();
  const changed = (self: Any, s: Any): void => {
    s.value = call('preference', s.name);
    if (!s.doc || active(s.doc)) fire(self, new Event('change'));
  };
  const clearPreference = (self: Any, s: Any): void => {
    if (s.override === null) return;
    s.override = null;
    call('preference', s.name, '');
    changed(self, s);
  };
  class PreferenceObject extends EventTarget {
    constructor() {
      super();
      illegal();
      slots.set(this, { kind: 'preference' });
    }
    get override(): string | null {
      return slot(this, 'preference').override;
    }
    get value(): string {
      return call('preference', slot(this, 'preference').name) as string;
    }
    get validValues(): Any {
      return slot(this, 'preference').valid;
    }
    clearOverride(): void {
      clearPreference(this, slot(this, 'preference'));
    }
    requestOverride(value: Any): Any {
      let s: Any;
      try {
        s = slot(this, 'preference');
      } catch {
        return rejectIllegal('requestOverride', 'PreferenceObject');
      }
      return new P((ok: Any) => {
        if (arguments.length < 1) {
          throw new TypeError(
            "Failed to execute 'requestOverride' on 'PreferenceObject': 1 argument required, but only 0 present.",
          );
        }
        const asked =
          value === null || value === undefined ? '' : `${value as string}`;
        if (!asked) {
          clearPreference(this, s);
        } else if (!s.valid.includes(asked)) {
          throw new DOMException(
            `Failed to execute 'requestOverride' on 'PreferenceObject': '${asked}' is not a valid value.`,
            'TypeError',
          );
        } else if (asked !== s.override) {
          const first = s.override === null;
          s.override = asked;
          const was = s.value;
          s.value = call('preference', s.name, asked);
          // the first is told whether or not it changes the value
          if (first || s.value !== was) changed(this, s);
        }
        ok(undefined);
      });
    }
  }
  handlerProperty(PreferenceObject.prototype, 'change');
  idlAttributes(PreferenceObject);
  expose(PreferenceObject, WINDOW_SECURE);
  const preferenceOf = (self: Any, name: string): Any => {
    const s = slot(self, 'preferences');
    if (s.made[name]) return s.made[name];
    const made = make(PreferenceObject);
    Object.assign(slot(made, 'preference'), {
      name,
      doc: s.doc,
      override: null,
      value: call('preference', name),
      valid: Object.freeze([...PREFERENCES[name]]),
    });
    preferences.add(made);
    return (s.made[name] = made);
  };
  class PreferenceManager {
    constructor() {
      illegal();
      slots.set(this, { kind: 'preferences', made: Object.create(null) });
    }
    get colorScheme(): Any {
      return preferenceOf(this, 'colorScheme');
    }
    get contrast(): Any {
      return preferenceOf(this, 'contrast');
    }
    get reducedMotion(): Any {
      return preferenceOf(this, 'reducedMotion');
    }
    get reducedTransparency(): Any {
      return preferenceOf(this, 'reducedTransparency');
    }
    get reducedData(): Any {
      return preferenceOf(this, 'reducedData');
    }
  }
  idlAttributes(PreferenceManager);
  expose(PreferenceManager, WINDOW_SECURE);

  // --- Battery Status --------------------------------------------------------

  /** The default values (Battery Status API 4.1): what a user agent that
   *  cannot report the battery's status answers. */
  const BATTERY_DEFAULT = {
    charging: true,
    chargingTime: 0,
    dischargingTime: Infinity,
    level: 1,
  };
  const batteries = new Set<Any>();
  const batteryNow = (): Any => {
    const told = ask('battery');
    if (!told || typeof told !== 'object') return { ...BATTERY_DEFAULT };
    const num = (v: Any, d: number): number =>
      v === null ? Infinity : typeof v === 'number' ? v : d;
    return {
      charging: told.charging !== false,
      chargingTime: num(told.chargingTime, 0),
      dischargingTime: num(told.dischargingTime, Infinity),
      // to two decimal places at most, as a level more exact than that
      // tells one machine from another (4.3)
      level:
        typeof told.level === 'number'
          ? Math.round(Math.min(1, Math.max(0, told.level)) * 100) / 100
          : 1,
    };
  };
  class BatteryManager extends EventTarget {
    constructor() {
      super();
      illegal();
      slots.set(this, { kind: 'battery', status: batteryNow() });
      if (!batteries.size) D.onVisible(batteryMoved);
      batteries.add(this);
    }
    get charging(): boolean {
      return slot(this, 'battery').status.charging;
    }
    get chargingTime(): number {
      return slot(this, 'battery').status.chargingTime;
    }
    get dischargingTime(): number {
      return slot(this, 'battery').status.dischargingTime;
    }
    get level(): number {
      return slot(this, 'battery').status.level;
    }
  }
  for (const type of [
    'chargingchange',
    'chargingtimechange',
    'dischargingtimechange',
    'levelchange',
  ]) {
    handlerProperty(BatteryManager.prototype, type);
  }
  idlAttributes(BatteryManager);
  expose(BatteryManager, WINDOW_SECURE);
  /** The battery moved, or the page was shown again: a hidden page is told
   *  of no change until it is. */
  const batteryMoved = (): void => {
    if (D.hidden()) return;
    const status = batteryNow();
    for (const b of batteries) {
      const s = slots.get(b);
      if (!s) continue;
      const was = s.status;
      s.status = status;
      if (was.charging !== status.charging)
        fire(b, new Event('chargingchange'));
      if (was.chargingTime !== status.chargingTime) {
        fire(b, new Event('chargingtimechange'));
      }
      if (was.dischargingTime !== status.dischargingTime) {
        fire(b, new Event('dischargingtimechange'));
      }
      if (was.level !== status.level) fire(b, new Event('levelchange'));
    }
  };
  D.entry('__battery', batteryMoved);

  // --- CSS Viewport ----------------------------------------------------------

  /** `window.viewport` (CSS Viewport 1, 3): a display with no fold or hinge
   *  has one segment, the viewport whole, and one a host says folds the
   *  segments its folds cut the viewport into (`<Html foldingScreen>`); a frame's
   *  document is told nothing of the display, which is null. */
  class Viewport {
    constructor() {
      illegal();
    }
    get segments(): Any {
      const s = slot(this, 'viewport');
      const size = s.size();
      if (!size) return null;
      const raw = call('navigatorApi', 'segments');
      const told = typeof raw === 'string' ? parse(raw) : null;
      const key = `${size.width} ${size.height} ${raw ?? ''}`;
      // the same frozen array while the segments stay as they are
      if (!s.last || s.key !== key) {
        s.key = key;
        const rects: Any[] = Array.isArray(told)
          ? told.map(
              (r: Any) =>
                new DOMRect(
                  Number(r.x),
                  Number(r.y),
                  Number(r.width),
                  Number(r.height),
                ),
            )
          : [new DOMRect(0, 0, size.width, size.height)];
        s.last = freeze(rects);
      }
      return s.last;
    }
  }
  idlAttributes(Viewport);
  expose(Viewport, WINDOW);

  // --- Gamepad ---------------------------------------------------------------

  // the interfaces a gamepad and its parts would have, which nothing here
  // makes one of: a page finds each where it looks for it
  /** An interface of read-only attributes no object here has. */
  const readOnly = (Kind: Any, kind: string, names: string[]): void => {
    for (const name of names) {
      const get = function (this: Any): Any {
        return slot(this, kind)[name];
      };
      Object.defineProperty(get, 'name', { value: `get ${name}` });
      Object.defineProperty(Kind.prototype, name, {
        get,
        enumerable: true,
        configurable: true,
      });
    }
    expose(Kind, WINDOW);
  };
  class Gamepad {
    constructor() {
      illegal();
    }
  }
  readOnly(Gamepad, 'gamepad', [
    'id',
    'index',
    'connected',
    'timestamp',
    'mapping',
    'axes',
    'buttons',
    'touches',
    'vibrationActuator',
  ]);
  class GamepadButton {
    constructor() {
      illegal();
    }
  }
  readOnly(GamepadButton, 'gamepadbutton', ['pressed', 'touched', 'value']);
  class GamepadHapticActuator {
    constructor() {
      illegal();
    }
    playEffect(_type: Any, _params: Any = undefined): Any {
      return rejectIllegal('playEffect', 'GamepadHapticActuator');
    }
    reset(): Any {
      return rejectIllegal('reset', 'GamepadHapticActuator');
    }
  }
  readOnly(GamepadHapticActuator, 'actuator', ['effects']);
  class GamepadEvent extends Event {
    constructor(type: Any, init: Any = undefined) {
      if (arguments.length === 0) {
        throw new TypeError(
          "Failed to construct 'GamepadEvent': 1 argument required, but only 0 present.",
        );
      }
      super(type, init);
      const gamepad = init?.gamepad ?? null;
      if (gamepad !== null && !(gamepad instanceof Gamepad)) {
        throw new TypeError(
          "Failed to construct 'GamepadEvent': Failed to read the 'gamepad' property from 'GamepadEventInit': Failed to convert value to 'Gamepad'.",
        );
      }
      slots.set(this, { kind: 'gamepadevent', gamepad });
    }
  }
  Object.defineProperty(GamepadEvent, 'length', { value: 1 });
  readOnly(GamepadEvent, 'gamepadevent', ['gamepad']);
  /** `navigator.getGamepads()` (Gamepad, 6.1): none, and a `SecurityError`
   *  where the document's permissions policy keeps `gamepad` from it. One
   *  that is not fully active has none either, and is asked nothing. */
  function getGamepads(this: Any): Any[] {
    const doc = navDoc(this, 'getGamepads');
    if (doc && active(doc) && !allowed('gamepad', doc)) {
      throw new DOMException(
        "Failed to execute 'getGamepads' on 'Navigator': Access to the feature \"gamepad\" is disallowed by permissions policy.",
        'SecurityError',
      );
    }
    return [];
  }

  // --- the navigator's members -----------------------------------------------

  /** `navigator.vibrate()` (Vibration API, 3): a pattern is validated and,
   *  there being nothing to vibrate, `true` answered. */
  function vibrate(this: Any, pattern: Any): boolean {
    const doc = navDoc(this, 'vibrate');
    if (arguments.length === 0) {
      throw new TypeError(
        "Failed to execute 'vibrate' on 'Navigator': 1 argument required, but only 0 present.",
      );
    }
    // `(unsigned long or sequence<unsigned long>)`: an object that can be
    // iterated is a sequence, anything else a number (Web IDL 3.2.24)
    if (
      pattern !== null &&
      (typeof pattern === 'object' || typeof pattern === 'function') &&
      typeof pattern[Symbol.iterator] === 'function'
    ) {
      Array.from(pattern as Iterable<Any>, unsignedLong);
    } else unsignedLong(pattern);
    // a document that is hidden, or not fully active, vibrates nothing
    if (!doc || !active(doc)) return false;
    return true;
  }
  const POLICY_TYPES = ['mediaelement', 'audiocontext'];
  /** `navigator.getAutoplayPolicy()`: a media element and an audio context
   *  start here with no gesture of the user's. */
  function getAutoplayPolicy(this: Any, type: Any): string {
    navDoc(this, 'getAutoplayPolicy');
    if (arguments.length === 0) {
      throw new TypeError(
        "Failed to execute 'getAutoplayPolicy' on 'Navigator': 1 argument required, but only 0 present.",
      );
    }
    if (D.isMediaElement(type) || D.isAudioContext(type)) return 'allowed';
    enumOf(type, POLICY_TYPES, 'AutoplayPolicyMediaType');
    return 'allowed';
  }
  /** The `[[sharePromise]]` of each navigator (Web Share API, 2.1.2). */
  const sharing = new WeakMap<object, Any>();
  /** `ShareData` as Web IDL reads it (Web Share API, 2.2): a `TypeError`
   *  for what is no dictionary, or a `files` that is no sequence of
   *  `File`s. */
  const shareData = (data: Any): Any => {
    if (data === undefined || data === null) return {};
    if (typeof data !== 'object' && typeof data !== 'function') {
      throw new TypeError("The provided value is not of type 'ShareData'.");
    }
    const out: Any = {};
    // in its members' order (Web IDL 3.2.18)
    const files = data.files;
    if (files !== undefined) {
      if (
        files === null ||
        typeof files !== 'object' ||
        typeof files[Symbol.iterator] !== 'function'
      ) {
        throw new TypeError(
          "Failed to read the 'files' property from 'ShareData': The provided value cannot be converted to a sequence.",
        );
      }
      out.files = Array.from(files as Iterable<Any>, (f) => {
        if (!D.isFile(f)) {
          throw new TypeError(
            "Failed to read the 'files' property from 'ShareData': Failed to convert value to 'File'.",
          );
        }
        return f;
      });
    }
    if (data.text !== undefined) out.text = `${data.text}`;
    if (data.title !== undefined) out.title = `${data.title}`;
    if (data.url !== undefined) out.url = `${data.url}`;
    return out;
  };
  /** "Validate share data" (2.1.3): the data with its URL resolved, or null
   *  where it is not data a share takes. */
  const validShare = (data: Any, doc: Any): Any => {
    const files = data.files;
    if (
      data.title === undefined &&
      data.text === undefined &&
      data.url === undefined &&
      (files === undefined || files.length === 0)
    ) {
      return null;
    }
    let href: string | undefined;
    if (data.url !== undefined) {
      const at = resolve(data.url, doc);
      if (at === null || !/^https?:/i.test(at)) return null;
      href = at;
    }
    return {
      ...(data.title !== undefined && { title: data.title }),
      ...(data.text !== undefined && { text: data.text }),
      ...(href !== undefined && { url: href }),
      ...(files !== undefined && files.length && { files }),
    };
  };
  function canShare(this: Any, data: Any = undefined): boolean {
    const doc = navDoc(this, 'canShare');
    // what Web IDL refuses is thrown, before anything is asked
    const read = shareData(data);
    if (!doc || !active(doc)) return false;
    if (!allowed('web-share', doc, true)) return false;
    return validShare(read, doc) !== null;
  }
  function share(this: Any, data: Any = undefined): Any {
    let doc: Any;
    try {
      doc = navDoc(this, 'share');
    } catch (error) {
      return P.reject(error);
    }
    const nav = this;
    let read: Any;
    try {
      read = shareData(data);
    } catch (error) {
      return P.reject(error);
    }
    // in the order of 2.1.2's steps
    return new P((ok: Any, fail: Any) => {
      if (!doc || !active(doc)) {
        throw new DOMException(
          "Failed to execute 'share' on 'Navigator': The document is not fully active.",
          'InvalidStateError',
        );
      }
      if (!allowed('web-share', doc)) {
        throw new DOMException(
          "Failed to execute 'share' on 'Navigator': Permission denied.",
          'NotAllowedError',
        );
      }
      if (sharing.get(nav)) {
        throw new DOMException(
          "Failed to execute 'share' on 'Navigator': An earlier share has not yet completed.",
          'InvalidStateError',
        );
      }
      if (!hasTransientActivation()) {
        throw new DOMException(
          "Failed to execute 'share' on 'Navigator': Must be handling a user gesture to perform a share request.",
          'NotAllowedError',
        );
      }
      consumeActivation();
      const valid = validShare(read, doc);
      if (valid === null) {
        throw new TypeError(
          "Failed to execute 'share' on 'Navigator': Invalid share data.",
        );
      }
      sharing.set(nav, true);
      const settle = (error: Any): void => {
        sharing.delete(nav);
        if (error) fail(error);
        else ok(undefined);
      };
      const aborted = (): void =>
        settle(
          new DOMException(
            "Failed to execute 'share' on 'Navigator': Share canceled",
            'AbortError',
          ),
        );
      // with no share target there is nothing to share to (2.1.2, step 9)
      if (call('navigatorApi', 'canShare') !== true) {
        task(aborted);
        return;
      }
      // a file's bytes cross as base64, read before anything is sent
      const files: Any[] = valid.files ?? [];
      P.all(files.map((f: Any) => f.arrayBuffer())).then(
        (buffers: Any[]) => {
          const id = shareSeq++;
          shareAsks.set(id, settle);
          const sent = call(
            'navigatorApi',
            'share',
            stringify({
              title: valid.title,
              text: valid.text,
              url: valid.url,
              files: files.map((f: Any, i: number) => ({
                name: `${f.name}`,
                type: `${f.type}`,
                b: D.base64OfBytes(new Uint8Array(buffers[i])),
              })),
            }),
            id,
          );
          if (sent !== true) {
            shareAsks.delete(id);
            aborted();
          }
        },
        (error: Any) => settle(error),
      );
    });
  }
  let shareSeq = 1;
  const shareAsks = new Map<number, (error: Any) => void>();
  D.entry('__shared', (): void => {
    const told = D.input() ?? {};
    const settle = shareAsks.get(told.id);
    if (!settle) return;
    shareAsks.delete(told.id);
    settle(
      told.ok
        ? null
        : new DOMException(
            `Failed to execute 'share' on 'Navigator': ${told.message ?? 'Share canceled'}`,
            told.name === 'DataError' ? 'DataError' : 'AbortError',
          ),
    );
  });
  /** `navigator.install()` (Web Install, tentative): its checks, in the
   *  order the explainer and Chromium have them, then nothing to install
   *  with. */
  function install(this: Any, params: Any = undefined): Any {
    let doc: Any;
    try {
      doc = navDoc(this, 'install');
    } catch (error) {
      return P.reject(error);
    }
    const count = arguments.length;
    return new P((ok: Any, fail: Any) => {
      // `install()` and `install(WebInstallParams params)`, whose `manifest`
      // is required: what binding refuses is a `TypeError` before anything
      // else is asked
      const given = count > 0 && params !== undefined;
      if (
        count > 1 ||
        (given &&
          (params === null ||
            (typeof params !== 'object' && typeof params !== 'function') ||
            params.manifest === undefined))
      ) {
        throw new TypeError(
          "Failed to execute 'install' on 'Navigator': Failed to read the 'manifest' property from 'WebInstallParams': Required member is undefined.",
        );
      }
      const manifestText = given ? `${params.manifest}` : '';
      const idGiven =
        given && params.manifestId !== undefined && params.manifestId !== null;
      const idText = idGiven ? `${params.manifestId}` : '';
      if (!doc || !active(doc)) {
        throw new DOMException(
          "Failed to execute 'install' on 'Navigator': The document is not fully active.",
          'InvalidStateError',
        );
      }
      const security = (): Any =>
        new DOMException(
          "Failed to execute 'install' on 'Navigator': Access is denied.",
          'SecurityError',
        );
      if (!allowed('web-app-installation', doc)) throw security();
      if (call('navigatorApi', 'sandboxed', docId(doc)) === true) {
        throw security();
      }
      if (call('navigatorApi', 'topLevel', docId(doc)) !== true) {
        throw new DOMException(
          "Failed to execute 'install' on 'Navigator': Only the main frame may install.",
          'InvalidStateError',
        );
      }
      if (!hasTransientActivation()) {
        throw new DOMException(
          "Failed to execute 'install' on 'Navigator': Unable to install app. This API can only be called shortly after a user activation.",
          'NotAllowedError',
        );
      }
      consumeActivation();
      if (given) {
        const manifest = manifestText.trim();
        if (!manifest || resolve(manifest, doc) === null) {
          throw new TypeError(
            "Failed to execute 'install' on 'Navigator': The manifest URL is invalid.",
          );
        }
        if (idGiven) {
          const id = idText.trim();
          if (!id || resolve(id, doc) === null) {
            throw new TypeError(
              "Failed to execute 'install' on 'Navigator': The manifest id is invalid.",
            );
          }
        }
      }
      // nothing here installs a web app
      task(() =>
        fail(
          new DOMException(
            "Failed to execute 'install' on 'Navigator': Installation is not supported.",
            'AbortError',
          ),
        ),
      );
      void ok;
    });
  }
  /** Get Installed Related Apps (WICG): a top-level document's alone. */
  function getInstalledRelatedApps(this: Any): Any {
    return new P((ok: Any) => {
      const doc = navDoc(this, 'getInstalledRelatedApps');
      if (
        !doc ||
        !active(doc) ||
        call('navigatorApi', 'topLevel', docId(doc)) !== true
      ) {
        throw new DOMException(
          "Failed to execute 'getInstalledRelatedApps' on 'Navigator': getInstalledRelatedApps() is only supported in top-level browsing contexts.",
          'InvalidStateError',
        );
      }
      ok([]);
    });
  }
  /** The battery promise of each navigator, by document (4.1, `[[BatteryPromise]]`). */
  function getBattery(this: Any): Any {
    let doc: Any;
    try {
      doc = navDoc(this, 'getBattery');
    } catch (error) {
      return P.reject(error);
    }
    // a navigator whose window has gone answers nothing, as Chrome's
    if (!doc || !active(doc)) return undefined;
    return once(this, 'battery', (owner) => {
      return new P((ok: Any) => {
        if (!allowed('battery', owner)) {
          throw new DOMException(
            "Failed to execute 'getBattery' on 'Navigator': Access to the feature \"battery\" is disallowed by permissions policy.",
            'NotAllowedError',
          );
        }
        task(() => ok(make(BatteryManager)));
      });
    });
  }

  /** What a navigator has, as accessors and operations of `Navigator`:
   *  each by name, with where it lives. */
  type Member = {
    e: Exposure;
    get?: (nav: Any) => Any;
    value?: Any;
    /** Whether there is one at all, asked as it is placed. */
    has?: () => boolean;
  };
  const members: Record<string, Member> = {
    cpuPerformance: {
      e: WINDOW_SECURE,
      // the tier that says nothing is known of this processor
      get: () => 0,
    },
    deviceMemory: {
      e: ANY_SECURE,
      has: () => typeof ask('deviceMemory') === 'number',
      get: () => ask('deviceMemory'),
    },
    getInstalledRelatedApps: {
      e: WINDOW_SECURE,
      value: getInstalledRelatedApps,
    },
    vibrate: { e: WINDOW, value: vibrate },
    getAutoplayPolicy: { e: WINDOW, value: getAutoplayPolicy },
    getGamepads: { e: WINDOW, value: getGamepads },
    audioSession: {
      e: WINDOW,
      get: (nav) => once(nav, 'audioSession', () => make(AudioSession)),
    },
    virtualKeyboard: {
      e: WINDOW_SECURE,
      get: (nav) => once(nav, 'virtualKeyboard', () => make(VirtualKeyboard)),
    },
    scheduling: {
      e: WINDOW,
      get: (nav) => once(nav, 'scheduling', () => make(Scheduling)),
    },
    connection: {
      e: ANY,
      get: (nav) => once(nav, 'connection', () => make(NetworkInformation)),
    },
    keyboard: {
      e: WINDOW_SECURE,
      get: (nav) =>
        once(nav, 'keyboard', (doc) => {
          const k = make(Keyboard);
          slot(k, 'keyboard').doc = doc;
          return k;
        }),
    },
    devicePosture: {
      e: WINDOW_SECURE,
      get: (nav) => once(nav, 'devicePosture', () => make(DevicePosture)),
    },
    preferences: {
      e: WINDOW_SECURE,
      get: (nav) =>
        once(nav, 'preferences', (doc) => {
          const manager = make(PreferenceManager);
          slot(manager, 'preferences').doc = doc;
          return manager;
        }),
    },
    getBattery: { e: WINDOW_SECURE, value: getBattery },
    canShare: { e: WINDOW_SECURE, value: canShare },
    share: { e: WINDOW_SECURE, value: share },
    install: { e: WINDOW_SECURE, value: install },
  };
  members.userAgentData = {
    e: ANY_SECURE,
    get: (nav) => once(nav, 'userAgentData', () => make(NavigatorUAData)),
  };
  const memberNames = Object.keys(members);
  // what each needs as Web IDL names it: the arguments it takes
  for (const [name, n] of [
    ['vibrate', 1],
    ['getAutoplayPolicy', 1],
    ['canShare', 0],
    ['share', 0],
    ['install', 0],
    ['getBattery', 0],
  ] as const) {
    Object.defineProperty(members[name].value, 'length', { value: n });
  }
  const shows = (e: Exposure, worker: boolean, secure: boolean): boolean =>
    (worker ? e.worker : e.window) && (!e.secure || secure);

  return {
    names: [...exposed.keys()],
    viewport(size: () => { width: number; height: number } | null): unknown {
      const made = make(Viewport);
      slots.set(made, {
        kind: 'viewport',
        size,
        last: null,
        key: '',
      });
      return made;
    },
    preferencesMoved(): void {
      for (const p of preferences) {
        const s = slot(p, 'preference');
        if (s.value !== call('preference', s.name)) changed(p, s);
      }
    },
    gamepad() {
      const gamepad = make(Gamepad);
      const state: Any = {
        kind: 'gamepad',
        id: '',
        index: -1,
        connected: true,
        timestamp: 0,
        mapping: 'xr-standard',
        axes: Object.freeze([]),
        buttons: Object.freeze([]),
        touches: Object.freeze([]),
        vibrationActuator: null,
      };
      slots.set(gamepad, state);
      return {
        gamepad,
        set(now: Any) {
          state.connected = !!now;
          if (!now) return;
          state.timestamp = now.time;
          state.axes = Object.freeze([...now.axes]);
          // the same objects for as long as there are as many, as a page
          // holds one to watch
          if (state.buttons.length !== now.buttons.length) {
            state.buttons = Object.freeze(
              now.buttons.map(() => {
                const button = make(GamepadButton);
                slots.set(button, { kind: 'gamepadbutton' });
                return button;
              }),
            );
          }
          now.buttons.forEach((b: Any, i: number) =>
            Object.assign(slots.get(state.buttons[i]), {
              pressed: !!b.pressed,
              touched: !!b.touched || !!b.pressed,
              value: Number(b.value) || 0,
            }),
          );
        },
      };
    },
    place(proto: object, worker: boolean, secure: boolean): void {
      const target = proto as Any;
      // a worker's navigator inherits from the window's prototype
      const parent = worker ? Object.getPrototypeOf(target) : null;
      for (const name of memberNames) {
        delete target[name];
        if (parent && parent !== Object.prototype) delete parent[name];
      }
      for (const name of memberNames) {
        const m = members[name];
        if (!shows(m.e, worker, secure) || m.has?.() === false) continue;
        if (m.get) {
          const own = m.get;
          const get = function (this: Any) {
            if (docOf(this) === undefined)
              throw new TypeError('Illegal invocation');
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
    interfaces(worker: boolean, secure: boolean): Record<string, unknown> {
      const out: Record<string, unknown> = {};
      for (const [name, [Kind, e]] of exposed) {
        if (shows(e, worker, secure)) out[name] = Kind;
      }
      return out;
    },
  };
}
