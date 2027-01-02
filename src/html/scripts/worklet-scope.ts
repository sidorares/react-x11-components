// A worklet's global scope (HTML 8.1.5; Web Audio 1, 1.32; CSS Painting API
// 1, 4): what `worklet-host.ts` runs in each worklet's context before any
// module of its own does.
//
// **This function is source text**, as `installDom` is (`dom.ts`): the host
// hands it to the context through `Function.prototype.toString()`, so it
// closes over nothing, and nothing of the host's ever reaches it. The host
// calls in through the few hooks it defines (`__args`, then `__construct`,
// `__deliver`, `__drain`, `__registered`), each a property no module can
// change, with strings and numbers alone, and reads strings back.
//
// An audio worklet's scope is where its processors are made: one for each
// `AudioWorkletNode`, as the node is made, with its options and a port whose
// other end is the node's (Web Audio 1, 1.32.4.2), and the scope's own
// `port`, whose other end is the page's `AudioWorklet.port`. A message
// crosses as a string in the format `dom.ts`'s `serializeClone` writes, of
// the kinds of value a scope makes — numbers, strings, objects, arrays,
// buffers and their views, maps, sets, dates, errors — and what a scope
// posts waits in its outbox for the host to take.

import type { paintScope } from './paint-scope.js';

/** The worklet's kind, and an audio worklet's context's sample rate. */
export function workletScope(
  kind: string,
  sampleRate: number,
  quantum: number,
): Parameters<typeof paintScope>[0] | void {
  'use strict';
  type Any = any;
  const G: Any = globalThis;
  // what the scope's own code is not to change of what it hands the host
  const stringify = JSON.stringify;
  const parse = JSON.parse;
  const construct = Reflect.construct;
  const defineProperty = Object.defineProperty;
  const keys = Object.keys;
  const is = Object.is;
  const iterator = Symbol.iterator;
  const objectToString = Object.prototype.toString;
  const isView = ArrayBuffer.isView;
  const isArray = Array.isArray;
  const fround = Math.fround;
  const max = Math.max;
  const isFinite_ = Number.isFinite;
  const String_ = String;
  const Number_ = Number;
  const MapOf = Map;
  const SetOf = Set;
  const WeakMapOf = WeakMap;
  const mapGet = Map.prototype.get;
  const mapSet = Map.prototype.set;
  const mapHas = Map.prototype.has;
  const weakGet = WeakMap.prototype.get;
  const weakSet = WeakMap.prototype.set;
  const apply = Reflect.apply;
  /** WebAssembly's module constructor as the scope begins, which a message
   *  makes a module again with, and the bytes of each module made so: what
   *  a module crosses a port as, since nothing reads a module's bytes back
   *  (\`serializeClone\`'s \`J\`). */
  const WasmModule: Any = G.WebAssembly?.Module;
  const MODULE_BYTES = new WeakMapOf<object, Uint8Array>();
  const resolved = Promise.resolve();
  const then = Promise.prototype.then;
  const later = (fn: () => void): void => void apply(then, resolved, [fn]);
  const dateNow = Date.now;
  /** The scope's time origin, which an event's time stamp counts from. */
  const origin = dateNow();

  const define = (name: string, value: Any): void =>
    void defineProperty(G, name, {
      value,
      writable: true,
      configurable: true,
      enumerable: false,
    });
  /** A hook the host calls, which nothing in the scope can replace. */
  const hook = (name: string, value: Any): void =>
    void defineProperty(G, name, { value });

  class DOMException extends Error {
    constructor(message: Any = '', name: Any = 'Error') {
      super(String_(message));
      defineProperty(this, 'name', {
        value: String_(name),
        writable: true,
        configurable: true,
      });
    }
  }
  define('DOMException', DOMException);
  const nothing = (): void => {};
  define('console', {
    log: nothing,
    info: nothing,
    warn: nothing,
    error: nothing,
    debug: nothing,
    trace: nothing,
    assert: nothing,
  });

  // --- registration ------------------------------------------------------------------

  /** Each name the scope has registered, with a processor's parameters. */
  const names: [string, Any[]][] = [];
  const has = (name: string): boolean => names.some((e) => e[0] === name);
  /** Each processor's constructor, by its name. */
  const processors = new MapOf<string, Any>();
  hook('__registered', () => stringify(names));

  const isConstructor = (f: Any): boolean => {
    if (typeof f !== 'function') return false;
    try {
      construct(function () {}, [], f);
      return true;
    } catch {
      return false;
    }
  };
  /** A float a descriptor names, as Web IDL converts one. */
  const float = (v: Any, fallback: number): number => {
    if (v === undefined) return fallback;
    const n = fround(Number_(v));
    if (!isFinite_(n)) {
      throw new TypeError('A descriptor value is no finite float.');
    }
    return n;
  };
  /** An AudioParamDescriptor, its members read as Web IDL reads a
   *  dictionary's: in order of their names (Web Audio 1, 1.32.4.1). */
  const descriptor = (d: Any): Any => {
    if (d === null || (typeof d !== 'object' && typeof d !== 'function')) {
      throw new TypeError('A parameter descriptor is no dictionary.');
    }
    const rateGiven = d.automationRate;
    const automationRate =
      rateGiven === undefined ? 'a-rate' : String_(rateGiven);
    if (automationRate !== 'a-rate' && automationRate !== 'k-rate') {
      throw new TypeError(
        'The provided value is not a valid enum value of type AutomationRate.',
      );
    }
    const defaultValue = float(d.defaultValue, 0);
    const maxValue = float(d.maxValue, 3.4028234663852886e38);
    const minValue = float(d.minValue, -3.4028234663852886e38);
    const nameGiven = d.name;
    if (nameGiven === undefined) {
      throw new TypeError('A parameter descriptor has no name.');
    }
    return {
      automationRate,
      defaultValue,
      maxValue,
      minValue,
      name: String_(nameGiven),
    };
  };

  // a paint worklet's painters are `paint-scope.ts`'s
  if (kind !== 'audio') {
    let handed: readonly unknown[] = [];
    // after the page's time, which a painter has no clock to read by
    hook('__args', (_at: number, ...given: Any[]) => {
      handed = given;
    });
    const args = () => handed;
    return { names, has, define, hook, isConstructor, DOMException, args };
  }

  /** registerProcessor (Web Audio 1, 1.32.2.1): a name not yet had, a
   *  constructor whose prototype is an object, and the parameters its
   *  descriptors say, whose names are its own and whose defaults are in
   *  their ranges. */
  define('registerProcessor', function (name: Any, processorCtor: Any) {
    name = String_(name);
    if (name === '') {
      throw new DOMException(
        'The name of a processor is empty.',
        'NotSupportedError',
      );
    }
    if (has(name)) {
      throw new DOMException(
        `A processor named ${name} is registered already.`,
        'NotSupportedError',
      );
    }
    if (!isConstructor(processorCtor)) {
      throw new TypeError('A processor is a constructor.');
    }
    const prototype = processorCtor.prototype;
    if (
      prototype === null ||
      (typeof prototype !== 'object' && typeof prototype !== 'function')
    ) {
      throw new TypeError("A processor's prototype is an object.");
    }
    const given = processorCtor.parameterDescriptors;
    const params: Any[] = [];
    if (given !== undefined) {
      if (
        given === null ||
        (typeof given !== 'object' && typeof given !== 'function') ||
        typeof given[iterator] !== 'function'
      ) {
        throw new TypeError(
          "A processor's parameterDescriptors are a sequence.",
        );
      }
      for (const d of given) params.push(descriptor(d));
      for (let i = 0; i < params.length; i += 1) {
        const p = params[i];
        for (let j = 0; j < i; j += 1) {
          if (params[j].name === p.name) {
            throw new DOMException(
              `Two parameters are named ${p.name}.`,
              'NotSupportedError',
            );
          }
        }
        if (p.defaultValue < p.minValue || p.defaultValue > p.maxValue) {
          throw new DOMException(
            `The default of ${p.name} is outside its range.`,
            'InvalidStateError',
          );
        }
      }
    }
    apply(mapSet, processors, [name, processorCtor]);
    names.push([name, params]);
  });

  // --- messages ----------------------------------------------------------------------

  const LETTERS =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const base64 = (bytes: Uint8Array): string => {
    let out = '';
    let i = 0;
    for (; i + 2 < bytes.length; i += 3) {
      const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
      out +=
        LETTERS[n >> 18] +
        LETTERS[(n >> 12) & 63] +
        LETTERS[(n >> 6) & 63] +
        LETTERS[n & 63];
    }
    if (i < bytes.length) {
      const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8);
      out += LETTERS[n >> 18] + LETTERS[(n >> 12) & 63];
      out += i + 1 < bytes.length ? LETTERS[(n >> 6) & 63] : '=';
      out += '=';
    }
    return out;
  };
  const unbase64 = (text: string): Uint8Array => {
    let end = text.length;
    while (end > 0 && text[end - 1] === '=') end -= 1;
    const out = new Uint8Array(Math.floor((end * 3) / 4));
    let o = 0;
    let n = 0;
    let bits = 0;
    for (let i = 0; i < end; i += 1) {
      n = (n << 6) | LETTERS.indexOf(text[i]);
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        out[o++] = (n >> bits) & 255;
      }
    }
    return out;
  };
  const cloneError = (what: string): Any =>
    new DOMException(`${what} could not be cloned.`, 'DataCloneError');
  const NATIVE_ERRORS = [
    'Error',
    'EvalError',
    'RangeError',
    'ReferenceError',
    'SyntaxError',
    'TypeError',
    'URIError',
  ];

  /** A value as `serializeClone` writes it, of the kinds a scope makes. */
  const serialize = (value: Any): string => {
    const seen = new MapOf<Any, number>();
    const walk = (v: Any): Any => {
      if (v === undefined) return { u: 1 };
      if (v === null || typeof v === 'boolean' || typeof v === 'string') {
        return v;
      }
      if (typeof v === 'number') {
        return isFinite_(v) && !is(v, -0)
          ? v
          : { n: is(v, -0) ? '-0' : String_(v) };
      }
      if (typeof v === 'bigint') return { g: String_(v) };
      if (typeof v !== 'object') throw cloneError(typeof v);
      const at = apply(mapGet, seen, [v]);
      if (at !== undefined) return { r: at };
      const i = seen.size;
      apply(mapSet, seen, [v, i]);
      const tag = apply(objectToString, v, []).slice(8, -1);
      if (tag === 'Date') return { i, t: 'D', v: v.getTime() };
      if (tag === 'RegExp') return { i, t: 'R', s: v.source, f: v.flags };
      if (tag === 'ArrayBuffer') {
        return { i, t: 'B', b: base64(new Uint8Array(v)) };
      }
      if (tag === 'SharedArrayBuffer') throw cloneError('A SharedArrayBuffer');
      if (tag === 'WebAssembly.Module') {
        // one the scope made itself crosses with no bytes, which is a
        // \`messageerror\` where it lands, as the page has one it cannot make
        const bytes = apply(weakGet, MODULE_BYTES, [v]);
        return bytes
          ? { i, t: 'J', b: base64(bytes), c: 'w' }
          : { i, t: 'J', c: 'w' };
      }
      if (isView(v)) {
        const view: Any = v;
        return {
          i,
          t: 'V',
          c: tag,
          b: walk(view.buffer),
          o: view.byteOffset,
          l: tag === 'DataView' ? view.byteLength : view.length,
        };
      }
      if (tag === 'Map') {
        const e: Any[] = [];
        for (const [k, x] of v) e.push([walk(k), walk(x)]);
        return { i, t: 'M', e };
      }
      if (tag === 'Set') {
        const e: Any[] = [];
        for (const x of v) e.push(walk(x));
        return { i, t: 'S', e };
      }
      if (v instanceof DOMException) {
        return { i, t: 'DE', en: v.name, m: v.message, qq: null, qr: null };
      }
      if (tag === 'Error') {
        const name = v.name;
        return {
          i,
          t: 'E',
          en: NATIVE_ERRORS.includes(name) ? name : 'Error',
          m: typeof v.message === 'string' ? v.message : undefined,
          hc: false,
        };
      }
      if (
        tag === 'Boolean' ||
        tag === 'Number' ||
        tag === 'String' ||
        tag === 'BigInt'
      ) {
        return { i, t: 'P', v: walk(v.valueOf()) };
      }
      if (isArray(v)) {
        const list: Any = v;
        return {
          i,
          t: 'A',
          l: list.length,
          e: keys(list).map((key) => [key, walk(list[key])]),
        };
      }
      if (tag !== 'Object' || typeof v === 'function') {
        throw cloneError(`${tag} object`);
      }
      return { i, t: 'O', e: keys(v).map((key) => [key, walk(v[key])]) };
    };
    return stringify(walk(value));
  };
  /** A value `serializeClone` wrote, made again in the scope: of the kinds
   *  above, and an object of what it is not. */
  const deserialize = (text: string): Any => {
    const made: Any[] = [];
    const own = (out: Any, key: string, value: Any): void =>
      void defineProperty(out, key, {
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    const make = (v: Any): Any => {
      if (v === null || typeof v !== 'object') return v;
      if ('u' in v) return undefined;
      if ('n' in v) return Number_(v.n === '-0' ? -0 : v.n);
      if ('g' in v) return BigInt(v.g);
      if ('r' in v) return made[v.r];
      let out: Any;
      switch (v.t) {
        case 'D':
          out = new Date(v.v);
          break;
        case 'R':
          out = new RegExp(v.s, v.f);
          break;
        case 'B':
          out = unbase64(String_(v.b)).buffer;
          break;
        case 'J': {
          // a module made again from its bytes, in the page's agent cluster
          // the scope is of (WebAssembly JS API, deserialization steps)
          if (typeof v.b !== 'string' || typeof WasmModule !== 'function') {
            throw cloneError('A WebAssembly.Module');
          }
          const bytes = unbase64(v.b);
          out = new WasmModule(bytes);
          apply(weakSet, MODULE_BYTES, [out, bytes]);
          break;
        }
        case 'V': {
          made[v.i] = null;
          const buffer = make(v.b);
          const View = v.c === 'DataView' ? DataView : G[String_(v.c)];
          out =
            typeof View === 'function' && buffer instanceof ArrayBuffer
              ? new View(buffer, v.o, v.l)
              : null;
          break;
        }
        case 'M':
          out = new MapOf();
          made[v.i] = out;
          for (const [k, x] of v.e) apply(mapSet, out, [make(k), make(x)]);
          return out;
        case 'S':
          out = new SetOf();
          made[v.i] = out;
          for (const x of v.e) out.add(make(x));
          return out;
        case 'E': {
          const name = String_(v.en);
          const Kind = NATIVE_ERRORS.includes(name) ? G[name] : Error;
          out = v.m === undefined ? new Kind() : new Kind(String_(v.m));
          break;
        }
        case 'DE':
          out = new DOMException(String_(v.m), String_(v.en));
          break;
        case 'P':
          out = Object(make(v.v));
          break;
        case 'AP':
          out = v.v;
          break;
        case 'A':
          out = new Array(v.l);
          made[v.i] = out;
          for (const [k, x] of v.e) own(out, String_(k), make(x));
          return out;
        case 'O':
          out = {};
          made[v.i] = out;
          for (const [k, x] of v.e ?? []) own(out, String_(k), make(x));
          return out;
        default:
          // a blob, a port, an image and the rest a scope has no kind of
          throw cloneError('A value of a kind the scope has not');
      }
      made[v.i] = out;
      return out;
    };
    return make(parse(text));
  };

  /** What the scope has posted, each a port's number and the message as a
   *  string, for the host to take (`__drain`). */
  let outbox: [number, string][] = [];
  hook('__drain', () => {
    const out = outbox;
    outbox = [];
    return stringify(out);
  });

  /** An event (DOM 2.2), which a worklet's global has as any global does:
   *  its type, its flags, its time stamp in milliseconds from the scope's
   *  time origin, and what stops or cancels it. */
  const EVENT_STATE = new WeakMapOf<object, Any>();
  const eventState = (event: Any): Any => {
    const s = apply(weakGet, EVENT_STATE, [event]);
    if (!s) throw new TypeError('Illegal invocation');
    return s;
  };
  class Event {
    constructor(type: Any, init: Any = undefined) {
      if (arguments.length < 1) {
        throw new TypeError(
          "Failed to construct 'Event': 1 argument required, but only 0 present.",
        );
      }
      apply(weakSet, EVENT_STATE, [
        this,
        {
          type: String_(type),
          bubbles: !!init?.bubbles,
          cancelable: !!init?.cancelable,
          composed: !!init?.composed,
          canceled: false,
          stopped: false,
          timeStamp: dateNow() - origin,
        },
      ]);
    }
    get type(): string {
      return eventState(this).type;
    }
    get bubbles(): boolean {
      return eventState(this).bubbles;
    }
    get cancelable(): boolean {
      return eventState(this).cancelable;
    }
    get composed(): boolean {
      return eventState(this).composed;
    }
    get defaultPrevented(): boolean {
      return eventState(this).canceled;
    }
    get timeStamp(): number {
      return eventState(this).timeStamp;
    }
    get isTrusted(): boolean {
      return false;
    }
    get eventPhase(): number {
      return 0;
    }
    get cancelBubble(): boolean {
      return eventState(this).stopped;
    }
    set cancelBubble(value: Any) {
      if (value) eventState(this).stopped = true;
    }
    preventDefault(): void {
      const s = eventState(this);
      if (s.cancelable) s.canceled = true;
    }
    stopPropagation(): void {
      eventState(this).stopped = true;
    }
    stopImmediatePropagation(): void {
      eventState(this).stopped = true;
    }
    composedPath(): Any[] {
      return [];
    }
  }
  define('Event', Event);

  class MessageEvent extends Event {
    constructor(type: Any, init: Any = undefined) {
      super(type, init);
      const state = {
        type: String_(type),
        data: init?.data ?? null,
        target: null as Any,
      };
      apply(weakSet, EVENTS, [this, state]);
    }
    get data(): Any {
      return apply(weakGet, EVENTS, [this]).data;
    }
    get target(): Any {
      return apply(weakGet, EVENTS, [this]).target;
    }
    get currentTarget(): Any {
      return apply(weakGet, EVENTS, [this]).target;
    }
    get ports(): Any[] {
      return [];
    }
  }
  const EVENTS = new WeakMapOf<object, Any>();
  define('MessageEvent', MessageEvent);

  /** Each port's state: its number, whether it is started or closed, what
   *  waits for it to start, and its listeners. */
  const PORTS = new WeakMapOf<object, Any>();
  const portState = (port: Any): Any => {
    const s = apply(weakGet, PORTS, [port]);
    if (!s) throw new TypeError('Illegal invocation');
    return s;
  };
  /** A message to a port: told a task later, in order, once it is started,
   *  and what a listener throws is its own, and stops no other. */
  const tell = (port: Any, data: Any): void => {
    const s = portState(port);
    const event = new MessageEvent('message', { data });
    apply(weakGet, EVENTS, [event]).target = port;
    const listeners = s.handler ? [s.handler, ...s.listeners] : s.listeners;
    for (const listener of listeners) {
      try {
        if (typeof listener === 'function') apply(listener, port, [event]);
        else listener.handleEvent(event);
      } catch {
        // its global scope's to report, and the port goes on
      }
    }
  };
  const deliver = (port: Any, data: Any): void => {
    const s = portState(port);
    if (s.closed) return;
    s.waiting.push(data);
    if (s.started) later(() => next(port));
  };
  const next = (port: Any): void => {
    const s = portState(port);
    if (s.closed || !s.waiting.length) return;
    tell(port, s.waiting.shift());
  };
  class MessagePort {
    constructor() {
      throw new TypeError('Illegal constructor');
    }
    postMessage(message: Any, transfer: Any = undefined): void {
      const s = portState(this);
      if (arguments.length < 1) {
        throw new TypeError(
          "Failed to execute 'postMessage' on 'MessagePort': 1 argument required, but only 0 present.",
        );
      }
      // what it moves may be buffers alone, each once: an Array, a typed
      // array or anything else is no transferable object (HTML 2.7.3)
      const list =
        transfer === undefined || transfer === null
          ? []
          : typeof transfer === 'object' && !(iterator in transfer)
            ? (transfer.transfer ?? [])
            : transfer;
      const moved = new SetOf<Any>();
      for (const item of list) {
        if (
          apply(objectToString, item, []) !== '[object ArrayBuffer]' ||
          moved.has(item)
        ) {
          throw cloneError('A value in the transfer list');
        }
        moved.add(item);
      }
      const text = serialize(message);
      if (!s.closed) outbox.push([s.id, text]);
    }
    start(): void {
      const s = portState(this);
      if (s.started) return;
      s.started = true;
      for (let i = 0; i < s.waiting.length; i += 1) later(() => next(this));
    }
    close(): void {
      portState(this).closed = true;
    }
    get onmessage(): Any {
      return portState(this).handler;
    }
    set onmessage(fn: Any) {
      portState(this).handler =
        typeof fn === 'function' || (fn && typeof fn === 'object') ? fn : null;
      this.start();
    }
    addEventListener(type: Any, listener: Any): void {
      const s = portState(this);
      if (String_(type) !== 'message' || !listener) return;
      if (!s.listeners.includes(listener)) s.listeners.push(listener);
    }
    removeEventListener(type: Any, listener: Any): void {
      const s = portState(this);
      if (String_(type) !== 'message') return;
      s.listeners = s.listeners.filter((l: Any) => l !== listener);
    }
  }
  define('MessagePort', MessagePort);
  /** Each port by its number: 0 the scope's own, the rest processors'. */
  const ports = new MapOf<number, Any>();
  const portOf = (id: number): Any => {
    let port = apply(mapGet, ports, [id]);
    if (!port) {
      port = Object.create(MessagePort.prototype);
      apply(weakSet, PORTS, [
        port,
        {
          id,
          started: false,
          closed: false,
          waiting: [],
          handler: null,
          listeners: [],
        },
      ]);
      apply(mapSet, ports, [id, port]);
    }
    return port;
  };
  define('port', portOf(0));

  // --- processors --------------------------------------------------------------------

  /** What the processor being made takes (Web Audio 1, 1.32.4.2, "pending
   *  processor construction data"): its port, once, so a second
   *  `AudioWorkletProcessor` in one construction, or one made outside
   *  any, is a `TypeError`. */
  let pending: Any = null;
  /** Each processor made, by its port's number. */
  const instances = new MapOf<number, Any>();
  const PROCESSORS = new WeakMapOf<object, Any>();
  class AudioWorkletProcessor {
    constructor() {
      if (!pending) {
        throw new TypeError(
          'An AudioWorkletProcessor is made only for an AudioWorkletNode.',
        );
      }
      const port = pending.port;
      pending = null;
      apply(weakSet, PROCESSORS, [this, port]);
    }
    get port(): Any {
      const port = apply(weakGet, PROCESSORS, [this]);
      if (!port) throw new TypeError('Illegal invocation');
      return port;
    }
  }
  define('AudioWorkletProcessor', AudioWorkletProcessor);
  define('sampleRate', Number_(sampleRate) || 0);
  // its context's render quantum size (Web Audio 1, AudioWorkletGlobalScope)
  define('renderQuantumSize', Number_(quantum) || 128);
  /** The context's frame the scope was last told of, which nothing renders
   *  past. */
  let frame = 0;
  defineProperty(G, 'currentFrame', {
    get: () => frame,
    configurable: true,
    enumerable: false,
  });
  defineProperty(G, 'currentTime', {
    get: () => frame / (Number_(sampleRate) || 1),
    configurable: true,
    enumerable: false,
  });

  // its clock is the page's (High Resolution Time 3, `WorkletPerformance`):
  // the time the host said as it last called in, and since then the whole
  // milliseconds that have surely passed, so that it is never ahead of it
  let told = 0;
  let toldAt = 0;
  let last = 0;
  if (kind === 'audio') {
    let made = false;
    class WorkletPerformance {
      constructor() {
        if (made) throw new TypeError('Illegal constructor');
        made = true;
      }
      now(): number {
        if (this !== clock) throw new TypeError('Illegal invocation');
        const at = told + max(0, dateNow() - toldAt - 1);
        return (last = max(last, at));
      }
    }
    const clock: Any = new WorkletPerformance();
    defineProperty(WorkletPerformance.prototype, 'now', { enumerable: true });
    defineProperty(WorkletPerformance.prototype, Symbol.toStringTag, {
      value: 'WorkletPerformance',
      configurable: true,
    });
    define('WorkletPerformance', WorkletPerformance);
    defineProperty(G, 'performance', {
      get: () => clock,
      // `[Replaceable]`
      set: (value: Any) =>
        void defineProperty(G, 'performance', {
          value,
          writable: true,
          enumerable: true,
          configurable: true,
        }),
      configurable: true,
      enumerable: true,
    });
  }

  /** What the host hands the next hook it calls, strings and numbers, after
   *  the time it is for the page. */
  let args: Any[] = [];
  hook('__args', (at: number, ...given: Any[]) => {
    told = at;
    toldAt = dateNow();
    args = given;
  });
  /** A processor made for a node (`__args`: its port's number, its name,
   *  its options as a string, and the context's frame): `ok`, or `error`
   *  and what its constructor threw. */
  hook('__construct', () => {
    const [id, name, options, at] = args;
    frame = Number_(at) || 0;
    if (!apply(mapHas, processors, [String_(name)])) return 'missing';
    const ctor = apply(mapGet, processors, [String_(name)]);
    let opts: Any;
    try {
      opts = deserialize(String_(options));
    } catch {
      // options the scope cannot make again are the node's error, and no
      // processor is made (1.32.4.2, step 3)
      return stringify({ message: 'Its options could not be deserialized.' });
    }
    pending = { port: portOf(Number_(id)) };
    try {
      apply(mapSet, instances, [Number_(id), construct(ctor, [opts])]);
    } catch (error: Any) {
      pending = null;
      return stringify(described(error));
    }
    pending = null;
    return 'ok';
  });
  /** What a processor threw, as its node's `processorerror` tells it: its
   *  message, and where it was thrown where it says, as an Error does in
   *  its stack. */
  const described = (error: Any): Any => {
    const out: Any = { message: '', filename: '', lineno: 0, colno: 0 };
    try {
      out.message = String_(
        error && typeof error === 'object' ? error.message : error,
      );
      const stack = error && typeof error === 'object' ? error.stack : '';
      const at =
        typeof stack === 'string'
          ? /\(?((?:[a-z][a-z0-9+.-]*:)[^\s()]*):(\d+):(\d+)\)?/i.exec(
              stack.slice(stack.indexOf('\n') + 1),
            )
          : null;
      if (at) {
        out.filename = at[1];
        out.lineno = Number_(at[2]);
        out.colno = Number_(at[3]);
      }
    } catch {}
    return out;
  };
  /**
   * A quantum of a processor's (Web Audio 1, 1.32.4.3, "process"; `__args`:
   * its port's number, the context's frame, and what it is handed as JSON:
   * `i` each input's channels, `p` each parameter's values, `o` how many
   * channels each output has). Its `process` is looked up and called with
   * frozen arrays of new `Float32Array`s, and the answer is JSON of what it
   * wrote to each output, `a` whether it asked to be kept, and `e` what it
   * threw, or that what it has is no function. Once it is done, the scope's
   * frame is where the next quantum starts, which is the context's, so a
   * message handled before then reads the frame its context is at.
   */
  hook('__process', () => {
    const [id, at, given] = args;
    frame = Number_(at) || 0;
    try {
      return processOne(id, given);
    } finally {
      frame = (Number_(at) || 0) + (Number_(quantum) || 128);
    }
  });
  const processOne = (id: Any, given: Any): Any => {
    const made = apply(mapGet, instances, [Number_(id)]);
    if (!made) return stringify({ e: { message: 'No processor.' } });
    let ask: Any;
    try {
      ask = parse(String_(given));
    } catch {
      return stringify({ e: { message: 'Nothing to process.' } });
    }
    const F32 = Float32Array;
    const freeze = Object.freeze;
    const inputs = freeze(
      ask.i.map((channels: Any) =>
        freeze(channels.map((data: Any) => new F32(data))),
      ),
    );
    const outputs = freeze(
      ask.o.map((count: Any) => {
        const out: Any[] = [];
        for (let k = 0; k < count; k += 1) out.push(new F32(ask.n ?? 128));
        return freeze(out);
      }),
    );
    const parameters: Any = {};
    for (const name of keys(ask.p)) {
      parameters[name] = new F32(ask.p[name]);
    }
    freeze(parameters);
    let alive: Any;
    try {
      const process = made.process;
      if (typeof process !== 'function') {
        throw new TypeError("The processor's process is not a function.");
      }
      alive = apply(process, made, [inputs, outputs, parameters]);
    } catch (error: Any) {
      return stringify({ e: described(error) });
    }
    const written: Any[] = [];
    for (const output of outputs) {
      const channels: Any[] = [];
      for (const data of output) {
        const list: number[] = [];
        for (let k = 0; k < data.length; k += 1) list.push(data[k]);
        channels.push(list);
      }
      written.push(channels);
    }
    return stringify({ o: written, a: !!alive });
  };
  /** A message to a port of the scope's (`__args`: its number and the
   *  message as a string). */
  hook('__deliver', () => {
    const [id, text] = args;
    let data: Any;
    try {
      data = deserialize(String_(text));
    } catch {
      return;
    }
    deliver(portOf(Number_(id)), data);
  });
}
